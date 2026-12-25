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
  toast.info('已填入示例，点「转存并生成分享」试一次');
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
    toast.error('请先粘贴链接，或点「试试示例」');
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
      purpose="粘贴别人的资源文案，自动转存、清广告，换成你自己的分享链接。"
      :steps="['粘贴整段文案，链接和提取码会自动识别', '按需关闭清广告、植入推广或改名', '选好网盘后开始，完成后复制新链接']"
    >
      <button
        type="button"
        data-testid="fill-sample-btn"
        class="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-semibold text-sm transition"
        @click="fillSampleText"
      >
        <Sparkles class="w-4 h-4 text-amber-500" />
        试试示例
      </button>
    </PageGuideBanner>

    <!-- Step 1: Giant Paste Box + Real-Time Parsed Link Cards -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">1</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">粘贴文案</h2>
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
        placeholder="群消息、小红书笔记或网盘链接，整段粘贴即可&#10;支持夸克、百度、阿里、迅雷、UC、天翼、移动、115"
        class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-4 text-sm sm:text-base text-slate-800 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-4 focus:ring-blue-500/15 focus:border-blue-500 transition"
      />

      <!-- Live Parsed Cards -->
      <div v-if="parsing" class="flex items-center gap-2 text-xs text-slate-500">
        <Loader2 class="w-4 h-4 animate-spin text-blue-600" />
        正在识别链接...
      </div>

      <div v-else-if="parsedLinks.length > 0" class="space-y-2.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
            已识别 {{ parsedLinks.length }} 条链接
          </span>
          <span class="text-xs text-slate-400">标题和提取码可直接改</span>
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
          <h2 class="text-base sm:text-lg font-bold text-slate-900">自动处理</h2>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 space-y-3">
          <button
            type="button"
            role="switch"
            :aria-checked="cleanAds"
            class="w-full text-left flex items-start gap-3"
            @click="cleanAds = !cleanAds"
          >
            <Eraser class="w-5 h-5 mt-0.5 shrink-0" :class="cleanAds ? 'text-[#1769F5]' : 'text-slate-400'" />
            <span class="min-w-0 flex-1">
              <span class="block font-bold text-slate-900 text-sm">清理广告</span>
              <span class="block text-xs text-slate-500 mt-1 leading-relaxed">删除夹带的二维码图、进群说明和网址文件</span>
            </span>
            <span
              class="relative w-10 h-6 rounded-full transition-colors shrink-0"
              :class="cleanAds ? 'bg-[#1769F5]' : 'bg-slate-300'"
              aria-hidden="true"
            >
              <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform" :class="cleanAds ? 'translate-x-4' : ''" />
            </span>
          </button>
        </div>
        <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 space-y-3">
          <button
            type="button"
            role="switch"
            :aria-checked="insertPromo"
            class="w-full text-left flex items-start gap-3"
            @click="insertPromo = !insertPromo"
          >
            <Megaphone class="w-5 h-5 mt-0.5 shrink-0" :class="insertPromo ? 'text-[#1769F5]' : 'text-slate-400'" />
            <span class="min-w-0 flex-1">
              <span class="block font-bold text-slate-900 text-sm">植入推广</span>
              <span class="block text-xs text-slate-500 mt-1 leading-relaxed">放入你自己的推广文件</span>
            </span>
            <span
              class="relative w-10 h-6 rounded-full transition-colors shrink-0"
              :class="insertPromo ? 'bg-[#1769F5]' : 'bg-slate-300'"
              aria-hidden="true"
            >
              <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform" :class="insertPromo ? 'translate-x-4' : ''" />
            </span>
          </button>
          <div v-if="insertPromo" class="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="transfer-promo-mode-text"
              class="px-3 py-1.5 rounded-lg text-xs font-bold border transition"
              :class="promoMode === 'text' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-[#DFDBD2]'"
              @click="selectPromoMode('text')"
            >
              文本
            </button>
            <button
              type="button"
              data-testid="transfer-promo-mode-image"
              class="px-3 py-1.5 rounded-lg text-xs font-bold border transition inline-flex items-center gap-1"
              :class="promoMode === 'image' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-[#DFDBD2]'"
              @click="selectPromoMode('image')"
            >
              图片{{ defaultPromoImage ? '' : '（未上传）' }}
              <span v-if="!isVip" class="px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-black">VIP</span>
            </button>
            <button
              type="button"
              data-testid="transfer-promo-mode-both"
              class="px-3 py-1.5 rounded-lg text-xs font-bold border transition inline-flex items-center gap-1"
              :class="promoMode === 'both' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-[#DFDBD2]'"
              @click="selectPromoMode('both')"
            >
              图文
              <span v-if="!isVip" class="px-1 rounded bg-amber-100 text-amber-800 text-[9px] font-black">VIP</span>
            </button>
          </div>
          <div v-if="insertPromo && (promoMode === 'image' || promoMode === 'both') && defaultPromoImage" class="flex items-center gap-2 pt-1">
            <img
              :src="defaultPromoImage.imageUrl || `/api/promo/assets/${defaultPromoImage.imageAssetId}`"
              :alt="defaultPromoImage.fileName"
              class="w-8 h-8 rounded-lg object-cover border border-amber-300 bg-white shrink-0"
            />
            <span class="text-[11px] font-bold text-amber-900 truncate">{{ defaultPromoImage.fileName }}</span>
          </div>
        </div>
        <div class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-4 space-y-3">
          <button
            type="button"
            role="switch"
            :aria-checked="cleanRename"
            class="w-full text-left flex items-start gap-3"
            @click="cleanRename = !cleanRename"
          >
            <Wand2 class="w-5 h-5 mt-0.5 shrink-0" :class="cleanRename ? 'text-[#1769F5]' : 'text-slate-400'" />
            <span class="min-w-0 flex-1">
              <span class="block font-bold text-slate-900 text-sm">去水印改名</span>
              <span class="block text-xs text-slate-500 mt-1 leading-relaxed">去掉文件名里的公众号、微信号等</span>
            </span>
            <span
              class="relative w-10 h-6 rounded-full transition-colors shrink-0"
              :class="cleanRename ? 'bg-[#1769F5]' : 'bg-slate-300'"
              aria-hidden="true"
            >
              <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform" :class="cleanRename ? 'translate-x-4' : ''" />
            </span>
          </button>
        </div>
      </div>
    </section>

    <!-- Step 3: Target Account & Folder (Auto-Remembered) + Giant Blue CTA -->
    <section class="studio-card p-5 sm:p-6 space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">3</span>
          <h2 class="text-base sm:text-lg font-bold text-slate-900">存到哪里</h2>
        </div>
        <button
          type="button"
          data-testid="transfer-quick-qr-bind-btn"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-bold text-xs transition shrink-0"
          @click="showBindModal = true"
        >
          <QrCode class="w-3.5 h-3.5" />
          绑定网盘
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-12 gap-3.5">
        <div class="md:col-span-5">
          <label class="block text-xs font-bold text-slate-600 mb-1.5">网盘账号</label>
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
          <label class="block text-xs font-bold text-slate-600 mb-1.5">保存目录</label>
          <DirectoryPicker
            v-model="targetDirPath"
            v-model:dir-id="targetDirId"
            :account="selectedAccount"
            placeholder="/来自：分享"
          />
        </div>

        <div class="md:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1.5">提取码</label>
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
        <span class="text-slate-400">常用</span>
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
              ? '正在处理...'
              : `转存并生成分享${parsedLinks.length ? `（${parsedLinks.length} 条）` : ''}`
          }}
        </button>

        <button
          type="button"
          data-testid="run-transfer-only-btn"
          :disabled="running"
          class="md:col-span-5 py-4 sm:py-5 px-5 rounded-2xl bg-white hover:bg-slate-50 border border-[#DFDBD2] disabled:opacity-60 text-slate-700 font-bold text-base flex items-center justify-center gap-2 transition active:scale-[0.99]"
          @click="handleRunPipeline(false)"
        >
          <Loader2 v-if="running && runningMode === 'transfer_only'" class="w-5 h-5 animate-spin" />
          <FolderOpen v-else class="w-5 h-5 text-slate-400" />
          {{
            running && runningMode === 'transfer_only'
              ? '正在转存...'
              : '仅转存'
          }}
        </button>
      </div>
      <p class="text-[11px] text-slate-500 flex items-center gap-1.5">
        <ShieldCheck class="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        不同平台的链接会自动匹配已绑定的账号；分享失败时，已转存的文件会保留。
      </p>

      <!-- Live Progress Panel -->
      <div v-if="running" class="rounded-2xl bg-blue-50/70 border border-blue-200 p-5 space-y-3">
        <div class="flex items-center justify-between text-sm font-bold text-blue-900">
          <span>处理进度</span>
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
                    ? '新链接已生成'
                    : '转存完成'
                  : '处理失败'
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
          查看分享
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
          复制全部链接
        </button>
        <button
          type="button"
          data-testid="copy-promo-post-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-bold text-sm flex items-center justify-center gap-2 transition"
          @click="copyText(result.promoPostText, '带推广话术的成品文案')"
        >
          <FileText class="w-4 h-4" />
          复制推广文案
        </button>
        <button
          type="button"
          data-testid="transfer-send-to-push-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-bold text-sm flex items-center justify-center gap-2 transition"
          @click="sendAllToPush"
        >
          <Send class="w-4 h-4" />
          去电脑发帖
        </button>
        <button
          type="button"
          data-testid="transfer-send-to-mobile-express-btn"
          class="flex-1 py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-bold text-sm flex items-center justify-center gap-2 transition"
          @click="sendAllToMobileExpress"
        >
          <Smartphone class="w-4 h-4" />
          去手机发帖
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
                清广告 {{ item.adsRemovedCount }} 个
              </span>
              <span v-if="item.promoInsertedName" class="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                已植入推广
              </span>
              <span v-if="item.renamedCount > 0" class="px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 font-semibold">
                改名 {{ item.renamedCount }} 个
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
                <Smartphone class="w-3 h-3" /> 手机发帖
              </button>
              <button
                type="button"
                class="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-extrabold inline-flex items-center gap-1"
                @click="sendItemToPush(item)"
              >
                <Send class="w-3 h-3" /> 电脑发帖
              </button>
              <button
                type="button"
                class="text-xs font-bold text-blue-600 hover:underline shrink-0"
                @click="copyText(`${item.title}\n${item.newShareUrl}${item.newPasscode ? ` 提取码：${item.newPasscode}` : ''}`, item.title)"
              >
                复制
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
