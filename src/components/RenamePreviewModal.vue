<script setup lang="ts">
import type { RenamePreviewItem } from '@shared/types';
import { X, ArrowRight, Sparkles, CheckCircle2 } from 'lucide-vue-next';

const props = defineProps<{
  visible: boolean;
  items: RenamePreviewItem[];
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', items: RenamePreviewItem[]): void;
}>();

const changedItems = () => props.items.filter((i) => i.changed);
</script>

<template>
  <div
    v-if="visible"
    data-testid="rename-preview-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
      <div class="panlema-modal-header px-4 sm:px-6 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6]">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <Sparkles class="w-5 h-5" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="text-base sm:text-lg font-bold text-slate-900 truncate">去水印重命名预览</h3>
            <p class="text-xs text-slate-500 truncate">自动去掉别人夹带的公众号、加微信号、免费领等水印字样</p>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-rename-preview-modal-btn"
          class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
          aria-label="关闭重命名预览弹窗"
          title="关闭"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-6 space-y-3">
        <div
          v-if="changedItems().length === 0"
          class="text-center py-10 space-y-2"
        >
          <CheckCircle2 class="w-12 h-12 text-emerald-500 mx-auto" />
          <div class="font-bold text-slate-800">当前目录的文件名都很干净！</div>
          <p class="text-sm text-slate-500">没有检测到别人的广告水印前缀，不需要重命名。</p>
        </div>

        <div
          v-for="item in changedItems()"
          :key="item.fileId"
          class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 sm:p-4 space-y-2"
        >
          <div class="flex flex-col sm:flex-row sm:items-center gap-2 text-xs sm:text-sm">
            <span class="line-through text-rose-600/80 break-all bg-rose-50 px-2.5 py-1 rounded-lg">
              {{ item.originalName }}
            </span>
            <ArrowRight class="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
            <span class="font-bold text-emerald-800 break-all bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
              {{ item.newName }}
            </span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="rule in item.matchedRules"
              :key="rule"
              class="text-[11px] px-2 py-0.5 rounded-full bg-white border border-[#EAE6DF] text-slate-600"
            >
              ✓ {{ rule }}
            </span>
          </div>
        </div>
      </div>

      <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 sm:py-4 border-t border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-2.5">
        <span class="text-xs sm:text-sm text-slate-600">
          共将清洗 <strong class="text-slate-900">{{ changedItems().length }}</strong> 个文件名
        </span>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            class="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-semibold text-xs sm:text-sm"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            v-if="changedItems().length > 0"
            type="button"
            :disabled="loading"
            class="min-h-[42px] px-4 sm:px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm shadow-md shadow-blue-600/20"
            @click="emit('confirm', changedItems())"
          >
            {{ loading ? '正在改名...' : '确认全部清洗改名' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
