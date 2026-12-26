import type { AppSettings, DriveFileItem, DriveType, ParsedLink, RenamePreviewItem, RenameRule } from '@shared/types';
import { md5Hex, utf8ToUint8 } from './cryptoUtils';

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

export const SPEED_PROFILES = [
  { id: 'safe' as const, label: '保守防封（推荐）', description: '模拟真人慢速节奏，保护主力网盘不限流' },
  { id: 'balanced' as const, label: '标准均衡', description: '速度与稳定性兼顾，适合日常几十条链接' },
  { id: 'fast' as const, label: '极速冲刺', description: '最短间隔快速出链，适合临时小批量处理' },
];

export class MobileFriendlyError extends Error {
  statusCode: number;
  hint?: string;
  code?: string;
  feature?: string;

  constructor(message: string, statusCode = 400, opts?: { hint?: string; code?: string; feature?: string }) {
    super(message);
    this.name = 'MobileFriendlyError';
    this.statusCode = statusCode;
    this.hint = opts?.hint;
    this.code = opts?.code;
    this.feature = opts?.feature;
  }
}

export function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36).slice(-4);
  return `${prefix}_${ts}${rand}`;
}

export function extname(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx <= 0 || idx === fileName.length - 1) return '';
  return fileName.slice(idx);
}

interface DrivePattern {
  driveType: DriveType;
  driveName: string;
  regex: RegExp;
}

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
    // ignore
  }
  return '';
}

function cleanShareCandidateLabel(raw: string): string {
  const s = raw
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(?:链接|地址|网盘|夸克|百度|阿里|迅雷|UC|天翼|移动|115)[：:\s]*$/gi, '')
    .replace(/^[\d一二三四五六七八九十]+[.、)\]]\s*/, '')
    .replace(/^[🔥⚡🎬📚📦🎁✨👉👇📌💡🎉\s-]+/, '')
    .replace(/^(?:【[^】]{1,24}】\s*)+(?=(?:我用|通过|来自)?(?:百度|夸克|阿里|迅雷|UC|天翼|移动|115)?(?:网盘|云盘)?(?:分享|发来))/i, '')
    .replace(/^(?:我用|通过|来自)?(?:百度|夸克|阿里|迅雷|UC|天翼|移动|115)?(?:网盘|云盘)(?:分享|发来)的(?:文件|文件夹|资源)[：:\s]*/i, '')
    .replace(/(?:\.[A-Za-z0-9]{1,3})?(?:[.]{2,}|…)+$/g, '')
    .replace(/[：:\s|丨]+$/, '')
    .trim();
  if (/^复制这段内容打开/.test(s)) return '';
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
      id: `lnk_${md5Hex(utf8ToUint8(normalizedKey)).slice(0, 8)}`,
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

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

export function detectAdFile(
  file: Pick<DriveFileItem, 'name' | 'isDir' | 'sizeBytes'>,
  settings: Pick<AppSettings, 'adKeywords' | 'adExtensions' | 'adMaxImageKb' | 'promoFileName'> & {
    adWhitelist?: string[];
  }
): { isAd: boolean; reason: string } {
  if (file.isDir) return { isAd: false, reason: '' };
  if (settings.promoFileName && file.name.trim() === settings.promoFileName.trim()) {
    return { isAd: false, reason: '' };
  }

  const lowerName = file.name.toLowerCase();
  if (Array.isArray(settings.adWhitelist)) {
    for (const w of settings.adWhitelist) {
      const cleanW = w.trim().toLowerCase();
      if (cleanW && lowerName.includes(cleanW)) {
        return { isAd: false, reason: '' };
      }
    }
  }
  const ext = extname(lowerName);

  for (const adExt of settings.adExtensions) {
    const normExt = adExt.startsWith('.') ? adExt.toLowerCase() : `.${adExt.toLowerCase()}`;
    if (ext === normExt) {
      return { isAd: true, reason: `包含常见广告文件后缀 (${normExt})` };
    }
  }

  const isMedia = /\.(mp4|mkv|avi|mov|flv|ts|pdf|zip|rar|7z|epub|docx|xlsx|pptx|mp3|flac|apk|exe|dmg|iso)$/i.test(lowerName);
  for (const kw of settings.adKeywords) {
    const cleanKw = kw.trim();
    if (!cleanKw) continue;
    if (lowerName.includes(cleanKw.toLowerCase())) {
      if (isMedia && file.sizeBytes > 2 * 1024 * 1024) {
        continue;
      }
      return { isAd: true, reason: `命中广告词「${cleanKw}」` };
    }
  }

  if (
    IMAGE_EXTENSIONS.has(ext) &&
    file.sizeBytes > 0 &&
    file.sizeBytes <= settings.adMaxImageKb * 1024 &&
    /(qr|code|wx|wechat|group|promo|ad|扫码|进群|二维码|福利|微信|关注|领)/i.test(file.name)
  ) {
    return {
      isAd: true,
      reason: `疑似引流二维码小图 (${Math.max(1, Math.round(file.sizeBytes / 1024))} KB)`,
    };
  }

  return { isAd: false, reason: '' };
}

export function cleanFileName(
  originalName: string,
  rules: RenameRule[],
  isDir = false
): { newName: string; changed: boolean; matchedRules: string[] } {
  const ext = isDir ? '' : extname(originalName);
  let base = isDir ? originalName : originalName.slice(0, originalName.length - ext.length);
  const matchedRules: string[] = [];

  for (const rule of rules) {
    if (!rule.enabled || !rule.pattern) continue;
    try {
      const before = base;
      if (rule.isRegex) {
        const re = new RegExp(rule.pattern, 'gi');
        base = base.replace(re, rule.replacement);
      } else {
        base = base.split(rule.pattern).join(rule.replacement);
      }
      if (base !== before) matchedRules.push(rule.label);
    } catch {
      // skip invalid regex
    }
  }

  base = base
    .replace(/\[\s*\]|【\s*】|\(\s*\)|（\s*）/g, '')
    .replace(/^[\s._\-—–·|]+/, '')
    .replace(/[\s._\-—–·|]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/_{2,}/g, '_')
    .trim();

  if (!base) {
    return { newName: originalName, changed: false, matchedRules: [] };
  }

  const newName = `${base}${ext}`;
  return { newName, changed: newName !== originalName, matchedRules };
}

export function buildRenamePreview(
  files: Array<Pick<DriveFileItem, 'id' | 'name' | 'isDir'> & { path?: string }>,
  rules: RenameRule[]
): RenamePreviewItem[] {
  return files.map((file) => {
    const cleaned = cleanFileName(file.name, rules, file.isDir);
    return {
      fileId: file.id,
      filePath: file.path,
      originalName: file.name,
      newName: cleaned.newName,
      changed: cleaned.changed,
      matchedRules: cleaned.matchedRules,
    };
  });
}

export function applyAdvancedRename(
  files: Array<Pick<DriveFileItem, 'id' | 'name' | 'isDir'> & { path?: string }>,
  opts: {
    applyCleanRules?: boolean;
    cleanRules?: RenameRule[];
    findText?: string;
    replaceText?: string;
    regexPattern?: string;
    regexReplacement?: string;
    prefix?: string;
    suffix?: string;
    normalizeEpisode?: boolean;
    episodeSeason?: number;
  }
): RenamePreviewItem[] {
  const season = Math.max(1, Number(opts.episodeSeason || 1));
  const seasonTag = `S${String(season).padStart(2, '0')}`;

  return files.map((file) => {
    const ext = file.isDir ? '' : extname(file.name);
    let base = file.isDir ? file.name : file.name.slice(0, file.name.length - ext.length);
    const matchedRules: string[] = [];

    if (opts.applyCleanRules && opts.cleanRules && opts.cleanRules.length > 0) {
      const cleaned = cleanFileName(file.name, opts.cleanRules, file.isDir);
      if (cleaned.changed) {
        base = file.isDir
          ? cleaned.newName
          : cleaned.newName.slice(0, cleaned.newName.length - ext.length);
        matchedRules.push(...cleaned.matchedRules);
      }
    }

    if (opts.findText) {
      const before = base;
      base = base.split(opts.findText).join(opts.replaceText ?? '');
      if (base !== before) matchedRules.push(`查找替换「${opts.findText}」`);
    }

    if (opts.regexPattern?.trim()) {
      try {
        const re = new RegExp(opts.regexPattern, 'gi');
        const before = base;
        base = base.replace(re, opts.regexReplacement ?? '');
        if (base !== before) matchedRules.push(`正则替换 /${opts.regexPattern}/`);
      } catch {
        // ignore
      }
    }

    if (opts.normalizeEpisode && !file.isDir) {
      const before = base;
      base = base.replace(
        /(?:第\s*(\d{1,3})\s*[集话期]|[Ee][Pp]?(\d{1,3})(?!\d))/g,
        (_m, g1, g2) => {
          const ep = String(Number(g1 || g2)).padStart(2, '0');
          return `${seasonTag}E${ep}`;
        }
      );
      if (base !== before) matchedRules.push(`剧集规范化 (${seasonTag}E##)`);
    }

    const prefix = (opts.prefix || '').trim();
    const suffix = (opts.suffix || '').trim();
    if (prefix && !base.startsWith(prefix)) {
      base = `${prefix}${base}`;
      matchedRules.push(`添加前缀「${prefix}」`);
    }
    if (suffix && !base.endsWith(suffix)) {
      base = `${base}${suffix}`;
      matchedRules.push(`添加后缀「${suffix}」`);
    }

    base = base.replace(/\s{2,}/g, ' ').trim();
    const newName = base ? `${base}${ext}` : file.name;
    return {
      fileId: file.id,
      filePath: file.path,
      originalName: file.name,
      newName,
      changed: newName !== file.name,
      matchedRules,
    };
  });
}

export function cloneMobilePayload<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

export function formatMobileBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes || 0));
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
