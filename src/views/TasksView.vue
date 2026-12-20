<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { TaskRecord } from '@shared/types';
import { api } from '@/api/client';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import TaskDetailModal from '@/components/TaskDetailModal.vue';
import {
  CheckCircle2,
  AlertCircle,
  Clock,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  RefreshCw,
} from 'lucide-vue-next';

const toast = useToast();
const { filterDemoList, refreshWorkspaceMode } = useWorkspaceMode();
const rawTasks = ref<TaskRecord[]>([]);
const tasks = computed(() => filterDemoList(rawTasks.value));
const selectedTask = ref<TaskRecord | null>(null);
const filterStatus = ref('all');

const taskTypeLabels: Record<string, string> = {
  transfer: '一键转链',
  ad_clean: '广告清理',
  ad_insert: '广告植入',
  rename: '批量重命名',
  link_check: '测活/补链',
  sync: '自动同步',
  cross_transfer: '跨盘搬运',
  upload: '本地上传',
  text_convert: '文本转链',
  smart_follow: '智能追更',
  smart_organize: 'AI整理',
  monitor: '数据监控',
  scrape: '影视刮削',
  create_share: '批量分享',
};

async function loadTasks() {
  try {
    const [, res] = await Promise.all([refreshWorkspaceMode(), api.getTasks(60)]);
    rawTasks.value = res.tasks;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleAction(task: TaskRecord, action: 'pause' | 'resume' | 'retry') {
  const res = await api.updateTaskStatus(task.id, action);
  toast.info(res.message);
  await loadTasks();
}

async function handleClearCompleted() {
  const res = await api.clearCompletedTasks();
  toast.success(res.message);
  await loadTasks();
}

function visibleTasks() {
  if (filterStatus.value === 'all') return tasks.value;
  return tasks.value.filter((t) => t.status === filterStatus.value);
}

onMounted(() => {
  void loadTasks();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="tasks-view">
    <PageGuideBanner
      page-key="tasks"
      purpose="统一查看所有后台批量任务队列（转存、搬运、清理、改名、追更、刮削），点击任意任务可展开每一步执行明细。"
      :steps="['按状态筛选全部/成功/部分成功/失败任务', '点击任务卡片打开 TaskDetailSheet 查看详细步骤', '支持暂停、继续、重试失败项或一键清理已完成记录']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">任务中心（Tasks）</h1>
        <p class="text-sm text-slate-500 mt-1">统一管理全站后台队列与每条子项明细，支持暂停/继续/重试/清理已完成。</p>
      </div>
      <div class="flex items-center gap-2">
        <button type="button" class="px-3.5 py-2 rounded-xl bg-white border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="loadTasks">
          <RefreshCw class="w-3.5 h-3.5" /> 刷新
        </button>
        <button type="button" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1" @click="handleClearCompleted">
          <Trash2 class="w-3.5 h-3.5" /> 清理已完成
        </button>
      </div>
    </div>

    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="st in [{ id: 'all', l: '全部' }, { id: 'success', l: '成功' }, { id: 'partial', l: '部分成功' }, { id: 'paused', l: '已暂停' }, { id: 'failed', l: '失败' }]"
        :key="st.id"
        type="button"
        class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition"
        :class="filterStatus === st.id ? 'bg-slate-900 text-white' : 'bg-white border border-[#EAE6DF] text-slate-600'"
        @click="filterStatus = st.id"
      >
        {{ st.l }}
      </button>
    </div>

    <div class="space-y-3" data-testid="tasks-panel">
      <div v-if="visibleTasks().length === 0" class="studio-card p-10 text-center text-sm text-slate-400">暂无符合条件的任务记录</div>

      <div
        v-for="task in visibleTasks()"
        :key="task.id"
        class="studio-card studio-card-hover p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div class="flex items-start gap-3 min-w-0 flex-1 cursor-pointer" @click="selectedTask = task">
          <CheckCircle2 v-if="task.status === 'success'" class="w-6 h-6 text-emerald-500 shrink-0 mt-0.5" />
          <AlertCircle v-else-if="task.status === 'failed'" class="w-6 h-6 text-rose-500 shrink-0 mt-0.5" />
          <Clock v-else class="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                {{ taskTypeLabels[task.type] || task.type }}
              </span>
              <h3 class="font-extrabold text-slate-900 text-sm sm:text-base">{{ task.title }}</h3>
            </div>
            <p class="text-xs sm:text-sm text-slate-600 mt-1 line-clamp-2">{{ task.summary }}</p>
            <div class="text-[11px] text-slate-400 mt-1">{{ formatTimeAgo(task.createdAt) }} · 共 {{ task.steps.length }} 个执行步骤</div>
          </div>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            v-if="task.status !== 'paused'"
            type="button"
            class="p-2 rounded-xl border border-[#DFDBD2] text-slate-600 hover:bg-slate-50"
            title="暂停"
            @click="handleAction(task, 'pause')"
          >
            <Pause class="w-3.5 h-3.5" />
          </button>
          <button
            v-else
            type="button"
            class="p-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700"
            title="恢复"
            @click="handleAction(task, 'resume')"
          >
            <Play class="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            class="p-2 rounded-xl border border-[#DFDBD2] text-slate-600 hover:bg-slate-50"
            title="重试"
            @click="handleAction(task, 'retry')"
          >
            <RotateCcw class="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-xl bg-blue-50 text-blue-700 font-bold text-xs"
            @click="selectedTask = task"
          >
            步骤明细
          </button>
        </div>
      </div>
    </div>

    <TaskDetailModal :task="selectedTask" @close="selectedTask = null" />
  </div>
</template>
