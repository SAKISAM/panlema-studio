<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type {
  PushQqGroup,
  PushQqGroupLog,
  PushQqGroupPoolItem,
  PushQqGroupTask,
  PushResource,
  PushRunMode,
} from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  RefreshCw,
  Send,
  Plus,
  Layers,
  Clock,
  Users,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  ScrollText,
} from 'lucide-vue-next';

const toast = useToast();

const groups = ref<PushQqGroup[]>([]);
const groupSummary = ref({ total: 0, valid: 0 });
const onlyValid = ref(true);
const tasks = ref<PushQqGroupTask[]>([]);
const logs = ref<PushQqGroupLog[]>([]);
const resources = ref<PushResource[]>([]);

const syncing = ref(false);
const sendingTaskId = ref('');

// Create Scheduled QQ Task modal
const showCreateModal = ref(false);
const taskForm = ref({
  name: '',
  groupId: '',
  scheduleTimesText: '09:30, 13:30, 20:30',
  sendMode: 'round_robin' as 'round_robin' | 'random' | 'once',
  mode: 'dry_run' as PushRunMode,
});

// Per-Task Pool Modal
const poolTask = ref<PushQqGroupTask | null>(null);
const poolItems = ref<PushQqGroupPoolItem[]>([]);
const selectedResIds = ref<string[]>([]);

const validGroups = computed(() => groups.value.filter((g) => g.isValid));

async function loadData() {
  try {
    const [gRes, tRes, lRes, rRes] = await Promise.all([
      pushApi.getQqGroups(onlyValid.value),
      pushApi.getQqGroupTasks(),
      pushApi.getQqGroupLogs(),
      pushApi.getResources(),
    ]);
    groups.value = gRes.groups;
    groupSummary.value = gRes.summary;
    tasks.value = tRes.tasks;
    logs.value = lRes.logs;
    resources.value = rRes.resources;
    if (!taskForm.value.groupId && gRes.groups.length > 0) {
      taskForm.value.groupId = gRes.groups[0].groupId;
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleSyncGroups() {
  syncing.value = true;
  try {
    const res = await pushApi.syncQqGroups();
    if (res.ok) toast.success(res.message);
    else toast.info(res.message);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    syncing.value = false;
  }
}

async function handleCreateTask() {
  if (!taskForm.value.groupId) {
    toast.error('请先选择目标 QQ 群');
    return;
  }
  const times = taskForm.value.scheduleTimesText
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const g = groups.value.find((x) => x.groupId === taskForm.value.groupId);
  try {
    const res = await pushApi.createQqGroupTask({
      name: taskForm.value.name.trim() || `${g?.groupName || taskForm.value.groupId} 定时轮发`,
      groupId: taskForm.value.groupId,
      groupName: g?.groupName,
      accountId: g?.accountId,
      scheduleTimes: times.length > 0 ? times : ['09:30', '20:30'],
      sendMode: taskForm.value.sendMode,
      mode: taskForm.value.mode,
    });
    toast.success(res.message);
    showCreateModal.value = false;
    taskForm.value.name = '';
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleToggleTask(task: PushQqGroupTask) {
  await pushApi.updateQqGroupTask(task.id, { enabled: !task.enabled });
  toast.success(task.enabled ? '已关闭该群定时任务' : '已开启该群定时任务');
  await loadData();
}

async function handleSwitchSendMode(task: PushQqGroupTask, mode: 'round_robin' | 'random' | 'once') {
  await pushApi.updateQqGroupTask(task.id, { sendMode: mode });
  toast.success('已切换群发轮播模式');
  await loadData();
}

async function handleSendOne(task: PushQqGroupTask) {
  sendingTaskId.value = task.id;
  try {
    const res = await pushApi.sendOneQqGroupTask(task.id);
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
    await loadData();
    if (poolTask.value?.id === task.id) await openPool(task);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    sendingTaskId.value = '';
  }
}

async function handleDeleteTask(id: string) {
  await pushApi.deleteQqGroupTask(id);
  toast.success('已删除该 QQ 群定时任务');
  await loadData();
}

async function openPool(task: PushQqGroupTask) {
  poolTask.value = task;
  const res = await pushApi.getQqTaskPool(task.id);
  poolItems.value = res.items;
  selectedResIds.value = [];
}

async function handleAddPool() {
  if (!poolTask.value || selectedResIds.value.length === 0) return;
  const res = await pushApi.addQqTaskPool(poolTask.value.id, { resourceIds: selectedResIds.value });
  poolItems.value = res.items;
  selectedResIds.value = [];
  toast.success(res.message);
  await loadData();
}

async function handleRemovePoolItem(itemId: string) {
  if (!poolTask.value) return;
  await pushApi.deleteQqTaskPoolItem(poolTask.value.id, itemId);
  await openPool(poolTask.value);
  await loadData();
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-qq-groups-view">
    <PageGuideBanner
      page-key="push_qq_groups"
      purpose="QQ 群定时推送与独立资源池：同步 OneBot/NapCat 群列表、过滤有效活跃群、按群设置定时轮发时间点与独立资源池，并支持「立即发送一条」与群发日志追踪！"
      :steps="['点「同步 QQ 群列表」拉取最新群信息，可勾选「仅看有效活跃群」过滤僵尸/禁言群', '点「新建群定时任务」设置每天时间点与轮发模式，再点「群资源池」绑定该群专属资源', '随时点「立即发送一条」验证推送效果，并在下方实时查看群发日志']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">QQ 群定时推送与资源池</h1>
        <p class="text-sm text-slate-500 mt-1">已同步 {{ groupSummary.total }} 个群（其中 {{ groupSummary.valid }} 个有效活跃群），运行中定时任务 {{ tasks.filter((t) => t.enabled).length }} 个。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="sync-qq-groups-btn"
          :disabled="syncing"
          class="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
          @click="handleSyncGroups"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="syncing ? 'animate-spin' : ''" /> 同步 QQ 群列表
        </button>
        <button
          type="button"
          data-testid="create-qq-task-btn"
          class="px-4 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-blue-600/20"
          @click="showCreateModal = true"
        >
          <Plus class="w-4 h-4" /> 新建群定时任务
        </button>
      </div>
    </div>

    <!-- Synced QQ Groups Strip with Valid Filter -->
    <section class="studio-card p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
          <Users class="w-4 h-4 text-blue-600" />
          已同步 QQ 群列表
        </h2>
        <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
          <input v-model="onlyValid" type="checkbox" class="rounded text-blue-600" @change="loadData" />
          仅显示有效活跃群（自动过滤归档/无效群）
        </label>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div
          v-for="g in groups"
          :key="g.id"
          class="rounded-2xl border p-3 text-xs space-y-1"
          :class="g.isValid ? 'border-[#EAE6DF] bg-[#FAF9F6]' : 'border-rose-200 bg-rose-50/35 opacity-75'"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="font-extrabold text-slate-900 truncate">{{ g.groupName }}</span>
            <span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0" :class="g.isValid ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'">
              {{ g.isValid ? '有效群' : '无效群' }}
            </span>
          </div>
          <div class="text-[11px] text-slate-500 font-mono">群号：{{ g.groupId }}</div>
          <div class="text-[11px] text-slate-400">成员：{{ g.memberCount }}/{{ g.maxMemberCount }}</div>
        </div>
      </div>
    </section>

    <!-- Scheduled QQ Group Tasks -->
    <section class="space-y-3" data-testid="qq-group-tasks-list">
      <h2 class="font-extrabold text-base text-slate-900">按群定时轮发任务（{{ tasks.length }}）</h2>
      <div v-for="task in tasks" :key="task.id" class="studio-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div class="space-y-1.5 min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold transition"
              :class="task.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'"
              @click="handleToggleTask(task)"
            >
              {{ task.enabled ? '已开启' : '已关闭' }}
            </button>
            <h3 class="font-extrabold text-base text-slate-900">{{ task.name }}</h3>
            <span class="text-xs font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-lg">
              {{ task.groupName }} ({{ task.groupId }})
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span class="inline-flex items-center gap-1"><Clock class="w-3.5 h-3.5 text-indigo-500" /> 时间点：<strong>{{ task.scheduleTimes.join(' / ') }}</strong></span>
            <span>资源池待发：<strong>{{ task.pendingPoolCount || 0 }}</strong> 条</span>
            <span>累计已推：<strong>{{ task.sentCount }}</strong> 条</span>
            <span>上次推送：{{ formatTimeAgo(task.lastSentAt) }}</span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <select
            :value="task.sendMode"
            class="px-2.5 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold"
            @change="handleSwitchSendMode(task, ($event.target as HTMLSelectElement).value as any)"
          >
            <option value="round_robin">顺序轮发</option>
            <option value="random">随机抽发</option>
            <option value="once">发完即停</option>
          </select>
          <button
            type="button"
            :data-testid="`qq-task-pool-${task.id}`"
            class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1"
            @click="openPool(task)"
          >
            <Layers class="w-3.5 h-3.5" /> 群资源池
          </button>
          <button
            type="button"
            :data-testid="`qq-send-one-${task.id}`"
            :disabled="sendingTaskId === task.id"
            class="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1"
            @click="handleSendOne(task)"
          >
            <Send class="w-3.5 h-3.5" /> 立即发送一条
          </button>
          <button type="button" class="p-1.5 rounded-xl text-slate-400 hover:text-rose-600" @click="handleDeleteTask(task.id)">
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>

    <!-- QQ Group Send Logs -->
    <section class="studio-card p-5 space-y-3" data-testid="qq-group-logs-list">
      <h2 class="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
        <ScrollText class="w-4 h-4 text-blue-600" />
        QQ 群推送日志（最近 {{ logs.length }} 条）
      </h2>
      <div class="divide-y divide-[#F0ECE4] max-h-64 overflow-y-auto">
        <div v-for="log in logs" :key="log.id" class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <CheckCircle2 v-if="log.status === 'success'" class="w-4 h-4 text-emerald-500 shrink-0" />
            <AlertTriangle v-else class="w-4 h-4 text-rose-500 shrink-0" />
            <span class="font-bold text-blue-700 shrink-0">{{ log.groupName }}</span>
            <span class="font-bold text-slate-900 truncate">{{ log.title }}</span>
            <span class="text-slate-400 truncate hidden md:inline">· {{ log.detail }}</span>
          </div>
          <span class="text-[11px] text-slate-400 shrink-0">{{ formatTimeAgo(log.createdAt) }}</span>
        </div>
      </div>
    </section>

    <!-- Create Modal -->
    <div v-if="showCreateModal" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="showCreateModal = false">
      <div class="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div class="font-extrabold text-sm">新建 QQ 群定时推送任务</div>
          <button type="button" class="p-1 rounded-full bg-white/15" @click="showCreateModal = false"><X class="w-4 h-4" /></button>
        </div>
        <div class="p-5 space-y-3.5 text-xs">
          <div>
            <label class="block font-bold text-slate-600 mb-1">任务名称</label>
            <input v-model="taskForm.name" type="text" placeholder="如：4K影视群晚间推送" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-sm" />
          </div>
          <div>
            <label class="block font-bold text-slate-600 mb-1">选择目标 QQ 群</label>
            <select v-model="taskForm.groupId" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
              <option v-for="g in validGroups" :key="g.id" :value="g.groupId">{{ g.groupName }} ({{ g.groupId }})</option>
            </select>
          </div>
          <div>
            <label class="block font-bold text-slate-600 mb-1">每日定时推送时间点（逗号分隔）</label>
            <input v-model="taskForm.scheduleTimesText" type="text" placeholder="09:30, 13:30, 20:30" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono text-sm" />
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block font-bold text-slate-600 mb-1">轮发模式</label>
              <select v-model="taskForm.sendMode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white font-bold">
                <option value="round_robin">顺序轮发</option>
                <option value="random">随机抽发</option>
                <option value="once">单次发完</option>
              </select>
            </div>
            <div>
              <label class="block font-bold text-slate-600 mb-1">发送模式</label>
              <select v-model="taskForm.mode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white font-bold">
                <option value="dry_run">🧪 演练试跑</option>
                <option value="real">🚀 真实 OneBot</option>
              </select>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" class="px-4 py-2 rounded-xl border border-[#DFDBD2] font-bold" @click="showCreateModal = false">取消</button>
            <button type="button" class="px-5 py-2 rounded-xl bg-blue-600 text-white font-extrabold" @click="handleCreateTask">创建定时任务</button>
          </div>
        </div>
      </div>
    </div>

    <!-- QQ Task Resource Pool Modal -->
    <div v-if="poolTask" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="poolTask = null">
      <div class="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <div class="font-extrabold text-sm">独立群资源池 · {{ poolTask.name }}</div>
            <div class="text-[11px] text-slate-300">目标群：{{ poolTask.groupName }} ({{ poolTask.groupId }})</div>
          </div>
          <button type="button" class="p-1 rounded-full bg-white/15" @click="poolTask = null"><X class="w-4 h-4" /></button>
        </div>
        <div class="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          <div class="rounded-2xl bg-blue-50/50 border border-blue-200 p-3.5 space-y-2">
            <div class="text-xs font-extrabold text-blue-900">勾选分发资源绑定到本群资源池：</div>
            <div class="flex flex-wrap gap-1.5">
              <label v-for="r in resources" :key="r.id" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-blue-200 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  :checked="selectedResIds.includes(r.id)"
                  class="rounded text-blue-600"
                  @change="selectedResIds = selectedResIds.includes(r.id) ? selectedResIds.filter((x) => x !== r.id) : [...selectedResIds, r.id]"
                />
                <span class="truncate max-w-[200px] font-semibold">{{ r.customTitle || r.title }}</span>
              </label>
            </div>
            <button type="button" :disabled="selectedResIds.length === 0" class="px-4 py-1.5 rounded-xl bg-blue-600 disabled:opacity-50 text-white text-xs font-bold" @click="handleAddPool">
              + 绑定到群资源池 ({{ selectedResIds.length }})
            </button>
          </div>

          <div class="space-y-2">
            <div v-for="item in poolItems" :key="item.id" class="rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] p-3 flex items-center justify-between gap-2 text-xs">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold" :class="item.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'">
                    {{ item.status === 'pending' ? '待发' : '已推' }}
                  </span>
                  <span class="font-bold text-slate-900 truncate">{{ item.title }}</span>
                </div>
                <div class="font-mono text-[11px] text-slate-500 truncate mt-0.5">{{ item.shareUrl }}</div>
              </div>
              <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleRemovePoolItem(item.id)">
                <Trash2 class="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
