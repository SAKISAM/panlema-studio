import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CrossTransferFileProgress,
  CrossTransferJob,
  CrossTransferSourceItem,
  DriveFileItem,
  DriveType,
} from '../../shared/types.js';
import { db, genId, writeSystemLog } from '../db.js';
import { DRIVE_NAMES } from '../utils/linkParser.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as ucAdapter from '../adapters/uc.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { FriendlyError, type DownloadUrlResult } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord, type AccountRow } from './pipeline.js';

export const REAL_CROSS_SUPPORTED_DRIVES = new Set<DriveType>(['quark', 'uc', 'baidu']);

// Persist any auto-refreshed Desktop Baidu STOKEN cookie back to SQLite accounts table
baiduAdapter.setDesktopBaiduCookieRefreshListener((oldCookie, newCookie) => {
  try {
    const rows = db
      .prepare(`SELECT id, cookie FROM accounts WHERE drive_type = 'baidu' AND mode = 'real'`)
      .all() as Array<{ id: string; cookie: string }>;
    const now = new Date().toISOString();
    for (const row of rows) {
      if (row.cookie && row.cookie.trim() === oldCookie.trim()) {
        db.prepare(`UPDATE accounts SET cookie = ?, updated_at = ? WHERE id = ?`).run(newCookie, now, row.id);
      }
    }
  } catch {
    // non-fatal
  }
});

export const TEMP_DISK_SAFETY_MARGIN_BYTES = 128 * 1024 * 1024; // 128 MB safety margin
export const DEFAULT_PROGRESS_PERSIST_INTERVAL_MS = 600; // 600ms throttle window

let progressPersistIntervalMs = DEFAULT_PROGRESS_PERSIST_INTERVAL_MS;
let customStatfsImpl: typeof fs.promises.statfs | null = null;

export function setProgressPersistIntervalMsForTest(ms: number | null): void {
  progressPersistIntervalMs = ms ?? DEFAULT_PROGRESS_PERSIST_INTERVAL_MS;
}

export function setStatfsImplForTest(impl: typeof fs.promises.statfs | null): void {
  customStatfsImpl = impl;
}

interface ActiveJobRuntime {
  paused: boolean;
  controllers: Set<AbortController>;
  promise: Promise<void>;
  status: CrossTransferJob['status'];
  items: CrossTransferFileProgress[];
  summary: string;
  updatedAt: string;
  lastPersistAt: number;
}

const activeJobs = new Map<string, ActiveJobRuntime>();

export function getTempTransferDir(): string {
  const customDir = String(process.env.PANLEMA_TEMP_DIR || '').trim();
  const dir = customDir ? path.resolve(customDir) : path.join(os.tmpdir(), 'panlema-cross-transfer');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanupOrphanTempPartFiles(tempDir = getTempTransferDir()): {
  scanned: number;
  removed: number;
  removedFiles: string[];
} {
  if (!fs.existsSync(tempDir)) {
    return { scanned: 0, removed: 0, removedFiles: [] };
  }
  const entries = fs.readdirSync(tempDir, { withFileTypes: true });
  let scanned = 0;
  const removedFiles: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.part')) continue;
    scanned++;
    const fullPath = path.join(tempDir, entry.name);
    try {
      fs.unlinkSync(fullPath);
      removedFiles.push(entry.name);
    } catch {
      // Ignore locked/in-use files
    }
  }
  return { scanned, removed: removedFiles.length, removedFiles };
}

function formatHumanBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes || 0));
  if (safe >= 1024 * 1024 * 1024) {
    return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (safe >= 1024 * 1024) {
    return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (safe >= 1024) {
    return `${(safe / 1024).toFixed(1)} KB`;
  }
  return `${Math.round(safe)} B`;
}

export async function ensureSufficientTempDiskSpace(
  requiredFileBytes: number,
  tempDir = getTempTransferDir(),
  statfsOverride?: typeof fs.promises.statfs
): Promise<{ checked: boolean; availableBytes?: number; requiredBytes: number }> {
  const safeFileBytes = Math.max(0, Number(requiredFileBytes || 0));
  const requiredBytes = safeFileBytes + TEMP_DISK_SAFETY_MARGIN_BYTES;
  const statfsFn =
    statfsOverride ??
    customStatfsImpl ??
    (typeof fs.promises.statfs === 'function' ? fs.promises.statfs : undefined);

  if (!statfsFn) {
    return { checked: false, requiredBytes };
  }

  try {
    const stats = await statfsFn(tempDir);
    const bavail = Number((stats as any)?.bavail ?? (stats as any)?.bfree ?? NaN);
    const bsize = Number((stats as any)?.bsize ?? (stats as any)?.frsize ?? NaN);
    if (!Number.isFinite(bavail) || !Number.isFinite(bsize) || bavail < 0 || bsize <= 0) {
      return { checked: false, requiredBytes };
    }
    const availableBytes = bavail * bsize;
    if (availableBytes < requiredBytes) {
      throw new FriendlyError(
        `临时中转目录（${tempDir}）剩余可用磁盘空间不足：当前剩余 ${formatHumanBytes(availableBytes)}，搬运该文件至少需要 ${formatHumanBytes(requiredBytes)}（含 128 MB 安全余量）。请清理磁盘空间或通过环境变量 PANLEMA_TEMP_DIR 切换到剩余空间更大的目录。`,
        507
      );
    }
    return { checked: true, availableBytes, requiredBytes };
  } catch (err: any) {
    if (err instanceof FriendlyError) throw err;
    // Graceful degradation on environments/filesystems without statfs support
    return { checked: false, requiredBytes };
  }
}

function getAccountMap() {
  const rows = db.prepare('SELECT id, name, drive_type FROM accounts').all() as Array<{
    id: string;
    name: string;
    drive_type: DriveType;
  }>;
  return new Map(rows.map((r) => [r.id, r]));
}

export function rowToCrossJob(row: any, accMap = getAccountMap()): CrossTransferJob {
  let items: CrossTransferFileProgress[] = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  const srcAcc = accMap.get(row.source_account_id);
  const dstAcc = accMap.get(row.target_account_id);
  return {
    id: row.id,
    sourceAccountId: row.source_account_id,
    sourceAccountName: srcAcc?.name || '未知源账号',
    sourceDrive: srcAcc?.drive_type || 'quark',
    targetAccountId: row.target_account_id,
    targetAccountName: dstAcc?.name || '未知目标账号',
    targetDrive: dstAcc?.drive_type || 'baidu',
    targetDirPath: row.target_dir_path,
    status: row.status,
    totalFiles: Number(row.total_files || 0),
    completedFiles: Number(row.completed_files || 0),
    totalBytes: Number(row.total_bytes || 0),
    transferredBytes: Number(row.transferred_bytes || 0),
    concurrency: Number(row.concurrency || 3),
    items,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function calculateJobTotals(items: CrossTransferFileProgress[]) {
  const completedFiles = items.filter((i) => i.status === 'done').length;
  const totalBytes = items.reduce((s, it) => s + Number(it.sizeBytes || 0), 0);
  const transferredBytes = items.reduce((s, it) => {
    if (it.status === 'done') return s + Number(it.sizeBytes || 0);
    if (it.status === 'transferring') {
      return s + Math.round((Number(it.sizeBytes || 0) * Number(it.progress || 0)) / 100);
    }
    return s;
  }, 0);
  return {
    totalFiles: items.length,
    completedFiles,
    totalBytes,
    transferredBytes,
  };
}

function mergeActiveRuntime(job: CrossTransferJob): CrossTransferJob {
  const active = activeJobs.get(job.id);
  if (!active) return job;
  const liveItems = active.items.map((it) => ({ ...it }));
  const totals = calculateJobTotals(liveItems);
  return {
    ...job,
    status: active.paused ? 'paused' : active.status,
    totalFiles: totals.totalFiles,
    completedFiles: totals.completedFiles,
    totalBytes: totals.totalBytes,
    transferredBytes: totals.transferredBytes,
    items: liveItems,
    summary: active.summary || job.summary,
    updatedAt: active.updatedAt || job.updatedAt,
  };
}

export function listCrossTransferJobs(): CrossTransferJob[] {
  const accMap = getAccountMap();
  const rows = db
    .prepare('SELECT * FROM cross_transfer_jobs ORDER BY created_at DESC LIMIT 60')
    .all() as Array<any>;
  return rows.map((r) => mergeActiveRuntime(rowToCrossJob(r, accMap)));
}

export function getCrossTransferJobById(jobId: string): CrossTransferJob | null {
  const row = db.prepare('SELECT * FROM cross_transfer_jobs WHERE id = ?').get(jobId) as any;
  if (!row) return null;
  return mergeActiveRuntime(rowToCrossJob(row));
}

function assertAccountCrossTransferSupported(account: AccountRow, role: '来源' | '目标'): void {
  if (account.mode === 'sandbox') return;
  if (!REAL_CROSS_SUPPORTED_DRIVES.has(account.drive_type)) {
    throw new FriendlyError(
      `${role}账号「${account.name}」（${DRIVE_NAMES[account.drive_type]}）暂不支持真实跨盘流式搬运；目前真实模式已支持夸克网盘与百度网盘互传`,
      400
    );
  }
  if (!account.cookie || account.cookie.trim().length < 10) {
    throw new FriendlyError(
      `${role}真实账号「${account.name}」缺少有效 Cookie，请先更新 Cookie 后再启动跨盘搬运`,
      400
    );
  }
}

function normalizeDirPath(p: string): string {
  const cleaned = (p || '/').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned === '/') return '/';
  const withLead = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return withLead.replace(/\/+$/, '') || '/';
}

function joinDrivePath(base: string, rel: string): string {
  const b = normalizeDirPath(base);
  const r = rel.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!r) return b;
  return b === '/' ? `/${r}` : `${b}/${r}`;
}

async function listDriveChildren(
  account: AccountRow,
  folderId: string,
  folderPath: string
): Promise<DriveFileItem[]> {
  if (account.mode === 'sandbox') {
    return sandbox.listSandboxFiles(account.id, folderId);
  }
  if (account.drive_type === 'quark') {
    return quarkAdapter.listFiles(account.cookie, account.id, folderId, folderPath);
  }
  if (account.drive_type === 'uc') {
    return ucAdapter.listFiles(account.cookie, account.id, folderId, folderPath);
  }
  if (account.drive_type === 'baidu') {
    return baiduAdapter.listFiles(account.cookie, account.id, folderPath);
  }
  throw new FriendlyError(`${DRIVE_NAMES[account.drive_type]}暂不支持目录读取`, 400);
}

interface PlannedTransferTree {
  relativeDirs: string[];
  files: Array<{
    sourceFileId: string;
    sourcePath: string;
    fileName: string;
    relativeDir: string;
    relativePath: string;
    sizeBytes: number;
    mimeType: string;
  }>;
}

async function resolveSelectedSourceItems(
  src: AccountRow,
  fileIds: string[],
  providedItems?: CrossTransferSourceItem[]
): Promise<CrossTransferSourceItem[]> {
  const byId = new Map<string, CrossTransferSourceItem>();
  if (Array.isArray(providedItems)) {
    for (const item of providedItems) {
      if (item && item.id) {
        byId.set(String(item.id), {
          id: String(item.id),
          name: String(item.name || item.path?.split('/').filter(Boolean).pop() || item.id),
          path: String(item.path || `/${item.name || item.id}`),
          isDir: Boolean(item.isDir),
          sizeBytes: Number(item.sizeBytes || 0),
          mimeType: item.mimeType || (item.isDir ? 'inode/directory' : 'application/octet-stream'),
        });
      }
    }
  }

  const missingIds = fileIds.filter((id) => id && !byId.has(id));
  if (missingIds.length > 0) {
    if (src.mode === 'sandbox') {
      for (const id of missingIds) {
        const f = sandbox.getSandboxFileById(id);
        if (f && f.accountId === src.id) {
          byId.set(f.id, {
            id: f.id,
            name: f.name,
            path: f.path,
            isDir: f.isDir,
            sizeBytes: f.sizeBytes,
            mimeType: f.mimeType,
          });
        }
      }
    } else {
      const rootItems = await listDriveChildren(src, 'root', '/');
      for (const f of rootItems) {
        if (missingIds.includes(f.id) || missingIds.includes(f.path)) {
          byId.set(f.id, {
            id: f.id,
            name: f.name,
            path: f.path,
            isDir: f.isDir,
            sizeBytes: f.sizeBytes,
            mimeType: f.mimeType,
          });
        }
      }
    }
  }

  return Array.from(byId.values());
}

async function resolveRecursiveTree(
  src: AccountRow,
  selectedItems: CrossTransferSourceItem[],
  maxDepth = 16
): Promise<PlannedTransferTree> {
  const relativeDirSet = new Set<string>();
  const files: PlannedTransferTree['files'] = [];
  const visitedDirKeys = new Set<string>();

  async function walkDir(dirId: string, dirPath: string, relPrefix: string, depth: number) {
    const visitKey = `${dirId}::${dirPath}`;
    if (visitedDirKeys.has(visitKey) || depth > maxDepth) return;
    visitedDirKeys.add(visitKey);

    if (relPrefix) {
      relativeDirSet.add(relPrefix);
    }

    const children = await listDriveChildren(src, dirId, dirPath);
    for (const child of children) {
      const childRel = relPrefix ? `${relPrefix}/${child.name}` : child.name;
      if (child.isDir) {
        await walkDir(child.id, child.path, childRel, depth + 1);
      } else {
        files.push({
          sourceFileId: child.id,
          sourcePath: child.path,
          fileName: child.name,
          relativeDir: relPrefix,
          relativePath: childRel,
          sizeBytes: Math.max(0, Number(child.sizeBytes || 0)),
          mimeType: child.mimeType || 'application/octet-stream',
        });
      }
    }
  }

  for (const item of selectedItems) {
    if (item.isDir) {
      await walkDir(item.id, item.path, item.name, 0);
    } else {
      files.push({
        sourceFileId: item.id,
        sourcePath: item.path,
        fileName: item.name,
        relativeDir: '',
        relativePath: item.name,
        sizeBytes: Math.max(0, Number(item.sizeBytes || 0)),
        mimeType: item.mimeType || 'application/octet-stream',
      });
    }
  }

  return {
    relativeDirs: Array.from(relativeDirSet),
    files,
  };
}

type TargetDirInfo = { id: string; path: string };
type TargetDirCache = Map<string, Promise<TargetDirInfo>>;

async function ensureSingleChildDirectory(
  dst: AccountRow,
  parent: TargetDirInfo,
  segmentName: string,
  signal?: AbortSignal
): Promise<TargetDirInfo> {
  const cleanSeg = segmentName.replace(/[\\/:*?"<>|]/g, '').trim() || segmentName.trim();
  const childPath = parent.path === '/' ? `/${cleanSeg}` : `${parent.path}/${cleanSeg}`;

  if (dst.mode === 'sandbox') {
    const folder = sandbox.ensureSandboxFolderPath(dst.id, childPath);
    return { id: folder.id, path: folder.path };
  }
  if (dst.drive_type === 'quark') {
    const parentFid = !parent.id || parent.id === 'root' || parent.id === '/' ? '0' : parent.id;
    const children = await quarkAdapter.listFiles(dst.cookie, dst.id, parentFid, parent.path);
    const existing = children.find((f) => f.isDir && f.name === cleanSeg);
    if (existing) {
      return { id: existing.id, path: childPath };
    }
    const created = await quarkAdapter.createFolder(dst.cookie, parentFid, cleanSeg);
    return { id: created.fid, path: childPath };
  }
  if (dst.drive_type === 'uc') {
    const parentFid = !parent.id || parent.id === 'root' || parent.id === '/' ? '0' : parent.id;
    const children = await ucAdapter.listFiles(dst.cookie, dst.id, parentFid, parent.path);
    const existing = children.find((f) => f.isDir && f.name === cleanSeg);
    if (existing) {
      return { id: existing.id, path: childPath };
    }
    const created = await ucAdapter.createDirectory(dst.cookie, parentFid, cleanSeg);
    return { id: created.fid, path: childPath };
  }
  if (dst.drive_type === 'baidu') {
    try {
      const children = await baiduAdapter.listFiles(dst.cookie, dst.id, parent.path);
      const existing = children.find((f) => f.isDir && f.name === cleanSeg);
      if (existing) {
        return { id: existing.id || childPath, path: existing.path || childPath };
      }
    } catch {
      // Fall through to idempotent rtype=0 createDirectory
    }
    const created = await baiduAdapter.createDirectory(dst.cookie, parent.path, cleanSeg, signal);
    return { id: created.id, path: childPath };
  }
  throw new FriendlyError(`${DRIVE_NAMES[dst.drive_type]}暂不支持创建目标目录`, 400);
}

async function ensureTargetDirectory(
  dst: AccountRow,
  fullPath: string,
  cache: TargetDirCache,
  signal?: AbortSignal
): Promise<TargetDirInfo> {
  const normalized = normalizeDirPath(fullPath);
  if (normalized === '/') {
    const rootId = dst.mode === 'sandbox' ? 'root' : dst.drive_type === 'baidu' ? '/' : '0';
    return { id: rootId, path: '/' };
  }

  const cached = cache.get(normalized);
  if (cached) return cached;

  const lastSlash = normalized.lastIndexOf('/');
  const parentPath = lastSlash <= 0 ? '/' : normalized.slice(0, lastSlash);
  const segName = normalized.slice(lastSlash + 1);

  const task = (async () => {
    const parentInfo = await ensureTargetDirectory(dst, parentPath, cache, signal);
    return ensureSingleChildDirectory(dst, parentInfo, segName, signal);
  })();

  cache.set(normalized, task);
  try {
    return await task;
  } catch (err) {
    cache.delete(normalized);
    throw err;
  }
}

function isDriveCookieHost(driveType: DriveType, hostname: string): boolean {
  const host = (hostname || '').toLowerCase();
  if (!host) return false;
  if (driveType === 'quark') {
    return host === 'quark.cn' || host.endsWith('.quark.cn');
  }
  if (driveType === 'uc') {
    return host === 'uc.cn' || host.endsWith('.uc.cn');
  }
  if (driveType === 'baidu') {
    return (
      host === 'baidu.com' ||
      host.endsWith('.baidu.com') ||
      host === 'baidupcs.com' ||
      host.endsWith('.baidupcs.com')
    );
  }
  return false;
}

function mergeRedirectSetCookies(baseCookie: string, resHeaders?: Headers): string {
  if (!resHeaders) return baseCookie;
  let lines: string[] = [];
  if (typeof (resHeaders as any).getSetCookie === 'function') {
    const rawList = (resHeaders as any).getSetCookie();
    if (Array.isArray(rawList)) lines = rawList;
  } else {
    const raw = resHeaders.get('set-cookie');
    if (raw) lines = raw.split(/,(?=\s*[A-Za-z0-9_-]+=)/);
  }
  if (lines.length === 0) return baseCookie;

  const jar = new Map<string, string>();
  for (const seg of (baseCookie || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      const k = seg.slice(0, idx).trim();
      const v = seg.slice(idx + 1).trim();
      if (k) jar.set(k, v);
    }
  }
  for (const line of lines) {
    const first = String(line || '').split(';', 1)[0] || '';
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

function persistRefreshedAccountCookie(acc: AccountRow, refreshedCookie?: string): void {
  if (!refreshedCookie || !refreshedCookie.trim() || refreshedCookie.trim() === acc.cookie.trim()) {
    return;
  }
  acc.cookie = refreshedCookie.trim();
  try {
    db.prepare('UPDATE accounts SET cookie = ?, updated_at = ? WHERE id = ?').run(
      acc.cookie,
      new Date().toISOString(),
      acc.id
    );
  } catch {
    // Non-fatal if DB write fails
  }
}

async function fetchDownloadWithAuthRedirects(
  startUrl: string,
  initialHeaders: Record<string, string>,
  driveType: DriveType,
  signal: AbortSignal,
  maxHops = 6
): Promise<Response> {
  let currentUrl = startUrl;
  let activeCookie = String(initialHeaders.Cookie || initialHeaders.cookie || '').trim();
  const baseUa = initialHeaders['User-Agent'] || initialHeaders['user-agent'] || '';
  const baseReferer = initialHeaders.Referer || initialHeaders.referer || '';
  const baseOrigin = initialHeaders.Origin || initialHeaders.origin || '';

  for (let hop = 0; hop <= maxHops; hop++) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(currentUrl);
    } catch {
      return fetch(currentUrl, { method: 'GET', headers: initialHeaders, redirect: 'follow', signal });
    }

    const reqHeaders: Record<string, string> = {};
    if (baseUa) reqHeaders['User-Agent'] = baseUa;

    if (hop === 0 || isDriveCookieHost(driveType, parsedUrl.hostname)) {
      if (activeCookie) reqHeaders.Cookie = activeCookie;
      if (baseReferer) reqHeaders.Referer = baseReferer;
      if (baseOrigin) reqHeaders.Origin = baseOrigin;
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: reqHeaders,
      redirect: 'manual',
      signal,
    });

    activeCookie = mergeRedirectSetCookies(activeCookie, res.headers);

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      res.body?.cancel().catch(() => {});
      if (!location) {
        return res;
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new FriendlyError('网盘下载直链重定向次数过多，请稍后重试', 502);
}

async function resolveDriveDownloadInfo(
  src: AccountRow,
  sourceId: string,
  sourcePath: string,
  signal: AbortSignal
): Promise<DownloadUrlResult> {
  let dlInfo: DownloadUrlResult;
  if (src.drive_type === 'quark') {
    dlInfo = await quarkAdapter.getDownloadUrl(src.cookie, sourceId, signal);
  } else if (src.drive_type === 'uc') {
    dlInfo = await ucAdapter.getDownloadUrl(src.cookie, sourceId, signal);
  } else if (src.drive_type === 'baidu') {
    dlInfo = await baiduAdapter.getDownloadUrl(src.cookie, sourceId, sourcePath, signal);
  } else {
    throw new FriendlyError(`${DRIVE_NAMES[src.drive_type]}暂不支持流式下载直链`, 400);
  }
  persistRefreshedAccountCookie(src, dlInfo.refreshedCookie);
  return dlInfo;
}

async function downloadSourceToTempFile(
  src: AccountRow,
  item: CrossTransferFileProgress,
  signal: AbortSignal,
  onDownloadProgress: (downloadedBytes: number, totalBytes: number) => void
): Promise<{ tempPath: string; sizeBytes: number; md5: string; sha1: string }> {
  const tempDir = getTempTransferDir();
  const tempPath = path.join(
    tempDir,
    `${Date.now()}_${crypto.randomBytes(6).toString('hex')}.part`
  );

  if (src.mode === 'sandbox') {
    const sbFile = sandbox.getSandboxFileById(item.sourceFileId || item.fileId);
    const content = sbFile?.content || `Panlema Sandbox File: ${item.fileName}\nPath: ${item.sourcePath || '/'}`;
    const buf = Buffer.from(content, 'utf8');
    await fs.promises.writeFile(tempPath, buf);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const sha1 = crypto.createHash('sha1').update(buf).digest('hex');
    onDownloadProgress(buf.length, buf.length);
    return { tempPath, sizeBytes: buf.length, md5, sha1 };
  }

  const sourceId = item.sourceFileId || item.fileId;
  const sourcePath = item.sourcePath || `/${item.fileName}`;

  let dlInfo = await resolveDriveDownloadInfo(src, sourceId, sourcePath, signal);
  const expectedInitialSize = Math.max(Number(item.sizeBytes || 0), Number(dlInfo.sizeBytes || 0));
  await ensureSufficientTempDiskSpace(expectedInitialSize, tempDir);

  let res = await fetchDownloadWithAuthRedirects(
    dlInfo.downloadUrl,
    dlInfo.headers,
    src.drive_type,
    signal
  );

  // One-time re-auth retry if CDN returned 403 due to mid-batch __puus rotation
  if (res.status === 403 && (src.drive_type === 'quark' || src.drive_type === 'uc') && !signal.aborted) {
    res.body?.cancel().catch(() => {});
    dlInfo = await resolveDriveDownloadInfo(src, sourceId, sourcePath, signal);
    res = await fetchDownloadWithAuthRedirects(
      dlInfo.downloadUrl,
      dlInfo.headers,
      src.drive_type,
      signal
    );
  }

  if (src.drive_type === 'baidu') {
    res = await baiduAdapter.inspectBaiduDownloadResponse(res, item.fileName);
  } else if (!res.ok) {
    res.body?.cancel().catch(() => {});
    throw new FriendlyError(
      `从「${DRIVE_NAMES[src.drive_type]}」下载文件「${item.fileName}」失败 (HTTP ${res.status}，可能受网盘直链鉴权/防盗链限制)`,
      502
    );
  }

  const contentLength = Number(res.headers.get('content-length') || item.sizeBytes || dlInfo.sizeBytes || 0);
  if (contentLength > expectedInitialSize) {
    try {
      await ensureSufficientTempDiskSpace(contentLength, tempDir);
    } catch (spaceErr) {
      res.body?.cancel().catch(() => {});
      throw spaceErr;
    }
  }
  const md5Hash = crypto.createHash('md5');
  const sha1Hash = crypto.createHash('sha1');
  let downloaded = 0;

  const outStream = fs.createWriteStream(tempPath);
  try {
    if (res.body && typeof (res.body as any).getReader === 'function') {
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      while (true) {
        if (signal.aborted) {
          await reader.cancel().catch(() => {});
          throw new FriendlyError('下载已暂停或取消', 499);
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          md5Hash.update(buf);
          sha1Hash.update(buf);
          downloaded += buf.length;
          if (!outStream.write(buf)) {
            await new Promise<void>((resolve, reject) => {
              outStream.once('drain', resolve);
              outStream.once('error', reject);
            });
          }
          onDownloadProgress(downloaded, Math.max(downloaded, contentLength));
        }
      }
    } else {
      const arrBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      md5Hash.update(buf);
      sha1Hash.update(buf);
      downloaded = buf.length;
      outStream.write(buf);
      onDownloadProgress(downloaded, Math.max(downloaded, contentLength));
    }

    await new Promise<void>((resolve, reject) => {
      outStream.end(() => resolve());
      outStream.on('error', reject);
    });
  } catch (err) {
    outStream.destroy();
    await fs.promises.unlink(tempPath).catch(() => {});
    throw err;
  }

  return {
    tempPath,
    sizeBytes: downloaded,
    md5: md5Hash.digest('hex'),
    sha1: sha1Hash.digest('hex'),
  };
}

async function uploadTempFileToTarget(
  dst: AccountRow,
  targetFolder: { id: string; path: string },
  item: CrossTransferFileProgress,
  downloaded: { tempPath: string; sizeBytes: number; md5: string; sha1: string },
  signal: AbortSignal,
  onUploadProgress: (uploadedBytes: number, totalBytes: number, chunksDone: number, chunksTotal: number) => void
): Promise<DriveFileItem> {
  if (dst.mode === 'sandbox') {
    const textPreview = downloaded.sizeBytes <= 65536
      ? await fs.promises.readFile(downloaded.tempPath, 'utf8').catch(() => '')
      : '';
    onUploadProgress(downloaded.sizeBytes, downloaded.sizeBytes, 1, 1);
    return sandbox.createSandboxFile({
      accountId: dst.id,
      parentId: targetFolder.id,
      parentPath: targetFolder.path,
      name: item.fileName,
      sizeBytes: downloaded.sizeBytes,
      mimeType: item.mimeType || 'application/octet-stream',
      content: textPreview,
    });
  }

  const sourceRef = {
    filePath: downloaded.tempPath,
    sizeBytes: downloaded.sizeBytes,
    md5: downloaded.md5,
    sha1: downloaded.sha1,
  };

  if (dst.drive_type === 'quark') {
    return quarkAdapter.uploadFile(dst.cookie, targetFolder.id, item.fileName, sourceRef, {
      mimeType: item.mimeType,
      accountId: dst.id,
      parentPath: targetFolder.path,
      signal,
      onProgress: (info) =>
        onUploadProgress(info.uploadedBytes, info.totalBytes, info.chunksDone, info.chunksTotal),
    });
  }

  if (dst.drive_type === 'uc') {
    return ucAdapter.uploadFile(dst.cookie, targetFolder.id, item.fileName, sourceRef, {
      mimeType: item.mimeType,
      accountId: dst.id,
      parentPath: targetFolder.path,
      signal,
      onProgress: (info) =>
        onUploadProgress(info.uploadedBytes, info.totalBytes, info.chunksDone, info.chunksTotal),
    });
  }

  if (dst.drive_type === 'baidu') {
    return baiduAdapter.uploadFile(dst.cookie, targetFolder.path, item.fileName, sourceRef, {
      mimeType: item.mimeType,
      accountId: dst.id,
      signal,
      onProgress: (info) =>
        onUploadProgress(info.uploadedBytes, info.totalBytes, info.chunksDone, info.chunksTotal),
    });
  }

  throw new FriendlyError(`${DRIVE_NAMES[dst.drive_type]}暂不支持流式直传`, 400);
}

function persistJobSnapshot(
  jobId: string,
  status: CrossTransferJob['status'],
  items: CrossTransferFileProgress[],
  summary: string
): void {
  const { totalFiles, completedFiles, totalBytes, transferredBytes } = calculateJobTotals(items);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE cross_transfer_jobs
     SET status = ?, total_files = ?, completed_files = ?, total_bytes = ?, transferred_bytes = ?,
         items_json = ?, summary = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    status,
    totalFiles,
    completedFiles,
    totalBytes,
    transferredBytes,
    JSON.stringify(items),
    summary,
    now,
    jobId
  );
}

function launchRealJobExecution(
  jobId: string,
  src: AccountRow,
  dst: AccountRow,
  targetDirPath: string,
  concurrency: number,
  items: CrossTransferFileProgress[],
  dirCache: TargetDirCache,
  relativeDirs: string[] = []
): ActiveJobRuntime {
  const initialSummary = `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`;
  const runtime: ActiveJobRuntime = {
    paused: false,
    controllers: new Set<AbortController>(),
    promise: Promise.resolve(),
    status: 'running',
    items,
    summary: initialSummary,
    updatedAt: new Date().toISOString(),
    lastPersistAt: Date.now(),
  };

  function syncRuntimeSnapshot(
    status: CrossTransferJob['status'],
    summary: string,
    forcePersist: boolean
  ) {
    runtime.status = status;
    runtime.summary = summary;
    runtime.updatedAt = new Date().toISOString();
    const nowMs = Date.now();
    if (forcePersist || nowMs - runtime.lastPersistAt >= progressPersistIntervalMs) {
      runtime.lastPersistAt = nowMs;
      persistJobSnapshot(jobId, status, items, summary);
    }
  }

  const run = async () => {
    const queueIndices = items
      .map((it, idx) => (it.status === 'pending' ? idx : -1))
      .filter((idx) => idx >= 0);

    let cursor = 0;

    async function worker() {
      while (cursor < queueIndices.length) {
        if (runtime.paused) return;
        const idx = queueIndices[cursor++];
        const item = items[idx];
        if (!item || item.status !== 'pending') continue;

        const controller = new AbortController();
        runtime.controllers.add(controller);
        item.status = 'transferring';
        item.progress = 2;
        item.message = `正在从「${DRIVE_NAMES[src.drive_type]}」流式拉取...`;
        syncRuntimeSnapshot(
          'running',
          `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`,
          true
        );

        let tempPath = '';
        try {
          const downloaded = await downloadSourceToTempFile(
            src,
            item,
            controller.signal,
            (dlBytes, total) => {
              const effectiveTotal = Math.max(item.sizeBytes, total, dlBytes);
              const pct =
                effectiveTotal > 0
                  ? Math.min(50, Math.max(2, Math.round((dlBytes / effectiveTotal) * 50)))
                  : 25;
              item.progress = pct;
              item.sizeBytes = effectiveTotal;
              item.message = `正在拉取源盘数据 (${pct}% · ${formatHumanBytes(dlBytes)}/${formatHumanBytes(effectiveTotal)})...`;
              syncRuntimeSnapshot(
                'running',
                `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`,
                false
              );
            }
          );
          tempPath = downloaded.tempPath;
          item.sizeBytes = Math.max(item.sizeBytes, downloaded.sizeBytes);
          item.progress = 50;
          item.message = `拉取完成，正在分片直传至「${DRIVE_NAMES[dst.drive_type]}」...`;
          syncRuntimeSnapshot(
            'running',
            `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`,
            true
          );

          if (runtime.paused || controller.signal.aborted) {
            throw new FriendlyError('搬运任务已暂停', 499);
          }

          const relDir = item.relativePath && item.relativePath.includes('/')
            ? item.relativePath.slice(0, item.relativePath.lastIndexOf('/'))
            : '';
          const destFolderPath = joinDrivePath(targetDirPath, relDir);
          const targetFolder = await ensureTargetDirectory(dst, destFolderPath, dirCache, controller.signal);

          const uploaded = await uploadTempFileToTarget(
            dst,
            targetFolder,
            item,
            downloaded,
            controller.signal,
            (upBytes, total, chunksDone, chunksTotal) => {
              const effectiveTotal = Math.max(item.sizeBytes, total, upBytes);
              const upPct = effectiveTotal > 0 ? Math.round((upBytes / effectiveTotal) * 50) : 50;
              item.progress = Math.min(99, 50 + upPct);
              item.sizeBytes = effectiveTotal;
              item.chunksTotal = Math.max(1, chunksTotal);
              item.chunksDone = Math.min(item.chunksTotal, Math.max(0, chunksDone));
              item.message = `正在分片直传至「${DRIVE_NAMES[dst.drive_type]}」(${item.chunksDone}/${item.chunksTotal} · ${item.progress}%)...`;
              syncRuntimeSnapshot(
                'running',
                `正在搬运 ${items.filter((x) => x.status === 'done').length}/${items.length} 项（并发 ${concurrency}）...`,
                false
              );
            }
          );

          item.fileId = uploaded.id || item.fileId;
          item.targetPath = uploaded.path;
          item.progress = 100;
          item.chunksDone = item.chunksTotal;
          item.status = 'done';
          item.message = `已流式直传至 ${uploaded.path}`;
        } catch (err: any) {
          const isAbort =
            runtime.paused ||
            controller.signal.aborted ||
            err?.name === 'AbortError' ||
            (err instanceof FriendlyError && err.statusCode === 499);

          if (isAbort) {
            item.status = 'pending';
            item.progress = 0;
            item.message = '任务已暂停，点击恢复可继续传输';
          } else {
            item.status = 'failed';
            item.message =
              err instanceof FriendlyError
                ? err.message
                : String(err?.message || '跨盘流式搬运该文件失败');
          }
        } finally {
          runtime.controllers.delete(controller);
          if (tempPath) {
            await fs.promises.unlink(tempPath).catch(() => {});
          }
          syncRuntimeSnapshot(
            runtime.paused ? 'paused' : 'running',
            `已处理 ${items.filter((x) => x.status === 'done' || x.status === 'failed').length}/${items.length} 项`,
            true
          );
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, queueIndices.length)) }, () =>
      worker()
    );
    await Promise.all(workers);

    const doneCount = items.filter((i) => i.status === 'done').length;
    const failedCount = items.filter((i) => i.status === 'failed').length;
    const pendingCount = items.filter((i) => i.status === 'pending').length;

    // Only materialize remaining empty subdirectories (e.g. notice folders) when at least one file succeeded
    if (!runtime.paused && doneCount > 0 && relativeDirs.length > 0) {
      for (const relDir of relativeDirs) {
        if (runtime.paused) break;
        await ensureTargetDirectory(dst, joinDrivePath(targetDirPath, relDir), dirCache).catch(() => {});
      }
    }

    let finalStatus: CrossTransferJob['status'];
    let finalSummary: string;

    if (runtime.paused) {
      finalStatus = 'paused';
      finalSummary = `任务已暂停：已完成 ${doneCount}/${items.length} 项，剩余 ${pendingCount} 项待恢复`;
    } else if (failedCount === 0 && pendingCount === 0) {
      finalStatus = 'success';
      finalSummary = `跨盘流式搬运完成！已将 ${doneCount} 个文件从「${src.name}」搬运至「${dst.name}」的 ${targetDirPath}`;
    } else if (doneCount > 0 && failedCount > 0) {
      finalStatus = 'partial';
      const firstErr = items.find((i) => i.status === 'failed')?.message || '';
      finalSummary = `部分搬运完成：成功 ${doneCount}/${items.length} 项，失败 ${failedCount} 项${firstErr ? `（${firstErr}）` : ''}`;
    } else {
      finalStatus = 'failed';
      const firstErr = items.find((i) => i.status === 'failed')?.message || '请检查账号 Cookie 或网络状态';
      finalSummary = `跨盘搬运失败：0/${items.length} 项成功（${firstErr}）`;
    }

    syncRuntimeSnapshot(finalStatus, finalSummary, true);

    if (finalStatus !== 'paused') {
      const now = new Date().toISOString();
      saveTaskRecord({
        type: 'cross_transfer',
        title: `跨网盘搬运：${src.name} → ${dst.name}`,
        status: finalStatus === 'success' ? 'success' : finalStatus === 'partial' ? 'partial' : 'failed',
        summary: finalSummary,
        steps: [
          {
            title: '递归解析源盘目录树',
            status: 'done',
            detail: `共解析 ${items.length} 个文件`,
            timestamp: now,
          },
          {
            title: '本机流式跨盘中转',
            status: finalStatus === 'failed' ? 'failed' : 'done',
            detail: finalSummary,
            timestamp: now,
          },
        ],
        stats: {
          copiedCount: doneCount,
          failedCount,
          concurrency,
          targetDirPath,
        },
      });
      writeSystemLog(
        finalStatus === 'success' ? 'success' : finalStatus === 'partial' ? 'warn' : 'error',
        'cross_transfer',
        finalSummary
      );
    }

    activeJobs.delete(jobId);
  };

  runtime.promise = run();
  activeJobs.set(jobId, runtime);
  return runtime;
}

export async function startCrossTransferJob(params: {
  sourceAccountId: string;
  targetAccountId: string;
  targetDirPath: string;
  fileIds: string[];
  sourceItems?: CrossTransferSourceItem[];
  concurrency?: number;
  waitForCompletion?: boolean;
}): Promise<{ job: CrossTransferJob; message: string }> {
  const src = getAccountRow(params.sourceAccountId);
  const dst = getAccountRow(params.targetAccountId);
  if (!src || !dst) {
    throw new FriendlyError('请选择有效的来源网盘和目标网盘', 400);
  }
  if (src.id === dst.id) {
    throw new FriendlyError('来源网盘和目标网盘不能是同一个账号哦', 400);
  }

  const fileIds = Array.isArray(params.fileIds) ? params.fileIds.filter(Boolean) : [];
  const sourceItems = Array.isArray(params.sourceItems) ? params.sourceItems : [];
  if (fileIds.length === 0 && sourceItems.length === 0) {
    throw new FriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
  }

  const targetDirPath = normalizeDirPath(params.targetDirPath || '/我的推广资源/跨盘搬运');
  const concurrency = Math.min(8, Math.max(1, Number(params.concurrency || 3)));

  // Fast path: Sandbox -> Sandbox (recursive copy)
  if (src.mode === 'sandbox' && dst.mode === 'sandbox') {
    const idsToCopy = fileIds.length > 0 ? fileIds : sourceItems.map((s) => s.id);
    const result = sandbox.sandboxCopyCrossDrive({
      sourceAccountId: src.id,
      fileIds: idsToCopy,
      targetAccountId: dst.id,
      targetDirPath,
    });

    const items: CrossTransferFileProgress[] = result.copiedFiles.map((f) => {
      const chunks = Math.max(1, Math.min(32, Math.ceil(f.sizeBytes / (256 * 1024 * 1024))));
      const relPath = f.path.startsWith(result.targetFolderPath)
        ? f.path.slice(result.targetFolderPath.length).replace(/^\/+/, '')
        : f.name;
      return {
        fileId: f.id,
        sourceFileId: f.id,
        sourcePath: f.path,
        relativePath: relPath || f.name,
        targetPath: f.path,
        fileName: f.name,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType,
        chunksTotal: chunks,
        chunksDone: chunks,
        progress: 100,
        status: 'done',
        message: `并发 ${concurrency} 分片搬运完成并校验通过`,
      };
    });

    const totalBytes = items.reduce((sum, it) => sum + it.sizeBytes, 0);
    const id = genId('ctj');
    const now = new Date().toISOString();
    const summary = `已将 ${items.length} 个文件${result.copiedDirs.length > 0 ? `（含 ${result.copiedDirs.length} 个子目录）` : ''}从「${src.name}」跨盘搬运至「${dst.name}」的 ${result.targetFolderPath}`;

    db.prepare(
      `INSERT INTO cross_transfer_jobs (
        id, source_account_id, target_account_id, target_dir_path, status,
        total_files, completed_files, total_bytes, transferred_bytes, concurrency,
        items_json, summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'success', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      src.id,
      dst.id,
      result.targetFolderPath,
      items.length,
      items.length,
      totalBytes,
      totalBytes,
      concurrency,
      JSON.stringify(items),
      summary,
      now,
      now
    );

    saveTaskRecord({
      type: 'cross_transfer',
      title: `跨网盘搬运：${src.name} → ${dst.name}`,
      status: 'success',
      summary,
      steps: [
        { title: '递归解析源目录文件树', status: 'done', detail: `共 ${items.length} 个文件、${result.copiedDirs.length} 个子目录`, timestamp: now },
        { title: '并发分片搬运完成', status: 'done', detail: summary, timestamp: now },
      ],
      stats: { copiedCount: items.length, dirsCount: result.copiedDirs.length, concurrency, targetDirPath: result.targetFolderPath },
    });

    writeSystemLog('success', 'cross_transfer', summary);
    const job = getCrossTransferJobById(id)!;
    return { job, message: summary };
  }

  // Real streaming cross-drive path (Real <-> Real or Real <-> Sandbox)
  assertAccountCrossTransferSupported(src, '来源');
  assertAccountCrossTransferSupported(dst, '目标');

  if (dst.mode === 'real' && dst.drive_type === 'baidu') {
    const ensured = await baiduAdapter.ensureDesktopBaiduWriteSession(dst.cookie);
    if (ensured.refreshedCookie && ensured.refreshedCookie !== dst.cookie) {
      dst.cookie = ensured.refreshedCookie;
    }
  }
  if (src.mode === 'real' && src.drive_type === 'baidu') {
    const ensured = await baiduAdapter.ensureDesktopBaiduWriteSession(src.cookie);
    if (ensured.refreshedCookie && ensured.refreshedCookie !== src.cookie) {
      src.cookie = ensured.refreshedCookie;
    }
  }

  const resolvedSelection = await resolveSelectedSourceItems(src, fileIds, sourceItems);
  if (resolvedSelection.length === 0) {
    throw new FriendlyError('未能定位选中的来源文件或文件夹，请刷新源目录列表后重试', 400);
  }

  const tree = await resolveRecursiveTree(src, resolvedSelection);
  const dirCache: TargetDirCache = new Map();
  const normalizedTargetRoot = normalizeDirPath(targetDirPath);

  const id = genId('ctj');
  const now = new Date().toISOString();
  const items: CrossTransferFileProgress[] = tree.files.map((f) => {
    const estimatedChunkSize =
      dst.drive_type === 'baidu' ? baiduAdapter.selectBaiduBlockSize(f.sizeBytes) : 4 * 1024 * 1024;
    const chunks = Math.max(1, Math.ceil(Math.max(1, f.sizeBytes) / estimatedChunkSize));
    return {
      fileId: f.sourceFileId,
      sourceFileId: f.sourceFileId,
      sourcePath: f.sourcePath,
      relativePath: f.relativePath,
      targetPath: joinDrivePath(normalizedTargetRoot, f.relativePath),
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
      chunksTotal: chunks,
      chunksDone: 0,
      progress: 0,
      status: 'pending',
      message: '已加入流式搬运队列',
    };
  });

  const totalBytes = items.reduce((sum, it) => sum + it.sizeBytes, 0);

  // Edge case: user selected only empty directories -> create them explicitly
  if (items.length === 0) {
    const rootEnsured = await ensureTargetDirectory(dst, normalizedTargetRoot, dirCache);
    for (const relDir of tree.relativeDirs) {
      await ensureTargetDirectory(dst, joinDrivePath(rootEnsured.path, relDir), dirCache);
    }
    const summary = `已在「${dst.name}」的 ${rootEnsured.path} 创建 ${tree.relativeDirs.length} 个对应子目录（所选目录内暂无文件）`;
    db.prepare(
      `INSERT INTO cross_transfer_jobs (
        id, source_account_id, target_account_id, target_dir_path, status,
        total_files, completed_files, total_bytes, transferred_bytes, concurrency,
        items_json, summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'success', 0, 0, 0, 0, ?, '[]', ?, ?, ?)`
    ).run(id, src.id, dst.id, rootEnsured.path, concurrency, summary, now, now);
    const job = getCrossTransferJobById(id)!;
    return { job, message: summary };
  }

  const initialSummary = `已启动跨盘流式搬运：共 ${items.length} 个文件（${tree.relativeDirs.length} 个子目录），并发 ${concurrency} 线程`;
  db.prepare(
    `INSERT INTO cross_transfer_jobs (
      id, source_account_id, target_account_id, target_dir_path, status,
      total_files, completed_files, total_bytes, transferred_bytes, concurrency,
      items_json, summary, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'running', ?, 0, ?, 0, ?, ?, ?, ?, ?)`
  ).run(
    id,
    src.id,
    dst.id,
    normalizedTargetRoot,
    items.length,
    totalBytes,
    concurrency,
    JSON.stringify(items),
    initialSummary,
    now,
    now
  );

  const runtime = launchRealJobExecution(
    id,
    src,
    dst,
    normalizedTargetRoot,
    concurrency,
    items,
    dirCache,
    tree.relativeDirs
  );
  if (params.waitForCompletion) {
    await runtime.promise;
  }

  const job = getCrossTransferJobById(id)!;
  return { job, message: job.summary };
}

export async function controlCrossTransferJob(
  jobId: string,
  action: 'pause' | 'resume' | 'retry',
  opts: { waitForCompletion?: boolean } = {}
): Promise<{ job: CrossTransferJob; message: string }> {
  const row = db.prepare('SELECT * FROM cross_transfer_jobs WHERE id = ?').get(jobId) as any;
  if (!row) {
    throw new FriendlyError('找不到该跨盘搬运任务', 404);
  }

  const currentJob = rowToCrossJob(row);
  const src = getAccountRow(currentJob.sourceAccountId);
  const dst = getAccountRow(currentJob.targetAccountId);
  const isSandboxPair = src?.mode === 'sandbox' && dst?.mode === 'sandbox';

  if (action === 'pause') {
    const active = activeJobs.get(jobId);
    if (active) {
      active.paused = true;
      for (const ctrl of active.controllers) {
        ctrl.abort();
      }
      await active.promise.catch(() => {});
    } else {
      const summary = '任务已手动暂停，可随时点击恢复继续传输';
      persistJobSnapshot(jobId, 'paused', currentJob.items, summary);
    }
    const updated = getCrossTransferJobById(jobId)!;
    return { job: updated, message: updated.summary };
  }

  if (action === 'resume' || action === 'retry') {
    if (activeJobs.has(jobId)) {
      const runningJob = getCrossTransferJobById(jobId)!;
      return { job: runningJob, message: '该跨盘搬运任务正在执行中' };
    }

    if (isSandboxPair) {
      const items = currentJob.items.map((it) => ({
        ...it,
        status: 'done' as const,
        progress: 100,
        chunksDone: it.chunksTotal,
        message: `已${action === 'retry' ? '重试校验' : '恢复'}并完成搬运`,
      }));
      const summary = `任务已${action === 'retry' ? '重试' : '恢复'}并全部完成分片校验`;
      persistJobSnapshot(jobId, 'success', items, summary);
      const updated = getCrossTransferJobById(jobId)!;
      return { job: updated, message: summary };
    }

    if (!src || !dst) {
      throw new FriendlyError('原账号已被删除，无法恢复或重试此搬运任务', 400);
    }
    assertAccountCrossTransferSupported(src, '来源');
    assertAccountCrossTransferSupported(dst, '目标');

    if (dst.mode === 'real' && dst.drive_type === 'baidu') {
      const ensured = await baiduAdapter.ensureDesktopBaiduWriteSession(dst.cookie);
      if (ensured.refreshedCookie && ensured.refreshedCookie !== dst.cookie) {
        dst.cookie = ensured.refreshedCookie;
      }
    }
    if (src.mode === 'real' && src.drive_type === 'baidu') {
      const ensured = await baiduAdapter.ensureDesktopBaiduWriteSession(src.cookie);
      if (ensured.refreshedCookie && ensured.refreshedCookie !== src.cookie) {
        src.cookie = ensured.refreshedCookie;
      }
    }

    const items: CrossTransferFileProgress[] = currentJob.items.map((it) => {
      if (action === 'retry' && (it.status === 'failed' || it.status === 'transferring')) {
        return { ...it, status: 'pending', progress: 0, chunksDone: 0, message: '等待重试流式搬运...' };
      }
      if (action === 'resume' && it.status === 'transferring') {
        return { ...it, status: 'pending', progress: 0, chunksDone: 0, message: '等待恢复流式搬运...' };
      }
      return it;
    });

    const hasPending = items.some((i) => i.status === 'pending');
    if (!hasPending) {
      const allDone = items.every((i) => i.status === 'done');
      const status: CrossTransferJob['status'] = allDone ? 'success' : 'failed';
      const summary = allDone
        ? '该任务所有文件均已完成，无需重复搬运'
        : '存在失败项，请点击「重试」重新尝试失败文件';
      persistJobSnapshot(jobId, status, items, summary);
      const updated = getCrossTransferJobById(jobId)!;
      return { job: updated, message: summary };
    }

    const dirCache: TargetDirCache = new Map();
    const resumeMsg = `正在${action === 'retry' ? '重试失败项' : '恢复未完成项'}...`;
    persistJobSnapshot(jobId, 'running', items, resumeMsg);
    const runtime = launchRealJobExecution(
      jobId,
      src,
      dst,
      currentJob.targetDirPath,
      currentJob.concurrency,
      items,
      dirCache
    );
    if (opts.waitForCompletion) {
      await runtime.promise;
    }
    const updated = getCrossTransferJobById(jobId)!;
    return { job: updated, message: updated.summary };
  }

  return { job: currentJob, message: currentJob.summary };
}

export function deleteCrossTransferJob(jobId: string): void {
  const active = activeJobs.get(jobId);
  if (active) {
    active.paused = true;
    for (const ctrl of active.controllers) {
      ctrl.abort();
    }
    activeJobs.delete(jobId);
  }
  db.prepare('DELETE FROM cross_transfer_jobs WHERE id = ?').run(jobId);
}
