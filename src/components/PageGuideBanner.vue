<script setup lang="ts">
import { ref } from 'vue';
import { ChevronDown } from 'lucide-vue-next';

/**
 * 页面开头唯一的说明位：一句用途 + 按需展开的步骤，右侧插槽放页面级操作。
 * 页面名称只由顶栏 <h1> 展示，页面内不再重复标题和副标题。
 */
defineProps<{
  pageKey: string;
  purpose: string;
  steps: [string, string, string];
}>();

const expanded = ref(false);
</script>

<template>
  <div :data-testid="`page-guide-${pageKey}`" class="space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <p class="text-sm text-slate-600 leading-relaxed min-w-0">
        {{ purpose }}
        <button
          type="button"
          class="inline-flex items-center gap-0.5 ml-1 py-1 text-sm font-semibold text-[#1254CC] hover:underline whitespace-nowrap"
          :aria-expanded="expanded"
          :aria-controls="`page-guide-steps-${pageKey}`"
          @click="expanded = !expanded"
        >
          怎么用
          <ChevronDown class="w-3.5 h-3.5 transition-transform" :class="expanded ? 'rotate-180' : ''" />
        </button>
      </p>
      <div v-if="$slots.default" class="flex flex-wrap items-center gap-2 shrink-0">
        <slot />
      </div>
    </div>

    <ol
      v-if="expanded"
      :id="`page-guide-steps-${pageKey}`"
      class="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 border-l-2 border-[#BFDBFE] pl-4 text-sm text-slate-600"
    >
      <li v-for="(step, idx) in steps" :key="idx" class="flex gap-2 leading-relaxed">
        <span class="font-bold text-[#1254CC] tabular-nums">{{ idx + 1 }}</span>
        <span>{{ step }}</span>
      </li>
    </ol>
  </div>
</template>
