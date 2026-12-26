import type { DriveFileItem, ShareStatus } from '@shared/types';
import { md5Base64, md5Hex, sha1Hex, uint8ToBase64, utf8ToUint8 } from './cryptoUtils';
import { nativeHttpRequest, nativeUploadTempFileChunk } from './nativeBridge';
import { MobileFriendlyError } from './utils';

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

async function nativeJson(
  url: string,
  opts: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const res = await nativeHttpRequest({
      url,
      method: opts.method || 'GET',
      headers: opts.headers,
      body: opts.body,
      timeoutMs: opts.timeoutMs ?? 12000,
    });
    let data: any = null;
    try {
      data = JSON.parse(res.data);
    } catch {
      data = { rawText: String(res.data || '').slice(0, 300) };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    throw new MobileFriendlyError(
      err?.message?.includes('timeout') ? '连接夸克网盘超时，请检查手机网络后重试' : '暂时连不上夸克网盘服务器，请稍后再试',
      502
    );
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
      return '夸克登录状态已过期，请点「官方网页一键登录」重新授权';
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

export async function verifyQuarkAccount(cookie: string): Promise<{
  ok: boolean;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  message: string;
}> {
  if (!cookie || cookie.trim().length < 10) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: '尚未获取到夸克登录授权，请点「官方网页一键登录」完成授权',
    };
  }

  try {
    const memberRes = await nativeJson(
      `${QUARK_BASE}/member?pr=ucpro&fr=pc&fetch_subscribe=true&__ch=1&fetch_identity=true`,
      { method: 'GET', headers: buildHeaders(cookie) }
    );

    if (memberRes.status === 401 || memberRes.data?.code === 41001 || memberRes.data?.status === 401) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '夸克登录凭证已过期，请重新点击「官方网页一键登录」',
      };
    }

    if (memberRes.data?.code !== 0 || !memberRes.data?.data) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: mapQuarkError(memberRes.data?.code, '校验夸克账号失败，请重新登录授权'),
      };
    }

    const memberData = memberRes.data.data;
    const usedBytes = Number(memberData.use_capacity || 0);
    const totalBytes = Number(memberData.total_capacity || 0);

    let nickname = '夸克网盘用户';
    try {
      const infoRes = await nativeJson('https://pan.quark.cn/account/info?fr=pc&platform=pc', {
        method: 'GET',
        headers: buildHeaders(cookie),
        timeoutMs: 6000,
      });
      if (infoRes.data?.data?.nickname) {
        nickname = String(infoRes.data.data.nickname);
      }
    } catch {
      // non-fatal
    }

    return { ok: true, nickname, usedBytes, totalBytes, message: `账号在线正常（${nickname}）` };
  } catch (err: any) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: err instanceof MobileFriendlyError ? err.message : '连接夸克网盘失败，请检查网络',
    };
  }
}

export async function listQuarkFiles(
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
    const res = await nativeJson(url, { method: 'GET', headers: buildHeaders(cookie, { 'Cache-Control': 'no-cache' }) });
    if (res.status === 401 || res.data?.code !== 0) {
      throw new MobileFriendlyError(mapQuarkError(res.data?.code, '读取夸克目录失败，请重新登录授权'), 400);
    }
    const list: any[] = res.data?.data?.list || [];
    for (const item of list) {
      allItems.push(mapQuarkItem(item, accountId, targetFid, normalizedBase));
    }
    const total = Number(res.data?.metadata?._total ?? allItems.length);
    if (list.length < pageSize || allItems.length >= total) break;
  }

  return allItems;
}

export async function listQuarkFilesRecursive(
  cookie: string,
  accountId: string,
  pdirFid = '0',
  parentPath = '/',
  options: { maxDepth?: number; maxItems?: number } = {}
): Promise<DriveFileItem[]> {
  const maxDepth = options.maxDepth ?? 3;
  const maxItems = options.maxItems ?? 300;
  const collected: DriveFileItem[] = [];
  const queue = [{ fid: pdirFid === 'root' || !pdirFid ? '0' : pdirFid, path: parentPath || '/', depth: 0 }];

  while (queue.length > 0 && collected.length < maxItems) {
    const cur = queue.shift()!;
    const children = await listQuarkFiles(cookie, accountId, cur.fid, cur.path);
    for (const child of children) {
      collected.push(child);
      if (collected.length >= maxItems) break;
      if (child.isDir && cur.depth < maxDepth) {
        queue.push({ fid: child.id, path: child.path, depth: cur.depth + 1 });
      }
    }
  }
  return collected;
}

export async function createQuarkFolder(
  cookie: string,
  pdirFid: string,
  folderName: string
): Promise<{ fid: string; name: string }> {
  const normalizedParent = pdirFid === 'root' || !pdirFid ? '0' : pdirFid;
  const res = await nativeJson(`${QUARK_BASE}/file?pr=ucpro&fr=pc`, {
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
    throw new MobileFriendlyError(mapQuarkError(res.data?.code, `在夸克创建文件夹「${folderName}」失败`), 400);
  }
  return { fid: String(res.data.data.fid), name: folderName };
}

export async function ensureQuarkFolderPath(
  cookie: string,
  accountId: string,
  targetDirPath: string
): Promise<{ fid: string; path: string }> {
  const segments = (targetDirPath || '/')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return { fid: '0', path: '/' };

  let currentFid = '0';
  let currentPath = '';

  for (const seg of segments) {
    const children = await listQuarkFiles(cookie, accountId, currentFid, currentPath || '/');
    const existing = children.find((f) => f.isDir && f.name === seg);
    if (existing) {
      currentFid = existing.id;
      currentPath = `${currentPath}/${seg}`;
    } else {
      try {
        const created = await createQuarkFolder(cookie, currentFid, seg);
        currentFid = created.fid;
        currentPath = `${currentPath}/${seg}`;
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (!/同名|已存在|23008/i.test(msg)) throw err;
        // Quark eventual consistency: freshly created folder can lag briefly in listQuarkFiles
        let recovered: DriveFileItem | undefined;
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          const refreshed = await listQuarkFiles(cookie, accountId, currentFid, currentPath || '/');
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
    const res = await nativeJson(
      `${QUARK_BASE}/task?pr=ucpro&fr=pc&task_id=${encodeURIComponent(taskId)}&retry_index=${retry}`,
      { method: 'GET', headers: buildHeaders(cookie) }
    );
    const data = res.data?.data;
    if (res.data?.code !== 0) {
      throw new MobileFriendlyError(mapQuarkError(res.data?.code, '夸克云端任务执行失败'), 400);
    }
    if (data?.status === 2) return data;
    if (data?.status === 3) {
      throw new MobileFriendlyError(String(data?.message || '夸克云端任务执行失败，请稍后重试'), 400);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new MobileFriendlyError('夸克转存任务处理较慢，请稍后去“我的网盘”确认是否已到账', 504);
}

export async function listQuarkShareFiles(
  cookie: string,
  shareUrl: string,
  passcode = '',
  pdirFid = '0'
) {
  const pwdId = extractQuarkPwdId(shareUrl);
  if (!pwdId) throw new MobileFriendlyError('这不是有效的夸克分享链接', 400);

  const tokenRes = await nativeJson(`${QUARK_BASE}/share/sharepage/token?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie || undefined, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ pwd_id: pwdId, passcode }),
  });

  if (tokenRes.data?.code !== 0 || !tokenRes.data?.data?.stoken) {
    throw new MobileFriendlyError(
      mapQuarkError(tokenRes.data?.code, '打开夸克分享链接失败，可能已过期或提取码错误'),
      400
    );
  }

  const stoken = String(tokenRes.data.data.stoken);
  const title = String(tokenRes.data.data.title || '夸克分享资源');
  const files: Array<{ fid: string; name: string; isDir: boolean; sizeBytes: number; shareFidToken: string }> = [];

  for (let page = 1; page <= 10; page++) {
    const detailUrl = `${QUARK_BASE}/share/sharepage/detail?pr=ucpro&fr=pc&pwd_id=${encodeURIComponent(pwdId)}&stoken=${encodeURIComponent(stoken)}&pdir_fid=${encodeURIComponent(pdirFid)}&_page=${page}&_size=50&_fetch_total=1`;
    const detailRes = await nativeJson(detailUrl, { method: 'GET', headers: buildHeaders(cookie || undefined) });
    if (detailRes.data?.code !== 0) {
      throw new MobileFriendlyError(mapQuarkError(detailRes.data?.code, '读取夸克分享文件列表失败'), 400);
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
    if (list.length < 50 || files.length >= total) break;
  }

  return { pwdId, stoken, title, files };
}

export async function transferQuarkShare(
  cookie: string,
  accountId: string,
  shareUrl: string,
  passcode: string,
  targetDirFid = '',
  targetDirPath = '/'
) {
  const shareInfo = await listQuarkShareFiles(cookie, shareUrl, passcode, '0');
  if (shareInfo.files.length === 0) {
    throw new MobileFriendlyError('原分享链接里没有可转存的文件', 400);
  }

  let resolvedFid = targetDirFid === 'root' ? '0' : targetDirFid;
  let resolvedPath = targetDirPath || '/';
  if (!resolvedFid || (resolvedFid === '0' && resolvedPath && resolvedPath !== '/')) {
    const ensured = await ensureQuarkFolderPath(cookie, accountId, resolvedPath);
    resolvedFid = ensured.fid;
    resolvedPath = ensured.path;
  }

  const beforeFiles = await listQuarkFiles(cookie, accountId, resolvedFid, resolvedPath);
  const beforeFidSet = new Set(beforeFiles.map((f) => f.id));

  const saveRes = await nativeJson(`${QUARK_BASE}/share/sharepage/save?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      fid_list: shareInfo.files.map((f) => f.fid),
      fid_token_list: shareInfo.files.map((f) => f.shareFidToken),
      to_pdir_fid: resolvedFid,
      pwd_id: shareInfo.pwdId,
      stoken: shareInfo.stoken,
      pdir_fid: '0',
      scene: 'link',
    }),
  });

  if (saveRes.data?.code !== 0 || !saveRes.data?.data?.task_id) {
    throw new MobileFriendlyError(
      mapQuarkError(saveRes.data?.code, '提交夸克转存失败，请确认账号已登录且空间充足', saveRes.data?.message),
      400
    );
  }

  const taskData = await pollQuarkTask(cookie, String(saveRes.data.data.task_id));
  const topFidsFromTask: string[] = Array.isArray(taskData?.save_as?.save_as_top_fids)
    ? taskData.save_as.save_as_top_fids.map((id: any) => String(id)).filter(Boolean)
    : [];

  const afterFiles = await listQuarkFiles(cookie, accountId, resolvedFid, resolvedPath);
  const newlySaved = afterFiles.filter((f) => topFidsFromTask.includes(f.id) || !beforeFidSet.has(f.id));
  const savedTopFids = topFidsFromTask.length > 0 ? topFidsFromTask : newlySaved.map((f) => f.id);

  return {
    savedFolderId: resolvedFid,
    savedFolderPath: resolvedPath,
    savedFiles: newlySaved.length > 0 ? newlySaved : afterFiles,
    savedTopFids,
    title: shareInfo.title,
  };
}

export async function uploadQuarkBytes(
  cookie: string,
  parentFid: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType = 'application/octet-stream',
  opts: { accountId?: string; parentPath?: string } = {}
): Promise<DriveFileItem> {
  if (bytes.length > 25 * 1024 * 1024) {
    throw new MobileFriendlyError('本地直传单文件最大支持 25 MB', 400);
  }

  const accountId = opts.accountId || '';
  const parentPath = opts.parentPath || '/';
  const targetFid = parentFid === 'root' || !parentFid ? '0' : parentFid;
  const normalizedBase = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
  const md5 = md5Hex(bytes);
  const sha1 = await sha1Hex(bytes);
  const now = Date.now();

  const preRes = await nativeJson(`${QUARK_BASE}/file/upload/pre?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      ccp_hash_update: true,
      parallel_upload: true,
      pdir_fid: targetFid,
      dir_name: '',
      size: bytes.length,
      file_name: fileName,
      format_type: mimeType,
      l_updated_at: now,
      l_created_at: now,
    }),
  });

  if (preRes.data?.code !== 0 || !preRes.data?.data?.task_id) {
    throw new MobileFriendlyError(mapQuarkError(preRes.data?.code, `上传「${fileName}」初始化失败`, preRes.data?.message), 400);
  }

  const preData = preRes.data.data;
  const taskId = String(preData.task_id);
  const partSize = Math.max(1024 * 1024, Number(preRes.data?.metadata?.part_size || preData.part_size || 4 * 1024 * 1024));

  const hashRes = await nativeJson(`${QUARK_BASE}/file/update/hash?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5, sha1, task_id: taskId }),
  });

  if (hashRes.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(hashRes.data?.code, `校验「${fileName}」哈希失败`), 400);
  }

  if (!hashRes.data?.data?.finish && bytes.length > 0) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    const ossHost = String(upload_url || 'https://pds.quark.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < bytes.length) {
      const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + partSize));
      const gmtDate = new Date().toUTCString();
      const authMeta = `PUT\n\n${mimeType}\n${gmtDate}\nx-oss-date:${gmtDate}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;

      const authRes = await nativeJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
        method: 'POST',
        headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
      });
      if (authRes.data?.code !== 0 || !authRes.data?.data?.auth_key) {
        throw new MobileFriendlyError(`获取夸克分片 #${partNumber} 上传授权签名失败`, 400);
      }

      const putUrl = `https://${bucket}.${ossHost}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;
      const putRes = await nativeHttpRequest({
        url: putUrl,
        method: 'PUT',
        headers: {
          Authorization: String(authRes.data.data.auth_key),
          'Content-Type': mimeType,
          'x-oss-date': gmtDate,
          'x-oss-user-agent': OSS_UA,
        },
        bodyBase64: uint8ToBase64(chunk),
      });
      const etag = putRes.headers?.etag || putRes.headers?.ETag;
      if (!putRes.ok || !etag) {
        throw new MobileFriendlyError(`上传「${fileName}」分片到夸克存储节点失败 (HTTP ${putRes.status})`, 502);
      }
      uploadedParts.push({ partNumber, etag });
      offset += chunk.length;
      partNumber++;
    }

    const partsXml = uploadedParts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('');
    const xmlBody = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;
    const md5Xml = md5Base64(utf8ToUint8(xmlBody));
    const callbackB64 = uint8ToBase64(utf8ToUint8(JSON.stringify(callback)));
    const gmtDate2 = new Date().toUTCString();
    const commitMeta = `POST\n${md5Xml}\napplication/xml\n${gmtDate2}\nx-oss-callback:${callbackB64}\nx-oss-date:${gmtDate2}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?uploadId=${upload_id}`;

    const commitAuthRes = await nativeJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
      method: 'POST',
      headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
    });
    if (commitAuthRes.data?.code !== 0 || !commitAuthRes.data?.data?.auth_key) {
      throw new MobileFriendlyError('获取夸克上传合并签名失败', 400);
    }

    const commitUrl = `https://${bucket}.${ossHost}/${obj_key}?uploadId=${upload_id}`;
    const commitRes = await nativeHttpRequest({
      url: commitUrl,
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
    });
    if (!commitRes.ok) {
      throw new MobileFriendlyError(`夸克分片合并失败 (HTTP ${commitRes.status})`, 502);
    }
  }

  const finishRes = await nativeJson(`${QUARK_BASE}/file/upload/finish?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
  });

  if (finishRes.data?.code !== 0 || !finishRes.data?.data?.fid) {
    throw new MobileFriendlyError(mapQuarkError(finishRes.data?.code, `完成上传「${fileName}」失败`), 400);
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
    sizeBytes: Number(fin.size || bytes.length),
    mimeType: String(fin.format_type || mimeType),
    updatedAt: new Date().toISOString(),
  };
}

export async function moveQuarkFiles(cookie: string, fids: string[], toPdirFid: string): Promise<number> {
  if (fids.length === 0) return 0;
  const targetFid = toPdirFid === 'root' || !toPdirFid ? '0' : toPdirFid;
  const res = await nativeJson(`${QUARK_BASE}/file/move?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ action_type: 1, to_pdir_fid: targetFid, filelist: fids, exclude_fids: [] }),
  });
  if (res.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(res.data?.code, '移动夸克文件失败'), 400);
  }
  if (res.data?.data?.task_id) await pollQuarkTask(cookie, String(res.data.data.task_id));
  return fids.length;
}

export async function deleteQuarkFiles(cookie: string, fids: string[]): Promise<number> {
  if (fids.length === 0) return 0;
  const res = await nativeJson(`${QUARK_BASE}/file/delete?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ action_type: 2, filelist: fids, exclude_fids: [] }),
  });
  if (res.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(res.data?.code, '删除夸克文件失败'), 400);
  }
  if (res.data?.data?.task_id) await pollQuarkTask(cookie, String(res.data.data.task_id));
  return fids.length;
}

export async function renameQuarkFile(cookie: string, fid: string, newName: string): Promise<void> {
  const res = await nativeJson(`${QUARK_BASE}/file/rename?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ fid, file_name: newName }),
  });
  if (res.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(res.data?.code, `重命名「${newName}」失败`), 400);
  }
}

export async function createQuarkShare(
  cookie: string,
  fids: string[],
  title: string,
  passcode = '',
  expireDays = 0
): Promise<{ shareUrl: string; passcode: string; title: string; shareId: string }> {
  const expiredType = expireDays === 1 ? 2 : expireDays === 7 ? 3 : expireDays === 30 ? 4 : 1;
  const shareRes = await nativeJson(`${QUARK_BASE}/share?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      fid_list: fids,
      title,
      url_type: passcode ? 2 : 1,
      expired_type: expiredType,
      ...(passcode ? { passcode } : {}),
    }),
  });
  if (shareRes.data?.code !== 0 || !shareRes.data?.data?.task_id) {
    throw new MobileFriendlyError(mapQuarkError(shareRes.data?.code, '创建夸克新分享链接失败'), 400);
  }
  const taskData = await pollQuarkTask(cookie, String(shareRes.data.data.task_id));
  const shareId = taskData?.share_id ? String(taskData.share_id) : '';
  if (!shareId) throw new MobileFriendlyError('夸克分享已创建，但未返回分享编号', 500);

  const pwdRes = await nativeJson(`${QUARK_BASE}/share/password?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ share_id: shareId }),
  });
  const shareUrl = pwdRes.data?.data?.share_url;
  if (!shareUrl) throw new MobileFriendlyError('获取新生成的夸克分享链接失败', 500);

  return {
    shareUrl: String(shareUrl),
    passcode: String(pwdRes.data?.data?.passcode || passcode || ''),
    title,
    shareId,
  };
}

export async function deleteQuarkShares(cookie: string, shareIds: string[]): Promise<number> {
  const cleaned = shareIds.map((id) => id.trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;
  const res = await nativeJson(`${QUARK_BASE}/share/delete?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ share_ids: cleaned }),
  });
  if (res.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(res.data?.code, '取消夸克分享链接失败'), 400);
  }
  return cleaned.length;
}

export async function checkQuarkShareLink(shareUrl: string, passcode = ''): Promise<{
  status: ShareStatus;
  title?: string;
  message: string;
}> {
  const pwdId = extractQuarkPwdId(shareUrl);
  if (!pwdId) return { status: 'expired', message: '不是有效的夸克分享链接格式' };
  try {
    const tokenRes = await nativeJson(`${QUARK_BASE}/share/sharepage/token?pr=ucpro&fr=pc`, {
      method: 'POST',
      headers: buildHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pwd_id: pwdId, passcode }),
      timeoutMs: 8000,
    });
    const code = tokenRes.data?.code;
    if (code === 0 && tokenRes.data?.data?.stoken) {
      return {
        status: 'valid',
        title: tokenRes.data?.data?.title ? String(tokenRes.data.data.title) : undefined,
        message: '夸克分享链接有效，可正常保存',
      };
    }
    if (code === 41004 || code === 41009) {
      return {
        status: 'need_code',
        message: passcode ? '提取码不正确，请检查原分享文案' : '链接有效但需要提取码',
      };
    }
    if (code === 41006 || code === 41008 || code === 41010 || code === 41011 || tokenRes.status === 404) {
      return { status: 'expired', message: mapQuarkError(code, '分享链接已失效或被取消') };
    }
    return { status: 'unknown', message: mapQuarkError(code, '暂时无法确认该夸克链接状态') };
  } catch (err: any) {
    return { status: 'unknown', message: err instanceof MobileFriendlyError ? err.message : '检测夸克链接超时' };
  }
}

export interface MobileQuarkShareStat {
  shareId: string;
  pwdId: string;
  views: number | null;
  saves: number;
  downloads: number;
}

export async function fetchMyQuarkShareStats(cookie: string): Promise<Map<string, MobileQuarkShareStat>> {
  const map = new Map<string, MobileQuarkShareStat>();
  if (!cookie || cookie.trim().length < 10) return map;
  try {
    const res = await nativeJson(
      `${QUARK_BASE}/share/mypage/detail?pr=ucpro&fr=pc&_page=1&_size=100&_order_field=created_at&_order_type=desc`,
      { method: 'GET', headers: buildHeaders(cookie), timeoutMs: 8000 }
    );
    if (res.data?.code !== 0) return map;
    const list: any[] = Array.isArray(res.data?.data?.list) ? res.data.data.list : [];
    for (const item of list) {
      const shareId = String(item.share_id || '').trim();
      const pwdId = String(item.pwd_id || '').trim() || (extractQuarkPwdId(String(item.share_url || '')) || '');
      const rawClick = Number(item.click_pv ?? -1);
      const stat: MobileQuarkShareStat = {
        shareId,
        pwdId,
        views: Number.isFinite(rawClick) && rawClick >= 0 ? rawClick : null,
        saves: Math.max(0, Number(item.save_pv ?? 0) || 0),
        downloads: Math.max(0, Number(item.download_pv ?? 0) || 0),
      };
      if (pwdId) map.set(`pwd:${pwdId}`, stat);
      if (shareId) map.set(`id:${shareId}`, stat);
    }
  } catch {
    // ignore stats fetch failure
  }
  return map;
}

export function lookupMobileQuarkShareStat(
  statsMap: Map<string, MobileQuarkShareStat>,
  shareUrl: string,
  remoteShareId = ''
): MobileQuarkShareStat | null {
  if (remoteShareId && statsMap.has(`id:${remoteShareId}`)) return statsMap.get(`id:${remoteShareId}`)!;
  const pwdId = extractQuarkPwdId(shareUrl);
  if (pwdId && statsMap.has(`pwd:${pwdId}`)) return statsMap.get(`pwd:${pwdId}`)!;
  return null;
}

const QUARK_PC_DOWNLOAD_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

function mergeQuarkCookieWithSetCookies(
  baseCookie: string,
  setCookies: string[] | undefined
): { cookie: string; changed: boolean } {
  if (!Array.isArray(setCookies) || setCookies.length === 0) {
    return { cookie: baseCookie.trim(), changed: false };
  }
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
  for (const line of setCookies) {
    const first = String(line || '').split(';', 1)[0] || '';
    const idx = first.indexOf('=');
    if (idx > 0) {
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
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

export async function getQuarkDownloadUrl(
  cookie: string,
  fid: string
): Promise<{
  downloadUrl: string;
  headers: Record<string, string>;
  fileName?: string;
  sizeBytes?: number;
  md5?: string;
  refreshedCookie?: string;
}> {
  let activeCookie = cookie.trim();
  let cookieChanged = false;

  try {
    const cfgRes = await nativeHttpRequest({
      url: `${QUARK_BASE}/config?pr=ucpro&fr=pc`,
      method: 'GET',
      headers: buildHeaders(activeCookie, { 'User-Agent': QUARK_PC_DOWNLOAD_UA }),
      timeoutMs: 6000,
    });
    if (cfgRes.setCookies && cfgRes.setCookies.length > 0) {
      const merged = mergeQuarkCookieWithSetCookies(activeCookie, cfgRes.setCookies);
      activeCookie = merged.cookie;
      cookieChanged = cookieChanged || merged.changed;
    }
  } catch {
    // Non-fatal probe failure
  }

  const rawRes = await nativeHttpRequest({
    url: `${QUARK_BASE}/file/download?pr=ucpro&fr=pc`,
    method: 'POST',
    headers: buildHeaders(activeCookie, {
      'Content-Type': 'application/json',
      'User-Agent': QUARK_PC_DOWNLOAD_UA,
    }),
    body: JSON.stringify({ fids: [fid] }),
    timeoutMs: 12000,
  });

  if (rawRes.setCookies && rawRes.setCookies.length > 0) {
    const merged2 = mergeQuarkCookieWithSetCookies(activeCookie, rawRes.setCookies);
    activeCookie = merged2.cookie;
    cookieChanged = cookieChanged || merged2.changed;
  }

  let data: any = null;
  try {
    data = JSON.parse(rawRes.data || '');
  } catch {
    data = null;
  }

  if (rawRes.status === 401 || data?.code !== 0) {
    throw new MobileFriendlyError(
      mapQuarkError(data?.code, '获取夸克文件下载直链失败，请检查账号登录态或文件权限', data?.message),
      400
    );
  }

  const list = Array.isArray(data?.data) ? data.data : [];
  const first = list[0];
  if (!first?.download_url) {
    throw new MobileFriendlyError('夸克网盘未返回可用的文件下载直链（可能是目录或受限文件）', 400);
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

export async function uploadQuarkTempFile(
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
  const preRes = await nativeJson(`${QUARK_BASE}/file/upload/pre?pr=ucpro&fr=pc`, {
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
  });

  if (preRes.data?.code !== 0 || !preRes.data?.data?.task_id) {
    throw new MobileFriendlyError(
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

  const hashRes = await nativeJson(`${QUARK_BASE}/file/update/hash?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ md5: effectiveMd5, sha1: effectiveSha1, task_id: taskId }),
  });

  if (hashRes.data?.code !== 0) {
    throw new MobileFriendlyError(mapQuarkError(hashRes.data?.code, `校验「${fileName}」哈希失败`), 400);
  }

  if (!hashRes.data?.data?.finish && totalSize > 0) {
    const { obj_key, bucket, upload_id, upload_url, auth_info, callback } = preData;
    const ossHost = String(upload_url || 'https://pds.quark.cn').replace(/^https?:\/\//, '');
    const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

    let offset = 0;
    let partNumber = 1;
    while (offset < totalSize) {
      if (opts.isAborted?.()) {
        throw new MobileFriendlyError('跨盘上传已暂停', 499);
      }
      const chunkLen = Math.min(partSize, totalSize - offset);
      const gmtDate = new Date().toUTCString();
      const authMeta = `PUT\n\n${mimeType}\n${gmtDate}\nx-oss-date:${gmtDate}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;

      const authRes = await nativeJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
        method: 'POST',
        headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ auth_info, auth_meta: authMeta, task_id: taskId }),
      });
      if (authRes.data?.code !== 0 || !authRes.data?.data?.auth_key) {
        throw new MobileFriendlyError(`获取夸克分片 #${partNumber} 上传签名失败`, 400);
      }

      const putUrl = `https://${bucket}.${ossHost}/${obj_key}?partNumber=${partNumber}&uploadId=${upload_id}`;
      const chunkBaseOffset = offset;
      const currentPartIdx = partNumber - 1;
      const putRes = await nativeUploadTempFileChunk({
        tempPath: source.tempPath,
        offset,
        length: chunkLen,
        url: putUrl,
        method: 'PUT',
        mode: 'raw',
        mimeType,
        streamId: opts.streamIdPrefix ? `${opts.streamIdPrefix}_p${partNumber}` : undefined,
        headers: {
          Authorization: String(authRes.data.data.auth_key),
          'Content-Type': mimeType,
          'x-oss-date': gmtDate,
          'x-oss-user-agent': OSS_UA,
        },
        timeoutMs: 60000,
        onProgress: (evt) => {
          opts.onProgress?.({
            uploadedBytes: Math.min(totalSize, chunkBaseOffset + Math.max(0, evt.loadedBytes)),
            totalBytes: totalSize,
            chunksDone: currentPartIdx,
            chunksTotal,
          });
        },
      });

      const etag = putRes.headers?.etag || putRes.headers?.ETag;
      if (!putRes.ok || !etag) {
        throw new MobileFriendlyError(
          `上传「${fileName}」分片 #${partNumber} 到夸克存储节点失败 (HTTP ${putRes.status})`,
          502
        );
      }
      uploadedParts.push({ partNumber, etag });
      offset += chunkLen;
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
    const md5Xml = md5Base64(utf8ToUint8(xmlBody));
    const callbackB64 = uint8ToBase64(utf8ToUint8(JSON.stringify(callback || {})));
    const gmtDate2 = new Date().toUTCString();
    const commitMeta = `POST\n${md5Xml}\napplication/xml\n${gmtDate2}\nx-oss-callback:${callbackB64}\nx-oss-date:${gmtDate2}\nx-oss-user-agent:${OSS_UA}\n/${bucket}/${obj_key}?uploadId=${upload_id}`;

    const commitAuthRes = await nativeJson(`${QUARK_BASE}/file/upload/auth?pr=ucpro&fr=pc`, {
      method: 'POST',
      headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ auth_info, auth_meta: commitMeta, task_id: taskId }),
    });
    if (commitAuthRes.data?.code !== 0 || !commitAuthRes.data?.data?.auth_key) {
      throw new MobileFriendlyError('获取夸克上传合并签名失败', 400);
    }

    const commitUrl = `https://${bucket}.${ossHost}/${obj_key}?uploadId=${upload_id}`;
    const commitRes = await nativeHttpRequest({
      url: commitUrl,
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
    });
    if (!commitRes.ok) {
      throw new MobileFriendlyError(`夸克分片合并失败 (HTTP ${commitRes.status})`, 502);
    }
  } else {
    opts.onProgress?.({
      uploadedBytes: totalSize,
      totalBytes: totalSize,
      chunksDone: chunksTotal,
      chunksTotal,
    });
  }

  const finishRes = await nativeJson(`${QUARK_BASE}/file/upload/finish?pr=ucpro&fr=pc`, {
    method: 'POST',
    headers: buildHeaders(cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ obj_key: preData.obj_key, task_id: taskId }),
  });

  if (finishRes.data?.code !== 0 || !finishRes.data?.data?.fid) {
    throw new MobileFriendlyError(mapQuarkError(finishRes.data?.code, `完成上传「${fileName}」失败`), 400);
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
