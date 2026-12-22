import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { DriveFileItem, PromoInsertMode } from '../../shared/types.js';
import { db, getSettings, writeSystemLog } from '../db.js';
import { applyAdvancedRename, detectAdFile } from '../utils/adCleaner.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';
import { requireVip } from '../services/license.js';
import {
  getMimeByFilename,
  resolvePromoAssetFilePath,
  resolvePromoItemsToInsert,
  saveUploadedPromoImage,
} from '../services/promoAssets.js';

export const toolsRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ── 1. Standalone AdRemove: Scan first -> Confirm Execute ────────────────────
toolsRouter.post(
  '/tools/ad-remove/scan',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');
    const recursive = req.body?.recursive !== false;

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const settings = getSettings();
    let files: DriveFileItem[] = [];

    if (account.mode === 'sandbox') {
      files = recursive
        ? sandbox.listAllSandboxFilesInSubtree(account.id, parentId)
        : sandbox.listSandboxFiles(account.id, parentId);
    } else if (account.drive_type === 'quark') {
      const qParent = parentId === 'root' ? '0' : parentId;
      files = recursive
        ? await quarkAdapter.listFilesRecursive(account.cookie, account.id, qParent, dirPath)
        : await quarkAdapter.listFiles(account.cookie, account.id, qParent, dirPath);
    } else if (account.drive_type === 'baidu') {
      files = recursive
        ? await baiduAdapter.listFilesRecursive(account.cookie, account.id, dirPath)
        : await baiduAdapter.listFiles(account.cookie, account.id, dirPath);
    } else {
      throw new FriendlyError('该真实网盘暂不支持在线扫描，请使用夸克/百度真实号或体验沙盒账号', 400);
    }

    const candidates = files
      .filter((f) => !f.isDir)
      .map((f) => {
        const detection = detectAdFile(f, settings);
        return { ...f, isAdSuspect: detection.isAd, adReason: detection.reason };
      })
      .filter((f) => f.isAdSuspect);

    res.json({
      scannedCount: files.length,
      adFiles: candidates,
      message:
        candidates.length > 0
          ? `扫描了 ${files.length} 项，发现 ${candidates.length} 个疑似广告文件，请勾选核对后再执行清理`
          : `扫描了 ${files.length} 项，目录非常干净，没有发现广告文件！`,
    });
  })
);

toolsRouter.post(
  '/tools/ad-remove/execute',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const filePaths: string[] = Array.isArray(req.body?.filePaths) ? req.body.filePaths : [];
    const fileNames: string[] = Array.isArray(req.body?.fileNames) ? req.body.fileNames : [];
    const dirPath = String(req.body?.path || '/');

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (fileIds.length === 0 && filePaths.length === 0) throw new FriendlyError('请至少勾选一个要清理的广告文件', 400);

    let removedCount = 0;
    if (account.mode === 'sandbox') {
      removedCount = sandbox.deleteSandboxFiles(account.id, fileIds);
    } else if (account.drive_type === 'quark') {
      await quarkAdapter.deleteFiles(account.cookie, fileIds);
      removedCount = fileIds.length;
    } else if (account.drive_type === 'baidu') {
      const pathsToDelete =
        filePaths.length > 0
          ? filePaths
          : fileIds.filter((id) => id.startsWith('/'));
      if (pathsToDelete.length === 0) {
        throw new FriendlyError('删除百度网盘文件需要提供完整文件路径（filePaths）', 400);
      }
      removedCount = await baiduAdapter.deleteFiles(account.cookie, pathsToDelete);
    } else {
      throw new FriendlyError('当前真实网盘暂不支持删除操作', 400);
    }

    const summary = `广告清理完成！已从「${account.name}」(${dirPath}) 精准删除 ${removedCount} 个广告文件`;
    saveTaskRecord({
      type: 'ad_clean',
      title: `独立广告清理：${account.name}`,
      status: 'success',
      summary,
      steps: [
        {
          title: '核对并删除选中广告文件',
          status: 'done',
          detail: fileNames.length > 0 ? fileNames.slice(0, 6).join('、') : summary,
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { removedCount, dirPath },
    });
    writeSystemLog('success', 'ad_remove', summary);
    res.json({ removedCount, message: summary });
  })
);

// ── 2. Promo Image Asset Upload & Static Serving ─────────────────────────────
toolsRouter.post(
  '/promo/upload-image',
  requireVip('图片广告植入'),
  wrap(async (req, res) => {
    const fileName = String(req.body?.fileName || '扫码进资源群.png').trim();
    const base64 = String(req.body?.base64 || req.body?.dataUrl || '').trim();
    const mimeType = String(req.body?.mimeType || '').trim();
    const templateName = String(req.body?.templateName || '').trim();
    const saveAsTemplate = req.body?.saveAsTemplate !== false;
    const setAsDefault = Boolean(req.body?.setAsDefault);
    const position = req.body?.position === 'recursive' ? 'recursive' : 'top';

    const saved = saveUploadedPromoImage({
      fileName,
      base64,
      mimeType,
      templateName,
      saveAsTemplate,
      setAsDefault,
      position,
    });

    writeSystemLog('info', 'ad_add', `上传推广图片素材：${saved.fileName} (${Math.round(saved.sizeBytes / 1024)} KB)`);
    res.status(201).json({
      ...saved,
      message: `推广图片「${saved.fileName}」上传成功，可直接用于广告植入与一键转链！`,
    });
  })
);

toolsRouter.get('/promo/assets/:filename', (req, res) => {
  const filename = String(req.params.filename || '').trim();
  const fullPath = resolvePromoAssetFilePath(filename);
  if (!fullPath) {
    res.status(404).json({ error: '找不到该推广图片素材' });
    return;
  }
  res.setHeader('Content-Type', getMimeByFilename(fullPath));
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(fullPath);
});

toolsRouter.delete('/promo/assets/:filename', (req, res) => {
  const filename = String(req.params.filename || '').trim();
  const fullPath = resolvePromoAssetFilePath(filename);
  if (fullPath && fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
  res.json({ ok: true });
});

// ── 2b. Standalone AdAdd: Multi-Folder Text / Image / Both Promo Insertion ───
toolsRouter.post(
  '/tools/ad-add/execute',
  requireVip('广告植入工作台'),
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const targetFolderIds: string[] = Array.isArray(req.body?.targetFolderIds)
      ? req.body.targetFolderIds
      : ['root'];
    const targetFolderPaths: Record<string, string> =
      req.body?.targetFolderPaths && typeof req.body.targetFolderPaths === 'object'
        ? req.body.targetFolderPaths
        : {};
    const mode: PromoInsertMode =
      req.body?.mode === 'image' || req.body?.mode === 'both' ? req.body.mode : 'text';
    const fileName = String(req.body?.fileName || '').trim();
    const content = req.body?.content !== undefined ? String(req.body.content) : undefined;
    const imageAssets: Array<{ assetId: string; fileName?: string; mimeType?: string }> = Array.isArray(
      req.body?.imageAssets
    )
      ? req.body.imageAssets
      : [];
    const recursive = Boolean(req.body?.recursive);

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (targetFolderIds.length === 0) throw new FriendlyError('请至少选择一个目标文件夹', 400);
    if (account.mode !== 'sandbox' && account.drive_type !== 'quark' && account.drive_type !== 'baidu') {
      throw new FriendlyError('真实网盘批量植入推广文件目前支持夸克与百度真实账号，其他网盘请通过官方客户端放置推广模板', 400);
    }

    const settings = getSettings();
    const promoItems = resolvePromoItemsToInsert(settings, {
      mode,
      fileName: fileName || undefined,
      content,
      imageAssets: imageAssets.length > 0 ? imageAssets : undefined,
    });

    if (promoItems.length === 0) {
      throw new FriendlyError(
        mode === 'image'
          ? '请先上传或勾选至少一张推广图片（支持 PNG/JPG/WebP）'
          : '请先填写推广文件名或上传推广图片',
        400
      );
    }

    const targetFolders = new Map<string, { id: string; path: string }>();
    if (account.mode === 'sandbox') {
      for (const fid of targetFolderIds) {
        if (fid === 'root') {
          targetFolders.set('root', { id: 'root', path: '/' });
        } else {
          const dir = sandbox.getSandboxFileById(fid);
          if (dir && dir.isDir) {
            targetFolders.set(dir.id, { id: dir.id, path: dir.path });
            if (recursive) {
              const sub = sandbox.listAllSandboxFilesInSubtree(account.id, dir.id).filter((f) => f.isDir);
              for (const s of sub) {
                targetFolders.set(s.id, { id: s.id, path: s.path });
              }
            }
          }
        }
      }
    } else if (account.drive_type === 'quark') {
      const rootDirs = await quarkAdapter.listFiles(account.cookie, account.id, '0', '/');
      const rootDirMap = new Map(rootDirs.filter((d) => d.isDir).map((d) => [d.id, d]));
      for (const rawFid of targetFolderIds) {
        const fid = rawFid === 'root' ? '0' : rawFid;
        const basePath =
          fid === '0'
            ? '/'
            : targetFolderPaths[rawFid] || rootDirMap.get(fid)?.path || `/${fid}`;
        targetFolders.set(fid, { id: fid, path: basePath });
        if (recursive) {
          const sub = (await quarkAdapter.listFilesRecursive(account.cookie, account.id, fid, basePath, { maxDepth: 2, maxItems: 60 })).filter((f) => f.isDir);
          for (const s of sub) {
            targetFolders.set(s.id, { id: s.id, path: s.path });
          }
        }
      }
    } else if (account.drive_type === 'baidu') {
      for (const rawId of targetFolderIds) {
        const basePath =
          rawId === 'root' || rawId === '/'
            ? '/'
            : targetFolderPaths[rawId] || (rawId.startsWith('/') ? rawId : '/');
        targetFolders.set(basePath, { id: basePath, path: basePath });
        if (recursive) {
          const sub = (await baiduAdapter.listFilesRecursive(account.cookie, account.id, basePath, { maxDepth: 2, maxItems: 60 })).filter((f) => f.isDir);
          for (const s of sub) {
            targetFolders.set(s.path, { id: s.id, path: s.path });
          }
        }
      }
    }

    const insertedPaths: string[] = [];
    const insertedFiles: DriveFileItem[] = [];
    for (const folder of targetFolders.values()) {
      for (const promo of promoItems) {
        if (account.mode === 'sandbox') {
          const created = sandbox.createSandboxFile({
            accountId: account.id,
            parentId: folder.id,
            parentPath: folder.path,
            name: promo.fileName,
            sizeBytes: Math.max(1, promo.buffer.length),
            mimeType: promo.mimeType,
            content: promo.textContent,
          });
          insertedPaths.push(created.path);
          insertedFiles.push(created);
        } else if (account.drive_type === 'quark') {
          const uploaded = await quarkAdapter.uploadBuffer(
            account.cookie,
            folder.id,
            promo.fileName,
            promo.buffer,
            promo.mimeType,
            { accountId: account.id, parentPath: folder.path }
          );
          insertedPaths.push(uploaded.path);
          insertedFiles.push(uploaded);
        } else if (account.drive_type === 'baidu') {
          const uploaded = await baiduAdapter.uploadFile(
            account.cookie,
            folder.path,
            promo.fileName,
            promo.buffer,
            { mimeType: promo.mimeType, accountId: account.id }
          );
          insertedPaths.push(uploaded.path);
          insertedFiles.push(uploaded);
        }
      }
    }

    const insertedNamesSummary = promoItems.map((p) => p.fileName).join(' + ');
    const summary = `广告植入完成！已将「${insertedNamesSummary}」批量植入到 ${targetFolders.size} 个目录（共写入 ${insertedPaths.length} 个文件）`;
    saveTaskRecord({
      type: 'ad_insert',
      title: `批量广告植入：${insertedNamesSummary} (${targetFolders.size} 个目录)`,
      status: 'success',
      summary,
      steps: [
        {
          title: recursive ? '递归遍历子目录并植入' : '顶层目录批量植入',
          status: 'done',
          detail: insertedPaths.slice(0, 6).join('、'),
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { insertedCount: insertedPaths.length, mode, fileName: insertedNamesSummary },
    });
    writeSystemLog('success', 'ad_add', summary);
    res.json({
      insertedCount: insertedPaths.length,
      insertedPaths,
      insertedFiles,
      message: summary,
    });
  })
);

// ── 3. Standalone BatchRename: 5 Composable Rules Preview & Execute ──────────
toolsRouter.post(
  '/tools/batch-rename/preview',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');
    const recursive = Boolean(req.body?.recursive);

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const settings = getSettings();
    let files: DriveFileItem[] = [];
    if (account.mode === 'sandbox') {
      files = recursive
        ? sandbox.listAllSandboxFilesInSubtree(account.id, parentId)
        : sandbox.listSandboxFiles(account.id, parentId);
    } else if (account.drive_type === 'quark') {
      const qParent = parentId === 'root' ? '0' : parentId;
      files = recursive
        ? await quarkAdapter.listFilesRecursive(account.cookie, account.id, qParent, dirPath)
        : await quarkAdapter.listFiles(account.cookie, account.id, qParent, dirPath);
    } else if (account.drive_type === 'baidu') {
      files = recursive
        ? await baiduAdapter.listFilesRecursive(account.cookie, account.id, dirPath)
        : await baiduAdapter.listFiles(account.cookie, account.id, dirPath);
    } else {
      throw new FriendlyError('当前真实网盘暂不支持批量重命名预览', 400);
    }

    const preview = applyAdvancedRename(files, {
      applyCleanRules: req.body?.applyCleanRules !== false,
      cleanRules: settings.renameRules,
      findText: String(req.body?.findText || ''),
      replaceText: String(req.body?.replaceText || ''),
      regexPattern: String(req.body?.regexPattern || ''),
      regexReplacement: String(req.body?.regexReplacement || ''),
      prefix: String(req.body?.prefix || ''),
      suffix: String(req.body?.suffix || ''),
      normalizeEpisode: Boolean(req.body?.normalizeEpisode),
      episodeSeason: Number(req.body?.episodeSeason || 1),
    });

    res.json({
      preview,
      totalCount: preview.length,
      changedCount: preview.filter((p) => p.changed).length,
    });
  })
);

toolsRouter.post(
  '/tools/batch-rename/execute',
  requireVip('批量重命名工作台'),
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const items: Array<{ fileId: string; filePath?: string; newName: string; originalName?: string }> =
      Array.isArray(req.body?.items) ? req.body.items : [];

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (items.length === 0) throw new FriendlyError('没有可执行的改名项', 400);

    let renamed = 0;
    for (const item of items) {
      if (!item.fileId || !item.newName?.trim()) continue;
      if (account.mode === 'sandbox') {
        const ok = sandbox.renameSandboxFile(account.id, item.fileId, item.newName.trim());
        if (ok) renamed++;
      } else if (account.drive_type === 'quark') {
        await quarkAdapter.renameFile(account.cookie, item.fileId, item.newName.trim());
        renamed++;
      } else if (account.drive_type === 'baidu') {
        const targetPath = item.filePath || (item.fileId.startsWith('/') ? item.fileId : '');
        if (!targetPath) {
          throw new FriendlyError('百度网盘重命名需要提供文件完整路径（filePath）', 400);
        }
        await baiduAdapter.renameFile(account.cookie, targetPath, item.newName.trim());
        renamed++;
      }
    }

    const summary = `批量重命名完成！已按预览方案修改了 ${renamed} 个文件名`;
    saveTaskRecord({
      type: 'rename',
      title: `批量重命名：${account.name} (${renamed} 项)`,
      status: 'success',
      summary,
      steps: [
        {
          title: '应用 5 规则组合重命名方案',
          status: 'done',
          detail: summary,
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { renamed },
    });
    writeSystemLog('success', 'batch_rename', summary);
    res.json({ renamedCount: renamed, message: summary });
  })
);
