<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { AppSettings, ResourceCatalogItem, SpeedProfile, TaskRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import TaskDetailModal from '@/components/TaskDetailModal.vue';
import {
  Search,
  Zap,
  ReceiptText,
  Settings2,
  Flame,
  Plus,
  X,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Save,
  CheckCircle2,
  AlertCircle,
  Clock,
} from 'lucide-vue-next';

const props = defineProps<{
  initialTab?: 'search' | 'tasks' | 'settings';
}>();

const emit = defineEmits<{
  (e: 'sendToTransfer', text: string): void;
}>();

const toast = useToast();
const activeTab = ref<'search' | 'tasks' | 'settings'>(props.initialTab || 'search');

watch(
  () => props.initialTab,
  (val) => {
    if (val) activeTab.value = val;
  }
);

// ── Search Tab ───────────────────────────────────────────────────────────────
const searchQuery = ref('');
const selectedCategory = ref('全部');
const categories = ref<string[]>(['全部', 'AI工具', '4K电影', '考研资料', '设计素材', '纪录片', '编程课程']);
const catalogItems = ref<ResourceCatalogItem[]>([]);
const externalNote = ref('');
const searching = ref(false);

async function doSearch() {
  searching.value = true;
  try {
    const res = await api.searchResources(searchQuery.value, selectedCategory.value);
    catalogItems.value = res.items;
    categories.value = res.categories;
    externalNote.value = res.externalNote || '';
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    searching.value = false;
  }
}

function quickSearch(keyword: string) {
  searchQuery.value = keyword;
  selectedCategory.value = '全部';
  void doSearch();
}

function sendResourceToTransfer(item: ResourceCatalogItem) {
  const snippet = `${item.title}\n${item.shareUrl}${item.passcode ? ` 提取码：${item.passcode}` : ''}`;
  emit('sendToTransfer', snippet);
  toast.success(`已把「${item.title}」送进一键转链主页！`);
}

// ── Tasks Tab ────────────────────────────────────────────────────────────────
const tasks = ref<TaskRecord[]>([]);
const selectedTask = ref<TaskRecord | null>(null);

async function loadTasks() {
  try {
    const res = await api.getTasks(40);
    tasks.value = res.tasks;
  } catch (err: any) {
    toast.error(err.message);
  }
}

const taskTypeLabels: Record<string, string> = {
  transfer: '一键转链',
  ad_clean: '清理广告',
  ad_insert: '植入推广',
  rename: '去水印改名',
  link_check: '链接测活/补链',
  sync: '自动追更',
  cross_transfer: '跨网盘搬运',
};

// ── Settings Tab ─────────────────────────────────────────────────────────────
const settings = ref<AppSettings | null>(null);
const newAdKeyword = ref('');
const sampleFilename = ref('【关注公众号免费领】[加V:movie888]沙丘2_4K蓝光原盘.mkv');
const previewResult = ref<{ originalName: string; newName: string; changed: boolean; matchedRules: string[] } | null>(null);
const showAdvancedDrawer = ref(false);
const savingSettings = ref(false);

const speedCards: Array<{ id: SpeedProfile; emoji: string; title: string; desc: string }> = [
  {
    id: 'safe',
    emoji: '🐢',
    title: '保守防封（推荐新手）',
    desc: '自动放慢操作节奏，像真人慢慢点一样，主力账号最稳妥',
  },
  {
    id: 'balanced',
    emoji: '⚡',
    title: '均衡日常',
    desc: '速度与安全兼顾，适合每天几十条链接的日常更新',
  },
  {
    id: 'fast',
    emoji: '🚀',
    title: '极速批量',
    desc: '最快速度跑完大批量链接，适合集中整理资源库',
  },
];

async function loadSettings() {
  try {
    const res = await api.getSettings();
    settings.value = res.settings;
    await runRenamePreview();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function runRenamePreview() {
  if (!sampleFilename.value.trim()) {
    previewResult.value = null;
    return;
  }
  try {
    previewResult.value = await api.previewRenameSample(
      sampleFilename.value,
      settings.value?.renameRules
    );
  } catch {
    // ignore
  }
}

watch(sampleFilename, () => {
  void runRenamePreview();
});

function addKeyword() {
  if (!settings.value) return;
  const kw = newAdKeyword.value.trim();
  if (!kw) return;
  if (!settings.value.adKeywords.includes(kw)) {
    settings.value.adKeywords.push(kw);
  }
  newAdKeyword.value = '';
}

function removeKeyword(kw: string) {
  if (!settings.value) return;
  settings.value.adKeywords = settings.value.adKeywords.filter((k) => k !== kw);
}

async function saveSettings() {
  if (!settings.value) return;
  savingSettings.value = true;
  try {
    const res = await api.updateSettings(settings.value);
    settings.value = res.settings;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    savingSettings.value = false;
  }
}

watch(activeTab, (tab) => {
  if (tab === 'search') void doSearch();
  if (tab === 'tasks') void loadTasks();
  if (tab === 'settings') void loadSettings();
});

onMounted(() => {
  void doSearch();
  void loadTasks();
  void loadSettings();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto">
    <!-- Top Pill Switcher -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">搜资源 · 任务 · 设置</h1>
        <p class="text-sm text-slate-500 mt-1">找好资源一键送去转链、查看每步执行流水、个性化调整你的防封与推广模板。</p>
      </div>

      <div class="inline-flex p-1.5 rounded-2xl bg-white border border-[#EAE6DF] shadow-xs self-start">
        <button
          type="button"
          data-testid="hub-tab-search"
          class="px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-1.5 transition"
          :class="activeTab === 'search' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="activeTab = 'search'"
        >
          <Search class="w-4 h-4" />
          搜资源
        </button>
        <button
          type="button"
          data-testid="hub-tab-tasks"
          class="px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-1.5 transition"
          :class="activeTab === 'tasks' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="activeTab = 'tasks'"
        >
          <ReceiptText class="w-4 h-4" />
          任务中心
        </button>
        <button
          type="button"
          data-testid="hub-tab-settings"
          class="px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-1.5 transition"
          :class="activeTab === 'settings' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="activeTab = 'settings'"
        >
          <Settings2 class="w-4 h-4" />
          极简设置
        </button>
      </div>
    </div>

    <!-- TAB 1: SEARCH RESOURCES -->
    <div v-if="activeTab === 'search'" class="space-y-4" data-testid="search-panel">
      <div class="studio-card p-5 space-y-4">
        <div class="flex gap-2.5">
          <div class="relative flex-1">
            <Search class="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              v-model="searchQuery"
              data-testid="search-resource-input"
              type="text"
              placeholder="搜你想找的资源，比如：AI工具、4K电影、考研资料、设计素材..."
              class="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm sm:text-base focus:outline-none focus:ring-4 focus:ring-blue-500/15 focus:border-blue-500"
              @keyup.enter="doSearch"
            />
          </div>
          <button
            type="button"
            data-testid="search-resource-btn"
            class="px-6 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm sm:text-base shadow-md shadow-blue-600/20 shrink-0"
            @click="doSearch"
          >
            搜一下
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-slate-400 font-semibold">大家都在搜：</span>
          <button
            v-for="hot in ['AI工具', '4K电影', '考研资料', '设计素材', '纪录片']"
            :key="hot"
            type="button"
            class="px-3 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold transition"
            @click="quickSearch(hot)"
          >
            🔥 {{ hot }}
          </button>
        </div>

        <div class="flex flex-wrap gap-1.5 pt-1 border-t border-[#F0ECE4]">
          <button
            v-for="cat in categories"
            :key="cat"
            type="button"
            class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
            :class="
              selectedCategory === cat
                ? 'bg-slate-900 text-white'
                : 'bg-[#FAF9F6] text-slate-600 hover:bg-slate-100'
            "
            @click="selectedCategory = cat; doSearch()"
          >
            {{ cat }}
          </button>
        </div>
      </div>

      <div v-if="externalNote" class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">
        {{ externalNote }}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5" data-testid="search-results">
        <div
          v-for="item in catalogItems"
          :key="item.id"
          class="studio-card studio-card-hover p-4 sm:p-5 flex flex-col justify-between gap-3.5"
        >
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span
                class="px-2.5 py-0.5 rounded-lg border text-xs font-bold"
                :class="[DRIVE_MAP[item.driveType]?.badgeBg, DRIVE_MAP[item.driveType]?.badgeText]"
              >
                {{ DRIVE_MAP[item.driveType]?.name || item.driveType }}
              </span>
              <span class="inline-flex items-center gap-1 text-xs font-bold text-amber-600">
                <Flame class="w-3.5 h-3.5" /> 热度 {{ item.hotScore }} · {{ item.sizeLabel }}
              </span>
            </div>
            <h3 class="font-extrabold text-slate-900 text-base leading-snug">{{ item.title }}</h3>
            <p class="text-xs text-slate-500 leading-relaxed">{{ item.description }}</p>
          </div>

          <div class="flex items-center justify-between gap-2 pt-3 border-t border-[#F0ECE4]">
            <div class="flex flex-wrap gap-1">
              <span
                v-for="tag in item.tags.slice(0, 3)"
                :key="tag"
                class="px-2 py-0.5 rounded-md bg-[#FAF9F6] text-slate-500 text-[11px] font-medium"
              >
                #{{ tag }}
              </span>
            </div>
            <button
              type="button"
              :data-testid="`send-to-transfer-${item.id}`"
              class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition shrink-0"
              @click="sendResourceToTransfer(item)"
            >
              <Zap class="w-3.5 h-3.5 text-amber-300" />
              ⚡ 送去一键转链
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB 2: TASK CENTER -->
    <div v-else-if="activeTab === 'tasks'" class="space-y-3" data-testid="tasks-panel">
      <div
        v-for="task in tasks"
        :key="task.id"
        class="studio-card studio-card-hover p-4 sm:p-5 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        @click="selectedTask = task"
      >
        <div class="flex items-start gap-3 min-w-0">
          <CheckCircle2 v-if="task.status === 'success'" class="w-6 h-6 text-emerald-500 shrink-0 mt-0.5" />
          <AlertCircle v-else-if="task.status === 'failed'" class="w-6 h-6 text-rose-500 shrink-0 mt-0.5" />
          <Clock v-else class="w-6 h-6 text-amber-500 shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                {{ taskTypeLabels[task.type] || task.type }}
              </span>
              <h3 class="font-extrabold text-slate-900 text-sm sm:text-base">{{ task.title }}</h3>
            </div>
            <p class="text-xs sm:text-sm text-slate-600 mt-1 line-clamp-2">{{ task.summary }}</p>
          </div>
        </div>
        <div class="text-xs text-slate-400 shrink-0 flex items-center gap-2">
          <span>{{ formatTimeAgo(task.createdAt) }}</span>
          <span class="text-blue-600 font-bold">看详情 →</span>
        </div>
      </div>

      <TaskDetailModal :task="selectedTask" @close="selectedTask = null" />
    </div>

    <!-- TAB 3: SIMPLE SETTINGS -->
    <div v-else-if="activeTab === 'settings' && settings" class="space-y-5" data-testid="settings-panel">
      <!-- Anti-Ban 3 Dummy-Proof Speed Presets -->
      <section class="studio-card p-5 sm:p-6 space-y-4">
        <div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">防风控节奏（选一个档位就行，不用调复杂参数）</h2>
          <p class="text-xs text-slate-500 mt-0.5">系统会自动在每步操作之间加入自然的停顿间隔，保护你的网盘账号安全。</p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
          <button
            v-for="card in speedCards"
            :key="card.id"
            type="button"
            class="text-left p-4 rounded-2xl border-2 transition space-y-1.5"
            :class="
              settings.speedProfile === card.id
                ? 'border-blue-600 bg-blue-50/50'
                : 'border-[#EAE6DF] bg-[#FAF9F6] hover:bg-slate-50'
            "
            @click="settings.speedProfile = card.id"
          >
            <div class="text-2xl">{{ card.emoji }}</div>
            <div class="font-extrabold text-slate-900 text-sm">{{ card.title }}</div>
            <p class="text-xs text-slate-600 leading-relaxed">{{ card.desc }}</p>
          </button>
        </div>
      </section>

      <!-- Ad Cleanup Keywords Tags -->
      <section class="studio-card p-5 sm:p-6 space-y-4">
        <div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">广告清理词库（命中这些词的小文件/二维码图会被自动删掉）</h2>
          <p class="text-xs text-slate-500 mt-0.5">已经帮你预置了 20+ 常见网盘广告词，点 × 删除，也可以随时加新词。</p>
        </div>

        <div class="flex flex-wrap gap-2">
          <span
            v-for="kw in settings.adKeywords"
            :key="kw"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold"
          >
            {{ kw }}
            <button type="button" class="hover:text-rose-950" @click="removeKeyword(kw)">
              <X class="w-3.5 h-3.5" />
            </button>
          </span>
        </div>

        <div class="flex gap-2 max-w-md">
          <input
            v-model="newAdKeyword"
            type="text"
            placeholder="输入想拦截的广告词，如：扫码领福利"
            class="flex-1 px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            @keyup.enter="addKeyword"
          />
          <button
            type="button"
            class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1"
            @click="addKeyword"
          >
            <Plus class="w-3.5 h-3.5" /> 添加
          </button>
        </div>
      </section>

      <!-- My Promo File Preset -->
      <section class="studio-card p-5 sm:p-6 space-y-4">
        <div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">我的推广引流文件预设</h2>
          <p class="text-xs text-slate-500 mt-0.5">转存完别人的资源后，系统会自动把这个文件放进文件夹里，帮你引流防失联。</p>
        </div>
        <div class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">推广文件名</label>
            <input
              v-model="settings.promoFileName"
              type="text"
              class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">文件内容模板</label>
            <textarea
              v-model="settings.promoFileContent"
              rows="4"
              class="w-full px-4 py-3 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </div>
        </div>
      </section>

      <!-- Live Filename Watermark Cleaner Previewer -->
      <section class="studio-card p-5 sm:p-6 space-y-4">
        <div>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">去水印重命名效果测试器</h2>
          <p class="text-xs text-slate-500 mt-0.5">随便输一个带广告水印的示例文件名，立刻看到洗干净后的效果。</p>
        </div>
        <input
          v-model="sampleFilename"
          type="text"
          class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
        <div
          v-if="previewResult"
          class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 flex flex-col sm:flex-row sm:items-center gap-2.5 text-sm"
        >
          <span class="text-rose-600 line-through break-all">{{ previewResult.originalName }}</span>
          <ArrowRight class="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
          <span class="font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-xl break-all">
            {{ previewResult.newName }}
          </span>
        </div>
      </section>

      <!-- Collapsed Advanced Settings Drawer (Hidden for beginners) -->
      <section class="studio-card overflow-hidden">
        <button
          type="button"
          class="w-full px-5 sm:px-6 py-4 flex items-center justify-between text-left hover:bg-[#FAF9F6] transition"
          @click="showAdvancedDrawer = !showAdvancedDrawer"
        >
          <div>
            <div class="font-bold text-sm text-slate-800">🔧 高级设置（新手不用改，默认就是最佳方案）</div>
            <div class="text-xs text-slate-400 mt-0.5">自定义外部盘搜接口、推广成品文案模板、单条清洗规则开关</div>
          </div>
          <ChevronUp v-if="showAdvancedDrawer" class="w-5 h-5 text-slate-400" />
          <ChevronDown v-else class="w-5 h-5 text-slate-400" />
        </button>

        <div v-if="showAdvancedDrawer" class="px-5 sm:px-6 pb-6 pt-2 border-t border-[#EAE6DF] space-y-4">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">自定义外部盘搜接口地址（可选，留空用内置资源库）</label>
            <input
              v-model="settings.pansouApiUrl"
              type="url"
              placeholder="例如：https://your-pansou-server.example/api/search"
              class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none"
            />
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">一键复制成品推广文案模板（<code class="text-blue-600">&#123;&#123;LINKS&#125;&#125;</code> 会自动换成新链接）</label>
            <textarea
              v-model="settings.promoCopyTemplate"
              rows="4"
              class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none"
            />
          </div>

          <div class="space-y-2">
            <div class="text-xs font-bold text-slate-600">内置水印清洗规则开关</div>
            <label
              v-for="rule in settings.renameRules"
              :key="rule.id"
              class="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer"
            >
              <input v-model="rule.enabled" type="checkbox" class="rounded text-blue-600" @change="runRenamePreview" />
              <span>{{ rule.label }}</span>
            </label>
          </div>
        </div>
      </section>

      <!-- Save Button -->
      <div class="flex justify-end">
        <button
          type="button"
          data-testid="save-settings-btn"
          :disabled="savingSettings"
          class="inline-flex items-center gap-2 px-7 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm shadow-lg shadow-blue-600/20 transition"
          @click="saveSettings"
        >
          <Save class="w-4 h-4" />
          {{ savingSettings ? '正在保存...' : '保存全部设置' }}
        </button>
      </div>
    </div>
  </div>
</template>
