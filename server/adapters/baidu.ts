import type { DriveFileItem } from '../../shared/types.js';
import { FriendlyError, type LinkCheckResult, type VerifyAccountResult } from './types.js';

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

async function fetchBodyWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 6000
): Promise<{ ok: boolean; status: number; finalUrl: string; text: string }> {
  const controller = new AbortController();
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

    // Fast-path: Baidu 404/410 pages may keep socket open without body end
    if (res.status === 404 || res.status === 410) {
      res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, finalUrl: res.url, text: '' };
    }

    const text = await Promise.race([res.text(), timeoutPromise]);
    return { ok: res.ok, status: res.status, finalUrl: res.url, text };
  } catch (err: any) {
    if (err instanceof FriendlyError) throw err;
    if (err?.name === 'AbortError') {
      throw new FriendlyError('连接百度网盘超时，请检查网络后重试', 504);
    }
    throw new FriendlyError('暂时无法连接百度网盘服务器，请稍后再试', 502);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
    const quotaRes = await fetchBodyWithTimeout(
      'https://pan.baidu.com/api/quota?checkfree=1&checkexpire=1',
      { method: 'GET', headers: buildBaiduHeaders(cookie) }
    );
    let quotaData: any = null;
    try {
      quotaData = JSON.parse(quotaRes.text);
    } catch {
      quotaData = null;
    }

    if (!quotaData || quotaData.errno !== 0) {
      return {
        ok: false,
        nickname: '',
        usedBytes: 0,
        totalBytes: 0,
        message: '百度网盘 Cookie 已过期或缺少登录凭证（BDUSS），请按 3 步引导重新复制',
      };
    }

    let nickname = '百度网盘用户';
    try {
      const uinfoRes = await fetchBodyWithTimeout(
        'https://pan.baidu.com/rest/2.0/xpan/nas?method=uinfo',
        { method: 'GET', headers: buildBaiduHeaders(cookie) },
        6000
      );
      const uinfo: any = JSON.parse(uinfoRes.text);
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

export async function listFiles(
  cookie: string,
  accountId: string,
  dir = '/'
): Promise<DriveFileItem[]> {
  const targetDir = !dir || dir === 'root' ? '/' : dir;
  const res = await fetchBodyWithTimeout(
    `https://pan.baidu.com/api/list?dir=${encodeURIComponent(targetDir)}&order=name&desc=0&showempty=0&web=1&page=1&num=100`,
    { method: 'GET', headers: buildBaiduHeaders(cookie) }
  );
  let data: any = null;
  try {
    data = JSON.parse(res.text);
  } catch {
    data = null;
  }

  if (!data || data.errno !== 0) {
    throw new FriendlyError(
      data?.errno === -6
        ? '百度网盘 Cookie 已过期，请按 3 步引导重新复制'
        : '读取百度网盘目录失败，请确认账号在线',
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
