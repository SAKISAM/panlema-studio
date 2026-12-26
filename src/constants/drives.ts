import type { DriveType } from '@shared/types';

export interface DriveMeta {
  type: DriveType;
  name: string;
  shortName: string;
  badgeBg: string;
  badgeText: string;
  accentHex: string;
  webUrl: string;
  supportsRealFull: boolean;
  cookieSteps: [string, string, string];
}

export const DRIVE_LIST: DriveMeta[] = [
  {
    type: 'quark',
    name: '夸克网盘',
    shortName: '夸克',
    badgeBg: 'bg-indigo-50 border-indigo-200',
    badgeText: 'text-indigo-700',
    accentHex: '#4F46E5',
    webUrl: 'https://pan.quark.cn/',
    supportsRealFull: true,
    cookieSteps: [
      '用电脑浏览器打开夸克网盘网页版（pan.quark.cn）并扫码登录你的账号',
      '在网页空白处点右键选「检查」，再点上方「网络（Network）」，然后刷新一下网页',
      '随便点开一条带 quark.cn 的请求，在右侧找到「Cookie」那一长串字，完整复制粘贴到下面',
    ],
  },
  {
    type: 'baidu',
    name: '百度网盘',
    shortName: '百度',
    badgeBg: 'bg-blue-50 border-blue-200',
    badgeText: 'text-blue-700',
    accentHex: '#2563EB',
    webUrl: 'https://pan.baidu.com/',
    supportsRealFull: true,
    cookieSteps: [
      '用电脑浏览器打开百度网盘网页版（pan.baidu.com）并登录你的账号',
      '在网页空白处点右键选「检查」，切到「网络（Network）」，按一下刷新按钮',
      '点开一条 pan.baidu.com 的请求，找到包含 BDUSS 的整段「Cookie」复制粘贴到下面',
    ],
  },
  {
    type: 'alipan',
    name: '阿里云盘',
    shortName: '阿里',
    badgeBg: 'bg-violet-50 border-violet-200',
    badgeText: 'text-violet-700',
    accentHex: '#7C3AED',
    webUrl: 'https://www.alipan.com/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开阿里云盘网页版（alipan.com）并登录',
      '右键点「检查」打开开发者面板，切到「网络（Network）」后刷新页面',
      '点开任意 alipan 请求，复制请求头里的 Cookie 粘贴进来即可',
    ],
  },
  {
    type: 'xunlei',
    name: '迅雷云盘',
    shortName: '迅雷',
    badgeBg: 'bg-sky-50 border-sky-200',
    badgeText: 'text-sky-700',
    accentHex: '#0284C7',
    webUrl: 'https://pan.xunlei.com/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开迅雷云盘网页版（pan.xunlei.com）并登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头中的 Cookie 内容粘贴到下方输入框',
    ],
  },
  {
    type: 'uc',
    name: 'UC 网盘',
    shortName: 'UC',
    badgeBg: 'bg-orange-50 border-orange-200',
    badgeText: 'text-orange-700',
    accentHex: '#EA580C',
    webUrl: 'https://drive.uc.cn/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开 UC 网盘网页版（drive.uc.cn）并扫码登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制任意 drive.uc.cn 请求里的完整 Cookie 粘贴到下方',
    ],
  },
  {
    type: 'cloud189',
    name: '天翼云盘',
    shortName: '天翼',
    badgeBg: 'bg-amber-50 border-amber-200',
    badgeText: 'text-amber-700',
    accentHex: '#D97706',
    webUrl: 'https://cloud.189.cn/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开天翼云盘网页版（cloud.189.cn）并登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头中的 Cookie 粘贴到下方即可',
    ],
  },
  {
    type: 'cmcc',
    name: '移动云盘',
    shortName: '移动',
    badgeBg: 'bg-teal-50 border-teal-200',
    badgeText: 'text-teal-700',
    accentHex: '#0D9488',
    webUrl: 'https://yun.139.com/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开移动云盘网页版（yun.139.com）并登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头里的 Cookie 粘贴到下方输入框',
    ],
  },
  {
    type: 'pan115',
    name: '115 网盘',
    shortName: '115',
    badgeBg: 'bg-emerald-50 border-emerald-200',
    badgeText: 'text-emerald-700',
    accentHex: '#059669',
    webUrl: 'https://115.com/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开 115 网页版（115.com）并登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头里的 Cookie（含 UID、CID、SEID）粘贴到下方',
    ],
  },
  {
    type: 'guangya',
    name: '光鸭云盘',
    shortName: '光鸭',
    badgeBg: 'bg-yellow-50 border-yellow-200',
    badgeText: 'text-yellow-800',
    accentHex: '#CA8A04',
    webUrl: 'https://pan.guangya.com/',
    supportsRealFull: false,
    cookieSteps: [
      '用电脑浏览器打开光鸭云盘网页版并登录',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头中的 Cookie 粘贴到下方即可',
    ],
  },
  {
    type: 'other',
    name: '其他网盘',
    shortName: '其他',
    badgeBg: 'bg-slate-100 border-slate-300',
    badgeText: 'text-slate-700',
    accentHex: '#475569',
    webUrl: 'https://pan.quark.cn/',
    supportsRealFull: false,
    cookieSteps: [
      '登录对应网盘的网页端',
      '右键点「检查」→「网络（Network）」→ 刷新网页',
      '复制请求头中的 Cookie 粘贴到下方即可',
    ],
  },
];

export const CORE_DRIVE_LIST: DriveMeta[] = DRIVE_LIST.filter(
  (d) => d.type === 'quark' || d.type === 'baidu'
);

export const DRIVE_MAP: Record<DriveType, DriveMeta> = Object.fromEntries(
  DRIVE_LIST.map((d) => [d.type, d])
) as Record<DriveType, DriveMeta>;

export const SAMPLE_MESSY_TEXT = `🔥 群里刚搬运来的超全宝藏合集，手慢无，赶紧存！

1. 《沙丘2》4K蓝光原盘 + 中英双字电影合集
https://pan.quark.cn/s/demo88movie1 提取码：8866

2. 2027 考研政治英语数学全套核心资料包（里面有别人二维码记得清一下）
链接：https://pan.baidu.com/s/1DemoKaoyan2027 密码: ky27

3. 2026 爆火 AI 效率工具与提示词大全
https://pan.quark.cn/s/demoAITools2026 提取码：ai88

（注：上面有重复发一遍的夸克链接 https://pan.quark.cn/s/demo88movie1 系统会自动帮我去掉重复的！）`;

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(idx >= 3 ? 2 : 1)} ${units[idx]}`;
}

export function formatTimeAgo(iso: string | null): string {
  if (!iso) return '尚未执行';
  const date = new Date(iso);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
