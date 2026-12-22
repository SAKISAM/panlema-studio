<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  RotateCw,
  ShieldAlert,
  Sparkles,
  X,
  Zap,
} from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import {
  getClientPlatformLabel,
  type AppUpdateCheckResult,
} from '@/utils/appUpdater';
import type { OtaUiState } from '@/composables/useAppUpdater';

const props = defineProps<{
  visible: boolean;
  updateInfo: AppUpdateCheckResult | null;
  otaState?: OtaUiState | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'skip'): void;
  (e: 'download'): void;
  (e: 'applyOta'): void;
  (e: 'relaunchOta'): void;
}>();

const isForce = computed(() => Boolean(props.updateInfo?.forceUpdate));
const canOta = computed(() => Boolean(props.updateInfo?.otaEligible && props.updateInfo?.ota));
const otaStage = computed(() => props.otaState?.stage || 'idle');
const isOtaBusy = computed(
  () =>
    otaStage.value === 'downloading' ||
    otaStage.value === 'verifying' ||
    otaStage.value === 'extracting' ||
    otaStage.value === 'activating'
);

const displayNotes = computed(() => {
  const list = props.updateInfo?.notes || [];
  if (list.length > 0) return list;
  return ['优化多网盘转存与日常操作体验', '修复已知问题，提升整体运行稳定性'];
});

const platformLabel = computed(() =>
  props.updateInfo ? getClientPlatformLabel(props.updateInfo.platform) : '当前设备'
);

function handleBackdropClick() {
  if (!isForce.value && !isOtaBusy.value) {
    emit('close');
  }
}
</script>

<template>
  <div
    v-if="visible && updateInfo"
    data-testid="app-update-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs"
    @click.self="handleBackdropClick"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-lg shadow-2xl border border-[#E2DAC9]">
      <!-- Sticky Header -->
      <div class="panlema-modal-header px-4 sm:px-6 py-4 sm:py-5 bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] text-white">
        <div class="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <BrandMark size="md" badge class="shrink-0" />
          <div class="min-w-0 flex-1">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F8B800]/25 border border-[#F8B800]/60 text-[#FEF3C7] text-[11px] font-extrabold mb-1 max-w-full truncate">
              <Sparkles class="w-3.5 h-3.5 text-[#F8B800] shrink-0" />
              <span class="truncate">{{ isForce ? '重要版本更新' : canOta ? '支持应用内秒级热更新' : '盘了嘛工作台 · 新版本可用' }}</span>
            </div>
            <h2 class="text-lg sm:text-xl font-extrabold tracking-tight truncate" data-testid="app-update-title">
              发现新版本 v{{ updateInfo.latestVersion }}
            </h2>
            <p v-if="updateInfo.releasedAt" class="text-[11px] text-blue-100 mt-0.5 truncate">
              发布日期：{{ updateInfo.releasedAt }}
            </p>
          </div>
        </div>
        <button
          v-if="!isForce && !isOtaBusy"
          type="button"
          data-testid="app-update-close-btn"
          class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
          aria-label="关闭更新弹窗"
          title="关闭更新弹窗"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <!-- Scrollable Body -->
      <div class="panlema-modal-body p-4 sm:p-6 space-y-4 sm:space-y-5">
        <!-- Version Comparison Capsule -->
        <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-xs font-extrabold">
              当前版本 v{{ updateInfo.currentVersion }}
            </span>
            <ArrowRight class="w-4 h-4 text-slate-400 shrink-0" />
            <span class="px-2.5 py-1 rounded-full bg-[#EEF4FF] border border-[#BFDBFE] text-[#1254CC] text-xs font-extrabold">
              最新版本 v{{ updateInfo.latestVersion }}
            </span>
          </div>
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
            已匹配：{{ platformLabel }}
          </span>
        </div>

        <!-- Force Update Notice -->
        <div
          v-if="isForce"
          data-testid="app-update-force-banner"
          class="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950 leading-relaxed"
        >
          <ShieldAlert class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>本次包含重要功能修复与稳定性升级，建议立即更新到最新版本后再继续使用。</span>
        </div>

        <!-- Release Notes -->
        <div class="space-y-2.5">
          <div class="text-xs font-extrabold text-[#1F2437]">本次更新内容</div>
          <ul class="rounded-2xl bg-[#F8FAFF] border border-[#DCE8FF] p-3.5 sm:p-4 space-y-2">
            <li
              v-for="(note, idx) in displayNotes"
              :key="idx"
              class="flex items-start gap-2 text-xs sm:text-[13px] text-[#1F2437] leading-relaxed"
            >
              <CheckCircle2 class="w-4 h-4 text-[#1769F5] shrink-0 mt-0.5" />
              <span>{{ note }}</span>
            </li>
          </ul>
        </div>

        <!-- OTA Progress Panel -->
        <div
          v-if="canOta && (isOtaBusy || otaStage === 'ready' || otaStage === 'error')"
          data-testid="app-update-ota-progress"
          class="rounded-2xl p-4 border space-y-2.5"
          :class="
            otaStage === 'error'
              ? 'bg-rose-50 border-rose-200'
              : otaStage === 'ready'
              ? 'bg-emerald-50 border-emerald-200'
              : 'bg-blue-50/80 border-blue-200'
          "
        >
          <div class="flex items-center justify-between gap-2 text-xs font-extrabold">
            <span
              class="flex items-center gap-1.5 min-w-0"
              :class="
                otaStage === 'error'
                  ? 'text-rose-800'
                  : otaStage === 'ready'
                  ? 'text-emerald-800'
                  : 'text-blue-900'
              "
            >
              <Loader2 v-if="isOtaBusy" class="w-4 h-4 animate-spin text-blue-600 shrink-0" />
              <CheckCircle2 v-else-if="otaStage === 'ready'" class="w-4 h-4 text-emerald-600 shrink-0" />
              <ShieldAlert v-else class="w-4 h-4 text-rose-600 shrink-0" />
              <span class="truncate">{{ otaState?.message || '正在处理应用内热更新...' }}</span>
            </span>
            <span v-if="otaStage !== 'error'" class="font-mono text-[11px] text-slate-600 shrink-0">
              {{ otaState?.percent ?? 0 }}%
            </span>
          </div>
          <div v-if="otaStage !== 'error'" class="h-2 rounded-full bg-white/80 overflow-hidden border border-blue-100">
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="otaStage === 'ready' ? 'bg-emerald-500' : 'bg-[#1769F5]'"
              :style="{ width: `${Math.min(100, Math.max(0, otaState?.percent ?? 0))}%` }"
            />
          </div>
        </div>
      </div>

      <!-- Fixed Action Footer -->
      <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 sm:py-4 border-t border-[#E2DAC9] bg-[#FCFBF7] space-y-2">
        <!-- OTA Ready -> Relaunch -->
        <button
          v-if="canOta && otaStage === 'ready'"
          type="button"
          data-testid="app-update-relaunch-btn"
          class="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/25 transition cursor-pointer"
          @click="emit('relaunchOta')"
        >
          <RotateCw class="w-4 h-4 shrink-0" />
          热更新已就绪，立即重启生效
        </button>

        <!-- OTA Eligible -> One-Click Hot Update -->
        <button
          v-else-if="canOta"
          type="button"
          data-testid="app-update-ota-btn"
          :disabled="isOtaBusy"
          class="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-gradient-to-r from-[#1769F5] to-indigo-600 hover:from-[#1254CC] hover:to-indigo-700 disabled:opacity-60 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-[#1769F5]/25 transition cursor-pointer"
          @click="emit('applyOta')"
        >
          <Loader2 v-if="isOtaBusy" class="w-4 h-4 animate-spin shrink-0" />
          <Zap v-else class="w-4 h-4 text-amber-300 shrink-0" />
          <span>{{
            isOtaBusy
              ? '正在下载并校验热更新...'
              : otaStage === 'error'
              ? '重试应用内热更新'
              : '一键应用内热更新（几秒生效，免重装）'
          }}</span>
        </button>

        <!-- Standard Plan A Download Button (Fallback / Non-OTA / Android / Web / Old Shell) -->
        <button
          v-if="!canOta || otaStage === 'error'"
          type="button"
          data-testid="app-update-download-btn"
          :class="
            canOta
              ? 'w-full min-h-[42px] py-2.5 px-4 rounded-xl bg-white hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer'
              : 'w-full min-h-[44px] py-3 px-4 rounded-2xl bg-[#1769F5] hover:bg-[#1254CC] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-[#1769F5]/25 transition cursor-pointer'
          "
          @click="emit('download')"
        >
          <Download class="w-4 h-4 shrink-0" />
          {{ canOta ? '前往下载完整安装包' : '立即去更新' }}
        </button>

        <div v-if="!isForce && !isOtaBusy" class="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="app-update-later-btn"
            class="min-h-[42px] py-2.5 px-3 rounded-xl bg-white hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 text-xs font-extrabold transition cursor-pointer"
            @click="emit('close')"
          >
            稍后提醒
          </button>
          <button
            type="button"
            data-testid="app-update-skip-btn"
            class="min-h-[42px] py-2.5 px-3 rounded-xl bg-white hover:bg-slate-50 border border-[#E2DAC9] text-slate-500 hover:text-slate-700 text-xs font-bold transition cursor-pointer"
            @click="emit('skip')"
          >
            跳过此版本
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
