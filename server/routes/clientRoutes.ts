import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { BrowserSyncResponse, ExtensionDownloadInfo } from '../../shared/types.js';
import { countRealAccounts, db, genId } from '../db.js';
import { isVipActivated, sendVipRequired } from '../services/license.js';
import { DRIVE_NAMES } from '../utils/linkParser.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, toDriveAccount, type AccountRow } from '../services/pipeline.js';

export const clientRoutesRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

const EXTENSION_PLATFORMS = [
  { id: 'mp', name: '微信公众号', editorUrl: 'https://mp.weixin.qq.com/' },
  { id: 'zhihu', name: '知乎专栏', editorUrl: 'https://zhuanlan.zhihu.com/write' },
  { id: 'weibo', name: '新浪微博', editorUrl: 'https://weibo.com/' },
  { id: 'baiduTieba', name: '百度贴吧', editorUrl: 'https://tieba.baidu.com/' },
  { id: 'bilibili', name: 'B站专栏', editorUrl: 'https://member.bilibili.com/platform/upload/text/edit' },
  { id: 'xiaohongshu', name: '小红书创作平台', editorUrl: 'https://creator.xiaohongshu.com/publish/publish' },
];

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ROUTES_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ZIP_NAME = 'panlema-assistant-extension.zip';

function getExtensionPaths() {
  const cwd = process.cwd();
  const zipCandidates: string[] = [];

  if (process.env.PANLEMA_EXTENSION_ZIP) {
    zipCandidates.push(path.resolve(process.env.PANLEMA_EXTENSION_ZIP));
  }
  if (process.env.PANLEMA_ARTIFACTS_DIR) {
    zipCandidates.push(path.resolve(process.env.PANLEMA_ARTIFACTS_DIR, EXTENSION_ZIP_NAME));
  }

  zipCandidates.push(
    path.resolve(cwd, 'artifacts', EXTENSION_ZIP_NAME),
    // Packaged Electron app: Contents/Resources/app.asar.unpacked/dist-server/server/routes -> Contents/Resources/artifacts
    path.resolve(ROUTES_DIR, '..', '..', '..', '..', 'artifacts', EXTENSION_ZIP_NAME),
    // Built Node server: <repo>/dist-server/server/routes -> <repo>/artifacts
    path.resolve(ROUTES_DIR, '..', '..', '..', 'artifacts', EXTENSION_ZIP_NAME),
    // Dev tsx server: <repo>/server/routes -> <repo>/artifacts
    path.resolve(ROUTES_DIR, '..', '..', 'artifacts', EXTENSION_ZIP_NAME)
  );

  const zipPath = zipCandidates.find((p) => fs.existsSync(p)) || zipCandidates[0];

  const rootCandidates = [
    cwd,
    path.resolve(ROUTES_DIR, '..', '..', '..'),
    path.resolve(ROUTES_DIR, '..', '..'),
  ];
  const distManifestPath =
    rootCandidates
      .map((r) => path.resolve(r, 'extension', 'dist', 'manifest.json'))
      .find((p) => fs.existsSync(p)) || path.resolve(cwd, 'extension', 'dist', 'manifest.json');
  const srcManifestPath =
    rootCandidates
      .map((r) => path.resolve(r, 'extension', 'manifest.json'))
      .find((p) => fs.existsSync(p)) || path.resolve(cwd, 'extension', 'manifest.json');

  return {
    zipPath,
    distManifestPath,
    srcManifestPath,
  };
}

// ── 1. Browser Extension Cookie Sync (Idempotent Upsert, Zero Cookie Leak) ───
clientRoutesRouter.post(
  '/accounts/browser-sync',
  wrap(async (req, res) => {
    const providerRaw = String(req.body?.provider || '').trim().toLowerCase();
    const cookie = String(req.body?.cookie || '').trim();
    const alias = String(req.body?.alias || '').trim();

    if (providerRaw !== 'quark' && providerRaw !== 'baidu') {
      throw new FriendlyError('浏览器登录态一键同步目前支持「夸克网盘 (quark)」和「百度网盘 (baidu)」', 400);
    }

    if (!cookie || !cookie.includes('=') || cookie.length < 10) {
      throw new FriendlyError(
        `未检测到有效的${DRIVE_NAMES[providerRaw]}浏览器登录 Cookie，请先在当前浏览器登录${DRIVE_NAMES[providerRaw]}网页版再点同步`,
        400
      );
    }

    const provider = providerRaw as 'quark' | 'baidu';
    const verifyRes =
      provider === 'quark'
        ? await quarkAdapter.verifyAccount(cookie)
        : await baiduAdapter.verifyAccount(cookie);

    const existingRealRows = db
      .prepare("SELECT * FROM accounts WHERE drive_type = ? AND mode = 'real' ORDER BY updated_at DESC")
      .all(provider) as unknown as AccountRow[];

    const now = new Date().toISOString();

    if (verifyRes.ok) {
      const verifiedNickname = verifyRes.nickname || `${DRIVE_NAMES[provider]}用户`;
      const targetName = alias || `${DRIVE_NAMES[provider]}·${verifiedNickname}`;

      // Idempotent match: same nickname, or same custom alias, or single existing real account for this drive
      const match =
        existingRealRows.find((r) => r.nickname === verifiedNickname) ||
        existingRealRows.find((r) => alias && r.name === alias) ||
        (existingRealRows.length === 1 ? existingRealRows[0] : undefined);

      if (match) {
        db.prepare(
          `UPDATE accounts
           SET cookie = ?, status = 'online', status_message = ?, nickname = ?,
               used_bytes = ?, total_bytes = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          cookie,
          verifyRes.message || '浏览器插件一键同步在线',
          verifiedNickname,
          verifyRes.usedBytes,
          verifyRes.totalBytes,
          now,
          match.id
        );
        const updated = getAccountRow(match.id)!;
        const payload: BrowserSyncResponse = {
          ok: true,
          verified: true,
          action: 'updated',
          provider,
          account: toDriveAccount(updated),
          message: `已一键刷新「${updated.name}」的浏览器登录态并测活成功！`,
        };
        res.json(payload);
        return;
      }

      if (countRealAccounts() >= 1 && !isVipActivated()) {
        sendVipRequired(res, '多网盘不限账号');
        return;
      }

      const id = genId('acc');
      db.prepare(
        `INSERT INTO accounts (
          id, name, drive_type, mode, cookie, status, status_message,
          nickname, used_bytes, total_bytes, created_at, updated_at
        ) VALUES (?, ?, ?, 'real', ?, 'online', ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        targetName,
        provider,
        cookie,
        verifyRes.message || '浏览器插件一键同步在线',
        verifiedNickname,
        verifyRes.usedBytes,
        verifyRes.totalBytes,
        now,
        now
      );
      const created = getAccountRow(id)!;
      const payload: BrowserSyncResponse = {
        ok: true,
        verified: true,
        action: 'created',
        provider,
        account: toDriveAccount(created),
        message: `已自动接入并测活「${created.name}」，免抄 Cookie 立即可以转链！`,
      };
      res.status(201).json(payload);
      return;
    }

    // Verification failed (cookie expired or invalid):
    // Protect any existing ONLINE real account from being overwritten by a stale browser cookie!
    const existingOnline = existingRealRows.find((r) => r.status === 'online');
    if (existingOnline) {
      const payload: BrowserSyncResponse = {
        ok: false,
        verified: false,
        action: 'skipped',
        provider,
        account: toDriveAccount(existingOnline),
        message: `浏览器中的${DRIVE_NAMES[provider]}登录态已过期，已安全保留你原有的在线账号「${existingOnline.name}」，请先在网页端重新登录后再同步`,
      };
      res.json(payload);
      return;
    }

    // No existing online real account: idempotently upsert an expired placeholder record (never returning raw cookie)
    const fallbackName = alias || `浏览器同步·${DRIVE_NAMES[provider]}`;
    const existingExpired =
      existingRealRows.find((r) => r.name === fallbackName) || existingRealRows[0];

    if (existingExpired) {
      db.prepare(
        `UPDATE accounts
         SET cookie = ?, status = 'expired', status_message = ?, updated_at = ?
         WHERE id = ?`
      ).run(cookie, verifyRes.message || '浏览器登录态已失效，请重新登录', now, existingExpired.id);
      const updated = getAccountRow(existingExpired.id)!;
      const payload: BrowserSyncResponse = {
        ok: false,
        verified: false,
        action: 'updated',
        provider,
        account: toDriveAccount(updated),
        message: verifyRes.message || '浏览器登录态校验未通过，请重新登录网页版后再同步',
      };
      res.json(payload);
      return;
    }

    if (countRealAccounts() >= 1 && !isVipActivated()) {
      sendVipRequired(res, '多网盘不限账号');
      return;
    }

    const id = genId('acc');
    db.prepare(
      `INSERT INTO accounts (
        id, name, drive_type, mode, cookie, status, status_message,
        nickname, used_bytes, total_bytes, created_at, updated_at
      ) VALUES (?, ?, ?, 'real', ?, 'expired', ?, ?, 0, 0, ?, ?)`
    ).run(
      id,
      fallbackName,
      provider,
      cookie,
      verifyRes.message || '浏览器登录态已失效，请重新登录',
      `${DRIVE_NAMES[provider]}未登录`,
      now,
      now
    );
    const created = getAccountRow(id)!;
    const payload: BrowserSyncResponse = {
      ok: false,
      verified: false,
      action: 'created',
      provider,
      account: toDriveAccount(created),
      message: verifyRes.message || '浏览器登录态校验未通过，请重新登录网页版后再同步',
    };
    res.json(payload);
  })
);

// ── 2. Extension Package Info ────────────────────────────────────────────────
clientRoutesRouter.get('/downloads/extension-info', (_req, res) => {
  const { zipPath, distManifestPath, srcManifestPath } = getExtensionPaths();
  const manifestPath = fs.existsSync(distManifestPath) ? distManifestPath : srcManifestPath;

  let name = '盘了嘛助手 · 转链与多平台同步';
  let version = '1.0.0';
  let manifestVersion = 3;

  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      name = String(parsed.name || name);
      version = String(parsed.version || version);
      manifestVersion = Number(parsed.manifest_version || 3);
    } catch {
      // keep defaults
    }
  }

  let available = false;
  let sizeBytes = 0;
  let updatedAt: string | null = null;

  if (fs.existsSync(zipPath)) {
    const stat = fs.statSync(zipPath);
    if (stat.isFile() && stat.size > 0) {
      available = true;
      sizeBytes = stat.size;
      updatedAt = stat.mtime.toISOString();
    }
  }

  const info: ExtensionDownloadInfo = {
    available,
    name,
    version,
    manifestVersion,
    fileName: 'panlema-assistant-extension.zip',
    sizeBytes,
    sizeLabel: formatFileSize(sizeBytes),
    updatedAt,
    downloadUrl: '/api/downloads/extension',
    supportedBrowsers: ['Google Chrome', 'Microsoft Edge (免翻墙直装)'],
    supportedDrives: [
      { id: 'quark', name: '夸克网盘' },
      { id: 'baidu', name: '百度网盘' },
    ],
    supportedPlatforms: EXTENSION_PLATFORMS,
  };

  res.json(info);
});

// ── 3. Extension Offline Zip Stream Download ─────────────────────────────────
clientRoutesRouter.get('/downloads/extension', (_req, res, next) => {
  const { zipPath } = getExtensionPaths();
  if (!fs.existsSync(zipPath)) {
    next(new FriendlyError('插件离线包尚未生成，请先运行 npm run build:extension 构建插件包', 404));
    return;
  }

  const stat = fs.statSync(zipPath);
  if (!stat.isFile() || stat.size === 0) {
    next(new FriendlyError('插件离线包文件异常，请重新运行 npm run build:extension', 404));
    return;
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="panlema-assistant-extension.zip"');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'no-cache');

  const stream = fs.createReadStream(zipPath);
  stream.on('error', (err) => next(err));
  stream.pipe(res);
});
