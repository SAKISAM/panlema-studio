<script setup lang="ts">
import { ref } from 'vue';
import { Lightbulb, ChevronDown, ChevronUp, EyeOff } from 'lucide-vue-next';

const props = defineProps<{
  pageKey: string;
  purpose: string;
  steps: [string, string, string];
}>();

const HIDE_ALL_KEY = 'panlema_hide_page_tips_v1';

const hiddenGlobally = ref(false);
const expanded = ref(false);

try {
  hiddenGlobally.value = localStorage.getItem(HIDE_ALL_KEY) === '1';
} catch {
  // ignore
}

function hideAllTips() {
  hiddenGlobally.value = true;
  try {
    localStorage.setItem(HIDE_ALL_KEY, '1');
  } catch {
    // ignore
  }
}

function restoreTips() {
  hiddenGlobally.value = false;
  try {
    localStorage.removeItem(HIDE_ALL_KEY);
  } catch {
    // ignore
  }
}
</script>

<template>
  <div v-if="!hiddenGlobally" :data-testid="`page-guide-${props.pageKey}`" class="rounded-2xl bg-amber-50/75 border border-amber-200/80 px-4 py-2.5 text-amber-950 transition">
    <div class="flex items-center justify-between gap-2 flex-wrap">
      <button
        type="button"
        class="flex items-center gap-2 text-left text-xs sm:text-sm font-bold text-amber-900 flex-1 min-w-0"
        @click="expanded = !expanded"
      >
        <Lightbulb class="w-4 h-4 text-amber-600 shrink-0" />
        <span class="truncate">💡 本页干嘛用：{{ purpose }}</span>
        <span class="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-700 bg-white/80 border border-amber-200 px-2 py-0.5 rounded-full shrink-0">
          3 步怎么用
          <ChevronUp v-if="expanded" class="w-3 h-3" />
          <ChevronDown v-else class="w-3 h-3" />
        </span>
      </button>

      <button
        type="button"
        class="text-[11px] font-semibold text-amber-700/80 hover:text-amber-950 inline-flex items-center gap-1 shrink-0"
        title="老手可一键隐藏全站新手提示条"
        @click="hideAllTips"
      >
        <EyeOff class="w-3.5 h-3.5" />
        不再提示
      </button>
    </div>

    <div v-if="expanded" class="mt-2.5 pt-2.5 border-t border-amber-200/70 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-amber-900">
      <div v-for="(step, idx) in steps" :key="idx" class="bg-white/80 rounded-xl px-3 py-2 border border-amber-200/60 flex items-start gap-2">
        <span class="w-5 h-5 rounded-full bg-amber-500 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">{{ idx + 1 }}</span>
        <span class="leading-relaxed">{{ step }}</span>
      </div>
    </div>
  </div>

  <div v-else class="flex justify-end">
    <button
      type="button"
      class="text-[11px] font-semibold text-slate-400 hover:text-amber-700 inline-flex items-center gap-1"
      @click="restoreTips"
    >
      <Lightbulb class="w-3 h-3" />
      显示本页新手提示
    </button>
  </div>
</template>
