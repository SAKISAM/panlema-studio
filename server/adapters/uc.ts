import crypto from 'node:crypto';
import fs from 'node:fs';
import type { DriveFileItem } from '../../shared/types.js';
import {
  FriendlyError,
  type DownloadUrlResult,
  type LinkCheckResult,
  type UploadProgressInfo,
  type VerifyAccountResult,
} from './types.js';
import {
  fetchWithTimeout,
  getChunkUploadTimeoutMs,
  isRetryableHttpStatus,
  withChunkRetry,
} from './chunkRetry.js';

const UC_BASE = 'https://pc-api.uc.cn/1/clouddrive';
const UC_QUERY = 'pr=UCBrowser&fr=pc';
const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OSS_UA = 'aliyun-sdk-js/6.6.1 Chrome 98.0.4758.80 on Windows 10 64-bit';

function buildHeaders(cookie?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://drive.uc.cn/',
    Origin: 'https://drive.uc.cn',
    Accept: 'application/json, text/plain, */*',
    ...extra,
  };
  if (cookie && cookie.trim()) {
    headers.Cookie = cookie.trim();
  }
  return headers;
}

async function fetchJson(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new FriendlyError('UC 网盘操作已取消或暂停', 499);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { rawText: text.slice(0, 300) };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    if (externalSignal?.aborted) {
      throw new FriendlyError('UC 网盘操作已取消或暂停', 499);
    }
    if (err?.name === 'AbortError') {
      throw new FriendlyError('连接 UC 网盘超时，请检查网络后再试一次', 504);
    }
    throw new FriendlyError('暂时连不上 UC 网盘服务器，请稍后再试', 502);
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function extractUcPwdId(shareUrl: string): string | null {
  const match = shareUrl.match(/(?:drive|fast)\.uc\.cn\/s\/([A-Za-z0-9_-]+)/i);
  return match ? match[1] : null;
}

function mapUcError(code: number | undefined, fallback: string, rawMessage?: string): string {
  switch (code) {
    case 401:
    case 41001:
    case 41002:
      return 'UC 网盘账号 Cookie 已过期或填写不完整，请按引导从 drive.uc.cn 重新复制';
    case 41004:
    case 41009:
      return '这个 UC 分享链接需要提取码，或者提取码填错了';
    case 41006:
      return '这个 UC 分享链接不存在，或内容已失效下架';
    case 41008:
    case 41010:
    case 41011:
      return '这个 UC 分享链接已过期，或者被原主人取消了';
    case 23008:
      return 'UC 网盘同名文件或文件夹已存在，请换个名称再试';
    case 31001:
      return 'UC 网盘剩余空间不足，请清理一下空间再试';
    case 32003:
      return '操作太快被 UC 网盘限流了，请稍后再试';
    default:
      if (rawMessage && /[\u4e00-\u9fa5]/.test(rawMessage) && rawMessage.length <= 80) {
        return `UC 网盘返回：${rawMessage}`;
      }
      return fallback;
  }
}

function mapUcItem(item: any, accountId: string, parentFid: string, normalizedBase: string): DriveFileItem {
  const isDir = Boolean(item.dir || item.file_type === 0);
  const name = String(item.file_name || '未命名文件');
  return {
    id: String(item.fid),
    accountId,
    parentId: parentFid,
    name,
    path: `${normalizedBase}/${name}`,
    isDir,
    sizeBytes: Number(item.size || 0),
    mimeType: isDir ? 'inode/directory' : String(item.format_type || 'application/octet-stream'),
    updatedAt: item.updated_at ? new Date(Number(item.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function verifyAccount(cookie: string): Promise<VerifyAccountResult> {
  if (!cookie || cookie.trim().length < 10) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: '还没有填入 UC 网盘 Cookie，请先从 drive.uc.cn 复制后再测试',
    };
  }

  try {
    const memberRes = await fetchJson(
      `${UC_BASE}/member?${UC_QUERY}&fetch_subscribe=true&__ch=1&fetch_identity=true`,
      { method: 'GET', headers: buildHeaders(cookie) }
    );

    if (memberRes.status === 401 || memberRes.data?.code === 41001 || memberRes.data?.status === 401) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: 'UC 网盘 Cookie 已过期或未登录，请重新从 drive.uc.cn 复制',
      };
    }

    if (memberRes.data?.code !== 0 || !memberRes.data?.data) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: mapUcError(
          memberRes.data?.code,
          '校验 UC 网盘账号失败，请确认复制的是完整的 Cookie 内容',
          memberRes.data?.message
        ),
      };
    }

    const memberData = memberRes.data.data;
    const usedBytes = Number(memberData.use_capacity || 0);
    const totalBytes = Number(memberData.total_capacity || 0);

    let nickname = 'UC 网盘用户';
    try {
      const infoRes = await fetchJson('https://drive.uc.cn/account/info?fr=pc&platform=pc', {
        method: 'GET',
        headers: buildHeaders(cookie),
        timeoutMs: 6000,
      });
      if (infoRes.data?.data?.nickname) {
        nickname = String(infoRes.data.data.nickname);
      }
    } catch {
      // Optional nickname lookup failure is non-fatal
    }

    return {
      ok: true,
      nickname,
      usedBytes,
      totalBytes,
      message: `账号在线正常（${nickname}）`,
    };
  } catch (err: any) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: err instanceof FriendlyError ? err.message : '连接 UC 网盘失败，请检查网络',
    };
  }
}

export async function listFiles(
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
    const url = `${UC_BASE}/file/sort?${UC_QUERY}&pdir_fid=${encodeURIComponent(targetFid)}&_page=${page}&_size=${pageSize}&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`;
    const res = await fetchJson(url, {
      method: 'GET',
      headers: buildHeaders(cookie),
    });

    if (res.status === 401 || res.data?.code !== 0) {
      throw new FriendlyError(
        mapUcError(res.data?.code, '读取 UC 网盘目录失败，请检查账号 Cookie 是否有效', res.data?.message),
        400
      );
    }

    const list: any[] = res.data?.data?.list || [];
    for (const item of list) {
      allItems.push(mapUcItem(item, accountId, targetFid, normalizedBase));
    }

    const total = Number(res.data?.metadata?._total ?? allItems.length);
    if (list.length < pageSize || allItems.length >= total) {
      break;
    }
  }

  return allItems;
}

export async function listFilesRecursive(
  cookie: string,
  accountId: string,
  pdirFid = '0',
  parentPath = '/',
  options: { maxDepth?: number; maxItems?: number } = {}
): Promise<DriveFileItem[]> {
  const maxDepth = options.maxDepth ?? 8;
  const maxItems = options.maxItems ?? 1000;
  const collected: DriveFileItem[] = [];
  const queue: Array<{ fid: string; path: string; depth: number }> = [
    { fid: pdirFid === 'root' || !pdirFid ? '0' : pdirFid, path: parentPath || '/', depth: 0 },
  ];

  while (queue.length > 0 && collected.length < maxItems) {
    const current = queue.shift()!;
    const children = await listFiles(cookie, accountId, current.fid, current.path);
    for (const child of children) {
      collected.push(child);
      if (collected.length >= maxItems) break;
      if (child.isDir && current.depth < maxDepth) {
        queue.push({ fid: child.id, path: child.path, depth: current.depth + 1 });
      }
    }
  }

  return collected;
}

export async function createDirectory(
  cookie: string,
  pdirFid: string,
  folderName: string
): Promise<{ fid: string; name: string }> {
  const normalizedParent = pdirFid === 'root' || !pdirFid ? '0' : pdirFid;
  const res = await fetchJson(`${UC_BASE}/file?${UC_QUERY}`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      pdir_fid: normalizedParent,
      file_name: folderName,
      dir_path: '',
      dir_init_lock: false,
    }),
  });

  if (res.data?.code !== 0 || !res.data?.data?.fid) {
    throw new FriendlyError(
      mapUcError(res.data?.code, `在 UC 网盘创建文件夹「${folderName}」失败`, res.data?.message),
      400
    );
  }
  return { fid: String(res.data.data.fid), name: folderName };
}

export const createFolder = createDirectory;

export async function ensureFolderPath(
  cookie: string,
  accountId: string,
  targetDirPath: string
): Promise<{ fid: string; path: string }> {
  const cleaned = (targetDirPath || '/').trim().replace(/\\/g, '/');
  const segments = cleaned
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return { fid: '0', path: '/' };
  }

  let currentFid = '0';
  let currentPath = '';

  for (const seg of segments) {
    const children = await listFiles(cookie, accountId, currentFid, currentPath || '/');
    const existing = children.find((f) => f.isDir && f.name === seg);
    if (existing) {
      currentFid = existing.id;
      currentPath = `${currentPath}/${seg}`;
    } else {
      const created = await createDirectory(cookie, currentFid, seg);
      currentFid = created.fid;
      currentPath = `${currentPath}/${seg}`;
    }
  }

  return { fid: currentFid, path: currentPath || '/' };
}

const UC_PC_DOWNLOAD_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uc-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

function extractUcSetCookieLines(headers?: Headers): string[] {
  if (!headers) return [];
  if (typeof (headers as any).getSetCookie === 'function') {
    const list = (headers as any).getSetCookie();
    if (Array.isArray(list) && list.length > 0) return list;
  }
  const raw = headers.get('set-cookie');
  return raw ? raw.split(/,(?=\s*[A-Za-z0-9_-]+=)/) : [];
}

function mergeUcCookieWithSetCookies(
  baseCookie: string,
  setCookieLines: string[]
): { cookie: string; changed: boolean } {
  const jar = new Map<string, string>();
  for (const seg of (baseCookie || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      const k = seg.slice(0, idx).trim();
      const v = seg.slice(idx + 1).trim();
      if (k) jar.set(k, v);
    }
  }
  let changed = false;
  for (const line of setCookieLines) {
    const firstPair = String(line || '').split(';', 1)[0] || '';
    const idx = firstPair.indexOf('=');
    if (idx > 0) {
      const k = firstPair.slice(0, idx).trim();
      const v = firstPair.slice(idx + 1).trim();
      if (k && v && jar.get(k) !== v) {
        jar.set(k, v);
        changed = true;
      }
    }
  }
  const merged = Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return { cookie: merged || baseCookie.trim(), changed };
}

async function refreshUcDownloadCookie(
  cookie: string,
  signal?: AbortSignal
): Promise<{ cookie: string; changed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const cfgRes = await fetch(`${UC_BASE}/config?${UC_QUERY}`, {
      method: 'GET',
      headers: buildHeaders(cookie, { 'User-Agent': UC_PC_DOWNLOAD_UA }),
      signal: controller.signal,
    });
    const setCookies = extractUcSetCookieLines(cfgRes.headers);
    await cfgRes.text().catch(() => '');
    if (setCookies.length > 0) {
      return mergeUcCookieWithSetCookies(cookie, setCookies);
    }
  } catch {
    // Non-fatal fallback
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  return { cookie: cookie.trim(), changed: false };
}

export async function getDownloadUrl(
  cookie: string,
  fid: string,
  signal?: AbortSignal
): Promise<DownloadUrlResult> {
  const refreshed = await refreshUcDownloadCookie(cookie, signal);
  let activeCookie = refreshed.cookie;
  let cookieChanged = refreshed.changed;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  let status = 0;
  let data: any = null;
  try {
    const rawRes = await fetch(`${UC_BASE}/file/download?${UC_QUERY}`, {
      method: 'POST',
      headers: buildHeaders(activeCookie, {
        'Content-Type': 'application/json',
        'User-Agent': UC_PC_DOWNLOAD_UA,
      }),
      body: JSON.stringify({ fids: [fid] }),
      signal: controller.signal,
    });
    status = rawRes.status;
    const dlSetCookies = extractUcSetCookieLines(rawRes.headers);
    if (dlSetCookies.length > 0) {
      const merged2 = mergeUcCookieWithSetCookies(activeCookie, dlSetCookies);
      activeCookie = merged2.cookie;
      cookieChanged = cookieChanged || merged2.changed;
    }
    const text = await rawRes.text();
    try {
      data = JSON.parse(text);
    } catch {
      data = { rawText: text.slice(0, 300) };
    }
  } catch (err: any) {
    if (signal?.aborted) {
      throw new FriendlyError('下载已暂停或取消', 499);
    }
    if (err?.name === 'AbortError') {
      throw new FriendlyError('连接 UC 网盘超时，请检查网络后再试一次', 504);
    }
    throw new FriendlyError('暂时连不上 UC 网盘服务器，请稍后再试', 502);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (status === 401 || data?.code !== 0) {
    throw new FriendlyError(
      mapUcError(data?.code, '获取 UC 网盘文件下载直链失败，请检查账号 Cookie 或文件权限', data?.message),
      400
    );
  }

  const list = Array.isArray(data?.data) ? data.data : [];
  const first = list[0];
  if (!first?.download_url) {
    throw new FriendlyError('UC 网盘未返回可用的文件下载直链（可能是目录或受限文件）', 400);
  }

  return {
    downloadUrl: String(first.download_url),
    headers: {
      Cookie: activeCookie,
      Referer: 'https://drive.uc.cn/',
      Origin: 'https://drive.uc.cn',
      'User-Agent': UC_PC_DOWNLOAD_UA,
    },
    fileName: first.file_name ? String(first.file_name) : undefined,
    sizeBytes: first.size !== undefined ? Number(first.size) : undefined,
    md5: first.md5 ? String(first.md5) : undefined,
    ...(cookieChanged ? { refreshedCookie: activeCookie } : {}),
  };
}

async function computeFileHashes(filePath: string): Promise<{ md5: string; sha1: string; size: number }> {
  const md5 = crypto.createHash('md5');
  const sha1 = crypto.createHash('sha1');
  let size = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      md5.update(buf);
      sha1.update(buf);
      size += buf.length;
    });
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return { md5: md5.digest('hex'), sha1: sha1.digest('hex'), size };
}

async function readChunkRange(filePath: string, start: number, length: number): Promise<Buffer> {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export async function uploadFile(
  cookie: string,
  parentFid: string,
  fileName: string,
  source: Buffer | { filePath: string; sizeBytes?: number; md5?: string; sha1?: string },
  opts: {
    mimeType?: string;
    accountId?: string;
    parentPath?: string;
    onProgress?: (info: UploadProgressInfo) => void;
    signal?: AbortSignal;
  } = {}
): Promise<DriveFileItem> {
  const mimeType = opts.mimeType || 'application/octet-stream';
  const accountId = opts.accountId || '';
  const parentPath = opts.parentPath || '/';
  const targetFid = parentFid === 'root' || !parentFid ? '0' : parentFid;
  const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');

  let totalSize = 0;
  let md5 = '';
  let sha1 = '';
  let rawBuffer: Buffer | null = null;
  let filePath = '';

  if (Buffer.isBuffer(source)) {
    rawBuffer = source;
    totalSize = source.length;
    md5 = crypto.createHash('md5').update(source).digest('hex');
    sha1 = crypto.createHash('sha1').update(source).digest('hex');
  } else {
    filePath = source.filePath;
    if (source.md5 && source.sha1 && source.sizeBytes !== undefined) {
      md5 = source.md5;
      sha1 = source.sha1;
      totalSize = source.sizeBytes;
    } else {
      const hashes = await computeFileHashes(filePath);
      md5 = source.md5 || hashes.md5;
      sha1 = source.sha1 || hashes.sha1;
      totalSize = source.sizeBytes ?? hashes.size;
    }
  }

  const now = Date.now();

  // 1. Pre-upload initialization
  const preRes = await fetchJson(`${UC_BASE}/file/upload/pre?${UC_QUERY}`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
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
    signal: opts.signal,
  });

  if (preRes.data?.code !== 0 || !preRes.data?.data?.task_id) {
    throw new FriendlyError(
      mapUcError(preRes.data?.code, `UC 网盘上传「${fileName}」初始化失败`, preRes.data?.message),
      400
    );
  }

  const preData = preRes.data.data;
  const taskId = String(preData.task_id);
  const partSize = Math.max(
    1024 * 1024,
    Number(preRes.data?.metadata?.part_size || preData.part_size || 4 * 1024 * 1024)
  );
  const chunksTotal = Math.max(1, Math.ceil(Math.max(1, totalSize) / partSize));

  // 2. Hash rapid-upload check
  const hashRes = await fetchJson(`${UC_BASE}/file/update/hash?${UC_QUERY}`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5, sha1, task_id: taskId }),
    signal: opts.signal,
  });

  if (hashRes.data?.code !== 0) {
    throw new FriendlyError(
      mapUcError(hashRes.data?.code, `UC 网盘校验「${fileName}」哈希失败`, hashRes.data?.message),
      400
    );
  }

  // 3. Multipart OSS upload + CompleteMultipartUpload if not rapid-uploaded
  if (!hashRes.data?.data?.finish && totalSize > 0) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    if (!obj_key || !bucket || !upload_id || !auth_info) {
      throw new FriendlyError(`UC 网盘预上传未返回完整 OSS 分片参数（${fileName}）`, 502);
    }

    const ossHost = String(upload_url || 'https://pds.uc.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < totalSize) {
      if (opts.signal?.aborted) {
        throw new FriendlyError('UC 网盘上传已取消或暂停', 499);
      }
      const chunkLen = Math.min(partSize, totalSize - offset);
      const chunk = rawBuffer
        ? rawBuffer.subarray(offset, offset + chunkLen)
        : await readChunkRange(filePath, offset, chunkLen);
      const chunkTimeoutMs = getChunkUploadTimeoutMs(chunk.length);

      const etag = await withChunkRetry(
        async () => {
          const gmtDate = new Date().toUTCString();
          const authMeta = `PUT\n\n${mimeType}\n${gmtDate}\nx-oss-date:${gmtDate}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;

          const authRes = await fetchJson(`${UC_BASE}/file/upload/auth?${UC_QUERY}`, {
            method: 'POST',
            headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
            signal: opts.signal,
          });

          if (authRes.data?.code !== 0 || !authRes.data?.data?.auth_key) {
            throw new FriendlyError(
              mapUcError(authRes.data?.code, `获取 UC 网盘分片 #${partNumber} 上传授权签名失败`, authRes.data?.message),
              isRetryableHttpStatus(authRes.status) ? authRes.status : 400
            );
          }

          const putUrl = `https://${bucket}.${ossHost}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;
          const putRes = await fetchWithTimeout(
            putUrl,
            {
              method: 'PUT',
              headers: {
                Authorization: String(authRes.data.data.auth_key),
                'Content-Type': mimeType,
                'x-oss-date': gmtDate,
                'x-oss-user-agent': OSS_UA,
              },
              body: new Uint8Array(chunk),
              signal: opts.signal,
            },
            chunkTimeoutMs,
            'UC 网盘上传已取消或暂停',
            `上传「${fileName}」分片 #${partNumber} 到 UC 超时`
          );
          const partEtag = putRes.headers.get('etag');
          if (!putRes.ok || !partEtag) {
            const errStatus = !putRes.ok
              ? isRetryableHttpStatus(putRes.status)
                ? putRes.status
                : putRes.status >= 400 && putRes.status < 500
                ? putRes.status
                : 502
              : 502;
            throw new FriendlyError(
              `上传「${fileName}」分片 #${partNumber} 到 UC 存储节点失败 (HTTP ${putRes.status})`,
              errStatus
            );
          }
          return partEtag;
        },
        { signal: opts.signal }
      );

      uploadedParts.push({ partNumber, etag });
      offset += chunk.length;
      opts.onProgress?.({
        uploadedBytes: offset,
        totalBytes: totalSize,
        chunksDone: partNumber,
        chunksTotal,
      });
      partNumber++;
    }

    // Complete multipart upload with callback
    const partsXml = uploadedParts
      .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
      .join('');
    const xmlBody = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;
    const md5Xml = crypto.createHash('md5').update(xmlBody).digest('base64');
    const callbackB64 = Buffer.from(JSON.stringify(callback || {})).toString('base64');
    await withChunkRetry(
      async () => {
        const gmtDate2 = new Date().toUTCString();
        const commitMeta = `POST\n${md5Xml}\napplication/xml\n${gmtDate2}\nx-oss-callback:${callbackB64}\nx-oss-date:${gmtDate2}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?uploadId=${upload_id}`;

        const commitAuthRes = await fetchJson(`${UC_BASE}/file/upload/auth?${UC_QUERY}`, {
          method: 'POST',
          headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
          signal: opts.signal,
        });
        if (commitAuthRes.data?.code !== 0 || !commitAuthRes.data?.data?.auth_key) {
          throw new FriendlyError(
            '获取 UC 网盘上传合并签名失败',
            isRetryableHttpStatus(commitAuthRes.status) ? commitAuthRes.status : 400
          );
        }

        const commitUrl = `https://${bucket}.${ossHost}/${obj_key}?uploadId=${upload_id}`;
        const commitRes = await fetchWithTimeout(
          commitUrl,
          {
            method: 'POST',
            headers: {
              Authorization: String(commitAuthRes.data.data.auth_key),
              'Content-MD5': md5Xml,
              'Content-Type': 'application/xml',
              'x-oss-callback': callbackB64,
              'x-oss-date': gmtDate2,
              'x-oss-user-agent': OSS_UA,
            },
            body: xmlBody,
            signal: opts.signal,
          },
          30_000,
          'UC 网盘上传已取消或暂停',
          'UC 网盘分片合并请求超时'
        );
        if (!commitRes.ok) {
          throw new FriendlyError(
            `UC 网盘分片合并失败 (HTTP ${commitRes.status})`,
            isRetryableHttpStatus(commitRes.status) ? commitRes.status : 502
          );
        }
      },
      { signal: opts.signal }
    );
  } else {
    opts.onProgress?.({
      uploadedBytes: totalSize,
      totalBytes: totalSize,
      chunksDone: chunksTotal,
      chunksTotal,
    });
  }

  // 4. Finish upload
  const finishRes = await fetchJson(`${UC_BASE}/file/upload/finish?${UC_QUERY}`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
    signal: opts.signal,
  });

  if (finishRes.data?.code !== 0 || !finishRes.data?.data?.fid) {
    throw new FriendlyError(
      mapUcError(finishRes.data?.code, `完成 UC 网盘上传「${fileName}」失败`, finishRes.data?.message),
      400
    );
  }

  const fin = finishRes.data.data;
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

export async function checkShareLink(shareUrl: string, passcode = ''): Promise<LinkCheckResult> {
  const pwdId = extractUcPwdId(shareUrl);
  if (!pwdId) {
    return { status: 'expired', message: '不是有效的 UC 网盘分享链接' };
  }

  try {
    const res = await fetchJson(`${UC_BASE}/share/sharepage/token?${UC_QUERY}`, {
      method: 'POST',
      headers: buildHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pwd_id: pwdId, passcode }),
      timeoutMs: 8000,
    });
    const code = res.data?.code;
    if (code === 0) {
      return {
        status: 'valid',
        title: res.data?.data?.title ? String(res.data.data.title) : undefined,
        message: 'UC 网盘分享链接有效',
        httpStatus: res.status,
      };
    }
    if (code === 41004 || code === 41009) {
      return { status: 'need_code', message: 'UC 网盘链接有效，需要正确提取码', httpStatus: res.status };
    }
    return { status: 'expired', message: 'UC 网盘分享链接已失效或被取消', httpStatus: res.status };
  } catch {
    return { status: 'unknown', message: '检测 UC 网盘链接时网络超时' };
  }
}
