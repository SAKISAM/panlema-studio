<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { PromoInsertMode, PromoTemplate } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatBytes } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Megaphone,
  Folder,
  CheckCircle2,
  Loader2,
  Upload,
  Image as ImageIcon,
  FileText,
  Sparkles,
  Star,
  Trash2,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  X,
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
const selectedFolders = ref<Array<{ id: string; name: string; path: string }>>([]);
const currentCrumb = computed(() => breadcrumbs.value[breadcrumbs.value.length - 1]);
const selectedFolderIds = computed(() => selectedFolders.value.map((f) => f.id));
const selectedFolderIdSet = computed(() => new Set(selectedFolderIds.value));

const insertMode = ref<PromoInsertMode>('text');
const templates = ref<PromoTemplate[]>([]);
const activeTemplateId = ref('');
const fileName = ref('防失联·免费领更多好资源.txt');
const content = ref('');
const selectedImageIds = ref<string[]>([]);
const recursive = ref(false);
const executing = ref(false);
const uploadingImage = ref(false);
const dragOver = ref(false);
const lastInsertedPaths = ref<string[]>([]);
const fileInputRef = ref<HTMLInputElement | null>(null);

const textTemplates = computed(() =>
  templates.value.filter((t) => (t.type || 'text') === 'text')
);
const imageTemplates = computed(() =>
  templates.value.filter((t) => t.type === 'image' && t.imageAssetId)
);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === accountId.value)) {
    accountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadInitial() {
  const [, setRes] = await Promise.all([refreshWorkspaceMode(), api.getSettings()]);
  const preferred = pickPreferredAccount(accounts.value);
  accountId.value = preferred?.id || '';

  templates.value = setRes.settings.promoTemplates || [];
  insertMode.value = setRes.settings.promoInsertMode || 'text';

  const firstText = textTemplates.value.find((t) => t.isDefault) || textTemplates.value[0];
  if (firstText) {
    selectTextTemplate(firstText);
  } else {
    fileName.value = setRes.settings.promoFileName;
    content.value = setRes.settings.promoFileContent;
  }

  const defaultImages = imageTemplates.value.filter((t) => t.isDefault);
  if (defaultImages.length > 0) {
    selectedImageIds.value = defaultImages.map((t) => t.imageAssetId!).filter(Boolean);
  } else if (imageTemplates.value[0]?.imageAssetId) {
    selectedImageIds.value = [imageTemplates.value[0].imageAssetId];
  }
}

function selectTextTemplate(tpl: PromoTemplate) {
  activeTemplateId.value = tpl.id;
  fileName.value = tpl.fileName;
  content.value = tpl.content;
  recursive.value = tpl.position === 'recursive';
}

async function loadDirs(
  parentId = currentCrumb.value.id,
  parentPath = currentCrumb.value.path,
  autoSelectSandbox = false
) {
  if (!accountId.value) return;
  loadingDirs.value = true;
  try {
    const res = await api.listDirectories(accountId.value, parentId, parentPath);
    directories.value = res.directories;
    if (autoSelectSandbox) {
      const activeAcc = accounts.value.find((a) => a.id === accountId.value);
      if (activeAcc?.mode === 'real') {
        selectedFolders.value = [];
      } else {
        selectedFolders.value =
          res.directories.length > 0
            ? res.directories.slice(0, 2)
            : [{ id: 'root', name: '全部文件', path: '/' }];
      }
    }
  } catch {
    directories.value = [];
  } finally {
    loadingDirs.value = false;
  }
}

async function enterFolder(dir: { id: string; name: string; path: string }) {
  breadcrumbs.value.push({ id: dir.id, name: dir.name, path: dir.path });
  await loadDirs(dir.id, dir.path);
}

async function jumpToCrumb(index: number) {
  breadcrumbs.value = breadcrumbs.value.slice(0, index + 1);
  const target = breadcrumbs.value[index];
  await loadDirs(target.id, target.path);
}

async function goUpFolder() {
  if (breadcrumbs.value.length <= 1) return;
  await jumpToCrumb(breadcrumbs.value.length - 2);
}

watch(accountId, () => {
  breadcrumbs.value = [{ id: 'root', name: '全部文件', path: '/' }];
  selectedFolders.value = [];
  void loadDirs('root', '/', true);
});

function toggleDir(dir: { id: string; name: string; path: string }) {
  if (selectedFolderIdSet.value.has(dir.id)) {
    selectedFolders.value = selectedFolders.value.filter((x) => x.id !== dir.id);
  } else {
    selectedFolders.value = [...selectedFolders.value, dir];
  }
}

function selectAllCurrentDirs() {
  const next = [...selectedFolders.value];
  const existing = new Set(next.map((d) => d.id));
  for (const d of directories.value) {
    if (!existing.has(d.id)) {
      next.push(d);
      existing.add(d.id);
    }
  }
  selectedFolders.value = next;
}

function toggleCurrentCrumbDir() {
  toggleDir(currentCrumb.value);
}

function toggleImageAsset(assetId: string) {
  if (selectedImageIds.value.includes(assetId)) {
    selectedImageIds.value = selectedImageIds.value.filter((x) => x !== assetId);
  } else {
    selectedImageIds.value = [...selectedImageIds.value, assetId];
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

async function handleImageFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList);
  if (files.length === 0) return;

  if (!requireVipAction('图片广告植入')) {
    if (fileInputRef.value) fileInputRef.value.value = '';
    return;
  }

  uploadingImage.value = true;
  try {
    for (const file of files) {
      if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !/^image\/(png|jpeg|webp)$/i.test(file.type)) {
        toast.error(`「${file.name}」格式不支持，仅支持 PNG / JPG / WebP 图片`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`「${file.name}」超过 10 MB，请压缩后再上传`);
        continue;
      }
      const dataUrl = await readFileAsDataUrl(file);
      const uploaded = await api.uploadPromoImage({
        fileName: file.name,
        base64: dataUrl,
        mimeType: file.type,
        saveAsTemplate: true,
        setAsDefault: imageTemplates.value.length === 0,
        position: recursive.value ? 'recursive' : 'top',
      });
      if (uploaded.template) {
        templates.value = [uploaded.template, ...templates.value.filter((t) => t.id !== uploaded.template!.id)];
      }
      if (!selectedImageIds.value.includes(uploaded.assetId)) {
        selectedImageIds.value = [...selectedImageIds.value, uploaded.assetId];
      }
      if (insertMode.value === 'text') {
        insertMode.value = 'image';
      }
      toast.success(uploaded.message);
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message || '图片上传失败');
    }
  } finally {
    uploadingImage.value = false;
    if (fileInputRef.value) fileInputRef.value.value = '';
  }
}

function openImagePicker() {
  if (!requireVipAction('图片广告植入')) return;
  fileInputRef.value?.click();
}

function onFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    void handleImageFiles(input.files);
  }
}

function onDropFiles(ev: DragEvent) {
  dragOver.value = false;
  if (ev.dataTransfer?.files && ev.dataTransfer.files.length > 0) {
    void handleImageFiles(ev.dataTransfer.files);
  }
}

async function setDefaultImageTemplate(tpl: PromoTemplate) {
  templates.value = templates.value.map((t) =>
    t.type === 'image' ? { ...t, isDefault: t.id === tpl.id } : t
  );
  await api.updateSettings({
    promoTemplates: templates.value,
    promoInsertMode: insertMode.value === 'text' ? 'both' : insertMode.value,
  });
  if (tpl.imageAssetId && !selectedImageIds.value.includes(tpl.imageAssetId)) {
    selectedImageIds.value = [...selectedImageIds.value, tpl.imageAssetId];
  }
  toast.success(`已将「${tpl.fileName}」设为默认推广图，一键转链将自动携带！`);
}

async function saveTemplateFileName(tpl: PromoTemplate) {
  if (!tpl.fileName.trim()) return;
  await api.updateSettings({ promoTemplates: templates.value });
  toast.success(`已保存推广图文件名：${tpl.fileName}`);
}

async function deleteImageTemplate(tpl: PromoTemplate) {
  templates.value = templates.value.filter((t) => t.id !== tpl.id);
  if (tpl.imageAssetId) {
    selectedImageIds.value = selectedImageIds.value.filter((id) => id !== tpl.imageAssetId);
    await api.deletePromoAsset(tpl.imageAssetId).catch(() => {});
  }
  await api.updateSettings({ promoTemplates: templates.value });
  toast.success(`已删除推广图片「${tpl.fileName}」`);
}

async function saveModeAsDefault() {
  await api.updateSettings({
    promoInsertMode: insertMode.value,
    promoFileName: fileName.value,
    promoFileContent: content.value,
    promoTemplates: templates.value,
  });
  toast.success(
    `已设为全局默认植入方式：${
      insertMode.value === 'text' ? '文本广告' : insertMode.value === 'image' ? '图片广告' : '图文同时植入'
    }（一键转链自动生效）`
  );
}

async function handleExecute() {
  if (!requireVipAction('广告植入工作台')) return;
  if (selectedFolderIds.value.length === 0) {
    toast.error('请至少勾选一个目标文件夹');
    return;
  }
  const chosenImages = imageTemplates.value
    .filter((t) => t.imageAssetId && selectedImageIds.value.includes(t.imageAssetId))
    .map((t) => ({
      assetId: t.imageAssetId!,
      fileName: t.fileName,
      mimeType: t.mimeType,
    }));

  if ((insertMode.value === 'image' || insertMode.value === 'both') && chosenImages.length === 0) {
    toast.error('请先上传并勾选至少一张推广图片（如微信二维码或引流海报）');
    return;
  }

  executing.value = true;
  try {
    const targetFolderPaths = Object.fromEntries(selectedFolders.value.map((f) => [f.id, f.path]));
    const res = await api.executeAdAdd({
      accountId: accountId.value,
      targetFolderIds: selectedFolderIds.value,
      targetFolderPaths,
      mode: insertMode.value,
      fileName: fileName.value,
      content: content.value,
      imageAssets: chosenImages,
      recursive: recursive.value,
    });
    lastInsertedPaths.value = res.insertedPaths;
    toast.success(res.message);
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    executing.value = false;
  }
}

onMounted(async () => {
  await loadInitial();
  await loadDirs('root', '/', true);
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="ad-add-view">
    <PageGuideBanner
      page-key="ad_add"
      purpose="往网盘文件夹批量植入你的推广图片（微信二维码 / 群引流海报，支持 PNG/JPG/WebP ≤10MB 直传夸克云端）或防失联说明文本，支持文本、图片或图文同时植入！"
      :steps="['选好目标网盘并勾选要植入推广素材的文件夹', '选择「文本广告 / 图片广告 / 图文同时植入」，拖拽或点击上传本地二维码/海报图', '点击「一键批量植入推广」，也可点「设为转链默认」让一键转链每次自动塞入']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">广告植入工作台（支持真实图片直传）</h1>
        <p class="text-sm text-slate-500 mt-1">支持本地上传二维码/引流海报图（≤ 10 MB 直传夸克云端），自由切换文本广告、图片广告或图文双插。</p>
      </div>
      <button
        type="button"
        data-testid="ad-add-save-default-btn"
        class="px-4 py-2.5 rounded-2xl bg-white hover:bg-amber-50 border border-amber-300 text-amber-900 font-bold text-xs inline-flex items-center gap-1.5 shrink-0"
        @click="saveModeAsDefault"
      >
        <Star class="w-4 h-4 text-amber-500" />
        保存当前方式为「一键转链」默认
      </button>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Account & Multi-Folder Selector -->
      <section class="studio-card p-5 lg:col-span-4 space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="space-y-2.5" data-testid="ad-add-explorer">
          <!-- Breadcrumbs -->
          <div class="flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-2.5 py-2">
            <div class="flex items-center gap-1 flex-wrap text-xs" data-testid="ad-add-breadcrumbs">
              <button
                type="button"
                data-testid="ad-add-up-btn"
                :disabled="breadcrumbs.length <= 1 || loadingDirs"
                class="px-2 py-1 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 font-bold"
                @click="goUpFolder"
              >
                <ArrowLeft class="w-3 h-3" />
                上一级
              </button>
              <template v-for="(crumb, idx) in breadcrumbs" :key="`${crumb.id}-${idx}`">
                <ChevronRight v-if="idx > 0" class="w-3 h-3 text-slate-400" />
                <button
                  type="button"
                  class="px-1.5 py-0.5 rounded-lg font-bold transition"
                  :class="idx === breadcrumbs.length - 1 ? 'bg-amber-100 text-amber-900' : 'text-slate-600 hover:bg-white'"
                  @click="jumpToCrumb(idx)"
                >
                  {{ crumb.name }}
                </button>
              </template>
            </div>
            <button
              type="button"
              class="p-1 rounded-lg border border-[#DFDBD2] bg-white text-slate-600 hover:bg-slate-50"
              title="刷新目录"
              @click="loadDirs()"
            >
              <RefreshCw class="w-3 h-3" :class="loadingDirs ? 'animate-spin' : ''" />
            </button>
          </div>

          <div class="flex items-center justify-between text-xs font-bold text-slate-600 gap-1 flex-wrap">
            <span>勾选目标目录（已选 {{ selectedFolderIds.length }} 个）</span>
            <div class="flex items-center gap-2">
              <button type="button" class="text-amber-700 hover:underline" @click="toggleCurrentCrumbDir">
                {{ selectedFolderIdSet.has(currentCrumb.id) ? '取消当前目录' : '+ 勾选当前目录' }}
              </button>
              <button type="button" class="text-blue-600 hover:underline" @click="selectAllCurrentDirs">全选</button>
            </div>
          </div>

          <div v-if="loadingDirs" class="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 class="w-4 h-4 animate-spin text-amber-600" /> 正在读取子文件夹...
          </div>
          <div v-else-if="directories.length === 0" class="py-5 text-center text-xs text-slate-400">
            当前目录下暂无子文件夹，可点上方「+ 勾选当前目录」
          </div>
          <div v-else class="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            <div
              v-for="d in directories"
              :key="d.id"
              class="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs transition"
              :class="selectedFolderIdSet.has(d.id) ? 'border-amber-400 bg-amber-50/50' : 'border-[#EAE6DF] bg-[#FAF9F6] hover:border-blue-300'"
            >
              <div class="flex items-center gap-2 min-w-0 flex-1">
                <input
                  type="checkbox"
                  :checked="selectedFolderIdSet.has(d.id)"
                  class="rounded text-amber-600 shrink-0 cursor-pointer"
                  @change="toggleDir(d)"
                />
                <button
                  type="button"
                  class="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:text-blue-700"
                  @click="enterFolder(d)"
                >
                  <Folder class="w-4 h-4 text-amber-600 shrink-0" />
                  <span class="truncate font-bold text-slate-800 hover:text-blue-700">{{ d.name }}</span>
                </button>
              </div>
              <button
                type="button"
                class="px-2 py-0.5 rounded-lg bg-white hover:bg-blue-50 border border-[#DFDBD2] text-slate-600 hover:text-blue-700 font-bold text-[11px] shrink-0"
                @click="enterFolder(d)"
              >
                进入
              </button>
            </div>
          </div>

          <div v-if="selectedFolders.length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <span
              v-for="sel in selectedFolders"
              :key="sel.id"
              class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold"
            >
              <span class="max-w-[140px] truncate font-mono">{{ sel.path }}</span>
              <button type="button" class="text-amber-700 hover:text-rose-600" @click="toggleDir(sel)">
                <X class="w-3 h-3" />
              </button>
            </span>
          </div>
        </div>
      </section>

      <!-- Right: Mode Switch + Image Upload + Text Template -->
      <section class="studio-card p-5 lg:col-span-8 space-y-5">
        <!-- Mode Switcher -->
        <div class="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="promo-mode-text"
            class="py-3 px-3 rounded-2xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition"
            :class="insertMode === 'text' ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-[#EAE6DF] bg-[#FAF9F6] text-slate-600'"
            @click="insertMode = 'text'"
          >
            <FileText class="w-4 h-4" /> 文本广告
          </button>
          <button
            type="button"
            data-testid="promo-mode-image"
            class="py-3 px-3 rounded-2xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition"
            :class="insertMode === 'image' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-[#EAE6DF] bg-[#FAF9F6] text-slate-600'"
            @click="insertMode = 'image'"
          >
            <ImageIcon class="w-4 h-4" /> 图片广告
          </button>
          <button
            type="button"
            data-testid="promo-mode-both"
            class="py-3 px-3 rounded-2xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition"
            :class="insertMode === 'both' ? 'border-indigo-600 bg-indigo-50 text-indigo-900' : 'border-[#EAE6DF] bg-[#FAF9F6] text-slate-600'"
            @click="insertMode = 'both'"
          >
            <Sparkles class="w-4 h-4" /> 图文同时植入
          </button>
        </div>

        <!-- Image Promo Section -->
        <div v-if="insertMode === 'image' || insertMode === 'both'" class="space-y-3.5 rounded-2xl bg-amber-50/35 border border-amber-200 p-4">
          <div class="flex items-center justify-between gap-2">
            <div class="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
              <ImageIcon class="w-4 h-4 text-amber-600" />
              推广图片素材（微信二维码 / 群引流海报，支持多选同时植入）
            </div>
            <span class="text-[11px] font-bold text-amber-800">支持 PNG / JPG / WebP · ≤ 10 MB</span>
          </div>

          <!-- Drag & Drop / Click Upload Zone -->
          <div
            data-testid="promo-image-dropzone"
            class="rounded-2xl border-2 border-dashed p-5 text-center cursor-pointer transition"
            :class="dragOver ? 'border-amber-500 bg-amber-100/50' : 'border-amber-300 bg-white hover:bg-amber-50/40'"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="onDropFiles"
            @click="openImagePicker"
          >
            <input
              ref="fileInputRef"
              data-testid="promo-image-file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              multiple
              class="hidden"
              @change="onFileChange"
            />
            <Loader2 v-if="uploadingImage" class="w-7 h-7 text-amber-600 animate-spin mx-auto mb-2" />
            <Upload v-else class="w-7 h-7 text-amber-600 mx-auto mb-2" />
            <div class="font-extrabold text-sm text-slate-800">
              {{ uploadingImage ? '正在上传保存推广图片...' : '点击选择或把二维码/海报图片拖到这里' }}
            </div>
            <p class="text-xs text-slate-500 mt-1">上传后立刻预览，可自定义写入网盘里的文件名（如「扫码进资源群.png」）</p>
          </div>

          <!-- Uploaded Image Cards -->
          <div v-if="imageTemplates.length > 0" class="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="promo-image-list">
            <div
              v-for="tpl in imageTemplates"
              :key="tpl.id"
              class="rounded-2xl border bg-white p-3 flex gap-3 items-start transition"
              :class="tpl.imageAssetId && selectedImageIds.includes(tpl.imageAssetId) ? 'border-amber-500 ring-2 ring-amber-500/20' : 'border-[#EAE6DF]'"
            >
              <label class="cursor-pointer shrink-0 flex flex-col items-center gap-1.5">
                <input
                  type="checkbox"
                  :checked="Boolean(tpl.imageAssetId && selectedImageIds.includes(tpl.imageAssetId))"
                  class="rounded text-amber-600"
                  @change="tpl.imageAssetId && toggleImageAsset(tpl.imageAssetId)"
                />
                <img
                  :src="tpl.imageUrl || `/api/promo/assets/${tpl.imageAssetId}`"
                  :alt="tpl.fileName"
                  class="w-16 h-16 rounded-xl object-cover border border-[#EAE6DF] bg-[#FAF9F6]"
                />
              </label>

              <div class="min-w-0 flex-1 space-y-1.5">
                <div class="flex items-center justify-between gap-1">
                  <span v-if="tpl.isDefault" class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">默认推广图</span>
                  <span v-else class="text-[10px] text-slate-400 font-semibold">可选素材</span>
                  <span class="text-[11px] text-slate-400 font-mono">{{ formatBytes(tpl.sizeBytes || 0) }}</span>
                </div>
                <input
                  v-model="tpl.fileName"
                  type="text"
                  placeholder="扫码进资源群.png"
                  class="w-full px-2.5 py-1.5 rounded-lg border border-[#DFDBD2] text-xs font-bold text-slate-800"
                  @blur="saveTemplateFileName(tpl)"
                />
                <div class="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    class="text-[11px] font-bold text-amber-700 hover:underline inline-flex items-center gap-0.5"
                    @click="setDefaultImageTemplate(tpl)"
                  >
                    <Star class="w-3 h-3" /> 设为默认
                  </button>
                  <button
                    type="button"
                    class="text-[11px] font-bold text-slate-400 hover:text-rose-600 inline-flex items-center gap-0.5"
                    @click="deleteImageTemplate(tpl)"
                  >
                    <Trash2 class="w-3 h-3" /> 删除
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Text Promo Section -->
        <div v-if="insertMode === 'text' || insertMode === 'both'" class="space-y-3.5">
          <div class="space-y-2">
            <div class="text-xs font-bold text-slate-600">选用预设文本推广模板</div>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="tpl in textTemplates"
                :key="tpl.id"
                type="button"
                class="px-3 py-1.5 rounded-xl text-xs font-bold border transition"
                :class="activeTemplateId === tpl.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-[#FAF9F6] text-slate-700 border-[#EAE6DF]'"
                @click="selectTextTemplate(tpl)"
              >
                {{ tpl.name }}
              </button>
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">植入文本文件名</label>
            <input v-model="fileName" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold" />
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">推广内容 / 引流说明</label>
            <textarea v-model="content" rows="5" class="w-full px-3.5 py-3 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm leading-relaxed" />
          </div>
        </div>

        <!-- Footer Execute Bar -->
        <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F0ECE4]">
          <div class="flex items-center gap-4 text-xs font-bold text-slate-700">
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" :checked="!recursive" @change="recursive = false" /> 仅顶层目录植入
            </label>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="radio" :checked="recursive" @change="recursive = true" /> 递归所有子目录植入
            </label>
          </div>

          <button
            type="button"
            data-testid="ad-add-execute-btn"
            :disabled="executing"
            class="px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md shadow-amber-500/20"
            @click="handleExecute"
          >
            <Loader2 v-if="executing" class="w-4 h-4 animate-spin" />
            <Megaphone v-else class="w-4 h-4" />
            {{
              insertMode === 'image'
                ? '一键批量植入推广图片'
                : insertMode === 'both'
                ? '一键图文同时植入'
                : '一键批量植入推广文本'
            }}
          </button>
        </div>
      </section>
    </div>

    <section v-if="lastInsertedPaths.length > 0" data-testid="ad-add-result" class="studio-card p-5 border-emerald-200 bg-emerald-50/30 space-y-2">
      <div class="font-extrabold text-sm text-emerald-800 flex items-center gap-1.5">
        <CheckCircle2 class="w-4 h-4 text-emerald-600" />
        本次已成功写入 {{ lastInsertedPaths.length }} 个文件：
      </div>
      <div class="flex flex-wrap gap-2">
        <span v-for="p in lastInsertedPaths" :key="p" class="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-xs font-mono text-emerald-900">
          {{ p }}
        </span>
      </div>
    </section>
  </div>
</template>
