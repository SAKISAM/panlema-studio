import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  DriveAccount,
  QrLoginStatus,
  QrProvider,
  QrSessionCreateResponse,
  QrSessionStatusResponse,
} from '../../shared/types.js';
import { countRealAccounts, db, genId } from '../db.js';
import { isVipActivated } from './license.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, toDriveAccount } from './pipeline.js';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SESSION_TTL_MS = 180_000; // 3 minutes
const SESSION_RETENTION_MS = 600_000; // keep finished/expired status for 10 min before GC

interface QrSession {
  sessionId: string;
  provider: QrProvider;
  alias: string;
  status: QrLoginStatus;
  message: string;
  qrText: string;
  qrDataUrl: string;
  tip: string;
  createdAtMs: number;
  expiresAtMs: number;
  expiresAt: string;
  cookieJar: Map<string, string>;
  exchanging: boolean;
  account?: DriveAccount;
  // Provider-specific fields
  quarkToken?: string;
  quarkRequestId?: string;
  baiduSign?: string;
  baiduAbortController?: AbortController;
}

const sessions = new Map<string, QrSession>();

// Periodic GC so memory never leaks; .unref() ensures CLI/tests exit cleanly
const gcTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now > session.expiresAtMs + SESSION_RETENTION_MS) {
      cleanupSession(session);
      sessions.delete(id);
    }
  }
}, 60_000);
gcTimer.unref?.();

function cleanupSession(session: QrSession): void {
  if (session.baiduAbortController) {
    try {
      session.baiduAbortController.abort();
    } catch {
      // ignore
    }
    session.baiduAbortController = undefined;
  }
  session.cookieJar.clear();
}

function mergeSetCookies(jar: Map<string, string>, headers: Headers): void {
  const rawList: string[] =
    typeof (headers as any).getSetCookie === 'function'
      ? (headers as any).getSetCookie()
      : [];

  for (const raw of rawList) {
    if (!raw) continue;
    const parts = raw.split(';');
    const first = parts[0]?.trim() || '';
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;

    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();
    if (!name) continue;

    const isCleared =
      value === '' ||
      parts.some((p) => {
        const lower = p.trim().toLowerCase();
        return lower === 'max-age=0' || lower.startsWith('max-age=-');
      });

    if (isCleared) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function serializeCookieJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .filter(([k, v]) => k && v)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchWithJar(
  url: string,
  jar: Map<string, string>,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const mergedHeaders = new Headers(options.headers || {});
  const cookieHeader = serializeCookieJar(jar);
  if (cookieHeader) {
    mergedHeaders.set('Cookie', cookieHeader);
  }

  try {
    const res = await fetch(url, {
      ...options,
      headers: mergedHeaders,
      signal: options.signal ?? controller.signal,
    });
    mergeSetCookies(jar, res.headers);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function followRedirectsWithJar(
  startUrl: string,
  jar: Map<string, string>,
  baseHeaders: Record<string, string>,
  maxHops = 8,
  timeoutMs = 10_000
): Promise<{ status: number; finalUrl: string; text: string }> {
  let currentUrl = startUrl;
  for (let hop = 0; hop < maxHops; hop++) {
    const res = await fetchWithJar(currentUrl, jar, {
      method: 'GET',
      redirect: 'manual',
      headers: baseHeaders,
      timeoutMs,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      res.body?.cancel().catch(() => {});
      if (!location) {
        return { status: res.status, finalUrl: currentUrl, text: '' };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    const text = await res.text().catch(() => '');
    return { status: res.status, finalUrl: currentUrl, text };
  }

  return { status: 302, finalUrl: currentUrl, text: '' };
}

function persistVerifiedRealAccount(params: {
  provider: QrProvider;
  alias: string;
  cookie: string;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  statusMessage: string;
}): DriveAccount {
  if (countRealAccounts() >= 1 && !isVipActivated()) {
    throw new FriendlyError('该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁', 403);
  }
  const id = genId('acc');
  const now = new Date().toISOString();
  const providerLabel = params.provider === 'quark' ? '夸克网盘' : '百度网盘';
  const defaultName = params.nickname
    ? `${providerLabel}·${params.nickname}`
    : `我的${providerLabel}`;
  const accountName = params.alias.trim() || defaultName;

  db.prepare(
    `INSERT INTO accounts (
      id, name, drive_type, mode, cookie, status, status_message,
      nickname, used_bytes, total_bytes, created_at, updated_at
    ) VALUES (?, ?, ?, 'real', ?, 'online', ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    accountName,
    params.provider,
    params.cookie,
    params.statusMessage,
    params.nickname || `${providerLabel}用户`,
    params.usedBytes,
    params.totalBytes,
    now,
    now
  );

  const row = getAccountRow(id)!;
  return toDriveAccount(row);
}

function formatStatusResponse(session: QrSession): QrSessionStatusResponse {
  const remainingSeconds = Math.max(0, Math.ceil((session.expiresAtMs - Date.now()) / 1000));
  return {
    sessionId: session.sessionId,
    provider: session.provider,
    status: session.status,
    message: session.message,
    expiresAt: session.expiresAt,
    remainingSeconds: session.status === 'confirmed' || session.status === 'expired' ? 0 : remainingSeconds,
    ...(session.account ? { account: session.account } : {}),
  };
}

// ── Quark QR Login ───────────────────────────────────────────────────────────

function buildQuarkHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://pan.quark.cn/',
    Origin: 'https://pan.quark.cn',
    Accept: 'application/json, text/plain, */*',
    ...extra,
  };
}

async function createQuarkQrSession(alias: string): Promise<QrSession> {
  const jar = new Map<string, string>();
  const requestId = crypto.randomUUID();
  const tokenUrl = `https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?client_id=532&v=1.2&request_id=${encodeURIComponent(requestId)}`;

  let res: Response;
  try {
    res = await fetchWithJar(tokenUrl, jar, {
      method: 'GET',
      headers: buildQuarkHeaders(),
      timeoutMs: 10_000,
    });
  } catch {
    throw new FriendlyError('暂时连不上夸克扫码登录服务，请检查网络后再试一次', 502);
  }

  const data: any = await res.json().catch(() => null);
  const token = data?.data?.members?.token ? String(data.data.members.token) : '';

  if (!res.ok || data?.status !== 2000000 || !token) {
    throw new FriendlyError('获取夸克登录二维码失败，请稍后刷新重试', 502);
  }

  const qrText =
    `https://su.quark.cn/4_eMHBJ?token=${encodeURIComponent(token)}` +
    '&client_id=532&ssb=weblogin&uc_param_str=' +
    '&uc_biz_str=S%3Acustom%7COPT%3ASAREA%400%7COPT%3AIMMERSIVE%401%7COPT%3ABACK_BTN_STYLE%400';

  const qrDataUrl = await QRCode.toDataURL(qrText, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });

  const now = Date.now();
  const expiresAtMs = now + SESSION_TTL_MS;

  return {
    sessionId: genId('qr'),
    provider: 'quark',
    alias,
    status: 'waiting',
    message: '等待手机夸克 App 扫码...',
    qrText,
    qrDataUrl,
    tip: '打开手机「夸克 App」→ 点右上角扫一扫 → 扫描下方二维码并点击「确认登录」',
    createdAtMs: now,
    expiresAtMs,
    expiresAt: new Date(expiresAtMs).toISOString(),
    cookieJar: jar,
    exchanging: false,
    quarkToken: token,
    quarkRequestId: requestId,
  };
}

async function exchangeQuarkServiceTicket(session: QrSession, serviceTicket: string): Promise<void> {
  const headers = buildQuarkHeaders();

  // Step 1: Exchange service_ticket on pan.quark.cn -> captures __pus, __uid, __kp, __kps, __ktd
  const infoRes = await followRedirectsWithJar(
    `https://pan.quark.cn/account/info?st=${encodeURIComponent(serviceTicket)}&lw=scan`,
    session.cookieJar,
    headers,
    6,
    10_000
  );

  let infoNickname = '';
  try {
    const parsed = JSON.parse(infoRes.text);
    if (parsed?.data?.nickname) {
      infoNickname = String(parsed.data.nickname);
    }
  } catch {
    // non-fatal
  }

  // Step 2: Touch drive-pc.quark.cn config -> captures __puus session cookie
  await fetchWithJar(
    'https://drive-pc.quark.cn/1/clouddrive/config?pr=ucpro&fr=pc&uc_param_str=',
    session.cookieJar,
    { method: 'GET', headers, timeoutMs: 10_000 }
  ).then((r) => r.body?.cancel().catch(() => {}));

  // Step 3: Touch drive-pc.quark.cn member -> captures any final refreshed Set-Cookie
  await fetchWithJar(
    'https://drive-pc.quark.cn/1/clouddrive/member?pr=ucpro&fr=pc&fetch_subscribe=true&__ch=1&fetch_identity=true',
    session.cookieJar,
    { method: 'GET', headers, timeoutMs: 10_000 }
  ).then((r) => r.body?.cancel().catch(() => {}));

  const finalCookie = serializeCookieJar(session.cookieJar);
  const verified = await quarkAdapter.verifyAccount(finalCookie);

  if (!verified.ok) {
    session.status = 'error';
    session.message = verified.message || '手机已确认，但获取夸克网盘凭证失败，请刷新二维码再试一次';
    cleanupSession(session);
    return;
  }

  const account = persistVerifiedRealAccount({
    provider: 'quark',
    alias: session.alias,
    cookie: finalCookie,
    nickname: verified.nickname || infoNickname || '夸克网盘用户',
    usedBytes: verified.usedBytes,
    totalBytes: verified.totalBytes,
    statusMessage: verified.message,
  });

  session.account = account;
  session.status = 'confirmed';
  session.message = `绑定成功！已自动连接夸克网盘（${account.nickname}）`;
  cleanupSession(session);
}

async function pollQuarkSession(session: QrSession): Promise<QrSessionStatusResponse> {
  if (session.status === 'confirmed' || session.status === 'expired' || session.status === 'error') {
    return formatStatusResponse(session);
  }

  if (Date.now() >= session.expiresAtMs) {
    session.status = 'expired';
    session.message = '二维码已过期，请点击下方「刷新二维码」重新获取';
    cleanupSession(session);
    return formatStatusResponse(session);
  }

  if (session.exchanging) {
    session.status = 'scanned';
    session.message = '已在手机确认，正在安全连接你的夸克网盘...';
    return formatStatusResponse(session);
  }

  const pollUrl =
    `https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?client_id=532&v=1.2` +
    `&token=${encodeURIComponent(session.quarkToken || '')}` +
    `&request_id=${encodeURIComponent(crypto.randomUUID())}`;

  let data: any = null;
  try {
    const res = await fetchWithJar(pollUrl, session.cookieJar, {
      method: 'GET',
      headers: buildQuarkHeaders(),
      timeoutMs: 8_000,
    });
    data = await res.json().catch(() => null);
  } catch {
    // Transient network hiccup should not destroy the QR session immediately
    return formatStatusResponse(session);
  }

  const code = Number(data?.status);

  if (code === 50004001) {
    session.status = 'waiting';
    session.message = '等待手机夸克 App 扫码...';
    return formatStatusResponse(session);
  }

  if (code === 50004003 || code === 50004004 || code === 50004005) {
    session.status = 'scanned';
    session.message = '已扫码！请在手机夸克 App 上点击「确认登录」';
    return formatStatusResponse(session);
  }

  if (code === 50004002) {
    session.status = 'expired';
    session.message = '二维码已过期，请点击下方「刷新二维码」重新获取';
    cleanupSession(session);
    return formatStatusResponse(session);
  }

  if (code === 2000000 && data?.data?.members?.service_ticket) {
    const serviceTicket = String(data.data.members.service_ticket);
    session.exchanging = true;
    try {
      await exchangeQuarkServiceTicket(session, serviceTicket);
    } catch {
      session.status = 'error';
      session.message = '换取夸克登录凭证时网络异常，请刷新二维码重试';
      cleanupSession(session);
    } finally {
      session.exchanging = false;
    }
    return formatStatusResponse(session);
  }

  session.status = 'error';
  session.message = '夸克扫码状态异常，请点击「刷新二维码」重新扫码';
  cleanupSession(session);
  return formatStatusResponse(session);
}

// ── Baidu QR Login ───────────────────────────────────────────────────────────

function buildBaiduHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://pan.baidu.com/',
    Accept: 'application/json, text/plain, */*',
    ...extra,
  };
}

async function exchangeBaiduLoginToken(session: QrSession, bdussToken: string): Promise<void> {
  const headers = buildBaiduHeaders();
  const nowMs = Date.now();
  const loginUrl =
    `https://passport.baidu.com/v3/login/main/qrbdusslogin?v=${nowMs}` +
    `&bduss=${encodeURIComponent(bdussToken)}` +
    `&u=${encodeURIComponent('https://pan.baidu.com/disk/main')}` +
    `&loginVersion=v4&qrcode=1&tpl=netdisk&apiver=v3&tt=${nowMs}&alg=v1&time=${Math.floor(nowMs / 1000)}`;

  // Step 1: Exchange QR v token for BDUSS / PTOKEN / STOKEN cookies
  const loginRes = await fetchWithJar(loginUrl, session.cookieJar, {
    method: 'GET',
    headers,
    timeoutMs: 10_000,
  });
  await loginRes.text().catch(() => '');

  // Step 2: Visit pan.baidu.com/disk/main following SSO redirects so pan.baidu.com issues its STOKEN
  await followRedirectsWithJar(
    'https://pan.baidu.com/disk/main',
    session.cookieJar,
    {
      ...headers,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    8,
    10_000
  );

  const finalCookie = serializeCookieJar(session.cookieJar);
  const verified = await baiduAdapter.verifyAccount(finalCookie);

  if (!verified.ok) {
    session.status = 'error';
    session.message =
      verified.message || '手机已确认，但未能拿到百度网盘完整登录态，请重试或切换到「手动粘贴 Cookie」';
    cleanupSession(session);
    return;
  }

  const account = persistVerifiedRealAccount({
    provider: 'baidu',
    alias: session.alias,
    cookie: finalCookie,
    nickname: verified.nickname || '百度网盘用户',
    usedBytes: verified.usedBytes,
    totalBytes: verified.totalBytes,
    statusMessage: verified.message,
  });

  session.account = account;
  session.status = 'confirmed';
  session.message = `绑定成功！已自动连接百度网盘（${account.nickname}）`;
  cleanupSession(session);
}

function startBaiduUnicastLoop(session: QrSession): void {
  const abortController = new AbortController();
  session.baiduAbortController = abortController;

  void (async () => {
    while (
      !abortController.signal.aborted &&
      (session.status === 'waiting' || session.status === 'scanned')
    ) {
      if (Date.now() >= session.expiresAtMs) {
        session.status = 'expired';
        session.message = '二维码已过期，请点击下方「刷新二维码」重新获取';
        cleanupSession(session);
        return;
      }

      const pollUrl =
        `https://passport.baidu.com/channel/unicast?channel_id=${encodeURIComponent(session.baiduSign || '')}` +
        `&tpl=netdisk&apiver=v3&tt=${Date.now()}`;

      try {
        const res = await fetchWithJar(pollUrl, session.cookieJar, {
          method: 'GET',
          headers: buildBaiduHeaders(),
          signal: abortController.signal,
          timeoutMs: 30_000,
        });

        const text = await res.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          // Strip optional JSONP wrapper if ever returned
          const stripped = text.trim().replace(/^[^(]*\(/, '').replace(/\);?$/, '');
          try {
            data = JSON.parse(stripped);
          } catch {
            data = null;
          }
        }

        if (!data) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }

        if (data.errno === 1) {
          // Normal long-poll timeout: still waiting
          continue;
        }

        if (data.errno === 2 || data.errno === -1) {
          session.status = 'expired';
          session.message = '二维码已过期，请点击下方「刷新二维码」重新获取';
          cleanupSession(session);
          return;
        }

        if (data.errno === 0 && data.channel_v) {
          let channelV: any = null;
          try {
            channelV =
              typeof data.channel_v === 'string'
                ? JSON.parse(data.channel_v)
                : data.channel_v;
          } catch {
            channelV = null;
          }

          if (channelV?.status === 1) {
            session.status = 'scanned';
            session.message = '已扫码！请在手机百度网盘 / 百度 App 上点击「确认登录」';
            continue;
          }

          if (channelV?.status === 2) {
            session.status = 'error';
            session.message = '已在手机取消登录，点击「刷新二维码」可重新扫码';
            cleanupSession(session);
            return;
          }

          if (channelV?.status === 0 && channelV?.v) {
            session.exchanging = true;
            session.status = 'scanned';
            session.message = '已在手机确认，正在安全连接你的百度网盘...';
            try {
              await exchangeBaiduLoginToken(session, String(channelV.v));
            } catch {
              session.status = 'error';
              session.message = '换取百度网盘登录凭证失败，请刷新二维码重试或改用手动粘贴 Cookie';
              cleanupSession(session);
            } finally {
              session.exchanging = false;
            }
            return;
          }
        }
      } catch (err: any) {
        if (abortController.signal.aborted || err?.name === 'AbortError') {
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  })();
}

async function createBaiduQrSession(alias: string): Promise<QrSession> {
  const jar = new Map<string, string>();
  const gid = crypto.randomUUID().toUpperCase();
  const qrApiUrl =
    `https://passport.baidu.com/v2/api/getqrcode?lp=pc&qrloginfrom=pc` +
    `&gid=${encodeURIComponent(gid)}&apiver=v3&tt=${Date.now()}&tpl=netdisk`;

  let res: Response;
  try {
    res = await fetchWithJar(qrApiUrl, jar, {
      method: 'GET',
      headers: buildBaiduHeaders(),
      timeoutMs: 10_000,
    });
  } catch {
    throw new FriendlyError('暂时连不上百度扫码登录服务，请检查网络或切换手动粘贴 Cookie', 502);
  }

  const data: any = await res.json().catch(() => null);
  const sign = data?.sign ? String(data.sign) : '';
  const rawImgUrl = data?.imgurl ? String(data.imgurl) : '';

  if (!res.ok || data?.errno !== 0 || !sign || !rawImgUrl) {
    throw new FriendlyError('获取百度网盘二维码失败，请稍后重试或改用手动粘贴 Cookie', 502);
  }

  const qrImgUrl = rawImgUrl.startsWith('http') ? rawImgUrl : `https://${rawImgUrl}`;
  let qrDataUrl = '';

  try {
    const imgRes = await fetchWithJar(qrImgUrl, jar, {
      method: 'GET',
      headers: buildBaiduHeaders({ Accept: 'image/png,image/*,*/*' }),
      timeoutMs: 8_000,
    });
    const contentType = imgRes.headers.get('content-type') || 'image/png';
    if (imgRes.ok && contentType.includes('image')) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length > 100) {
        qrDataUrl = `data:${contentType.split(';')[0]};base64,${buf.toString('base64')}`;
      }
    }
  } catch {
    // Fallback below
  }

  const serverSec = Number(data?.time) > 0 ? Number(data.time) : Math.floor(Date.now() / 1000);
  const fallbackQrUrl =
    `https://wappass.baidu.com/wp/?qrlogin&t=${serverSec}` +
    `&error=0&sign=${encodeURIComponent(sign)}&cmd=login&lp=pc&tpl=netdisk&adapter=3&qrloginfrom=pc`;

  if (!qrDataUrl) {
    qrDataUrl = await QRCode.toDataURL(fallbackQrUrl, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  }

  const now = Date.now();
  const expiresAtMs = now + SESSION_TTL_MS;

  const session: QrSession = {
    sessionId: genId('qr'),
    provider: 'baidu',
    alias,
    status: 'waiting',
    message: '等待手机百度网盘 / 百度 App 扫码...',
    qrText: qrImgUrl,
    qrDataUrl,
    tip: '打开手机「百度网盘 App」或「百度 App」→ 点扫一扫 → 扫描下方二维码并点击「确认登录」',
    createdAtMs: now,
    expiresAtMs,
    expiresAt: new Date(expiresAtMs).toISOString(),
    cookieJar: jar,
    exchanging: false,
    baiduSign: sign,
  };

  startBaiduUnicastLoop(session);
  return session;
}

// ── Public Service API ───────────────────────────────────────────────────────

export async function createQrLoginSession(
  provider: QrProvider,
  alias = ''
): Promise<QrSessionCreateResponse> {
  if (provider !== 'quark' && provider !== 'baidu') {
    throw new FriendlyError('当前仅支持夸克网盘和百度网盘扫码登录，其他网盘请使用手动粘贴 Cookie', 400);
  }

  const session =
    provider === 'quark'
      ? await createQuarkQrSession(alias)
      : await createBaiduQrSession(alias);

  sessions.set(session.sessionId, session);

  return {
    sessionId: session.sessionId,
    provider: session.provider,
    qrText: session.qrText,
    qrDataUrl: session.qrDataUrl,
    expiresAt: session.expiresAt,
    tip: session.tip,
  };
}

export async function getQrLoginStatus(
  sessionId: string,
  alias?: string
): Promise<QrSessionStatusResponse> {
  const session = sessions.get(sessionId);
  if (!session) {
    throw new FriendlyError('这个二维码会话不存在或已失效，请点「刷新二维码」重新生成', 404);
  }

  if (alias && alias.trim() && session.status !== 'confirmed') {
    session.alias = alias.trim();
  }

  if (session.provider === 'quark') {
    return pollQuarkSession(session);
  }

  // Baidu status is updated in real time by background unicast long-poll loop
  if (
    (session.status === 'waiting' || session.status === 'scanned') &&
    Date.now() >= session.expiresAtMs
  ) {
    session.status = 'expired';
    session.message = '二维码已过期，请点击下方「刷新二维码」重新获取';
    cleanupSession(session);
  }

  return formatStatusResponse(session);
}

export function cancelQrLoginSession(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  if (session.status === 'waiting' || session.status === 'scanned') {
    session.status = 'expired';
    session.message = '已取消扫码';
  }
  cleanupSession(session);
}
