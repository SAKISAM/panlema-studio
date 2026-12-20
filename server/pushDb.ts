import type {
  PushAccount,
  PushPlatform,
  PushSettings,
} from '../shared/types.js';
import { db, genId } from './db.js';

export const DEFAULT_PUSH_SETTINGS: Omit<PushSettings, 'hasExternalSyncApiKey' | 'externalSyncApiKeyMasked'> & {
  externalSyncApiKey: string;
} = {
  postIntervalMinSec: 8,
  postIntervalMaxSec: 20,
  qqGroupSendIntervalSec: 15,
  qqGroupSendPresets: [
    {
      id: 'preset_safe_morning',
      label: '保守早午晚三轮',
      intervalSec: 30,
      times: ['09:30', '13:30', '20:30'],
      description: '防刷屏稳妥节奏，适合高活跃核心粉丝群',
    },
    {
      id: 'preset_daily_hot',
      label: '高频精选五轮',
      intervalSec: 15,
      times: ['09:00', '12:00', '15:00', '19:00', '22:00'],
      description: '适合影视/资讯资源群全天均匀更新',
    },
    {
      id: 'preset_night_burst',
      label: '晚间黄金档两轮',
      intervalSec: 20,
      times: ['20:00', '21:30'],
      description: '集中在下班追剧与考研复习高峰期推送',
    },
  ],
  mergeTitleTemplate: '🔥【{category}精选合集】{firstTitle}等 {count} 部纯净资源一次打包带走',
  externalSyncApiUrl: '',
  externalSyncApiKey: '',
  defaultCdpUrl: 'http://127.0.0.1:9333',
  defaultOneBotUrl: 'http://127.0.0.1:3000',
  defaultMode: 'dry_run',
};

export const COVER_PALETTE_CANDIDATES: string[] = [
  'linear-gradient(135deg,#1D4ED8,#4F46E5)',
  'linear-gradient(135deg,#B45309,#D97706)',
  'linear-gradient(135deg,#047857,#0D9488)',
  'linear-gradient(135deg,#7C3AED,#DB2777)',
  'linear-gradient(135deg,#0F172A,#2563EB)',
  'linear-gradient(135deg,#BE123C,#F97316)',
];

export function initPushDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'sandbox',
      status TEXT NOT NULL DEFAULT 'online',
      status_message TEXT NOT NULL DEFAULT '账号状态正常',
      nickname TEXT NOT NULL DEFAULT '',
      target_channel TEXT NOT NULL DEFAULT '',
      site_url TEXT NOT NULL DEFAULT '',
      credentials_json TEXT NOT NULL DEFAULT '{}',
      expires_at TEXT,
      last_checkin_at TEXT,
      checkin_streak INTEGER NOT NULL DEFAULT 0,
      last_checkin_msg TEXT NOT NULL DEFAULT '',
      last_checked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      share_url TEXT NOT NULL DEFAULT '',
      passcode TEXT NOT NULL DEFAULT '',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      mode TEXT NOT NULL DEFAULT 'dry_run',
      status TEXT NOT NULL DEFAULT 'completed',
      total_targets INTEGER NOT NULL DEFAULT 0,
      completed_targets INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      targets_json TEXT NOT NULL DEFAULT '[]',
      source_type TEXT NOT NULL DEFAULT 'manual',
      source_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS push_records (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL DEFAULT '',
      task_id TEXT NOT NULL DEFAULT '',
      account_id TEXT NOT NULL,
      account_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      target_board TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      content_preview TEXT NOT NULL DEFAULT '',
      share_url TEXT NOT NULL DEFAULT '',
      passcode TEXT NOT NULL DEFAULT '',
      post_url TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'dry_run',
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT NOT NULL DEFAULT '',
      check_status TEXT NOT NULL DEFAULT 'unchecked',
      check_message TEXT NOT NULL DEFAULT '',
      last_checked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_push_records_created_at ON push_records(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_push_records_platform ON push_records(platform);

    CREATE TABLE IF NOT EXISTS push_auto_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '全部',
      status TEXT NOT NULL DEFAULT 'active',
      schedule_cron TEXT NOT NULL DEFAULT '0 */2 * * *',
      schedule_label TEXT NOT NULL DEFAULT '每 2 小时轮发一轮',
      round_mode TEXT NOT NULL DEFAULT 'round_robin',
      current_round INTEGER NOT NULL DEFAULT 1,
      account_ids_json TEXT NOT NULL DEFAULT '[]',
      template_snippet_id TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'dry_run',
      interval_seconds INTEGER NOT NULL DEFAULT 12,
      total_posted INTEGER NOT NULL DEFAULT 0,
      last_run_at TEXT,
      next_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_task_pool_items (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      resource_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      category TEXT NOT NULL DEFAULT '综合精选',
      status TEXT NOT NULL DEFAULT 'pending',
      round_no INTEGER NOT NULL DEFAULT 0,
      post_url TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      posted_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES push_auto_tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS push_account_presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      account_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_resource_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#2563EB',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_resources (
      id TEXT PRIMARY KEY,
      source_share_id TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'local_share',
      title TEXT NOT NULL,
      custom_title TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '4K电影',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '',
      cover_index INTEGER NOT NULL DEFAULT 0,
      cover_candidates_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ready',
      parent_resource_id TEXT NOT NULL DEFAULT '',
      distributed_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_materials (
      id TEXT PRIMARY KEY,
      share_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '综合精选',
      drive_type TEXT NOT NULL DEFAULT 'quark',
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      verified_status TEXT NOT NULL DEFAULT 'valid',
      views_count INTEGER NOT NULL DEFAULT 0,
      saves_count INTEGER NOT NULL DEFAULT 0,
      used_count INTEGER NOT NULL DEFAULT 0,
      merge_group_id TEXT NOT NULL DEFAULT '',
      verified_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_merge_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      title_template TEXT NOT NULL,
      merged_title TEXT NOT NULL,
      merged_content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '合集专题',
      material_ids_json TEXT NOT NULL DEFAULT '[]',
      material_count INTEGER NOT NULL DEFAULT 0,
      pushed_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_qq_groups (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      member_count INTEGER NOT NULL DEFAULT 0,
      max_member_count INTEGER NOT NULL DEFAULT 500,
      is_valid INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_synced_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_qq_group_tasks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      group_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      schedule_times_json TEXT NOT NULL DEFAULT '["09:30","13:30","20:30"]',
      send_mode TEXT NOT NULL DEFAULT 'round_robin',
      enabled INTEGER NOT NULL DEFAULT 1,
      mode TEXT NOT NULL DEFAULT 'dry_run',
      sent_count INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_qq_group_pool (
      id TEXT PRIMARY KEY,
      qq_task_id TEXT NOT NULL,
      resource_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      share_url TEXT NOT NULL,
      passcode TEXT NOT NULL DEFAULT '',
      message_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      sent_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (qq_task_id) REFERENCES push_qq_group_tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS push_qq_group_logs (
      id TEXT PRIMARY KEY,
      qq_task_id TEXT NOT NULL DEFAULT '',
      group_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      title TEXT NOT NULL,
      message_preview TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'dry_run',
      status TEXT NOT NULL DEFAULT 'success',
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_bulk_sends (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'dry_run',
      interval_seconds INTEGER NOT NULL DEFAULT 12,
      status TEXT NOT NULL DEFAULT 'completed',
      total_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      success_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      resource_ids_json TEXT NOT NULL DEFAULT '[]',
      target_groups_json TEXT NOT NULL DEFAULT '[]',
      template_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS push_bulk_send_items (
      id TEXT PRIMARY KEY,
      bulk_send_id TEXT NOT NULL,
      resource_id TEXT NOT NULL DEFAULT '',
      resource_title TEXT NOT NULL,
      share_url TEXT NOT NULL DEFAULT '',
      target_type TEXT NOT NULL DEFAULT 'qq_group',
      target_id TEXT NOT NULL,
      target_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      message_preview TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      sent_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (bulk_send_id) REFERENCES push_bulk_sends(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS push_snippets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '通用推广',
      content TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      use_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  seedPushDataIfNeeded();
}

function countTable(table: string): number {
  return (db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number }).cnt;
}

function seedPushDataIfNeeded(): void {
  const now = new Date().toISOString();

  // Seed default push settings keys into existing settings table (idempotent)
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_PUSH_SETTINGS)) {
    insertSetting.run(`push_${k}`, JSON.stringify(v));
  }

  // 1. Seed 6 platform accounts (sandbox demo accounts so user can test immediately, plus 1 expired alert demo)
  if (countTable('push_accounts') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_accounts (
        id, name, platform, mode, status, status_message, nickname, target_channel, site_url,
        credentials_json, expires_at, last_checkin_at, checkin_streak, last_checkin_msg,
        last_checked_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const nextMonth = new Date(Date.now() + 25 * 86400_000).toISOString();
    const expiredDate = new Date(Date.now() - 2 * 86400_000).toISOString();
    const yesterday = new Date(Date.now() - 86400_000).toISOString();

    ins.run(
      'pacc_xiuluo_1',
      '修罗影视资源论坛 · 主力号',
      'xiuluo',
      'sandbox',
      'online',
      '演练演示账号就绪（填写真实站点与 Cookie 即可实发）',
      '资源侠_VIP',
      'fid=2 (4K高清影视区)',
      'https://bbs.demo-xiuluo.local',
      JSON.stringify({ siteUrl: 'https://bbs.demo-xiuluo.local', fid: '2', forumName: '4K高清影视区', cookie: 'demo_bbs_sid=sample' }),
      nextMonth,
      yesterday,
      6,
      '昨日已签到，连续签到 6 天 (+10 积分)',
      now,
      now,
      now
    );
    ins.run(
      'pacc_xiuluo_2',
      '修罗学习资料论坛 · 考研号',
      'xiuluo',
      'sandbox',
      'expired',
      '演示过期告警：Cookie 已过期，请重新填写或一键测活刷新',
      '上岸小助手',
      'fid=5 (考研公考资料区)',
      'https://study.demo-xiuluo.local',
      JSON.stringify({ siteUrl: 'https://study.demo-xiuluo.local', fid: '5', forumName: '考研公考资料区', cookie: '' }),
      expiredDate,
      null,
      0,
      '尚未签到',
      now,
      now,
      now
    );
    ins.run(
      'pacc_pindao_1',
      'QQ频道 · 4K影迷放映厅Bot',
      'pindao',
      'sandbox',
      'online',
      'QQ频道演练账号就绪（配置 Bot AppID + Token 可直连官方 OpenAPI）',
      '影迷播报机器人',
      'channel_4k_8821',
      'https://api.sgroup.qq.com',
      JSON.stringify({ appId: '102099881', channelId: 'channel_4k_8821', guildId: 'guild_demo_01', token: 'demo_token' }),
      nextMonth,
      null,
      0,
      '',
      now,
      now,
      now
    );
    ins.run(
      'pacc_mp_1',
      '微信公众号 · 每日效率与好片',
      'mp',
      'sandbox',
      'online',
      '公众号草稿箱演练就绪（配置 AppID + AppSecret 可写入官方草稿箱）',
      '每日好资源精选',
      '官方草稿箱 /cgi-bin/draft/add',
      'https://api.weixin.qq.com',
      JSON.stringify({ appId: 'wx88demo123456', appSecret: 'demo_secret', author: '资源精选官' }),
      nextMonth,
      null,
      0,
      '',
      now,
      now,
      now
    );
    ins.run(
      'pacc_qqgroup_1',
      'QQ群引擎 · OneBot/NapCat 本机',
      'qq_group',
      'sandbox',
      'online',
      'OneBot v11 群发演练就绪（接入本机 NapCat HTTP 即可实发群消息）',
      '小助手QQ机器人',
      '88661001',
      'http://127.0.0.1:3000',
      JSON.stringify({ oneBotUrl: 'http://127.0.0.1:3000', defaultGroupId: '88661001', accessToken: 'demo_onebot_token' }),
      nextMonth,
      null,
      0,
      '',
      now,
      now,
      now
    );
    ins.run(
      'pacc_weibo_1',
      '微博 · 网盘好物情报官',
      'weibo',
      'sandbox',
      'online',
      '微博 Chrome CDP 接管演练就绪（连上 127.0.0.1:9333 可真实发博）',
      '@网盘好物情报官',
      '#夸克网盘资源分享#',
      'https://weibo.com',
      JSON.stringify({ cdpUrl: 'http://127.0.0.1:9333', topic: '#夸克网盘资源分享#' }),
      nextMonth,
      null,
      0,
      '',
      now,
      now,
      now
    );
    ins.run(
      'pacc_tieba_1',
      '百度贴吧 · 4K影视资源吧',
      'baiduTieba',
      'sandbox',
      'online',
      '百度贴吧 Chrome CDP 接管演练就绪（连上 127.0.0.1:9333 可真实发帖）',
      '高清影迷老K',
      '4K电影资源吧',
      'https://tieba.baidu.com',
      JSON.stringify({ cdpUrl: 'http://127.0.0.1:9333', tiebaName: '4K电影资源吧' }),
      nextMonth,
      null,
      0,
      '',
      now,
      now,
      now
    );
  }

  // 2. Seed account quick presets
  if (countTable('push_account_presets') === 0) {
    const ins = db.prepare(
      'INSERT INTO push_account_presets (id, name, description, account_ids_json, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    ins.run(
      'ppreset_all_6',
      '全平台 6 渠道满发矩阵',
      '一次勾选修罗论坛 + QQ频道 + 公众号 + QQ群 + 微博 + 贴吧全部在线账号',
      JSON.stringify(['pacc_xiuluo_1', 'pacc_pindao_1', 'pacc_mp_1', 'pacc_qqgroup_1', 'pacc_weibo_1', 'pacc_tieba_1']),
      now
    );
    ins.run(
      'ppreset_fast_community',
      '社群极速分发组（论坛+频道+QQ群）',
      '适合高频更新剧集与日更学习资料，30 秒铺满私域社群',
      JSON.stringify(['pacc_xiuluo_1', 'pacc_pindao_1', 'pacc_qqgroup_1']),
      now
    );
  }

  // 3. Seed copy snippets
  if (countTable('push_snippets') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_snippets (id, name, category, content, is_default, use_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run(
      'psnip_1',
      '高转化通用推广模板（推荐）',
      '通用推广',
      '🔥【纯净无广告】{title}\n\n✅ 已自动清理全部二维码与推广垃圾文件\n👉 网盘直达：{url}\n🔑 提取码：{passcode}\n\n💡 建议先转存到自己网盘再观看，防和谐防失效～',
      1,
      18,
      now,
      now
    );
    ins.run(
      'psnip_2',
      '4K 影视发烧友论坛帖模板',
      '4K电影',
      '🎬 资源名称：{title}\n🎞️ 画质版本：4K HDR / 无台标无水印纯净原盘\n🔗 夸克/百度直存：{url}\n🔐 访问密码：{passcode}\n\n📌 回复顶帖不迷路，失效随时私信秒补新链！',
      0,
      9,
      now,
      now
    );
    ins.run(
      'psnip_3',
      'QQ群极简短消息模板',
      'QQ群快发',
      '📢 上新啦！《{title}》\n链接：{url}  提取码：{passcode}\n（已测活绿灯有效，先存防失效）',
      0,
      14,
      now,
      now
    );
  }

  // 4. Seed push resource categories
  if (countTable('push_resource_categories') === 0) {
    const ins = db.prepare(
      'INSERT INTO push_resource_categories (id, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const cats: Array<[string, string, string, number]> = [
      ['pcat_movie', '4K电影', '#2563EB', 1],
      ['pcat_study', '考研资料', '#059669', 2],
      ['pcat_ai', 'AI工具', '#7C3AED', 3],
      ['pcat_design', '设计素材', '#D97706', 4],
      ['pcat_series', '热门剧集', '#DC2626', 5],
    ];
    for (const c of cats) ins.run(c[0], c[1], c[2], c[3], now);
  }

  // 5. Seed push resources (from Studio local shares)
  if (countTable('push_resources') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_resources (
        id, source_share_id, source_type, title, custom_title, category, drive_type,
        share_url, passcode, cover_url, cover_index, cover_candidates_json, tags_json,
        description, status, parent_resource_id, distributed_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run(
      'pres_1',
      'shr_demo_1',
      'local_share',
      '热门4K电影合集（已去广告纯净版）',
      '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集',
      '4K电影',
      'quark',
      'https://pan.quark.cn/s/studio4k88a1',
      '8866',
      COVER_PALETTE_CANDIDATES[0],
      0,
      JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify(['4K电影', '纯净无广告', '热推']),
      '来自盘了嘛工作台本地已验证夸克分享，内置双语精校字幕。',
      'ready',
      '',
      3,
      now,
      now
    );
    ins.run(
      'pres_2',
      'shr_demo_2',
      'local_share',
      '2027考研核心资料大礼包',
      '2027 考研政治英语数学全阶段讲义+真题纯净版',
      '考研资料',
      'quark',
      'https://pan.quark.cn/s/studioky2027',
      '2027',
      COVER_PALETTE_CANDIDATES[2],
      2,
      JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify(['考研资料', '2027考研', '持续更新']),
      '覆盖基础/强化/冲刺三阶段讲义，已自动删除全部推广二维码。',
      'ready',
      '',
      2,
      now,
      now
    );
    ins.run(
      'pres_3',
      'shr_demo_4',
      'local_share',
      '2026设计师精选字体与模板包',
      '2026 小红书爆款封面 PSD + 商用免费字体大合集',
      '设计素材',
      'baidu',
      'https://pan.baidu.com/s/1StudioDesign2026',
      'ds88',
      COVER_PALETTE_CANDIDATES[1],
      1,
      JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify(['设计素材', '自媒体', '字体']),
      '适合自媒体起号与商业海报排版，全部附免费商用授权说明。',
      'ready',
      '',
      1,
      now,
      now
    );
    ins.run(
      'pres_4',
      '',
      'manual',
      '2026 全栈 AI 工具箱 + ComfyUI 50 套商业工作流',
      '2026 全栈 AI 工具箱 + ComfyUI 商业工作流整合包',
      'AI工具',
      'quark',
      'https://pan.quark.cn/s/catAI2026kit',
      'ai88',
      COVER_PALETTE_CANDIDATES[3],
      3,
      JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify(['AI工具', 'ComfyUI', '效率']),
      '一键解压即用，含 50 套最新商业视觉与办公提效工作流。',
      'ready',
      '',
      4,
      now,
      now
    );
  }

  // 6. Seed verified materials & 1 merge group
  if (countTable('push_materials') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_materials (
        id, share_id, title, category, drive_type, share_url, passcode,
        verified_status, views_count, saves_count, used_count, merge_group_id, verified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run('pmat_1', 'shr_demo_1', '热门4K电影合集（已去广告纯净版）', '4K电影', 'quark', 'https://pan.quark.cn/s/studio4k88a1', '8866', 'valid', 1248, 386, 3, 'pmg_1', now, now);
    ins.run('pmat_2', 'shr_demo_2', '2027考研核心资料大礼包', '考研资料', 'quark', 'https://pan.quark.cn/s/studioky2027', '2027', 'valid', 862, 279, 2, '', now, now);
    ins.run('pmat_3', 'shr_demo_4', '2026设计师精选字体与模板包', '设计素材', 'baidu', 'https://pan.baidu.com/s/1StudioDesign2026', 'ds88', 'valid', 415, 118, 1, '', now, now);
    ins.run('pmat_4', '', '诺兰经典科幻三部曲 4K IMAX 重制合集', '4K电影', 'alipan', 'https://www.alipan.com/s/catNolan4KBox', 'nl88', 'valid', 980, 310, 2, 'pmg_1', now, now);
  }

  if (countTable('push_merge_groups') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_merge_groups (
        id, name, title_template, merged_title, merged_content, category, material_ids_json, material_count, pushed_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run(
      'pmg_1',
      '周末 4K 科幻影迷必看合集',
      '🔥【{category}精选合集】{firstTitle}等 {count} 部纯净资源一次打包带走',
      '🔥【4K电影精选合集】热门4K电影合集（已去广告纯净版）等 2 部纯净资源一次打包带走',
      '🎬 本期已全部测活绿灯有效，无任何广告二维码：\n\n1. 热门4K电影合集（已去广告纯净版）\n🔗 https://pan.quark.cn/s/studio4k88a1  提取码：8866\n\n2. 诺兰经典科幻三部曲 4K IMAX 重制合集\n🔗 https://www.alipan.com/s/catNolan4KBox  提取码：nl88\n\n💡 建议全部先转存到自己网盘，随时观看防失效！',
      '4K电影',
      JSON.stringify(['pmat_1', 'pmat_4']),
      2,
      1,
      now,
      now
    );
  }

  // 7. Seed auto posting tasks + task resource pool
  if (countTable('push_auto_tasks') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_auto_tasks (
        id, name, category, status, schedule_cron, schedule_label, round_mode, current_round,
        account_ids_json, template_snippet_id, mode, interval_seconds, total_posted,
        last_run_at, next_run_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const nextHour = new Date(Date.now() + 3600_000).toISOString();
    ins.run(
      'ptask_1',
      '4K 电影全渠道轮次自动排发',
      '4K电影',
      'active',
      '0 */2 * * *',
      '每 2 小时按分类轮发 1 条',
      'round_robin',
      2,
      JSON.stringify(['pacc_xiuluo_1', 'pacc_pindao_1', 'pacc_weibo_1']),
      'psnip_2',
      'dry_run',
      10,
      5,
      now,
      nextHour,
      now,
      now
    );
    ins.run(
      'ptask_2',
      '考研 & AI 效率资料早晚自动分发',
      '考研资料',
      'active',
      '0 9,20 * * *',
      '每天 09:00 / 20:00 定时轮发',
      'sequential',
      1,
      JSON.stringify(['pacc_mp_1', 'pacc_qqgroup_1', 'pacc_tieba_1']),
      'psnip_1',
      'dry_run',
      15,
      3,
      now,
      nextHour,
      now,
      now
    );

    const insPool = db.prepare(`
      INSERT INTO push_task_pool_items (
        id, task_id, resource_id, title, share_url, passcode, drive_type, category,
        status, round_no, post_url, error_message, posted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insPool.run('ppool_1', 'ptask_1', 'pres_1', '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集', 'https://pan.quark.cn/s/studio4k88a1', '8866', 'quark', '4K电影', 'posted', 1, 'https://push-demo.local/xiuluo/thread-1024.htm', '', now, now);
    insPool.run('ppool_2', 'ptask_1', 'pres_4', '2026 全栈 AI 工具箱 + ComfyUI 商业工作流整合包', 'https://pan.quark.cn/s/catAI2026kit', 'ai88', 'quark', '4K电影', 'pending', 0, '', '', null, now);
    insPool.run('ppool_3', 'ptask_2', 'pres_2', '2027 考研政治英语数学全阶段讲义+真题纯净版', 'https://pan.quark.cn/s/studioky2027', '2027', 'quark', '考研资料', 'pending', 0, '', '', null, now);
  }

  // 8. Seed QQ groups + scheduled QQ tasks + pool + logs
  if (countTable('push_qq_groups') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_qq_groups (
        id, account_id, group_id, group_name, member_count, max_member_count, is_valid, enabled, last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run('pqqg_1', 'pacc_qqgroup_1', '88661001', '4K 蓝光影视发烧友①群', 468, 500, 1, 1, now, now);
    ins.run('pqqg_2', 'pacc_qqgroup_1', '88661002', 'AI 提效与工具交流②群', 392, 500, 1, 1, now, now);
    ins.run('pqqg_3', 'pacc_qqgroup_1', '88661003', '2027 考研上岸干货互助群', 485, 500, 1, 1, now, now);
    ins.run('pqqg_4', 'pacc_qqgroup_1', '88661099', '历史归档禁言测试群（无效群示例）', 12, 200, 0, 0, now, now);
  }

  if (countTable('push_qq_group_tasks') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_qq_group_tasks (
        id, name, group_id, group_name, account_id, schedule_times_json, send_mode, enabled, mode, sent_count, last_sent_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    ins.run('pqqtask_1', '4K影视群早午晚定时轮发', '88661001', '4K 蓝光影视发烧友①群', 'pacc_qqgroup_1', JSON.stringify(['09:30', '13:30', '20:30']), 'round_robin', 1, 'dry_run', 4, now, now, now);
    ins.run('pqqtask_2', 'AI工具群每日精选推送', '88661002', 'AI 提效与工具交流②群', 'pacc_qqgroup_1', JSON.stringify(['12:00', '20:00']), 'random', 1, 'dry_run', 2, now, now, now);

    const insPool = db.prepare(`
      INSERT INTO push_qq_group_pool (
        id, qq_task_id, resource_id, title, share_url, passcode, message_text, status, sent_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insPool.run('pqqp_1', 'pqqtask_1', 'pres_1', '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集', 'https://pan.quark.cn/s/studio4k88a1', '8866', '📢 今晚影单：《沙丘2 + 星际穿越》4K纯净版\n🔗 https://pan.quark.cn/s/studio4k88a1 提取码：8866', 'pending', null, now);
    insPool.run('pqqp_2', 'pqqtask_2', 'pres_4', '2026 全栈 AI 工具箱 + ComfyUI 商业工作流', 'https://pan.quark.cn/s/catAI2026kit', 'ai88', '🤖 AI 效率工具箱上新！\n🔗 https://pan.quark.cn/s/catAI2026kit 提取码：ai88', 'pending', null, now);

    const insLog = db.prepare(`
      INSERT INTO push_qq_group_logs (
        id, qq_task_id, group_id, group_name, title, message_preview, mode, status, detail, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insLog.run('pqqlog_1', 'pqqtask_1', '88661001', '4K 蓝光影视发烧友①群', '【4K蓝光】沙丘2 + 星际穿越', '📢 上新啦！《沙丘2 + 星际穿越》4K纯净版...', 'dry_run', 'success', '演练模式推送成功（未真实打扰群成员）', now);
  }

  // 9. Seed historical push records across last 10 days for rich dashboard trend chart
  if (countTable('push_records') === 0) {
    const ins = db.prepare(`
      INSERT INTO push_records (
        id, job_id, task_id, account_id, account_name, platform, target_board,
        title, content_preview, share_url, passcode, post_url, mode, status,
        error_message, check_status, check_message, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedRows: Array<{
      daysAgo: number;
      platform: PushPlatform;
      accId: string;
      accName: string;
      board: string;
      title: string;
      status: 'success' | 'failed';
      err?: string;
    }> = [
      { daysAgo: 0, platform: 'xiuluo', accId: 'pacc_xiuluo_1', accName: '修罗影视资源论坛 · 主力号', board: 'fid=2', title: '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集', status: 'success' },
      { daysAgo: 0, platform: 'pindao', accId: 'pacc_pindao_1', accName: 'QQ频道 · 4K影迷放映厅Bot', board: 'channel_4k_8821', title: '2026 全栈 AI 工具箱 + ComfyUI 商业工作流', status: 'success' },
      { daysAgo: 0, platform: 'mp', accId: 'pacc_mp_1', accName: '微信公众号 · 每日效率与好片', board: '官方草稿箱', title: '周末 4K 科幻影迷必看合集（2部打包）', status: 'success' },
      { daysAgo: 0, platform: 'qq_group', accId: 'pacc_qqgroup_1', accName: 'QQ群引擎 · OneBot/NapCat 本机', board: '88661001', title: '2027 考研核心资料大礼包', status: 'success' },
      { daysAgo: 1, platform: 'weibo', accId: 'pacc_weibo_1', accName: '微博 · 网盘好物情报官', board: '#夸克网盘资源分享#', title: '2026 设计师精选字体与模板包', status: 'success' },
      { daysAgo: 1, platform: 'baiduTieba', accId: 'pacc_tieba_1', accName: '百度贴吧 · 4K影视资源吧', board: '4K电影资源吧', title: '诺兰经典科幻三部曲 4K IMAX 重制', status: 'success' },
      { daysAgo: 1, platform: 'xiuluo', accId: 'pacc_xiuluo_2', accName: '修罗学习资料论坛 · 考研号', board: 'fid=5', title: '2027 考研政治真题精讲', status: 'failed', err: '站点 Cookie 已失效，请重新登录更新凭证' },
      { daysAgo: 2, platform: 'xiuluo', accId: 'pacc_xiuluo_1', accName: '修罗影视资源论坛 · 主力号', board: 'fid=2', title: 'BBC 地球脉动 4K 自然纪录片合集', status: 'success' },
      { daysAgo: 2, platform: 'pindao', accId: 'pacc_pindao_1', accName: 'QQ频道 · 4K影迷放映厅Bot', board: 'channel_4k_8821', title: 'BBC 地球脉动 4K 自然纪录片合集', status: 'success' },
      { daysAgo: 3, platform: 'qq_group', accId: 'pacc_qqgroup_1', accName: 'QQ群引擎 · OneBot/NapCat 本机', board: '88661002', title: 'ComfyUI 零基础整合包 + 50套工作流', status: 'success' },
      { daysAgo: 4, platform: 'mp', accId: 'pacc_mp_1', accName: '微信公众号 · 每日效率与好片', board: '官方草稿箱', title: 'ChatGPT / DeepSeek 职场提效提示词宝典', status: 'success' },
      { daysAgo: 5, platform: 'weibo', accId: 'pacc_weibo_1', accName: '微博 · 网盘好物情报官', board: '#夸克网盘资源分享#', title: '奥斯卡高分治愈电影 Top 30 精选', status: 'success' },
      { daysAgo: 6, platform: 'baiduTieba', accId: 'pacc_tieba_1', accName: '百度贴吧 · 4K影视资源吧', board: '4K电影资源吧', title: '三体新编 4K 杜比视界连载 E06', status: 'success' },
      { daysAgo: 8, platform: 'xiuluo', accId: 'pacc_xiuluo_1', accName: '修罗影视资源论坛 · 主力号', board: 'fid=2', title: '独立开发者全栈实战课程合集', status: 'success' },
      { daysAgo: 10, platform: 'pindao', accId: 'pacc_pindao_1', accName: 'QQ频道 · 4K影迷放映厅Bot', board: 'channel_4k_8821', title: '2026 商用免费中英文字体精选包', status: 'success' },
    ];

    seedRows.forEach((row, idx) => {
      const ts = new Date(Date.now() - row.daysAgo * 86400_000 - idx * 1800_000).toISOString();
      ins.run(
        `prec_demo_${idx + 1}`,
        `pjob_demo_${idx + 1}`,
        idx % 3 === 0 ? 'ptask_1' : '',
        row.accId,
        row.accName,
        row.platform,
        row.board,
        row.title,
        `🔥【纯净无广告】${row.title}，已去二维码并测活有效...`,
        'https://pan.quark.cn/s/studio4k88a1',
        '8866',
        row.status === 'success' ? `https://push-demo.local/${row.platform}/post-${2000 + idx}` : '',
        'dry_run',
        row.status,
        row.err || '',
        row.status === 'success' ? 'alive' : 'unchecked',
        row.status === 'success' ? '测活通过 (HTTP 200 · 演练验证)' : '',
        row.status === 'success' ? ts : null,
        ts
      );
    });
  }

  // 10. Seed 1 bulk send campaign with traceable items
  if (countTable('push_bulk_sends') === 0) {
    const campId = 'pbulk_demo_1';
    db.prepare(`
      INSERT INTO push_bulk_sends (
        id, name, mode, interval_seconds, status, total_count, sent_count, success_count, failed_count,
        resource_ids_json, target_groups_json, template_text, created_at, finished_at
      ) VALUES (?, ?, 'dry_run', 12, 'completed', 4, 4, 4, 0, ?, ?, ?, ?, ?)
    `).run(
      campId,
      '周末爆款影视 + AI工具多群联合群发',
      JSON.stringify(['pres_1', 'pres_4']),
      JSON.stringify([
        { type: 'qq_group', id: '88661001', name: '4K 蓝光影视发烧友①群' },
        { type: 'qq_group', id: '88661002', name: 'AI 提效与工具交流②群' },
      ]),
      '📢 本周精选：{title}\n🔗 {url}  提取码：{passcode}',
      now,
      now
    );

    const insItem = db.prepare(`
      INSERT INTO push_bulk_send_items (
        id, bulk_send_id, resource_id, resource_title, share_url, target_type, target_id, target_name,
        status, message_preview, detail, sent_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'success', ?, ?, ?, ?)
    `);
    insItem.run('pbi_1', campId, 'pres_1', '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集', 'https://pan.quark.cn/s/studio4k88a1', 'qq_group', '88661001', '4K 蓝光影视发烧友①群', '📢 本周精选：沙丘2 + 星际穿越...', '演练送达成功 (间隔 12s)', now, now);
    insItem.run('pbi_2', campId, 'pres_1', '【4K蓝光】沙丘2 + 星际穿越 IMAX 重制合集', 'https://pan.quark.cn/s/studio4k88a1', 'qq_group', '88661002', 'AI 提效与工具交流②群', '📢 本周精选：沙丘2 + 星际穿越...', '演练送达成功 (间隔 12s)', now, now);
    insItem.run('pbi_3', campId, 'pres_4', '2026 全栈 AI 工具箱 + ComfyUI 商业工作流整合包', 'https://pan.quark.cn/s/catAI2026kit', 'qq_group', '88661001', '4K 蓝光影视发烧友①群', '📢 本周精选：2026 全栈 AI 工具箱...', '演练送达成功 (间隔 12s)', now, now);
    insItem.run('pbi_4', campId, 'pres_4', '2026 全栈 AI 工具箱 + ComfyUI 商业工作流整合包', 'https://pan.quark.cn/s/catAI2026kit', 'qq_group', '88661002', 'AI 提效与工具交流②群', '📢 本周精选：2026 全栈 AI 工具箱...', '演练送达成功 (间隔 12s)', now, now);
  }
}

export function maskSecret(val: string): string {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '******';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

export function getRawPushSettings(): typeof DEFAULT_PUSH_SETTINGS {
  const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'push_%'").all() as Array<{
    key: string;
    value: string;
  }>;
  const result: Record<string, unknown> = { ...DEFAULT_PUSH_SETTINGS };
  for (const r of rows) {
    const shortKey = r.key.replace(/^push_/, '');
    try {
      result[shortKey] = JSON.parse(r.value);
    } catch {
      result[shortKey] = r.value;
    }
  }
  return result as typeof DEFAULT_PUSH_SETTINGS;
}

export function getPublicPushSettings(): PushSettings {
  const raw = getRawPushSettings();
  return {
    postIntervalMinSec: Number(raw.postIntervalMinSec || 8),
    postIntervalMaxSec: Number(raw.postIntervalMaxSec || 20),
    qqGroupSendIntervalSec: Number(raw.qqGroupSendIntervalSec || 15),
    qqGroupSendPresets: Array.isArray(raw.qqGroupSendPresets)
      ? raw.qqGroupSendPresets
      : DEFAULT_PUSH_SETTINGS.qqGroupSendPresets,
    mergeTitleTemplate: String(raw.mergeTitleTemplate || DEFAULT_PUSH_SETTINGS.mergeTitleTemplate),
    externalSyncApiUrl: String(raw.externalSyncApiUrl || ''),
    hasExternalSyncApiKey: Boolean(raw.externalSyncApiKey && raw.externalSyncApiKey.trim().length > 0),
    externalSyncApiKeyMasked: maskSecret(raw.externalSyncApiKey || ''),
    defaultCdpUrl: String(raw.defaultCdpUrl || 'http://127.0.0.1:9333'),
    defaultOneBotUrl: String(raw.defaultOneBotUrl || 'http://127.0.0.1:3000'),
    defaultMode: raw.defaultMode === 'real' ? 'real' : 'dry_run',
  };
}

export function updatePushSettings(partial: Record<string, unknown>): PushSettings {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const allowedKeys = [
    'postIntervalMinSec',
    'postIntervalMaxSec',
    'qqGroupSendIntervalSec',
    'qqGroupSendPresets',
    'mergeTitleTemplate',
    'externalSyncApiUrl',
    'externalSyncApiKey',
    'defaultCdpUrl',
    'defaultOneBotUrl',
    'defaultMode',
  ];
  for (const k of allowedKeys) {
    if (partial[k] !== undefined) {
      // Do not overwrite secret with empty string unless explicitly clearing via clearExternalSyncApiKey
      if (k === 'externalSyncApiKey' && partial[k] === '' && !partial.clearExternalSyncApiKey) {
        continue;
      }
      upsert.run(`push_${k}`, JSON.stringify(partial[k]));
    }
  }
  return getPublicPushSettings();
}

export interface PushAccountRow {
  id: string;
  name: string;
  platform: PushPlatform;
  mode: 'sandbox' | 'real';
  status: 'online' | 'expired' | 'offline' | 'warning';
  status_message: string;
  nickname: string;
  target_channel: string;
  site_url: string;
  credentials_json: string;
  expires_at: string | null;
  last_checkin_at: string | null;
  checkin_streak: number;
  last_checkin_msg: string;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

const SECRET_KEYS = new Set(['cookie', 'token', 'appSecret', 'clientSecret', 'accessToken', 'password', 'apiKey']);

export function rowToPushAccount(row: PushAccountRow): PushAccount {
  let creds: Record<string, string> = {};
  try {
    creds = JSON.parse(row.credentials_json || '{}');
  } catch {
    creds = {};
  }

  const summary: Record<string, string> = {};
  let hasCreds = false;
  for (const [k, v] of Object.entries(creds)) {
    const strVal = String(v || '').trim();
    if (!strVal) continue;
    if (SECRET_KEYS.has(k)) {
      hasCreds = true;
      summary[k] = maskSecret(strVal);
    } else {
      summary[k] = strVal;
    }
  }
  // For CDP-based accounts (weibo/baiduTieba), having cdpUrl counts as configured
  if ((row.platform === 'weibo' || row.platform === 'baiduTieba') && creds.cdpUrl) {
    hasCreds = true;
  }

  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    mode: row.mode,
    status: row.status,
    statusMessage: row.status_message,
    nickname: row.nickname,
    targetChannel: row.target_channel,
    siteUrl: row.site_url,
    hasCredentials: hasCreds,
    credentialSummary: summary,
    expiresAt: row.expires_at,
    lastCheckinAt: row.last_checkin_at,
    checkinStreak: Number(row.checkin_streak || 0),
    lastCheckinMsg: row.last_checkin_msg || '',
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function renderSnippetTemplate(
  template: string,
  vars: { title: string; url?: string; passcode?: string }
): string {
  return template
    .replace(/\{title\}/g, vars.title || '')
    .replace(/\{url\}/g, vars.url || '')
    .replace(/\{passcode\}/g, vars.passcode || '无需提取码');
}

export { genId };
