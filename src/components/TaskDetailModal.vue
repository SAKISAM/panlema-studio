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
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
    @click.self="emit('close')"
  >
    <div class="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
      <div class="px-6 py-5 border-b border-[#EAE6DF] flex items-center justify-between bg-[#FAF9F6]">
        <div>
          <h3 class="text-lg font-bold text-slate-900">{{ task.title }}</h3>
          <p class="text-xs text-slate-500 mt-0.5">执行时间：{{ formatTimeAgo(task.createdAt) }}</p>
        </div>
        <button type="button" class="p-2 rounded-full hover:bg-slate-200/70 text-slate-500" @click="emit('close')">
          <X class="w-5 h-5" />
        </button>
      </div>

      <div class="p-6 space-y-4 max-h-[65vh] overflow-y-auto">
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

      <div class="px-6 py-4 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
        <button
          type="button"
          class="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm"
          @click="emit('close')"
        >
          看完了，关闭
        </button>
      </div>
    </div>
  </div>
</template>
