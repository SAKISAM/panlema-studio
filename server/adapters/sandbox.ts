import crypto from 'node:crypto';
import type { DriveFileItem, DriveType, ShareStatus } from '../../shared/types.js';
import { db, genId } from '../db.js';
import { DRIVE_NAMES } from '../utils/linkParser.js';
import type { CreateShareResult, LinkCheckResult, TransferResult } from './types.js';

interface SandboxFileRow {
  id: string;
  account_id: string;
  parent_id: string;
  name: string;
  path: string;
  is_dir: number;
  size_bytes: number;
  mime_type: string;
  content: string;
  created_at: string;
  updated_at: string;
}

function rowToFile(row: SandboxFileRow): DriveFileItem {
  return {
    id: row.id,
    accountId: row.account_id,
    parentId: row.parent_id,
    name: row.name,
    path: row.path,
    isDir: Boolean(row.is_dir),
    sizeBytes: Number(row.size_bytes || 0),
    mimeType: row.mime_type,
    content: row.content || undefined,
    updatedAt: row.updated_at,
  };
}

export function listSandboxFiles(accountId: string, parentId = 'root'): DriveFileItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM sandbox_files
       WHERE account_id = ? AND parent_id = ?
       ORDER BY is_dir DESC, updated_at DESC, name ASC`
    )
    .all(accountId, parentId) as unknown as SandboxFileRow[];
  return rows.map(rowToFile);
}

export function getSandboxFileById(fileId: string): DriveFileItem | null {
  const row = db
    .prepare('SELECT * FROM sandbox_files WHERE id = ?')
    .get(fileId) as unknown as SandboxFileRow | undefined;
  return row ? rowToFile(row) : null;
}

export function listAllSandboxFilesInSubtree(accountId: string, folderId: string): DriveFileItem[] {
  const direct = listSandboxFiles(accountId, folderId);
  const all: DriveFileItem[] = [...direct];
  for (const item of direct) {
    if (item.isDir) {
      all.push(...listAllSandboxFilesInSubtree(accountId, item.id));
    }
  }
  return all;
}

export function ensureSandboxFolderPath(accountId: string, rawPath: string): DriveFileItem {
  const segments = rawPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return {
      id: 'root',
      accountId,
      parentId: '',
      name: '全部文件',
      path: '/',
      isDir: true,
      sizeBytes: 0,
      mimeType: 'inode/directory',
      updatedAt: new Date().toISOString(),
    };
  }

  let currentParentId = 'root';
  let currentPath = '';
  let lastFolder: DriveFileItem | null = null;
  const now = new Date().toISOString();

  for (const seg of segments) {
    currentPath = `${currentPath}/${seg}`;
    const existing = db
      .prepare(
        'SELECT * FROM sandbox_files WHERE account_id = ? AND parent_id = ? AND name = ? AND is_dir = 1'
      )
      .get(accountId, currentParentId, seg) as unknown as SandboxFileRow | undefined;

    if (existing) {
      currentParentId = existing.id;
      lastFolder = rowToFile(existing);
    } else {
      const id = genId('dir');
      db.prepare(
        `INSERT INTO sandbox_files
         (id, account_id, parent_id, name, path, is_dir, size_bytes, mime_type, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, 'inode/directory', '', ?, ?)`
      ).run(id, accountId, currentParentId, seg, currentPath, now, now);

      currentParentId = id;
      lastFolder = {
        id,
        accountId,
        parentId: currentParentId,
        name: seg,
        path: currentPath,
        isDir: true,
        sizeBytes: 0,
        mimeType: 'inode/directory',
        updatedAt: now,
      };
    }
  }

  return lastFolder!;
}

export function createSandboxFile(params: {
  accountId: string;
  parentId: string;
  parentPath: string;
  name: string;
  sizeBytes: number;
  mimeType?: string;
  content?: string;
}): DriveFileItem {
  const now = new Date().toISOString();
  const normParent = params.parentPath === '/' ? '' : params.parentPath.replace(/\/+$/, '');
  const fullPath = `${normParent}/${params.name}`;

  // If file with exact name exists in same parent, update it cleanly
  const existing = db
    .prepare(
      'SELECT * FROM sandbox_files WHERE account_id = ? AND parent_id = ? AND name = ? AND is_dir = 0'
    )
    .get(params.accountId, params.parentId, params.name) as unknown as SandboxFileRow | undefined;

  if (existing) {
    db.prepare(
      'UPDATE sandbox_files SET size_bytes = ?, content = ?, updated_at = ? WHERE id = ?'
    ).run(params.sizeBytes, params.content || '', now, existing.id);
    return {
      ...rowToFile(existing),
      sizeBytes: params.sizeBytes,
      updatedAt: now,
    };
  }

  const id = genId('file');
  db.prepare(
    `INSERT INTO sandbox_files
     (id, account_id, parent_id, name, path, is_dir, size_bytes, mime_type, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.accountId,
    params.parentId,
    params.name,
    fullPath,
    params.sizeBytes,
    params.mimeType || 'application/octet-stream',
    params.content || '',
    now,
    now
  );

  // Update account used_bytes
  db.prepare('UPDATE accounts SET used_bytes = used_bytes + ?, updated_at = ? WHERE id = ?').run(
    params.sizeBytes,
    now,
    params.accountId
  );

  return {
    id,
    accountId: params.accountId,
    parentId: params.parentId,
    name: params.name,
    path: fullPath,
    isDir: false,
    sizeBytes: params.sizeBytes,
    mimeType: params.mimeType || 'application/octet-stream',
    updatedAt: now,
  };
}

export function deleteSandboxFiles(accountId: string, fileIds: string[]): number {
  let deleted = 0;
  const now = new Date().toISOString();

  for (const fileId of fileIds) {
    const row = db
      .prepare('SELECT * FROM sandbox_files WHERE id = ? AND account_id = ?')
      .get(fileId, accountId) as unknown as SandboxFileRow | undefined;
    if (!row) continue;

    // Delete subtree if folder
    if (row.is_dir) {
      const children = db
        .prepare('SELECT id FROM sandbox_files WHERE account_id = ? AND parent_id = ?')
        .all(accountId, row.id) as Array<{ id: string }>;
      if (children.length > 0) {
        deleteSandboxFiles(
          accountId,
          children.map((c) => c.id)
        );
      }
    }

    db.prepare('DELETE FROM sandbox_files WHERE id = ? AND account_id = ?').run(fileId, accountId);
    if (row.size_bytes > 0) {
      db.prepare(
        'UPDATE accounts SET used_bytes = MAX(0, used_bytes - ?), updated_at = ? WHERE id = ?'
      ).run(row.size_bytes, now, accountId);
    }
    deleted++;
  }
  return deleted;
}

export function renameSandboxFile(accountId: string, fileId: string, newName: string): DriveFileItem | null {
  const row = db
    .prepare('SELECT * FROM sandbox_files WHERE id = ? AND account_id = ?')
    .get(fileId, accountId) as unknown as SandboxFileRow | undefined;
  if (!row) return null;

  const now = new Date().toISOString();
  const dirPrefix = row.path.slice(0, row.path.lastIndexOf('/'));
  const newPath = `${dirPrefix}/${newName}`;

  db.prepare('UPDATE sandbox_files SET name = ?, path = ?, updated_at = ? WHERE id = ?').run(
    newName,
    newPath,
    now,
    fileId
  );

  // If folder, update descendant path prefixes
  if (row.is_dir) {
    const descendants = db
      .prepare('SELECT id, path FROM sandbox_files WHERE account_id = ? AND path LIKE ?')
      .all(accountId, `${row.path}/%`) as Array<{ id: string; path: string }>;
    const updateDesc = db.prepare('UPDATE sandbox_files SET path = ?, updated_at = ? WHERE id = ?');
    for (const d of descendants) {
      const updatedDescPath = newPath + d.path.slice(row.path.length);
      updateDesc.run(updatedDescPath, now, d.id);
    }
  }

  return getSandboxFileById(fileId);
}

/**
 * Generate realistic incoming files (intentionally containing typical other people's ads & watermarked filenames)
 * so the 4-in-1 pipeline demonstrates authentic ad deletion, promo insertion, and filename watermark cleaning!
 */
function buildIncomingFilesForTitle(title: string): Array<{
  name: string;
  sizeBytes: number;
  mimeType: string;
}> {
  const MB = 1024 * 1024;
  const KB = 1024;
  const safeBase = title.replace(/[\\/:*?"<>|]/g, '').slice(0, 24) || '精品资源';

  if (/电影|4K|沙丘|诺兰|科幻|纪录片|剧/.test(title)) {
    return [
      { name: `【关注公众号免费领】${safeBase}_4K超清.mkv`, sizeBytes: 4280 * MB, mimeType: 'video/x-matroska' },
      { name: `[加V:ziyuan888]${safeBase}_双语精校字幕.srt`, sizeBytes: 185 * KB, mimeType: 'text/plain' },
      { name: '加微信领全套影视合集.jpg', sizeBytes: 142 * KB, mimeType: 'image/jpeg' },
      { name: '扫码进最新电影福利群二维码.png', sizeBytes: 108 * KB, mimeType: 'image/png' },
      { name: '更多免费资源最新地址.url', sizeBytes: 2 * KB, mimeType: 'text/plain' },
    ];
  }

  if (/考研|资料|真题|课程|讲义|408/.test(title)) {
    return [
      { name: `【考研小助手首发】${safeBase}_核心讲义.pdf`, sizeBytes: 64 * MB, mimeType: 'application/pdf' },
      { name: `www.freedown.top_${safeBase}_配套题库与解析.zip`, sizeBytes: 310 * MB, mimeType: 'application/zip' },
      { name: '加微信领全套网课.jpg', sizeBytes: 136 * KB, mimeType: 'image/jpeg' },
      { name: '必看说明-防失联进群.txt', sizeBytes: 4 * KB, mimeType: 'text/plain' },
    ];
  }

  return [
    { name: `【资源小助手免费领取】${safeBase}_精选主包.zip`, sizeBytes: 860 * MB, mimeType: 'application/zip' },
    { name: `[加V:tool666]${safeBase}_中文上手指南.pdf`, sizeBytes: 24 * MB, mimeType: 'application/pdf' },
    { name: '最新资源群二维码.png', sizeBytes: 118 * KB, mimeType: 'image/png' },
    { name: '点我领更多免费资源.url', sizeBytes: 2 * KB, mimeType: 'text/plain' },
  ];
}

export function sandboxTransferShare(params: {
  accountId: string;
  sourceUrl: string;
  title: string;
  targetDirPath: string;
}): TransferResult {
  const safeFolderName =
    params.title.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 32) ||
    `转存资源_${new Date().toISOString().slice(5, 10)}`;

  const fullFolderPath = `${params.targetDirPath.replace(/\/+$/, '')}/${safeFolderName}`;
  const folder = ensureSandboxFolderPath(params.accountId, fullFolderPath);

  const incoming = buildIncomingFilesForTitle(params.title);
  const savedFiles: DriveFileItem[] = [];

  for (const item of incoming) {
    const created = createSandboxFile({
      accountId: params.accountId,
      parentId: folder.id,
      parentPath: folder.path,
      name: item.name,
      sizeBytes: item.sizeBytes,
      mimeType: item.mimeType,
    });
    savedFiles.push(created);
  }

  return {
    savedFolderId: folder.id,
    savedFolderPath: folder.path,
    savedFiles,
    title: safeFolderName,
  };
}

export function sandboxCreateShare(
  driveType: DriveType,
  title: string,
  passcode = ''
): CreateShareResult {
  const token = crypto.randomBytes(5).toString('hex');
  const code = passcode || crypto.randomBytes(2).toString('hex');

  const urlMap: Record<DriveType, string> = {
    quark: `https://pan.quark.cn/s/pb${token}`,
    baidu: `https://pan.baidu.com/s/1pb${token}`,
    alipan: `https://www.alipan.com/s/pb${token}`,
    xunlei: `https://pan.xunlei.com/s/Vpb${token}`,
    uc: `https://drive.uc.cn/s/pb${token}`,
    cloud189: `https://cloud.189.cn/t/pb${token}`,
    cmcc: `https://caiyun.139.com/w/i/pb${token}`,
    pan115: `https://115.com/s/pb${token}`,
    guangya: `https://pan.guangya.com/s/pb${token}`,
    other: `https://pan.studio.local/s/pb${token}`,
  };

  return {
    shareUrl: urlMap[driveType] || `https://pan.quark.cn/s/pb${token}`,
    passcode: code,
    title,
  };
}

export function sandboxCheckShareLink(shareUrl: string, currentStatus: ShareStatus): LinkCheckResult {
  if (/expired/i.test(shareUrl) || currentStatus === 'expired') {
    return {
      status: 'expired',
      message: '分享链接已失效，点右侧「一键补链」立刻为您重新生成新链接',
    };
  }
  return {
    status: 'valid',
    message: '链接状态绿灯正常，打开即可保存',
  };
}

function copySandboxSubtreeRecursive(params: {
  sourceAccountId: string;
  srcItem: DriveFileItem;
  targetAccountId: string;
  targetParentId: string;
  targetParentPath: string;
  copiedFiles: DriveFileItem[];
  copiedDirs: DriveFileItem[];
  visited?: Set<string>;
}): void {
  const visited = params.visited ?? new Set<string>();
  if (visited.has(params.srcItem.id)) return;
  visited.add(params.srcItem.id);

  const normParent =
    params.targetParentPath === '/' ? '' : params.targetParentPath.replace(/\/+$/, '');

  if (params.srcItem.isDir) {
    const subFolder = ensureSandboxFolderPath(
      params.targetAccountId,
      `${normParent}/${params.srcItem.name}`
    );
    params.copiedDirs.push(subFolder);
    const children = listSandboxFiles(params.sourceAccountId, params.srcItem.id);
    for (const child of children) {
      copySandboxSubtreeRecursive({
        sourceAccountId: params.sourceAccountId,
        srcItem: child,
        targetAccountId: params.targetAccountId,
        targetParentId: subFolder.id,
        targetParentPath: subFolder.path,
        copiedFiles: params.copiedFiles,
        copiedDirs: params.copiedDirs,
        visited,
      });
    }
  } else {
    params.copiedFiles.push(
      createSandboxFile({
        accountId: params.targetAccountId,
        parentId: params.targetParentId,
        parentPath: params.targetParentPath,
        name: params.srcItem.name,
        sizeBytes: params.srcItem.sizeBytes,
        mimeType: params.srcItem.mimeType,
        content: params.srcItem.content || '',
      })
    );
  }
}

export function sandboxCopyCrossDrive(params: {
  sourceAccountId: string;
  fileIds: string[];
  targetAccountId: string;
  targetDirPath: string;
}): { copiedFiles: DriveFileItem[]; copiedDirs: DriveFileItem[]; targetFolderPath: string } {
  const targetFolder = ensureSandboxFolderPath(params.targetAccountId, params.targetDirPath);
  const copiedFiles: DriveFileItem[] = [];
  const copiedDirs: DriveFileItem[] = [];

  for (const fid of params.fileIds) {
    const src = getSandboxFileById(fid);
    if (!src || src.accountId !== params.sourceAccountId) continue;

    copySandboxSubtreeRecursive({
      sourceAccountId: params.sourceAccountId,
      srcItem: src,
      targetAccountId: params.targetAccountId,
      targetParentId: targetFolder.id,
      targetParentPath: targetFolder.path,
      copiedFiles,
      copiedDirs,
    });
  }

  return { copiedFiles, copiedDirs, targetFolderPath: targetFolder.path };
}

export function createSandboxAccount(driveType: DriveType, customName?: string) {
  const now = new Date().toISOString();
  const id = genId('acc');
  const driveName = DRIVE_NAMES[driveType] || '网盘';
  const name = customName?.trim() || `演示${driveName}账号`;
  const TB = 1024 * 1024 * 1024 * 1024;

  db.prepare(
    `INSERT INTO accounts (
      id, name, drive_type, mode, cookie, status, status_message,
      nickname, used_bytes, total_bytes, created_at, updated_at
    ) VALUES (?, ?, ?, 'sandbox', '', 'online', ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    driveType,
    '体验沙盒在线，可放心测试所有功能',
    `体验用户 · ${driveName}`,
    Math.round(0.45 * TB),
    5 * TB,
    now,
    now
  );

  ensureSandboxFolderPath(id, '/我的推广资源/2026-12');
  return id;
}

export function createSandboxFolder(accountId: string, parentId: string, parentPath: string, name: string): DriveFileItem {
  const cleanName = name.replace(/[\\/:*?"<>|]/g, '').trim();
  const normParent = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
  const fullPath = `${normParent}/${cleanName}`;
  const existing = db
    .prepare('SELECT * FROM sandbox_files WHERE account_id = ? AND parent_id = ? AND name = ? AND is_dir = 1')
    .get(accountId, parentId, cleanName) as unknown as SandboxFileRow | undefined;
  if (existing) return rowToFile(existing);

  const now = new Date().toISOString();
  const id = genId('dir');
  db.prepare(
    `INSERT INTO sandbox_files
     (id, account_id, parent_id, name, path, is_dir, size_bytes, mime_type, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 0, 'inode/directory', '', ?, ?)`
  ).run(id, accountId, parentId, cleanName, fullPath, now, now);

  return getSandboxFileById(id)!;
}

export function moveOrCopySandboxFiles(params: {
  accountId: string;
  fileIds: string[];
  targetDirPath: string;
  mode: 'move' | 'copy';
}): { count: number; targetFolderPath: string } {
  const targetFolder = ensureSandboxFolderPath(params.accountId, params.targetDirPath);
  const now = new Date().toISOString();
  let count = 0;

  for (const fileId of params.fileIds) {
    const src = getSandboxFileById(fileId);
    if (!src || src.accountId !== params.accountId) continue;
    if (src.id === targetFolder.id) continue;

    const normParent = targetFolder.path === '/' ? '' : targetFolder.path.replace(/\/+$/, '');
    const newPath = `${normParent}/${src.name}`;

    if (params.mode === 'move') {
      db.prepare('UPDATE sandbox_files SET parent_id = ?, path = ?, updated_at = ? WHERE id = ?').run(
        targetFolder.id,
        newPath,
        now,
        src.id
      );
      if (src.isDir) {
        const descendants = db
          .prepare('SELECT id, path FROM sandbox_files WHERE account_id = ? AND path LIKE ?')
          .all(params.accountId, `${src.path}/%`) as Array<{ id: string; path: string }>;
        const stmt = db.prepare('UPDATE sandbox_files SET path = ?, updated_at = ? WHERE id = ?');
        for (const d of descendants) {
          stmt.run(newPath + d.path.slice(src.path.length), now, d.id);
        }
      }
      count++;
    } else {
      const copiedFiles: DriveFileItem[] = [];
      const copiedDirs: DriveFileItem[] = [];
      copySandboxSubtreeRecursive({
        sourceAccountId: params.accountId,
        srcItem: src,
        targetAccountId: params.accountId,
        targetParentId: targetFolder.id,
        targetParentPath: targetFolder.path,
        copiedFiles,
        copiedDirs,
      });
      count += Math.max(1, copiedFiles.length);
    }
  }

  return { count, targetFolderPath: targetFolder.path };
}

export function listSandboxDirectories(accountId: string): DriveFileItem[] {
  const rows = db
    .prepare('SELECT * FROM sandbox_files WHERE account_id = ? AND is_dir = 1 ORDER BY path ASC')
    .all(accountId) as unknown as SandboxFileRow[];
  return rows.map(rowToFile);
}
