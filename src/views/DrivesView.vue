<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { DriveAccount, DriveFileItem, NavPageKey, OriginalDirBookmark, RenamePreviewItem } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatBytes, formatTimeAgo } from '@/constants/drives';
import { isRealCapacitorAndroid } from '@/mobile-engine/nativeBridge';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import AddAccountModal from '@/components/AddAccountModal.vue';
import RenamePreviewModal from '@/components/RenamePreviewModal.vue';
import CrossTransferModal, { type SubmittedCrossTransferInfo } from '@/components/CrossTransferModal.vue';
import {
  Plus,
  HardDrive,
  RefreshCw,
  Folder,
  FolderPlus,
  FileText,
  Film,
  Image,
  Archive,
  ChevronRight,
  ArrowLeft,
  Eraser,
  Megaphone,
  Wand2,
  Share2,
  ArrowLeftRight,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
  Info,
  Eye,
  Copy,
  MoveRight,
  Bookmark,
  X,
  Edit3,
  ShieldCheck,
} from 'lucide-vue-next';

const props = defineProps<{
  initialOpenTarget?: { accountId: string; dirPath: string; nonce: number } | null;
}>();

const emit = defineEmits<{
  (e: 'consumed-target'): void;
  (e: 'navigate', page: NavPageKey): void;
}>();

const toast = useToast();
const { requireVipAction } = useLicense();
const {
  visibleAccounts,
  allAccounts,
  sandboxAccounts,
  hasRealAccounts,
  hideDemoData,
  filterDemoList,
  refreshWorkspaceMode,
  toggleShowDemoSandbox,
  pickPreferredAccount,
} = useWorkspaceMode();

const topTab = ref<'accounts' | 'original_dirs'>('accounts');
const accounts = computed(() => visibleAccounts.value);
const rawOriginalDirs = ref<OriginalDirBookmark[]>([]);
const originalDirs = computed(() => filterDemoList(rawOriginalDirs.value));
const loadingAccounts = ref(false);
const showAddModal = ref(false);

// File Browser State
const activeAccount = ref<DriveAccount | null>(null);
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const files = ref<DriveFileItem[]>([]);
const sortMode = ref<'time_desc' | 'folder_first' | 'name_asc'>('time_desc');
const sortedFiles = computed(() => {
  const arr = [...files.value];
  const parseTs = (iso: string) => {
    const t = Date.parse(iso || '');
    return Number.isNaN(t) ? 0 : t;
  };
  if (sortMode.value === 'name_asc') {
    return arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  }
  if (sortMode.value === 'folder_first') {
    return arr.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return parseTs(b.updatedAt) - parseTs(a.updatedAt);
    });
  }
  // Default 'time_desc': newest modified/transferred items ALWAYS at the very top (matches Baidu/Quark mobile apps!)
  return arr.sort((a, b) => parseTs(b.updatedAt) - parseTs(a.updatedAt));
});
const adCount = ref(0);
const loadingFiles = ref(false);
const selectedFileIds = ref<string[]>([]);
const needsBaiduDeleteVerify = ref(false);
const verifyingBaiduSecurity = ref(false);
const isNativeAndroid = isRealCapacitorAndroid();

// FileInfo & FilePreview Drawer/Modal State
const previewInfo = ref<{
  file: DriveFileItem;
  accountName: string;
  previewType: string;
  previewText: string;
  previewImageUrl?: string;
  sha1Mock: string;
} | null>(null);

// Mkdir / Move / Copy / Single Rename inline dialogs
const showMkdirInput = ref(false);
const newFolderName = ref('');
const moveCopyMode = ref<'move' | 'copy' | null>(null);
const moveCopyTargetPath = ref('/我的推广资源/2026-12');
const renamingFile = ref<DriveFileItem | null>(null);
const renameSingleValue = ref('');

// OriginalDir Add Form
const newOrigLabel = ref('');
const newOrigPath = ref('/我的推广资源');
const newOrigAccountId = ref('');
const newOrigCategory = ref('常用目录');

// Action States
const busyAction = ref('');
const showRenameModal = ref(false);
const renamePreviewItems = ref<RenamePreviewItem[]>([]);
const showCrossModal = ref(false);

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);

async function loadAccounts() {
  loadingAccounts.value = true;
  try {
    const [, origRes] = await Promise.all([refreshWorkspaceMode(true), api.getOriginalDirs()]);
    rawOriginalDirs.value = origRes.dirs;
    const preferred = pickPreferredAccount(accounts.value);
    if ((!newOrigAccountId.value || !accounts.value.some((a) => a.id === newOrigAccountId.value)) && preferred) {
      newOrigAccountId.value = preferred.id;
    }
    if (activeAccount.value) {
      const updated = allAccounts.value.find((a) => a.id === activeAccount.value!.id);
      activeAccount.value = updated || null;
    }
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loadingAccounts.value = false;
  }
}

async function openAccount(acc: DriveAccount, startPath = '/', startId = 'root') {
  topTab.value = 'accounts';
  activeAccount.value = acc;
  needsBaiduDeleteVerify.value = false;
  const normPath = !startPath || startPath === '/' ? '/' : startPath.replace(/\/+$/, '');
  if (normPath === '/') {
    breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
    selectedFileIds.value = [];
    await loadFiles('root', '/');
    return;
  }

  // For Baidu path-based folders or bookmarked folders, walk or open target path cleanly
  if (acc.driveType === 'baidu' && startId === 'root') {
    const segs = normPath.split('/').filter(Boolean);
    const crumbs = [{ id: 'root', name: '全部文件', path: '/' }];
    let cur = '';
    for (const s of segs) {
      cur = `${cur}/${s}`;
      crumbs.push({ id: cur, name: s, path: cur });
    }
    breadcrumbs.value = crumbs;
    selectedFileIds.value = [];
    await loadFiles(normPath, normPath);
    return;
  }

  if (acc.driveType === 'quark' && startId === 'root' && normPath !== '/') {
    // Walk Quark segments to resolve real folder fids so drill-down works accurately
    const segs = normPath.split('/').filter(Boolean);
    const crumbs = [{ id: 'root', name: '全部文件', path: '/' }];
    let curFid = 'root';
    let curPath = '/';
    for (const seg of segs) {
      const listRes = await api.listFiles(acc.id, curFid, curPath).catch(() => ({ files: [], adCount: 0 }));
      const hit = listRes.files.find((f) => f.isDir && f.name === seg);
      if (!hit) break;
      curFid = hit.id;
      curPath = hit.path;
      crumbs.push({ id: hit.id, name: hit.name, path: hit.path });
    }
    breadcrumbs.value = crumbs;
    selectedFileIds.value = [];
    const last = crumbs[crumbs.length - 1];
    await loadFiles(last.id, last.path);
    return;
  }

  breadcrumbs.value = [
    { id: 'root', name: '全部文件', path: '/' },
    { id: startId, name: normPath.split('/').filter(Boolean).pop() || normPath, path: normPath },
  ];
  selectedFileIds.value = [];
  await loadFiles(startId, normPath);
}

async function switchAccountInBrowser(ev: Event) {
  const id = (ev.target as HTMLSelectElement).value;
  const target = accounts.value.find((a) => a.id === id);
  if (target) await openAccount(target);
}

async function loadFiles(parentId: string, dirPath: string) {
  if (!activeAccount.value) return;
  loadingFiles.value = true;
  selectedFileIds.value = [];
  try {
    const res = await api.listFiles(activeAccount.value.id, parentId, dirPath);
    files.value = res.files;
    adCount.value = res.adCount;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loadingFiles.value = false;
  }
}

async function enterFolder(file: DriveFileItem) {
  if (!file.isDir) return;
  breadcrumbs.value.push({ id: file.id, name: file.name, path: file.path });
  await loadFiles(file.id, file.path);
}

async function jumpToCrumb(index: number) {
  breadcrumbs.value = breadcrumbs.value.slice(0, index + 1);
  const target = breadcrumbs.value[index];
  await loadFiles(target.id, target.path);
}

function toggleSelect(fileId: string) {
  if (selectedFileIds.value.includes(fileId)) {
    selectedFileIds.value = selectedFileIds.value.filter((id) => id !== fileId);
  } else {
    selectedFileIds.value.push(fileId);
  }
}

async function handleCreateFolder() {
  if (!activeAccount.value || !newFolderName.value.trim()) return;
  try {
    const res = await api.createFolder(
      activeAccount.value.id,
      currentCrumb.value.id,
      currentCrumb.value.path,
      newFolderName.value.trim()
    );
    toast.success(res.message);
    newFolderName.value = '';
    showMkdirInput.value = false;
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleBatchDelete() {
  if (!activeAccount.value || selectedFileIds.value.length === 0) return;
  try {
    const selectedPaths = files.value
      .filter((f) => selectedFileIds.value.includes(f.id))
      .map((f) => f.path);
    const res = await api.deleteFiles(activeAccount.value.id, selectedFileIds.value, selectedPaths);
    needsBaiduDeleteVerify.value = false;
    toast.success(res.message);
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (activeAccount.value.driveType === 'baidu' && (msg.includes('132') || msg.includes('安全验证'))) {
      needsBaiduDeleteVerify.value = true;
    }
    toast.error(msg);
  }
}

async function handleBaiduSecurityVerify() {
  if (!activeAccount.value) return;
  verifyingBaiduSecurity.value = true;
  try {
    const res = await api.openBaiduSecurityVerify(activeAccount.value.id);
    if (res.ok) {
      needsBaiduDeleteVerify.value = false;
      toast.success(res.message);
      await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
    } else if (res.message) {
      toast.info(res.message);
    }
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    verifyingBaiduSecurity.value = false;
  }
}

async function handleMoveOrCopyConfirm() {
  if (!activeAccount.value || !moveCopyMode.value || selectedFileIds.value.length === 0) return;
  try {
    const selectedPaths = files.value
      .filter((f) => selectedFileIds.value.includes(f.id))
      .map((f) => f.path);
    const res =
      moveCopyMode.value === 'move'
        ? await api.moveFiles(activeAccount.value.id, selectedFileIds.value, moveCopyTargetPath.value, selectedPaths)
        : await api.copyFiles(activeAccount.value.id, selectedFileIds.value, moveCopyTargetPath.value);
    toast.success(res.message);
    moveCopyMode.value = null;
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleSingleRenameSubmit() {
  if (!activeAccount.value || !renamingFile.value || !renameSingleValue.value.trim()) return;
  try {
    await api.renameApply(activeAccount.value.id, [
      {
        fileId: renamingFile.value.id,
        filePath: renamingFile.value.path,
        newName: renameSingleValue.value.trim(),
        originalName: renamingFile.value.name,
      },
    ]);
    toast.success(`已重命名为「${renameSingleValue.value.trim()}」`);
    renamingFile.value = null;
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function openFileInfoPreview(file: DriveFileItem) {
  if (!activeAccount.value) return;
  try {
    previewInfo.value = await api.getFileInfo(activeAccount.value.id, file);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function bookmarkCurrentDir() {
  if (!activeAccount.value) return;
  try {
    const res = await api.createOriginalDir({
      accountId: activeAccount.value.id,
      label: `${activeAccount.value.name} · ${currentCrumb.value.name}`,
      dirPath: currentCrumb.value.path,
      dirId: currentCrumb.value.id,
      category: '原生目录',
    });
    toast.success(res.message);
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function addOriginalDirManual() {
  if (!newOrigLabel.value.trim() || !newOrigAccountId.value) {
    toast.error('请填写目录别名并选择网盘账号');
    return;
  }
  const res = await api.createOriginalDir({
    accountId: newOrigAccountId.value,
    label: newOrigLabel.value.trim(),
    dirPath: newOrigPath.value.trim() || '/',
    category: newOrigCategory.value,
  });
  toast.success(res.message);
  newOrigLabel.value = '';
  await loadAccounts();
}

async function openOriginalDir(dir: OriginalDirBookmark) {
  const acc = accounts.value.find((a) => a.id === dir.accountId);
  if (!acc) {
    toast.error('对应网盘账号不存在');
    return;
  }
  await openAccount(acc, dir.dirPath, dir.dirId || 'root');
}

async function verifyAccountStatus(acc: DriveAccount) {
  try {
    const res = await api.verifyAccount(acc.id);
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleDeleteAccount(acc: DriveAccount) {
  if (allAccounts.value.length <= 1) {
    toast.error('至少保留一个网盘账号哦');
    return;
  }
  try {
    await api.deleteAccount(acc.id);
    toast.success(`已移除账号「${acc.name}」`);
    if (activeAccount.value?.id === acc.id) activeAccount.value = null;
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCleanAds() {
  if (!activeAccount.value) return;
  busyAction.value = 'clean';
  try {
    const res = await api.cleanAds(
      activeAccount.value.id,
      currentCrumb.value.id,
      currentCrumb.value.path,
      currentCrumb.value.id === 'root'
    );
    needsBaiduDeleteVerify.value = false;
    toast.success(res.message);
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
    await loadAccounts();
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (activeAccount.value.driveType === 'baidu' && (msg.includes('132') || msg.includes('安全验证'))) {
      needsBaiduDeleteVerify.value = true;
    }
    toast.error(msg);
  } finally {
    busyAction.value = '';
  }
}

async function handleInsertPromo() {
  if (!activeAccount.value) return;
  busyAction.value = 'promo';
  try {
    const res = await api.insertPromo(activeAccount.value.id, currentCrumb.value.id, currentCrumb.value.path);
    toast.success(res.message);
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyAction.value = '';
  }
}

async function handleOpenRenamePreview() {
  if (!activeAccount.value) return;
  busyAction.value = 'rename';
  try {
    const res = await api.renamePreview(activeAccount.value.id, currentCrumb.value.id, currentCrumb.value.path);
    renamePreviewItems.value = res.preview;
    showRenameModal.value = true;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyAction.value = '';
  }
}

async function handleConfirmRename(items: RenamePreviewItem[]) {
  if (!activeAccount.value) return;
  busyAction.value = 'rename-apply';
  try {
    const res = await api.renameApply(
      activeAccount.value.id,
      items.map((i) => ({
        fileId: i.fileId,
        filePath: i.filePath,
        newName: i.newName,
        originalName: i.originalName,
      }))
    );
    toast.success(res.message);
    showRenameModal.value = false;
    await loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyAction.value = '';
  }
}

async function handleCreateShare() {
  if (!activeAccount.value) return;
  const targetIds =
    selectedFileIds.value.length > 0
      ? selectedFileIds.value
      : currentCrumb.value.id !== 'root'
      ? [currentCrumb.value.id]
      : files.value.slice(0, 1).map((f) => f.id);

  if (targetIds.length === 0) {
    toast.error('当前目录为空，没法生成分享链接');
    return;
  }

  const firstFile = files.value.find((f) => f.id === targetIds[0]);
  const title =
    selectedFileIds.value.length === 1 && firstFile
      ? firstFile.name
      : currentCrumb.value.id !== 'root'
      ? currentCrumb.value.name
      : `${activeAccount.value.name}精选合集`;

  busyAction.value = 'share';
  try {
    const res = await api.createShare(activeAccount.value.id, {
      fileIds: targetIds,
      title,
      targetDirPath: currentCrumb.value.path,
    });
    toast.success(`${res.message}（${res.share.shareUrl}）`);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyAction.value = '';
  }
}

function handleOpenCrossTransfer() {
  if (selectedFileIds.value.length === 0 && files.value.length === 0) {
    toast.error('当前目录还没有文件可以搬运');
    return;
  }
  if (selectedFileIds.value.length === 0) {
    toast.error('请先勾选要搬运的文件或文件夹');
    return;
  }
  submittedCrossJob.value = null;
  showCrossModal.value = true;
}

const submittedCrossJob = ref<SubmittedCrossTransferInfo | null>(null);

function handleCloseCrossModal() {
  showCrossModal.value = false;
  submittedCrossJob.value = null;
}

function handleGoCrossTransferCenter() {
  handleCloseCrossModal();
  emit('navigate', 'cross_transfer');
}

async function handleConfirmCrossTransfer(payload: { targetAccountId: string; targetDirPath: string }) {
  if (!activeAccount.value) return;
  if (!requireVipAction('跨网盘搬运')) return;
  busyAction.value = 'cross';
  try {
    const selectedSourceItems = files.value
      .filter((f) => selectedFileIds.value.includes(f.id))
      .map((f) => ({
        id: f.id,
        name: f.name,
        path: f.path,
        isDir: f.isDir,
        sizeBytes: f.sizeBytes,
        mimeType: f.mimeType,
      }));
    const res = await api.crossTransfer({
      sourceAccountId: activeAccount.value.id,
      targetAccountId: payload.targetAccountId,
      targetDirPath: payload.targetDirPath,
      fileIds: selectedFileIds.value,
      sourceItems: selectedSourceItems,
    });
    const resolvedStatus = res.status || res.job?.status || 'running';
    submittedCrossJob.value = {
      jobId: res.jobId || res.job?.id || '',
      status: resolvedStatus,
      targetDirPath: res.targetFolderPath || payload.targetDirPath,
      message: res.message || '任务已加入跨盘搬运队列',
    };
    if (resolvedStatus === 'failed') {
      toast.error(res.message);
    } else if (resolvedStatus === 'partial') {
      toast.warning(res.message);
    } else if (resolvedStatus === 'running') {
      toast.success('任务已加入跨盘搬运队列，可前往「跨网盘搬运中心」查看实时进度');
    } else {
      toast.success(res.message);
    }
    selectedFileIds.value = [];
    await loadAccounts();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    busyAction.value = '';
  }
}

function usagePercent(acc: DriveAccount): number {
  if (!acc.totalBytes || acc.totalBytes <= 0) return 0;
  return Math.min(100, Math.round((acc.usedBytes / acc.totalBytes) * 100));
}

function fileIcon(file: DriveFileItem) {
  if (file.isDir) return Folder;
  if (/\.(mp4|mkv|avi|mov)$/i.test(file.name)) return Film;
  if (/\.(jpg|jpeg|png|gif|webp)$/i.test(file.name)) return Image;
  if (/\.(zip|rar|7z|tar)$/i.test(file.name)) return Archive;
  return FileText;
}

async function consumeInitialTargetIfPresent() {
  const target = props.initialOpenTarget;
  if (!target?.accountId) return;
  const acc = allAccounts.value.find((a) => a.id === target.accountId);
  if (acc) {
    emit('consumed-target');
    await openAccount(acc, target.dirPath || '/', 'root');
  }
}

watch(
  () => props.initialOpenTarget?.nonce,
  () => {
    void consumeInitialTargetIfPresent();
  }
);

function handleWindowFocusRefresh() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (activeAccount.value && !loadingFiles.value && busyAction.value === '') {
    void loadFiles(currentCrumb.value.id, currentCrumb.value.path);
  }
}

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleWindowFocusRefresh);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleWindowFocusRefresh);
  }
  await loadAccounts();
  await consumeInitialTargetIfPresent();
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleWindowFocusRefresh);
  }
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleWindowFocusRefresh);
  }
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto">
    <PageGuideBanner
      page-key="drives"
      purpose="绑定网盘，浏览和管理文件。"
      :steps="['绑定网盘，夸克和百度支持扫码', '打开账号，进入文件管理', '常用目录可以收藏，下次直达']"
    >
      <div class="inline-flex p-1 rounded-2xl bg-white border border-[#EAE6DF]">
        <button
          type="button"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
          :class="topTab === 'accounts' ? 'bg-slate-900 text-white' : 'text-slate-600'"
          @click="topTab = 'accounts'"
        >
          账号与文件
        </button>
        <button
          type="button"
          data-testid="drives-original-dir-tab"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
          :class="topTab === 'original_dirs' ? 'bg-slate-900 text-white' : 'text-slate-600'"
          @click="topTab = 'original_dirs'; activeAccount = null"
        >
          收藏目录 ({{ originalDirs.length }})
        </button>
      </div>

      <button
        v-if="hasRealAccounts && sandboxAccounts.length > 0"
        type="button"
        data-testid="drives-toggle-demo-btn"
        class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition"
        :class="
          hideDemoData
            ? 'bg-white hover:bg-slate-50 border-[#DFDBD2] text-slate-600'
            : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
        "
        @click="toggleShowDemoSandbox"
      >
        {{ hideDemoData ? `显示体验沙盒 (${sandboxAccounts.length})` : '隐藏体验沙盒' }}
      </button>

      <button
        type="button"
        data-testid="add-account-btn"
        class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-lg shadow-blue-600/20 transition"
        @click="showAddModal = true"
      >
        <Plus class="w-4 h-4" />
        绑定网盘
      </button>
    </PageGuideBanner>

    <!-- OriginalDir Tab -->
    <section v-if="topTab === 'original_dirs'" class="space-y-4">
      <div class="studio-card p-5 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
        <div class="md:col-span-3">
          <label class="block text-xs font-bold text-slate-600 mb-1">网盘账号</label>
          <select v-model="newOrigAccountId" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-semibold">
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </div>
        <div class="md:col-span-3">
          <label class="block text-xs font-bold text-slate-600 mb-1">目录别名</label>
          <input v-model="newOrigLabel" type="text" placeholder="如：4K 电影发布目录" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
        </div>
        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">目录路径</label>
          <input v-model="newOrigPath" type="text" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
        </div>
        <div class="md:col-span-2">
          <button type="button" class="w-full py-2 rounded-xl bg-blue-600 text-white font-bold text-xs" @click="addOriginalDirManual">收藏目录</button>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div v-for="dir in originalDirs" :key="dir.id" class="studio-card p-4 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <Bookmark class="w-4 h-4 text-amber-500 shrink-0" />
              <span class="font-extrabold text-sm text-slate-900 truncate">{{ dir.label }}</span>
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">{{ dir.category }}</span>
            </div>
            <div class="text-xs text-slate-500 font-mono mt-1 truncate">{{ dir.accountName }} · {{ dir.dirPath }}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" class="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold text-xs" @click="openOriginalDir(dir)">直达目录</button>
            <button type="button" class="p-1.5 text-slate-400 hover:text-rose-600" @click="api.deleteOriginalDir(dir.id).then(loadAccounts)">
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Accounts Card Wall -->
    <div v-else-if="!activeAccount" class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="accounts-wall">
      <div
        v-for="acc in accounts"
        :key="acc.id"
        class="studio-card studio-card-hover p-5 flex flex-col justify-between gap-4"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-extrabold text-base shrink-0 shadow-sm"
              :style="{ backgroundColor: DRIVE_MAP[acc.driveType]?.accentHex || '#2563EB' }"
            >
              {{ DRIVE_MAP[acc.driveType]?.shortName || '盘' }}
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="font-extrabold text-slate-900 text-base truncate">{{ acc.name }}</h3>
                <span
                  class="px-2 py-0.5 rounded-full text-[11px] font-bold border"
                  :class="
                    acc.mode === 'sandbox'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-blue-50 border-blue-200 text-blue-700'
                  "
                >
                  {{ acc.mode === 'sandbox' ? '体验沙盒' : '真实网盘' }}
                </span>
              </div>
              <div class="text-xs text-slate-500 mt-0.5">{{ DRIVE_MAP[acc.driveType]?.name }} · {{ acc.nickname || '已就绪' }}</div>
            </div>
          </div>

          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold shrink-0"
            :class="
              acc.status === 'online'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-rose-50 text-rose-700 border border-rose-200'
            "
          >
            <span class="w-2 h-2 rounded-full" :class="acc.status === 'online' ? 'bg-emerald-500' : 'bg-rose-500'" />
            {{ acc.status === 'online' ? '在线' : '需重新登录' }}
          </span>
        </div>

        <div class="space-y-1.5">
          <div class="flex justify-between text-xs text-slate-600 font-medium">
            <span>空间</span>
            <span>{{ formatBytes(acc.usedBytes) }} / {{ acc.totalBytes ? formatBytes(acc.totalBytes) : '不限' }}</span>
          </div>
          <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              class="h-full rounded-full transition-all"
              :style="{
                width: `${Math.max(4, usagePercent(acc))}%`,
                backgroundColor: DRIVE_MAP[acc.driveType]?.accentHex || '#2563EB',
              }"
            />
          </div>
          <p class="text-xs text-slate-500">{{ acc.statusMessage }}</p>
        </div>

        <div class="flex items-center gap-2 pt-2 border-t border-[#EAE6DF]">
          <button
            type="button"
            :data-testid="`open-account-${acc.id}`"
            class="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm flex items-center justify-center gap-1.5 transition"
            @click="openAccount(acc)"
          >
            <HardDrive class="w-4 h-4" />
            打开
          </button>
          <button
            type="button"
            class="p-2.5 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#EAE6DF] text-slate-600 transition"
            title="测一下账号是否在线"
            @click="verifyAccountStatus(acc)"
          >
            <RefreshCw class="w-4 h-4" />
          </button>
          <button
            v-if="accounts.length > 1"
            type="button"
            class="p-2.5 rounded-xl bg-[#FAF9F6] hover:bg-rose-50 border border-[#EAE6DF] text-slate-400 hover:text-rose-600 transition"
            title="移除账号"
            @click="handleDeleteAccount(acc)"
          >
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>

    <!-- Full File Manager -->
    <div v-else class="studio-card overflow-hidden" data-testid="file-browser">
      <div class="p-4 sm:p-5 border-b border-[#EAE6DF] bg-[#FAF9F6] space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-[#EAE6DF] hover:bg-slate-50 text-xs font-bold text-slate-700"
              @click="activeAccount = null"
            >
              <ArrowLeft class="w-3.5 h-3.5" />
              返回
            </button>
            <select
              :value="activeAccount.id"
              class="px-3 py-1.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-extrabold text-slate-900"
              @change="switchAccountInBrowser"
            >
              <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }} ({{ DRIVE_MAP[a.driveType]?.shortName }})</option>
            </select>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold"
              :disabled="loadingFiles"
              @click="loadFiles(currentCrumb.id, currentCrumb.path)"
            >
              <RefreshCw class="w-3.5 h-3.5" :class="loadingFiles ? 'animate-spin' : ''" /> 刷新目录
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold"
              @click="bookmarkCurrentDir"
            >
              <Bookmark class="w-3.5 h-3.5" /> 收藏此目录
            </button>
            <div class="inline-flex p-0.5 rounded-xl bg-white border border-[#DFDBD2] text-[11px] font-bold">
              <button
                type="button"
                class="px-2 py-1 rounded-lg transition"
                :class="sortMode === 'time_desc' ? 'bg-slate-900 text-white' : 'text-slate-600'"
                @click="sortMode = 'time_desc'"
              >
                最新优先
              </button>
              <button
                type="button"
                class="px-2 py-1 rounded-lg transition"
                :class="sortMode === 'folder_first' ? 'bg-slate-900 text-white' : 'text-slate-600'"
                @click="sortMode = 'folder_first'"
              >
                文件夹优先
              </button>
              <button
                type="button"
                class="px-2 py-1 rounded-lg transition"
                :class="sortMode === 'name_asc' ? 'bg-slate-900 text-white' : 'text-slate-600'"
                @click="sortMode = 'name_asc'"
              >
                按名称
              </button>
            </div>
          </div>

          <div class="flex items-center gap-1 text-xs font-semibold text-slate-600 flex-wrap">
            <template v-for="(crumb, idx) in breadcrumbs" :key="crumb.id">
              <ChevronRight v-if="idx > 0" class="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                class="px-2 py-1 rounded-lg hover:bg-white transition"
                :class="idx === breadcrumbs.length - 1 ? 'text-blue-700 bg-blue-50 font-bold' : ''"
                @click="jumpToCrumb(idx)"
              >
                {{ crumb.name }}
              </button>
            </template>
          </div>
        </div>

        <!-- File Operations Toolbar (New Folder / Move / Copy / Delete) -->
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="showMkdirInput = !showMkdirInput">
            <FolderPlus class="w-3.5 h-3.5 text-blue-600" /> 新建文件夹
          </button>
          <button
            type="button"
            :disabled="selectedFileIds.length === 0"
            class="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-40 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1"
            @click="moveCopyMode = 'move'"
          >
            <MoveRight class="w-3.5 h-3.5 text-indigo-600" /> 移动 ({{ selectedFileIds.length }})
          </button>
          <button
            type="button"
            :disabled="selectedFileIds.length === 0"
            class="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-40 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1"
            @click="moveCopyMode = 'copy'"
          >
            <Copy class="w-3.5 h-3.5 text-emerald-600" /> 复制 ({{ selectedFileIds.length }})
          </button>
          <button
            type="button"
            :disabled="selectedFileIds.length === 0"
            class="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 disabled:opacity-40 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1"
            @click="handleBatchDelete"
          >
            <Trash2 class="w-3.5 h-3.5" /> 删除 ({{ selectedFileIds.length }})
          </button>
        </div>

        <!-- Inline Mkdir Bar -->
        <div v-if="showMkdirInput" class="flex gap-2 items-center bg-white rounded-xl p-2.5 border border-blue-200">
          <input v-model="newFolderName" type="text" placeholder="文件夹名称" class="flex-1 px-3 py-1.5 text-xs border border-[#DFDBD2] rounded-lg" @keyup.enter="handleCreateFolder" />
          <button type="button" class="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold" @click="handleCreateFolder">创建</button>
          <button type="button" class="px-2.5 py-1.5 text-xs text-slate-500" @click="showMkdirInput = false">取消</button>
        </div>

        <!-- Inline Move/Copy Bar -->
        <div v-if="moveCopyMode" class="flex gap-2 items-center bg-white rounded-xl p-2.5 border border-indigo-200">
          <span class="text-xs font-bold text-indigo-700 shrink-0">{{ moveCopyMode === 'move' ? '移动到' : '复制到' }}</span>
          <input v-model="moveCopyTargetPath" type="text" class="flex-1 px-3 py-1.5 text-xs font-mono border border-[#DFDBD2] rounded-lg" />
          <button type="button" class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold" @click="handleMoveOrCopyConfirm">确认</button>
          <button type="button" class="px-2.5 py-1.5 text-xs text-slate-500" @click="moveCopyMode = null">取消</button>
        </div>

        <!-- 5 Big Automation Action Buttons -->
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <button type="button" data-testid="browser-clean-ads-btn" :disabled="busyAction !== ''" class="py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-bold text-xs flex items-center justify-center gap-1.5 transition" @click="handleCleanAds">
            <Eraser class="w-4 h-4 shrink-0" /> 清广告
          </button>
          <button type="button" data-testid="browser-insert-promo-btn" :disabled="busyAction !== ''" class="py-2 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs flex items-center justify-center gap-1.5 transition" @click="handleInsertPromo">
            <Megaphone class="w-4 h-4 shrink-0" /> 植入推广
          </button>
          <button type="button" data-testid="browser-rename-btn" :disabled="busyAction !== ''" class="py-2 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold text-xs flex items-center justify-center gap-1.5 transition" @click="handleOpenRenamePreview">
            <Wand2 class="w-4 h-4 shrink-0" /> 去水印改名
          </button>
          <button type="button" data-testid="browser-create-share-btn" :disabled="busyAction !== ''" class="py-2 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-xs flex items-center justify-center gap-1.5 transition" @click="handleCreateShare">
            <Share2 class="w-4 h-4 shrink-0" /> 创建分享
          </button>
          <button type="button" data-testid="browser-cross-transfer-btn" :disabled="busyAction !== ''" class="col-span-2 sm:col-span-1 py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 font-bold text-xs flex items-center justify-center gap-1.5 transition" @click="handleOpenCrossTransfer">
            <ArrowLeftRight class="w-4 h-4 shrink-0" /> 跨盘搬运
          </button>
        </div>

        <div
          v-if="needsBaiduDeleteVerify && activeAccount?.driveType === 'baidu'"
          class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950"
        >
          <div class="space-y-0.5">
            <div class="font-extrabold flex items-center gap-1.5">
              <ShieldCheck class="w-4 h-4 text-amber-700 shrink-0" />
              百度网盘要求在当前登录会话内完成一次「删除安全验证」
            </div>
            <p class="text-[11px] text-amber-800">
              在百度网盘 App 内删除不会同步解除网页接口保护；在应用内打开百度官方页完成一次验证后，即可在工作台直接批量删除与清广告。
            </p>
          </div>
          <button
            v-if="isNativeAndroid"
            type="button"
            :disabled="verifyingBaiduSecurity"
            class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 inline-flex items-center justify-center gap-1.5"
            @click="handleBaiduSecurityVerify"
          >
            <Loader2 v-if="verifyingBaiduSecurity" class="w-3.5 h-3.5 animate-spin" />
            <ShieldCheck v-else class="w-3.5 h-3.5" />
            在应用内完成百度删除验证
          </button>
        </div>

        <div v-if="adCount > 0" class="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2 flex items-center justify-between gap-2 text-xs text-rose-800">
          <span class="flex items-center gap-2 font-semibold">
            <AlertTriangle class="w-4 h-4 text-rose-600 shrink-0" />
            发现 {{ adCount }} 个疑似广告文件
          </span>
          <button type="button" class="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shrink-0" @click="handleCleanAds">清理</button>
        </div>
      </div>

      <!-- File List -->
      <div class="divide-y divide-[#F0ECE4]">
        <div v-if="loadingFiles" class="py-12 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
          <Loader2 class="w-5 h-5 animate-spin text-blue-600" /> 正在读取...
        </div>
        <div v-else-if="files.length === 0" class="py-12 text-center text-slate-400 text-sm">文件夹为空</div>

        <div v-for="file in sortedFiles" :key="file.id" class="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FAF9F6] transition">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <input type="checkbox" :checked="selectedFileIds.includes(file.id)" class="w-4 h-4 rounded border-slate-300 text-blue-600 cursor-pointer" @change="toggleSelect(file.id)" />
            <div
              class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              :class="file.isDir ? 'bg-amber-100 text-amber-700' : file.isAdSuspect ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-600'"
            >
              <component :is="fileIcon(file)" class="w-4 h-4" />
            </div>

            <div class="min-w-0 flex-1" :class="file.isDir ? 'cursor-pointer' : ''" @click="file.isDir && enterFolder(file)">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="font-bold text-sm text-slate-900 break-all hover:text-blue-700">{{ file.name }}</span>
                <span v-if="file.isAdSuspect" class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">疑似广告：{{ file.adReason }}</span>
              </div>
              <div class="text-xs text-slate-400 mt-0.5">
                {{ file.isDir ? '文件夹' : formatBytes(file.sizeBytes) }} · {{ formatTimeAgo(file.updatedAt) }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" class="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500" title="预览 / 文件详情" @click="openFileInfoPreview(file)">
              <Eye v-if="!file.isDir" class="w-4 h-4" />
              <Info v-else class="w-4 h-4" />
            </button>
            <button type="button" class="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500" title="重命名" @click="renamingFile = file; renameSingleValue = file.name">
              <Edit3 class="w-4 h-4" />
            </button>
            <button v-if="file.isDir" type="button" class="px-3 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold" @click="enterFolder(file)">打开</button>
            <CheckCircle2 v-else-if="!file.isAdSuspect" class="w-4 h-4 text-emerald-500" />
          </div>
        </div>
      </div>
    </div>

    <!-- Single Rename Modal -->
    <div v-if="renamingFile" data-testid="single-rename-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs" @click.self="renamingFile = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-md shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-5 py-3.5 border-b border-[#EAE6DF] bg-[#FAF9F6]">
          <h3 class="font-extrabold text-sm sm:text-base text-slate-900 truncate min-w-0 flex-1">重命名文件</h3>
          <button
            type="button"
            class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
            aria-label="关闭重命名弹窗"
            @click="renamingFile = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5">
          <input v-model="renameSingleValue" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm" @keyup.enter="handleSingleRenameSubmit" />
        </div>
        <div class="panlema-modal-footer px-4 sm:px-5 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end gap-2">
          <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 text-xs font-bold" @click="renamingFile = null">取消</button>
          <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold" @click="handleSingleRenameSubmit">保存</button>
        </div>
      </div>
    </div>

    <!-- FileInfo & FilePreview Modal -->
    <div v-if="previewInfo" data-testid="file-preview-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="previewInfo = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">文件详情</h3>
            <p class="text-xs text-slate-300 truncate mt-0.5">{{ previewInfo.file.name }}</p>
          </div>
          <button
            type="button"
            data-testid="close-file-preview-modal-btn"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭文件预览弹窗"
            @click="previewInfo = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-6 space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4">
            <div class="min-w-0 break-words"><span class="text-slate-400">网盘：</span><strong>{{ previewInfo.accountName }}</strong></div>
            <div class="min-w-0 break-words"><span class="text-slate-400">大小：</span><strong>{{ previewInfo.file.isDir ? '目录' : formatBytes(previewInfo.file.sizeBytes) }}</strong></div>
            <div class="sm:col-span-2 min-w-0 break-all"><span class="text-slate-400">路径：</span><strong class="font-mono">{{ previewInfo.file.path }}</strong></div>
            <div class="min-w-0 break-all"><span class="text-slate-400">类型：</span><strong class="font-mono">{{ previewInfo.file.mimeType }}</strong></div>
            <div class="min-w-0 break-all"><span class="text-slate-400">校验值：</span><strong class="font-mono">{{ previewInfo.sha1Mock }}</strong></div>
          </div>

          <div v-if="previewInfo.previewType === 'text'" class="rounded-2xl bg-slate-900 text-emerald-300 p-4 text-xs font-mono whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
            {{ previewInfo.previewText }}
          </div>
          <div v-else-if="previewInfo.previewType === 'image' && previewInfo.previewImageUrl" class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 text-center space-y-2">
            <img
              :src="previewInfo.previewImageUrl"
              :alt="previewInfo.file.name"
              data-testid="file-preview-real-image"
              class="max-h-72 max-w-full mx-auto rounded-xl shadow-md object-contain bg-white"
            />
            <div class="text-xs font-bold text-emerald-700 break-all">{{ previewInfo.file.name }}</div>
          </div>
          <div v-else class="rounded-2xl bg-indigo-50/60 border border-indigo-200 p-5 text-center space-y-2">
            <Film v-if="previewInfo.previewType === 'video'" class="w-10 h-10 text-indigo-600 mx-auto" />
            <Image v-else-if="previewInfo.previewType === 'image'" class="w-10 h-10 text-amber-600 mx-auto" />
            <FileText v-else class="w-10 h-10 text-blue-600 mx-auto" />
            <div class="font-bold text-sm text-slate-900">可预览（{{ previewInfo.previewType.toUpperCase() }}）</div>
            <p class="text-xs text-slate-500">可在「设置 · 分类与关于」更换播放器。</p>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button
            type="button"
            class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
            @click="previewInfo = null"
          >
            关闭
          </button>
        </div>
      </div>
    </div>

    <AddAccountModal :visible="showAddModal" @close="showAddModal = false" @created="loadAccounts" />
    <RenamePreviewModal :visible="showRenameModal" :items="renamePreviewItems" :loading="busyAction === 'rename-apply'" @close="showRenameModal = false" @confirm="handleConfirmRename" />
    <CrossTransferModal :visible="showCrossModal" :source-account="activeAccount" :all-accounts="accounts" :selected-count="selectedFileIds.length" :loading="busyAction === 'cross'" :submitted-job="submittedCrossJob" @close="handleCloseCrossModal" @confirm="handleConfirmCrossTransfer" @go-center="handleGoCrossTransferCenter" />
  </div>
</template>
