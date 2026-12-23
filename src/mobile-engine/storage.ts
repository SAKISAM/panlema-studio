import { Preferences } from '@capacitor/preferences';
import type {
  ApiKeyRecord,
  AppSettings,
  CrossTransferJob,
  DriveAccount,
  DriveFileItem,
  DriveType,
  LicenseSource,
  LicenseTier,
  NotificationItem,
  OriginalDirBookmark,
  PushAccount,
  PushAccountPreset,
  PushAutoTask,
  PushBulkSendCampaign,
  PushMaterial,
  PushMergeGroup,
  PushQqGroup,
  PushQqGroupLog,
  PushQqGroupTask,
  PushRecord,
  PushResource,
  PushResourceCategory,
  PushSettings,
  PushSnippet,
  ResourceCatalogItem,
  ResourceLibrary,
  ShareMonitorRecord,
  ShareRecord,
  SmartFollowItem,
  SubscriptionSource,
  SyncTask,
  SystemLogRecord,
  TaskRecord,
  TransferRecord,
  UploadRecord,
} from '@shared/types';
import { DRIVE_NAMES, genId } from './utils';

export interface StoredAccountRecord extends DriveAccount {
  cookie: string;
}

export interface StoredPromoAsset {
  assetId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  base64: string;
  createdAt: string;
}

export interface StoredLicenseState {
  tier: LicenseTier;
  activatedAt: string | null;
  codeMasked: string | null;
  expiresAt: string | null;
  source: LicenseSource;
}

export interface MobileStoreState {
  version: number;
  license: StoredLicenseState;
  settings: AppSettings;
  accounts: StoredAccountRecord[];
  sandboxFiles: DriveFileItem[];
  shares: ShareRecord[];
  monitors: ShareMonitorRecord[];
  syncTasks: SyncTask[];
  smartFollows: SmartFollowItem[];
  transferRecords: TransferRecord[];
  crossTransferJobs: CrossTransferJob[];
  originalDirs: OriginalDirBookmark[];
  uploads: UploadRecord[];
  libraries: ResourceLibrary[];
  subscriptions: SubscriptionSource[];
  resourceCatalog: ResourceCatalogItem[];
  tasks: TaskRecord[];
  logs: SystemLogRecord[];
  notifications: NotificationItem[];
  apiKeys: ApiKeyRecord[];
  promoAssets: Record<string, StoredPromoAsset>;
  push: {
    accounts: PushAccount[];
    categories: PushResourceCategory[];
    resources: PushResource[];
    materials: PushMaterial[];
    mergeGroups: PushMergeGroup[];
    records: PushRecord[];
    autoTasks: PushAutoTask[];
    accountPresets: PushAccountPreset[];
    qqGroups: PushQqGroup[];
    qqGroupTasks: PushQqGroupTask[];
    qqGroupLogs: PushQqGroupLog[];
    bulkSends: PushBulkSendCampaign[];
    settings: PushSettings;
    snippets: PushSnippet[];
  };
}

const STORAGE_KEY = 'panlema_mobile_store_v1';

export const DEFAULT_AD_KEYWORDS = [
  '加微信', '扫码', '进群', '公众号', '免费领', '更多资源', '联系客服',
  '广告', '防走丢', '防失联', '福利群', 'vx', 'wechat', 'qq群',
];

export const DEFAULT_AD_EXTENSIONS = ['.url', '.lnk', '.html', '.htm'];

export const DEFAULT_RENAME_RULES = [
  { id: 'r1', label: '去掉【关注公众号...】水印', pattern: '【[^】]*(?:关注|公众号|微信|加V|免费|资源|福利|群)[^】]*】', replacement: '', enabled: true, isRegex: true },
  { id: 'r2', label: '去掉 [加V/QQ/网址] 方括号标签', pattern: '\\[[^\\]]*(?:微信|加V|QQ|http|www|\\.com|\\.cn|资源|分享)[^\\]]*\\]', replacement: '', enabled: true, isRegex: true },
  { id: 'r3', label: '去掉常见网址水印', pattern: '(?:https?://|www\\.)[A-Za-z0-9._-]+\\.[a-z]{2,6}', replacement: '', enabled: true, isRegex: true },
];

export function createDefaultSettings(): AppSettings {
  return {
    transferConflictStrategy: 'rename',
    transferPathTemplate: '/来自：分享/{category}/{date}',
    transferConcurrency: 3,
    lastTargetAccountId: 'acc_sandbox_quark',
    lastTargetDir: '/我的推广资源/2026-12',
    adKeywords: [...DEFAULT_AD_KEYWORDS],
    adExtensions: [...DEFAULT_AD_EXTENSIONS],
    adMaxImageKb: 350,
    adWhitelist: ['目录', '讲义', '课件', '说明'],
    promoFileName: '防失联·免费领更多好资源.txt',
    promoFileContent: '感谢保存！关注「盘了嘛」获取每日更新的纯净无广告资源合集。',
    promoInsertMode: 'text',
    promoTemplates: [
      {
        id: 'pt_default_txt',
        name: '默认引流文本',
        type: 'text',
        fileName: '防失联·免费领更多好资源.txt',
        content: '感谢保存！关注「盘了嘛」获取每日更新的纯净无广告资源合集。',
        isDefault: true,
        position: 'top',
      },
    ],
    renameRules: DEFAULT_RENAME_RULES.map((r) => ({ ...r })),
    defaultShareExpireDays: 0,
    defaultSharePasscodeMode: 'random',
    defaultShareCustomPasscode: '8866',
    promoCopyTemplate: '🔥 精选纯净无广告资源：《{title}》\n🔗 链接：{url}{passcode}\n✅ 已清理他人广告并规范命名，建议先转存到自己网盘防失效！',
    customShareDomain: '',
    enableShortDomainDisplay: false,
    speedProfile: 'safe',
    delayMinMs: 900,
    delayMaxMs: 2200,
    accountRateLimitPerMin: 20,
    pansouApiUrl: '',
    pansouSources: [
      {
        id: 'ps_exam_calendar',
        name: '考试日历 · 考试资料源',
        url: 'https://www.examcalenders.com/calendar',
        enabled: true,
        scene: 'exam',
        description: '默认考试资料源（考研 / 考公 / 考证 / 教资 / 四六级）',
      },
      {
        id: 'ps_kk_pioz',
        name: 'KK小站 · 全网综合盘搜',
        url: 'https://www.pioz.cn/',
        enabled: true,
        scene: 'general',
        description: '默认综合资源源（影视 / 短剧 / 动漫 / 软件 / AI工具 / 其他）',
      },
    ],
    aiBaseUrl: '',
    aiApiKey: '',
    aiModel: 'gpt-4o-mini',
    tmdbApiToken: '',
    scrapeRegion: 'zh-CN',
    enableCoverCache: true,
    resourceCategories: ['考试资料', '影视/短剧', 'AI工具', '4K电影', '考研资料', '设计素材', '编程课程'],
    externalPlayer: 'browser',
    hideDemoData: false,
    hideDemoDataPreference: 'auto',
  };
}

function createInitialState(): MobileStoreState {
  const now = new Date().toISOString();
  return {
    version: 1,
    license: {
      tier: 'free',
      activatedAt: null,
      codeMasked: null,
      expiresAt: null,
      source: 'none',
    },
    settings: createDefaultSettings(),
    accounts: [
      {
        id: 'acc_sandbox_quark',
        name: '体验沙盒 · 夸克网盘',
        driveType: 'quark',
        mode: 'sandbox',
        cookie: '',
        status: 'online',
        statusMessage: '体验沙盒在线正常（零风险随时演练）',
        nickname: '沙盒夸克体验号',
        usedBytes: 128 * 1024 * 1024 * 1024,
        totalBytes: 6 * 1024 * 1024 * 1024 * 1024,
        hasCookie: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'acc_sandbox_baidu',
        name: '体验沙盒 · 百度网盘',
        driveType: 'baidu',
        mode: 'sandbox',
        cookie: '',
        status: 'online',
        statusMessage: '体验沙盒在线正常（零风险随时演练）',
        nickname: '沙盒百度体验号',
        usedBytes: 256 * 1024 * 1024 * 1024,
        totalBytes: 5 * 1024 * 1024 * 1024 * 1024,
        hasCookie: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    sandboxFiles: [
      { id: 'dir_q_movies', accountId: 'acc_sandbox_quark', parentId: 'root', name: '热门4K电影合集', path: '/热门4K电影合集', isDir: true, sizeBytes: 0, mimeType: 'inode/directory', updatedAt: now },
      { id: 'f_q_m1', accountId: 'acc_sandbox_quark', parentId: 'dir_q_movies', name: '【关注公众号免费领】沙丘2_4K蓝光.mkv', path: '/热门4K电影合集/【关注公众号免费领】沙丘2_4K蓝光.mkv', isDir: false, sizeBytes: 6442450944, mimeType: 'video/x-matroska', updatedAt: now },
      { id: 'f_q_m2', accountId: 'acc_sandbox_quark', parentId: 'dir_q_movies', name: '加微信扫码领全套.jpg', path: '/热门4K电影合集/加微信扫码领全套.jpg', isDir: false, sizeBytes: 112000, mimeType: 'image/jpeg', updatedAt: now },
      { id: 'f_q_m3', accountId: 'acc_sandbox_quark', parentId: 'dir_q_movies', name: '更多资源点这里.url', path: '/热门4K电影合集/更多资源点这里.url', isDir: false, sizeBytes: 512, mimeType: 'text/plain', updatedAt: now },
      { id: 'dir_q_kaoyan', accountId: 'acc_sandbox_quark', parentId: 'root', name: '2027考研资料大礼包', path: '/2027考研资料大礼包', isDir: true, sizeBytes: 0, mimeType: 'inode/directory', updatedAt: now },
      { id: 'f_q_k1', accountId: 'acc_sandbox_quark', parentId: 'dir_q_kaoyan', name: '2027考研政治核心讲义.pdf', path: '/2027考研资料大礼包/2027考研政治核心讲义.pdf', isDir: false, sizeBytes: 42000000, mimeType: 'application/pdf', updatedAt: now },
      { id: 'f_q_k2', accountId: 'acc_sandbox_quark', parentId: 'dir_q_kaoyan', name: '扫码进群领押题.png', path: '/2027考研资料大礼包/扫码进群领押题.png', isDir: false, sizeBytes: 98000, mimeType: 'image/png', updatedAt: now },
      { id: 'dir_q_ai', accountId: 'acc_sandbox_quark', parentId: 'root', name: 'AI效率工具箱', path: '/AI效率工具箱', isDir: true, sizeBytes: 0, mimeType: 'inode/directory', updatedAt: now },
      { id: 'f_q_a1', accountId: 'acc_sandbox_quark', parentId: 'dir_q_ai', name: 'AI提示词精选100例.pdf', path: '/AI效率工具箱/AI提示词精选100例.pdf', isDir: false, sizeBytes: 18500000, mimeType: 'application/pdf', updatedAt: now },
      { id: 'dir_b_docs', accountId: 'acc_sandbox_baidu', parentId: 'root', name: '百度网盘备份库', path: '/百度网盘备份库', isDir: true, sizeBytes: 0, mimeType: 'inode/directory', updatedAt: now },
      { id: 'f_b_1', accountId: 'acc_sandbox_baidu', parentId: 'dir_b_docs', name: '高分纪录片合集目录.txt', path: '/百度网盘备份库/高分纪录片合集目录.txt', isDir: false, sizeBytes: 2048, mimeType: 'text/plain', content: '地球脉动第三季 4K\n河西走廊 蓝光版', updatedAt: now },
    ],
    shares: [
      {
        id: 'shr_demo_1',
        accountId: 'acc_sandbox_quark',
        accountName: '体验沙盒 · 夸克网盘',
        driveType: 'quark',
        title: '【演示】2027考研英语+政治核心讲义纯净版',
        sourceUrl: 'https://pan.quark.cn/s/demoKaoyan01',
        shareUrl: 'https://pan.quark.cn/s/panlemaKy2701',
        passcode: '8866',
        fileIds: ['dir_q_kaoyan'],
        targetDirPath: '/2027考研资料大礼包',
        status: 'valid',
        statusMessage: '演示链接绿灯正常',
        viewsCount: 286,
        savesCount: 94,
        expireDays: 0,
        isSandbox: true,
        lastCheckedAt: now,
        createdAt: now,
      },
      {
        id: 'shr_demo_2',
        accountId: 'acc_sandbox_quark',
        accountName: '体验沙盒 · 夸克网盘',
        driveType: 'quark',
        title: '【演示】4K科幻精选合集（演示失效补链）',
        sourceUrl: 'https://pan.quark.cn/s/demoMovie02',
        shareUrl: 'https://pan.quark.cn/s/expiredDemo02',
        passcode: '6688',
        fileIds: ['dir_q_movies'],
        targetDirPath: '/热门4K电影合集',
        status: 'expired',
        statusMessage: '演示失效状态，可点一键补链体验复活',
        viewsCount: 150,
        savesCount: 41,
        expireDays: 0,
        isSandbox: true,
        lastCheckedAt: now,
        createdAt: now,
      },
    ],
    monitors: [],
    syncTasks: [
      {
        id: 'sync_demo_1',
        name: '【演示】三体新编 4K 连载追更',
        sourceUrl: 'https://pan.quark.cn/s/demoSyncSanti',
        sourcePasscode: '6688',
        sourceDrive: 'quark',
        targetAccountId: 'acc_sandbox_quark',
        targetAccountName: '体验沙盒 · 夸克网盘',
        targetDirPath: '/自动追更目录/三体新编4K',
        frequency: 'daily',
        onlyNewFiles: true,
        autoCleanAds: true,
        status: 'active',
        latestEpisode: '第01集',
        syncedCount: 1,
        syncedFiles: ['三体新编_第01集_4K.mkv'],
        runHistory: [],
        lastRunAt: now,
        lastLog: '演示追更计划已就绪',
        createdAt: now,
      },
    ],
    smartFollows: [],
    transferRecords: [],
    crossTransferJobs: [],
    originalDirs: [
      {
        id: 'od_1',
        accountId: 'acc_sandbox_quark',
        accountName: '体验沙盒 · 夸克网盘',
        label: '常用推广目录',
        dirPath: '/来自：分享',
        dirId: '0',
        category: '默认接收',
        note: '手机转链默认存放目录',
        createdAt: now,
      },
    ],
    uploads: [],
    libraries: [
      {
        id: 'lib_movies',
        name: '精选资源演示库',
        description: '本地收藏的纯净无广告分享合集',
        category: '4K电影',
        coverUrl: '',
        isPublic: false,
        shareCode: 'PANLEMA-LIB-01',
        itemCount: 1,
        items: [
          {
            id: 'li_1',
            title: '2027考研核心备考资料合集',
            category: '考试资料',
            driveType: 'quark',
            shareUrl: 'https://pan.quark.cn/s/panlemaKy2701',
            passcode: '8866',
            posterUrl: '',
            rating: '9.5',
            year: '2026',
            overview: '包含政治、英语、数学历年真题与冲刺笔记。',
            tags: ['考研', '无广告'],
            addedAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
    subscriptions: [
      {
        id: 'sub_exam_1',
        name: '考研考公每日上新精选',
        description: '每日精选高频考试学习资料，可直接一键导入转链',
        author: '盘了嘛精选',
        category: '考试资料',
        driveType: 'quark',
        subscribeCode: 'PANLEMA-EXAM-2026',
        isRecommended: true,
        isSubscribed: true,
        itemCount: 1,
        items: [
          {
            title: '2027考研英语高频词汇+真题精讲',
            driveType: 'quark',
            shareUrl: 'https://pan.quark.cn/s/panlemaKy2701',
            passcode: '8866',
            updatedAt: now,
          },
        ],
        lastSyncedAt: now,
        createdAt: now,
      },
    ],
    resourceCatalog: [
      {
        id: 'cat_1',
        title: '2027考研政治+英语+数学全程班讲义与真题合集',
        category: '考试资料',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/panlemaExam2027',
        passcode: '8866',
        sizeLabel: '12.4 GB',
        hotScore: 99,
        tags: ['考研', '真题', '纯净无广告'],
        description: '覆盖政治、英语一/二、数学一/二/三系统讲义与历年真题解析',
        updatedAt: now,
      },
      {
        id: 'cat_2',
        title: '2026国考省考行测申论刷题库与模考卷全套',
        category: '考试资料',
        driveType: 'baidu',
        shareUrl: 'https://pan.baidu.com/s/1PanlemaGongkao26',
        passcode: 'gk26',
        sizeLabel: '8.6 GB',
        hotScore: 97,
        tags: ['考公', '行测', '申论'],
        description: '近十年国考省考真题解析、申论范文与高频考点速记手册',
        updatedAt: now,
      },
      {
        id: 'cat_3',
        title: 'AI工具与提示词效率大全（DeepSeek / 办公自动化）',
        category: 'AI工具',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/panlemaAiTools26',
        passcode: 'ai66',
        sizeLabel: '3.2 GB',
        hotScore: 96,
        tags: ['AI工具', '效率', '提示词'],
        description: '整理精选 AI 提示词模板、办公自动化脚本与实战手册',
        updatedAt: now,
      },
      {
        id: 'cat_4',
        title: '4K高分经典纪录片合集（自然 / 历史 / 科学）',
        category: '纪录片',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/panlemaDoc4K26',
        passcode: '4k88',
        sizeLabel: '48.5 GB',
        hotScore: 95,
        tags: ['4K', '纪录片', '高分'],
        description: '豆瓣高分经典纪录片 4K 高清双语字幕版合集',
        updatedAt: now,
      },
      {
        id: 'cat_5',
        title: 'PPT商业汇报与简历模板精选 1000 套',
        category: '办公效率',
        driveType: 'baidu',
        shareUrl: 'https://pan.baidu.com/s/1PanlemaPpt1000',
        passcode: 'ppt8',
        sizeLabel: '5.1 GB',
        hotScore: 92,
        tags: ['PPT', '办公', '模板'],
        description: '适用于年终总结、项目路演、求职简历的高颜值可编辑模板',
        updatedAt: now,
      },
    ],
    tasks: [],
    logs: [
      {
        id: 'log_init_1',
        level: 'info',
        module: 'system',
        message: '盘了嘛工作台安卓独立版已就绪（本地引擎模式，无需电脑后台）',
        detail: '所有网盘请求直接从本机发起，账号凭证仅保存在本机加密存储中。',
        createdAt: now,
      },
    ],
    notifications: [
      {
        id: 'noti_welcome',
        type: 'system',
        title: '欢迎使用盘了嘛工作台安卓版',
        message: '打开「我的网盘」即可使用官方网页一键登录绑定夸克/百度账号，手机本地直接转链！',
        isRead: false,
        linkPage: 'drives',
        createdAt: now,
      },
    ],
    apiKeys: [],
    promoAssets: {},
    push: {
      accounts: [],
      categories: [
        { id: 'pcat_1', name: '考试资料', color: '#1769F5', sortOrder: 1, createdAt: now },
        { id: 'pcat_2', name: '影视短剧', color: '#7C3AED', sortOrder: 2, createdAt: now },
        { id: 'pcat_3', name: 'AI效率', color: '#059669', sortOrder: 3, createdAt: now },
      ],
      resources: [],
      materials: [],
      mergeGroups: [],
      records: [],
      autoTasks: [],
      accountPresets: [],
      qqGroups: [],
      qqGroupTasks: [],
      qqGroupLogs: [],
      bulkSends: [],
      settings: {
        postIntervalMinSec: 30,
        postIntervalMaxSec: 90,
        qqGroupSendIntervalSec: 45,
        qqGroupSendPresets: [],
        mergeTitleTemplate: '【合集】{category}精选资源（共{count}份）',
        externalSyncApiUrl: '',
        hasExternalSyncApiKey: false,
        externalSyncApiKeyMasked: '',
        defaultCdpUrl: 'http://127.0.0.1:9222',
        defaultOneBotUrl: 'http://127.0.0.1:3000',
        defaultMode: 'dry_run',
      },
      snippets: [
        {
          id: 'snip_1',
          name: '小红书种草默认模板',
          category: '通用',
          content: '姐妹们！刚整理好的【{title}】纯净无广告版👇\n🔗 {url}\n🔑 提取码：{passcode}',
          isDefault: true,
          useCount: 0,
          createdAt: now,
          updatedAt: now,
        },
      ],
    },
  };
}

let memoryStore: MobileStoreState | null = null;

function sanitizePersistedSettings(settings: AppSettings): AppSettings {
  if (Array.isArray(settings.adExtensions)) {
    const norm = settings.adExtensions.map((x) => String(x || '').trim().toLowerCase());
    const legacyDefaults = ['.url', '.lnk', '.html', '.htm', '.apk'];
    if (norm.length === legacyDefaults.length && legacyDefaults.every((e) => norm.includes(e))) {
      settings = {
        ...settings,
        adExtensions: settings.adExtensions.filter((x) => String(x || '').trim().toLowerCase() !== '.apk'),
      };
    }
  }
  return settings;
}

function readFromLocalStorage(): MobileStoreState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MobileStoreState>;
    if (!parsed || typeof parsed !== 'object') return null;
    const base = createInitialState();
    return {
      ...base,
      ...parsed,
      settings: sanitizePersistedSettings({ ...base.settings, ...(parsed.settings || {}) }),
      license: { ...base.license, ...(parsed.license || {}) },
      push: { ...base.push, ...(parsed.push || {}) },
    };
  } catch {
    return null;
  }
}

export async function hydrateMobileStore(): Promise<MobileStoreState> {
  try {
    const pref = await Preferences.get({ key: STORAGE_KEY });
    if (pref.value) {
      const parsed = JSON.parse(pref.value) as Partial<MobileStoreState>;
      const base = createInitialState();
      memoryStore = {
        ...base,
        ...parsed,
        settings: sanitizePersistedSettings({ ...base.settings, ...(parsed.settings || {}) }),
        license: { ...base.license, ...(parsed.license || {}) },
        push: { ...base.push, ...(parsed.push || {}) },
      };
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryStore));
        }
      } catch {
        // ignore quota errors
      }
      return memoryStore;
    }
  } catch {
    // Preferences plugin may be unavailable in non-native tests
  }
  return getMobileStore();
}

export function getMobileStore(): MobileStoreState {
  if (!memoryStore) {
    memoryStore = readFromLocalStorage() || createInitialState();
  }
  return memoryStore;
}

export function persistMobileStore(): void {
  if (!memoryStore) return;
  const serialized = JSON.stringify(memoryStore);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    // ignore storage quota errors
  }
  void Preferences.set({ key: STORAGE_KEY, value: serialized }).catch(() => {
    // ignore in non-Capacitor test environments
  });
}

export function resetMobileStore(): MobileStoreState {
  memoryStore = createInitialState();
  persistMobileStore();
  return memoryStore;
}

export function toPublicDriveAccount(acc: StoredAccountRecord): DriveAccount {
  return {
    id: acc.id,
    name: acc.name,
    driveType: acc.driveType,
    mode: acc.mode,
    status: acc.status,
    statusMessage: acc.statusMessage,
    nickname: acc.nickname,
    usedBytes: Number(acc.usedBytes || 0),
    totalBytes: Number(acc.totalBytes || 0),
    hasCookie: Boolean(acc.cookie && acc.cookie.trim().length > 0),
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
  };
}

export function countRealMobileAccounts(): number {
  return getMobileStore().accounts.filter((a) => a.mode === 'real').length;
}

export function writeMobileLog(
  level: SystemLogRecord['level'],
  moduleName: string,
  message: string,
  detail = ''
): void {
  const store = getMobileStore();
  store.logs.unshift({
    id: genId('log'),
    level,
    module: moduleName,
    message,
    detail,
    createdAt: new Date().toISOString(),
  });
  if (store.logs.length > 200) {
    store.logs.length = 200;
  }
  persistMobileStore();
}

export function saveMobileTask(params: {
  type: TaskRecord['type'];
  title: string;
  status: TaskRecord['status'];
  summary: string;
  steps: TaskRecord['steps'];
  stats: Record<string, number | string>;
}): TaskRecord {
  const store = getMobileStore();
  const now = new Date().toISOString();
  const task: TaskRecord = {
    id: genId('task'),
    type: params.type,
    title: params.title,
    status: params.status,
    summary: params.summary,
    steps: params.steps,
    stats: params.stats,
    createdAt: now,
    finishedAt: params.status === 'running' ? null : now,
  };
  store.tasks.unshift(task);
  if (store.tasks.length > 100) {
    store.tasks.length = 100;
  }
  persistMobileStore();
  return task;
}

export function createSandboxAccountInStore(driveType: DriveType, customName?: string): StoredAccountRecord {
  const store = getMobileStore();
  const now = new Date().toISOString();
  const label = DRIVE_NAMES[driveType] || '网盘';
  const acc: StoredAccountRecord = {
    id: genId('acc_sandbox'),
    name: customName?.trim() || `体验沙盒 · ${label}`,
    driveType,
    mode: 'sandbox',
    cookie: '',
    status: 'online',
    statusMessage: '体验沙盒在线正常',
    nickname: `沙盒${label}号`,
    usedBytes: 64 * 1024 * 1024 * 1024,
    totalBytes: 2 * 1024 * 1024 * 1024 * 1024,
    hasCookie: false,
    createdAt: now,
    updatedAt: now,
  };
  store.accounts.push(acc);
  persistMobileStore();
  return acc;
}
