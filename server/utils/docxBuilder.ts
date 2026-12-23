import zlib from 'node:zlib';

export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const EMBEDDED_IMAGE_TAG_RE = /\[图片:([^\]]+)\]/g;

export interface ResolvedEmbeddedImage {
  assetId: string;
  label: string;
  buffer: Buffer;
  ext: 'png' | 'jpeg' | 'webp';
  widthPx: number;
  heightPx: number;
}

export type DocxBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'image'; assetId: string; label: string };

export function hasEmbeddedImageMarkers(text: string): boolean {
  return /\[图片:[^\]]+\]/.test(String(text || ''));
}

export function ensureDocxFileName(rawName: string): string {
  const trimmed = String(rawName || '').trim() || '防失联·免费领更多好资源.docx';
  if (/\.docx$/i.test(trimmed)) return trimmed;
  const base = trimmed.replace(/\.(txt|md|doc)$/i, '').trim() || '防失联·免费领更多好资源';
  return `${base}.docx`;
}

export function parseRichTextBlocks(rawText: string): DocxBlock[] {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const blocks: DocxBlock[] = [];
  const tagRe = /\[图片:([^\]]+)\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushTextChunk = (chunk: string) => {
    const lines = chunk.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Skip leading/trailing empty line immediately adjacent to an image marker
      if (!line.trim() && (i === 0 || i === lines.length - 1) && lines.length > 1) {
        continue;
      }
      blocks.push({ type: 'paragraph', text: line });
    }
  };

  while ((match = tagRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      pushTextChunk(text.slice(lastIdx, match.index));
    }
    const inner = match[1].trim();
    const pipeIdx = inner.lastIndexOf('|');
    const label = pipeIdx > 0 ? inner.slice(0, pipeIdx).trim() : inner;
    const assetId = pipeIdx > 0 ? inner.slice(pipeIdx + 1).trim() : inner;
    if (assetId) {
      blocks.push({ type: 'image', assetId, label: label || assetId });
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) {
    pushTextChunk(text.slice(lastIdx));
  }

  if (blocks.length === 0) {
    blocks.push({ type: 'paragraph', text: '' });
  }
  return blocks;
}

export function detectImageInfo(buf: Buffer): {
  ext: 'png' | 'jpeg' | 'webp';
  widthPx: number;
  heightPx: number;
} {
  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR at offset 16..23
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return {
      ext: 'png',
      widthPx: w > 0 ? w : 360,
      heightPx: h > 0 ? h : 360,
    };
  }

  // JPEG: FF D8 ... scan SOF markers (C0..C3, C5..C7, C9..CB, CD..CF)
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 8 < buf.length) {
        const h = buf.readUInt16BE(offset + 5);
        const w = buf.readUInt16BE(offset + 7);
        return {
          ext: 'jpeg',
          widthPx: w > 0 ? w : 360,
          heightPx: h > 0 ? h : 360,
        };
      }
      offset += 2 + segLen;
    }
    return { ext: 'jpeg', widthPx: 360, heightPx: 360 };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunkType = buf.toString('ascii', 12, 16);
    if (chunkType === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { ext: 'webp', widthPx: w > 0 ? w : 360, heightPx: h > 0 ? h : 360 };
    }
    return { ext: 'webp', widthPx: 360, heightPx: 360 };
  }

  return { ext: 'png', widthPx: 360, heightPx: 360 };
}

function escapeXml(raw: string): string {
  // Strip invalid XML 1.0 control characters while keeping valid UTF-8 & surrogate emojis
  // eslint-disable-next-line no-control-regex
  const cleaned = String(raw || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// IEEE 802.3 CRC-32 table for PKZIP archive generation
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Buffer(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipArchive(entries: Array<{ name: string; data: Buffer; compress?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const crc = crc32Buffer(uncompressed);
    const useDeflate = entry.compress !== false && uncompressed.length > 64;
    const compressed = useDeflate ? zlib.deflateRawSync(uncompressed) : uncompressed;
    const method = useDeflate ? 8 : 0;
    const flags = 0x0800; // UTF-8 filename flag

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed (2.0)
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10); // Mod time
    localHeader.writeUInt16LE(0x5997, 12); // Mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5997, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function computeImageEmuSize(widthPx: number, heightPx: number): { cx: number; cy: number } {
  const EMU_PER_PX = 9525;
  const MAX_WIDTH_PX = 380;
  const MAX_HEIGHT_PX = 480;
  let w = Math.max(48, widthPx || 320);
  let h = Math.max(48, heightPx || 320);

  if (w > MAX_WIDTH_PX) {
    const ratio = MAX_WIDTH_PX / w;
    w = MAX_WIDTH_PX;
    h = Math.round(h * ratio);
  }
  if (h > MAX_HEIGHT_PX) {
    const ratio = MAX_HEIGHT_PX / h;
    h = MAX_HEIGHT_PX;
    w = Math.round(w * ratio);
  }

  return {
    cx: Math.round(w * EMU_PER_PX),
    cy: Math.round(h * EMU_PER_PX),
  };
}

/**
 * Generates a standards-compliant Word (.docx) binary containing rich Chinese paragraphs
 * and inline embedded images (PNG / JPEG / WebP) directly previewable inside Quark & Baidu Netdisk.
 */
export function buildRichDocxBuffer(
  rawText: string,
  resolveAssetBuffer: (assetId: string) => Buffer | null
): Buffer {
  const blocks = parseRichTextBlocks(rawText);

  const mediaEntries: Array<{
    relId: string;
    mediaFileName: string;
    buffer: Buffer;
    ext: 'png' | 'jpeg' | 'webp';
    widthPx: number;
    heightPx: number;
  }> = [];
  const assetToMedia = new Map<string, (typeof mediaEntries)[number]>();

  const bodyXmlParts: string[] = [];
  let drawingSeq = 1;

  for (const block of blocks) {
    if (block.type === 'paragraph') {
      if (!block.text) {
        bodyXmlParts.push('<w:p><w:pPr><w:spacing w:after="120" w:line="340" w:lineRule="auto"/></w:pPr></w:p>');
      } else {
        bodyXmlParts.push(
          `<w:p><w:pPr><w:spacing w:after="140" w:line="360" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="PingFang SC" w:hAnsi="PingFang SC" w:eastAsia="Microsoft YaHei" w:cs="Microsoft YaHei"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(block.text)}</w:t></w:r></w:p>`
        );
      }
      continue;
    }

    let media = assetToMedia.get(block.assetId);
    if (!media) {
      const imgBuf = resolveAssetBuffer(block.assetId);
      if (!imgBuf || imgBuf.length === 0) {
        // Graceful fallback note if image asset was deleted
        bodyXmlParts.push(
          `<w:p><w:r><w:t xml:space="preserve">[附图：${escapeXml(block.label)}]</w:t></w:r></w:p>`
        );
        continue;
      }
      const info = detectImageInfo(imgBuf);
      const idx = mediaEntries.length + 1;
      const relId = `rIdImg${idx}`;
      const mediaFileName = `image${idx}.${info.ext}`;
      media = {
        relId,
        mediaFileName,
        buffer: imgBuf,
        ext: info.ext,
        widthPx: info.widthPx,
        heightPx: info.heightPx,
      };
      mediaEntries.push(media);
      assetToMedia.set(block.assetId, media);
    }

    const { cx, cy } = computeImageEmuSize(media.widthPx, media.heightPx);
    const docPrId = drawingSeq++;
    const safeName = escapeXml(block.label || media.mediaFileName);

    bodyXmlParts.push(
      `<w:p>` +
        `<w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="180"/></w:pPr>` +
        `<w:r>` +
          `<w:drawing>` +
            `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
              `<wp:extent cx="${cx}" cy="${cy}"/>` +
              `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
              `<wp:docPr id="${docPrId}" name="${safeName}"/>` +
              `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
              `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
                `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
                  `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
                    `<pic:nvPicPr>` +
                      `<pic:cNvPr id="${docPrId}" name="${safeName}"/>` +
                      `<pic:cNvPicPr/>` +
                    `</pic:nvPicPr>` +
                    `<pic:blipFill>` +
                      `<a:blip r:embed="${media.relId}"/>` +
                      `<a:stretch><a:fillRect/></a:stretch>` +
                    `</pic:blipFill>` +
                    `<pic:spPr>` +
                      `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
                      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
                    `</pic:spPr>` +
                  `</pic:pic>` +
                `</a:graphicData>` +
              `</a:graphic>` +
            `</wp:inline>` +
          `</w:drawing>` +
        `</w:r>` +
      `</w:p>`
    );
  }

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/>` +
      `<Default Extension="jpeg" ContentType="image/jpeg"/>` +
      `<Default Extension="jpg" ContentType="image/jpeg"/>` +
      `<Default Extension="webp" ContentType="image/webp"/>` +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRelsItems = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    ...mediaEntries.map(
      (m) =>
        `<Relationship Id="${m.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.mediaFileName}"/>`
    ),
  ];

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      docRelsItems.join('') +
    `</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:docDefaults>` +
        `<w:rPrDefault><w:rPr><w:rFonts w:ascii="PingFang SC" w:hAnsi="PingFang SC" w:eastAsia="Microsoft YaHei" w:cs="Microsoft YaHei"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>` +
      `</w:docDefaults>` +
    `</w:styles>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document ` +
      `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
      `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
      `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
      `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<w:body>` +
        bodyXmlParts.join('') +
        `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>` +
      `</w:body>` +
    `</w:document>`;

  const zipEntries: Array<{ name: string; data: Buffer; compress?: boolean }> = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8'), compress: true },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf8'), compress: true },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8'), compress: true },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(docRelsXml, 'utf8'), compress: true },
    { name: 'word/styles.xml', data: Buffer.from(stylesXml, 'utf8'), compress: true },
    ...mediaEntries.map((m) => ({
      name: `word/media/${m.mediaFileName}`,
      data: m.buffer,
      compress: false,
    })),
  ];

  return buildZipArchive(zipEntries);
}
