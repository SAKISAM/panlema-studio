<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ParsedLink, TransferRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, SAMPLE_MESSY_TEXT, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  FolderInput,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  X,
  History,
  Settings2,
} from 'lucide-vue-next';

const toast = useToast();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const rawRecords = ref<TransferRecord[]>([]);
const records = computed(() => filterDemoList(rawRecords.value));

const rawText = ref('');
const parsedLinks = ref<ParsedLink[]>([]);
const targetAccountId = ref('');
const pathTemplate = ref('/我的推广资源/{YYYY-MM}/{分类}');
const category = ref('4K电影');
const cleanAds = ref(true);
const insertPromo = ref(true);
const cleanRename = ref(true);
const createShare = ref(true);
const sharePasscode = ref('');

const showConfirmSheet = ref(false);
const running = ref(false);
const statusFilter = ref('all');

const resolvedPreviewPath = computed(() => {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return pathTemplate.value
    .replace(/\{YYYY-MM-DD\}/g, `${yyyy}-${mm}-${dd}`)
    .replace(/\{YYYY-MM\}/g, `${yyyy}-${mm}`)
    .replace(/\{分类\}/g, category.value || '综合')
    .replace(/\{原文件夹名\}/g, parsedLinks.value[0]?.label || '示例资源文件夹');
});

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === targetAccountId.value)) {
    targetAccountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadData() {
  try {
    const [, recRes, setRes] = await Promise.all([
      refreshWorkspaceMode(),
      api.getTransferRecords(statusFilter.value),
      api.getSettings(),
    ]);
    rawRecords.value = recRes.records;
    if (setRes.settings.transferPathTemplate) {
      pathTemplate.value = setRes.settings.transferPathTemplate;
    }
    const preferred = pickPreferredAccount(accounts.value, setRes.settings.lastTargetAccountId);
    if (preferred) {
      targetAccountId.value = preferred.id;
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function parseInput() {
  if (!rawText.value.trim()) {
    parsedLinks.value = [];
    return;
  }
  const res = await api.parseLinks(rawText.value);
  parsedLinks.value = res.links;
}

async function fillDemo() {
  rawText.value = SAMPLE_MESSY_TEXT;
  await parseInput();
  toast.info('已填入批量链接示例，点“下一步：核对转存确认单”即可执行');
}

async function openConfirm() {
  await parseInput();
  if (parsedLinks.value.length === 0) {
    toast.error('请先粘贴至少一条网盘链接');
    return;
  }
  showConfirmSheet.value = true;
}

async function executeBatch() {
  running.value = true;
  try {
    const res = await api.runBatchTransfer({
      rawText: rawText.value,
      targetAccountId: targetAccountId.value,
      pathTemplate: pathTemplate.value,
      category: category.value,
      cleanAds: cleanAds.value,
      insertPromo: insertPromo.value,
      cleanRename: cleanRename.value,
      createShare: createShare.value,
      sharePasscode: sharePasscode.value,
    });
    showConfirmSheet.value = false;
    toast.success(res.summary);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    running.value = false;
  }
}

async function deleteRec(id: string) {
  await api.deleteTransferRecord(id);
  await loadData();
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="transfer-batch-view">
    <PageGuideBanner
      page-key="transfer_batch"
      purpose="大批量导入多条分享链接，按自定义日期/分类路径模板自动建目录转存，并管理全部历史转存明细。"
      :steps="['粘贴多条网盘分享链接并配置保存路径模板', '点击核对转存确认弹窗检查目录和清洗开关', '确认执行后在下方转存记录中筛选与导出']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">批量转存与路径模板</h1>
        <p class="text-sm text-slate-500 mt-1">支持动态目录模板（TransferPathConfig）、转存前确认单（TransferConfirmSheet）与完整历史记录。</p>
      </div>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs shrink-0"
        @click="fillDemo"
      >
        <Sparkles class="w-4 h-4 text-amber-600" />
        填入批量演示链接
      </button>
    </div>

    <!-- Batch Import + Path Template Config -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="lg:col-span-7 space-y-2">
          <label class="block text-xs font-bold text-slate-700">批量导入网盘链接（每行一条或整段粘贴）</label>
          <textarea
            v-model="rawText"
            rows="6"
            placeholder="批量粘贴多条夸克、百度、阿里、迅雷等网盘分享链接..."
            class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            @blur="parseInput"
          />
        </div>

        <div class="lg:col-span-5 rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-4 space-y-3">
          <div class="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
            <Settings2 class="w-4 h-4 text-blue-600" />
            保存路径模板（TransferPathConfig）
          </div>

          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">目标账号</label>
            <select v-model="targetAccountId" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-semibold">
              <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
                {{ acc.name }}（{{ acc.mode === 'sandbox' ? '体验沙盒' : '真实' }}）
              </option>
            </select>
          </div>

          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">路径模板（支持 {YYYY-MM} / {YYYY-MM-DD} / {分类} / {原文件夹名}）</label>
            <input v-model="pathTemplate" type="text" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono" />
          </div>

          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">分类变量</label>
              <select v-model="category" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs">
                <option v-for="c in ['4K电影', 'AI工具', '考研资料', '设计素材', '热门剧集', '综合资源']" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">统一提取码</label>
              <input v-model="sharePasscode" type="text" maxlength="4" placeholder="自动随机" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
            </div>
          </div>

          <div class="text-[11px] text-blue-700 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2">
            预览目录：<strong class="font-mono">{{ resolvedPreviewPath }}</strong>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F0ECE4]">
        <div class="flex flex-wrap gap-4 text-xs font-bold text-slate-700">
          <label class="inline-flex items-center gap-1.5 cursor-pointer"><input v-model="cleanAds" type="checkbox" class="rounded text-blue-600" /> 转存后清广告</label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer"><input v-model="insertPromo" type="checkbox" class="rounded text-blue-600" /> 植入推广文件</label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer"><input v-model="cleanRename" type="checkbox" class="rounded text-blue-600" /> 去水印改名</label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer"><input v-model="createShare" type="checkbox" class="rounded text-blue-600" /> 自动创建新分享</label>
        </div>

        <button
          type="button"
          data-testid="batch-transfer-confirm-btn"
          class="px-6 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md shadow-blue-600/20"
          @click="openConfirm"
        >
          <FolderInput class="w-4 h-4" />
          下一步：核对转存确认单
        </button>
      </div>
    </section>

    <!-- TransferRecords History -->
    <section class="studio-card overflow-hidden">
      <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-3">
        <h2 class="font-extrabold text-slate-900 text-base flex items-center gap-2">
          <History class="w-4 h-4 text-blue-600" />
          转存记录（TransferRecords · {{ records.length }}）
        </h2>
        <div class="flex items-center gap-1.5 text-xs">
          <button
            v-for="st in [{ id: 'all', label: '全部' }, { id: 'success', label: '成功' }, { id: 'failed', label: '失败' }]"
            :key="st.id"
            type="button"
            class="px-3 py-1 rounded-lg font-bold transition"
            :class="statusFilter === st.id ? 'bg-slate-900 text-white' : 'bg-white border border-[#EAE6DF] text-slate-600'"
            @click="statusFilter = st.id; loadData()"
          >
            {{ st.label }}
          </button>
        </div>
      </div>

      <div class="divide-y divide-[#F0ECE4]">
        <div v-if="records.length === 0" class="p-10 text-center text-sm text-slate-400">暂无转存记录</div>
        <div v-for="rec in records" :key="rec.id" class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1 min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <CheckCircle2 v-if="rec.status === 'success'" class="w-4 h-4 text-emerald-500 shrink-0" />
              <AlertCircle v-else class="w-4 h-4 text-rose-500 shrink-0" />
              <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-bold">
                {{ rec.mode === 'text_convert' ? '文本转链' : rec.mode === 'batch' ? '批量转存' : '一键转链' }}
              </span>
              <span class="px-2 py-0.5 rounded border text-[11px] font-bold" :class="[DRIVE_MAP[rec.sourceDrive]?.badgeBg, DRIVE_MAP[rec.sourceDrive]?.badgeText]">
                {{ DRIVE_MAP[rec.sourceDrive]?.shortName || rec.sourceDrive }}
              </span>
              <span class="font-bold text-sm text-slate-900 truncate">{{ rec.title }}</span>
            </div>
            <div class="text-xs text-slate-500 flex flex-wrap gap-3">
              <span>存入：{{ rec.targetAccountName }} {{ rec.targetDirPath }}</span>
              <span v-if="rec.newShareUrl" class="text-blue-600 font-mono">新链：{{ rec.newShareUrl }}</span>
              <span>{{ formatTimeAgo(rec.createdAt) }}</span>
            </div>
          </div>
          <button type="button" class="p-1.5 text-slate-400 hover:text-rose-600 shrink-0" @click="deleteRec(rec.id)">
            <Trash2 class="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>

    <!-- TransferConfirmSheet Modal -->
    <div v-if="showConfirmSheet" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="showConfirmSheet = false">
      <div class="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-blue-600 text-white flex items-center justify-between">
          <h3 class="font-extrabold text-base">转存前确认单（TransferConfirmSheet）</h3>
          <button type="button" class="p-1 rounded-full bg-white/15" @click="showConfirmSheet = false"><X class="w-5 h-5" /></button>
        </div>
        <div class="p-6 space-y-4">
          <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3.5 text-xs space-y-1.5">
            <div>共识别待转存链接：<strong class="text-blue-700">{{ parsedLinks.length }} 条</strong></div>
            <div>解析目标目录：<strong class="font-mono text-slate-900">{{ resolvedPreviewPath }}</strong></div>
          </div>
          <div class="max-h-52 overflow-y-auto space-y-2">
            <div v-for="l in parsedLinks" :key="l.id" class="rounded-xl border border-[#EAE6DF] px-3 py-2 text-xs">
              <div class="font-bold text-slate-900">{{ l.label }}</div>
              <div class="text-slate-500 truncate">{{ l.url }} {{ l.passcode ? `(提取码: ${l.passcode})` : '' }}</div>
            </div>
          </div>
          <div class="flex gap-3 pt-2">
            <button type="button" class="flex-1 py-2.5 rounded-xl bg-slate-100 font-bold text-sm text-slate-700" @click="showConfirmSheet = false">取消</button>
            <button
              type="button"
              data-testid="confirm-batch-execute-btn"
              :disabled="running"
              class="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2"
              @click="executeBatch"
            >
              <Loader2 v-if="running" class="w-4 h-4 animate-spin" />
              {{ running ? '正在批量转存...' : '确认并开始批量转存' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
