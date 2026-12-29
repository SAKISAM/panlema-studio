import crypto from 'node:crypto';
import fs from 'node:fs';
import type { DriveFileItem } from '../../shared/types.js';
import {
  FriendlyError,
  type CreateShareResult,
  type DownloadUrlResult,
  type LinkCheckResult,
  type TransferResult,
  type UploadProgressInfo,
  type VerifyAccountResult,
} from './types.js';
import {
  fetchWithTimeout,
  getChunkUploadTimeoutMs,
  isRetryableHttpStatus,
  withChunkRetry,
} from './chunkRetry.js';

const QUARK_BASE = 'https://drive-pc.quark.cn/1/clouddrive';
const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OSS_UA = 'aliyun-sdk-js/6.6.1 Chrome 98.0.4758.80 on Windows 10 64-bit';

function buildHeaders(cookie?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://pan.quark.cn/',
    Origin: 'https://pan.quark.cn',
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
      throw new FriendlyError('夸克网盘操作已取消或暂停', 499);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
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
      throw new FriendlyError('夸克网盘操作已取消或暂停', 499);
    }
    if (err?.name === 'AbortError') {
      throw new FriendlyError('连接夸克网盘超时，请检查网络后再试一次', 504);
    }
    throw new FriendlyError('暂时连不上夸克网盘服务器，请稍后再试', 502);
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function extractQuarkPwdId(shareUrl: string): string | null {
  const match = shareUrl.match(/pan\.quark\.cn\/s\/([A-Za-z0-9_-]+)/i);
  return match ? match[1] : null;
}

function mapQuarkError(code: number | undefined, fallback: string, rawMessage?: string): string {
  switch (code) {
    case 401:
    case 41001:
    case 41002:
      return '夸克账号 Cookie 已过期或填写不完整，请按 3 步引导重新复制';
    case 41004:
    case 41009:
      return '这个分享链接需要提取码，或者提取码填错了';
    case 41006:
      return '这个分享链接不存在，或内容已失效下架';
    case 41008:
    case 41010:
    case 41011:
      return '这个分享链接已过期，或者被原主人取消了';
    case 41017:
      return '这条分享链接是你自己账号创建的，夸克官方禁止转存自己的分享；请粘贴别人的夸克分享链接，或切换到另一个夸克账号接收';
    case 23008:
      return '同名文件或文件夹已存在，请换个名称再试';
    case 31001:
      return '网盘剩余空间不足，请清理一下空间再试';
    case 32003:
      return '操作太快被网盘限流了，建议在设置里切到「保守防封」档位稍后再试';
    default:
      if (rawMessage && /[\u4e00-\u9fa5]/.test(rawMessage) && rawMessage.length <= 80) {
        return `夸克返回：${rawMessage}`;
      }
      return fallback;
  }
}

function mapQuarkItem(item: any, accountId: string, parentFid: string, normalizedBase: string): DriveFileItem {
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
      message: '还没有填入夸克 Cookie，请按 3 步引导复制后再测试',
    };
  }

  try {
    const memberRes = await fetchJson(
      `${QUARK_BASE}/member?pr=ucpro&fr=pc&fetch_subscribe=true&__ch=1&fetch_identity=true`,
      { method: 'GET', headers: buildHeaders(cookie) }
    );

    if (memberRes.status === 401 || memberRes.data?.code === 41001 || memberRes.data?.status === 401) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '夸克 Cookie 已过期或未登录，请按 3 步引导重新复制',
      };
    }

    if (memberRes.data?.code !== 0 || !memberRes.data?.data) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: mapQuarkError(
          memberRes.data?.code,
          '校验夸克账号失败，请确认复制的是完整的 Cookie 内容'
        ),
      };
    }

    const memberData = memberRes.data.data;
    const usedBytes = Number(memberData.use_capacity || 0);
    const totalBytes = Number(memberData.total_capacity || 0);

    let nickname = '夸克网盘用户';
    try {
      const infoRes = await fetchJson('https://pan.quark.cn/account/info?fr=pc&platform=pc', {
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
      message: err instanceof FriendlyError ? err.message : '连接夸克网盘失败，请检查网络',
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
    const url = `${QUARK_BASE}/file/sort?pr=ucpro&fr=pc&pdir_fid=${encodeURIComponent(targetFid)}&_page=${page}&_size=${pageSize}&_fetch_total=1&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc&_t=${Date.now()}`;
    const res = await fetchJson(url, {
      method: 'GET',
      headers: buildHeaders(cookie, { 'Cache-Control': 'no-cache' }),
    });

    if (res.status === 401 || res.data?.code !== 0) {
      throw new FriendlyError(
        mapQuarkError(res.data?.code, '读取夸克目录失败，请检查账号 Cookie 是否有效'),
        400
      );
    }

    const list: any[] = res.data?.data?.list || [];
    for (const item of list) {
      allItems.push(mapQuarkItem(item, accountId, targetFid, normalizedBase));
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
  const maxDepth = options.maxDepth ?? 4;
  const maxItems = options.maxItems ?? 400;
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

export async function checkShareLink(shareUrl: string, passcode = ''): Promise<LinkCheckResult> {
  const pwdId = extractQuarkPwdId(shareUrl);
  if (!pwdId) {
    return {
      status: 'expired',
      message: '不是有效的夸克分享链接格式',
    };
  }

  try {
    const tokenRes = await fetchJson(`${QUARK_BASE}/share/sharepage/token?pr=ucpro&fr=pc`, {
      method: 'POST',
      headers: buildHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pwd_id: pwdId, passcode }),
      timeoutMs: 8000,
    });

    const code = tokenRes.data?.code;
    if (code === 0 && tokenRes.data?.data?.stoken) {
      const title = tokenRes.data?.data?.title
        ? String(tokenRes.data.data.title)
        : undefined;
      return {
        status: 'valid',
        title,
        message: '夸克分享链接有效，可正常保存',
        httpStatus: tokenRes.status,
      };
    }

    if (code === 41004 || code === 41009) {
      return {
        status: 'need_code',
        message: passcode ? '提取码不正确，请检查原分享文案' : '链接有效但需要提取码',
        httpStatus: tokenRes.status,
      };
    }

    if (code === 41006 || code === 41008 || code === 41010 || code === 41011 || tokenRes.status === 404) {
      return {
        status: 'expired',
        message: mapQuarkError(code, '分享链接已失效或被取消'),
        httpStatus: tokenRes.status,
      };
    }

    return {
      status: 'unknown',
      message: mapQuarkError(code, '暂时无法确认该夸克链接状态，请稍后再试'),
      httpStatus: tokenRes.status,
    };
  } catch (err: any) {
    return {
      status: 'unknown',
      message: err instanceof FriendlyError ? err.message : '检测夸克链接时网络超时',
    };
  }
}

export async function createFolder(
  cookie: string,
  pdirFid: string,
  folderName: string
): Promise<{ fid: string; name: string }> {
  const normalizedParent = pdirFid === 'root' || !pdirFid ? '0' : pdirFid;
  const res = await fetchJson(`${QUARK_BASE}/file?pr=ucpro&fr=pc`, {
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
      mapQuarkError(res.data?.code, `在夸克创建文件夹「${folderName}」失败`),
      400
    );
  }
  return { fid: String(res.data.data.fid), name: folderName };
}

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
      try {
        const created = await createFolder(cookie, currentFid, seg);
        currentFid = created.fid;
        currentPath = `${currentPath}/${seg}`;
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (!/同名|已存在|23008/i.test(msg)) throw err;
        // Quark eventual consistency: freshly created folder can lag briefly in listFiles
        let recovered: DriveFileItem | undefined;
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          const refreshed = await listFiles(cookie, accountId, currentFid, currentPath || '/');
          recovered = refreshed.find((f) => f.isDir && f.name === seg);
          if (recovered) break;
        }
        if (!recovered) throw err;
        currentFid = recovered.id;
        currentPath = `${currentPath}/${seg}`;
      }
    }
  }

  return { fid: currentFid, path: currentPath || '/' };
}

async function pollQuarkTask(cookie: string, taskId: string): Promise<any> {
  for (let retry = 0; retry < 20; retry++) {
    const res = await fetchJson(
      `${QUARK_BASE}/task?pr=ucpro&fr=pc&task_id=${encodeURIComponent(taskId)}&retry_index=${retry}`,
      { method: 'GET', headers: buildHeaders(cookie) }
    );
    const data = res.data?.data;
    if (res.data?.code !== 0) {
      throw new FriendlyError(mapQuarkError(res.data?.code, '夸克云端任务执行失败'), 400);
    }
    if (data?.status === 2) {
      return data;
    }
    if (data?.status === 3) {
      throw new FriendlyError(String(data?.message || '夸克云端任务执行失败，请稍后重试'), 400);
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new FriendlyError('夸克转存任务处理较慢，请稍后去“我的网盘”确认是否已到账', 504);
}

export async function listShareFiles(
  cookie: string,
  shareUrl: string,
  passcode = '',
  pdirFid = '0'
): Promise<{
  pwdId: string;
  stoken: string;
  title: string;
  files: Array<{
    fid: string;
    name: string;
    isDir: boolean;
    sizeBytes: number;
    shareFidToken: string;
  }>;
}> {
  const pwdId = extractQuarkPwdId(shareUrl);
  if (!pwdId) {
    throw new FriendlyError('这不是有效的夸克分享链接', 400);
  }

  const tokenRes = await fetchJson(`${QUARK_BASE}/share/sharepage/token?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie || undefined, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ pwd_id: pwdId, passcode }),
  });

  if (tokenRes.data?.code !== 0 || !tokenRes.data?.data?.stoken) {
    throw new FriendlyError(
      mapQuarkError(tokenRes.data?.code, '打开夸克分享链接失败，可能已过期或提取码错误'),
      400
    );
  }

  const stoken = String(tokenRes.data.data.stoken);
  const title = String(tokenRes.data.data.title || '夸克分享资源');
  const files: Array<{
    fid: string;
    name: string;
    isDir: boolean;
    sizeBytes: number;
    shareFidToken: string;
  }> = [];

  const pageSize = 50;
  for (let page = 1; page <= 20; page++) {
    const detailUrl = `${QUARK_BASE}/share/sharepage/detail?pr=ucpro&fr=pc&pwd_id=${encodeURIComponent(pwdId)}&stoken=${encodeURIComponent(stoken)}&pdir_fid=${encodeURIComponent(pdirFid)}&_page=${page}&_size=${pageSize}&_fetch_total=1`;
    const detailRes = await fetchJson(detailUrl, {
      method: 'GET',
      headers: buildHeaders(cookie || undefined),
    });

    if (detailRes.data?.code !== 0) {
      throw new FriendlyError(mapQuarkError(detailRes.data?.code, '读取夸克分享内文件列表失败'), 400);
    }

    const list: any[] = detailRes.data?.data?.list || [];
    for (const f of list) {
      files.push({
        fid: String(f.fid),
        name: String(f.file_name || '未命名文件'),
        isDir: Boolean(f.dir || f.file_type === 0),
        sizeBytes: Number(f.size || 0),
        shareFidToken: String(f.share_fid_token || ''),
      });
    }

    const total = Number(detailRes.data?.metadata?._total ?? files.length);
    if (list.length < pageSize || files.length >= total) {
      break;
    }
  }

  return { pwdId, stoken, title, files };
}

export async function transferShare(
  cookie: string,
  accountId: string,
  shareUrl: string,
  passcode: string,
  targetDirFid = '',
  targetDirPath = '/',
  onlyFids?: string[]
): Promise<TransferResult> {
  // 1. Fetch share token & all top-level shared files
  const shareInfo = await listShareFiles(cookie, shareUrl, passcode, '0');
  const selectedShareFiles =
    onlyFids && onlyFids.length > 0
      ? shareInfo.files.filter((f) => onlyFids.includes(f.fid))
      : shareInfo.files;

  if (selectedShareFiles.length === 0) {
    throw new FriendlyError('原分享链接里没有可转存的文件', 400);
  }

  // 2. Resolve targetDirPath -> real Quark folder fid (auto-creating missing path segments!)
  let resolvedFid = targetDirFid === 'root' ? '0' : targetDirFid;
  let resolvedPath = targetDirPath || '/';
  if (!resolvedFid || (resolvedFid === '0' && resolvedPath && resolvedPath !== '/')) {
    const ensured = await ensureFolderPath(cookie, accountId, resolvedPath);
    resolvedFid = ensured.fid;
    resolvedPath = ensured.path;
  }

  // Snapshot existing fids so we isolate newly saved items cleanly
  const beforeFiles = await listFiles(cookie, accountId, resolvedFid, resolvedPath);
  const beforeFidSet = new Set(beforeFiles.map((f) => f.id));

  // 3. Submit sharepage/save task
  const fidList = selectedShareFiles.map((f) => f.fid);
  const fidTokenList = selectedShareFiles.map((f) => f.shareFidToken);
  const saveRes = await fetchJson(`${QUARK_BASE}/share/sharepage/save?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      fid_list: fidList,
      fid_token_list: fidTokenList,
      to_pdir_fid: resolvedFid,
      pwd_id: shareInfo.pwdId,
      stoken: shareInfo.stoken,
      pdir_fid: '0',
      scene: 'link',
    }),
  });

  if (saveRes.data?.code !== 0 || !saveRes.data?.data?.task_id) {
    throw new FriendlyError(
      mapQuarkError(
        saveRes.data?.code,
        '提交夸克转存失败，请确认账号已登录且空间充足',
        saveRes.data?.message
      ),
      400
    );
  }

  const taskData = await pollQuarkTask(cookie, String(saveRes.data.data.task_id));
  const topFidsFromTask: string[] = Array.isArray(taskData?.save_as?.save_as_top_fids)
    ? taskData.save_as.save_as_top_fids.map((id: any) => String(id)).filter(Boolean)
    : [];

  // 4. Fetch updated directory contents (with brief eventual-consistency retry)
  let afterFiles = await listFiles(cookie, accountId, resolvedFid, resolvedPath);
  let newlySaved = afterFiles.filter(
    (f) => topFidsFromTask.includes(f.id) || !beforeFidSet.has(f.id)
  );
  if (newlySaved.length === 0) {
    await new Promise((r) => setTimeout(r, 500));
    afterFiles = await listFiles(cookie, accountId, resolvedFid, resolvedPath);
    newlySaved = afterFiles.filter(
      (f) => topFidsFromTask.includes(f.id) || !beforeFidSet.has(f.id)
    );
  }

  const savedTopFids =
    topFidsFromTask.length > 0
      ? topFidsFromTask
      : newlySaved.map((f) => f.id);

  return {
    savedFolderId: resolvedFid,
    savedFolderPath: resolvedPath,
    savedFiles: newlySaved.length > 0 ? newlySaved : afterFiles,
    savedTopFids,
    title: shareInfo.title,
  };
}

const MAX_UPLOAD_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MB

export async function uploadBuffer(
  cookie: string,
  parentFid: string,
  fileName: string,
  buffer: Buffer,
  mimeType = 'application/octet-stream',
  opts: { accountId?: string; parentPath?: string } = {}
): Promise<DriveFileItem> {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length === 0) {
    throw new FriendlyError('上传文件内容不能为空', 400);
  }
  if (buf.length > MAX_UPLOAD_BUFFER_BYTES) {
    throw new FriendlyError('直传单文件最大支持 10 MB（如二维码/宣传海报图片），超大文件请使用夸克官方客户端', 400);
  }

  const accountId = opts.accountId || '';
  const parentPath = opts.parentPath || '/';
  const targetFid = parentFid === 'root' || !parentFid ? '0' : parentFid;
  const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
  const md5 = crypto.createHash('md5').update(buf).digest('hex');
  const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
  const now = Date.now();

  // 1. Pre-create upload task
  const preRes = await fetchJson(`${QUARK_BASE}/file/upload/pre?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ccp_hash_update: true,
      parallel_upload: true,
      pdir_fid: targetFid,
      dir_name: '',
      size: buf.length,
      file_name: fileName,
      format_type: mimeType,
      l_updated_at: now,
      l_created_at: now,
    }),
  });

  if (preRes.data?.code !== 0 || !preRes.data?.data?.task_id) {
    throw new FriendlyError(
      mapQuarkError(preRes.data?.code, `上传「${fileName}」初始化失败`, preRes.data?.message),
      400
    );
  }

  const preData = preRes.data.data;
  const taskId = String(preData.task_id);
  const partSize = Math.max(
    1024 * 1024,
    Number(preRes.data?.metadata?.part_size || preData.part_size || 4 * 1024 * 1024)
  );

  // 2. Check rapid-upload via hash
  const hashRes = await fetchJson(`${QUARK_BASE}/file/update/hash?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5, sha1, task_id: taskId }),
  });

  if (hashRes.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(hashRes.data?.code, `校验「${fileName}」哈希失败`), 400);
  }

  // 3. If not rapid-uploaded, upload parts to Quark OSS + CompleteMultipartUpload with callback
  if (!hashRes.data?.data?.finish) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    const ossHost = String(upload_url || 'https://pds.quark.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < buf.length) {
      const chunk = buf.subarray(offset, Math.min(buf.length, offset + partSize));
      const chunkTimeoutMs = getChunkUploadTimeoutMs(chunk.length);
      const etag = await withChunkRetry(async () => {
        const gmtDate = new Date().toUTCString();
        const authMeta = `PUT\n\n${mimeType}\n${gmtDate}\nx-oss-date:${gmtDate}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;

        const authRes = await fetchJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
          method: 'POST',
          headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
        });
        if (authRes.data?.code !== 0 || !authRes.data?.data?.auth_key) {
          throw new FriendlyError(
            `获取夸克分片 #${partNumber} 上传授权签名失败`,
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
          },
          chunkTimeoutMs,
          '夸克上传已取消或暂停',
          `上传「${fileName}」分片 #${partNumber} 超时`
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
            `上传「${fileName}」分片 #${partNumber} 到夸克存储节点失败 (HTTP ${putRes.status})`,
            errStatus
          );
        }
        return partEtag;
      });
      uploadedParts.push({ partNumber, etag });
      offset += chunk.length;
      partNumber++;
    }

    // Complete multipart upload with callback
    const partsXml = uploadedParts
      .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
      .join('');
    const xmlBody = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;
    const md5Xml = crypto.createHash('md5').update(xmlBody).digest('base64');
    const callbackB64 = Buffer.from(JSON.stringify(callback)).toString('base64');
    await withChunkRetry(async () => {
      const gmtDate2 = new Date().toUTCString();
      const commitMeta = `POST\n${md5Xml}\napplication/xml\n${gmtDate2}\nx-oss-callback:${callbackB64}\nx-oss-date:${gmtDate2}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?uploadId=${upload_id}`;

      const commitAuthRes = await fetchJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
        method: 'POST',
        headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
      });
      if (commitAuthRes.data?.code !== 0 || !commitAuthRes.data?.data?.auth_key) {
        throw new FriendlyError(
          '获取夸克上传合并签名失败',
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
        },
        30_000,
        '夸克上传已取消或暂停',
        '夸克分片合并请求超时'
      );
      if (!commitRes.ok) {
        throw new FriendlyError(
          `夸克分片合并失败 (HTTP ${commitRes.status})`,
          isRetryableHttpStatus(commitRes.status) ? commitRes.status : 502
        );
      }
    });
  }

  // 4. Finish upload
  const finishRes = await fetchJson(`${QUARK_BASE}/file/upload/finish?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
  });

  if (finishRes.data?.code !== 0 || !finishRes.data?.data?.fid) {
    throw new FriendlyError(mapQuarkError(finishRes.data?.code, `完成上传「${fileName}」失败`), 400);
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
    sizeBytes: Number(fin.size || buf.length),
    mimeType: String(fin.format_type || mimeType),
    updatedAt: new Date().toISOString(),
  };
}

const QUARK_PC_DOWNLOAD_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

function extractSetCookieLines(headers?: Headers): string[] {
  if (!headers) return [];
  if (typeof (headers as any).getSetCookie === 'function') {
    const list = (headers as any).getSetCookie();
    if (Array.isArray(list) && list.length > 0) return list;
  }
  const raw = headers.get('set-cookie');
  return raw ? raw.split(/,(?=\s*[A-Za-z0-9_-]+=)/) : [];
}

export function mergeCookieWithSetCookies(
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

async function refreshQuarkDownloadCookie(
  cookie: string,
  signal?: AbortSignal
): Promise<{ cookie: string; changed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const cfgRes = await fetch(`${QUARK_BASE}/config?pr=ucpro&fr=pc`, {
      method: 'GET',
      headers: buildHeaders(cookie, { 'User-Agent': QUARK_PC_DOWNLOAD_UA }),
      signal: controller.signal,
    });
    const setCookies = extractSetCookieLines(cfgRes.headers);
    await cfgRes.text().catch(() => '');
    if (setCookies.length > 0) {
      return mergeCookieWithSetCookies(cookie, setCookies);
    }
  } catch {
    // Non-fatal: keep existing cookie if config probe is unreachable or mocked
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
  // Refresh short-lived __puus session cookie before requesting CDN download URL (prevents dl-*.pds.quark.cn HTTP 403)
  const refreshed = await refreshQuarkDownloadCookie(cookie, signal);
  let activeCookie = refreshed.cookie;
  let cookieChanged = refreshed.changed;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  let status = 0;
  let data: any = null;
  try {
    const rawRes = await fetch(`${QUARK_BASE}/file/download?pr=ucpro&fr=pc`, {
      method: 'POST',
      headers: buildHeaders(activeCookie, {
        'Content-Type': 'application/json',
        'User-Agent': QUARK_PC_DOWNLOAD_UA,
      }),
      body: JSON.stringify({ fids: [fid] }),
      signal: controller.signal,
    });
    status = rawRes.status;
    const dlSetCookies = extractSetCookieLines(rawRes.headers);
    if (dlSetCookies.length > 0) {
      const merged2 = mergeCookieWithSetCookies(activeCookie, dlSetCookies);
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
      throw new FriendlyError('连接夸克网盘超时，请检查网络后再试一次', 504);
    }
    throw new FriendlyError('暂时连不上夸克网盘服务器，请稍后再试', 502);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }

  if (status === 401 || data?.code !== 0) {
    throw new FriendlyError(
      mapQuarkError(data?.code, '获取夸克文件下载直链失败，请检查账号 Cookie 或文件权限', data?.message),
      400
    );
  }

  const list = Array.isArray(data?.data) ? data.data : [];
  const first = list[0];
  if (!first?.download_url) {
    throw new FriendlyError('夸克网盘未返回可用的文件下载直链（可能是目录或受限文件）', 400);
  }

  return {
    downloadUrl: String(first.download_url),
    headers: {
      Cookie: activeCookie,
      Referer: 'https://pan.quark.cn/',
      Origin: 'https://pan.quark.cn',
      'User-Agent': QUARK_PC_DOWNLOAD_UA,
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
  const preRes = await fetchJson(`${QUARK_BASE}/file/upload/pre?pr=ucpro&fr=pc`, {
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
      mapQuarkError(preRes.data?.code, `上传「${fileName}」初始化失败`, preRes.data?.message),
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

  const hashRes = await fetchJson(`${QUARK_BASE}/file/update/hash?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5, sha1, task_id: taskId }),
    signal: opts.signal,
  });

  if (hashRes.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(hashRes.data?.code, `校验「${fileName}」哈希失败`), 400);
  }

  if (!hashRes.data?.data?.finish && totalSize > 0) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    const ossHost = String(upload_url || 'https://pds.quark.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < totalSize) {
      if (opts.signal?.aborted) {
        throw new FriendlyError('夸克上传已取消或暂停', 499);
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

          const authRes = await fetchJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
            method: 'POST',
            headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
            signal: opts.signal,
          });
          if (authRes.data?.code !== 0 || !authRes.data?.data?.auth_key) {
            throw new FriendlyError(
              `获取夸克分片 #${partNumber} 上传授权签名失败`,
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
            '夸克上传已取消或暂停',
            `上传「${fileName}」分片 #${partNumber} 超时`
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
              `上传「${fileName}」分片 #${partNumber} 到夸克存储节点失败 (HTTP ${putRes.status})`,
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

        const commitAuthRes = await fetchJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
          method: 'POST',
          headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
          signal: opts.signal,
        });
        if (commitAuthRes.data?.code !== 0 || !commitAuthRes.data?.data?.auth_key) {
          throw new FriendlyError(
            '获取夸克上传合并签名失败',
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
          '夸克上传已取消或暂停',
          '夸克分片合并请求超时'
        );
        if (!commitRes.ok) {
          throw new FriendlyError(
            `夸克分片合并失败 (HTTP ${commitRes.status})`,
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

  const finishRes = await fetchJson(`${QUARK_BASE}/file/upload/finish?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
    signal: opts.signal,
  });

  if (finishRes.data?.code !== 0 || !finishRes.data?.data?.fid) {
    throw new FriendlyError(mapQuarkError(finishRes.data?.code, `完成上传「${fileName}」失败`), 400);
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

export async function uploadSmallFile(
  cookie: string,
  accountId: string,
  pdirFid: string,
  parentPath: string,
  fileName: string,
  content: string | Buffer,
  mimeType = 'text/plain'
): Promise<DriveFileItem> {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  return uploadBuffer(cookie, pdirFid, fileName, buf, mimeType, { accountId, parentPath });
}

export async function moveFiles(
  cookie: string,
  fids: string[],
  toPdirFid: string
): Promise<number> {
  if (fids.length === 0) return 0;
  const targetFid = toPdirFid === 'root' || !toPdirFid ? '0' : toPdirFid;
  const res = await fetchJson(`${QUARK_BASE}/file/move?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      action_type: 1,
      to_pdir_fid: targetFid,
      filelist: fids,
      exclude_fids: [],
    }),
  });

  if (res.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(res.data?.code, '移动夸克文件失败'), 400);
  }
  if (res.data?.data?.task_id) {
    await pollQuarkTask(cookie, String(res.data.data.task_id));
  }
  return fids.length;
}

export async function deleteFiles(cookie: string, fids: string[]): Promise<number> {
  if (fids.length === 0) return 0;
  const res = await fetchJson(`${QUARK_BASE}/file/delete?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      action_type: 2,
      filelist: fids,
      exclude_fids: [],
    }),
  });

  if (res.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(res.data?.code, '删除夸克文件失败'), 400);
  }
  if (res.data?.data?.task_id) {
    await pollQuarkTask(cookie, String(res.data.data.task_id));
  }
  return fids.length;
}

export async function renameFile(cookie: string, fid: string, newName: string): Promise<void> {
  const res = await fetchJson(`${QUARK_BASE}/file/rename?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      fid,
      file_name: newName,
    }),
  });

  if (res.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(res.data?.code, `重命名「${newName}」失败`), 400);
  }
}

function mapExpireDaysToQuarkType(expireDays: number): number {
  if (expireDays === 1) return 2;
  if (expireDays === 7) return 3;
  if (expireDays === 30) return 4;
  return 1; // permanent
}

export async function createShare(
  cookie: string,
  fids: string[],
  title: string,
  passcode = '',
  expireDays = 0
): Promise<CreateShareResult> {
  const urlType = passcode ? 2 : 1;
  const shareRes = await fetchJson(`${QUARK_BASE}/share?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      fid_list: fids,
      title,
      url_type: urlType,
      expired_type: mapExpireDaysToQuarkType(expireDays),
      ...(passcode ? { passcode } : {}),
    }),
  });

  if (shareRes.data?.code !== 0 || !shareRes.data?.data?.task_id) {
    throw new FriendlyError(mapQuarkError(shareRes.data?.code, '创建夸克新分享链接失败'), 400);
  }

  const taskData = await pollQuarkTask(cookie, String(shareRes.data.data.task_id));
  const shareId = taskData?.share_id ? String(taskData.share_id) : '';
  if (!shareId) {
    throw new FriendlyError('夸克分享已创建，但未返回分享编号，请去夸克客户端查看', 500);
  }

  const pwdRes = await fetchJson(`${QUARK_BASE}/share/password?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ share_id: shareId }),
  });

  const shareUrl = pwdRes.data?.data?.share_url;
  if (!shareUrl) {
    throw new FriendlyError('获取新生成的夸克分享链接失败', 500);
  }

  return {
    shareUrl: String(shareUrl),
    passcode: String(pwdRes.data?.data?.passcode || passcode || ''),
    title,
    shareId,
  };
}

export async function deleteShares(cookie: string, shareIds: string[]): Promise<number> {
  const cleaned = shareIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;

  const res = await fetchJson(`${QUARK_BASE}/share/delete?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ share_ids: cleaned }),
  });

  if (res.data?.code !== 0) {
    throw new FriendlyError(mapQuarkError(res.data?.code, '取消夸克分享链接失败'), 400);
  }
  return cleaned.length;
}

export interface QuarkOfficialShareStat {
  shareId: string;
  pwdId: string;
  shareUrl: string;
  title: string;
  views: number | null; // null because Quark official PC API returns click_pv = -1 (not counted)
  saves: number;
  downloads: number;
}

export async function fetchMyShareStats(cookie: string): Promise<Map<string, QuarkOfficialShareStat>> {
  const map = new Map<string, QuarkOfficialShareStat>();
  if (!cookie || cookie.trim().length < 10) return map;

  for (let page = 1; page <= 3; page++) {
    try {
      const res = await fetchJson(
        `${QUARK_BASE}/share/mypage/detail?pr=ucpro&fr=pc&_page=${page}&_size=50&_order_field=created_at&_order_type=desc`,
        { method: 'GET', headers: buildHeaders(cookie) }
      );
      if (res.data?.code !== 0) break;
      const list: any[] = Array.isArray(res.data?.data?.list) ? res.data.data.list : [];
      if (list.length === 0) break;

      for (const item of list) {
        const shareId = String(item.share_id || '').trim();
        const pwdId = String(item.pwd_id || '').trim() || (extractQuarkPwdId(String(item.share_url || '')) || '');
        const rawClick = Number(item.click_pv ?? -1);
        const stat: QuarkOfficialShareStat = {
          shareId,
          pwdId,
          shareUrl: String(item.share_url || (pwdId ? `https://pan.quark.cn/s/${pwdId}` : '')),
          title: String(item.title || ''),
          views: Number.isFinite(rawClick) && rawClick >= 0 ? rawClick : null,
          saves: Math.max(0, Number(item.save_pv ?? 0) || 0),
          downloads: Math.max(0, Number(item.download_pv ?? 0) || 0),
        };
        if (pwdId) map.set(`pwd:${pwdId}`, stat);
        if (shareId) map.set(`id:${shareId}`, stat);
      }

      if (list.length < 50) break;
    } catch {
      break;
    }
  }

  return map;
}

export function lookupQuarkShareStat(
  statsMap: Map<string, QuarkOfficialShareStat>,
  shareUrl: string,
  remoteShareId = ''
): QuarkOfficialShareStat | null {
  if (remoteShareId && statsMap.has(`id:${remoteShareId}`)) {
    return statsMap.get(`id:${remoteShareId}`)!;
  }
  const pwdId = extractQuarkPwdId(shareUrl);
  if (pwdId && statsMap.has(`pwd:${pwdId}`)) {
    return statsMap.get(`pwd:${pwdId}`)!;
  }
  return null;
}
