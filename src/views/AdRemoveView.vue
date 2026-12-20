<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveAccount, DriveFileItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, formatBytes } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Eraser, Search, AlertTriangle, CheckCircle2, Loader2, ShieldAlert } from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const accountId = ref('');
const directories = ref<Array<{ id: string; name: string; path: string }>>([]);
const selectedDirId = ref('root');
const recursive = ref(true);

const scanning = ref(false);
const executing = ref(false);
const hasScanned = ref(false);
const scannedCount = ref(0);
const adFiles = ref<DriveFileItem[]>([]);
const checkedIds = ref<string[]>([]);
const showSafetyConfirm = ref(false);

const selectedDir = computed(() => directories.value.find((d) => d.id === selectedDirId.value) || { id: 'root', name: '全部文件', path: '/' });
const currentAccount = computed(() => accounts.value.find((a) => a.id === accountId.value) || null);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadAccounts() {
  await refreshWorkspaceMode();
  const preferred = pickPreferredAccount(accounts.value);
  if (preferred) {
    accountId.value = preferred.id;
  }
}

async function loadDirs() {
  if (!accountId.value) return;
  try {
    const res = await api.listDirectories(accountId.value);
    directories.value = res.directories;
    selectedDirId.value = res.directories[0]?.id || 'root';
    hasScanned.value = false;
    adFiles.value = [];
    checkedIds.value = [];
  } catch {
    directories.value = [{ id: 'root', name: '全部文件 (根目录)', path: '/' }];
  }
}

watch(accountId, () => {
  void loadDirs();
});

async function handleScan() {
  if (!accountId.value) return;
  scanning.value = true;
  try {
    const res = await api.scanAdRemove({
      accountId: accountId.value,
      parentId: selectedDir.value.id,
      path: selectedDir.value.path,
      recursive: recursive.value,
    });
    scannedCount.value = res.scannedCount;
    adFiles.value = res.adFiles;
    checkedIds.value = res.adFiles.map((f) => f.id);
    hasScanned.value = true;
    toast.info(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    scanning.value = false;
  }
}

function toggleCheck(id: string) {
  if (checkedIds.value.includes(id)) checkedIds.value = checkedIds.value.filter((x) => x !== id);
  else checkedIds.value.push(id);
}

async function handleConfirmDelete() {
  if (checkedIds.value.length === 0) return;
  executing.value = true;
  try {
    const selectedNames = adFiles.value.filter((f) => checkedIds.value.includes(f.id)).map((f) => f.name);
    const res = await api.executeAdRemove({
      accountId: accountId.value,
      fileIds: checkedIds.value,
      fileNames: selectedNames,
      path: selectedDir.value.path,
    });
    toast.success(res.message);
    showSafetyConfirm.value = false;
    await handleScan();
  } catch (err: any) {
    toast.error(err.message);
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
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="ad-remove-view">
    <PageGuideBanner
      page-key="ad_remove"
      purpose="专门扫描网盘目录中别人夹带的二维码图片、加微信 TXT、推广 .url 快捷方式，先展示命中原因再二次确认清理。"
      :steps="['选择网盘账号与要扫描的目录（支持递归扫描子目录）', '点「扫描广告文件」查看每一条命中的广告与原因', '核对勾选无误后，点一键清理（附二次防误删确认）']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">广告清理工作台（AdRemove）</h1>
      <p class="text-sm text-slate-500 mt-1">按广告词库、危险后缀（.url/.apk/.html）与引流小图规则精准扫描，真实夸克与体验沙盒均支持。</p>
    </div>

    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1">目标扫描目录</label>
          <select v-model="selectedDirId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-medium">
            <option v-for="d in directories" :key="d.id" :value="d.id">{{ d.path }} ({{ d.name }})</option>
          </select>
        </div>

        <div class="md:col-span-3 flex items-center justify-between gap-2">
          <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
            <input v-model="recursive" type="checkbox" class="rounded text-rose-600" />
            递归子目录
          </label>
          <button
            type="button"
            data-testid="ad-remove-scan-btn"
            :disabled="scanning"
            class="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shadow-md shadow-rose-600/20"
            @click="handleScan"
          >
            <Loader2 v-if="scanning" class="w-4 h-4 animate-spin" />
            <Search v-else class="w-4 h-4" />
            扫描广告文件
          </button>
        </div>
      </div>

      <div v-if="currentAccount?.mode === 'real'" class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900 flex items-center gap-2">
        <ShieldAlert class="w-4 h-4 text-amber-600 shrink-0" />
        当前为真实网盘账号「{{ currentAccount.name }}」：扫描为只读操作，不会改动任何文件；仅在您二次确认清理后才执行删除。
      </div>
    </section>

    <!-- Scan Result Table -->
    <section v-if="hasScanned" class="studio-card overflow-hidden">
      <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <AlertTriangle v-if="adFiles.length > 0" class="w-5 h-5 text-rose-600" />
          <CheckCircle2 v-else class="w-5 h-5 text-emerald-600" />
          <span class="font-extrabold text-sm text-slate-900">
            共扫描 {{ scannedCount }} 项 · 命中 {{ adFiles.length }} 个广告文件（已勾选 {{ checkedIds.length }} 个）
          </span>
        </div>

        <button
          v-if="adFiles.length > 0"
          type="button"
          data-testid="ad-remove-open-confirm-btn"
          :disabled="checkedIds.length === 0"
          class="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-extrabold text-xs inline-flex items-center gap-1.5"
          @click="showSafetyConfirm = true"
        >
          <Eraser class="w-4 h-4" />
          清理已勾选的 {{ checkedIds.length }} 个广告文件
        </button>
      </div>

      <div v-if="adFiles.length === 0" class="p-12 text-center space-y-1">
        <CheckCircle2 class="w-10 h-10 text-emerald-500 mx-auto" />
        <div class="font-bold text-slate-800">非常干净！未检测到广告或引流二维码文件</div>
      </div>

      <div v-else class="divide-y divide-[#F0ECE4]">
        <label
          v-for="f in adFiles"
          :key="f.id"
          class="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-rose-50/30 cursor-pointer"
        >
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <input type="checkbox" :checked="checkedIds.includes(f.id)" class="w-4 h-4 rounded text-rose-600" @change="toggleCheck(f.id)" />
            <div class="min-w-0">
              <div class="font-bold text-sm text-slate-900 break-all">{{ f.name }}</div>
              <div class="text-xs text-slate-500 font-mono truncate">{{ f.path }} · {{ formatBytes(f.sizeBytes) }}</div>
            </div>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 text-xs font-bold shrink-0">
            {{ f.adReason }}
          </span>
        </label>
      </div>
    </section>

    <!-- Double Safety Confirmation Modal -->
    <div v-if="showSafetyConfirm" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="showSafetyConfirm = false">
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-rose-200 space-y-4">
        <div class="flex items-center gap-2.5 text-rose-700">
          <ShieldAlert class="w-6 h-6 shrink-0" />
          <h3 class="font-extrabold text-base">防误删二次确认</h3>
        </div>
        <p class="text-sm text-slate-600 leading-relaxed">
          确认从「<strong>{{ currentAccount?.name }}</strong>」永久清理这 <strong>{{ checkedIds.length }}</strong> 个命中的广告文件吗？
        </p>
        <div class="flex gap-3 pt-1">
          <button type="button" class="flex-1 py-2.5 rounded-xl bg-slate-100 font-bold text-sm text-slate-700" @click="showSafetyConfirm = false">我再检查下</button>
          <button
            type="button"
            data-testid="ad-remove-confirm-delete-btn"
            :disabled="executing"
            class="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5"
            @click="handleConfirmDelete"
          >
            <Loader2 v-if="executing" class="w-4 h-4 animate-spin" />
            确认清理
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
