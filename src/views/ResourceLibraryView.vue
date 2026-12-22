<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ResourceLibrary, ResourceLibraryItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import ShareBatchScrapeModal from '@/components/ShareBatchScrapeModal.vue';
import {
  Library,
  Plus,
  Film,
  Star,
  Copy,
  Trash2,
  Share2,
  ArrowLeft,
  FolderPlus,
  FolderInput,
  Loader2,
} from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount, defaultDirForAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const directAccountId = ref('');
const directTargetDir = ref('/来自：分享');
const directTargetDirId = ref('');
const directSavingId = ref('');
const selectedDirectAccount = computed(
  () => accounts.value.find((a) => a.id === directAccountId.value) || null
);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === directAccountId.value)) {
    const preferred = pickPreferredAccount(list);
    if (preferred) {
      directAccountId.value = preferred.id;
      directTargetDir.value = defaultDirForAccount(preferred);
    }
  }
});
const libraries = ref<ResourceLibrary[]>([]);
const activeTab = ref<'my' | 'shared'>('my');
const selectedLibId = ref('');
const showCreateLib = ref(false);
const showScrapeModal = ref(false);
const showAddItem = ref(false);

const newLibName = ref('');
const newLibDesc = ref('');
const newLibCat = ref('4K电影');

const newItemTitle = ref('');
const newItemUrl = ref('');
const newItemPasscode = ref('');

const selectedLib = computed(() => libraries.value.find((l) => l.id === selectedLibId.value) || null);
const displayedLibs = computed(() =>
  activeTab.value === 'shared' ? libraries.value.filter((l) => l.isPublic) : libraries.value
);

async function loadLibraries() {
  try {
    const res = await api.getLibraries();
    libraries.value = res.libraries;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCreateLibrary() {
  if (!newLibName.value.trim()) {
    toast.error('请填写资源库名称');
    return;
  }
  const res = await api.createLibrary({
    name: newLibName.value.trim(),
    description: newLibDesc.value.trim(),
    category: newLibCat.value,
    isPublic: true,
  });
  toast.success(res.message);
  showCreateLib.value = false;
  newLibName.value = '';
  newLibDesc.value = '';
  await loadLibraries();
}

async function handleAddItem() {
  if (!selectedLib.value || !newItemTitle.value.trim()) {
    toast.error('请填写资源标题');
    return;
  }
  const res = await api.addLibraryItem(selectedLib.value.id, {
    title: newItemTitle.value.trim(),
    shareUrl: newItemUrl.value.trim(),
    passcode: newItemPasscode.value.trim(),
    category: selectedLib.value.category,
  });
  toast.success(res.message);
  showAddItem.value = false;
  newItemTitle.value = '';
  newItemUrl.value = '';
  newItemPasscode.value = '';
  await loadLibraries();
}

async function removeItem(itemId: string) {
  if (!selectedLib.value) return;
  await api.deleteLibraryItem(selectedLib.value.id, itemId);
  await loadLibraries();
}

async function copyShareCode(lib: ResourceLibrary) {
  const txt = `【${lib.name}】共享资源库口令：${lib.shareCode}\n内含 ${lib.itemCount} 条精选资源，在盘了嘛工作台「订阅与口令导入」粘贴即可一键导入！`;
  try {
    await navigator.clipboard.writeText(txt);
    toast.success(`已复制共享资源库口令：${lib.shareCode}`);
  } catch {
    toast.info(txt);
  }
}

async function exportLibraryText(lib: ResourceLibrary) {
  const txt = lib.items
    .map((it, idx) => `${idx + 1}. ${it.title} (${it.year} · ★${it.rating})\n链接：${it.shareUrl}${it.passcode ? ` 提取码：${it.passcode}` : ''}`)
    .join('\n\n');
  try {
    await navigator.clipboard.writeText(txt);
    toast.success(`已批量导出复制「${lib.name}」全部 ${lib.items.length} 条链接！`);
  } catch {
    toast.info('已整理导出文本');
  }
}

async function handleDirectSaveItem(it: ResourceLibraryItem) {
  const accId = directAccountId.value || accounts.value[0]?.id || '';
  if (!accId) {
    toast.error('请先绑定一个网盘账号再执行一键直存');
    return;
  }
  if (!it.shareUrl?.trim()) {
    toast.error('该资源条目缺少有效分享链接');
    return;
  }
  directSavingId.value = it.id;
  try {
    const res = await api.runPipeline({
      links: [
        {
          url: it.shareUrl,
          passcode: it.passcode,
          driveType: it.driveType,
          label: it.title,
        },
      ],
      targetAccountId: accId,
      targetDirPath: directTargetDir.value || '/来自：分享',
      targetDirId: directTargetDirId.value || undefined,
      options: {
        cleanAds: true,
        insertPromo: false,
        cleanRename: true,
        createShare: false,
      },
    });
    if (res.totals.succeeded > 0) {
      const first = res.items[0];
      toast.success(`一键直存成功：「${it.title}」已存入 ${first?.savedFolderPath || directTargetDir.value}`);
    } else {
      toast.error(res.items[0]?.message || res.summary || '一键直存失败');
    }
  } catch (err: any) {
    toast.error(err.message || '一键直存失败');
  } finally {
    directSavingId.value = '';
  }
}

onMounted(async () => {
  void loadLibraries();
  try {
    const [, setRes] = await Promise.all([refreshWorkspaceMode(), api.getSettings()]);
    const preferred = pickPreferredAccount(accounts.value, setRes.settings.lastTargetAccountId);
    if (preferred) {
      directAccountId.value = preferred.id;
      directTargetDir.value = defaultDirForAccount(preferred, setRes.settings.lastTargetDir);
    }
  } catch {
    // non-fatal
  }
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="resource-library-view">
    <PageGuideBanner
      page-key="library"
      purpose="把你的优质分享按分类整理成可视化海报卡片库，支持 TMDB/内置批量影视刮削、生成共享口令与一键导出。"
      :steps="['点进任意资源库查看海报卡片，或点「新建资源库」建专题库', '点「批量影视刮削」自动匹配海报、评分、年份与简介', '点「复制共享口令」可把整库分享给他人一键导入']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">资源库管理（ResourceLibrary）</h1>
        <p class="text-sm text-slate-500 mt-1">我的资源库（MyLibrary）、共享资源库（ShareLibraries）、海报卡片详情与批量影视刮削。</p>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          data-testid="open-scrape-modal-btn"
          class="px-4 py-2.5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold text-xs inline-flex items-center gap-1.5"
          @click="showScrapeModal = true"
        >
          <Film class="w-4 h-4" />
          批量影视刮削
        </button>
        <button
          type="button"
          data-testid="open-create-library-btn"
          class="px-4 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-md shadow-blue-600/20"
          @click="showCreateLib = !showCreateLib"
        >
          <Plus class="w-4 h-4" />
          新建资源库
        </button>
      </div>
    </div>

    <!-- Create Library Form -->
    <section v-if="showCreateLib" class="studio-card p-5 space-y-3 border-blue-200 bg-blue-50/20">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input v-model="newLibName" type="text" placeholder="资源库名称（如：2026 豆瓣高分电影库）" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm" />
        <select v-model="newLibCat" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
          <option v-for="c in ['4K电影', '热门剧集', 'AI工具', '考研资料', '设计素材', '纪录片', '综合精选']" :key="c" :value="c">{{ c }}</option>
        </select>
        <input v-model="newLibDesc" type="text" placeholder="简介说明（选填）" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm" />
      </div>
      <div class="flex justify-end">
        <button type="button" class="px-5 py-2 rounded-xl bg-blue-600 text-white font-bold text-xs" @click="handleCreateLibrary">创建资源库</button>
      </div>
    </section>

    <!-- Library List vs LibraryDetail -->
    <template v-if="!selectedLib">
      <div class="inline-flex p-1 rounded-2xl bg-white border border-[#EAE6DF]">
        <button
          type="button"
          class="px-4 py-1.5 rounded-xl text-xs font-bold transition"
          :class="activeTab === 'my' ? 'bg-slate-900 text-white' : 'text-slate-600'"
          @click="activeTab = 'my'"
        >
          我的资源库（MyLibrary · {{ libraries.length }}）
        </button>
        <button
          type="button"
          class="px-4 py-1.5 rounded-xl text-xs font-bold transition"
          :class="activeTab === 'shared' ? 'bg-slate-900 text-white' : 'text-slate-600'"
          @click="activeTab = 'shared'"
        >
          共享资源库（ShareLibraries）
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          v-for="lib in displayedLibs"
          :key="lib.id"
          class="studio-card studio-card-hover overflow-hidden flex flex-col justify-between"
        >
          <div class="p-5 text-white relative" :style="{ background: lib.coverUrl }">
            <div class="flex items-center justify-between gap-2">
              <span class="px-2.5 py-0.5 rounded-full bg-white/20 text-[11px] font-bold">{{ lib.category }}</span>
              <span class="px-2.5 py-0.5 rounded-full bg-black/30 text-[11px] font-mono font-bold">{{ lib.shareCode }}</span>
            </div>
            <h3 class="text-lg font-extrabold mt-3">{{ lib.name }}</h3>
            <p class="text-xs text-white/85 mt-1">{{ lib.description }}</p>
          </div>
          <div class="p-4 flex items-center justify-between gap-2 bg-white">
            <span class="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <Library class="w-4 h-4 text-blue-600" />
              共 {{ lib.itemCount }} 条海报资源
            </span>
            <div class="flex items-center gap-2">
              <button type="button" class="px-3 py-1.5 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="copyShareCode(lib)">
                <Share2 class="w-3.5 h-3.5" />
                口令
              </button>
              <button
                type="button"
                :data-testid="`open-library-${lib.id}`"
                class="px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                @click="selectedLibId = lib.id"
              >
                进入海报库 →
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- LibraryDetail Poster Grid -->
    <template v-else>
      <div class="studio-card p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <button type="button" class="px-3 py-1.5 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] text-xs font-bold inline-flex items-center gap-1" @click="selectedLibId = ''">
              <ArrowLeft class="w-3.5 h-3.5" /> 返回列表
            </button>
            <h2 class="font-extrabold text-lg text-slate-900">{{ selectedLib.name }}</h2>
            <span class="px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 font-mono text-xs font-bold">{{ selectedLib.shareCode }}</span>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold inline-flex items-center gap-1" @click="exportLibraryText(selectedLib)">
              <Copy class="w-3.5 h-3.5" /> 批量导出链接
            </button>
            <button type="button" class="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1" @click="showAddItem = !showAddItem">
              <FolderPlus class="w-3.5 h-3.5" /> 收录资源
            </button>
          </div>
        </div>

        <div v-if="showAddItem" class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <input v-model="newItemTitle" type="text" placeholder="资源名称" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          <input v-model="newItemUrl" type="text" placeholder="分享链接" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          <input v-model="newItemPasscode" type="text" placeholder="提取码" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          <button type="button" class="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold text-xs" @click="handleAddItem">确认收录</button>
        </div>

        <div v-if="accounts.length > 0" class="rounded-2xl bg-emerald-50/50 border border-emerald-200/80 p-3 flex flex-col md:flex-row md:items-center gap-2.5">
          <div class="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800 shrink-0">
            <FolderInput class="w-4 h-4 text-emerald-600" />
            卡片一键直存到：
          </div>
          <select
            v-model="directAccountId"
            class="px-3 py-2 rounded-xl border border-emerald-200 bg-white text-xs font-bold text-slate-800"
          >
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
            </option>
          </select>
          <div class="flex-1 min-w-[220px]">
            <DirectoryPicker
              v-model="directTargetDir"
              v-model:dir-id="directTargetDirId"
              :account="selectedDirectAccount"
              placeholder="/来自：分享"
              compact
            />
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div v-for="it in selectedLib.items" :key="it.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 flex gap-3.5">
            <div
              class="w-20 h-28 rounded-xl shrink-0 p-2 text-white flex flex-col justify-between shadow-sm"
              :style="it.posterUrl.startsWith('http') ? { backgroundImage: `url(${it.posterUrl})`, backgroundSize: 'cover' } : { background: it.posterUrl }"
            >
              <span class="text-[10px] font-bold bg-black/40 px-1.5 py-0.5 rounded self-start">{{ it.year }}</span>
              <span class="text-[11px] font-extrabold leading-tight line-clamp-2">{{ it.title.slice(0, 10) }}</span>
            </div>
            <div class="min-w-0 flex-1 flex flex-col justify-between gap-2">
              <div>
                <div class="flex items-center justify-between gap-2">
                  <h4 class="font-extrabold text-sm text-slate-900 truncate">{{ it.title }}</h4>
                  <span class="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-600 shrink-0">
                    <Star class="w-3.5 h-3.5 fill-amber-400 text-amber-500" /> {{ it.rating }}
                  </span>
                </div>
                <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                  <span class="px-2 py-0.5 rounded border text-[10px] font-bold" :class="[DRIVE_MAP[it.driveType]?.badgeBg, DRIVE_MAP[it.driveType]?.badgeText]">
                    {{ DRIVE_MAP[it.driveType]?.shortName }}
                  </span>
                  <span v-if="it.seasonEpisode" class="text-[11px] font-bold text-indigo-700">{{ it.seasonEpisode }}</span>
                </div>
                <p class="text-xs text-slate-500 mt-1 line-clamp-2">{{ it.overview }}</p>
              </div>
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-mono text-blue-700 truncate">{{ it.shareUrl }}</span>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    :data-testid="`library-direct-save-${it.id}`"
                    :disabled="directSavingId === it.id"
                    class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-[11px] inline-flex items-center gap-1"
                    @click="handleDirectSaveItem(it)"
                  >
                    <Loader2 v-if="directSavingId === it.id" class="w-3 h-3 animate-spin" />
                    <FolderInput v-else class="w-3 h-3" />
                    一键直存
                  </button>
                  <button type="button" class="text-slate-400 hover:text-rose-600 shrink-0" @click="removeItem(it.id)">
                    <Trash2 class="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <ShareBatchScrapeModal
      :visible="showScrapeModal"
      :libraries="libraries"
      :default-library-id="selectedLibId"
      @close="showScrapeModal = false"
      @scraped="loadLibraries"
    />
  </div>
</template>
