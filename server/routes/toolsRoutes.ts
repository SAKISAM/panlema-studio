import { Router, type NextFunction, type Request, type Response } from 'express';
import type { DriveFileItem } from '../../shared/types.js';
import { db, getSettings, writeSystemLog } from '../db.js';
import { applyAdvancedRename, detectAdFile } from '../utils/adCleaner.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';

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
    } else {
      throw new FriendlyError('该真实网盘暂不支持在线扫描，请使用夸克真实号或体验沙盒账号', 400);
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
    const fileNames: string[] = Array.isArray(req.body?.fileNames) ? req.body.fileNames : [];
    const dirPath = String(req.body?.path || '/');

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (fileIds.length === 0) throw new FriendlyError('请至少勾选一个要清理的广告文件', 400);

    let removedCount = 0;
    if (account.mode === 'sandbox') {
      removedCount = sandbox.deleteSandboxFiles(account.id, fileIds);
    } else if (account.drive_type === 'quark') {
      await quarkAdapter.deleteFiles(account.cookie, fileIds);
      removedCount = fileIds.length;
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

// ── 2. Standalone AdAdd: Multi-Folder Promo Insertion ────────────────────────
toolsRouter.post(
  '/tools/ad-add/execute',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const targetFolderIds: string[] = Array.isArray(req.body?.targetFolderIds)
      ? req.body.targetFolderIds
      : ['root'];
    const fileName = String(req.body?.fileName || '').trim();
    const content = String(req.body?.content || '');
    const recursive = Boolean(req.body?.recursive);

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (!fileName) throw new FriendlyError('请先填写或选择一个推广模板文件名', 400);
    if (targetFolderIds.length === 0) throw new FriendlyError('请至少选择一个目标文件夹', 400);
    if (account.mode !== 'sandbox' && account.drive_type !== 'quark') {
      throw new FriendlyError('真实网盘批量植入文本推广文件目前支持夸克真实账号，其他网盘请通过官方客户端放置推广模板', 400);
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
    } else {
      const rootDirs = await quarkAdapter.listFiles(account.cookie, account.id, '0', '/');
      const rootDirMap = new Map(rootDirs.filter((d) => d.isDir).map((d) => [d.id, d]));
      for (const rawFid of targetFolderIds) {
        const fid = rawFid === 'root' ? '0' : rawFid;
        const basePath = fid === '0' ? '/' : rootDirMap.get(fid)?.path || `/${fid}`;
        targetFolders.set(fid, { id: fid, path: basePath });
        if (recursive) {
          const sub = (await quarkAdapter.listFilesRecursive(account.cookie, account.id, fid, basePath, { maxDepth: 2, maxItems: 60 })).filter((f) => f.isDir);
          for (const s of sub) {
            targetFolders.set(s.id, { id: s.id, path: s.path });
          }
        }
      }
    }

    const insertedPaths: string[] = [];
    for (const folder of targetFolders.values()) {
      if (account.mode === 'sandbox') {
        const created = sandbox.createSandboxFile({
          accountId: account.id,
          parentId: folder.id,
          parentPath: folder.path,
          name: fileName,
          sizeBytes: Math.max(64, Buffer.byteLength(content, 'utf8')),
          mimeType: 'text/plain',
          content,
        });
        insertedPaths.push(created.path);
      } else {
        const uploaded = await quarkAdapter.uploadSmallFile(
          account.cookie,
          account.id,
          folder.id,
          folder.path,
          fileName,
          content || '感谢保存本资源！',
          'text/plain'
        );
        insertedPaths.push(uploaded.path);
      }
    }

    const summary = `广告植入完成！已将「${fileName}」批量植入到 ${insertedPaths.length} 个目录`;
    saveTaskRecord({
      type: 'ad_insert',
      title: `批量广告植入：${fileName} (${insertedPaths.length} 个目录)`,
      status: 'success',
      summary,
      steps: [
        {
          title: recursive ? '递归遍历子目录并植入' : '顶层目录批量植入',
          status: 'done',
          detail: insertedPaths.slice(0, 5).join('、'),
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { insertedCount: insertedPaths.length, fileName },
    });
    writeSystemLog('success', 'ad_add', summary);
    res.json({
      insertedCount: insertedPaths.length,
      insertedPaths,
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
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const items: Array<{ fileId: string; newName: string; originalName?: string }> =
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
