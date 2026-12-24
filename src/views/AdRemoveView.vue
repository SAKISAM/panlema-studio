<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveAccount, DriveFileItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, formatBytes } from '@/constants/drives';
import { isRealCapacitorAndroid } from '@/mobile-engine/nativeBridge';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Eraser,
  Search,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Folder,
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
const directories = ref<Array<{ id: string; name: string; path: string }>>([]);
const loadingDirs = ref(false);
const checkedTargetDir = ref<{ id: string; name: string; path: string } | null>(null);
const recursive = ref(true);

const scanning = ref(false);
const executing = ref(false);
const hasScanned = ref(false);
const scannedCount = ref(0);
const adFiles = ref<DriveFileItem[]>([]);
const checkedIds = ref<string[]>([]);
const showSafetyConfirm = ref(false);
const needsBaiduDeleteVerify = ref(false);
const verifyingBaiduSecurity = ref(false);
const isNativeAndroid = isRealCapacitorAndroid();

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const selectedDir = computed(() => checkedTargetDir.value || currentCrumb.value);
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

async function loadDirs(parentId = currentCrumb.value.id, parentPath = currentCrumb.value.path) {
  if (!accountId.value) return;
  loadingDirs.value = true;
  try {
    const res = await api.listDirectories(accountId.value, parentId, parentPath);
    directories.value = res.directories;
    hasScanned.value = false;
    adFiles.value = [];
    checkedIds.value = [];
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
    const selectedFiles = adFiles.value.filter((f) => checkedIds.value.includes(f.id));
    const res = await api.executeAdRemove({
      accountId: accountId.value,
      fileIds: checkedIds.value,
      filePaths: selectedFiles.map((f) => f.path),
      fileNames: selectedFiles.map((f) => f.name),
      path: selectedDir.value.path,
    });
    toast.success(res.message);
    needsBaiduDeleteVerify.value = false;
    showSafetyConfirm.value = false;
    await handleScan();
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (currentAccount.value?.driveType === 'baidu' && (msg.includes('132') || msg.includes('安全验证'))) {
      needsBaiduDeleteVerify.value = true;
      showSafetyConfirm.value = false;
    }
    toast.error(msg);
  } finally {
    executing.value = false;
  }
}

async function handleBaiduSecurityVerify() {
  if (!accountId.value) return;
  verifyingBaiduSecurity.value = true;
  try {
    const res = await api.openBaiduSecurityVerify(accountId.value);
    if (res.ok) {
      needsBaiduDeleteVerify.value = false;
      toast.success(res.message);
    } else if (res.message) {
      toast.info(res.message);
    }
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    verifyingBaiduSecurity.value = false;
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
        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">当前锁定扫描目录</label>
          <div class="px-3.5 py-2.5 rounded-xl border border-rose-200 bg-rose-50/40 text-xs font-mono font-bold text-rose-800 truncate">
            {{ selectedDir.path }}
          </div>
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

      <!-- Hierarchical Folder Explorer with Breadcrumbs -->
      <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2.5" data-testid="ad-remove-explorer">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="ad-remove-breadcrumbs">
            <button
              type="button"
              data-testid="ad-remove-up-btn"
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
                :class="idx === breadcrumbs.length - 1 ? 'bg-rose-100 text-rose-800' : 'text-slate-600 hover:bg-white'"
                @click="jumpToCrumb(idx)"
              >
                {{ crumb.name }}
              </button>
            </template>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <span class="text-slate-500">点文件夹名下钻子目录，勾选框锁定指定子文件夹</span>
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
          <Loader2 class="w-4 h-4 animate-spin text-rose-600" /> 正在读取子文件夹...
        </div>
        <div v-else-if="directories.length === 0" class="py-4 text-center text-xs text-slate-400">
          当前目录下暂无更深层级子文件夹，可直接点击上方「扫描广告文件」扫描 {{ currentCrumb.path }}
        </div>
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-0.5">
          <div
            v-for="d in directories"
            :key="d.id"
            class="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 bg-white text-xs transition"
            :class="checkedTargetDir?.id === d.id ? 'border-rose-400 bg-rose-50/40' : 'border-[#EAE6DF] hover:border-blue-300'"
          >
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <input
                type="checkbox"
                :checked="checkedTargetDir?.id === d.id"
                class="rounded text-rose-600 shrink-0 cursor-pointer"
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

      <div
        v-if="needsBaiduDeleteVerify && currentAccount?.driveType === 'baidu'"
        class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
      >
        <span>百度网盘要求在当前工作台会话内完成一次官方删除安全验证，完成后即可直接一键清理百度广告文件。</span>
        <button
          v-if="isNativeAndroid"
          type="button"
          :disabled="verifyingBaiduSecurity"
          class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0"
          @click="handleBaiduSecurityVerify"
        >
          {{ verifyingBaiduSecurity ? '正在打开...' : '在应用内完成百度删除验证' }}
        </button>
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
    <div v-if="showSafetyConfirm" data-testid="ad-remove-confirm-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="showSafetyConfirm = false">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-md shadow-2xl border border-rose-200">
        <div class="panlema-modal-header px-4 sm:px-6 py-4 border-b border-rose-100 bg-rose-50/60">
          <div class="flex items-center gap-2.5 text-rose-700 min-w-0 flex-1">
            <ShieldAlert class="w-6 h-6 shrink-0" />
            <h3 class="font-extrabold text-base truncate">防误删二次确认</h3>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white hover:bg-rose-100 border border-rose-200 text-rose-700"
            aria-label="关闭确认弹窗"
            @click="showSafetyConfirm = false"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-6">
          <p class="text-sm text-slate-600 leading-relaxed">
            确认从「<strong>{{ currentAccount?.name }}</strong>」永久清理这 <strong>{{ checkedIds.length }}</strong> 个命中的广告文件吗？
          </p>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3.5 border-t border-rose-100 bg-[#FAF9F6] flex gap-2.5">
          <button type="button" class="flex-1 min-h-[42px] py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] font-bold text-sm text-slate-700" @click="showSafetyConfirm = false">取消</button>
          <button
            type="button"
            data-testid="ad-remove-confirm-delete-btn"
            :disabled="executing"
            class="flex-1 min-h-[42px] py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5"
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
