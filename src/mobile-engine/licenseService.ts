import type { LicenseStatusResponse, VipFeatureItem } from '@shared/types';
import { sha256Hex } from './cryptoUtils';
import { getMobileStore, persistMobileStore, writeMobileLog } from './storage';
import { MobileFriendlyError } from './utils';

// Identical SHA-256 hex digest as server/services/license.ts (zero plaintext activation code)
const DEFAULT_VIP_CODE_HASH = 'e19dd3c4f857d375cc8d0e1fc2566062d301ccd7e437ca9427e62b3af5807356';

export const MOBILE_VIP_FEATURES: VipFeatureItem[] = [
  {
    id: 'multi_accounts',
    title: '多网盘不限账号',
    desc: '突破免费版 1 个真实网盘限制，支持同时绑定多个夸克 / 百度等真实网盘矩阵账号',
  },
  {
    id: 'ad_add_image',
    title: '广告植入工作台 & 图片广告植入',
    desc: '独立批量多目录广告植入、上传自定义推广二维码/海报图，并在一键转链自动携带图片广告',
  },
  {
    id: 'text_convert',
    title: '文本原位转链',
    desc: '保持原推广文案与换行排版，一键批量替换文内全部网盘链接与提取码',
  },
  {
    id: 'cross_transfer',
    title: '跨网盘搬运',
    desc: '跨不同网盘账号并发分片中转搬运文件与目录，支持断点暂停与重试',
  },
  {
    id: 'batch_rename',
    title: '独立批量重命名工作台',
    desc: '5 规则组合（洗水印 / 查找替换 / 正则 / 前后缀 / 剧集号规范化）批量执行改名',
  },
  {
    id: 'share_monitor',
    title: '分享数据监控',
    desc: '定时追踪重点分享链接的浏览与转存趋势，失效时自动触发告警通知',
  },
  {
    id: 'sync_smart_follow',
    title: '自动同步与智能追更',
    desc: '源目录增量自动同步 + 4K 剧集 / 连载课程智能追更出链',
  },
  {
    id: 'materials_merge',
    title: '素材合集归并',
    desc: '多条已测活素材一键归并为高转化专题合集帖并直发多平台队列',
  },
  {
    id: 'ai_organize_api',
    title: 'AI 智能整理刮削 & 开放 API Key',
    desc: 'AI 智能分类归档、TMDB 影视海报批量刮削以及开放 OpenAPI 密钥生成管理',
  },
];

const INVALID_CODE_ERROR =
  '激活码无效，请核对后重试，或扫码添加网盘指导老师企业微信获取 VIP 激活码';

function maskCode(normalized: string): string {
  if (normalized.length >= 6) {
    return `${normalized.slice(0, 1)}******${normalized.slice(-2)}`;
  }
  if (normalized.length >= 2) {
    return `${normalized.slice(0, 1)}***`;
  }
  return '***';
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getMobileLicenseStatus(): LicenseStatusResponse {
  const lic = getMobileStore().license;
  let isVip = lic.tier === 'vip';
  if (isVip && lic.expiresAt) {
    const expMs = Date.parse(lic.expiresAt);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      isVip = false;
    }
  }
  return {
    tier: isVip ? 'vip' : 'free',
    isVip,
    activatedAt: isVip ? lic.activatedAt : null,
    codeMasked: isVip ? lic.codeMasked : null,
    expiresAt: isVip ? lic.expiresAt : null,
    source: isVip ? lic.source : 'none',
    vipFeatures: MOBILE_VIP_FEATURES,
  };
}

export function isMobileVipActivated(): boolean {
  return getMobileLicenseStatus().isVip;
}

export function assertMobileVip(featureName: string): void {
  if (!isMobileVipActivated()) {
    throw new MobileFriendlyError(
      '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
      403,
      { code: 'VIP_REQUIRED', feature: featureName }
    );
  }
}

export async function activateMobileLicense(rawCode: string): Promise<
  | { ok: true; status: LicenseStatusResponse; message: string }
  | { ok: false; error: string }
> {
  const normalized = String(rawCode || '').trim().toLowerCase();
  if (!normalized) {
    return { ok: false, error: INVALID_CODE_ERROR };
  }

  const candidateHash = await sha256Hex(normalized);
  if (!constantTimeHexEqual(candidateHash, DEFAULT_VIP_CODE_HASH)) {
    writeMobileLog('warn', 'license', 'VIP 激活码校验未通过');
    return { ok: false, error: INVALID_CODE_ERROR };
  }

  const store = getMobileStore();
  store.license = {
    tier: 'vip',
    activatedAt: new Date().toISOString(),
    codeMasked: maskCode(normalized),
    expiresAt: null,
    source: 'builtin',
  };
  persistMobileStore();
  writeMobileLog('success', 'license', '盘了嘛 VIP 激活成功（安卓本地校验）');

  return {
    ok: true,
    status: getMobileLicenseStatus(),
    message: '🎉 VIP 激活成功！全部 9 项升级版专属功能已立即解锁',
  };
}

export function deactivateMobileLicense(): LicenseStatusResponse {
  const store = getMobileStore();
  store.license = {
    tier: 'free',
    activatedAt: null,
    codeMasked: null,
    expiresAt: null,
    source: 'none',
  };
  persistMobileStore();
  writeMobileLog('info', 'license', '已取消本地 VIP 激活状态，恢复免费版');
  return getMobileLicenseStatus();
}
