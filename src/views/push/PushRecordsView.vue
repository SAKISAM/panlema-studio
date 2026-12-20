<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { PushAccount, PushRecord } from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_LIST, PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Search,
  RefreshCw,
  RotateCcw,
  SearchCheck,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Clock,
} from 'lucide-vue-next';

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();

const rawRecords = ref<PushRecord[]>([]);
const rawAccounts = ref<PushAccount[]>([]);

const records = computed(() =>
  hideDemoData.value ? rawRecords.value.filter((r) => r.mode === 'real') : rawRecords.value
);
const accounts = computed(() =>
  hideDemoData.value ? rawAccounts.value.filter((a) => a.mode === 'real') : rawAccounts.value
);
const summary = computed(() => ({
  total: records.value.length,
  success: records.value.filter((r) => r.status === 'success').length,
  failed: records.value.filter((r) => r.status === 'failed').length,
  pending: records.value.filter((r) => r.status === 'pending').length,
}));

const platformFilter = ref('all');
const accountFilter = ref('all');
const statusFilter = ref('all');
const keyword = ref('');
const loading = ref(false);
const busyId = ref('');

async function loadRecords() {
  loading.value = true;
  try {
    const [, recRes, accRes] = await Promise.all([
      refreshWorkspaceMode(),
      pushApi.getRecords({
        platform: platformFilter.value,
        accountId: accountFilter.value,
        status: statusFilter.value,
        q: keyword.value,
      }),
      rawAccounts.value.length ? Promise.resolve({ accounts: rawAccounts.value }) : pushApi.getAccounts(),
    ]);
    rawRecords.value = recRes.records;
    rawAccounts.value = accRes.accounts;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loading.value = false;
  }
}

async function handleRepublish(rec: PushRecord) {
  busyId.value = rec.id;
  try {
    const res = await pushApi.republishRecord(rec.id, rec.mode);
    toast.success(res.message);
    await loadRecords();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyId.value = '';
  }
}

async function handleCheckPost(rec: PushRecord) {
  busyId.value = rec.id;
  try {
    const res = await pushApi.checkPost({ recordId: rec.id });
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
    await loadRecords();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyId.value = '';
  }
}

async function handleDelete(rec: PushRecord) {
  await pushApi.deleteRecord(rec.id);
  toast.success('已删除该条发帖记录');
  await loadRecords();
}

onMounted(() => {
  void loadRecords();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-records-view">
    <PageGuideBanner
      page-key="push_records"
      purpose="全平台历史发帖记录明细：按平台、账号、成功/失败状态和关键词快速检索，查看返回帖子链接或失败原因，并支持一键测活与重新发布！"
      :steps="['使用上方筛选栏快速定位某个平台或失败记录', '对已发布帖子点「测活」实时验证链接是否被删帖', '遇到失败记录修复账号后，点右侧「一键重发」立刻补发']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">发帖记录明细</h1>
        <p class="text-sm text-slate-500 mt-1">共 {{ summary.total }} 条记录（成功 {{ summary.success }} · 失败 {{ summary.failed }} · 待发 {{ summary.pending }}）</p>
      </div>
      <button type="button" class="px-4 py-2 rounded-xl bg-white border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 shrink-0" @click="loadRecords">
        <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" /> 刷新列表
      </button>
    </div>

    <!-- Filters -->
    <section class="studio-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
      <div class="lg:col-span-4 relative">
        <Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          v-model="keyword"
          type="text"
          placeholder="搜索帖子标题、账号名、板块或失败原因..."
          class="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs"
          @keyup.enter="loadRecords"
        />
      </div>
      <select v-model="platformFilter" class="lg:col-span-3 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" @change="loadRecords">
        <option value="all">全部 6 大平台</option>
        <option v-for="p in PUSH_PLATFORM_LIST" :key="p.id" :value="p.id">{{ p.emoji }} {{ p.name }}</option>
      </select>
      <select v-model="accountFilter" class="lg:col-span-3 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" @change="loadRecords">
        <option value="all">全部账号</option>
        <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
      </select>
      <select v-model="statusFilter" class="lg:col-span-2 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" @change="loadRecords">
        <option value="all">全部状态</option>
        <option value="success">成功</option>
        <option value="failed">失败</option>
        <option value="pending">待发</option>
      </select>
    </section>

    <!-- Records List -->
    <div class="space-y-3" data-testid="push-records-list">
      <div v-for="rec in records" :key="rec.id" class="studio-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3" :class="rec.status === 'failed' ? 'border-rose-200 bg-rose-50/25' : ''">
        <div class="space-y-1.5 min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1"
              :class="rec.status === 'success' ? 'bg-emerald-100 text-emerald-800' : rec.status === 'failed' ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-800'"
            >
              <CheckCircle2 v-if="rec.status === 'success'" class="w-3 h-3" />
              <AlertTriangle v-else-if="rec.status === 'failed'" class="w-3 h-3" />
              <Clock v-else class="w-3 h-3" />
              {{ rec.status === 'success' ? '发布成功' : rec.status === 'failed' ? '发布失败' : '待发' }}
            </span>
            <span class="px-2 py-0.5 rounded-lg border text-[11px] font-bold" :class="[PUSH_PLATFORM_MAP[rec.platform]?.badgeBg, PUSH_PLATFORM_MAP[rec.platform]?.badgeText]">
              {{ PUSH_PLATFORM_MAP[rec.platform]?.emoji }} {{ PUSH_PLATFORM_MAP[rec.platform]?.name }}
            </span>
            <span class="text-xs font-semibold text-slate-500">{{ rec.accountName }} · {{ rec.targetBoard }}</span>
            <span class="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-500">{{ rec.mode === 'dry_run' ? '演练' : '实发' }}</span>
          </div>

          <div class="font-extrabold text-sm text-slate-900 break-words">{{ rec.title }}</div>

          <div v-if="rec.postUrl" class="text-xs font-mono text-blue-700 break-all">
            返回链接：{{ rec.postUrl }}
            <span v-if="rec.checkStatus === 'alive'" class="ml-2 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-sans font-bold text-[11px]">✓ 测活正常</span>
            <span v-else-if="rec.checkStatus === 'dead'" class="ml-2 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-sans font-bold text-[11px]">✗ 链接异常</span>
          </div>
          <div v-if="rec.errorMessage" class="text-xs text-rose-600 font-semibold">失败原因：{{ rec.errorMessage }}</div>
          <div class="text-[11px] text-slate-400">发送时间：{{ formatTimeAgo(rec.createdAt) }}</div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button v-if="rec.postUrl" type="button" :disabled="busyId === rec.id" class="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold inline-flex items-center gap-1" @click="handleCheckPost(rec)">
            <SearchCheck class="w-3.5 h-3.5" /> 测活
          </button>
          <button type="button" :disabled="busyId === rec.id" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1" @click="handleRepublish(rec)">
            <RotateCcw class="w-3.5 h-3.5" /> 一键重发
          </button>
          <button type="button" class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-400 hover:text-rose-600" @click="handleDelete(rec)">
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
