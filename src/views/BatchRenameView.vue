<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { RenamePreviewItem } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Wand2,
  Eye,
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
const accountId = ref('');
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const directories = ref<Array<{ id: string; name: string; path: string }>>([]);
const loadingDirs = ref(false);
const checkedTargetDir = ref<{ id: string; name: string; path: string } | null>(null);
const recursive = ref(true);

// 5 Composable Rename Rules
const applyCleanRules = ref(true);
const findText = ref('');
const replaceText = ref('');
const regexPattern = ref('');
const regexReplacement = ref('');
const prefix = ref('');
const suffix = ref('');
const normalizeEpisode = ref(true);
const episodeSeason = ref(1);

const previewing = ref(false);
const executing = ref(false);
const previewItems = ref<RenamePreviewItem[]>([]);
const selectedIds = ref<string[]>([]);

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const selectedDir = computed(() => checkedTargetDir.value || currentCrumb.value);
const changedItems = computed(() => previewItems.value.filter((p) => p.changed));

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadAccounts() {
  await refreshWorkspaceMode();
  accountId.value = pickPreferredAccount(accounts.value)?.id || '';
}

async function loadDirs(parentId = currentCrumb.value.id, parentPath = currentCrumb.value.path) {
  if (!accountId.value) return;
  loadingDirs.value = true;
  try {
    const res = await api.listDirectories(accountId.value, parentId, parentPath);
    directories.value = res.directories;
    previewItems.value = [];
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

async function handlePreview() {
  if (!accountId.value) return;
  previewing.value = true;
  try {
    const res = await api.previewBatchRename({
      accountId: accountId.value,
      parentId: selectedDir.value.id,
      path: selectedDir.value.path,
      recursive: recursive.value,
      applyCleanRules: applyCleanRules.value,
      findText: findText.value,
      replaceText: replaceText.value,
      regexPattern: regexPattern.value,
      regexReplacement: regexReplacement.value,
      prefix: prefix.value,
      suffix: suffix.value,
      normalizeEpisode: normalizeEpisode.value,
      episodeSeason: episodeSeason.value,
    });
    previewItems.value = res.preview;
    selectedIds.value = res.preview.filter((p) => p.changed).map((p) => p.fileId);
    toast.info(`已生成对照表：共 ${res.totalCount} 项，其中 ${res.changedCount} 项将发生改名`);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    previewing.value = false;
  }
}

async function handleExecute() {
  if (!requireVipAction('批量重命名工作台')) return;
  const toApply = previewItems.value.filter((p) => p.changed && selectedIds.value.includes(p.fileId));
  if (toApply.length === 0) {
    toast.error('没有勾选发生变化的改名项');
    return;
  }
  executing.value = true;
  try {
    const res = await api.executeBatchRename(
      accountId.value,
      toApply.map((i) => ({
        fileId: i.fileId,
        filePath: i.filePath,
        newName: i.newName,
        originalName: i.originalName,
      }))
    );
    toast.success(res.message);
    await handlePreview();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    executing.value = false;
  }
}

onMounted(async () => {
  await loadAccounts();
  await loadDirs();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="batch-rename-view">
    <PageGuideBanner
      page-key="batch_rename"
      purpose="独立专业批量重命名工作台：自由组合 5 种改名规则（去广告词、查找替换、正则、前缀后缀、剧集 S01E01 规范化），先看对照表再执行。"
      :steps="['选择网盘与目标文件夹', '勾选或填写需要组合生效的 5 类重命名规则', '点「生成改名前/后对照表」检查无误后，再一键执行改名']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">批量重命名工作台（BatchRename）</h1>
      <p class="text-sm text-slate-500 mt-1">5 大专业规则自由串联，所见即所得对照预览，绝不盲改文件名。</p>
    </div>

    <section class="studio-card p-5 sm:p-6 space-y-5">
      <!-- Target Selector -->
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1">网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>
        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">当前重命名目标目录</label>
          <div class="px-3.5 py-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 text-xs font-mono font-bold text-indigo-800 truncate">
            {{ selectedDir.path }}
          </div>
        </div>
        <div class="md:col-span-3 flex items-center justify-end gap-3">
          <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <input v-model="recursive" type="checkbox" class="rounded text-indigo-600" /> 包含子目录
          </label>
        </div>
      </div>

      <!-- Hierarchical Folder Explorer with Breadcrumbs -->
      <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2.5" data-testid="batch-rename-explorer">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="batch-rename-breadcrumbs">
            <button
              type="button"
              data-testid="batch-rename-up-btn"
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
            <span class="text-slate-500">点击文件夹名进入子目录，左侧勾选框指定目标目录</span>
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
          当前目录下暂无更深层级子文件夹，可直接预览 {{ currentCrumb.path }} 的改名对照表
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

      <!-- 5 Composable Rules Grid -->
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
          <label class="flex items-center gap-2 font-extrabold text-xs text-indigo-800 cursor-pointer">
            <input v-model="applyCleanRules" type="checkbox" class="rounded text-indigo-600" />
            规则 1 · 自动清除广告词与水印
          </label>
          <p class="text-[11px] text-slate-500">自动去掉【公众号】【免费领】、加V:xxx、网址前缀等常见别人水印。</p>
        </div>

        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
          <div class="font-extrabold text-xs text-slate-800">规则 2 · 普通查找与替换</div>
          <div class="grid grid-cols-2 gap-2">
            <input v-model="findText" type="text" placeholder="查找文字" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs" />
            <input v-model="replaceText" type="text" placeholder="替换为" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs" />
          </div>
        </div>

        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
          <div class="font-extrabold text-xs text-slate-800">规则 3 · 正则表达式替换</div>
          <div class="grid grid-cols-2 gap-2">
            <input v-model="regexPattern" type="text" placeholder="正则如 _\d+p" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs font-mono" />
            <input v-model="regexReplacement" type="text" placeholder="替换结果" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs" />
          </div>
        </div>

        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
          <div class="font-extrabold text-xs text-slate-800">规则 4 · 添加统一前缀 / 后缀</div>
          <div class="grid grid-cols-2 gap-2">
            <input v-model="prefix" type="text" placeholder="前缀如 [4K]" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs" />
            <input v-model="suffix" type="text" placeholder="后缀如 _纯净版" class="px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] bg-white text-xs" />
          </div>
        </div>

        <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-2">
          <label class="flex items-center gap-2 font-extrabold text-xs text-indigo-800 cursor-pointer">
            <input v-model="normalizeEpisode" type="checkbox" class="rounded text-indigo-600" />
            规则 5 · 剧集编号规范化 (S01E01)
          </label>
          <div class="flex items-center gap-2 text-xs text-slate-600">
            <span>季数：S</span>
            <input v-model.number="episodeSeason" type="number" min="1" max="20" class="w-16 px-2 py-1 rounded-lg border border-[#DFDBD2] bg-white text-xs font-bold" />
            <span class="text-[11px] text-slate-400">第01集 → S01E01</span>
          </div>
        </div>

        <div class="rounded-2xl bg-indigo-50/70 border border-indigo-200 p-4 flex flex-col justify-center">
          <button
            type="button"
            data-testid="batch-rename-preview-btn"
            :disabled="previewing"
            class="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20"
            @click="handlePreview"
          >
            <Loader2 v-if="previewing" class="w-4 h-4 animate-spin" />
            <Eye v-else class="w-4 h-4" />
            生成改名前/后对照表
          </button>
        </div>
      </div>
    </section>

    <!-- Full Before / After Preview Table -->
    <section v-if="previewItems.length > 0" class="studio-card overflow-hidden">
      <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3">
        <div class="font-extrabold text-sm text-slate-900">
          预览对照表：共 {{ previewItems.length }} 个文件，其中 <span class="text-indigo-700">{{ changedItems.length }}</span> 项发生变化
        </div>
        <button
          v-if="changedItems.length > 0"
          type="button"
          data-testid="batch-rename-execute-btn"
          :disabled="executing || selectedIds.length === 0"
          class="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-sm"
          @click="handleExecute"
        >
          <Loader2 v-if="executing" class="w-4 h-4 animate-spin" />
          <Wand2 v-else class="w-4 h-4" />
          确认执行重命名（{{ selectedIds.length }} 项）
        </button>
      </div>

      <div class="divide-y divide-[#F0ECE4]">
        <div
          v-for="item in previewItems"
          :key="item.fileId"
          class="px-5 py-3 flex flex-col lg:flex-row lg:items-center gap-2 text-xs"
          :class="item.changed ? 'bg-indigo-50/20' : 'opacity-60'"
        >
          <div class="flex items-center gap-2.5 flex-1 min-w-0">
            <input
              v-if="item.changed"
              type="checkbox"
              :checked="selectedIds.includes(item.fileId)"
              class="rounded text-indigo-600"
              @change="selectedIds.includes(item.fileId) ? (selectedIds = selectedIds.filter((x) => x !== item.fileId)) : selectedIds.push(item.fileId)"
            />
            <CheckCircle2 v-else class="w-4 h-4 text-slate-300 shrink-0" />
            <span class="break-all" :class="item.changed ? 'line-through text-rose-600' : 'text-slate-600'">
              {{ item.originalName }}
            </span>
          </div>

          <ArrowRight v-if="item.changed" class="w-4 h-4 text-slate-400 shrink-0 hidden lg:block" />

          <div class="flex-1 min-w-0 flex items-center justify-between gap-2">
            <span v-if="item.changed" class="font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg break-all">
              {{ item.newName }}
            </span>
            <span v-else class="text-slate-400">无需修改</span>
            <span v-if="item.matchedRules.length > 0" class="text-[11px] text-indigo-600 font-semibold shrink-0">
              {{ item.matchedRules[0] }}
            </span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
