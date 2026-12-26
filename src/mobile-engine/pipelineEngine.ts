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
import {
  buildMobileRichDocxBytes,
  DOCX_MIME_TYPE,
  ensureMobileDocxFileName,
  hasMobileEmbeddedImageMarkers,
} from './docxBuilder';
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
    const defaultTextTpl =
      (settings.promoTemplates || []).find((t) => (t.type || 'text') === 'text' && t.isDefault) ||
      (settings.promoTemplates || []).find((t) => (t.type || 'text') === 'text');
    const rawFileName = (
      opts?.fileName ||
      defaultTextTpl?.fileName ||
      settings.promoFileName ||
      '防失联·免费领更多好资源.txt'
    ).trim();
    const content =
      opts?.content !== undefined
        ? opts.content
        : defaultTextTpl?.content || settings.promoFileContent || '感谢保存！关注获取每日纯净资源更新。';
    const useDocx = hasMobileEmbeddedImageMarkers(content) || /\.docx$/i.test(rawFileName);
    if (useDocx) {
      const docxName = ensureMobileDocxFileName(rawFileName);
      const docxBytes = buildMobileRichDocxBytes(content, (assetId) => {
        const asset = store.promoAssets[assetId];
        return asset ? base64ToUint8(asset.base64) : null;
      });
      items.push({
        fileName: docxName,
        mimeType: DOCX_MIME_TYPE,
        bytes: docxBytes,
        textContent: content,
      });
    } else {
      items.push({
        fileName: rawFileName,
        mimeType: 'text/plain',
        bytes: utf8ToUint8(content),
        textContent: content,
      });
    }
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
  const recordMode = req.recordMode || 'single';

  store.settings.lastTargetAccountId = account.id;
  store.settings.lastTargetDir = targetDirPath;
  persistMobileStore();

  let linksToProcess: Array<{
    url: string;
    passcode: string;
    driveType: DriveType;
    label: string;
    targetDirPath?: string;
  }> = [];
  if (req.links && req.links.length > 0) {
    linksToProcess = req.links.map((item, idx) => {
      const detected = item.driveType || detectDriveFromUrl(item.url) || account.driveType;
      return {
        url: item.url.trim(),
        passcode: (item.passcode || '').trim(),
        driveType: detected,
        label: item.label?.trim() || `${DRIVE_NAMES[detected]}资源 #${idx + 1}`,
        targetDirPath: item.targetDirPath?.trim() || undefined,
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
  let totalShareDegraded = 0;

  for (const link of linksToProcess) {
    const itemTargetDirPath = link.targetDirPath || targetDirPath;
    const itemSteps: TaskStep[] = [];
    let effectiveAccount = account;
    let isSandbox = account.mode === 'sandbox';

    try {
      itemSteps.push(makeStep('解析原链接', 'done', `识别为 ${DRIVE_NAMES[link.driveType]}：${link.label}`));

      const shouldAutoMatch = req.autoMatchPlatform !== false;
      if (!isSandbox && effectiveAccount.driveType !== link.driveType) {
        if (!shouldAutoMatch) {
          throw new MobileFriendlyError(
            `跨平台不匹配：当前选中了「${DRIVE_NAMES[effectiveAccount.driveType]}」真实账号（${effectiveAccount.name}），无法直接转存「${DRIVE_NAMES[link.driveType]}」链接；请切换为「${DRIVE_NAMES[link.driveType]}」真实账号`,
            400
          );
        }
        const matched =
          store.accounts.find((a) => a.mode === 'real' && a.driveType === link.driveType && a.status === 'online') ||
          store.accounts.find((a) => a.mode === 'real' && a.driveType === link.driveType);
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
          throw new MobileFriendlyError(
            `跨平台不匹配：未绑定「${DRIVE_NAMES[link.driveType]}」真实账号，无法自动转存该平台链接；请先扫码绑定「${DRIVE_NAMES[link.driveType]}」账号`,
            400
          );
        }
      }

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
        const t = sandbox.sandboxTransferShare({
          accountId: effectiveAccount.id,
          sourceUrl: link.url,
          title: link.label,
          targetDirPath: itemTargetDirPath,
        });
        savedFolderId = t.savedFolderId;
        savedFolderPath = t.savedFolderPath;
        savedFiles = t.savedFiles;
        savedTopFids = [savedFolderId];
        resourceTitle = t.title;
      } else if (effectiveAccount.driveType === 'quark' && link.driveType === 'quark') {
        const ensured = explicitDirId
          ? { fid: explicitDirId, path: itemTargetDirPath }
          : await quarkClient.ensureQuarkFolderPath(effectiveAccount.cookie, effectiveAccount.id, itemTargetDirPath);
        const t = await quarkClient.transferQuarkShare(
          effectiveAccount.cookie,
          effectiveAccount.id,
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
      } else if (effectiveAccount.driveType === 'baidu' && link.driveType === 'baidu') {
        const ensured = await baiduClient.ensureBaiduFolderPath(effectiveAccount.cookie, effectiveAccount.id, itemTargetDirPath);
        const t = await baiduClient.transferBaiduShare(
          effectiveAccount.cookie,
          effectiveAccount.id,
          link.url,
          link.passcode,
          ensured.path
        );
        savedFolderId = t.savedFolderId;
        savedFolderPath = t.savedFolderPath;
        savedFiles = t.savedFiles;
        savedTopFids = t.savedTopFids.length > 0 ? t.savedTopFids : savedFiles.map((f) => f.id);
        resourceTitle = t.title || link.label;
      } else {
        throw new MobileFriendlyError(
          `暂不支持「${DRIVE_NAMES[effectiveAccount.driveType]}」真实账号云端自动转存，目前真实模式已打通夸克网盘与百度网盘`,
          400
        );
      }

      let allTransferred: DriveFileItem[] = [...savedFiles];
      if (!isSandbox && effectiveAccount.driveType === 'quark') {
        for (const top of savedFiles) {
          if (top.isDir) {
            try {
              const nested = await quarkClient.listQuarkFilesRecursive(effectiveAccount.cookie, effectiveAccount.id, top.id, top.path, {
                maxDepth: 3,
                maxItems: 200,
              });
              allTransferred.push(...nested);
            } catch {
              // non-fatal
            }
          }
        }
      } else if (!isSandbox && effectiveAccount.driveType === 'baidu') {
        for (const top of savedFiles) {
          if (top.isDir) {
            try {
              const nested = await baiduClient.listBaiduFilesRecursive(effectiveAccount.cookie, effectiveAccount.id, top.path, {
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

      itemSteps.push(makeStep('转存到我的网盘', 'done', `已转存 ${allTransferred.length} 项到「${effectiveAccount.name}」的 ${savedFolderPath}`));

      // Clean ads (non-fatal: files are already saved to user's drive; never abort transfer/share if Baidu errno 132 blocks delete)
      let adsRemovedCount = 0;
      const removedAdNames: string[] = [];
      let adCleanSkippedNote = '';
      if (req.options.cleanAds) {
        const nonDirItems = allTransferred.filter((f) => !f.isDir);
        const adFiles = allTransferred.filter((f) => detectAdFile(f, settings).isAd);
        if (adFiles.length > 0 && nonDirItems.length > 0 && adFiles.length >= nonDirItems.length) {
          itemSteps.push(makeStep('清理他人广告', 'done', '检测到该分享本身即为主资源文件，已自动保护主文件免受误删'));
        } else if (adFiles.length > 0) {
          try {
            if (isSandbox) {
              sandbox.deleteSandboxFiles(effectiveAccount.id, adFiles.map((f) => f.id));
            } else if (effectiveAccount.driveType === 'quark') {
              await quarkClient.deleteQuarkFiles(effectiveAccount.cookie, adFiles.map((f) => f.id));
            } else if (effectiveAccount.driveType === 'baidu') {
              await baiduClient.deleteBaiduFiles(effectiveAccount.cookie, adFiles.map((f) => f.path));
            }
            adsRemovedCount = adFiles.length;
            removedAdNames.push(...adFiles.map((f) => f.name));
            const removedSet = new Set(adFiles.map((f) => f.id));
            savedFiles = savedFiles.filter((f) => !removedSet.has(f.id));
            savedTopFids = savedTopFids.filter((id) => !removedSet.has(id));
            allTransferred = allTransferred.filter((f) => !removedSet.has(f.id));
            itemSteps.push(makeStep('清理他人广告', 'done', `自动删掉 ${adsRemovedCount} 个广告文件`));
          } catch (cleanErr: any) {
            const rawReason = String(cleanErr?.message || '删除接口受限');
            adCleanSkippedNote = /132|安全验证/.test(rawReason)
              ? '清理广告已跳过（百度触发删除安全验证 errno: 132，文件已完整转存，可在网盘内完成删除验证后再清广告）'
              : `清理广告已跳过（${rawReason}），文件已完整转存`;
            itemSteps.push(makeStep('清理他人广告', 'skipped', adCleanSkippedNote));
          }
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
              accountId: effectiveAccount.id,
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
        } else if (effectiveAccount.driveType === 'quark') {
          try {
            const singleDir = savedFiles.length === 1 && savedFiles[0].isDir ? savedFiles[0] : null;
            const pFid = singleDir ? singleDir.id : savedFolderId;
            const pPath = singleDir ? singleDir.path : savedFolderPath;
            const names: string[] = [];
            for (const p of promoItems) {
              const up = await quarkClient.uploadQuarkBytes(effectiveAccount.cookie, pFid, p.fileName, p.bytes, p.mimeType, {
                accountId: effectiveAccount.id,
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
        } else if (effectiveAccount.driveType === 'baidu') {
          try {
            const singleDir = savedFiles.length === 1 && savedFiles[0].isDir ? savedFiles[0] : null;
            const targetPath = singleDir ? singleDir.path : savedFolderPath;
            const names: string[] = [];
            for (const p of promoItems) {
              const up = await baiduClient.uploadBaiduBytes(
                effectiveAccount.cookie,
                targetPath,
                p.fileName,
                p.bytes,
                p.mimeType,
                { accountId: effectiveAccount.id }
              );
              if (!singleDir) {
                savedFiles.push(up);
                savedTopFids.push(up.id);
              }
              allTransferred.push(up);
              names.push(up.name);
              insertedNames.add(up.name);
            }
            promoInsertedName = names.join(' + ');
            itemSteps.push(makeStep('植入我的推广素材', 'done', `已真实上传「${promoInsertedName}」到百度网盘`));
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
              sandbox.renameSandboxFile(effectiveAccount.id, p.fileId, p.newName);
            } else if (effectiveAccount.driveType === 'quark') {
              await quarkClient.renameQuarkFile(effectiveAccount.cookie, p.fileId, p.newName);
            } else if (effectiveAccount.driveType === 'baidu') {
              const tf = allTransferred.find((f) => f.id === p.fileId);
              if (tf?.path) await baiduClient.renameBaiduFile(effectiveAccount.cookie, tf.path, p.newName);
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

      // Create secondary share (graceful degradation on share failure)
      let newShareId: string | null = null;
      let newShareUrl: string | null = null;
      let newPasscode = (req.options.sharePasscode || '').trim();
      let shareDegraded = false;
      let shareErrorMessage = '';

      if (req.options.createShare) {
        try {
          let remoteShareId = '';
          if (isSandbox) {
            const sh = sandbox.sandboxCreateShare(effectiveAccount.driveType, resourceTitle, newPasscode);
            newShareUrl = sh.shareUrl;
            newPasscode = sh.passcode;
          } else if (effectiveAccount.driveType === 'quark') {
            const fids = savedTopFids.length > 0 ? savedTopFids : savedFiles.map((f) => f.id);
            const sh = await quarkClient.createQuarkShare(
              effectiveAccount.cookie,
              fids,
              resourceTitle,
              newPasscode,
              settings.defaultShareExpireDays
            );
            newShareUrl = sh.shareUrl;
            newPasscode = sh.passcode;
            remoteShareId = sh.shareId;
          } else if (effectiveAccount.driveType === 'baidu') {
            const fids = savedTopFids.length > 0 ? savedTopFids : savedFiles.map((f) => f.id);
            const sh = await baiduClient.createBaiduShare(
              effectiveAccount.cookie,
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
              accountId: effectiveAccount.id,
              accountName: effectiveAccount.name,
              driveType: effectiveAccount.driveType,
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
        } catch (shareErr: any) {
          shareDegraded = true;
          totalShareDegraded++;
          shareErrorMessage = shareErr?.message || '分享接口受限或频率超限';
          itemSteps.push(
            makeStep(
              '生成我的新分享链接',
              'failed',
              `文件已成功转存到目标目录 ${savedFolderPath}，但生成分享链接受限：${shareErrorMessage}`
            )
          );
        }
      } else {
        itemSteps.push(makeStep('生成我的新分享链接', 'skipped', '当前为「仅一键转存」模式，已跳过生成分享'));
      }

      succeeded++;
      totalAdsRemoved += adsRemovedCount;
      if (promoInsertedName) totalPromoInserted++;
      totalRenamed += renamedCount;

      const baseMessage = !req.options.createShare
        ? `文件已成功转存到「${effectiveAccount.name}」的 ${savedFolderPath}（仅转存模式）`
        : shareDegraded
        ? `文件已成功转存到目标目录 ${savedFolderPath}，但生成分享链接受限：${shareErrorMessage}`
        : '转链完成！已生成你的专属分享链接';
      const itemMessage = adCleanSkippedNote ? `${baseMessage}；注：${adCleanSkippedNote}` : baseMessage;

      store.transferRecords.unshift({
        id: genId('tr'),
        mode: recordMode,
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: resourceTitle,
        targetAccountId: effectiveAccount.id,
        targetAccountName: effectiveAccount.name,
        targetDirPath: savedFolderPath,
        status: 'success',
        message: itemMessage,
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
        message: itemMessage,
        transferSucceeded: true,
        shareDegraded,
        ...(shareDegraded ? { shareErrorMessage } : {}),
        targetAccountId: effectiveAccount.id,
        targetAccountName: effectiveAccount.name,
        targetDrive: effectiveAccount.driveType,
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
      store.transferRecords.unshift({
        id: genId('tr'),
        mode: recordMode,
        sourceUrl: link.url,
        sourceDrive: link.driveType,
        title: link.label,
        targetAccountId: effectiveAccount.id,
        targetAccountName: effectiveAccount.name,
        targetDirPath: itemTargetDirPath,
        status: 'failed',
        message: msg,
        savedFileCount: 0,
        newShareUrl: null,
        newPasscode: '',
        createdAt: new Date().toISOString(),
      });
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
        targetDrive: effectiveAccount.driveType,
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
  const summary =
    !req.options.createShare && succeeded > 0
      ? `一键转存完成：成功 ${succeeded}/${linksToProcess.length} 条，已存至目标目录（未生成分享链接）`
      : totalShareDegraded > 0
      ? `本次共处理 ${linksToProcess.length} 条：成功转存 ${succeeded} 条，新出分享 ${totalSharesCreated} 条，另有 ${totalShareDegraded} 条已转存但建分享受限`
      : `本次共处理 ${linksToProcess.length} 条：成功 ${succeeded} 条，清理广告 ${totalAdsRemoved} 个，植入推广 ${totalPromoInserted} 次，新出分享 ${totalSharesCreated} 条`;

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
