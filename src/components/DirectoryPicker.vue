<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DriveAccount, DriveFileItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import {
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ArrowLeft,
  RefreshCw,
  Check,
  X,
  Loader2,
  AlertCircle,
} from 'lucide-vue-next';

const BROWSABLE_REAL_DRIVES = new Set(['quark', 'baidu', 'uc']);

const props = withDefaults(
  defineProps<{
    account: DriveAccount | null;
    modelValue: string;
    dirId?: string;
    placeholder?: string;
    compact?: boolean;
  }>(),
  {
    dirId: '',
    placeholder: '/我的推广资源/跨盘搬运',
    compact: false,
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', val: string): void;
  (e: 'update:dirId', val: string): void;
  (e: 'select', dir: { id: string; path: string; name: string }): void;
}>();

const toast = useToast();

const supportsBrowse = computed(() => {
  if (!props.account) return false;
  if (props.account.mode === 'sandbox') return true;
  return BROWSABLE_REAL_DRIVES.has(props.account.driveType);
});

const showBrowser = ref(false);
const breadcrumbs = ref<Array<{ id: string; name: string; path: string }>>([
  { id: 'root', name: '全部文件', path: '/' },
]);
const folders = ref<Array<{ id: string; name: string; path: string; parentId: string }>>([]);
const loading = ref(false);
const browseError = ref('');

const showMkdir = ref(false);
const newFolderName = ref('');
const creatingFolder = ref(false);

const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);

async function loadDir(parentId: string, dirPath: string) {
  if (!props.account || !supportsBrowse.value) return;
  loading.value = true;
  browseError.value = '';
  try {
    const res = await api.listDirectories(props.account.id, parentId, dirPath);
    folders.value = res.directories;
  } catch (err: any) {
    folders.value = [];
    browseError.value = err?.message || '读取目录失败，可下方手动输入目标路径';
  } finally {
    loading.value = false;
  }
}

async function openBrowser() {
  if (!supportsBrowse.value) return;
  showBrowser.value = true;
  breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
  showMkdir.value = false;
  newFolderName.value = '';
  await loadDir('root', '/');
}

async function enterFolder(folder: { id: string; name: string; path: string }) {
  breadcrumbs.value.push({ id: folder.id, name: folder.name, path: folder.path });
  await loadDir(folder.id, folder.path);
}

async function jumpToCrumb(index: number) {
  breadcrumbs.value = breadcrumbs.value.slice(0, index + 1);
  const target = breadcrumbs.value[index];
  await loadDir(target.id, target.path);
}

async function goUp() {
  if (breadcrumbs.value.length <= 1) return;
  await jumpToCrumb(breadcrumbs.value.length - 2);
}

async function handleCreateFolder() {
  if (!props.account || !newFolderName.value.trim()) return;
  creatingFolder.value = true;
  try {
    const res = await api.createFolder(
      props.account.id,
      currentCrumb.value.id,
      currentCrumb.value.path,
      newFolderName.value.trim()
    );
    toast.success(res.message);
    newFolderName.value = '';
    showMkdir.value = false;
    await loadDir(currentCrumb.value.id, currentCrumb.value.path);
    if (res.folder?.path) {
      emit('update:modelValue', res.folder.path);
      emit('update:dirId', res.folder.id || '');
      emit('select', { id: res.folder.id || '', path: res.folder.path, name: res.folder.name });
    }
  } catch (err: any) {
    toast.error(err?.message || '新建目录失败');
  } finally {
    creatingFolder.value = false;
  }
}

function selectCurrentDir() {
  emit('update:modelValue', currentCrumb.value.path);
  emit('update:dirId', currentCrumb.value.id);
  emit('select', {
    id: currentCrumb.value.id,
    path: currentCrumb.value.path,
    name: currentCrumb.value.name,
  });
  showBrowser.value = false;
}

function selectFolderDirectly(folder: { id: string; name: string; path: string }) {
  emit('update:modelValue', folder.path);
  emit('update:dirId', folder.id);
  emit('select', { id: folder.id, path: folder.path, name: folder.name });
  showBrowser.value = false;
}

function handleManualInput(val: string) {
  emit('update:modelValue', val);
  emit('update:dirId', '');
}

watch(
  () => props.account?.id,
  () => {
    showBrowser.value = false;
    breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
    folders.value = [];
    browseError.value = '';
    emit('update:dirId', '');
  }
);
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex items-center gap-1.5">
      <div class="relative flex-1 min-w-0">
        <input
          :value="modelValue"
          type="text"
          :placeholder="placeholder"
          data-testid="target-dir-input"
          :class="
            compact
              ? 'w-full px-3 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/20'
              : 'w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/20'
          "
          @input="handleManualInput(($event.target as HTMLInputElement).value)"
        />
      </div>
      <button
        v-if="supportsBrowse"
        type="button"
        data-testid="open-dir-picker-btn"
        class="shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs transition"
        @click="openBrowser"
      >
        <FolderOpen class="w-3.5 h-3.5" />
        选目录
      </button>
    </div>

    <p v-if="account && !supportsBrowse" class="text-[11px] text-amber-700 flex items-center gap-1">
      <AlertCircle class="w-3.5 h-3.5 shrink-0" />
      {{ DRIVE_MAP[account.driveType]?.name || '该网盘' }}暂不支持在线目录浏览，已自动切换为手动输入路径
    </p>

    <!-- Visual Directory Browser Modal -->
    <Teleport to="body">
      <div
        v-if="showBrowser && account"
        class="panlema-modal-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs"
        @click.self="showBrowser = false"
      >
        <div
          class="panlema-modal-panel bg-white rounded-3xl max-w-xl shadow-2xl border border-[#EAE6DF]"
          data-testid="dir-picker-modal"
        >
          <!-- Sticky Header -->
          <div class="panlema-modal-header px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#EAE6DF] bg-[#FAF9F6]">
            <div class="min-w-0 flex-1">
              <h3 class="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-2 min-w-0">
                <FolderOpen class="w-4 h-4 text-blue-600 shrink-0" />
                <span class="truncate">选择目标目录 · {{ account.name }}</span>
              </h3>
              <p class="text-xs text-slate-500 truncate mt-0.5 font-mono">
                当前位置：{{ currentCrumb.path }}
              </p>
            </div>
            <button
              type="button"
              data-testid="close-dir-picker-btn"
              class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
              aria-label="关闭目录选择"
              title="关闭目录选择"
              @click="showBrowser = false"
            >
              <X class="w-5 h-5 stroke-[2.4]" />
            </button>
          </div>

          <!-- Breadcrumb & Toolbar -->
          <div class="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-[#EAE6DF] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-1 flex-wrap text-xs">
              <button
                type="button"
                :disabled="breadcrumbs.length <= 1 || loading"
                class="px-2 py-1 rounded-lg border border-[#DFDBD2] text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-semibold"
                @click="goUp"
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
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100'
                  "
                  @click="jumpToCrumb(idx)"
                >
                  {{ crumb.name }}
                </button>
              </template>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="dir-picker-mkdir-toggle"
                class="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 font-bold text-xs inline-flex items-center gap-1"
                @click="showMkdir = !showMkdir"
              >
                <FolderPlus class="w-3.5 h-3.5" />
                新建目录
              </button>
              <button
                type="button"
                class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-600 hover:bg-slate-50"
                title="刷新目录"
                @click="loadDir(currentCrumb.id, currentCrumb.path)"
              >
                <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" />
              </button>
            </div>
          </div>

          <!-- Inline Mkdir Form -->
          <div
            v-if="showMkdir"
            class="px-4 sm:px-5 py-3 bg-amber-50/60 border-b border-amber-200/70 flex items-center gap-2 shrink-0"
          >
            <input
              v-model="newFolderName"
              type="text"
              data-testid="dir-picker-mkdir-input"
              placeholder="输入新建文件夹名称..."
              class="flex-1 min-w-0 px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-amber-400/30"
              @keyup.enter="handleCreateFolder"
            />
            <button
              type="button"
              data-testid="dir-picker-mkdir-confirm"
              :disabled="creatingFolder || !newFolderName.trim()"
              class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs inline-flex items-center gap-1 shrink-0"
              @click="handleCreateFolder"
            >
              <Loader2 v-if="creatingFolder" class="w-3.5 h-3.5 animate-spin" />
              创建
            </button>
          </div>

          <!-- Folder List -->
          <div class="panlema-modal-body p-3.5 sm:p-4 space-y-1.5 min-h-[160px]">
            <div v-if="loading" class="py-12 flex flex-col items-center justify-center text-slate-400 gap-2 text-xs">
              <Loader2 class="w-6 h-6 animate-spin text-blue-600" />
              正在加载云端目录...
            </div>

            <div
              v-else-if="browseError"
              class="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 space-y-1"
            >
              <div class="font-bold flex items-center gap-1.5">
                <AlertCircle class="w-4 h-4 shrink-0" />
                读取目录失败
              </div>
              <p>{{ browseError }}</p>
            </div>

            <div
              v-else-if="folders.length === 0"
              class="py-10 text-center text-xs text-slate-400 space-y-1"
            >
              <p>当前目录下暂无子文件夹</p>
              <p>你可以直接点右下角「选定当前目录」，或点击上方「新建目录」</p>
            </div>

            <div
              v-for="folder in folders"
              :key="folder.id"
              class="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-[#EAE6DF] hover:border-blue-300 hover:bg-blue-50/30 transition"
            >
              <button
                type="button"
                class="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                @click="enterFolder(folder)"
              >
                <Folder class="w-4 h-4 text-amber-500 shrink-0" />
                <span class="font-bold text-xs sm:text-sm text-slate-800 truncate">{{ folder.name }}</span>
              </button>
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-700 font-bold text-[11px]"
                  @click="enterFolder(folder)"
                >
                  进入
                </button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold text-[11px]"
                  @click="selectFolderDirectly(folder)"
                >
                  选用
                </button>
              </div>
            </div>
          </div>

          <!-- Footer -->
          <div class="panlema-modal-footer px-4 sm:px-5 py-3 sm:py-3.5 border-t border-[#EAE6DF] bg-[#FAF9F6] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span class="text-xs text-slate-500 font-mono truncate">{{ currentCrumb.path }}</span>
            <div class="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-semibold text-xs"
                @click="showBrowser = false"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="dir-picker-confirm-btn"
                class="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1.5"
                @click="selectCurrentDir"
              >
                <Check class="w-3.5 h-3.5" />
                选定当前目录
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
