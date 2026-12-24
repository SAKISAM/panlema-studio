<script setup lang="ts">
import { ClipboardPaste, Wand2, Share2, X, Zap } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';

defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'tryDemo'): void;
}>();
</script>

<template>
  <div
    v-if="visible"
    data-testid="onboarding-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
      <!-- Sticky Top Banner Header -->
      <div class="panlema-modal-header bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] px-4 sm:px-7 py-4 sm:py-5 text-white items-start">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2.5 min-w-0">
            <BrandMark size="md" badge class="shrink-0" />
            <h2 class="text-lg sm:text-2xl font-bold tracking-tight leading-snug truncate">欢迎使用盘了嘛</h2>
          </div>
          <p class="text-blue-100 text-xs sm:text-sm mt-1.5 leading-relaxed">
            三步把别人的网盘链接换成你自己的。
          </p>
        </div>
        <button
          type="button"
          data-testid="close-onboarding-x-btn"
          class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
          aria-label="关闭引导"
          title="关闭引导"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <!-- Scrollable 3 visual steps -->
      <div class="panlema-modal-body p-4 sm:p-7 space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-3.5 sm:p-4 flex flex-col gap-2">
            <div class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
              <ClipboardPaste class="w-5 h-5" />
            </div>
            <div class="font-bold text-slate-900 text-sm sm:text-base">1　粘贴文案</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              链接和提取码会自动识别。
            </p>
          </div>

          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-3.5 sm:p-4 flex flex-col gap-2">
            <div class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
              <Wand2 class="w-5 h-5" />
            </div>
            <div class="font-bold text-slate-900 text-sm sm:text-base">2　自动处理</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              清广告、去水印、放入你的推广。
            </p>
          </div>

          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-3.5 sm:p-4 flex flex-col gap-2">
            <div class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
              <Share2 class="w-5 h-5" />
            </div>
            <div class="font-bold text-slate-900 text-sm sm:text-base">3　复制新链接</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              发群或发帖，失效时提醒补链。
            </p>
          </div>
        </div>

        <p class="text-sm text-slate-500">已备好示例网盘，不绑定账号也能先试。</p>
      </div>

      <!-- Fixed Bottom Actions -->
      <div class="panlema-modal-footer px-4 sm:px-7 py-3.5 border-t border-[#EAE6DF] bg-[#FAF9F6] flex flex-col sm:flex-row gap-2.5">
        <button
          type="button"
          data-testid="onboarding-try-demo"
          class="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm sm:text-base shadow-lg shadow-blue-600/20 transition"
          @click="emit('tryDemo')"
        >
          <Zap class="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
          <span>用示例试一次</span>
        </button>
        <button
          type="button"
          data-testid="onboarding-close"
          class="min-h-[44px] px-5 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-semibold text-sm transition"
          @click="emit('close')"
        >
          先看看
        </button>
      </div>
    </div>
  </div>
</template>
