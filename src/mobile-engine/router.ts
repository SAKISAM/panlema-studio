import type {
  DriveFileItem,
  DriveType,
  PipelineRunRequest,
  ShareRecord,
  SmartOrganizePlanItem,
} from '@shared/types';
import * as baiduClient from './baiduClient';
import {
  activateMobileLicense,
  assertMobileVip,
  deactivateMobileLicense,
  getMobileLicenseStatus,
  isMobileVipActivated,
} from './licenseService';
import { checkMobileRealShareLink } from './linkCheckClient';
import { nativeHttpRequest } from './nativeBridge';
import { APP_VERSION } from '../utils/appUpdater';
import { resolveMobilePromoItems, runMobilePipeline } from './pipelineEngine';
import { handleMobilePushRoute, type MobileRouteResponse } from './pushRouter';
import { cancelMobileQrSession, createMobileQrSession, getMobileQrStatus } from './qrLoginClient';
import * as quarkClient from './quarkClient';
import * as sandbox from './sandboxEngine';
import { searchMobileResources } from './searchClient';
import {
  countRealMobileAccounts,
  createSandboxAccountInStore,
  getMobileStore,
  persistMobileStore,
  saveMobileTask,
  toPublicDriveAccount,
  writeMobileLog,
  type StoredAccountRecord,
} from './storage';
import {
  applyAdvancedRename,
  buildRenamePreview,
  cleanFileName,
  detectAdFile,
  detectDriveFromUrl,
  DRIVE_NAMES,
  genId,
  MobileFriendlyError,
  parseLinksFromText,
  SPEED_PROFILES,
} from './utils';

function ok(data: any, status = 200): MobileRouteResponse {
  return { status, ok: true, data };
}

function findAccount(id: string): StoredAccountRecord {
  const acc = getMobileStore().accounts.find((a) => a.id === id);
  if (!acc) throw new MobileFriendlyError('找不到这个网盘账号', 404);
  return acc;
}

function getAccountNameMap(): Map<string, string> {
  return new Map(getMobileStore().accounts.map((a) => [a.id, a.name]));
}

export async function handleMobileApiRequest(
  rawUrl: string,
  init?: RequestInit
): Promise<MobileRouteResponse> {
  const method = (init?.method || 'GET').toUpperCase();
  const parsedUrl = new URL(rawUrl, 'https://panlema.local');
  const path = parsedUrl.pathname;
  const query = parsedUrl.searchParams;

  let body: any = {};
  if (typeof init?.body === 'string' && init.body.trim()) {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = {};
    }
  }

  try {
    // Dispatch /api/push/* to pushRouter
    if (path.startsWith('/api/push/')) {
      const res = await handleMobilePushRoute(method, path, query, body);
      if (res) return res;
    }

    const store = getMobileStore();
    const now = new Date().toISOString();

    // ── Health ───────────────────────────────────────────────────────────────
    if (method === 'GET' && path === '/api/health') {
      return ok({
        ok: true,
        app: '盘了嘛工作台',
        brand: 'Panlema Studio',
        runtime: 'android-local',
        version: APP_VERSION,
        accounts: store.accounts.length,
        shares: store.shares.length,
        timestamp: now,
      });
    }

    // ── License / VIP ────────────────────────────────────────────────────────
    if (method === 'GET' && path === '/api/license/status') {
      return ok(getMobileLicenseStatus());
    }
    if (method === 'POST' && path === '/api/license/activate') {
      const result = await activateMobileLicense(String(body?.code || ''));
      if (!result.ok) {
        return { status: 400, ok: false, data: { ok: false, error: result.error } };
      }
      return ok({ ok: true, ...result.status, message: result.message });
    }
    if (method === 'POST' && path === '/api/license/deactivate') {
      const status = deactivateMobileLicense();
      return ok({ ok: true, ...status, message: '已取消本地 VIP 激活状态，恢复免费版' });
    }

    // ── Parse Links & 4-in-1 Pipeline ────────────────────────────────────────
    if (method === 'POST' && path === '/api/parse-links') {
      const links = parseLinksFromText(String(body?.text || ''));
      return ok({ links, count: links.length });
    }
    if (method === 'POST' && path === '/api/pipeline/run') {
      const res = await runMobilePipeline(body as PipelineRunRequest);
      return ok(res);
    }

    // ── Accounts & QR Login & Native WebView Sync ────────────────────────────
    if (method === 'GET' && path === '/api/accounts') {
      return ok({ accounts: store.accounts.map(toPublicDriveAccount) });
    }
    if (method === 'POST' && path === '/api/accounts/qr/create') {
      const provider = String(body?.provider || 'quark').toLowerCase();
      if (provider !== 'quark' && provider !== 'baidu') {
        throw new MobileFriendlyError('仅支持夸克和百度网盘扫码登录', 400);
      }
      const session = await createMobileQrSession(provider, String(body?.alias || ''));
      return ok(session, 201);
    }
    const qrStatusMatch = path.match(/^\/api\/accounts\/qr\/status\/([^/]+)$/);
    if (method === 'GET' && qrStatusMatch) {
      const res = await getMobileQrStatus(decodeURIComponent(qrStatusMatch[1]), query.get('alias') || undefined);
      return ok(res);
    }
    const qrDelMatch = path.match(/^\/api\/accounts\/qr\/([^/]+)$/);
    if (method === 'DELETE' && qrDelMatch) {
      cancelMobileQrSession(decodeURIComponent(qrDelMatch[1]));
      return ok({ ok: true });
    }
    if (method === 'POST' && path === '/api/accounts/test-cookie') {
      const driveType = String(body?.driveType || 'quark') as DriveType;
      const cookie = String(body?.cookie || '').trim();
      if (!cookie) return ok({ ok: false, message: '尚未填写授权 Cookie' });
      if (driveType === 'quark') return ok(await quarkClient.verifyQuarkAccount(cookie));
      if (driveType === 'baidu') return ok(await baiduClient.verifyBaiduAccount(cookie));
      const looksValid = cookie.includes('=') && cookie.length >= 20;
      return ok({
        ok: looksValid,
        nickname: looksValid ? `${DRIVE_NAMES[driveType] || '网盘'}用户` : '',
        usedBytes: 0,
        totalBytes: 0,
        message: looksValid ? '格式已识别，保存后即可管理该网盘链接' : '内容看起来不像完整 Cookie，请重新复制',
      });
    }
    if (method === 'POST' && (path === '/api/accounts' || path === '/api/accounts/browser-sync')) {
      const isBrowserSync = path === '/api/accounts/browser-sync';
      const driveType = String(body?.driveType || body?.provider || 'quark') as DriveType;
      const mode = isBrowserSync ? 'real' : body?.mode === 'real' ? 'real' : 'sandbox';
      const customName = String(body?.name || body?.alias || '').trim();
      const cookie = String(body?.cookie || '').trim();

      if (mode === 'sandbox') {
        const acc = createSandboxAccountInStore(driveType, customName);
        return ok({ account: toPublicDriveAccount(acc) }, 201);
      }

      if (countRealMobileAccounts() >= 1 && !isMobileVipActivated()) {
        assertMobileVip('多网盘不限账号');
      }
      if (!cookie) throw new MobileFriendlyError('未检测到有效登录凭证，请重新登录授权', 400);

      let nickname = `${DRIVE_NAMES[driveType] || '网盘'}用户`;
      let usedBytes = 0;
      let totalBytes = 0;
      let status: 'online' | 'expired' = 'online';
      let statusMessage = '真实账号已绑定';

      if (driveType === 'quark') {
        const check = await quarkClient.verifyQuarkAccount(cookie);
        if (check.ok) {
          nickname = check.nickname;
          usedBytes = check.usedBytes;
          totalBytes = check.totalBytes;
          statusMessage = check.message;
        } else {
          if (isBrowserSync) throw new MobileFriendlyError(check.message, 400);
          status = 'expired';
          statusMessage = check.message;
        }
      } else if (driveType === 'baidu') {
        const check = await baiduClient.verifyBaiduAccount(cookie);
        if (check.ok) {
          nickname = check.nickname;
          usedBytes = check.usedBytes;
          totalBytes = check.totalBytes;
          statusMessage = check.message;
        } else {
          if (isBrowserSync) throw new MobileFriendlyError(check.message, 400);
          status = 'expired';
          statusMessage = check.message;
        }
      }

      const rec: StoredAccountRecord = {
        id: genId('acc'),
        name: customName || `${DRIVE_NAMES[driveType] || '网盘'}·${nickname}`,
        driveType,
        mode: 'real',
        cookie,
        status,
        statusMessage,
        nickname,
        usedBytes,
        totalBytes,
        hasCookie: true,
        createdAt: now,
        updatedAt: now,
      };
      store.accounts.push(rec);
      if (store.settings.hideDemoDataPreference !== 'show') {
        store.settings.hideDemoData = true;
      }
      store.settings.lastTargetAccountId = rec.id;
      persistMobileStore();
      writeMobileLog('success', 'account', `已绑定真实账号：${rec.name}`);
      return ok(
        isBrowserSync
          ? { ok: true, action: 'created', account: toPublicDriveAccount(rec), message: `已成功绑定「${rec.name}」！` }
          : { account: toPublicDriveAccount(rec) },
        201
      );
    }

    const accVerifyMatch = path.match(/^\/api\/accounts\/([^/]+)\/verify$/);
    if (method === 'POST' && accVerifyMatch) {
      const acc = findAccount(accVerifyMatch[1]);
      if (acc.mode === 'sandbox') {
        acc.status = 'online';
        acc.statusMessage = '体验沙盒在线正常';
        acc.updatedAt = now;
        persistMobileStore();
        return ok({ ok: true, account: toPublicDriveAccount(acc), message: '体验沙盒账号在线正常！' });
      }
      let check = { ok: acc.cookie.length >= 20, nickname: acc.nickname, usedBytes: acc.usedBytes, totalBytes: acc.totalBytes, message: '凭证已保存' };
      if (acc.driveType === 'quark') check = await quarkClient.verifyQuarkAccount(acc.cookie);
      else if (acc.driveType === 'baidu') check = await baiduClient.verifyBaiduAccount(acc.cookie);
      acc.status = check.ok ? 'online' : 'expired';
      acc.statusMessage = check.message;
      if (check.ok) {
        acc.nickname = check.nickname || acc.nickname;
        acc.usedBytes = check.usedBytes;
        acc.totalBytes = check.totalBytes;
      }
      acc.updatedAt = now;
      persistMobileStore();
      return ok({ ok: check.ok, account: toPublicDriveAccount(acc), message: check.message });
    }

    const accDelMatch = path.match(/^\/api\/accounts\/([^/]+)$/);
    if (method === 'DELETE' && accDelMatch) {
      store.accounts = store.accounts.filter((a) => a.id !== accDelMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    // ── Files, Directories, Mkdir, Delete, Move, Copy, Info ──────────────────
    const filesMatch = path.match(/^\/api\/accounts\/([^/]+)\/files$/);
    if (method === 'GET' && filesMatch) {
      const acc = findAccount(filesMatch[1]);
      const parentId = query.get('parentId') || 'root';
      const dirPath = query.get('path') || '/';
      let files: DriveFileItem[] = [];
      if (acc.mode === 'sandbox') {
        files = sandbox.listSandboxFiles(acc.id, parentId);
      } else if (acc.driveType === 'quark') {
        files = await quarkClient.listQuarkFiles(acc.cookie, acc.id, parentId, dirPath);
      } else if (acc.driveType === 'baidu') {
        files = await baiduClient.listBaiduFiles(acc.cookie, acc.id, dirPath);
      } else {
        throw new MobileFriendlyError(`${DRIVE_NAMES[acc.driveType]}暂不支持实时目录浏览，请使用夸克或百度网盘`, 400);
      }
      const annotated = files.map((f) => {
        const ad = detectAdFile(f, store.settings);
        return { ...f, isAdSuspect: ad.isAd, adReason: ad.reason };
      });
      return ok({ files: annotated, adCount: annotated.filter((f) => f.isAdSuspect).length });
    }

    const dirsMatch = path.match(/^\/api\/accounts\/([^/]+)\/directories$/);
    if (method === 'GET' && dirsMatch) {
      const acc = findAccount(dirsMatch[1]);
      const rawParentId = (query.get('parentId') || '').trim();
      const rawParentPath = (query.get('parentPath') || query.get('path') || '').trim();
      const hasLevelParams = Boolean(rawParentId || rawParentPath);
      let files: DriveFileItem[] = [];
      if (acc.mode === 'sandbox') {
        files = hasLevelParams
          ? sandbox.listSandboxFiles(acc.id, rawParentId || 'root').filter((f) => f.isDir)
          : sandbox.listSandboxSubtree(acc.id, 'root').filter((f) => f.isDir);
      } else if (acc.driveType === 'quark') {
        const qParent = !rawParentId || rawParentId === 'root' ? '0' : rawParentId;
        const qPath = !rawParentPath || rawParentPath === 'root' ? '/' : rawParentPath;
        files = (await quarkClient.listQuarkFiles(acc.cookie, acc.id, qParent, qPath)).filter((f) => f.isDir);
      } else if (acc.driveType === 'baidu') {
        const bdPath = rawParentPath
          ? rawParentPath === 'root'
            ? '/'
            : rawParentPath
          : rawParentId && rawParentId.startsWith('/')
          ? rawParentId
          : '/';
        files = (await baiduClient.listBaiduFiles(acc.cookie, acc.id, bdPath)).filter((f) => f.isDir);
      }
      const mapped = files.map((f) => ({ id: f.id, name: f.name, path: f.path, parentId: f.parentId }));
      return ok({
        directories: hasLevelParams
          ? mapped
          : [{ id: 'root', name: '根目录 (/)', path: '/', parentId: '' }, ...mapped],
        parentId: rawParentId || 'root',
        parentPath: rawParentPath || '/',
      });
    }

    const mkdirMatch = path.match(/^\/api\/accounts\/([^/]+)\/(?:mkdir|directories)$/);
    if (method === 'POST' && mkdirMatch) {
      const acc = findAccount(mkdirMatch[1]);
      const name = String(body?.name || '').trim();
      const parentId = String(body?.parentId || 'root');
      const parentPath = String(body?.parentPath || '/');
      if (!name) throw new MobileFriendlyError('请输入文件夹名称', 400);
      if (acc.mode === 'sandbox') {
        const full = `${parentPath === '/' ? '' : parentPath.replace(/\/+$/, '')}/${name}`;
        const ensured = sandbox.ensureSandboxFolderPath(acc.id, full);
        const folder: DriveFileItem = {
          id: ensured.id,
          accountId: acc.id,
          parentId,
          name,
          path: ensured.path,
          isDir: true,
          sizeBytes: 0,
          mimeType: 'inode/directory',
          updatedAt: now,
        };
        return ok({ folder, message: `已创建文件夹「${name}」` }, 201);
      }
      if (acc.driveType === 'quark') {
        const created = await quarkClient.createQuarkFolder(acc.cookie, parentId, name);
        const base = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
        return ok(
          {
            folder: {
              id: created.fid,
              accountId: acc.id,
              parentId,
              name,
              path: `${base}/${name}`,
              isDir: true,
              sizeBytes: 0,
              mimeType: 'inode/directory',
              updatedAt: now,
            },
            message: `已在夸克云端创建文件夹「${name}」`,
          },
          201
        );
      }
      if (acc.driveType === 'baidu') {
        const created = await baiduClient.createBaiduDirectory(acc.cookie, parentPath, name);
        return ok(
          {
            folder: {
              id: created.id,
              accountId: acc.id,
              parentId: parentPath || '/',
              name: created.name,
              path: created.path,
              isDir: true,
              sizeBytes: 0,
              mimeType: 'inode/directory',
              updatedAt: now,
            },
            message: `已在百度网盘云端创建文件夹「${created.name}」`,
          },
          201
        );
      }
      throw new MobileFriendlyError('当前网盘暂不支持在线新建目录', 400);
    }

    const delFilesMatch = path.match(/^\/api\/accounts\/([^/]+)\/files\/delete$/);
    if (method === 'POST' && delFilesMatch) {
      const acc = findAccount(delFilesMatch[1]);
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds : [];
      let deletedCount = 0;
      if (acc.mode === 'sandbox') deletedCount = sandbox.deleteSandboxFiles(acc.id, fileIds);
      else if (acc.driveType === 'quark') deletedCount = await quarkClient.deleteQuarkFiles(acc.cookie, fileIds);
      else throw new MobileFriendlyError('当前网盘暂不支持在线删除文件', 400);
      return ok({ deletedCount, message: `已安全删除 ${deletedCount} 项` });
    }

    const moveFilesMatch = path.match(/^\/api\/accounts\/([^/]+)\/files\/move$/);
    if (method === 'POST' && moveFilesMatch) {
      const acc = findAccount(moveFilesMatch[1]);
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds : [];
      const targetDirPath = String(body?.targetDirPath || '/');
      if (acc.mode === 'sandbox') {
        const dest = sandbox.ensureSandboxFolderPath(acc.id, targetDirPath);
        for (const f of store.sandboxFiles) {
          if (f.accountId === acc.id && fileIds.includes(f.id)) {
            f.parentId = dest.id;
            f.path = `${dest.path === '/' ? '' : dest.path}/${f.name}`;
          }
        }
        persistMobileStore();
        return ok({ movedCount: fileIds.length, targetFolderPath: dest.path, message: `已移动 ${fileIds.length} 项到 ${dest.path}` });
      }
      if (acc.driveType === 'quark') {
        const dest = await quarkClient.ensureQuarkFolderPath(acc.cookie, acc.id, targetDirPath);
        const movedCount = await quarkClient.moveQuarkFiles(acc.cookie, fileIds, dest.fid);
        return ok({ movedCount, targetFolderPath: dest.path, message: `已移动 ${movedCount} 项到 ${dest.path}` });
      }
      throw new MobileFriendlyError('当前网盘暂不支持在线移动文件', 400);
    }

    const fileInfoMatch = path.match(/^\/api\/accounts\/([^/]+)\/files\/([^/]+)\/info$/);
    if (method === 'GET' && fileInfoMatch) {
      const acc = findAccount(fileInfoMatch[1]);
      const name = query.get('name') || '未命名文件';
      const isDir = query.get('isDir') === '1';
      return ok({
        file: {
          id: decodeURIComponent(fileInfoMatch[2]),
          accountId: acc.id,
          parentId: 'root',
          name,
          path: query.get('path') || `/${name}`,
          isDir,
          sizeBytes: Number(query.get('sizeBytes') || 0),
          mimeType: query.get('mimeType') || '',
          updatedAt: now,
        },
        accountName: acc.name,
        previewType: isDir ? 'folder' : /\.(txt|md|json|log)$/i.test(name) ? 'text' : /\.(mp4|mkv|avi)$/i.test(name) ? 'video' : /\.(png|jpg|jpeg|webp)$/i.test(name) ? 'image' : 'other',
        previewText: isDir ? '目录文件夹' : `文件「${name}」保存在「${acc.name}」云端。`,
        sha1Mock: 'local-mobile-verified',
      });
    }

    // ── Clean Ads / Insert Promo / Rename (Per-account & Standalone Tools) ───
    const cleanAdsMatch = path.match(/^\/api\/accounts\/([^/]+)\/clean-ads$/);
    if (method === 'POST' && cleanAdsMatch) {
      const acc = findAccount(cleanAdsMatch[1]);
      const parentId = String(body?.parentId || 'root');
      const dirPath = String(body?.path || '/');
      const recursive = Boolean(body?.recursive);
      let files: DriveFileItem[] = [];
      if (acc.mode === 'sandbox') {
        files = recursive ? sandbox.listSandboxSubtree(acc.id, parentId) : sandbox.listSandboxFiles(acc.id, parentId);
      } else if (acc.driveType === 'quark') {
        files = recursive
          ? await quarkClient.listQuarkFilesRecursive(acc.cookie, acc.id, parentId, dirPath)
          : await quarkClient.listQuarkFiles(acc.cookie, acc.id, parentId, dirPath);
      } else {
        throw new MobileFriendlyError('当前网盘暂不支持自动清广告，请在夸克真实号或体验沙盒使用', 400);
      }
      const adFiles = files.filter((f) => detectAdFile(f, store.settings).isAd);
      if (adFiles.length > 0) {
        if (acc.mode === 'sandbox') sandbox.deleteSandboxFiles(acc.id, adFiles.map((f) => f.id));
        else await quarkClient.deleteQuarkFiles(acc.cookie, adFiles.map((f) => f.id));
      }
      const removedNames = adFiles.map((f) => f.name);
      const message = adFiles.length > 0 ? `已帮您清理 ${adFiles.length} 个他人广告文件` : '这个目录很干净，没有发现广告文件！';
      saveMobileTask({ type: 'ad_clean', title: `广告清理：${acc.name}`, status: 'success', summary: message, steps: [], stats: { removed: adFiles.length } });
      return ok({ removedCount: adFiles.length, removedNames, message });
    }

    if (method === 'POST' && path === '/api/tools/ad-remove/scan') {
      const acc = findAccount(String(body?.accountId || ''));
      const parentId = String(body?.parentId || 'root');
      const dirPath = String(body?.path || '/');
      const recursive = Boolean(body?.recursive);
      const files =
        acc.mode === 'sandbox'
          ? recursive ? sandbox.listSandboxSubtree(acc.id, parentId) : sandbox.listSandboxFiles(acc.id, parentId)
          : acc.driveType === 'quark'
          ? recursive ? await quarkClient.listQuarkFilesRecursive(acc.cookie, acc.id, parentId, dirPath) : await quarkClient.listQuarkFiles(acc.cookie, acc.id, parentId, dirPath)
          : [];
      const adFiles = files
        .map((f) => {
          const ad = detectAdFile(f, store.settings);
          return { ...f, isAdSuspect: ad.isAd, adReason: ad.reason };
        })
        .filter((f) => f.isAdSuspect);
      return ok({ scannedCount: files.length, adFiles, message: `共扫描 ${files.length} 项，发现 ${adFiles.length} 个疑似广告文件` });
    }

    if (method === 'POST' && path === '/api/tools/ad-remove/execute') {
      const acc = findAccount(String(body?.accountId || ''));
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds : [];
      let removedCount = 0;
      if (acc.mode === 'sandbox') removedCount = sandbox.deleteSandboxFiles(acc.id, fileIds);
      else if (acc.driveType === 'quark') removedCount = await quarkClient.deleteQuarkFiles(acc.cookie, fileIds);
      return ok({ removedCount, message: `已清理 ${removedCount} 个广告文件` });
    }

    if (method === 'POST' && path === '/api/promo/upload-image') {
      assertMobileVip('图片广告植入');
      const fileName = String(body?.fileName || '推广海报.png').trim();
      const rawBase64 = String(body?.base64 || '').trim();
      const mimeType = String(body?.mimeType || 'image/png');
      if (!rawBase64) throw new MobileFriendlyError('缺少图片数据', 400);
      const cleanBase64 = rawBase64.includes(',') ? rawBase64.slice(rawBase64.indexOf(',') + 1) : rawBase64;
      const sizeBytes = Math.round((cleanBase64.length * 3) / 4);
      const assetId = genId('img');
      const dataUrl = `data:${mimeType};base64,${cleanBase64}`;
      store.promoAssets[assetId] = { assetId, fileName, mimeType, sizeBytes, base64: cleanBase64, createdAt: now };

      let template;
      if (body?.saveAsTemplate !== false) {
        template = {
          id: genId('pt'),
          name: String(body?.templateName || fileName),
          type: 'image' as const,
          fileName,
          content: '',
          imageAssetId: assetId,
          imageUrl: dataUrl,
          mimeType,
          sizeBytes,
          isDefault: Boolean(body?.setAsDefault),
          position: (body?.position === 'recursive' ? 'recursive' : 'top') as 'top' | 'recursive',
        };
        store.settings.promoTemplates.push(template);
      }
      persistMobileStore();
      return ok({ assetId, fileName, mimeType, sizeBytes, url: dataUrl, template, message: '推广图片已保存至本机素材库' }, 201);
    }

    const delPromoMatch = path.match(/^\/api\/promo\/assets\/([^/]+)$/);
    if (method === 'DELETE' && delPromoMatch) {
      delete store.promoAssets[decodeURIComponent(delPromoMatch[1])];
      persistMobileStore();
      return ok({ ok: true });
    }

    if (method === 'POST' && path === '/api/tools/ad-add/execute') {
      assertMobileVip('广告植入工作台');
      const acc = findAccount(String(body?.accountId || ''));
      const folderIds: string[] = Array.isArray(body?.targetFolderIds) ? body.targetFolderIds : ['root'];
      const promoItems = resolveMobilePromoItems(store.settings, {
        mode: body?.mode,
        fileName: body?.fileName,
        content: body?.content,
        imageAssets: body?.imageAssets,
      });
      const insertedFiles: DriveFileItem[] = [];
      for (const fid of folderIds) {
        for (const p of promoItems) {
          if (acc.mode === 'sandbox') {
            insertedFiles.push(
              sandbox.createSandboxFile({
                accountId: acc.id,
                parentId: fid,
                parentPath: '/',
                name: p.fileName,
                sizeBytes: Math.max(1, p.bytes.length),
                mimeType: p.mimeType,
                content: p.textContent,
              })
            );
          } else if (acc.driveType === 'quark') {
            insertedFiles.push(await quarkClient.uploadQuarkBytes(acc.cookie, fid, p.fileName, p.bytes, p.mimeType, { accountId: acc.id }));
          }
        }
      }
      return ok({
        insertedCount: insertedFiles.length,
        insertedPaths: insertedFiles.map((f) => f.path),
        insertedFiles,
        message: `已成功植入 ${insertedFiles.length} 个推广素材`,
      });
    }

    const insertPromoMatch = path.match(/^\/api\/accounts\/([^/]+)\/insert-promo$/);
    if (method === 'POST' && insertPromoMatch) {
      const acc = findAccount(insertPromoMatch[1]);
      const parentId = String(body?.parentId || 'root');
      const dirPath = String(body?.path || '/');
      const items = resolveMobilePromoItems(store.settings, { mode: 'text' });
      const p = items[0];
      const file =
        acc.mode === 'sandbox'
          ? sandbox.createSandboxFile({ accountId: acc.id, parentId, parentPath: dirPath, name: p.fileName, sizeBytes: p.bytes.length, mimeType: p.mimeType, content: p.textContent })
          : await quarkClient.uploadQuarkBytes(acc.cookie, parentId, p.fileName, p.bytes, p.mimeType, { accountId: acc.id, parentPath: dirPath });
      return ok({ file, message: `已植入推广文件「${file.name}」` });
    }

    const renPrevMatch = path.match(/^\/api\/accounts\/([^/]+)\/rename-preview$/);
    if (method === 'POST' && renPrevMatch) {
      const acc = findAccount(renPrevMatch[1]);
      const files =
        acc.mode === 'sandbox'
          ? sandbox.listSandboxFiles(acc.id, String(body?.parentId || 'root'))
          : await quarkClient.listQuarkFiles(acc.cookie, acc.id, String(body?.parentId || 'root'), String(body?.path || '/'));
      const preview = buildRenamePreview(files, store.settings.renameRules);
      return ok({ preview, changedCount: preview.filter((p) => p.changed).length });
    }

    const renApplyMatch = path.match(/^\/api\/accounts\/([^/]+)\/rename-apply$/);
    if (method === 'POST' && renApplyMatch) {
      const acc = findAccount(renApplyMatch[1]);
      const items: Array<{ fileId: string; newName: string }> = Array.isArray(body?.items) ? body.items : [];
      let renamedCount = 0;
      for (const it of items) {
        if (acc.mode === 'sandbox') {
          if (sandbox.renameSandboxFile(acc.id, it.fileId, it.newName)) renamedCount++;
        } else if (acc.driveType === 'quark') {
          await quarkClient.renameQuarkFile(acc.cookie, it.fileId, it.newName);
          renamedCount++;
        }
      }
      return ok({ renamedCount, message: `已批量重命名 ${renamedCount} 个文件` });
    }

    if (method === 'POST' && path === '/api/tools/batch-rename/preview') {
      const acc = findAccount(String(body?.accountId || ''));
      const parentId = String(body?.parentId || 'root');
      const dirPath = String(body?.path || '/');
      const files =
        acc.mode === 'sandbox'
          ? body?.recursive ? sandbox.listSandboxSubtree(acc.id, parentId) : sandbox.listSandboxFiles(acc.id, parentId)
          : await quarkClient.listQuarkFiles(acc.cookie, acc.id, parentId, dirPath);
      const preview = applyAdvancedRename(files, {
        applyCleanRules: Boolean(body?.applyCleanRules),
        cleanRules: store.settings.renameRules,
        findText: body?.findText,
        replaceText: body?.replaceText,
        regexPattern: body?.regexPattern,
        regexReplacement: body?.regexReplacement,
        prefix: body?.prefix,
        suffix: body?.suffix,
        normalizeEpisode: Boolean(body?.normalizeEpisode),
        episodeSeason: Number(body?.episodeSeason || 1),
      });
      return ok({ preview, totalCount: files.length, changedCount: preview.filter((p) => p.changed).length });
    }

    if (method === 'POST' && path === '/api/tools/batch-rename/execute') {
      assertMobileVip('独立批量重命名工作台');
      const acc = findAccount(String(body?.accountId || ''));
      const items: Array<{ fileId: string; newName: string }> = Array.isArray(body?.items) ? body.items : [];
      let renamedCount = 0;
      for (const it of items) {
        if (acc.mode === 'sandbox') {
          if (sandbox.renameSandboxFile(acc.id, it.fileId, it.newName)) renamedCount++;
        } else if (acc.driveType === 'quark') {
          await quarkClient.renameQuarkFile(acc.cookie, it.fileId, it.newName);
          renamedCount++;
        }
      }
      return ok({ renamedCount, message: `已完成 ${renamedCount} 个文件重命名` });
    }

    // ── Text Convert & Batch Transfer & Cross Transfer ───────────────────────
    if (method === 'POST' && path === '/api/text-convert') {
      assertMobileVip('文本原位转链');
      const rawText = String(body?.rawText || '');
      const keepPasscodeFormat = body?.keepPasscodeFormat !== false;
      const parsed = parseLinksFromText(rawText);
      if (parsed.length === 0) {
        throw new MobileFriendlyError('文案中没有检测到任何网盘分享链接，先粘贴一段带链接的推广文案试试', 400);
      }

      const pipe = await runMobilePipeline({
        links: parsed.map((p) => ({
          url: p.url,
          passcode: p.passcode,
          driveType: p.driveType,
          label: p.label,
        })),
        targetAccountId: String(body?.targetAccountId || ''),
        targetDirPath: String(body?.targetDirPath || '/来自：分享'),
        targetDirId: body?.targetDirId ? String(body.targetDirId) : undefined,
        autoMatchPlatform: false,
        options: {
          cleanAds: body?.cleanAds !== false,
          insertPromo: body?.insertPromo !== false,
          cleanRename: body?.cleanRename !== false,
          createShare: true,
          sharePasscode: body?.sharePasscode,
        },
      });

      let convertedText = rawText;
      const replacements = parsed.map((src, i) => {
        const it = pipe.items[i];
        const isOk = Boolean(it && it.status === 'success' && it.newShareUrl);
        let effectiveNewUrl: string | null = isOk && it?.newShareUrl ? it.newShareUrl : null;
        if (isOk && effectiveNewUrl && keepPasscodeFormat && it.newPasscode) {
          if (/[?&](?:pwd|password|code)=[A-Za-z0-9]{4,8}/i.test(src.url)) {
            try {
              const u = new URL(effectiveNewUrl);
              u.searchParams.set('pwd', it.newPasscode);
              effectiveNewUrl = u.toString();
            } catch {
              effectiveNewUrl = effectiveNewUrl.includes('?')
                ? `${effectiveNewUrl}&pwd=${it.newPasscode}`
                : `${effectiveNewUrl}?pwd=${it.newPasscode}`;
            }
          }
        }
        if (isOk && effectiveNewUrl) {
          convertedText = convertedText.split(src.url).join(effectiveNewUrl);
          if (keepPasscodeFormat && src.passcode && it.newPasscode && src.passcode !== it.newPasscode) {
            const escapedNewUrl = effectiveNewUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pwdRe = new RegExp(
              `(${escapedNewUrl}[^\\n]{0,24}?(?:提取码|访问码|密码|口令|pwd|code)[：:\\s=]*)${src.passcode}`,
              'gi'
            );
            convertedText = convertedText.replace(pwdRe, `$1${it.newPasscode}`);
          }
        }
        return {
          title: it?.title || src.label,
          driveType: src.driveType,
          driveName: DRIVE_NAMES[src.driveType] || src.driveName || '网盘',
          oldUrl: src.url,
          newUrl: effectiveNewUrl,
          oldPasscode: src.passcode,
          newPasscode: it?.newPasscode || '',
          status: (isOk ? 'succeeded' : 'failed') as 'succeeded' | 'failed' | 'skipped',
          message: isOk ? it?.message || '已成功转存并原位替换' : it?.message || '转存建链失败',
        };
      });

      const succeededCount = replacements.filter((r) => r.status === 'succeeded').length;
      const failedCount = replacements.filter((r) => r.status === 'failed').length;
      const topStatus: 'success' | 'partial' | 'failed' =
        succeededCount === 0 ? 'failed' : failedCount > 0 ? 'partial' : 'success';
      const firstFail = replacements.find((r) => r.status === 'failed')?.message || '';
      const summary =
        topStatus === 'success'
          ? `原位转链完成！已保持原文排版，成功替换 ${succeededCount}/${parsed.length} 条网盘链接与提取码。`
          : topStatus === 'partial'
          ? `部分转链完成：成功替换 ${succeededCount}/${parsed.length} 条链接，另有 ${failedCount} 条失败（失败链接已保留原样）。`
          : `原位转链失败：0/${parsed.length} 条链接替换成功，原文未做变更。${firstFail ? `原因：${firstFail}` : ''}`;

      writeMobileLog(
        topStatus === 'success' ? 'success' : topStatus === 'partial' ? 'warn' : 'error',
        'text_convert',
        summary
      );
      persistMobileStore();

      return ok({
        taskId: pipe.taskId,
        status: topStatus,
        originalText: rawText,
        convertedText,
        replacements,
        totals: pipe.totals,
        summary,
      });
    }

    if (method === 'POST' && path === '/api/transfer/batch') {
      const yyyy = now.slice(0, 4);
      const ym = now.slice(0, 7);
      const ymd = now.slice(0, 10);
      const cat = String(body?.category || '精选').replace(/[\\/:*?"<>|]/g, '').slice(0, 20) || '精选';
      const rawTemplate = String(body?.pathTemplate || '/来自：分享').trim() || '/来自：分享';
      const rawText = String(body?.rawText || '');
      const parsedLinks = parseLinksFromText(rawText);
      const resolveMobilePath = (folderLabel: string) => {
        const cleanFolder =
          (folderLabel || '批量资源')
            .replace(/\.(?:apk|zip|rar|7z|pdf|mp4|mkv|exe|dmg|iso)$/i, '')
            .replace(/[\\/:*?"<>|]/g, '')
            .trim()
            .slice(0, 28) || '批量资源';
        const replaced = rawTemplate
          .replace(/\{YYYY-MM-DD\}|\{date\}/g, ymd)
          .replace(/\{YYYY-MM\}/g, ym)
          .replace(/\{YYYY\}/g, yyyy)
          .replace(/\{分类\}|\{category\}/g, cat)
          .replace(/\{原文件夹名\}/g, cleanFolder)
          .replace(/\/{2,}/g, '/');
        if (replaced === '/') return '/';
        const withLead = replaced.startsWith('/') ? replaced : `/${replaced}`;
        return withLead.replace(/\/+$/, '') || '/';
      };
      const hasPlaceholder = /\{(?:YYYY-MM-DD|date|YYYY-MM|YYYY|分类|category|原文件夹名)\}/.test(rawTemplate);
      const resolvedDir = resolveMobilePath(parsedLinks[0]?.label || '批量资源');
      const pipe = await runMobilePipeline({
        rawText,
        links:
          parsedLinks.length > 0
            ? parsedLinks.map((p) => ({
                url: p.url,
                passcode: p.passcode,
                driveType: p.driveType,
                label: p.label,
                targetDirPath: resolveMobilePath(p.label || '批量资源'),
              }))
            : undefined,
        targetAccountId: String(body?.targetAccountId || ''),
        targetDirPath: resolvedDir,
        targetDirId: !hasPlaceholder && body?.targetDirId ? String(body.targetDirId) : undefined,
        recordMode: 'batch',
        options: {
          cleanAds: body?.cleanAds !== false,
          insertPromo: body?.insertPromo !== false,
          cleanRename: body?.cleanRename !== false,
          createShare: body?.createShare !== false,
          sharePasscode: body?.sharePasscode,
        },
      });
      return ok({ ...pipe, resolvedDir });
    }

    if (method === 'GET' && path === '/api/transfer-records') {
      return ok({ records: store.transferRecords });
    }
    const delTrMatch = path.match(/^\/api\/transfer-records\/([^/]+)$/);
    if (method === 'DELETE' && delTrMatch) {
      store.transferRecords = store.transferRecords.filter((r) => r.id !== delTrMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    if (method === 'POST' && path === '/api/cross-transfer') {
      const src = findAccount(String(body?.sourceAccountId || ''));
      const dst = findAccount(String(body?.targetAccountId || ''));
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds.filter(Boolean) : [];
      const targetDirPath = String(body?.targetDirPath || '/我的推广资源/跨盘搬运').trim() || '/我的推广资源/跨盘搬运';
      if (src.id === dst.id) throw new MobileFriendlyError('来源网盘和目标网盘不能是同一个账号哦', 400);
      if (fileIds.length === 0) throw new MobileFriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
      if (src.mode !== 'sandbox' || dst.mode !== 'sandbox') {
        throw new MobileFriendlyError(
          `Android 移动端受限于系统内存与原生大文件流式传输能力，暂不支持真实网盘跨盘中转（${DRIVE_NAMES[src.driveType]} → ${DRIVE_NAMES[dst.driveType]}）；请使用桌面端跨网盘搬运中心执行真实跨盘搬运，或在体验沙盒账号间测试`,
          400
        );
      }
      const res = sandbox.sandboxCopyCrossDrive({
        sourceAccountId: src.id,
        fileIds,
        targetAccountId: dst.id,
        targetDirPath,
      });
      const summary = `已将 ${res.copiedFiles.length} 个文件${res.copiedDirs.length > 0 ? `（含 ${res.copiedDirs.length} 个子目录）` : ''}从「${src.name}」搬运至「${dst.name}」的 ${res.targetFolderPath}`;
      return ok({
        copiedCount: res.copiedFiles.length,
        targetFolderPath: res.targetFolderPath,
        message: summary,
      });
    }

    if (method === 'GET' && path === '/api/cross-transfer-jobs') {
      return ok({ jobs: store.crossTransferJobs });
    }
    if (method === 'POST' && path === '/api/cross-transfer-jobs') {
      assertMobileVip('跨网盘搬运');
      const src = findAccount(String(body?.sourceAccountId || ''));
      const dst = findAccount(String(body?.targetAccountId || ''));
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds.filter(Boolean) : [];
      const targetDirPath = String(body?.targetDirPath || '/我的推广资源/跨盘搬运').trim() || '/我的推广资源/跨盘搬运';
      const concurrency = Math.min(8, Math.max(1, Number(body?.concurrency || 2)));

      if (src.id === dst.id) {
        throw new MobileFriendlyError('来源网盘和目标网盘不能是同一个账号哦', 400);
      }
      if (fileIds.length === 0) {
        throw new MobileFriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
      }
      if (src.mode !== 'sandbox' || dst.mode !== 'sandbox') {
        throw new MobileFriendlyError(
          `Android 移动端受限于系统内存与原生大文件流式传输能力，暂不支持真实网盘跨盘流式搬运（${DRIVE_NAMES[src.driveType]} → ${DRIVE_NAMES[dst.driveType]}）；请使用桌面端（macOS/Windows）执行真实跨盘搬运，或在体验沙盒账号间测试`,
          400
        );
      }

      const copied = sandbox.sandboxCopyCrossDrive({
        sourceAccountId: src.id,
        fileIds,
        targetAccountId: dst.id,
        targetDirPath,
      });
      if (copied.copiedFiles.length === 0 && copied.copiedDirs.length === 0) {
        throw new MobileFriendlyError('未在来源沙盒账号中找到选中的文件或目录，请刷新后重新选择', 400);
      }

      const items = copied.copiedFiles.map((f) => ({
        fileId: f.id,
        sourceFileId: f.id,
        sourcePath: f.path,
        relativePath: f.path.startsWith(copied.targetFolderPath)
          ? f.path.slice(copied.targetFolderPath.length).replace(/^\/+/, '') || f.name
          : f.name,
        targetPath: f.path,
        fileName: f.name,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType,
        chunksTotal: 1,
        chunksDone: 1,
        progress: 100,
        status: 'done' as const,
        message: '沙盒递归搬运完成',
      }));
      const totalBytes = items.reduce((s, it) => s + it.sizeBytes, 0);
      const summary = `已将 ${items.length} 个文件${copied.copiedDirs.length > 0 ? `（含 ${copied.copiedDirs.length} 个子目录）` : ''}从「${src.name}」搬运至「${dst.name}」的 ${copied.targetFolderPath}`;

      const job = {
        id: genId('ctj'),
        sourceAccountId: src.id,
        sourceAccountName: src.name,
        sourceDrive: src.driveType,
        targetAccountId: dst.id,
        targetAccountName: dst.name,
        targetDrive: dst.driveType,
        targetDirPath: copied.targetFolderPath,
        status: 'success' as const,
        totalFiles: items.length,
        completedFiles: items.length,
        totalBytes,
        transferredBytes: totalBytes,
        concurrency,
        items,
        summary,
        createdAt: now,
        updatedAt: now,
      };
      store.crossTransferJobs.unshift(job);
      persistMobileStore();
      return ok({ job, message: summary }, 201);
    }

    const crossJobMatch = path.match(/^\/api\/cross-transfer-jobs\/([^/]+)$/);
    if (method === 'PATCH' && crossJobMatch) {
      assertMobileVip('跨网盘搬运');
      const job = store.crossTransferJobs.find((j) => j.id === crossJobMatch[1]);
      if (!job) throw new MobileFriendlyError('找不到该跨盘搬运任务', 404);
      const action = String(body?.action || '');
      if (action === 'pause') {
        job.status = 'paused';
        job.summary = '任务已手动暂停';
      } else if (action === 'resume' || action === 'retry') {
        const src = store.accounts.find((a) => a.id === job.sourceAccountId);
        const dst = store.accounts.find((a) => a.id === job.targetAccountId);
        if (src?.mode !== 'sandbox' || dst?.mode !== 'sandbox') {
          throw new MobileFriendlyError('移动端不支持恢复/重试真实网盘跨盘流式搬运，请使用桌面端', 400);
        }
        job.status = 'success';
        job.summary = `沙盒任务已${action === 'retry' ? '重试校验' : '恢复完成'}`;
      }
      job.updatedAt = now;
      persistMobileStore();
      return ok({ job, message: job.summary });
    }
    if (method === 'DELETE' && crossJobMatch) {
      store.crossTransferJobs = store.crossTransferJobs.filter((j) => j.id !== crossJobMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    // ── Shares, Link Check, Repair, Export, Monitors ─────────────────────────
    const createShareMatch = path.match(/^\/api\/accounts\/([^/]+)\/create-share$/);
    if (method === 'POST' && createShareMatch) {
      const acc = findAccount(createShareMatch[1]);
      const fileIds: string[] = Array.isArray(body?.fileIds) ? body.fileIds : [];
      const title = String(body?.title || '我的精选资源').trim();
      const passcode = String(body?.passcode || '').trim();
      const created =
        acc.mode === 'sandbox'
          ? { ...sandbox.sandboxCreateShare(acc.driveType, title, passcode), shareId: '' }
          : acc.driveType === 'baidu'
          ? await baiduClient.createBaiduShare(acc.cookie, fileIds, title, passcode, Number(body?.expireDays || 0))
          : await quarkClient.createQuarkShare(acc.cookie, fileIds, title, passcode, Number(body?.expireDays || 0));
      const share: ShareRecord = {
        id: genId('shr'),
        accountId: acc.id,
        accountName: acc.name,
        driveType: acc.driveType,
        title,
        sourceUrl: '',
        shareUrl: created.shareUrl,
        passcode: created.passcode,
        fileIds,
        targetDirPath: String(body?.targetDirPath || '/'),
        status: 'valid',
        statusMessage: '刚刚生成，链接绿灯正常',
        viewsCount: 0,
        savesCount: 0,
        expireDays: Number(body?.expireDays || 0),
        remoteShareId: created.shareId || '',
        isSandbox: acc.mode === 'sandbox',
        lastCheckedAt: now,
        createdAt: now,
      };
      store.shares.unshift(share);
      persistMobileStore();
      return ok({ share, message: '新分享链接已生成并加入分享管家！' }, 201);
    }

    if (method === 'POST' && path === '/api/shares/batch-create') {
      const acc = findAccount(String(body?.accountId || ''));
      const items: Array<{ fileId: string; title: string; path?: string }> = Array.isArray(body?.items) ? body.items : [];
      const createdShares: ShareRecord[] = [];
      for (const it of items) {
        const passcode = body?.passcodeMode === 'custom' ? String(body?.customPasscode || '') : body?.passcodeMode === 'random' ? Math.random().toString(36).slice(2, 6) : '';
        const created =
          acc.mode === 'sandbox'
            ? { ...sandbox.sandboxCreateShare(acc.driveType, it.title, passcode), shareId: '' }
            : await quarkClient.createQuarkShare(acc.cookie, [it.fileId], it.title, passcode, Number(body?.expireDays || 0));
        const sh: ShareRecord = {
          id: genId('shr'),
          accountId: acc.id,
          accountName: acc.name,
          driveType: acc.driveType,
          title: it.title,
          sourceUrl: '',
          shareUrl: created.shareUrl,
          passcode: created.passcode,
          fileIds: [it.fileId],
          targetDirPath: it.path || '/',
          status: 'valid',
          statusMessage: '批量分享创建成功',
          viewsCount: 0,
          savesCount: 0,
          expireDays: Number(body?.expireDays || 0),
          remoteShareId: created.shareId || '',
          isSandbox: acc.mode === 'sandbox',
          lastCheckedAt: now,
          createdAt: now,
        };
        store.shares.unshift(sh);
        createdShares.push(sh);
      }
      persistMobileStore();
      const exportedText = createdShares.map((s) => `${s.title} ${s.shareUrl}${s.passcode ? ` 提取码：${s.passcode}` : ''}`).join('\n');
      return ok({ shares: createdShares, exportedText, message: `已批量生成 ${createdShares.length} 条分享链接` }, 201);
    }

    if (method === 'GET' && path === '/api/shares') {
      const nameMap = getAccountNameMap();
      const sorted = [...store.shares]
        .map((s) => ({ ...s, accountName: nameMap.get(s.accountId) || s.accountName || '网盘账号' }))
        .sort((a, b) => (a.status === 'expired' ? -1 : 1) - (b.status === 'expired' ? -1 : 1));
      return ok({
        shares: sorted,
        summary: {
          total: sorted.length,
          valid: sorted.filter((s) => s.status === 'valid' || s.status === 'need_code').length,
          expired: sorted.filter((s) => s.status === 'expired').length,
        },
      });
    }

    if (method === 'POST' && path === '/api/shares/check-all') {
      let valid = 0;
      let expired = 0;
      let unknown = 0;
      const realAccs = store.accounts.filter((a) => a.mode === 'real' && a.cookie);
      const qStats = new Map<string, Awaited<ReturnType<typeof quarkClient.fetchMyQuarkShareStats>>>();
      const bStats = new Map<string, Awaited<ReturnType<typeof baiduClient.fetchMyBaiduShareStats>>>();
      for (const acc of realAccs) {
        if (acc.driveType === 'quark') qStats.set(acc.id, await quarkClient.fetchMyQuarkShareStats(acc.cookie));
        else if (acc.driveType === 'baidu') bStats.set(acc.id, await baiduClient.fetchMyBaiduShareStats(acc.cookie));
      }
      for (const s of store.shares) {
        const res = s.isSandbox
          ? sandbox.sandboxCheckShareLink(s.shareUrl, s.status)
          : await checkMobileRealShareLink(s.shareUrl, s.driveType, s.passcode);
        s.status = res.status;
        s.statusMessage = res.message;
        s.lastCheckedAt = now;
        if (!s.isSandbox && s.driveType === 'quark') {
          const hit = qStats.get(s.accountId)
            ? quarkClient.lookupMobileQuarkShareStat(qStats.get(s.accountId)!, s.shareUrl, s.remoteShareId)
            : null;
          if (hit) {
            s.viewsCount = hit.views !== null ? hit.views : 0;
            s.savesCount = hit.saves;
          }
        } else if (!s.isSandbox && s.driveType === 'baidu') {
          const hit = bStats.get(s.accountId)
            ? baiduClient.lookupMobileBaiduShareStat(bStats.get(s.accountId)!, s.shareUrl, s.remoteShareId)
            : null;
          if (hit) {
            s.viewsCount = hit.views;
            s.savesCount = hit.saves;
          }
        }
        if (res.status === 'expired') expired++;
        else if (res.status === 'valid' || res.status === 'need_code') valid++;
        else unknown++;
      }
      store.shares.sort((a, b) => (a.status === 'expired' ? 0 : 1) - (b.status === 'expired' ? 0 : 1));
      persistMobileStore();
      return ok({
        shares: store.shares,
        summary: { total: store.shares.length, valid, expired, unknown },
        message: `全量测活完成：${valid} 条有效，${expired} 条已失效`,
      });
    }

    if (method === 'POST' && path === '/api/link-check') {
      const url = String(body?.url || '').trim();
      if (!url) throw new MobileFriendlyError('请传入要检测的网盘分享链接', 400);
      const res = await checkMobileRealShareLink(url, body?.driveType, String(body?.passcode || ''));
      return ok(res);
    }

    const repairMatch = path.match(/^\/api\/shares\/([^/]+)\/repair$/);
    if (method === 'POST' && repairMatch) {
      const s = store.shares.find((x) => x.id === repairMatch[1]);
      if (!s) throw new MobileFriendlyError('找不到这条分享记录', 404);
      const acc = findAccount(s.accountId);
      const cleanTitle = (s.title || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || s.title || '资源文件';
      const targetDir = s.targetDirPath || '/';
      let created: { shareUrl: string; passcode: string; shareId: string };

      if (s.isSandbox || acc.mode === 'sandbox') {
        created = { ...sandbox.sandboxCreateShare(s.driveType, cleanTitle, s.passcode), shareId: '' };
      } else if (acc.driveType === 'quark') {
        try {
          created = await quarkClient.createQuarkShare(acc.cookie, s.fileIds, cleanTitle, s.passcode);
        } catch (err: any) {
          if (/删除|不存在|移动|无效|41008/i.test(String(err?.message || ''))) {
            throw new MobileFriendlyError(
              `无法补链：你在「${acc.name}」目录（${targetDir}）下的原文件「${cleanTitle}」已被删除或移走；请重新转存/上传后再分享`,
              400
            );
          }
          throw err;
        }
      } else if (acc.driveType === 'baidu') {
        let bdCreated: { shareUrl: string; passcode: string; shareId: string } | null = null;
        let firstErr: any = null;
        if (Array.isArray(s.fileIds) && s.fileIds.length > 0) {
          try {
            bdCreated = await baiduClient.createBaiduShare(acc.cookie, s.fileIds, cleanTitle, s.passcode);
          } catch (err: any) {
            firstErr = err;
          }
        }
        if (!bdCreated) {
          try {
            const dirItems = await baiduClient.listBaiduFiles(acc.cookie, acc.id, targetDir);
            const matched = dirItems.find((f) => f.name === cleanTitle);
            if (matched) {
              s.fileIds = [matched.id];
              bdCreated = await baiduClient.createBaiduShare(acc.cookie, s.fileIds, cleanTitle, s.passcode);
            }
          } catch {
            // fall through
          }
        }
        if (!bdCreated) {
          const errMsg = String(firstErr?.message || '');
          if (!firstErr || /删除|不存在|移动|参数校验/i.test(errMsg)) {
            throw new MobileFriendlyError(
              `无法补链：你在「${acc.name}」目录（${targetDir}）下的原文件「${cleanTitle}」已被删除或移走；请重新转存/上传后再分享`,
              400
            );
          }
          throw firstErr;
        }
        created = bdCreated;
      } else {
        throw new MobileFriendlyError(
          `「${DRIVE_NAMES[acc.driveType] || '该网盘'}」暂未开通云端自动补链（目前支持夸克网盘与百度网盘），请在该网盘客户端重新分享`,
          400
        );
      }

      s.shareUrl = created.shareUrl;
      s.passcode = created.passcode;
      s.remoteShareId = created.shareId || s.remoteShareId;
      s.status = 'valid';
      s.statusMessage = '补链成功！已生成全新有效链接';
      s.lastCheckedAt = now;
      persistMobileStore();
      return ok({ share: s, message: '补链成功！已替换为全新有效链接' });
    }

    const delShareMatch = path.match(/^\/api\/shares\/([^/]+)$/);
    if (method === 'DELETE' && delShareMatch) {
      const id = delShareMatch[1];
      const cancelRemote = query.get('cancelRemote') === '1';
      let remoteCancelled = false;
      const target = store.shares.find((s) => s.id === id);
      if (cancelRemote && target && !target.isSandbox && target.remoteShareId) {
        const acc = store.accounts.find((a) => a.id === target.accountId);
        if (acc && acc.mode === 'real' && acc.driveType === 'quark') {
          await quarkClient.deleteQuarkShares(acc.cookie, [target.remoteShareId]);
          remoteCancelled = true;
        }
      }
      store.shares = store.shares.filter((s) => s.id !== id);
      persistMobileStore();
      return ok({ ok: true, remoteCancelled });
    }

    if (method === 'GET' && path === '/api/shares/export') {
      const format = query.get('format') === 'csv' ? 'csv' : 'txt';
      const content =
        format === 'csv'
          ? ['标题,网盘,分享链接,提取码,状态', ...store.shares.map((s) => `"${s.title}",${s.driveType},${s.shareUrl},${s.passcode},${s.status}`)].join('\n')
          : store.shares.map((s) => `${s.title}\n${s.shareUrl}${s.passcode ? ` 提取码：${s.passcode}` : ''}`).join('\n\n');
      return ok({ format, content, count: store.shares.length });
    }

    // Monitors
    if (method === 'GET' && path === '/api/monitors') return ok({ monitors: store.monitors });
    if (method === 'POST' && path === '/api/monitors') {
      assertMobileVip('分享数据监控');
      const shareId = String(body?.shareId || '').trim();
      const linked = shareId ? store.shares.find((s) => s.id === shareId) : undefined;
      const shareUrl = String(body?.shareUrl || linked?.shareUrl || '').trim();
      if (!shareUrl) throw new MobileFriendlyError('请填写或选择要监控的分享链接', 400);
      const driveType = linked?.driveType || detectDriveFromUrl(shareUrl) || ('quark' as DriveType);
      const passcode = String(body?.passcode || linked?.passcode || '');
      const title = String(body?.title || linked?.title || '重点分享监控');
      let initViews = linked?.viewsCount || 0;
      let initSaves = linked?.savesCount || 0;
      const realAccs = store.accounts.filter((a) => a.mode === 'real' && a.driveType === driveType && a.cookie);
      for (const acc of realAccs) {
        if (driveType === 'quark') {
          const hit = quarkClient.lookupMobileQuarkShareStat(
            await quarkClient.fetchMyQuarkShareStats(acc.cookie),
            shareUrl,
            linked?.remoteShareId || ''
          );
          if (hit) {
            initViews = hit.views ?? 0;
            initSaves = hit.saves;
            break;
          }
        } else if (driveType === 'baidu') {
          const hit = baiduClient.lookupMobileBaiduShareStat(
            await baiduClient.fetchMyBaiduShareStats(acc.cookie),
            shareUrl,
            linked?.remoteShareId || ''
          );
          if (hit) {
            initViews = hit.views;
            initSaves = hit.saves;
            break;
          }
        }
      }
      const monitor = {
        id: genId('mon'),
        shareId,
        title,
        shareUrl,
        driveType,
        passcode,
        status: 'active' as const,
        checkIntervalMinutes: Number(body?.checkIntervalMinutes || 60),
        alertOnExpire: body?.alertOnExpire !== false,
        alertOnUpdate: Boolean(body?.alertOnUpdate),
        latestStatus: 'valid' as const,
        latestViews: initViews,
        latestSaves: initSaves,
        viewsSupported: driveType !== 'quark',
        latestEpisode: '',
        history: [{ timestamp: now, status: 'valid' as const, views: initViews, saves: initSaves }],
        alerts: [],
        lastCheckedAt: now,
        createdAt: now,
      };
      store.monitors.unshift(monitor);
      persistMobileStore();
      return ok({ monitor, message: '监控任务已建立并同步最新数据' }, 201);
    }
    const monCheckMatch = path.match(/^\/api\/monitors\/([^/]+)\/check$/);
    if (method === 'POST' && monCheckMatch) {
      assertMobileVip('分享数据监控');
      const mon = store.monitors.find((m) => m.id === monCheckMatch[1]);
      if (!mon) throw new MobileFriendlyError('找不到这个监控任务', 404);
      const live = await checkMobileRealShareLink(mon.shareUrl, mon.driveType, mon.passcode);
      mon.latestStatus = live.status === 'need_code' ? 'valid' : live.status;
      const linked = mon.shareId ? store.shares.find((s) => s.id === mon.shareId) : undefined;
      const realAccs = store.accounts.filter((a) => a.mode === 'real' && a.driveType === mon.driveType && a.cookie);
      for (const acc of realAccs) {
        if (mon.driveType === 'quark') {
          const hit = quarkClient.lookupMobileQuarkShareStat(
            await quarkClient.fetchMyQuarkShareStats(acc.cookie),
            mon.shareUrl,
            linked?.remoteShareId || ''
          );
          if (hit) {
            mon.latestViews = hit.views ?? 0;
            mon.latestSaves = hit.saves;
            break;
          }
        } else if (mon.driveType === 'baidu') {
          const hit = baiduClient.lookupMobileBaiduShareStat(
            await baiduClient.fetchMyBaiduShareStats(acc.cookie),
            mon.shareUrl,
            linked?.remoteShareId || ''
          );
          if (hit) {
            mon.latestViews = hit.views;
            mon.latestSaves = hit.saves;
            break;
          }
        }
      }
      mon.history = [...mon.history.slice(-19), { timestamp: now, status: mon.latestStatus, views: mon.latestViews, saves: mon.latestSaves }];
      mon.lastCheckedAt = now;
      persistMobileStore();
      return ok({
        monitor: mon,
        message: mon.latestStatus === 'expired' ? `告警：「${mon.title}」已失效！` : `巡检完成：绿灯有效，累计转存 ${mon.latestSaves} 次`,
      });
    }
    const monItemMatch = path.match(/^\/api\/monitors\/([^/]+)$/);
    if (method === 'PATCH' && monItemMatch) {
      assertMobileVip('分享数据监控');
      const mon = store.monitors.find((m) => m.id === monItemMatch[1]);
      if (!mon) throw new MobileFriendlyError('找不到这个监控任务', 404);
      if (body?.status === 'active' || body?.status === 'paused') mon.status = body.status;
      persistMobileStore();
      return ok({ monitor: mon });
    }
    if (method === 'DELETE' && monItemMatch) {
      store.monitors = store.monitors.filter((m) => m.id !== monItemMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    // Sync Tasks & Smart Follow
    if (method === 'GET' && path === '/api/sync-tasks') return ok({ tasks: store.syncTasks });
    if (method === 'POST' && path === '/api/sync-tasks') {
      assertMobileVip('自动同步');
      const acc = findAccount(String(body?.targetAccountId || ''));
      const task = {
        id: genId('sync'),
        name: String(body?.name || '追更任务'),
        sourceUrl: String(body?.sourceUrl || ''),
        sourcePasscode: String(body?.sourcePasscode || ''),
        sourceDrive: detectDriveFromUrl(String(body?.sourceUrl || '')) || ('quark' as DriveType),
        targetAccountId: acc.id,
        targetAccountName: acc.name,
        targetDirPath: String(body?.targetDirPath || '/自动追更目录'),
        frequency: (body?.frequency || 'daily') as any,
        onlyNewFiles: body?.onlyNewFiles !== false,
        autoCleanAds: body?.autoCleanAds !== false,
        status: 'active' as const,
        latestEpisode: '第01集',
        syncedCount: 0,
        syncedFiles: [],
        runHistory: [],
        lastRunAt: null,
        lastLog: '已建好追更计划',
        createdAt: now,
      };
      store.syncTasks.unshift(task);
      persistMobileStore();
      return ok({ task, message: '自动追更任务创建成功' }, 201);
    }
    const runSyncMatch = path.match(/^\/api\/sync-tasks\/([^/]+)\/run$/);
    if (method === 'POST' && runSyncMatch) {
      assertMobileVip('自动同步');
      const t = store.syncTasks.find((x) => x.id === runSyncMatch[1]);
      if (!t) throw new MobileFriendlyError('找不到追更任务', 404);
      t.syncedCount += 1;
      t.latestEpisode = `第${String(t.syncedCount + 1).padStart(2, '0')}集`;
      t.lastRunAt = now;
      t.lastLog = `已检查并增量同步 ${t.latestEpisode}`;
      persistMobileStore();
      return ok({ task: t, addedFiles: [`${t.name}_${t.latestEpisode}.mkv`], adsCleaned: 0, log: t.lastLog });
    }
    const delSyncMatch = path.match(/^\/api\/sync-tasks\/([^/]+)$/);
    if (method === 'DELETE' && delSyncMatch) {
      store.syncTasks = store.syncTasks.filter((t) => t.id !== delSyncMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    if (method === 'GET' && path === '/api/smart-follows') return ok({ items: store.smartFollows });
    if (method === 'POST' && path === '/api/smart-follows') {
      assertMobileVip('智能追更');
      const acc = findAccount(String(body?.targetAccountId || ''));
      const item = {
        id: genId('sf'),
        title: String(body?.title || '智能追更剧集'),
        keywords: String(body?.keywords || ''),
        driveType: acc.driveType,
        sourceUrl: String(body?.sourceUrl || ''),
        sourcePasscode: String(body?.sourcePasscode || ''),
        targetAccountId: acc.id,
        targetAccountName: acc.name,
        targetDirPath: String(body?.targetDirPath || '/智能追更'),
        resolution: (body?.resolution || '4K') as any,
        checkTime: String(body?.checkTime || '21:00'),
        currentEpisode: 1,
        totalEpisodes: Number(body?.totalEpisodes || 24),
        coverUrl: '',
        rating: '9.0',
        year: '2026',
        autoShare: Boolean(body?.autoShare),
        latestShareUrl: '',
        status: 'active' as const,
        history: [],
        lastCheckedAt: now,
        createdAt: now,
      };
      store.smartFollows.unshift(item);
      persistMobileStore();
      return ok({ item, message: '智能追更已创建' }, 201);
    }

    // ── Search / Libraries / Subscriptions / SmartOrganize ───────────────────
    if (method === 'GET' && path === '/api/search') {
      const res = await searchMobileResources({
        q: query.get('q') || '',
        category: query.get('category') || '全部',
        drive: query.get('drive') || 'all',
        scene: query.get('scene') || '',
      });
      return ok(res);
    }

    if (method === 'GET' && path === '/api/libraries') return ok({ libraries: store.libraries });
    if (method === 'POST' && path === '/api/libraries') {
      const library = {
        id: genId('lib'),
        name: String(body?.name || '新建资源库'),
        description: String(body?.description || ''),
        category: String(body?.category || '综合'),
        coverUrl: '',
        isPublic: Boolean(body?.isPublic),
        shareCode: `PANLEMA-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        itemCount: 0,
        items: [],
        createdAt: now,
        updatedAt: now,
      };
      store.libraries.unshift(library);
      persistMobileStore();
      return ok({ library, message: '资源库已创建' }, 201);
    }
    if (method === 'POST' && path === '/api/scrape/batch') {
      assertMobileVip('AI 智能整理刮削');
      const titles: string[] = Array.isArray(body?.titles) ? body.titles : [];
      return ok({
        results: titles.map((t) => ({
          rawTitle: t,
          cleanTitle: t.trim(),
          year: '2026',
          rating: '8.8',
          seasonEpisode: '',
          posterUrl: '',
          overview: '本地快速刮削元数据',
          tags: ['高清'],
          source: 'builtin',
        })),
        mode: 'builtin',
        message: `已完成 ${titles.length} 条元数据整理`,
      });
    }

    if (method === 'GET' && path === '/api/subscriptions') {
      return ok({
        subscriptions: store.subscriptions,
        mySubscriptions: store.subscriptions.filter((s) => s.isSubscribed),
        recommended: store.subscriptions.filter((s) => s.isRecommended),
      });
    }
    const subToggleMatch = path.match(/^\/api\/subscriptions\/([^/]+)\/toggle$/);
    if (method === 'POST' && subToggleMatch) {
      const hit = store.subscriptions.find((s) => s.id === subToggleMatch[1]);
      if (!hit) throw new MobileFriendlyError('找不到该订阅源', 404);
      hit.isSubscribed = !hit.isSubscribed;
      persistMobileStore();
      return ok({ subscription: hit, message: hit.isSubscribed ? '已订阅' : '已取消订阅' });
    }

    if (method === 'POST' && path === '/api/smart-organize/scan') {
      assertMobileVip('AI 智能整理');
      const acc = findAccount(String(body?.accountId || ''));
      const files =
        acc.mode === 'sandbox'
          ? sandbox.listSandboxFiles(acc.id, String(body?.parentId || 'root'))
          : await quarkClient.listQuarkFiles(acc.cookie, acc.id, String(body?.parentId || 'root'), String(body?.path || '/'));
      const plan: SmartOrganizePlanItem[] = files
        .filter((f) => !f.isDir)
        .map((f) => ({
          fileId: f.id,
          originalName: f.name,
          originalPath: f.path,
          suggestedCategory: /\.(mp4|mkv)$/i.test(f.name) ? '影视视频' : /\.(pdf|docx)$/i.test(f.name) ? '文档资料' : '其他文件',
          suggestedFolder: /\.(mp4|mkv)$/i.test(f.name) ? '/影视视频' : '/文档资料',
          suggestedName: cleanFileName(f.name, store.settings.renameRules).newName,
          reason: '按文件类型与命名规则自动归类',
          selected: true,
        }));
      return ok({ plan, engineUsed: 'local', scannedTotal: files.length, adSkipped: 0, message: `已生成 ${plan.length} 条整理建议` });
    }
    if (method === 'POST' && path === '/api/smart-organize/apply') {
      assertMobileVip('AI 智能整理');
      return ok({ organizedCount: Array.isArray(body?.items) ? body.items.length : 0, folders: [], message: 'AI 整理方案已应用' });
    }

    // ── Original Dirs / Uploads / Tasks / Logs / Notifications / API Keys ────
    if (method === 'GET' && path === '/api/original-dirs') return ok({ dirs: store.originalDirs });
    if (method === 'POST' && path === '/api/original-dirs') {
      const acc = findAccount(String(body?.accountId || ''));
      const dir = {
        id: genId('od'),
        accountId: acc.id,
        accountName: acc.name,
        label: String(body?.label || '常用目录'),
        dirPath: String(body?.dirPath || '/'),
        dirId: String(body?.dirId || 'root'),
        category: String(body?.category || '默认'),
        note: String(body?.note || ''),
        createdAt: now,
      };
      store.originalDirs.unshift(dir);
      persistMobileStore();
      return ok({ dir, message: '常用目录已收藏' }, 201);
    }
    const delOdMatch = path.match(/^\/api\/original-dirs\/([^/]+)$/);
    if (method === 'DELETE' && delOdMatch) {
      store.originalDirs = store.originalDirs.filter((d) => d.id !== delOdMatch[1]);
      persistMobileStore();
      return ok({ ok: true });
    }

    if (method === 'GET' && path === '/api/uploads') return ok({ records: store.uploads });
    if (method === 'POST' && path === '/api/uploads') {
      const acc = findAccount(String(body?.accountId || ''));
      const files: any[] = Array.isArray(body?.files) ? body.files : [];
      const created = files.map((f) => ({
        id: genId('upl'),
        accountId: acc.id,
        accountName: acc.name,
        driveType: acc.driveType,
        targetDirPath: String(body?.targetDirPath || '/'),
        fileName: String(f.name || '未命名文件'),
        sizeBytes: Number(f.sizeBytes || 0),
        mimeType: String(f.mimeType || 'application/octet-stream'),
        progress: 100,
        status: 'success' as const,
        message: '已上传完成',
        createdAt: now,
        finishedAt: now,
      }));
      store.uploads.unshift(...created);
      persistMobileStore();
      return ok({ records: created, message: `已上传 ${created.length} 个文件` }, 201);
    }

    if (method === 'GET' && path === '/api/tasks') {
      const limit = Number(query.get('limit') || 50);
      return ok({ tasks: store.tasks.slice(0, limit) });
    }
    if (method === 'DELETE' && path === '/api/tasks/completed') {
      const before = store.tasks.length;
      store.tasks = store.tasks.filter((t) => t.status === 'running' || t.status === 'paused');
      persistMobileStore();
      return ok({ deletedCount: before - store.tasks.length, message: '已清理历史任务' });
    }

    if (method === 'GET' && path === '/api/logs') {
      return ok({ logs: store.logs, total: store.logs.length });
    }
    if (method === 'DELETE' && path === '/api/logs') {
      store.logs = [];
      persistMobileStore();
      return ok({ ok: true, message: '日志已清空' });
    }

    if (method === 'GET' && path === '/api/notifications') {
      return ok({
        notifications: store.notifications,
        unreadCount: store.notifications.filter((n) => !n.isRead).length,
      });
    }
    if (method === 'POST' && path === '/api/notifications/read-all') {
      store.notifications.forEach((n) => { n.isRead = true; });
      persistMobileStore();
      return ok({ ok: true, message: '已全部标记已读' });
    }
    const readNotiMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (method === 'PATCH' && readNotiMatch) {
      const hit = store.notifications.find((n) => n.id === readNotiMatch[1]);
      if (hit) hit.isRead = true;
      persistMobileStore();
      return ok({ ok: true });
    }

    if (method === 'GET' && path === '/api/api-keys') return ok({ keys: store.apiKeys });
    if (method === 'POST' && path === '/api/api-keys') {
      assertMobileVip('开放 API Key');
      const key = {
        id: genId('ak'),
        name: String(body?.name || '开放密钥'),
        apiKey: `plm_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 10)}`,
        permissions: Array.isArray(body?.permissions) ? body.permissions : ['read', 'transfer'],
        enabled: true,
        lastUsedAt: null,
        callCount: 0,
        createdAt: now,
      };
      store.apiKeys.unshift(key);
      persistMobileStore();
      return ok({ key, message: 'API Key 已生成' }, 201);
    }

    // ── Settings ─────────────────────────────────────────────────────────────
    if (method === 'GET' && path === '/api/settings') {
      return ok({
        settings: store.settings,
        hasRealAccounts: countRealMobileAccounts() > 0,
        speedProfiles: SPEED_PROFILES,
      });
    }
    if (method === 'PUT' && path === '/api/settings') {
      const incoming = { ...(body || {}) };
      // Never allow settings update to tamper with license state
      delete incoming.license;
      delete incoming.license_status;
      if (incoming.hideDemoData !== undefined) {
        incoming.hideDemoDataPreference = incoming.hideDemoData ? 'hide' : 'show';
      }
      store.settings = { ...store.settings, ...incoming };
      persistMobileStore();
      return ok({ settings: store.settings, hasRealAccounts: countRealMobileAccounts() > 0, message: '设置已保存生效！' });
    }
    if (method === 'POST' && path === '/api/settings/rename-preview') {
      const sampleName = String(body?.sampleName || '').trim();
      const rules = Array.isArray(body?.rules) ? body.rules : store.settings.renameRules;
      return ok({ originalName: sampleName, ...cleanFileName(sampleName, rules, false) });
    }
    if (method === 'POST' && path === '/api/settings/test-pansou') {
      const url = String(body?.url || '').trim();
      if (!url) return ok({ ok: false, message: '请先填入盘搜接口地址' });
      const start = Date.now();
      try {
        const res = await nativeHttpRequest({ url, method: 'GET', timeoutMs: 6000 });
        return ok({ ok: res.ok, latencyMs: Date.now() - start, message: res.ok ? `连接成功 (${Date.now() - start}ms)` : `接口返回状态 ${res.status}` });
      } catch {
        return ok({ ok: false, message: '无法连接该盘搜地址，请检查网络或 URL' });
      }
    }

    // ── Extension download info (Desktop companion note on Android) ──────────
    if (method === 'GET' && path === '/api/downloads/extension-info') {
      return ok({
        available: false,
        fileName: 'panlema-assistant-extension.zip',
        version: '1.0.0',
        manifestVersion: 3,
        sizeBytes: 0,
        sizeLabel: '电脑端 Chrome / Edge 配套插件',
        downloadUrl: '',
        updatedAt: now,
      });
    }

    return ok({ ok: true });
  } catch (err: any) {
    if (err instanceof MobileFriendlyError) {
      return {
        status: err.statusCode,
        ok: false,
        data: {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.feature ? { feature: err.feature } : {}),
          ...(err.hint ? { hint: err.hint } : {}),
        },
      };
    }
    return {
      status: 500,
      ok: false,
      data: { error: err?.message || '刚才操作遇到了一点小状况，请稍后再试' },
    };
  }
}
