import QRCode from 'qrcode';
import type {
  DriveAccount,
  QrLoginStatus,
  QrProvider,
  QrSessionCreateResponse,
  QrSessionStatusResponse,
} from '@shared/types';
import { verifyBaiduAccount } from './baiduClient';
import { assertMobileVip } from './licenseService';
import { nativeHttpRequest } from './nativeBridge';
import { verifyQuarkAccount } from './quarkClient';
import {
  countRealMobileAccounts,
  getMobileStore,
  persistMobileStore,
  toPublicDriveAccount,
  type StoredAccountRecord,
} from './storage';
import { genId, MobileFriendlyError } from './utils';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface MobileQrSession {
  sessionId: string;
  provider: QrProvider;
  alias: string;
  status: QrLoginStatus;
  message: string;
  qrText: string;
  qrDataUrl: string;
  tip: string;
  expiresAtMs: number;
  expiresAt: string;
  cookieJar: Map<string, string>;
  quarkToken?: string;
  baiduSign?: string;
  baiduGid?: string;
  account?: DriveAccount;
}

const sessions = new Map<string, MobileQrSession>();

function mergeSetCookies(jar: Map<string, string>, setCookies: string[] | undefined): void {
  if (!Array.isArray(setCookies)) return;
  for (const raw of setCookies) {
    const parts = raw.split(';');
    const first = parts[0]?.trim() || '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const k = first.slice(0, eq).trim();
    const v = first.slice(eq + 1).trim();
    if (!k) continue;
    const cleared = v === '' || parts.some((p) => p.trim().toLowerCase().startsWith('max-age=0'));
    if (cleared) jar.delete(k);
    else jar.set(k, v);
  }
}

function serializeJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .filter(([k, v]) => k && v)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function followNativeRedirectsWithJar(
  startUrl: string,
  jar: Map<string, string>,
  headers: Record<string, string>,
  maxHops = 8
): Promise<{ status: number; data: string; finalUrl: string }> {
  let currentUrl = startUrl;
  let lastRes = { status: 0, data: '', finalUrl: startUrl };

  for (let hop = 0; hop < maxHops; hop++) {
    const cookieHeader = serializeJar(jar);
    const res = await nativeHttpRequest({
      url: currentUrl,
      method: 'GET',
      followRedirects: false,
      timeoutMs: 12000,
      headers: {
        ...headers,
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
    });
    mergeSetCookies(jar, res.setCookies);
    lastRes = { status: res.status, data: res.data || '', finalUrl: res.finalUrl || currentUrl };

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

  return lastRes;
}

function randomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function persistVerifiedMobileAccount(params: {
  provider: QrProvider;
  alias: string;
  cookie: string;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  statusMessage: string;
}): DriveAccount {
  const store = getMobileStore();
  const now = new Date().toISOString();
  const label = params.provider === 'quark' ? '夸克网盘' : '百度网盘';
  const resolvedNick = params.nickname || `${label}用户`;

  const existing = store.accounts.find(
    (a) =>
      a.mode === 'real' &&
      a.driveType === params.provider &&
      ((params.nickname && a.nickname === params.nickname) ||
        (countRealMobileAccounts() === 1 && a.status === 'expired'))
  );
  if (existing) {
    if (params.alias.trim()) existing.name = params.alias.trim();
    existing.cookie = params.cookie;
    existing.status = 'online';
    existing.statusMessage = params.statusMessage;
    existing.nickname = resolvedNick;
    existing.usedBytes = params.usedBytes;
    existing.totalBytes = params.totalBytes;
    existing.hasCookie = true;
    existing.updatedAt = now;
    if (store.settings.hideDemoDataPreference !== 'show') {
      store.settings.hideDemoData = true;
    }
    store.settings.lastTargetAccountId = existing.id;
    persistMobileStore();
    return toPublicDriveAccount(existing);
  }

  if (countRealMobileAccounts() >= 1) {
    assertMobileVip('多网盘不限账号');
  }
  const rec: StoredAccountRecord = {
    id: genId('acc'),
    name: params.alias.trim() || (params.nickname ? `${label}·${params.nickname}` : `我的${label}`),
    driveType: params.provider,
    mode: 'real',
    cookie: params.cookie,
    status: 'online',
    statusMessage: params.statusMessage,
    nickname: resolvedNick,
    usedBytes: params.usedBytes,
    totalBytes: params.totalBytes,
    hasCookie: true,
    createdAt: now,
    updatedAt: now,
  };
  store.accounts.push(rec);
  if (store.settings.hideDemoDataPreference !== 'show') {
    store.settings.hideDemoData = true;
  }
  store.settings.lastTargetAccountId = rec.id;
  persistMobileStore();
  return toPublicDriveAccount(rec);
}

function formatStatus(s: MobileQrSession): QrSessionStatusResponse {
  const remainingSeconds =
    s.status === 'confirmed' || s.status === 'expired'
      ? 0
      : Math.max(0, Math.ceil((s.expiresAtMs - Date.now()) / 1000));
  return {
    sessionId: s.sessionId,
    provider: s.provider,
    status: s.status,
    message: s.message,
    expiresAt: s.expiresAt,
    remainingSeconds,
    ...(s.account ? { account: s.account } : {}),
  };
}

export async function createMobileQrSession(
  provider: QrProvider,
  alias = ''
): Promise<QrSessionCreateResponse> {
  const hasActiveReal = getMobileStore().accounts.some((a) => a.mode === 'real' && a.status === 'online');
  if (countRealMobileAccounts() >= 1 && hasActiveReal) {
    assertMobileVip('多网盘不限账号');
  }

  const jar = new Map<string, string>();
  const now = Date.now();
  const expiresAtMs = now + 180_000;

  if (provider === 'quark') {
    const requestId = randomUuid();
    const res = await nativeHttpRequest({
      url: `https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?client_id=532&v=1.2&request_id=${encodeURIComponent(requestId)}`,
      method: 'GET',
      headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.quark.cn/' },
    });
    mergeSetCookies(jar, res.setCookies);
    const data = JSON.parse(res.data || '{}');
    const token = String(data?.data?.members?.token || '');
    if (!token) throw new MobileFriendlyError('获取夸克登录二维码失败，建议使用「官方网页一键登录」', 502);

    const qrText =
      `https://su.quark.cn/4_eMHBJ?token=${encodeURIComponent(token)}` +
      '&client_id=532&ssb=weblogin&uc_param_str=' +
      '&uc_biz_str=S%3Acustom%7COPT%3ASAREA%400%7COPT%3AIMMERSIVE%401%7COPT%3ABACK_BTN_STYLE%400';
    const qrDataUrl = await QRCode.toDataURL(qrText, { width: 260, margin: 2 });
    const session: MobileQrSession = {
      sessionId: genId('qr'),
      provider: 'quark',
      alias,
      status: 'waiting',
      message: '等待另一台手机夸克 App 扫码...',
      qrText,
      qrDataUrl,
      tip: '单台手机建议切到「官方网页一键登录」直接登；双机可用夸克 App 扫此码',
      expiresAtMs,
      expiresAt: new Date(expiresAtMs).toISOString(),
      cookieJar: jar,
      quarkToken: token,
    };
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

  // Baidu QR session
  const gid = randomUuid().toUpperCase();
  const res = await nativeHttpRequest({
    url: `https://passport.baidu.com/v2/api/getqrcode?lp=pc&qrloginfrom=pc&gid=${encodeURIComponent(gid)}&apiver=v3&tt=${Date.now()}&tpl=netdisk`,
    method: 'GET',
    headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.baidu.com/' },
  });
  mergeSetCookies(jar, res.setCookies);
  const data = JSON.parse(res.data || '{}');
  const sign = String(data?.sign || '');
  if (!sign) throw new MobileFriendlyError('获取百度登录二维码失败，建议使用「官方网页一键登录」', 502);

  const serverSec = Number(data?.time) > 0 ? Number(data.time) : Math.floor(Date.now() / 1000);
  const fallbackQrUrl =
    `https://wappass.baidu.com/wp/?qrlogin&t=${serverSec}` +
    `&error=0&sign=${encodeURIComponent(sign)}&cmd=login&lp=pc&tpl=netdisk&adapter=3&qrloginfrom=pc`;

  let qrDataUrl = '';
  const rawImgUrl = String(data?.imgurl || '').trim();
  if (rawImgUrl) {
    const qrImgUrl = rawImgUrl.startsWith('http') ? rawImgUrl : `https://${rawImgUrl}`;
    try {
      const imgRes = await nativeHttpRequest({
        url: qrImgUrl,
        method: 'GET',
        responseType: 'base64',
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: 'https://pan.baidu.com/',
          Accept: 'image/png,image/*,*/*',
          ...(serializeJar(jar) ? { Cookie: serializeJar(jar) } : {}),
        },
        timeoutMs: 8000,
      });
      mergeSetCookies(jar, imgRes.setCookies);
      const ct = String(imgRes.headers?.['content-type'] || 'image/png').split(';')[0].trim() || 'image/png';
      if (imgRes.ok && imgRes.data && imgRes.data.length > 120) {
        qrDataUrl = `data:${ct};base64,${imgRes.data}`;
      }
    } catch {
      // Fallback to local QR rendering below
    }
  }
  if (!qrDataUrl) {
    qrDataUrl = await QRCode.toDataURL(fallbackQrUrl, { width: 260, margin: 2 });
  }

  const session: MobileQrSession = {
    sessionId: genId('qr'),
    provider: 'baidu',
    alias,
    status: 'waiting',
    message: '等待手机百度网盘 / 百度 App 扫码...',
    qrText: fallbackQrUrl,
    qrDataUrl,
    tip: '单台手机建议用「一键拉起百度授权」直登；也可存码后用百度网盘 / 百度 App 扫一扫',
    expiresAtMs,
    expiresAt: new Date(expiresAtMs).toISOString(),
    cookieJar: jar,
    baiduSign: sign,
    baiduGid: gid,
  };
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

export async function getMobileQrStatus(
  sessionId: string,
  alias?: string
): Promise<QrSessionStatusResponse> {
  const session = sessions.get(sessionId);
  if (!session) throw new MobileFriendlyError('二维码会话已失效，请刷新二维码重试', 404);
  if (alias?.trim() && session.status !== 'confirmed') session.alias = alias.trim();
  if (session.status === 'confirmed' || session.status === 'expired' || session.status === 'error') {
    return formatStatus(session);
  }
  if (Date.now() >= session.expiresAtMs) {
    session.status = 'expired';
    session.message = '二维码已过期，请点击刷新';
    return formatStatus(session);
  }

  if (session.provider === 'quark') {
    const res = await nativeHttpRequest({
      url: `https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?client_id=532&v=1.2&token=${encodeURIComponent(session.quarkToken || '')}&request_id=${encodeURIComponent(randomUuid())}`,
      method: 'GET',
      headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.quark.cn/', Cookie: serializeJar(session.cookieJar) },
    });
    mergeSetCookies(session.cookieJar, res.setCookies);
    const data = JSON.parse(res.data || '{}');
    const code = Number(data?.status);
    if (code === 50004003 || code === 50004004 || code === 50004005) {
      session.status = 'scanned';
      session.message = '已扫码！请在夸克 App 上点击「确认登录」';
    } else if (code === 50004002) {
      session.status = 'expired';
      session.message = '二维码已过期，请刷新重试';
    } else if (code === 2000000 && data?.data?.members?.service_ticket) {
      const st = String(data.data.members.service_ticket);
      await followNativeRedirectsWithJar(
        `https://pan.quark.cn/account/info?st=${encodeURIComponent(st)}&lw=scan`,
        session.cookieJar,
        { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.quark.cn/' },
        6
      );
      const r2 = await nativeHttpRequest({
        url: 'https://drive-pc.quark.cn/1/clouddrive/config?pr=ucpro&fr=pc&uc_param_str=',
        method: 'GET',
        headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.quark.cn/', Cookie: serializeJar(session.cookieJar) },
      });
      mergeSetCookies(session.cookieJar, r2.setCookies);
      const r3 = await nativeHttpRequest({
        url: 'https://drive-pc.quark.cn/1/clouddrive/member?pr=ucpro&fr=pc&fetch_subscribe=true&__ch=1&fetch_identity=true',
        method: 'GET',
        headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.quark.cn/', Cookie: serializeJar(session.cookieJar) },
      });
      mergeSetCookies(session.cookieJar, r3.setCookies);

      const finalCookie = serializeJar(session.cookieJar);
      const verified = await verifyQuarkAccount(finalCookie);
      if (verified.ok) {
        session.account = persistVerifiedMobileAccount({
          provider: 'quark',
          alias: session.alias,
          cookie: finalCookie,
          nickname: verified.nickname,
          usedBytes: verified.usedBytes,
          totalBytes: verified.totalBytes,
          statusMessage: verified.message,
        });
        session.status = 'confirmed';
        session.message = `绑定成功！已自动连接夸克网盘（${verified.nickname}）`;
      } else {
        session.status = 'error';
        session.message = verified.message;
      }
    }
    return formatStatus(session);
  }

  // Baidu poll once
  const gidParam = session.baiduGid ? `&gid=${encodeURIComponent(session.baiduGid)}&_sdkFrom=1` : '';
  const pollRes = await nativeHttpRequest({
    url: `https://passport.baidu.com/channel/unicast?channel_id=${encodeURIComponent(session.baiduSign || '')}${gidParam}&tpl=netdisk&apiver=v3&tt=${Date.now()}`,
    method: 'GET',
    headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.baidu.com/', Cookie: serializeJar(session.cookieJar) },
    timeoutMs: 12000,
  }).catch(() => null);

  if (pollRes?.data) {
    mergeSetCookies(session.cookieJar, pollRes.setCookies);
    try {
      const raw = pollRes.data.trim().replace(/^[^(]*\(/, '').replace(/\);?$/, '');
      const data = JSON.parse(raw);
      if (data.errno === 0 && data.channel_v) {
        const cv = typeof data.channel_v === 'string' ? JSON.parse(data.channel_v) : data.channel_v;
        if (cv?.status === 1) {
          session.status = 'scanned';
          session.message = '已扫码！请在百度网盘 / 百度 App 点击确认';
        } else if (cv?.status === 0 && cv?.v) {
          const nowMs = Date.now();
          await followNativeRedirectsWithJar(
            `https://passport.baidu.com/v3/login/main/qrbdusslogin?v=${nowMs}&bduss=${encodeURIComponent(cv.v)}&u=${encodeURIComponent('https://pan.baidu.com/disk/main')}&loginVersion=v4&qrcode=1&tpl=netdisk&apiver=v3&tt=${nowMs}&alg=v1&time=${Math.floor(nowMs / 1000)}`,
            session.cookieJar,
            { 'User-Agent': DEFAULT_UA, Referer: 'https://pan.baidu.com/' },
            6
          );
          await followNativeRedirectsWithJar(
            'https://pan.baidu.com/disk/main',
            session.cookieJar,
            {
              'User-Agent': DEFAULT_UA,
              Referer: 'https://pan.baidu.com/',
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
            8
          );
          const finalCookie = serializeJar(session.cookieJar);
          const verified = await verifyBaiduAccount(finalCookie);
          if (verified.ok) {
            session.account = persistVerifiedMobileAccount({
              provider: 'baidu',
              alias: session.alias,
              cookie: finalCookie,
              nickname: verified.nickname,
              usedBytes: verified.usedBytes,
              totalBytes: verified.totalBytes,
              statusMessage: verified.message,
            });
            session.status = 'confirmed';
            session.message = `绑定成功！已自动连接百度网盘（${verified.nickname}）`;
          } else {
            session.status = 'error';
            session.message = verified.message;
          }
        }
      }
    } catch {
      // keep waiting
    }
  }
  return formatStatus(session);
}

export function cancelMobileQrSession(sessionId: string): void {
  sessions.delete(sessionId);
}
