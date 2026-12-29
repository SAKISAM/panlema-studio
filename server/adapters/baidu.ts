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
  getChunkUploadTimeoutMs,
  isRetryableHttpStatus,
  withChunkRetry,
} from './chunkRetry.js';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BAIDU_APP_ID = '250528';
const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;
const BAIDU_PCS_BLOCK_SIZE_4M = 4 * MIB;
const BAIDU_PCS_BLOCK_SIZE_16M = 16 * MIB;
const BAIDU_PCS_BLOCK_SIZE_32M = 32 * MIB;

/**
 * Dynamically pick Baidu PCS block size to bypass the 1024-slice * 4MB = 4GB cap:
 * - <= 4GB: 4MB
 * - > 4GB and <= 16GB: 16MB
 * - > 16GB: 32MB
 */
export function selectBaiduBlockSize(totalSizeBytes: number): number {
  const size = Math.max(0, Number(totalSizeBytes || 0));
  if (size > 16 * GIB) {
    return BAIDU_PCS_BLOCK_SIZE_32M;
  }
  if (size > 4 * GIB) {
    return BAIDU_PCS_BLOCK_SIZE_16M;
  }
  return BAIDU_PCS_BLOCK_SIZE_4M;
}

const refreshedDesktopBaiduCookies = new Map<string, string>();
let desktopBaiduRefreshListener: ((oldCookie: string, newCookie: string) => void) | null = null;

export function setDesktopBaiduCookieRefreshListener(
  listener: ((oldCookie: string, newCookie: string) => void) | null
): void {
  desktopBaiduRefreshListener = listener;
}

export function clearDesktopBaiduCookieCache(): void {
  refreshedDesktopBaiduCookies.clear();
}

export function resolveDesktopBaiduCookie(cookie?: string): string {
  const raw = (cookie || '').trim();
  if (!raw) return '';
  return refreshedDesktopBaiduCookies.get(raw) || raw;
}

function recordRefreshedDesktopBaiduCookie(oldCookie: string, newCookie: string): void {
  const oldClean = (oldCookie || '').trim();
  const newClean = (newCookie || '').trim();
  if (!oldClean || !newClean || oldClean === newClean) return;
  refreshedDesktopBaiduCookies.set(oldClean, newClean);
  refreshedDesktopBaiduCookies.set(newClean, newClean);
  try {
    desktopBaiduRefreshListener?.(oldClean, newClean);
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
  const active = resolveDesktopBaiduCookie(cookie);
  if (active) {
    headers.Cookie = active;
  }
  return headers;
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

async function fetchBodyWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10000
): Promise<{ ok: boolean; status: number; finalUrl: string; text: string; setCookies: string[] }> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new FriendlyError('百度网盘操作已取消或暂停', 499);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new FriendlyError('连接百度网盘超时，请检查网络后重试', 504));
    }, timeoutMs);
  });

  try {
    const res = await Promise.race([
      fetch(url, { ...init, signal: controller.signal }),
      timeoutPromise,
    ]);

    const setCookies: string[] =
      typeof (res.headers as any).getSetCookie === 'function'
        ? (res.headers as any).getSetCookie()
        : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];

    // Fast-path: Baidu 404/410 pages may keep socket open without body end
    if (res.status === 404 || res.status === 410) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, finalUrl: res.url, text: '', setCookies };
    }

    const text = await Promise.race([res.text(), timeoutPromise]);
    return { ok: res.ok, status: res.status, finalUrl: res.url, text, setCookies };
  } catch (err: any) {
    if (externalSignal?.aborted) {
      throw new FriendlyError('百度网盘操作已取消或暂停', 499);
    }
    if (err instanceof FriendlyError) throw err;
    if (err?.name === 'AbortError') {
      throw new FriendlyError('连接百度网盘超时，请检查网络后重试', 504);
    }
    throw new FriendlyError('暂时无法连接百度网盘服务器，请稍后再试', 502);
  } finally {
    if (timer) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mapBaiduError(errno: number | undefined, fallback: string, rawMsg?: string): string {
  switch (errno) {
    case -6:
    case 110:
      return '百度网盘 Cookie 已过期或缺少 BDUSS/STOKEN，请按 3 步引导重新复制完整 Cookie';
    case 111:
      return '百度网盘会话令牌（bdstoken）已失效，请刷新网页后重新复制 Cookie';
    case -7:
    case 105:
      return '该百度网盘分享链接已失效、被删除或不存在';
    case -9:
      return '百度网盘提取码不正确，请检查原分享链接中的提取码';
    case -12:
    case -62:
      return '百度网盘触发了人机验证码校验，请稍后重试或在浏览器打开该分享完成一次验证';
    case -8:
      return '百度网盘目标位置已存在同名文件或目录';
    case 2:
      return '百度网盘接口参数校验未通过，请确认目标路径格式正确（需以 / 开头）';
    case 4:
      return '单次转存文件数量超出当前百度账号上限（免费用户单次最多 500 个文件）';
    case 12:
      return '百度网盘批量转存部分或全部文件失败（可能是目标目录受限、文件已存在或空间不足）';
    case 115:
      return '该文件涉及版权或违规限制，百度网盘禁止分享或转存';
    case 120:
      return '百度网盘禁止转存自己创建的分享，或账号剩余容量不足';
    case 31066:
    case 31362:
      return '百度网盘 PCS 节点鉴权/签名校验未通过（Cookie 缺少完整登录态或触发风控），请更新完整 Cookie 后重试';
    case 31360:
      return '百度网盘下载链接已过期或触发网页端风控拦截（错误码 31360），请重新刷新账号 Cookie 后重试；超大文件也可先通过百度网盘客户端下载后再上传';
    case 31326:
      return '百度网盘下载接口触发防盗链或客户端签名限制（错误码 31326），请刷新账号 Cookie 或稍后重试';
    case 132:
      return '百度网盘触发了删除操作安全验证（errno: 132），请先在百度网盘官网或 App 完成一次删除验证后再操作';
    default:
      if (rawMsg && /[\u4e00-\u9fa5]/.test(rawMsg) && rawMsg.length <= 80) {
        return `百度网盘返回：${rawMsg}`;
      }
      return errno !== undefined ? `${fallback}（errno: ${errno}）` : fallback;
  }
}

/**
 * Inspect a Baidu dlink download response (after 302 redirects) and throw a clear,
 * plain-language error when Baidu returns HTTP 403 or JSON error_code 31360/31326/31362/31066.
 * Returns the original or reconstructed Response if download succeeded.
 */
export async function inspectBaiduDownloadResponse(
  res: Response,
  fileName: string
): Promise<Response> {
  if (!res.ok) {
    const rawBody = await res.text().catch(() => '');
    const errJson = parseJsonSafe(rawBody);
    const errCode = Number(errJson?.error_code ?? errJson?.errno);
    if (errCode === 31360) {
      throw new FriendlyError(mapBaiduError(31360, '百度网盘下载触发风控限制'), 403);
    }
    if (errCode === 31326 || errCode === 31362 || errCode === 31066) {
      throw new FriendlyError(mapBaiduError(errCode, '百度网盘下载鉴权未通过'), 403);
    }
    if (res.status === 403) {
      throw new FriendlyError(
        `百度网盘网页端下载「${fileName}」触发防盗链或风控限制（HTTP 403），请重新刷新包含 BDUSS 与 STOKEN 的完整 Cookie 后重试；超大文件也可先通过百度网盘客户端下载后再上传`,
        403
      );
    }
    throw new FriendlyError(
      `从「百度网盘」下载文件「${fileName}」失败（HTTP ${res.status}，请检查网络或刷新账号 Cookie 后重试）`,
      502
    );
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const rawText = await res.text().catch(() => '');
    const errJson = parseJsonSafe(rawText);
    const errCode = Number(errJson?.error_code ?? errJson?.errno);
    if (Number.isFinite(errCode) && errCode !== 0) {
      throw new FriendlyError(
        mapBaiduError(
          errCode,
          `百度网盘下载「${fileName}」受限（错误码 ${errCode}）`,
          errJson?.error_msg || errJson?.show_msg
        ),
        403
      );
    }
    return new Response(rawText, { status: res.status, headers: res.headers });
  }

  return res;
}

export function extractBaiduShareCode(shareUrl: string): {
  surl: string | null;
  embeddedPwd: string;
} {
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
    // ignore malformed URL
  }

  const shortMatch = shareUrl.match(/(?:pan|yun)\.baidu\.com\/s\/([A-Za-z0-9_-]+)/i);
  if (shortMatch) {
    const raw = shortMatch[1];
    // Baidu /s/1xxxx URLs strip the leading '1' when passed as `surl` / `shorturl`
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
  const bytes = crypto.randomBytes(4);
  let i = 0;
  while (out.length < 4) {
    out += alphabet[bytes[i % bytes.length] % alphabet.length];
    i++;
  }
  return out;
}

function isDesktopCookieDeletion(sc: string, val: string): boolean {
  if (!val || val === 'deleted' || val === '""') return true;
  if (/;\s*max-age\s*=\s*0\b/i.test(sc)) return true;
  if (/;\s*expires\s*=\s*[^;]*(?:1970|1969)/i.test(sc)) return true;
  return false;
}

async function exchangeDesktopBaiduStoken(rawCookie: string, signal?: AbortSignal): Promise<string> {
  const baseJar = new Map<string, string>();
  for (const part of (rawCookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k || !v) continue;
    if (k.toUpperCase() === 'STOKEN' || k.toUpperCase() === 'STOKEN_BFESS') continue;
    baseJar.set(k, v);
  }
  if (!baseJar.get('BDUSS') && !baseJar.get('BDUSS_BFESS')) return rawCookie.trim();

  const entryUrls = [
    'https://passport.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u=' +
      encodeURIComponent('https://pan.baidu.com/disk/main'),
    'https://wappass.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u=' +
      encodeURIComponent('https://pan.baidu.com/disk/main'),
  ];

  for (const entryUrl of entryUrls) {
    const jar = new Map<string, string>(baseJar);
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
      const pairs = Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`);
      if (isPanHost && panStoken) pairs.push(`STOKEN=${panStoken}`);

      const r = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: 'https://pan.baidu.com/',
          Cookie: pairs.join('; '),
        },
      }).catch(() => null);
      if (!r) break;

      const scs: string[] =
        typeof (r.headers as any).getSetCookie === 'function'
          ? (r.headers as any).getSetCookie()
          : r.headers.get('set-cookie')
            ? [r.headers.get('set-cookie')!]
            : [];
      for (const sc of scs) {
        const rawSc = String(sc || '');
        const first = rawSc.split(';', 1)[0] || '';
        const eq = first.indexOf('=');
        if (eq <= 0) continue;
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!k || isDesktopCookieDeletion(rawSc, v)) continue;
        if (k.toUpperCase() === 'STOKEN') {
          const dm = rawSc.match(/;\s*domain=([^;]+)/i)?.[1]?.trim().toLowerCase().replace(/^\./, '') || host;
          if (
            dm === 'pan.baidu.com' ||
            dm === 'yun.baidu.com' ||
            (isPanHost && dm !== 'passport.baidu.com' && dm !== 'wappass.baidu.com')
          ) {
            panStoken = v;
          }
        } else {
          jar.set(k, v);
        }
      }

      if (panStoken) {
        await r.body?.cancel().catch(() => {});
        const outPairs = Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`);
        outPairs.push(`STOKEN=${panStoken}`);
        return outPairs.join('; ');
      }

      const loc = r.headers.get('location');
      await r.body?.cancel().catch(() => {});
      if (r.status >= 300 && r.status < 400 && loc) {
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }
  }

  return rawCookie.trim();
}

export async function getBdstoken(cookie: string, signal?: AbortSignal): Promise<string> {
  const activeCookie = resolveDesktopBaiduCookie(cookie);
  const varUrl = `https://pan.baidu.com/api/gettemplatevariable?fields=%5B%22bdstoken%22%2C%22token%22%2C%22uk%22%5D&web=1&app_id=${BAIDU_APP_ID}`;
  let res = await fetchBodyWithTimeout(
    `${varUrl}&_=${Date.now()}`,
    { method: 'GET', headers: buildBaiduHeaders(activeCookie), signal },
    8000
  );
  let data = parseJsonSafe(res.text);
  if (data?.errno === 0 && data?.result?.bdstoken) {
    return String(data.result.bdstoken);
  }

  if (/BDUSS=/i.test(activeCookie)) {
    const exchanged = await exchangeDesktopBaiduStoken(activeCookie, signal);
    if (exchanged && exchanged !== activeCookie) {
      const retryRes = await fetchBodyWithTimeout(
        `${varUrl}&_=${Date.now()}`,
        { method: 'GET', headers: buildBaiduHeaders(exchanged), signal },
        8000
      );
      const retryData = parseJsonSafe(retryRes.text);
      if (retryData?.errno === 0 && retryData?.result?.bdstoken) {
        recordRefreshedDesktopBaiduCookie(cookie, exchanged);
        recordRefreshedDesktopBaiduCookie(activeCookie, exchanged);
        return String(retryData.result.bdstoken);
      }
      data = retryData;
    }
  }

  if (data?.errno === -6) {
    throw new FriendlyError(mapBaiduError(-6, '获取百度网盘 bdstoken 失败'), 400);
  }

  // Fallback: inspect disk/main HTML for embedded bdstoken
  const pageRes = await fetchBodyWithTimeout(
    'https://pan.baidu.com/disk/main',
    { method: 'GET', headers: buildBaiduHeaders(cookie), signal },
    8000
  );
  const m = pageRes.text.match(/"bdstoken"\s*:\s*"([^"]+)"/);
  if (m && m[1]) {
    return m[1];
  }

  throw new FriendlyError(
    '无法获取百度网盘操作令牌（bdstoken），请确认复制了包含 BDUSS 和 STOKEN 的完整 Cookie',
    400
  );
}

export async function ensureDesktopBaiduWriteSession(
  cookie: string,
  signal?: AbortSignal
): Promise<{ bdstoken: string; refreshedCookie: string }> {
  const bdstoken = await getBdstoken(cookie, signal);
  return {
    bdstoken,
    refreshedCookie: resolveDesktopBaiduCookie(cookie),
  };
}

async function forceRefreshDesktopBaiduWriteSession(
  cookie: string,
  signal?: AbortSignal
): Promise<{ bdstoken: string; cookie: string } | null> {
  const activeCookie = resolveDesktopBaiduCookie(cookie);
  if (!/BDUSS=/i.test(activeCookie)) return null;
  const exchanged = await exchangeDesktopBaiduStoken(activeCookie, signal);
  if (!exchanged || exchanged === activeCookie) return null;
  const varUrl = `https://pan.baidu.com/api/gettemplatevariable?fields=%5B%22bdstoken%22%2C%22token%22%2C%22uk%22%5D&web=1&app_id=${BAIDU_APP_ID}&_=${Date.now()}`;
  const res = await fetchBodyWithTimeout(
    varUrl,
    { method: 'GET', headers: buildBaiduHeaders(exchanged), signal },
    8000
  );
  const data = parseJsonSafe(res.text);
  if (data?.errno === 0 && data?.result?.bdstoken) {
    recordRefreshedDesktopBaiduCookie(cookie, exchanged);
    recordRefreshedDesktopBaiduCookie(activeCookie, exchanged);
    return { bdstoken: String(data.result.bdstoken), cookie: exchanged };
  }
  return null;
}

export async function verifyAccount(cookie: string): Promise<VerifyAccountResult> {
  if (!cookie || cookie.trim().length < 10) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: '还没有填入百度网盘 Cookie，请按 3 步引导复制后再测试',
    };
  }

  try {
    let activeCookie = resolveDesktopBaiduCookie(cookie);
    const quotaRes = await fetchBodyWithTimeout(
      'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
      { method: 'GET', headers: buildBaiduHeaders(activeCookie) }
    );
    let quotaData = parseJsonSafe(quotaRes.text);

    if ((!quotaData || quotaData.errno !== 0) && /BDUSS=/i.test(activeCookie)) {
      const exchanged = await exchangeDesktopBaiduStoken(activeCookie);
      if (exchanged && exchanged !== activeCookie) {
        const retryQuotaRes = await fetchBodyWithTimeout(
          'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
          { method: 'GET', headers: buildBaiduHeaders(exchanged) }
        );
        const retryQuotaData = parseJsonSafe(retryQuotaRes.text);
        if (retryQuotaData && retryQuotaData.errno === 0) {
          activeCookie = exchanged;
          quotaData = retryQuotaData;
          recordRefreshedDesktopBaiduCookie(cookie, exchanged);
        }
      }
    }

    if (!quotaData || quotaData.errno !== 0) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '百度网盘 Cookie 已过期或缺少登录凭证（BDUSS/STOKEN），请重新扫码或授权登录',
      };
    }

    let nickname = '百度网盘用户';
    try {
      const uinfoRes = await fetchBodyWithTimeout(
        'https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
        { method: 'GET', headers: buildBaiduHeaders(activeCookie) },
        6000
      );
      const uinfo = parseJsonSafe(uinfoRes.text);
      if (uinfo?.baidu_name || uinfo?.netdisk_name) {
        nickname = String(uinfo.netdisk_name || uinfo.baidu_name);
      }
    } catch {
      // Non-fatal
    }

    return {
      ok: true,
      nickname,
      usedBytes: Number(quotaData.used || 0),
      totalBytes: Number(quotaData.total || 0),
      message: `账号在线正常（${nickname}）`,
    };
  } catch (err: any) {
    return {
      ok: false,
      nickname: '',
      usedBytes: 0,
      totalBytes: 0,
      message: err instanceof FriendlyError ? err.message : '连接百度网盘失败，请检查网络',
    };
  }
}

function normalizeBaiduDir(dir = '/'): string {
  const cleaned = (!dir || dir === 'root' ? '/' : dir).trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLead = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLead.replace(/\/+$/, '') || '/';
}

export async function listFiles(
  cookie: string,
  accountId: string,
  dir = '/',
  maxPages = 10
): Promise<DriveFileItem[]> {
  const targetDir = normalizeBaiduDir(dir);
  const pageSize = 200;
  const allItems: DriveFileItem[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const res = await fetchBodyWithTimeout(
      `https://pan.baidu.com/api/list?dir=${encodeURIComponent(targetDir)}&order=time&desc=1&showempty=0&web=1&page=${page}&num=${pageSize}&_=${Date.now()}`,
      { method: 'GET', headers: buildBaiduHeaders(cookie, { 'Cache-Control': 'no-cache' }) }
    );
    const data = parseJsonSafe(res.text);

    if (!data || data.errno !== 0) {
      throw new FriendlyError(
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

export async function listFilesRecursive(
  cookie: string,
  accountId: string,
  dir = '/',
  options: { maxDepth?: number; maxItems?: number } = {}
): Promise<DriveFileItem[]> {
  const maxDepth = options.maxDepth ?? 6;
  const maxItems = options.maxItems ?? 600;
  const collected: DriveFileItem[] = [];
  const queue: Array<{ path: string; depth: number }> = [{ path: normalizeBaiduDir(dir), depth: 0 }];

  while (queue.length > 0 && collected.length < maxItems) {
    const current = queue.shift()!;
    const children = await listFiles(cookie, accountId, current.path);
    for (const child of children) {
      collected.push(child);
      if (collected.length >= maxItems) break;
      if (child.isDir && current.depth < maxDepth) {
        queue.push({ path: child.path, depth: current.depth + 1 });
      }
    }
  }
  return collected;
}

export async function createDirectory(
  cookie: string,
  parentPath: string,
  folderName: string,
  signal?: AbortSignal
): Promise<{ id: string; name: string; path: string }> {
  const cleanName = folderName.replace(/[\\/:*?"<>|]/g, '').trim();
  if (!cleanName) {
    throw new FriendlyError('请输入有效的文件夹名称', 400);
  }
  const base = normalizeBaiduDir(parentPath);
  const fullPath = base === '/' ? `/${cleanName}` : `${base}/${cleanName}`;
  let bdstoken = await getBdstoken(cookie, signal);

  const body = new URLSearchParams({
    path: fullPath,
    isdir: '1',
    rtype: '0',
    block_list: '[]',
  }).toString();

  const sendCreateDir = async (tok: string) =>
    fetchBodyWithTimeout(
      `https://pan.baidu.com/api/create?a=commit&rtype=0&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      {
        method: 'POST',
        headers: buildBaiduHeaders(cookie, {
          Origin: 'https://pan.baidu.com',
          'X-Requested-With': 'XMLHttpRequest',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        }),
        body,
        signal,
      }
    );

  let res = await sendCreateDir(bdstoken);
  let data = parseJsonSafe(res.text);
  if (data && (data.errno === -6 || data.errno === 110 || data.errno === 111)) {
    const refreshed = await forceRefreshDesktopBaiduWriteSession(cookie, signal);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      res = await sendCreateDir(bdstoken);
      data = parseJsonSafe(res.text);
    }
  }
  if (!data || (data.errno !== 0 && data.errno !== -8)) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, `在百度网盘创建文件夹「${cleanName}」失败`, data?.show_msg),
      400
    );
  }

  return {
    id: String(data.fs_id || fullPath),
    name: cleanName,
    path: data.errno === -8 ? fullPath : String(data.path || fullPath),
  };
}

export async function ensureFolderPath(
  cookie: string,
  accountId: string,
  targetDirPath: string,
  signal?: AbortSignal
): Promise<{ id: string; path: string }> {
  const normalized = normalizeBaiduDir(targetDirPath);
  if (normalized === '/') {
    return { id: '/', path: '/' };
  }

  const segments = normalized.split('/').filter(Boolean);
  let currentPath = '';
  let lastId = '/';

  for (const seg of segments) {
    const parent = currentPath || '/';
    currentPath = `${currentPath}/${seg}`;

    let existingDir: DriveFileItem | undefined;
    try {
      const siblings = await listFiles(cookie, accountId, parent);
      existingDir = siblings.find((f) => f.isDir && f.name === seg);
    } catch {
      existingDir = undefined;
    }

    if (existingDir) {
      lastId = existingDir.id || currentPath;
    } else {
      const created = await createDirectory(cookie, parent, seg, signal);
      lastId = created.id;
    }
  }

  return { id: lastId, path: normalized };
}

export async function deleteFiles(cookie: string, paths: string[]): Promise<number> {
  const cleaned = paths.map((p) => String(p || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;

  const bdstoken = await getBdstoken(cookie);
  const body = new URLSearchParams({
    filelist: JSON.stringify(cleaned),
  }).toString();

  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/api/filemanager?opera=delete&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    {
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
    }
  );
  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, '删除百度网盘文件失败', data?.show_msg),
      400
    );
  }
  return cleaned.length;
}

export async function renameFile(cookie: string, filePath: string, newName: string): Promise<void> {
  const bdstoken = await getBdstoken(cookie);
  const body = new URLSearchParams({
    filelist: JSON.stringify([{ path: filePath, newname: newName }]),
  }).toString();

  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/api/filemanager?opera=rename&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    {
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
    }
  );
  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, `重命名百度网盘文件「${newName}」失败`, data?.show_msg),
      400
    );
  }
}

export async function moveFiles(
  cookie: string,
  paths: string[],
  destDirPath: string
): Promise<number> {
  const cleaned = paths.map((p) => String(p || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;

  const dest = normalizeBaiduDir(destDirPath);
  const bdstoken = await getBdstoken(cookie);
  const filelist = cleaned.map((filePath) => {
    const newname = filePath.split('/').filter(Boolean).pop() || 'file';
    return { path: filePath, dest, newname, ondup: 'newcopy' };
  });

  const body = new URLSearchParams({
    filelist: JSON.stringify(filelist),
  }).toString();

  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/api/filemanager?opera=move&async=2&onnest=fail&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    {
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
    }
  );
  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, `移动百度网盘文件到 ${dest} 失败`, data?.show_msg),
      400
    );
  }
  return cleaned.length;
}

interface BaiduShareMetadata {
  surl: string;
  shareid: string;
  uk: string;
  bdstoken?: string;
  title: string;
  files: Array<{
    fsId: string;
    name: string;
    isDir: boolean;
    sizeBytes: number;
    path: string;
  }>;
}

function normalizeBaiduRandsk(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  // Baidu `share/verify` returns `randsk` already percent-encoded (e.g. %2F, %3D, %2B).
  // Re-encoding `%` into `%25` corrupts `BDCLND` and causes `share/list` to fail with errno -9.
  return /%[0-9A-Fa-f]{2}/.test(str) ? str : encodeURIComponent(str);
}

async function verifySharePasscode(
  cookie: string,
  surl: string,
  passcode: string
): Promise<string> {
  const verifyUrl = `https://pan.baidu.com/share/verify?surl=${encodeURIComponent(surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&clienttype=0`;
  const body = new URLSearchParams({
    pwd: passcode,
    vcode: '',
    vcode_str: '',
  }).toString();

  const res = await fetchBodyWithTimeout(verifyUrl, {
    method: 'POST',
    headers: buildBaiduHeaders(cookie, {
      Referer: `https://pan.baidu.com/share/init?surl=${encodeURIComponent(surl)}`,
      Origin: 'https://pan.baidu.com',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body,
  });

  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, '验证百度网盘分享提取码失败', data?.err_msg || data?.show_msg),
      400
    );
  }

  const hasSetCookieBdclnd = res.setCookies.some((sc) => /^\s*BDCLND=[^;\s]+/i.test(sc));
  const extraPairs: Record<string, string> = {};
  if (!hasSetCookieBdclnd && data.randsk) {
    extraPairs.BDCLND = normalizeBaiduRandsk(data.randsk);
  }
  return mergeCookieHeader(cookie, res.setCookies, extraPairs);
}

function parseShareMetaFromHtml(html: string, surl: string): Partial<BaiduShareMetadata> {
  if (
    html.includes('啊哦，你来晚了') ||
    html.includes('分享的文件已经被取消了') ||
    html.includes('此链接分享内容可能因为涉及侵权') ||
    html.includes('链接不存在') ||
    html.includes('share-error')
  ) {
    throw new FriendlyError('该百度网盘分享链接已失效或被原主人取消', 400);
  }

  const shareIdMatch =
    html.match(/"shareid"\s*:\s*"?(\d+)"?/i) ||
    html.match(/shareid\s*=\s*['"]?(\d+)['"]?/i);
  const ukMatch =
    html.match(/"share_uk"\s*:\s*"?(\d+)"?/i) ||
    html.match(/"uk"\s*:\s*"?(\d+)"?/i);
  const bdstokenMatch = html.match(/"bdstoken"\s*:\s*"([^"]+)"/i);
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/_免费高速下载.*$/, '').replace(/-百度网盘$/, '').trim()
    : '';

  const files: BaiduShareMetadata['files'] = [];
  const fileListMatch = html.match(/"file_list"\s*:\s*(\[[\s\S]*?\])\s*[,}]/);
  if (fileListMatch) {
    try {
      const arr = JSON.parse(fileListMatch[1]);
      if (Array.isArray(arr)) {
        for (const f of arr) {
          if (f?.fs_id) {
            files.push({
              fsId: String(f.fs_id),
              name: String(f.server_filename || '百度分享文件'),
              isDir: Number(f.isdir) === 1,
              sizeBytes: Number(f.size || 0),
              path: String(f.path || `/${f.server_filename || ''}`),
            });
          }
        }
      }
    } catch {
      // Fallback to share/list API below
    }
  }

  return {
    surl,
    shareid: shareIdMatch ? shareIdMatch[1] : undefined,
    uk: ukMatch ? ukMatch[1] : undefined,
    bdstoken: bdstokenMatch ? bdstokenMatch[1] : undefined,
    title: title || undefined,
    files,
  };
}

async function fetchBaiduShareMetadata(
  mergedCookie: string,
  surl: string
): Promise<BaiduShareMetadata> {
  // 1. Try JSON share/list endpoint directly first
  const listRes = await fetchBodyWithTimeout(
    `https://pan.baidu.com/share/list?shorturl=${encodeURIComponent(surl)}&root=1&web=1&app_id=${BAIDU_APP_ID}&channel=chunlei&clienttype=0&page=1&num=100`,
    {
      method: 'GET',
      headers: buildBaiduHeaders(mergedCookie, {
        Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
      }),
    }
  );
  const listData = parseJsonSafe(listRes.text);
  let shareid = String(listData?.share_id || listData?.shareid || '');
  let uk = String(listData?.uk || listData?.share_uk || '');
  let bdstoken: string | undefined;
  const rawListTitle = String(listData?.title || '').trim();
  let title = rawListTitle ? rawListTitle.replace(/\\/g, '/').split('/').filter(Boolean).pop() || rawListTitle : '';
  let files: BaiduShareMetadata['files'] = [];

  if (listData?.errno === 0 && Array.isArray(listData?.list)) {
    files = listData.list.map((f: any) => ({
      fsId: String(f.fs_id),
      name: String(f.server_filename || '百度分享文件'),
      isDir: Number(f.isdir) === 1,
      sizeBytes: Number(f.size || 0),
      path: String(f.path || `/${f.server_filename || ''}`),
    }));
  } else if (listData?.errno === -7 || listData?.errno === 105) {
    throw new FriendlyError(mapBaiduError(listData.errno, '百度网盘分享链接已失效'), 400);
  } else if (listData?.errno === -9) {
    throw new FriendlyError(mapBaiduError(-9, '需要提取码或提取码错误'), 400);
  }

  // 2. If shareid/uk/files missing, fetch share HTML page to parse locals metadata
  if (!shareid || !uk || files.length === 0) {
    const pageRes = await fetchBodyWithTimeout(
      `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
      {
        method: 'GET',
        redirect: 'follow',
        headers: buildBaiduHeaders(mergedCookie, {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: `https://pan.baidu.com/share/init?surl=${encodeURIComponent(surl)}`,
        }),
      }
    );

    if (pageRes.status === 404 || pageRes.status === 410) {
      throw new FriendlyError('该百度网盘分享链接不存在或已被取消', 400);
    }

    if (
      (pageRes.finalUrl || '').includes('/share/init') &&
      pageRes.text.includes('请输入提取码') &&
      !mergedCookie.includes('BDCLND=')
    ) {
      throw new FriendlyError('该百度分享链接需要提取码，请在链接后附带 ?pwd=xxxx 或提取码文案', 400);
    }

    const parsed = parseShareMetaFromHtml(pageRes.text, surl);
    if (!shareid && parsed.shareid) shareid = parsed.shareid;
    if (!uk && parsed.uk) uk = parsed.uk;
    if (!bdstoken && parsed.bdstoken) bdstoken = parsed.bdstoken;
    if (!title && parsed.title) title = parsed.title;
    if (files.length === 0 && parsed.files && parsed.files.length > 0) {
      files = parsed.files;
    }

    // 3. If we got shareid + uk from HTML but still need file list, query share/list with shareid & uk
    if (shareid && uk && files.length === 0) {
      const listByIdRes = await fetchBodyWithTimeout(
        `https://pan.baidu.com/share/list?shareid=${encodeURIComponent(shareid)}&uk=${encodeURIComponent(uk)}&root=1&web=1&app_id=${BAIDU_APP_ID}&channel=chunlei&clienttype=0&page=1&num=100`,
        {
          method: 'GET',
          headers: buildBaiduHeaders(mergedCookie, {
            Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
          }),
        }
      );
      const listByIdData = parseJsonSafe(listByIdRes.text);
      if (listByIdData?.errno === 0 && Array.isArray(listByIdData?.list)) {
        files = listByIdData.list.map((f: any) => ({
          fsId: String(f.fs_id),
          name: String(f.server_filename || '百度分享文件'),
          isDir: Number(f.isdir) === 1,
          sizeBytes: Number(f.size || 0),
          path: String(f.path || `/${f.server_filename || ''}`),
        }));
      }
    }
  }

  if (!shareid || !uk) {
    throw new FriendlyError(
      '未能从百度分享页面解析出 shareid/uk（可能提取码无效、链接已失效或触发百度安全验证）',
      400
    );
  }
  if (files.length === 0) {
    throw new FriendlyError('该百度网盘分享链接内没有可转存的文件', 400);
  }

  return {
    surl,
    shareid,
    uk,
    bdstoken,
    title: title || files[0]?.name || '百度分享资源',
    files,
  };
}

export async function listShareFiles(
  cookie: string,
  shareUrl: string,
  passcode = ''
): Promise<{
  title: string;
  shareid: string;
  uk: string;
  files: Array<{ fid: string; name: string; isDir: boolean; sizeBytes: number; path: string }>;
}> {
  const { surl, embeddedPwd } = extractBaiduShareCode(shareUrl);
  if (!surl) {
    throw new FriendlyError('这不是有效的百度网盘分享链接格式', 400);
  }
  const effectivePasscode = (passcode || embeddedPwd || '').trim();
  let mergedCookie = (cookie || '').trim();
  if (effectivePasscode) {
    mergedCookie = await verifySharePasscode(mergedCookie, surl, effectivePasscode);
  }
  const meta = await fetchBaiduShareMetadata(mergedCookie, surl);
  return {
    title: meta.title,
    shareid: meta.shareid,
    uk: meta.uk,
    files: meta.files.map((f) => ({
      fid: f.fsId,
      name: f.name,
      isDir: f.isDir,
      sizeBytes: f.sizeBytes,
      path: f.path,
    })),
  };
}

export async function transferShare(
  cookie: string,
  accountId: string,
  shareUrl: string,
  passcode = '',
  targetDirPath = '/',
  selectedFsIds?: string[]
): Promise<TransferResult> {
  if (!cookie || cookie.trim().length < 10) {
    throw new FriendlyError('百度网盘账号缺少有效 Cookie，请先绑定真实百度账号', 400);
  }

  const { surl, embeddedPwd } = extractBaiduShareCode(shareUrl);
  if (!surl) {
    throw new FriendlyError('这不是有效的百度网盘分享链接格式', 400);
  }

  const effectivePasscode = (passcode || embeddedPwd || '').trim();
  let mergedCookie = cookie.trim();

  // 1. Verify passcode via share/verify to obtain BDCLND cookie
  if (effectivePasscode) {
    mergedCookie = await verifySharePasscode(mergedCookie, surl, effectivePasscode);
  }

  // 2. Fetch share metadata (shareid, uk, fs_id list)
  const meta = await fetchBaiduShareMetadata(mergedCookie, surl);
  const bdstoken = meta.bdstoken || (await getBdstoken(cookie));

  // 3. Ensure target folder exists on Baidu Drive
  const ensured = await ensureFolderPath(cookie, accountId, targetDirPath);

  // Snapshot existing files to cleanly identify newly saved items
  let beforeFiles: DriveFileItem[] = [];
  try {
    beforeFiles = await listFiles(cookie, accountId, ensured.path);
  } catch {
    beforeFiles = [];
  }
  const beforeIdSet = new Set(beforeFiles.map((f) => f.id));

  // 4. Execute share/transfer
  const chosenMetaFiles =
    Array.isArray(selectedFsIds) && selectedFsIds.length > 0
      ? meta.files.filter((f) => selectedFsIds.includes(f.fsId))
      : meta.files;
  if (chosenMetaFiles.length === 0) {
    throw new FriendlyError('没有找到匹配的待转存百度分享文件', 400);
  }
  const fsIdNumericOrStr = chosenMetaFiles.map((f) => {
    const n = Number(f.fsId);
    return Number.isSafeInteger(n) ? n : f.fsId;
  });
  const transferUrl = `https://pan.baidu.com/share/transfer?shareid=${encodeURIComponent(meta.shareid)}&from=${encodeURIComponent(meta.uk)}&ondup=newcopy&async=1&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`;
  const transferBody = new URLSearchParams({
    fsidlist: JSON.stringify(fsIdNumericOrStr),
    path: ensured.path,
  }).toString();

  const transferRes = await fetchBodyWithTimeout(transferUrl, {
    method: 'POST',
    headers: buildBaiduHeaders(mergedCookie, {
      Referer: `https://pan.baidu.com/s/1${encodeURIComponent(surl)}`,
      Origin: 'https://pan.baidu.com',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    }),
    body: transferBody,
  });

  const transferData = parseJsonSafe(transferRes.text);
  if (!transferData || transferData.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(transferData?.errno, '百度网盘转存失败', transferData?.show_msg),
      400
    );
  }

  // If Baidu returned an async task_id, poll share/taskquery until finished
  if (transferData.task_id) {
    const taskId = String(transferData.task_id);
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise((r) => setTimeout(r, 320));
      try {
        const taskRes = await fetchBodyWithTimeout(
          `https://pan.baidu.com/share/taskquery?taskid=${encodeURIComponent(taskId)}&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
          {
            method: 'POST',
            headers: buildBaiduHeaders(cookie, {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            }),
            body: 'filelist=%5B%5D',
          },
          6000
        );
        const taskData = parseJsonSafe(taskRes.text);
        if (taskData?.status === 'success') break;
        if (taskData?.status === 'failed') {
          throw new FriendlyError(
            mapBaiduError(taskData?.errno, '百度网盘云端异步转存任务执行失败', taskData?.show_msg),
            400
          );
        }
      } catch (pollErr) {
        if (pollErr instanceof FriendlyError && pollErr.message.includes('异步转存任务执行失败')) {
          throw pollErr;
        }
        break;
      }
    }
  }

  const extraList: Array<{ from?: string; to?: string; to_fs_id?: string | number }> = Array.isArray(
    transferData?.extra?.list
  )
    ? transferData.extra.list
    : [];
  const toFsIds = extraList
    .map((it) => (it.to_fs_id !== undefined ? String(it.to_fs_id) : ''))
    .filter(Boolean);
  const toPaths = new Set(extraList.map((it) => String(it.to || '')).filter(Boolean));
  const chosenNameSet = new Set(chosenMetaFiles.map((f) => f.name));

  // 5. List updated target directory to isolate newly saved items (with brief retry for eventual consistency)
  let afterFiles: DriveFileItem[] = [];
  let newlySaved: DriveFileItem[] = [];
  for (let listAttempt = 0; listAttempt < 3; listAttempt++) {
    try {
      afterFiles = await listFiles(cookie, accountId, ensured.path);
    } catch {
      afterFiles = [];
    }
    newlySaved = afterFiles.filter(
      (f) => toFsIds.includes(f.id) || toPaths.has(f.path) || !beforeIdSet.has(f.id)
    );
    if (newlySaved.length === 0 && afterFiles.length > 0) {
      newlySaved = afterFiles.filter((f) => chosenNameSet.has(f.name));
    }
    if (newlySaved.length > 0 || extraList.length > 0) break;
    if (listAttempt < 2) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (newlySaved.length === 0 && afterFiles.length === 0 && extraList.length > 0) {
    // Construct from extraList if immediate list query returned empty due to eventual consistency
    newlySaved = extraList.map((it, idx) => {
      const p = String(it.to || `${ensured.path}/${meta.files[idx]?.name || `file_${idx}`}`);
      const name = p.split('/').filter(Boolean).pop() || meta.files[idx]?.name || '已转存文件';
      return {
        id: it.to_fs_id ? String(it.to_fs_id) : meta.files[idx]?.fsId || p,
        accountId,
        parentId: ensured.path,
        name,
        path: p,
        isDir: Boolean(meta.files[idx]?.isDir),
        sizeBytes: Number(meta.files[idx]?.sizeBytes || 0),
        mimeType: meta.files[idx]?.isDir ? 'inode/directory' : 'application/octet-stream',
        updatedAt: new Date().toISOString(),
      };
    });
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
    title: meta.title,
  };
}

function mapExpireDaysToBaiduPeriod(expireDays: number): number {
  if (expireDays === 1) return 1;
  if (expireDays === 7) return 7;
  if (expireDays === 30) return 30;
  return 0; // permanent
}

export async function createShare(
  cookie: string,
  fids: string[],
  title: string,
  passcode = '',
  expireDays = 0
): Promise<CreateShareResult> {
  const cleanedFids = fids.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleanedFids.length === 0) {
    throw new FriendlyError('请先选择至少一个百度网盘文件或文件夹再生成分享', 400);
  }

  const bdstoken = await getBdstoken(cookie);
  const pwd = generateBaiduPasscode(passcode);
  const period = mapExpireDaysToBaiduPeriod(expireDays);
  const parsedFids = cleanedFids.map((id) => {
    const n = Number(id);
    return Number.isSafeInteger(n) ? n : id;
  });

  const body = new URLSearchParams({
    fid_list: JSON.stringify(parsedFids),
    schannel: '4',
    channel_list: '[]',
    period: String(period),
    pwd,
  }).toString();

  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/share/set?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    {
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
    }
  );

  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0 || (!data.link && !data.shorturl)) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, '创建百度网盘新分享链接失败', data?.show_msg),
      400
    );
  }

  const rawLink = String(data.link || data.shorturl);
  const shareUrl = normalizeBaiduShareUrl(rawLink, pwd);

  return {
    shareUrl,
    passcode: pwd,
    title,
    shareId: data.shareid ? String(data.shareid) : undefined,
  };
}

export async function getDownloadUrl(
  cookie: string,
  fsId: string,
  filePath = '',
  signal?: AbortSignal
): Promise<DownloadUrlResult> {
  const numericFsId = Number(fsId);
  const fsIdList = Number.isSafeInteger(numericFsId) ? [numericFsId] : [fsId];
  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/api/filemetas?dlink=1&fsids=${encodeURIComponent(JSON.stringify(fsIdList))}&web=1&app_id=${BAIDU_APP_ID}`,
    { method: 'GET', headers: buildBaiduHeaders(cookie), signal }
  );

  const data = parseJsonSafe(res.text);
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
    throw new FriendlyError(
      mapBaiduError(
        data.errno,
        '获取百度网盘下载直链失败（百度网页端部分文件需要官方客户端 UA/签名授权）',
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

  throw new FriendlyError(
    '百度网盘未返回可用下载直链（受百度网页端 dlink 鉴权边界限制，请确认账号 Cookie 有效且非受限大文件）',
    400
  );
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
  targetDirPath: string,
  fileName: string,
  source: Buffer | { filePath: string; sizeBytes?: number },
  opts: {
    mimeType?: string;
    accountId?: string;
    onProgress?: (info: UploadProgressInfo) => void;
    signal?: AbortSignal;
  } = {}
): Promise<DriveFileItem> {
  const accountId = opts.accountId || '';
  const mimeType = opts.mimeType || 'application/octet-stream';
  const normalizedDir = normalizeBaiduDir(targetDirPath);
  const fullPath = normalizedDir === '/' ? `/${fileName}` : `${normalizedDir}/${fileName}`;

  let totalSize = 0;
  let rawBuffer: Buffer | null = null;
  let filePath = '';

  if (Buffer.isBuffer(source)) {
    rawBuffer = source;
    totalSize = source.length;
  } else {
    filePath = source.filePath;
    totalSize = source.sizeBytes ?? (await fs.promises.stat(filePath)).size;
  }

  let bdstoken = await getBdstoken(cookie, opts.signal);
  const EMPTY_MD5 = 'd41d8cd98f00b204e9800998ecf8427e';
  const blockSize = selectBaiduBlockSize(totalSize);
  const chunksTotal = Math.max(1, Math.ceil(Math.max(1, totalSize) / blockSize));
  const blockMd5List: string[] = [];

  if (totalSize === 0) {
    blockMd5List.push(EMPTY_MD5);
  } else {
    // Compute MD5 per dynamically sized PCS block (4MB / 16MB / 32MB)
    for (let i = 0; i < chunksTotal; i++) {
      const start = i * blockSize;
      const len = Math.min(blockSize, totalSize - start);
      const chunk = rawBuffer
        ? rawBuffer.subarray(start, start + len)
        : await readChunkRange(filePath, start, len);
      blockMd5List.push(crypto.createHash('md5').update(chunk).digest('hex'));
    }
  }

  // 1. Precreate (with 1-time automatic STOKEN self-heal retry on errno -6/110/111)
  const preBody = new URLSearchParams({
    path: fullPath,
    size: String(totalSize),
    isdir: '0',
    autoinit: '1',
    rtype: '3',
    block_list: JSON.stringify(blockMd5List),
  }).toString();

  const sendPrecreate = async (tok: string) =>
    fetchBodyWithTimeout(
      `https://pan.baidu.com/api/precreate?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      {
        method: 'POST',
        headers: buildBaiduHeaders(cookie, {
          Origin: 'https://pan.baidu.com',
          'X-Requested-With': 'XMLHttpRequest',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        }),
        body: preBody,
        signal: opts.signal,
      }
    );

  let preRes = await sendPrecreate(bdstoken);
  let preData = parseJsonSafe(preRes.text);
  if (preData && (preData.errno === -6 || preData.errno === 110 || preData.errno === 111)) {
    const refreshed = await forceRefreshDesktopBaiduWriteSession(cookie, opts.signal);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      preRes = await sendPrecreate(bdstoken);
      preData = parseJsonSafe(preRes.text);
    }
  }
  if (!preData || preData.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(preData?.errno, `百度网盘预上传「${fileName}」失败`, preData?.show_msg),
      400
    );
  }

  const uploadId = String(preData.uploadid || '');
  const uploadedBlockMd5s: string[] = [...blockMd5List];

  // 2. Superfile2 chunk uploads (unless rapid upload return_type === 2 or 0-byte empty file)
  if (preData.return_type !== 2 && totalSize > 0) {
    if (!uploadId) {
      throw new FriendlyError(
        `百度网盘预上传未返回 uploadid（可能受百度 PCS 网页上传风控/签名边界限制）`,
        400
      );
    }

    const blockIndices: number[] =
      Array.isArray(preData.block_list) && preData.block_list.length > 0
        ? preData.block_list.map((n: any) => Number(n))
        : Array.from({ length: chunksTotal }, (_, i) => i);

    let uploadedBytes = 0;
    let doneCount = 0;

    let pcsHost = 'https://c3.pcs.baidu.com';
    try {
      const locRes = await fetchBodyWithTimeout(
        `https://d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload&appid=${BAIDU_APP_ID}&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&upload_version=2.0`,
        { method: 'GET', headers: buildBaiduHeaders(cookie), signal: opts.signal },
        6000
      );
      const locData = parseJsonSafe(locRes.text);
      const httpsServer = Array.isArray(locData?.servers)
        ? locData.servers
            .map((s: any) => String(s?.server || '').trim().replace(/\/+$/, ''))
            .find((s: string) => s.startsWith('https://'))
        : '';
      if (httpsServer) {
        pcsHost = httpsServer;
      }
    } catch {
      // Non-fatal fallback to default c3.pcs.baidu.com
    }

    for (const partSeq of blockIndices) {
      if (opts.signal?.aborted) {
        throw new FriendlyError('百度网盘上传已取消或暂停', 499);
      }
      const start = partSeq * blockSize;
      const len = Math.min(blockSize, totalSize - start);
      const chunk = rawBuffer
        ? rawBuffer.subarray(start, start + len)
        : await readChunkRange(filePath, start, len);
      const chunkTimeoutMs = getChunkUploadTimeoutMs(chunk.length);

      const sendChunk = async (hostBase: string) => {
        const formData = new FormData();
        formData.append('file', new Blob([new Uint8Array(chunk)], { type: mimeType }), fileName);
        const partUrl = `${hostBase}/rest/2.0/pcs/superfile2?method=upload&app_id=${BAIDU_APP_ID}&type=tmpfile&path=${encodeURIComponent(fullPath)}&uploadid=${encodeURIComponent(uploadId)}&partseq=${partSeq}`;
        return fetchBodyWithTimeout(
          partUrl,
          {
            method: 'POST',
            headers: buildBaiduHeaders(cookie),
            body: formData,
            signal: opts.signal,
          },
          chunkTimeoutMs
        );
      };

      let refreshedSessionForPart = false;
      const partMd5 = await withChunkRetry(
        async (attempt) => {
          const hostBase =
            attempt > 0 && pcsHost !== 'https://c3.pcs.baidu.com'
              ? 'https://c3.pcs.baidu.com'
              : pcsHost;
          let partRes = await sendChunk(hostBase);
          let partData = parseJsonSafe(partRes.text);

          // One-time STOKEN self-heal on auth errno -6/110/111
          const errCode = partData?.error_code ?? partData?.errno;
          if (
            (!partRes.ok || !partData?.md5) &&
            !refreshedSessionForPart &&
            !opts.signal?.aborted &&
            (errCode === -6 || errCode === 110 || errCode === 111)
          ) {
            refreshedSessionForPart = true;
            await forceRefreshDesktopBaiduWriteSession(cookie, opts.signal);
            const fallbackHost =
              pcsHost !== 'https://c3.pcs.baidu.com' ? 'https://c3.pcs.baidu.com' : pcsHost;
            partRes = await sendChunk(fallbackHost);
            partData = parseJsonSafe(partRes.text);
          }

          if (!partRes.ok || !partData?.md5) {
            const finalErrCode = partData?.error_code ?? partData?.errno;
            const errStatus = !partRes.ok
              ? isRetryableHttpStatus(partRes.status)
                ? partRes.status
                : partRes.status >= 400 && partRes.status < 500
                ? partRes.status
                : 502
              : finalErrCode !== undefined
              ? 400
              : 502;
            throw new FriendlyError(
              mapBaiduError(
                finalErrCode,
                `上传「${fileName}」分片 #${partSeq + 1} 到百度 PCS 失败 (HTTP ${partRes.status})`,
                partData?.error_msg
              ),
              errStatus
            );
          }
          return String(partData.md5);
        },
        { signal: opts.signal }
      );
      uploadedBlockMd5s[partSeq] = partMd5;
      uploadedBytes = Math.min(totalSize, uploadedBytes + chunk.length);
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

  // 3. Commit create (with 1-time automatic STOKEN self-heal retry on errno -6/110/111)
  const createBody = new URLSearchParams({
    path: fullPath,
    size: String(totalSize),
    isdir: '0',
    rtype: '3',
    uploadid: uploadId,
    block_list: JSON.stringify(uploadedBlockMd5s),
  }).toString();

  const sendCreate = async (tok: string) =>
    fetchBodyWithTimeout(
      `https://pan.baidu.com/api/create?isdir=0&rtype=3&channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(tok)}&clienttype=0`,
      {
        method: 'POST',
        headers: buildBaiduHeaders(cookie, {
          Origin: 'https://pan.baidu.com',
          'X-Requested-With': 'XMLHttpRequest',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        }),
        body: createBody,
        signal: opts.signal,
      }
    );

  let createRes = await sendCreate(bdstoken);
  let createData = parseJsonSafe(createRes.text);
  if (createData && (createData.errno === -6 || createData.errno === 110 || createData.errno === 111)) {
    const refreshed = await forceRefreshDesktopBaiduWriteSession(cookie, opts.signal);
    if (refreshed) {
      bdstoken = refreshed.bdstoken;
      createRes = await sendCreate(bdstoken);
      createData = parseJsonSafe(createRes.text);
    }
  }
  if (!createData || createData.errno !== 0) {
    throw new FriendlyError(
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
    sizeBytes: Number(createData.size || totalSize),
    mimeType,
    updatedAt: new Date().toISOString(),
  };
}

export async function checkShareLink(shareUrl: string): Promise<LinkCheckResult> {
  if (!/pan\.baidu\.com|yun\.baidu\.com/i.test(shareUrl)) {
    return {
      status: 'expired',
      message: '不是有效的百度网盘分享链接',
    };
  }

  try {
    const res = await fetchBodyWithTimeout(
      shareUrl,
      {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      },
      7000
    );

    const html = res.text;

    if (
      res.status === 404 ||
      html.includes('啊哦，你来晚了') ||
      html.includes('分享的文件已经被取消了') ||
      html.includes('此链接分享内容可能因为涉及侵权') ||
      html.includes('链接不存在') ||
      html.includes('已过期') ||
      html.includes('share-error')
    ) {
      return {
        status: 'expired',
        message: '百度网盘分享链接已失效或被原主人取消',
        httpStatus: res.status,
      };
    }

    if (
      res.finalUrl.includes('/share/init') ||
      html.includes('请输入提取码') ||
      html.includes('提取文件')
    ) {
      return {
        status: 'need_code',
        message: '链接有效（需要提取码即可打开）',
        httpStatus: res.status,
      };
    }

    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/_免费高速下载.*$/, '').trim() : undefined;

    if (res.ok) {
      return {
        status: 'valid',
        title: pageTitle,
        message: '百度网盘分享链接有效，可正常打开',
        httpStatus: res.status,
      };
    }

    return {
      status: 'unknown',
      message: `百度网盘返回异常状态 (${res.status})，请稍后重试`,
      httpStatus: res.status,
    };
  } catch (err: any) {
    return {
      status: 'unknown',
      message: err instanceof FriendlyError ? err.message : '检测百度链接时网络异常',
    };
  }
}

export interface BaiduOfficialShareStat {
  shareId: string;
  surl: string;
  shortlink: string;
  views: number;
  saves: number;
  downloads: number;
}

export async function fetchMyShareStats(cookie: string): Promise<Map<string, BaiduOfficialShareStat>> {
  const map = new Map<string, BaiduOfficialShareStat>();
  if (!cookie || cookie.trim().length < 10) return map;

  for (let page = 1; page <= 2; page++) {
    try {
      const res = await fetchBodyWithTimeout(
        `https://pan.baidu.com/share/record?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&clienttype=0&page=${page}&num=100&order=ctime&desc=1`,
        { method: 'GET', headers: buildBaiduHeaders(cookie) },
        8000
      );
      const data = parseJsonSafe(res.text);
      if (!data || data.errno !== 0) break;
      const list: any[] = Array.isArray(data.list) ? data.list : [];
      if (list.length === 0) break;

      for (const item of list) {
        const shareId = String(item.shareId || item.share_id || '').trim();
        const shortlink = String(item.shortlink || item.link || '').trim();
        const surl = extractBaiduShareCode(shortlink).surl || '';
        const stat: BaiduOfficialShareStat = {
          shareId,
          surl,
          shortlink,
          views: Math.max(0, Number(item.vCnt ?? 0) || 0),
          saves: Math.max(0, Number(item.tCnt ?? 0) || 0),
          downloads: Math.max(0, Number(item.dCnt ?? 0) || 0),
        };
        if (surl) map.set(`surl:${surl}`, stat);
        if (shareId) map.set(`id:${shareId}`, stat);
      }

      if (list.length < 100) break;
    } catch {
      break;
    }
  }

  return map;
}

export function lookupBaiduShareStat(
  statsMap: Map<string, BaiduOfficialShareStat>,
  shareUrl: string,
  remoteShareId = ''
): BaiduOfficialShareStat | null {
  if (remoteShareId && statsMap.has(`id:${remoteShareId}`)) {
    return statsMap.get(`id:${remoteShareId}`)!;
  }
  const surl = extractBaiduShareCode(shareUrl).surl;
  if (surl && statsMap.has(`surl:${surl}`)) {
    return statsMap.get(`surl:${surl}`)!;
  }
  return null;
}

export async function cancelShares(cookie: string, shareIds: string[]): Promise<number> {
  const cleaned = shareIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return 0;

  const bdstoken = await getBdstoken(cookie);
  const parsedIds = cleaned.map((id) => {
    const n = Number(id);
    return Number.isSafeInteger(n) ? n : id;
  });

  const body = new URLSearchParams({
    filelist: JSON.stringify(parsedIds),
  }).toString();

  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/share/cancel?channel=chunlei&web=1&app_id=${BAIDU_APP_ID}&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`,
    {
      method: 'POST',
      headers: buildBaiduHeaders(cookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body,
    }
  );
  const data = parseJsonSafe(res.text);
  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      mapBaiduError(data?.errno, '取消百度网盘分享链接失败', data?.show_msg),
      400
    );
  }
  return cleaned.length;
}
