import type { DriveFileItem, DriveType, ShareStatus } from '@shared/types';
import { getMobileStore, persistMobileStore } from './storage';
import { genId } from './utils';

export function listSandboxFiles(accountId: string, parentId = 'root'): DriveFileItem[] {
  const target = !parentId || parentId === '0' ? 'root' : parentId;
  return getMobileStore()
    .sandboxFiles.filter((f) => f.accountId === accountId && f.parentId === target)
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

export function listSandboxSubtree(accountId: string, parentId = 'root'): DriveFileItem[] {
  const collected: DriveFileItem[] = [];
  const queue = [!parentId || parentId === '0' ? 'root' : parentId];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    const children = listSandboxFiles(accountId, pid);
    for (const c of children) {
      collected.push(c);
      if (c.isDir) queue.push(c.id);
    }
  }
  return collected;
}

export function ensureSandboxFolderPath(accountId: string, dirPath: string): { id: string; path: string } {
  const store = getMobileStore();
  const segments = (dirPath || '/')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return { id: 'root', path: '/' };

  let currentId = 'root';
  let currentPath = '';
  for (const seg of segments) {
    const hit = store.sandboxFiles.find(
      (f) => f.accountId === accountId && f.parentId === currentId && f.isDir && f.name === seg
    );
    if (hit) {
      currentId = hit.id;
      currentPath = hit.path;
    } else {
      const nextPath = `${currentPath}/${seg}`;
      const folder: DriveFileItem = {
        id: genId('dir'),
        accountId,
        parentId: currentId,
        name: seg,
        path: nextPath,
        isDir: true,
        sizeBytes: 0,
        mimeType: 'inode/directory',
        updatedAt: new Date().toISOString(),
      };
      store.sandboxFiles.push(folder);
      currentId = folder.id;
      currentPath = nextPath;
    }
  }
  persistMobileStore();
  return { id: currentId, path: currentPath || '/' };
}

export function createSandboxFile(params: {
  accountId: string;
  parentId: string;
  parentPath: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  content?: string;
}): DriveFileItem {
  const store = getMobileStore();
  const base = params.parentPath === '/' ? '' : params.parentPath.replace(/\/+$/, '');
  const item: DriveFileItem = {
    id: genId('f'),
    accountId: params.accountId,
    parentId: !params.parentId || params.parentId === '0' ? 'root' : params.parentId,
    name: params.name,
    path: `${base}/${params.name}`,
    isDir: false,
    sizeBytes: params.sizeBytes,
    mimeType: params.mimeType,
    content: params.content,
    updatedAt: new Date().toISOString(),
  };
  store.sandboxFiles.push(item);
  persistMobileStore();
  return item;
}

export function deleteSandboxFiles(accountId: string, fileIds: string[]): number {
  const store = getMobileStore();
  const toRemove = new Set(fileIds);
  // Cascade delete children of deleted folders
  let added = true;
  while (added) {
    added = false;
    for (const f of store.sandboxFiles) {
      if (f.accountId === accountId && toRemove.has(f.parentId) && !toRemove.has(f.id)) {
        toRemove.add(f.id);
        added = true;
      }
    }
  }
  const before = store.sandboxFiles.length;
  store.sandboxFiles = store.sandboxFiles.filter(
    (f) => !(f.accountId === accountId && toRemove.has(f.id))
  );
  persistMobileStore();
  return before - store.sandboxFiles.length;
}

export function renameSandboxFile(accountId: string, fileId: string, newName: string): DriveFileItem | null {
  const store = getMobileStore();
  const hit = store.sandboxFiles.find((f) => f.accountId === accountId && f.id === fileId);
  if (!hit) return null;
  const slash = hit.path.lastIndexOf('/');
  const parentPath = slash > 0 ? hit.path.slice(0, slash) : '';
  hit.name = newName;
  hit.path = `${parentPath}/${newName}`;
  hit.updatedAt = new Date().toISOString();
  persistMobileStore();
  return hit;
}

export function sandboxCreateShare(
  driveType: DriveType,
  title: string,
  passcode = ''
): { shareUrl: string; passcode: string; title: string } {
  const code = Math.random().toString(36).slice(2, 10);
  const domains: Record<DriveType, string> = {
    quark: `https://pan.quark.cn/s/${code}`,
    baidu: `https://pan.baidu.com/s/1${code}`,
    alipan: `https://www.alipan.com/s/${code}`,
    xunlei: `https://pan.xunlei.com/s/${code}`,
    uc: `https://drive.uc.cn/s/${code}`,
    cloud189: `https://cloud.189.cn/t/${code}`,
    cmcc: `https://caiyun.139.com/w/i/${code}`,
    pan115: `https://115.com/s/${code}`,
    guangya: `https://pan.guangya.com/s/${code}`,
    other: `https://pan.quark.cn/s/${code}`,
  };
  return {
    shareUrl: domains[driveType] || domains.quark,
    passcode: passcode || Math.random().toString(36).slice(2, 6),
    title,
  };
}

export function sandboxTransferShare(params: {
  accountId: string;
  sourceUrl: string;
  title: string;
  targetDirPath: string;
}) {
  const safeFolderName = (params.title || '转存资源').replace(/[\\/:*?"<>|]/g, '_').slice(0, 32);
  const fullPath = `${params.targetDirPath.replace(/\/+$/, '')}/${safeFolderName}`;
  const folder = ensureSandboxFolderPath(params.accountId, fullPath);

  const f1 = createSandboxFile({
    accountId: params.accountId,
    parentId: folder.id,
    parentPath: folder.path,
    name: `【关注公众号免费领】${safeFolderName}_正片高清版.mkv`,
    sizeBytes: 1_850_000_000,
    mimeType: 'video/x-matroska',
  });
  const f2 = createSandboxFile({
    accountId: params.accountId,
    parentId: folder.id,
    parentPath: folder.path,
    name: '加微信扫码领全套福利.jpg',
    sizeBytes: 108_000,
    mimeType: 'image/jpeg',
  });
  const f3 = createSandboxFile({
    accountId: params.accountId,
    parentId: folder.id,
    parentPath: folder.path,
    name: '更多免费资源.url',
    sizeBytes: 384,
    mimeType: 'text/plain',
  });

  return {
    savedFolderId: folder.id,
    savedFolderPath: folder.path,
    savedFiles: [f1, f2, f3],
    title: params.title,
  };
}

export function sandboxCheckShareLink(shareUrl: string, currentStatus: ShareStatus): {
  status: ShareStatus;
  message: string;
} {
  if (shareUrl.includes('expired') || currentStatus === 'expired') {
    return { status: 'expired', message: '演示链接已失效，点右侧「一键补链」可复活' };
  }
  return { status: 'valid', message: '演示链接绿灯正常' };
}

export function sandboxCopyCrossDrive(params: {
  sourceAccountId: string;
  fileIds: string[];
  targetAccountId: string;
  targetDirPath: string;
}): { copiedFiles: DriveFileItem[]; copiedDirs: string[]; targetFolderPath: string } {
  const store = getMobileStore();
  const targetFolder = ensureSandboxFolderPath(params.targetAccountId, params.targetDirPath);
  const copiedFiles: DriveFileItem[] = [];
  const copiedDirs: string[] = [];
  const visited = new Set<string>();

  function copyNode(srcItem: DriveFileItem, dstParentId: string, dstParentPath: string) {
    if (visited.has(srcItem.id)) return;
    visited.add(srcItem.id);

    const normParent = dstParentPath === '/' ? '' : dstParentPath.replace(/\/+$/, '');
    if (srcItem.isDir) {
      const subPath = `${normParent}/${srcItem.name}`;
      const subFolder = ensureSandboxFolderPath(params.targetAccountId, subPath);
      copiedDirs.push(subFolder.path);
      const children = listSandboxFiles(params.sourceAccountId, srcItem.id);
      for (const child of children) {
        copyNode(child, subFolder.id, subFolder.path);
      }
    } else {
      copiedFiles.push(
        createSandboxFile({
          accountId: params.targetAccountId,
          parentId: dstParentId,
          parentPath: dstParentPath,
          name: srcItem.name,
          sizeBytes: srcItem.sizeBytes,
          mimeType: srcItem.mimeType,
          content: srcItem.content,
        })
      );
    }
  }

  for (const fid of params.fileIds) {
    const src = store.sandboxFiles.find(
      (f) => f.accountId === params.sourceAccountId && f.id === fid
    );
    if (!src) continue;
    copyNode(src, targetFolder.id, targetFolder.path);
  }

  return { copiedFiles, copiedDirs, targetFolderPath: targetFolder.path };
}
