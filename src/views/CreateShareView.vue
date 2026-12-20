<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveFileItem, ShareRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Share2, Folder, FileText, Copy, Loader2, CheckCircle2 } from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const accountId = ref('');
const files = ref<DriveFileItem[]>([]);
const selectedIds = ref<string[]>([]);

const expireDays = ref(0);
const passcodeMode = ref<'none' | 'random' | 'custom'>('random');
const customPasscode = ref('8866');
const exportTemplate = ref('{{INDEX}}. {{TITLE}}\n链接：{{URL}}{{PASSCODE_PART}}');

const creating = ref(false);
const createdShares = ref<ShareRecord[]>([]);
const exportedText = ref('');

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadAccounts() {
  await refreshWorkspaceMode();
  accountId.value = pickPreferredAccount(accounts.value)?.id || '';
}

async function loadFiles() {
  if (!accountId.value) return;
  try {
    const res = await api.listFiles(accountId.value, 'root', '/');
    files.value = res.files;
    const activeAcc = accounts.value.find((a) => a.id === accountId.value);
    selectedIds.value = activeAcc?.mode === 'real' ? [] : res.files.slice(0, 2).map((f) => f.id);
  } catch {
    files.value = [];
  }
}

watch(accountId, () => {
  void loadFiles();
});

function toggle(id: string) {
  if (selectedIds.value.includes(id)) selectedIds.value = selectedIds.value.filter((x) => x !== id);
  else selectedIds.value.push(id);
}

async function handleBatchCreate() {
  const chosen = files.value.filter((f) => selectedIds.value.includes(f.id));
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
  await loadFiles();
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

        <div class="space-y-2">
          <div class="flex justify-between text-xs font-bold text-slate-600">
            <span>勾选要生成分享的目录/文件（已选 {{ selectedIds.length }} 项）</span>
            <button type="button" class="text-blue-600 hover:underline" @click="selectedIds = files.map((f) => f.id)">全选</button>
          </div>
          <div class="max-h-64 overflow-y-auto space-y-1.5">
            <label
              v-for="f in files"
              :key="f.id"
              class="flex items-center gap-2.5 rounded-xl border p-2.5 text-xs cursor-pointer"
              :class="selectedIds.includes(f.id) ? 'border-emerald-400 bg-emerald-50/40' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
            >
              <input type="checkbox" :checked="selectedIds.includes(f.id)" class="rounded text-emerald-600" @change="toggle(f.id)" />
              <Folder v-if="f.isDir" class="w-4 h-4 text-amber-600 shrink-0" />
              <FileText v-else class="w-4 h-4 text-slate-500 shrink-0" />
              <span class="font-bold text-slate-800 truncate">{{ f.name }}</span>
            </label>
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
