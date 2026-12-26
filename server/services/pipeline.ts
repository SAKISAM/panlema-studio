import type {
  DriveAccount,
  DriveFileItem,
  DriveType,
  PipelineItemResult,
  PipelineRunRequest,
  PipelineRunResult,
  TaskRecord,
  TaskStep,
  TaskType,
} from '../../shared/types.js';
import { db, genId, getSettings, updateSettings, writeSystemLog } from '../db.js';
import { detectDriveFromUrl, DRIVE_NAMES, parseLinksFromText } from '../utils/linkParser.js';
import { buildRenamePreview, detectAdFile } from '../utils/adCleaner.js';
import { waitBySpeedProfile } from '../utils/speedProfile.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError } from '../adapters/types.js';
import { resolvePromoItemsToInsert } from './promoAssets.js';

export interface AccountRow {
  id: string;
  name: string;
  drive_type: DriveType;
  mode: 'sandbox' | 'real';
  cookie: string;
  status: 'online' | 'offline' | 'expired';
  status_message: string;
  nickname: string;
  used_bytes: number;
  total_bytes: number;
  created_at: string;
  updated_at: string;
}

export function getAccountRow(accountId: string): AccountRow | null {
  const row = db
    .prepare('SELECT * FROM accounts WHERE id = ?')
    .get(accountId) as unknown as AccountRow | undefined;
  return row || null;
}

export function findBoundRealAccountByDrive(driveType: DriveType): AccountRow | null {
  const rows = db
    .prepare("SELECT * FROM accounts WHERE mode = 'real' AND drive_type = ? ORDER BY CASE status WHEN 'online' THEN 0 ELSE 1 END, updated_at DESC")
    .all(driveType) as unknown as AccountRow[];
  return rows[0] || null;
}

export function toDriveAccount(row: AccountRow): DriveAccount {
  return {
    id: row.id,
    name: row.name,
    driveType: row.drive_type,
    mode: row.mode,
    status: row.status,
    statusMessage: row.status_message,
    nickname: row.nickname,
    usedBytes: Number(row.used_bytes || 0),
    totalBytes: Number(row.total_bytes || 0),
    hasCookie: Boolean(row.cookie && row.cookie.trim().length > 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function saveTaskRecord(params: {
  id?: string;
  type: TaskType;
  title: string;
  status: 'running' | 'success' | 'partial' | 'failed';
  summary: string;
  steps: TaskStep[];
  stats: Record<string, number | string>;
}): TaskRecord {
  const now = new Date().toISOString();
  const id = params.id || genId('task');
  db.prepare(
    `INSERT INTO tasks (id, type, title, status, summary, steps_json, stats_json, created_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.type,
    params.title,
    params.status,
    params.summary,
    JSON.stringify(params.steps),
    JSON.stringify(params.stats),
    now,
    params.status === 'running' ? null : now
  );

  return {
    id,
    type: params.type,
    title: params.title,
    status: params.status,
    summary: params.summary,
    steps: params.steps,
    stats: params.stats,
    createdAt: now,
    finishedAt: params.status === 'running' ? null : now,
  };
}

function makeStep(
  title: string,
  status: TaskStep['status'],
  detail: string
): TaskStep {
  return {
    title,
    status,
    detail,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Core 4-in-1 One-Click Transfer Pipeline:
 * Parse links -> Transfer to target drive -> Clean others' ads -> Insert my promo file -> Clean watermark names -> Create my new share link
 */
export async function runFourInOnePipeline(req: PipelineRunRequest): Promise<PipelineRunResult> {
  const account = getAccountRow(req.targetAccountId);
  if (!account) {
    throw new FriendlyError('找不到你选择的目标网盘账号，请重新选一个账号', 404);
  }

  const settings = getSettings();
  const targetDirPath = (req.targetDirPath || settings.lastTargetDir || '/我的推广资源').trim() || '/我的推广资源';
  const recordMode = req.recordMode || 'single';

  // Remember user's last choice so they never have to re-pick next time
  updateSettings({
    lastTargetAccountId: account.id,
    lastTargetDir: targetDirPath,
  });

  // Resolve links either from explicit list or rawText
  let linksToProcess: Array<{
    url: string;
    passcode: string;
    driveType: DriveType;
    label: string;
    targetDirPath?: string;
  }> = [];

  if (req.links && req.links.length > 0) {
    linksToProcess = req.links.map((item, idx) => {
      const detected = item.driveType || detectDriveFromUrl(item.url) || account.drive_type;
      return {
        url: item.url.trim(),
        passcode: (item.passcode || '').trim(),
        driveType: detected,
        label: item.label?.trim() || `${DRIVE_NAMES[detected]}资源 #${idx + 1}`,
        targetDirPath: item.targetDirPath?.trim() || undefined,
      };
    });
  } else if (req.rawText && req.rawText.trim()) {
    const parsed = parseLinksFromText(req.rawText);
    linksToProcess = parsed.map((p) => ({
      url: p.url,
      passcode: p.passcode,
      driveType: p.driveType,
      label: p.label,
    }));
  }

  if (linksToProcess.length === 0) {
    throw new FriendlyError('没有在文本框里发现网盘分享链接，先粘贴一段带链接的文案，或点“填入演示文案”试试！', 400);
  }

  const results: PipelineItemResult[] = [];
  const overallSteps: TaskStep[] = [
    makeStep(
      '智能识别分享链接',
      'done',
      `共识别到 ${linksToProcess.length} 条网盘链接，准备存到「${account.name}」的 ${targetDirPath}`
    ),
  ];

  let succeeded = 0;
  let failed = 0;
  let totalAdsRemoved = 0;
  let totalPromoInserted = 0;
  let totalRenamed = 0;
  let totalSharesCreated = 0;
  let totalShareDegraded = 0;

  for (let i = 0; i < linksToProcess.length; i++) {
    const link = linksToProcess[i];
    const itemTargetDirPath = link.targetDirPath || targetDirPath;
    const itemSteps: TaskStep[] = [];
    let effectiveAccount: AccountRow = account;
    let isSandbox = account.mode === 'sandbox';

    if (i > 0) {
      await waitBySpeedProfile(settings.speedProfile, isSandbox);
    }

    try {
      itemSteps.push(
        makeStep('解析原链接', 'done', `识别为 ${DRIVE_NAMES[link.driveType]}：${link.label}`)
      );

      // Auto-match bound real account by platform for mixed links in one-click / batch transfer (default ON unless explicitly disabled e.g. text-convert)
      const shouldAutoMatch = req.autoMatchPlatform !== false;
      if (!isSandbox && effectiveAccount.drive_type !== link.driveType) {
        if (!shouldAutoMatch) {
          throw new FriendlyError(
            `跨平台不匹配：当前选中了「${DRIVE_NAMES[effectiveAccount.drive_type]}」真实账号（${effectiveAccount.name}），无法直接转存「${DRIVE_NAMES[link.driveType]}」链接；请切换为「${DRIVE_NAMES[link.driveType]}」真实账号，或前往「跨网盘搬运中心」`,
            400
          );
        }
        const matched = findBoundRealAccountByDrive(link.driveType);
        if (matched) {
          effectiveAccount = matched;
          isSandbox = matched.mode === 'sandbox';
          itemSteps.push(
            makeStep(
              '自动匹配同平台账号',
              'done',
              `检测到「${DRIVE_NAMES[link.driveType]}」链接，已自动路由至已绑定账号「${matched.name}」`
            )
          );
        } else {
          throw new FriendlyError(
            `跨平台不匹配：未绑定「${DRIVE_NAMES[link.driveType]}」真实账号，无法自动转存该平台链接；请先扫码绑定「${DRIVE_NAMES[link.driveType]}」账号，或前往「跨网盘搬运中心」`,
            400
          );
        }
      }

      // Step 1: Transfer to target drive
      let savedFolderId = 'root';
      let savedFolderPath = itemTargetDirPath;
      let savedFiles: DriveFileItem[] = [];
      let savedTopFids: string[] = [];
      let resourceTitle = link.label;
      const explicitDirId =
        effectiveAccount.id === account.id &&
        req.targetDirId &&
        req.targetDirId !== 'root' &&
        itemTargetDirPath === targetDirPath
          ? String(req.targetDirId).trim()
          : '';

      if (isSandbox) {
        const transferRes = sandbox.sandboxTransferShare({
          accountId: effectiveAccount.id,
          sourceUrl: link.url,
          title: link.label,
          targetDirPath: itemTargetDirPath,
        });
        savedFolderId = transferRes.savedFolderId;
        savedFolderPath = transferRes.savedFolderPath;
        savedFiles = transferRes.savedFiles;
        savedTopFids = [savedFolderId];
        resourceTitle = transferRes.title;
      } else if (effectiveAccount.drive_type === 'quark' && link.driveType === 'quark') {
        const ensuredTarget = explicitDirId
          ? { fid: explicitDirId, path: itemTargetDirPath }
          : await quarkAdapter.ensureFolderPath(
              effectiveAccount.cookie,
              effectiveAccount.id,
              itemTargetDirPath
            );
        const transferRes = await quarkAdapter.transferShare(
          effectiveAccount.cookie,
          effectiveAccount.id,
          link.url,
          link.passcode,
          ensuredTarget.fid,
          ensuredTarget.path
        );
        savedFolderId = transferRes.savedFolderId;
        savedFolderPath = transferRes.savedFolderPath;
        savedFiles = transferRes.savedFiles;
        savedTopFids =
          transferRes.savedTopFids && transferRes.savedTopFids.length > 0
            ? transferRes.savedTopFids
            : savedFiles.map((f) => f.id);
        resourceTitle = transferRes.title || link.label;
      } else if (effectiveAccount.drive_type === 'baidu' && link.driveType === 'baidu') {
        const ensuredTarget = await baiduAdapter.ensureFolderPath(
          effectiveAccount.cookie,
          effectiveAccount.id,
          itemTargetDirPath
        );
        const transferRes = await baiduAdapter.transferShare(
          effectiveAccount.cookie,
          effectiveAccount.id,
          link.url,
          link.passcode,
          ensuredTarget.path
        );
        savedFolderId = transferRes.savedFolderId;
        savedFolderPath = transferRes.savedFolderPath;
        savedFiles = transferRes.savedFiles;
        savedTopFids =
          transferRes.savedTopFids && transferRes.savedTopFids.length > 0
            ? transferRes.savedTopFids
            : savedFiles.map((f) => f.id);
        resourceTitle = transferRes.title || link.label;
      } else {
        throw new FriendlyError(
          `暂不支持「${DRIVE_NAMES[effectiveAccount.drive_type]}」真实账号云端自动转存，目前真实转存建链已打通夸克网盘与百度网盘`,
          400
        );
      }

      // Build full scope of newly transferred items (including nested files inside newly saved folders)
      let allTransferredItems: DriveFileItem[] = [...savedFiles];
      if (!isSandbox && effectiveAccount.drive_type === 'quark') {
        for (const topItem of savedFiles) {
          if (topItem.isDir) {
            try {
              const nested = await quarkAdapter.listFilesRecursive(
                effectiveAccount.cookie,
                effectiveAccount.id,
                topItem.id,
                topItem.path,
                { maxDepth: 3, maxItems: 200 }
              );
              allTransferredItems.push(...nested);
            } catch {
              // Non-fatal if subfolder scan fails
            }
          }
        }
      } else if (!isSandbox && effectiveAccount.drive_type === 'baidu') {
        for (const topItem of savedFiles) {
          if (topItem.isDir) {
            try {
              const nested = await baiduAdapter.listFilesRecursive(
                effectiveAccount.cookie,
                effectiveAccount.id,
                topItem.path,
                { maxDepth: 3, maxItems: 200 }
              );
              allTransferredItems.push(...nested);
            } catch {
              // Non-fatal if subfolder scan fails
            }
          }
        }
      }

      itemSteps.push(
        makeStep(
          '转存到我的网盘',
          'done',
          `已转存 ${allTransferredItems.length} 项到「${effectiveAccount.name}」的 ${savedFolderPath}`
        )
      );

      // Step 2: Clean others' ads (non-fatal: files are already saved; never fail transfer/share on Baidu errno 132)
      let adsRemovedCount = 0;
      const removedAdNames: string[] = [];
      let adCleanSkippedNote = '';

      if (req.options.cleanAds) {
        const nonDirItems = allTransferredItems.filter((f) => !f.isDir);
        const adFiles = allTransferredItems.filter((f) => detectAdFile(f, settings).isAd);
        if (adFiles.length > 0 && nonDirItems.length > 0 && adFiles.length >= nonDirItems.length) {
          // Safety guard: never wipe out 100% of the files in a share (e.g. a single .apk / .html main resource)
          itemSteps.push(
            makeStep('清理他人广告', 'done', '检测到该分享本身即为主资源文件，已自动保护主文件免受误删')
          );
        } else if (adFiles.length > 0) {
          try {
            if (isSandbox) {
              sandbox.deleteSandboxFiles(
                effectiveAccount.id,
                adFiles.map((f) => f.id)
              );
            } else if (effectiveAccount.drive_type === 'quark') {
              await quarkAdapter.deleteFiles(
                effectiveAccount.cookie,
                adFiles.map((f) => f.id)
              );
            } else if (effectiveAccount.drive_type === 'baidu') {
              await baiduAdapter.deleteFiles(
                effectiveAccount.cookie,
                adFiles.map((f) => f.path)
              );
            }
            adsRemovedCount = adFiles.length;
            removedAdNames.push(...adFiles.map((f) => f.name));
            const removedSet = new Set(adFiles.map((f) => f.id));
            savedFiles = savedFiles.filter((f) => !removedSet.has(f.id));
            savedTopFids = savedTopFids.filter((id) => !removedSet.has(id));
            allTransferredItems = allTransferredItems.filter((f) => !removedSet.has(f.id));
            itemSteps.push(
              makeStep(
                '清理他人广告',
                'done',
                `自动删掉 ${adsRemovedCount} 个广告/二维码文件：${removedAdNames.join('、')}`
              )
            );
          } catch (cleanErr: any) {
            const rawReason = String(cleanErr?.message || '删除接口受限');
            adCleanSkippedNote = /132|安全验证/.test(rawReason)
              ? '清理广告已跳过（百度触发删除安全验证 errno: 132，文件已完整转存，可在网盘内完成删除验证后再清广告）'
              : `清理广告已跳过（${rawReason}），文件已完整转存`;
            itemSteps.push(makeStep('清理他人广告', 'skipped', adCleanSkippedNote));
          }
        } else {
          itemSteps.push(makeStep('清理他人广告', 'done', '扫描完成，里面很干净没有发现广告'));
        }
      } else {
        itemSteps.push(makeStep('清理他人广告', 'skipped', '已按开关关闭，跳过广告清理'));
      }

      // Step 3: Insert user's own promo files (text / image / both)
      let promoInsertedName: string | null = null;
      const insertedPromoFileNames = new Set<string>();
      const promoItems = req.options.insertPromo
        ? resolvePromoItemsToInsert(settings, {
            mode: req.options.promoMode,
            promoImageAssetIds: req.options.promoImageAssetIds,
          })
        : [];

      if (req.options.insertPromo && promoItems.length > 0) {
        if (isSandbox) {
          const names: string[] = [];
          for (const promo of promoItems) {
            const promoFile = sandbox.createSandboxFile({
              accountId: effectiveAccount.id,
              parentId: savedFolderId,
              parentPath: savedFolderPath,
              name: promo.fileName,
              sizeBytes: Math.max(1, promo.buffer.length),
              mimeType: promo.mimeType,
              content: promo.textContent,
            });
            savedFiles.push(promoFile);
            allTransferredItems.push(promoFile);
            names.push(promoFile.name);
            insertedPromoFileNames.add(promoFile.name);
          }
          promoInsertedName = names.join(' + ');
          itemSteps.push(
            makeStep('塞进我的推广文件', 'done', `已自动放入「${promoInsertedName}」`)
          );
        } else if (effectiveAccount.drive_type === 'quark') {
          try {
            // If a single folder was transferred, place promo inside it so the shared folder carries it directly
            const singleDir = savedFiles.length === 1 && savedFiles[0].isDir ? savedFiles[0] : null;
            const promoParentFid = singleDir ? singleDir.id : savedFolderId;
            const promoParentPath = singleDir ? singleDir.path : savedFolderPath;
            const names: string[] = [];
            for (const promo of promoItems) {
              const uploadedPromo = await quarkAdapter.uploadBuffer(
                effectiveAccount.cookie,
                promoParentFid,
                promo.fileName,
                promo.buffer,
                promo.mimeType,
                { accountId: effectiveAccount.id, parentPath: promoParentPath }
              );
              if (!singleDir) {
                savedFiles.push(uploadedPromo);
                savedTopFids.push(uploadedPromo.id);
              }
              allTransferredItems.push(uploadedPromo);
              names.push(uploadedPromo.name);
              insertedPromoFileNames.add(uploadedPromo.name);
            }
            promoInsertedName = names.join(' + ');
            itemSteps.push(
              makeStep(
                '塞进我的推广文件',
                'done',
                `已真实上传推广素材「${promoInsertedName}」到夸克云端 ${promoParentPath}`
              )
            );
          } catch (uploadErr: any) {
            itemSteps.push(
              makeStep(
                '塞进我的推广文件',
                'skipped',
                `夸克云端上传推广文件未完成（${uploadErr instanceof FriendlyError ? uploadErr.message : '接口受限'}），未计入植入数`
              )
            );
          }
        } else if (effectiveAccount.drive_type === 'baidu') {
          try {
            const singleDir = savedFiles.length === 1 && savedFiles[0].isDir ? savedFiles[0] : null;
            const promoParentPath = singleDir ? singleDir.path : savedFolderPath;
            const names: string[] = [];
            for (const promo of promoItems) {
              const uploadedPromo = await baiduAdapter.uploadFile(
                effectiveAccount.cookie,
                promoParentPath,
                promo.fileName,
                promo.buffer,
                { mimeType: promo.mimeType, accountId: effectiveAccount.id }
              );
              if (!singleDir) {
                savedFiles.push(uploadedPromo);
                savedTopFids.push(uploadedPromo.id);
              }
              allTransferredItems.push(uploadedPromo);
              names.push(uploadedPromo.name);
              insertedPromoFileNames.add(uploadedPromo.name);
            }
            promoInsertedName = names.join(' + ');
            itemSteps.push(
              makeStep(
                '塞进我的推广文件',
                'done',
                `已真实上传推广素材「${promoInsertedName}」到百度云端 ${promoParentPath}`
              )
            );
          } catch (uploadErr: any) {
            itemSteps.push(
              makeStep(
                '塞进我的推广文件',
                'skipped',
                `百度云端上传推广文件未完成（${uploadErr instanceof FriendlyError ? uploadErr.message : '接口受限'}），未计入植入数`
              )
            );
          }
        } else {
          itemSteps.push(
            makeStep(
              '塞进我的推广文件',
              'skipped',
              `${DRIVE_NAMES[effectiveAccount.drive_type]}真实模式暂不支持直传推广文件，请在网盘客户端自行放置推广素材`
            )
          );
        }
      } else {
        itemSteps.push(makeStep('塞进我的推广文件', 'skipped', req.options.insertPromo ? '未配置有效推广素材' : '已按开关关闭'));
      }

      // Step 4: Clean watermarks & rename files
      let renamedCount = 0;
      const renamedSamples: Array<{ before: string; after: string }> = [];

      if (req.options.cleanRename) {
        const preview = buildRenamePreview(allTransferredItems, settings.renameRules).filter(
          (p) =>
            p.changed &&
            p.originalName !== settings.promoFileName &&
            !insertedPromoFileNames.has(p.originalName)
        );
        for (const item of preview) {
          if (isSandbox) {
            sandbox.renameSandboxFile(effectiveAccount.id, item.fileId, item.newName);
          } else if (effectiveAccount.drive_type === 'quark') {
            await quarkAdapter.renameFile(effectiveAccount.cookie, item.fileId, item.newName);
          } else if (effectiveAccount.drive_type === 'baidu') {
            const targetFileForBaidu = allTransferredItems.find((f) => f.id === item.fileId);
            if (targetFileForBaidu?.path) {
              await baiduAdapter.renameFile(effectiveAccount.cookie, targetFileForBaidu.path, item.newName);
            }
          }
          renamedCount++;
          renamedSamples.push({ before: item.originalName, after: item.newName });
          const targetFile = allTransferredItems.find((f) => f.id === item.fileId);
          if (targetFile) targetFile.name = item.newName;
        }
        itemSteps.push(
          makeStep(
            '清洗文件名水印',
            'done',
            renamedCount > 0
              ? `已清洗 ${renamedCount} 个带别人水印的文件名`
              : '文件名都很干净，无需重命名'
          )
        );
      } else {
        itemSteps.push(makeStep('清洗文件名水印', 'skipped', '已按开关关闭'));
      }

      // Step 5: Create new share link (skip when createShare === false; degrade gracefully if transfer succeeded but share creation is restricted)
      let newShareId: string | null = null;
      let newShareUrl: string | null = null;
      let newPasscode = '';
      let shareDegraded = false;
      let shareErrorMessage = '';

      if (req.options.createShare) {
        const shareFids = isSandbox
          ? [savedFolderId]
          : savedTopFids.length > 0
          ? savedTopFids
          : savedFiles.length > 0
          ? savedFiles.map((f) => f.id)
          : [savedFolderId];

        try {
          const shareCreated = isSandbox
            ? sandbox.sandboxCreateShare(
                effectiveAccount.drive_type,
                resourceTitle,
                req.options.sharePasscode || ''
              )
            : effectiveAccount.drive_type === 'baidu'
            ? await baiduAdapter.createShare(
                effectiveAccount.cookie,
                shareFids,
                resourceTitle,
                req.options.sharePasscode || '',
                settings.defaultShareExpireDays || 0
              )
            : await quarkAdapter.createShare(
                effectiveAccount.cookie,
                shareFids,
                resourceTitle,
                req.options.sharePasscode || '',
                settings.defaultShareExpireDays || 0
              );

          newShareId = genId('shr');
          newShareUrl = shareCreated.shareUrl;
          newPasscode = shareCreated.passcode;
          const remoteShareId = shareCreated.shareId || '';
          const now = new Date().toISOString();

          db.prepare(
            `INSERT INTO shares (
              id, account_id, drive_type, title, source_url, share_url, passcode,
              file_ids_json, target_dir_path, status, status_message,
              views_count, saves_count, expire_days, remote_share_id, is_sandbox, last_checked_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', '刚刚生成，链接绿灯正常', 0, 0, ?, ?, ?, ?, ?)`
          ).run(
            newShareId,
            effectiveAccount.id,
            effectiveAccount.drive_type,
            resourceTitle,
            link.url,
            newShareUrl,
            newPasscode,
            JSON.stringify(shareFids),
            savedFolderPath,
            settings.defaultShareExpireDays || 0,
            remoteShareId,
            isSandbox ? 1 : 0,
            now,
            now
          );

          totalSharesCreated++;
          itemSteps.push(
            makeStep(
              '生成我的新分享链接',
              'done',
              `新链接已生成：${newShareUrl}${newPasscode ? `（提取码：${newPasscode}）` : ''}`
            )
          );
        } catch (shareErr: any) {
          shareDegraded = true;
          totalShareDegraded++;
          shareErrorMessage =
            shareErr instanceof FriendlyError
              ? shareErr.message
              : shareErr?.message || '网盘分享接口暂时受限或触发频率限制';
          itemSteps.push(
            makeStep(
              '生成我的新分享链接',
              'failed',
              `文件已成功转存到目标目录 ${savedFolderPath}，但生成分享链接受限：${shareErrorMessage}`
            )
          );
        }
      } else {
        itemSteps.push(
          makeStep(
            '生成我的新分享链接',
            'skipped',
            '当前为「仅一键转存（不生成分享）」模式，已跳过创建分享'
          )
        );
      }

      succeeded++;
      totalAdsRemoved += adsRemovedCount;
      if (promoInsertedName) totalPromoInserted++;
      totalRenamed += renamedCount;

      const baseMessage = !req.options.createShare
        ? `文件已成功转存到「${effectiveAccount.name}」的 ${savedFolderPath}（仅转存模式，未生成分享链接）`
        : shareDegraded
        ? `文件已成功转存到目标目录 ${savedFolderPath}，但生成分享链接受限：${shareErrorMessage}`
        : '全流程完成！已变成你的专属纯净链接';
      const itemMessage = adCleanSkippedNote ? `${baseMessage}；注：${adCleanSkippedNote}` : baseMessage;

      db.prepare(
        `INSERT INTO transfer_records (
          id, mode, source_url, source_drive, title, target_account_id, target_dir_path,
          status, message, saved_file_count, new_share_url, new_passcode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'success', ?, ?, ?, ?, ?)`
      ).run(
        genId('tr'),
        recordMode,
        link.url,
        link.driveType,
        resourceTitle,
        effectiveAccount.id,
        savedFolderPath,
        itemMessage,
        savedFiles.length,
        newShareUrl,
        newPasscode,
        new Date().toISOString()
      );

      results.push({
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: resourceTitle,
        status: 'success',
        message: itemMessage,
        transferSucceeded: true,
        shareDegraded,
        ...(shareDegraded ? { shareErrorMessage } : {}),
        targetAccountId: effectiveAccount.id,
        targetAccountName: effectiveAccount.name,
        targetDrive: effectiveAccount.drive_type,
        savedFolderPath,
        savedFileCount: savedFiles.length,
        adsRemovedCount,
        removedAdNames,
        promoInsertedName,
        renamedCount,
        renamedSamples,
        newShareId,
        newShareUrl,
        newPasscode,
        steps: itemSteps,
      });

      overallSteps.push(
        makeStep(
          `完成第 ${i + 1} 条：${resourceTitle}`,
          'done',
          !req.options.createShare
            ? `已转存至「${effectiveAccount.name}」${savedFolderPath} · 清理广告 ${adsRemovedCount} 个 · 清洗文件名 ${renamedCount} 个`
            : shareDegraded
            ? `已转存至「${effectiveAccount.name}」${savedFolderPath}（生成分享受限，已保留转存结果）`
            : `清理广告 ${adsRemovedCount} 个 · 清洗文件名 ${renamedCount} 个 · 已生成新分享`
        )
      );
    } catch (err: any) {
      failed++;
      const msg =
        err instanceof FriendlyError
          ? err.message
          : '处理这条链接时遇到了一点小问题，请检查原链接或网盘账号状态';
      itemSteps.push(makeStep('处理中断', 'failed', msg));

      db.prepare(
        `INSERT INTO transfer_records (
          id, mode, source_url, source_drive, title, target_account_id, target_dir_path,
          status, message, saved_file_count, new_share_url, new_passcode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', ?, 0, NULL, '', ?)`
      ).run(
        genId('tr'),
        recordMode,
        link.url,
        link.driveType,
        link.label,
        effectiveAccount.id,
        itemTargetDirPath,
        msg,
        new Date().toISOString()
      );

      results.push({
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: link.label,
        status: 'failed',
        message: msg,
        transferSucceeded: false,
        shareDegraded: false,
        targetAccountId: effectiveAccount.id,
        targetAccountName: effectiveAccount.name,
        targetDrive: effectiveAccount.drive_type,
        savedFolderPath: itemTargetDirPath,
        savedFileCount: 0,
        adsRemovedCount: 0,
        removedAdNames: [],
        promoInsertedName: null,
        renamedCount: 0,
        renamedSamples: [],
        newShareId: null,
        newShareUrl: null,
        newPasscode: '',
        steps: itemSteps,
      });
      overallSteps.push(makeStep(`第 ${i + 1} 条处理失败：${link.label}`, 'failed', msg));
    }
  }

  const allLinksLines = results
    .filter((r) => r.status === 'success' && r.newShareUrl)
    .map(
      (r, idx) =>
        `${idx + 1}. ${r.title}\n链接：${r.newShareUrl}${r.newPasscode ? `  提取码：${r.newPasscode}` : ''}`
    );

  const allLinksText = allLinksLines.join('\n\n');
  const promoPostText = (settings.promoCopyTemplate || '{{LINKS}}').replace(
    '{{LINKS}}',
    allLinksText || '（暂无生成的新链接）'
  );

  const overallStatus =
    failed === 0 ? 'success' : succeeded > 0 ? 'partial' : 'failed';

  const firstFailedMsg = results.find((r) => r.status === 'failed')?.message || '';
  const summary =
    succeeded > 0
      ? !req.options.createShare
        ? `一键转存完成！共处理 ${linksToProcess.length} 条链接（成功 ${succeeded} 条${failed > 0 ? `，失败 ${failed} 条` : ''}），已转存进目标网盘目录（清广告 ${totalAdsRemoved} 个，洗水印 ${totalRenamed} 个，未生成分享链接）。`
        : totalShareDegraded > 0
        ? `已完成转存！共处理 ${linksToProcess.length} 条链接（成功转存 ${succeeded} 条，生成新分享 ${totalSharesCreated} 条），其中 ${totalShareDegraded} 条文件已安全存入网盘但生成分享受限，请查看下方明细。`
        : failed > 0
        ? `部分完成：共处理 ${linksToProcess.length} 条链接（成功 ${succeeded} 条，失败 ${failed} 条：${firstFailedMsg}）。`
        : `太棒了！共处理 ${linksToProcess.length} 条链接（成功 ${succeeded} 条），帮您清掉了 ${totalAdsRemoved} 个别人的广告，放入了 ${totalPromoInserted} 份推广文件，洗掉了 ${totalRenamed} 个文件名水印，生成了 ${totalSharesCreated} 条新分享链接！`
      : linksToProcess.length === 1 && firstFailedMsg
      ? `转存失败：${firstFailedMsg}`
      : `本次处理的 ${linksToProcess.length} 条链接未能成功${firstFailedMsg ? `（原因：${firstFailedMsg}）` : ''}，请查看下方每条记录的原因提示。`;

  const taskRecord = saveTaskRecord({
    type: 'transfer',
    title: `一键转链（${linksToProcess.length} 条链接 → ${account.name}）`,
    status: overallStatus,
    summary,
    steps: overallSteps,
    stats: {
      processed: linksToProcess.length,
      succeeded,
      failed,
      adsRemoved: totalAdsRemoved,
      promoInserted: totalPromoInserted,
      renamed: totalRenamed,
      sharesCreated: totalSharesCreated,
    },
  });

  writeSystemLog(
    failed === 0 ? 'success' : succeeded > 0 ? 'warn' : 'error',
    'transfer',
    `一键转链完成：成功 ${succeeded}/${linksToProcess.length} 条 → ${account.name}`,
    summary
  );

  return {
    taskId: taskRecord.id,
    status: overallStatus,
    summary,
    items: results,
    allLinksText,
    promoPostText,
    totals: {
      processed: linksToProcess.length,
      succeeded,
      failed,
      adsRemoved: totalAdsRemoved,
      promoInserted: totalPromoInserted,
      renamed: totalRenamed,
      sharesCreated: totalSharesCreated,
    },
  };
}
