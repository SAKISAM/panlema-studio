<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveAccount, ParsedLink, PipelineItemResult, PipelineRunResult, PromoInsertMode, PromoTemplate, PushDraftPayload } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP, SAMPLE_MESSY_TEXT } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import { isVipRequiredError } from '@/api/vipError';
import AddAccountModal from '@/components/AddAccountModal.vue';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import {
  Zap,
  Sparkles,
  Trash2,
  FolderOpen,
  CheckCircle2,
  Copy,
  FileText,
  ShieldCheck,
  Wand2,
  Megaphone,
  Eraser,
  ArrowRight,
  Loader2,
  KeyRound,
  AlertCircle,
  QrCode,
  Send,
  Smartphone,
} from 'lucide-vue-next';

const props = defineProps<{
  incomingText?: string;
}>();

const emit = defineEmits<{
  (e: 'consumedIncoming'): void;
  (e: 'goShares'): void;
  (e: 'sendToPush', draft: PushDraftPayload): void;
  (e: 'sendToMobileExpress', draft: PushDraftPayload): void;
}>();

const toast = useToast();
const { isVip, requireVipAction } = useLicense();
const {
  visibleAccounts,
  hasRealAccounts,
  hideDemoData,
  refreshWorkspaceMode,
  pickPreferredAccount,
  defaultDirForAccount,
} = useWorkspaceMode();

const rawText = ref('');
const parsedLinks = ref<ParsedLink[]>([]);
const parsing = ref(false);

const targetAccountId = ref('');
const targetDirPath = ref('/来自：分享');
const targetDirId = ref('');
const savedDirFromSettings = ref('');
const savedAccFromSettings = ref('');
const showBindModal = ref(false);

// Default all ON for zero-config dummy-proof experience
const cleanAds = ref(true);
const insertPromo = ref(true);
const promoMode = ref<PromoInsertMode>('text');
const promoTemplates = ref<PromoTemplate[]>([]);
const cleanRename = ref(true);
const sharePasscode = ref('');

const defaultPromoImage = computed(() => {
  const imgs = promoTemplates.value.filter((t) => t.type === 'image' && t.imageAssetId);
  return imgs.find((t) => t.isDefault) || imgs[0] || null;
});

const running = ref(false);
const runningMode = ref<'share' | 'transfer_only'>('share');
const activeStepIdx = ref(0);
const result = ref<PipelineRunResult | null>(null);

const progressLabels = computed(() =>
  runningMode.value === 'transfer_only'
    ? [
        '解析分享链接与提取码',
        '转存资源到我的网盘',
        '自动扫描并清理他人广告',
        '塞进我的推广引流文件',
        '清洗别人水印重命名',
      ]
    : [
        '解析分享链接与提取码',
        '转存资源到我的网盘',
        '自动扫描并清理他人广告',
        '塞进我的推广引流文件',
        '清洗别人水印重命名',
        '生成我的专属新分享链接',
      ]
);

const accounts = computed(() => visibleAccounts.value);

const selectedAccount = computed(() =>
  accounts.value.find((a) => a.id === targetAccountId.value) || null
);

const folderPresets = computed(() =>
  selectedAccount.value?.mode === 'real'
    ? ['/来自：分享', '/盘了嘛转存', '/网盘拉新攻略', '/AI全套攻略（持续更新中）']
    : ['/我的推广资源/2026-12', '/热门4K电影合集', '/2027考研资料大礼包', '/AI效率工具箱']
);

watch(
  visibleAccounts,
  (list) => {
    if (list.length === 0) return;
    if (!list.some((a) => a.id === targetAccountId.value)) {
      const preferred = pickPreferredAccount(list, savedAccFromSettings.value);
      if (preferred) {
        targetAccountId.value = preferred.id;
        targetDirPath.value = defaultDirForAccount(preferred, savedDirFromSettings.value);
      }
    }
  },
  { immediate: true }
);

watch(selectedAccount, (acc, prev) => {
  if (!acc || acc.id === prev?.id) return;
  if (acc.mode === 'real' && (targetDirPath.value === '/我的推广资源/2026-12' || targetDirPath.value === '/我的推广资源')) {
    targetDirPath.value = '/来自：分享';
  }
});

let parseTimer: ReturnType<typeof setTimeout> | null = null;

watch(rawText, (val) => {
  if (parseTimer) clearTimeout(parseTimer);
  if (!val.trim()) {
    parsedLinks.value = [];
    return;
  }
  parseTimer = setTimeout(() => {
    void doParse(val);
  }, 180);
});

watch(
  () => props.incomingText,
  (val) => {
    if (val && val.trim()) {
      rawText.value = val;
      result.value = null;
      void doParse(val);
      emit('consumedIncoming');
    }
  },
  { immediate: true }
);

async function loadInitialData() {
  try {
    const [, setRes] = await Promise.all([refreshWorkspaceMode(), api.getSettings()]);
    savedAccFromSettings.value = setRes.settings.lastTargetAccountId || '';
    savedDirFromSettings.value = setRes.settings.lastTargetDir || '';
    const loadedMode = setRes.settings.promoInsertMode || 'text';
    promoMode.value = !isVip.value && (loadedMode === 'image' || loadedMode === 'both') ? 'text' : loadedMode;
    promoTemplates.value = setRes.settings.promoTemplates || [];
    const preferred = pickPreferredAccount(visibleAccounts.value, savedAccFromSettings.value);
    if (preferred) {
      targetAccountId.value = preferred.id;
      targetDirPath.value = defaultDirForAccount(preferred, savedDirFromSettings.value);
    }
  } catch (err: any) {
    toast.error(err.message || '加载账号信息失败');
  }
}

async function handleAccountBound(newAccount?: DriveAccount) {
  try {
    await refreshWorkspaceMode(true);
    if (newAccount && visibleAccounts.value.some((a) => a.id === newAccount.id)) {
      targetAccountId.value = newAccount.id;
      targetDirPath.value = defaultDirForAccount(newAccount, savedDirFromSettings.value);
    } else {
      const preferred = pickPreferredAccount(visibleAccounts.value);
      if (preferred) targetAccountId.value = preferred.id;
    }
  } catch (err: any) {
    toast.error(err.message || '刷新账号列表失败');
  }
}

async function doParse(text: string) {
  parsing.value = true;
  try {
    const res = await api.parseLinks(text);
    parsedLinks.value = res.links;
  } catch {
    // non-fatal
  } finally {
    parsing.value = false;
  }
}

function fillSampleText() {
  rawText.value = SAMPLE_MESSY_TEXT;
  result.value = null;
  void doParse(SAMPLE_MESSY_TEXT);
  toast.info('已填入演示文案！下面已自动挑出 3 条链接并去重，点大蓝按钮就能跑全流程');
}

function clearInput() {
  rawText.value = '';
  parsedLinks.value = [];
  result.value = null;
}

function removeLink(id: string) {
  parsedLinks.value = parsedLinks.value.filter((l) => l.id !== id);
}

function selectPromoMode(next: PromoInsertMode) {
  if ((next === 'image' || next === 'both') && !requireVipAction('图片广告植入')) {
    return;
  }
  promoMode.value = next;
}

async function handleRunPipeline(createShare = true) {
  if (insertPromo.value && (promoMode.value === 'image' || promoMode.value === 'both') && !requireVipAction('图片广告植入')) {
    return;
  }
  if (!targetAccountId.value) {
    toast.error('请先选择一个接收文件的网盘账号');
    return;
  }
  if (parsedLinks.value.length === 0 && !rawText.value.trim()) {
    toast.error('还没粘贴链接哦！点一下「点我填入一段杂乱测试文案」立刻试试');
    return;
  }

  running.value = true;
  runningMode.value = createShare ? 'share' : 'transfer_only';
  result.value = null;
  activeStepIdx.value = 0;

  const stepInterval = setInterval(() => {
    if (activeStepIdx.value < progressLabels.value.length - 1) {
      activeStepIdx.value++;
    }
  }, 240);

  try {
    const res = await api.runPipeline({
      rawText: rawText.value,
      links: parsedLinks.value.map((l) => ({
        url: l.url,
        passcode: l.passcode,
        driveType: l.driveType,
        label: l.label,
      })),
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value || '/我的推广资源/2026-12',
      targetDirId: targetDirId.value || undefined,
      options: {
        cleanAds: cleanAds.value,
        insertPromo: insertPromo.value,
        promoMode: promoMode.value,
        cleanRename: cleanRename.value,
        createShare,
        sharePasscode: sharePasscode.value.trim(),
      },
    });
    activeStepIdx.value = progressLabels.value.length - 1;
    result.value = res;
    if (res.totals.succeeded > 0) {
      const hasDegraded = res.items.some((it) => it.shareDegraded);
      if (!createShare) {
        toast.success('一键转存完成！文件已直接存进目标网盘目录');
      } else if (hasDegraded) {
        toast.warning('文件已成功转存到网盘，部分分享链接受限（已保留转存结果）');
      } else {
        toast.success('太棒了！全部转存清理完成，新链接已生成！');
      }
    } else {
      toast.error('本次处理未能成功，请查看下方提示原因');
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message || '执行失败，请稍后重试');
    }
  } finally {
    clearInterval(stepInterval);
    running.value = false;
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制「${label}」，现在可以直接去粘贴发送啦！`);
  } catch {
    // Fallback for environments where clipboard API is restricted
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    toast.success(`已复制「${label}」！`);
  }
}

function buildAllDraft(): PushDraftPayload | null {
  if (!result.value) return null;
  const okItems = result.value.items.filter((i) => i.status === 'success' && i.newShareUrl);
  if (okItems.length === 0) return null;
  const first = okItems[0];
  return {
    title: okItems.length === 1 ? first.title : `🔥【纯净资源合集】${first.title}等 ${okItems.length} 套资源`,
    content: result.value.promoPostText || result.value.allLinksText,
    shareUrl: first.newShareUrl || '',
    passcode: first.newPasscode || '',
    driveType: first.sourceDrive,
    sourceType: 'transfer',
    sourceId: result.value.taskId,
    links: okItems.map((i) => ({
      title: i.title,
      url: i.newShareUrl || '',
      passcode: i.newPasscode,
      driveType: i.sourceDrive,
    })),
  };
}

function sendAllToPush() {
  const draft = buildAllDraft();
  if (draft) emit('sendToPush', draft);
}

function sendAllToMobileExpress() {
  const draft = buildAllDraft();
  if (draft) emit('sendToMobileExpress', draft);
}

function buildItemDraft(item: PipelineItemResult): PushDraftPayload | null {
  if (!item.newShareUrl) return null;
  return {
    title: item.title,
    content: `🔥【纯净无广告】${item.title}\n\n✅ 已自动清理广告并重命名\n🔗 网盘直达：${item.newShareUrl}${item.newPasscode ? `\n🔑 提取码：${item.newPasscode}` : ''}\n\n💡 建议先转存到自己网盘再观看～`,
    shareUrl: item.newShareUrl,
    passcode: item.newPasscode,
    driveType: item.sourceDrive,
    sourceType: 'transfer',
    sourceId: item.newShareId || '',
  };
}

function sendItemToPush(item: PipelineItemResult) {
  const draft = buildItemDraft(item);
  if (draft) emit('sendToPush', draft);
}

function sendItemToMobileExpress(item: PipelineItemResult) {
  const draft = buildItemDraft(item);
  if (draft) emit('sendToMobileExpress', draft);
}

onMounted(() => {
  void loadInitialData();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto">
    <PageGuideBanner
      page-key="transfer"
      purpose="四合一全自动效率主页：整段粘贴别人发的杂乱链接文案，自动转存 → 清他人广告 → 塞我的推广 → 去水印改名 → 生成新链接！"
      :steps="['粘贴杂乱文案（或点右上角填入测试文案）', '确认 3 个默认全开的自动化美化开关', '选接收网盘后点大蓝按钮，跑完一键复制新链接和推广话术']"
    />
    <!-- Friendly Header -->
    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <div
          class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-bold mb-2"
          :class="
            selectedAccount?.mode === 'real'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-blue-50 border-blue-100 text-blue-700'
          "
        >
          <Zap class="w-3.5 h-3.5" />
          {{
            selectedAccount?.mode === 'real'
              ? `真实网盘就绪 · 当前默认写入 ${selectedAccount.name}`
              : '四合一全自动流水线 · 粘贴一次全搞定'
          }}
        </div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">一键转链工作台</h1>
        <p class="text-sm text-slate-500 mt-1">
          把别人发的群消息、小红书、微博整段粘贴进来，自动转存 → 清广告 → 塞推广 → 去水印 → 出新链。
        </p>
      </div>
      <button
        v-if="!hasRealAccounts || !hideDemoData"
        type="button"
        data-testid="fill-sample-btn"
        class="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-sm transition shrink-0 shadow-xs"
        @click="fillSampleText"
      >
        <Sparkles class="w-4 h-4 text-amber-600" />
        点我填入一段杂乱测试文案
      </button>
      <button
        v-else
        type="button"
        data-testid="fill-sample-btn"
        class="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-500 hover:text-slate-700 font-semibold text-xs transition shrink-0"
        @click="fillSampleText"
      >
        <Sparkles class="w-3.5 h-3.5 text-slate-400" />
        填入演示样例
      </button>
    </div>

    <!-- Step 1: Giant Paste Box + Real-Time Parsed Link Cards -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">1</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">粘贴别人发的杂乱文案（支持夸克/百度/阿里/迅雷/UC/天翼/移动/115）</h2>
        </div>
        <button
          v-if="rawText"
          type="button"
          class="text-xs font-semibold text-slate-400 hover:text-rose-600 inline-flex items-center gap-1 transition"
          @click="clearInput"
        >
          <Trash2 class="w-3.5 h-3.5" />
          清空
        </button>
      </div>

      <textarea
        v-model="rawText"
        data-testid="raw-links-input"
        rows="5"
        :placeholder="
          selectedAccount?.mode === 'real'
            ? '直接把整段群消息、小红书笔记或别人发的夸克/网盘分享链接粘贴到这里，自动挑出链接与提取码，一键转存到你的真实网盘并生成专属新链接。'
            : '直接把整段群消息、小红书笔记或网盘分享文案粘贴到这里就行，不用自己删废话、不用手动拆提取码！\n\n不会试？点右上角橙色的「点我填入一段杂乱测试文案」按钮，5 秒亲眼看效果 👉'
        "
        class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-4 text-sm sm:text-base text-slate-800 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-4 focus:ring-blue-500/15 focus:border-blue-500 transition"
      />

      <!-- Live Parsed Cards -->
      <div v-if="parsing" class="flex items-center gap-2 text-xs text-slate-500">
        <Loader2 class="w-4 h-4 animate-spin text-blue-600" />
        正在帮你挑出里面的网盘链接和提取码...
      </div>

      <div v-else-if="parsedLinks.length > 0" class="space-y-2.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
            ✓ 已自动识别并去重 {{ parsedLinks.length }} 条网盘链接
          </span>
          <span class="text-xs text-slate-400">可随时修改标题或提取码</span>
        </div>

        <div class="grid grid-cols-1 gap-2.5" data-testid="parsed-links-list">
          <div
            v-for="link in parsedLinks"
            :key="link.id"
            class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex flex-col sm:flex-row sm:items-center gap-3"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <span
                class="px-2.5 py-1 rounded-xl border text-xs font-bold shrink-0"
                :class="[DRIVE_MAP[link.driveType]?.badgeBg, DRIVE_MAP[link.driveType]?.badgeText]"
              >
                {{ link.driveName }}
              </span>
              <div class="min-w-0 flex-1">
                <input
                  v-model="link.label"
                  type="text"
                  class="w-full bg-transparent font-bold text-sm text-slate-900 focus:outline-none focus:bg-white focus:px-2 rounded-lg"
                />
                <div class="text-xs text-slate-500 truncate mt-0.5">{{ link.url }}</div>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <div class="flex items-center gap-1.5 bg-white border border-[#DFDBD2] rounded-xl px-2.5 py-1.5">
                <KeyRound class="w-3.5 h-3.5 text-slate-400" />
                <input
                  v-model="link.passcode"
                  type="text"
                  placeholder="无提取码"
                  class="w-16 text-xs font-semibold text-slate-700 focus:outline-none"
                />
              </div>
              <button
                type="button"
                class="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                title="移除这条链接"
                @click="removeLink(link.id)"
              >
                <Trash2 class="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Step 2: 3-in-1 Dummy-Proof Toggle Cards (All ON by default) -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">2</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">三合一自动美化（默认全开，小白不用调）</h2>
        </div>
        <span class="text-xs text-emerald-700 font-semibold flex items-center gap-1">
          <ShieldCheck class="w-4 h-4" />
          已按最佳实践自动配好
        </span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <!-- Switch 1 -->
        <button
          type="button"
          class="text-left rounded-2xl p-4 border-2 transition flex flex-col justify-between gap-3"
          :class="
            cleanAds
              ? 'border-blue-500 bg-blue-50/50 shadow-xs'
              : 'border-[#EAE6DF] bg-[#FAF9F6] opacity-75'
          "
          @click="cleanAds = !cleanAds"
        >
          <div class="flex items-start justify-between gap-2 w-full">
            <div class="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
              <Eraser class="w-5 h-5" />
            </div>
            <span
              class="px-2.5 py-0.5 rounded-full text-xs font-bold"
              :class="cleanAds ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-600'"
            >
              {{ cleanAds ? '已开启' : '已关闭' }}
            </span>
          </div>
          <div>
            <div class="font-bold text-slate-900 text-base">🧹 自动清理他人广告</div>
            <p class="text-xs text-slate-600 mt-1 leading-relaxed">
              自动删掉别人夹带的二维码图片、进群说明、网址快捷方式，绝不帮别人打广告。
            </p>
          </div>
        </button>

        <!-- Switch 2 -->
        <div
          class="text-left rounded-2xl p-4 border-2 transition flex flex-col justify-between gap-3 cursor-pointer"
          :class="
            insertPromo
              ? 'border-blue-500 bg-blue-50/50 shadow-xs'
              : 'border-[#EAE6DF] bg-[#FAF9F6] opacity-75'
          "
          @click="insertPromo = !insertPromo"
        >
          <div class="flex items-start justify-between gap-2 w-full">
            <div class="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Megaphone class="w-5 h-5" />
            </div>
            <span
              class="px-2.5 py-0.5 rounded-full text-xs font-bold"
              :class="insertPromo ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-600'"
            >
              {{ insertPromo ? '已开启' : '已关闭' }}
            </span>
          </div>
          <div class="space-y-2">
            <div class="font-bold text-slate-900 text-base">📢 自动塞进我的推广文件</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              支持文本说明、真实二维码/海报图片或图文双插（自动直传云端）。
            </p>
            <div v-if="insertPromo" class="flex flex-wrap gap-1 pt-0.5" @click.stop>
              <button
                type="button"
                data-testid="transfer-promo-mode-text"
                class="px-2 py-0.5 rounded-lg text-[11px] font-bold border transition"
                :class="promoMode === 'text' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-[#DFDBD2]'"
                @click="selectPromoMode('text')"
              >
                文本
              </button>
              <button
                type="button"
                data-testid="transfer-promo-mode-image"
                class="px-2 py-0.5 rounded-lg text-[11px] font-bold border transition inline-flex items-center gap-1"
                :class="promoMode === 'image' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-[#DFDBD2]'"
                @click="selectPromoMode('image')"
              >
                图片{{ defaultPromoImage ? '' : '(未传)' }}
                <span v-if="!isVip" class="px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-black">VIP</span>
              </button>
              <button
                type="button"
                data-testid="transfer-promo-mode-both"
                class="px-2 py-0.5 rounded-lg text-[11px] font-bold border transition inline-flex items-center gap-1"
                :class="promoMode === 'both' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-[#DFDBD2]'"
                @click="selectPromoMode('both')"
              >
                图文双插
                <span v-if="!isVip" class="px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-black">VIP</span>
              </button>
            </div>
            <div v-if="insertPromo && (promoMode === 'image' || promoMode === 'both') && defaultPromoImage" class="flex items-center gap-2 pt-1" @click.stop>
              <img
                :src="defaultPromoImage.imageUrl || `/api/promo/assets/${defaultPromoImage.imageAssetId}`"
                :alt="defaultPromoImage.fileName"
                class="w-8 h-8 rounded-lg object-cover border border-amber-300 bg-white shrink-0"
              />
              <span class="text-[11px] font-bold text-amber-900 truncate">{{ defaultPromoImage.fileName }}</span>
            </div>
          </div>
        </div>

        <!-- Switch 3 -->
        <button
          type="button"
          class="text-left rounded-2xl p-4 border-2 transition flex flex-col justify-between gap-3"
          :class="
            cleanRename
              ? 'border-blue-500 bg-blue-50/50 shadow-xs'
              : 'border-[#EAE6DF] bg-[#FAF9F6] opacity-75'
          "
          @click="cleanRename = !cleanRename"
        >
          <div class="flex items-start justify-between gap-2 w-full">
            <div class="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
              <Wand2 class="w-5 h-5" />
            </div>
            <span
              class="px-2.5 py-0.5 rounded-full text-xs font-bold"
              :class="cleanRename ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-600'"
            >
              {{ cleanRename ? '已开启' : '已关闭' }}
            </span>
          </div>
          <div>
            <div class="font-bold text-slate-900 text-base">✏️ 自动去掉别人水印重命名</div>
            <p class="text-xs text-slate-600 mt-1 leading-relaxed">
              自动洗掉文件名里的【xx公众号】、加V:xxx、免费领取等难看前缀。
            </p>
          </div>
        </button>
      </div>

      <!-- Visual Before/After Preview Strip when cleanRename is ON -->
      <div
        v-if="cleanRename"
        class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] px-4 py-3 flex flex-wrap items-center gap-2 text-xs text-slate-600"
      >
        <span class="font-bold text-slate-700">改名效果示例：</span>
        <span class="line-through text-rose-600 bg-rose-50 px-2 py-0.5 rounded-md">【关注公众号免费领】沙丘2_4K蓝光.mkv</span>
        <ArrowRight class="w-3.5 h-3.5 text-slate-400" />
        <span class="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">沙丘2_4K蓝光.mkv</span>
      </div>
    </section>

    <!-- Step 3: Target Account & Folder (Auto-Remembered) + Giant Blue CTA -->
    <section class="studio-card p-5 sm:p-6 space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">3</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">存到哪个网盘？（自动记住你上次选的，不用每次重选）</h2>
        </div>
        <button
          type="button"
          data-testid="transfer-quick-qr-bind-btn"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-bold text-xs transition shrink-0"
          @click="showBindModal = true"
        >
          <QrCode class="w-3.5 h-3.5" />
          + 扫码绑定我的真实网盘
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5">
        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1.5">接收网盘账号</label>
          <select
            v-model="targetAccountId"
            data-testid="target-account-select"
            class="w-full px-4 py-3 rounded-2xl border border-[#DFDBD2] bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
              {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '体验沙盒' : '真实网盘' }}）
            </option>
          </select>
        </div>

        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1.5">保存文件夹（可视化选目录 / 逐级展开 / 新建）</label>
          <DirectoryPicker
            v-model="targetDirPath"
            v-model:dir-id="targetDirId"
            :account="selectedAccount"
            placeholder="/来自：分享"
          />
        </div>

        <div class="md:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1.5">新提取码（可选）</label>
          <input
            v-model="sharePasscode"
            type="text"
            maxlength="4"
            placeholder="自动生成"
            class="w-full px-3.5 py-3 rounded-2xl border border-[#DFDBD2] bg-white text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      <!-- Quick Folder Preset Chips -->
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="text-slate-400">快捷目录：</span>
        <button
          v-for="preset in folderPresets"
          :key="preset"
          type="button"
          class="px-2.5 py-1 rounded-full border transition"
          :class="
            targetDirPath === preset
              ? 'bg-blue-50 border-blue-200 text-blue-700 font-bold'
              : 'bg-[#FAF9F6] border-[#EAE6DF] text-slate-600 hover:bg-slate-100'
          "
          @click="targetDirPath = preset; targetDirId = ''"
        >
          {{ preset }}
        </button>
      </div>

      <!-- Dual Primary Action Buttons: Transfer & Share vs Transfer Only -->
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3">
        <button
          type="button"
          data-testid="run-pipeline-btn"
          :disabled="running"
          class="md:col-span-7 py-4 sm:py-5 px-6 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60 text-white font-extrabold text-base sm:text-lg shadow-xl shadow-blue-600/25 flex items-center justify-center gap-2.5 transition active:scale-[0.99]"
          @click="handleRunPipeline(true)"
        >
          <Loader2 v-if="running && runningMode === 'share'" class="w-6 h-6 animate-spin" />
          <Zap v-else class="w-6 h-6 text-amber-300" />
          {{
            running && runningMode === 'share'
              ? '正在转存、清广告并生成新分享...'
              : `转存并生成分享${parsedLinks.length ? `（共 ${parsedLinks.length} 条）` : ''}`
          }}
        </button>

        <button
          type="button"
          data-testid="run-transfer-only-btn"
          :disabled="running"
          class="md:col-span-5 py-4 sm:py-5 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold text-base shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition active:scale-[0.99]"
          @click="handleRunPipeline(false)"
        >
          <Loader2 v-if="running && runningMode === 'transfer_only'" class="w-5 h-5 animate-spin" />
          <FolderOpen v-else class="w-5 h-5 text-emerald-100" />
          {{
            running && runningMode === 'transfer_only'
              ? '正在一键转存进网盘...'
              : '仅一键转存（不生成分享）'
          }}
        </button>
      </div>
      <p class="text-[11px] text-slate-500 flex items-center gap-1.5">
        <ShieldCheck class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        支持混合夸克 + 百度链接自动按平台匹配已绑定账号；若建分享受限也会保留转存成功结果，绝不误报失败。
      </p>

      <!-- Live Progress Panel -->
      <div v-if="running" class="rounded-2xl bg-blue-50/70 border border-blue-200 p-5 space-y-3">
        <div class="flex items-center justify-between text-sm font-bold text-blue-900">
          <span>正在自动执行流水线...</span>
          <span>{{ Math.round(((activeStepIdx + 1) / progressLabels.length) * 100) }}%</span>
        </div>
        <div class="h-2.5 rounded-full bg-blue-100 overflow-hidden">
          <div
            class="h-full bg-blue-600 rounded-full transition-all duration-300"
            :style="{ width: `${Math.round(((activeStepIdx + 1) / progressLabels.length) * 100)}%` }"
          />
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
          <div
            v-for="(label, idx) in progressLabels"
            :key="label"
            class="flex items-center gap-1.5 text-xs font-medium"
            :class="idx <= activeStepIdx ? 'text-blue-800' : 'text-slate-400'"
          >
            <CheckCircle2 v-if="idx < activeStepIdx" class="w-4 h-4 text-emerald-500 shrink-0" />
            <Loader2 v-else-if="idx === activeStepIdx" class="w-4 h-4 text-blue-600 animate-spin shrink-0" />
            <span v-else class="w-4 h-4 rounded-full border border-slate-300 inline-block shrink-0" />
            <span class="truncate">{{ label }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Celebratory Result Card -->
    <section
      v-if="result"
      data-testid="pipeline-result-card"
      class="studio-card overflow-hidden border-2"
      :class="result.totals.succeeded > 0 ? 'border-emerald-300' : 'border-rose-200'"
    >
      <div
        class="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        :class="result.totals.succeeded > 0 ? 'bg-emerald-50/80' : 'bg-rose-50/80'"
      >
        <div class="flex items-start gap-3">
          <CheckCircle2 v-if="result.totals.succeeded > 0" class="w-8 h-8 text-emerald-600 shrink-0 mt-0.5" />
          <AlertCircle v-else class="w-8 h-8 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h3 class="text-lg sm:text-xl font-extrabold text-slate-900">
              {{
                result.totals.succeeded > 0
                  ? result.totals.sharesCreated > 0
                    ? '全部搞定！你的纯净新链接已出炉'
                    : '转存成功！资源已存入目标网盘目录'
                  : '本次未能成功处理'
              }}
            </h3>
            <p class="text-sm text-slate-700 mt-1 leading-relaxed font-medium">
              {{ result.summary }}
            </p>
          </div>
        </div>

        <button
          type="button"
          class="px-4 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-800 font-bold text-xs hover:bg-emerald-100/60 transition shrink-0"
          @click="emit('goShares')"
        >
          去“分享与防失效”查看 →
        </button>
      </div>

      <!-- Big Copy Buttons (when at least one new share link was generated) -->
      <div v-if="result.totals.sharesCreated > 0" class="px-5 sm:px-6 py-4 bg-white border-b border-[#EAE6DF] flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          data-testid="copy-all-links-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm sm:text-base shadow-md shadow-blue-600/20 flex items-center justify-center gap-2 transition"
          @click="copyText(result.allLinksText, '全部新链接')"
        >
          <Copy class="w-4 h-4" />
          一键复制全部新链接
        </button>
        <button
          type="button"
          data-testid="copy-promo-post-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm sm:text-base shadow-md shadow-amber-500/20 flex items-center justify-center gap-2 transition"
          @click="copyText(result.promoPostText, '带推广话术的成品文案')"
        >
          <FileText class="w-4 h-4" />
          一键复制带推广话术的成品文案
        </button>
        <button
          type="button"
          data-testid="transfer-send-to-push-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white font-extrabold text-sm sm:text-base shadow-md shadow-indigo-600/25 flex items-center justify-center gap-2 transition"
          @click="sendAllToPush"
        >
          <Send class="w-4 h-4" />
          🚀 送去多平台发帖
        </button>
        <button
          type="button"
          data-testid="transfer-send-to-mobile-express-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-sm sm:text-base shadow-md shadow-emerald-600/25 flex items-center justify-center gap-2 transition"
          @click="sendAllToMobileExpress"
        >
          <Smartphone class="w-4 h-4" />
          📱 手机 2 步极速发
        </button>
      </div>

      <!-- Per-item Breakdown -->
      <div class="p-5 sm:p-6 space-y-3 bg-white">
        <div
          v-for="(item, idx) in result.items"
          :key="idx"
          class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 space-y-2.5"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="w-2.5 h-2.5 rounded-full"
                :class="item.status === 'success' ? (item.shareDegraded ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-rose-500'"
              />
              <span class="font-bold text-slate-900">{{ item.title }}</span>
              <span
                v-if="item.targetAccountName"
                class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold"
              >
                → {{ item.targetAccountName }} ({{ item.savedFolderPath }})
              </span>
            </div>
            <div class="flex flex-wrap gap-1.5 text-xs">
              <span v-if="item.adsRemovedCount > 0" class="px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                🧹 清广告 {{ item.adsRemovedCount }} 个
              </span>
              <span v-if="item.promoInsertedName" class="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                📢 已插推广文件
              </span>
              <span v-if="item.renamedCount > 0" class="px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 font-semibold">
                ✏️ 洗水印 {{ item.renamedCount }} 个
              </span>
            </div>
          </div>

          <div
            v-if="item.newShareUrl"
            class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5"
          >
            <div class="text-sm font-semibold text-blue-700 break-all">
              {{ item.newShareUrl }}
              <span v-if="item.newPasscode" class="ml-2 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 text-xs">
                提取码：{{ item.newPasscode }}
              </span>
            </div>
            <div class="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-extrabold inline-flex items-center gap-1"
                @click="sendItemToMobileExpress(item)"
              >
                <Smartphone class="w-3 h-3" /> 📱 手机 2 步极速发
              </button>
              <button
                type="button"
                class="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-extrabold inline-flex items-center gap-1"
                @click="sendItemToPush(item)"
              >
                <Send class="w-3 h-3" /> 🚀 送去多平台发帖
              </button>
              <button
                type="button"
                class="text-xs font-bold text-blue-600 hover:underline shrink-0"
                @click="copyText(`${item.title}\n${item.newShareUrl}${item.newPasscode ? ` 提取码：${item.newPasscode}` : ''}`, item.title)"
              >
                复制这条
              </button>
            </div>
          </div>

          <div
            v-else-if="item.status === 'success' && item.shareDegraded"
            class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 font-semibold flex items-start gap-2"
          >
            <AlertCircle class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{{ item.message }}</span>
          </div>

          <div
            v-else-if="item.status === 'success'"
            class="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 font-semibold flex items-center gap-2"
          >
            <CheckCircle2 class="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{{ item.message }}（共转存 {{ item.savedFileCount }} 项）</span>
          </div>

          <div v-else class="text-xs text-rose-600 font-medium">
            {{ item.message }}
          </div>

          <div v-if="item.renamedSamples.length > 0" class="text-xs text-slate-500 space-y-1">
            <div v-for="s in item.renamedSamples.slice(0, 2)" :key="s.before" class="flex flex-wrap items-center gap-1.5">
              <span>改名：</span>
              <span class="line-through text-slate-400">{{ s.before }}</span>
              <ArrowRight class="w-3 h-3" />
              <span class="text-emerald-700 font-semibold">{{ s.after }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Quick QR Bind Modal right from homepage -->
    <AddAccountModal
      :visible="showBindModal"
      @close="showBindModal = false"
      @created="handleAccountBound"
    />
  </div>
</template>
