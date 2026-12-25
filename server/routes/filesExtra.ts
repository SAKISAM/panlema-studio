import { Router, type NextFunction, type Request, type Response } from 'express';
import type { DriveFileItem, OriginalDirBookmark, UploadRecord } from '../../shared/types.js';
import { db, genId, writeSystemLog } from '../db.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as ucAdapter from '../adapters/uc.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';

export const filesExtraRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

function getAccountNameMap(): Map<string, { name: string; driveType: string }> {
  const rows = db.prepare('SELECT id, name, drive_type FROM accounts').all() as Array<{
    id: string;
    name: string;
    drive_type: string;
  }>;
  return new Map(rows.map((r) => [r.id, { name: r.name, driveType: r.drive_type }]));
}

// List directories for pickers (supports arbitrary nested levels via parentId / parentPath for Quark, Baidu, UC, and Sandbox)
filesExtraRouter.get(
  '/accounts/:id/directories',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const rawParentId = String(req.query.parentId || '').trim();
    const rawParentPath = String(req.query.parentPath || req.query.path || '').trim();
    const hasLevelParams = Boolean(rawParentId || rawParentPath);

    if (account.mode === 'sandbox') {
      if (hasLevelParams) {
        const pid = rawParentId || 'root';
        const childDirs = sandbox
          .listSandboxFiles(account.id, pid)
          .filter((f) => f.isDir)
          .map((d) => ({ id: d.id, name: d.name, path: d.path, parentId: d.parentId }));
        res.json({
          directories: childDirs,
          parentId: pid,
          parentPath: rawParentPath || '/',
        });
        return;
      }
      const dirs = sandbox.listSandboxDirectories(account.id);
      res.json({
        directories: [
          { id: 'root', name: '全部文件 (根目录)', path: '/', parentId: '' },
          ...dirs.map((d) => ({ id: d.id, name: d.name, path: d.path, parentId: d.parentId })),
        ],
        parentId: 'root',
        parentPath: '/',
      });
      return;
    }

    if (account.drive_type === 'quark') {
      const qParent = !rawParentId || rawParentId === 'root' ? '0' : rawParentId;
      const qPath = !rawParentPath || rawParentPath === 'root' ? '/' : rawParentPath;
      const items = await quarkAdapter.listFiles(account.cookie, account.id, qParent, qPath);
      const dirs = items
        .filter((f) => f.isDir)
        .map((d) => ({ id: d.id, name: d.name, path: d.path, parentId: d.parentId }));
      res.json({
        directories: hasLevelParams
          ? dirs
          : [{ id: '0', name: '全部文件 (根目录)', path: '/', parentId: '' }, ...dirs],
        parentId: qParent,
        parentPath: qPath,
      });
      return;
    }

    if (account.drive_type === 'uc') {
      const ucParent = !rawParentId || rawParentId === 'root' ? '0' : rawParentId;
      const ucPath = !rawParentPath || rawParentPath === 'root' ? '/' : rawParentPath;
      const items = await ucAdapter.listFiles(account.cookie, account.id, ucParent, ucPath);
      const dirs = items
        .filter((f) => f.isDir)
        .map((d) => ({ id: d.id, name: d.name, path: d.path, parentId: d.parentId }));
      res.json({
        directories: hasLevelParams
          ? dirs
          : [{ id: '0', name: '全部文件 (根目录)', path: '/', parentId: '' }, ...dirs],
        parentId: ucParent,
        parentPath: ucPath,
      });
      return;
    }

    if (account.drive_type === 'baidu') {
      const bdPath = rawParentPath
        ? rawParentPath === 'root'
          ? '/'
          : rawParentPath
        : rawParentId && rawParentId.startsWith('/')
        ? rawParentId
        : '/';
      const items = await baiduAdapter.listFiles(account.cookie, account.id, bdPath);
      const dirs = items
        .filter((f) => f.isDir)
        .map((d) => ({ id: d.id, name: d.name, path: d.path, parentId: d.parentId }));
      res.json({
        directories: hasLevelParams
          ? dirs
          : [{ id: '/', name: '全部文件 (根目录)', path: '/', parentId: '' }, ...dirs],
        parentId: bdPath,
        parentPath: bdPath,
      });
      return;
    }

    res.json({
      directories: hasLevelParams
        ? []
        : [{ id: 'root', name: '全部文件 (根目录)', path: '/', parentId: '' }],
      parentId: rawParentId || 'root',
      parentPath: rawParentPath || '/',
    });
  })
);

// Shared create directory handler (mounted on both /mkdir and /directories)
const handleCreateDirectory: AsyncHandler = async (req, res) => {
  const account = getAccountRow(String(req.params.id));
  if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

  const parentId = String(req.body?.parentId || 'root');
  const parentPath = String(req.body?.parentPath || '/');
  const name = String(req.body?.name || '').trim();
  if (!name) throw new FriendlyError('请输入新文件夹名称', 400);

  if (account.mode === 'sandbox') {
    const folder = sandbox.createSandboxFolder(account.id, parentId, parentPath, name);
    writeSystemLog('info', 'files', `新建文件夹：${account.name} ${folder.path}`);
    res.status(201).json({ folder, message: `已创建文件夹「${folder.name}」` });
    return;
  }

  if (account.drive_type === 'quark') {
    const qParent = parentId === 'root' || !parentId ? '0' : parentId;
    const created = await quarkAdapter.createFolder(account.cookie, qParent, name);
    const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
    const folder: DriveFileItem = {
      id: created.fid,
      accountId: account.id,
      parentId: qParent,
      name: created.name,
      path: `${normalizedBase}/${created.name}`,
      isDir: true,
      sizeBytes: 0,
      mimeType: 'inode/directory',
      updatedAt: new Date().toISOString(),
    };
    writeSystemLog('info', 'files', `真实夸克新建文件夹：${account.name} ${folder.path}`);
    res.status(201).json({ folder, message: `已在夸克云端创建文件夹「${folder.name}」` });
    return;
  }

  if (account.drive_type === 'uc') {
    const ucParent = parentId === 'root' || !parentId ? '0' : parentId;
    const created = await ucAdapter.createDirectory(account.cookie, ucParent, name);
    const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
    const folder: DriveFileItem = {
      id: created.fid,
      accountId: account.id,
      parentId: ucParent,
      name: created.name,
      path: `${normalizedBase}/${created.name}`,
      isDir: true,
      sizeBytes: 0,
      mimeType: 'inode/directory',
      updatedAt: new Date().toISOString(),
    };
    writeSystemLog('info', 'files', `真实 UC 新建文件夹：${account.name} ${folder.path}`);
    res.status(201).json({ folder, message: `已在 UC 网盘云端创建文件夹「${folder.name}」` });
    return;
  }

  if (account.drive_type === 'baidu') {
    const created = await baiduAdapter.createDirectory(account.cookie, parentPath, name);
    const folder: DriveFileItem = {
      id: created.id,
      accountId: account.id,
      parentId: parentPath || '/',
      name: created.name,
      path: created.path,
      isDir: true,
      sizeBytes: 0,
      mimeType: 'inode/directory',
      updatedAt: new Date().toISOString(),
    };
    writeSystemLog('info', 'files', `真实百度新建文件夹：${account.name} ${folder.path}`);
    res.status(201).json({ folder, message: `已在百度网盘云端创建文件夹「${folder.name}」` });
    return;
  }

  throw new FriendlyError(
    '当前真实网盘暂不支持在线新建目录，请在夸克、UC、百度真实账号或对应官方客户端操作',
    400
  );
};

// Create folder (both /mkdir and RESTful /directories)
filesExtraRouter.post('/accounts/:id/mkdir', wrap(handleCreateDirectory));
filesExtraRouter.post('/accounts/:id/directories', wrap(handleCreateDirectory));

// Batch delete files
filesExtraRouter.post(
  '/accounts/:id/files/delete',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const filePaths: string[] = Array.isArray(req.body?.filePaths) ? req.body.filePaths : [];
    if (fileIds.length === 0 && filePaths.length === 0) throw new FriendlyError('请先勾选要删除的文件或文件夹', 400);

    if (account.mode === 'sandbox') {
      const deleted = sandbox.deleteSandboxFiles(account.id, fileIds);
      writeSystemLog('warn', 'files', `删除文件：${account.name} 共 ${deleted} 项`);
      res.json({ deletedCount: deleted, message: `已删除 ${deleted} 个文件/文件夹` });
      return;
    }

    if (account.drive_type === 'quark') {
      await quarkAdapter.deleteFiles(account.cookie, fileIds);
      writeSystemLog('warn', 'files', `真实夸克账号删除文件：${account.name} 共 ${fileIds.length} 项`);
      res.json({ deletedCount: fileIds.length, message: `已删除 ${fileIds.length} 个夸克网盘文件` });
      return;
    }

    if (account.drive_type === 'baidu') {
      const pathsToDelete =
        filePaths.length > 0 ? filePaths : fileIds.filter((id) => id.startsWith('/'));
      if (pathsToDelete.length === 0) {
        throw new FriendlyError('删除百度网盘文件需要提供完整文件路径（filePaths）', 400);
      }
      const deleted = await baiduAdapter.deleteFiles(account.cookie, pathsToDelete);
      writeSystemLog('warn', 'files', `真实百度账号删除文件：${account.name} 共 ${deleted} 项`);
      res.json({ deletedCount: deleted, message: `已删除 ${deleted} 个百度网盘文件` });
      return;
    }

    throw new FriendlyError('当前真实网盘暂不支持直接删除操作', 400);
  })
);

// Move or copy files within same account
filesExtraRouter.post(
  '/accounts/:id/files/move',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const filePaths: string[] = Array.isArray(req.body?.filePaths) ? req.body.filePaths : [];
    const targetDirPath = String(req.body?.targetDirPath || '/').trim() || '/';
    if (fileIds.length === 0 && filePaths.length === 0) throw new FriendlyError('请先选择要移动的文件', 400);

    if (account.mode === 'sandbox') {
      const result = sandbox.moveOrCopySandboxFiles({
        accountId: account.id,
        fileIds,
        targetDirPath,
        mode: 'move',
      });
      writeSystemLog('info', 'files', `移动文件：${result.count} 项 → ${result.targetFolderPath}`);
      res.json({
        movedCount: result.count,
        targetFolderPath: result.targetFolderPath,
        message: `已将 ${result.count} 项移动到 ${result.targetFolderPath}`,
      });
      return;
    }

    if (account.drive_type === 'quark') {
      const ensured = await quarkAdapter.ensureFolderPath(account.cookie, account.id, targetDirPath);
      const count = await quarkAdapter.moveFiles(account.cookie, fileIds, ensured.fid);
      writeSystemLog('info', 'files', `真实夸克移动文件：${count} 项 → ${ensured.path}`);
      res.json({
        movedCount: count,
        targetFolderPath: ensured.path,
        message: `已在夸克云端将 ${count} 项移动到 ${ensured.path}`,
      });
      return;
    }

    if (account.drive_type === 'baidu') {
      const pathsToMove =
        filePaths.length > 0 ? filePaths : fileIds.filter((id) => id.startsWith('/'));
      if (pathsToMove.length === 0) {
        throw new FriendlyError('移动百度网盘文件需要提供完整文件路径（filePaths）', 400);
      }
      const ensured = await baiduAdapter.ensureFolderPath(account.cookie, account.id, targetDirPath);
      const count = await baiduAdapter.moveFiles(account.cookie, pathsToMove, ensured.path);
      writeSystemLog('info', 'files', `真实百度移动文件：${count} 项 → ${ensured.path}`);
      res.json({
        movedCount: count,
        targetFolderPath: ensured.path,
        message: `已在百度云端将 ${count} 项移动到 ${ensured.path}`,
      });
      return;
    }

    throw new FriendlyError('当前真实网盘暂不支持在线移动文件，请使用夸克/百度真实账号或官方客户端', 400);
  })
);

filesExtraRouter.post(
  '/accounts/:id/files/copy',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const targetDirPath = String(req.body?.targetDirPath || '/').trim() || '/';
    if (fileIds.length === 0) throw new FriendlyError('请先选择要复制的文件', 400);
    if (account.mode !== 'sandbox') {
      throw new FriendlyError('夸克网页端接口暂不开放同盘直接复制（支持移动/改名/删文件/转存分享），如需多份副本可通过分享转存或官方客户端操作', 400);
    }

    const result = sandbox.moveOrCopySandboxFiles({
      accountId: account.id,
      fileIds,
      targetDirPath,
      mode: 'copy',
    });
    writeSystemLog('info', 'files', `复制文件：${result.count} 项 → ${result.targetFolderPath}`);
    res.json({
      copiedCount: result.count,
      targetFolderPath: result.targetFolderPath,
      message: `已将 ${result.count} 项复制到 ${result.targetFolderPath}`,
    });
  })
);

// File Info & Online Preview
filesExtraRouter.get(
  '/accounts/:id/files/:fileId/info',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    const fileId = String(req.params.fileId);

    let file: DriveFileItem | null = null;
    if (account.mode === 'sandbox') {
      file = sandbox.getSandboxFileById(fileId);
    }

    if (!file) {
      // Fallback metadata for real drive items passed via query
      const name = String(req.query.name || '网盘文件');
      const filePath = String(req.query.path || '/');
      const sizeBytes = Number(req.query.sizeBytes || 0);
      const mimeType = String(req.query.mimeType || 'application/octet-stream');
      file = {
        id: fileId,
        accountId: account.id,
        parentId: 'root',
        name,
        path: filePath,
        isDir: req.query.isDir === '1',
        sizeBytes,
        mimeType,
        updatedAt: new Date().toISOString(),
      };
    }

    let previewType: 'text' | 'video' | 'image' | 'pdf' | 'archive' | 'folder' | 'other' = 'other';
    let previewText = file.content || '';
    let previewImageUrl = '';
    if (file.isDir) {
      previewType = 'folder';
    } else if (/\.(txt|md|srt|ass|json|csv|url|log)$/i.test(file.name)) {
      previewType = 'text';
      if (!previewText) {
        previewText = `【在线文本预览】\n文件名：${file.name}\n路径：${file.path}\n\n此文件为文本/字幕类文件，可直接在线核对是否包含他人联系方式或广告链接。`;
      }
    } else if (/\.(mp4|mkv|avi|mov|flv)$/i.test(file.name)) {
      previewType = 'video';
    } else if (/\.(jpg|jpeg|png|gif|webp)$/i.test(file.name)) {
      previewType = 'image';
      if (file.content && file.content.startsWith('/api/promo/assets/')) {
        previewImageUrl = file.content;
      }
    } else if (/\.pdf$/i.test(file.name)) {
      previewType = 'pdf';
    } else if (/\.(zip|rar|7z|tar)$/i.test(file.name)) {
      previewType = 'archive';
    }

    res.json({
      file,
      accountName: account.name,
      previewType,
      previewText,
      previewImageUrl,
      sha1Mock: `sha1_${file.id.replace(/[^a-z0-9]/gi, '').slice(0, 12)}`,
    });
  })
);

// ── Original Directories (Native Directory Bookmarks) ────────────────────────
filesExtraRouter.get('/original-dirs', (_req, res) => {
  const accMap = getAccountNameMap();
  const rows = db.prepare('SELECT * FROM original_dirs ORDER BY created_at DESC').all() as Array<any>;
  const dirs: OriginalDirBookmark[] = rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountName: accMap.get(r.account_id)?.name || '未知账号',
    label: r.label,
    dirPath: r.dir_path,
    dirId: r.dir_id,
    category: r.category,
    note: r.note,
    createdAt: r.created_at,
  }));
  res.json({ dirs });
});

filesExtraRouter.post('/original-dirs', (req, res) => {
  const accountId = String(req.body?.accountId || '').trim();
  const label = String(req.body?.label || '').trim();
  const dirPath = String(req.body?.dirPath || '/').trim() || '/';
  const dirId = String(req.body?.dirId || 'root').trim() || 'root';
  const category = String(req.body?.category || '常用目录').trim();
  const note = String(req.body?.note || '').trim();

  if (!accountId || !label) {
    res.status(400).json({ error: '请选择账号并填写目录别名' });
    return;
  }
  const id = genId('od');
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO original_dirs (id, account_id, label, dir_path, dir_id, category, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, accountId, label, dirPath, dirId, category, note, now);

  res.status(201).json({
    dir: { id, accountId, label, dirPath, dirId, category, note, createdAt: now },
    message: `已将「${label}」加入原生目录收藏`,
  });
});

filesExtraRouter.delete('/original-dirs/:id', (req, res) => {
  db.prepare('DELETE FROM original_dirs WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── Local Uploads & Upload Records ───────────────────────────────────────────
filesExtraRouter.get('/uploads', (_req, res) => {
  const accMap = getAccountNameMap();
  const rows = db.prepare('SELECT * FROM upload_records ORDER BY created_at DESC LIMIT 80').all() as Array<any>;
  const records: UploadRecord[] = rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountName: accMap.get(r.account_id)?.name || '未知账号',
    driveType: (accMap.get(r.account_id)?.driveType as any) || 'quark',
    targetDirPath: r.target_dir_path,
    fileName: r.file_name,
    sizeBytes: Number(r.size_bytes || 0),
    mimeType: r.mime_type,
    progress: Number(r.progress || 0),
    status: r.status,
    message: r.message,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
  }));
  res.json({ records });
});

filesExtraRouter.post(
  '/uploads',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '').trim();
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源').trim() || '/我的推广资源';
    const targetDirId = String(req.body?.targetDirId || '').trim();
    const filesInput: Array<{
      name: string;
      sizeBytes?: number;
      mimeType?: string;
      content?: string;
      contentBase64?: string;
    }> = Array.isArray(req.body?.files) ? req.body.files : [];

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('请选择要上传到的网盘账号', 404);
    if (filesInput.length === 0) throw new FriendlyError('请先选择至少一个要上传的文件', 400);

    const now = new Date().toISOString();
    const createdRecords: UploadRecord[] = [];
    let realTargetFolder: { fid: string; path: string } | null = null;

    if (account.mode === 'real') {
      if (account.drive_type !== 'quark' && account.drive_type !== 'baidu') {
        throw new FriendlyError(
          `当前仅支持夸克/百度真实账号的云端直传（单文件 ≤ 25 MB），其他网盘请使用官方客户端上传`,
          400
        );
      }
      const hasRealPayload = filesInput.every(
        (f) => typeof f.contentBase64 === 'string' || typeof f.content === 'string'
      );
      if (!hasRealPayload) {
        throw new FriendlyError(
          '网页直传需要读取文件内容（支持图片/PDF/文档/压缩包/文本等 ≤ 25 MB 文件直传；超大文件请使用网盘官方客户端上传，本系统绝不伪造成功记录）',
          400
        );
      }
      if (account.drive_type === 'quark') {
        realTargetFolder =
          targetDirId && targetDirId !== 'root'
            ? { fid: targetDirId, path: targetDirPath }
            : await quarkAdapter.ensureFolderPath(account.cookie, account.id, targetDirPath);
      } else {
        const bdEnsured = await baiduAdapter.ensureFolderPath(account.cookie, account.id, targetDirPath);
        realTargetFolder = { fid: bdEnsured.id, path: bdEnsured.path };
      }
    }

    for (const f of filesInput) {
      const name = String(f.name || '').trim();
      if (!name) continue;
      const mimeType = String(f.mimeType || 'application/octet-stream');
      const id = genId('upl');
      const rawBuf =
        typeof f.contentBase64 === 'string'
          ? Buffer.from(
              f.contentBase64.includes(',') ? f.contentBase64.slice(f.contentBase64.indexOf(',') + 1) : f.contentBase64,
              'base64'
            )
          : Buffer.from(String(f.content ?? ''), 'utf8');
      let sizeBytes = Math.max(0, Number(f.sizeBytes ?? rawBuf.length));
      let msg = '';

      if (account.mode === 'sandbox') {
        const folder = sandbox.ensureSandboxFolderPath(account.id, targetDirPath);
        sandbox.createSandboxFile({
          accountId: account.id,
          parentId: folder.id,
          parentPath: folder.path,
          name,
          sizeBytes: Math.max(1, sizeBytes || rawBuf.length),
          mimeType,
          content: f.content || '',
        });
        msg = `已上传至体验沙盒 ${targetDirPath}`;
      } else if (account.drive_type === 'baidu') {
        const uploaded = await baiduAdapter.uploadFile(
          account.cookie,
          realTargetFolder!.path,
          name,
          rawBuf,
          { mimeType, accountId: account.id }
        );
        sizeBytes = uploaded.sizeBytes;
        msg = `已真实上传至百度云端 ${uploaded.path}`;
      } else {
        const uploaded = await quarkAdapter.uploadFile(
          account.cookie,
          realTargetFolder!.fid,
          name,
          rawBuf,
          { mimeType, accountId: account.id, parentPath: realTargetFolder!.path }
        );
        sizeBytes = uploaded.sizeBytes;
        msg = `已真实上传至夸克云端 ${uploaded.path} (fid: ${uploaded.id})`;
      }

      db.prepare(
        `INSERT INTO upload_records (id, account_id, target_dir_path, file_name, size_bytes, mime_type, progress, status, message, created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, 100, 'success', ?, ?, ?)`
      ).run(id, account.id, realTargetFolder ? realTargetFolder.path : targetDirPath, name, sizeBytes, mimeType, msg, now, now);

      createdRecords.push({
        id,
        accountId: account.id,
        accountName: account.name,
        driveType: account.drive_type,
        targetDirPath: realTargetFolder ? realTargetFolder.path : targetDirPath,
        fileName: name,
        sizeBytes,
        mimeType,
        progress: 100,
        status: 'success',
        message: msg,
        createdAt: now,
        finishedAt: now,
      });
    }

    saveTaskRecord({
      type: 'upload',
      title: `本地上传 ${createdRecords.length} 个文件 → ${account.name}`,
      status: 'success',
      summary: `成功上传 ${createdRecords.length} 个文件到 ${targetDirPath}`,
      steps: [
        {
          title: '分片上传并校验',
          status: 'done',
          detail: createdRecords.map((r) => r.fileName).join('、'),
          timestamp: now,
        },
      ],
      stats: { count: createdRecords.length, targetDirPath },
    });

    writeSystemLog('success', 'upload', `本地上传完成：${createdRecords.length} 个文件 → ${account.name} ${targetDirPath}`);
    res.status(201).json({
      records: createdRecords,
      message: `已成功上传 ${createdRecords.length} 个文件到 ${targetDirPath}`,
    });
  })
);

filesExtraRouter.delete('/uploads/:id', (req, res) => {
  db.prepare('DELETE FROM upload_records WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});
