import type { DriveType, ShareStatus } from '@shared/types';
import { checkBaiduShareLink } from './baiduClient';
import { nativeHttpRequest } from './nativeBridge';
import { checkQuarkShareLink } from './quarkClient';
import { detectDriveFromUrl, DRIVE_NAMES } from './utils';

const DEFAULT_UA =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export interface MobileLinkCheckResult {
  status: ShareStatus;
  title?: string;
  message: string;
}

async function checkAlipan(shareUrl: string): Promise<MobileLinkCheckResult> {
  const match = shareUrl.match(/(?:alipan|aliyundrive)\.com\/s\/([A-Za-z0-9_-]+)/i);
  if (!match) return { status: 'expired', message: '不是有效的阿里云盘分享链接' };
  try {
    const res = await nativeHttpRequest({
      url: 'https://api.aliyundrive.com/adrive/v3/share_link/get_share_by_anonymous',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': DEFAULT_UA },
      body: JSON.stringify({ share_id: match[1] }),
      timeoutMs: 8000,
    });
    const data = JSON.parse(res.data || '{}');
    if (res.ok && data?.share_name) {
      return { status: 'valid', title: String(data.share_name), message: '阿里云盘分享链接有效' };
    }
    return { status: 'expired', message: '阿里云盘分享链接已失效或已取消' };
  } catch {
    return { status: 'unknown', message: '检测阿里云盘链接时网络超时' };
  }
}

async function checkUc(shareUrl: string, passcode = ''): Promise<MobileLinkCheckResult> {
  const match = shareUrl.match(/(?:drive|fast)\.uc\.cn\/s\/([A-Za-z0-9_-]+)/i);
  if (!match) return { status: 'expired', message: '不是有效的 UC 网盘分享链接' };
  try {
    const res = await nativeHttpRequest({
      url: 'https://pc-api.uc.cn/1/clouddrive/share/sharepage/token?pr=UCBrowser&fr=pc',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': DEFAULT_UA, Referer: 'https://drive.uc.cn/' },
      body: JSON.stringify({ pwd_id: match[1], passcode }),
      timeoutMs: 8000,
    });
    const data = JSON.parse(res.data || '{}');
    if (data?.code === 0) {
      return { status: 'valid', title: data?.data?.title ? String(data.data.title) : undefined, message: 'UC 网盘分享链接有效' };
    }
    if (data?.code === 41004 || data?.code === 41009) {
      return { status: 'need_code', message: 'UC 网盘链接有效，需要正确提取码' };
    }
    return { status: 'expired', message: 'UC 网盘分享链接已失效或被取消' };
  } catch {
    return { status: 'unknown', message: '检测 UC 网盘链接时网络超时' };
  }
}

async function checkGeneric(shareUrl: string, driveType: DriveType): Promise<MobileLinkCheckResult> {
  const name = DRIVE_NAMES[driveType] || '网盘';
  try {
    const res = await nativeHttpRequest({
      url: shareUrl,
      method: 'GET',
      followRedirects: true,
      headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      timeoutMs: 8000,
    });
    const html = res.data || '';
    const expiredMarkers = ['已失效', '已过期', '已取消', '不存在', '违规', '被删除', '分享不存在'];
    if (res.status === 404 || res.status === 410 || expiredMarkers.some((m) => html.includes(m))) {
      return { status: 'expired', message: `${name}分享链接已失效或已被原主人取消` };
    }
    if (res.ok) return { status: 'valid', message: `${name}分享页面可正常访问` };
    return { status: 'unknown', message: `${name}返回状态 ${res.status}，请手动确认一下` };
  } catch {
    return { status: 'unknown', message: `检测${name}链接超时，请稍后再试` };
  }
}

export async function checkMobileRealShareLink(
  shareUrl: string,
  driveType?: DriveType,
  passcode = ''
): Promise<MobileLinkCheckResult> {
  const detected = driveType || detectDriveFromUrl(shareUrl);
  if (!detected) return { status: 'expired', message: '未能识别这个链接属于哪个网盘' };
  switch (detected) {
    case 'quark':
      return checkQuarkShareLink(shareUrl, passcode);
    case 'baidu':
      return checkBaiduShareLink(shareUrl);
    case 'alipan':
      return checkAlipan(shareUrl);
    case 'uc':
      return checkUc(shareUrl, passcode);
    default:
      return checkGeneric(shareUrl, detected);
  }
}
