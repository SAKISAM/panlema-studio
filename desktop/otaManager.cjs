// 盘了嘛工作台 (Panlema Studio) Safe Electron OTA Hot-Update Manager
// Handles downloading, SHA-256 verification, path-traversal-safe extraction (.tar.gz / .zip),
// atomic active.json / current switching, and automatic rollback to built-in dist + dist-server on boot failure.

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MAX_BOOT_ATTEMPTS = 2;

function parseSemver(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .split('+')[0];
  if (!cleaned) return { numbers: [0, 0, 0], prerelease: [] };

  const dashIdx = cleaned.indexOf('-');
  const mainPart = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const prePart = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';

  const numbers = mainPart.split('.').map((seg) => {
    const n = Number.parseInt(seg, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  while (numbers.length < 3) numbers.push(0);

  const prerelease = prePart
    ? prePart
        .split('.')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return { numbers, prerelease };
}

function compareSemver(aRaw, bRaw) {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  const len = Math.max(a.numbers.length, b.numbers.length);
  for (let i = 0; i < len; i++) {
    const na = a.numbers[i] ?? 0;
    const nb = b.numbers[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const preLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < preLen; i++) {
    const pa = aPre[i];
    const pb = bPre[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const aNum = /^\d+$/.test(pa);
    const bNum = /^\d+$/.test(pb);
    if (aNum && bNum) {
      const diff = Number(pa) - Number(pb);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else {
      return pa > pb ? 1 : -1;
    }
  }
  return 0;
}

function checkOtaMinShellVersion(shellVersion, minShellVersion) {
  if (!minShellVersion || !String(minShellVersion).trim()) return true;
  return compareSemver(shellVersion, minShellVersion) >= 0;
}

function isSafeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidSha256Hex(hex) {
  return typeof hex === 'string' && /^[a-f0-9]{64}$/i.test(hex.trim());
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex').toLowerCase();
}

/**
 * Strictly validate an archive entry path against path traversal (`..`, absolute paths, Windows drive letters, null bytes).
 */
function resolveSafeDestPath(destRoot, rawEntryName) {
  const entry = String(rawEntryName || '');
  if (!entry || entry.includes('\0')) {
    throw new Error(`非法压缩包路径（空路径或含空字节）：${entry}`);
  }
  const normalizedSlash = entry.replace(/\\/g, '/');
  if (
    normalizedSlash.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedSlash) ||
    normalizedSlash.startsWith('//')
  ) {
    throw new Error(`拦截绝对路径穿越：${entry}`);
  }

  const trimmed = normalizedSlash.replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!trimmed || trimmed === '.') {
    return { skip: true, fullPath: path.resolve(destRoot), relPath: '' };
  }

  const segments = trimmed.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`拦截目录穿越（..）：${entry}`);
    }
  }

  const resolvedRoot = path.resolve(destRoot);
  const fullPath = path.resolve(resolvedRoot, ...segments);
  if (fullPath !== resolvedRoot && !fullPath.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`拦截越界解压目标：${entry}`);
  }

  return { skip: false, fullPath, relPath: segments.join('/') };
}

function parseTarOctal(buf, offset, length) {
  const slice = buf.subarray(offset, offset + length);
  // Support GNU binary base-256 size encoding if high bit set
  if (slice.length > 0 && (slice[0] & 0x80) !== 0) {
    let val = 0;
    for (let i = 1; i < slice.length; i++) {
      val = val * 256 + slice[i];
    }
    return val;
  }
  const str = slice.toString('utf8').replace(/\0.*$/, '').trim();
  if (!str) return 0;
  const parsed = Number.parseInt(str, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readTarString(buf, offset, length) {
  const slice = buf.subarray(offset, offset + length);
  const nullIdx = slice.indexOf(0);
  return (nullIdx >= 0 ? slice.subarray(0, nullIdx) : slice).toString('utf8');
}

function parsePaxHeaders(paxBuf) {
  const result = {};
  const text = paxBuf.toString('utf8');
  let pos = 0;
  while (pos < text.length) {
    const spaceIdx = text.indexOf(' ', pos);
    if (spaceIdx < 0) break;
    const len = Number.parseInt(text.slice(pos, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(spaceIdx + 1, pos + len).replace(/\n$/, '');
    const eqIdx = record.indexOf('=');
    if (eqIdx > 0) {
      result[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
    }
    pos += len;
  }
  return result;
}

/**
 * Pure-JS safe .tar.gz extractor (works identically on macOS, Windows, Linux).
 * Rejects symlinks/hardlinks and any path-traversal entry before writing to disk.
 */
function extractTarGzBuffer(gzBuffer, destDir) {
  const tarBuf = zlib.gunzipSync(gzBuffer);
  fs.mkdirSync(destDir, { recursive: true });

  const entriesToWrite = [];
  let offset = 0;
  let nextLongName = '';
  let nextPaxPath = '';

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;

    // Two consecutive zero blocks mark end of archive
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const nameField = readTarString(header, 0, 100);
    const prefixField = readTarString(header, 345, 155);
    const size = parseTarOctal(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0);
    const dataEnd = offset + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('压缩包数据截断或损坏（tar entry 越界）');
    }
    const content = tarBuf.subarray(offset, dataEnd);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;

    // GNU LongName
    if (typeFlag === 'L') {
      nextLongName = content.toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    // PAX extended header
    if (typeFlag === 'x' || typeFlag === 'g') {
      const pax = parsePaxHeaders(content);
      if (typeFlag === 'x' && pax.path) {
        nextPaxPath = pax.path;
      }
      continue;
    }

    const rawName = nextPaxPath || nextLongName || (prefixField ? `${prefixField}/${nameField}` : nameField);
    nextLongName = '';
    nextPaxPath = '';

    // Strictly reject symlinks & hardlinks
    if (typeFlag === '1' || typeFlag === '2') {
      throw new Error(`出于安全策略，OTA 热更包禁止包含符号链接/硬链接：${rawName}`);
    }

    const resolved = resolveSafeDestPath(destDir, rawName);
    if (resolved.skip) continue;

    if (typeFlag === '5' || rawName.endsWith('/')) {
      entriesToWrite.push({ isDir: true, fullPath: resolved.fullPath });
    } else if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '') {
      entriesToWrite.push({ isDir: false, fullPath: resolved.fullPath, content });
    }
  }

  for (const item of entriesToWrite) {
    if (item.isDir) {
      fs.mkdirSync(item.fullPath, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(item.fullPath), { recursive: true });
      fs.writeFileSync(item.fullPath, item.content);
    }
  }
}

/**
 * Pure-JS safe .zip extractor (supports Store=0 and Deflate=8).
 * Validates all Central Directory entries for path traversal and symlinks before writing anything.
 */
function extractZipBuffer(zipBuf, destDir) {
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minOffset; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('无效的 ZIP 热更包（找不到 EOCD 尾记录）');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  const entriesToWrite = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP 中央目录损坏');
    }
    const method = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const externalAttrs = zipBuf.readUInt32LE(cursor + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);

    const rawName = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Reject UNIX symlinks
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`出于安全策略，OTA 热更包禁止包含符号链接：${rawName}`);
    }

    const resolved = resolveSafeDestPath(destDir, rawName);
    if (resolved.skip) continue;

    if (rawName.endsWith('/')) {
      entriesToWrite.push({ isDir: true, fullPath: resolved.fullPath });
      continue;
    }

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`ZIP 本地文件头损坏：${rawName}`);
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize);

    let content;
    if (method === 0) {
      content = compressed;
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressed);
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (method=${method})：${rawName}`);
    }

    entriesToWrite.push({ isDir: false, fullPath: resolved.fullPath, content });
  }

  fs.mkdirSync(destDir, { recursive: true });
  for (const item of entriesToWrite) {
    if (item.isDir) {
      fs.mkdirSync(item.fullPath, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(item.fullPath), { recursive: true });
      fs.writeFileSync(item.fullPath, item.content);
    }
  }
}

function extractArchiveSafely(archivePath, destDir) {
  const buf = fs.readFileSync(archivePath);
  if (buf.length < 4) {
    throw new Error('热更压缩包为空或损坏');
  }
  // ZIP magic: PK\x03\x04
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    extractZipBuffer(buf, destDir);
    return 'zip';
  }
  // GZIP magic: \x1f\x8b
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    extractTarGzBuffer(buf, destDir);
    return 'tar.gz';
  }
  throw new Error('不支持的热更压缩包格式，仅支持 .tar.gz 或 .zip');
}

/**
 * Deterministic POSIX USTAR .tar.gz builder (used by scripts/build-ota-bundle.ts and unit tests).
 * entries: Array<{ name: string, content: Buffer | string }>
 */
function buildTarGzFromEntries(entries) {
  const blocks = [];

  const writeHeader = (name, size, typeFlag = '0') => {
    const header = Buffer.alloc(512, 0);
    const nameBytes = Buffer.from(name, 'utf8');
    if (nameBytes.length > 100) {
      // Emit GNU LongName header first
      const longPayload = Buffer.concat([nameBytes, Buffer.from([0])]);
      const longHdr = writeHeader('././@LongLink', longPayload.length, 'L');
      const padLen = (512 - (longPayload.length % 512)) % 512;
      blocks.push(longHdr, longPayload, Buffer.alloc(padLen, 0));
      nameBytes.subarray(0, 100).copy(header, 0);
    } else {
      nameBytes.copy(header, 0);
    }
    header.write(typeFlag === '5' ? '0000755\0' : '0000644\0', 100, 'ascii');
    header.write('0000000\0', 108, 'ascii');
    header.write('0000000\0', 116, 'ascii');
    header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 'ascii');
    header.fill(0x20, 148, 156); // spaces for checksum calculation
    header.write(typeFlag, 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    return header;
  };

  for (const entry of entries) {
    const cleanName = String(entry.name || '').replace(/\\/g, '/');
    const buf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(String(entry.content || ''), 'utf8');
    const hdr = writeHeader(cleanName, buf.length, '0');
    const padLen = (512 - (buf.length % 512)) % 512;
    blocks.push(hdr, buf, Buffer.alloc(padLen, 0));
  }

  // Two 512-byte zero blocks terminate tar archive
  blocks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function getOtaRootDir(userDataDir) {
  return path.join(userDataDir, 'ota');
}

function getActiveJsonPath(userDataDir) {
  return path.join(getOtaRootDir(userDataDir), 'active.json');
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function findOtaServerEntry(otaDir) {
  const candidates = [
    path.join(otaDir, 'dist-server', 'server', 'index.js'),
    path.join(otaDir, 'dist-server', 'index.js'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function validateOtaDirectory(otaDir) {
  const staticDir = path.join(otaDir, 'dist');
  const indexHtml = path.join(staticDir, 'index.html');
  const serverEntry = findOtaServerEntry(otaDir);
  if (!fs.existsSync(indexHtml)) {
    return { valid: false, reason: '热更包缺少 dist/index.html' };
  }
  if (!serverEntry) {
    return { valid: false, reason: '热更包缺少 dist-server/server/index.js 或 dist-server/index.js' };
  }
  return { valid: true, staticDir, serverEntry };
}

function ensureOtaRuntimeSupport(otaDir, builtinNodeModulesDir) {
  // Ensure ESM package.json so Node treats dist-server/**/*.js as ES modules
  const pkgPath = path.join(otaDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    fs.writeFileSync(pkgPath, JSON.stringify({ type: 'module', private: true }, null, 2), 'utf8');
  }

  // Ensure node_modules symlink/junction to the built-in shell's unpacked node_modules
  if (builtinNodeModulesDir && fs.existsSync(builtinNodeModulesDir)) {
    const linkPath = path.join(otaDir, 'node_modules');
    try {
      if (!fs.existsSync(linkPath)) {
        fs.symlinkSync(
          builtinNodeModulesDir,
          linkPath,
          process.platform === 'win32' ? 'junction' : 'dir'
        );
      }
    } catch {
      // Non-fatal if symlink unavailable
    }
  }
}

function updateCurrentPointer(userDataDir, stagingDir) {
  const currentLink = path.join(getOtaRootDir(userDataDir), 'current');
  try {
    const st = fs.lstatSync(currentLink);
    if (st.isSymbolicLink()) {
      fs.unlinkSync(currentLink);
    } else {
      fs.rmSync(currentLink, { recursive: true, force: true });
    }
  } catch {
    // does not exist
  }

  try {
    fs.symlinkSync(
      stagingDir,
      currentLink,
      process.platform === 'win32' ? 'junction' : 'dir'
    );
  } catch {
    // Fallback on restricted Windows environments: copy staging into current
    fs.cpSync(stagingDir, currentLink, { recursive: true, force: true });
  }
}

/**
 * Resolve whether an active, healthy OTA bundle should be booted instead of built-in resources.
 */
function resolveActiveOtaRuntime({ userDataDir, shellVersion, builtinNodeModulesDir }) {
  const activePath = getActiveJsonPath(userDataDir);
  const active = readJsonSafe(activePath);

  let otaDir = '';
  let meta = null;

  if (active && typeof active === 'object' && active.stagingDir) {
    otaDir = String(active.stagingDir);
    meta = active;
  } else {
    // Also support direct userData/ota/current/ + meta.json layout
    const currentDir = path.join(getOtaRootDir(userDataDir), 'current');
    const currentMeta = readJsonSafe(path.join(currentDir, 'meta.json'));
    if (currentMeta && typeof currentMeta === 'object') {
      otaDir = currentDir;
      meta = currentMeta;
    }
  }

  if (!otaDir || !meta || !meta.version) {
    return { useOta: false, reason: 'no_active_ota' };
  }

  if (meta.failed) {
    return { useOta: false, reason: 'previous_boot_failed', version: meta.version };
  }

  if (Number(meta.bootAttempts || 0) >= MAX_BOOT_ATTEMPTS) {
    return { useOta: false, reason: 'max_boot_attempts_exceeded', version: meta.version };
  }

  if (compareSemver(meta.version, shellVersion) <= 0) {
    return { useOta: false, reason: 'ota_not_newer_than_shell', version: meta.version };
  }

  if (!checkOtaMinShellVersion(shellVersion, meta.minShellVersion)) {
    return { useOta: false, reason: 'shell_below_min_version', version: meta.version };
  }

  const check = validateOtaDirectory(otaDir);
  if (!check.valid) {
    return { useOta: false, reason: check.reason, version: meta.version };
  }

  ensureOtaRuntimeSupport(otaDir, builtinNodeModulesDir);

  return {
    useOta: true,
    version: String(meta.version),
    otaDir,
    staticDir: check.staticDir,
    serverEntry: check.serverEntry,
    meta,
  };
}

function recordOtaBootAttempt(userDataDir, version) {
  const activePath = getActiveJsonPath(userDataDir);
  const active = readJsonSafe(activePath);
  if (!active || active.version !== version) return;
  active.bootAttempts = Number(active.bootAttempts || 0) + 1;
  active.lastBootAttemptAt = new Date().toISOString();
  atomicWriteJson(activePath, active);
}

function recordOtaBootSuccess(userDataDir, version) {
  const activePath = getActiveJsonPath(userDataDir);
  const active = readJsonSafe(activePath);
  if (!active || active.version !== version) return;
  active.bootAttempts = 0;
  active.verified = true;
  active.failed = false;
  active.lastBootError = null;
  active.lastVerifiedAt = new Date().toISOString();
  atomicWriteJson(activePath, active);
}

function recordOtaBootFailure(userDataDir, version, errorMessage) {
  const now = new Date().toISOString();
  const activePath = getActiveJsonPath(userDataDir);
  const active = readJsonSafe(activePath) || { version };
  active.failed = true;
  active.lastBootError = String(errorMessage || 'OTA 启动失败');
  active.failedAt = now;
  atomicWriteJson(activePath, active);

  // Also record failure in current/meta.json if present so direct current/ check respects rollback
  const currentMetaPath = path.join(getOtaRootDir(userDataDir), 'current', 'meta.json');
  const currentMeta = readJsonSafe(currentMetaPath);
  if (currentMeta && (!version || currentMeta.version === version)) {
    currentMeta.failed = true;
    currentMeta.lastBootError = active.lastBootError;
    currentMeta.failedAt = now;
    try {
      atomicWriteJson(currentMetaPath, currentMeta);
    } catch {
      // ignore if current dir is missing
    }
  }
}

async function downloadBundleToFile(bundleUrl, destPath, { onProgress, fetchImpl } = {}) {
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('当前运行环境缺少 fetch 能力，无法下载 OTA 更新包');
  }

  const res = await fetchFn(bundleUrl, { method: 'GET', cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`下载热更包失败 (HTTP ${res.status})`);
  }

  const totalBytes = Number(res.headers?.get?.('content-length') || 0);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(Buffer.from(value));
        received += value.byteLength;
        const pct = totalBytes > 0 ? Math.min(75, Math.round((received / totalBytes) * 75)) : 35;
        onProgress?.({
          stage: 'downloading',
          percent: pct,
          receivedBytes: received,
          totalBytes,
          message:
            totalBytes > 0
              ? `正在下载热更资源包（${Math.round((received / totalBytes) * 100)}%）...`
              : `正在下载热更资源包（${Math.round(received / 1024)} KB）...`,
        });
      }
    }
    fs.writeFileSync(destPath, Buffer.concat(chunks));
  } else {
    const arrBuf = await res.arrayBuffer();
    fs.writeFileSync(destPath, Buffer.from(arrBuf));
    onProgress?.({
      stage: 'downloading',
      percent: 75,
      receivedBytes: arrBuf.byteLength,
      totalBytes: arrBuf.byteLength,
      message: '热更资源包下载完成',
    });
  }
}

/**
 * Full OTA apply flow:
 * minShellVersion gate -> download -> strict SHA-256 verify -> traversal-safe extract into staging-<version>
 * -> validate dist/index.html + dist-server entry -> atomic active.json + current switch.
 */
async function applyOtaUpdate({
  userDataDir,
  shellVersion,
  version,
  bundleUrl,
  sha256,
  minShellVersion,
  builtinNodeModulesDir,
  onProgress,
  fetchImpl,
}) {
  const cleanVersion = String(version || '').trim().replace(/^[vV]/, '');
  if (!cleanVersion) {
    throw new Error('缺少有效的热更新版本号');
  }
  if (!checkOtaMinShellVersion(shellVersion, minShellVersion)) {
    throw new Error(
      `当前客户端壳版本 v${shellVersion} 低于热更最低要求 v${minShellVersion}，请下载完整安装包升级`
    );
  }
  if (!isSafeHttpUrl(bundleUrl)) {
    throw new Error('无效的热更包下载地址（仅允许 http/https）');
  }
  if (!isValidSha256Hex(sha256)) {
    throw new Error('热更清单缺少合法的 64 位 SHA-256 校验值，已拒绝安装');
  }

  const expectedHash = sha256.trim().toLowerCase();
  const otaRoot = getOtaRootDir(userDataDir);
  fs.mkdirSync(otaRoot, { recursive: true });

  const safeVerSlug = cleanVersion.replace(/[^a-zA-Z0-9._-]/g, '_');
  const tmpBundlePath = path.join(otaRoot, `tmp-${safeVerSlug}-${Date.now()}.bundle`);
  const stagingDir = path.join(otaRoot, `staging-${safeVerSlug}`);

  try {
    onProgress?.({ stage: 'downloading', percent: 5, message: `开始下载 v${cleanVersion} 热更资源包...` });
    await downloadBundleToFile(bundleUrl, tmpBundlePath, { onProgress, fetchImpl });

    onProgress?.({ stage: 'verifying', percent: 80, message: '正在执行 SHA-256 安全完整性校验...' });
    const actualHash = sha256File(tmpBundlePath);
    if (actualHash !== expectedHash) {
      throw new Error(
        `热更包 SHA-256 校验失败（期望 ${expectedHash.slice(0, 12)}...，实际 ${actualHash.slice(0, 12)}...），已拒绝并清理文件`
      );
    }

    onProgress?.({ stage: 'extracting', percent: 88, message: '校验通过，正在安全解压前后端资源...' });
    fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.mkdirSync(stagingDir, { recursive: true });
    extractArchiveSafely(tmpBundlePath, stagingDir);

    const validated = validateOtaDirectory(stagingDir);
    if (!validated.valid) {
      throw new Error(`热更包结构不完整：${validated.reason}`);
    }

    const now = new Date().toISOString();
    const meta = {
      version: cleanVersion,
      sha256: expectedHash,
      minShellVersion: minShellVersion || '',
      shellVersion: String(shellVersion || ''),
      installedAt: now,
      failed: false,
    };
    atomicWriteJson(path.join(stagingDir, 'meta.json'), meta);
    ensureOtaRuntimeSupport(stagingDir, builtinNodeModulesDir);

    onProgress?.({ stage: 'activating', percent: 95, message: '正在原子切换生效版本...' });
    updateCurrentPointer(userDataDir, stagingDir);
    atomicWriteJson(getActiveJsonPath(userDataDir), {
      version: cleanVersion,
      stagingDir,
      sha256: expectedHash,
      minShellVersion: minShellVersion || '',
      shellVersion: String(shellVersion || ''),
      activatedAt: now,
      bootAttempts: 0,
      verified: false,
      failed: false,
      lastBootError: null,
    });

    onProgress?.({ stage: 'ready', percent: 100, message: `v${cleanVersion} 热更新已就绪，重启后立即生效！` });
    return {
      ok: true,
      version: cleanVersion,
      stagingDir,
      sha256: expectedHash,
    };
  } catch (err) {
    // Clean up failed staging dir cleanly
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    throw err;
  } finally {
    // Always remove temporary downloaded bundle
    try {
      if (fs.existsSync(tmpBundlePath)) fs.unlinkSync(tmpBundlePath);
    } catch {
      // ignore
    }
  }
}

module.exports = {
  compareSemver,
  checkOtaMinShellVersion,
  isSafeHttpUrl,
  isValidSha256Hex,
  sha256Buffer,
  sha256File,
  resolveSafeDestPath,
  extractTarGzBuffer,
  extractZipBuffer,
  extractArchiveSafely,
  buildTarGzFromEntries,
  findOtaServerEntry,
  validateOtaDirectory,
  resolveActiveOtaRuntime,
  recordOtaBootAttempt,
  recordOtaBootSuccess,
  recordOtaBootFailure,
  applyOtaUpdate,
  getOtaRootDir,
  getActiveJsonPath,
};
