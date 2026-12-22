<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveType, ResourceCatalogItem } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_LIST, DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import {
  Search,
  Flame,
  Zap,
  FileText,
  ShieldCheck,
  Loader2,
  ExternalLink,
  BookOpen,
  Film,
  Sparkles,
  FolderInput,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToTransfer', text: string): void;
  (e: 'sendToTextConvert', text: string): void;
}>();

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
const searchQuery = ref('');
const selectedCategory = ref('全部');
const selectedDrive = ref<'all' | DriveType>('all');
const activeScene = ref<'exam' | 'general'>('general');
const quickGrabLink = ref('');

const categories = ref<string[]>([
  '全部',
  '考试资料',
  '影视/短剧',
  'AI工具',
  '4K电影',
  '考研资料',
  '设计素材',
  '纪录片',
  '编程课程',
  '办公效率',
  '剪辑素材',
]);
const items = ref<ResourceCatalogItem[]>([]);
const externalNote = ref('');
const searching = ref(false);
const checkingId = ref('');

const defaultSources = ref({
  exam: {
    name: '考试日历 · 考试资料源',
    url: 'https://www.examcalenders.com/calendar',
  },
  general: {
    name: 'KK小站 · 全网综合盘搜',
    url: 'https://www.pioz.cn/',
    directSearchUrl: 'https://www.pioz.cn/',
  },
});

const piozDirectUrl = computed(() =>
  searchQuery.value.trim()
    ? `https://www.pioz.cn/?s=${encodeURIComponent(searchQuery.value.trim())}`
    : defaultSources.value.general.url
);

async function doSearch(explicitScene = '') {
  searching.value = true;
  try {
    const res = await api.searchResources(
      searchQuery.value,
      selectedCategory.value,
      selectedDrive.value,
      explicitScene
    );
    items.value = res.items;
    categories.value = res.categories;
    externalNote.value = res.externalNote || '';
    if (res.activeScene) activeScene.value = res.activeScene;
    if (res.defaultSources) defaultSources.value = res.defaultSources;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    searching.value = false;
  }
}

function selectScene(scene: 'exam' | 'general') {
  activeScene.value = scene;
  selectedCategory.value = scene === 'exam' ? '考试资料' : '全部';
  void doSearch(scene);
}

function handleSelectCategory(cat: string) {
  selectedCategory.value = cat;
  const isExam = ['考试资料', '考研资料'].includes(cat);
  activeScene.value = isExam ? 'exam' : 'general';
  void doSearch(isExam ? 'exam' : 'general');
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

async function handleDirectSave(item: ResourceCatalogItem) {
  const accId = directAccountId.value || accounts.value[0]?.id || '';
  if (!accId) {
    toast.error('请先绑定一个网盘账号再执行一键直存');
    return;
  }
  directSavingId.value = item.id;
  try {
    const res = await api.runPipeline({
      links: [
        {
          url: item.shareUrl,
          passcode: item.passcode,
          driveType: item.driveType,
          label: item.title,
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
      toast.success(`一键直存成功：「${item.title}」已存入 ${first?.savedFolderPath || directTargetDir.value}`);
    } else {
      toast.error(res.items[0]?.message || res.summary || '一键直存失败');
    }
  } catch (err: any) {
    toast.error(err.message || '一键直存失败');
  } finally {
    directSavingId.value = '';
  }
}

function sendGrabbedLinkToTransfer() {
  const txt = quickGrabLink.value.trim();
  if (!txt) {
    toast.error('请先粘贴刚从考试日历或 KK 小站挑到的网盘链接');
    return;
  }
  emit('sendToTransfer', txt);
  quickGrabLink.value = '';
}

onMounted(async () => {
  void doSearch();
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
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="search-view">
    <PageGuideBanner
      page-key="search"
      purpose="全网盘搜默认已绑定两大真实精选资源站：📚 考试资料默认走「考试日历 (examcalenders.com)」，🎬 影视/短剧/软件/AI工具等其他分类默认走「KK小站 (pioz.cn)」，挑到链接一键送进转链！"
      :steps="['点选顶部「📚 考试资料」或「🎬 影视/短剧/软件/综合其他」智能分流到对应真实数据源', '站内检索匹配结果，或一键直达原站挑资料（配合盘了嘛浏览器插件一键抓链）', '任意结果点「一键转链」，或把挑到的链接粘贴到快捷转链条立刻洗广告出新链']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">全网盘搜（双真实默认数据源）</h1>
      <p class="text-sm text-slate-500 mt-1">考试类默认关联「考试日历」，综合影视/软件/AI工具默认关联「KK小站」，搜完即一键转链。</p>
    </div>

    <!-- Smart Scene Routing Cards -->
    <section class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="search-scene-cards">
      <!-- Exam Scene Card -->
      <div
        data-testid="scene-card-exam"
        class="rounded-3xl p-5 border-2 transition cursor-pointer flex flex-col justify-between gap-3.5"
        :class="
          activeScene === 'exam'
            ? 'border-emerald-500 bg-emerald-50/60 shadow-md shadow-emerald-600/10'
            : 'border-[#E2DAC9] bg-white hover:border-emerald-300'
        "
        @click="selectScene('exam')"
      >
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800">
              <BookOpen class="w-3.5 h-3.5" /> 📚 考试资料专属源
            </span>
            <span
              class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full"
              :class="activeScene === 'exam' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'"
            >
              {{ activeScene === 'exam' ? '当前已激活' : '点击切换' }}
            </span>
          </div>
          <h2 class="font-extrabold text-base sm:text-lg text-slate-900">{{ defaultSources.exam.name }}</h2>
          <p class="text-xs text-slate-600 leading-relaxed">
            覆盖 <strong>考研 / 考公 / 考证 / 教资 / 四六级</strong> 考试日历与配套真题讲义；支持站内检索匹配 + 一键直达打开考试日历挑资料，配合浏览器插件一键抓链送转链！
          </p>
          <div class="text-[11px] font-mono text-emerald-700 truncate">{{ defaultSources.exam.url }}</div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1" @click.stop>
          <a
            :href="defaultSources.exam.url"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="open-exam-calendar-link"
            class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-sm"
          >
            <ExternalLink class="w-3.5 h-3.5" />
            一键直达打开考试日历挑资料
          </a>
          <button
            type="button"
            class="px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs"
            @click="selectScene('exam')"
          >
            查看站内考试资料
          </button>
        </div>
      </div>

      <!-- General Scene Card -->
      <div
        data-testid="scene-card-general"
        class="rounded-3xl p-5 border-2 transition cursor-pointer flex flex-col justify-between gap-3.5"
        :class="
          activeScene === 'general'
            ? 'border-blue-500 bg-blue-50/55 shadow-md shadow-blue-600/10'
            : 'border-[#E2DAC9] bg-white hover:border-blue-300'
        "
        @click="selectScene('general')"
      >
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-blue-100 text-blue-800">
              <Film class="w-3.5 h-3.5" /> 🎬 影视 / 短剧 / 软件 / 综合其他
            </span>
            <span
              class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full"
              :class="activeScene === 'general' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'"
            >
              {{ activeScene === 'general' ? '当前已激活' : '点击切换' }}
            </span>
          </div>
          <h2 class="font-extrabold text-base sm:text-lg text-slate-900">{{ defaultSources.general.name }}</h2>
          <p class="text-xs text-slate-600 leading-relaxed">
            覆盖 <strong>4K电影 / 短剧 / 动漫 / 软件 / AI工具 / 设计素材</strong> 等全部非考试资源；后台自动尝试实时解析公开结果，受限时自动提供带关键词直达入口 + 本地库匹配！
          </p>
          <div class="text-[11px] font-mono text-blue-700 truncate">{{ defaultSources.general.url }}</div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1" @click.stop>
          <a
            :href="piozDirectUrl"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="open-pioz-link"
            class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-sm"
          >
            <ExternalLink class="w-3.5 h-3.5" />
            {{ searchQuery.trim() ? `去 KK 小站直搜「${searchQuery.trim()}」` : '一键直达 KK 小站搜综合资源' }}
          </a>
          <button
            type="button"
            class="px-3 py-2 rounded-xl bg-white hover:bg-blue-50 border border-blue-200 text-blue-800 font-bold text-xs"
            @click="selectScene('general')"
          >
            站内聚合检索
          </button>
        </div>
      </div>
      <!-- Direct-save Target Account & Directory Bar -->
      <div v-if="accounts.length > 0" class="rounded-2xl bg-emerald-50/50 border border-emerald-200/80 p-3 flex flex-col md:flex-row md:items-center gap-2.5">
        <div class="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800 shrink-0">
          <FolderInput class="w-4 h-4 text-emerald-600" />
          一键直存目标：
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
    </section>

    <!-- Search Input & Categories -->
    <section class="studio-card p-5 space-y-4">
      <div class="flex flex-col sm:flex-row gap-2.5">
        <div class="relative flex-1">
          <Search class="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            v-model="searchQuery"
            data-testid="search-resource-input"
            type="text"
            placeholder="搜关键词：如 考研真题、考公、沙丘4K、短剧、AI工具、ComfyUI、设计模板..."
            class="w-full pl-11 pr-4 py-3 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            @keyup.enter="doSearch()"
          />
        </div>
        <select v-model="selectedDrive" class="px-4 py-3 rounded-2xl border border-[#DFDBD2] bg-white text-sm font-bold" @change="doSearch()">
          <option value="all">全部网盘</option>
          <option v-for="d in DRIVE_LIST" :key="d.type" :value="d.type">{{ d.name }}</option>
        </select>
        <button
          type="button"
          data-testid="search-resource-btn"
          class="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 shrink-0"
          @click="doSearch()"
        >
          {{ searching ? '搜索中...' : '全网搜索' }}
        </button>
      </div>

      <div class="flex flex-wrap gap-1.5 pt-2 border-t border-[#F0ECE4]">
        <button
          v-for="cat in categories"
          :key="cat"
          type="button"
          :data-testid="`search-cat-${cat}`"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
          :class="
            selectedCategory === cat
              ? cat === '考试资料' || cat === '考研资料'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-900 text-white'
              : 'bg-[#FAF9F6] text-slate-600 hover:bg-slate-100'
          "
          @click="handleSelectCategory(cat)"
        >
          {{ cat === '考试资料' ? '📚 考试资料' : cat === '影视/短剧' ? '🎬 影视/短剧' : cat }}
        </button>
      </div>

      <!-- Quick paste grabbed link from examcalenders / pioz directly to Transfer -->
      <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div class="flex items-center gap-1.5 text-xs font-bold text-slate-700 shrink-0">
          <Sparkles class="w-4 h-4 text-amber-500" />
          原站挑到链接直通转链：
        </div>
        <input
          v-model="quickGrabLink"
          type="text"
          placeholder="把在考试日历或 KK 小站找到的网盘链接粘贴进来，点右侧直接转成你的专属链..."
          class="flex-1 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs"
          @keyup.enter="sendGrabbedLinkToTransfer"
        />
        <button
          type="button"
          class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs inline-flex items-center justify-center gap-1 shrink-0"
          @click="sendGrabbedLinkToTransfer"
        >
          <Zap class="w-3.5 h-3.5 text-amber-300" />
          送去一键转链
        </button>
      </div>
      <!-- Direct-save Target Account & Directory Bar -->
      <div v-if="accounts.length > 0" class="rounded-2xl bg-emerald-50/50 border border-emerald-200/80 p-3 flex flex-col md:flex-row md:items-center gap-2.5">
        <div class="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800 shrink-0">
          <FolderInput class="w-4 h-4 text-emerald-600" />
          一键直存目标：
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
    </section>

    <div v-if="externalNote" class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
      <span>{{ externalNote }}</span>
      <a
        :href="activeScene === 'exam' ? defaultSources.exam.url : piozDirectUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="font-extrabold text-blue-700 hover:underline inline-flex items-center gap-1"
      >
        打开源站查看全部 <ExternalLink class="w-3.5 h-3.5" />
      </a>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="search-results">
      <div v-for="item in items" :key="item.id" class="studio-card studio-card-hover p-5 flex flex-col justify-between gap-3.5">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span class="px-2.5 py-0.5 rounded-lg border text-xs font-bold" :class="[DRIVE_MAP[item.driveType]?.badgeBg, DRIVE_MAP[item.driveType]?.badgeText]">
                {{ DRIVE_MAP[item.driveType]?.name || item.driveType }}
              </span>
              <span class="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold">{{ item.category }}</span>
            </div>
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

          <div class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              :data-testid="`direct-save-${item.id}`"
              :disabled="directSavingId === item.id"
              class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs inline-flex items-center gap-1 shadow-sm"
              @click="handleDirectSave(item)"
            >
              <Loader2 v-if="directSavingId === item.id" class="w-3.5 h-3.5 animate-spin" />
              <FolderInput v-else class="w-3.5 h-3.5" />
              一键直存
            </button>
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
