<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import {
  getClientPlatformLabel,
  type AppUpdateCheckResult,
} from '@/utils/appUpdater';

const props = defineProps<{
  visible: boolean;
  updateInfo: AppUpdateCheckResult | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'skip'): void;
  (e: 'download'): void;
}>();

const isForce = computed(() => Boolean(props.updateInfo?.forceUpdate));

const displayNotes = computed(() => {
  const list = props.updateInfo?.notes || [];
  if (list.length > 0) return list;
  return ['优化多网盘转存与日常操作体验', '修复已知问题，提升整体运行稳定性'];
});

const platformLabel = computed(() =>
  props.updateInfo ? getClientPlatformLabel(props.updateInfo.platform) : '当前设备'
);

function handleBackdropClick() {
  if (!isForce.value) {
    emit('close');
  }
}
</script>

<template>
  <div
    v-if="visible && updateInfo"
    data-testid="app-update-modal"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
    @click.self="handleBackdropClick"
  >
    <div class="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-[#E2DAC9]">
      <!-- Header -->
      <div class="px-6 py-5 bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] text-white relative">
        <button
          v-if="!isForce"
          type="button"
          data-testid="app-update-close-btn"
          class="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 transition"
          aria-label="关闭更新弹窗"
          @click="emit('close')"
        >
          <X class="w-4 h-4" />
        </button>

        <div class="flex items-center gap-3 pr-8">
          <BrandMark size="md" badge />
          <div class="min-w-0">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F8B800]/25 border border-[#F8B800]/60 text-[#FEF3C7] text-[11px] font-extrabold mb-1">
              <Sparkles class="w-3.5 h-3.5 text-[#F8B800]" />
              {{ isForce ? '重要版本更新' : '盘了嘛工作台 · 新版本可用' }}
            </div>
            <h2 class="text-xl font-extrabold tracking-tight truncate" data-testid="app-update-title">
              发现新版本 v{{ updateInfo.latestVersion }}
            </h2>
            <p v-if="updateInfo.releasedAt" class="text-[11px] text-blue-100 mt-0.5">
              发布日期：{{ updateInfo.releasedAt }}
            </p>
          </div>
        </div>
      </div>

      <!-- Body -->
      <div class="p-6 space-y-5">
        <!-- Version Comparison Capsule -->
        <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-xs font-extrabold">
              当前版本 v{{ updateInfo.currentVersion }}
            </span>
            <ArrowRight class="w-4 h-4 text-slate-400 shrink-0" />
            <span class="px-3 py-1 rounded-full bg-[#EEF4FF] border border-[#BFDBFE] text-[#1254CC] text-xs font-extrabold">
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
          <span>本次包含重要功能修复与稳定性升级，建议立即前往下载安装最新版本后再继续使用。</span>
        </div>

        <!-- Release Notes -->
        <div class="space-y-2.5">
          <div class="text-xs font-extrabold text-[#1F2437]">本次更新内容</div>
          <ul class="rounded-2xl bg-[#F8FAFF] border border-[#DCE8FF] p-4 space-y-2">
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

        <!-- Action Buttons -->
        <div class="space-y-2.5 pt-1">
          <button
            type="button"
            data-testid="app-update-download-btn"
            class="w-full py-3 px-5 rounded-2xl bg-[#1769F5] hover:bg-[#1254CC] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-[#1769F5]/25 transition cursor-pointer"
            @click="emit('download')"
          >
            <Download class="w-4 h-4" />
            立即去更新
          </button>

          <div v-if="!isForce" class="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="app-update-later-btn"
              class="py-2.5 px-4 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 text-xs font-extrabold transition cursor-pointer"
              @click="emit('close')"
            >
              稍后提醒
            </button>
            <button
              type="button"
              data-testid="app-update-skip-btn"
              class="py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-[#E2DAC9] text-slate-500 hover:text-slate-700 text-xs font-bold transition cursor-pointer"
              @click="emit('skip')"
            >
              跳过此版本
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
