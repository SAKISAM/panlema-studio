<script setup lang="ts">
import type { TaskRecord } from '@shared/types';
import { formatTimeAgo } from '@/constants/drives';
import { X, CheckCircle2, AlertCircle, Clock } from 'lucide-vue-next';

defineProps<{
  task: TaskRecord | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();
</script>

<template>
  <div
    v-if="task"
    data-testid="task-detail-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-xl shadow-2xl border border-[#EAE6DF]">
      <div class="panlema-modal-header px-4 sm:px-6 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6]">
        <div class="min-w-0 flex-1">
          <h3 class="text-base sm:text-lg font-bold text-slate-900 truncate">{{ task.title }}</h3>
          <p class="text-xs text-slate-500 mt-0.5 truncate">执行时间：{{ formatTimeAgo(task.createdAt) }}</p>
        </div>
        <button
          type="button"
          data-testid="close-task-detail-modal-btn"
          class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
          aria-label="关闭任务详情弹窗"
          title="关闭"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
        <div class="rounded-2xl bg-blue-50/70 border border-blue-100 p-4 text-sm text-blue-950 font-medium leading-relaxed">
          {{ task.summary }}
        </div>

        <div class="space-y-3">
          <div
            v-for="(step, idx) in task.steps"
            :key="idx"
            class="flex items-start gap-3 p-3.5 rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6]"
          >
            <CheckCircle2 v-if="step.status === 'done'" class="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <AlertCircle v-else-if="step.status === 'failed'" class="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <Clock v-else class="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
            <div class="min-w-0 flex-1">
              <div class="font-bold text-sm text-slate-900">{{ step.title }}</div>
              <div class="text-xs text-slate-600 mt-0.5 leading-relaxed break-words">{{ step.detail }}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
        <button
          type="button"
          class="min-h-[42px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm"
          @click="emit('close')"
        >
          看完了，关闭
        </button>
      </div>
    </div>
  </div>
</template>
