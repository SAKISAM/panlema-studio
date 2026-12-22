<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ResourceLibrary, SmartOrganizePlanItem } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import ShareBatchScrapeModal from '@/components/ShareBatchScrapeModal.vue';
import {
  Sparkles,
  Bot,
  FolderTree,
  Film,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Folder,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const libraries = ref<ResourceLibrary[]>([]);
const accountId = ref('');
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const directories = ref<Array<{ id: string; name: string; path: string }>>([]);
const loadingDirs = ref(false);
const checkedTargetDir = ref<{ id: string; name: string; path: string } | null>(null);

const scanning = ref(false);
const applying = ref(false);
const engineUsed = ref<'llm' | 'local'>('local');
const plan = ref<SmartOrganizePlanItem[]>([]);
const adSkipped = ref(0);
const showScrapeModal = ref(false);

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const selectedDir = computed(() => checkedTargetDir.value || currentCrumb.value);
const selectedCount = computed(() => plan.value.filter((p) => p.selected).length);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadInitial() {
  const [, libRes] = await Promise.all([refreshWorkspaceMode(), api.getLibraries()]);
  libraries.value = libRes.libraries;
  accountId.value = pickPreferredAccount(accounts.value)?.id || '';
}

async function loadDirs(parentId = currentCrumb.value.id, parentPath = currentCrumb.value.path) {
  if (!accountId.value) return;
  loadingDirs.value = true;
  try {
    const res = await api.listDirectories(accountId.value, parentId, parentPath);
    directories.value = res.directories;
    plan.value = [];
  } catch {
    directories.value = [];
  } finally {
    loadingDirs.value = false;
  }
}

async function enterFolder(dir: { id: string; name: string; path: string }) {
  breadcrumbs.value.push({ id: dir.id, name: dir.name, path: dir.path });
  checkedTargetDir.value = null;
  await loadDirs(dir.id, dir.path);
}

async function jumpToCrumb(index: number) {
  breadcrumbs.value = breadcrumbs.value.slice(0, index + 1);
  checkedTargetDir.value = null;
  const target = breadcrumbs.value[index];
  await loadDirs(target.id, target.path);
}

async function goUpFolder() {
  if (breadcrumbs.value.length <= 1) return;
  await jumpToCrumb(breadcrumbs.value.length - 2);
}

function toggleTargetFolder(dir: { id: string; name: string; path: string }) {
  if (checkedTargetDir.value?.id === dir.id) {
    checkedTargetDir.value = null;
  } else {
    checkedTargetDir.value = dir;
  }
}

watch(accountId, () => {
  breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
  checkedTargetDir.value = null;
  void loadDirs('root', '/');
});

async function handleScan() {
  if (!requireVipAction('AI 智能整理与影视刮削')) return;
  scanning.value = true;
  try {
    const res = await api.scanSmartOrganize({
      accountId: accountId.value,
      parentId: selectedDir.value.id,
      path: selectedDir.value.path,
    });
    plan.value = res.plan;
    engineUsed.value = res.engineUsed;
    adSkipped.value = res.adSkipped;
    toast.success(res.message);
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    scanning.value = false;
  }
}

async function handleApply() {
  if (!requireVipAction('AI 智能整理与影视刮削')) return;
  const chosen = plan.value.filter((p) => p.selected);
  if (chosen.length === 0) {
    toast.error('请至少勾选一项整理方案');
    return;
  }
  applying.value = true;
  try {
    const res = await api.applySmartOrganize(accountId.value, chosen);
    toast.success(res.message);
    plan.value = [];
    await loadDirs();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    applying.value = false;
  }
}

onMounted(async () => {
  await loadInitial();
  await loadDirs();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="smart-organize-view">
    <PageGuideBanner
      page-key="smart_organize"
      purpose="自动扫描杂乱网盘目录，用内置高精度智能引擎（或你自配的 DeepSeek / Qwen 大模型）输出「分类归档 + 规范重命名」方案，确认后一键整理。"
      :steps="['选择需要整理的网盘账号和目录', '点「扫描并生成整理方案」预览每个文件的目标分类目录与新名字', '勾选确认无误后，点「一键执行智能整理」']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">AI 智能整理与影视刮削（SmartOrganize）</h1>
        <p class="text-sm text-slate-500 mt-1">基础整理 0 依赖（未填大模型 Key 自动走内置高精度本地智能引擎），可选配 OpenAI 兼容模型与 TMDB 刮削。</p>
      </div>

      <button
        type="button"
        data-testid="smart-organize-open-scrape-btn"
        class="px-4 py-2.5 rounded-2xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-md shadow-purple-600/20 shrink-0"
        @click="showScrapeModal = true"
      >
        <Film class="w-4 h-4 text-amber-300" />
        批量影视刮削（海报/评分）
      </button>
    </div>

    <section class="studio-card p-5 space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">当前锁定整理目录</label>
          <div class="px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 text-xs font-mono font-bold text-indigo-800 truncate">
            {{ selectedDir.path }}
          </div>
        </div>

        <div class="md:col-span-3">
          <button
            type="button"
            data-testid="smart-organize-scan-btn"
            :disabled="scanning"
            class="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/20"
            @click="handleScan"
          >
            <Loader2 v-if="scanning" class="w-4 h-4 animate-spin" />
            <Bot v-else class="w-4 h-4" />
            生成智能整理方案
          </button>
        </div>
      </div>

      <!-- Hierarchical Folder Explorer with Breadcrumbs -->
      <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2.5" data-testid="smart-organize-explorer">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="smart-organize-breadcrumbs">
            <button
              type="button"
              data-testid="smart-organize-up-btn"
              :disabled="breadcrumbs.length <= 1 || loadingDirs"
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
                :class="idx === breadcrumbs.length - 1 ? 'bg-indigo-100 text-indigo-800' : 'text-slate-600 hover:bg-white'"
                @click="jumpToCrumb(idx)"
              >
                {{ crumb.name }}
              </button>
            </template>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <span class="text-slate-500">点击文件夹名进入子目录，左侧勾选框指定整理目录</span>
            <button
              type="button"
              class="p-1.5 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50"
              title="刷新目录"
              @click="loadDirs()"
            >
              <RefreshCw class="w-3.5 h-3.5" :class="loadingDirs ? 'animate-spin' : ''" />
            </button>
          </div>
        </div>

        <div v-if="loadingDirs" class="py-5 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 class="w-4 h-4 animate-spin text-indigo-600" /> 正在读取子文件夹...
        </div>
        <div v-else-if="directories.length === 0" class="py-4 text-center text-xs text-slate-400">
          当前目录下暂无更深层级子文件夹，可直接点击上方「生成智能整理方案」分析 {{ currentCrumb.path }}
        </div>
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-0.5">
          <div
            v-for="d in directories"
            :key="d.id"
            class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 bg-white text-xs transition"
            :class="checkedTargetDir?.id === d.id ? 'border-indigo-400 bg-indigo-50/40' : 'border-[#EAE6DF] hover:border-blue-300'"
          >
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <input
                type="checkbox"
                :checked="checkedTargetDir?.id === d.id"
                class="rounded text-indigo-600 shrink-0 cursor-pointer"
                @change="toggleTargetFolder(d)"
              />
              <button
                type="button"
                class="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:text-blue-700"
                @click="enterFolder(d)"
              >
                <Folder class="w-4 h-4 text-amber-500 shrink-0" />
                <span class="font-bold text-slate-800 hover:text-blue-700 truncate">{{ d.name }}</span>
              </button>
            </div>
            <button
              type="button"
              class="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-600 hover:text-blue-700 font-bold text-[11px] shrink-0"
              @click="enterFolder(d)"
            >
              进入
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Organize Plan Table -->
    <section v-if="plan.length > 0" class="studio-card overflow-hidden">
      <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 text-sm font-extrabold text-slate-900">
          <Sparkles class="w-4 h-4 text-indigo-600" />
          共生成 {{ plan.length }} 项整理方案（引擎：{{ engineUsed === 'llm' ? '自定义 AI 大模型' : '内置高精度本地智能规则引擎' }} · 已跳过 {{ adSkipped }} 个广告）
        </div>
        <button
          type="button"
          data-testid="smart-organize-apply-btn"
          :disabled="applying || selectedCount === 0"
          class="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-xs inline-flex items-center gap-1.5"
          @click="handleApply"
        >
          <Loader2 v-if="applying" class="w-4 h-4 animate-spin" />
          <CheckCircle2 v-else class="w-4 h-4" />
          一键执行整理（{{ selectedCount }} 项）
        </button>
      </div>

      <div class="divide-y divide-[#F0ECE4]">
        <label v-for="item in plan" :key="item.fileId" class="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center gap-2.5 text-xs hover:bg-indigo-50/20 cursor-pointer">
          <div class="flex items-center gap-2.5 flex-1 min-w-0">
            <input v-model="item.selected" type="checkbox" class="rounded text-indigo-600" />
            <div class="min-w-0">
              <div class="font-bold text-slate-900 break-all">{{ item.originalName }}</div>
              <div class="text-[11px] text-slate-400 font-mono truncate">原路径：{{ item.originalPath }}</div>
            </div>
          </div>

          <ArrowRight class="w-4 h-4 text-slate-400 shrink-0 hidden lg:block" />

          <div class="flex-1 min-w-0 space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold inline-flex items-center gap-1">
                <FolderTree class="w-3 h-3" /> {{ item.suggestedFolder }}
              </span>
              <span class="font-extrabold text-emerald-700 break-all">{{ item.suggestedName }}</span>
            </div>
            <div class="text-[11px] text-slate-500">{{ item.reason }}</div>
          </div>
        </label>
      </div>
    </section>

    <ShareBatchScrapeModal
      :visible="showScrapeModal"
      :libraries="libraries"
      @close="showScrapeModal = false"
    />
  </div>
</template>
