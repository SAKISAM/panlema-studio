import type { DriveType } from '../../shared/types.js';
import { detectDriveFromUrl, DRIVE_NAMES } from '../utils/linkParser.js';
import * as quarkAdapter from './quark.js';
import * as baiduAdapter from './baidu.js';
import * as ucAdapter from './uc.js';
import type { LinkCheckResult } from './types.js';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchTextSafe(
  url: string,
  init: RequestInit = {},
  timeoutMs = 6000
): Promise<{ ok: boolean; status: number; text: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Request timeout'));
    }, timeoutMs);
  });

  try {
    const res = await Promise.race([
      fetch(url, { ...init, signal: controller.signal }),
      timeoutPromise,
    ]);
    if (res.status === 404 || res.status === 410) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, text: '' };
    }
    const text = await Promise.race([res.text(), timeoutPromise]);
    return { ok: res.ok, status: res.status, text };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkAlipan(shareUrl: string): Promise<LinkCheckResult> {
  const match = shareUrl.match(/(?:alipan|aliyundrive)\.com\/s\/([A-Za-z0-9_-]+)/i);
  if (!match) {
    return { status: 'expired', message: '不是有效的阿里云盘分享链接' };
  }
  const shareId = match[1];
  try {
    const res = await fetchTextSafe(
      'https://api.aliyundrive.com/adrive/v3/share_link/get_share_by_anonymous',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': DEFAULT_UA },
        body: JSON.stringify({ share_id: shareId }),
      }
    );
    let data: any = null;
    try {
      data = JSON.parse(res.text);
    } catch {
      data = null;
    }
    if (res.ok && data?.share_name) {
      return {
        status: 'valid',
        title: String(data.share_name),
        message: '阿里云盘分享链接有效',
        httpStatus: res.status,
      };
    }
    if (data?.code === 'ShareLink.Cancelled' || data?.code === 'ShareLink.Expired' || res.status === 404) {
      return {
        status: 'expired',
        message: '阿里云盘分享链接已失效或已取消',
        httpStatus: res.status,
      };
    }
    return {
      status: 'expired',
      message: '阿里云盘分享链接已失效或无法访问',
      httpStatus: res.status,
    };
  } catch {
    return { status: 'unknown', message: '检测阿里云盘链接时网络超时' };
  }
}

async function checkUc(shareUrl: string, passcode = ''): Promise<LinkCheckResult> {
  const match = shareUrl.match(/(?:drive|fast)\.uc\.cn\/s\/([A-Za-z0-9_-]+)/i);
  if (!match) {
    return { status: 'expired', message: '不是有效的 UC 网盘分享链接' };
  }
  try {
    const res = await fetchTextSafe('https://pc-api.uc.cn/1/clouddrive/share/sharepage/token?pr=UCBrowser&fr=pc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': DEFAULT_UA,
        Referer: 'https://drive.uc.cn/',
      },
      body: JSON.stringify({ pwd_id: match[1], passcode }),
    });
    let data: any = null;
    try {
      data = JSON.parse(res.text);
    } catch {
      data = null;
    }
    if (data?.code === 0) {
      return {
        status: 'valid',
        title: data?.data?.title ? String(data.data.title) : undefined,
        message: 'UC 网盘分享链接有效',
        httpStatus: res.status,
      };
    }
    if (data?.code === 41004 || data?.code === 41009) {
      return { status: 'need_code', message: 'UC 网盘链接有效，需要正确提取码', httpStatus: res.status };
    }
    return { status: 'expired', message: 'UC 网盘分享链接已失效或被取消', httpStatus: res.status };
  } catch {
    return { status: 'unknown', message: '检测 UC 网盘链接时网络超时' };
  }
}

async function checkGenericHttp(shareUrl: string, driveType: DriveType): Promise<LinkCheckResult> {
  const name = DRIVE_NAMES[driveType] || '网盘';
  try {
    const res = await fetchTextSafe(shareUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
    });
    const html = res.text;
    const expiredMarkers = ['已失效', '已过期', '已取消', '不存在', '违规', '被删除', '分享不存在'];
    if (res.status === 404 || res.status === 410 || expiredMarkers.some((m) => html.includes(m))) {
      return {
        status: 'expired',
        message: `${name}分享链接已失效或已被原主人取消`,
        httpStatus: res.status,
      };
    }
    if (res.ok) {
      return {
        status: 'valid',
        message: `${name}分享页面可正常访问`,
        httpStatus: res.status,
      };
    }
    return {
      status: 'unknown',
      message: `${name}返回状态 ${res.status}，请手动确认一下`,
      httpStatus: res.status,
    };
  } catch {
    return {
      status: 'unknown',
      message: `检测${name}链接超时，请稍后再试`,
    };
  }
}

export async function checkRealShareLink(
  shareUrl: string,
  driveType?: DriveType,
  passcode = ''
): Promise<LinkCheckResult> {
  const detected = driveType || detectDriveFromUrl(shareUrl);
  if (!detected) {
    return {
      status: 'expired',
      message: '未能识别这个链接属于哪个网盘',
    };
  }

  switch (detected) {
    case 'quark':
      return quarkAdapter.checkShareLink(shareUrl, passcode);
    case 'baidu':
      return baiduAdapter.checkShareLink(shareUrl);
    case 'alipan':
      return checkAlipan(shareUrl);
    case 'uc':
      return ucAdapter.checkShareLink(shareUrl, passcode);
    case 'xunlei':
    case 'cloud189':
    case 'cmcc':
    case 'pan115':
    case 'guangya':
    case 'other':
      return checkGenericHttp(shareUrl, detected);
  }
}
