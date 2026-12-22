<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type {
  PushAccount,
  PushAccountPreset,
  PushAutoTask,
  PushResource,
  PushResourceCategory,
  PushRunMode,
  PushTaskPoolItem,
} from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Bot,
  Plus,
  Play,
  Pause,
  Trash2,
  Layers,
  RefreshCw,
  BookmarkPlus,
  X,
  CheckCircle2,
  XCircle,
} from 'lucide-vue-next';

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();

const tasks = ref<PushAutoTask[]>([]);
const accounts = ref<PushAccount[]>([]);
const presets = ref<PushAccountPreset[]>([]);
const categories = ref<PushResourceCategory[]>([]);
const resources = ref<PushResource[]>([]);
const selectedTaskIds = ref<string[]>([]);

// Create Task Modal
const showCreateModal = ref(false);
const newTask = ref({
  name: '',
  category: '4K电影',
  scheduleLabel: '每 2 小时按分类轮发 1 条',
  roundMode: 'round_robin' as 'round_robin' | 'random' | 'sequential',
  mode: 'dry_run' as PushRunMode,
  intervalSeconds: 12,
  accountIds: [] as string[],
  autoPopulateCategory: true,
});
const newPresetName = ref('');

// Pool Drawer Modal
const activePoolTask = ref<PushAutoTask | null>(null);
const poolItems = ref<PushTaskPoolItem[]>([]);
const selectedAddResourceIds = ref<string[]>([]);
const runningTaskId = ref('');

watch(hideDemoData, () => {
  newTask.value.accountIds = [];
  void loadData();
});

async function loadData() {
  try {
    const [, tRes, aRes, pRes, cRes, rRes] = await Promise.all([
      refreshWorkspaceMode(),
      pushApi.getAutoTasks(),
      pushApi.getAccounts(),
      pushApi.getAccountPresets(),
      pushApi.getCategories(),
      pushApi.getResources(),
    ]);
    tasks.value = hideDemoData.value
      ? tRes.tasks.filter((t) => t.mode === 'real')
      : tRes.tasks;
    accounts.value = hideDemoData.value
      ? aRes.accounts.filter((a) => a.mode === 'real')
      : aRes.accounts;
    presets.value = pRes.presets;
    categories.value = cRes.categories;
    resources.value = rRes.resources;
    if (newTask.value.accountIds.length === 0) {
      newTask.value.accountIds = accounts.value.filter((a) => a.status === 'online').slice(0, 3).map((a) => a.id);
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

function toggleTaskSelect(id: string) {
  if (selectedTaskIds.value.includes(id)) {
    selectedTaskIds.value = selectedTaskIds.value.filter((x) => x !== id);
  } else {
    selectedTaskIds.value = [...selectedTaskIds.value, id];
  }
}

function toggleNewTaskAccount(id: string) {
  if (newTask.value.accountIds.includes(id)) {
    newTask.value.accountIds = newTask.value.accountIds.filter((x) => x !== id);
  } else {
    newTask.value.accountIds = [...newTask.value.accountIds, id];
  }
}

function applyPresetToForm(preset: PushAccountPreset) {
  newTask.value.accountIds = [...preset.accountIds];
  toast.success(`已一键套用预设「${preset.name}」`);
}

async function saveCurrentAsPreset() {
  if (!newPresetName.value.trim() || newTask.value.accountIds.length === 0) {
    toast.error('请填写预设名称并先勾选至少 1 个账号');
    return;
  }
  try {
    const res = await pushApi.createAccountPreset({
      name: newPresetName.value.trim(),
      description: `包含 ${newTask.value.accountIds.length} 个平台账号`,
      accountIds: newTask.value.accountIds,
    });
    presets.value = [res.preset, ...presets.value];
    newPresetName.value = '';
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCreateTask() {
  try {
    const res = await pushApi.createAutoTask(newTask.value);
    toast.success(res.message);
    showCreateModal.value = false;
    newTask.value.name = '';
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleTogglePause(task: PushAutoTask) {
  try {
    const res = task.status === 'active' ? await pushApi.pauseAutoTask(task.id) : await pushApi.resumeAutoTask(task.id);
    toast.success(res.message);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleRunRound(task: PushAutoTask) {
  runningTaskId.value = task.id;
  try {
    const res = await pushApi.runAutoTaskRound(task.id);
    toast.success(res.message);
    await loadData();
    if (activePoolTask.value?.id === task.id) {
      await openPool(task);
    }
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    runningTaskId.value = '';
  }
}

async function handleBatchDelete() {
  if (selectedTaskIds.value.length === 0) return;
  const res = await pushApi.batchDeleteAutoTasks(selectedTaskIds.value);
  selectedTaskIds.value = [];
  toast.success(res.message);
  await loadData();
}

async function openPool(task: PushAutoTask) {
  activePoolTask.value = task;
  const res = await pushApi.getTaskPool(task.id);
  poolItems.value = res.items;
  selectedAddResourceIds.value = [];
}

async function handleAddResourcesToPool() {
  if (!activePoolTask.value || selectedAddResourceIds.value.length === 0) return;
  const res = await pushApi.addToTaskPool(activePoolTask.value.id, {
    resourceIds: selectedAddResourceIds.value,
  });
  poolItems.value = res.items;
  selectedAddResourceIds.value = [];
  toast.success(res.message);
  await loadData();
}

async function handleCancelPoolItem(item: PushTaskPoolItem) {
  if (!activePoolTask.value) return;
  const res = await pushApi.cancelTaskPoolItem(activePoolTask.value.id, item.id);
  toast.info(res.message);
  await openPool(activePoolTask.value);
  await loadData();
}

async function handleRepublishPoolItem(item: PushTaskPoolItem) {
  if (!activePoolTask.value) return;
  const res = await pushApi.republishTaskPoolItem(activePoolTask.value.id, item.id);
  toast.success(res.message);
  await openPool(activePoolTask.value);
  await loadData();
}

async function handleDeletePreset(id: string) {
  await pushApi.deleteAccountPreset(id);
  presets.value = presets.value.filter((p) => p.id !== id);
  toast.success('已删除账号快捷预设');
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-tasks-view">
    <PageGuideBanner
      page-key="push_tasks"
      purpose="自动发帖任务与轮次资源池：按分类自动排发资源，管理每个任务的专属待发资源池，并把常用勾选账号存为「账号快捷录入预设」一键套用！"
      :steps="['点右上角「新建自动发帖任务」选定分类、轮发模式和平台账号（或直接套用快捷预设）', '点任务卡片上的「任务资源池」添加/查看/取消/重新发布该任务的待发资源', '点「立即排发一轮」马上按分类轮次自动推送一条并累计轮次计数']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">自动发帖任务与轮次资源池</h1>
        <p class="text-sm text-slate-500 mt-1">完整复刻按分类轮次自动排发、任务资源池管理与账号快捷录入预设。</p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          v-if="selectedTaskIds.length > 0"
          type="button"
          data-testid="push-tasks-batch-delete-btn"
          class="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1"
          @click="handleBatchDelete"
        >
          <Trash2 class="w-3.5 h-3.5" /> 批量删除 ({{ selectedTaskIds.length }})
        </button>
        <button
          type="button"
          data-testid="push-create-task-btn"
          class="px-4 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-blue-600/20"
          @click="showCreateModal = true"
        >
          <Plus class="w-4 h-4" /> 新建自动发帖任务
        </button>
      </div>
    </div>

    <!-- Account Quick Presets Bar -->
    <section class="studio-card p-4 space-y-2.5">
      <div class="flex items-center justify-between">
        <h2 class="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
          <BookmarkPlus class="w-4 h-4 text-blue-600" />
          账号快捷录入预设（建任务 / 发帖时一键勾选整组账号）
        </h2>
        <span class="text-[11px] text-slate-400">共 {{ presets.length }} 套预设</span>
      </div>
      <div class="flex flex-wrap gap-2">
        <div
          v-for="p in presets"
          :key="p.id"
          class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs"
        >
          <span class="font-bold text-blue-900">{{ p.name }}</span>
          <span class="text-[11px] text-blue-600 font-semibold">{{ p.accountIds.length }} 账号</span>
          <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleDeletePreset(p.id)">
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>

    <!-- Tasks List -->
    <div class="space-y-3" data-testid="push-tasks-list">
      <div v-for="task in tasks" :key="task.id" class="studio-card p-5 space-y-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <input
              type="checkbox"
              :checked="selectedTaskIds.includes(task.id)"
              class="mt-1 rounded text-blue-600"
              @change="toggleTaskSelect(task.id)"
            />
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="flex items-center gap-2 flex-wrap">
                <span
                  class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold"
                  :class="task.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
                >
                  {{ task.status === 'active' ? '运行中' : '已暂停' }}
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 text-[11px] font-bold">
                  分类：{{ task.category }}
                </span>
                <span class="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                  第 {{ task.currentRound }} 轮 · {{ task.roundMode === 'round_robin' ? '按分类轮次' : task.roundMode === 'random' ? '随机抽发' : '顺序排发' }}
                </span>
                <h3 class="font-extrabold text-base text-slate-900">{{ task.name }}</h3>
              </div>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>排期：{{ task.scheduleLabel }}</span>
                <span>绑定账号：{{ task.accountIds.length }} 个</span>
                <span>资源池待发：<strong>{{ task.pendingPoolCount || 0 }}</strong> / {{ task.totalPoolCount || 0 }}</span>
                <span>累计发出：{{ task.totalPosted }} 篇</span>
                <span>上次运行：{{ formatTimeAgo(task.lastRunAt) }}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              :data-testid="`run-round-${task.id}`"
              :disabled="runningTaskId === task.id"
              class="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1"
              @click="handleRunRound(task)"
            >
              <RefreshCw class="w-3.5 h-3.5" :class="runningTaskId === task.id ? 'animate-spin' : ''" />
              立即排发一轮
            </button>
            <button
              type="button"
              :data-testid="`open-pool-${task.id}`"
              class="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1"
              @click="openPool(task)"
            >
              <Layers class="w-3.5 h-3.5" />
              资源池 ({{ task.totalPoolCount || 0 }})
            </button>
            <button
              type="button"
              class="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 text-xs font-bold inline-flex items-center gap-1"
              @click="handleTogglePause(task)"
            >
              <Pause v-if="task.status === 'active'" class="w-3.5 h-3.5" />
              <Play v-else class="w-3.5 h-3.5" />
              {{ task.status === 'active' ? '暂停' : '恢复' }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Create Task Modal (with Account Presets) -->
    <div v-if="showCreateModal" data-testid="push-create-task-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="showCreateModal = false">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="font-extrabold text-sm sm:text-base flex items-center gap-2 min-w-0 flex-1">
            <Bot class="w-5 h-5 text-amber-300 shrink-0" />
            <span class="truncate">新建自动发帖任务</span>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭新建任务弹窗"
            @click="showCreateModal = false"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">任务名称</label>
              <input v-model="newTask.name" type="text" placeholder="如：每日4K影单自动排发" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">按分类轮发</label>
              <select v-model="newTask.category" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="全部">全部分类</option>
                <option v-for="c in categories" :key="c.id" :value="c.name">{{ c.name }}</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">轮次排发模式</label>
              <select v-model="newTask.roundMode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="round_robin">按分类轮次排发（推荐）</option>
                <option value="sequential">按入池顺序依次发</option>
                <option value="random">随机抽取待发资源</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">执行模式</label>
              <select v-model="newTask.mode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="dry_run">🧪 演练试跑模式</option>
                <option value="real">🚀 真实发送模式</option>
              </select>
            </div>
          </div>

          <!-- Account Selection + Save as Quick Preset -->
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-bold text-slate-700">勾选发帖平台账号（已选 {{ newTask.accountIds.length }}）</label>
              <div class="flex flex-wrap gap-1.5">
                <button v-for="p in presets" :key="p.id" type="button" class="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-bold" @click="applyPresetToForm(p)">
                  套用：{{ p.name }}
                </button>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto">
              <label v-for="acc in accounts" :key="acc.id" class="flex items-center gap-2 p-2.5 rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] text-xs cursor-pointer">
                <input type="checkbox" :checked="newTask.accountIds.includes(acc.id)" class="rounded text-blue-600" @change="toggleNewTaskAccount(acc.id)" />
                <span class="font-bold truncate">{{ PUSH_PLATFORM_MAP[acc.platform]?.emoji }} {{ acc.name }}</span>
              </label>
            </div>
            <div class="flex gap-2 pt-1">
              <input v-model="newPresetName" type="text" placeholder="把当前勾选账号存为快捷预设名（如：夜间矩阵组）" class="flex-1 px-3 py-1.5 rounded-xl border border-[#DFDBD2] text-xs" />
              <button type="button" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold shrink-0" @click="saveCurrentAsPreset">存为快捷预设</button>
            </div>
          </div>

          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
            <input v-model="newTask.autoPopulateCategory" type="checkbox" class="rounded text-blue-600" />
            创建后自动把该分类下已有分发资源装入本任务资源池
          </label>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end gap-2">
          <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 text-xs font-bold" @click="showCreateModal = false">取消</button>
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold" @click="handleCreateTask">创建任务</button>
        </div>
      </div>
    </div>

    <!-- Task Resource Pool Drawer/Modal -->
    <div v-if="activePoolTask" data-testid="push-task-pool-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="activePoolTask = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-3xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <div class="font-extrabold text-sm sm:text-base truncate">任务发帖资源池管理 · {{ activePoolTask.name }}</div>
            <div class="text-xs text-slate-300 truncate mt-0.5">支持添加待发资源、取消排期与一键重新发布</div>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭资源池弹窗"
            @click="activePoolTask = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5 space-y-4">
          <!-- Add from Push Resources -->
          <div class="rounded-2xl bg-blue-50/50 border border-blue-200 p-4 space-y-2.5">
            <div class="text-xs font-extrabold text-blue-900">从分发资源中心快速入池：</div>
            <div class="flex flex-wrap gap-2">
              <label v-for="r in resources" :key="r.id" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-blue-200 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  :checked="selectedAddResourceIds.includes(r.id)"
                  class="rounded text-blue-600"
                  @change="selectedAddResourceIds = selectedAddResourceIds.includes(r.id) ? selectedAddResourceIds.filter((x) => x !== r.id) : [...selectedAddResourceIds, r.id]"
                />
                <span class="truncate max-w-[200px] font-semibold">{{ r.customTitle || r.title }}</span>
              </label>
            </div>
            <button type="button" :disabled="selectedAddResourceIds.length === 0" class="px-4 py-1.5 rounded-xl bg-blue-600 disabled:opacity-50 text-white text-xs font-bold" @click="handleAddResourcesToPool">
              + 加入资源池（已选 {{ selectedAddResourceIds.length }}）
            </button>
          </div>

          <!-- Current Pool Items -->
          <div class="space-y-2">
            <div v-for="item in poolItems" :key="item.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded-full font-bold"
                    :class="{
                      'bg-amber-100 text-amber-800': item.status === 'pending',
                      'bg-emerald-100 text-emerald-800': item.status === 'posted',
                      'bg-slate-200 text-slate-600': item.status === 'cancelled',
                      'bg-rose-100 text-rose-700': item.status === 'failed',
                    }"
                  >
                    {{ item.status === 'pending' ? '待排发' : item.status === 'posted' ? `第${item.roundNo}轮已发` : item.status === 'cancelled' ? '已取消' : '失败' }}
                  </span>
                  <span class="font-bold text-slate-900 truncate">{{ item.title }}</span>
                </div>
                <div class="font-mono text-[11px] text-slate-500 truncate">{{ item.shareUrl }}</div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button v-if="item.status === 'pending'" type="button" class="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold inline-flex items-center gap-1" @click="handleCancelPoolItem(item)">
                  <XCircle class="w-3.5 h-3.5" /> 取消
                </button>
                <button type="button" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1" @click="handleRepublishPoolItem(item)">
                  <CheckCircle2 class="w-3.5 h-3.5" /> 重新发布
                </button>
              </div>
            </div>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="activePoolTask = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
