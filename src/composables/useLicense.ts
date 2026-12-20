import { computed, ref } from 'vue';
import type { LicenseStatusResponse, VipFeatureItem } from '@shared/types';
import { api } from '@/api/client';
import { registerVipRequiredHandler } from '@/api/vipError';

const FALLBACK_VIP_FEATURES: VipFeatureItem[] = [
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

const licenseStatus = ref<LicenseStatusResponse>({
  tier: 'free',
  isVip: false,
  activatedAt: null,
  codeMasked: null,
  expiresAt: null,
  source: 'none',
  vipFeatures: FALLBACK_VIP_FEATURES,
});

const licenseLoaded = ref(false);
const showVipModal = ref(false);
const vipModalFeature = ref('');

function openVipModal(featureName = '') {
  vipModalFeature.value = featureName.trim();
  showVipModal.value = true;
}

function closeVipModal() {
  showVipModal.value = false;
  vipModalFeature.value = '';
}

// Register global 403 VIP_REQUIRED auto-popup interceptor
registerVipRequiredHandler((feature) => {
  licenseStatus.value = {
    ...licenseStatus.value,
    tier: 'free',
    isVip: false,
  };
  openVipModal(feature);
});

async function refreshLicense() {
  try {
    const res = await api.getLicenseStatus();
    licenseStatus.value = {
      ...res,
      vipFeatures: res.vipFeatures?.length ? res.vipFeatures : FALLBACK_VIP_FEATURES,
    };
  } catch {
    // Keep safe default (free)
  } finally {
    licenseLoaded.value = true;
  }
}

async function activateVip(code: string): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await api.activateLicense(code);
  if (res.ok && res.isVip) {
    licenseStatus.value = {
      tier: res.tier,
      isVip: res.isVip,
      activatedAt: res.activatedAt,
      codeMasked: res.codeMasked,
      expiresAt: res.expiresAt,
      source: res.source,
      vipFeatures: res.vipFeatures?.length ? res.vipFeatures : FALLBACK_VIP_FEATURES,
    };
    return { ok: true, message: res.message || '🎉 VIP 激活成功！全部升级版功能已解锁' };
  }
  return {
    ok: false,
    error: res.error || '激活码无效，请核对后重试，或前往盘了嘛官网 panlama.com 获取 VIP 激活码',
  };
}

async function deactivateVip(): Promise<{ ok: boolean; message?: string }> {
  const res = await api.deactivateLicense();
  licenseStatus.value = {
    tier: res.tier,
    isVip: res.isVip,
    activatedAt: res.activatedAt,
    codeMasked: res.codeMasked,
    expiresAt: res.expiresAt,
    source: res.source,
    vipFeatures: res.vipFeatures?.length ? res.vipFeatures : FALLBACK_VIP_FEATURES,
  };
  return { ok: true, message: res.message || '已恢复免费版' };
}

function requireVipAction(featureName: string): boolean {
  if (licenseStatus.value.isVip) return true;
  openVipModal(featureName);
  return false;
}

export function useLicense() {
  const isVip = computed(() => licenseStatus.value.isVip);
  const vipFeatures = computed(() =>
    licenseStatus.value.vipFeatures?.length ? licenseStatus.value.vipFeatures : FALLBACK_VIP_FEATURES
  );

  return {
    licenseStatus,
    licenseLoaded,
    isVip,
    vipFeatures,
    showVipModal,
    vipModalFeature,
    refreshLicense,
    activateVip,
    deactivateVip,
    openVipModal,
    closeVipModal,
    requireVipAction,
  };
}
