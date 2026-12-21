import type { DriveFileItem, ShareStatus } from '@shared/types';
import { nativeHttpRequest } from './nativeBridge';
import { MobileFriendlyError } from './utils';

const DEFAULT_UA =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function buildBaiduHeaders(cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_UA,
    Referer: 'https://pan.baidu.com/disk/main',
    Accept: 'application/json, text/plain, */*',
  };
  if (cookie && cookie.trim()) {
    headers.Cookie = cookie.trim();
  }
  return headers;
}

export async function verifyBaiduAccount(cookie: string): Promise<{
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
      message: '尚未获取到百度网盘登录授权，请点「官方网页一键登录」完成授权',
    };
  }

  try {
    const quotaRes = await nativeHttpRequest({
      url: 'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
      method: 'GET',
      headers: buildBaiduHeaders(cookie),
      timeoutMs: 8000,
    });

    let quotaData: any = null;
    try {
      quotaData = JSON.parse(quotaRes.data);
    } catch {
      quotaData = null;
    }

    if (!quotaData || quotaData.errno !== 0) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '百度网盘登录态已过期或缺少 BDUSS，请重新点击「官方网页一键登录」',
      };
    }

    let nickname = '百度网盘用户';
    try {
      const uinfoRes = await nativeHttpRequest({
        url: 'https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
        method: 'GET',
        headers: buildBaiduHeaders(cookie),
        timeoutMs: 6000,
      });
      const uinfo: any = JSON.parse(uinfoRes.data);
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
  dir = '/'
): Promise<DriveFileItem[]> {
  const targetDir = !dir || dir === 'root' ? '/' : dir;
  const res = await nativeHttpRequest({
    url: `https://pan.baidu.com/api/list?dir=${encodeURIComponent(targetDir)}&order=name&desc=0&showempty=0&web=1&page=1&num=100`,
    method: 'GET',
    headers: buildBaiduHeaders(cookie),
    timeoutMs: 10000,
  });

  let data: any = null;
  try {
    data = JSON.parse(res.data);
  } catch {
    data = null;
  }

  if (!data || data.errno !== 0) {
    throw new MobileFriendlyError(
      data?.errno === -6 ? '百度网盘登录态已过期，请重新授权' : '读取百度网盘目录失败，请确认账号在线',
      400
    );
  }

  const list: any[] = data.list || [];
  return list.map((item) => {
    const isDir = Number(item.isdir) === 1;
    return {
      id: String(item.fs_id || item.path),
      accountId,
      parentId: targetDir,
      name: String(item.server_filename || '未命名文件'),
      path: String(item.path || `${targetDir}/${item.server_filename}`),
      isDir,
      sizeBytes: Number(item.size || 0),
      mimeType: isDir ? 'inode/directory' : 'application/octet-stream',
      updatedAt: item.server_mtime
        ? new Date(Number(item.server_mtime) * 1000).toISOString()
        : new Date().toISOString(),
    };
  });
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
