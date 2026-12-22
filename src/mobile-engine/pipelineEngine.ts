import type {
  AppSettings,
  DriveFileItem,
  DriveType,
  PipelineItemResult,
  PipelineRunRequest,
  PipelineRunResult,
  ShareRecord,
  TaskStep,
} from '@shared/types';
import { base64ToUint8, utf8ToUint8 } from './cryptoUtils';
import { assertMobileVip, isMobileVipActivated } from './licenseService';
import * as baiduClient from './baiduClient';
import * as quarkClient from './quarkClient';
import * as sandbox from './sandboxEngine';
import { getMobileStore, persistMobileStore, saveMobileTask, writeMobileLog } from './storage';
import {
  buildRenamePreview,
  detectAdFile,
  detectDriveFromUrl,
  DRIVE_NAMES,
  genId,
  MobileFriendlyError,
  parseLinksFromText,
} from './utils';

function makeStep(title: string, status: TaskStep['status'], detail: string): TaskStep {
  return { title, status, detail, timestamp: new Date().toISOString() };
}

export interface ResolvedPromoItem {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  textContent?: string;
}

export function resolveMobilePromoItems(
  settings: AppSettings,
  opts?: {
    mode?: 'text' | 'image' | 'both';
    fileName?: string;
    content?: string;
    promoImageAssetIds?: string[];
    imageAssets?: Array<{ assetId: string; fileName?: string; mimeType?: string }>;
  }
): ResolvedPromoItem[] {
  const store = getMobileStore();
  const mode = opts?.mode || settings.promoInsertMode || 'text';
  const items: ResolvedPromoItem[] = [];

  if (mode === 'text' || mode === 'both') {
    const fileName = (opts?.fileName || settings.promoFileName || '防失联·免费领更多好资源.txt').trim();
    const content =
      opts?.content !== undefined
        ? opts.content
        : settings.promoFileContent || '感谢保存！关注获取每日纯净资源更新。';
    items.push({
      fileName,
      mimeType: 'text/plain',
      bytes: utf8ToUint8(content),
      textContent: content,
    });
  }

  if (mode === 'image' || mode === 'both') {
    const explicitIds = [
      ...(opts?.promoImageAssetIds || []),
      ...(opts?.imageAssets?.map((a) => a.assetId) || []),
    ].filter(Boolean);

    const templateIds =
      explicitIds.length > 0
        ? explicitIds
        : settings.promoTemplates
            .filter((t) => t.type === 'image' && t.imageAssetId)
            .map((t) => t.imageAssetId!);

    for (const assetId of templateIds) {
      const asset = store.promoAssets[assetId];
      if (!asset) continue;
      items.push({
        fileName: asset.fileName,
        mimeType: asset.mimeType || 'image/png',
        bytes: base64ToUint8(asset.base64),
      });
    }
  }

  return items;
}

export async function runMobilePipeline(req: PipelineRunRequest): Promise<PipelineRunResult> {
  const store = getMobileStore();
  const account = store.accounts.find((a) => a.id === req.targetAccountId);
  if (!account) {
    throw new MobileFriendlyError('找不到你选择的目标网盘账号，请重新选一个账号', 404);
  }

  const insertPromo = req.options?.insertPromo !== false;
  if (insertPromo && !isMobileVipActivated()) {
    const effectiveMode = req.options?.promoMode || store.settings.promoInsertMode || 'text';
    const hasExplicitImages =
      Array.isArray(req.options?.promoImageAssetIds) && req.options.promoImageAssetIds.length > 0;
    if (effectiveMode === 'image' || effectiveMode === 'both' || hasExplicitImages) {
      assertMobileVip('图片广告植入');
    }
  }

  const settings = store.settings;
  const targetDirPath =
    (req.targetDirPath || settings.lastTargetDir || (account.mode === 'real' ? '/来自：分享' : '/我的推广资源')).trim() ||
    '/来自：分享';

  store.settings.lastTargetAccountId = account.id;
  store.settings.lastTargetDir = targetDirPath;
  persistMobileStore();

  let linksToProcess: Array<{ url: string; passcode: string; driveType: DriveType; label: string }> = [];
  if (req.links && req.links.length > 0) {
    linksToProcess = req.links.map((item, idx) => {
      const detected = item.driveType || detectDriveFromUrl(item.url) || account.driveType;
      return {
        url: item.url.trim(),
        passcode: (item.passcode || '').trim(),
        driveType: detected,
        label: item.label?.trim() || `${DRIVE_NAMES[detected]}资源 #${idx + 1}`,
      };
    });
  } else if (req.rawText && req.rawText.trim()) {
    linksToProcess = parseLinksFromText(req.rawText).map((p) => ({
      url: p.url,
      passcode: p.passcode,
      driveType: p.driveType,
      label: p.label,
    }));
  }

  if (linksToProcess.length === 0) {
    throw new MobileFriendlyError('没有在文本框里发现网盘分享链接，先粘贴一段带链接的文案试试！', 400);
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

  for (const link of linksToProcess) {
    const itemSteps: TaskStep[] = [];
    const isSandbox = account.mode === 'sandbox';

    try {
      itemSteps.push(makeStep('解析原链接', 'done', `识别为 ${DRIVE_NAMES[link.driveType]}：${link.label}`));

      let savedFolderId = 'root';
      let savedFolderPath = targetDirPath;
      let savedFiles: DriveFileItem[] = [];
      let savedTopFids: string[] = [];
      let resourceTitle = link.label;

      if (isSandbox) {
        const t = sandbox.sandboxTransferShare({
          accountId: account.id,
          sourceUrl: link.url,
          title: link.label,
          targetDirPath,
        });
        savedFolderId = t.savedFolderId;
        savedFolderPath = t.savedFolderPath;
        savedFiles = t.savedFiles;
        savedTopFids = [savedFolderId];
        resourceTitle = t.title;
      } else if (account.driveType === 'quark' && link.driveType === 'quark') {
        const ensured = await quarkClient.ensureQuarkFolderPath(account.cookie, account.id, targetDirPath);
        const t = await quarkClient.transferQuarkShare(
          account.cookie,
          account.id,
          link.url,
          link.passcode,
          ensured.fid,
          ensured.path
        );
        savedFolderId = t.savedFolderId;
        savedFolderPath = t.savedFolderPath;
        savedFiles = t.savedFiles;
        savedTopFids = t.savedTopFids.length > 0 ? t.savedTopFids : savedFiles.map((f) => f.id);
        resourceTitle = t.title || link.label;
      } else if (account.driveType === 'baidu' && link.driveType === 'baidu') {
        const ensured = await baiduClient.ensureBaiduFolderPath(account.cookie, account.id, targetDirPath);
        const t = await baiduClient.transferBaiduShare(
          account.cookie,
          account.id,
          link.url,
          link.passcode,
          ensured.path
        );
        savedFolderId = t.savedFolderId;
        savedFolderPath = t.savedFolderPath;
        savedFiles = t.savedFiles;
        savedTopFids = t.savedTopFids.length > 0 ? t.savedTopFids : savedFiles.map((f) => f.id);
        resourceTitle = t.title || link.label;
      } else if (account.driveType !== link.driveType) {
        throw new MobileFriendlyError(
          `跨平台不匹配：当前选中了「${DRIVE_NAMES[account.driveType]}」真实账号（${account.name}），无法直接转存「${DRIVE_NAMES[link.driveType]}」链接；请切换为「${DRIVE_NAMES[link.driveType]}」真实账号`,
          400
        );
      } else {
        throw new MobileFriendlyError(
          `暂不支持「${DRIVE_NAMES[account.driveType]}」真实账号云端自动转存，目前真实模式已打通夸克网盘与百度网盘`,
          400
        );
      }

      let allTransferred: DriveFileItem[] = [...savedFiles];
      if (!isSandbox && account.driveType === 'quark') {
        for (const top of savedFiles) {
          if (top.isDir) {
            try {
              const nested = await quarkClient.listQuarkFilesRecursive(account.cookie, account.id, top.id, top.path, {
                maxDepth: 3,
                maxItems: 200,
              });
              allTransferred.push(...nested);
            } catch {
              // non-fatal
            }
          }
        }
      } else if (!isSandbox && account.driveType === 'baidu') {
        for (const top of savedFiles) {
          if (top.isDir) {
            try {
              const nested = await baiduClient.listBaiduFilesRecursive(account.cookie, account.id, top.path, {
                maxDepth: 3,
                maxItems: 200,
              });
              allTransferred.push(...nested);
            } catch {
              // non-fatal
            }
          }
        }
      }

      itemSteps.push(makeStep('转存到我的网盘', 'done', `已转存 ${allTransferred.length} 项到 ${savedFolderPath}`));

      // Clean ads
      let adsRemovedCount = 0;
      const removedAdNames: string[] = [];
      if (req.options.cleanAds) {
        const adFiles = allTransferred.filter((f) => detectAdFile(f, settings).isAd);
        if (adFiles.length > 0) {
          if (isSandbox) {
            sandbox.deleteSandboxFiles(account.id, adFiles.map((f) => f.id));
          } else if (account.driveType === 'quark') {
            await quarkClient.deleteQuarkFiles(account.cookie, adFiles.map((f) => f.id));
          } else if (account.driveType === 'baidu') {
            await baiduClient.deleteBaiduFiles(account.cookie, adFiles.map((f) => f.path));
          }
          adsRemovedCount = adFiles.length;
          removedAdNames.push(...adFiles.map((f) => f.name));
          const removedSet = new Set(adFiles.map((f) => f.id));
          savedFiles = savedFiles.filter((f) => !removedSet.has(f.id));
          allTransferred = allTransferred.filter((f) => !removedSet.has(f.id));
          itemSteps.push(makeStep('清理他人广告', 'done', `自动删掉 ${adsRemovedCount} 个广告文件`));
        } else {
          itemSteps.push(makeStep('清理他人广告', 'done', '扫描完成，目录干净无广告'));
        }
      } else {
        itemSteps.push(makeStep('清理他人广告', 'skipped', '已按开关跳过'));
      }

      // Insert promo
      let promoInsertedName: string | null = null;
      const insertedNames = new Set<string>();
      const promoItems = req.options.insertPromo
        ? resolveMobilePromoItems(settings, {
            mode: req.options.promoMode,
            promoImageAssetIds: req.options.promoImageAssetIds,
          })
        : [];

      if (req.options.insertPromo && promoItems.length > 0) {
        if (isSandbox) {
          const names: string[] = [];
          for (const p of promoItems) {
            const created = sandbox.createSandboxFile({
              accountId: account.id,
              parentId: savedFolderId,
              parentPath: savedFolderPath,
              name: p.fileName,
              sizeBytes: Math.max(1, p.bytes.length),
              mimeType: p.mimeType,
              content: p.textContent,
            });
            savedFiles.push(created);
            allTransferred.push(created);
            names.push(created.name);
            insertedNames.add(created.name);
          }
          promoInsertedName = names.join(' + ');
          itemSteps.push(makeStep('植入我的推广素材', 'done', `已自动放入「${promoInsertedName}」`));
        } else if (account.driveType === 'quark') {
          try {
            const singleDir = savedFiles.length === 1 && savedFiles[0].isDir ? savedFiles[0] : null;
            const pFid = singleDir ? singleDir.id : savedFolderId;
            const pPath = singleDir ? singleDir.path : savedFolderPath;
            const names: string[] = [];
            for (const p of promoItems) {
              const up = await quarkClient.uploadQuarkBytes(account.cookie, pFid, p.fileName, p.bytes, p.mimeType, {
                accountId: account.id,
                parentPath: pPath,
              });
              if (!singleDir) {
                savedFiles.push(up);
                savedTopFids.push(up.id);
              }
              allTransferred.push(up);
              names.push(up.name);
              insertedNames.add(up.name);
            }
            promoInsertedName = names.join(' + ');
            itemSteps.push(makeStep('植入我的推广素材', 'done', `已真实上传「${promoInsertedName}」到夸克云端`));
          } catch (upErr: any) {
            itemSteps.push(
              makeStep('植入我的推广素材', 'skipped', `上传推广素材未完成（${upErr?.message || '接口受限'}）`)
            );
          }
        }
      } else {
        itemSteps.push(makeStep('植入我的推广素材', 'skipped', '已按开关跳过'));
      }

      // Rename watermarks
      let renamedCount = 0;
      const renamedSamples: Array<{ before: string; after: string }> = [];
      if (req.options.cleanRename) {
        const preview = buildRenamePreview(allTransferred, settings.renameRules).filter(
          (p) => p.changed && !insertedNames.has(p.originalName)
        );
        for (const p of preview) {
          try {
            if (isSandbox) {
              sandbox.renameSandboxFile(account.id, p.fileId, p.newName);
            } else if (account.driveType === 'quark') {
              await quarkClient.renameQuarkFile(account.cookie, p.fileId, p.newName);
            } else if (account.driveType === 'baidu') {
              const tf = allTransferred.find((f) => f.id === p.fileId);
              if (tf?.path) await baiduClient.renameBaiduFile(account.cookie, tf.path, p.newName);
            }
            renamedCount++;
            if (renamedSamples.length < 5) renamedSamples.push({ before: p.originalName, after: p.newName });
          } catch {
            // continue on rename failure
          }
        }
        itemSteps.push(
          makeStep('清洗文件名水印', 'done', renamedCount > 0 ? `已清洗 ${renamedCount} 个文件名水印` : '文件名干净无需修改')
        );
      } else {
        itemSteps.push(makeStep('清洗文件名水印', 'skipped', '已按开关跳过'));
      }

      // Create secondary share
      let newShareId: string | null = null;
      let newShareUrl: string | null = null;
      let newPasscode = (req.options.sharePasscode || '').trim();
      if (req.options.createShare) {
        let remoteShareId = '';
        if (isSandbox) {
          const sh = sandbox.sandboxCreateShare(account.driveType, resourceTitle, newPasscode);
          newShareUrl = sh.shareUrl;
          newPasscode = sh.passcode;
        } else if (account.driveType === 'quark') {
          const fids = savedTopFids.length > 0 ? savedTopFids : savedFiles.map((f) => f.id);
          const sh = await quarkClient.createQuarkShare(
            account.cookie,
            fids,
            resourceTitle,
            newPasscode,
            settings.defaultShareExpireDays
          );
          newShareUrl = sh.shareUrl;
          newPasscode = sh.passcode;
          remoteShareId = sh.shareId;
        } else if (account.driveType === 'baidu') {
          const fids = savedTopFids.length > 0 ? savedTopFids : savedFiles.map((f) => f.id);
          const sh = await baiduClient.createBaiduShare(
            account.cookie,
            fids,
            resourceTitle,
            newPasscode,
            settings.defaultShareExpireDays
          );
          newShareUrl = sh.shareUrl;
          newPasscode = sh.passcode;
          remoteShareId = sh.shareId;
        }

        if (newShareUrl) {
          const now = new Date().toISOString();
          const shareRec: ShareRecord = {
            id: genId('shr'),
            accountId: account.id,
            accountName: account.name,
            driveType: account.driveType,
            title: resourceTitle,
            sourceUrl: link.url,
            shareUrl: newShareUrl,
            passcode: newPasscode,
            fileIds: savedTopFids,
            targetDirPath: savedFolderPath,
            status: 'valid',
            statusMessage: '转链自动生成，链接绿灯正常',
            viewsCount: 0,
            savesCount: 0,
            expireDays: settings.defaultShareExpireDays,
            remoteShareId,
            isSandbox,
            lastCheckedAt: now,
            createdAt: now,
          };
          store.shares.unshift(shareRec);
          newShareId = shareRec.id;
          totalSharesCreated++;
          itemSteps.push(makeStep('生成我的新分享链接', 'done', `新链接已生成：${newShareUrl}`));
        }
      } else {
        itemSteps.push(makeStep('生成我的新分享链接', 'skipped', '已按开关跳过'));
      }

      succeeded++;
      totalAdsRemoved += adsRemovedCount;
      if (promoInsertedName) totalPromoInserted++;
      totalRenamed += renamedCount;

      store.transferRecords.unshift({
        id: genId('tr'),
        mode: 'single',
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: resourceTitle,
        targetAccountId: account.id,
        targetAccountName: account.name,
        targetDirPath: savedFolderPath,
        status: 'success',
        message: '手机端一键转链成功',
        savedFileCount: allTransferred.length,
        newShareUrl,
        newPasscode,
        createdAt: new Date().toISOString(),
      });

      results.push({
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: resourceTitle,
        status: 'success',
        message: '转链完成！已生成你的专属分享链接',
        savedFolderPath,
        savedFileCount: allTransferred.length,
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
    } catch (err: any) {
      failed++;
      const msg = err?.message || '转链失败，请检查链接是否有效或账号登录状态';
      itemSteps.push(makeStep('执行中断', 'failed', msg));
      results.push({
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: link.label,
        status: 'failed',
        message: msg,
        savedFolderPath: targetDirPath,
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
    }
  }

  const successShares = results.filter((r) => r.status === 'success' && r.newShareUrl);
  const allLinksText = successShares
    .map((r) => `${r.title}\n${r.newShareUrl}${r.newPasscode ? ` 提取码：${r.newPasscode}` : ''}`)
    .join('\n\n');

  const promoPostText = successShares
    .map((r) =>
      settings.promoCopyTemplate
        .replace(/\{title\}/g, r.title)
        .replace(/\{url\}/g, r.newShareUrl || '')
        .replace(/\{passcode\}/g, r.newPasscode ? `  提取码：${r.newPasscode}` : '')
    )
    .join('\n\n');

  const status = failed === 0 ? 'success' : succeeded > 0 ? 'partial' : 'failed';
  const summary = `本次共处理 ${linksToProcess.length} 条：成功 ${succeeded} 条，清理广告 ${totalAdsRemoved} 个，植入推广 ${totalPromoInserted} 次，新出分享 ${totalSharesCreated} 条`;

  overallSteps.push(makeStep('流水线汇总完成', status === 'failed' ? 'failed' : 'done', summary));
  const task = saveMobileTask({
    type: 'transfer',
    title: `一键转链（${linksToProcess.length}条）→ ${account.name}`,
    status,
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

  writeMobileLog(status === 'failed' ? 'error' : 'success', 'pipeline', summary);
  persistMobileStore();

  return {
    taskId: task.id,
    status,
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
