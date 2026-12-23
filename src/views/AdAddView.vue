<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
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
  ImagePlus,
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
const uploadingInlineImage = ref(false);
const dragOver = ref(false);
const inlineDragOver = ref(false);
const lastInsertedPaths = ref<string[]>([]);
const fileInputRef = ref<HTMLInputElement | null>(null);
const inlineImageInputRef = ref<HTMLInputElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const uploadedPreviewUrls = ref<Record<string, string>>({});

type RichPreviewBlock =
  | { type: 'paragraph'; text: string; key: string }
  | { type: 'image'; label: string; assetId: string; occurrenceIdx: number; key: string };

const INLINE_IMG_RE = /\[图片:([^\]]+)\]/;

const hasInlineImages = computed(() => INLINE_IMG_RE.test(content.value || ''));

const richPreviewBlocks = computed<RichPreviewBlock[]>(() => {
  const raw = String(content.value || '').replace(/\r\n/g, '\n');
  const blocks: RichPreviewBlock[] = [];
  const re = /\[图片:([^\]]+)\]/g;
  let lastIdx = 0;
  let occ = 0;
  let m: RegExpExecArray | null;

  const pushText = (chunk: string, prefixKey: string) => {
    const lines = chunk.split('\n');
    lines.forEach((line, idx) => {
      if (!line.trim() && (idx === 0 || idx === lines.length - 1) && lines.length > 1) return;
      blocks.push({ type: 'paragraph', text: line, key: `${prefixKey}-p-${idx}` });
    });
  };

  while ((m = re.exec(raw)) !== null) {
    if (m.index > lastIdx) {
      pushText(raw.slice(lastIdx, m.index), `pre-${occ}`);
    }
    const inner = m[1].trim();
    const pipeIdx = inner.lastIndexOf('|');
    const label = pipeIdx > 0 ? inner.slice(0, pipeIdx).trim() : inner;
    const assetId = pipeIdx > 0 ? inner.slice(pipeIdx + 1).trim() : inner;
    blocks.push({
      type: 'image',
      label: label || assetId,
      assetId,
      occurrenceIdx: occ,
      key: `img-${occ}-${assetId}`,
    });
    occ++;
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < raw.length) {
    pushText(raw.slice(lastIdx), 'tail');
  }
  return blocks;
});

watch(hasInlineImages, (hasImg) => {
  const cur = String(fileName.value || '').trim();
  if (hasImg && (!cur || /\.txt$/i.test(cur))) {
    const base = cur.replace(/\.txt$/i, '').trim() || '防失联·免费领更多好资源';
    fileName.value = `${base}.docx`;
  } else if (!hasImg && /\.docx$/i.test(cur)) {
    const base = cur.replace(/\.docx$/i, '').trim() || '防失联·免费领更多好资源';
    fileName.value = `${base}.txt`;
  }
});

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

async function normalizeImageFileForDocx(file: File): Promise<{
  fileName: string;
  dataUrl: string;
  mimeType: string;
}> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const isWebp = file.type === 'image/webp' || /\.webp$/i.test(file.name);
  let cleanName = (file.name || '').trim();
  if (!cleanName || /^image\.(png|jpe?g|webp)$/i.test(cleanName)) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const ext = isWebp ? '.png' : /\.jpe?g$/i.test(cleanName) || file.type === 'image/jpeg' ? '.jpg' : '.png';
    cleanName = `插图_${hh}${mm}${ss}${ext}`;
  }
  if (!isWebp) {
    return {
      fileName: cleanName,
      dataUrl: rawDataUrl,
      mimeType: file.type || (/\.jpe?g$/i.test(cleanName) ? 'image/jpeg' : 'image/png'),
    };
  }
  // Convert WebP -> PNG via Canvas so Word/WPS/Netdisk DOCX previewers render it universally
  try {
    const pngDataUrl = await new Promise<string>((resolve, reject) => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 360;
        canvas.height = img.naturalHeight || 360;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('WebP decode failed'));
      img.src = rawDataUrl;
    });
    return {
      fileName: cleanName.replace(/\.webp$/i, '.png'),
      dataUrl: pngDataUrl,
      mimeType: 'image/png',
    };
  } catch {
    return {
      fileName: cleanName,
      dataUrl: rawDataUrl,
      mimeType: file.type || 'image/webp',
    };
  }
}

function getPreviewUrlForAsset(assetId: string): string {
  if (uploadedPreviewUrls.value[assetId]) {
    return uploadedPreviewUrls.value[assetId];
  }
  const tpl = templates.value.find((t) => t.imageAssetId === assetId);
  if (tpl?.imageUrl) {
    return tpl.imageUrl;
  }
  return `/api/promo/assets/${assetId}`;
}

function insertMarkerAtCursor(label: string, assetId: string) {
  const safeLabel = String(label || '插图.png').replace(/[\[\]|]/g, '');
  const marker = `[图片:${safeLabel}|${assetId}]`;
  const el = textareaRef.value;
  const cur = content.value || '';

  if (!el) {
    const sep = cur && !cur.endsWith('\n') ? '\n' : '';
    content.value = `${cur}${sep}${marker}\n`;
    return;
  }

  const start = el.selectionStart ?? cur.length;
  const end = el.selectionEnd ?? cur.length;
  const before = cur.slice(0, start);
  const after = cur.slice(end);
  const prefix = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
  const suffix = after.length > 0 && !after.startsWith('\n') ? '\n' : after.length === 0 ? '\n' : '';
  const inserted = `${prefix}${marker}${suffix}`;
  content.value = `${before}${inserted}${after}`;

  const nextPos = before.length + inserted.length;
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(nextPos, nextPos);
  });
}

async function handleInlineImageFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList).filter(
    (f) => /\.(png|jpe?g|webp)$/i.test(f.name) || /^image\/(png|jpeg|webp)$/i.test(f.type)
  );
  if (files.length === 0) {
    toast.error('仅支持插入 PNG / JPG / WebP 格式的图片');
    return;
  }
  if (!requireVipAction('图文广告植入')) {
    if (inlineImageInputRef.value) inlineImageInputRef.value.value = '';
    return;
  }

  uploadingInlineImage.value = true;
  try {
    let added = 0;
    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`「${file.name || '图片'}」超过 10 MB，请压缩后再插入`);
        continue;
      }
      const normalized = await normalizeImageFileForDocx(file);
      const uploaded = await api.uploadPromoImage({
        fileName: normalized.fileName,
        base64: normalized.dataUrl,
        mimeType: normalized.mimeType,
        saveAsTemplate: true,
        setAsDefault: false,
        position: recursive.value ? 'recursive' : 'top',
      });
      uploadedPreviewUrls.value = {
        ...uploadedPreviewUrls.value,
        [uploaded.assetId]: uploaded.url || normalized.dataUrl,
      };
      if (uploaded.template) {
        templates.value = [
          uploaded.template,
          ...templates.value.filter((t) => t.id !== uploaded.template!.id),
        ];
      }
      insertMarkerAtCursor(uploaded.fileName || normalized.fileName, uploaded.assetId);
      added++;
    }
    if (added > 0) {
      toast.success(`已将 ${added} 张图片插入正文，植入时将自动生成图文 Word 文档 (.docx)`);
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message || '正文插入图片失败');
    }
  } finally {
    uploadingInlineImage.value = false;
    if (inlineImageInputRef.value) inlineImageInputRef.value.value = '';
  }
}

function openInlineImagePicker() {
  if (!requireVipAction('图文广告植入')) return;
  inlineImageInputRef.value?.click();
}

function onInlineFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    void handleInlineImageFiles(input.files);
  }
}

function onTextareaPaste(ev: ClipboardEvent) {
  const items = Array.from(ev.clipboardData?.items || []);
  const imageFiles: File[] = [];
  for (const item of items) {
    if (item.kind === 'file' && /^image\/(png|jpeg|webp)$/i.test(item.type)) {
      const f = item.getAsFile();
      if (f) imageFiles.push(f);
    }
  }
  if (imageFiles.length > 0) {
    ev.preventDefault();
    void handleInlineImageFiles(imageFiles);
  }
}

function onTextareaDrop(ev: DragEvent) {
  inlineDragOver.value = false;
  const files = Array.from(ev.dataTransfer?.files || []).filter(
    (f) => /\.(png|jpe?g|webp)$/i.test(f.name) || /^image\/(png|jpeg|webp)$/i.test(f.type)
  );
  if (files.length > 0) {
    ev.preventDefault();
    void handleInlineImageFiles(files);
  }
}

function insertExistingTemplateIntoText(tpl: PromoTemplate) {
  if (!tpl.imageAssetId) return;
  if (!requireVipAction('图文广告植入')) return;
  insertMarkerAtCursor(tpl.fileName || tpl.name || '推广图.png', tpl.imageAssetId);
  toast.success(`已在正文中插入「${tpl.fileName || tpl.name}」`);
}

function removeInlineImageByOccurrence(targetIdx: number) {
  let occ = 0;
  const next = String(content.value || '').replace(/\[图片:[^\]]+\]\n?/g, (full) => {
    const keep = occ !== targetIdx;
    occ++;
    return keep ? full : '';
  });
  content.value = next.replace(/\n{3,}/g, '\n\n').trim();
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
  const finalName = hasInlineImages.value
    ? fileName.value.replace(/\.txt$/i, '.docx')
    : fileName.value;
  fileName.value = finalName;

  // Keep the selected/default text template in sync so one-click & batch pipelines use the latest text/DOCX content
  let updatedTextTpl = false;
  const targetTextId =
    activeTemplateId.value ||
    textTemplates.value.find((t) => t.isDefault)?.id ||
    textTemplates.value[0]?.id ||
    '';

  if (targetTextId) {
    templates.value = templates.value.map((t) => {
      if ((t.type || 'text') !== 'text') return t;
      if (t.id === targetTextId) {
        updatedTextTpl = true;
        return {
          ...t,
          fileName: finalName,
          content: content.value,
          isDefault: true,
          position: recursive.value ? 'recursive' : 'top',
        };
      }
      return { ...t, isDefault: false };
    });
  }

  if (!updatedTextTpl) {
    const newTpl: PromoTemplate = {
      id: `tpl_txt_${Date.now()}`,
      name: '默认图文引流说明',
      type: 'text',
      fileName: finalName,
      content: content.value,
      isDefault: true,
      position: recursive.value ? 'recursive' : 'top',
    };
    templates.value = [newTpl, ...templates.value];
    activeTemplateId.value = newTpl.id;
  }

  await api.updateSettings({
    promoInsertMode: insertMode.value,
    promoFileName: finalName,
    promoFileContent: content.value,
    promoTemplates: templates.value,
  });
  toast.success(
    `已设为全局默认植入方式：${
      insertMode.value === 'text'
        ? hasInlineImages.value
          ? '图文混排文档 (.docx)'
          : '文本广告 (.txt)'
        : insertMode.value === 'image'
        ? '图片广告'
        : '图文同时植入'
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
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label class="block text-xs font-bold text-slate-600">
                {{ hasInlineImages ? '植入图文文档文件名' : '植入文本文件名' }}
              </label>
              <span
                v-if="hasInlineImages"
                class="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-bold"
              >
                📄 已含插图 · 自动生成 Word 图文文档 (.docx)，夸克/百度网盘内点开直接看图
              </span>
              <span v-else class="text-[11px] text-slate-400">
                纯文字为 .txt；在下方正文中插入图片后将自动转为 .docx 图文文档
              </span>
            </div>
            <input v-model="fileName" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold" />
          </div>

          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="block text-xs font-bold text-slate-600">推广内容 / 引流说明（支持文字 + 二维码/海报插图混排）</label>
              <div class="flex items-center gap-2">
                <input
                  ref="inlineImageInputRef"
                  data-testid="promo-inline-image-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  multiple
                  class="hidden"
                  @change="onInlineFileChange"
                />
                <button
                  type="button"
                  data-testid="promo-insert-inline-image-btn"
                  :disabled="uploadingInlineImage"
                  class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition"
                  @click="openInlineImagePicker"
                >
                  <Loader2 v-if="uploadingInlineImage" class="w-3.5 h-3.5 animate-spin" />
                  <ImagePlus v-else class="w-3.5 h-3.5" />
                  {{ uploadingInlineImage ? '正在插入图片...' : '在正文中插入图片' }}
                </button>
              </div>
            </div>

            <!-- Quick insert chips from already uploaded promo images -->
            <div v-if="imageTemplates.length > 0" class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="text-slate-400 font-semibold">快捷插入已传图片：</span>
              <button
                v-for="imgTpl in imageTemplates.slice(0, 6)"
                :key="`quick-${imgTpl.id}`"
                type="button"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold transition"
                @click="insertExistingTemplateIntoText(imgTpl)"
              >
                <ImageIcon class="w-3 h-3 text-amber-600" />
                + {{ imgTpl.fileName }}
              </button>
            </div>

            <div class="relative">
              <textarea
                ref="textareaRef"
                v-model="content"
                rows="6"
                placeholder="输入防失联说明或引流文案，点击右上角「在正文中插入图片」，或直接把二维码截图 Ctrl/Cmd+V 粘贴进来..."
                class="w-full px-3.5 py-3 rounded-xl border bg-[#FAF9F6] focus:bg-white text-sm leading-relaxed transition"
                :class="inlineDragOver ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/30' : 'border-[#DFDBD2]'"
                @paste="onTextareaPaste"
                @dragover.prevent="inlineDragOver = true"
                @dragleave.prevent="inlineDragOver = false"
                @drop="onTextareaDrop"
              />
              <div class="text-[11px] text-slate-400 mt-1">
                支持在光标位置点击「在正文中插入图片」、拖拽本地图片到输入框，或截图后直接 <kbd class="px-1 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] text-slate-600">Ctrl/Cmd + V</kbd> 粘贴。
              </div>
            </div>

            <!-- Live Rich Document Preview -->
            <div
              v-if="hasInlineImages"
              data-testid="promo-inline-rich-preview"
              class="rounded-2xl border border-blue-200 bg-slate-50/80 p-3.5 space-y-2.5"
            >
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-extrabold text-slate-800 flex items-center gap-1.5">
                  <FileText class="w-3.5 h-3.5 text-blue-600" />
                  网盘内点开预览效果（{{ fileName }}）
                </span>
                <span class="text-[11px] text-slate-400">实际生成标准 Word 图文文档，手机/电脑点开即看</span>
              </div>

              <div class="rounded-xl bg-white border border-slate-200/90 shadow-xs p-4 max-h-80 overflow-y-auto space-y-2.5 text-sm text-slate-800 leading-relaxed">
                <template v-for="blk in richPreviewBlocks" :key="blk.key">
                  <p v-if="blk.type === 'paragraph'" class="whitespace-pre-wrap break-words min-h-[1.1rem]">
                    {{ blk.text }}
                  </p>
                  <div v-else class="py-1.5 flex flex-col items-center gap-1.5">
                    <img
                      :src="getPreviewUrlForAsset(blk.assetId)"
                      :alt="blk.label"
                      class="max-h-48 max-w-[260px] rounded-xl border border-slate-200 shadow-xs object-contain bg-white"
                    />
                    <div class="flex items-center gap-2">
                      <span class="text-[11px] text-slate-400">{{ blk.label }}</span>
                      <button
                        type="button"
                        class="px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-bold inline-flex items-center gap-0.5 transition"
                        @click="removeInlineImageByOccurrence(blk.occurrenceIdx)"
                      >
                        <X class="w-3 h-3" /> 移除此图
                      </button>
                    </div>
                  </div>
                </template>
              </div>
            </div>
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
                : hasInlineImages
                ? '一键批量植入图文文档 (.docx)'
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
