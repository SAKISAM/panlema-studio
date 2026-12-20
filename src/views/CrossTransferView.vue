<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { CrossTransferJob, DriveFileItem } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatBytes, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  ArrowLeftRight,
  Folder,
  FileText,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Eye,
  X,
  CheckCircle2,
  Loader2,
} from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const rawJobs = ref<CrossTransferJob[]>([]);
const jobs = computed(() => filterDemoList(rawJobs.value));
const sourceAccountId = ref('');
const targetAccountId = ref('');
const targetDirPath = ref('/我的推广资源/跨盘搬运');
const concurrency = ref(3);

const sourceFiles = ref<DriveFileItem[]>([]);
const selectedFileIds = ref<string[]>([]);
const creating = ref(false);
const detailJob = ref<CrossTransferJob | null>(null);

function syncAccountSelections() {
  const list = accounts.value;
  if (list.length === 0) return;
  if (!list.some((a) => a.id === sourceAccountId.value)) {
    sourceAccountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
  if (!list.some((a) => a.id === targetAccountId.value) || targetAccountId.value === sourceAccountId.value) {
    const other = list.find((a) => a.id !== sourceAccountId.value);
    targetAccountId.value = other?.id || list[0].id;
  }
}

watch(accounts, syncAccountSelections);

async function loadData() {
  try {
    const [, jobRes] = await Promise.all([refreshWorkspaceMode(), api.getCrossTransferJobs()]);
    rawJobs.value = jobRes.jobs;
    syncAccountSelections();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function loadSourceFiles() {
  if (!sourceAccountId.value) return;
  try {
    const res = await api.listFiles(sourceAccountId.value, 'root', '/');
    sourceFiles.value = res.files;
    selectedFileIds.value = [];
  } catch {
    sourceFiles.value = [];
  }
}

watch(sourceAccountId, () => {
  void loadSourceFiles();
});

function toggleFile(id: string) {
  if (selectedFileIds.value.includes(id)) {
    selectedFileIds.value = selectedFileIds.value.filter((x) => x !== id);
  } else {
    selectedFileIds.value.push(id);
  }
}

async function handleCreateJob() {
  if (!requireVipAction('跨网盘搬运')) return;
  if (selectedFileIds.value.length === 0) {
    toast.error('请先勾选至少一个来源网盘的文件或文件夹');
    return;
  }
  creating.value = true;
  try {
    const res = await api.createCrossTransferJob({
      sourceAccountId: sourceAccountId.value,
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value,
      fileIds: selectedFileIds.value,
      concurrency: concurrency.value,
    });
    toast.success(res.message);
    selectedFileIds.value = [];
    await loadData();
    detailJob.value = res.job;
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    creating.value = false;
  }
}

async function handleJobAction(job: CrossTransferJob, action: 'pause' | 'resume' | 'retry') {
  if (!requireVipAction('跨网盘搬运')) return;
  try {
    const res = await api.updateCrossTransferJob(job.id, action);
    toast.info(res.message);
    await loadData();
    if (detailJob.value?.id === job.id) detailJob.value = res.job;
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  }
}

async function handleDeleteJob(id: string) {
  await api.deleteCrossTransferJob(id);
  if (detailJob.value?.id === id) detailJob.value = null;
  await loadData();
}

onMounted(async () => {
  await loadData();
  await loadSourceFiles();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="cross-transfer-view">
    <PageGuideBanner
      page-key="cross_transfer"
      purpose="将资源从一个网盘（如夸克）跨平台搬运到另一个网盘（如百度/阿里/迅雷），支持并发分片进度追踪、暂停与失败重试。"
      :steps="['选择来源网盘并勾选要搬运的文件夹或文件', '选择目标网盘、目标目录和并发分片数', '点击开始搬运并在下方任务队列查看分片明细']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">跨网盘搬运中心（CrossTransfer）</h1>
      <p class="text-sm text-slate-500 mt-1">源网盘目录 → 目标不同网盘目录，并发分片传输进度可视化、支持暂停/继续/重试与明细检查。</p>
    </div>

    <!-- Creator Panel -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">来源网盘账号</label>
          <select v-model="sourceAccountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">目标不同网盘账号</label>
          <select v-model="targetAccountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id" :disabled="acc.id === sourceAccountId">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1">目标目录</label>
          <input v-model="targetDirPath" type="text" class="w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
        </div>

        <div class="md:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1">并发分片数</label>
          <select v-model.number="concurrency" class="w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
            <option :value="2">2 并发 (稳妥)</option>
            <option :value="3">3 并发 (推荐)</option>
            <option :value="5">5 并发 (极速)</option>
          </select>
        </div>
      </div>

      <!-- Source Files Selector -->
      <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2">
        <div class="flex items-center justify-between text-xs font-bold text-slate-600">
          <span>勾选来源网盘根目录文件/文件夹（已选 {{ selectedFileIds.length }} 项）</span>
          <button
            type="button"
            class="text-blue-600 hover:underline"
            @click="selectedFileIds = sourceFiles.slice(0, 2).map((f) => f.id)"
          >
            快速勾选前 2 项
          </button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          <label
            v-for="f in sourceFiles"
            :key="f.id"
            class="flex items-center gap-2.5 rounded-xl bg-white border p-2.5 cursor-pointer transition text-xs"
            :class="selectedFileIds.includes(f.id) ? 'border-blue-500 bg-blue-50/40' : 'border-[#EAE6DF]'"
          >
            <input type="checkbox" :checked="selectedFileIds.includes(f.id)" class="rounded text-blue-600" @change="toggleFile(f.id)" />
            <Folder v-if="f.isDir" class="w-4 h-4 text-amber-600 shrink-0" />
            <FileText v-else class="w-4 h-4 text-slate-500 shrink-0" />
            <span class="truncate font-bold text-slate-800">{{ f.name }}</span>
          </label>
        </div>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          data-testid="create-cross-job-btn"
          :disabled="creating"
          class="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md shadow-blue-600/20"
          @click="handleCreateJob"
        >
          <Loader2 v-if="creating" class="w-4 h-4 animate-spin" />
          <ArrowLeftRight v-else class="w-4 h-4" />
          {{ creating ? '正在并发分片搬运...' : '启动跨网盘搬运任务' }}
        </button>
      </div>
    </section>

    <!-- Jobs Queue -->
    <section class="space-y-3">
      <h2 class="text-base font-extrabold text-slate-900">搬运任务队列（{{ jobs.length }}）</h2>

      <div v-for="job in jobs" :key="job.id" class="studio-card p-5 space-y-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="space-y-1.5 min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="px-2.5 py-0.5 rounded-full text-xs font-extrabold"
                :class="
                  job.status === 'success'
                    ? 'bg-emerald-100 text-emerald-800'
                    : job.status === 'paused'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-blue-100 text-blue-800'
                "
              >
                {{ job.status === 'success' ? '已完成' : job.status === 'paused' ? '已暂停' : '传输中' }}
              </span>
              <span class="font-extrabold text-sm text-slate-900">
                {{ job.sourceAccountName }} → {{ job.targetAccountName }}
              </span>
              <span class="text-xs text-slate-400 font-mono">{{ job.targetDirPath }}</span>
            </div>
            <p class="text-xs text-slate-600">{{ job.summary }}</p>
            <div class="flex items-center gap-3 text-xs text-slate-500">
              <span>文件：{{ job.completedFiles }}/{{ job.totalFiles }}</span>
              <span>体积：{{ formatBytes(job.transferredBytes) }} / {{ formatBytes(job.totalBytes) }}</span>
              <span>并发：{{ job.concurrency }} 线程</span>
              <span>{{ formatTimeAgo(job.updatedAt) }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              class="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs inline-flex items-center gap-1"
              @click="detailJob = job"
            >
              <Eye class="w-3.5 h-3.5" />
              分片明细
            </button>
            <button
              v-if="job.status !== 'paused'"
              type="button"
              class="p-2 rounded-xl border border-[#DFDBD2] text-slate-600 hover:bg-slate-50"
              title="暂停"
              @click="handleJobAction(job, 'pause')"
            >
              <Pause class="w-4 h-4" />
            </button>
            <button
              v-else
              type="button"
              class="p-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700"
              title="恢复"
              @click="handleJobAction(job, 'resume')"
            >
              <Play class="w-4 h-4" />
            </button>
            <button
              type="button"
              class="p-2 rounded-xl border border-[#DFDBD2] text-slate-600 hover:bg-slate-50"
              title="重试校验"
              @click="handleJobAction(job, 'retry')"
            >
              <RotateCcw class="w-4 h-4" />
            </button>
            <button
              type="button"
              class="p-2 rounded-xl border border-[#DFDBD2] text-slate-400 hover:text-rose-600"
              @click="handleDeleteJob(job.id)"
            >
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- CrossTransferDetail Modal -->
    <div v-if="detailJob" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="detailJob = null">
      <div class="bg-white rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div>
            <h3 class="font-extrabold text-base">跨盘搬运分片明细（CrossTransferDetail）</h3>
            <p class="text-xs text-slate-300">{{ detailJob.sourceAccountName }} → {{ detailJob.targetAccountName }} ({{ detailJob.targetDirPath }})</p>
          </div>
          <button type="button" class="p-1.5 rounded-full bg-white/15" @click="detailJob = null"><X class="w-5 h-5" /></button>
        </div>
        <div class="p-6 overflow-y-auto space-y-3">
          <div v-for="item in detailJob.items" :key="item.fileId" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <div class="font-bold text-sm text-slate-900 flex items-center gap-1.5 min-w-0">
                <CheckCircle2 class="w-4 h-4 text-emerald-500 shrink-0" />
                <span class="truncate">{{ item.fileName }}</span>
              </div>
              <span class="text-xs font-extrabold text-emerald-700 shrink-0">{{ item.chunksDone }}/{{ item.chunksTotal }} 分片 · {{ item.progress }}%</span>
            </div>
            <div class="h-2 rounded-full bg-slate-200 overflow-hidden">
              <div class="h-full bg-emerald-500 rounded-full" :style="{ width: `${item.progress}%` }" />
            </div>
            <div class="flex justify-between text-[11px] text-slate-500">
              <span>{{ formatBytes(item.sizeBytes) }}</span>
              <span>{{ item.message }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
