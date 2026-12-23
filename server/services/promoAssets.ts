import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, PromoInsertMode, PromoTemplate } from '../../shared/types.js';
import { genId, getPromoAssetsDir, getSettings, updateSettings } from '../db.js';
import { FriendlyError } from '../adapters/types.js';
import {
  buildRichDocxBuffer,
  DOCX_MIME_TYPE,
  ensureDocxFileName,
  hasEmbeddedImageMarkers,
} from '../utils/docxBuilder.js';

export const MAX_PROMO_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

export function sanitizeAssetFilename(raw: string): string {
  const base = path.basename(String(raw || '').trim());
  if (!base || !/^[A-Za-z0-9._-]+$/.test(base)) {
    throw new FriendlyError('非法的素材文件名', 400);
  }
  return base;
}

export function getMimeByFilename(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return ALLOWED_EXT_MIME[ext] || 'application/octet-stream';
}

export function resolvePromoAssetFilePath(assetId: string): string | null {
  try {
    const safe = sanitizeAssetFilename(assetId);
    const full = path.join(getPromoAssetsDir(), safe);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return full;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveUploadedPromoImage(params: {
  fileName: string;
  base64: string;
  mimeType?: string;
  templateName?: string;
  saveAsTemplate?: boolean;
  setAsDefault?: boolean;
  position?: 'top' | 'recursive';
}): {
  assetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  template?: PromoTemplate;
} {
  let rawBase64 = String(params.base64 || '').trim();
  let detectedMime = String(params.mimeType || '').trim().toLowerCase();

  const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (dataUrlMatch) {
    if (!detectedMime) detectedMime = dataUrlMatch[1].toLowerCase();
    rawBase64 = dataUrlMatch[2];
  }

  if (!rawBase64) {
    throw new FriendlyError('图片内容不能为空，请重新选择本地图片上传', 400);
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length === 0) {
    throw new FriendlyError('图片解析失败，请确认上传的是有效的 PNG/JPG/WebP 图片', 400);
  }
  if (buffer.length > MAX_PROMO_IMAGE_BYTES) {
    throw new FriendlyError('单张推广图片不能超过 10 MB，请压缩后再上传', 400);
  }

  const cleanDisplayName = path
    .basename(String(params.fileName || '').trim())
    .replace(/[\\/:*?"<>|]/g, '')
    .trim();
  const extFromName = path.extname(cleanDisplayName).toLowerCase();
  const extFromMime = MIME_TO_EXT[detectedMime] || '';
  const finalExt = ALLOWED_EXT_MIME[extFromName] ? extFromName : extFromMime;

  if (!finalExt || !ALLOWED_EXT_MIME[finalExt]) {
    throw new FriendlyError('仅支持上传 .png / .jpg / .jpeg / .webp 格式的推广图片', 400);
  }

  const finalMime = ALLOWED_EXT_MIME[finalExt];
  const displayFileName = cleanDisplayName
    ? cleanDisplayName.toLowerCase().endsWith(finalExt)
      ? cleanDisplayName
      : `${cleanDisplayName}${finalExt}`
    : `扫码进资源群${finalExt}`;

  const assetId = `promo_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${finalExt}`;
  const targetPath = path.join(getPromoAssetsDir(), assetId);
  fs.writeFileSync(targetPath, buffer);

  const url = `/api/promo/assets/${assetId}`;
  let createdTemplate: PromoTemplate | undefined;

  if (params.saveAsTemplate !== false) {
    const settings = getSettings();
    const existingTemplates = Array.isArray(settings.promoTemplates) ? [...settings.promoTemplates] : [];
    const shouldBeDefault =
      params.setAsDefault === true ||
      !existingTemplates.some((t) => t.type === 'image' && t.isDefault);

    if (shouldBeDefault) {
      for (const t of existingTemplates) {
        if (t.type === 'image') t.isDefault = false;
      }
    }

    createdTemplate = {
      id: genId('tpl_img'),
      name: String(params.templateName || '').trim() || displayFileName.replace(/\.[^.]+$/, ''),
      type: 'image',
      fileName: displayFileName,
      content: '',
      imageAssetId: assetId,
      imageUrl: url,
      mimeType: finalMime,
      sizeBytes: buffer.length,
      isDefault: shouldBeDefault,
      position: params.position === 'recursive' ? 'recursive' : 'top',
    };

    existingTemplates.unshift(createdTemplate);
    updateSettings({ promoTemplates: existingTemplates });
  }

  return {
    assetId,
    fileName: displayFileName,
    mimeType: finalMime,
    sizeBytes: buffer.length,
    url,
    template: createdTemplate,
  };
}

export interface ResolvedPromoItem {
  kind: 'text' | 'image';
  fileName: string;
  buffer: Buffer;
  mimeType: string;
  textContent: string;
  assetId?: string;
  assetUrl?: string;
}

export function resolvePromoItemsToInsert(
  settings: AppSettings,
  overrides?: {
    mode?: PromoInsertMode;
    fileName?: string;
    content?: string;
    imageAssets?: Array<{ assetId: string; fileName?: string; mimeType?: string }>;
    promoImageAssetIds?: string[];
  }
): ResolvedPromoItem[] {
  const mode: PromoInsertMode = overrides?.mode || settings.promoInsertMode || 'text';
  const items: ResolvedPromoItem[] = [];

  if (mode === 'text' || mode === 'both') {
    const defaultTextTpl = (settings.promoTemplates || []).find(
      (t) => (t.type || 'text') === 'text' && t.isDefault
    ) || (settings.promoTemplates || []).find((t) => (t.type || 'text') === 'text');

    const textName = String(
      overrides?.fileName || defaultTextTpl?.fileName || settings.promoFileName || ''
    ).trim();
    const textContent = String(
      overrides?.content !== undefined
        ? overrides.content
        : defaultTextTpl?.content || settings.promoFileContent || '感谢保存本资源！'
    );

    if (textName) {
      const finalContent = textContent || '感谢保存本资源！';
      const useDocx = hasEmbeddedImageMarkers(finalContent) || /\.docx$/i.test(textName);
      if (useDocx) {
        const docxName = ensureDocxFileName(textName);
        const docxBuf = buildRichDocxBuffer(finalContent, (assetId) => {
          const diskPath = resolvePromoAssetFilePath(assetId);
          return diskPath ? fs.readFileSync(diskPath) : null;
        });
        items.push({
          kind: 'text',
          fileName: docxName,
          buffer: docxBuf,
          mimeType: DOCX_MIME_TYPE,
          textContent: finalContent,
        });
      } else {
        items.push({
          kind: 'text',
          fileName: textName,
          buffer: Buffer.from(finalContent, 'utf8'),
          mimeType: 'text/plain',
          textContent: finalContent,
        });
      }
    }
  }

  if (mode === 'image' || mode === 'both') {
    const imageSpecs: Array<{ assetId: string; fileName: string; mimeType: string }> = [];

    if (Array.isArray(overrides?.imageAssets) && overrides!.imageAssets.length > 0) {
      for (const spec of overrides!.imageAssets) {
        if (!spec?.assetId) continue;
        const tplMatch = (settings.promoTemplates || []).find((t) => t.imageAssetId === spec.assetId);
        const fileName = String(spec.fileName || tplMatch?.fileName || spec.assetId).trim();
        imageSpecs.push({
          assetId: spec.assetId,
          fileName,
          mimeType: spec.mimeType || tplMatch?.mimeType || getMimeByFilename(fileName),
        });
      }
    } else if (Array.isArray(overrides?.promoImageAssetIds) && overrides!.promoImageAssetIds.length > 0) {
      for (const aid of overrides!.promoImageAssetIds) {
        const tplMatch = (settings.promoTemplates || []).find((t) => t.imageAssetId === aid);
        const fileName = tplMatch?.fileName || aid;
        imageSpecs.push({
          assetId: aid,
          fileName,
          mimeType: tplMatch?.mimeType || getMimeByFilename(fileName),
        });
      }
    } else {
      const imageTemplates = (settings.promoTemplates || []).filter(
        (t) => t.type === 'image' && t.imageAssetId
      );
      const defaults = imageTemplates.filter((t) => t.isDefault);
      const chosen = defaults.length > 0 ? defaults : imageTemplates.slice(0, 1);
      for (const t of chosen) {
        imageSpecs.push({
          assetId: t.imageAssetId!,
          fileName: t.fileName || t.imageAssetId!,
          mimeType: t.mimeType || getMimeByFilename(t.fileName || t.imageAssetId!),
        });
      }
    }

    for (const spec of imageSpecs) {
      const diskPath = resolvePromoAssetFilePath(spec.assetId);
      if (!diskPath) continue;
      const buf = fs.readFileSync(diskPath);
      if (buf.length === 0) continue;
      items.push({
        kind: 'image',
        fileName: spec.fileName,
        buffer: buf,
        mimeType: spec.mimeType || getMimeByFilename(spec.fileName),
        textContent: `/api/promo/assets/${spec.assetId}`,
        assetId: spec.assetId,
        assetUrl: `/api/promo/assets/${spec.assetId}`,
      });
    }
  }

  return items;
}
