<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  CrossTransferFileProgress,
  CrossTransferJob,
  CrossTransferSourceItem,
  DriveFileItem,
  QrProvider,
} from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatBytes, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import AddAccountModal from '@/components/AddAccountModal.vue';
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
  AlertCircle,
  Clock,
  Loader2,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  RefreshCw,
  KeyRound,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'open-drive-dir', payload: { accountId: string; dirPath: string }): void;
}>();

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const rawJobs = ref<CrossTransferJob[]>([]);
const jobs = computed(() => filterDemoList(rawJobs.value));
const TARGET_DIR_STORAGE_PREFIX = 'panlema_cross_target_dir:';
const sourceAccountId = ref('');
const targetAccountId = ref('');
const targetDirPath = ref('/');
const concurrency = ref(3);

// Source file explorer state (breadcrumbs + arbitrary drill-down + cross-dir selection)
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const sourceFiles = ref<DriveFileItem[]>([]);
const loadingSourceFiles = ref(false);
const sourceBrowseError = ref('');
const selectedItems = ref<CrossTransferSourceItem[]>([]);

const creating = ref(false);
const detailJob = ref<CrossTransferJob | null>(null);
const expandedFolders = ref<Record<string, boolean>>({});
const showReauthModal = ref(false);
const reauthProvider = ref<QrProvider>('baidu');
const preflightAuthNeedProvider = ref<QrProvider | null>(null);
const pendingRetryAfterReauth = ref<'create' | string | null>(null);
let pollTimer: ReturnType<typeof setInterval> | null = null;

interface GroupedDetailEntry {
  key: string;
  isDir: boolean;
  displayName: string;
  items: CrossTransferFileProgress[];
  totalFiles: number;
  doneFiles: number;
  failedFiles: number;
  chunksDone: number;
  chunksTotal: number;
  sizeBytes: number;
  progress: number;
  status: 'pending' | 'transferring' | 'done' | 'failed';
  summaryMessage: string;
}

const groupedDetailEntries = computed<GroupedDetailEntry[]>(() => {
  const job = detailJob.value;
  if (!job || !Array.isArray(job.items)) return [];

  const groupMap = new Map<string, { isDir: boolean; displayName: string; items: CrossTransferFileProgress[] }>();
  job.items.forEach((item, idx) => {
    const rel = String(item.relativePath || item.fileName || '').replace(/^\/+/, '');
    const slashIdx = rel.indexOf('/');
    if (slashIdx > 0) {
      const topFolder = rel.slice(0, slashIdx);
      const gKey = `dir:${topFolder}`;
      let g = groupMap.get(gKey);
      if (!g) {
        g = { isDir: true, displayName: topFolder, items: [] };
        groupMap.set(gKey, g);
      }
      g.items.push(item);
    } else {
      const gKey = `file:${idx}:${item.fileId}`;
      groupMap.set(gKey, { isDir: false, displayName: rel || item.fileName, items: [item] });
    }
  });

  const out: GroupedDetailEntry[] = [];
  for (const [key, g] of groupMap.entries()) {
    const totalFiles = g.items.length;
    const doneFiles = g.items.filter((i) => i.status === 'done').length;
    const failedFiles = g.items.filter((i) => i.status === 'failed').length;
    const transferringItem = g.items.find((i) => i.status === 'transferring');
    const chunksTotal = g.items.reduce((s, i) => s + Math.max(1, Number(i.chunksTotal || 1)), 0);
    const chunksDone = g.items.reduce((s, i) => s + Number(i.chunksDone || 0), 0);
    const sizeBytes = g.items.reduce((s, i) => s + Number(i.sizeBytes || 0), 0);

    let progress = 0;
    if (doneFiles === totalFiles && totalFiles > 0) {
      progress = 100;
    } else if (sizeBytes > 0) {
      const movedBytes = g.items.reduce((s, i) => {
        const sz = Number(i.sizeBytes || 0);
        if (i.status === 'done') return s + sz;
        return s + (sz * Number(i.progress || 0)) / 100;
      }, 0);
      progress = Math.min(99, Math.round((movedBytes / sizeBytes) * 100));
    } else if (totalFiles > 0) {
      progress = Math.min(
        99,
        Math.round(g.items.reduce((s, i) => s + Number(i.progress || 0), 0) / totalFiles)
      );
    }

    let status: GroupedDetailEntry['status'] = 'pending';
    if (doneFiles === totalFiles && totalFiles > 0) {
      status = 'done';
    } else if (
      transferringItem ||
      (job.status === 'running' && g.items.some((i) => i.status === 'pending'))
    ) {
      status = 'transferring';
    } else if (failedFiles > 0) {
      status = 'failed';
    }

    let summaryMessage = '';
    if (!g.isDir) {
      summaryMessage = g.items[0]?.message || '';
    } else if (status === 'done') {
      summaryMessage = `文件夹内全部 ${totalFiles} 个文件已流式搬运完成`;
    } else if (transferringItem) {
      const subName =
        String(transferringItem.relativePath || '').slice(g.displayName.length + 1) ||
        transferringItem.fileName;
      summaryMessage = `正在传输 (${doneFiles + 1}/${totalFiles})：${subName} · ${transferringItem.message}`;
    } else if (failedFiles > 0) {
      const firstErr = g.items.find((i) => i.status === 'failed')?.message || '部分子文件传输失败';
      summaryMessage = firstErr;
    } else {
      summaryMessage = `等待流式搬运（共 ${totalFiles} 个文件）`;
    }

    out.push({
      key,
      isDir: g.isDir,
      displayName: g.displayName,
      items: g.items,
      totalFiles,
      doneFiles,
      failedFiles,
      chunksDone,
      chunksTotal,
      sizeBytes,
      progress,
      status,
      summaryMessage,
    });
  }
  return out;
});

const detailJobAuthExpiredProvider = computed<QrProvider | null>(() => {
  const job = detailJob.value;
  if (!job || (job.status !== 'failed' && job.status !== 'partial')) return null;
  const errTexts = [job.summary, ...job.items.filter((i) => i.status === 'failed').map((i) => i.message)].join(' ');
  if (/百度.*(?:登录态|BDUSS|STOKEN|重新授权|过期)/i.test(errTexts)) return 'baidu';
  if (/夸克.*(?:登录|过期|重新授权)/i.test(errTexts)) return 'quark';
  return null;
});

function toggleFolderExpand(key: string) {
  expandedFolders.value[key] = !expandedFolders.value[key];
}

function openQuickReauth(provider: QrProvider, retryTarget: 'create' | string) {
  reauthProvider.value = provider;
  pendingRetryAfterReauth.value = retryTarget;
  showReauthModal.value = true;
}

async function handleReauthCreated() {
  showReauthModal.value = false;
  preflightAuthNeedProvider.value = null;
  await loadData();
  const target = pendingRetryAfterReauth.value;
  pendingRetryAfterReauth.value = null;
  if (target === 'create' && selectedItems.value.length > 0) {
    await handleCreateJob();
  } else if (target && target !== 'create') {
    const job = rawJobs.value.find((j) => j.id === target) || detailJob.value;
    if (job) {
      await handleJobAction(job, 'retry');
    }
  }
}

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const sourceAccount = computed(() => accounts.value.find((a) => a.id === sourceAccountId.value) || null);
const targetAccount = computed(() => accounts.value.find((a) => a.id === targetAccountId.value) || null);
const selectedIdSet = computed(() => new Set(selectedItems.value.map((i) => i.id)));

function readSavedTargetDir(accountId: string, isSandbox: boolean): string {
  const fallback = isSandbox ? '/我的推广资源/跨盘搬运' : '/';
  if (!accountId || typeof window === 'undefined') return fallback;
  try {
    const saved = window.localStorage.getItem(`${TARGET_DIR_STORAGE_PREFIX}${accountId}`);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function persistTargetDir(accountId: string, dirPath: string) {
  if (!accountId || typeof window === 'undefined') return;
  const cleaned = dirPath.trim();
  if (!cleaned) return;
  try {
    window.localStorage.setItem(`${TARGET_DIR_STORAGE_PREFIX}${accountId}`, cleaned);
  } catch {
    // ignore storage errors
  }
}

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

watch(
  targetAccount,
  (acc) => {
    if (!acc) return;
    targetDirPath.value = readSavedTargetDir(acc.id, acc.mode === 'sandbox');
  },
  { immediate: true }
);

watch(targetDirPath, (val) => {
  if (targetAccount.value) {
    persistTargetDir(targetAccount.value.id, val);
  }
});

function ensurePollingIfRunning() {
  const hasRunning =
    rawJobs.value.some((j) => j.status === 'running') || detailJob.value?.status === 'running';
  if (hasRunning && !pollTimer) {
    pollTimer = setInterval(async () => {
      try {
        const jobRes = await api.getCrossTransferJobs();
        rawJobs.value = jobRes.jobs;
        if (detailJob.value) {
          const updated = jobRes.jobs.find((j) => j.id === detailJob.value!.id);
          if (updated) detailJob.value = updated;
        }
        const stillRunning =
          jobRes.jobs.some((j) => j.status === 'running') || detailJob.value?.status === 'running';
        if (!stillRunning && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      } catch {
        // ignore transient poll error
      }
    }, 900);
  } else if (!hasRunning && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function loadData() {
  try {
    const [, jobRes] = await Promise.all([refreshWorkspaceMode(), api.getCrossTransferJobs()]);
    rawJobs.value = jobRes.jobs;
    if (detailJob.value) {
      const updated = jobRes.jobs.find((j) => j.id === detailJob.value!.id);
      if (updated) detailJob.value = updated;
    }
    syncAccountSelections();
    ensurePollingIfRunning();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function loadSourceFiles(parentId = currentCrumb.value.id, dirPath = currentCrumb.value.path) {
  if (!sourceAccountId.value) return;
  loadingSourceFiles.value = true;
  sourceBrowseError.value = '';
  try {
    const res = await api.listFiles(sourceAccountId.value, parentId, dirPath);
    sourceFiles.value = res.files;
  } catch (err: any) {
    sourceFiles.value = [];
    sourceBrowseError.value = err?.message || '读取来源网盘目录失败，请确认账号在线状态';
  } finally {
    loadingSourceFiles.value = false;
  }
}

async function enterFolder(file: DriveFileItem) {
  if (!file.isDir) return;
  breadcrumbs.value.push({ id: file.id, name: file.name, path: file.path });
  await loadSourceFiles(file.id, file.path);
}

async function jumpToCrumb(index: number) {
  breadcrumbs.value = breadcrumbs.value.slice(0, index + 1);
  const target = breadcrumbs.value[index];
  await loadSourceFiles(target.id, target.path);
}

async function goUpFolder() {
  if (breadcrumbs.value.length <= 1) return;
  await jumpToCrumb(breadcrumbs.value.length - 2);
}

// Reset breadcrumbs & selected manifest whenever source account changes
watch(sourceAccountId, () => {
  breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
  selectedItems.value = [];
  sourceBrowseError.value = '';
  void loadSourceFiles('root', '/');
});

function toggleFile(file: DriveFileItem) {
  if (selectedIdSet.value.has(file.id)) {
    selectedItems.value = selectedItems.value.filter((x) => x.id !== file.id);
  } else {
    selectedItems.value = [
      ...selectedItems.value,
      {
        id: file.id,
        name: file.name,
        path: file.path,
        isDir: file.isDir,
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
      },
    ];
  }
}

function removeSelectedItem(id: string) {
  selectedItems.value = selectedItems.value.filter((x) => x.id !== id);
}

function clearSelectedItems() {
  selectedItems.value = [];
}

function selectQuickFirstTwo() {
  const next = [...selectedItems.value];
  const existing = new Set(next.map((i) => i.id));
  for (const f of sourceFiles.value.slice(0, 2)) {
    if (!existing.has(f.id)) {
      next.push({
        id: f.id,
        name: f.name,
        path: f.path,
        isDir: f.isDir,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType,
      });
      existing.add(f.id);
    }
  }
  selectedItems.value = next;
}

async function handleCreateJob() {
  if (creating.value) return;
  if (!requireVipAction('跨网盘搬运')) return;
  if (selectedItems.value.length === 0) {
    toast.error('请先勾选至少一个来源网盘的文件或文件夹');
    return;
  }
  creating.value = true;
  try {
    const res = await api.createCrossTransferJob({
      sourceAccountId: sourceAccountId.value,
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value,
      fileIds: selectedItems.value.map((i) => i.id),
      sourceItems: selectedItems.value,
      concurrency: concurrency.value,
    });
    if (res.job.status === 'failed') {
      toast.error(res.message);
    } else if (res.job.status === 'partial') {
      toast.warning(res.message);
    } else if (res.job.status === 'running') {
      toast.info(res.message);
    } else {
      toast.success(res.message);
    }
    selectedItems.value = [];
    preflightAuthNeedProvider.value = null;
    expandedFolders.value = {};
    detailJob.value = res.job;
    await loadData();
    const latest = rawJobs.value.find((j) => j.id === res.job.id);
    if (latest) {
      detailJob.value = latest;
    }
    ensurePollingIfRunning();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      const msg = String(err?.message || '');
      if (/百度.*(?:登录态|BDUSS|STOKEN|重新授权|过期)/i.test(msg)) {
        preflightAuthNeedProvider.value = 'baidu';
      } else if (/夸克.*(?:登录|过期|重新授权)/i.test(msg)) {
        preflightAuthNeedProvider.value = 'quark';
      }
      toast.error(msg);
    }
  } finally {
    creating.value = false;
  }
}

async function handleJobAction(job: CrossTransferJob, action: 'pause' | 'resume' | 'retry') {
  if (!requireVipAction('跨网盘搬运')) return;
  try {
    const res = await api.updateCrossTransferJob(job.id, action);
    if (res.job.status === 'failed') toast.error(res.message);
    else if (res.job.status === 'partial') toast.warning(res.message);
    else toast.info(res.message);
    if (detailJob.value?.id === job.id) {
      detailJob.value = res.job;
    }
    await loadData();
    if (detailJob.value?.id === job.id) {
      const latest = rawJobs.value.find((j) => j.id === job.id);
      if (latest) detailJob.value = latest;
    }
    ensurePollingIfRunning();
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

function handleOpenJobTargetDir(job: CrossTransferJob) {
  const payload = { accountId: job.targetAccountId, dirPath: job.targetDirPath };
  detailJob.value = null;
  emit('open-drive-dir', payload);
}

function statusBadgeClass(status: CrossTransferJob['status']): string {
  switch (status) {
    case 'success':
      return 'bg-emerald-100 text-emerald-800';
    case 'partial':
      return 'bg-amber-100 text-amber-800';
    case 'failed':
      return 'bg-rose-100 text-rose-800';
    case 'paused':
      return 'bg-amber-100 text-amber-800';
    default:
      return 'bg-blue-100 text-blue-800';
  }
}

function statusBadgeText(status: CrossTransferJob['status']): string {
  switch (status) {
    case 'success':
      return '已完成';
    case 'partial':
      return '部分完成';
    case 'failed':
      return '失败';
    case 'paused':
      return '已暂停';
    default:
      return '传输中';
  }
}

onMounted(async () => {
  await loadData();
  await loadSourceFiles('root', '/');
});

onUnmounted(() => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="cross-transfer-view">
    <PageGuideBanner
      page-key="cross_transfer"
      purpose="将资源从一个网盘（如夸克）跨平台搬运到另一个网盘（如 UC / 百度），支持任意层级下钻选文件、可视化选目标目录、递归子目录流式搬运与逐项失败明细追踪。"
      :steps="['选择来源网盘，点击文件夹进入任意子目录并勾选要搬运的文件或目录', '选择目标网盘并用目录选择器选定或新建目标文件夹', '启动跨盘搬运并在下方任务队列实时追踪进度、暂停或重试失败项']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">跨网盘搬运中心（CrossTransfer）</h1>
      <p class="text-sm text-slate-500 mt-1">源网盘任意子目录 → 目标不同网盘目录，本机流式分片中转、递归子目录保留层级、支持暂停/恢复/重试与逐项明细。</p>
    </div>

    <!-- Creator Panel -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-start">
        <div class="md:col-span-3">
          <label class="block text-xs font-bold text-slate-600 mb-1">来源网盘账号</label>
          <select
            v-model="sourceAccountId"
            data-testid="cross-source-account-select"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold"
          >
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-3">
          <label class="block text-xs font-bold text-slate-600 mb-1">目标不同网盘账号</label>
          <select
            v-model="targetAccountId"
            data-testid="cross-target-account-select"
            class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold"
          >
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id" :disabled="acc.id === sourceAccountId">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">目标目录（默认根目录 /，支持浏览下钻与新建）</label>
          <DirectoryPicker
            v-model="targetDirPath"
            :account="targetAccount"
            placeholder="/"
            compact
          />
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

      <!-- Source Files Selector (with breadcrumbs, drill-down, decoupled checkbox) -->
      <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 sm:p-4 space-y-3" data-testid="cross-source-explorer">
        <!-- Explorer Header + Breadcrumbs -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="cross-source-breadcrumbs">
            <button
              type="button"
              data-testid="cross-source-up-btn"
              :disabled="breadcrumbs.length <= 1 || loadingSourceFiles"
              class="px-2.5 py-1 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-bold"
              @click="goUpFolder"
            >
              <ArrowLeft class="w-3.5 h-3.5" />
              上一级
            </button>
            <template v-for="(crumb, idx) in breadcrumbs" :key="`${crumb.id}-${idx}`">
              <ChevronRight v-if="idx > 0" class="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                class="px-2 py-1 rounded-lg font-bold transition"
                :class="
                  idx === breadcrumbs.length - 1
                    ? 'bg-blue-100 text-blue-800'
                    : 'text-slate-600 hover:bg-white'
                "
                @click="jumpToCrumb(idx)"
              >
                {{ crumb.name }}
              </button>
            </template>
          </div>

          <div class="flex items-center gap-2 text-xs">
            <span class="font-bold text-slate-600">
              当前路径：<span class="font-mono text-slate-800">{{ currentCrumb.path }}</span>
            </span>
            <button
              type="button"
              class="p-1.5 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50"
              title="刷新当前目录"
              @click="loadSourceFiles()"
            >
              <RefreshCw class="w-3.5 h-3.5" :class="loadingSourceFiles ? 'animate-spin' : ''" />
            </button>
            <button
              type="button"
              class="text-blue-600 hover:underline font-bold"
              @click="selectQuickFirstTwo"
            >
              快速勾选前 2 项
            </button>
          </div>
        </div>

        <!-- Loading / Error / Empty / File Grid -->
        <div
          v-if="loadingSourceFiles"
          class="py-10 flex items-center justify-center gap-2 text-xs text-slate-500"
          data-testid="cross-source-loading"
        >
          <Loader2 class="w-5 h-5 animate-spin text-blue-600" />
          正在读取「{{ sourceAccount?.name }}」目录 {{ currentCrumb.path }} ...
        </div>

        <div
          v-else-if="sourceBrowseError"
          class="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-start gap-2"
        >
          <AlertCircle class="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <div>
            <p class="font-bold">无法读取当前目录</p>
            <p class="mt-0.5">{{ sourceBrowseError }}</p>
          </div>
        </div>

        <div v-else-if="sourceFiles.length === 0" class="py-8 text-center text-xs text-slate-400">
          当前目录（{{ currentCrumb.path }}）暂无文件或子文件夹
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          <div
            v-for="f in sourceFiles"
            :key="f.id"
            class="flex items-center gap-2 rounded-xl bg-white border p-2.5 transition text-xs"
            :class="selectedIdSet.has(f.id) ? 'border-blue-500 bg-blue-50/40' : 'border-[#EAE6DF] hover:border-slate-300'"
            :data-testid="`cross-source-item-${f.id}`"
          >
            <!-- Checkbox ONLY toggles selection -->
            <input
              type="checkbox"
              :checked="selectedIdSet.has(f.id)"
              :aria-label="`勾选 ${f.name}`"
              class="w-4 h-4 rounded text-blue-600 shrink-0 cursor-pointer"
              @change="toggleFile(f)"
            />

            <!-- Folder name/icon drills down; file name toggles selection -->
            <button
              v-if="f.isDir"
              type="button"
              class="flex items-center gap-2 min-w-0 flex-1 text-left group"
              :title="`点击进入文件夹：${f.name}`"
              @click="enterFolder(f)"
            >
              <Folder class="w-4 h-4 text-amber-500 shrink-0" />
              <span class="truncate font-bold text-slate-800 group-hover:text-blue-700">{{ f.name }}</span>
            </button>
            <button
              v-else
              type="button"
              class="flex items-center gap-2 min-w-0 flex-1 text-left"
              @click="toggleFile(f)"
            >
              <FileText class="w-4 h-4 text-slate-400 shrink-0" />
              <div class="min-w-0 flex-1">
                <div class="truncate font-bold text-slate-800">{{ f.name }}</div>
                <div class="text-[10px] text-slate-400">{{ formatBytes(f.sizeBytes) }}</div>
              </div>
            </button>

            <!-- Explicit Enter button for folders -->
            <button
              v-if="f.isDir"
              type="button"
              :data-testid="`cross-enter-folder-${f.id}`"
              class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 font-bold text-[11px] inline-flex items-center gap-0.5 shrink-0 transition"
              @click="enterFolder(f)"
            >
              进入
              <ChevronRight class="w-3 h-3" />
            </button>
          </div>
        </div>

        <!-- Cross-Directory Selected Manifest -->
        <div
          class="pt-2.5 border-t border-[#EAE6DF] space-y-2"
          data-testid="cross-selected-manifest"
        >
          <div class="flex items-center justify-between text-xs">
            <span class="font-extrabold text-slate-700">
              跨目录已选清单（已选 <span class="text-blue-700">{{ selectedItems.length }}</span> 项）
            </span>
            <button
              v-if="selectedItems.length > 0"
              type="button"
              data-testid="cross-clear-selected-btn"
              class="text-rose-600 hover:underline font-bold"
              @click="clearSelectedItems"
            >
              清空已选
            </button>
          </div>

          <div v-if="selectedItems.length === 0" class="text-[11px] text-slate-400">
            勾选左侧复选框加入待搬运清单，点击文件夹名称或「进入」可钻入任意子目录继续跨目录多选。
          </div>

          <div v-else class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
            <span
              v-for="item in selectedItems"
              :key="item.id"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-blue-200 text-xs text-slate-800 shadow-2xs"
            >
              <Folder v-if="item.isDir" class="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <FileText v-else class="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <span class="font-bold max-w-[140px] truncate">{{ item.name }}</span>
              <span class="text-[10px] text-slate-400 font-mono max-w-[160px] truncate">{{ item.path }}</span>
              <button
                type="button"
                class="p-0.5 rounded-full hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                :aria-label="`移除 ${item.name}`"
                @click="removeSelectedItem(item.id)"
              >
                <X class="w-3 h-3" />
              </button>
            </span>
          </div>
        </div>
      </div>

      <div
        v-if="preflightAuthNeedProvider"
        class="rounded-2xl bg-amber-50 border border-amber-300 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950"
      >
        <span>
          检测到「{{ preflightAuthNeedProvider === 'baidu' ? '百度网盘' : '夸克网盘' }}」写入登录态已过期，点右侧按钮一键刷新授权后将自动继续搬运，无需重新勾选文件。
        </span>
        <button
          type="button"
          class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 inline-flex items-center justify-center gap-1.5"
          @click="openQuickReauth(preflightAuthNeedProvider, 'create')"
        >
          <KeyRound class="w-3.5 h-3.5" />
          一键刷新{{ preflightAuthNeedProvider === 'baidu' ? '百度' : '夸克' }}授权并继续搬运
        </button>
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
          {{ creating ? '正在初始化跨盘搬运...' : `启动跨网盘搬运任务${selectedItems.length > 0 ? `（${selectedItems.length} 项）` : ''}` }}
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
                class="px-2.5 py-0.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1"
                :class="statusBadgeClass(job.status)"
              >
                <Loader2 v-if="job.status === 'running'" class="w-3 h-3 animate-spin" />
                {{ statusBadgeText(job.status) }}
              </span>
              <span class="font-extrabold text-sm text-slate-900">
                {{ job.sourceAccountName }} → {{ job.targetAccountName }}
              </span>
              <span class="text-xs text-slate-400 font-mono">{{ job.targetDirPath }}</span>
            </div>
            <p class="text-xs" :class="job.status === 'failed' ? 'text-rose-700 font-semibold' : 'text-slate-600'">
              {{ job.summary }}
            </p>
            <div class="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
              <span>文件：{{ job.completedFiles }}/{{ job.totalFiles }}</span>
              <span>体积：{{ formatBytes(job.transferredBytes) }} / {{ formatBytes(job.totalBytes) }}</span>
              <span>并发：{{ job.concurrency }} 线程</span>
              <span>{{ formatTimeAgo(job.updatedAt) }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              v-if="job.status === 'success' || job.status === 'partial'"
              type="button"
              class="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-xs inline-flex items-center gap-1"
              @click="emit('open-drive-dir', { accountId: job.targetAccountId, dirPath: job.targetDirPath })"
            >
              <Folder class="w-3.5 h-3.5" />
              去目标目录查看
            </button>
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
              title="重试失败项"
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
    <div v-if="detailJob" data-testid="cross-transfer-detail-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="detailJob = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">跨盘搬运分片明细</h3>
            <p class="text-xs text-slate-300 truncate mt-0.5">{{ detailJob.sourceAccountName }} → {{ detailJob.targetAccountName }} ({{ detailJob.targetDirPath }})</p>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭跨盘搬运明细弹窗"
            @click="detailJob = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-6 space-y-3">
          <div
            v-if="detailJobAuthExpiredProvider"
            class="rounded-2xl bg-amber-50 border border-amber-300 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950"
          >
            <span>
              「{{ detailJobAuthExpiredProvider === 'baidu' ? '百度网盘' : '夸克网盘' }}」写入会话已过期，一键重新授权后将自动续传此任务！
            </span>
            <button
              type="button"
              class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 inline-flex items-center justify-center gap-1.5"
              @click="openQuickReauth(detailJobAuthExpiredProvider, detailJob.id)"
            >
              <KeyRound class="w-3.5 h-3.5" />
              一键刷新授权并自动重试
            </button>
          </div>

          <div
            v-for="entry in groupedDetailEntries"
            :key="entry.key"
            class="rounded-2xl border p-3.5 space-y-2.5"
            :class="
              entry.status === 'failed'
                ? 'border-rose-200 bg-rose-50/40'
                : 'border-[#EAE6DF] bg-[#FAF9F6]'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <div class="font-bold text-sm text-slate-900 flex items-center gap-1.5 min-w-0">
                <CheckCircle2 v-if="entry.status === 'done'" class="w-4 h-4 text-emerald-500 shrink-0" />
                <AlertCircle v-else-if="entry.status === 'failed'" class="w-4 h-4 text-rose-500 shrink-0" />
                <Loader2 v-else-if="entry.status === 'transferring'" class="w-4 h-4 text-blue-500 animate-spin shrink-0" />
                <Clock v-else class="w-4 h-4 text-slate-400 shrink-0" />
                <Folder v-if="entry.isDir" class="w-4 h-4 text-amber-600 shrink-0" />
                <span class="truncate">{{ entry.displayName }}</span>
                <span
                  v-if="entry.isDir"
                  class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0"
                >
                  共 {{ entry.totalFiles }} 个文件
                </span>
              </div>
              <span
                class="text-xs font-extrabold shrink-0"
                :class="
                  entry.status === 'failed'
                    ? 'text-rose-700'
                    : entry.status === 'done'
                    ? 'text-emerald-700'
                    : 'text-blue-700'
                "
              >
                <template v-if="entry.isDir">
                  {{ entry.doneFiles }}/{{ entry.totalFiles }} 文件 · {{ entry.progress }}%
                </template>
                <template v-else>
                  {{ entry.chunksDone }}/{{ entry.chunksTotal }} 分片 · {{ entry.progress }}%
                </template>
              </span>
            </div>

            <div class="h-2.5 rounded-full bg-slate-200 overflow-hidden">
              <div
                class="h-full rounded-full transition-all"
                :class="
                  entry.status === 'failed'
                    ? 'bg-rose-500'
                    : entry.status === 'done'
                    ? 'bg-emerald-500'
                    : 'bg-blue-500'
                "
                :style="{ width: `${entry.progress}%` }"
              />
            </div>

            <div class="flex justify-between items-start gap-2 text-[11px]">
              <span class="text-slate-500 shrink-0">{{ formatBytes(entry.sizeBytes) }}</span>
              <span
                class="text-right break-words min-w-0"
                :class="entry.status === 'failed' ? 'text-rose-700 font-semibold' : 'text-slate-500'"
              >
                {{ entry.summaryMessage }}
              </span>
            </div>

            <!-- Collapsible child files list (collapsed by default so 1 folder = 1 clean transfer bar) -->
            <div v-if="entry.isDir && entry.totalFiles > 1" class="pt-1 border-t border-slate-200/70">
              <button
                type="button"
                class="text-[11px] font-bold text-slate-500 hover:text-blue-700 inline-flex items-center gap-1"
                @click="toggleFolderExpand(entry.key)"
              >
                <ChevronDown
                  class="w-3.5 h-3.5 transition-transform"
                  :class="expandedFolders[entry.key] ? 'rotate-180' : ''"
                />
                {{ expandedFolders[entry.key] ? '收起文件夹内部明细' : `查看内部 ${entry.totalFiles} 个子文件明细` }}
              </button>

              <div v-if="expandedFolders[entry.key]" class="mt-2 space-y-1.5 pl-2 border-l-2 border-slate-200">
                <div
                  v-for="(sub, sIdx) in entry.items"
                  :key="`${sub.fileId}-${sIdx}`"
                  class="flex items-center justify-between gap-2 text-[11px] py-0.5"
                >
                  <span class="truncate text-slate-700">
                    {{ (sub.relativePath || sub.fileName).slice(entry.displayName.length + 1) || sub.fileName }}
                    <span class="text-slate-400">({{ formatBytes(sub.sizeBytes) }})</span>
                  </span>
                  <span
                    class="shrink-0 font-bold"
                    :class="
                      sub.status === 'failed'
                        ? 'text-rose-600'
                        : sub.status === 'done'
                        ? 'text-emerald-600'
                        : 'text-blue-600'
                    "
                  >
                    {{ sub.progress }}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex items-center justify-between gap-2">
          <button
            v-if="detailJob.status === 'success' || detailJob.status === 'partial'"
            type="button"
            class="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
            @click="handleOpenJobTargetDir(detailJob)"
          >
            <Folder class="w-4 h-4" />
            去目标网盘目录查看
          </button>
          <span v-else />
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="detailJob = null">关闭</button>
        </div>
      </div>
    </div>

    <AddAccountModal
      :visible="showReauthModal"
      :initial-provider="reauthProvider"
      @close="showReauthModal = false"
      @created="handleReauthCreated"
    />
  </div>
</template>
