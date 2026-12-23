import { utf8ToUint8 } from './cryptoUtils';

export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function hasMobileEmbeddedImageMarkers(text: string): boolean {
  return /\[图片:[^\]]+\]/.test(String(text || ''));
}

export function ensureMobileDocxFileName(rawName: string): string {
  const trimmed = String(rawName || '').trim() || '防失联·免费领更多好资源.docx';
  if (/\.docx$/i.test(trimmed)) return trimmed;
  const base = trimmed.replace(/\.(txt|md|doc)$/i, '').trim() || '防失联·免费领更多好资源';
  return `${base}.docx`;
}

type MobileDocxBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'image'; assetId: string; label: string };

function parseBlocks(rawText: string): MobileDocxBlock[] {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const blocks: MobileDocxBlock[] = [];
  const tagRe = /\[图片:([^\]]+)\]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushTextChunk = (chunk: string) => {
    const lines = chunk.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() && (i === 0 || i === lines.length - 1) && lines.length > 1) continue;
      blocks.push({ type: 'paragraph', text: line });
    }
  };

  while ((match = tagRe.exec(text)) !== null) {
    if (match.index > lastIdx) pushTextChunk(text.slice(lastIdx, match.index));
    const inner = match[1].trim();
    const pipeIdx = inner.lastIndexOf('|');
    const label = pipeIdx > 0 ? inner.slice(0, pipeIdx).trim() : inner;
    const assetId = pipeIdx > 0 ? inner.slice(pipeIdx + 1).trim() : inner;
    if (assetId) blocks.push({ type: 'image', assetId, label: label || assetId });
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) pushTextChunk(text.slice(lastIdx));
  if (blocks.length === 0) blocks.push({ type: 'paragraph', text: '' });
  return blocks;
}

function readU32BE(b: Uint8Array, off: number): number {
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

function readU16BE(b: Uint8Array, off: number): number {
  return ((b[off] << 8) | b[off + 1]) & 0xffff;
}

function detectImageBytesInfo(buf: Uint8Array): { ext: 'png' | 'jpeg' | 'webp'; widthPx: number; heightPx: number } {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const w = readU32BE(buf, 16);
    const h = readU32BE(buf, 20);
    return { ext: 'png', widthPx: w > 0 ? w : 360, heightPx: h > 0 ? h : 360 };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) {
        off++;
        continue;
      }
      const marker = buf[off + 1];
      if (marker === 0xff) {
        off++;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        off += 2;
        continue;
      }
      const segLen = readU16BE(buf, off + 2);
      if (segLen < 2) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && off + 8 < buf.length) {
        const h = readU16BE(buf, off + 5);
        const w = readU16BE(buf, off + 7);
        return { ext: 'jpeg', widthPx: w > 0 ? w : 360, heightPx: h > 0 ? h : 360 };
      }
      off += 2 + segLen;
    }
    return { ext: 'jpeg', widthPx: 360, heightPx: 360 };
  }
  return { ext: 'png', widthPx: 360, heightPx: 360 };
}

function escapeXml(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return String(raw || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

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

function crc32Bytes(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU16LE(arr: Uint8Array, off: number, val: number) {
  arr[off] = val & 0xff;
  arr[off + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(arr: Uint8Array, off: number, val: number) {
  arr[off] = val & 0xff;
  arr[off + 1] = (val >>> 8) & 0xff;
  arr[off + 2] = (val >>> 16) & 0xff;
  arr[off + 3] = (val >>> 24) & 0xff;
}

function concatUint8(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildStoreZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8ToUint8(entry.name);
    const data = entry.data;
    const crc = crc32Bytes(data);
    const flags = 0x0800;

    const local = new Uint8Array(30);
    writeU32LE(local, 0, 0x04034b50);
    writeU16LE(local, 4, 20);
    writeU16LE(local, 6, flags);
    writeU16LE(local, 8, 0); // Store method (0) — 100% synchronous cross-platform
    writeU16LE(local, 10, 0);
    writeU16LE(local, 12, 0x5997);
    writeU32LE(local, 14, crc);
    writeU32LE(local, 18, data.length);
    writeU32LE(local, 22, data.length);
    writeU16LE(local, 26, nameBytes.length);
    writeU16LE(local, 28, 0);
    localParts.push(local, nameBytes, data);

    const central = new Uint8Array(46);
    writeU32LE(central, 0, 0x02014b50);
    writeU16LE(central, 4, 20);
    writeU16LE(central, 6, 20);
    writeU16LE(central, 8, flags);
    writeU16LE(central, 10, 0);
    writeU16LE(central, 12, 0);
    writeU16LE(central, 14, 0x5997);
    writeU32LE(central, 16, crc);
    writeU32LE(central, 20, data.length);
    writeU32LE(central, 24, data.length);
    writeU16LE(central, 28, nameBytes.length);
    writeU32LE(central, 42, offset);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }

  const centralBuf = concatUint8(centralParts);
  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0, 0x06054b50);
  writeU16LE(eocd, 8, entries.length);
  writeU16LE(eocd, 10, entries.length);
  writeU32LE(eocd, 12, centralBuf.length);
  writeU32LE(eocd, 16, offset);

  return concatUint8([...localParts, centralBuf, eocd]);
}

export function buildMobileRichDocxBytes(
  rawText: string,
  resolveAssetBytes: (assetId: string) => Uint8Array | null
): Uint8Array {
  const blocks = parseBlocks(rawText);
  const mediaEntries: Array<{
    relId: string;
    mediaFileName: string;
    bytes: Uint8Array;
    widthPx: number;
    heightPx: number;
  }> = [];
  const byAsset = new Map<string, (typeof mediaEntries)[number]>();
  const bodyParts: string[] = [];
  let seq = 1;

  for (const block of blocks) {
    if (block.type === 'paragraph') {
      if (!block.text) {
        bodyParts.push('<w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>');
      } else {
        bodyParts.push(
          `<w:p><w:pPr><w:spacing w:after="140" w:line="360" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t xml:space="preserve">${escapeXml(block.text)}</w:t></w:r></w:p>`
        );
      }
      continue;
    }

    let media = byAsset.get(block.assetId);
    if (!media) {
      const bytes = resolveAssetBytes(block.assetId);
      if (!bytes || bytes.length === 0) {
        bodyParts.push(`<w:p><w:r><w:t xml:space="preserve">[附图：${escapeXml(block.label)}]</w:t></w:r></w:p>`);
        continue;
      }
      const info = detectImageBytesInfo(bytes);
      const idx = mediaEntries.length + 1;
      media = {
        relId: `rIdImg${idx}`,
        mediaFileName: `image${idx}.${info.ext}`,
        bytes,
        widthPx: info.widthPx,
        heightPx: info.heightPx,
      };
      mediaEntries.push(media);
      byAsset.set(block.assetId, media);
    }

    let w = Math.max(48, media.widthPx || 320);
    let h = Math.max(48, media.heightPx || 320);
    if (w > 380) {
      h = Math.round((h * 380) / w);
      w = 380;
    }
    if (h > 480) {
      w = Math.round((w * 480) / h);
      h = 480;
    }
    const cx = Math.round(w * 9525);
    const cy = Math.round(h * 9525);
    const docPrId = seq++;
    const safeName = escapeXml(block.label || media.mediaFileName);

    bodyParts.push(
      `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="180"/></w:pPr><w:r><w:drawing>` +
        `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
          `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
          `<wp:docPr id="${docPrId}" name="${safeName}"/>` +
          `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
          `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
            `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
              `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
                `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
                `<pic:blipFill><a:blip r:embed="${media.relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
                `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
              `</pic:pic>` +
            `</a:graphicData>` +
          `</a:graphic>` +
        `</wp:inline>` +
      `</w:drawing></w:r></w:p>`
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

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      mediaEntries
        .map(
          (m) =>
            `<Relationship Id="${m.relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.mediaFileName}"/>`
        )
        .join('') +
    `</Relationships>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200"/></w:sectPr></w:body>` +
    `</w:document>`;

  return buildStoreZip([
    { name: '[Content_Types].xml', data: utf8ToUint8(contentTypesXml) },
    { name: '_rels/.rels', data: utf8ToUint8(rootRelsXml) },
    { name: 'word/document.xml', data: utf8ToUint8(documentXml) },
    { name: 'word/_rels/document.xml.rels', data: utf8ToUint8(docRelsXml) },
    { name: 'word/styles.xml', data: utf8ToUint8(stylesXml) },
    ...mediaEntries.map((m) => ({ name: `word/media/${m.mediaFileName}`, data: m.bytes })),
  ]);
}
