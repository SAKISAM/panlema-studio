import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import type { AppSettings, RenameRule } from '../shared/types.js';
import { initPushDatabase } from './pushDb.js';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'studio.db');
const dbPath = process.env.PANLEMA_DB_PATH
  ? path.resolve(process.env.PANLEMA_DB_PATH)
  : DEFAULT_DB_PATH;

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export function getPromoAssetsDir(): string {
  const dir = path.join(path.dirname(dbPath), 'promo-assets');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export const DEFAULT_AD_KEYWORDS: string[] = [
  '加微信',
  '加V',
  '加v',
  '二维码',
  '扫码',
  '关注公众号',
  '防失联',
  '进群',
  '资源群',
  '免费领取',
  '更多资源',
  '广告',
  '福利群',
  '必看说明',
  '点我领',
  '全套资料',
  '最新地址',
  '推广',
  '备用网址',
  '加入VIP',
  '小助手',
  '找资源',
];

export const DEFAULT_AD_EXTENSIONS: string[] = ['.url', '.lnk', '.html', '.htm'];

export const DEFAULT_RENAME_RULES: RenameRule[] = [
  {
    id: 'rule_brackets_promo',
    label: '清除【公众号/免费领/广告/资源站】方括号水印',
    pattern: '【[^】]{0,30}(?:公众号|关注|免费|资源|微信|加[Vv]|领取|防失联|小助手|群|官网|首发|广告|推广)[^】]{0,20}】',
    replacement: '',
    enabled: true,
    isRegex: true,
  },
  {
    id: 'rule_square_brackets_promo',
    label: '清除 [加V/网址/广告] 英文括号水印',
    pattern: '\\[[^\\]]{0,30}(?:公众号|关注|免费|资源|微信|加[Vv]|领取|www\\.|http|群|广告|推广)[^\\]]{0,20}\\]',
    replacement: '',
    enabled: true,
    isRegex: true,
  },
  {
    id: 'rule_wechat_id',
    label: '清除 加V:xxx / 微信:xxx 联系方式',
    pattern: '(?:加[Vv微][：:\\s]*[A-Za-z0-9_-]{3,24}|微信[：:\\s]*[A-Za-z0-9_-]{3,24})',
    replacement: '',
    enabled: true,
    isRegex: true,
  },
  {
    id: 'rule_domain_prefix',
    label: '清除常见网址前缀 (www.xxx.com)',
    pattern: '(?:https?://)?(?:www\\.)?[a-zA-Z0-9-]+\\.(?:com|cn|net|top|xyz|cc|vip)[-_\\s]*',
    replacement: '',
    enabled: true,
    isRegex: true,
  },
  {
    id: 'rule_free_claim',
    label: '清除“加V免费领/免费领取/关注回复”等口号字样',
    pattern: '(?:加[Vv微]\\s*免费领取?|免费领取?|关注公众号|扫码进群|防失联备用|首发整理)[-_\\s]*',
    replacement: '',
    enabled: true,
    isRegex: true,
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  // 1. TransferConfig
  transferConflictStrategy: 'skip',
  transferPathTemplate: '/我的推广资源/{YYYY-MM}/{原文件夹名}',
  transferConcurrency: 3,
  lastTargetAccountId: 'acc_sandbox_quark',
  lastTargetDir: '/我的推广资源/2026-12',

  // 2. AdClean
  adKeywords: DEFAULT_AD_KEYWORDS,
  adExtensions: DEFAULT_AD_EXTENSIONS,
  adMaxImageKb: 350,
  adWhitelist: ['字幕', 'poster', '封面', '说明书'],

  // 3. AdInsert
  promoFileName: '防失联·免费领更多好资源.txt',
  promoFileContent: [
    '🎉 感谢保存本资源！',
    '',
    '📌 为防止链接失效找不到组织，欢迎收藏我们的更新页：',
    '👉 每日同步最新 4K 电影 / AI 效率工具 / 学习干货',
    '👉 遇到链接失效，随时私信“补链”秒发最新地址！',
  ].join('\n'),
  promoInsertMode: 'text',
  promoTemplates: [
    {
      id: 'tpl_promo_default',
      name: '默认防失联说明（推荐）',
      type: 'text',
      fileName: '防失联·免费领更多好资源.txt',
      content: '🎉 感谢保存本资源！\n\n📌 收藏更新页，每日同步最新 4K 电影 / AI 效率工具 / 学习干货。\n👉 链接失效请随时私信「补链」！',
      isDefault: true,
      position: 'top',
    },
    {
      id: 'tpl_promo_course',
      name: '考研/学习资料引流卡',
      type: 'text',
      fileName: '2027备考资料更新群说明.txt',
      content: '📚 本套资料持续更新真题与讲义。\n如遇缺少章节或链接失效，欢迎关注我们的资料库获取最新版本。',
      isDefault: false,
      position: 'recursive',
    },
  ],

  // 4. Rename
  renameRules: DEFAULT_RENAME_RULES,

  // 5. Share
  defaultShareExpireDays: 0,
  defaultSharePasscodeMode: 'random',
  defaultShareCustomPasscode: '8866',
  promoCopyTemplate: [
    '🔥 刚整理好的精品资源，已经帮你把里面的乱七八糟广告全清理干净啦！',
    '👇 直接点下面链接保存到自己网盘就能看：',
    '',
    '{{LINKS}}',
    '',
    '💡 建议先转存再观看，防止和谐失效～',
  ].join('\n'),

  // 6. ShareDomain
  customShareDomain: '',
  enableShortDomainDisplay: false,

  // 7. RandomDelay
  speedProfile: 'safe',
  delayMinMs: 1200,
  delayMaxMs: 3200,
  accountRateLimitPerMin: 20,

  // 8. PanSou
  pansouApiUrl: '',
  pansouSources: [
    {
      id: 'ps_exam_calendar',
      name: '考试日历 · 考试资料源',
      url: 'https://www.examcalenders.com/calendar',
      enabled: true,
      scene: 'exam',
      description: '默认考试资料源（考研 / 考公 / 考证 / 教资 / 四六级）',
      lastStatus: '默认考试资料源',
    },
    {
      id: 'ps_kk_pioz',
      name: 'KK小站 · 全网综合盘搜',
      url: 'https://www.pioz.cn/',
      enabled: true,
      scene: 'general',
      description: '默认综合资源源（影视 / 短剧 / 动漫 / 软件 / AI工具 / 其他）',
      lastStatus: '默认综合资源源',
    },
    {
      id: 'ps_builtin',
      name: '内置精选聚合源',
      url: 'builtin://catalog',
      enabled: true,
      scene: 'general',
      description: '本地内置精选网盘资源库',
      lastStatus: '在线正常',
    },
  ],

  // 9. AI
  aiBaseUrl: 'https://api.deepseek.com/v1',
  aiApiKey: '',
  aiModel: 'deepseek-chat',

  // 10. Scrape
  tmdbApiToken: '',
  scrapeRegion: 'zh-CN',
  enableCoverCache: true,

  // 11. Category & Play & About
  resourceCategories: ['AI工具', '4K电影', '热门剧集', '考研资料', '设计素材', '纪录片', '编程课程', '办公效率', '剪辑素材'],
  externalPlayer: 'browser',

  // 12. Workspace Display & Demo Sandbox Filter
  hideDemoData: false,
  hideDemoDataPreference: 'auto',
};

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      drive_type TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'sandbox',
      cookie TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'online',
      status_message TEXT NOT NULL DEFAULT '账号状态正常',
      nickname TEXT NOT NULL DEFAULT '',
      used_bytes INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sandbox_files (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      parent_id TEXT NOT NULL DEFAULT 'root',
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      is_dir INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sandbox_files_account_parent
      ON sandbox_files(account_id, parent_id);
    CREATE INDEX IF NOT EXISTS idx_sandbox_files_account_path
      ON sandbox_files(account_id, path);

    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      drive_type TEXT NOT NULL,
      title TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      file_ids_json TEXT NOT NULL DEFAULT '[]',
      target_dir_path TEXT NOT NULL DEFAULT '/',
      status TEXT NOT NULL DEFAULT 'valid',
      status_message TEXT NOT NULL DEFAULT '链接有效，可正常访问',
      views_count INTEGER NOT NULL DEFAULT 0,
      saves_count INTEGER NOT NULL DEFAULT 0,
      is_sandbox INTEGER NOT NULL DEFAULT 1,
      last_checked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_url TEXT NOT NULL,
      source_passcode TEXT NOT NULL DEFAULT '',
      source_drive TEXT NOT NULL DEFAULT 'quark',
      target_account_id TEXT NOT NULL,
      target_dir_path TEXT NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'daily',
      only_new_files INTEGER NOT NULL DEFAULT 1,
      auto_clean_ads INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      latest_episode TEXT NOT NULL DEFAULT '第01集',
      synced_count INTEGER NOT NULL DEFAULT 0,
      synced_files_json TEXT NOT NULL DEFAULT '[]',
      last_run_at TEXT,
      last_log TEXT NOT NULL DEFAULT '已创建追更计划，等待首次检查',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      steps_json TEXT NOT NULL DEFAULT '[]',
      stats_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_catalog (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      drive_type TEXT NOT NULL,
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      size_label TEXT NOT NULL DEFAULT '',
      hot_score INTEGER NOT NULL DEFAULT 90,
      tags_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS original_dirs (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      label TEXT NOT NULL,
      dir_path TEXT NOT NULL,
      dir_id TEXT NOT NULL DEFAULT 'root',
      category TEXT NOT NULL DEFAULT '常用目录',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upload_records (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      target_dir_path TEXT NOT NULL,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      progress INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'success',
      message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS transfer_records (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL DEFAULT 'batch',
      source_url TEXT NOT NULL,
      source_drive TEXT NOT NULL,
      title TEXT NOT NULL,
      target_account_id TEXT NOT NULL,
      target_dir_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      message TEXT NOT NULL DEFAULT '',
      saved_file_count INTEGER NOT NULL DEFAULT 0,
      new_share_url TEXT,
      new_passcode TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cross_transfer_jobs (
      id TEXT PRIMARY KEY,
      source_account_id TEXT NOT NULL,
      target_account_id TEXT NOT NULL,
      target_dir_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      total_files INTEGER NOT NULL DEFAULT 0,
      completed_files INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      transferred_bytes INTEGER NOT NULL DEFAULT 0,
      concurrency INTEGER NOT NULL DEFAULT 3,
      items_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS share_monitors (
      id TEXT PRIMARY KEY,
      share_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      share_url TEXT NOT NULL,
      drive_type TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      check_interval_minutes INTEGER NOT NULL DEFAULT 60,
      alert_on_expire INTEGER NOT NULL DEFAULT 1,
      alert_on_update INTEGER NOT NULL DEFAULT 1,
      latest_status TEXT NOT NULL DEFAULT 'valid',
      latest_views INTEGER NOT NULL DEFAULT 0,
      latest_saves INTEGER NOT NULL DEFAULT 0,
      latest_episode TEXT NOT NULL DEFAULT '',
      history_json TEXT NOT NULL DEFAULT '[]',
      alerts_json TEXT NOT NULL DEFAULT '[]',
      last_checked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS smart_follows (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      source_url TEXT NOT NULL,
      source_passcode TEXT NOT NULL DEFAULT '',
      target_account_id TEXT NOT NULL,
      target_dir_path TEXT NOT NULL,
      resolution TEXT NOT NULL DEFAULT '4K',
      check_time TEXT NOT NULL DEFAULT '20:00',
      current_episode INTEGER NOT NULL DEFAULT 1,
      total_episodes INTEGER NOT NULL DEFAULT 24,
      cover_url TEXT NOT NULL DEFAULT '',
      rating TEXT NOT NULL DEFAULT '8.8',
      year TEXT NOT NULL DEFAULT '2026',
      auto_share INTEGER NOT NULL DEFAULT 1,
      latest_share_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      history_json TEXT NOT NULL DEFAULT '[]',
      last_checked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_libraries (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '综合精选',
      cover_url TEXT NOT NULL DEFAULT '',
      is_public INTEGER NOT NULL DEFAULT 1,
      share_code TEXT NOT NULL DEFAULT '',
      item_count INTEGER NOT NULL DEFAULT 0,
      items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '官方精选',
      category TEXT NOT NULL DEFAULT '综合',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      subscribe_code TEXT NOT NULL DEFAULT '',
      is_recommended INTEGER NOT NULL DEFAULT 0,
      is_subscribed INTEGER NOT NULL DEFAULT 0,
      item_count INTEGER NOT NULL DEFAULT 0,
      items_json TEXT NOT NULL DEFAULT '[]',
      last_synced_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_logs (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL DEFAULT 'info',
      module TEXT NOT NULL DEFAULT 'system',
      message TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      link_page TEXT NOT NULL DEFAULT 'transfer',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      api_key TEXT NOT NULL UNIQUE,
      permissions_json TEXT NOT NULL DEFAULT '["transfer","link_check","shares","search"]',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_used_at TEXT,
      call_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // Safe idempotent column additions on existing tables
  ensureColumn('shares', 'expire_days', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('shares', 'remote_share_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('sync_tasks', 'run_history_json', "TEXT NOT NULL DEFAULT '[]'");

  seedInitialDataIfNeeded();
  upgradeLegacyRenameRulesIfUnmodified();
  upgradeDefaultPanSouSourcesIfNeeded();
  upgradeDefaultAdExtensionsIfNeeded();
  initPushDatabase();
}

function upgradeDefaultAdExtensionsIfNeeded(): void {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'adExtensions'").get() as
    | { value: string }
    | undefined;
  if (!row) return;
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return;
    const normalized = parsed.map((x: unknown) => String(x || '').trim().toLowerCase());
    const legacyDefaults = ['.url', '.lnk', '.html', '.htm', '.apk'];
    if (
      normalized.length === legacyDefaults.length &&
      legacyDefaults.every((ext) => normalized.includes(ext))
    ) {
      const cleaned = parsed.filter((x: unknown) => String(x || '').trim().toLowerCase() !== '.apk');
      db.prepare("UPDATE settings SET value = ? WHERE key = 'adExtensions'").run(JSON.stringify(cleaned));
    }
  } catch {
    // ignore malformed json
  }
}

function upgradeDefaultPanSouSourcesIfNeeded(): void {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'pansouSources'").get() as
    | { value: string }
    | undefined;
  if (!row) return;
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return;
    let changed = false;
    const hasExam = parsed.some((s: any) => String(s?.url || '').includes('examcalenders.com'));
    const hasPioz = parsed.some((s: any) => String(s?.url || '').includes('pioz.cn'));
    const next = [...parsed];
    if (!hasPioz) {
      next.unshift(DEFAULT_SETTINGS.pansouSources[1]);
      changed = true;
    }
    if (!hasExam) {
      next.unshift(DEFAULT_SETTINGS.pansouSources[0]);
      changed = true;
    }
    if (changed) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'pansouSources'").run(JSON.stringify(next));
    }
  } catch {
    // ignore malformed settings
  }
}

function upgradeLegacyRenameRulesIfUnmodified(): void {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'renameRules'").get() as
    | { value: string }
    | undefined;
  if (!row) return;
  try {
    const parsed = JSON.parse(row.value) as RenameRule[];
    if (!Array.isArray(parsed)) return;
    let changed = false;
    const upgraded = parsed.map((rule) => {
      if (
        rule.id === 'rule_brackets_promo' &&
        rule.pattern === '【[^】]{0,30}(?:公众号|关注|免费|资源|微信|加[Vv]|领取|防失联|小助手|群|官网|首发)[^】]{0,20}】'
      ) {
        changed = true;
        return { ...rule, ...DEFAULT_RENAME_RULES[0], enabled: rule.enabled };
      }
      if (
        rule.id === 'rule_square_brackets_promo' &&
        rule.pattern === '\\[[^\\]]{0,30}(?:公众号|关注|免费|资源|微信|加[Vv]|领取|www\\.|http|群)[^\\]]{0,20}\\]'
      ) {
        changed = true;
        return { ...rule, ...DEFAULT_RENAME_RULES[1], enabled: rule.enabled };
      }
      if (
        rule.id === 'rule_free_claim' &&
        rule.pattern === '(?:免费领取|关注公众号|扫码进群|防失联备用|首发整理)[-_\\s]*'
      ) {
        changed = true;
        return { ...rule, ...DEFAULT_RENAME_RULES[4], enabled: rule.enabled };
      }
      return rule;
    });
    if (changed) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'renameRules'").run(JSON.stringify(upgraded));
    }
  } catch {
    // ignore malformed settings
  }
}

function ensureColumn(table: string, column: string, colDef: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${colDef}`);
  }
}

function seedInitialDataIfNeeded(): void {
  const now = new Date().toISOString();

  // Seed default settings if missing
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(k, JSON.stringify(v));
  }

  // Seed accounts only if empty
  const accountCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number }
  ).cnt;

  if (accountCount === 0) {
    const insertAccount = db.prepare(`
      INSERT INTO accounts (
        id, name, drive_type, mode, cookie, status, status_message,
        nickname, used_bytes, total_bytes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const TB = 1024 * 1024 * 1024 * 1024;
    const GB = 1024 * 1024 * 1024;

    insertAccount.run(
      'acc_sandbox_quark',
      '演示夸克主力号',
      'quark',
      'sandbox',
      '',
      'online',
      '体验沙盒在线，可放心演练全流程',
      '体验用户 · 夸克SVIP',
      Math.round(1.82 * TB),
      6 * TB,
      now,
      now
    );

    insertAccount.run(
      'acc_sandbox_baidu',
      '演示百度备用号',
      'baidu',
      'sandbox',
      '',
      'online',
      '体验沙盒在线，适合演练跨盘搬运',
      '体验用户 · 百度网盘',
      Math.round(940 * GB),
      5 * TB,
      now,
      now
    );

    seedSandboxFiles(now);
    seedShares(now);
    seedSyncTasks(now);
    seedInitialTasks(now);
  }

  const catalogCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM resource_catalog').get() as { cnt: number }
  ).cnt;
  if (catalogCount === 0) {
    seedResourceCatalog(now);
  }

  seedExtendedTablesIfNeeded(now);
}

function seedExtendedTablesIfNeeded(now: string): void {
  const countOf = (table: string) =>
    (db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number }).cnt;

  if (countOf('original_dirs') === 0) {
    const ins = db.prepare(
      'INSERT INTO original_dirs (id, account_id, label, dir_path, dir_id, category, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    ins.run('od_1', 'acc_sandbox_quark', '我的推广发布库', '/我的推广资源/2026-12', 'dir_q_promo_202612', '推广发布', '一键转链默认存放目录', now);
    ins.run('od_2', 'acc_sandbox_quark', '4K 影视总目录', '/热门4K电影合集', 'dir_q_movies', '影视资源', '包含高码率电影合集', now);
    ins.run('od_3', 'acc_sandbox_quark', '考研干货归档', '/2027考研资料大礼包', 'dir_q_kaoyan', '学习资料', '持续更新考研资料', now);
    ins.run('od_4', 'acc_sandbox_baidu', '设计素材归档', '/设计师素材包', 'dir_b_design', '设计素材', '百度盘字体与模板', now);
  }

  if (countOf('upload_records') === 0) {
    const ins = db.prepare(
      `INSERT INTO upload_records (id, account_id, target_dir_path, file_name, size_bytes, mime_type, progress, status, message, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run('upl_demo_1', 'acc_sandbox_quark', '/我的推广资源/2026-12', '防失联·免费领更多好资源.txt', 248, 'text/plain', 100, 'success', '上传完成并已校验', now, now);
    ins.run('upl_demo_2', 'acc_sandbox_baidu', '/设计师素材包', '2026小红书爆款封面规范.pdf', 18400000, 'application/pdf', 100, 'success', '分片上传成功', now, now);
  }

  if (countOf('transfer_records') === 0) {
    const ins = db.prepare(
      `INSERT INTO transfer_records (id, mode, source_url, source_drive, title, target_account_id, target_dir_path, status, message, saved_file_count, new_share_url, new_passcode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run('tr_demo_1', 'single', 'https://pan.quark.cn/s/demo88movie1', 'quark', '热门4K电影合集', 'acc_sandbox_quark', '/我的推广资源/2026-12/热门4K电影合集', 'success', '转存并去广告完成', 2, 'https://pan.quark.cn/s/studio4k88a1', '8866', now);
    ins.run('tr_demo_2', 'text_convert', 'https://pan.baidu.com/s/1DemoDesignPack99', 'baidu', '2026设计师素材包', 'acc_sandbox_baidu', '/我的推广资源/2026-12/设计师素材包', 'success', '原位文案替换完成', 2, 'https://pan.baidu.com/s/1StudioDesign2026', 'ds88', now);
  }

  if (countOf('cross_transfer_jobs') === 0) {
    const ins = db.prepare(
      `INSERT INTO cross_transfer_jobs (id, source_account_id, target_account_id, target_dir_path, status, total_files, completed_files, total_bytes, transferred_bytes, concurrency, items_json, summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const demoItems = [
      { fileId: 'file_q_m1', fileName: '沙丘2_4K蓝光原盘.mkv', sizeBytes: 8640 * 1024 * 1024, chunksTotal: 16, chunksDone: 16, progress: 100, status: 'done', message: '分片校验通过' },
      { fileId: 'file_q_m2', fileName: '星际穿越_IMAX重制版.mp4', sizeBytes: 6120 * 1024 * 1024, chunksTotal: 12, chunksDone: 12, progress: 100, status: 'done', message: '分片校验通过' },
    ];
    ins.run(
      'ctj_demo_1',
      'acc_sandbox_quark',
      'acc_sandbox_baidu',
      '/我的推广资源/跨盘备份-4K电影',
      'success',
      2,
      2,
      (8640 + 6120) * 1024 * 1024,
      (8640 + 6120) * 1024 * 1024,
      3,
      JSON.stringify(demoItems),
      '已将 2 个大文件从「演示夸克主力号」分片搬运至「演示百度备用号」',
      now,
      now
    );
  }

  if (countOf('share_monitors') === 0) {
    const ins = db.prepare(
      `INSERT INTO share_monitors (id, share_id, title, share_url, drive_type, passcode, status, check_interval_minutes, alert_on_expire, alert_on_update, latest_status, latest_views, latest_saves, latest_episode, history_json, alerts_json, last_checked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const t1 = new Date(Date.now() - 4 * 3600_000).toISOString();
    const t2 = new Date(Date.now() - 2 * 3600_000).toISOString();
    ins.run(
      'mon_demo_1',
      'shr_demo_1',
      '热门4K电影合集（核心引流链）',
      'https://pan.quark.cn/s/studio4k88a1',
      'quark',
      '8866',
      'active',
      60,
      1,
      1,
      'valid',
      1248,
      386,
      '含 12 部 4K 影片',
      JSON.stringify([
        { timestamp: t1, status: 'valid', views: 1012, saves: 304, episodeLabel: '12部' },
        { timestamp: t2, status: 'valid', views: 1140, saves: 352, episodeLabel: '12部' },
        { timestamp: now, status: 'valid', views: 1248, saves: 386, episodeLabel: '12部' },
      ]),
      JSON.stringify([
        { id: 'al_1', level: 'info', message: '过去 4 小时新增转存 +82 次，链接状态稳定绿灯', timestamp: now },
      ]),
      now,
      now
    );
    ins.run(
      'mon_demo_2',
      'shr_demo_3',
      'AI效率工具箱（失效告警示例）',
      'https://pan.quark.cn/s/expired999x1',
      'quark',
      '',
      'active',
      30,
      1,
      1,
      'expired',
      534,
      142,
      'v2.3',
      JSON.stringify([
        { timestamp: t1, status: 'valid', views: 510, saves: 138 },
        { timestamp: now, status: 'expired', views: 534, saves: 142 },
      ]),
      JSON.stringify([
        { id: 'al_2', level: 'error', message: '检测到该分享链接已失效！请立即前往「分享与测活」一键补链', timestamp: now },
      ]),
      now,
      now
    );
  }

  if (countOf('smart_follows') === 0) {
    const ins = db.prepare(
      `INSERT INTO smart_follows (id, title, keywords, drive_type, source_url, source_passcode, target_account_id, target_dir_path, resolution, check_time, current_episode, total_episodes, cover_url, rating, year, auto_share, latest_share_url, status, history_json, last_checked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(
      'sf_demo_1',
      '三体·新编（4K 杜比视界连载）',
      '三体,4K,HDR',
      'quark',
      'https://pan.quark.cn/s/sourceSanti4K',
      '3344',
      'acc_sandbox_quark',
      '/自动追更目录/三体新编4K连载',
      '4K',
      '20:00',
      6,
      24,
      'linear-gradient(135deg,#1E3A8A,#4F46E5)',
      '9.1',
      '2026',
      1,
      'https://pan.quark.cn/s/studioSantiE06',
      'active',
      JSON.stringify([
        { timestamp: now, episode: 'S01E06', fileName: '三体新编_S01E06_4K_HDR.mkv', detail: '自动识别最新第 06 集并增量转存，已更新分享链接' },
      ]),
      now,
      now
    );
    ins.run(
      'sf_demo_2',
      '2027 考研数学强化全程班',
      '考研数学,强化班,讲义',
      'baidu',
      'https://pan.baidu.com/s/1SourceKaoyanMath27',
      'ky27',
      'acc_sandbox_baidu',
      '/我的推广资源/2027考研数学追更',
      '1080P',
      '22:00',
      12,
      30,
      'linear-gradient(135deg,#0F766E,#0284C7)',
      '9.5',
      '2026',
      1,
      'https://pan.baidu.com/s/1StudioMathE12',
      'active',
      JSON.stringify([
        { timestamp: now, episode: 'S01E12', fileName: '考研数学强化班_S01E12_中值定理.mp4', detail: '已追更至第 12 讲，广告文件已自动过滤' },
      ]),
      now,
      now
    );
  }

  if (countOf('resource_libraries') === 0) {
    const ins = db.prepare(
      `INSERT INTO resource_libraries (id, name, description, category, cover_url, is_public, share_code, item_count, items_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const movieItems = [
      {
        id: 'libi_1',
        title: '沙丘 2 (Dune: Part Two)',
        category: '4K电影',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/studio4k88a1',
        passcode: '8866',
        posterUrl: 'linear-gradient(135deg,#B45309,#78350F)',
        rating: '8.7',
        year: '2024',
        seasonEpisode: '4K HDR 原盘',
        overview: '保罗·厄崔迪与弗雷曼人联手，向毁灭他家族的阴谋者展开复仇。',
        tags: ['科幻', 'IMAX', '杜比视界'],
        addedAt: now,
      },
      {
        id: 'libi_2',
        title: '星际穿越 (Interstellar)',
        category: '4K电影',
        driveType: 'alipan',
        shareUrl: 'https://www.alipan.com/s/catNolan4KBox',
        passcode: 'nl88',
        posterUrl: 'linear-gradient(135deg,#1E293B,#3B82F6)',
        rating: '9.4',
        year: '2014',
        seasonEpisode: '4K IMAX 重制',
        overview: '诺兰经典硬核科幻巨制，穿越虫洞为人类寻找新家园。',
        tags: ['科幻', '高分经典', '4K'],
        addedAt: now,
      },
    ];
    const studyItems = [
      {
        id: 'libi_3',
        title: '2027 考研政治英语数学全套核心资料',
        category: '考研资料',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/studioky2027',
        passcode: '2027',
        posterUrl: 'linear-gradient(135deg,#047857,#10B981)',
        rating: '9.6',
        year: '2026',
        seasonEpisode: '全阶段讲义+真题',
        overview: '完整覆盖基础、强化、冲刺三阶段，已清理全部推广二维码。',
        tags: ['考研资料', '纯净版'],
        addedAt: now,
      },
      {
        id: 'libi_4',
        title: '2026 AI 提示词与 ComfyUI 商业工作流合集',
        category: 'AI工具',
        driveType: 'quark',
        shareUrl: 'https://pan.quark.cn/s/catAI2026kit',
        passcode: 'ai88',
        posterUrl: 'linear-gradient(135deg,#4F46E5,#9333EA)',
        rating: '9.3',
        year: '2026',
        seasonEpisode: '50套工作流',
        overview: '覆盖办公提效、视觉出图与本地大模型实战脚本。',
        tags: ['AI工具', '工作流', '效率'],
        addedAt: now,
      },
    ];
    ins.run('lib_movies', '4K 蓝光精选影视库', '高码率无水印电影与纪录片海报库，持续补链维护', '4K电影', 'linear-gradient(135deg,#1769F5,#1E3A8A)', 1, 'PANLEMA-MOV-4K88', movieItems.length, JSON.stringify(movieItems), now, now);
    ins.run('lib_study', 'AI 提效与考研干货库', '精选工具箱、课程讲义与商业模板资源库', 'AI工具', 'linear-gradient(135deg,#0F766E,#1769F5)', 1, 'PANLEMA-AI-2026', studyItems.length, JSON.stringify(studyItems), now, now);
  }

  if (countOf('subscriptions') === 0) {
    const ins = db.prepare(
      `INSERT INTO subscriptions (id, name, description, author, category, drive_type, subscribe_code, is_recommended, is_subscribed, item_count, items_json, last_synced_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(
      'sub_rec_1',
      '每日 4K 蓝光热映电影速递',
      '精选豆瓣高分与院线 4K HDR 蓝光新片，每日定时更新无广告原盘',
      '盘了嘛影视编辑部',
      '4K电影',
      'quark',
      'SUB-4KMOV-8866',
      1,
      1,
      3,
      JSON.stringify([
        { title: '沙丘 1+2 4K杜比视界收藏版', driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catDune4KHDR', passcode: '4k99', updatedAt: now },
        { title: '诺兰经典科幻三部曲 4K IMAX', driveType: 'alipan', shareUrl: 'https://www.alipan.com/s/catNolan4KBox', passcode: 'nl88', updatedAt: now },
        { title: 'BBC 地球脉动 4K 自然纪录片合集', driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catBBC4KDocu', passcode: 'bb4k', updatedAt: now },
      ]),
      now,
      now
    );
    ins.run(
      'sub_rec_2',
      'AI 开源工具与提效工作流周刊',
      '第一时间同步 ComfyUI、提示词工程、独立开发者全栈课程与自动化工具包',
      '效率实验室',
      'AI工具',
      'quark',
      'SUB-AIKIT-2026',
      1,
      0,
      2,
      JSON.stringify([
        { title: '2026 全栈 AI 工具箱合集', driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catAI2026kit', passcode: 'ai88', updatedAt: now },
        { title: 'ComfyUI 零基础整合包 + 50套工作流', driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catComfyUI50', passcode: 'cf66', updatedAt: now },
      ]),
      null,
      now
    );
    ins.run(
      'sub_rec_3',
      '2027 考研与自媒体设计素材源',
      '考研真题讲义 + 小红书/抖音封面 PSD 模板与可商用免费字体包',
      '上岸资料站',
      '考研资料',
      'baidu',
      'SUB-STUDY-2027',
      1,
      0,
      2,
      JSON.stringify([
        { title: '2027 考研英语一/二历年真题精讲', driveType: 'baidu', shareUrl: 'https://pan.baidu.com/s/1CatKyEnglish27', passcode: 'en88', updatedAt: now },
        { title: '小红书爆款封面 PSD + Canva 300套', driveType: 'baidu', shareUrl: 'https://pan.baidu.com/s/1CatDesign300', passcode: 'sj66', updatedAt: now },
      ]),
      null,
      now
    );
  }

  if (countOf('system_logs') === 0) {
    writeSystemLog('success', 'system', '盘了嘛工作台（Panlema Studio）完整专业版已初始化完成', '11 大功能板块、SQLite 持久化存储与实时适配器全部就绪');
    writeSystemLog('info', 'transfer', '四合一流水线引擎已加载 5 条内置水印清洗规则与 22 个广告关键词', '默认开启保守防封策略');
    writeSystemLog('warn', 'monitor', '分享数据监控发现 1 条演示链接处于失效状态', '建议前往「分享与链接测活」一键补链');
  }

  if (countOf('notifications') === 0) {
    pushNotification('alert', '发现 1 条分享链接已失效', '「AI效率工具箱与精选工作流」链接已红灯失效，点此立刻一键补链复活！', 'shares');
    pushNotification('follow', '智能追更：《三体·新编》已同步至 S01E06', '自动识别 4K HDR 新剧集并完成去广告转存与分享更新。', 'smart_follow');
    pushNotification('system', '欢迎使用盘了嘛工作台完整版', '全站 11 大板块已全部开放，不知道从哪开始？点此打开「新人指引中心」3 分钟速通！', 'guide');
  }

  if (countOf('api_keys') === 0) {
    const ins = db.prepare(
      'INSERT INTO api_keys (id, name, api_key, permissions_json, enabled, last_used_at, call_count, created_at) VALUES (?, ?, ?, ?, 1, NULL, 0, ?)'
    );
    ins.run(
      'key_default_1',
      '本机默认自动化 Key（微信群机器人/脚本）',
      `pb_live_${crypto.randomBytes(12).toString('hex')}`,
      JSON.stringify(['transfer', 'link_check', 'shares', 'search']),
      now
    );
  }
}

export function writeSystemLog(
  level: 'info' | 'warn' | 'error' | 'success',
  moduleName: string,
  message: string,
  detail = ''
): void {
  try {
    db.prepare(
      'INSERT INTO system_logs (id, level, module, message, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(genId('log'), level, moduleName, message, detail, new Date().toISOString());
  } catch {
    // non-fatal
  }
}

export function pushNotification(
  type: 'alert' | 'follow' | 'system' | 'task',
  title: string,
  message: string,
  linkPage = 'transfer'
): void {
  try {
    db.prepare(
      'INSERT INTO notifications (id, type, title, message, is_read, link_page, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
    ).run(genId('ntf'), type, title, message, linkPage, new Date().toISOString());
  } catch {
    // non-fatal
  }
}

function seedSandboxFiles(now: string): void {
  const insertFile = db.prepare(`
    INSERT INTO sandbox_files (
      id, account_id, parent_id, name, path, is_dir, size_bytes, mime_type, content, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const MB = 1024 * 1024;
  const KB = 1024;

  // Quark sandbox files
  const qAcc = 'acc_sandbox_quark';
  insertFile.run('dir_q_promo', qAcc, 'root', '我的推广资源', '/我的推广资源', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('dir_q_promo_202612', qAcc, 'dir_q_promo', '2026-12', '/我的推广资源/2026-12', 1, 0, 'inode/directory', '', now, now);

  insertFile.run('dir_q_movies', qAcc, 'root', '热门4K电影合集', '/热门4K电影合集', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('file_q_m1', qAcc, 'dir_q_movies', '【关注公众号免费领】沙丘2_4K蓝光原盘.mkv', '/热门4K电影合集/【关注公众号免费领】沙丘2_4K蓝光原盘.mkv', 0, 8640 * MB, 'video/x-matroska', '', now, now);
  insertFile.run('file_q_m2', qAcc, 'dir_q_movies', '[加V:movie999]星际穿越_IMAX重制版.mp4', '/热门4K电影合集/[加V:movie999]星际穿越_IMAX重制版.mp4', 0, 6120 * MB, 'video/mp4', '', now, now);
  insertFile.run('file_q_m3', qAcc, 'dir_q_movies', '加微信领全套.jpg', '/热门4K电影合集/加微信领全套.jpg', 0, 128 * KB, 'image/jpeg', '', now, now);
  insertFile.run('file_q_m4', qAcc, 'dir_q_movies', '最新资源群二维码.png', '/热门4K电影合集/最新资源群二维码.png', 0, 96 * KB, 'image/png', '', now, now);
  insertFile.run('file_q_m5', qAcc, 'dir_q_movies', '点击访问更多免费资源.url', '/热门4K电影合集/点击访问更多免费资源.url', 0, 2 * KB, 'text/plain', '', now, now);

  insertFile.run('dir_q_kaoyan', qAcc, 'root', '2027考研资料大礼包', '/2027考研资料大礼包', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('file_q_k1', qAcc, 'dir_q_kaoyan', '【考研小助手首发】高等数学核心讲义.pdf', '/2027考研资料大礼包/【考研小助手首发】高等数学核心讲义.pdf', 0, 48 * MB, 'application/pdf', '', now, now);
  insertFile.run('file_q_k2', qAcc, 'dir_q_kaoyan', '英语一历年真题精讲（含音频）.zip', '/2027考研资料大礼包/英语一历年真题精讲（含音频）.zip', 0, 520 * MB, 'application/zip', '', now, now);
  insertFile.run('file_q_k3', qAcc, 'dir_q_kaoyan', '扫码进考研资料福利群.png', '/2027考研资料大礼包/扫码进考研资料福利群.png', 0, 145 * KB, 'image/png', '', now, now);
  insertFile.run('file_q_k4', qAcc, 'dir_q_kaoyan', '必看说明-加微信领全套.txt', '/2027考研资料大礼包/必看说明-加微信领全套.txt', 0, 3 * KB, 'text/plain', '', now, now);

  insertFile.run('dir_q_ai', qAcc, 'root', 'AI效率工具箱', '/AI效率工具箱', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('file_q_a1', qAcc, 'dir_q_ai', 'www.freedown.top_AI提示词工程实战手册.pdf', '/AI效率工具箱/www.freedown.top_AI提示词工程实战手册.pdf', 0, 32 * MB, 'application/pdf', '', now, now);
  insertFile.run('file_q_a2', qAcc, 'dir_q_ai', '【关注公众号免费领】ComfyUI精选工作流合集.zip', '/AI效率工具箱/【关注公众号免费领】ComfyUI精选工作流合集.zip', 0, 410 * MB, 'application/zip', '', now, now);
  insertFile.run('file_q_a3', qAcc, 'dir_q_ai', '防失联进群二维码.jpg', '/AI效率工具箱/防失联进群二维码.jpg', 0, 112 * KB, 'image/jpeg', '', now, now);

  insertFile.run('dir_q_sync', qAcc, 'root', '自动追更目录', '/自动追更目录', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('dir_q_sync_santi', qAcc, 'dir_q_sync', '三体新编4K连载', '/自动追更目录/三体新编4K连载', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('file_q_s1', qAcc, 'dir_q_sync_santi', '三体新编_第01集_4K.mp4', '/自动追更目录/三体新编4K连载/三体新编_第01集_4K.mp4', 0, 1850 * MB, 'video/mp4', '', now, now);
  insertFile.run('file_q_s2', qAcc, 'dir_q_sync_santi', '三体新编_第02集_4K.mp4', '/自动追更目录/三体新编4K连载/三体新编_第02集_4K.mp4', 0, 1920 * MB, 'video/mp4', '', now, now);

  // Baidu sandbox files
  const bAcc = 'acc_sandbox_baidu';
  insertFile.run('dir_b_promo', bAcc, 'root', '我的推广资源', '/我的推广资源', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('dir_b_promo_202612', bAcc, 'dir_b_promo', '2026-12', '/我的推广资源/2026-12', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('dir_b_design', bAcc, 'root', '设计师素材包', '/设计师素材包', 1, 0, 'inode/directory', '', now, now);
  insertFile.run('file_b_d1', bAcc, 'dir_b_design', '【设计小助手】2026精选商业字体包.zip', '/设计师素材包/【设计小助手】2026精选商业字体包.zip', 0, 780 * MB, 'application/zip', '', now, now);
  insertFile.run('file_b_d2', bAcc, 'dir_b_design', '加V领全套PSD模板.png', '/设计师素材包/加V领全套PSD模板.png', 0, 160 * KB, 'image/png', '', now, now);
}

function seedShares(now: string): void {
  const insertShare = db.prepare(`
    INSERT INTO shares (
      id, account_id, drive_type, title, source_url, share_url, passcode,
      file_ids_json, target_dir_path, status, status_message,
      views_count, saves_count, is_sandbox, last_checked_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertShare.run(
    'shr_demo_1',
    'acc_sandbox_quark',
    'quark',
    '热门4K电影合集（已去广告纯净版）',
    'https://pan.quark.cn/s/demo88movie1',
    'https://pan.quark.cn/s/studio4k88a1',
    '8866',
    JSON.stringify(['dir_q_movies']),
    '/热门4K电影合集',
    'valid',
    '链接正常，打开秒存',
    1248,
    386,
    1,
    now,
    now
  );

  insertShare.run(
    'shr_demo_2',
    'acc_sandbox_quark',
    'quark',
    '2027考研核心资料大礼包',
    'https://pan.quark.cn/s/demo88kaoyan',
    'https://pan.quark.cn/s/studioky2027',
    '2027',
    JSON.stringify(['dir_q_kaoyan']),
    '/2027考研资料大礼包',
    'valid',
    '链接正常，可正常提取',
    862,
    279,
    1,
    now,
    now
  );

  insertShare.run(
    'shr_demo_3',
    'acc_sandbox_quark',
    'quark',
    'AI效率工具箱与精选工作流（演示失效链接）',
    'https://pan.quark.cn/s/demo88aitool',
    'https://pan.quark.cn/s/expired999x1',
    '',
    JSON.stringify(['dir_q_ai']),
    '/AI效率工具箱',
    'expired',
    '该分享已失效，点击右侧“一键补链”立刻生成新链接',
    534,
    142,
    1,
    now,
    now
  );

  insertShare.run(
    'shr_demo_4',
    'acc_sandbox_baidu',
    'baidu',
    '2026设计师精选字体与模板包',
    'https://pan.baidu.com/s/1DemoDesignPack99',
    'https://pan.baidu.com/s/1StudioDesign2026',
    'ds88',
    JSON.stringify(['dir_b_design']),
    '/设计师素材包',
    'valid',
    '链接正常，提取码有效',
    415,
    118,
    1,
    now,
    now
  );
}

function seedSyncTasks(now: string): void {
  const insertSync = db.prepare(`
    INSERT INTO sync_tasks (
      id, name, source_url, source_passcode, source_drive,
      target_account_id, target_dir_path, frequency,
      only_new_files, auto_clean_ads, status, latest_episode,
      synced_count, synced_files_json, last_run_at, last_log, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertSync.run(
    'sync_demo_1',
    '热门科幻连载《三体·新编》4K追更',
    'https://pan.quark.cn/s/sourceSanti4K',
    '3344',
    'quark',
    'acc_sandbox_quark',
    '/自动追更目录/三体新编4K连载',
    'hourly',
    1,
    1,
    'active',
    '第02集',
    2,
    JSON.stringify(['三体新编_第01集_4K.mp4', '三体新编_第02集_4K.mp4']),
    now,
    '已同步至第02集，下次检测到第03集将自动增量转存',
    now
  );

  insertSync.run(
    'sync_demo_2',
    '2026 AI前沿工具每周更新包',
    'https://pan.baidu.com/s/1SourceAITools2026',
    'ai66',
    'baidu',
    'acc_sandbox_baidu',
    '/我的推广资源/2026-12',
    'twice_daily',
    1,
    1,
    'active',
    '第05期',
    5,
    JSON.stringify(['AI工具周报_第05期.pdf']),
    now,
    '已同步第05期更新包，已开启自动清广告',
    now
  );
}

function seedInitialTasks(now: string): void {
  const insertTask = db.prepare(`
    INSERT INTO tasks (id, type, title, status, summary, steps_json, stats_json, created_at, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertTask.run(
    'task_demo_1',
    'transfer',
    '一键转链：热门4K电影合集',
    'success',
    '成功处理 1 条链接，自动清掉 3 个广告文件，植入推广说明并生成全新分享链接',
    JSON.stringify([
      { title: '识别分享链接', status: 'done', detail: '识别到 1 条夸克网盘分享链接', timestamp: now },
      { title: '转存到我的网盘', status: 'done', detail: '已转存到 演示夸克主力号 /我的推广资源/2026-12', timestamp: now },
      { title: '清理他人广告', status: 'done', detail: '自动删除 3 个二维码图片和推广网址文件', timestamp: now },
      { title: '生成我的新分享', status: 'done', detail: '新链接已生成并自动加入链接管家', timestamp: now },
    ]),
    JSON.stringify({ processed: 1, adsRemoved: 3, renamed: 2, sharesCreated: 1 }),
    now,
    now
  );

  insertTask.run(
    'task_demo_2',
    'link_check',
    '一键全量查链接挂了没',
    'partial',
    '共检测 4 条链接：3 条正常有效，发现 1 条已失效并已置顶提醒补链',
    JSON.stringify([
      { title: '扫描我的分享列表', status: 'done', detail: '共读取到 4 条历史分享链接', timestamp: now },
      { title: '检测链接状态', status: 'done', detail: '3 条绿灯正常，1 条红灯失效（AI效率工具箱）', timestamp: now },
    ]),
    JSON.stringify({ total: 4, valid: 3, expired: 1 }),
    now,
    now
  );
}

function seedResourceCatalog(now: string): void {
  const insertItem = db.prepare(`
    INSERT INTO resource_catalog (
      id, title, category, drive_type, share_url, passcode, size_label, hot_score, tags_json, description, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const items: Array<[string, string, string, string, string, string, string, number, string[], string]> = [
    ['res_1', '2026 全栈 AI 工具箱合集（含本地大模型与实用工作流）', 'AI工具', 'quark', 'https://pan.quark.cn/s/catAI2026kit', 'ai88', '4.8 GB', 99, ['AI工具', '效率', '新手友好'], '精选 30+ 热门 AI 效率工具安装包、中文使用说明与提示词模板。'],
    ['res_2', 'ComfyUI 零基础一键整合包 + 50 套商业工作流', 'AI工具', 'quark', 'https://pan.quark.cn/s/catComfyUI50', 'cf66', '12.6 GB', 97, ['AI绘画', 'AI工具', '工作流'], '解压即用，内置热门出图与电商换背景工作流模板。'],
    ['res_3', 'ChatGPT / Claude / DeepSeek 职场提效提示词宝典', 'AI工具', 'baidu', 'https://pan.baidu.com/s/1CatAIPrompts99', 'pr26', '680 MB', 95, ['AI工具', '提示词', '办公'], '覆盖写作、做PPT、数据分析、短视频脚本等 500 个高分模板。'],
    ['res_4', '《沙丘 1+2》4K HDR 杜比视界蓝光收藏版（中英特效字幕）', '4K电影', 'quark', 'https://pan.quark.cn/s/catDune4KHDR', '4k99', '38.4 GB', 98, ['4K电影', '科幻', '高分'], '画质拉满的科幻巨制，内附双语精校字幕，适合电视大屏观看。'],
    ['res_5', '诺兰经典科幻三部曲 4K IMAX 重制合集（星际穿越/盗梦空间/信条）', '4K电影', 'alipan', 'https://www.alipan.com/s/catNolan4KBox', 'nl88', '52.1 GB', 96, ['4K电影', '经典', 'IMAX'], '高码率收藏级版本，无台标无水印。'],
    ['res_6', '奥斯卡高分治愈电影 Top 30 精选 4K 合集', '4K电影', 'xunlei', 'https://pan.xunlei.com/s/VcatOscar30Top', 'os30', '86.0 GB', 92, ['4K电影', '高分', '合集'], '周末片单一次存齐，含豆瓣 9 分以上口碑佳作。'],
    ['res_7', '2027 考研政治/英语/数学全套名师基础+强化讲义', '考研资料', 'quark', 'https://pan.quark.cn/s/catKaoyan2027', 'ky27', '18.2 GB', 99, ['考研资料', '2027考研', '全套'], '按科目和复习阶段分类整理好，含电子版讲义与配套真题解析。'],
    ['res_8', '考研英语一/二 历年真题逐句精翻 + 高频词汇音频包', '考研资料', 'baidu', 'https://pan.baidu.com/s/1CatKyEnglish27', 'en88', '2.4 GB', 94, ['考研资料', '英语', '真题'], '手机通勤也能听的词汇音频，PDF 支持平板直接做笔记。'],
    ['res_9', '计算机 408 考研数据结构与操作系统思维导图合集', '考研资料', 'uc', 'https://drive.uc.cn/s/catCS408Notes', '4088', '1.9 GB', 91, ['考研资料', '计算机408', '笔记'], '高频考点一图看懂，附带历年真题代码模板。'],
    ['res_10', 'BBC 高分自然纪录片 4K 合集（地球脉动 / 蓝色星球 / 冰冻星球）', '纪录片', 'quark', 'https://pan.quark.cn/s/catBBC4KDocu', 'bb4k', '64.5 GB', 96, ['纪录片', '4K电影', '科普'], '带孩子看、做剪辑素材都非常惊艳的顶级画质纪录片。'],
    ['res_11', '小红书/抖音爆款封面与图文排版 PSD + Canva 模板 300 套', '设计素材', 'baidu', 'https://pan.baidu.com/s/1CatDesign300', 'sj66', '5.3 GB', 95, ['设计素材', '自媒体', '模板'], '自媒体起号必备，改字换图 3 分钟出高级感封面。'],
    ['res_12', '2026 商用免费可授权中英文字体精选包（120 款）', '设计素材', 'quark', 'https://pan.quark.cn/s/catFreeFonts26', 'ft26', '1.2 GB', 93, ['设计素材', '字体', '免费商用'], '每一款都附带开源/免费商用说明，做海报不踩版权坑。'],
    ['res_13', '独立开发者全栈实战课程（Vue 3 + TypeScript + Node + AI 应用）', '编程课程', 'quark', 'https://pan.quark.cn/s/catFullstackAI', 'dev8', '9.8 GB', 94, ['编程课程', 'AI工具', '实战'], '从 0 到 1 带做可上线产品，附完整源码与部署笔记。'],
    ['res_14', 'Excel / PPT / Word 职场小白速成大礼包（含 1000 套商务模板）', '办公效率', 'cloud189', 'https://cloud.189.cn/t/catOffice2026', 'of66', '3.6 GB', 90, ['办公', '模板', '效率'], '汇报 PPT、财务报表、自动排版简历模板一应俱全。'],
    ['res_15', '零基础剪映 + PR 短视频剪辑全套音效/转场/LUT 调色包', '剪辑素材', 'pan115', 'https://115.com/s/catVideoSFX88', 'vx88', '14.5 GB', 91, ['剪辑', '音效', '自媒体'], '按综艺搞笑、电影质感、Vlog 氛围分类整理，拖进时间轴直接用。'],
  ];

  for (const item of items) {
    insertItem.run(
      item[0],
      item[1],
      item[2],
      item[3],
      item[4],
      item[5],
      item[6],
      item[7],
      JSON.stringify(item[8]),
      item[9],
      now
    );
  }
}

export function countRealAccounts(): number {
  const row = db
    .prepare("SELECT COUNT(*) as cnt FROM accounts WHERE mode = 'real'")
    .get() as { cnt: number };
  return Number(row?.cnt || 0);
}

export function hasRealAccounts(): boolean {
  return countRealAccounts() > 0;
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (row.key.startsWith('license_')) continue;
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      result[row.key] = row.value;
    }
  }
  // Resolve hideDemoData automatically when preference is 'auto' (or unset):
  // whenever at least 1 real drive account exists, hide sandbox demo data by default.
  const pref = result.hideDemoDataPreference as 'auto' | 'hide' | 'show' | undefined;
  if (pref === 'hide') {
    result.hideDemoData = true;
  } else if (pref === 'show') {
    result.hideDemoData = false;
  } else {
    result.hideDemoDataPreference = 'auto';
    result.hideDemoData = hasRealAccounts();
  }
  return result as unknown as AppSettings;
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const nextPartial: Partial<AppSettings> = { ...partial };
  // If caller explicitly sets hideDemoData without hideDemoDataPreference, lock preference accordingly
  if (typeof nextPartial.hideDemoData === 'boolean' && nextPartial.hideDemoDataPreference === undefined) {
    nextPartial.hideDemoDataPreference = nextPartial.hideDemoData ? 'hide' : 'show';
  }
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  for (const [k, v] of Object.entries(nextPartial)) {
    if (k.startsWith('license_')) continue;
    if (v !== undefined) {
      upsert.run(k, JSON.stringify(v));
    }
  }
  return getSettings();
}
