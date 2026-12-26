<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { UploadRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, formatBytes, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import { Upload, FileUp, CheckCircle2, Trash2, Loader2, Sparkles } from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const targetAccountId = ref('');
const targetDirPath = ref('/来自：分享');
const targetDirId = ref('');
const selectedAccount = computed(
  () => accounts.value.find((a) => a.id === targetAccountId.value) || null
);
const pendingFiles = ref<
  Array<{ name: string; sizeBytes: number; mimeType: string; content?: string; contentBase64?: string }>
>([]);
const MAX_DIRECT_UPLOAD_BYTES = 25 * 1024 * 1024;
const rawRecords = ref<UploadRecord[]>([]);
const records = computed(() => filterDemoList(rawRecords.value));
const uploading = ref(false);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === targetAccountId.value)) {
    const preferred = pickPreferredAccount(list);
    if (preferred) {
      targetAccountId.value = preferred.id;
      targetDirPath.value = preferred.mode === 'real' ? '/来自：分享' : '/我的推广资源/2026-12';
    }
  }
});

async function loadData() {
  try {
    const [, uplRes] = await Promise.all([refreshWorkspaceMode(), api.getUploads()]);
    rawRecords.value = uplRes.records;
    const preferred = pickPreferredAccount(accounts.value);
    if (preferred) {
      targetAccountId.value = preferred.id;
      targetDirPath.value = preferred.mode === 'real' ? '/来自：分享' : '/我的推广资源/2026-12';
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`));
    reader.readAsDataURL(file);
  });
}

async function handleFileSelect(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const list = input.files;
  if (!list) return;
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    if (f.size > MAX_DIRECT_UPLOAD_BYTES) {
      toast.error(`「${f.name}」超过 25 MB 直传上限，大体积文件请使用网盘官方客户端上传`);
      continue;
    }
    const isText =
      f.type.startsWith('text/') || /\.(txt|md|json|csv|srt|ass|log|xml)$/i.test(f.name);
    let content: string | undefined;
    let contentBase64: string | undefined;
    try {
      if (isText) {
        content = await f.text();
      } else {
        contentBase64 = await readFileAsBase64(f);
      }
    } catch (err: any) {
      toast.error(err?.message || `读取文件「${f.name}」失败`);
      continue;
    }
    pendingFiles.value.push({
      name: f.name,
      sizeBytes: f.size,
      mimeType: f.type || (isText ? 'text/plain' : 'application/octet-stream'),
      content,
      contentBase64,
    });
  }
  input.value = '';
}

function addPresetPromoFiles() {
  pendingFiles.value.push(
    {
      name: '防失联·免费领更多好资源.txt',
      sizeBytes: 96,
      mimeType: 'text/plain',
      content: '欢迎收藏我们的精选资源更新页，链接失效私信补链！',
    },
    {
      name: '2026精选资源索引目录.txt',
      sizeBytes: 120,
      mimeType: 'text/plain',
      content: '【2026 精选资源索引】\n1. AI 效率工具合集\n2. 考研考公真题包\n3. 持续更新防失联说明',
    }
  );
  toast.info('已添加 2 个演示上传文件到待传队列');
}

function removePending(idx: number) {
  pendingFiles.value.splice(idx, 1);
}

async function handleStartUpload() {
  if (!targetAccountId.value) {
    toast.error('请先选择目标网盘账号');
    return;
  }
  if (pendingFiles.value.length === 0) {
    toast.error('请先选择本地文件，或点击“添加演示上传文件”');
    return;
  }
  uploading.value = true;
  try {
    const res = await api.createUploads({
      accountId: targetAccountId.value,
      targetDirPath: targetDirPath.value.trim() || '/我的推广资源',
      targetDirId: targetDirId.value || undefined,
      files: pendingFiles.value,
    });
    toast.success(res.message);
    pendingFiles.value = [];
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    uploading.value = false;
  }
}

async function handleDeleteRecord(id: string) {
  try {
    await api.deleteUpload(id);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  }
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="upload-view">
    <PageGuideBanner
      page-key="upload"
      purpose="把本地文件上传到指定网盘目录。"
      :steps="['选择网盘和目录', '添加本地文件', '开始上传，在下方查看记录']"
    >
      <button
        type="button"
        data-testid="upload-add-preset-btn"
        class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs shrink-0"
        @click="addPresetPromoFiles"
      >
        <Sparkles class="w-4 h-4 text-amber-600" />
        试试示例
      </button>
    </PageGuideBanner>

    <!-- UploadCreate Card -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <h2 class="text-base font-extrabold text-slate-900 flex items-center gap-2">
        <Upload class="w-5 h-5 text-blue-600" />
        新建上传
      </h2>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">网盘账号</label>
          <select v-model="targetAccountId" class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '体验沙盒' : '真实网盘' }}）
            </option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1.5">保存目录</label>
          <DirectoryPicker
            v-model="targetDirPath"
            v-model:dir-id="targetDirId"
            :account="selectedAccount"
            placeholder="/来自：分享"
          />
        </div>
      </div>

      <label class="block rounded-2xl border-2 border-dashed border-[#D8D2C7] hover:border-blue-400 bg-[#FAF9F6] p-6 text-center cursor-pointer transition">
        <FileUp class="w-8 h-8 text-blue-600 mx-auto mb-2" />
        <div class="font-bold text-sm text-slate-800">选择文件，可多选</div>
        <div class="text-xs text-slate-400 mt-1">支持图片、文档、PDF、压缩包、文本等任意文件（单文件 ≤ 25 MB 真实直传云端）</div>
        <input type="file" multiple class="hidden" @change="handleFileSelect" />
      </label>

      <div v-if="pendingFiles.length > 0" class="space-y-2">
        <div class="text-xs font-bold text-slate-600">待上传 {{ pendingFiles.length }} 个</div>
        <div
          v-for="(pf, idx) in pendingFiles"
          :key="`${pf.name}-${idx}`"
          class="flex items-center justify-between gap-2 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-3.5 py-2.5 text-sm"
        >
          <div class="truncate font-semibold text-slate-800">
            {{ pf.name }} <span class="text-xs text-slate-400 ml-1">{{ formatBytes(pf.sizeBytes) }}</span>
          </div>
          <button type="button" class="text-slate-400 hover:text-rose-600" @click="removePending(idx)">
            <Trash2 class="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          data-testid="upload-start-btn"
          :disabled="uploading"
          class="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md shadow-blue-600/20"
          @click="handleStartUpload"
        >
          <Loader2 v-if="uploading" class="w-4 h-4 animate-spin" />
          <Upload v-else class="w-4 h-4" />
          {{ uploading ? '正在上传...' : `上传 ${pendingFiles.length} 个文件` }}
        </button>
      </div>
    </section>

    <!-- UploadRecords List -->
    <section class="studio-card overflow-hidden">
      <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex items-center justify-between">
        <h2 class="font-extrabold text-slate-900 text-base">上传记录（{{ records.length }}）</h2>
      </div>
      <div class="divide-y divide-[#F0ECE4]">
        <div v-if="records.length === 0" class="p-10 text-center text-sm text-slate-400">暂无上传记录</div>
        <div v-for="rec in records" :key="rec.id" class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1 min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <CheckCircle2 class="w-4 h-4 text-emerald-500 shrink-0" />
              <span class="font-bold text-sm text-slate-900 break-all">{{ rec.fileName }}</span>
              <span class="text-xs text-slate-400">{{ formatBytes(rec.sizeBytes) }}</span>
            </div>
            <div class="text-xs text-slate-500 flex flex-wrap gap-3">
              <span>{{ rec.accountName }} → {{ rec.targetDirPath }}</span>
              <span>{{ rec.message }}</span>
              <span>{{ formatTimeAgo(rec.createdAt) }}</span>
            </div>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <div class="w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full bg-emerald-500 rounded-full" :style="{ width: `${rec.progress}%` }" />
            </div>
            <span class="text-xs font-extrabold text-emerald-700">{{ rec.progress }}%</span>
            <button type="button" class="p-1.5 text-slate-400 hover:text-rose-600" @click="handleDeleteRecord(rec.id)">
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
