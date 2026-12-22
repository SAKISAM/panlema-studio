<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type {
  DriveType,
  NavPageKey,
  PromoTemplate,
  PushDraftPayload,
  PushMaterial,
  PushRecord,
  ShareRecord,
} from '@shared/types';
import {
  CONTENT_PLATFORM_GROUPS,
  CONTENT_PLATFORMS,
  EDITOR_TYPE_LABELS,
  POPULAR_CONTENT_PLATFORM_IDS,
  type ContentPlatformGroupId,
  type ContentPlatformSpec,
} from '@shared/syncPlatforms';
import { api } from '@/api/client';
import { pushApi } from '@/api/pushClient';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Copy,
  Download,
  ExternalLink,
  Link2,
  BookmarkCheck,
  Sparkles,
  CheckCircle2,
  History,
  Combine,
  X,
  Puzzle,
  Image as ImageIcon,
  Search,
} from 'lucide-vue-next';

const props = defineProps<{
  incomingDraft?: PushDraftPayload | null;
}>();

const emit = defineEmits<{
  (e: 'consumedDraft'): void;
  (e: 'navigate', page: NavPageKey): void;
}>();

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();
const isAndroidApp = computed(() => isAndroidNative());

// Composer fields
const title = ref('');
const content = ref('');
const shareUrl = ref('');
const passcode = ref('');
const driveType = ref<DriveType>('quark');
const selectedPlatformIds = ref<string[]>([...POPULAR_CONTENT_PLATFORM_IDS]);
const sentPlatformSet = ref<Record<string, boolean>>({});

// Platform filter & search
const activeGroupFilter = ref<'all' | ContentPlatformGroupId>('all');
const platformSearch = ref('');

// Station data
const shares = ref<ShareRecord[]>([]);
const materials = ref<PushMaterial[]>([]);
const records = ref<PushRecord[]>([]);
const imageTemplates = ref<PromoTemplate[]>([]);
const importModalTab = ref<'shares' | 'materials' | null>(null);
const showHistory = ref(false);

const groupedPlatforms = computed(() => {
  const q = platformSearch.value.trim().toLowerCase();
  return CONTENT_PLATFORM_GROUPS.filter(
    (g) => activeGroupFilter.value === 'all' || g.id === activeGroupFilter.value
  )
    .map((group) => {
      const items = CONTENT_PLATFORMS.filter((p) => {
        if (p.group !== group.id) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.shortName.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          group.name.toLowerCase().includes(q) ||
          EDITOR_TYPE_LABELS[p.editorType].toLowerCase().includes(q)
        );
      });
      return { group, items };
    })
    .filter((section) => section.items.length > 0);
});

const totalVisibleCount = computed(() =>
  groupedPlatforms.value.reduce((acc, s) => acc + s.items.length, 0)
);

const fullCopyText = computed(() => {
  const parts: string[] = [];
  if (title.value.trim()) parts.push(title.value.trim());
  if (content.value.trim()) {
    parts.push(content.value.trim());
  } else if (shareUrl.value.trim()) {
    parts.push(
      `🔥【纯净无广告】${title.value.trim() || '精选资源分享'}\n🔗 网盘直达：${shareUrl.value.trim()}${
        passcode.value.trim() ? `\n🔑 提取码：${passcode.value.trim()}` : ''
      }\n💡 建议先转存到自己网盘，防失效～`
    );
  }
  return parts.join('\n\n');
});

watch(
  () => props.incomingDraft,
  (draft) => {
    if (!draft) return;
    title.value = draft.title || title.value;
    content.value = draft.content || content.value;
    shareUrl.value = draft.shareUrl || '';
    passcode.value = draft.passcode || '';
    driveType.value = draft.driveType || 'quark';
    sentPlatformSet.value = {};
    toast.success(`已自动装填「${draft.title || '新分享资源'}」，点下方按钮即可复制或用插件一键同步到 22 个主流平台！`);
    emit('consumedDraft');
  },
  { immediate: true }
);

async function loadAll() {
  try {
    const [, shRes, matRes, recRes, setRes] = await Promise.all([
      refreshWorkspaceMode(),
      api.getShares(),
      pushApi.getMaterials(),
      pushApi.getRecords(),
      api.getSettings(),
    ]);
    shares.value = hideDemoData.value
      ? shRes.shares.filter((s) => !s.isSandbox)
      : shRes.shares;
    materials.value = matRes.materials;
    records.value = recRes.records.slice(0, 20);
    imageTemplates.value = (setRes.settings.promoTemplates || []).filter(
      (t) => t.type === 'image' && t.imageAssetId
    );
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function copyToClipboard(text: string, label: string) {
  if (!text.trim()) {
    toast.error('请先填写标题/正文，或点上方「导入转链」');
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`✅ 已复制「${label}」，切到目标平台按 Ctrl+V / Cmd+V 即可直接粘贴发布！`);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast.success(`✅ 已复制「${label}」！`);
    return true;
  }
}

function importFromShare(sh: ShareRecord) {
  title.value = sh.title;
  shareUrl.value = sh.shareUrl;
  passcode.value = sh.passcode || '';
  driveType.value = sh.driveType;
  const driveName = DRIVE_MAP[sh.driveType]?.name || '网盘';
  content.value = `🔥【纯净无广告】${sh.title}\n\n✅ 已自动清理广告二维码并规范命名\n🔗 ${driveName}直达：${sh.shareUrl}${
    sh.passcode ? `\n🔑 提取码：${sh.passcode}` : ''
  }\n\n💡 建议先转存到自己网盘长期备份，防止和谐失效～`;
  importModalTab.value = null;
  sentPlatformSet.value = {};
  toast.success(`已导入「${sh.title}」`);
}

function importFromMaterial(m: PushMaterial) {
  title.value = m.title;
  shareUrl.value = m.shareUrl;
  passcode.value = m.passcode || '';
  driveType.value = m.driveType;
  content.value = `✅【已测活绿灯有效】${m.title}\n\n🔗 网盘直达：${m.shareUrl}${
    m.passcode ? `\n🔑 提取码：${m.passcode}` : ''
  }\n💡 建议先转存再观看，防和谐防失效～`;
  importModalTab.value = null;
  sentPlatformSet.value = {};
  toast.success(`已导入素材「${m.title}」`);
}

function fillQuickDemo() {
  title.value = '【4K蓝光纯净版】沙丘2 + 星际穿越 IMAX 重制合集（无广告）';
  shareUrl.value = 'https://pan.quark.cn/s/studio4k88a1';
  passcode.value = '8866';
  content.value =
    '🔥【纯净无广告】沙丘2 + 星际穿越 4K IMAX 重制合集\n\n✅ 已自动清理全部推广二维码与多余网址\n👉 夸克直达：https://pan.quark.cn/s/studio4k88a1\n🔑 提取码：8866\n\n💡 建议先转存到自己网盘再观看，防止和谐失效～';
  toast.info('已填入演示图文，点下方按钮立刻复制或一键同步到 22 个主流内容平台！');
}

function togglePlatform(id: string) {
  if (selectedPlatformIds.value.includes(id)) {
    selectedPlatformIds.value = selectedPlatformIds.value.filter((x) => x !== id);
  } else {
    selectedPlatformIds.value = [...selectedPlatformIds.value, id];
  }
}

function selectPopularPlatforms() {
  selectedPlatformIds.value = [...POPULAR_CONTENT_PLATFORM_IDS];
  toast.info(`已勾选 ${POPULAR_CONTENT_PLATFORM_IDS.length} 个高频常用平台`);
}

function selectAllPlatforms() {
  selectedPlatformIds.value = CONTENT_PLATFORMS.map((p) => p.id);
  toast.info(`已全选全部 ${CONTENT_PLATFORMS.length} 个主流内容平台`);
}

function clearSelectedPlatforms() {
  selectedPlatformIds.value = [];
}

function toggleGroupSelection(groupId: ContentPlatformGroupId) {
  const groupIds = CONTENT_PLATFORMS.filter((p) => p.group === groupId).map((p) => p.id);
  const allChecked = groupIds.every((id) => selectedPlatformIds.value.includes(id));
  if (allChecked) {
    selectedPlatformIds.value = selectedPlatformIds.value.filter((id) => !groupIds.includes(id));
  } else {
    selectedPlatformIds.value = Array.from(new Set([...selectedPlatformIds.value, ...groupIds]));
  }
}

function isGroupAllSelected(groupId: ContentPlatformGroupId): boolean {
  const groupIds = CONTENT_PLATFORMS.filter((p) => p.group === groupId).map((p) => p.id);
  return groupIds.length > 0 && groupIds.every((id) => selectedPlatformIds.value.includes(id));
}

async function handleCopyAndOpenPlatform(p: ContentPlatformSpec) {
  const ok = await copyToClipboard(fullCopyText.value, `${p.name}发帖图文`);
  if (!ok) return;
  sentPlatformSet.value[p.id] = true;
  try {
    const res = await pushApi.quickLogPost({
      title: title.value.trim() || '网盘精选资源分享',
      content: content.value.trim() || fullCopyText.value,
      shareUrl: shareUrl.value.trim(),
      passcode: passcode.value.trim(),
      platform: p.apiPlatform,
      platformName: p.name,
      editorUrl: p.editorUrl,
    });
    records.value = [res.record, ...records.value];
  } catch {
    // non-fatal
  }
  window.open(p.editorUrl, '_blank', 'noopener,noreferrer');
}

async function handleBatchSyncGuide() {
  if (selectedPlatformIds.value.length === 0) {
    toast.error('请先勾选至少 1 个目标平台');
    return;
  }
  const ok = await copyToClipboard(fullCopyText.value, '全部发帖图文');
  if (!ok) return;
  const matched = CONTENT_PLATFORMS.filter((p) => selectedPlatformIds.value.includes(p.id));
  const previewNames = matched
    .slice(0, 6)
    .map((p) => p.shortName)
    .join(' / ');
  const suffix = matched.length > 6 ? ` 等 ${matched.length} 个平台` : '';
  toast.success(
    `已复制全部图文！打开浏览器右上角「盘了嘛助手」侧边栏 →「22平台同步」，即可一键打开并带入内容到 ${previewNames}${suffix}！`
  );
}

watch(hideDemoData, () => {
  void loadAll();
});

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <div class="space-y-6 max-w-7xl mx-auto" data-testid="push-posts-view">
    <div
      v-if="isAndroidApp"
      data-testid="android-desktop-companion-notice"
      class="rounded-2xl bg-[#EEF4FF] border border-[#BFDBFE] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div class="text-xs sm:text-sm text-[#1F2437] leading-relaxed">
        <strong class="text-[#1254CC]">💻 电脑端配套功能说明：</strong>
        浏览器插件一键多平台同步属于电脑桌面端（Chrome / Edge）配套能力；在安卓手机上，建议直接使用「极速发文」一键存高清海报到相册并拉起系统分享到微信/小红书/抖音/QQ！
      </div>
      <button
        type="button"
        class="px-4 py-2.5 min-h-[44px] rounded-xl bg-[#1769F5] text-white text-xs font-extrabold shrink-0"
        @click="emit('navigate', 'push_mobile_express')"
      >
        切到手机极速发文 →
      </button>
    </div>

    <PageGuideBanner
      page-key="push_posts"
      purpose="电脑端零配置一键发帖台：不用填任何接口密钥或复杂参数！写好或导入刚转链出的资源，点一下复制图文或打开「盘了嘛助手」浏览器插件，一键同步到 22 个主流内容平台（覆盖 20+ 图文/社媒/知识/技术平台）！"
      :steps="['点「导入转链 / 素材库」自动带入标题、新网盘链接和配图', '按 4 大分类自由勾选要发布的 22 个主流内容平台', '点「一键复制全部图文」或直接点任意平台卡片直达创作页（装插件后可自动带入标题正文）']"
    />

    <!-- Hero Banner: Browser Extension Zero-Config Publishing -->
    <section class="rounded-3xl bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] text-white p-5 sm:p-6 shadow-xl shadow-blue-600/20 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div class="space-y-1.5">
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold">
          <Puzzle class="w-3.5 h-3.5 text-amber-300" />
          电脑端推荐 · 盘了嘛助手 Chrome / Edge 插件（覆盖 20+ 主流内容平台）
        </div>
        <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight">💻 电脑端 · 22 个主流内容平台一键同步发帖</h1>
        <p class="text-xs sm:text-sm text-blue-100">
          零配置上手、安全 0 风控！写一次内容，直达 <strong>图文自媒体（7）/ 社媒种草（5）/ 知识社区（4）/ 技术博客（6）</strong> 全部 22 个主流平台。
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="goto-download-extension-btn"
          class="px-4 py-2.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-md"
          @click="emit('navigate', 'client_downloads')"
        >
          <Download class="w-4 h-4" />
          下载 / 安装盘了嘛助手插件
        </button>
        <button
          type="button"
          class="px-4 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-1.5"
          @click="emit('navigate', 'push_materials')"
        >
          <Combine class="w-4 h-4" />
          素材合集归并
        </button>
      </div>
    </section>

    <div class="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      <!-- Left: Simple Content Editor -->
      <section class="xl:col-span-5 studio-card p-5 space-y-4 xl:sticky xl:top-20">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-extrabold text-base text-slate-900">第 1 步 · 导入资源或编辑图文</h2>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold inline-flex items-center gap-1" @click="importModalTab = 'shares'">
              <Link2 class="w-3.5 h-3.5" /> 导入转链 ({{ shares.length }})
            </button>
            <button type="button" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold inline-flex items-center gap-1" @click="importModalTab = 'materials'">
              <BookmarkCheck class="w-3.5 h-3.5" /> 素材库 ({{ materials.length }})
            </button>
            <button type="button" data-testid="push-fill-demo-btn" class="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1" @click="fillQuickDemo">
              <Sparkles class="w-3.5 h-3.5" /> 填演示内容
            </button>
          </div>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">文章 / 笔记标题</label>
            <input
              v-model="title"
              data-testid="push-post-title-input"
              type="text"
              placeholder="例如：【4K蓝光纯净版】沙丘2 + 星际穿越合集无广告分享"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div class="sm:col-span-8">
              <label class="block text-xs font-bold text-slate-600 mb-1">专属网盘链接</label>
              <input
                v-model="shareUrl"
                data-testid="push-post-url-input"
                type="text"
                placeholder="https://pan.quark.cn/s/..."
                class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono"
              />
            </div>
            <div class="sm:col-span-4">
              <label class="block text-xs font-bold text-slate-600 mb-1">提取码（选填）</label>
              <input
                v-model="passcode"
                data-testid="push-post-passcode-input"
                type="text"
                placeholder="如 8866"
                class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">发帖正文（支持图文与 Markdown 平台通用）</label>
            <textarea
              v-model="content"
              data-testid="push-post-content-input"
              rows="7"
              placeholder="点击上方「导入转链」自动生成高转化成品文案，或直接粘贴你的推广内容..."
              class="w-full px-3.5 py-3 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <!-- Optional attached promo image preview -->
          <div v-if="imageTemplates.length > 0" class="rounded-2xl bg-amber-50/50 border border-amber-200 p-3 flex items-center gap-3">
            <img
              :src="imageTemplates[0].imageUrl || `/api/promo/assets/${imageTemplates[0].imageAssetId}`"
              :alt="imageTemplates[0].fileName"
              class="w-12 h-12 rounded-xl object-cover border border-amber-300 bg-white shrink-0"
            />
            <div class="text-xs min-w-0 flex-1">
              <div class="font-bold text-amber-900 flex items-center gap-1">
                <ImageIcon class="w-3.5 h-3.5" /> 已关联你的推广配图：{{ imageTemplates[0].fileName }}
              </div>
              <div class="text-[11px] text-amber-800/80">发帖时可直接拖拽/上传这张引流二维码或海报图。</div>
            </div>
          </div>

          <!-- Primary Copy & Extension Sync Buttons -->
          <div class="space-y-2 pt-1">
            <button
              type="button"
              data-testid="copy-all-post-btn"
              class="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
              @click="copyToClipboard(fullCopyText, '全部图文内容')"
            >
              <Copy class="w-4 h-4" />
              📋 复制全部图文直接粘贴
            </button>
            <button
              type="button"
              data-testid="plugin-sync-guide-btn"
              class="w-full py-2.5 px-4 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 font-extrabold text-xs flex items-center justify-center gap-1.5"
              @click="handleBatchSyncGuide"
            >
              <Puzzle class="w-4 h-4 text-amber-600" />
              🧩 用盘了嘛助手插件一键同步已选 {{ selectedPlatformIds.length }} 个平台
            </button>
          </div>
        </div>
      </section>

      <!-- Right: 22 Mainstream Content Platforms in 4 Groups -->
      <section class="xl:col-span-7 studio-card p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="font-extrabold text-base text-slate-900">
              第 2 步 · 一键直达 22 个主流内容平台（4 大分类）
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">
              已勾选 <strong class="text-blue-600">{{ selectedPlatformIds.length }}/{{ CONTENT_PLATFORMS.length }}</strong> 个平台 · 点任意卡片右侧「复制并去发」立刻直达发布页
            </p>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="select-popular-platforms-btn"
              class="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold"
              @click="selectPopularPlatforms"
            >
              ⭐ 全选常用 ({{ POPULAR_CONTENT_PLATFORM_IDS.length }})
            </button>
            <button
              type="button"
              data-testid="select-all-platforms-btn"
              class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              @click="selectAllPlatforms"
            >
              全选 22 个
            </button>
            <button
              type="button"
              class="px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-500 text-xs font-bold"
              @click="clearSelectedPlatforms"
            >
              清空
            </button>
          </div>
        </div>

        <!-- Group Filter Pills & Search -->
        <div class="space-y-2.5">
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="px-3 py-1.5 rounded-xl text-xs font-extrabold transition"
              :class="activeGroupFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600 hover:bg-slate-100'"
              @click="activeGroupFilter = 'all'"
            >
              全部 ({{ CONTENT_PLATFORMS.length }})
            </button>
            <button
              v-for="g in CONTENT_PLATFORM_GROUPS"
              :key="g.id"
              type="button"
              :data-testid="`platform-group-tab-${g.id}`"
              class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
              :class="activeGroupFilter === g.id ? 'bg-blue-600 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-700 hover:bg-blue-50'"
              @click="activeGroupFilter = g.id"
            >
              {{ g.icon }} {{ g.name }} ({{ CONTENT_PLATFORMS.filter((p) => p.group === g.id).length }})
            </button>
          </div>

          <div class="relative">
            <Search class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="platformSearch"
              data-testid="desktop-platform-search"
              type="search"
              placeholder="搜索平台名、分类或编辑器类型（如：公众号、小红书、掘金、CSDN、Markdown）..."
              class="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
        </div>

        <!-- 4 Grouped Platform Cards -->
        <div class="space-y-4" data-testid="desktop-platform-list">
          <div v-if="totalVisibleCount === 0" class="py-10 text-center text-xs text-slate-400">
            没有匹配的平台，清空搜索词即可查看全部 22 个主流内容平台
          </div>

          <div
            v-for="section in groupedPlatforms"
            :key="section.group.id"
            :data-testid="`desktop-platform-group-${section.group.id}`"
            class="rounded-2xl border border-[#EAE6DF] bg-[#FCFBF8] p-3.5 space-y-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-extrabold text-xs sm:text-sm text-slate-900">
                  {{ section.group.icon }} {{ section.group.name }}
                </span>
                <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold">
                  {{ section.items.length }} 个
                </span>
              </div>
              <button
                type="button"
                class="text-xs font-bold text-blue-600 hover:underline shrink-0"
                @click="toggleGroupSelection(section.group.id)"
              >
                {{ isGroupAllSelected(section.group.id) ? '取消本组' : '勾选本组' }}
              </button>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div
                v-for="p in section.items"
                :key="p.id"
                :data-testid="`platform-card-${p.id}`"
                class="rounded-xl border border-l-4 p-2.5 flex items-center justify-between gap-2 transition"
                :style="{ borderLeftColor: p.brandColor }"
                :class="selectedPlatformIds.includes(p.id) ? 'border-blue-400 bg-blue-50/40' : 'border-[#EAE6DF] bg-white'"
              >
                <label class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    :checked="selectedPlatformIds.includes(p.id)"
                    class="rounded text-blue-600 shrink-0"
                    @change="togglePlatform(p.id)"
                  />
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="font-extrabold text-xs text-slate-900 truncate">{{ p.icon }} {{ p.name }}</span>
                      <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold shrink-0">
                        {{ EDITOR_TYPE_LABELS[p.editorType] }}
                      </span>
                    </div>
                    <div class="text-[11px] text-slate-500 truncate mt-0.5">{{ p.tip }}</div>
                  </div>
                </label>

                <button
                  type="button"
                  :data-testid="`open-platform-${p.id}`"
                  class="px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0 transition"
                  :class="
                    sentPlatformSet[p.id]
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 hover:bg-blue-600 text-white'
                  "
                  @click="handleCopyAndOpenPlatform(p)"
                >
                  <CheckCircle2 v-if="sentPlatformSet[p.id]" class="w-3 h-3" />
                  <ExternalLink v-else class="w-3 h-3 text-amber-300" />
                  {{ sentPlatformSet[p.id] ? '已打开' : '复制去发' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- Collapsible History Records -->
    <section class="studio-card p-5 space-y-3">
      <button
        type="button"
        class="w-full flex items-center justify-between text-left"
        @click="showHistory = !showHistory"
      >
        <div class="font-extrabold text-sm text-slate-900 flex items-center gap-2">
          <History class="w-4 h-4 text-blue-600" />
          最近分发记录（{{ records.length }} 条）
        </div>
        <span class="text-xs font-bold text-blue-600">{{ showHistory ? '收起' : '展开查看' }}</span>
      </button>

      <div v-if="showHistory" class="divide-y divide-[#F0ECE4] max-h-72 overflow-y-auto pt-1">
        <div v-if="records.length === 0" class="py-6 text-center text-xs text-slate-400">暂无分发记录，点击上方任意平台「复制去发」自动留痕</div>
        <div v-for="rec in records" :key="rec.id" class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <CheckCircle2 class="w-4 h-4 text-emerald-500 shrink-0" />
            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold shrink-0">{{ rec.targetBoard || rec.accountName }}</span>
            <span class="font-bold text-slate-900 truncate">{{ rec.title }}</span>
          </div>
          <span class="text-[11px] text-slate-400 shrink-0">{{ formatTimeAgo(rec.createdAt) }}</span>
        </div>
      </div>
    </section>

    <!-- Quick Import Modal -->
    <div v-if="importModalTab" data-testid="push-quick-import-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="importModalTab = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="font-extrabold text-sm sm:text-base truncate min-w-0 flex-1">一键导入已转链好的资源</div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭快速导入弹窗"
            @click="importModalTab = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="px-4 sm:px-6 pt-3 pb-3 flex flex-wrap gap-2 border-b border-[#EAE6DF] shrink-0">
          <button type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="importModalTab === 'shares' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'" @click="importModalTab = 'shares'">最近转链分享 ({{ shares.length }})</button>
          <button type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="importModalTab === 'materials' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'" @click="importModalTab = 'materials'">已测活素材库 ({{ materials.length }})</button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5 space-y-2.5">
          <template v-if="importModalTab === 'shares'">
            <div v-if="shares.length === 0" class="py-8 text-center text-xs text-slate-400">暂无分享记录，请先在「一键转链」生成新链接</div>
            <div v-for="sh in shares" :key="sh.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex items-center justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="font-bold text-sm text-slate-900 truncate">{{ sh.title }}</div>
                <div class="text-xs text-slate-500 font-mono truncate">{{ DRIVE_MAP[sh.driveType]?.shortName }} · {{ sh.shareUrl }}</div>
              </div>
              <button type="button" class="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shrink-0" @click="importFromShare(sh)">导入发帖</button>
            </div>
          </template>
          <template v-else>
            <div v-for="m in materials" :key="m.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex items-center justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="font-bold text-sm text-slate-900 truncate">{{ m.title }}</div>
                <div class="text-xs text-slate-500 font-mono truncate">{{ m.category }} · {{ m.shareUrl }}</div>
              </div>
              <button type="button" class="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0" @click="importFromMaterial(m)">导入发帖</button>
            </div>
          </template>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="importModalTab = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
