export type DriveType =
  | 'quark'
  | 'baidu'
  | 'alipan'
  | 'xunlei'
  | 'uc'
  | 'cloud189'
  | 'cmcc'
  | 'pan115'
  | 'guangya'
  | 'other';

export type NavPageKey =
  | 'transfer'
  | 'guide'
  | 'drives'
  | 'upload'
  | 'transfer_batch'
  | 'text_convert'
  | 'cross_transfer'
  | 'ad_remove'
  | 'ad_add'
  | 'batch_rename'
  | 'create_share'
  | 'shares'
  | 'monitor'
  | 'sync'
  | 'smart_follow'
  | 'search'
  | 'library'
  | 'subscriptions'
  | 'smart_organize'
  | 'tasks'
  | 'logs'
  | 'notifications'
  | 'api_keys'
  | 'push_dashboard'
  | 'push_posts'
  | 'push_tasks'
  | 'push_records'
  | 'push_resources'
  | 'push_materials'
  | 'push_accounts'
  | 'push_qq_groups'
  | 'push_bulk_sends'
  | 'push_settings'
  | 'push_mobile_express'
  | 'client_downloads'
  | 'settings';

export type AccountMode = 'sandbox' | 'real';
export type AccountStatus = 'online' | 'offline' | 'expired';
export type ShareStatus = 'valid' | 'expired' | 'need_code' | 'unknown';
export type SpeedProfile = 'safe' | 'balanced' | 'fast';
export type SyncFrequency = 'hourly' | 'twice_daily' | 'daily';

export type TaskType =
  | 'transfer'
  | 'ad_clean'
  | 'ad_insert'
  | 'rename'
  | 'link_check'
  | 'sync'
  | 'cross_transfer'
  | 'upload'
  | 'text_convert'
  | 'smart_follow'
  | 'smart_organize'
  | 'monitor'
  | 'scrape'
  | 'create_share'
  | 'push';

export type TaskStatus = 'running' | 'paused' | 'success' | 'partial' | 'failed';

export interface ParsedLink {
  id: string;
  driveType: DriveType;
  driveName: string;
  url: string;
  passcode: string;
  label: string;
  rawSnippet: string;
}

export interface DriveAccount {
  id: string;
  name: string;
  driveType: DriveType;
  mode: AccountMode;
  status: AccountStatus;
  statusMessage: string;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  hasCookie: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DriveFileItem {
  id: string;
  accountId: string;
  parentId: string;
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
  mimeType: string;
  content?: string;
  isAdSuspect?: boolean;
  adReason?: string;
  updatedAt: string;
}

export interface OriginalDirBookmark {
  id: string;
  accountId: string;
  accountName?: string;
  label: string;
  dirPath: string;
  dirId: string;
  category: string;
  note: string;
  createdAt: string;
}

export interface UploadRecord {
  id: string;
  accountId: string;
  accountName?: string;
  driveType?: DriveType;
  targetDirPath: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  progress: number;
  status: 'uploading' | 'success' | 'failed';
  message: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface TransferRecord {
  id: string;
  mode: 'single' | 'batch' | 'text_convert';
  sourceUrl: string;
  sourceDrive: DriveType;
  title: string;
  targetAccountId: string;
  targetAccountName?: string;
  targetDirPath: string;
  status: 'success' | 'failed';
  message: string;
  savedFileCount: number;
  newShareUrl: string | null;
  newPasscode: string;
  createdAt: string;
}

export interface CrossTransferSourceItem {
  id: string;
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes?: number;
  mimeType?: string;
}

export interface CrossTransferFileProgress {
  fileId: string;
  sourceFileId?: string;
  sourcePath?: string;
  relativePath?: string;
  targetPath?: string;
  fileName: string;
  sizeBytes: number;
  mimeType?: string;
  chunksTotal: number;
  chunksDone: number;
  progress: number;
  status: 'pending' | 'transferring' | 'done' | 'failed';
  message: string;
}

export interface CrossTransferJob {
  id: string;
  sourceAccountId: string;
  sourceAccountName?: string;
  sourceDrive?: DriveType;
  targetAccountId: string;
  targetAccountName?: string;
  targetDrive?: DriveType;
  targetDirPath: string;
  status: 'running' | 'paused' | 'success' | 'partial' | 'failed';
  totalFiles: number;
  completedFiles: number;
  totalBytes: number;
  transferredBytes: number;
  concurrency: number;
  items: CrossTransferFileProgress[];
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface TextConvertReplacement {
  title: string;
  driveType: DriveType;
  driveName: string;
  oldUrl: string;
  newUrl: string | null;
  oldPasscode: string;
  newPasscode: string;
  status: 'succeeded' | 'failed' | 'skipped';
  message: string;
}

export interface TextConvertResponse {
  taskId: string;
  status: 'success' | 'partial' | 'failed';
  originalText: string;
  convertedText: string;
  replacements: TextConvertReplacement[];
  totals: PipelineRunResult['totals'];
  summary: string;
}

export interface ShareRecord {
  id: string;
  accountId: string;
  accountName?: string;
  driveType: DriveType;
  title: string;
  sourceUrl: string;
  shareUrl: string;
  passcode: string;
  fileIds: string[];
  targetDirPath: string;
  status: ShareStatus;
  statusMessage: string;
  viewsCount: number;
  savesCount: number;
  expireDays?: number;
  remoteShareId?: string;
  isSandbox: boolean;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface ShareMonitorPoint {
  timestamp: string;
  status: ShareStatus;
  views: number;
  saves: number;
  episodeLabel?: string;
}

export interface ShareMonitorAlert {
  id: string;
  level: 'warn' | 'error' | 'info';
  message: string;
  timestamp: string;
}

export interface ShareMonitorRecord {
  id: string;
  shareId: string;
  title: string;
  shareUrl: string;
  driveType: DriveType;
  passcode: string;
  status: 'active' | 'paused';
  checkIntervalMinutes: number;
  alertOnExpire: boolean;
  alertOnUpdate: boolean;
  latestStatus: ShareStatus;
  latestViews: number;
  latestSaves: number;
  viewsSupported?: boolean;
  latestEpisode: string;
  history: ShareMonitorPoint[];
  alerts: ShareMonitorAlert[];
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface SyncRunLogEntry {
  timestamp: string;
  addedFiles: string[];
  skippedCount: number;
  failedCount: number;
  adsCleaned: number;
  summary: string;
}

export interface SyncTask {
  id: string;
  name: string;
  sourceUrl: string;
  sourcePasscode: string;
  sourceDrive: DriveType;
  targetAccountId: string;
  targetAccountName?: string;
  targetDirPath: string;
  frequency: SyncFrequency;
  onlyNewFiles: boolean;
  autoCleanAds: boolean;
  status: 'active' | 'paused';
  latestEpisode: string;
  syncedCount: number;
  syncedFiles: string[];
  runHistory?: SyncRunLogEntry[];
  lastRunAt: string | null;
  lastLog: string;
  createdAt: string;
}

export interface SmartFollowItem {
  id: string;
  title: string;
  keywords: string;
  driveType: DriveType;
  sourceUrl: string;
  sourcePasscode: string;
  targetAccountId: string;
  targetAccountName?: string;
  targetDirPath: string;
  resolution: '4K' | '1080P' | '原盘' | '不限';
  checkTime: string;
  currentEpisode: number;
  totalEpisodes: number;
  coverUrl: string;
  rating: string;
  year: string;
  autoShare: boolean;
  latestShareUrl: string;
  status: 'active' | 'paused';
  history: Array<{ timestamp: string; episode: string; fileName: string; detail: string }>;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface ResourceLibraryItem {
  id: string;
  title: string;
  category: string;
  driveType: DriveType;
  shareUrl: string;
  passcode: string;
  posterUrl: string;
  rating: string;
  year: string;
  seasonEpisode?: string;
  overview: string;
  tags: string[];
  addedAt: string;
}

export interface ResourceLibrary {
  id: string;
  name: string;
  description: string;
  category: string;
  coverUrl: string;
  isPublic: boolean;
  shareCode: string;
  itemCount: number;
  items: ResourceLibraryItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionSource {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  driveType: DriveType;
  subscribeCode: string;
  isRecommended: boolean;
  isSubscribed: boolean;
  itemCount: number;
  items: Array<{
    title: string;
    driveType: DriveType;
    shareUrl: string;
    passcode: string;
    updatedAt: string;
  }>;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface SmartOrganizePlanItem {
  fileId: string;
  originalName: string;
  originalPath: string;
  suggestedCategory: string;
  suggestedFolder: string;
  suggestedName: string;
  reason: string;
  selected: boolean;
}

export interface SystemLogRecord {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  module: string;
  message: string;
  detail: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  type: 'alert' | 'follow' | 'system' | 'task';
  title: string;
  message: string;
  isRead: boolean;
  linkPage: NavPageKey;
  createdAt: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  apiKey: string;
  permissions: string[];
  enabled: boolean;
  lastUsedAt: string | null;
  callCount: number;
  createdAt: string;
}

export interface TaskStep {
  title: string;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  detail: string;
  timestamp: string;
}

export interface TaskRecord {
  id: string;
  type: TaskType;
  title: string;
  status: TaskStatus;
  summary: string;
  steps: TaskStep[];
  stats: Record<string, number | string>;
  createdAt: string;
  finishedAt: string | null;
}

export interface RenameRule {
  id: string;
  label: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
  isRegex: boolean;
}

export interface RenamePreviewItem {
  fileId: string;
  filePath?: string;
  originalName: string;
  newName: string;
  changed: boolean;
  matchedRules: string[];
}

export type PromoAssetType = 'text' | 'image';
export type PromoInsertMode = 'text' | 'image' | 'both';

export interface PromoTemplate {
  id: string;
  name: string;
  type?: PromoAssetType;
  fileName: string;
  content: string;
  imageAssetId?: string;
  imageUrl?: string;
  mimeType?: string;
  sizeBytes?: number;
  isDefault?: boolean;
  position: 'top' | 'recursive';
}

export interface PanSouSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  scene?: 'exam' | 'general';
  description?: string;
  lastStatus?: string;
}

export interface AppSettings {
  // 1. TransferConfig
  transferConflictStrategy: 'skip' | 'overwrite' | 'rename';
  transferPathTemplate: string;
  transferConcurrency: number;
  lastTargetAccountId: string;
  lastTargetDir: string;

  // 2. AdClean
  adKeywords: string[];
  adExtensions: string[];
  adMaxImageKb: number;
  adWhitelist: string[];

  // 3. AdInsert
  promoFileName: string;
  promoFileContent: string;
  promoInsertMode: PromoInsertMode;
  promoTemplates: PromoTemplate[];

  // 4. Rename
  renameRules: RenameRule[];

  // 5. Share
  defaultShareExpireDays: number;
  defaultSharePasscodeMode: 'none' | 'random' | 'custom';
  defaultShareCustomPasscode: string;
  promoCopyTemplate: string;

  // 6. ShareDomain
  customShareDomain: string;
  enableShortDomainDisplay: boolean;

  // 7. RandomDelay
  speedProfile: SpeedProfile;
  delayMinMs: number;
  delayMaxMs: number;
  accountRateLimitPerMin: number;

  // 8. PanSou
  pansouApiUrl: string;
  pansouSources: PanSouSource[];

  // 9. AI
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;

  // 10. Scrape
  tmdbApiToken: string;
  scrapeRegion: string;
  enableCoverCache: boolean;

  // 11. Category & Play & About
  resourceCategories: string[];
  externalPlayer: 'browser' | 'iina' | 'vlc' | 'potplayer';

  // 12. Workspace Display & Demo Sandbox Filter
  hideDemoData: boolean;
  hideDemoDataPreference?: 'auto' | 'hide' | 'show';
}

export interface ResourceCatalogItem {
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
}

export interface PipelineRunRequest {
  rawText?: string;
  links?: Array<{
    url: string;
    passcode?: string;
    driveType?: DriveType;
    label?: string;
    targetDirPath?: string;
  }>;
  targetAccountId: string;
  targetDirPath: string;
  targetDirId?: string;
  autoMatchPlatform?: boolean;
  recordMode?: 'single' | 'batch' | 'text_convert';
  options: {
    cleanAds: boolean;
    insertPromo: boolean;
    promoMode?: PromoInsertMode;
    promoImageAssetIds?: string[];
    cleanRename: boolean;
    createShare: boolean;
    sharePasscode?: string;
  };
}

export interface PipelineItemResult {
  sourceUrl: string;
  sourceDrive: DriveType;
  title: string;
  status: 'success' | 'failed';
  message: string;
  transferSucceeded?: boolean;
  shareDegraded?: boolean;
  shareErrorMessage?: string;
  targetAccountId?: string;
  targetAccountName?: string;
  targetDrive?: DriveType;
  savedFolderPath: string;
  savedFileCount: number;
  adsRemovedCount: number;
  removedAdNames: string[];
  promoInsertedName: string | null;
  renamedCount: number;
  renamedSamples: Array<{ before: string; after: string }>;
  newShareId: string | null;
  newShareUrl: string | null;
  newPasscode: string;
  steps: TaskStep[];
}

export interface PipelineRunResult {
  taskId: string;
  status: TaskStatus;
  summary: string;
  items: PipelineItemResult[];
  allLinksText: string;
  promoPostText: string;
  totals: {
    processed: number;
    succeeded: number;
    failed: number;
    adsRemoved: number;
    promoInserted: number;
    renamed: number;
    sharesCreated: number;
  };
}

export type QrProvider = 'quark' | 'baidu';

export type QrLoginStatus = 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error';

export interface QrSessionCreateResponse {
  sessionId: string;
  provider: QrProvider;
  qrText: string;
  qrDataUrl: string;
  expiresAt: string;
  tip: string;
}

export interface QrSessionStatusResponse {
  sessionId: string;
  provider: QrProvider;
  status: QrLoginStatus;
  message: string;
  expiresAt: string;
  remainingSeconds: number;
  account?: DriveAccount;
}

// ── Multi-Platform Distribution Engine Types ─────────────────────────────────
export type PushPlatform = 'pindao' | 'mp' | 'qq_group' | 'weibo' | 'baiduTieba';
export type PushRunMode = 'dry_run' | 'real';

export interface PushDraftPayload {
  title: string;
  content: string;
  shareUrl?: string;
  passcode?: string;
  driveType?: DriveType;
  sourceType?: 'transfer' | 'text_convert' | 'share' | 'resource' | 'material' | 'merge_group' | 'manual';
  sourceId?: string;
  links?: Array<{
    title: string;
    url: string;
    passcode?: string;
    driveType?: DriveType;
  }>;
}

export interface PushAccount {
  id: string;
  name: string;
  platform: PushPlatform;
  mode: 'sandbox' | 'real';
  status: 'online' | 'expired' | 'offline' | 'warning';
  statusMessage: string;
  nickname: string;
  targetChannel: string;
  siteUrl: string;
  hasCredentials: boolean;
  credentialSummary: Record<string, string>;
  expiresAt: string | null;
  lastCheckinAt: string | null;
  checkinStreak: number;
  lastCheckinMsg: string;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PushJobTargetItem {
  accountId: string;
  accountName: string;
  platform: PushPlatform;
  targetBoard: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'cancelled';
  postUrl?: string;
  recordId?: string;
  errorMessage?: string;
  checkStatus?: 'unchecked' | 'alive' | 'dead';
  checkMessage?: string;
  finishedAt?: string;
}

export interface PushJob {
  id: string;
  title: string;
  content: string;
  shareUrl: string;
  passcode: string;
  driveType: DriveType;
  mode: PushRunMode;
  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'partial' | 'failed';
  totalTargets: number;
  completedTargets: number;
  successCount: number;
  failedCount: number;
  targets: PushJobTargetItem[];
  sourceType: string;
  sourceId: string;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface PushRecord {
  id: string;
  jobId: string;
  taskId: string;
  accountId: string;
  accountName: string;
  platform: PushPlatform;
  targetBoard: string;
  title: string;
  contentPreview: string;
  shareUrl: string;
  passcode: string;
  postUrl: string;
  mode: PushRunMode;
  status: 'success' | 'failed' | 'pending';
  errorMessage: string;
  checkStatus: 'unchecked' | 'alive' | 'dead';
  checkMessage: string;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface PushAutoTask {
  id: string;
  name: string;
  category: string;
  status: 'active' | 'paused';
  scheduleCron: string;
  scheduleLabel: string;
  roundMode: 'round_robin' | 'random' | 'sequential';
  currentRound: number;
  accountIds: string[];
  templateSnippetId: string;
  mode: PushRunMode;
  intervalSeconds: number;
  totalPosted: number;
  pendingPoolCount?: number;
  totalPoolCount?: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PushTaskPoolItem {
  id: string;
  taskId: string;
  resourceId: string;
  title: string;
  shareUrl: string;
  passcode: string;
  driveType: DriveType;
  category: string;
  status: 'pending' | 'posted' | 'cancelled' | 'failed';
  roundNo: number;
  postUrl: string;
  errorMessage: string;
  postedAt: string | null;
  createdAt: string;
}

export interface PushAccountPreset {
  id: string;
  name: string;
  description: string;
  accountIds: string[];
  createdAt: string;
}

export interface PushResourceCategory {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: string;
}

export interface PushResource {
  id: string;
  sourceShareId: string;
  sourceType: 'local_share' | 'external_api' | 'manual' | 'split';
  title: string;
  customTitle: string;
  category: string;
  driveType: DriveType;
  shareUrl: string;
  passcode: string;
  coverUrl: string;
  coverIndex: number;
  coverCandidates: string[];
  tags: string[];
  description: string;
  status: 'ready' | 'distributed' | 'archived';
  parentResourceId: string;
  distributedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PushMaterial {
  id: string;
  shareId: string;
  title: string;
  category: string;
  driveType: DriveType;
  shareUrl: string;
  passcode: string;
  verifiedStatus: 'valid' | 'need_code';
  viewsCount: number;
  savesCount: number;
  usedCount: number;
  mergeGroupId: string;
  verifiedAt: string;
  createdAt: string;
}

export interface PushMergeGroup {
  id: string;
  name: string;
  titleTemplate: string;
  mergedTitle: string;
  mergedContent: string;
  category: string;
  materialIds: string[];
  materialCount: number;
  pushedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PushQqGroup {
  id: string;
  accountId: string;
  groupId: string;
  groupName: string;
  memberCount: number;
  maxMemberCount: number;
  isValid: boolean;
  enabled: boolean;
  lastSyncedAt: string;
  createdAt: string;
}

export interface PushQqGroupTask {
  id: string;
  name: string;
  groupId: string;
  groupName: string;
  accountId: string;
  scheduleTimes: string[];
  sendMode: 'round_robin' | 'random' | 'once';
  enabled: boolean;
  mode: PushRunMode;
  sentCount: number;
  pendingPoolCount?: number;
  lastSentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PushQqGroupPoolItem {
  id: string;
  qqTaskId: string;
  resourceId: string;
  title: string;
  shareUrl: string;
  passcode: string;
  messageText: string;
  status: 'pending' | 'sent' | 'failed';
  sentAt: string | null;
  createdAt: string;
}

export interface PushQqGroupLog {
  id: string;
  qqTaskId: string;
  groupId: string;
  groupName: string;
  title: string;
  messagePreview: string;
  mode: PushRunMode;
  status: 'success' | 'failed';
  detail: string;
  createdAt: string;
}

export interface PushBulkSendItem {
  id: string;
  bulkSendId: string;
  resourceId: string;
  resourceTitle: string;
  shareUrl: string;
  targetType: 'qq_group' | 'platform_account';
  targetId: string;
  targetName: string;
  status: 'pending' | 'success' | 'failed';
  messagePreview: string;
  detail: string;
  sentAt: string | null;
  createdAt: string;
}

export interface PushBulkSendCampaign {
  id: string;
  name: string;
  mode: PushRunMode;
  intervalSeconds: number;
  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'partial';
  totalCount: number;
  sentCount: number;
  successCount: number;
  failedCount: number;
  resourceIds: string[];
  targetGroups: Array<{ type: 'qq_group' | 'platform_account'; id: string; name: string }>;
  templateText: string;
  createdAt: string;
  finishedAt: string | null;
  items?: PushBulkSendItem[];
}

export interface PushSnippet {
  id: string;
  name: string;
  category: string;
  content: string;
  isDefault: boolean;
  useCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PushQqSendPreset {
  id: string;
  label: string;
  intervalSec: number;
  times: string[];
  description: string;
}

export interface PushSettings {
  postIntervalMinSec: number;
  postIntervalMaxSec: number;
  qqGroupSendIntervalSec: number;
  qqGroupSendPresets: PushQqSendPreset[];
  mergeTitleTemplate: string;
  externalSyncApiUrl: string;
  hasExternalSyncApiKey: boolean;
  externalSyncApiKeyMasked: string;
  defaultCdpUrl: string;
  defaultOneBotUrl: string;
  defaultMode: PushRunMode;
}

export interface PushDashboardData {
  todayPosts: number;
  totalPosts: number;
  successRate: number;
  pendingAutoTasks: number;
  expiredAccounts: number;
  totalAccounts: number;
  activeQqTasks: number;
  totalBulkSends: number;
  trend: Array<{
    date: string;
    label: string;
    total: number;
    success: number;
    failed: number;
  }>;
  platformStats: Array<{
    platform: PushPlatform;
    total: number;
    success: number;
  }>;
  recentActivities: PushRecord[];
}

export interface RuntimeProbeResult {
  cdp: {
    url: string;
    online: boolean;
    browser: string;
    openTabs: number;
    message: string;
  };
  oneBot: {
    url: string;
    online: boolean;
    nickname: string;
    message: string;
  };
  checkedAt: string;
}

// ── Browser Extension & Mobile PWA Distribution Types ────────────────────────
export interface BrowserSyncResponse {
  ok: boolean;
  verified: boolean;
  action: 'created' | 'updated' | 'skipped';
  provider: 'quark' | 'baidu';
  account: DriveAccount | null;
  message: string;
}

export interface ExtensionPlatformItem {
  id: string;
  name: string;
  shortName?: string;
  group?: 'media' | 'social' | 'knowledge' | 'tech';
  groupName?: string;
  icon?: string;
  brandColor?: string;
  editorUrl: string;
  editorType?: 'rich-text' | 'markdown' | 'short-post';
  popular?: boolean;
}

export interface ExtensionDownloadInfo {
  available: boolean;
  name: string;
  version: string;
  manifestVersion: number;
  fileName: string;
  sizeBytes: number;
  sizeLabel: string;
  updatedAt: string | null;
  downloadUrl: string;
  supportedBrowsers: string[];
  supportedDrives: Array<{ id: string; name: string }>;
  supportedPlatforms: ExtensionPlatformItem[];
}

// ── License & Free / VIP Activation Types ────────────────────────────────────
export type LicenseTier = 'free' | 'vip';
export type LicenseSource = 'none' | 'remote' | 'env' | 'custom' | 'builtin';

export interface VipFeatureItem {
  id: string;
  title: string;
  desc: string;
}

export interface LicenseStatusResponse {
  tier: LicenseTier;
  isVip: boolean;
  activatedAt: string | null;
  codeMasked: string | null;
  expiresAt: string | null;
  source: LicenseSource;
  vipFeatures: VipFeatureItem[];
}

export interface LicenseActivateResponse extends LicenseStatusResponse {
  ok: boolean;
  message?: string;
  error?: string;
}
