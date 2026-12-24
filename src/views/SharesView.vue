<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { DriveType, PushDraftPayload, ShareRecord } from '@shared/types';
import { api } from '@/api/client';
import { isAndroidNative, nativeShareContent } from '@/mobile-engine/nativeBridge';
import { DRIVE_LIST, DRIVE_MAP, formatBytes, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  SearchCheck,
  Bandage,
  Copy,
  Trash2,
  Eye,
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Link2,
  FolderOpen,
  FileSpreadsheet,
  FileText,
  X,
  Folder,
  Send,
  Smartphone,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToPush', draft: PushDraftPayload): void;
  (e: 'sendToMobileExpress', draft: PushDraftPayload): void;
}>();

const toast = useToast();
const { hideDemoData, hasRealAccounts, refreshWorkspaceMode, toggleShowDemoSandbox } = useWorkspaceMode();

const rawShares = ref<ShareRecord[]>([]);
const loading = ref(false);
const checkingAll = ref(false);
const repairingId = ref('');

const statusFilter = ref<'all' | 'valid' | 'expired'>('all');
const driveFilter = ref<'all' | DriveType>('all');

const shares = computed(() =>
  hideDemoData.value ? rawShares.value.filter((s) => !s.isSandbox) : rawShares.value
);

const hiddenDemoCount = computed(() =>
  hideDemoData.value ? rawShares.value.filter((s) => s.isSandbox).length : 0
);

const summary = computed(() => ({
  total: shares.value.length,
  valid: shares.value.filter((s) => s.status === 'valid' || s.status === 'need_code').length,
  expired: shares.value.filter((s) => s.status === 'expired').length,
}));

// ShareDirBrowse Modal
const browseModal = ref<{
  title: string;
  shareUrl: string;
  passcode: string;
  targetDirPath: string;
  files: Array<{ id: string; name: string; isDir: boolean; sizeBytes: number; path: string }>;
} | null>(null);

const filteredShares = computed(() => {
  return shares.value.filter((s) => {
    if (statusFilter.value === 'expired' && s.status !== 'expired') return false;
    if (statusFilter.value === 'valid' && s.status === 'expired') return false;
    if (driveFilter.value !== 'all' && s.driveType !== driveFilter.value) return false;
    return true;
  });
});

async function loadShares() {
  loading.value = true;
  try {
    const [, res] = await Promise.all([refreshWorkspaceMode(), api.getShares()]);
    rawShares.value = res.shares;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loading.value = false;
  }
}

async function handleCheckAll() {
  checkingAll.value = true;
  try {
    const res = await api.checkAllShares();
    rawShares.value = res.shares;
    if (summary.value.expired > 0) toast.info(res.message);
    else toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    checkingAll.value = false;
  }
}

async function handleRepair(share: ShareRecord) {
  repairingId.value = share.id;
  try {
    const res = await api.repairShare(share.id);
    toast.success(res.message);
    await loadShares();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    repairingId.value = '';
  }
}

async function handleBrowseShare(share: ShareRecord) {
  try {
    browseModal.value = await api.browseShareDir(share.id);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleExport(format: 'csv' | 'txt') {
  try {
    const res = await api.exportShares(format, statusFilter.value);
    if (isAndroidNative()) {
      await nativeShareContent({
        title: `导出 ${res.count} 条分享链接 (${format.toUpperCase()})`,
        text: res.content,
      });
      toast.success(`已复制并拉起系统分享（共 ${res.count} 条 ${format.toUpperCase()}）！`);
      return;
    }
    const blob = new Blob([res.content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `panlema-shares-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`已导出 ${res.count} 条分享链接为 ${format.toUpperCase()} 文件！`);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleDelete(share: ShareRecord) {
  const cancelRemote = !share.isSandbox && share.driveType === 'quark' && Boolean(share.remoteShareId);
  const res = await api.deleteShare(share.id, cancelRemote);
  toast.success(
    res.remoteCancelled
      ? '已同步取消夸克云端分享并移除本地记录'
      : '已从链接管家中删除这条记录'
  );
  await loadShares();
}

async function copyShare(share: ShareRecord) {
  const text = `${share.title}\n链接：${share.shareUrl}${share.passcode ? `  提取码：${share.passcode}` : ''}`;
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制分享链接和提取码！');
  } catch {
    toast.info(text);
  }
}

function buildShareDraft(share: ShareRecord): PushDraftPayload {
  return {
    title: share.title,
    content: `🔥【纯净无广告】${share.title}\n\n🔗 网盘直达：${share.shareUrl}${share.passcode ? `\n🔑 提取码：${share.passcode}` : ''}\n\n💡 建议先转存到自己网盘再观看，防止和谐失效～`,
    shareUrl: share.shareUrl,
    passcode: share.passcode,
    driveType: share.driveType,
    sourceType: 'share',
    sourceId: share.id,
  };
}

function sendShareToPush(share: ShareRecord) {
  emit('sendToPush', buildShareDraft(share));
}

function sendShareToMobileExpress(share: ShareRecord) {
  emit('sendToMobileExpress', buildShareDraft(share));
}

onMounted(() => {
  void loadShares();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto">
    <PageGuideBanner
      page-key="shares"
      purpose="统一管理你生成的全部分享链接，支持一键全量测活、在线浏览分享内目录结构、红灯失效一键补链与 CSV/文本批量导出。"
      :steps="['点右上角「一键全量查链接挂了没」批量测活', '失效链接自动标红置顶，点右侧「一键补链」立刻生成新链', '点「浏览目录」可在线检查分享内容，点上方按钮可导出 CSV/TXT']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">分享管理与链接测活</h1>
        <p class="text-sm text-slate-500 mt-1">
          支持链接测活（LinkManage）、分享内目录浏览（ShareDirBrowse）、一键补链与 CSV/文本导出。
        </p>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="handleExport('csv')">
          <FileSpreadsheet class="w-4 h-4 text-emerald-600" /> 导出 CSV
        </button>
        <button type="button" class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="handleExport('txt')">
          <FileText class="w-4 h-4 text-blue-600" /> 导出文本
        </button>
        <button
          type="button"
          data-testid="check-all-shares-btn"
          :disabled="checkingAll"
          class="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-extrabold text-sm shadow-lg shadow-blue-600/20 transition shrink-0"
          @click="handleCheckAll"
        >
          <Loader2 v-if="checkingAll" class="w-4 h-4 animate-spin" />
          <SearchCheck v-else class="w-4 h-4" />
          {{ checkingAll ? '正在逐条测活...' : '🔍 一键全量测活' }}
        </button>
      </div>
    </div>

    <!-- Summary Cards -->
    <div class="grid grid-cols-3 gap-3 sm:gap-4">
      <div class="studio-card p-4 sm:p-5 cursor-pointer" @click="statusFilter = 'all'">
        <div class="text-xs font-bold text-slate-500">全部链接</div>
        <div class="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">{{ summary.total }}</div>
      </div>
      <div class="studio-card p-4 sm:p-5 border-emerald-200 bg-emerald-50/35 cursor-pointer" @click="statusFilter = 'valid'">
        <div class="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-500" /> 绿灯有效
        </div>
        <div class="text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1">{{ summary.valid }}</div>
      </div>
      <div class="studio-card p-4 sm:p-5 cursor-pointer" :class="summary.expired > 0 ? 'border-rose-300 bg-rose-50/45' : ''" @click="statusFilter = 'expired'">
        <div class="text-xs font-bold flex items-center gap-1.5" :class="summary.expired > 0 ? 'text-rose-700' : 'text-slate-500'">
          <span class="w-2.5 h-2.5 rounded-full" :class="summary.expired > 0 ? 'bg-rose-500 animate-pulse' : 'bg-slate-300'" /> 红灯失效（待补链）
        </div>
        <div class="text-2xl sm:text-3xl font-extrabold mt-1" :class="summary.expired > 0 ? 'text-rose-600' : 'text-slate-900'">{{ summary.expired }}</div>
      </div>
    </div>

    <!-- Filters Bar -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex gap-1.5">
        <button v-for="st in [{ id: 'all', l: '全部' }, { id: 'valid', l: '仅绿灯有效' }, { id: 'expired', l: '仅红灯失效' }]" :key="st.id" type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="statusFilter === st.id ? 'bg-slate-900 text-white' : 'bg-white border border-[#EAE6DF] text-slate-600'" @click="statusFilter = st.id as any">
          {{ st.l }}
        </button>
      </div>
      <select v-model="driveFilter" class="px-3 py-1.5 rounded-xl border border-[#EAE6DF] bg-white text-xs font-bold">
        <option value="all">全部网盘</option>
        <option v-for="d in DRIVE_LIST" :key="d.type" :value="d.type">{{ d.name }}</option>
      </select>
    </div>

    <div v-if="loading" class="studio-card p-12 text-center text-slate-400 text-sm">正在读取你的分享链接...</div>
    <div v-else-if="filteredShares.length === 0" class="studio-card p-12 text-center space-y-2.5">
      <Link2 class="w-10 h-10 text-slate-300 mx-auto" />
      <div class="font-bold text-slate-700">
        {{ hiddenDemoCount > 0 ? '当前真实账号还没有生成过分享链接' : '当前筛选下暂无分享记录' }}
      </div>
      <p v-if="hiddenDemoCount > 0" class="text-xs text-slate-500">
        在「我的网盘」或「一键转链」生成真实分享后会自动出现在这里（已自动隐藏 {{ hiddenDemoCount }} 条体验沙盒演示分享）
      </p>
      <button
        v-if="hasRealAccounts && hiddenDemoCount > 0"
        type="button"
        class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-600"
        @click="toggleShowDemoSandbox"
      >
        临时显示体验沙盒分享
      </button>
    </div>

    <div v-else class="space-y-3" data-testid="shares-list">
      <div
        v-for="share in filteredShares"
        :key="share.id"
        class="studio-card p-4 sm:p-5 transition"
        :class="share.status === 'expired' ? 'border-2 border-rose-300 bg-rose-50/35' : ''"
      >
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="space-y-2 min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold" :class="share.status === 'expired' ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'">
                <AlertTriangle v-if="share.status === 'expired'" class="w-3.5 h-3.5" />
                <CheckCircle2 v-else class="w-3.5 h-3.5" />
                {{ share.status === 'expired' ? '红灯已失效' : '绿灯有效' }}
              </span>
              <span class="px-2.5 py-0.5 rounded-lg border text-xs font-bold" :class="[DRIVE_MAP[share.driveType]?.badgeBg, DRIVE_MAP[share.driveType]?.badgeText]">
                {{ DRIVE_MAP[share.driveType]?.name || share.driveType }}
              </span>
              <h3 class="font-extrabold text-slate-900 text-base break-words">{{ share.title }}</h3>
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm">
              <span class="font-mono font-semibold text-blue-700 break-all">{{ share.shareUrl }}</span>
              <span v-if="share.passcode" class="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-100 text-blue-800 font-bold text-xs">提取码：{{ share.passcode }}</span>
            </div>

            <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span v-if="!share.isSandbox && share.driveType === 'quark'" class="flex items-center gap-1" title="夸克网盘官方后台仅统计转存次数，不统计普通浏览次数">
                <Eye class="w-3.5 h-3.5" /> 浏览：夸克官方不统计
              </span>
              <span v-else class="flex items-center gap-1"><Eye class="w-3.5 h-3.5" /> 浏览 {{ share.viewsCount }}</span>
              <span class="flex items-center gap-1"><Download class="w-3.5 h-3.5" /> 转存 {{ share.savesCount }}</span>
              <span>上次检查：{{ formatTimeAgo(share.lastCheckedAt) }}</span>
              <span :class="share.status === 'expired' ? 'text-rose-600 font-semibold' : 'text-slate-500'">{{ share.statusMessage }}</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap">
            <button v-if="share.status === 'expired'" type="button" :data-testid="`repair-share-${share.id}`" :disabled="repairingId === share.id" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-600/20" @click="handleRepair(share)">
              <Loader2 v-if="repairingId === share.id" class="w-4 h-4 animate-spin" />
              <Bandage v-else class="w-4 h-4" /> 一键补链
            </button>
            <button type="button" :data-testid="`share-send-express-${share.id}`" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs shadow-xs" @click="sendShareToMobileExpress(share)">
              <Smartphone class="w-3.5 h-3.5" /> 📱 手机 2 步极速发
            </button>
            <button type="button" :data-testid="`share-send-push-${share.id}`" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white font-extrabold text-xs shadow-xs" @click="sendShareToPush(share)">
              <Send class="w-3.5 h-3.5" /> 🚀 送去多平台发帖
            </button>
            <button type="button" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs" @click="handleBrowseShare(share)">
              <FolderOpen class="w-3.5 h-3.5" /> 浏览目录
            </button>
            <button type="button" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-bold text-xs" @click="copyShare(share)">
              <Copy class="w-3.5 h-3.5" /> 复制
            </button>
            <button type="button" class="p-2 rounded-xl bg-white hover:bg-rose-50 border border-[#DFDBD2] text-slate-400 hover:text-rose-600" @click="handleDelete(share)">
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ShareDirBrowse Modal -->
    <div v-if="browseModal" data-testid="share-browse-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="browseModal = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">分享目录在线浏览</h3>
            <p class="text-xs text-slate-300 truncate mt-0.5">{{ browseModal.title }} · {{ browseModal.targetDirPath }}</p>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭分享目录浏览弹窗"
            @click="browseModal = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5 divide-y divide-[#F0ECE4]">
          <div v-for="f in browseModal.files" :key="f.id" class="py-2.5 flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <Folder v-if="f.isDir" class="w-4 h-4 text-amber-600 shrink-0" />
              <FileText v-else class="w-4 h-4 text-slate-500 shrink-0" />
              <span class="font-bold text-slate-800 truncate">{{ f.name }}</span>
            </div>
            <span class="text-slate-400 shrink-0">{{ f.isDir ? '目录' : formatBytes(f.sizeBytes) }}</span>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="browseModal = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
