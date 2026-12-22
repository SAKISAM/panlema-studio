<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveFileItem, ShareRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Share2,
  Folder,
  FileText,
  Copy,
  Loader2,
  CheckCircle2,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  X,
} from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const accountId = ref('');
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const files = ref<DriveFileItem[]>([]);
const loadingFiles = ref(false);
const browseError = ref('');
const selectedItems = ref<Array<{ id: string; name: string; path: string; isDir: boolean }>>([]);

const expireDays = ref(0);
const passcodeMode = ref<'none' | 'random' | 'custom'>('random');
const customPasscode = ref('8866');
const exportTemplate = ref('{{INDEX}}. {{TITLE}}\n链接：{{URL}}{{PASSCODE_PART}}');

const creating = ref(false);
const createdShares = ref<ShareRecord[]>([]);
const exportedText = ref('');

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const selectedIds = computed(() => selectedItems.value.map((i) => i.id));
const selectedIdSet = computed(() => new Set(selectedIds.value));

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadAccounts() {
  await refreshWorkspaceMode();
  accountId.value = pickPreferredAccount(accounts.value)?.id || '';
}

async function loadFiles(
  parentId = currentCrumb.value.id,
  dirPath = currentCrumb.value.path,
  autoSelectSandbox = false
) {
  if (!accountId.value) return;
  loadingFiles.value = true;
  browseError.value = '';
  try {
    const res = await api.listFiles(accountId.value, parentId, dirPath);
    files.value = res.files;
    if (autoSelectSandbox) {
      const activeAcc = accounts.value.find((a) => a.id === accountId.value);
      selectedItems.value =
        activeAcc?.mode === 'real'
          ? []
          : res.files.slice(0, 2).map((f) => ({ id: f.id, name: f.name, path: f.path, isDir: f.isDir }));
    }
  } catch (err: any) {
    files.value = [];
    browseError.value = err?.message || '读取目录失败，请确认网盘账号在线';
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

async function goUpFolder() {
  if (breadcrumbs.value.length <= 1) return;
  await jumpToCrumb(breadcrumbs.value.length - 2);
}

watch(accountId, () => {
  breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
  selectedItems.value = [];
  void loadFiles('root', '/', true);
});

function toggle(file: DriveFileItem) {
  if (selectedIdSet.value.has(file.id)) {
    selectedItems.value = selectedItems.value.filter((x) => x.id !== file.id);
  } else {
    selectedItems.value = [
      ...selectedItems.value,
      { id: file.id, name: file.name, path: file.path, isDir: file.isDir },
    ];
  }
}

function selectAllCurrent() {
  const next = [...selectedItems.value];
  const existing = new Set(next.map((i) => i.id));
  for (const f of files.value) {
    if (!existing.has(f.id)) {
      next.push({ id: f.id, name: f.name, path: f.path, isDir: f.isDir });
      existing.add(f.id);
    }
  }
  selectedItems.value = next;
}

function removeSelected(id: string) {
  selectedItems.value = selectedItems.value.filter((x) => x.id !== id);
}

async function handleBatchCreate() {
  const chosen = selectedItems.value;
  if (chosen.length === 0) {
    toast.error('请先勾选至少一个文件或文件夹');
    return;
  }
  creating.value = true;
  try {
    const res = await api.batchCreateShares({
      accountId: accountId.value,
      items: chosen.map((f) => ({ fileId: f.id, title: f.name, path: f.path })),
      expireDays: expireDays.value,
      passcodeMode: passcodeMode.value,
      customPasscode: customPasscode.value,
      exportTemplate: exportTemplate.value,
    });
    createdShares.value = res.shares;
    exportedText.value = res.exportedText;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    creating.value = false;
  }
}

async function copyExport() {
  try {
    await navigator.clipboard.writeText(exportedText.value);
    toast.success('已按自定义模板复制全部新建分享链接！');
  } catch {
    toast.info('请手动复制下方导出框内容');
  }
}

onMounted(async () => {
  await loadAccounts();
  await loadFiles('root', '/', true);
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="create-share-view">
    <PageGuideBanner
      page-key="create_share"
      purpose="一次选中网盘里的多个文件夹或文件，统一设置有效期、提取码模式与导出话术模板，批量生成分享链接。"
      :steps="['选择网盘账号并勾选要分享的多个文件夹/文件', '配置有效期（永久/1天/7天/30天）和提取码规则', '点击批量生成，并按模板一键复制全部结果']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">批量创建分享（CreateShare）</h1>
      <p class="text-sm text-slate-500 mt-1">支持批量选目录统一出链，自动入库至「分享与链接测活」管家。</p>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <section class="studio-card p-5 lg:col-span-6 space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="space-y-2.5" data-testid="create-share-explorer">
          <!-- Breadcrumb Navigation Bar -->
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-3 py-2">
            <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="create-share-breadcrumbs">
              <button
                type="button"
                data-testid="create-share-up-btn"
                :disabled="breadcrumbs.length <= 1 || loadingFiles"
                class="px-2 py-1 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-bold"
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
                  :class="idx === breadcrumbs.length - 1 ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-white'"
                  @click="jumpToCrumb(idx)"
                >
                  {{ crumb.name }}
                </button>
              </template>
            </div>
            <button
              type="button"
              class="p-1.5 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50"
              title="刷新目录"
              @click="loadFiles()"
            >
              <RefreshCw class="w-3.5 h-3.5" :class="loadingFiles ? 'animate-spin' : ''" />
            </button>
          </div>

          <div class="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>勾选要分享的目录/文件（已选 {{ selectedIds.length }} 项 · 点文件夹名进入子目录）</span>
            <div class="flex items-center gap-2">
              <button type="button" class="text-blue-600 hover:underline" @click="selectAllCurrent">全选当前页</button>
              <button v-if="selectedItems.length > 0" type="button" class="text-slate-400 hover:text-rose-600" @click="selectedItems = []">清空</button>
            </div>
          </div>

          <div v-if="loadingFiles" class="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 class="w-4 h-4 animate-spin text-blue-600" />
            正在读取云端目录...
          </div>
          <div v-else-if="browseError" class="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700">
            {{ browseError }}
          </div>
          <div v-else-if="files.length === 0" class="py-8 text-center text-xs text-slate-400">
            当前目录下暂无文件或子文件夹
          </div>
          <div v-else class="max-h-72 overflow-y-auto space-y-1.5 pr-0.5">
            <div
              v-for="f in files"
              :key="f.id"
              class="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs transition"
              :class="selectedIdSet.has(f.id) ? 'border-emerald-400 bg-emerald-50/40' : 'border-[#EAE6DF] bg-[#FAF9F6] hover:border-blue-300'"
            >
              <div class="flex items-center gap-2.5 min-w-0 flex-1">
                <input
                  type="checkbox"
                  :checked="selectedIdSet.has(f.id)"
                  class="rounded text-emerald-600 shrink-0 cursor-pointer"
                  @change="toggle(f)"
                />
                <button
                  v-if="f.isDir"
                  type="button"
                  class="flex items-center gap-2 min-w-0 flex-1 text-left hover:text-blue-700"
                  @click="enterFolder(f)"
                >
                  <Folder class="w-4 h-4 text-amber-600 shrink-0" />
                  <span class="font-bold text-slate-800 hover:text-blue-700 truncate">{{ f.name }}</span>
                </button>
                <div
                  v-else
                  class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
                  @click="toggle(f)"
                >
                  <FileText class="w-4 h-4 text-slate-500 shrink-0" />
                  <span class="font-bold text-slate-800 truncate">{{ f.name }}</span>
                </div>
              </div>
              <button
                v-if="f.isDir"
                type="button"
                class="px-2 py-1 rounded-lg bg-white hover:bg-blue-50 border border-[#DFDBD2] text-slate-600 hover:text-blue-700 font-bold text-[11px] shrink-0"
                @click="enterFolder(f)"
              >
                进入
              </button>
            </div>
          </div>

          <!-- Selected Items Chips -->
          <div v-if="selectedItems.length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <span
              v-for="sel in selectedItems"
              :key="sel.id"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold"
            >
              <span class="max-w-[160px] truncate">{{ sel.path || sel.name }}</span>
              <button type="button" class="text-emerald-600 hover:text-rose-600" @click="removeSelected(sel.id)">
                <X class="w-3 h-3" />
              </button>
            </span>
          </div>
        </div>
      </section>

      <section class="studio-card p-5 lg:col-span-6 space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">有效期设置</label>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="opt in [{ d: 0, l: '永久' }, { d: 1, l: '1 天' }, { d: 7, l: '7 天' }, { d: 30, l: '30 天' }]"
              :key="opt.d"
              type="button"
              class="py-2 rounded-xl text-xs font-bold border transition"
              :class="expireDays === opt.d ? 'bg-blue-600 text-white border-blue-600' : 'bg-[#FAF9F6] text-slate-700 border-[#EAE6DF]'"
              @click="expireDays = opt.d"
            >
              {{ opt.l }}
            </button>
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">提取码策略</label>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="m in [{ id: 'none', l: '无密码' }, { id: 'random', l: '随机 4 位' }, { id: 'custom', l: '自定义统一码' }]"
              :key="m.id"
              type="button"
              class="py-2 rounded-xl text-xs font-bold border transition"
              :class="passcodeMode === m.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-[#FAF9F6] text-slate-700 border-[#EAE6DF]'"
              @click="passcodeMode = m.id as any"
            >
              {{ m.l }}
            </button>
          </div>
          <input
            v-if="passcodeMode === 'custom'"
            v-model="customPasscode"
            type="text"
            maxlength="4"
            placeholder="输入4位提取码"
            class="mt-2 w-full px-3.5 py-2 rounded-xl border border-[#DFDBD2] text-sm font-mono"
          />
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">导出文案模板</label>
          <textarea v-model="exportTemplate" rows="3" class="w-full px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs font-mono" />
        </div>

        <button
          type="button"
          data-testid="batch-create-share-btn"
          :disabled="creating"
          class="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-md shadow-emerald-600/20"
          @click="handleBatchCreate"
        >
          <Loader2 v-if="creating" class="w-4 h-4 animate-spin" />
          <Share2 v-else class="w-4 h-4" />
          批量生成 {{ selectedIds.length }} 条分享链接
        </button>
      </section>
    </div>

    <section v-if="exportedText" class="studio-card p-5 border-emerald-200 bg-emerald-50/30 space-y-3">
      <div class="flex items-center justify-between">
        <span class="font-extrabold text-sm text-emerald-800 flex items-center gap-1.5">
          <CheckCircle2 class="w-4 h-4 text-emerald-600" />
          批量生成成功（共 {{ createdShares.length }} 条）
        </span>
        <button type="button" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-bold text-xs inline-flex items-center gap-1" @click="copyExport">
          <Copy class="w-3.5 h-3.5" />
          一键复制全部
        </button>
      </div>
      <textarea v-model="exportedText" readonly rows="6" class="w-full rounded-xl border border-emerald-200 bg-white p-3.5 text-xs font-mono" />
    </section>
  </div>
</template>
