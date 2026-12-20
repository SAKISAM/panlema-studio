import { computed, ref } from 'vue';

export type PlanDisplayMode = 'local_full' | 'free_preview' | 'vip_preview';

export interface PlanModeMeta {
  id: PlanDisplayMode;
  badge: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  pillClass: string;
}

const STORAGE_KEY = 'panlema_plan_mode_v1';

const PLAN_MODES: Record<PlanDisplayMode, PlanModeMeta> = {
  local_full: {
    id: 'local_full',
    badge: '个人全功能解锁',
    shortLabel: '本地全功能',
    title: '本地开发 / 个人全功能解锁（默认）',
    subtitle: '当前处于本地自托管个人模式，全部 11 大板块、34+ 页面与浏览器插件均无限制开放体验。',
    pillClass: 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900',
  },
  free_preview: {
    id: 'free_preview',
    badge: '开源免费版视角',
    shortLabel: '免费版',
    title: '盘了嘛开源免费版（MIT Open-Core）',
    subtitle: '永久免费开源核心：盘了嘛助手浏览器插件、一键转链、夸克/百度扫码、广告清理、链接测活与手机 2 步极速发。',
    pillClass: 'bg-[#EEF4FF] hover:bg-blue-100 border-[#BFDBFE] text-[#1254CC]',
  },
  vip_preview: {
    id: 'vip_preview',
    badge: '盘了嘛 VIP 会员',
    shortLabel: 'VIP 会员',
    title: '盘了嘛 VIP 会员权益（官网账号鉴权预留）',
    subtitle: '面向高效推广者与团队：6 大平台全自动轮发、AI 智能整理与 TMDB 刮削、QQ 群定时矩阵、开放 API 与云端同步。',
    pillClass: 'panlema-vip-pill hover:brightness-95',
  },
};

const currentMode = ref<PlanDisplayMode>('local_full');

try {
  const saved = localStorage.getItem(STORAGE_KEY) as PlanDisplayMode | null;
  if (saved && saved in PLAN_MODES) {
    currentMode.value = saved;
  }
} catch {
  // ignore
}

export function usePlanMode() {
  const meta = computed(() => PLAN_MODES[currentMode.value]);

  function setMode(mode: PlanDisplayMode) {
    currentMode.value = mode;
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  }

  return {
    mode: currentMode,
    meta,
    allModes: Object.values(PLAN_MODES),
    setMode,
  };
}
