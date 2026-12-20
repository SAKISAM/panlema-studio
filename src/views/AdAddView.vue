<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { PromoTemplate } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Megaphone, Folder, CheckCircle2, Loader2 } from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const accountId = ref('');
const directories = ref<Array<{ id: string; name: string; path: string }>>([]);
const selectedFolderIds = ref<string[]>([]);

const templates = ref<PromoTemplate[]>([]);
const activeTemplateId = ref('');
const fileName = ref('防失联·免费领更多好资源.txt');
const content = ref('');
const recursive = ref(false);
const executing = ref(false);
const lastInsertedPaths = ref<string[]>([]);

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
  if (templates.value.length > 0) {
    selectTemplate(templates.value[0]);
  } else {
    fileName.value = setRes.settings.promoFileName;
    content.value = setRes.settings.promoFileContent;
  }
}

function selectTemplate(tpl: PromoTemplate) {
  activeTemplateId.value = tpl.id;
  fileName.value = tpl.fileName;
  content.value = tpl.content;
  recursive.value = tpl.position === 'recursive';
}

async function loadDirs() {
  if (!accountId.value) return;
  try {
    const res = await api.listDirectories(accountId.value);
    directories.value = res.directories;
    const activeAcc = accounts.value.find((a) => a.id === accountId.value);
    if (activeAcc?.mode === 'real') {
      // On real accounts, let user explicitly pick target folders for safety
      selectedFolderIds.value = [];
    } else {
      selectedFolderIds.value = res.directories.slice(1, 3).map((d) => d.id);
      if (selectedFolderIds.value.length === 0 && res.directories[0]) {
        selectedFolderIds.value = [res.directories[0].id];
      }
    }
  } catch {
    directories.value = [];
  }
}

watch(accountId, () => {
  void loadDirs();
});

function toggleDir(id: string) {
  if (selectedFolderIds.value.includes(id)) selectedFolderIds.value = selectedFolderIds.value.filter((x) => x !== id);
  else selectedFolderIds.value.push(id);
}

async function handleExecute() {
  if (selectedFolderIds.value.length === 0) {
    toast.error('请至少勾选一个目标文件夹');
    return;
  }
  executing.value = true;
  try {
    const res = await api.executeAdAdd({
      accountId: accountId.value,
      targetFolderIds: selectedFolderIds.value,
      fileName: fileName.value,
      content: content.value,
      recursive: recursive.value,
    });
    lastInsertedPaths.value = res.insertedPaths;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    executing.value = false;
  }
}

onMounted(async () => {
  await loadInitial();
  await loadDirs();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="ad-add-view">
    <PageGuideBanner
      page-key="ad_add"
      purpose="往多个网盘文件夹里批量植入你的防失联说明、公众号/群二维码 TXT 或引流素材，支持顶层或递归所有子目录。"
      :steps="['选好目标网盘并勾选要植入推广文件的多个目录', '点选预设推广模板，或自定义文件名和正文内容', '选择仅顶层或递归子目录，点一键批量植入']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">广告植入工作台（AdAdd）</h1>
      <p class="text-sm text-slate-500 mt-1">多套推广素材模板自由切换，一键批量写入多个资源目录，打造防失联私域回流入口。</p>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Account & Multi-Folder Selector -->
      <section class="studio-card p-5 lg:col-span-5 space-y-4">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">选择网盘账号</label>
          <select v-model="accountId" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>勾选目标文件夹（已选 {{ selectedFolderIds.length }} 个）</span>
            <button type="button" class="text-blue-600 hover:underline" @click="selectedFolderIds = directories.map((d) => d.id)">全选</button>
          </div>
          <div class="max-h-72 overflow-y-auto space-y-1.5 pr-1">
            <label
              v-for="d in directories"
              :key="d.id"
              class="flex items-center gap-2.5 rounded-xl border p-2.5 cursor-pointer text-xs transition"
              :class="selectedFolderIds.includes(d.id) ? 'border-amber-400 bg-amber-50/50' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
            >
              <input type="checkbox" :checked="selectedFolderIds.includes(d.id)" class="rounded text-amber-600" @change="toggleDir(d.id)" />
              <Folder class="w-4 h-4 text-amber-600 shrink-0" />
              <span class="truncate font-bold text-slate-800">{{ d.path }}</span>
            </label>
          </div>
        </div>
      </section>

      <!-- Right: Promo Template & Content -->
      <section class="studio-card p-5 lg:col-span-7 space-y-4">
        <div class="space-y-2">
          <div class="text-xs font-bold text-slate-600">选用预设推广素材模板</div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="tpl in templates"
              :key="tpl.id"
              type="button"
              class="px-3 py-1.5 rounded-xl text-xs font-bold border transition"
              :class="activeTemplateId === tpl.id ? 'bg-amber-500 text-white border-amber-500' : 'bg-[#FAF9F6] text-slate-700 border-[#EAE6DF]'"
              @click="selectTemplate(tpl)"
            >
              {{ tpl.name }}
            </button>
          </div>
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">植入推广文件名</label>
          <input v-model="fileName" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold" />
        </div>

        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">推广内容 / 引流说明</label>
          <textarea v-model="content" rows="6" class="w-full px-3.5 py-3 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm leading-relaxed" />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F0ECE4]">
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
            class="px-6 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md shadow-amber-500/20"
            @click="handleExecute"
          >
            <Loader2 v-if="executing" class="w-4 h-4 animate-spin" />
            <Megaphone v-else class="w-4 h-4" />
            一键批量植入推广
          </button>
        </div>
      </section>
    </div>

    <section v-if="lastInsertedPaths.length > 0" class="studio-card p-5 border-emerald-200 bg-emerald-50/30 space-y-2">
      <div class="font-extrabold text-sm text-emerald-800 flex items-center gap-1.5">
        <CheckCircle2 class="w-4 h-4 text-emerald-600" />
        本次已成功写入 {{ lastInsertedPaths.length }} 个位置：
      </div>
      <div class="flex flex-wrap gap-2">
        <span v-for="p in lastInsertedPaths" :key="p" class="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-xs font-mono text-emerald-900">
          {{ p }}
        </span>
      </div>
    </section>
  </div>
</template>
