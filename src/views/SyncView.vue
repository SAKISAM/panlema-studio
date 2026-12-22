<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { SyncFrequency, SyncTask } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import {
  RefreshCw,
  Plus,
  Play,
  Pause,
  Trash2,
  Sparkles,
  Clock,
  FolderOpen,
  CheckCircle2,
  Loader2,
  History,
  X,
} from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();

const accounts = computed(() => visibleAccounts.value);
const rawTasks = ref<SyncTask[]>([]);
const tasks = computed(() => filterDemoList(rawTasks.value));
const loading = ref(false);
const creating = ref(false);
const runningId = ref('');
const detailTask = ref<SyncTask | null>(null);

// 3-step simple creation form
const name = ref('');
const sourceUrl = ref('');
const sourcePasscode = ref('');
const targetAccountId = ref('');
const targetDirPath = ref('/自动追更目录/我的连载');
const targetDirId = ref('');
const selectedAccount = computed(
  () => accounts.value.find((a) => a.id === targetAccountId.value) || null
);
const frequency = ref<SyncFrequency>('hourly');
const onlyNewFiles = ref(true);
const autoCleanAds = ref(true);

const freqLabels: Record<SyncFrequency, string> = {
  hourly: '每小时查一次',
  twice_daily: '每天早晚各一次',
  daily: '每天查一次',
};

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === targetAccountId.value)) {
    targetAccountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadData() {
  loading.value = true;
  try {
    const [, syncRes] = await Promise.all([refreshWorkspaceMode(), api.getSyncTasks()]);
    rawTasks.value = syncRes.tasks;
    const preferred = pickPreferredAccount(accounts.value);
    if (preferred) {
      targetAccountId.value = preferred.id;
    }
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loading.value = false;
  }
}

async function handleCreate() {
  if (!requireVipAction('自动同步')) return;
  if (!sourceUrl.value.trim()) {
    toast.error('请先粘贴你要追更的源分享链接');
    return;
  }
  creating.value = true;
  try {
    const res = await api.createSyncTask({
      name: name.value.trim(),
      sourceUrl: sourceUrl.value.trim(),
      sourcePasscode: sourcePasscode.value.trim(),
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value.trim() || '/自动追更目录',
      targetDirId: targetDirId.value || undefined,
      frequency: frequency.value,
      onlyNewFiles: onlyNewFiles.value,
      autoCleanAds: autoCleanAds.value,
    });
    toast.success(res.message);
    name.value = '';
    sourceUrl.value = '';
    sourcePasscode.value = '';
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    creating.value = false;
  }
}

async function handleRunOnce(task: SyncTask) {
  if (!requireVipAction('自动同步')) return;
  runningId.value = task.id;
  try {
    const res = await api.runSyncTask(task.id);
    toast.success(res.log);
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    runningId.value = '';
  }
}

async function toggleStatus(task: SyncTask) {
  if (!requireVipAction('自动同步')) return;
  const next = task.status === 'active' ? 'paused' : 'active';
  try {
    await api.updateSyncTask(task.id, { status: next });
    toast.info(next === 'active' ? '已恢复自动追更' : '已暂停这个追更任务');
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  }
}

async function handleDelete(task: SyncTask) {
  try {
    await api.deleteSyncTask(task.id);
    toast.success('已删除这个追更任务');
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  }
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto">
    <PageGuideBanner
      page-key="sync"
      purpose="把持续更新的源分享链接定时同步到你的网盘，每次自动对比基线，只增量转存新文件并顺手清理广告！"
      :steps="['粘贴源分享链接、选接收网盘目录和检查频率', '点保存建立定时同步计划', '点「立即同步」或「基线详情」查看每次新增/跳过明细']"
    />
    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">自动同步（SyncView）</h1>
      <p class="text-sm text-slate-500 mt-1">
        连载热剧、持续更新的考研/AI 资料包，只要填好源链接，对方一更新就自动帮你增量存进自己网盘，还能顺手清掉新夹带的广告！
      </p>
    </div>

    <!-- 3-Step Create Wizard Card -->
    <section class="studio-card p-5 sm:p-6 space-y-5">
      <div class="flex items-center gap-2">
        <Sparkles class="w-5 h-5 text-blue-600" />
        <h2 class="text-base sm:text-lg font-extrabold text-slate-900">3 步新建一个自动追更计划</h2>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <!-- Step 1 -->
        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-3">
          <div class="text-xs font-extrabold text-blue-600">第 1 步 · 贴上源分享链接</div>
          <input
            v-model="sourceUrl"
            data-testid="sync-source-url-input"
            type="text"
            placeholder="粘贴夸克/百度等源分享链接..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <div class="grid grid-cols-2 gap-2">
            <input
              v-model="name"
              type="text"
              placeholder="资源名称（选填）"
              class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs focus:outline-none"
            />
            <input
              v-model="sourcePasscode"
              type="text"
              placeholder="提取码（选填）"
              class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs focus:outline-none"
            />
          </div>
        </div>

        <!-- Step 2 -->
        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-3">
          <div class="text-xs font-extrabold text-blue-600">第 2 步 · 选存到哪个网盘目录</div>
          <select
            v-model="targetAccountId"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-medium focus:outline-none"
          >
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }}）
            </option>
          </select>
          <DirectoryPicker
            v-model="targetDirPath"
            v-model:dir-id="targetDirId"
            :account="selectedAccount"
            placeholder="/自动追更目录/我的连载"
            compact
          />
        </div>

        <!-- Step 3 -->
        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-3">
          <div class="text-xs font-extrabold text-blue-600">第 3 步 · 选检查频率与智能开关</div>
          <div class="grid grid-cols-3 gap-1.5">
            <button
              v-for="freq in (['hourly', 'twice_daily', 'daily'] as SyncFrequency[])"
              :key="freq"
              type="button"
              class="py-2 px-2 rounded-xl text-xs font-bold border transition"
              :class="
                frequency === freq
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-600 border-[#DFDBD2] hover:bg-slate-50'
              "
              @click="frequency = freq"
            >
              {{ freq === 'hourly' ? '每小时' : freq === 'twice_daily' ? '每天早晚' : '每天一次' }}
            </button>
          </div>
          <div class="flex flex-col gap-1.5 text-xs font-semibold text-slate-700 pt-0.5">
            <label class="inline-flex items-center gap-2 cursor-pointer">
              <input v-model="onlyNewFiles" type="checkbox" class="rounded text-blue-600" />
              只追新更新的文件（跳过已存旧集）
            </label>
            <label class="inline-flex items-center gap-2 cursor-pointer">
              <input v-model="autoCleanAds" type="checkbox" class="rounded text-blue-600" />
              每次追更顺手清理广告文件
            </label>
          </div>
        </div>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          data-testid="create-sync-btn"
          :disabled="creating"
          class="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-blue-600/20 transition"
          @click="handleCreate"
        >
          <Plus class="w-4 h-4" />
          {{ creating ? '正在保存...' : '保存并开启自动追更' }}
        </button>
      </div>
    </section>

    <!-- Active Sync Tasks List -->
    <section class="space-y-3" data-testid="sync-tasks-list">
      <div class="flex items-center justify-between">
        <h2 class="text-lg font-extrabold text-slate-900">正在追更的资源（{{ tasks.length }}）</h2>
      </div>

      <div
        v-for="task in tasks"
        :key="task.id"
        class="studio-card p-5 space-y-3"
      >
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="space-y-1.5 min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold"
                :class="
                  task.status === 'active'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-600'
                "
              >
                <span class="w-2 h-2 rounded-full" :class="task.status === 'active' ? 'bg-emerald-500' : 'bg-slate-400'" />
                {{ task.status === 'active' ? '追更中' : '已暂停' }}
              </span>
              <span class="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-extrabold">
                已追至：{{ task.latestEpisode }}
              </span>
              <h3 class="font-extrabold text-slate-900 text-base">{{ task.name }}</h3>
            </div>

            <div class="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>存入：{{ task.targetAccountName }} {{ task.targetDirPath }}</span>
              <span class="flex items-center gap-1"><Clock class="w-3.5 h-3.5" /> {{ freqLabels[task.frequency] }}</span>
              <span>已累计同步 {{ task.syncedCount }} 个文件</span>
              <span>上次检查：{{ formatTimeAgo(task.lastRunAt) }}</span>
            </div>

            <div class="rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-3.5 py-2 text-xs text-slate-700 flex items-center gap-2">
              <CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{{ task.lastLog }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              :data-testid="`run-sync-${task.id}`"
              :disabled="runningId === task.id"
              class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-sm shadow-sm transition"
              @click="handleRunOnce(task)"
            >
              <Loader2 v-if="runningId === task.id" class="w-4 h-4 animate-spin" />
              <RefreshCw v-else class="w-4 h-4" />
              立即手动追更一次
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs transition"
              @click="detailTask = task"
            >
              <History class="w-3.5 h-3.5" />
              基线详情
            </button>

            <button
              type="button"
              class="p-2.5 rounded-xl bg-white hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 transition"
              :title="task.status === 'active' ? '暂停追更' : '恢复追更'"
              @click="toggleStatus(task)"
            >
              <Pause v-if="task.status === 'active'" class="w-4 h-4" />
              <Play v-else class="w-4 h-4" />
            </button>

            <button
              type="button"
              class="p-2.5 rounded-xl bg-white hover:bg-rose-50 border border-[#DFDBD2] text-slate-400 hover:text-rose-600 transition"
              title="删除任务"
              @click="handleDelete(task)"
            >
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- SyncDetail Modal -->
    <div v-if="detailTask" data-testid="sync-detail-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="detailTask = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">同步基线对比明细</h3>
            <p class="text-xs text-slate-300 truncate mt-0.5">{{ detailTask.name }} · 已同步 {{ detailTask.syncedCount }} 项</p>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭同步明细弹窗"
            @click="detailTask = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
          <div class="space-y-2">
            <div class="text-xs font-extrabold text-slate-700">已建立同步基线的文件列表（{{ detailTask.syncedFiles.length }}）</div>
            <div class="flex flex-wrap gap-1.5">
              <span v-for="fn in detailTask.syncedFiles" :key="fn" class="px-2.5 py-1 rounded-lg bg-[#FAF9F6] border border-[#EAE6DF] text-xs font-mono text-slate-700 break-all">{{ fn }}</span>
            </div>
          </div>
          <div v-if="detailTask.runHistory && detailTask.runHistory.length > 0" class="space-y-2">
            <div class="text-xs font-extrabold text-slate-700">历史同步比对记录</div>
            <div v-for="(h, idx) in detailTask.runHistory" :key="idx" class="rounded-xl bg-emerald-50/50 border border-emerald-200 p-3 text-xs space-y-1">
              <div class="font-bold text-emerald-900">{{ h.summary }}</div>
              <div class="text-[11px] text-slate-500">新增 {{ h.addedFiles.length }} · 跳过已存在 {{ h.skippedCount }} · 失败 {{ h.failedCount }} · 清广告 {{ h.adsCleaned }} · {{ formatTimeAgo(h.timestamp) }}</div>
            </div>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="detailTask = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
