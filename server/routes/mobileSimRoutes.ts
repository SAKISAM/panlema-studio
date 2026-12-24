import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { db } from '../db.js';
import { getLicenseStatus } from '../services/license.js';

export const mobileSimRoutesRouter = Router();

function isLoopbackRequest(req: Request): boolean {
  const addr = String(req.socket.remoteAddress || req.ip || '').trim();
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1' ||
    addr.startsWith('127.')
  );
}

function assertExternalSafeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid target URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are permitted');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Private/loopback hosts are not permitted in mobile simulator proxy');
  }
  return parsed;
}

function getMobileSimTempDir(): string {
  const dir = path.join(os.tmpdir(), 'panlema-mobile-sim-transfer');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveSafeSimTempFile(rawPath: string): string | null {
  try {
    const base = fs.realpathSync(getMobileSimTempDir());
    const candidate = path.resolve(rawPath);
    const parentReal = fs.realpathSync(path.dirname(candidate));
    if (parentReal === base || parentReal.startsWith(base + path.sep)) {
      return path.join(parentReal, path.basename(candidate));
    }
  } catch {
    // ignore
  }
  return null;
}

function extractSetCookies(headers: Headers): string[] {
  if (typeof (headers as any).getSetCookie === 'function') {
    const arr = (headers as any).getSetCookie();
    if (Array.isArray(arr)) return arr;
  }
  const raw = headers.get('set-cookie');
  return raw ? raw.split(/,(?=\s*[A-Za-z0-9_-]+=)/) : [];
}

function isDriveCookieHost(driveType: string | undefined, hostname: string): boolean {
  const h = (hostname || '').toLowerCase();
  if (!h) return false;
  if (driveType === 'quark') return h === 'quark.cn' || h.endsWith('.quark.cn');
  if (driveType === 'uc') return h === 'uc.cn' || h.endsWith('.uc.cn');
  if (driveType === 'baidu') {
    return (
      h === 'baidu.com' ||
      h.endsWith('.baidu.com') ||
      h === 'baidupcs.com' ||
      h.endsWith('.baidupcs.com')
    );
  }
  return false;
}

function mergeCookieString(baseCookie: string, setCookies: string[]): string {
  if (setCookies.length === 0) return baseCookie;
  const jar = new Map<string, string>();
  for (const seg of (baseCookie || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      const k = seg.slice(0, idx).trim();
      const v = seg.slice(idx + 1).trim();
      if (k) jar.set(k, v);
    }
  }
  for (const sc of setCookies) {
    const first = String(sc || '').split(';', 1)[0] || '';
    const idx = first.indexOf('=');
    if (idx > 0) {
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
      if (k && v) jar.set(k, v);
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

mobileSimRoutesRouter.use('/mobile-sim', (req: Request, res: Response, next: NextFunction) => {
  if (!isLoopbackRequest(req)) {
    res.status(403).json({ error: 'Mobile simulator bridge is restricted to localhost' });
    return;
  }
  next();
});

// 1. Native HTTP Proxy (mirrors PanlemaNativePlugin.httpRequest 1:1)
mobileSimRoutesRouter.post('/mobile-sim/http', async (req: Request, res: Response) => {
  const {
    url,
    method = 'GET',
    headers = {},
    body,
    bodyBase64,
    responseType = 'text',
    followRedirects = true,
    timeoutMs = 15000,
  } = req.body || {};

  try {
    const parsed = assertExternalSafeUrl(String(url || ''));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(3000, Number(timeoutMs || 15000)));
    try {
      const reqHeaders: Record<string, string> = {};
      if (headers && typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          if (k && v !== undefined && v !== null) {
            reqHeaders[k] = String(v);
          }
        }
      }

      const upperMethod = String(method || 'GET').toUpperCase();
      let payload: Buffer | string | undefined;
      if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
        if (typeof bodyBase64 === 'string' && bodyBase64.length > 0) {
          const commaIdx = bodyBase64.indexOf(',');
          const rawB64 =
            bodyBase64.startsWith('data:') && commaIdx > 0
              ? bodyBase64.slice(commaIdx + 1)
              : bodyBase64;
          payload = Buffer.from(rawB64, 'base64');
        } else if (typeof body === 'string') {
          payload = body;
        }
      }

      const upstream = await fetch(parsed.toString(), {
        method: upperMethod,
        headers: reqHeaders,
        body: payload as any,
        redirect: followRedirects === false ? 'manual' : 'follow',
        signal: controller.signal,
      });

      const arrBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      const respHeaders: Record<string, string> = {};
      upstream.headers.forEach((v, k) => {
        respHeaders[k.toLowerCase()] = v;
      });
      const setCookies = extractSetCookies(upstream.headers);

      res.json({
        status: upstream.status,
        ok: upstream.status >= 200 && upstream.status < 300,
        finalUrl: upstream.url || parsed.toString(),
        headers: respHeaders,
        setCookies,
        data: responseType === 'base64' ? buf.toString('base64') : buf.toString('utf8'),
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Mobile sim HTTP failed' });
  }
});

// 2. Streaming Disk Download (mirrors PanlemaNativePlugin.downloadToTempFile 1:1)
mobileSimRoutesRouter.post('/mobile-sim/download-temp', async (req: Request, res: Response) => {
  const {
    url,
    headers = {},
    driveType = 'quark',
    blockSize = 4 * 1024 * 1024,
    timeoutMs = 60000,
  } = req.body || {};

  let outPath = '';
  try {
    let currentUrl = assertExternalSafeUrl(String(url || '')).toString();
    const safeBlockSize = Number(blockSize) >= 256 * 1024 ? Number(blockSize) : 4 * 1024 * 1024;
    let activeCookie = String(headers.Cookie || headers.cookie || '').trim();
    const baseUa = String(headers['User-Agent'] || headers['user-agent'] || '');
    const baseReferer = String(headers.Referer || headers.referer || '');
    const baseOrigin = String(headers.Origin || headers.origin || '');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(15000, Number(timeoutMs || 60000)));
    try {
      let upstream: globalThis.Response | null = null;
      for (let hop = 0; hop <= 6; hop++) {
        const hopUrl = assertExternalSafeUrl(currentUrl);
        const reqHeaders: Record<string, string> = { 'Accept-Encoding': 'identity' };
        if (baseUa) reqHeaders['User-Agent'] = baseUa;
        if (hop === 0 || isDriveCookieHost(driveType, hopUrl.hostname)) {
          if (activeCookie) reqHeaders.Cookie = activeCookie;
          if (baseReferer) reqHeaders.Referer = baseReferer;
          if (baseOrigin) reqHeaders.Origin = baseOrigin;
        }
        const hopRes = await fetch(hopUrl.toString(), {
          method: 'GET',
          headers: reqHeaders,
          redirect: 'manual',
          signal: controller.signal,
        });
        activeCookie = mergeCookieString(activeCookie, extractSetCookies(hopRes.headers));
        if ([301, 302, 303, 307, 308].includes(hopRes.status)) {
          const loc = hopRes.headers.get('location');
          await hopRes.body?.cancel().catch(() => {});
          if (!loc) {
            upstream = hopRes;
            break;
          }
          currentUrl = new URL(loc, hopUrl.toString()).toString();
          continue;
        }
        upstream = hopRes;
        break;
      }

      if (!upstream || upstream.status < 200 || upstream.status >= 300 || !upstream.body) {
        const status = upstream?.status || 502;
        const txt = upstream ? (await upstream.text().catch(() => '')).slice(0, 180) : '';
        res.json({
          ok: false,
          status,
          tempPath: '',
          sizeBytes: 0,
          md5: '',
          sha1: '',
          blockMd5List: [],
          error: txt ? `HTTP ${status}: ${txt}` : `HTTP ${status}`,
        });
        return;
      }

      outPath = path.join(
        getMobileSimTempDir(),
        `sim_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.part`
      );
      const ws = fs.createWriteStream(outPath);
      const fullMd5 = crypto.createHash('md5');
      const fullSha1 = crypto.createHash('sha1');
      let blockMd5 = crypto.createHash('md5');
      const blockMd5List: string[] = [];
      let totalDownloaded = 0;
      let currentBlockBytes = 0;

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        if (!ws.write(buf)) {
          await new Promise<void>((resolve) => ws.once('drain', resolve));
        }
        fullMd5.update(buf);
        fullSha1.update(buf);
        totalDownloaded += buf.length;

        let pos = 0;
        while (pos < buf.length) {
          const take = Math.min(safeBlockSize - currentBlockBytes, buf.length - pos);
          blockMd5.update(buf.subarray(pos, pos + take));
          currentBlockBytes += take;
          pos += take;
          if (currentBlockBytes === safeBlockSize) {
            blockMd5List.push(blockMd5.digest('hex'));
            blockMd5 = crypto.createHash('md5');
            currentBlockBytes = 0;
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });

      if (currentBlockBytes > 0 || totalDownloaded === 0) {
        blockMd5List.push(blockMd5.digest('hex'));
      }

      res.json({
        ok: true,
        status: upstream.status,
        tempPath: outPath,
        sizeBytes: totalDownloaded,
        md5: fullMd5.digest('hex'),
        sha1: fullSha1.digest('hex'),
        blockMd5List,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    if (outPath && fs.existsSync(outPath)) {
      try {
        fs.unlinkSync(outPath);
      } catch {
        // ignore
      }
    }
    res.status(502).json({ error: err?.message || 'Mobile sim stream download failed' });
  }
});

// 3. Streaming Chunk Upload (mirrors PanlemaNativePlugin.uploadTempFileChunk 1:1)
mobileSimRoutesRouter.post('/mobile-sim/upload-chunk', async (req: Request, res: Response) => {
  const {
    tempPath,
    offset = 0,
    length = 0,
    url,
    method = 'PUT',
    mode = 'raw',
    fileName = 'chunk.bin',
    mimeType = 'application/octet-stream',
    headers = {},
    timeoutMs = 60000,
  } = req.body || {};

  try {
    const safeFile = resolveSafeSimTempFile(String(tempPath || ''));
    if (!safeFile || !fs.existsSync(safeFile)) {
      res.status(400).json({ error: 'Temp file not found' });
      return;
    }
    const targetUrl = assertExternalSafeUrl(String(url || '')).toString();
    const stat = fs.statSync(safeFile);
    const start = Math.max(0, Number(offset || 0));
    const actualLen = Math.max(0, Math.min(Number(length || 0), stat.size - start));

    const handle = await fs.promises.open(safeFile, 'r');
    let chunkBuf: Buffer;
    try {
      chunkBuf = Buffer.alloc(actualLen);
      const { bytesRead } = await handle.read(chunkBuf, 0, actualLen, start);
      if (bytesRead < actualLen) {
        chunkBuf = chunkBuf.subarray(0, bytesRead);
      }
    } finally {
      await handle.close();
    }

    const reqHeaders: Record<string, string> = {};
    if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers)) {
        if (!k || v === undefined || v === null) continue;
        if (mode === 'multipart' && k.toLowerCase() === 'content-type') continue;
        reqHeaders[k] = String(v);
      }
    }

    let bodyPayload: any = new Uint8Array(chunkBuf);
    if (mode === 'multipart') {
      const formData = new FormData();
      formData.append('file', new Blob([new Uint8Array(chunkBuf)], { type: mimeType }), fileName);
      bodyPayload = formData;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(15000, Number(timeoutMs || 60000)));
    try {
      const upstream = await fetch(targetUrl, {
        method: String(method || 'PUT').toUpperCase(),
        headers: reqHeaders,
        body: bodyPayload,
        signal: controller.signal,
      });
      const text = await upstream.text();
      const respHeaders: Record<string, string> = {};
      upstream.headers.forEach((v, k) => {
        respHeaders[k.toLowerCase()] = v;
      });
      res.json({
        ok: upstream.status >= 200 && upstream.status < 300,
        status: upstream.status,
        headers: respHeaders,
        data: text,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Mobile sim chunk upload failed' });
  }
});

// 4. Delete Temp File
mobileSimRoutesRouter.post('/mobile-sim/delete-temp', (req: Request, res: Response) => {
  const safeFile = resolveSafeSimTempFile(String(req.body?.tempPath || ''));
  let deleted = false;
  if (safeFile && fs.existsSync(safeFile)) {
    try {
      fs.unlinkSync(safeFile);
      deleted = true;
    } catch {
      // ignore
    }
  }
  res.json({ deleted });
});

// 5. Read Desktop Logged-in Real Accounts & VIP Status for 1-Click Mobile Simulator Import
mobileSimRoutesRouter.get('/mobile-sim/desktop-snapshot', (_req: Request, res: Response) => {
  const collectedAccounts: Array<{
    id: string;
    name: string;
    driveType: string;
    mode: 'real';
    cookie: string;
    status: 'online' | 'expired';
    statusMessage: string;
    nickname: string;
    usedBytes: number;
    totalBytes: number;
    hasCookie: boolean;
    createdAt: string;
    updatedAt: string;
    sourceLabel: string;
  }> = [];

  const seenDriveNicks = new Set<string>();
  let desktopVip = getLicenseStatus();

  const harvestFromDb = (sqliteDb: DatabaseSync, sourceLabel: string) => {
    try {
      const rows = sqliteDb
        .prepare(
          `SELECT id, name, drive_type, mode, cookie, status, status_message, nickname, used_bytes, total_bytes, created_at, updated_at
           FROM accounts
           WHERE mode = 'real' AND LENGTH(TRIM(COALESCE(cookie, ''))) > 10
           ORDER BY CASE WHEN status = 'online' THEN 0 ELSE 1 END, updated_at DESC`
        )
        .all() as any[];

      for (const r of rows) {
        const key = `${r.drive_type}::${r.nickname || r.name}`;
        if (seenDriveNicks.has(key)) continue;
        seenDriveNicks.add(key);
        collectedAccounts.push({
          id: String(r.id),
          name: String(r.name || ''),
          driveType: String(r.drive_type || 'quark'),
          mode: 'real',
          cookie: String(r.cookie || ''),
          status: r.status === 'online' ? 'online' : 'expired',
          statusMessage: String(r.status_message || '从电脑端同步'),
          nickname: String(r.nickname || ''),
          usedBytes: Number(r.used_bytes || 0),
          totalBytes: Number(r.total_bytes || 0),
          hasCookie: true,
          createdAt: String(r.created_at || new Date().toISOString()),
          updatedAt: String(r.updated_at || new Date().toISOString()),
          sourceLabel,
        });
      }

      if (!desktopVip.isVip) {
        const licRow = sqliteDb
          .prepare(`SELECT value FROM kv_settings WHERE key = 'license_state' LIMIT 1`)
          .get() as { value?: string } | undefined;
        if (licRow?.value) {
          const parsed = JSON.parse(licRow.value);
          if (parsed?.tier === 'vip') {
            desktopVip = {
              ...desktopVip,
              tier: 'vip',
              isVip: true,
              activatedAt: parsed.activatedAt || new Date().toISOString(),
              codeMasked: parsed.codeMasked || 'P******IP',
              expiresAt: parsed.expiresAt || null,
              source: parsed.source || 'activation_code',
            };
          }
        }
      }
    } catch {
      // ignore missing table
    }
  };

  // 1) Current workspace DB
  harvestFromDb(db, '当前本地服务');

  // 2) Installed macOS / Windows Electron Desktop App userData DBs
  const home = os.homedir();
  const electronDbCandidates = [
    path.join(home, 'Library', 'Application Support', 'panlema-studio', 'panlema-studio.db'),
    path.join(home, 'Library', 'Application Support', '盘了嘛工作台', 'panlema-studio.db'),
    path.join(home, 'Library', 'Application Support', 'Panlema Studio', 'panlema-studio.db'),
    path.join(home, 'AppData', 'Roaming', 'panlema-studio', 'panlema-studio.db'),
  ];

  for (const candidate of electronDbCandidates) {
    if (fs.existsSync(candidate)) {
      try {
        const extDb = new DatabaseSync(candidate, { open: true });
        try {
          harvestFromDb(extDb, '已安装电脑桌面客户端');
        } finally {
          extDb.close();
        }
      } catch {
        // ignore locked/unreadable DB
      }
    }
  }

  res.json({
    ok: true,
    vip: desktopVip,
    accounts: collectedAccounts,
  });
});
