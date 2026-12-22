<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveType, PushDraftPayload, ShareRecord } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import {
  isAndroidNative,
  nativeSaveImageToGallery,
  nativeShareContent,
} from '@/mobile-engine/nativeBridge';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  PROMO_CARD_RATIOS,
  PROMO_CARD_THEMES,
  renderPromoCardDataUrl,
  type PromoCardRatio,
  type PromoCardThemeId,
} from '@/utils/promoCardCanvas';
import {
  Smartphone,
  Download,
  CheckCircle2,
  ExternalLink,
  Copy,
  Sparkles,
  RefreshCw,
  PlusSquare,
  RotateCcw,
  X,
} from 'lucide-vue-next';

const props = defineProps<{
  incomingDraft?: PushDraftPayload | null;
}>();

const emit = defineEmits<{
  (e: 'consumedDraft'): void;
  (e: 'openPwaInstall'): void;
}>();

const toast = useToast();

type ExpressPlatformId = 'xiaohongshu' | 'douyin' | 'zhihu' | 'weibo' | 'wechat';

interface ExpressPlatformSpec {
  id: ExpressPlatformId;
  name: string;
  badge: string;
  icon: string;
  defaultRatio: PromoCardRatio;
  schemeUrl: string;
  webFallbackUrl: string;
  accentClass: string;
  buildCopy: (ctx: { title: string; shareUrl: string; passcode: string; driveName: string; tags: string[] }) => string;
}

const EXPRESS_PLATFORMS: ExpressPlatformSpec[] = [
  {
    id: 'xiaohongshu',
    name: '小红书',
    badge: '3:4 竖图种草',
    icon: '📕',
    defaultRatio: '3:4',
    schemeUrl: 'xhsdiscover://post_note',
    webFallbackUrl: 'https://creator.xiaohongshu.com/publish/publish',
    accentClass: 'from-rose-500 to-pink-500',
    buildCopy: ({ title, shareUrl, passcode, driveName, tags }) =>
      `姐妹们！熬夜整理完的【${title}】终于洗干净无广告了🔥\n\n✨ 为什么推荐这份：\n${tags.map((t) => `✅ ${t}`).join('\n')}\n\n📦 ${driveName}直达：${shareUrl}${passcode ? `\n🔑 提取码：${passcode}` : ''}\n\n💡 建议先点进去转存到自己网盘，防止后面失效找不到～需要其他资源也可以评论区留言！\n\n#宝藏资源 #网盘分享 #干货合集 #效率工具`,
  },
  {
    id: 'douyin',
    name: '抖音图文 / 短视频',
    badge: '9:16 全屏卡',
    icon: '🎵',
    defaultRatio: '9:16',
    schemeUrl: 'snssdk1128://studio/create',
    webFallbackUrl: 'https://creator.douyin.com/creator-micro/content/upload',
    accentClass: 'from-slate-900 to-indigo-900',
    buildCopy: ({ title, shareUrl, passcode, driveName }) =>
      `别再到处花钱买了！【${title}】纯净无广告版直接拿走👇\n\n我已经帮大家把别人夹带的广告图和水印全部清掉了，${driveName}直接保存就能看！\n🔗 链接：${shareUrl}${passcode ? `（提取码：${passcode}）` : ''}\n\n记得先点赞收藏再转存，不然刷走就找不到了！\n#干货分享 #资源分享 #宝藏合集`,
  },
  {
    id: 'zhihu',
    name: '知乎想法 / 回答',
    badge: '16:9 干货卡',
    icon: '💙',
    defaultRatio: '16:9',
    schemeUrl: 'zhihu://pin/editor',
    webFallbackUrl: 'https://zhuanlan.zhihu.com/write',
    accentClass: 'from-blue-600 to-sky-500',
    buildCopy: ({ title, shareUrl, passcode, driveName, tags }) =>
      `分享一份我亲自整理校对过的【${title}】纯净版，已彻底剔除广告推广文件并规范命名。\n\n核心亮点：\n${tags.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n获取方式（${driveName}）：\n${shareUrl}${passcode ? `\n提取码：${passcode}` : ''}\n\n建议直接转存至个人网盘长期备份，如遇链接失效可在评论区告诉我及时补链。`,
  },
  {
    id: 'weibo',
    name: '新浪微博',
    badge: '超话 / 转发流',
    icon: '🔥',
    defaultRatio: '16:9',
    schemeUrl: 'sinaweibo://sendweibo',
    webFallbackUrl: 'https://weibo.com/',
    accentClass: 'from-amber-500 to-orange-500',
    buildCopy: ({ title, shareUrl, passcode, driveName }) =>
      `#每日纯净资源分享# 【${title}】整理好了！无任何多余广告弹窗，直接存直接用👇\n\n🔗 ${driveName}链接：${shareUrl}${passcode ? `  提取码：${passcode}` : ''}\n\n马住转发备用，手慢防和谐～`,
  },
  {
    id: 'wechat',
    name: '微信群 / 朋友圈',
    badge: '私域高转化',
    icon: '💬',
    defaultRatio: '3:4',
    schemeUrl: 'weixin://',
    webFallbackUrl: 'https://weixin.qq.com/',
    accentClass: 'from-emerald-600 to-green-500',
    buildCopy: ({ title, shareUrl, passcode, driveName }) =>
      `🔥 刚整理好的【${title}】（纯净无广告版）\n\n🔗 ${driveName}直达：${shareUrl}${passcode ? `\n🔑 提取码：${passcode}` : ''}\n\n✅ 已帮大家清完广告和水印，点进去一键转存就能看，防失联建议立刻保存！`,
  },
];

// Resource state
const recentShares = ref<ShareRecord[]>([]);
const selectedShareId = ref('');
const title = ref('2026最新4K高分精选合集（纯净无广告版）');
const shareUrl = ref('https://pan.quark.cn/s/panlema889966');
const passcode = ref('8866');
const driveType = ref<DriveType>('quark');
const tagsText = ref('已清他人广告, 高清无水印原档, 转存永久防失联');
const footerCta = ref('👇 评论区 / 置顶链接直接获取 · 建议先转存');

// Canvas Card state
const cardRatio = ref<PromoCardRatio>('3:4');
const cardTheme = ref<PromoCardThemeId>('blue_clean');
const cardDataUrl = ref('');
const showLongPressModal = ref(false);

// Per-platform copy edits & Step 1 completion status
const customCopies = ref<Partial<Record<ExpressPlatformId, string>>>({});
const step1DoneMap = ref<Record<ExpressPlatformId, boolean>>({
  xiaohongshu: false,
  douyin: false,
  zhihu: false,
  weibo: false,
  wechat: false,
});
const lastLaunchHint = ref('');

const driveName = computed(() => DRIVE_MAP[driveType.value]?.name || '夸克网盘');
const tagsList = computed(() =>
  tagsText.value
    .split(/[,，、\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4)
);

function getPlatformCopy(spec: ExpressPlatformSpec): string {
  if (customCopies.value[spec.id] !== undefined) {
    return customCopies.value[spec.id]!;
  }
  return spec.buildCopy({
    title: title.value.trim() || '精选纯净网盘资源',
    shareUrl: shareUrl.value.trim() || 'https://pan.quark.cn/s/example',
    passcode: passcode.value.trim(),
    driveName: driveName.value,
    tags: tagsList.value.length > 0 ? tagsList.value : ['已清他人广告', '高清无水印原档', '转存永久防失联'],
  });
}

function updatePlatformCopy(id: ExpressPlatformId, val: string) {
  customCopies.value[id] = val;
}

function resetPlatformCopy(id: ExpressPlatformId) {
  delete customCopies.value[id];
  toast.info('已恢复为当前资源自动套用的高转化模板');
}

function regenerateCard() {
  if (typeof document === 'undefined') return;
  cardDataUrl.value = renderPromoCardDataUrl({
    title: title.value,
    driveName: driveName.value,
    passcode: passcode.value,
    tags: tagsList.value,
    footerCta: footerCta.value,
    ratio: cardRatio.value,
    theme: cardTheme.value,
  });
}

watch([title, shareUrl, passcode, driveType, tagsText, footerCta, cardRatio, cardTheme], () => {
  regenerateCard();
});

watch(
  () => props.incomingDraft,
  (draft) => {
    if (!draft) return;
    if (draft.title) title.value = draft.title;
    if (draft.shareUrl) shareUrl.value = draft.shareUrl;
    if (draft.passcode !== undefined) passcode.value = draft.passcode;
    if (draft.driveType) driveType.value = draft.driveType;
    customCopies.value = {};
    step1DoneMap.value = { xiaohongshu: false, douyin: false, zhihu: false, weibo: false, wechat: false };
    regenerateCard();
    toast.success('已一键导入刚转链的新链接，直接点下方 2 步极速发帖！');
    emit('consumedDraft');
  },
  { immediate: true }
);

function importFromShare(shareId: string) {
  const hit = recentShares.value.find((s) => s.id === shareId);
  if (!hit) return;
  selectedShareId.value = hit.id;
  title.value = hit.title;
  shareUrl.value = hit.shareUrl;
  passcode.value = hit.passcode || '';
  driveType.value = hit.driveType;
  customCopies.value = {};
  step1DoneMap.value = { xiaohongshu: false, douyin: false, zhihu: false, weibo: false, wechat: false };
  toast.success(`已导入「${hit.title}」，配图与 5 大平台文案已实时生成！`);
}

async function copyToClipboardSafe(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

async function downloadCardImage(filenamePrefix = 'panlema-promo') {
  if (!cardDataUrl.value) regenerateCard();
  if (!cardDataUrl.value) return;
  const filename = `${filenamePrefix}-${cardRatio.value.replace(':', 'x')}-${Date.now()}.png`;
  if (isAndroidNative()) {
    try {
      const res = await nativeSaveImageToGallery({
        base64: cardDataUrl.value,
        filename,
        mimeType: 'image/png',
      });
      if (res.saved) {
        toast.success(`✅ 高清海报已保存到手机相册（${res.path || 'Pictures/Panlema'}）！`);
        return;
      }
    } catch (err: any) {
      toast.error(err?.message || '保存到相册失败，请长按图片保存');
    }
  }
  const a = document.createElement('a');
  a.href = cardDataUrl.value;
  a.download = filename;
  a.click();
}

async function handleStep1Prepare(spec: ExpressPlatformSpec) {
  // Automatically switch card ratio to best fit this platform if needed
  if (cardRatio.value !== spec.defaultRatio) {
    cardRatio.value = spec.defaultRatio;
    regenerateCard();
  }

  const copyText = getPlatformCopy(spec);
  await copyToClipboardSafe(copyText);

  if (isAndroidNative()) {
    try {
      await nativeSaveImageToGallery({
        base64: cardDataUrl.value,
        filename: `panlema-${spec.id}-${Date.now()}.png`,
        mimeType: 'image/png',
      });
      toast.success(`✅ 第 1 步完成：已复制【${spec.name}】文案并把高清海报存入手机相册！`);
    } catch {
      showLongPressModal.value = true;
      toast.success(`✅ 已复制【${spec.name}】文案！可点下方保存配图`);
    }
    step1DoneMap.value[spec.id] = true;
    return;
  }

  const isTouchMobile =
    typeof navigator !== 'undefined' && /iphone|ipad|ipod|android/i.test(navigator.userAgent);

  if (isTouchMobile) {
    // On mobile Safari/Android, show clear long-press save image modal AND trigger download where supported
    showLongPressModal.value = true;
    toast.success(`✅ 已复制【${spec.name}】成品文案！长按弹出配图可存相册，随后点第 2 步直达 App！`);
  } else {
    void downloadCardImage(`panlema-${spec.id}`);
    toast.success(`✅ 第 1 步完成：已复制【${spec.name}】成品文案并下载高清配图！`);
  }

  step1DoneMap.value[spec.id] = true;
}

async function handleStep2LaunchApp(spec: ExpressPlatformSpec) {
  if (isAndroidNative()) {
    if (cardRatio.value !== spec.defaultRatio) {
      cardRatio.value = spec.defaultRatio;
      regenerateCard();
    }
    const copyText = getPlatformCopy(spec);
    try {
      await nativeShareContent({
        text: copyText,
        imageBase64: cardDataUrl.value,
        title: `分享到 ${spec.name}`,
      });
      toast.success(`已复制文案并拉起系统分享面板，直接选择「${spec.name}」发送！`);
      return;
    } catch {
      // Fall back to scheme launch below
    }
  }

  const isTouchMobile =
    typeof navigator !== 'undefined' && /iphone|ipad|ipod|android/i.test(navigator.userAgent);

  lastLaunchHint.value = `正在尝试唤起【${spec.name}】App（${spec.schemeUrl}）。如果手机未自动跳转或当前在电脑端，可直接点击右侧打开网页创作后台：${spec.webFallbackUrl}`;

  if (isTouchMobile) {
    // Attempt URL scheme launch cleanly without breaking current SPA view
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = spec.schemeUrl;
    document.body.appendChild(iframe);
    setTimeout(() => iframe.remove(), 1200);
    toast.info(`正在唤起 ${spec.name} App，若未跳转可手动切到 ${spec.name} 直接粘贴发帖！`);
  } else {
    toast.info(`已准备好 ${spec.name} 发帖方案（手机端将自动唤起 ${spec.schemeUrl}，电脑端可点网页创作后台）`);
  }
}

async function loadInitialData() {
  const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();
  try {
    const [, sharesRes] = await Promise.all([
      refreshWorkspaceMode(),
      api.getShares(),
    ]);
    const filteredShares = hideDemoData.value
      ? sharesRes.shares.filter((s) => !s.isSandbox)
      : sharesRes.shares;

    recentShares.value = filteredShares.slice(0, 15);
    if (!props.incomingDraft && recentShares.value.length > 0) {
      const latestValid = recentShares.value.find((s) => s.status !== 'expired') || recentShares.value[0];
      selectedShareId.value = latestValid.id;
      title.value = latestValid.title;
      shareUrl.value = latestValid.shareUrl;
      passcode.value = latestValid.passcode || '';
      driveType.value = latestValid.driveType;
    }
  } catch {
    // non-fatal, fallback defaults already present
  } finally {
    regenerateCard();
  }
}

onMounted(() => {
  regenerateCard();
  void loadInitialData();
});
</script>

<template>
  <div class="space-y-5 max-w-5xl mx-auto" data-testid="mobile-express-view">
    <PageGuideBanner
      page-key="push_mobile_express"
      purpose="专为手机端打造的 2 步极速社媒分发台：自动生成高清无乱码推广配图 + 5 大平台高转化成品文案，复制完直接跳转对应 App 去发，10 秒 0 风控！"
      :steps="['顶部一键导入刚转链出的新链接（或直接修改标题/标签）', '点每个平台卡的「第 1 步：一键复制全部文案 + 存图」变绿打勾', '点「第 2 步：直达跳转对应 App 发帖」，切过去直接粘贴发布！']"
    />

    <!-- Top Hero Header -->
    <section class="rounded-3xl bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 text-white p-5 sm:p-6 shadow-xl shadow-blue-600/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div class="space-y-1.5">
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold">
          <Smartphone class="w-3.5 h-3.5 text-amber-300" />
          手机端免安装 H5 / PWA · 10 秒 0 风控极速分发
        </div>
        <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">🚀 手机 2 步极速发社媒</h1>
        <p class="text-xs sm:text-sm text-blue-100">
          自动出高清配图卡 + 分平台成品文案，第 1 步存图复制 → 第 2 步直达 App 发帖！
        </p>
      </div>
      <button
        type="button"
        data-testid="express-open-pwa-btn"
        class="px-4 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-md shrink-0"
        @click="emit('openPwaInstall')"
      >
        <PlusSquare class="w-4 h-4" />
        📲 添加到手机桌面
      </button>
    </section>

    <!-- Step A: Quick Resource Import + Canvas Promo Image Studio -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Resource Info & Quick Import -->
      <section class="lg:col-span-7 studio-card p-4 sm:p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-extrabold text-sm sm:text-base text-slate-900 flex items-center gap-1.5">
            <Sparkles class="w-4 h-4 text-blue-600" />
            ① 导入刚转链的资源信息
          </h2>
          <button
            type="button"
            class="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1"
            @click="loadInitialData"
          >
            <RefreshCw class="w-3.5 h-3.5" />
            刷新最近转链
          </button>
        </div>

        <div v-if="recentShares.length > 0" class="space-y-1.5">
          <label class="text-xs font-bold text-slate-500">一键导入最近转链 / 分享记录</label>
          <select
            :value="selectedShareId"
            data-testid="express-share-select"
            class="w-full px-3.5 py-2.5 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs sm:text-sm font-semibold text-slate-800"
            @change="importFromShare(($event.target as HTMLSelectElement).value)"
          >
            <option v-for="s in recentShares" :key="s.id" :value="s.id">
              [{{ DRIVE_MAP[s.driveType]?.shortName || s.driveType }}] {{ s.title }} {{ s.passcode ? `· 码:${s.passcode}` : '' }}
            </option>
          </select>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">资源大标题（实时同步到配图和 5 大平台文案）</label>
            <input
              v-model="title"
              data-testid="express-title-input"
              type="text"
              class="w-full px-3.5 py-2.5 rounded-2xl border border-[#DFDBD2] bg-white text-sm font-bold text-slate-900"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div class="sm:col-span-6">
              <label class="block text-xs font-bold text-slate-600 mb-1">专属新网盘链接</label>
              <input
                v-model="shareUrl"
                data-testid="express-url-input"
                type="text"
                class="w-full px-3.5 py-2.5 rounded-2xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-mono text-blue-700"
              />
            </div>
            <div class="sm:col-span-3">
              <label class="block text-xs font-bold text-slate-600 mb-1">提取码</label>
              <input
                v-model="passcode"
                type="text"
                placeholder="无提取码留空"
                class="w-full px-3.5 py-2.5 rounded-2xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-bold"
              />
            </div>
            <div class="sm:col-span-3">
              <label class="block text-xs font-bold text-slate-600 mb-1">所属网盘</label>
              <select v-model="driveType" class="w-full px-3 py-2.5 rounded-2xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-bold">
                <option value="quark">夸克网盘</option>
                <option value="baidu">百度网盘</option>
                <option value="alipan">阿里云盘</option>
                <option value="xunlei">迅雷云盘</option>
                <option value="uc">UC网盘</option>
                <option value="cloud189">天翼云盘</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">卖点标签（逗号隔开，自动绘成胶囊）</label>
              <input
                v-model="tagsText"
                type="text"
                class="w-full px-3.5 py-2 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs font-medium"
              />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">配图底部获取引导语</label>
              <input
                v-model="footerCta"
                type="text"
                class="w-full px-3.5 py-2 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] text-xs font-medium"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Real-time Canvas Promo Image Card Preview -->
      <section class="lg:col-span-5 studio-card p-4 sm:p-5 space-y-3.5 flex flex-col justify-between">
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-extrabold text-sm sm:text-base text-slate-900">🎨 高清推广配图卡（实时生成）</h2>
            <button
              type="button"
              data-testid="download-promo-card-btn"
              class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1"
              @click="downloadCardImage('panlema-card')"
            >
              <Download class="w-3.5 h-3.5" />
              保存配图
            </button>
          </div>

          <!-- Ratio & Theme Switchers -->
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="r in PROMO_CARD_RATIOS"
              :key="r.id"
              type="button"
              :data-testid="`card-ratio-${r.id}`"
              class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition"
              :class="cardRatio === r.id ? 'bg-slate-900 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600'"
              @click="cardRatio = r.id"
            >
              {{ r.label }}
            </button>
          </div>

          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="t in PROMO_CARD_THEMES"
              :key="t.id"
              type="button"
              class="px-2.5 py-1 rounded-xl text-[11px] font-bold transition inline-flex items-center gap-1.5"
              :class="cardTheme === t.id ? 'bg-blue-50 border border-blue-400 text-blue-800' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600'"
              @click="cardTheme = t.id"
            >
              <span class="w-2.5 h-2.5 rounded-full" :style="{ background: t.bgStart }" />
              {{ t.label }}
            </button>
          </div>

          <!-- Live Rendered PNG Preview (Long-pressable on iOS/Android) -->
          <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 flex flex-col items-center justify-center">
            <img
              v-if="cardDataUrl"
              :src="cardDataUrl"
              data-testid="promo-card-preview-img"
              alt="实时生成的推广配图卡片"
              class="rounded-2xl shadow-lg max-h-72 w-auto object-contain cursor-pointer"
              @click="showLongPressModal = true"
            />
            <div class="text-[11px] text-slate-500 font-semibold mt-2 text-center">
              📱 手机端直接 <strong>长按上方图片</strong> 即可保存到相册，电脑端点右上角「保存配图」
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- Step B: 5 Mainstream Social Media 2-Step Express Cards -->
    <section class="space-y-3.5">
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-extrabold text-base sm:text-lg text-slate-900">② 5 大主流社媒 · 2 步极速傻瓜发布</h2>
        <span class="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
          纯人工确认发帖 · 0 封号风控
        </span>
      </div>

      <div v-if="lastLaunchHint" class="rounded-2xl bg-blue-50 border border-blue-200 px-4 py-3 text-xs text-blue-900 font-semibold">
        {{ lastLaunchHint }}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="express-platform-cards">
        <article
          v-for="spec in EXPRESS_PLATFORMS"
          :key="spec.id"
          :data-testid="`express-card-${spec.id}`"
          class="studio-card overflow-hidden flex flex-col justify-between"
        >
          <div class="p-4 sm:p-5 space-y-3">
            <!-- Card Header -->
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <div
                  class="w-10 h-10 rounded-2xl bg-gradient-to-br text-white flex items-center justify-center text-lg shadow-sm shrink-0"
                  :class="spec.accentClass"
                >
                  {{ spec.icon }}
                </div>
                <div>
                  <h3 class="font-extrabold text-base text-slate-900 leading-tight">{{ spec.name }}</h3>
                  <span class="text-[11px] font-bold text-slate-500">{{ spec.badge }}</span>
                </div>
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  v-if="customCopies[spec.id] !== undefined"
                  type="button"
                  class="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600"
                  title="恢复自动模板"
                  @click="resetPlatformCopy(spec.id)"
                >
                  <RotateCcw class="w-3.5 h-3.5" />
                </button>
                <a
                  :href="spec.webFallbackUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="px-2.5 py-1 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#EAE6DF] text-[11px] font-bold text-slate-600"
                >
                  网页兜底
                </a>
              </div>
            </div>

            <!-- Editable Platform High-Conversion Copy -->
            <textarea
              :value="getPlatformCopy(spec)"
              rows="5"
              class="w-full rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] focus:bg-white p-3 text-xs leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              @input="updatePlatformCopy(spec.id, ($event.target as HTMLTextAreaElement).value)"
            />
          </div>

          <!-- Strictly 2 Giant Thumb-Friendly Foolproof Buttons -->
          <div class="px-4 sm:px-5 pb-4 sm:pb-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              :data-testid="`express-step1-${spec.id}`"
              class="w-full py-3.5 px-4 rounded-2xl font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.98]"
              :class="
                step1DoneMap[spec.id]
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/25'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/25'
              "
              @click="handleStep1Prepare(spec)"
            >
              <CheckCircle2 v-if="step1DoneMap[spec.id]" class="w-4 h-4 shrink-0" />
              <Copy v-else class="w-4 h-4 shrink-0" />
              {{ step1DoneMap[spec.id] ? '✅ 已复制文案并存图' : '第 1 步：复制全部文案 + 存图' }}
            </button>

            <button
              type="button"
              :data-testid="`express-step2-${spec.id}`"
              class="w-full py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.98]"
              @click="handleStep2LaunchApp(spec)"
            >
              <ExternalLink class="w-4 h-4 shrink-0 text-amber-300" />
              第 2 步：跳转 {{ spec.name }} 发帖
            </button>
          </div>
        </article>
      </div>
    </section>

    <!-- Long-Press Image Save Modal for Mobile -->
    <div
      v-if="showLongPressModal"
      data-testid="long-press-image-modal"
      class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 backdrop-blur-xs"
      @click.self="showLongPressModal = false"
    >
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-sm shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 py-3.5 border-b border-[#EAE6DF] bg-[#FAF9F6]">
          <div class="font-extrabold text-sm text-slate-900 truncate min-w-0 flex-1">📱 长按高清图保存到相册</div>
          <button
            type="button"
            data-testid="close-long-press-modal-btn"
            class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
            aria-label="关闭配图保存弹窗"
            @click="showLongPressModal = false"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 text-center">
          <img :src="cardDataUrl" alt="推广配图原图" class="rounded-2xl max-h-[55dvh] max-w-full mx-auto shadow-md object-contain" />
        </div>
        <div class="panlema-modal-footer px-4 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] grid grid-cols-2 gap-2">
          <button
            type="button"
            class="min-h-[42px] py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
            @click="downloadCardImage('panlema-promo')"
          >
            直接下载 PNG
          </button>
          <button
            type="button"
            class="min-h-[42px] py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-800 font-bold text-xs"
            @click="showLongPressModal = false"
          >
            存好了，关闭
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
