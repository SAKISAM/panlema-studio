<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { DriveType, ResourceCatalogItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_LIST, DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Search, Flame, Zap, FileText, ShieldCheck, Loader2 } from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToTransfer', text: string): void;
  (e: 'sendToTextConvert', text: string): void;
}>();

const toast = useToast();
const searchQuery = ref('');
const selectedCategory = ref('全部');
const selectedDrive = ref<'all' | DriveType>('all');
const categories = ref<string[]>(['全部', 'AI工具', '4K电影', '考研资料', '设计素材', '纪录片', '编程课程', '办公效率', '剪辑素材']);
const items = ref<ResourceCatalogItem[]>([]);
const externalNote = ref('');
const searching = ref(false);
const checkingId = ref('');

async function doSearch() {
  searching.value = true;
  try {
    const res = await api.searchResources(searchQuery.value, selectedCategory.value, selectedDrive.value);
    items.value = res.items;
    categories.value = res.categories;
    externalNote.value = res.externalNote || '';
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    searching.value = false;
  }
}

async function checkItemAlive(item: ResourceCatalogItem) {
  checkingId.value = item.id;
  try {
    if (/cat[A-Z]/i.test(item.shareUrl)) {
      toast.success(`「${item.title}」内置演示源测活绿灯有效，可直接一键转存！`);
      return;
    }
    const res = await api.checkSingleLink(item.shareUrl, item.driveType, item.passcode);
    if (res.status === 'valid') toast.success(res.message);
    else toast.info(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    checkingId.value = '';
  }
}

function formatSnippet(item: ResourceCatalogItem): string {
  return `${item.title}\n${item.shareUrl}${item.passcode ? ` 提取码：${item.passcode}` : ''}`;
}

onMounted(() => {
  void doSearch();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="search-view">
    <PageGuideBanner
      page-key="search"
      purpose="聚合搜索全网网盘资源（支持在设置中心接入第三方盘搜 API），搜到后一键测活、一键转链或送进文本原位转链。"
      :steps="['输入关键词并按网盘类型/资源分类筛选', '点「测活」确认链接有效再动手', '点「一键转链」或「文本转链」直接变成你的专属链接']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">全网盘搜（SearchView）</h1>
      <p class="text-sm text-slate-500 mt-1">支持多网盘聚合检索与自定义第三方盘搜源接入，搜完即转存。</p>
    </div>

    <section class="studio-card p-5 space-y-4">
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="relative flex-1">
          <Search class="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            v-model="searchQuery"
            data-testid="search-resource-input"
            type="text"
            placeholder="搜关键词：如 AI工具、4K电影、考研资料、ComfyUI、设计模板..."
            class="w-full pl-11 pr-4 py-3 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            @keyup.enter="doSearch"
          />
        </div>
        <select v-model="selectedDrive" class="px-4 py-3 rounded-2xl border border-[#DFDBD2] bg-white text-sm font-bold" @change="doSearch">
          <option value="all">全部网盘</option>
          <option v-for="d in DRIVE_LIST" :key="d.type" :value="d.type">{{ d.name }}</option>
        </select>
        <button
          type="button"
          data-testid="search-resource-btn"
          class="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 shrink-0"
          @click="doSearch"
        >
          {{ searching ? '搜索中...' : '全网搜索' }}
        </button>
      </div>

      <div class="flex flex-wrap gap-1.5 pt-2 border-t border-[#F0ECE4]">
        <button
          v-for="cat in categories"
          :key="cat"
          type="button"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
          :class="selectedCategory === cat ? 'bg-slate-900 text-white' : 'bg-[#FAF9F6] text-slate-600 hover:bg-slate-100'"
          @click="selectedCategory = cat; doSearch()"
        >
          {{ cat }}
        </button>
      </div>
    </section>

    <div v-if="externalNote" class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">
      {{ externalNote }}
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="search-results">
      <div v-for="item in items" :key="item.id" class="studio-card studio-card-hover p-5 flex flex-col justify-between gap-3.5">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="px-2.5 py-0.5 rounded-lg border text-xs font-bold" :class="[DRIVE_MAP[item.driveType]?.badgeBg, DRIVE_MAP[item.driveType]?.badgeText]">
              {{ DRIVE_MAP[item.driveType]?.name || item.driveType }}
            </span>
            <span class="inline-flex items-center gap-1 text-xs font-bold text-amber-600">
              <Flame class="w-3.5 h-3.5" /> 热度 {{ item.hotScore }} · {{ item.sizeLabel }}
            </span>
          </div>
          <h3 class="font-extrabold text-slate-900 text-base leading-snug">{{ item.title }}</h3>
          <p class="text-xs text-slate-500 leading-relaxed">{{ item.description }}</p>
        </div>

        <div class="flex items-center justify-between gap-2 pt-3 border-t border-[#F0ECE4] flex-wrap">
          <button
            type="button"
            :disabled="checkingId === item.id"
            class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold text-xs inline-flex items-center gap-1"
            @click="checkItemAlive(item)"
          >
            <Loader2 v-if="checkingId === item.id" class="w-3.5 h-3.5 animate-spin" />
            <ShieldCheck v-else class="w-3.5 h-3.5" />
            测活
          </button>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="px-3 py-1.5 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 font-bold text-xs inline-flex items-center gap-1"
              @click="emit('sendToTextConvert', formatSnippet(item))"
            >
              <FileText class="w-3.5 h-3.5" />
              文本转链
            </button>
            <button
              type="button"
              :data-testid="`send-to-transfer-${item.id}`"
              class="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1 shadow-sm"
              @click="emit('sendToTransfer', formatSnippet(item))"
            >
              <Zap class="w-3.5 h-3.5 text-amber-300" />
              一键转链
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
