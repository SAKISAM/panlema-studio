import type { PushPlatform } from '@shared/types';

export interface PushPlatformMeta {
  id: PushPlatform;
  name: string;
  shortName: string;
  emoji: string;
  badgeBg: string;
  badgeText: string;
  accentHex: string;
  boardLabel: string;
  boardPlaceholder: string;
  supportsCheckin: boolean;
  deliveryMode: string;
  guideTitle: string;
  guideSteps: string[];
}

export const PUSH_PLATFORM_LIST: PushPlatformMeta[] = [
  {
    id: 'xiuluo',
    name: '修罗型论坛',
    shortName: '修罗论坛',
    emoji: '🏛️',
    badgeBg: 'bg-indigo-50 border-indigo-200',
    badgeText: 'text-indigo-700',
    accentHex: '#4F46E5',
    boardLabel: '板块 FID',
    boardPlaceholder: '例如：2（从论坛网址 ?forum-2.htm 获取）',
    supportsCheckin: true,
    deliveryMode: '原生 HTTP 测活 · 签到 · 发帖',
    guideTitle: '修罗（Xiuno BBS）论坛接入指南',
    guideSteps: [
      '填写你的修罗论坛站点首页地址（如 https://bbs.example.com）与发帖板块 FID',
      '浏览器登录站点后按 F12 → 网络 → 复制任意请求头中的 Cookie 粘贴进来',
      '支持每日自动/一键批量签到领积分，发帖前建议先点「一键测活」确认登录态有效',
    ],
  },
  {
    id: 'pindao',
    name: 'QQ 频道',
    shortName: 'QQ频道',
    emoji: '📡',
    badgeBg: 'bg-sky-50 border-sky-200',
    badgeText: 'text-sky-700',
    accentHex: '#0284C7',
    boardLabel: '子频道 Channel ID',
    boardPlaceholder: '例如：channel_4k_8821',
    supportsCheckin: false,
    deliveryMode: '官方 QQ Bot OpenAPI 图文推送',
    guideTitle: 'QQ 频道机器人接入指南',
    guideSteps: [
      '前往 QQ 开放平台（q.qq.com）创建机器人，获取 Bot AppID 与机器人 Token',
      '将机器人添加到你的 QQ 频道，并复制目标子频道的 Channel ID',
      '在平台后台将本机出口 IP 加入白名单，点击「一键测活」即可直连官方 OpenAPI',
    ],
  },
  {
    id: 'mp',
    name: '微信公众号',
    shortName: '公众号',
    emoji: '💚',
    badgeBg: 'bg-emerald-50 border-emerald-200',
    badgeText: 'text-emerald-700',
    accentHex: '#059669',
    boardLabel: '作者署名 / 目标',
    boardPlaceholder: '例如：资源精选官（写入官方草稿箱）',
    supportsCheckin: false,
    deliveryMode: '微信官方 access_token + 草稿箱 API',
    guideTitle: '微信公众号草稿箱接入指南',
    guideSteps: [
      '登录微信公众平台 → 设置与开发 → 基本配置，获取开发者 ID (AppID) 与开发者密码 (AppSecret)',
      '在「IP 白名单」中添加当前电脑出口 IP（如已上传默认封面可填写 thumb_media_id）',
      '发送时自动获取最新 access_token 并安全写入官方草稿箱 /cgi-bin/draft/add，方便人工终审群发',
    ],
  },
  {
    id: 'qq_group',
    name: 'QQ 群消息',
    shortName: 'QQ群',
    emoji: '💬',
    badgeBg: 'bg-blue-50 border-blue-200',
    badgeText: 'text-blue-700',
    accentHex: '#2563EB',
    boardLabel: '默认 QQ 群号',
    boardPlaceholder: '例如：88661001',
    supportsCheckin: false,
    deliveryMode: 'OneBot v11 / NapCat HTTP 引擎',
    guideTitle: 'OneBot v11 / NapCat QQ 群引擎接入指南',
    guideSteps: [
      '在本机启动 NapCat / Lagrange 等 OneBot v11 协议端，开启 HTTP 服务器（默认 http://127.0.0.1:3000）',
      '若配置了 Access Token 请一并填入（仅保存在本机 SQLite，绝不回传明文）',
      '支持在「💬 QQ 群定时推送」一键同步全部群列表并调用 /send_group_msg 定时轮发或批量群发',
    ],
  },
  {
    id: 'weibo',
    name: '微博',
    shortName: '微博',
    emoji: '🔥',
    badgeBg: 'bg-rose-50 border-rose-200',
    badgeText: 'text-rose-700',
    accentHex: '#E11D48',
    boardLabel: '默认超话 / 话题',
    boardPlaceholder: '例如：#夸克网盘资源分享#',
    supportsCheckin: false,
    deliveryMode: '本机 Chrome CDP 接管投递',
    guideTitle: '微博本机 Chrome CDP 接管指南',
    guideSteps: [
      '用命令启动带远程调试端口的 Chrome（如 --remote-debugging-port=9333）并登录 weibo.com',
      '填写本机 CDP 地址（默认 http://127.0.0.1:9333）与常发话题标签',
      '点击「一键测活」自动检测 CDP 在线状态；未启动 Chrome 时可随时切到「🧪 演练试跑模式」测试全流程',
    ],
  },
  {
    id: 'baiduTieba',
    name: '百度贴吧',
    shortName: '贴吧',
    emoji: '🐻',
    badgeBg: 'bg-amber-50 border-amber-200',
    badgeText: 'text-amber-800',
    accentHex: '#D97706',
    boardLabel: '目标贴吧名',
    boardPlaceholder: '例如：4K电影资源吧',
    supportsCheckin: false,
    deliveryMode: '本机 Chrome CDP 接管投递',
    guideTitle: '百度贴吧本机 Chrome CDP 接管指南',
    guideSteps: [
      '使用 --remote-debugging-port=9333 启动本机 Chrome 并登录 tieba.baidu.com',
      '填写本机 CDP 地址（默认 http://127.0.0.1:9333）以及要发帖的目标贴吧名',
      'CDP 连通后可直接接管发帖；未连 CDP 时系统会给清晰中文引导并支持演练模式零风险体验',
    ],
  },
];

export const PUSH_PLATFORM_MAP: Record<PushPlatform, PushPlatformMeta> = Object.fromEntries(
  PUSH_PLATFORM_LIST.map((p) => [p.id, p])
) as Record<PushPlatform, PushPlatformMeta>;
