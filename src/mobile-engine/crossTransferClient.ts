import type {
  CrossTransferFileProgress,
  CrossTransferJob,
  CrossTransferSourceItem,
  DriveFileItem,
  DriveType,
} from '@shared/types';
import { md5Base64, md5Hex, sha1Hex, uint8ToBase64, utf8ToUint8 } from './cryptoUtils';
import * as baiduClient from './baiduClient';
import * as quarkClient from './quarkClient';
import * as sandbox from './sandboxEngine';
import {
  nativeAbortStream,
  nativeDeleteTempFile,
  nativeDownloadToTempFile,
  nativeHttpRequest,
  nativeUploadTempFileChunk,
} from './nativeBridge';
import {
  getMobileStore,
  persistMobileStore,
  saveMobileTask,
  writeMobileLog,
  type StoredAccountRecord,
} from './storage';
import { DRIVE_NAMES, formatMobileBytes, genId, MobileFriendlyError } from './utils';

export const MOBILE_REAL_CROSS_DRIVES = new Set<DriveType>(['quark', 'baidu', 'uc']);

// Persist any auto-refreshed Baidu STOKEN cookie back into MobileStore accounts automatically
baiduClient.setBaiduCookieRefreshListener((oldCookie, newCookie) => {
  const store = getMobileStore();
  let updated = false;
  for (const acc of store.accounts) {
    if (acc.driveType === 'baidu' && acc.cookie && acc.cookie.trim() === oldCookie.trim()) {
      acc.cookie = newCookie;
      acc.updatedAt = new Date().toISOString();
      updated = true;
    }
  }
  if (updated) {
    persistMobileStore();
  }
});

const UC_BASE = 'https://pc-api.uc.cn/1/clouddrive';
const UC_QUERY = 'pr=UCBrowser&fr=pc';
const UC_PC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uc-cloud-drive/2.5.20 Chrome/100.0.4896.160 Safari/537.36';
const OSS_UA = 'aliyun-sdk-js/6.6.1 Chrome 98.0.4758.80 on Windows 10 64-bit';

// ── Lightweight Mobile UC Drive Helpers ──────────────────────────────────────

function buildUcHeaders(cookie: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'User-Agent': UC_PC_UA,
    Referer: 'https://drive.uc.cn/',
    Origin: 'https://drive.uc.cn',
    Accept: 'application/json, text/plain, */*',
    ...(cookie.trim() ? { Cookie: cookie.trim() } : {}),
    ...extra,
  };
}

export async function verifyMobileUcAccount(cookie: string): Promise<{
  ok: boolean;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  message: string;
}> {
  if (!cookie || cookie.trim().length < 10) {
    return { ok: false, nickname: '', usedBytes: 0, totalBytes: 0, message: '缺少有效 UC 网盘 Cookie' };
  }
  try {
    const res = await nativeHttpRequest({
      url: `${UC_BASE}/member?${UC_QUERY}&fetch_subscribe=true&__ch=1&fetch_identity=true`,
      method: 'GET',
      headers: buildUcHeaders(cookie),
      timeoutMs: 10000,
    });
    const parsed = JSON.parse(res.data || '{}');
    if (res.status === 401 || parsed?.code !== 0 || !parsed?.data) {
      return { ok: false, nickname: '', usedBytes: 0, totalBytes: 0, message: 'UC 网盘 Cookie 已失效或未登录' };
    }
    let nickname = 'UC 网盘用户';
    try {
      const infoRes = await nativeHttpRequest({
        url: 'https://drive.uc.cn/account/info?fr=pc&platform=pc',
        method: 'GET',
        headers: buildUcHeaders(cookie),
        timeoutMs: 6000,
      });
      const info = JSON.parse(infoRes.data || '{}');
      if (info?.data?.nickname) nickname = String(info.data.nickname);
    } catch {
      // ignore
    }
    return {
      ok: true,
      nickname,
      usedBytes: Number(parsed.data.use_capacity || 0),
      totalBytes: Number(parsed.data.total_capacity || 0),
      message: `账号在线正常（${nickname}）`,
    };
  } catch {
    return { ok: false, nickname: '', usedBytes: 0, totalBytes: 0, message: '连接 UC 网盘失败，请检查网络' };
  }
}

export async function listMobileUcFiles(
  cookie: string,
  accountId: string,
  pdirFid = '0',
  parentPath = '/',
  maxPages = 20
): Promise<DriveFileItem[]> {
  const targetFid = pdirFid === 'root' || !pdirFid ? '0' : pdirFid;
  const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
  const pageSize = 100;
  const allItems: DriveFileItem[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const res = await nativeHttpRequest({
      url: `${UC_BASE}/file/sort?${UC_QUERY}&pdir_fid=${encodeURIComponent(targetFid)}&_page=${page}&_size=${pageSize}&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`,
      method: 'GET',
      headers: buildUcHeaders(cookie),
      timeoutMs: 12000,
    });
    const parsed = JSON.parse(res.data || '{}');
    if (res.status === 401 || parsed?.code !== 0) {
      throw new MobileFriendlyError('读取 UC 网盘目录失败，请检查 Cookie 状态', 400);
    }
    const list: any[] = parsed?.data?.list || [];
    for (const item of list) {
      const isDir = Boolean(item.dir || item.file_type === 0);
      const name = String(item.file_name || '未命名文件');
      allItems.push({
        id: String(item.fid),
        accountId,
        parentId: targetFid,
        name,
        path: `${normalizedBase}/${name}`,
        isDir,
        sizeBytes: Number(item.size || 0),
        mimeType: isDir ? 'inode/directory' : String(item.format_type || 'application/octet-stream'),
        updatedAt: item.updated_at ? new Date(Number(item.updated_at)).toISOString() : new Date().toISOString(),
      });
    }
    const total = Number(parsed?.metadata?._total ?? allItems.length);
    if (list.length < pageSize || allItems.length >= total) break;
  }
  return allItems;
}

export async function createMobileUcFolder(
  cookie: string,
  pdirFid: string,
  folderName: string
): Promise<{ fid: string; name: string }> {
  const normalizedParent = pdirFid === 'root' || !pdirFid ? '0' : pdirFid;
  const res = await nativeHttpRequest({
    url: `${UC_BASE}/file?${UC_QUERY}`,
    method: 'POST',
    headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      pdir_fid: normalizedParent,
      file_name: folderName,
      dir_path: '',
      dir_init_lock: false,
    }),
    timeoutMs: 12000,
  });
  const parsed = JSON.parse(res.data || '{}');
  if (parsed?.code !== 0 || !parsed?.data?.fid) {
    throw new MobileFriendlyError(`在 UC 网盘创建文件夹「${folderName}」失败`, 400);
  }
  return { fid: String(parsed.data.fid), name: folderName };
}

async function getMobileUcDownloadUrl(
  cookie: string,
  fid: string
): Promise<{ downloadUrl: string; headers: Record<string, string> }> {
  const res = await nativeHttpRequest({
    url: `${UC_BASE}/file/download?${UC_QUERY}`,
    method: 'POST',
    headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ fids: [fid] }),
    timeoutMs: 12000,
  });
  const parsed = JSON.parse(res.data || '{}');
  const first = Array.isArray(parsed?.data) ? parsed.data[0] : null;
  if (res.status === 401 || parsed?.code !== 0 || !first?.download_url) {
    throw new MobileFriendlyError('获取 UC 网盘下载直链失败，请检查账号登录态', 400);
  }
  return {
    downloadUrl: String(first.download_url),
    headers: buildUcHeaders(cookie),
  };
}

async function uploadMobileUcTempFile(
  cookie: string,
  parentFid: string,
  fileName: string,
  source: { tempPath: string; sizeBytes: number; md5: string; sha1: string },
  opts: {
    mimeType?: string;
    accountId?: string;
    parentPath?: string;
    streamIdPrefix?: string;
    isAborted?: () => boolean;
    onProgress?: (info: { uploadedBytes: number; totalBytes: number; chunksDone: number; chunksTotal: number }) => void;
  } = {}
): Promise<DriveFileItem> {
  const mimeType = opts.mimeType || 'application/octet-stream';
  const accountId = opts.accountId || '';
  const parentPath = opts.parentPath || '/';
  const targetFid = parentFid === 'root' || !parentFid ? '0' : parentFid;
  const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
  const totalSize = Math.max(0, Number(source.sizeBytes || 0));
  const effectiveMd5 = totalSize === 0 ? 'd41d8cd98f00b204e9800998ecf8427e' : source.md5;
  const effectiveSha1 = totalSize === 0 ? 'da39a3ee5e6b4b0d3255bfef95601890afd80709' : source.sha1;

  const now = Date.now();
  const preRaw = await nativeHttpRequest({
    url: `${UC_BASE}/file/upload/pre?${UC_QUERY}`,
    method: 'POST',
    headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ccp_hash_update: true,
      parallel_upload: true,
      pdir_fid: targetFid,
      dir_name: '',
      size: totalSize,
      file_name: fileName,
      format_type: mimeType,
      l_updated_at: now,
      l_created_at: now,
    }),
  });
  const preParsed = JSON.parse(preRaw.data || '{}');
  if (preParsed?.code !== 0 || !preParsed?.data?.task_id) {
    throw new MobileFriendlyError(`UC 网盘上传「${fileName}」初始化失败`, 400);
  }

  const preData = preParsed.data;
  const taskId = String(preData.task_id);
  const partSize = Math.max(
    1024 * 1024,
    Number(preParsed?.metadata?.part_size || preData.part_size || 4 * 1024 * 1024)
  );
  const chunksTotal = Math.max(1, Math.ceil(Math.max(1, totalSize) / partSize));

  const hashRaw = await nativeHttpRequest({
    url: `${UC_BASE}/file/update/hash?${UC_QUERY}`,
    method: 'POST',
    headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5: effectiveMd5, sha1: effectiveSha1, task_id: taskId }),
  });
  const hashParsed = JSON.parse(hashRaw.data || '{}');

  if (!hashParsed?.data?.finish && totalSize > 0) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    const ossHost = String(upload_url || 'https://pds.uc.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < totalSize) {
      if (opts.isAborted?.()) throw new MobileFriendlyError('UC 上传已暂停', 499);
      const chunkLen = Math.min(partSize, totalSize - offset);
      const gmtDate = new Date().toUTCString();
      const authMeta = `PUT\n\n${mimeType}\n${gmtDate}\nx-oss-date:${gmtDate}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;

      const authRaw = await nativeHttpRequest({
        url: `${UC_BASE}/file/upload/auth?${UC_QUERY}`,
        method: 'POST',
        headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
      });
      const authParsed = JSON.parse(authRaw.data || '{}');
      if (authParsed?.code !== 0 || !authParsed?.data?.auth_key) {
        throw new MobileFriendlyError(`获取 UC 分片 #${partNumber} 签名失败`, 400);
      }

      const putUrl = `https://${bucket}.${ossHost}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;
      const putRes = await nativeUploadTempFileChunk({
        tempPath: source.tempPath,
        offset,
        length: chunkLen,
        url: putUrl,
        method: 'PUT',
        mode: 'raw',
        mimeType,
        streamId: opts.streamIdPrefix ? `${opts.streamIdPrefix}_u${partNumber}` : undefined,
        headers: {
          Authorization: String(authParsed.data.auth_key),
          'Content-Type': mimeType,
          'x-oss-date': gmtDate,
          'x-oss-user-agent': OSS_UA,
        },
        timeoutMs: 90000,
      });

      const etag = putRes.headers?.etag || putRes.headers?.ETag;
      if (!putRes.ok || !etag) {
        throw new MobileFriendlyError(`上传「${fileName}」分片 #${partNumber} 到 UC 失败`, 502);
      }
      uploadedParts.push({ partNumber, etag });
      offset += chunkLen;
      opts.onProgress?.({ uploadedBytes: offset, totalBytes: totalSize, chunksDone: partNumber, chunksTotal });
      partNumber++;
    }

    const partsXml = uploadedParts
      .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
      .join('');
    const xmlBody = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;
    const md5Xml = md5Base64(utf8ToUint8(xmlBody));
    const callbackB64 = uint8ToBase64(utf8ToUint8(JSON.stringify(callback || {})));
    const gmtDate2 = new Date().toUTCString();
    const commitMeta = `POST\n${md5Xml}\napplication/xml\n${gmtDate2}\nx-oss-callback:${callbackB64}\nx-oss-date:${gmtDate2}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?uploadId=${upload_id}`;

    const commitAuthRaw = await nativeHttpRequest({
      url: `${UC_BASE}/file/upload/auth?${UC_QUERY}`,
      method: 'POST',
      headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
    });
    const commitAuthParsed = JSON.parse(commitAuthRaw.data || '{}');
    if (commitAuthParsed?.code !== 0 || !commitAuthParsed?.data?.auth_key) {
      throw new MobileFriendlyError('获取 UC 上传合并签名失败', 400);
    }

    const commitRes = await nativeHttpRequest({
      url: `https://${bucket}.${ossHost}/${obj_key}?uploadId=${upload_id}`,
      method: 'POST',
      headers: {
        Authorization: String(commitAuthParsed.data.auth_key),
        'Content-MD5': md5Xml,
        'Content-Type': 'application/xml',
        'x-oss-callback': callbackB64,
        'x-oss-date': gmtDate2,
        'x-oss-user-agent': OSS_UA,
      },
      body: xmlBody,
    });
    if (!commitRes.ok) throw new MobileFriendlyError(`UC 分片合并失败 (HTTP ${commitRes.status})`, 502);
  }

  const finRaw = await nativeHttpRequest({
    url: `${UC_BASE}/file/upload/finish?${UC_QUERY}`,
    method: 'POST',
    headers: buildUcHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
  });
  const finParsed = JSON.parse(finRaw.data || '{}');
  if (finParsed?.code !== 0 || !finParsed?.data?.fid) {
    throw new MobileFriendlyError(`完成 UC 上传「${fileName}」失败`, 400);
  }
  const fin = finParsed.data;
  const finalName = String(fin.file_name || fileName);
  return {
    id: String(fin.fid),
    accountId,
    parentId: targetFid,
    name: finalName,
    path: `${normalizedBase}/${finalName}`,
    isDir: false,
    sizeBytes: Number(fin.size || totalSize),
    mimeType: String(fin.format_type || mimeType),
    updatedAt: new Date().toISOString(),
  };
}

// ── Mobile Streaming Cross-Transfer Engine ───────────────────────────────────

interface ActiveMobileJobRuntime {
  paused: boolean;
  activeStreamIds: Set<string>;
  promise: Promise<void>;
}

const activeMobileJobs = new Map<string, ActiveMobileJobRuntime>();

function normalizeDirPath(p: string): string {
  const cleaned = (p || '/').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLead = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLead.replace(/\/+$/, '') || '/';
}

function joinDrivePath(base: string, rel: string): string {
  const b = normalizeDirPath(base);
  const r = rel.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!r) return b;
  return b === '/' ? `/${r}` : `${b}/${r}`;
}

function assertMobileCrossAccountSupported(acc: StoredAccountRecord, role: '来源' | '目标'): void {
  if (acc.mode === 'sandbox') return;
  if (!MOBILE_REAL_CROSS_DRIVES.has(acc.driveType)) {
    throw new MobileFriendlyError(
      `${role}账号「${acc.name}」（${DRIVE_NAMES[acc.driveType]}）暂不支持真实跨盘流式搬运；目前真实跨盘已支持夸克网盘、百度网盘与 UC 网盘互传`,
      400
    );
  }
  if (!acc.cookie || acc.cookie.trim().length < 10) {
    throw new MobileFriendlyError(
      `${role}真实账号「${acc.name}」缺少有效登录凭证，请先重新登录授权后再启动跨盘搬运`,
      400
    );
  }
}

async function listAccountChildren(
  acc: StoredAccountRecord,
  folderId: string,
  folderPath: string
): Promise<DriveFileItem[]> {
  if (acc.mode === 'sandbox') {
    return sandbox.listSandboxFiles(acc.id, folderId);
  }
  if (acc.driveType === 'quark') {
    return quarkClient.listQuarkFiles(acc.cookie, acc.id, folderId, folderPath);
  }
  if (acc.driveType === 'uc') {
    return listMobileUcFiles(acc.cookie, acc.id, folderId, folderPath);
  }
  if (acc.driveType === 'baidu') {
    return baiduClient.listBaiduFiles(acc.cookie, acc.id, folderPath);
  }
  throw new MobileFriendlyError(`${DRIVE_NAMES[acc.driveType]}暂不支持目录读取`, 400);
}

async function resolveSelectedItems(
  src: StoredAccountRecord,
  fileIds: string[],
  providedItems?: CrossTransferSourceItem[]
): Promise<CrossTransferSourceItem[]> {
  const byId = new Map<string, CrossTransferSourceItem>();
  if (Array.isArray(providedItems)) {
    for (const item of providedItems) {
      if (item && item.id) {
        byId.set(String(item.id), {
          id: String(item.id),
          name: String(item.name || item.path?.split('/').filter(Boolean).pop() || item.id),
          path: String(item.path || `/${item.name || item.id}`),
          isDir: Boolean(item.isDir),
          sizeBytes: Number(item.sizeBytes || 0),
          mimeType: item.mimeType || (item.isDir ? 'inode/directory' : 'application/octet-stream'),
        });
      }
    }
  }

  const missingIds = fileIds.filter((id) => id && !byId.has(id));
  if (missingIds.length > 0) {
    if (src.mode === 'sandbox') {
      const store = getMobileStore();
      for (const id of missingIds) {
        const f = store.sandboxFiles.find((x) => x.accountId === src.id && x.id === id);
        if (f) {
          byId.set(f.id, {
            id: f.id,
            name: f.name,
            path: f.path,
            isDir: f.isDir,
            sizeBytes: f.sizeBytes,
            mimeType: f.mimeType,
          });
        }
      }
    } else {
      const rootItems = await listAccountChildren(src, 'root', '/');
      for (const f of rootItems) {
        if (missingIds.includes(f.id) || missingIds.includes(f.path)) {
          byId.set(f.id, {
            id: f.id,
            name: f.name,
            path: f.path,
            isDir: f.isDir,
            sizeBytes: f.sizeBytes,
            mimeType: f.mimeType,
          });
        }
      }
    }
  }

  return Array.from(byId.values());
}

interface PlannedMobileTree {
  relativeDirs: string[];
  files: Array<{
    sourceFileId: string;
    sourcePath: string;
    fileName: string;
    relativeDir: string;
    relativePath: string;
    sizeBytes: number;
    mimeType: string;
  }>;
}

async function resolveRecursiveTree(
  src: StoredAccountRecord,
  selectedItems: CrossTransferSourceItem[],
  maxDepth = 16
): Promise<PlannedMobileTree> {
  const relativeDirSet = new Set<string>();
  const files: PlannedMobileTree['files'] = [];
  const visitedDirKeys = new Set<string>();

  async function walkDir(dirId: string, dirPath: string, relPrefix: string, depth: number) {
    const visitKey = `${dirId}::${dirPath}`;
    if (visitedDirKeys.has(visitKey) || depth > maxDepth) return;
    visitedDirKeys.add(visitKey);

    if (relPrefix) {
      relativeDirSet.add(relPrefix);
    }

    const children = await listAccountChildren(src, dirId, dirPath);
    for (const child of children) {
      const childRel = relPrefix ? `${relPrefix}/${child.name}` : child.name;
      if (child.isDir) {
        await walkDir(child.id, child.path, childRel, depth + 1);
      } else {
        files.push({
          sourceFileId: child.id,
          sourcePath: child.path,
          fileName: child.name,
          relativeDir: relPrefix,
          relativePath: childRel,
          sizeBytes: Math.max(0, Number(child.sizeBytes || 0)),
          mimeType: child.mimeType || 'application/octet-stream',
        });
      }
    }
  }

  for (const item of selectedItems) {
    if (item.isDir) {
      await walkDir(item.id, item.path, item.name, 0);
    } else {
      files.push({
        sourceFileId: item.id,
        sourcePath: item.path,
        fileName: item.name,
        relativeDir: '',
        relativePath: item.name,
        sizeBytes: Math.max(0, Number(item.sizeBytes || 0)),
        mimeType: item.mimeType || 'application/octet-stream',
      });
    }
  }

  return {
    relativeDirs: Array.from(relativeDirSet),
    files,
  };
}

type TargetDirInfo = { id: string; path: string };
type TargetDirCache = Map<string, Promise<TargetDirInfo>>;

async function ensureSingleChildDir(
  dst: StoredAccountRecord,
  parent: TargetDirInfo,
  segmentName: string
): Promise<TargetDirInfo> {
  const cleanSeg = segmentName.replace(/[\\/:*?"<>|]/g, '').trim() || segmentName.trim();
  const childPath = parent.path === '/' ? `/${cleanSeg}` : `${parent.path}/${cleanSeg}`;

  if (dst.mode === 'sandbox') {
    const folder = sandbox.ensureSandboxFolderPath(dst.id, childPath);
    return { id: folder.id, path: folder.path };
  }
  if (dst.driveType === 'quark') {
    const parentFid = !parent.id || parent.id === 'root' || parent.id === '/' ? '0' : parent.id;
    const children = await quarkClient.listQuarkFiles(dst.cookie, dst.id, parentFid, parent.path);
    const existing = children.find((f) => f.isDir && f.name === cleanSeg);
    if (existing) return { id: existing.id, path: childPath };
    const created = await quarkClient.createQuarkFolder(dst.cookie, parentFid, cleanSeg);
    return { id: created.fid, path: childPath };
  }
  if (dst.driveType === 'uc') {
    const parentFid = !parent.id || parent.id === 'root' || parent.id === '/' ? '0' : parent.id;
    const children = await listMobileUcFiles(dst.cookie, dst.id, parentFid, parent.path);
    const existing = children.find((f) => f.isDir && f.name === cleanSeg);
    if (existing) return { id: existing.id, path: childPath };
    const created = await createMobileUcFolder(dst.cookie, parentFid, cleanSeg);
    return { id: created.fid, path: childPath };
  }
  if (dst.driveType === 'baidu') {
    try {
      const children = await baiduClient.listBaiduFiles(dst.cookie, dst.id, parent.path);
      const existing = children.find((f) => f.isDir && f.name === cleanSeg);
      if (existing) return { id: existing.id || childPath, path: existing.path || childPath };
    } catch {
      // Fall through to idempotent rtype=0 createBaiduDirectory
    }
    const created = await baiduClient.createBaiduDirectory(dst.cookie, parent.path, cleanSeg);
    return { id: created.id, path: childPath };
  }
  throw new MobileFriendlyError(`${DRIVE_NAMES[dst.driveType]}暂不支持创建目标目录`, 400);
}

async function ensureTargetDirectory(
  dst: StoredAccountRecord,
  fullPath: string,
  cache: TargetDirCache
): Promise<TargetDirInfo> {
  const normalized = normalizeDirPath(fullPath);
  if (normalized === '/') {
    const rootId = dst.mode === 'sandbox' ? 'root' : dst.driveType === 'baidu' ? '/' : '0';
    return { id: rootId, path: '/' };
  }
  const cached = cache.get(normalized);
  if (cached) return cached;

  const lastSlash = normalized.lastIndexOf('/');
  const parentPath = lastSlash <= 0 ? '/' : normalized.slice(0, lastSlash);
  const segName = normalized.slice(lastSlash + 1);

  const task = (async () => {
    const parentInfo = await ensureTargetDirectory(dst, parentPath, cache);
    return ensureSingleChildDir(dst, parentInfo, segName);
  })();

  cache.set(normalized, task);
  try {
    return await task;
  } catch (err) {
    cache.delete(normalized);
    throw err;
  }
}

function persistRefreshedCookie(acc: StoredAccountRecord, refreshedCookie?: string): void {
  if (!refreshedCookie || !refreshedCookie.trim() || refreshedCookie.trim() === acc.cookie.trim()) {
    return;
  }
  acc.cookie = refreshedCookie.trim();
  acc.updatedAt = new Date().toISOString();
  persistMobileStore();
}

async function resolveDownloadInfo(
  src: StoredAccountRecord,
  sourceId: string,
  sourcePath: string
): Promise<{ downloadUrl: string; headers: Record<string, string> }> {
  if (src.driveType === 'quark') {
    const dl = await quarkClient.getQuarkDownloadUrl(src.cookie, sourceId);
    persistRefreshedCookie(src, dl.refreshedCookie);
    return { downloadUrl: dl.downloadUrl, headers: dl.headers };
  }
  if (src.driveType === 'uc') {
    return getMobileUcDownloadUrl(src.cookie, sourceId);
  }
  if (src.driveType === 'baidu') {
    return baiduClient.getBaiduDownloadUrl(src.cookie, sourceId, sourcePath);
  }
  throw new MobileFriendlyError(`${DRIVE_NAMES[src.driveType]}暂不支持流式下载直链`, 400);
}

function updateMobileJobSnapshot(
  jobId: string,
  status: CrossTransferJob['status'],
  items: CrossTransferFileProgress[],
  summary: string
): CrossTransferJob | undefined {
  const store = getMobileStore();
  const job = store.crossTransferJobs.find((j) => j.id === jobId);
  if (!job) return undefined;

  const snapshotItems = items.map((it) => ({ ...it }));
  job.status = status;
  job.items = snapshotItems;
  job.totalFiles = snapshotItems.length;
  job.completedFiles = snapshotItems.filter((i) => i.status === 'done').length;
  job.totalBytes = snapshotItems.reduce((s, it) => s + Number(it.sizeBytes || 0), 0);
  job.transferredBytes = snapshotItems.reduce((s, it) => {
    if (it.status === 'done') return s + Number(it.sizeBytes || 0);
    if (it.status === 'transferring') {
      return s + Math.round((Number(it.sizeBytes || 0) * Number(it.progress || 0)) / 100);
    }
    return s;
  }, 0);
  job.summary = summary;
  job.updatedAt = new Date().toISOString();
  persistMobileStore();
  return job;
}

function launchMobileJobExecution(
  jobId: string,
  src: StoredAccountRecord,
  dst: StoredAccountRecord,
  targetDirPath: string,
  concurrency: number,
  items: CrossTransferFileProgress[],
  dirCache: TargetDirCache,
  relativeDirs: string[] = []
): ActiveMobileJobRuntime {
  const runtime: ActiveMobileJobRuntime = {
    paused: false,
    activeStreamIds: new Set<string>(),
    promise: Promise.resolve(),
  };

  const run = async () => {
    const queueIndices = items
      .map((it, idx) => (it.status === 'pending' ? idx : -1))
      .filter((idx) => idx >= 0);

    let cursor = 0;

    async function worker() {
      while (cursor < queueIndices.length) {
        if (runtime.paused) return;
        const idx = queueIndices[cursor++];
        const item = items[idx];
        if (!item || item.status !== 'pending') continue;

        const streamBaseId = `${jobId}_${idx}_${Date.now()}`;
        item.status = 'transferring';
        item.progress = 5;
        item.message = `正在从「${DRIVE_NAMES[src.driveType]}」原生流式拉取...`;
        updateMobileJobSnapshot(
          jobId,
          'running',
          items,
          `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`
        );

        let tempPath = '';
        try {
          let downloaded: {
            tempPath: string;
            sizeBytes: number;
            md5: string;
            sha1: string;
            blockMd5List: string[];
          };

          if (src.mode === 'sandbox') {
            const bytes = utf8ToUint8(`Panlema Sandbox File: ${item.fileName}\nPath: ${item.sourcePath || '/'}`);
            tempPath = `/virtual-sandbox/${streamBaseId}.part`;
            downloaded = {
              tempPath,
              sizeBytes: bytes.length,
              md5: md5Hex(bytes),
              sha1: await sha1Hex(bytes),
              blockMd5List: [md5Hex(bytes)],
            };
          } else {
            const sourceId = item.sourceFileId || item.fileId;
            const sourcePath = item.sourcePath || `/${item.fileName}`;
            let dlInfo = await resolveDownloadInfo(src, sourceId, sourcePath);

            const dlStreamId = `${streamBaseId}_dl`;
            const onDlProgress = (evt: { loadedBytes: number; totalBytes: number }) => {
              const knownTotal = evt.totalBytes > 0 ? evt.totalBytes : Number(item.sizeBytes || 0);
              if (knownTotal > 0) {
                item.sizeBytes = Math.max(item.sizeBytes, knownTotal);
                const dlPct = Math.min(44, Math.round((evt.loadedBytes / knownTotal) * 44));
                item.progress = Math.max(item.progress, 5 + dlPct);
                item.message = `正在从「${DRIVE_NAMES[src.driveType]}」流式拉取 (${formatMobileBytes(evt.loadedBytes)} / ${formatMobileBytes(knownTotal)})...`;
              } else {
                item.message = `正在从「${DRIVE_NAMES[src.driveType]}」流式拉取 (已接收 ${formatMobileBytes(evt.loadedBytes)})...`;
              }
              updateMobileJobSnapshot(
                jobId,
                'running',
                items,
                `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`
              );
            };

            runtime.activeStreamIds.add(dlStreamId);
            let dlRes = await nativeDownloadToTempFile({
              url: dlInfo.downloadUrl,
              headers: dlInfo.headers,
              driveType: src.driveType as 'quark' | 'uc' | 'baidu',
              streamId: dlStreamId,
              blockSize: 4 * 1024 * 1024,
              timeoutMs: 45000,
              onProgress: onDlProgress,
            }).finally(() => {
              runtime.activeStreamIds.delete(dlStreamId);
            });

            // Automatic 1-time __puus refresh retry on Quark/UC CDN 403
            if (!dlRes.ok && dlRes.status === 403 && (src.driveType === 'quark' || src.driveType === 'uc') && !runtime.paused) {
              dlInfo = await resolveDownloadInfo(src, sourceId, sourcePath);
              const retryId = `${streamBaseId}_dl2`;
              runtime.activeStreamIds.add(retryId);
              dlRes = await nativeDownloadToTempFile({
                url: dlInfo.downloadUrl,
                headers: dlInfo.headers,
                driveType: src.driveType as 'quark' | 'uc',
                streamId: retryId,
                blockSize: 4 * 1024 * 1024,
                timeoutMs: 45000,
                onProgress: onDlProgress,
              }).finally(() => {
                runtime.activeStreamIds.delete(retryId);
              });
            }

            if (runtime.paused) {
              if (dlRes.tempPath) await nativeDeleteTempFile(dlRes.tempPath);
              throw new MobileFriendlyError('搬运任务已暂停', 499);
            }

            if (!dlRes.ok || !dlRes.tempPath) {
              const detail = dlRes.error ? `：${dlRes.error}` : '';
              throw new MobileFriendlyError(
                `从「${DRIVE_NAMES[src.driveType]}」下载「${item.fileName}」失败 (HTTP ${dlRes.status}${detail})`,
                502
              );
            }

            tempPath = dlRes.tempPath;
            downloaded = {
              tempPath: dlRes.tempPath,
              sizeBytes: dlRes.sizeBytes,
              md5: dlRes.md5,
              sha1: dlRes.sha1,
              blockMd5List: dlRes.blockMd5List,
            };
          }

          item.sizeBytes = Math.max(item.sizeBytes, downloaded.sizeBytes);
          item.progress = 50;
          item.message = `拉取完成，正在分片直传至「${DRIVE_NAMES[dst.driveType]}」...`;
          updateMobileJobSnapshot(
            jobId,
            'running',
            items,
            `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`
          );

          if (runtime.paused) {
            throw new MobileFriendlyError('搬运任务已暂停', 499);
          }

          const relDir =
            item.relativePath && item.relativePath.includes('/')
              ? item.relativePath.slice(0, item.relativePath.lastIndexOf('/'))
              : '';
          const destFolderPath = joinDrivePath(targetDirPath, relDir);
          const targetFolder = await ensureTargetDirectory(dst, destFolderPath, dirCache);

          let uploaded: DriveFileItem;
          const upStreamPrefix = `${streamBaseId}_up`;
          const onUpProgress = (info: {
            uploadedBytes: number;
            totalBytes: number;
            chunksDone: number;
            chunksTotal: number;
          }) => {
            const upPct = info.totalBytes > 0 ? Math.round((info.uploadedBytes / info.totalBytes) * 50) : 50;
            item.progress = Math.min(99, Math.max(item.progress, 50 + upPct));
            item.chunksTotal = Math.max(1, info.chunksTotal);
            item.chunksDone = info.chunksDone;
            item.message = `正在分片直传至「${DRIVE_NAMES[dst.driveType]}」(${info.chunksDone}/${info.chunksTotal} 分片 · ${formatMobileBytes(info.uploadedBytes)} / ${formatMobileBytes(info.totalBytes)})...`;
            updateMobileJobSnapshot(
              jobId,
              'running',
              items,
              `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`
            );
          };

          if (dst.mode === 'sandbox') {
            uploaded = sandbox.createSandboxFile({
              accountId: dst.id,
              parentId: targetFolder.id,
              parentPath: targetFolder.path,
              name: item.fileName,
              sizeBytes: downloaded.sizeBytes,
              mimeType: item.mimeType || 'application/octet-stream',
            });
            onUpProgress({
              uploadedBytes: downloaded.sizeBytes,
              totalBytes: downloaded.sizeBytes,
              chunksDone: 1,
              chunksTotal: 1,
            });
          } else if (dst.driveType === 'quark') {
            uploaded = await quarkClient.uploadQuarkTempFile(dst.cookie, targetFolder.id, item.fileName, downloaded, {
              mimeType: item.mimeType,
              accountId: dst.id,
              parentPath: targetFolder.path,
              streamIdPrefix: upStreamPrefix,
              isAborted: () => runtime.paused,
              onProgress: onUpProgress,
            });
          } else if (dst.driveType === 'uc') {
            uploaded = await uploadMobileUcTempFile(dst.cookie, targetFolder.id, item.fileName, downloaded, {
              mimeType: item.mimeType,
              accountId: dst.id,
              parentPath: targetFolder.path,
              streamIdPrefix: upStreamPrefix,
              isAborted: () => runtime.paused,
              onProgress: onUpProgress,
            });
          } else if (dst.driveType === 'baidu') {
            uploaded = await baiduClient.uploadBaiduTempFile(dst.cookie, targetFolder.path, item.fileName, downloaded, {
              mimeType: item.mimeType,
              accountId: dst.id,
              streamIdPrefix: upStreamPrefix,
              isAborted: () => runtime.paused,
              onProgress: onUpProgress,
            });
          } else {
            throw new MobileFriendlyError(`${DRIVE_NAMES[dst.driveType]}暂不支持流式直传`, 400);
          }

          item.fileId = uploaded.id || item.fileId;
          item.targetPath = uploaded.path;
          item.progress = 100;
          item.chunksDone = item.chunksTotal;
          item.status = 'done';
          item.message = `已流式直传至 ${uploaded.path}`;
        } catch (err: any) {
          const isPause =
            runtime.paused || (err instanceof MobileFriendlyError && err.statusCode === 499);
          if (isPause) {
            item.status = 'pending';
            item.progress = 0;
            item.message = '任务已暂停，点击恢复可继续传输';
          } else {
            item.status = 'failed';
            item.message =
              err instanceof MobileFriendlyError
                ? err.message
                : String(err?.message || '跨盘流式搬运该文件失败');
          }
        } finally {
          if (tempPath && !tempPath.startsWith('/virtual-sandbox/')) {
            await nativeDeleteTempFile(tempPath);
          }
          updateMobileJobSnapshot(
            jobId,
            runtime.paused ? 'paused' : 'running',
            items,
            `已处理 ${items.filter((x) => x.status === 'done' || x.status === 'failed').length}/${items.length} 项`
          );
        }
      }
    }

    const workers = Array.from(
      { length: Math.min(concurrency, Math.max(1, queueIndices.length)) },
      () => worker()
    );
    await Promise.all(workers);

    const doneCount = items.filter((i) => i.status === 'done').length;
    const failedCount = items.filter((i) => i.status === 'failed').length;
    const pendingCount = items.filter((i) => i.status === 'pending').length;

    // Only materialize remaining empty subdirectories when at least one file succeeded
    if (!runtime.paused && doneCount > 0 && relativeDirs.length > 0) {
      for (const relDir of relativeDirs) {
        if (runtime.paused) break;
        await ensureTargetDirectory(dst, joinDrivePath(targetDirPath, relDir), dirCache).catch(() => {});
      }
    }

    let finalStatus: CrossTransferJob['status'];
    let finalSummary: string;

    if (runtime.paused) {
      finalStatus = 'paused';
      finalSummary = `任务已暂停：已完成 ${doneCount}/${items.length} 项，剩余 ${pendingCount} 项待恢复`;
    } else if (failedCount === 0 && pendingCount === 0) {
      finalStatus = 'success';
      finalSummary = `跨盘流式搬运完成！已将 ${doneCount} 个文件从「${src.name}」搬运至「${dst.name}」的 ${targetDirPath}`;
    } else if (doneCount > 0 && failedCount > 0) {
      finalStatus = 'partial';
      const firstErr = items.find((i) => i.status === 'failed')?.message || '';
      finalSummary = `部分搬运完成：成功 ${doneCount}/${items.length} 项，失败 ${failedCount} 项${firstErr ? `（${firstErr}）` : ''}`;
    } else {
      finalStatus = 'failed';
      const firstErr = items.find((i) => i.status === 'failed')?.message || '请检查账号登录态或手机网络';
      finalSummary = `跨盘搬运失败：0/${items.length} 项成功（${firstErr}）`;
    }

    updateMobileJobSnapshot(jobId, finalStatus, items, finalSummary);

    if (finalStatus !== 'paused') {
      const now = new Date().toISOString();
      saveMobileTask({
        type: 'cross_transfer',
        title: `跨网盘搬运：${src.name} → ${dst.name}`,
        status: finalStatus === 'success' ? 'success' : finalStatus === 'partial' ? 'partial' : 'failed',
        summary: finalSummary,
        steps: [
          { title: '递归解析源盘目录树', status: 'done', detail: `共解析 ${items.length} 个文件`, timestamp: now },
          {
            title: '手机原生流式跨盘中转',
            status: finalStatus === 'failed' ? 'failed' : 'done',
            detail: finalSummary,
            timestamp: now,
          },
        ],
        stats: {
          copiedCount: doneCount,
          failedCount,
          concurrency,
          targetDirPath,
        },
      });
      writeMobileLog(
        finalStatus === 'success' ? 'success' : finalStatus === 'partial' ? 'warn' : 'error',
        'cross_transfer',
        finalSummary
      );
    }

    activeMobileJobs.delete(jobId);
  };

  runtime.promise = run();
  activeMobileJobs.set(jobId, runtime);
  return runtime;
}

export async function startMobileCrossTransferJob(params: {
  sourceAccountId: string;
  targetAccountId: string;
  targetDirPath: string;
  fileIds: string[];
  sourceItems?: CrossTransferSourceItem[];
  concurrency?: number;
  waitForCompletion?: boolean;
}): Promise<{ job: CrossTransferJob; message: string }> {
  const store = getMobileStore();
  const src = store.accounts.find((a) => a.id === params.sourceAccountId);
  const dst = store.accounts.find((a) => a.id === params.targetAccountId);
  if (!src || !dst) {
    throw new MobileFriendlyError('请选择有效的来源网盘和目标网盘', 400);
  }
  if (src.id === dst.id) {
    throw new MobileFriendlyError('来源网盘和目标网盘不能是同一个账号哦', 400);
  }

  const fileIds = Array.isArray(params.fileIds) ? params.fileIds.filter(Boolean) : [];
  const sourceItems = Array.isArray(params.sourceItems) ? params.sourceItems : [];
  if (fileIds.length === 0 && sourceItems.length === 0) {
    throw new MobileFriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
  }

  const targetDirPath = normalizeDirPath(params.targetDirPath || '/我的推广资源/跨盘搬运');
  // Cap mobile concurrency at 3 to keep cellular/Wi-Fi sockets smooth and avoid cloud rate limits
  const concurrency = Math.min(3, Math.max(1, Number(params.concurrency || 2)));
  const now = new Date().toISOString();

  // Fast path: Sandbox -> Sandbox
  if (src.mode === 'sandbox' && dst.mode === 'sandbox') {
    const idsToCopy = fileIds.length > 0 ? fileIds : sourceItems.map((s) => s.id);
    const copied = sandbox.sandboxCopyCrossDrive({
      sourceAccountId: src.id,
      fileIds: idsToCopy,
      targetAccountId: dst.id,
      targetDirPath,
    });
    if (copied.copiedFiles.length === 0 && copied.copiedDirs.length === 0) {
      throw new MobileFriendlyError('未在来源沙盒账号中找到选中的文件或目录，请刷新后重新选择', 400);
    }

    const items: CrossTransferFileProgress[] = copied.copiedFiles.map((f) => ({
      fileId: f.id,
      sourceFileId: f.id,
      sourcePath: f.path,
      relativePath: f.path.startsWith(copied.targetFolderPath)
        ? f.path.slice(copied.targetFolderPath.length).replace(/^\/+/, '') || f.name
        : f.name,
      targetPath: f.path,
      fileName: f.name,
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
      chunksTotal: 1,
      chunksDone: 1,
      progress: 100,
      status: 'done',
      message: '沙盒递归搬运完成',
    }));
    const totalBytes = items.reduce((s, it) => s + it.sizeBytes, 0);
    const summary = `已将 ${items.length} 个文件${copied.copiedDirs.length > 0 ? `（含 ${copied.copiedDirs.length} 个子目录）` : ''}从「${src.name}」搬运至「${dst.name}」的 ${copied.targetFolderPath}`;

    const job: CrossTransferJob = {
      id: genId('ctj'),
      sourceAccountId: src.id,
      sourceAccountName: src.name,
      sourceDrive: src.driveType,
      targetAccountId: dst.id,
      targetAccountName: dst.name,
      targetDrive: dst.driveType,
      targetDirPath: copied.targetFolderPath,
      status: 'success',
      totalFiles: items.length,
      completedFiles: items.length,
      totalBytes,
      transferredBytes: totalBytes,
      concurrency,
      items,
      summary,
      createdAt: now,
      updatedAt: now,
    };
    store.crossTransferJobs.unshift(job);
    persistMobileStore();
    return { job, message: summary };
  }

  // Real streaming cross-drive path (Quark <-> Baidu <-> UC)
  assertMobileCrossAccountSupported(src, '来源');
  assertMobileCrossAccountSupported(dst, '目标');

  if (dst.mode === 'real' && dst.driveType === 'baidu') {
    const ensured = await baiduClient.ensureBaiduWriteSession(dst.cookie);
    persistRefreshedCookie(dst, ensured.refreshedCookie);
  }
  if (src.mode === 'real' && src.driveType === 'baidu') {
    const ensured = await baiduClient.ensureBaiduWriteSession(src.cookie);
    persistRefreshedCookie(src, ensured.refreshedCookie);
  }

  const resolvedSelection = await resolveSelectedItems(src, fileIds, sourceItems);
  if (resolvedSelection.length === 0) {
    throw new MobileFriendlyError('未能定位选中的来源文件或文件夹，请刷新源目录列表后重试', 400);
  }

  const tree = await resolveRecursiveTree(src, resolvedSelection);
  const dirCache: TargetDirCache = new Map();

  const items: CrossTransferFileProgress[] = tree.files.map((f) => {
    const chunks = Math.max(1, Math.ceil(Math.max(1, f.sizeBytes) / (4 * 1024 * 1024)));
    return {
      fileId: f.sourceFileId,
      sourceFileId: f.sourceFileId,
      sourcePath: f.sourcePath,
      relativePath: f.relativePath,
      targetPath: joinDrivePath(targetDirPath, f.relativePath),
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
      chunksTotal: chunks,
      chunksDone: 0,
      progress: 0,
      status: 'pending',
      message: '已加入流式搬运队列',
    };
  });

  const totalBytes = items.reduce((sum, it) => sum + it.sizeBytes, 0);
  const jobId = genId('ctj');

  // Selected only empty folder(s)
  if (items.length === 0) {
    const rootEnsured = await ensureTargetDirectory(dst, targetDirPath, dirCache);
    for (const relDir of tree.relativeDirs) {
      await ensureTargetDirectory(dst, joinDrivePath(rootEnsured.path, relDir), dirCache);
    }
    const summary = `已在「${dst.name}」的 ${rootEnsured.path} 创建 ${tree.relativeDirs.length} 个对应子目录（所选目录内暂无文件）`;
    const emptyJob: CrossTransferJob = {
      id: jobId,
      sourceAccountId: src.id,
      sourceAccountName: src.name,
      sourceDrive: src.driveType,
      targetAccountId: dst.id,
      targetAccountName: dst.name,
      targetDrive: dst.driveType,
      targetDirPath: rootEnsured.path,
      status: 'success',
      totalFiles: 0,
      completedFiles: 0,
      totalBytes: 0,
      transferredBytes: 0,
      concurrency,
      items: [],
      summary,
      createdAt: now,
      updatedAt: now,
    };
    store.crossTransferJobs.unshift(emptyJob);
    persistMobileStore();
    return { job: emptyJob, message: summary };
  }

  const initialSummary = `已启动跨盘流式搬运：共 ${items.length} 个文件${tree.relativeDirs.length > 0 ? `（含 ${tree.relativeDirs.length} 个子目录）` : ''}，并发 ${concurrency} 线程`;
  const job: CrossTransferJob = {
    id: jobId,
    sourceAccountId: src.id,
    sourceAccountName: src.name,
    sourceDrive: src.driveType,
    targetAccountId: dst.id,
    targetAccountName: dst.name,
    targetDrive: dst.driveType,
    targetDirPath,
    status: 'running',
    totalFiles: items.length,
    completedFiles: 0,
    totalBytes,
    transferredBytes: 0,
    concurrency,
    items,
    summary: initialSummary,
    createdAt: now,
    updatedAt: now,
  };
  store.crossTransferJobs.unshift(job);
  persistMobileStore();

  const runtime = launchMobileJobExecution(
    jobId,
    src,
    dst,
    targetDirPath,
    concurrency,
    items,
    dirCache,
    tree.relativeDirs
  );

  if (params.waitForCompletion) {
    await runtime.promise;
  }

  const latest = store.crossTransferJobs.find((j) => j.id === jobId) || job;
  return { job: latest, message: latest.summary };
}

export async function controlMobileCrossTransferJob(
  jobId: string,
  action: 'pause' | 'resume' | 'retry',
  opts: { waitForCompletion?: boolean } = {}
): Promise<{ job: CrossTransferJob; message: string }> {
  const store = getMobileStore();
  const job = store.crossTransferJobs.find((j) => j.id === jobId);
  if (!job) {
    throw new MobileFriendlyError('找不到该跨盘搬运任务', 404);
  }

  const src = store.accounts.find((a) => a.id === job.sourceAccountId);
  const dst = store.accounts.find((a) => a.id === job.targetAccountId);
  const isSandboxPair = src?.mode === 'sandbox' && dst?.mode === 'sandbox';

  if (action === 'pause') {
    const active = activeMobileJobs.get(jobId);
    if (active) {
      active.paused = true;
      for (const sid of active.activeStreamIds) {
        void nativeAbortStream(sid);
      }
    }
    const items = job.items.map((it) =>
      it.status === 'transferring'
        ? { ...it, status: 'pending' as const, progress: 0, message: '任务已暂停，点击恢复可继续传输' }
        : it
    );
    const summary = `任务已暂停：已完成 ${items.filter((i) => i.status === 'done').length}/${items.length} 项`;
    updateMobileJobSnapshot(jobId, 'paused', items, summary);
    return { job, message: summary };
  }

  if (isSandboxPair) {
    const items = job.items.map((it) => ({
      ...it,
      chunksDone: it.chunksTotal,
      progress: 100,
      status: 'done' as const,
      message: action === 'retry' ? '重试校验完成' : '恢复传输完成',
    }));
    const summary = `沙盒跨盘任务已${action === 'retry' ? '重试完成' : '恢复完成'}`;
    updateMobileJobSnapshot(jobId, 'success', items, summary);
    return { job, message: summary };
  }

  if (!src || !dst) {
    throw new MobileFriendlyError('原搬运任务关联的来源或目标账号已被删除，请重新创建任务', 400);
  }
  assertMobileCrossAccountSupported(src, '来源');
  assertMobileCrossAccountSupported(dst, '目标');

  if (dst.mode === 'real' && dst.driveType === 'baidu') {
    const ensured = await baiduClient.ensureBaiduWriteSession(dst.cookie);
    persistRefreshedCookie(dst, ensured.refreshedCookie);
  }
  if (src.mode === 'real' && src.driveType === 'baidu') {
    const ensured = await baiduClient.ensureBaiduWriteSession(src.cookie);
    persistRefreshedCookie(src, ensured.refreshedCookie);
  }

  if (activeMobileJobs.has(jobId)) {
    return { job, message: '该跨盘搬运任务已在运行中' };
  }

  const items: CrossTransferFileProgress[] = job.items.map((it) => {
    if (action === 'retry' && (it.status === 'failed' || it.status === 'pending' || it.status === 'transferring')) {
      return { ...it, status: 'pending' as const, progress: 0, chunksDone: 0, message: '等待重试流式传输...' };
    }
    if (action === 'resume' && (it.status === 'pending' || it.status === 'transferring')) {
      return { ...it, status: 'pending' as const, progress: 0, chunksDone: 0, message: '等待恢复流式传输...' };
    }
    return { ...it };
  });

  if (!items.some((i) => i.status === 'pending')) {
    return { job, message: '所有文件均已完成，无需重复传输' };
  }

  const dirCache: TargetDirCache = new Map();
  const runningSummary = `${action === 'retry' ? '正在重试失败项' : '正在恢复传输'}（剩余 ${items.filter((i) => i.status === 'pending').length} 项）...`;
  updateMobileJobSnapshot(jobId, 'running', items, runningSummary);

  const runtime = launchMobileJobExecution(
    jobId,
    src,
    dst,
    job.targetDirPath,
    Math.min(3, Math.max(1, job.concurrency || 2)),
    items,
    dirCache
  );
  if (opts.waitForCompletion) {
    await runtime.promise;
  }

  const latest = store.crossTransferJobs.find((j) => j.id === jobId) || job;
  return { job: latest, message: latest.summary };
}

export function deleteMobileCrossTransferJob(jobId: string): void {
  const active = activeMobileJobs.get(jobId);
  if (active) {
    active.paused = true;
    for (const sid of active.activeStreamIds) {
      void nativeAbortStream(sid);
    }
    activeMobileJobs.delete(jobId);
  }
  const store = getMobileStore();
  store.crossTransferJobs = store.crossTransferJobs.filter((j) => j.id !== jobId);
  persistMobileStore();
}
