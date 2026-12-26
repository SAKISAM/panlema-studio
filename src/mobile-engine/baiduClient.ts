import type { DriveFileItem, ShareStatus } from '@shared/types';
import { md5Hex, uint8ToBase64, utf8ToUint8 } from './cryptoUtils';
import { nativeHttpRequest, nativeUploadTempFileChunk } from './nativeBridge';
import { MobileFriendlyError } from './utils';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BAIDU_APP_ID = '250528';

const refreshedBaiduCookieCache = new Map<string, string>();
let cookieRefreshListener: ((oldCookie: string, newCookie: string) => void) | null = null;

export function setBaiduCookieRefreshListener(
  listener: ((oldCookie: string, newCookie: string) => void) | null
): void {
  cookieRefreshListener = listener;
}

export function clearBaiduCookieCache(): void {
  refreshedBaiduCookieCache.clear();
}

function summarizeBaiduCookieFlags(cookie?: string): string {
  const ck = resolveActiveBaiduCookie(cookie);
  const hasB = /(?:^|;\s*)BDUSS=/i.test(ck) ? 1 : 0;
  const hasS = /(?:^|;\s*)STOKEN=/i.test(ck) ? 1 : 0;
  const hasP = /(?:^|;\s*)PTOKEN=/i.test(ck) ? 1 : 0;
  return `B:${hasB}/S:${hasS}/P:${hasP}`;
}

async function forceRefreshBaiduWriteSession(cookie: string): Promise<{ bdstoken: string; cookie: string } | null> {
  const activeCookie = resolveActiveBaiduCookie(cookie);
  if (!/BDUSS=/i.test(activeCookie)) return null;
  const exchanged = await exchangeBaiduCookieForPanStoken(activeCookie);
  if (!exchanged || exchanged === activeCookie) return null;
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/gettemplatevariable?fields=%5B%22bdstoken%22%2C%22token%22%2C%22uk%22%5D&web=1&app_id=${BAIDU_APP_ID}&_=${Date.now()}`,
    method: 'GET',
    headers: buildBaiduHeaders(exchanged),
    timeoutMs: 8000,
  });
  const data = parseJsonSafe(res.data || '');
  if (data?.errno === 0 && data?.result?.bdstoken) {
    recordRefreshedBaiduCookie(cookie, exchanged);
    recordRefreshedBaiduCookie(activeCookie, exchanged);
    return { bdstoken: String(data.result.bdstoken), cookie: exchanged };
  }
  return null;
}

export function resolveActiveBaiduCookie(cookie?: string): string {
  const raw = (cookie || '').trim();
  if (!raw) return '';
  return refreshedBaiduCookieCache.get(raw) || raw;
}

function recordRefreshedBaiduCookie(oldCookie: string, newCookie: string): void {
  const oldClean = (oldCookie || '').trim();
  const newClean = (newCookie || '').trim();
  if (!oldClean || !newClean || oldClean === newClean) return;
  refreshedBaiduCookieCache.set(oldClean, newClean);
  refreshedBaiduCookieCache.set(newClean, newClean);
  try {
    cookieRefreshListener?.(oldClean, newClean);
  } catch {
    // non-fatal
  }
}

function buildBaiduHeaders(cookie?: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://pan.baidu.com/disk/main',
    Accept: 'application/json, text/plain, */*',
    ...extra,
  };
  const active = resolveActiveBaiduCookie(cookie);
  if (active) {
    headers.Cookie = active;
  }
  return headers;
}

function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mergeCookieHeader(baseCookie: string, setCookies: string[], extraPairs?: Record<string, string>): string {
  const map = new Map<string, string>();
  const parseInto = (str: string) => {
    for (const part of str.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) map.set(k, v);
    }
  };
  if (baseCookie) parseInto(baseCookie);
  for (const sc of setCookies) {
    const firstPart = sc.split(';')[0] || '';
    const idx = firstPart.indexOf('=');
    if (idx > 0) {
      const k = firstPart.slice(0, idx).trim();
      const v = firstPart.slice(idx + 1).trim();
      if (k) map.set(k, v);
    }
  }
  if (extraPairs) {
    for (const [k, v] of Object.entries(extraPairs)) {
      if (k && v) map.set(k, v);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function mapBaiduError(
  errno: number | undefined,
  fallback: string,
  rawMsg?: string,
  diagTag?: string
): string {
  const suffix = diagTag ? ` [${diagTag}]` : '';
  switch (errno) {
    case -6:
    case 110:
      return `百度网盘登录态已过期或缺少 BDUSS/STOKEN，请重新授权登录${suffix}`;
    case 111:
      return `百度网盘操作令牌（bdstoken）已过期，请重新授权${suffix}`;
    case -7:
    case 105:
      return '该百度网盘分享链接已失效、被删除或不存在';
    case -9:
      return '百度网盘提取码不正确，请检查链接中的提取码';
    case -12:
    case -62:
      return '百度网盘触发人机验证码校验，请先在浏览器打开该链接完成一次验证';
    case 4:
      return '单次转存文件数量超出百度账号上限';
    case 12:
      return '百度网盘批量转存部分或全部文件失败（目标已存在或空间不足）';
    case 115:
      return '该文件涉及版权或违规限制，百度网盘禁止分享或转存';
    case 120:
      return '百度网盘禁止转存自己创建的分享，或账号剩余容量不足';
    case 132:
      return '百度网盘触发了删除操作安全验证（errno: 132），请先在百度网盘官网或 App 完成一次删除验证后再操作';
    default:
      if (rawMsg && /[\u4e00-\u9fa5]/.test(rawMsg) && rawMsg.length <= 80) {
        return `百度网盘返回：${rawMsg}${suffix}`;
      }
      return errno !== undefined ? `${fallback}（errno: ${errno}）${suffix}` : `${fallback}${suffix}`;
  }
}

function normalizeBaiduDir(dir = '/'): string {
  const cleaned = (!dir || dir === 'root' ? '/' : dir).trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLead = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLead.replace(/\/+$/, '') || '/';
}

export function extractBaiduShareCode(shareUrl: string): { surl: string | null; embeddedPwd: string } {
  let embeddedPwd = '';
  try {
    const parsed = new URL(shareUrl);
    const pwd =
      parsed.searchParams.get('pwd') ||
      parsed.searchParams.get('password') ||
      parsed.searchParams.get('code') ||
      '';
    if (/^[A-Za-z0-9]{4,8}$/.test(pwd)) {
      embeddedPwd = pwd;
    }
  } catch {
    // ignore
  }

  const shortMatch = shareUrl.match(/(?:pan|yun)\.baidu\.com\/s\/([A-Za-z0-9_-]+)/i);
  if (shortMatch) {
    const raw = shortMatch[1];
    const surl = raw.startsWith('1') && raw.length > 1 ? raw.slice(1) : raw;
    return { surl, embeddedPwd };
  }

  const initMatch = shareUrl.match(/(?:pan|yun)\.baidu\.com\/share\/init\?[^#\s]*surl=([A-Za-z0-9_-]+)/i);
  if (initMatch) {
    return { surl: initMatch[1], embeddedPwd };
  }

  return { surl: null, embeddedPwd };
}

export function normalizeBaiduShareUrl(rawLink: string, passcode = ''): string {
  const cleaned = String(rawLink || '').trim();
  if (!cleaned) return '';
  if (!passcode) return cleaned;
  try {
    const u = new URL(cleaned);
    u.searchParams.set('pwd', passcode);
    return u.toString();
  } catch {
    return cleaned.includes('?') ? `${cleaned}&pwd=${passcode}` : `${cleaned}?pwd=${passcode}`;
  }
}

function generateBaiduPasscode(input = ''): string {
  const clean = input.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toLowerCase();
  if (clean.length === 4) return clean;
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = clean;
  while (out.length < 4) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export async function getBaiduBdstoken(cookie: string): Promise<string> {
  let activeCookie = resolveActiveBaiduCookie(cookie);
  const fetchVar = async (ck: string) => {
    const res = await nativeHttpRequest({
      url: `https://pan.baidu.com/api/gettemplatevariable?fields=%5B%22bdstoken%22%2C%22token%22%2C%22uk%22%5D&web=1&app_id=${BAIDU_APP_ID}&_=${Date.now()}`,
      method: 'GET',
      headers: buildBaiduHeaders(ck),
      timeoutMs: 8000,
    });
    return parseJsonSafe(res.data || '');
  };

  let data = await fetchVar(activeCookie);
  if (data?.errno === 0 && data?.result?.bdstoken) {
    return String(data.result.bdstoken);
  }

  // Self-heal expired/missing pan.baidu.com STOKEN automatically via BDUSS + PTOKEN SSO exchange!
  // IMPORTANT: Only persist the refreshed cookie AFTER verifying gettemplatevariable succeeds (errno === 0),
  // so a failed refresh can NEVER strip STOKEN or knock an existing Baidu account offline.
  if (/BDUSS=/i.test(activeCookie)) {
    const exchanged = await exchangeBaiduCookieForPanStoken(activeCookie);
    if (exchanged && exchanged !== activeCookie) {
      const retryData = await fetchVar(exchanged);
      if (retryData?.errno === 0 && retryData?.result?.bdstoken) {
        recordRefreshedBaiduCookie(cookie, exchanged);
        recordRefreshedBaiduCookie(activeCookie, exchanged);
        return String(retryData.result.bdstoken);
      }
      data = retryData;
    }
  }

  if (data?.errno === -6) {
    throw new MobileFriendlyError(
      mapBaiduError(-6, '获取百度 bdstoken 失败', data?.errmsg, `bdstoken errno=-6 ${summarizeBaiduCookieFlags(activeCookie)}`),
      400
    );
  }

  const pageRes = await nativeHttpRequest({
    url: 'https://pan.baidu.com/disk/main',
    method: 'GET',
    headers: buildBaiduHeaders(activeCookie),
    timeoutMs: 8000,
  });
  const m = (pageRes.data || '').match(/"bdstoken"\s*:\s*"([^"]+)"/);
  if (m && m[1]) return m[1];

  throw new MobileFriendlyError(
    '百度网盘写入会话（STOKEN）已过期，请点击「重新授权百度网盘」一键刷新登录态',
    400
  );
}

export async function ensureBaiduWriteSession(
  cookie: string
): Promise<{ bdstoken: string; refreshedCookie: string }> {
  const bdstoken = await getBaiduBdstoken(cookie);
  return {
    bdstoken,
    refreshedCookie: resolveActiveBaiduCookie(cookie),
  };
}

function isCookieDeletionDirective(setCookieHeader: string, val: string): boolean {
  if (!val || val === 'deleted' || val === '""') return true;
  if (/;\s*max-age\s*=\s*0\b/i.test(setCookieHeader)) return true;
  if (/;\s*expires\s*=\s*[^;]*(?:1970|1969)/i.test(setCookieHeader)) return true;
  return false;
}

export async function exchangeBaiduCookieForPanStoken(rawCookie: string): Promise<string> {
  const baseJar = new Map<string, string>();
  // IMPORTANT: Do NOT carry over any pre-existing expired STOKEN into the SSO probe;
  // if the probe fails to mint a brand-new pan.baidu.com STOKEN, we return rawCookie untouched!
  for (const part of (rawCookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k || !v) continue;
    if (k.toUpperCase() === 'STOKEN' || k.toUpperCase() === 'STOKEN_BFESS') {
      continue;
    }
    baseJar.set(k, v);
  }

  const bduss = baseJar.get('BDUSS') || baseJar.get('BDUSS_BFESS') || '';
  if (!bduss) return rawCookie.trim();

  // Android 1-tap login mints PTOKEN on wappass.baidu.com; Desktop QR mints PTOKEN on passport.baidu.com.
  // return_type=5 completes in 2 hops directly to pan.baidu.com/disk/main without emitting BDUSS deletion cookies.
  const entryUrls = [
    'https://wappass.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u=' +
      encodeURIComponent('https://pan.baidu.com/disk/main'),
    'https://passport.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u=' +
      encodeURIComponent('https://pan.baidu.com/disk/main'),
  ];

  for (const entryUrl of entryUrls) {
    const passportJar = new Map<string, string>(baseJar);
    let panStoken = '';
    let currentUrl = entryUrl;

    for (let hop = 0; hop < 8; hop++) {
      let host = '';
      try {
        host = new URL(currentUrl).hostname.toLowerCase();
      } catch {
        break;
      }
      const isPanHost = host === 'pan.baidu.com' || host === 'yun.baidu.com';
      const cookiePairs = Array.from(passportJar.entries()).map(([k, v]) => `${k}=${v}`);
      if (isPanHost && panStoken) {
        cookiePairs.push(`STOKEN=${panStoken}`);
      }

      const res = await nativeHttpRequest({
        url: currentUrl,
        method: 'GET',
        followRedirects: false,
        timeoutMs: 8000,
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: 'https://pan.baidu.com/',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          ...(cookiePairs.length > 0 ? { Cookie: cookiePairs.join('; ') } : {}),
        },
      }).catch(() => null);

      if (!res) break;

      if (Array.isArray(res.setCookies)) {
        for (const sc of res.setCookies) {
          const rawSc = String(sc || '');
          const first = rawSc.split(';', 1)[0] || '';
          const eq = first.indexOf('=');
          if (eq <= 0) continue;
          const k = first.slice(0, eq).trim();
          const v = first.slice(eq + 1).trim();
          if (!k || isCookieDeletionDirective(rawSc, v)) continue;
          if (k.toUpperCase() === 'STOKEN') {
            const domainMatch = rawSc.match(/;\s*domain=([^;]+)/i);
            const cookieDomain = domainMatch
              ? domainMatch[1].trim().toLowerCase().replace(/^\./, '')
              : host;
            if (
              cookieDomain === 'pan.baidu.com' ||
              cookieDomain === 'yun.baidu.com' ||
              (isPanHost && cookieDomain !== 'passport.baidu.com' && cookieDomain !== 'wappass.baidu.com')
            ) {
              panStoken = v;
            }
          } else {
            passportJar.set(k, v);
          }
        }
      }

      if (panStoken) {
        const outPairs = Array.from(passportJar.entries()).map(([k, v]) => `${k}=${v}`);
        outPairs.push(`STOKEN=${panStoken}`);
        return outPairs.join('; ');
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers?.location || '';
        if (!loc) break;
        try {
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        } catch {
          break;
        }
      }
      break;
    }
  }

  // CRITICAL: Never return a STOKEN-stripped cookie when SSO renewal did not mint a new panStoken!
  return rawCookie.trim();
}

export async function verifyBaiduAccount(cookie: string): Promise<{
  ok: boolean;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  message: string;
  refreshedCookie?: string;
}> {
  if (!cookie || cookie.trim().length < 10) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: '尚未获取到百度网盘登录授权，请点「官方网页一键登录」完成授权',
    };
  }

  try {
    let activeCookie = cookie.trim();
    let cookieRefreshed = false;

    let quotaRes = await nativeHttpRequest({
      url: 'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
      method: 'GET',
      headers: buildBaiduHeaders(activeCookie),
      timeoutMs: 8000,
    });

    let quotaData = parseJsonSafe(quotaRes.data || '');
    if ((!quotaData || quotaData.errno !== 0) && /BDUSS=/i.test(activeCookie)) {
      const exchanged = await exchangeBaiduCookieForPanStoken(activeCookie);
      if (exchanged && exchanged !== activeCookie) {
        const retryQuotaRes = await nativeHttpRequest({
          url: 'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
          method: 'GET',
          headers: buildBaiduHeaders(exchanged),
          timeoutMs: 8000,
        });
        const retryQuotaData = parseJsonSafe(retryQuotaRes.data || '');
        if (retryQuotaData && retryQuotaData.errno === 0) {
          activeCookie = exchanged;
          cookieRefreshed = true;
          quotaData = retryQuotaData;
          recordRefreshedBaiduCookie(cookie, exchanged);
        }
      }
    }

    if (!quotaData || quotaData.errno !== 0) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '百度网盘登录态已过期或缺少有效授权，请重新点击「一键拉起百度授权」或扫码登录',
      };
    }

    let nickname = '百度网盘用户';
    try {
      const uinfoRes = await nativeHttpRequest({
        url: 'https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
        method: 'GET',
        headers: buildBaiduHeaders(activeCookie),
        timeoutMs: 6000,
      });
      const uinfo = parseJsonSafe(uinfoRes.data || '');
      if (uinfo?.netdisk_name || uinfo?.baidu_name) {
        nickname = String(uinfo.netdisk_name || uinfo.baidu_name);
      }
    } catch {
      // non-fatal
    }

    return {
      ok: true,
      nickname,
      usedBytes: Number(quotaData.used || 0),
      totalBytes: Number(quotaData.total || 0),
      message: `账号在线正常（${nickname}）`,
      ...(cookieRefreshed ? { refreshedCookie: activeCookie } : {}),
    };
  } catch {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: '连接百度网盘失败，请检查手机网络后重试',
    };
  }
}

export async function listBaiduFiles(
  cookie: string,
  accountId: string,
  dir = '/',
  maxPages = 10
): Promise<DriveFileItem[]> {
  const targetDir = normalizeBaiduDir(dir);
  const pageSize = 200;
  const allItems: DriveFileItem[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const res = await nativeHttpRequest({
      url: `https://pan.baidu.com/api/list?dir=${encodeURIComponent(targetDir)}&order=time&desc=1&showempty=0&web=1&page=${page}&num=${pageSize}&_=${Date.now()}`,
      method: 'GET',
      headers: buildBaiduHeaders(cookie, { 'Cache-Control': 'no-cache' }),
      timeoutMs: 12000,
    });

    const data = parseJsonSafe(res.data || '');
    if (!data || data.errno !== 0) {
      throw new MobileFriendlyError(
        mapBaiduError(data?.errno, '读取百度网盘目录失败，请确认账号在线', data?.show_msg),
        400
      );
    }

    const list: any[] = Array.isArray(data.list) ? data.list : [];
    for (const item of list) {
      const isDir = Number(item.isdir) === 1;
      const name = String(item.server_filename || '未命名文件');
      const fallbackPath = targetDir === '/' ? `/${name}` : `${targetDir}/${name}`;
      allItems.push({
        id: String(item.fs_id || item.path || fallbackPath),
        accountId,
        parentId: targetDir,
        name,
        path: String(item.path || fallbackPath),
        isDir,
        sizeBytes: Number(item.size || 0),
        mimeType: isDir ? 'inode/directory' : 'application/octet-stream',
        updatedAt: item.server_mtime
          ? new Date(Number(item.server_mtime) * 1000).toISOString()
          : new Date().toISOString(),
      });
    }

    if (list.length < pageSize) break;
  }

  return allItems;
}

export async function listBaiduFilesRecursive(
  cookie: string,
  accountId: string,
  dir = '/',
  options: { maxDepth?: number; maxItems?: number } = {}
): Promise<DriveFileItem[]> {
  const maxDepth = options.maxDepth ?? 3;
  const maxItems = options.maxItems ?? 200;
  const collected: DriveFileItem[] = [];
  const queue: Array<{ path: string; depth: number }> = [{ path: normalizeBaiduDir(dir), depth: 0 }];

  while (queue.length > 0 && collected.length < maxItems) {
    const cur = queue.shift()!;
    const children = await listBaiduFiles(cookie, accountId, cur.path);
    for (const child of children) {
      collected.push(child);
      if (collected.length >= maxItems) break;
      if (child.isDir && cur.depth < maxDepth) {
        queue.push({ path: child.path, depth: cur.depth + 1 });
      }
    }
  }
  return collected;
}

export async function createBaiduDirectory(
  cookie: string,
  parentPath: string,
  folderName: string
): Promise<{ id: string; name: string; path: string }> {
  const cleanName = folderName.replace(/[\\/:*?"<>|]/g, '').trim();
  if (!cleanName) throw new MobileFriendlyError('请输入有效的文件夹名称', 400);

  const base = normalizeBaiduDir(parentPath);
  const fullPath = base === '/' ? `/${cleanName}` : `${base}/${cleanName}`;
  let bdstoken = await getBaiduBdstoken(cookie);

  const body = new URLSearchParams({
    path: fullPath,
    isdir: '1',
    rtype: '0',
    block_list: '[]',
  }).toString();

  const sendCreateDir = async (tok: string) =>
    nativeHttpRequest({
      url: `https://pan.baidu.com/api/create?a=commit&rtype=0&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        Origin: 'https://pan.baidu.com',
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
      timeoutMs: 10000,
    });

  let res = await sendCreateDir(bdstoken);
  let data = parseJsonSafe(res.data || '');
  if (data && (data.errno === -6 || data.errno === 110 || data.errno === 111)) {
    const refreshed = await forceRefreshBaiduWriteSession(cookie);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      res = await sendCreateDir(bdstoken);
      data = parseJsonSafe(res.data || '');
    }
  }
  if (!data || (data.errno !== 0 && data.errno !== -8)) {
    throw new MobileFriendlyError(
      mapBaiduError(
        data?.errno,
        `在百度网盘创建文件夹「${cleanName}」失败`,
        data?.show_msg || data?.errmsg,
        `createDir errno=${data?.errno ?? 'null'} HTTP=${res.status} ${summarizeBaiduCookieFlags(cookie)}`
      ),
      400
    );
  }
  return {
    id: String(data.fs_id || fullPath),
    name: cleanName,
    path: data.errno === -8 ? fullPath : String(data.path || fullPath),
  };
}

export async function ensureBaiduFolderPath(
  cookie: string,
  accountId: string,
  targetDirPath: string
): Promise<{ id: string; path: string }> {
  const normalized = normalizeBaiduDir(targetDirPath);
  if (normalized === '/') return { id: '/', path: '/' };
  const segments = normalized.split('/').filter(Boolean);
  let currentPath = '';
  let lastId = '/';
  for (const seg of segments) {
    const parent = currentPath || '/';
    currentPath = `${currentPath}/${seg}`;
    let existingDir: DriveFileItem | undefined;
    try {
      const siblings = await listBaiduFiles(cookie, accountId, parent);
      existingDir = siblings.find((f) => f.isDir && f.name === seg);
    } catch {
      existingDir = undefined;
    }
    if (existingDir) {
      lastId = existingDir.id || currentPath;
    } else {
      const created = await createBaiduDirectory(cookie, parent, seg);
      lastId = created.id;
    }
  }
  return { id: lastId, path: normalized };
}

export async function deleteBaiduFiles(cookie: string, paths: string[]): Promise<number> {
  const cleaned = paths.map((p) => String(p || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;
  const bdstoken = await getBaiduBdstoken(cookie);
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/filemanager?opera=delete&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({ filelist: JSON.stringify(cleaned) }).toString(),
    timeoutMs: 10000,
  });
  const data = parseJsonSafe(res.data || '');
  if (!data || data.errno !== 0) {
    throw new MobileFriendlyError(mapBaiduError(data?.errno, '删除百度网盘文件失败', data?.show_msg), 400);
  }
  return cleaned.length;
}

export async function renameBaiduFile(cookie: string, filePath: string, newName: string): Promise<void> {
  const bdstoken = await getBaiduBdstoken(cookie);
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/filemanager?opera=rename&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({
      filelist: JSON.stringify([{ path: filePath, newname: newName }]),
    }).toString(),
    timeoutMs: 10000,
  });
  const data = parseJsonSafe(res.data || '');
  if (!data || data.errno !== 0) {
    throw new MobileFriendlyError(mapBaiduError(data?.errno, `重命名百度文件「${newName}」失败`, data?.show_msg), 400);
  }
}

export async function moveBaiduFiles(
  cookie: string,
  paths: string[],
  destDirPath: string,
  opera: 'move' | 'copy' = 'move'
): Promise<number> {
  const cleaned = paths.map((p) => String(p || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;
  const dest = normalizeBaiduDir(destDirPath);
  const bdstoken = await getBaiduBdstoken(cookie);
  const filelist = cleaned.map((filePath) => {
    const newname = filePath.split('/').filter(Boolean).pop() || 'file';
    return { path: filePath, dest, newname, ondup: 'newcopy' };
  });

  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/filemanager?opera=${opera}&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({ filelist: JSON.stringify(filelist) }).toString(),
    timeoutMs: 12000,
  });
  const data = parseJsonSafe(res.data || '');
  if (!data || data.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(data?.errno, `${opera === 'copy' ? '复制' : '移动'}百度网盘文件到 ${dest} 失败`, data?.show_msg),
      400
    );
  }
  return cleaned.length;
}

export async function listBaiduShareFiles(
  cookie: string,
  shareUrl: string,
  passcode = ''
): Promise<{
  title: string;
  files: Array<{ fid: string; name: string; isDir: boolean; sizeBytes: number; path: string }>;
}> {
  const { surl, embeddedPwd } = extractBaiduShareCode(shareUrl);
  if (!surl) {
    throw new MobileFriendlyError('这不是有效的百度网盘分享链接格式', 400);
  }
  const effectivePasscode = (passcode || embeddedPwd || '').trim();
  let mergedCookie = (cookie || '').trim();

  if (effectivePasscode) {
    const verifyRes = await nativeHttpRequest({
      url: `https://pan.baidu.com/share/verify?surl=${encodeURIComponent(surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(mergedCookie, {
        Referer: `https://pan.baidu.com/share/init?surl=${encodeURIComponent(surl)}`,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: new URLSearchParams({ pwd: effectivePasscode, vcode: '', vcode_str: '' }).toString(),
      timeoutMs: 10000,
    });
    const verifyData = parseJsonSafe(verifyRes.data || '');
    if (!verifyData || verifyData.errno !== 0) {
      throw new MobileFriendlyError(
        mapBaiduError(verifyData?.errno, '验证百度分享提取码失败', verifyData?.err_msg || verifyData?.show_msg),
        400
      );
    }
    const hasSetCookieBdclnd = (verifyRes.setCookies || []).some((sc) => /^\s*BDCLND=[^;\s]+/i.test(sc));
    const extraPairs: Record<string, string> = {};
    if (!hasSetCookieBdclnd && verifyData.randsk) {
      const rawRandsk = String(verifyData.randsk).trim();
      extraPairs.BDCLND = /%[0-9A-Fa-f]{2}/.test(rawRandsk) ? rawRandsk : encodeURIComponent(rawRandsk);
    }
    mergedCookie = mergeCookieHeader(mergedCookie, verifyRes.setCookies || [], extraPairs);
  }

  const listRes = await nativeHttpRequest({
    url: `https://pan.baidu.com/share/list?shorturl=${encodeURIComponent(surl)}&root=1&web=1&app_id=${BAIDU_APP_ID}&channel=chunlei&clienttype=0&page=1&num=100`,
    method: 'GET',
    headers: buildBaiduHeaders(mergedCookie, {
      Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
    }),
    timeoutMs: 10000,
  });
  const listData = parseJsonSafe(listRes.data || '');
  if (listData?.errno !== 0 || !Array.isArray(listData?.list)) {
    throw new MobileFriendlyError(mapBaiduError(listData?.errno, '读取百度分享文件列表失败'), 400);
  }
  return {
    title: String(listData.title || '百度分享资源'),
    files: listData.list.map((f: any) => ({
      fid: String(f.fs_id),
      name: String(f.server_filename || '百度分享文件'),
      isDir: Number(f.isdir) === 1,
      sizeBytes: Number(f.size || 0),
      path: String(f.path || `/${f.server_filename || ''}`),
    })),
  };
}

export async function uploadBaiduBytes(
  cookie: string,
  targetDirPath: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType = 'application/octet-stream',
  opts: { accountId?: string } = {}
): Promise<DriveFileItem> {
  if (bytes.length > 25 * 1024 * 1024) {
    throw new MobileFriendlyError('本地直传单文件最大支持 25 MB', 400);
  }

  const accountId = opts.accountId || '';
  const normalizedDir = normalizeBaiduDir(targetDirPath);
  const fullPath = normalizedDir === '/' ? `/${fileName}` : `${normalizedDir}/${fileName}`;
  let bdstoken = await getBaiduBdstoken(cookie);
  const EMPTY_MD5 = 'd41d8cd98f00b204e9800998ecf8427e';

  const chunksTotal = Math.max(1, Math.ceil(Math.max(1, bytes.length) / BAIDU_PCS_BLOCK_SIZE));
  const blockMd5List: string[] = [];
  if (bytes.length === 0) {
    blockMd5List.push(EMPTY_MD5);
  } else {
    for (let i = 0; i < chunksTotal; i++) {
      const start = i * BAIDU_PCS_BLOCK_SIZE;
      const end = Math.min(bytes.length, start + BAIDU_PCS_BLOCK_SIZE);
      blockMd5List.push(md5Hex(bytes.subarray(start, end)));
    }
  }

  const preBody = new URLSearchParams({
    path: fullPath,
    size: String(bytes.length),
    isdir: '0',
    autoinit: '1',
    rtype: '3',
    block_list: JSON.stringify(blockMd5List),
  }).toString();

  const sendPrecreate = async (tok: string) =>
    nativeHttpRequest({
      url: `https://pan.baidu.com/api/precreate?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        Origin: 'https://pan.baidu.com',
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: preBody,
      timeoutMs: 12000,
    });

  let preRes = await sendPrecreate(bdstoken);
  let preData = parseJsonSafe(preRes.data || '');
  if (preData && (preData.errno === -6 || preData.errno === 110 || preData.errno === 111)) {
    const refreshed = await forceRefreshBaiduWriteSession(cookie);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      preRes = await sendPrecreate(bdstoken);
      preData = parseJsonSafe(preRes.data || '');
    }
  }
  if (!preData || preData.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(preData?.errno, `百度网盘预上传「${fileName}」失败`, preData?.show_msg),
      400
    );
  }

  const uploadId = String(preData.uploadid || '');
  const uploadedBlockMd5s: string[] = [...blockMd5List];

  if (preData.return_type !== 2 && bytes.length > 0) {
    if (!uploadId) {
      throw new MobileFriendlyError('百度网盘预上传未返回 uploadid', 400);
    }

    const blockIndices: number[] =
      Array.isArray(preData.block_list) && preData.block_list.length > 0
        ? preData.block_list.map((n: any) => Number(n))
        : Array.from({ length: chunksTotal }, (_, i) => i);

    let pcsHost = 'https://c3.pcs.baidu.com';
    try {
      const locRes = await nativeHttpRequest({
        url: `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload&appid=${BAIDU_APP_ID}&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&upload_version=2.0`,
        method: 'GET',
        headers: buildBaiduHeaders(cookie),
        timeoutMs: 6000,
      });
      const locData = parseJsonSafe(locRes.data || '');
      const httpsServer = Array.isArray(locData?.servers)
        ? locData.servers
            .map((s: any) => String(s?.server || '').trim().replace(/\/+$/, ''))
            .find((s: string) => s.startsWith('https://'))
        : '';
      if (httpsServer) pcsHost = httpsServer;
    } catch {
      // fallback
    }

    for (const partSeq of blockIndices) {
      const start = partSeq * BAIDU_PCS_BLOCK_SIZE;
      const chunk = bytes.subarray(start, Math.min(bytes.length, start + BAIDU_PCS_BLOCK_SIZE));
      const boundary = `----PanlemaBdBytes${Date.now()}${partSeq}`;
      const safeName = fileName.replace(/["\r\n]/g, '_');
      const pre = utf8ToUint8(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${mimeType}\r\n\r\n`
      );
      const suf = utf8ToUint8(`\r\n--${boundary}--\r\n`);
      const multipart = new Uint8Array(pre.length + chunk.length + suf.length);
      multipart.set(pre, 0);
      multipart.set(chunk, pre.length);
      multipart.set(suf, pre.length + chunk.length);

      const partUrl = `${pcsHost}/rest/2.0/pcs/superfile2?method=upload&app_id=${BAIDU_APP_ID}&type=tmpfile&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=${partSeq}`;
      const partRes = await nativeHttpRequest({
        url: partUrl,
        method: 'POST',
        headers: buildBaiduHeaders(cookie, {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        }),
        bodyBase64: uint8ToBase64(multipart),
        timeoutMs: 30000,
      });

      const partData = parseJsonSafe(partRes.data || '');
      if (!partRes.ok || !partData?.md5) {
        throw new MobileFriendlyError(
          mapBaiduError(
            partData?.error_code ?? partData?.errno,
            `上传「${fileName}」到百度 PCS 失败 (HTTP ${partRes.status})`,
            partData?.error_msg
          ),
          502
        );
      }
      uploadedBlockMd5s[partSeq] = String(partData.md5);
    }
  }

  const createBody = new URLSearchParams({
    path: fullPath,
    size: String(bytes.length),
    isdir: '0',
    rtype: '3',
    uploadid: uploadId,
    block_list: JSON.stringify(uploadedBlockMd5s),
  }).toString();

  const createRes = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/create?isdir=0&rtype=3&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: createBody,
    timeoutMs: 12000,
  });

  const createData = parseJsonSafe(createRes.data || '');
  if (!createData || createData.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(createData?.errno, `合并提交百度网盘文件「${fileName}」失败`, createData?.show_msg),
      400
    );
  }

  const finalPath = String(createData.path || fullPath);
  const finalName = finalPath.split('/').filter(Boolean).pop() || fileName;
  return {
    id: String(createData.fs_id || finalPath),
    accountId,
    parentId: normalizedDir,
    name: finalName,
    path: finalPath,
    isDir: false,
    sizeBytes: Number(createData.size || bytes.length),
    mimeType,
    updatedAt: new Date().toISOString(),
  };
}

export async function transferBaiduShare(
  cookie: string,
  accountId: string,
  shareUrl: string,
  passcode = '',
  targetDirPath = '/'
): Promise<{
  savedFolderId: string;
  savedFolderPath: string;
  savedFiles: DriveFileItem[];
  savedTopFids: string[];
  title: string;
}> {
  if (!cookie || cookie.trim().length < 10) {
    throw new MobileFriendlyError('百度网盘账号缺少有效登录态，请先授权绑定', 400);
  }
  const { surl, embeddedPwd } = extractBaiduShareCode(shareUrl);
  if (!surl) {
    throw new MobileFriendlyError('这不是有效的百度网盘分享链接格式', 400);
  }

  const effectivePasscode = (passcode || embeddedPwd || '').trim();
  let mergedCookie = cookie.trim();

  if (effectivePasscode) {
    const verifyRes = await nativeHttpRequest({
      url: `https://pan.baidu.com/share/verify?surl=${encodeURIComponent(surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(mergedCookie, {
        Referer: `https://pan.baidu.com/share/init?surl=${encodeURIComponent(surl)}`,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: new URLSearchParams({ pwd: effectivePasscode, vcode: '', vcode_str: '' }).toString(),
      timeoutMs: 10000,
    });
    const verifyData = parseJsonSafe(verifyRes.data || '');
    if (!verifyData || verifyData.errno !== 0) {
      throw new MobileFriendlyError(
        mapBaiduError(verifyData?.errno, '验证百度分享提取码失败', verifyData?.err_msg || verifyData?.show_msg),
        400
      );
    }
    const hasSetCookieBdclnd = (verifyRes.setCookies || []).some((sc) => /^\s*BDCLND=[^;\s]+/i.test(sc));
    const extraPairs: Record<string, string> = {};
    if (!hasSetCookieBdclnd && verifyData.randsk) {
      const rawRandsk = String(verifyData.randsk).trim();
      extraPairs.BDCLND = /%[0-9A-Fa-f]{2}/.test(rawRandsk) ? rawRandsk : encodeURIComponent(rawRandsk);
    }
    mergedCookie = mergeCookieHeader(mergedCookie, verifyRes.setCookies || [], extraPairs);
  }

  const listRes = await nativeHttpRequest({
    url: `https://pan.baidu.com/share/list?shorturl=${encodeURIComponent(surl)}&root=1&web=1&app_id=${BAIDU_APP_ID}&channel=chunlei&clienttype=0&page=1&num=100`,
    method: 'GET',
    headers: buildBaiduHeaders(mergedCookie, {
      Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
    }),
    timeoutMs: 10000,
  });
  const listData = parseJsonSafe(listRes.data || '');
  let shareid = String(listData?.share_id || listData?.shareid || '');
  let uk = String(listData?.uk || listData?.share_uk || '');
  const rawListTitle = String(listData?.title || '').trim();
  let title = rawListTitle ? rawListTitle.replace(/\\/g, '/').split('/').filter(Boolean).pop() || rawListTitle : '';
  let bdstoken = '';
  let shareFiles: Array<{ fsId: string; name: string; isDir: boolean; sizeBytes: number; path: string }> = [];

  if (listData?.errno === 0 && Array.isArray(listData?.list)) {
    shareFiles = listData.list.map((f: any) => ({
      fsId: String(f.fs_id),
      name: String(f.server_filename || '百度分享文件'),
      isDir: Number(f.isdir) === 1,
      sizeBytes: Number(f.size || 0),
      path: String(f.path || `/${f.server_filename || ''}`),
    }));
  } else if (listData?.errno === -7 || listData?.errno === 105 || listData?.errno === -9) {
    throw new MobileFriendlyError(mapBaiduError(listData.errno, '读取百度分享信息失败'), 400);
  }

  if (!shareid || !uk || shareFiles.length === 0) {
    const pageRes = await nativeHttpRequest({
      url: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
      method: 'GET',
      followRedirects: true,
      headers: buildBaiduHeaders(mergedCookie, {
        Referer: `https://pan.baidu.com/share/init?surl=${encodeURIComponent(surl)}`,
      }),
      timeoutMs: 10000,
    });
    const html = pageRes.data || '';
    if (html.includes('啊哦，你来晚了') || html.includes('分享的文件已经被取消了') || html.includes('share-error')) {
      throw new MobileFriendlyError('该百度网盘分享链接已失效或被原主人取消', 400);
    }
    const sidM = html.match(/"shareid"\s*:\s*"?(\d+)"?/i);
    const ukM = html.match(/"share_uk"\s*:\s*"?(\d+)"?/i) || html.match(/"uk"\s*:\s*"?(\d+)"?/i);
    const bdsM = html.match(/"bdstoken"\s*:\s*"([^"]+)"/i);
    if (!shareid && sidM) shareid = sidM[1];
    if (!uk && ukM) uk = ukM[1];
    if (bdsM) bdstoken = bdsM[1];
  }

  if (!shareid || !uk || shareFiles.length === 0) {
    throw new MobileFriendlyError('未能解析百度分享链接的文件信息，请检查链接和提取码是否有效', 400);
  }

  if (!bdstoken) {
    bdstoken = await getBaiduBdstoken(cookie);
  }

  const ensured = await ensureBaiduFolderPath(cookie, accountId, targetDirPath);
  let beforeFiles: DriveFileItem[] = [];
  try {
    beforeFiles = await listBaiduFiles(cookie, accountId, ensured.path);
  } catch {
    beforeFiles = [];
  }
  const beforeIds = new Set(beforeFiles.map((f) => f.id));

  const fsidList = shareFiles.map((f) => {
    const n = Number(f.fsId);
    return Number.isSafeInteger(n) ? n : f.fsId;
  });

  const transferRes = await nativeHttpRequest({
    url: `https://pan.baidu.com/share/transfer?shareid=${encodeURIComponent(shareid)}&from=${encodeURIComponent(uk)}&ondup=newcopy&async=1&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(mergedCookie, {
      Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({
      fsidlist: JSON.stringify(fsidList),
      path: ensured.path,
    }).toString(),
    timeoutMs: 12000,
  });

  const transferData = parseJsonSafe(transferRes.data || '');
  if (!transferData || transferData.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(transferData?.errno, '百度网盘转存失败', transferData?.show_msg),
      400
    );
  }

  if (transferData.task_id) {
    const taskId = String(transferData.task_id);
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((r) => setTimeout(r, 320));
      try {
        const taskRes = await nativeHttpRequest({
          url: `https://pan.baidu.com/share/taskquery?taskid=${encodeURIComponent(taskId)}&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
          method: 'POST',
          headers: buildBaiduHeaders(cookie, {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          }),
          body: 'filelist=%5B%5D',
          timeoutMs: 6000,
        });
        const taskData = parseJsonSafe(taskRes.data || '');
        if (taskData?.status === 'success') break;
        if (taskData?.status === 'failed') {
          throw new MobileFriendlyError(
            mapBaiduError(taskData?.errno, '百度网盘云端异步转存任务执行失败', taskData?.show_msg),
            400
          );
        }
      } catch (pollErr) {
        if (pollErr instanceof MobileFriendlyError && pollErr.message.includes('异步转存任务执行失败')) {
          throw pollErr;
        }
        break;
      }
    }
  }

  const extraList: Array<{ to?: string; to_fs_id?: string | number }> = Array.isArray(transferData?.extra?.list)
    ? transferData.extra.list
    : [];
  const toFsIds = extraList
    .map((it) => (it.to_fs_id !== undefined ? String(it.to_fs_id) : ''))
    .filter(Boolean);
  const toPaths = new Set(extraList.map((it) => String(it.to || '')).filter(Boolean));
  const chosenNames = new Set(shareFiles.map((f) => f.name));

  let afterFiles: DriveFileItem[] = [];
  let newlySaved: DriveFileItem[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      afterFiles = await listBaiduFiles(cookie, accountId, ensured.path);
    } catch {
      afterFiles = [];
    }
    newlySaved = afterFiles.filter(
      (f) => toFsIds.includes(f.id) || toPaths.has(f.path) || !beforeIds.has(f.id)
    );
    if (newlySaved.length === 0 && afterFiles.length > 0) {
      newlySaved = afterFiles.filter((f) => chosenNames.has(f.name));
    }
    if (newlySaved.length > 0 || extraList.length > 0) break;
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  const savedTopFids =
    toFsIds.length > 0
      ? toFsIds
      : newlySaved.length > 0
      ? newlySaved.map((f) => f.id)
      : afterFiles.map((f) => f.id);

  return {
    savedFolderId: ensured.id,
    savedFolderPath: ensured.path,
    savedFiles: newlySaved.length > 0 ? newlySaved : afterFiles,
    savedTopFids,
    title: title || shareFiles[0]?.name || '百度分享资源',
  };
}

export async function createBaiduShare(
  cookie: string,
  fids: string[],
  title: string,
  passcode = '',
  expireDays = 0
): Promise<{ shareUrl: string; passcode: string; title: string; shareId: string }> {
  const cleanedFids = fids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanedFids.length === 0) {
    throw new MobileFriendlyError('请先选择至少一个百度文件再生成分享', 400);
  }
  const bdstoken = await getBaiduBdstoken(cookie);
  const pwd = generateBaiduPasscode(passcode);
  const period = expireDays === 1 ? 1 : expireDays === 7 ? 7 : expireDays === 30 ? 30 : 0;
  const parsedFids = cleanedFids.map((id) => {
    const n = Number(id);
    return Number.isSafeInteger(n) ? n : id;
  });

  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/share/set?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({
      fid_list: JSON.stringify(parsedFids),
      schannel: '4',
      channel_list: '[]',
      period: String(period),
      pwd,
    }).toString(),
    timeoutMs: 10000,
  });

  const data = parseJsonSafe(res.data || '');
  if (!data || data.errno !== 0 || (!data.link && !data.shorturl)) {
    throw new MobileFriendlyError(
      mapBaiduError(data?.errno, '创建百度网盘新分享链接失败', data?.show_msg),
      400
    );
  }

  return {
    shareUrl: normalizeBaiduShareUrl(String(data.link || data.shorturl), pwd),
    passcode: pwd,
    title,
    shareId: data.shareid ? String(data.shareid) : '',
  };
}

export async function cancelBaiduShares(cookie: string, shareIds: string[]): Promise<number> {
  const cleaned = shareIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;
  const bdstoken = await getBaiduBdstoken(cookie);
  const parsedIds = cleaned.map((id) => {
    const n = Number(id);
    return Number.isSafeInteger(n) ? n : id;
  });
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/share/cancel?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: new URLSearchParams({ filelist: JSON.stringify(parsedIds) }).toString(),
    timeoutMs: 10000,
  });
  const data = parseJsonSafe(res.data || '');
  if (!data || data.errno !== 0) {
    throw new MobileFriendlyError(mapBaiduError(data?.errno, '取消百度网盘分享链接失败', data?.show_msg), 400);
  }
  return cleaned.length;
}

export async function checkBaiduShareLink(shareUrl: string): Promise<{
  status: ShareStatus;
  title?: string;
  message: string;
}> {
  if (!/pan\.baidu\.com|yun\.baidu\.com/i.test(shareUrl)) {
    return { status: 'expired', message: '不是有效的百度网盘分享链接' };
  }

  try {
    const res = await nativeHttpRequest({
      url: shareUrl,
      method: 'GET',
      followRedirects: true,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      timeoutMs: 8000,
    });

    const html = res.data || '';
    if (
      res.status === 404 ||
      html.includes('啊哦，你来晚了') ||
      html.includes('分享的文件已经被取消了') ||
      html.includes('此链接分享内容可能因为涉及侵权') ||
      html.includes('链接不存在') ||
      html.includes('已过期') ||
      html.includes('share-error')
    ) {
      return { status: 'expired', message: '百度网盘分享链接已失效或被原主人取消' };
    }

    if (
      (res.finalUrl || '').includes('/share/init') ||
      html.includes('请输入提取码') ||
      html.includes('提取文件')
    ) {
      return { status: 'need_code', message: '链接有效（需要提取码即可打开）' };
    }

    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/_免费高速下载.*$/, '').trim() : undefined;

    if (res.ok) {
      return { status: 'valid', title: pageTitle, message: '百度网盘分享链接有效，可正常打开' };
    }
    return { status: 'unknown', message: `百度网盘返回异常状态 (${res.status})，请稍后重试` };
  } catch {
    return { status: 'unknown', message: '检测百度链接时网络异常' };
  }
}

export interface MobileBaiduShareStat {
  shareId: string;
  surl: string;
  views: number;
  saves: number;
  downloads: number;
}

export async function fetchMyBaiduShareStats(cookie: string): Promise<Map<string, MobileBaiduShareStat>> {
  const map = new Map<string, MobileBaiduShareStat>();
  if (!cookie || cookie.trim().length < 10) return map;
  try {
    const res = await nativeHttpRequest({
      url: `https://pan.baidu.com/share/record?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&clienttype=0&page=1&num=100&order=ctime&desc=1`,
      method: 'GET',
      headers: buildBaiduHeaders(cookie),
      timeoutMs: 8000,
    });
    const data = parseJsonSafe(res.data || '');
    if (!data || data.errno !== 0) return map;
    const list: any[] = Array.isArray(data.list) ? data.list : [];
    for (const item of list) {
      const shareId = String(item.shareId || item.share_id || '').trim();
      const shortlink = String(item.shortlink || item.link || '').trim();
      const surl = extractBaiduShareCode(shortlink).surl || '';
      const stat: MobileBaiduShareStat = {
        shareId,
        surl,
        views: Math.max(0, Number(item.vCnt ?? 0) || 0),
        saves: Math.max(0, Number(item.tCnt ?? 0) || 0),
        downloads: Math.max(0, Number(item.dCnt ?? 0) || 0),
      };
      if (surl) map.set(`surl:${surl}`, stat);
      if (shareId) map.set(`id:${shareId}`, stat);
    }
  } catch {
    // ignore
  }
  return map;
}

export function lookupMobileBaiduShareStat(
  statsMap: Map<string, MobileBaiduShareStat>,
  shareUrl: string,
  remoteShareId = ''
): MobileBaiduShareStat | null {
  if (remoteShareId && statsMap.has(`id:${remoteShareId}`)) return statsMap.get(`id:${remoteShareId}`)!;
  const surl = extractBaiduShareCode(shareUrl).surl;
  if (surl && statsMap.has(`surl:${surl}`)) return statsMap.get(`surl:${surl}`)!;
  return null;
}

const BAIDU_PCS_BLOCK_SIZE = 4 * 1024 * 1024;

export async function getBaiduDownloadUrl(
  cookie: string,
  fsId: string,
  filePath = ''
): Promise<{
  downloadUrl: string;
  headers: Record<string, string>;
  fileName?: string;
  sizeBytes?: number;
  md5?: string;
}> {
  const numericFsId = Number(fsId);
  const fsIdList = Number.isSafeInteger(numericFsId) ? [numericFsId] : [fsId];
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/filemetas?dlink=1&fsids=${encodeURIComponent(JSON.stringify(fsIdList))}&web=1&app_id=${BAIDU_APP_ID}`,
    method: 'GET',
    headers: buildBaiduHeaders(cookie),
    timeoutMs: 12000,
  });

  const data = parseJsonSafe(res.data || '');
  if (data?.errno === 0 && Array.isArray(data?.list) && data.list[0]?.dlink) {
    const first = data.list[0];
    return {
      downloadUrl: String(first.dlink),
      headers: {
        Cookie: cookie.trim(),
        Referer: 'https://pan.baidu.com/disk/main',
        'User-Agent': 'pan.baidu.com',
      },
      fileName: first.filename ? String(first.filename) : undefined,
      sizeBytes: first.size !== undefined ? Number(first.size) : undefined,
      md5: first.md5 ? String(first.md5) : undefined,
    };
  }

  if (data?.errno && data.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(
        data.errno,
        '获取百度网盘下载直链失败（部分受限文件需要百度官方客户端签名授权）',
        data?.show_msg
      ),
      400
    );
  }

  if (filePath) {
    return {
      downloadUrl: `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=download&app_id=${BAIDU_APP_ID}&path=${encodeURIComponent(filePath)}`,
      headers: {
        Cookie: cookie.trim(),
        Referer: 'https://pan.baidu.com/disk/main',
        'User-Agent': 'pan.baidu.com',
      },
    };
  }

  throw new MobileFriendlyError('百度网盘未返回可用下载直链，请确认账号登录态有效且非受限文件', 400);
}

export async function uploadBaiduTempFile(
  cookie: string,
  targetDirPath: string,
  fileName: string,
  source: { tempPath: string; sizeBytes: number; blockMd5List: string[] },
  opts: {
    mimeType?: string;
    accountId?: string;
    streamIdPrefix?: string;
    isAborted?: () => boolean;
    onProgress?: (info: { uploadedBytes: number; totalBytes: number; chunksDone: number; chunksTotal: number }) => void;
  } = {}
): Promise<DriveFileItem> {
  const accountId = opts.accountId || '';
  const mimeType = opts.mimeType || 'application/octet-stream';
  const normalizedDir = normalizeBaiduDir(targetDirPath);
  const fullPath = normalizedDir === '/' ? `/${fileName}` : `${normalizedDir}/${fileName}`;
  const totalSize = Math.max(0, Number(source.sizeBytes || 0));
  const EMPTY_MD5 = 'd41d8cd98f00b204e9800998ecf8427e';

  let bdstoken = await getBaiduBdstoken(cookie);
  const chunksTotal = Math.max(1, Math.ceil(Math.max(1, totalSize) / BAIDU_PCS_BLOCK_SIZE));
  const blockMd5List =
    totalSize === 0
      ? [EMPTY_MD5]
      : Array.isArray(source.blockMd5List) && source.blockMd5List.length > 0
      ? source.blockMd5List
      : Array.from({ length: chunksTotal }, () => EMPTY_MD5);

  const preBody = new URLSearchParams({
    path: fullPath,
    size: String(totalSize),
    isdir: '0',
    autoinit: '1',
    rtype: '3',
    block_list: JSON.stringify(blockMd5List),
  }).toString();

  const sendPrecreate = async (tok: string) =>
    nativeHttpRequest({
      url: `https://pan.baidu.com/api/precreate?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        Origin: 'https://pan.baidu.com',
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: preBody,
      timeoutMs: 15000,
    });

  let preRes = await sendPrecreate(bdstoken);
  let preData = parseJsonSafe(preRes.data || '');
  if (preData && (preData.errno === -6 || preData.errno === 110 || preData.errno === 111)) {
    const refreshed = await forceRefreshBaiduWriteSession(cookie);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      preRes = await sendPrecreate(bdstoken);
      preData = parseJsonSafe(preRes.data || '');
    }
  }
  if (!preData || preData.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(
        preData?.errno,
        `百度网盘预上传「${fileName}」失败`,
        preData?.show_msg || preData?.errmsg,
        `precreate errno=${preData?.errno ?? 'null'} HTTP=${preRes.status} ${summarizeBaiduCookieFlags(cookie)}`
      ),
      400
    );
  }

  const uploadId = String(preData.uploadid || '');
  const uploadedBlockMd5s: string[] = [...blockMd5List];

  if (preData.return_type !== 2 && totalSize > 0) {
    if (!uploadId) {
      throw new MobileFriendlyError('百度网盘预上传未返回 uploadid，请检查账号登录状态', 400);
    }

    const blockIndices: number[] =
      Array.isArray(preData.block_list) && preData.block_list.length > 0
        ? preData.block_list.map((n: any) => Number(n))
        : Array.from({ length: chunksTotal }, (_, i) => i);

    let pcsHost = 'https://c3.pcs.baidu.com';
    try {
      const locRes = await nativeHttpRequest({
        url: `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload&appid=${BAIDU_APP_ID}&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&upload_version=2.0`,
        method: 'GET',
        headers: buildBaiduHeaders(cookie),
        timeoutMs: 6000,
      });
      const locData = parseJsonSafe(locRes.data || '');
      const httpsServer = Array.isArray(locData?.servers)
        ? locData.servers
            .map((s: any) => String(s?.server || '').trim().replace(/\/+$/, ''))
            .find((s: string) => s.startsWith('https://'))
        : '';
      if (httpsServer) {
        pcsHost = httpsServer;
      }
    } catch {
      // Fallback to c3.pcs.baidu.com
    }

    let uploadedBytes = 0;
    let doneCount = 0;
    for (const partSeq of blockIndices) {
      if (opts.isAborted?.()) {
        throw new MobileFriendlyError('百度网盘上传已暂停', 499);
      }
      const start = partSeq * BAIDU_PCS_BLOCK_SIZE;
      const len = Math.min(BAIDU_PCS_BLOCK_SIZE, totalSize - start);
      const chunkBaseUploaded = uploadedBytes;
      const chunkDoneBefore = doneCount;
      const uploadChunkToHost = async (hostBase: string, suffixId: string) => {
        const partUrl = `${hostBase}/rest/2.0/pcs/superfile2?method=upload&app_id=${BAIDU_APP_ID}&type=tmpfile&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=${partSeq}`;
        return nativeUploadTempFileChunk({
          tempPath: source.tempPath,
          offset: start,
          length: len,
          url: partUrl,
          method: 'POST',
          mode: 'multipart',
          fileName,
          mimeType,
          streamId: opts.streamIdPrefix ? `${opts.streamIdPrefix}_${suffixId}` : undefined,
          headers: buildBaiduHeaders(cookie),
          timeoutMs: 60000,
          onProgress: (evt) => {
            opts.onProgress?.({
              uploadedBytes: Math.min(totalSize, chunkBaseUploaded + Math.max(0, evt.loadedBytes)),
              totalBytes: totalSize,
              chunksDone: chunkDoneBefore,
              chunksTotal: blockIndices.length,
            });
          },
        });
      };

      let partRes = await uploadChunkToHost(pcsHost, `b${partSeq}`);
      let partData = parseJsonSafe(partRes.data || '');
      if ((!partRes.ok || !partData?.md5) && !opts.isAborted?.()) {
        const errCode = partData?.error_code ?? partData?.errno;
        if (errCode === -6 || errCode === 110 || errCode === 111) {
          await forceRefreshBaiduWriteSession(cookie);
        }
        const fallbackHost = pcsHost !== 'https://c3.pcs.baidu.com' ? 'https://c3.pcs.baidu.com' : pcsHost;
        partRes = await uploadChunkToHost(fallbackHost, `b${partSeq}_r`);
        partData = parseJsonSafe(partRes.data || '');
      }
      if (!partRes.ok || !partData?.md5) {
        const errCode = partData?.error_code ?? partData?.errno;
        throw new MobileFriendlyError(
          mapBaiduError(
            errCode,
            `上传「${fileName}」分片 #${partSeq + 1} 到百度 PCS 失败 (HTTP ${partRes.status})`,
            partData?.error_msg,
            `superfile2 code=${errCode ?? 'null'} HTTP=${partRes.status} host=${pcsHost} ${summarizeBaiduCookieFlags(cookie)}`
          ),
          502
        );
      }

      uploadedBlockMd5s[partSeq] = String(partData.md5);
      uploadedBytes = Math.min(totalSize, uploadedBytes + len);
      doneCount++;
      opts.onProgress?.({
        uploadedBytes,
        totalBytes: totalSize,
        chunksDone: doneCount,
        chunksTotal: blockIndices.length,
      });
    }
  } else {
    opts.onProgress?.({
      uploadedBytes: totalSize,
      totalBytes: totalSize,
      chunksDone: chunksTotal,
      chunksTotal,
    });
  }

  const createBody = new URLSearchParams({
    path: fullPath,
    size: String(totalSize),
    isdir: '0',
    rtype: '3',
    uploadid: uploadId,
    block_list: JSON.stringify(uploadedBlockMd5s),
  }).toString();

  const sendCreateFile = async (tok: string) =>
    nativeHttpRequest({
      url: `https://pan.baidu.com/api/create?isdir=0&rtype=3&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        Origin: 'https://pan.baidu.com',
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: createBody,
      timeoutMs: 15000,
    });

  let createRes = await sendCreateFile(bdstoken);
  let createData = parseJsonSafe(createRes.data || '');
  if (createData && (createData.errno === -6 || createData.errno === 110 || createData.errno === 111)) {
    const refreshed = await forceRefreshBaiduWriteSession(cookie);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      createRes = await sendCreateFile(bdstoken);
      createData = parseJsonSafe(createRes.data || '');
    }
  }
  if (!createData || createData.errno !== 0) {
    throw new MobileFriendlyError(
      mapBaiduError(
        createData?.errno,
        `合并提交百度网盘文件「${fileName}」失败`,
        createData?.show_msg || createData?.errmsg,
        `createFile errno=${createData?.errno ?? 'null'} HTTP=${createRes.status} ${summarizeBaiduCookieFlags(cookie)}`
      ),
      400
    );
  }

  const finalPath = String(createData.path || fullPath);
  const finalName = finalPath.split('/').filter(Boolean).pop() || fileName;
  return {
    id: String(createData.fs_id || finalPath),
    accountId,
    parentId: normalizedDir,
    name: finalName,
    path: finalPath,
    isDir: false,
    sizeBytes: Number(createData.size || totalSize),
    mimeType,
    updatedAt: new Date().toISOString(),
  };
}
