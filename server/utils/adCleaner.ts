import path from 'node:path';
import type { AppSettings, DriveFileItem, RenamePreviewItem, RenameRule } from '../../shared/types.js';

export interface AdDetectionResult {
  isAd: boolean;
  reason: string;
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

export function detectAdFile(
  file: Pick<DriveFileItem, 'name' | 'isDir' | 'sizeBytes'>,
  settings: Pick<AppSettings, 'adKeywords' | 'adExtensions' | 'adMaxImageKb' | 'promoFileName'> & {
    adWhitelist?: string[];
  }
): AdDetectionResult {
  if (file.isDir) {
    return { isAd: false, reason: '' };
  }

  // Never delete user's own promo file
  if (settings.promoFileName && file.name.trim() === settings.promoFileName.trim()) {
    return { isAd: false, reason: '' };
  }

  // Respect whitelist
  const lowerName = file.name.toLowerCase();
  if (Array.isArray(settings.adWhitelist)) {
    for (const w of settings.adWhitelist) {
      const cleanW = w.trim().toLowerCase();
      if (cleanW && lowerName.includes(cleanW)) {
        return { isAd: false, reason: '' };
      }
    }
  }
  const ext = path.extname(lowerName);

  // 1. Suspicious shortcut / ad extensions (.url, .lnk, .html, .htm)
  for (const adExt of settings.adExtensions) {
    const normExt = adExt.startsWith('.') ? adExt.toLowerCase() : `.${adExt.toLowerCase()}`;
    if (ext === normExt) {
      return { isAd: true, reason: `包含常见广告文件后缀 (${normExt})` };
    }
  }

  // 2. Keyword matching on non-media / small files or explicit ad files
  const isMedia = /\.(mp4|mkv|avi|mov|flv|ts|pdf|zip|rar|7z|epub|docx|xlsx|pptx|mp3|flac|apk|exe|dmg|iso)$/i.test(lowerName);
  for (const kw of settings.adKeywords) {
    const cleanKw = kw.trim();
    if (!cleanKw) continue;
    if (lowerName.includes(cleanKw.toLowerCase())) {
      // If it's a large video/document/archive (> 2MB), it's probably a real file with watermark in its name, not a pure ad file
      if (isMedia && file.sizeBytes > 2 * 1024 * 1024) {
        continue;
      }
      return { isAd: true, reason: `命中广告词「${cleanKw}」` };
    }
  }

  // 3. Small image likely QR code / promo banner if name hints image/promo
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
  const ext = isDir ? '' : path.extname(originalName);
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
      if (base !== before) {
        matchedRules.push(rule.label);
      }
    } catch {
      // Skip invalid user regex safely
    }
  }

  // Tidy leftover empty brackets, leading/trailing separators and double spaces
  base = base
    .replace(/\[\s*\]|【\s*】|\(\s*\)|（\s*）/g, '')
    .replace(/^[\s._\-—–·|]+/, '')
    .replace(/[\s._\-—–·|]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/_{2,}/g, '_')
    .trim();

  // Safety guard: never return an empty filename
  if (!base) {
    return { newName: originalName, changed: false, matchedRules: [] };
  }

  const newName = `${base}${ext}`;
  return {
    newName,
    changed: newName !== originalName,
    matchedRules,
  };
}

export interface AdvancedRenameOptions {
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

export function applyAdvancedRename(
  files: Array<Pick<DriveFileItem, 'id' | 'name' | 'isDir'> & { path?: string }>,
  opts: AdvancedRenameOptions
): RenamePreviewItem[] {
  const season = Math.max(1, Number(opts.episodeSeason || 1));
  const seasonTag = `S${String(season).padStart(2, '0')}`;

  return files.map((file) => {
    const ext = file.isDir ? '' : path.extname(file.name);
    let base = file.isDir ? file.name : file.name.slice(0, file.name.length - ext.length);
    const matchedRules: string[] = [];

    // 1. Clean ad watermark rules
    if (opts.applyCleanRules && opts.cleanRules && opts.cleanRules.length > 0) {
      const cleaned = cleanFileName(file.name, opts.cleanRules, file.isDir);
      if (cleaned.changed) {
        base = file.isDir
          ? cleaned.newName
          : cleaned.newName.slice(0, cleaned.newName.length - ext.length);
        matchedRules.push(...cleaned.matchedRules);
      }
    }

    // 2. Plain find & replace
    if (opts.findText && opts.findText.length > 0) {
      const before = base;
      base = base.split(opts.findText).join(opts.replaceText ?? '');
      if (base !== before) matchedRules.push(`查找替换「${opts.findText}」`);
    }

    // 3. Custom regex replace
    if (opts.regexPattern && opts.regexPattern.trim().length > 0) {
      try {
        const re = new RegExp(opts.regexPattern, 'gi');
        const before = base;
        base = base.replace(re, opts.regexReplacement ?? '');
        if (base !== before) matchedRules.push(`正则替换 /${opts.regexPattern}/`);
      } catch {
        // ignore invalid regex
      }
    }

    // 4. Episode normalization (e.g. 第01集 / EP01 / E1 -> S01E01)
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

    // 5. Prefix / suffix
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
      ...(file.path ? { filePath: file.path } : {}),
      originalName: file.name,
      newName,
      changed: newName !== file.name,
      matchedRules,
    };
  });
}

export function buildRenamePreview(
  files: Array<Pick<DriveFileItem, 'id' | 'name' | 'isDir'> & { path?: string }>,
  rules: RenameRule[]
): RenamePreviewItem[] {
  return files.map((file) => {
    const cleaned = cleanFileName(file.name, rules, file.isDir);
    return {
      fileId: file.id,
      ...(file.path ? { filePath: file.path } : {}),
      originalName: file.name,
      newName: cleaned.newName,
      changed: cleaned.changed,
      matchedRules: cleaned.matchedRules,
    };
  });
}
