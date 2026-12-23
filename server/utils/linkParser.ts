import crypto from 'node:crypto';
import type { DriveType, ParsedLink } from '../../shared/types.js';

interface DrivePattern {
  driveType: DriveType;
  driveName: string;
  regex: RegExp;
}

export const DRIVE_NAMES: Record<DriveType, string> = {
  quark: '夸克网盘',
  baidu: '百度网盘',
  alipan: '阿里云盘',
  xunlei: '迅雷云盘',
  uc: 'UC 网盘',
  cloud189: '天翼云盘',
  cmcc: '移动云盘',
  pan115: '115 网盘',
  guangya: '光鸭云盘',
  other: '其他网盘',
};

const DRIVE_PATTERNS: DrivePattern[] = [
  {
    driveType: 'quark',
    driveName: '夸克网盘',
    regex: /https?:\/\/pan\.quark\.cn\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'baidu',
    driveName: '百度网盘',
    regex: /https?:\/\/(?:pan|yun)\.baidu\.com\/(?:s\/[A-Za-z0-9_-]+|share\/init\?surl=[A-Za-z0-9_-]+)(?:[?&][^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'alipan',
    driveName: '阿里云盘',
    regex: /https?:\/\/(?:www\.)?(?:alipan|aliyundrive)\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'xunlei',
    driveName: '迅雷云盘',
    regex: /https?:\/\/pan\.xunlei\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'uc',
    driveName: 'UC 网盘',
    regex: /https?:\/\/(?:drive|fast)\.uc\.cn\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'cloud189',
    driveName: '天翼云盘',
    regex: /https?:\/\/cloud\.189\.cn\/(?:t\/[A-Za-z0-9_-]+|web\/share\?code=[A-Za-z0-9_-]+)(?:[?&][^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'cmcc',
    driveName: '移动云盘',
    regex: /https?:\/\/(?:caiyun|yun)\.139\.com\/(?:m\/i\?[A-Za-z0-9_-]+|w\/i\/[A-Za-z0-9_-]+|link\/[A-Za-z0-9_-]+)(?:[?&][^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'pan115',
    driveName: '115 网盘',
    regex: /https?:\/\/(?:115|115cdn|anxia)\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
  {
    driveType: 'guangya',
    driveName: '光鸭云盘',
    regex: /https?:\/\/(?:www\.)?(?:guangya|gycloud|pan\.guangya)\.[a-z]+\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>，。！？）】]*)?/gi,
  },
];

const PASSCODE_REGEX = /(?:提取码|访问码|密码|口令|pwd|code)[：:\s=]*([A-Za-z0-9]{4,8})/i;

export function detectDriveFromUrl(url: string): DriveType | null {
  for (const item of DRIVE_PATTERNS) {
    item.regex.lastIndex = 0;
    if (item.regex.test(url)) {
      item.regex.lastIndex = 0;
      return item.driveType;
    }
  }
  return null;
}

function cleanUrl(raw: string): string {
  return raw.replace(/[)\]}>,，。；;！!？?'"】）]+$/g, '').trim();
}

function extractPasscodeFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const pwd =
      parsed.searchParams.get('pwd') ||
      parsed.searchParams.get('password') ||
      parsed.searchParams.get('code') ||
      '';
    if (/^[A-Za-z0-9]{4,8}$/.test(pwd)) {
      return pwd;
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

function cleanShareCandidateLabel(raw: string): string {
  let s = raw
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(?:链接|地址|网盘|夸克|百度|阿里|迅雷|UC|天翼|移动|115)[：:\s]*$/gi, '')
    .replace(/^[\d一二三四五六七八九十]+[.、)\]]\s*/, '')
    .replace(/^[🔥⚡🎬📚📦🎁✨👉👇📌💡🎉\s-]+/, '')
    .replace(/^(?:【[^】]{1,24}】\s*)+(?=(?:我用|通过|来自)?(?:百度|夸克|阿里|迅雷|UC|天翼|移动|115)?(?:网盘|云盘)?(?:分享|发来))/i, '')
    .replace(/^(?:我用|通过|来自)?(?:百度|夸克|阿里|迅雷|UC|天翼|移动|115)?(?:网盘|云盘)(?:分享|发来)的(?:文件|文件夹|资源)[：:\s]*/i, '')
    .replace(/(?:\.[A-Za-z0-9]{1,3})?(?:[.]{2,}|…)+$/g, '')
    .replace(/[：:\s|丨]+$/, '')
    .trim();

  if (/^复制这段内容打开/.test(s)) {
    return '';
  }
  return s;
}

function inferLabelFromContext(text: string, matchStart: number, driveName: string, index: number): string {
  const before = text.slice(Math.max(0, matchStart - 160), matchStart);
  const lines = before
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = cleanShareCandidateLabel(lines[i]);

    if (candidate.length >= 2 && candidate.length <= 48 && !/^(提取码|密码|访问码)/.test(candidate)) {
      return candidate;
    }
  }

  return `${driveName}资源 #${index + 1}`;
}

export function parseLinksFromText(text: string): ParsedLink[] {
  if (!text || !text.trim()) return [];

  const found: Array<{
    index: number;
    endIndex: number;
    driveType: DriveType;
    driveName: string;
    url: string;
  }> = [];

  for (const pattern of DRIVE_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.regex.exec(text)) !== null) {
      const cleaned = cleanUrl(match[0]);
      found.push({
        index: match.index,
        endIndex: match.index + match[0].length,
        driveType: pattern.driveType,
        driveName: pattern.driveName,
        url: cleaned,
      });
    }
  }

  found.sort((a, b) => a.index - b.index);

  const seenUrls = new Set<string>();
  const results: ParsedLink[] = [];

  for (let i = 0; i < found.length; i++) {
    const item = found[i];
    const normalizedKey = item.url.split('#')[0].replace(/\/+$/, '').toLowerCase();
    if (seenUrls.has(normalizedKey)) continue;
    seenUrls.add(normalizedKey);

    let passcode = extractPasscodeFromUrl(item.url);
    const nextStart = i + 1 < found.length ? found[i + 1].index : text.length;
    const afterWindow = text.slice(item.endIndex, Math.min(nextStart, item.endIndex + 48));

    if (!passcode) {
      const pwdMatch = PASSCODE_REGEX.exec(afterWindow);
      if (pwdMatch) {
        passcode = pwdMatch[1];
      }
    }

    const snippetStart = Math.max(0, item.index - 30);
    const snippetEnd = Math.min(text.length, item.endIndex + 36);
    const rawSnippet = text.slice(snippetStart, snippetEnd).replace(/\s+/g, ' ').trim();
    const label = inferLabelFromContext(text, item.index, item.driveName, results.length);

    results.push({
      id: `lnk_${crypto.createHash('md5').update(normalizedKey).digest('hex').slice(0, 8)}`,
      driveType: item.driveType,
      driveName: item.driveName,
      url: item.url,
      passcode,
      label,
      rawSnippet,
    });
  }

  return results;
}
