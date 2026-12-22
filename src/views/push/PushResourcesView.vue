<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { PushDraftPayload, PushResource, PushResourceCategory } from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  RefreshCw,
  Scissors,
  Image,
  Send,
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  KeyRound,
  Tag,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToPush', draft: PushDraftPayload): void;
}>();

const toast = useToast();

const resources = ref<PushResource[]>([]);
const categories = ref<PushResourceCategory[]>([]);
const activeCategory = ref('全部');
const keyword = ref('');
const selectedIds = ref<string[]>([]);

// Category manager
const newCatName = ref('');
const showExternalSync = ref(false);
const externalApiUrl = ref('');
const externalApiKey = ref('');

// Inline custom title edit
const editingId = ref('');
const editingTitle = ref('');

// Split modal
const splitTarget = ref<PushResource | null>(null);
const splitCount = ref(2);
const syncing = ref(false);

async function loadData() {
  try {
    const [resR, catR, setR] = await Promise.all([
      pushApi.getResources(activeCategory.value, keyword.value),
      pushApi.getCategories(),
      pushApi.getSettings(),
    ]);
    resources.value = resR.resources;
    categories.value = catR.categories;
    externalApiUrl.value = setR.settings.externalSyncApiUrl || '';
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleSyncLocal() {
  syncing.value = true;
  try {
    const res = await pushApi.syncLocalShares();
    resources.value = res.resources;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    syncing.value = false;
  }
}

async function handleSyncExternal() {
  const res = await pushApi.syncExternalResources({
    apiUrl: externalApiUrl.value.trim(),
    apiKey: externalApiKey.value.trim(),
  });
  if (res.ok) toast.success(res.message);
  else toast.error(res.message);
  externalApiKey.value = '';
  await loadData();
}

async function handleAddCategory() {
  if (!newCatName.value.trim()) return;
  try {
    const res = await pushApi.createCategory(newCatName.value.trim());
    categories.value.push(res.category);
    newCatName.value = '';
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleDeleteCategory(id: string) {
  await pushApi.deleteCategory(id);
  categories.value = categories.value.filter((c) => c.id !== id);
  toast.success('已移除自定义分类');
}

function startEditTitle(r: PushResource) {
  editingId.value = r.id;
  editingTitle.value = r.customTitle || r.title;
}

async function saveCustomTitle(r: PushResource) {
  if (!editingTitle.value.trim()) return;
  const res = await pushApi.updateResource(r.id, { customTitle: editingTitle.value.trim() });
  const idx = resources.value.findIndex((x) => x.id === r.id);
  if (idx >= 0) resources.value[idx] = res.resource;
  editingId.value = '';
  toast.success('已更新自定义展示名');
}

async function handleSwitchHead(r: PushResource) {
  const res = await pushApi.switchResourceHead(r.id);
  const idx = resources.value.findIndex((x) => x.id === r.id);
  if (idx >= 0) resources.value[idx] = res.resource;
  toast.success(res.message);
}

async function handleConfirmSplit() {
  if (!splitTarget.value) return;
  const res = await pushApi.splitResource(splitTarget.value.id, { count: splitCount.value });
  toast.success(res.message);
  splitTarget.value = null;
  await loadData();
}

function toggleSelect(id: string) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((x) => x !== id);
  } else {
    selectedIds.value = [...selectedIds.value, id];
  }
}

function sendSingleToPush(r: PushResource) {
  const displayTitle = r.customTitle || r.title;
  emit('sendToPush', {
    title: displayTitle,
    content: `🔥【纯净无广告】${displayTitle}\n\n🔗 网盘直达：${r.shareUrl}${r.passcode ? `\n🔑 提取码：${r.passcode}` : ''}\n\n💡 建议先转存到自己网盘再观看，防止和谐失效～`,
    shareUrl: r.shareUrl,
    passcode: r.passcode,
    driveType: r.driveType,
    sourceType: 'resource',
    sourceId: r.id,
  });
}

function sendBatchToPush() {
  const chosen = resources.value.filter((r) => selectedIds.value.includes(r.id));
  if (chosen.length === 0) return;
  if (chosen.length === 1) {
    sendSingleToPush(chosen[0]);
    return;
  }
  const title = `🔥【精选资源打包】${chosen[0].customTitle || chosen[0].title} 等 ${chosen.length} 套纯净资源`;
  const lines = chosen.map(
    (r, i) => `${i + 1}. ${r.customTitle || r.title}\n🔗 ${r.shareUrl}${r.passcode ? `  提取码：${r.passcode}` : ''}`
  );
  emit('sendToPush', {
    title,
    content: `✨ 本次批量精选 ${chosen.length} 套已去广告纯净资源：\n\n${lines.join('\n\n')}\n\n💡 建议全部先转存再观看～`,
    shareUrl: chosen[0].shareUrl,
    passcode: chosen[0].passcode,
    driveType: chosen[0].driveType,
    sourceType: 'resource',
    sourceId: chosen[0].id,
  });
}

async function handleDeleteResource(id: string) {
  await pushApi.deleteResource(id);
  resources.value = resources.value.filter((r) => r.id !== id);
  toast.success('已从分发资源中心移除');
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-resources-view">
    <PageGuideBanner
      page-key="push_resources"
      purpose="分发资源中心海报墙：原生一键把盘了嘛工作台本地网盘已生成的分享同步进来，支持本地分类、自定义展示名、资源拆分（Split）和切换封面头图（Switch-Head）！"
      :steps="['点「一键同步本地网盘分享」把有效链接全部拉入海报墙（也保留外部 API Key 同步入口）', '对合集大资源可点「拆分」变成多条子资源，点「切封面」换海报头图，点铅笔改展示名', '勾选多条资源后点「批量送去发帖」，一键带入多平台发帖工作台']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">分发资源中心（海报网格）</h1>
        <p class="text-sm text-slate-500 mt-1">原生直连盘了嘛工作台本地分享库，同时兼容外部 API Key 同步。</p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          v-if="selectedIds.length > 0"
          type="button"
          data-testid="resources-batch-send-btn"
          class="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shadow-md"
          @click="sendBatchToPush"
        >
          <Send class="w-3.5 h-3.5" /> 批量送去发帖 ({{ selectedIds.length }})
        </button>
        <button
          type="button"
          class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1"
          @click="showExternalSync = !showExternalSync"
        >
          <KeyRound class="w-3.5 h-3.5 text-amber-600" /> 外部 API Key 同步
        </button>
        <button
          type="button"
          data-testid="sync-local-shares-btn"
          :disabled="syncing"
          class="px-4 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-blue-600/20"
          @click="handleSyncLocal"
        >
          <RefreshCw class="w-4 h-4" :class="syncing ? 'animate-spin' : ''" />
          一键同步本地网盘分享
        </button>
      </div>
    </div>

    <!-- Optional External API Key Sync Panel -->
    <section v-if="showExternalSync" class="studio-card p-4 bg-amber-50/40 border-amber-200 space-y-3">
      <div class="text-xs font-extrabold text-amber-900">外部资源站 API Key 同步配置（可选，兼容外部资源站拉取模式）</div>
      <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <input v-model="externalApiUrl" type="url" placeholder="外部资源站接口 URL，例如 https://your-site/api/resources" class="sm:col-span-6 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono" />
        <input v-model="externalApiKey" type="password" placeholder="外部 API Key（仅存本机 SQLite）" class="sm:col-span-4 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono" />
        <button type="button" class="sm:col-span-2 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold" @click="handleSyncExternal">立即同步</button>
      </div>
    </section>

    <!-- Local Custom Categories Bar -->
    <section class="studio-card p-4 flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
          :class="activeCategory === '全部' ? 'bg-slate-900 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600'"
          @click="activeCategory = '全部'; loadData()"
        >
          全部 ({{ resources.length }})
        </button>
        <div
          v-for="cat in categories"
          :key="cat.id"
          class="inline-flex items-center rounded-xl border text-xs font-bold overflow-hidden"
          :class="activeCategory === cat.name ? 'bg-blue-600 border-blue-600 text-white' : 'bg-[#FAF9F6] border-[#EAE6DF] text-slate-700'"
        >
          <button type="button" class="px-3 py-1.5" @click="activeCategory = cat.name; loadData()">
            {{ cat.name }}
          </button>
          <button type="button" class="pr-2 opacity-60 hover:opacity-100" title="删除分类" @click="handleDeleteCategory(cat.id)">
            <X class="w-3 h-3" />
          </button>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <Tag class="w-3.5 h-3.5 text-slate-400" />
        <input v-model="newCatName" type="text" placeholder="新自定义分类..." class="w-32 px-2.5 py-1.5 rounded-xl border border-[#DFDBD2] text-xs" @keyup.enter="handleAddCategory" />
        <button type="button" class="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-0.5" @click="handleAddCategory">
          <Plus class="w-3 h-3" /> 加分类
        </button>
      </div>
    </section>

    <!-- Poster Grid -->
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="push-resources-grid">
      <div
        v-for="r in resources"
        :key="r.id"
        class="studio-card overflow-hidden flex flex-col justify-between transition"
        :class="selectedIds.includes(r.id) ? 'ring-2 ring-blue-500 border-blue-400' : ''"
      >
        <div>
          <!-- Poster Header -->
          <div class="h-32 p-4 text-white relative flex flex-col justify-between" :style="{ background: r.coverUrl }">
            <div class="flex items-center justify-between gap-2">
              <label class="inline-flex items-center gap-1.5 bg-black/25 backdrop-blur-xs px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer">
                <input type="checkbox" :checked="selectedIds.includes(r.id)" class="rounded text-blue-500" @change="toggleSelect(r.id)" />
                {{ r.category }}
              </label>
              <span class="px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-xs text-[11px] font-bold">
                {{ DRIVE_MAP[r.driveType]?.shortName || r.driveType }} · 封面 #{{ r.coverIndex + 1 }}
              </span>
            </div>
            <div class="font-extrabold text-sm line-clamp-2 drop-shadow-xs">
              {{ r.customTitle || r.title }}
            </div>
          </div>

          <!-- Body -->
          <div class="p-4 space-y-2.5">
            <!-- Inline Editable Custom Display Name -->
            <div v-if="editingId === r.id" class="flex items-center gap-1.5">
              <input v-model="editingTitle" type="text" class="flex-1 px-2.5 py-1 rounded-lg border border-blue-400 text-xs font-bold" @keyup.enter="saveCustomTitle(r)" />
              <button type="button" class="p-1.5 rounded-lg bg-emerald-600 text-white" @click="saveCustomTitle(r)"><Check class="w-3.5 h-3.5" /></button>
              <button type="button" class="p-1.5 rounded-lg bg-slate-200 text-slate-600" @click="editingId = ''"><X class="w-3.5 h-3.5" /></button>
            </div>
            <div v-else class="flex items-center justify-between gap-2">
              <span class="text-xs font-bold text-slate-500 truncate">展示名：{{ r.customTitle || r.title }}</span>
              <button type="button" class="text-slate-400 hover:text-blue-600 shrink-0" title="修改自定义展示名" @click="startEditTitle(r)">
                <Edit3 class="w-3.5 h-3.5" />
              </button>
            </div>

            <div class="text-[11px] font-mono text-blue-700 bg-blue-50/60 border border-blue-100 rounded-lg px-2.5 py-1.5 truncate">
              {{ r.shareUrl }} <span v-if="r.passcode" class="font-bold">码:{{ r.passcode }}</span>
            </div>
            <div class="flex items-center justify-between text-[11px] text-slate-400">
              <span>已分发 {{ r.distributedCount }} 次</span>
              <span>{{ r.sourceType === 'local_share' ? '本地网盘同步' : r.sourceType === 'split' ? '拆分生成' : '手动/外部' }}</span>
            </div>
          </div>
        </div>

        <!-- Card Actions: Switch-Head, Split, Send to Push -->
        <div class="px-4 py-3 bg-[#FAF9F6] border-t border-[#F0ECE4] flex items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              :data-testid="`switch-head-${r.id}`"
              class="px-2.5 py-1.5 rounded-lg bg-white hover:bg-indigo-50 border border-[#DFDBD2] text-[11px] font-bold text-slate-700 inline-flex items-center gap-1"
              @click="handleSwitchHead(r)"
            >
              <Image class="w-3.5 h-3.5 text-indigo-600" /> 切封面
            </button>
            <button
              type="button"
              :data-testid="`split-resource-${r.id}`"
              class="px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-50 border border-[#DFDBD2] text-[11px] font-bold text-slate-700 inline-flex items-center gap-1"
              @click="splitTarget = r; splitCount = 2"
            >
              <Scissors class="w-3.5 h-3.5 text-amber-600" /> 拆分
            </button>
          </div>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
              @click="sendSingleToPush(r)"
            >
              <Send class="w-3 h-3" /> 去发帖
            </button>
            <button type="button" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600" @click="handleDeleteResource(r.id)">
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Split Resource Modal -->
    <div v-if="splitTarget" data-testid="split-resource-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="splitTarget = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-md shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="font-extrabold text-sm flex items-center gap-2 min-w-0 flex-1">
            <Scissors class="w-4 h-4 text-amber-300 shrink-0" />
            <span class="truncate">资源一键拆分 (Split)</span>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭资源拆分弹窗"
            @click="splitTarget = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5 space-y-4">
          <div class="text-xs text-slate-600">
            将「<strong>{{ splitTarget.customTitle || splitTarget.title }}</strong>」拆分为多条独立子资源，方便按不同平台/轮次分批推广：
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">拆分数量（2 ~ 6 条）</label>
            <input v-model.number="splitCount" type="number" min="2" max="6" class="w-full px-3.5 py-2 rounded-xl border border-[#DFDBD2] text-sm font-bold" />
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-5 py-3.5 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end gap-2">
          <button type="button" class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 text-xs font-bold" @click="splitTarget = null">取消</button>
          <button type="button" data-testid="confirm-split-btn" class="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold" @click="handleConfirmSplit">确认一键拆分</button>
        </div>
      </div>
    </div>
  </div>
</template>
