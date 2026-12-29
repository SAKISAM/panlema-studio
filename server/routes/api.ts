import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  DriveFileItem,
  DriveType,
  PipelineRunRequest,
  ShareRecord,
  ShareStatus,
  TaskRecord,
} from '../../shared/types.js';
import { countRealAccounts, db, genId, getSettings, hasRealAccounts, updateSettings } from '../db.js';
import {
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
  isVipActivated,
  requireVip,
  sendVipRequired,
} from '../services/license.js';
import { detectDriveFromUrl, DRIVE_NAMES, parseLinksFromText } from '../utils/linkParser.js';
import { buildRenamePreview, cleanFileName, detectAdFile } from '../utils/adCleaner.js';
import { SPEED_PROFILES } from '../utils/speedProfile.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import * as ucAdapter from '../adapters/uc.js';
import { checkRealShareLink } from '../adapters/linkCheck.js';
import { FriendlyError } from '../adapters/types.js';
import { startCrossTransferJob } from '../services/crossTransferEngine.js';
import {
  getAccountRow,
  runFourInOnePipeline,
  saveTaskRecord,
  toDriveAccount,
  type AccountRow,
} from '../services/pipeline.js';
import {
  cancelQrLoginSession,
  createQrLoginSession,
  getQrLoginStatus,
} from '../services/qrLogin.js';
import { rowToSyncTask, runSyncTaskOnce } from '../services/syncEngine.js';
import { resolvePromoItemsToInsert } from '../services/promoAssets.js';
import { filesExtraRouter } from './filesExtra.js';
import { transferExtraRouter } from './transferExtra.js';
import { toolsRouter } from './toolsRoutes.js';
import { sharesExtraRouter } from './sharesExtra.js';
import { followAndLibraryRouter } from './followAndLibrary.js';
import { aiAndSystemRouter } from './aiAndSystem.js';
import { pushRouter } from './pushRoutes.js';
import { pushQqAndBulkRouter } from './pushQqAndBulkRoutes.js';
import { clientRoutesRouter } from './clientRoutes.js';
import { mobileSimRoutesRouter } from './mobileSimRoutes.js';
import { APP_VERSION } from '../utils/appVersion.js';

export const apiRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ── Health ───────────────────────────────────────────────────────────────────
apiRouter.get('/health', (_req, res) => {
  const accounts = (db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number }).cnt;
  const shares = (db.prepare('SELECT COUNT(*) as cnt FROM shares').get() as { cnt: number }).cnt;
  res.json({
    ok: true,
    app: '盘了嘛工作台',
    brand: 'Panlema Studio',
    version: APP_VERSION,
    accounts,
    shares,
    timestamp: new Date().toISOString(),
  });
});

// ── License / Free & VIP Activation ──────────────────────────────────────────
apiRouter.get('/license/status', (_req, res) => {
  res.json(getLicenseStatus());
});

apiRouter.post(
  '/license/activate',
  wrap(async (req, res) => {
    const code = String(req.body?.code || '');
    const result = await activateLicense(code);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      ...result.status,
      message: result.message,
    });
  })
);

apiRouter.post('/license/deactivate', (_req, res) => {
  const status = deactivateLicense();
  res.json({
    ok: true,
    ...status,
    message: '已取消本地 VIP 激活状态，恢复免费版',
  });
});

// ── 1. Link Parser & 4-in-1 Pipeline ─────────────────────────────────────────
apiRouter.post('/parse-links', (req, res) => {
  const text = String(req.body?.text || '');
  const links = parseLinksFromText(text);
  res.json({ links, count: links.length });
});

apiRouter.post(
  '/pipeline/run',
  wrap(async (req, res) => {
    const body = req.body as PipelineRunRequest;
    const insertPromo = body?.options?.insertPromo !== false;
    if (insertPromo && !isVipActivated()) {
      const settings = getSettings();
      const effectivePromoMode = body?.options?.promoMode || settings.promoInsertMode || 'text';
      const hasExplicitImages =
        Array.isArray(body?.options?.promoImageAssetIds) && body.options.promoImageAssetIds.length > 0;
      if (effectivePromoMode === 'image' || effectivePromoMode === 'both' || hasExplicitImages) {
        sendVipRequired(res, '图片广告植入');
        return;
      }
    }
    const result = await runFourInOnePipeline(body);
    res.json(result);
  })
);

// ── 2. Accounts & File Browser ───────────────────────────────────────────────
apiRouter.get('/accounts', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM accounts ORDER BY created_at ASC')
    .all() as unknown as AccountRow[];
  res.json({ accounts: rows.map(toDriveAccount) });
});

apiRouter.post(
  '/accounts/qr/create',
  wrap(async (req, res) => {
    if (countRealAccounts() >= 1 && !isVipActivated()) {
      sendVipRequired(res, '多网盘不限账号');
      return;
    }
    const provider = String(req.body?.provider || 'quark').trim().toLowerCase();
    const alias = String(req.body?.alias || '').trim();
    if (provider !== 'quark' && provider !== 'baidu') {
      throw new FriendlyError('目前支持「夸克网盘」和「百度网盘」手机扫码登录，其他网盘请切换到手动粘贴 Cookie', 400);
    }
    const session = await createQrLoginSession(provider, alias);
    res.status(201).json(session);
  })
);

apiRouter.get(
  '/accounts/qr/status/:sessionId',
  wrap(async (req, res) => {
    const sessionId = String(req.params.sessionId || '').trim();
    const alias = typeof req.query.alias === 'string' ? req.query.alias.trim() : undefined;
    if (!sessionId) {
      throw new FriendlyError('缺少二维码会话编号', 400);
    }
    const status = await getQrLoginStatus(sessionId, alias);
    res.json(status);
  })
);

apiRouter.delete('/accounts/qr/:sessionId', (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  if (sessionId) {
    cancelQrLoginSession(sessionId);
  }
  res.json({ ok: true });
});

apiRouter.post(
  '/accounts/test-cookie',
  wrap(async (req, res) => {
    const driveType = String(req.body?.driveType || 'quark') as DriveType;
    const cookie = String(req.body?.cookie || '').trim();

    if (!cookie) {
      res.json({
        ok: false,
        message: '还没有粘贴 Cookie 哦，请按照上方 3 步提示从浏览器复制进来',
      });
      return;
    }

    if (driveType === 'quark') {
      const result = await quarkAdapter.verifyAccount(cookie);
      res.json(result);
      return;
    }

    if (driveType === 'baidu') {
      const result = await baiduAdapter.verifyAccount(cookie);
      res.json(result);
      return;
    }

    if (driveType === 'uc') {
      const result = await ucAdapter.verifyAccount(cookie);
      res.json(result);
      return;
    }

    // Other drives: format validation + friendly note
    const looksValid = cookie.includes('=') && cookie.length >= 20;
    res.json({
      ok: looksValid,
      nickname: looksValid ? `${DRIVE_NAMES[driveType] || '网盘'}用户` : '',
      usedBytes: 0,
      totalBytes: 0,
      message: looksValid
        ? `Cookie 格式已识别！保存后即可用于${DRIVE_NAMES[driveType] || '网盘'}链接管理和测活`
        : '粘贴的内容看起来不太像完整的 Cookie（通常包含多组 key=value），请对照第 3 步重新复制',
    });
  })
);

apiRouter.post(
  '/accounts',
  wrap(async (req, res) => {
    const driveType = String(req.body?.driveType || 'quark') as DriveType;
    const mode = req.body?.mode === 'real' ? 'real' : 'sandbox';
    const customName = String(req.body?.name || '').trim();
    let cookie = String(req.body?.cookie || '').trim();

    if (mode === 'sandbox') {
      const id = sandbox.createSandboxAccount(driveType, customName);
      const row = getAccountRow(id)!;
      res.status(201).json({ account: toDriveAccount(row) });
      return;
    }

    if (countRealAccounts() >= 1 && !isVipActivated()) {
      sendVipRequired(res, '多网盘不限账号');
      return;
    }

    if (!cookie) {
      throw new FriendlyError('真实网盘模式需要填写 Cookie，或者点击下方「一键创建演示沙盒网盘」先体验', 400);
    }

    let nickname = `${DRIVE_NAMES[driveType] || '网盘'}用户`;
    let usedBytes = 0;
    let totalBytes = 0;
    let status: 'online' | 'expired' = 'online';
    let statusMessage = '真实账号已绑定';

    if (driveType === 'quark') {
      const check = await quarkAdapter.verifyAccount(cookie);
      if (check.ok) {
        nickname = check.nickname;
        usedBytes = check.usedBytes;
        totalBytes = check.totalBytes;
        statusMessage = check.message;
      } else {
        status = 'expired';
        statusMessage = check.message;
      }
    } else if (driveType === 'baidu') {
      baiduAdapter.clearDesktopBaiduCookieCache();
      const check = await baiduAdapter.verifyAccount(cookie);
      if (check.ok) {
        cookie = baiduAdapter.resolveDesktopBaiduCookie(cookie) || cookie;
        nickname = check.nickname;
        usedBytes = check.usedBytes;
        totalBytes = check.totalBytes;
        statusMessage = check.message;
      } else {
        status = 'expired';
        statusMessage = check.message;
      }
    } else if (driveType === 'uc') {
      const check = await ucAdapter.verifyAccount(cookie);
      if (check.ok) {
        nickname = check.nickname;
        usedBytes = check.usedBytes;
        totalBytes = check.totalBytes;
        statusMessage = check.message;
      } else {
        status = 'expired';
        statusMessage = check.message;
      }
    }

    const id = genId('acc');
    const now = new Date().toISOString();
    const accountName = customName || `我的${DRIVE_NAMES[driveType] || '网盘'}账号`;

    db.prepare(
      `INSERT INTO accounts (
        id, name, drive_type, mode, cookie, status, status_message,
        nickname, used_bytes, total_bytes, created_at, updated_at
      ) VALUES (?, ?, ?, 'real', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      accountName,
      driveType,
      cookie,
      status,
      statusMessage,
      nickname,
      usedBytes,
      totalBytes,
      now,
      now
    );

    const row = getAccountRow(id)!;
    res.status(201).json({ account: toDriveAccount(row) });
  })
);

apiRouter.post(
  '/accounts/:id/verify',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) {
      throw new FriendlyError('找不到这个网盘账号', 404);
    }

    const now = new Date().toISOString();
    if (account.mode === 'sandbox') {
      db.prepare(
        "UPDATE accounts SET status = 'online', status_message = '体验沙盒在线正常', updated_at = ? WHERE id = ?"
      ).run(now, account.id);
      const updated = getAccountRow(account.id)!;
      res.json({ ok: true, account: toDriveAccount(updated), message: '体验沙盒账号在线正常！' });
      return;
    }

    let ok = false;
    let message = '暂不支持该网盘自动在线检测';
    let nickname = account.nickname;
    let usedBytes = account.used_bytes;
    let totalBytes = account.total_bytes;

    if (account.drive_type === 'quark') {
      const r = await quarkAdapter.verifyAccount(account.cookie);
      ok = r.ok;
      message = r.message;
      if (r.ok) {
        nickname = r.nickname;
        usedBytes = r.usedBytes;
        totalBytes = r.totalBytes;
      }
    } else if (account.drive_type === 'baidu') {
      const r = await baiduAdapter.verifyAccount(account.cookie);
      ok = r.ok;
      message = r.message;
      if (r.ok) {
        const refreshed = baiduAdapter.resolveDesktopBaiduCookie(account.cookie);
        if (refreshed && refreshed !== account.cookie) {
          db.prepare('UPDATE accounts SET cookie = ?, updated_at = ? WHERE id = ?').run(refreshed, now, account.id);
        }
        nickname = r.nickname;
        usedBytes = r.usedBytes;
        totalBytes = r.totalBytes;
      }
    } else if (account.drive_type === 'uc') {
      const r = await ucAdapter.verifyAccount(account.cookie);
      ok = r.ok;
      message = r.message;
      if (r.ok) {
        nickname = r.nickname;
        usedBytes = r.usedBytes;
        totalBytes = r.totalBytes;
      }
    } else {
      ok = account.cookie.length >= 20;
      message = ok ? 'Cookie 凭证已保存' : 'Cookie 不完整，请重新粘贴';
    }

    db.prepare(
      `UPDATE accounts SET status = ?, status_message = ?, nickname = ?, used_bytes = ?, total_bytes = ?, updated_at = ?
       WHERE id = ?`
    ).run(ok ? 'online' : 'expired', message, nickname, usedBytes, totalBytes, now, account.id);

    const updated = getAccountRow(account.id)!;
    res.json({ ok, account: toDriveAccount(updated), message });
  })
);

apiRouter.delete('/accounts/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = getAccountRow(id);
  if (!existing) {
    res.status(404).json({ error: '找不到该账号' });
    return;
  }
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  res.json({ ok: true });
});

apiRouter.get(
  '/accounts/:id/files',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) {
      throw new FriendlyError('找不到这个网盘账号', 404);
    }

    const parentId = String(req.query.parentId || 'root');
    const dirPath = String(req.query.path || '/');
    const settings = getSettings();

    let files: DriveFileItem[] = [];
    if (account.mode === 'sandbox') {
      files = sandbox.listSandboxFiles(account.id, parentId);
    } else if (account.drive_type === 'quark') {
      files = await quarkAdapter.listFiles(account.cookie, account.id, parentId, dirPath);
    } else if (account.drive_type === 'baidu') {
      files = await baiduAdapter.listFiles(account.cookie, account.id, dirPath);
    } else if (account.drive_type === 'uc') {
      files = await ucAdapter.listFiles(account.cookie, account.id, parentId, dirPath);
    } else {
      throw new FriendlyError(
        `${DRIVE_NAMES[account.drive_type]}暂不支持实时目录浏览，请使用夸克或百度网盘账号`,
        400
      );
    }

    const annotated = files.map((file) => {
      const ad = detectAdFile(file, settings);
      return {
        ...file,
        isAdSuspect: ad.isAd,
        adReason: ad.reason,
      };
    });

    res.json({
      files: annotated,
      adCount: annotated.filter((f) => f.isAdSuspect).length,
    });
  })
);

apiRouter.post(
  '/accounts/:id/clean-ads',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');
    const recursive = Boolean(req.body?.recursive);
    const settings = getSettings();

    let files: DriveFileItem[] = [];
    if (account.mode === 'sandbox') {
      files = recursive
        ? sandbox.listAllSandboxFilesInSubtree(account.id, parentId)
        : sandbox.listSandboxFiles(account.id, parentId);
    } else if (account.drive_type === 'quark') {
      files = recursive
        ? await quarkAdapter.listFilesRecursive(account.cookie, account.id, parentId, dirPath)
        : await quarkAdapter.listFiles(account.cookie, account.id, parentId, dirPath);
    } else if (account.drive_type === 'baidu') {
      files = recursive
        ? await baiduAdapter.listFilesRecursive(account.cookie, account.id, dirPath)
        : await baiduAdapter.listFiles(account.cookie, account.id, dirPath);
    } else {
      throw new FriendlyError('当前网盘真实模式暂不支持自动删文件，请在夸克/百度真实号或体验沙盒中使用', 400);
    }

    const adFiles = files.filter((f) => detectAdFile(f, settings).isAd);
    if (adFiles.length > 0) {
      if (account.mode === 'sandbox') {
        sandbox.deleteSandboxFiles(
          account.id,
          adFiles.map((f) => f.id)
        );
      } else if (account.drive_type === 'quark') {
        await quarkAdapter.deleteFiles(
          account.cookie,
          adFiles.map((f) => f.id)
        );
      } else if (account.drive_type === 'baidu') {
        await baiduAdapter.deleteFiles(
          account.cookie,
          adFiles.map((f) => f.path)
        );
      }
    }

    const removedNames = adFiles.map((f) => f.name);
    const summary =
      adFiles.length > 0
        ? `已帮您清理掉 ${adFiles.length} 个他人广告文件（${removedNames.slice(0, 3).join('、')}${removedNames.length > 3 ? '等' : ''}）`
        : '这个目录非常干净，没有发现别人的广告文件！';

    saveTaskRecord({
      type: 'ad_clean',
      title: `一键清理广告：${account.name} (${dirPath})`,
      status: 'success',
      summary,
      steps: [
        {
          title: '扫描目录广告文件',
          status: 'done',
          detail: `共扫描 ${files.length} 项，识别出 ${adFiles.length} 个广告/二维码/网址文件`,
          timestamp: new Date().toISOString(),
        },
        {
          title: '执行安全清理',
          status: 'done',
          detail: summary,
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { scanned: files.length, removed: adFiles.length },
    });

    res.json({
      removedCount: adFiles.length,
      removedNames,
      message: summary,
    });
  })
);

apiRouter.post(
  '/accounts/:id/insert-promo',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');
    const settings = getSettings();
    const explicitFileName = String(req.body?.fileName || '').trim();
    const explicitContent = req.body?.content !== undefined ? String(req.body.content) : undefined;
    const explicitMode = req.body?.mode as 'text' | 'image' | 'both' | undefined;

    const promoItems = resolvePromoItemsToInsert(settings, {
      mode: explicitMode || (explicitFileName ? 'text' : settings.promoInsertMode),
      fileName: explicitFileName || undefined,
      content: explicitContent,
      imageAssets: Array.isArray(req.body?.imageAssets) ? req.body.imageAssets : undefined,
    });

    if (promoItems.length === 0) {
      throw new FriendlyError('请先在设置或广告植入页配置推广文本或上传推广图片', 400);
    }

    const createdFiles: DriveFileItem[] = [];
    for (const promo of promoItems) {
      if (account.mode === 'sandbox') {
        const created = sandbox.createSandboxFile({
          accountId: account.id,
          parentId,
          parentPath: dirPath,
          name: promo.fileName,
          sizeBytes: Math.max(1, promo.buffer.length),
          mimeType: promo.mimeType,
          content: promo.textContent,
        });
        createdFiles.push(created);
      } else if (account.drive_type === 'quark') {
        const uploaded = await quarkAdapter.uploadBuffer(
          account.cookie,
          parentId,
          promo.fileName,
          promo.buffer,
          promo.mimeType,
          { accountId: account.id, parentPath: dirPath }
        );
        createdFiles.push(uploaded);
      } else if (account.drive_type === 'baidu') {
        const uploaded = await baiduAdapter.uploadFile(
          account.cookie,
          dirPath,
          promo.fileName,
          promo.buffer,
          { mimeType: promo.mimeType, accountId: account.id }
        );
        createdFiles.push(uploaded);
      } else {
        throw new FriendlyError(
          `${DRIVE_NAMES[account.drive_type]}真实模式暂不支持直传推广文件，请使用夸克/百度真实账号或在网盘客户端手动上传推广模板`,
          400
        );
      }
    }

    const names = createdFiles.map((f) => f.name).join(' + ');
    const summary = `已把你的推广素材「${names}」真实放入 ${dirPath}`;
    saveTaskRecord({
      type: 'ad_insert',
      title: `植入我的推广文件：${account.name}`,
      status: 'success',
      summary,
      steps: [
        {
          title: '写入推广引流文件',
          status: 'done',
          detail: summary,
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { fileName: names, path: createdFiles[0].path, count: createdFiles.length },
    });

    res.json({ file: createdFiles[0], files: createdFiles, message: summary });
  })
);

apiRouter.post(
  '/accounts/:id/rename-preview',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');
    const settings = getSettings();

    let files: DriveFileItem[] = [];
    if (account.mode === 'sandbox') {
      files = sandbox.listSandboxFiles(account.id, parentId);
    } else if (account.drive_type === 'quark') {
      files = await quarkAdapter.listFiles(account.cookie, account.id, parentId, dirPath);
    } else if (account.drive_type === 'baidu') {
      files = await baiduAdapter.listFiles(account.cookie, account.id, dirPath);
    } else {
      throw new FriendlyError('该网盘真实模式暂不支持批量重命名预览', 400);
    }

    const preview = buildRenamePreview(files, settings.renameRules);
    res.json({
      preview,
      changedCount: preview.filter((p) => p.changed).length,
    });
  })
);

apiRouter.post(
  '/accounts/:id/rename-apply',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const items: Array<{ fileId: string; filePath?: string; newName: string; originalName?: string }> =
      Array.isArray(req.body?.items) ? req.body.items : [];

    if (items.length === 0) {
      throw new FriendlyError('没有需要重命名的文件', 400);
    }

    let renamed = 0;
    for (const item of items) {
      if (!item.fileId || !item.newName?.trim()) continue;
      if (account.mode === 'sandbox') {
        const resItem = sandbox.renameSandboxFile(account.id, item.fileId, item.newName.trim());
        if (resItem) renamed++;
      } else if (account.drive_type === 'quark') {
        await quarkAdapter.renameFile(account.cookie, item.fileId, item.newName.trim());
        renamed++;
      } else if (account.drive_type === 'baidu') {
        const targetPath = item.filePath || (item.fileId.startsWith('/') ? item.fileId : '');
        if (targetPath) {
          await baiduAdapter.renameFile(account.cookie, targetPath, item.newName.trim());
          renamed++;
        }
      }
    }

    const summary = `太干净了！已帮您去掉 ${renamed} 个文件名里的别人水印`;
    saveTaskRecord({
      type: 'rename',
      title: `一键去水印重命名：${account.name}`,
      status: 'success',
      summary,
      steps: [
        {
          title: '批量清洗文件名',
          status: 'done',
          detail: summary,
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { renamed },
    });

    res.json({ renamedCount: renamed, message: summary });
  })
);

apiRouter.post(
  '/accounts/:id/create-share',
  wrap(async (req, res) => {
    const account = getAccountRow(String(req.params.id));
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const title = String(req.body?.title || '我的精选资源分享').trim();
    const passcode = String(req.body?.passcode || '').trim();
    const targetDirPath = String(req.body?.targetDirPath || '/');

    let shareUrl = '';
    let finalPasscode = passcode;
    let remoteShareId = '';
    const expireDays = Number(req.body?.expireDays ?? 0);

    if (account.mode === 'sandbox') {
      const created = sandbox.sandboxCreateShare(account.drive_type, title, passcode);
      shareUrl = created.shareUrl;
      finalPasscode = created.passcode;
    } else if (account.drive_type === 'quark') {
      if (fileIds.length === 0) {
        throw new FriendlyError('请先勾选至少一个文件或文件夹再生成分享', 400);
      }
      const created = await quarkAdapter.createShare(account.cookie, fileIds, title, passcode, expireDays);
      shareUrl = created.shareUrl;
      finalPasscode = created.passcode;
      remoteShareId = created.shareId || '';
    } else if (account.drive_type === 'baidu') {
      if (fileIds.length === 0) {
        throw new FriendlyError('请先勾选至少一个文件或文件夹再生成分享', 400);
      }
      const created = await baiduAdapter.createShare(account.cookie, fileIds, title, passcode, expireDays);
      shareUrl = created.shareUrl;
      finalPasscode = created.passcode;
      remoteShareId = created.shareId || '';
    } else {
      throw new FriendlyError('该网盘真实模式暂不支持直接生成分享，请在夸克、百度真实号或体验沙盒中使用', 400);
    }

    const id = genId('shr');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO shares (
        id, account_id, drive_type, title, source_url, share_url, passcode,
        file_ids_json, target_dir_path, status, status_message,
        views_count, saves_count, expire_days, remote_share_id, is_sandbox, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 'valid', '刚刚生成，链接绿灯正常', 0, 0, ?, ?, ?, ?, ?)`
    ).run(
      id,
      account.id,
      account.drive_type,
      title,
      shareUrl,
      finalPasscode,
      JSON.stringify(fileIds),
      targetDirPath,
      expireDays,
      remoteShareId,
      account.mode === 'sandbox' ? 1 : 0,
      now,
      now
    );

    res.status(201).json({
      share: {
        id,
        accountId: account.id,
        accountName: account.name,
        driveType: account.drive_type,
        title,
        sourceUrl: '',
        shareUrl,
        passcode: finalPasscode,
        fileIds,
        targetDirPath,
        status: 'valid',
        statusMessage: '刚刚生成，链接绿灯正常',
        viewsCount: 0,
        savesCount: 0,
        expireDays,
        remoteShareId,
        isSandbox: account.mode === 'sandbox',
        lastCheckedAt: now,
        createdAt: now,
      },
      message: '新分享链接已生成并自动存入“分享与防失效”管家！',
    });
  })
);

apiRouter.post(
  '/cross-transfer',
  requireVip('跨网盘搬运'),
  wrap(async (req, res) => {
    const sourceAccountId = String(req.body?.sourceAccountId || '').trim();
    const targetAccountId = String(req.body?.targetAccountId || '').trim();
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源/跨盘搬运').trim() || '/我的推广资源/跨盘搬运';
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds.filter(Boolean) : [];
    const sourceItems = Array.isArray(req.body?.sourceItems) ? req.body.sourceItems : undefined;
    const concurrency = Math.min(8, Math.max(1, Number(req.body?.concurrency || 3)));

    if (!sourceAccountId || !targetAccountId) {
      throw new FriendlyError('请选择有效的来源网盘和目标网盘', 400);
    }
    if (fileIds.length === 0 && (!sourceItems || sourceItems.length === 0)) {
      throw new FriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
    }

    const { job, message } = await startCrossTransferJob({
      sourceAccountId,
      targetAccountId,
      targetDirPath,
      fileIds,
      sourceItems,
      concurrency,
      waitForCompletion: false,
    });

    const failedCount = job.items.filter((i) => i.status === 'failed').length;
    res.json({
      jobId: job.id,
      copiedCount: job.completedFiles,
      failedCount,
      status: job.status,
      targetFolderPath: job.targetDirPath,
      job,
      message,
    });
  })
);

// ── 3. Shares & Anti-Expiration Link Manager ─────────────────────────────────
interface ShareRow {
  id: string;
  account_id: string;
  drive_type: DriveType;
  title: string;
  source_url: string;
  share_url: string;
  passcode: string;
  file_ids_json: string;
  target_dir_path: string;
  status: ShareStatus;
  status_message: string;
  views_count: number;
  saves_count: number;
  expire_days?: number;
  remote_share_id?: string;
  is_sandbox: number;
  last_checked_at: string | null;
  created_at: string;
}

function rowToShare(row: ShareRow, accountMap: Map<string, string>): ShareRecord {
  let fileIds: string[] = [];
  try {
    fileIds = JSON.parse(row.file_ids_json || '[]');
  } catch {
    fileIds = [];
  }
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: accountMap.get(row.account_id) || '已删除账号',
    driveType: row.drive_type,
    title: row.title,
    sourceUrl: row.source_url,
    shareUrl: row.share_url,
    passcode: row.passcode,
    fileIds,
    targetDirPath: row.target_dir_path,
    status: row.status,
    statusMessage: row.status_message,
    viewsCount: Number(row.views_count || 0),
    savesCount: Number(row.saves_count || 0),
    expireDays: Number(row.expire_days || 0),
    remoteShareId: row.remote_share_id || '',
    isSandbox: Boolean(row.is_sandbox),
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
  };
}

function getAccountNameMap(): Map<string, string> {
  const rows = db.prepare('SELECT id, name FROM accounts').all() as Array<{ id: string; name: string }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

apiRouter.get('/shares', (_req, res) => {
  const accountMap = getAccountNameMap();
  const rows = db
    .prepare(
      `SELECT * FROM shares
       ORDER BY CASE WHEN status = 'expired' THEN 0 ELSE 1 END ASC, created_at DESC`
    )
    .all() as unknown as ShareRow[];

  const shares = rows.map((r) => rowToShare(r, accountMap));
  res.json({
    shares,
    summary: {
      total: shares.length,
      valid: shares.filter((s) => s.status === 'valid' || s.status === 'need_code').length,
      expired: shares.filter((s) => s.status === 'expired').length,
    },
  });
});

async function checkSingleShareRow(row: ShareRow): Promise<{ status: ShareStatus; message: string }> {
  if (row.is_sandbox) {
    const r = sandbox.sandboxCheckShareLink(row.share_url, row.status);
    return { status: r.status, message: r.message };
  }
  const r = await checkRealShareLink(row.share_url, row.drive_type, row.passcode);
  return { status: r.status, message: r.message };
}

apiRouter.post(
  '/shares/check-all',
  wrap(async (_req, res) => {
    const rows = db.prepare('SELECT * FROM shares').all() as unknown as ShareRow[];
    const now = new Date().toISOString();
    let validCount = 0;
    let expiredCount = 0;
    let unknownCount = 0;

    // Pre-fetch official my-share stats once per bound real Quark / Baidu account
    const realAccs = db
      .prepare("SELECT id, drive_type, cookie FROM accounts WHERE mode = 'real'")
      .all() as Array<{ id: string; drive_type: string; cookie: string }>;
    const quarkStatsByAcc = new Map<string, Awaited<ReturnType<typeof quarkAdapter.fetchMyShareStats>>>();
    const baiduStatsByAcc = new Map<string, Awaited<ReturnType<typeof baiduAdapter.fetchMyShareStats>>>();

    await Promise.all(
      realAccs.map(async (acc) => {
        if (!acc.cookie) return;
        if (acc.drive_type === 'quark') {
          quarkStatsByAcc.set(acc.id, await quarkAdapter.fetchMyShareStats(acc.cookie));
        } else if (acc.drive_type === 'baidu') {
          baiduStatsByAcc.set(acc.id, await baiduAdapter.fetchMyShareStats(acc.cookie));
        }
      })
    );

    const results = await Promise.all(
      rows.map(async (row) => {
        const checked = await checkSingleShareRow(row);
        let viewsCount = Number(row.views_count || 0);
        let savesCount = Number(row.saves_count || 0);

        if (!row.is_sandbox) {
          if (row.drive_type === 'quark') {
            const qMap = quarkStatsByAcc.get(row.account_id);
            const hit = qMap ? quarkAdapter.lookupQuarkShareStat(qMap, row.share_url, row.remote_share_id) : null;
            if (hit) {
              viewsCount = hit.views !== null ? hit.views : 0;
              savesCount = hit.saves;
            }
          } else if (row.drive_type === 'baidu') {
            const bMap = baiduStatsByAcc.get(row.account_id);
            const hit = bMap ? baiduAdapter.lookupBaiduShareStat(bMap, row.share_url, row.remote_share_id) : null;
            if (hit) {
              viewsCount = hit.views;
              savesCount = hit.saves;
            }
          }
        }

        db.prepare(
          'UPDATE shares SET status = ?, status_message = ?, views_count = ?, saves_count = ?, last_checked_at = ? WHERE id = ?'
        ).run(checked.status, checked.message, viewsCount, savesCount, now, row.id);

        if (checked.status === 'expired') expiredCount++;
        else if (checked.status === 'valid' || checked.status === 'need_code') validCount++;
        else unknownCount++;

        return { id: row.id, title: row.title, ...checked };
      })
    );

    const summary =
      expiredCount > 0
        ? `全量检测完成！共查了 ${rows.length} 条链接：${validCount} 条绿灯正常，发现 ${expiredCount} 条已失效并已自动置顶，点右侧“一键补链”就能复活！`
        : `太棒了！全部 ${rows.length} 条分享链接都是绿灯正常，没有一条失效！`;

    saveTaskRecord({
      type: 'link_check',
      title: '一键全量查链接挂了没',
      status: expiredCount > 0 ? 'partial' : 'success',
      summary,
      steps: [
        {
          title: '并发检测全部分享链接',
          status: 'done',
          detail: summary,
          timestamp: now,
        },
      ],
      stats: { total: rows.length, valid: validCount, expired: expiredCount, unknown: unknownCount },
    });

    const accountMap = getAccountNameMap();
    const updatedRows = db
      .prepare(
        `SELECT * FROM shares
         ORDER BY CASE WHEN status = 'expired' THEN 0 ELSE 1 END ASC, created_at DESC`
      )
      .all() as unknown as ShareRow[];

    res.json({
      shares: updatedRows.map((r) => rowToShare(r, accountMap)),
      summary: { total: rows.length, valid: validCount, expired: expiredCount, unknown: unknownCount },
      message: summary,
      results,
    });
  })
);

apiRouter.post(
  '/shares/:id/repair',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM shares WHERE id = ?').get(id) as unknown as ShareRow | undefined;
    if (!row) {
      throw new FriendlyError('找不到这条分享记录', 404);
    }

    const account = getAccountRow(row.account_id);
    if (!account) {
      throw new FriendlyError('原分享所属的网盘账号已删除，无法直接补链', 400);
    }

    let newShareUrl = '';
    let newPasscode = row.passcode;
    let newRemoteShareId = row.remote_share_id || '';
    let effectiveFileIds: string[] = [];
    try {
      effectiveFileIds = JSON.parse(row.file_ids_json || '[]');
    } catch {
      effectiveFileIds = [];
    }
    const cleanTitle = (row.title || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || row.title || '资源文件';
    const targetDir = row.target_dir_path || '/';

    if (row.is_sandbox || account.mode === 'sandbox') {
      const created = sandbox.sandboxCreateShare(row.drive_type, row.title, row.passcode);
      newShareUrl = created.shareUrl;
      newPasscode = created.passcode;
    } else if (account.drive_type === 'quark') {
      if (effectiveFileIds.length === 0) {
        throw new FriendlyError('缺少原文件编号，请前往“我的网盘与文件”重新选择文件创建分享', 400);
      }
      try {
        const created = await quarkAdapter.createShare(account.cookie, effectiveFileIds, cleanTitle, row.passcode);
        newShareUrl = created.shareUrl;
        newPasscode = created.passcode;
        newRemoteShareId = created.shareId || '';
      } catch (err: any) {
        const errMsg = String(err?.message || '');
        if (/删除|不存在|移动|无效|41008|not\s*found/i.test(errMsg)) {
          throw new FriendlyError(
            `无法补链：你在「${account.name}」目录（${targetDir}）下的原文件「${cleanTitle}」已被删除或移走；请重新转存/上传后再分享，或点右侧删除此失效记录`,
            400
          );
        }
        throw err;
      }
    } else if (account.drive_type === 'baidu') {
      const tryCreateBaidu = async (fids: string[]) =>
        baiduAdapter.createShare(account.cookie, fids, cleanTitle, row.passcode);

      let created: Awaited<ReturnType<typeof tryCreateBaidu>> | null = null;
      let firstErr: any = null;

      if (effectiveFileIds.length > 0) {
        try {
          created = await tryCreateBaidu(effectiveFileIds);
        } catch (err: any) {
          firstErr = err;
        }
      }

      // Fallback: if original fs_id was invalidated (e.g. re-transferred or renamed), look up same filename in targetDir
      if (!created) {
        try {
          const dirItems = await baiduAdapter.listFiles(account.cookie, account.id, targetDir);
          const matched = dirItems.find((f) => f.name === cleanTitle);
          if (matched) {
            effectiveFileIds = [matched.id];
            created = await tryCreateBaidu(effectiveFileIds);
          }
        } catch {
          // fall through to clear user-facing reason below
        }
      }

      if (!created) {
        const errMsg = String(firstErr?.message || '');
        if (!firstErr || /删除|不存在|移动|参数校验/i.test(errMsg)) {
          throw new FriendlyError(
            `无法补链：你在「${account.name}」目录（${targetDir}）下的原文件「${cleanTitle}」已被删除或移走；请重新转存/上传后再分享，或点右侧删除此失效记录`,
            400
          );
        }
        throw firstErr;
      }

      newShareUrl = created.shareUrl;
      newPasscode = created.passcode;
      newRemoteShareId = created.shareId || '';
    } else {
      throw new FriendlyError(
        `「${DRIVE_NAMES[account.drive_type] || '该网盘'}」暂未开通云端自动补链（目前支持夸克网盘与百度网盘），请在该网盘客户端重新分享`,
        400
      );
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE shares
       SET share_url = ?, passcode = ?, remote_share_id = ?, file_ids_json = ?, status = 'valid',
           status_message = '补链成功！已生成全新有效链接', last_checked_at = ?
       WHERE id = ?`
    ).run(newShareUrl, newPasscode, newRemoteShareId, JSON.stringify(effectiveFileIds), now, id);

    saveTaskRecord({
      type: 'link_check',
      title: `一键补链：${row.title}`,
      status: 'success',
      summary: `已将失效链接替换为全新有效分享：${newShareUrl}${newPasscode ? `（提取码：${newPasscode}）` : ''}`,
      steps: [
        {
          title: '重新生成有效分享链接',
          status: 'done',
          detail: `原失效链接 ${row.share_url} 已更新为 ${newShareUrl}`,
          timestamp: now,
        },
      ],
      stats: { oldUrl: row.share_url, newUrl: newShareUrl },
    });

    const updated = db.prepare('SELECT * FROM shares WHERE id = ?').get(id) as unknown as ShareRow;
    res.json({
      share: rowToShare(updated, getAccountNameMap()),
      message: '补链成功！失效链接已经变成绿灯有效的新链接啦',
    });
  })
);

apiRouter.delete(
  '/shares/:id',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const cancelRemote = req.query.cancelRemote === '1' || req.query.cancelRemote === 'true';
    let remoteCancelled = false;

    if (cancelRemote) {
      const row = db.prepare('SELECT * FROM shares WHERE id = ?').get(id) as unknown as ShareRow | undefined;
      if (row && !row.is_sandbox && row.remote_share_id) {
        const account = getAccountRow(row.account_id);
        if (account && account.mode === 'real' && account.drive_type === 'quark') {
          await quarkAdapter.deleteShares(account.cookie, [row.remote_share_id]);
          remoteCancelled = true;
        } else if (account && account.mode === 'real' && account.drive_type === 'baidu') {
          await baiduAdapter.cancelShares(account.cookie, [row.remote_share_id]);
          remoteCancelled = true;
        }
      }
    }

    db.prepare('DELETE FROM shares WHERE id = ?').run(id);
    res.json({ ok: true, remoteCancelled });
  })
);

apiRouter.post(
  '/link-check',
  wrap(async (req, res) => {
    const url = String(req.body?.url || '').trim();
    const passcode = String(req.body?.passcode || '').trim();
    const driveType = req.body?.driveType as DriveType | undefined;
    if (!url) {
      throw new FriendlyError('请传入要检测的网盘分享链接', 400);
    }
    const result = await checkRealShareLink(url, driveType, passcode);
    res.json(result);
  })
);

// ── 4. Auto-Follow Sync Tasks ────────────────────────────────────────────────
apiRouter.get('/sync-tasks', (_req, res) => {
  const accountMap = getAccountNameMap();
  const rows = db
    .prepare('SELECT * FROM sync_tasks ORDER BY created_at DESC')
    .all() as unknown as any[];
  res.json({
    tasks: rows.map((r) => rowToSyncTask(r, accountMap.get(r.target_account_id))),
  });
});

apiRouter.post('/sync-tasks', requireVip('自动同步'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  const sourceUrl = String(req.body?.sourceUrl || '').trim();
  const sourcePasscode = String(req.body?.sourcePasscode || '').trim();
  const targetAccountId = String(req.body?.targetAccountId || '').trim();
  const targetDirPath = String(req.body?.targetDirPath || '/自动追更目录').trim() || '/自动追更目录';
  const frequency = ['hourly', 'twice_daily', 'daily'].includes(req.body?.frequency)
    ? req.body.frequency
    : 'daily';
  const onlyNewFiles = req.body?.onlyNewFiles !== false;
  const autoCleanAds = req.body?.autoCleanAds !== false;

  if (!sourceUrl) {
    res.status(400).json({ error: '请先粘贴要追更的源分享链接' });
    return;
  }

  const account = getAccountRow(targetAccountId);
  if (!account) {
    res.status(400).json({ error: '请选择一个用来存放追更资源的网盘账号' });
    return;
  }

  const parsed = parseLinksFromText(sourceUrl);
  const finalUrl = parsed[0]?.url || sourceUrl;
  const finalPasscode = sourcePasscode || parsed[0]?.passcode || '';
  const sourceDrive = parsed[0]?.driveType || detectDriveFromUrl(finalUrl) || 'quark';
  const finalName = name || parsed[0]?.label || '我的自动追更资源';

  const id = genId('sync');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO sync_tasks (
      id, name, source_url, source_passcode, source_drive,
      target_account_id, target_dir_path, frequency,
      only_new_files, auto_clean_ads, status, latest_episode,
      synced_count, synced_files_json, last_run_at, last_log, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '第01集', 0, '[]', NULL, '已建好追更计划，点“立即手动追更一次”马上体验增量同步', ?)`
  ).run(
    id,
    finalName,
    finalUrl,
    finalPasscode,
    sourceDrive,
    targetAccountId,
    targetDirPath,
    frequency,
    onlyNewFiles ? 1 : 0,
    autoCleanAds ? 1 : 0,
    now
  );

  const createdRow = db.prepare('SELECT * FROM sync_tasks WHERE id = ?').get(id) as any;
  res.status(201).json({
    task: rowToSyncTask(createdRow, account.name),
    message: '自动追更任务创建成功！以后有新更新会自动帮你存进来',
  });
});

apiRouter.post(
  '/sync-tasks/:id/run',
  requireVip('自动同步'),
  wrap(async (req, res) => {
    const result = await runSyncTaskOnce(String(req.params.id));
    res.json(result);
  })
);

apiRouter.patch('/sync-tasks/:id', requireVip('自动同步'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM sync_tasks WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到这个追更任务' });
    return;
  }

  const status = req.body?.status === 'paused' ? 'paused' : req.body?.status === 'active' ? 'active' : existing.status;
  const frequency = ['hourly', 'twice_daily', 'daily'].includes(req.body?.frequency)
    ? req.body.frequency
    : existing.frequency;

  db.prepare('UPDATE sync_tasks SET status = ?, frequency = ? WHERE id = ?').run(status, frequency, id);
  const updated = db.prepare('SELECT * FROM sync_tasks WHERE id = ?').get(id) as any;
  const accountMap = getAccountNameMap();
  res.json({ task: rowToSyncTask(updated, accountMap.get(updated.target_account_id)) });
});

apiRouter.delete('/sync-tasks/:id', (req, res) => {
  db.prepare('DELETE FROM sync_tasks WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── 5. Resource Search, Task Center & Simple Settings ────────────────────────
const EXAM_CATEGORIES = new Set(['考试资料', '考研资料', '考公', '考证', '考研/考公/考证']);

async function fetchPiozLiveResults(keyword: string): Promise<{
  items: Array<{
    id: string;
    title: string;
    category: string;
    driveType: DriveType;
    shareUrl: string;
    passcode: string;
    sizeLabel: string;
    hotScore: number;
    tags: string[];
    description: string;
    updatedAt: string;
  }>;
  note: string;
}> {
  if (!keyword) return { items: [], note: '' };
  const candidates = [
    `https://www.pioz.cn/?s=${encodeURIComponent(keyword)}`,
    `https://www.pioz.cn/search?q=${encodeURIComponent(keyword)}`,
  ];
  for (const url of candidates) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const html = await res.text();
      const parsedLinks = parseLinksFromText(html);
      if (parsedLinks.length > 0) {
        return {
          items: parsedLinks.slice(0, 8).map((p, i) => ({
            id: genId(`pioz_${i}`),
            title: p.label && p.label.length > 3 ? p.label : `${keyword} · KK小站实时结果 #${i + 1}`,
            category: 'KK小站实时',
            driveType: p.driveType,
            shareUrl: p.url,
            passcode: p.passcode,
            sizeLabel: '实时抓链',
            hotScore: 98 - i,
            tags: ['KK小站', '实时结果'],
            description: '来自 KK小站 (pioz.cn) 实时检索解析的公开网盘链接',
            updatedAt: new Date().toISOString(),
          })),
          note: `已从 KK小站 (pioz.cn) 实时解析到 ${Math.min(8, parsedLinks.length)} 条公开网盘链接`,
        };
      }
    } catch {
      // Gracefully degrade below without ever throwing 500
    }
  }
  return {
    items: [],
    note: `KK小站 (pioz.cn) 实时页需浏览器访问或动态渲染，已为你匹配本地精选库并生成直达搜索入口`,
  };
}

apiRouter.get(
  '/search',
  wrap(async (req, res) => {
    const rawQ = String(req.query.q || '').trim();
    const q = rawQ.toLowerCase();
    const category = String(req.query.category || '').trim();
    const drive = String(req.query.drive || '').trim();
    const sceneParam = String(req.query.scene || '').trim();

    const isExamScene =
      sceneParam === 'exam' ||
      EXAM_CATEGORIES.has(category) ||
      (/考研|考公|考证|教资|四六级|公务员|软考|法考|一建|二建|注会|cpa|考试/i.test(rawQ) &&
        sceneParam !== 'general');

    const rows = db
      .prepare('SELECT * FROM resource_catalog ORDER BY hot_score DESC')
      .all() as Array<any>;

    let items = rows.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      driveType: r.drive_type as DriveType,
      shareUrl: r.share_url,
      passcode: r.passcode,
      sizeLabel: r.size_label,
      hotScore: Number(r.hot_score || 90),
      tags: JSON.parse(r.tags_json || '[]') as string[],
      description: r.description,
      updatedAt: r.updated_at,
    }));

    if (category && category !== '全部') {
      if (category === '考试资料') {
        items = items.filter(
          (it) =>
            EXAM_CATEGORIES.has(it.category) ||
            /考研|考公|考证|真题|讲义|408/i.test(it.title + it.description)
        );
      } else if (category === '影视/短剧') {
        items = items.filter((it) => ['4K电影', '热门剧集', '纪录片'].includes(it.category));
      } else {
        items = items.filter((it) => it.category === category);
      }
    }
    if (drive && drive !== 'all') {
      items = items.filter((it) => it.driveType === drive);
    }
    if (q) {
      items = items.filter(
        (it) =>
          it.title.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          it.description.toLowerCase().includes(q) ||
          it.tags.some((t) => t.toLowerCase().includes(q))
      );
    }

    const settings = getSettings();
    const configuredSources = Array.isArray(settings.pansouSources) ? settings.pansouSources : [];
    const examSource = configuredSources.find((s) => s.url.includes('examcalenders.com')) || {
      id: 'ps_exam_calendar',
      name: '考试日历 · 考试资料源',
      url: 'https://www.examcalenders.com/calendar',
      enabled: true,
      scene: 'exam' as const,
      description: '默认考试资料源（考研 / 考公 / 考证 / 教资 / 四六级）',
    };
    const generalSource = configuredSources.find((s) => s.url.includes('pioz.cn')) || {
      id: 'ps_kk_pioz',
      name: 'KK小站 · 全网综合盘搜',
      url: 'https://www.pioz.cn/',
      enabled: true,
      scene: 'general' as const,
      description: '默认综合资源源（影视 / 短剧 / 动漫 / 软件 / AI工具 / 其他）',
    };

    let externalNote = '';

    // Live attempt on pioz.cn when searching general resources with a keyword
    if (rawQ && !isExamScene && generalSource.enabled) {
      const livePioz = await fetchPiozLiveResults(rawQ);
      if (livePioz.items.length > 0) {
        items.unshift(...livePioz.items);
      }
      externalNote = livePioz.note;
    }

    // Optional external Pansou API integration if user configured it in Advanced Settings
    if (q && settings.pansouApiUrl && settings.pansouApiUrl.startsWith('http')) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const sep = settings.pansouApiUrl.includes('?') ? '&' : '?';
        const extRes = await fetch(
          `${settings.pansouApiUrl}${sep}kw=${encodeURIComponent(q)}`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        if (extRes.ok) {
          const extJson: any = await extRes.json().catch(() => null);
          const extList: any[] = extJson?.data?.merged_by_type
            ? Object.values(extJson.data.merged_by_type).flat()
            : Array.isArray(extJson?.data)
            ? extJson.data
            : [];
          for (const extItem of extList.slice(0, 10)) {
            if (extItem?.url) {
              const dt = detectDriveFromUrl(extItem.url) || 'quark';
              items.unshift({
                id: genId('ext'),
                title: String(extItem.note || extItem.title || q),
                category: '外部盘搜',
                driveType: dt,
                shareUrl: String(extItem.url),
                passcode: String(extItem.password || extItem.passcode || ''),
                sizeLabel: '在线资源',
                hotScore: 95,
                tags: ['自定义盘搜'],
                description: '来自您配置的自定义盘搜接口',
                updatedAt: new Date().toISOString(),
              });
            }
          }
        }
      } catch {
        externalNote = externalNote || '自定义盘搜接口暂时无响应，已自动展示内置精选资源库';
      }
    }

    const piozDirectUrl = rawQ
      ? `https://www.pioz.cn/?s=${encodeURIComponent(rawQ)}`
      : 'https://www.pioz.cn/';
    const activeScene: 'exam' | 'general' = isExamScene ? 'exam' : 'general';
    const recommendedSource = isExamScene
      ? {
          id: examSource.id,
          name: examSource.name,
          url: examSource.url,
          directSearchUrl: examSource.url,
          scene: 'exam' as const,
          badge: '默认考试资料源',
        }
      : {
          id: generalSource.id,
          name: generalSource.name,
          url: generalSource.url,
          directSearchUrl: piozDirectUrl,
          scene: 'general' as const,
          badge: '默认综合资源源',
        };

    const categories = [
      '全部',
      '考试资料',
      '影视/短剧',
      'AI工具',
      '4K电影',
      '考研资料',
      '设计素材',
      '纪录片',
      '编程课程',
      '办公效率',
      '剪辑素材',
    ];
    res.json({
      items,
      total: items.length,
      categories,
      externalNote,
      activeScene,
      recommendedSource,
      defaultSources: {
        exam: {
          name: examSource.name,
          url: examSource.url,
        },
        general: {
          name: generalSource.name,
          url: generalSource.url,
          directSearchUrl: piozDirectUrl,
        },
      },
    });
  })
);

apiRouter.get('/tasks', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
  const rows = db
    .prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<any>;

  const tasks: TaskRecord[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    status: r.status,
    summary: r.summary,
    steps: JSON.parse(r.steps_json || '[]'),
    stats: JSON.parse(r.stats_json || '{}'),
    createdAt: r.created_at,
    finishedAt: r.finished_at,
  }));

  res.json({ tasks });
});

apiRouter.get('/settings', (_req, res) => {
  res.json({
    settings: getSettings(),
    hasRealAccounts: hasRealAccounts(),
    speedProfiles: Object.values(SPEED_PROFILES),
  });
});

apiRouter.put('/settings', (req, res) => {
  const updated = updateSettings(req.body || {});
  res.json({ settings: updated, hasRealAccounts: hasRealAccounts(), message: '设置已保存生效！' });
});

apiRouter.post('/settings/rename-preview', (req, res) => {
  const sampleName = String(req.body?.sampleName || '').trim();
  const rules = Array.isArray(req.body?.rules) ? req.body.rules : getSettings().renameRules;
  if (!sampleName) {
    res.json({ originalName: '', newName: '', changed: false, matchedRules: [] });
    return;
  }
  const result = cleanFileName(sampleName, rules, false);
  res.json({
    originalName: sampleName,
    ...result,
  });
});

// ── Mount All Extended Multi-Drive Workbench Modules ─────────────────────────
apiRouter.use(filesExtraRouter);
apiRouter.use(transferExtraRouter);
apiRouter.use(toolsRouter);
apiRouter.use(sharesExtraRouter);
apiRouter.use(followAndLibraryRouter);
apiRouter.use(aiAndSystemRouter);

// ── Mount Multi-Platform Distribution Engine (10 Modules) ────────────────────
apiRouter.use('/push', pushRouter);
apiRouter.use('/push', pushQqAndBulkRouter);

// ── Mount Browser Extension & Client Distribution Routes ─────────────────────
apiRouter.use(clientRoutesRouter);
apiRouter.use(mobileSimRoutesRouter);

// ── Global Friendly Error Middleware ─────────────────────────────────────────
apiRouter.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof FriendlyError) {
    res.status(err.statusCode).json({
      error: err.message,
      hint: err.hint,
    });
    return;
  }
  console.error('[Panlema Studio API Error]', err);
  res.status(500).json({
    error: '刚才操作遇到了一点小状况，请稍后重试一次',
  });
});
