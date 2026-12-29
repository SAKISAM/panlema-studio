import type {
  ApiKeyRecord,
  AppSettings,
  BrowserSyncResponse,
  CrossTransferJob,
  CrossTransferSourceItem,
  DriveAccount,
  DriveFileItem,
  DriveType,
  ExtensionDownloadInfo,
  LicenseActivateResponse,
  LicenseStatusResponse,
  NotificationItem,
  OriginalDirBookmark,
  ParsedLink,
  PipelineRunRequest,
  PipelineRunResult,
  QrProvider,
  QrSessionCreateResponse,
  QrSessionStatusResponse,
  RenamePreviewItem,
  ResourceCatalogItem,
  ResourceLibrary,
  ShareMonitorRecord,
  ShareRecord,
  SmartFollowItem,
  SmartOrganizePlanItem,
  SubscriptionSource,
  SyncFrequency,
  SyncTask,
  SystemLogRecord,
  TaskRecord,
  TextConvertResponse,
  TransferRecord,
  UploadRecord,
} from '@shared/types';

import { notifyVipRequired, VipRequiredError } from './vipError';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { handleMobileApiRequest } from '@/mobile-engine/router';
import { cloneMobilePayload } from '@/mobile-engine/utils';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  if (isAndroidNative()) {
    const mobileRes = await handleMobileApiRequest(url, init);
    if (!mobileRes.ok) {
      if (mobileRes.status === 403 && mobileRes.data?.code === 'VIP_REQUIRED') {
        const feature = String(mobileRes.data?.feature || '');
        notifyVipRequired(feature);
        throw new VipRequiredError(
          mobileRes.data?.error || '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
          feature
        );
      }
      throw new Error(mobileRes.data?.error || '刚才操作没成功，请稍后再试一次');
    }
    return cloneMobilePayload(mobileRes.data) as T;
  }

  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.code === 'VIP_REQUIRED') {
      const feature = String(data?.feature || '');
      notifyVipRequired(feature);
      throw new VipRequiredError(
        data?.error || '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
        feature
      );
    }
    throw new Error(data?.error || '刚才操作没成功，请稍后再试一次');
  }
  return data as T;
}

export const api = {
  // ── 0. License / Free & VIP Activation ─────────────────────────────────────
  getLicenseStatus() {
    return request<LicenseStatusResponse>('/api/license/status');
  },

  async activateLicense(code: string): Promise<LicenseActivateResponse> {
    if (isAndroidNative()) {
      const mobileRes = await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      if (!mobileRes.ok) {
        return {
          ok: false,
          tier: 'free',
          isVip: false,
          activatedAt: null,
          codeMasked: null,
          expiresAt: null,
          source: 'none',
          vipFeatures: [],
          error: mobileRes.data?.error || '激活码无效，请核对后重试，或扫码添加网盘指导老师企业微信获取 VIP 激活码',
        };
      }
      return cloneMobilePayload(mobileRes.data) as LicenseActivateResponse;
    }

    const res = await fetch('/api/license/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const data = (await res.json().catch(() => ({}))) as LicenseActivateResponse;
    if (!res.ok) {
      return {
        ok: false,
        tier: 'free',
        isVip: false,
        activatedAt: null,
        codeMasked: null,
        expiresAt: null,
        source: 'none',
        vipFeatures: [],
        error: data?.error || '激活码无效，请核对后重试，或扫码添加网盘指导老师企业微信获取 VIP 激活码',
      };
    }
    return data;
  },

  deactivateLicense() {
    return request<LicenseActivateResponse>('/api/license/deactivate', {
      method: 'POST',
    });
  },

  // ── 1. Pipeline & Parsing ──────────────────────────────────────────────────
  parseLinks(text: string) {
    return request<{ links: ParsedLink[]; count: number }>('/api/parse-links', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  runPipeline(payload: PipelineRunRequest) {
    return request<PipelineRunResult>('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── 2. Accounts, QR Login, File Browser, OriginalDirs, Uploads ─────────────
  getAccounts() {
    return request<{ accounts: DriveAccount[] }>('/api/accounts');
  },

  createQrLogin(provider: QrProvider, alias?: string) {
    return request<QrSessionCreateResponse>('/api/accounts/qr/create', {
      method: 'POST',
      body: JSON.stringify({ provider, alias }),
    });
  },

  getQrLoginStatus(sessionId: string, alias?: string) {
    const qs = alias?.trim() ? `?alias=${encodeURIComponent(alias.trim())}` : '';
    return request<QrSessionStatusResponse>(
      `/api/accounts/qr/status/${encodeURIComponent(sessionId)}${qs}`
    );
  },

  cancelQrLogin(sessionId: string) {
    return request<{ ok: boolean }>(
      `/api/accounts/qr/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
  },

  testCookie(driveType: DriveType, cookie: string) {
    return request<{ ok: boolean; nickname?: string; usedBytes?: number; totalBytes?: number; message: string }>(
      '/api/accounts/test-cookie',
      { method: 'POST', body: JSON.stringify({ driveType, cookie }) }
    );
  },

  createAccount(payload: { driveType: DriveType; mode: 'sandbox' | 'real'; name?: string; cookie?: string }) {
    return request<{ account: DriveAccount }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyAccount(accountId: string) {
    return request<{ ok: boolean; account: DriveAccount; message: string }>(
      `/api/accounts/${accountId}/verify`,
      { method: 'POST' }
    );
  },

  openBaiduSecurityVerify(accountId: string) {
    return request<{ ok: boolean; cancelled?: boolean; account?: DriveAccount; message: string }>(
      `/api/accounts/${accountId}/baidu-security-verify`,
      { method: 'POST' }
    );
  },

  deleteAccount(accountId: string) {
    return request<{ ok: boolean }>(`/api/accounts/${accountId}`, { method: 'DELETE' });
  },

  listFiles(accountId: string, parentId = 'root', path = '/') {
    const qs = new URLSearchParams({ parentId, path }).toString();
    return request<{ files: DriveFileItem[]; adCount: number }>(
      `/api/accounts/${accountId}/files?${qs}`
    );
  },

  listDirectories(accountId: string, parentId?: string, parentPath?: string) {
    const params = new URLSearchParams();
    if (parentId !== undefined && parentId !== '') params.set('parentId', parentId);
    if (parentPath !== undefined && parentPath !== '') params.set('parentPath', parentPath);
    const qs = params.toString();
    return request<{
      directories: Array<{ id: string; name: string; path: string; parentId: string }>;
      parentId?: string;
      parentPath?: string;
    }>(`/api/accounts/${accountId}/directories${qs ? `?${qs}` : ''}`);
  },

  createFolder(accountId: string, parentId: string, parentPath: string, name: string) {
    return request<{ folder: DriveFileItem; message: string }>(`/api/accounts/${accountId}/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ parentId, parentPath, name }),
    });
  },

  deleteFiles(accountId: string, fileIds: string[], filePaths?: string[]) {
    return request<{ deletedCount: number; message: string }>(`/api/accounts/${accountId}/files/delete`, {
      method: 'POST',
      body: JSON.stringify({ fileIds, ...(filePaths ? { filePaths } : {}) }),
    });
  },

  moveFiles(accountId: string, fileIds: string[], targetDirPath: string, filePaths?: string[]) {
    return request<{ movedCount: number; targetFolderPath: string; message: string }>(
      `/api/accounts/${accountId}/files/move`,
      { method: 'POST', body: JSON.stringify({ fileIds, targetDirPath, ...(filePaths ? { filePaths } : {}) }) }
    );
  },

  copyFiles(accountId: string, fileIds: string[], targetDirPath: string) {
    return request<{ copiedCount: number; targetFolderPath: string; message: string }>(
      `/api/accounts/${accountId}/files/copy`,
      { method: 'POST', body: JSON.stringify({ fileIds, targetDirPath }) }
    );
  },

  getFileInfo(accountId: string, file: DriveFileItem) {
    const qs = new URLSearchParams({
      name: file.name,
      path: file.path,
      sizeBytes: String(file.sizeBytes || 0),
      mimeType: file.mimeType || '',
      isDir: file.isDir ? '1' : '0',
    }).toString();
    return request<{
      file: DriveFileItem;
      accountName: string;
      previewType: 'text' | 'video' | 'image' | 'pdf' | 'archive' | 'folder' | 'other';
      previewText: string;
      previewImageUrl?: string;
      sha1Mock: string;
    }>(`/api/accounts/${accountId}/files/${encodeURIComponent(file.id)}/info?${qs}`);
  },

  getOriginalDirs() {
    return request<{ dirs: OriginalDirBookmark[] }>('/api/original-dirs');
  },

  createOriginalDir(payload: {
    accountId: string;
    label: string;
    dirPath: string;
    dirId?: string;
    category?: string;
    note?: string;
  }) {
    return request<{ dir: OriginalDirBookmark; message: string }>('/api/original-dirs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteOriginalDir(id: string) {
    return request<{ ok: boolean }>(`/api/original-dirs/${id}`, { method: 'DELETE' });
  },

  getUploads() {
    return request<{ records: UploadRecord[] }>('/api/uploads');
  },

  createUploads(payload: {
    accountId: string;
    targetDirPath: string;
    targetDirId?: string;
    files: Array<{
      name: string;
      sizeBytes?: number;
      mimeType?: string;
      content?: string;
      contentBase64?: string;
    }>;
  }) {
    return request<{ records: UploadRecord[]; message: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteUpload(id: string) {
    return request<{ ok: boolean }>(`/api/uploads/${id}`, { method: 'DELETE' });
  },

  // ── 3. Batch Transfer, TextConvert, TransferRecords, CrossTransferJobs ─────
  getTransferRecords(status = 'all', mode = 'all') {
    const qs = new URLSearchParams({ status, mode }).toString();
    return request<{ records: TransferRecord[] }>(`/api/transfer-records?${qs}`);
  },

  deleteTransferRecord(id: string) {
    return request<{ ok: boolean }>(`/api/transfer-records/${id}`, { method: 'DELETE' });
  },

  runBatchTransfer(payload: {
    rawText: string;
    targetAccountId: string;
    pathTemplate: string;
    targetDirId?: string;
    category: string;
    cleanAds: boolean;
    insertPromo: boolean;
    cleanRename: boolean;
    createShare: boolean;
    sharePasscode?: string;
  }) {
    return request<PipelineRunResult & { resolvedDir: string }>('/api/transfer/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runTextConvert(payload: {
    rawText: string;
    targetAccountId: string;
    targetDirPath: string;
    targetDirId?: string;
    cleanAds: boolean;
    insertPromo: boolean;
    cleanRename: boolean;
    sharePasscode?: string;
    keepPasscodeFormat?: boolean;
  }) {
    return request<TextConvertResponse>('/api/text-convert', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  crossTransfer(payload: {
    sourceAccountId: string;
    targetAccountId: string;
    targetDirPath: string;
    fileIds: string[];
    sourceItems?: CrossTransferSourceItem[];
    concurrency?: number;
  }) {
    return request<{
      jobId?: string;
      copiedCount: number;
      failedCount?: number;
      status?: CrossTransferJob['status'];
      targetFolderPath: string;
      job?: CrossTransferJob;
      message: string;
    }>('/api/cross-transfer', { method: 'POST', body: JSON.stringify(payload) });
  },

  getCrossTransferJobs() {
    return request<{ jobs: CrossTransferJob[] }>('/api/cross-transfer-jobs');
  },

  getCrossTransferJob(id: string) {
    return request<{ job: CrossTransferJob }>(`/api/cross-transfer-jobs/${encodeURIComponent(id)}`);
  },

  createCrossTransferJob(payload: {
    sourceAccountId: string;
    targetAccountId: string;
    targetDirPath: string;
    fileIds: string[];
    sourceItems?: CrossTransferSourceItem[];
    concurrency?: number;
    waitForCompletion?: boolean;
  }) {
    return request<{ job: CrossTransferJob; message: string }>('/api/cross-transfer-jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCrossTransferJob(id: string, action: 'pause' | 'resume' | 'retry') {
    return request<{ job: CrossTransferJob; message: string }>(`/api/cross-transfer-jobs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    });
  },

  deleteCrossTransferJob(id: string) {
    return request<{ ok: boolean }>(`/api/cross-transfer-jobs/${id}`, { method: 'DELETE' });
  },

  // ── 4. Standalone Tools: AdRemove, AdAdd, BatchRename ──────────────────────
  cleanAds(accountId: string, parentId: string, path: string, recursive = false) {
    return request<{ removedCount: number; removedNames: string[]; message: string }>(
      `/api/accounts/${accountId}/clean-ads`,
      { method: 'POST', body: JSON.stringify({ parentId, path, recursive }) }
    );
  },

  insertPromo(accountId: string, parentId: string, path: string) {
    return request<{ file: DriveFileItem; message: string }>(
      `/api/accounts/${accountId}/insert-promo`,
      { method: 'POST', body: JSON.stringify({ parentId, path }) }
    );
  },

  renamePreview(accountId: string, parentId: string, path: string) {
    return request<{ preview: RenamePreviewItem[]; changedCount: number }>(
      `/api/accounts/${accountId}/rename-preview`,
      { method: 'POST', body: JSON.stringify({ parentId, path }) }
    );
  },

  renameApply(accountId: string, items: Array<{ fileId: string; filePath?: string; newName: string; originalName?: string }>) {
    return request<{ renamedCount: number; message: string }>(
      `/api/accounts/${accountId}/rename-apply`,
      { method: 'POST', body: JSON.stringify({ items }) }
    );
  },

  scanAdRemove(payload: { accountId: string; parentId: string; path: string; recursive: boolean }) {
    return request<{ scannedCount: number; adFiles: DriveFileItem[]; message: string }>(
      '/api/tools/ad-remove/scan',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  executeAdRemove(payload: { accountId: string; fileIds: string[]; filePaths?: string[]; fileNames?: string[]; path?: string }) {
    return request<{ removedCount: number; message: string }>('/api/tools/ad-remove/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadPromoImage(payload: {
    fileName: string;
    base64: string;
    mimeType?: string;
    templateName?: string;
    saveAsTemplate?: boolean;
    setAsDefault?: boolean;
    position?: 'top' | 'recursive';
  }) {
    return request<{
      assetId: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      url: string;
      template?: AppSettings['promoTemplates'][number];
      message: string;
    }>('/api/promo/upload-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deletePromoAsset(filename: string) {
    return request<{ ok: boolean }>(`/api/promo/assets/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    });
  },

  executeAdAdd(payload: {
    accountId: string;
    targetFolderIds: string[];
    targetFolderPaths?: Record<string, string>;
    mode?: 'text' | 'image' | 'both';
    fileName?: string;
    content?: string;
    imageAssets?: Array<{ assetId: string; fileName?: string; mimeType?: string }>;
    recursive: boolean;
  }) {
    return request<{ insertedCount: number; insertedPaths: string[]; insertedFiles?: DriveFileItem[]; message: string }>(
      '/api/tools/ad-add/execute',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  previewBatchRename(payload: {
    accountId: string;
    parentId: string;
    path: string;
    recursive: boolean;
    applyCleanRules: boolean;
    findText: string;
    replaceText: string;
    regexPattern: string;
    regexReplacement: string;
    prefix: string;
    suffix: string;
    normalizeEpisode: boolean;
    episodeSeason: number;
  }) {
    return request<{ preview: RenamePreviewItem[]; totalCount: number; changedCount: number }>(
      '/api/tools/batch-rename/preview',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  executeBatchRename(accountId: string, items: Array<{ fileId: string; filePath?: string; newName: string; originalName?: string }>) {
    return request<{ renamedCount: number; message: string }>('/api/tools/batch-rename/execute', {
      method: 'POST',
      body: JSON.stringify({ accountId, items }),
    });
  },

  // ── 5. Shares, Batch CreateShare, ShareDirBrowse, Export, Monitors ─────────
  createShare(accountId: string, payload: { fileIds: string[]; title: string; passcode?: string; targetDirPath: string }) {
    return request<{ share: ShareRecord; message: string }>(
      `/api/accounts/${accountId}/create-share`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  batchCreateShares(payload: {
    accountId: string;
    items: Array<{ fileId: string; title: string; path?: string }>;
    expireDays: number;
    passcodeMode: 'none' | 'random' | 'custom';
    customPasscode?: string;
    exportTemplate?: string;
  }) {
    return request<{ shares: ShareRecord[]; exportedText: string; message: string }>(
      '/api/shares/batch-create',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  getShares() {
    return request<{
      shares: ShareRecord[];
      summary: { total: number; valid: number; expired: number };
    }>('/api/shares');
  },

  browseShareDir(shareId: string) {
    return request<{
      shareId: string;
      title: string;
      shareUrl: string;
      passcode: string;
      targetDirPath: string;
      files: Array<{ id: string; name: string; isDir: boolean; sizeBytes: number; path: string }>;
    }>(`/api/shares/${shareId}/browse`);
  },

  exportShares(format: 'csv' | 'txt' = 'txt', status = 'all') {
    const qs = new URLSearchParams({ format, status }).toString();
    return request<{ format: string; content: string; count: number }>(`/api/shares/export?${qs}`);
  },

  checkAllShares() {
    return request<{
      shares: ShareRecord[];
      summary: { total: number; valid: number; expired: number; unknown: number };
      message: string;
    }>('/api/shares/check-all', { method: 'POST' });
  },

  checkSingleLink(url: string, driveType?: DriveType, passcode = '') {
    return request<{ status: string; title?: string; message: string }>('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url, driveType, passcode }),
    });
  },

  repairShare(shareId: string) {
    return request<{ share: ShareRecord; message: string }>(
      `/api/shares/${shareId}/repair`,
      { method: 'POST' }
    );
  },

  deleteShare(shareId: string, cancelRemote = false) {
    const qs = cancelRemote ? '?cancelRemote=1' : '';
    return request<{ ok: boolean; remoteCancelled?: boolean }>(`/api/shares/${shareId}${qs}`, { method: 'DELETE' });
  },

  getMonitors() {
    return request<{ monitors: ShareMonitorRecord[] }>('/api/monitors');
  },

  createMonitor(payload: {
    shareId?: string;
    title?: string;
    shareUrl?: string;
    passcode?: string;
    checkIntervalMinutes?: number;
    alertOnExpire?: boolean;
    alertOnUpdate?: boolean;
  }) {
    return request<{ monitor: ShareMonitorRecord; message: string }>('/api/monitors', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  checkMonitor(id: string) {
    return request<{ monitor: ShareMonitorRecord; message: string }>(`/api/monitors/${id}/check`, {
      method: 'POST',
    });
  },

  updateMonitor(id: string, status: 'active' | 'paused') {
    return request<{ monitor: ShareMonitorRecord }>(`/api/monitors/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  deleteMonitor(id: string) {
    return request<{ ok: boolean }>(`/api/monitors/${id}`, { method: 'DELETE' });
  },

  // ── 6. Auto Sync & Smart Follow ────────────────────────────────────────────
  getSyncTasks() {
    return request<{ tasks: SyncTask[] }>('/api/sync-tasks');
  },

  createSyncTask(payload: {
    name?: string;
    sourceUrl: string;
    sourcePasscode?: string;
    targetAccountId: string;
    targetDirPath: string;
    targetDirId?: string;
    frequency: SyncFrequency;
    onlyNewFiles: boolean;
    autoCleanAds: boolean;
  }) {
    return request<{ task: SyncTask; message: string }>('/api/sync-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runSyncTask(syncId: string) {
    return request<{ task: SyncTask; addedFiles: string[]; adsCleaned: number; log: string }>(
      `/api/sync-tasks/${syncId}/run`,
      { method: 'POST' }
    );
  },

  updateSyncTask(syncId: string, payload: { status?: 'active' | 'paused'; frequency?: SyncFrequency }) {
    return request<{ task: SyncTask }>(`/api/sync-tasks/${syncId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteSyncTask(syncId: string) {
    return request<{ ok: boolean }>(`/api/sync-tasks/${syncId}`, { method: 'DELETE' });
  },

  getSmartFollows() {
    return request<{ items: SmartFollowItem[] }>('/api/smart-follows');
  },

  createSmartFollow(payload: {
    title: string;
    keywords?: string;
    sourceUrl?: string;
    sourcePasscode?: string;
    targetAccountId: string;
    targetDirPath: string;
    targetDirId?: string;
    resolution: '4K' | '1080P' | '原盘' | '不限';
    checkTime: string;
    totalEpisodes: number;
    autoShare: boolean;
  }) {
    return request<{ item: SmartFollowItem; message: string }>('/api/smart-follows', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  checkSmartFollow(id: string) {
    return request<{ item: SmartFollowItem; message: string }>(`/api/smart-follows/${id}/check`, {
      method: 'POST',
    });
  },

  updateSmartFollow(id: string, status: 'active' | 'paused') {
    return request<{ item: SmartFollowItem }>(`/api/smart-follows/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  deleteSmartFollow(id: string) {
    return request<{ ok: boolean }>(`/api/smart-follows/${id}`, { method: 'DELETE' });
  },

  // ── 7. Search, Libraries, Batch Scrape, Subscriptions & PasswordImport ─────
  searchResources(q = '', category = '全部', drive = 'all', scene = '') {
    const qs = new URLSearchParams({ q, category, drive, scene }).toString();
    return request<{
      items: ResourceCatalogItem[];
      total: number;
      categories: string[];
      externalNote?: string;
      activeScene?: 'exam' | 'general';
      recommendedSource?: {
        id: string;
        name: string;
        url: string;
        directSearchUrl: string;
        scene: 'exam' | 'general';
        badge: string;
      };
      defaultSources?: {
        exam: { name: string; url: string };
        general: { name: string; url: string; directSearchUrl: string };
      };
    }>(`/api/search?${qs}`);
  },

  getLibraries() {
    return request<{ libraries: ResourceLibrary[] }>('/api/libraries');
  },

  createLibrary(payload: { name: string; description?: string; category: string; isPublic?: boolean }) {
    return request<{ library: ResourceLibrary; message: string }>('/api/libraries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  addLibraryItem(libraryId: string, payload: Record<string, unknown>) {
    return request<{ library: ResourceLibrary; message: string }>(`/api/libraries/${libraryId}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteLibraryItem(libraryId: string, itemId: string) {
    return request<{ library: ResourceLibrary }>(`/api/libraries/${libraryId}/items/${itemId}`, {
      method: 'DELETE',
    });
  },

  deleteLibrary(libraryId: string) {
    return request<{ ok: boolean }>(`/api/libraries/${libraryId}`, { method: 'DELETE' });
  },

  batchScrape(titles: string[], targetLibraryId = '') {
    return request<{
      results: Array<{
        rawTitle: string;
        cleanTitle: string;
        year: string;
        rating: string;
        seasonEpisode: string;
        posterUrl: string;
        overview: string;
        tags: string[];
        source: 'tmdb' | 'builtin';
      }>;
      mode: 'tmdb' | 'builtin';
      message: string;
    }>('/api/scrape/batch', {
      method: 'POST',
      body: JSON.stringify({ titles, targetLibraryId }),
    });
  },

  getSubscriptions() {
    return request<{
      subscriptions: SubscriptionSource[];
      mySubscriptions: SubscriptionSource[];
      recommended: SubscriptionSource[];
    }>('/api/subscriptions');
  },

  toggleSubscription(id: string) {
    return request<{ subscription: SubscriptionSource; message: string }>(`/api/subscriptions/${id}/toggle`, {
      method: 'POST',
    });
  },

  importByPassword(codeText: string) {
    return request<{
      importedType: string;
      subscription: SubscriptionSource;
      parsedCount: number;
      message: string;
    }>('/api/subscriptions/import-password', {
      method: 'POST',
      body: JSON.stringify({ codeText }),
    });
  },

  // ── 8. AI SmartOrganize ────────────────────────────────────────────────────
  scanSmartOrganize(payload: { accountId: string; parentId: string; path: string }) {
    return request<{
      plan: SmartOrganizePlanItem[];
      engineUsed: 'llm' | 'local';
      scannedTotal: number;
      adSkipped: number;
      message: string;
    }>('/api/smart-organize/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  applySmartOrganize(accountId: string, items: SmartOrganizePlanItem[]) {
    return request<{ organizedCount: number; folders: string[]; message: string }>(
      '/api/smart-organize/apply',
      { method: 'POST', body: JSON.stringify({ accountId, items }) }
    );
  },

  // ── 9. Tasks, Logs, Notifications, ApiKeys ─────────────────────────────────
  getTasks(limit = 50) {
    return request<{ tasks: TaskRecord[] }>(`/api/tasks?limit=${limit}`);
  },

  updateTaskStatus(taskId: string, action: 'pause' | 'resume' | 'retry') {
    return request<{ ok: boolean; status: string; message: string }>(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    });
  },

  clearCompletedTasks() {
    return request<{ deletedCount: number; message: string }>('/api/tasks/completed', {
      method: 'DELETE',
    });
  },

  getLogs(level = 'all', moduleName = 'all', q = '') {
    const qs = new URLSearchParams({ level, module: moduleName, q }).toString();
    return request<{ logs: SystemLogRecord[]; total: number }>(`/api/logs?${qs}`);
  },

  clearLogs() {
    return request<{ ok: boolean; message: string }>('/api/logs', { method: 'DELETE' });
  },

  getNotifications() {
    return request<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications');
  },

  markNotificationRead(id: string) {
    return request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'PATCH' });
  },

  markAllNotificationsRead() {
    return request<{ ok: boolean; message: string }>('/api/notifications/read-all', { method: 'POST' });
  },

  getApiKeys() {
    return request<{ keys: ApiKeyRecord[] }>('/api/api-keys');
  },

  createApiKey(name: string, permissions?: string[]) {
    return request<{ key: ApiKeyRecord; message: string }>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, permissions }),
    });
  },

  resetApiKey(id: string) {
    return request<{ key: ApiKeyRecord; message: string }>(`/api/api-keys/${id}/reset`, {
      method: 'POST',
    });
  },

  toggleApiKey(id: string, enabled: boolean) {
    return request<{ key: ApiKeyRecord }>(`/api/api-keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
  },

  deleteApiKey(id: string) {
    return request<{ ok: boolean }>(`/api/api-keys/${id}`, { method: 'DELETE' });
  },

  testOpenApiStatus(apiKey: string) {
    return request<{ ok: boolean; keyName: string; accountsCount: number; sharesCount: number; timestamp: string }>(
      '/api/open/v1/status',
      { headers: { 'X-API-Key': apiKey } }
    );
  },

  // ── 10. Settings ───────────────────────────────────────────────────────────
  getSettings() {
    return request<{
      settings: AppSettings;
      speedProfiles: Array<{
        id: 'safe' | 'balanced' | 'fast';
        label: string;
        description: string;
      }>;
    }>('/api/settings');
  },

  updateSettings(partial: Partial<AppSettings>) {
    return request<{ settings: AppSettings; message: string }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(partial),
    });
  },

  previewRenameSample(sampleName: string, rules?: AppSettings['renameRules']) {
    return request<{ originalName: string; newName: string; changed: boolean; matchedRules: string[] }>(
      '/api/settings/rename-preview',
      { method: 'POST', body: JSON.stringify({ sampleName, rules }) }
    );
  },

  testPanSouUrl(url: string) {
    return request<{ ok: boolean; latencyMs?: number; message: string }>('/api/settings/test-pansou', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  // ── 11. Browser Extension Sync & Client Downloads ──────────────────────────
  browserSyncAccount(payload: { provider: 'quark' | 'baidu'; cookie: string; alias?: string }) {
    return request<BrowserSyncResponse>('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getExtensionDownloadInfo() {
    return request<ExtensionDownloadInfo>('/api/downloads/extension-info');
  },
};
