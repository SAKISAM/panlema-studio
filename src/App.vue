<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { NavPageKey, PushDraftPayload } from '@shared/types';
import { api } from '@/api/client';
import {
  Zap,
  GraduationCap,
  Cloud,
  Upload,
  FolderInput,
  FileText,
  ArrowLeftRight,
  Eraser,
  Megaphone,
  Wand2,
  Share2,
  Link2,
  Activity,
  RefreshCw,
  Tv,
  Search,
  Library,
  Rss,
  Bot,
  ReceiptText,
  ScrollText,
  Bell,
  KeyRound,
  Settings2,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  BarChart3,
  Send,
  ListChecks,
  History,
  Images,
  BookMarked,
  Users,
  MessageSquare,
  Radio,
  SlidersHorizontal,
  Smartphone,
  Download,
  Rocket,
  LayoutGrid,
  Crown,
  Loader2,
} from 'lucide-vue-next';

import BrandMark from '@/components/BrandMark.vue';
import RightsModal from '@/components/RightsModal.vue';
import AppUpdateModal from '@/components/AppUpdateModal.vue';
import { App as CapacitorApp } from '@capacitor/app';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import { useAppUpdater } from '@/composables/useAppUpdater';

import TransferView from '@/views/TransferView.vue';
import GuideView from '@/views/GuideView.vue';
import DrivesView from '@/views/DrivesView.vue';
import UploadView from '@/views/UploadView.vue';
import TransferBatchView from '@/views/TransferBatchView.vue';
import TextConvertView from '@/views/TextConvertView.vue';
import CrossTransferView from '@/views/CrossTransferView.vue';
import AdRemoveView from '@/views/AdRemoveView.vue';
import AdAddView from '@/views/AdAddView.vue';
import BatchRenameView from '@/views/BatchRenameView.vue';
import CreateShareView from '@/views/CreateShareView.vue';
import SharesView from '@/views/SharesView.vue';
import MonitorView from '@/views/MonitorView.vue';
import SyncView from '@/views/SyncView.vue';
import SmartFollowView from '@/views/SmartFollowView.vue';
import SearchView from '@/views/SearchView.vue';
import ResourceLibraryView from '@/views/ResourceLibraryView.vue';
import SubscriptionView from '@/views/SubscriptionView.vue';
import SmartOrganizeView from '@/views/SmartOrganizeView.vue';
import TasksView from '@/views/TasksView.vue';
import LogsView from '@/views/LogsView.vue';
import NotificationsView from '@/views/NotificationsView.vue';
import ApiKeysView from '@/views/ApiKeysView.vue';
import SettingsView from '@/views/SettingsView.vue';
import PushDashboardView from '@/views/push/PushDashboardView.vue';
import PushPostsView from '@/views/push/PushPostsView.vue';
import PushTasksView from '@/views/push/PushTasksView.vue';
import PushRecordsView from '@/views/push/PushRecordsView.vue';
import PushResourcesView from '@/views/push/PushResourcesView.vue';
import PushMaterialsView from '@/views/push/PushMaterialsView.vue';
import PushAccountsView from '@/views/push/PushAccountsView.vue';
import PushQqGroupsView from '@/views/push/PushQqGroupsView.vue';
import PushBulkSendsView from '@/views/push/PushBulkSendsView.vue';
import PushSettingsView from '@/views/push/PushSettingsView.vue';
import PushMobileExpressView from '@/views/push/PushMobileExpressView.vue';
import ClientDownloadView from '@/views/ClientDownloadView.vue';
import OnboardingModal from '@/components/OnboardingModal.vue';
import PwaInstallPrompt from '@/components/PwaInstallPrompt.vue';
import ToastContainer from '@/components/ToastContainer.vue';
import { SAMPLE_MESSY_TEXT } from '@/constants/drives';

interface NavItem {
  key: NavPageKey;
  label: string;
  shortLabel: string;
  icon: any;
  badge?: () => number;
  isVip?: boolean;
}

interface NavGroup {
  id: string;
  title: string;
  items: NavItem[];
}

const activePage = ref<NavPageKey>('transfer');
const sidebarCollapsed = ref(false);
const collapsedGroups = ref<Record<string, boolean>>({});
const mobileDrawerOpen = ref(false);
const drawerTouchStartX = ref(0);
const drawerTouchStartY = ref(0);
const drawerTranslateX = ref(0);
const drawerSwiping = ref(false);
const incomingTransferText = ref('');
const incomingTextConvert = ref('');
const incomingPushDraft = ref<PushDraftPayload | null>(null);
const incomingMobileExpressDraft = ref<PushDraftPayload | null>(null);
const incomingQqDraft = ref<PushDraftPayload | null>(null);
const pendingDriveOpenTarget = ref<{ accountId: string; dirPath: string; nonce: number } | null>(null);
const showOnboarding = ref(false);
const showPwaInstall = ref(false);
const unreadNotifications = ref(0);
const {
  isVip,
  showVipModal,
  vipModalFeature,
  refreshLicense,
  openVipModal,
  closeVipModal,
} = useLicense();
const {
  hasRealAccounts,
  realAccounts,
  hideDemoData,
  sandboxAccounts,
  refreshWorkspaceMode,
  toggleShowDemoSandbox,
} = useWorkspaceMode();
const {
  currentVersion,
  checkingUpdate,
  showUpdateModal,
  updateInfo,
  otaState,
  hasAvailableUpdate,
  checkForUpdatesSilent,
  checkForUpdatesManual,
  closeUpdateModal,
  skipCurrentUpdate,
  openCurrentUpdateDownload,
  applyCurrentOtaUpdate,
  relaunchForOtaUpdate,
} = useAppUpdater();

const isAndroidApp = computed(() => isAndroidNative());
const activeAccountSummary = computed(() => {
  if (realAccounts.value.length > 0) {
    return `${realAccounts.value.length} 个网盘在线`;
  }
  return '体验模式';
});

const ONBOARDING_KEY = 'panlema_studio_onboarding_seen_v1';

const navGroups: NavGroup[] = [
  {
    id: 'workspace',
    title: '1. 工作台与新人指引',
    items: [
      { key: 'transfer', label: '⚡ 一键转链', shortLabel: '一键转链', icon: Zap },
      { key: 'guide', label: '🎓 新人指引中心', shortLabel: '新人指引', icon: GraduationCap },
      { key: 'client_downloads', label: '📦 桌面端 / 插件 / 手机', shortLabel: '三端下载', icon: Download },
    ],
  },
  {
    id: 'files',
    title: '2. 多网盘与文件管理',
    items: [
      { key: 'drives', label: '☁️ 我的网盘与文件', shortLabel: '我的网盘', icon: Cloud },
      { key: 'upload', label: '📤 本地上传与记录', shortLabel: '本地上传', icon: Upload },
    ],
  },
  {
    id: 'transfer_ops',
    title: '3. 转存与跨网盘搬运',
    items: [
      { key: 'transfer_batch', label: '📥 批量转存与路径', shortLabel: '批量转存', icon: FolderInput },
      { key: 'text_convert', label: '📝 文本原位转链', shortLabel: '文本转链', icon: FileText, isVip: true },
      { key: 'cross_transfer', label: '🔄 跨网盘搬运', shortLabel: '跨盘搬运', icon: ArrowLeftRight, isVip: true },
    ],
  },
  {
    id: 'clean_rename',
    title: '4. 广告清理 · 植入 · 改名',
    items: [
      { key: 'ad_remove', label: '🧹 广告清理', shortLabel: '广告清理', icon: Eraser },
      { key: 'ad_add', label: '📢 广告植入', shortLabel: '广告植入', icon: Megaphone, isVip: true },
      { key: 'batch_rename', label: '✏️ 批量重命名', shortLabel: '批量改名', icon: Wand2, isVip: true },
    ],
  },
  {
    id: 'shares_monitor',
    title: '5. 分享 · 测活 · 监控',
    items: [
      { key: 'create_share', label: '🎁 批量创建分享', shortLabel: '批量分享', icon: Share2 },
      { key: 'shares', label: '🔗 分享与链接测活', shortLabel: '链接测活', icon: Link2 },
      { key: 'monitor', label: '📊 分享数据监控', shortLabel: '数据监控', icon: Activity, isVip: true },
    ],
  },
  {
    id: 'sync_follow',
    title: '6. 自动同步与智能追更',
    items: [
      { key: 'sync', label: '🔁 自动同步', shortLabel: '自动同步', icon: RefreshCw, isVip: true },
      { key: 'smart_follow', label: '📺 智能追更', shortLabel: '智能追更', icon: Tv, isVip: true },
    ],
  },
  {
    id: 'discover',
    title: '7. 盘搜 · 资源库 · 订阅',
    items: [
      { key: 'search', label: '🔍 全网盘搜', shortLabel: '全网盘搜', icon: Search },
      { key: 'library', label: '🗂️ 资源库管理', shortLabel: '资源库', icon: Library },
      { key: 'subscriptions', label: '📡 订阅与口令导入', shortLabel: '订阅导入', icon: Rss },
    ],
  },
  {
    id: 'ai_scrape',
    title: '8. AI 智能整理与刮削',
    items: [
      { key: 'smart_organize', label: '🤖 AI 智能整理', shortLabel: 'AI 整理', icon: Bot, isVip: true },
    ],
  },
  {
    id: 'ops_api',
    title: '9. 任务 · 日志 · 开放 API',
    items: [
      { key: 'tasks', label: '🧾 任务中心', shortLabel: '任务中心', icon: ReceiptText },
      { key: 'logs', label: '📜 系统日志', shortLabel: '系统日志', icon: ScrollText },
      {
        key: 'notifications',
        label: '🔔 消息通知',
        shortLabel: '通知',
        icon: Bell,
        badge: () => unreadNotifications.value,
      },
      { key: 'api_keys', label: '🔑 开放 API Key', shortLabel: 'API Key', icon: KeyRound, isVip: true },
    ],
  },
  {
    id: 'push_group',
    title: '10. 多平台分发（极简 4 入口）',
    items: [
      { key: 'push_posts', label: '💻 电脑插件一键发帖', shortLabel: '电脑插件发', icon: Send },
      { key: 'push_mobile_express', label: '📱 手机 2 步极速发', shortLabel: '手机极速发', icon: Smartphone },
      { key: 'push_qq_groups', label: '💬 QQ 群极速群发', shortLabel: 'QQ群群发', icon: MessageSquare },
      { key: 'push_materials', label: '📚 素材库与合集归并', shortLabel: '素材合集', icon: BookMarked, isVip: true },
    ],
  },
  {
    id: 'settings_group',
    title: '11. 专业设置中心',
    items: [
      { key: 'settings', label: '⚙️ 12 项完整设置', shortLabel: '设置中心', icon: Settings2 },
    ],
  },
];

const validPages = new Set<NavPageKey>(navGroups.flatMap((g) => g.items.map((i) => i.key)));

const PAGE_TO_ROUTE: Partial<Record<NavPageKey, string>> = {
  push_mobile_express: 'push/mobile-express',
  push_posts: 'push/posts',
  push_materials: 'push/materials',
  push_qq_groups: 'push/qq-groups',
  client_downloads: 'downloads/client',
};

const ROUTE_TO_PAGE: Record<string, NavPageKey> = {
  'push/mobile-express': 'push_mobile_express',
  'push/posts': 'push_posts',
  'push/materials': 'push_materials',
  'push/qq-groups': 'push_qq_groups',
  'push/bulk-sends': 'push_qq_groups',
  'push/dashboard': 'push_posts',
  'push/tasks': 'push_posts',
  'push/records': 'push_posts',
  'push/resources': 'push_materials',
  'push/accounts': 'push_posts',
  'push/settings': 'settings',
  'downloads/client': 'client_downloads',
};

const mobileBottomItems: Array<{ key: NavPageKey; label: string; icon: any; testId: string }> = [
  { key: 'drives', label: '总览', icon: Cloud, testId: 'mobile-tab-overview' },
  { key: 'transfer', label: '一键转链', icon: Zap, testId: 'mobile-tab-transfer' },
  { key: 'search', label: '搜盘', icon: Search, testId: 'mobile-tab-search' },
  { key: 'push_mobile_express', label: '极速发文', icon: Rocket, testId: 'mobile-tab-express' },
];

const activePageTitle = computed(() => {
  for (const g of navGroups) {
    const hit = g.items.find((i) => i.key === activePage.value);
    if (hit) return hit.label;
  }
  return '盘了嘛工作台';
});

function openMobileDrawer() {
  drawerTranslateX.value = 0;
  drawerSwiping.value = false;
  mobileDrawerOpen.value = true;
}

function closeMobileDrawer() {
  drawerTranslateX.value = 0;
  drawerSwiping.value = false;
  mobileDrawerOpen.value = false;
}

function onDrawerTouchStart(e: TouchEvent) {
  if (e.touches.length !== 1) return;
  drawerTouchStartX.value = e.touches[0].clientX;
  drawerTouchStartY.value = e.touches[0].clientY;
  drawerTranslateX.value = 0;
  drawerSwiping.value = false;
}

function onDrawerTouchMove(e: TouchEvent) {
  if (e.touches.length !== 1) return;
  const dx = e.touches[0].clientX - drawerTouchStartX.value;
  const dy = e.touches[0].clientY - drawerTouchStartY.value;
  if (!drawerSwiping.value) {
    if (dx < -8 && Math.abs(dx) > Math.abs(dy)) {
      drawerSwiping.value = true;
    } else {
      return;
    }
  }
  if (dx < 0) {
    drawerTranslateX.value = Math.max(-300, dx);
  } else {
    drawerTranslateX.value = 0;
  }
}

function onDrawerTouchEnd() {
  if (drawerSwiping.value && drawerTranslateX.value <= -50) {
    closeMobileDrawer();
    return;
  }
  drawerTranslateX.value = 0;
  drawerSwiping.value = false;
}

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && mobileDrawerOpen.value) {
    closeMobileDrawer();
  }
}

function navigate(page: NavPageKey) {
  activePage.value = page;
  closeMobileDrawer();
  try {
    const routeSlug = PAGE_TO_ROUTE[page] || page;
    if (window.location.hash !== `#/${routeSlug}`) {
      window.history.replaceState(null, '', `#/${routeSlug}`);
    }
  } catch {
    // ignore
  }
}

function toggleGroup(id: string) {
  collapsedGroups.value[id] = !collapsedGroups.value[id];
}

function closeOnboarding() {
  showOnboarding.value = false;
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch {
    // ignore
  }
}

function handleTryDemoFromOnboarding() {
  closeOnboarding();
  incomingTransferText.value = SAMPLE_MESSY_TEXT;
  navigate('transfer');
}

function handleSendToTransfer(text: string) {
  incomingTransferText.value = text;
  navigate('transfer');
}

function handleSendToTextConvert(text: string) {
  incomingTextConvert.value = text;
  navigate('text_convert');
}

function handleSendToPush(draft: PushDraftPayload) {
  incomingPushDraft.value = draft;
  navigate('push_posts');
}

function handleSendToMobileExpress(draft: PushDraftPayload) {
  incomingMobileExpressDraft.value = draft;
  navigate('push_mobile_express');
}

function handleSendToQqGroups(draft: PushDraftPayload) {
  incomingQqDraft.value = draft;
  navigate('push_qq_groups');
}

function handleOpenDriveDir(payload: { accountId: string; dirPath: string }) {
  pendingDriveOpenTarget.value = {
    accountId: payload.accountId,
    dirPath: payload.dirPath || '/',
    nonce: Date.now(),
  };
  navigate('drives');
}

function syncRouteFromUrl() {
  try {
    const hashRaw = window.location.hash.replace(/^#\/?/, '').trim();
    const pathRaw = window.location.pathname.replace(/^\//, '').trim();
    const resolve = (raw: string): NavPageKey | null => {
      if (!raw) return null;
      if (ROUTE_TO_PAGE[raw]) return ROUTE_TO_PAGE[raw];
      if (validPages.has(raw as NavPageKey)) return raw as NavPageKey;
      return null;
    };
    const matched = resolve(hashRaw) || resolve(pathRaw);
    if (matched) {
      activePage.value = matched;
    }
  } catch {
    // ignore
  }
}

async function refreshUnreadBadge() {
  try {
    const res = await api.getNotifications();
    unreadNotifications.value = res.unreadCount;
  } catch {
    // ignore
  }
}

watch(activePage, () => {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }
});

watch(mobileDrawerOpen, (open) => {
  if (typeof document !== 'undefined') {
    document.body.style.overflow = open ? 'hidden' : '';
  }
});

watch(showUpdateModal, (open) => {
  if (open && mobileDrawerOpen.value) {
    closeMobileDrawer();
  }
});

watch(showVipModal, (open) => {
  if (open && mobileDrawerOpen.value) {
    closeMobileDrawer();
  }
});

let backButtonHandle: { remove: () => Promise<void> } | null = null;

onMounted(async () => {
  syncRouteFromUrl();
  window.addEventListener('hashchange', syncRouteFromUrl);
  window.addEventListener('keydown', handleGlobalKeydown);
  void refreshUnreadBadge();
  void checkForUpdatesSilent();
  await Promise.all([refreshWorkspaceMode(), refreshLicense()]);
  if (isAndroidNative()) {
    try {
      backButtonHandle = await CapacitorApp.addListener('backButton', ({ canGoBack }) => {
        if (mobileDrawerOpen.value) {
          mobileDrawerOpen.value = false;
          return;
        }
        if (showUpdateModal.value && !updateInfo.value?.forceUpdate) {
          closeUpdateModal();
          return;
        }
        if (showVipModal.value) {
          closeVipModal();
          return;
        }
        if (activePage.value !== 'transfer') {
          navigate('transfer');
          return;
        }
        if (canGoBack) {
          window.history.back();
        } else {
          void CapacitorApp.exitApp();
        }
      });
    } catch {
      // Non-fatal in browser preview
    }
  }
  // Only show onboarding demo modal on fresh instances with no real drive account bound yet
  if (!hasRealAccounts.value) {
    try {
      if (!localStorage.getItem(ONBOARDING_KEY)) {
        showOnboarding.value = true;
      }
    } catch {
      showOnboarding.value = true;
    }
  }
});

onUnmounted(() => {
  window.removeEventListener('hashchange', syncRouteFromUrl);
  window.removeEventListener('keydown', handleGlobalKeydown);
  if (typeof document !== 'undefined') {
    document.body.style.overflow = '';
  }
  if (backButtonHandle) {
    void backButtonHandle.remove().catch(() => {});
  }
});
</script>

<template>
  <div class="min-h-screen flex flex-col lg:flex-row bg-[#F6F2E8] text-[#1F2437]">
    <!-- Desktop Collapsible Grouped Sidebar -->
    <aside
      class="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#E2DAC9] transition-all duration-200 z-30"
      :class="sidebarCollapsed ? 'lg:w-20' : 'lg:w-68'"
      aria-label="完整功能主导航"
    >
      <!-- Sidebar Header -->
      <div class="px-3.5 py-4 border-b border-[#EFE9DC] flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0 cursor-pointer" @click="navigate('transfer')">
          <BrandMark size="md" badge />
          <div v-if="!sidebarCollapsed" class="min-w-0">
            <div class="font-extrabold text-base tracking-tight text-[#1F2437] leading-none truncate">盘了嘛工作台</div>
            <div class="text-[11px] text-slate-500 mt-1 font-semibold truncate">Panlema Studio · 全 11 板块</div>
          </div>
        </div>
        <button
          type="button"
          data-testid="toggle-sidebar-btn"
          class="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-[#FAF9F6] shrink-0"
          :title="sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'"
          @click="sidebarCollapsed = !sidebarCollapsed"
        >
          <PanelLeftOpen v-if="sidebarCollapsed" class="w-4 h-4" />
          <PanelLeftClose v-else class="w-4 h-4" />
        </button>
      </div>

      <!-- 10 Grouped Sections Scrollable Nav -->
      <nav class="flex-1 overflow-y-auto px-2.5 py-3 space-y-3">
        <div v-for="group in navGroups" :key="group.id" class="space-y-1">
          <button
            v-if="!sidebarCollapsed"
            type="button"
            class="w-full px-2.5 py-1 flex items-center justify-between text-[11px] font-extrabold text-slate-400 hover:text-slate-600 tracking-wide"
            @click="toggleGroup(group.id)"
          >
            <span class="truncate">{{ group.title }}</span>
            <ChevronRight v-if="collapsedGroups[group.id]" class="w-3.5 h-3.5 shrink-0" />
            <ChevronDown v-else class="w-3.5 h-3.5 shrink-0" />
          </button>

          <div v-show="sidebarCollapsed || !collapsedGroups[group.id]" class="space-y-0.5">
            <button
              v-for="item in group.items"
              :key="item.key"
              type="button"
              :data-testid="`nav-${item.key}`"
              :title="item.label"
              class="w-full rounded-xl transition flex items-center gap-2.5"
              :class="[
                sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'px-3 py-2 text-left',
                activePage === item.key
                  ? 'bg-[#1769F5] text-white shadow-sm shadow-[#1769F5]/25 font-bold'
                  : 'text-slate-700 hover:bg-[#F6F2E8]/70 font-semibold',
              ]"
              @click="navigate(item.key)"
            >
              <component
                :is="item.icon"
                class="w-4 h-4 shrink-0"
                :class="activePage === item.key ? 'text-amber-300' : 'text-slate-400'"
              />
              <span v-if="!sidebarCollapsed" class="text-xs truncate flex-1">{{ item.label }}</span>
              <span
                v-if="!sidebarCollapsed && item.isVip"
                class="px-1.5 py-0.5 rounded-md text-[9px] font-black tracking-wide shrink-0"
                :class="
                  activePage === item.key
                    ? 'bg-amber-300/25 text-amber-200 border border-amber-300/40'
                    : isVip
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-gradient-to-r from-amber-100 to-yellow-100 text-amber-800 border border-amber-300/80'
                "
              >
                VIP
              </span>
              <span
                v-if="!sidebarCollapsed && item.badge && item.badge() > 0"
                class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold"
                :class="activePage === item.key ? 'bg-white text-blue-700' : 'bg-rose-500 text-white'"
              >
                {{ item.badge() }}
              </span>
            </button>
          </div>
        </div>
      </nav>

      <!-- Sidebar Footer Version & Check Update -->
      <div
        data-testid="sidebar-version-footer"
        class="border-t border-[#EFE9DC] px-3 py-2.5 bg-[#FCFBF7]"
      >
        <div v-if="!sidebarCollapsed" class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              data-testid="sidebar-app-version"
              class="px-2 py-0.5 rounded-lg bg-[#EEF4FF] border border-[#BFDBFE] text-[#1254CC] text-[11px] font-extrabold font-mono"
            >
              v{{ currentVersion }}
            </span>
            <span
              v-if="hasAvailableUpdate"
              class="w-2 h-2 rounded-full bg-rose-500 shrink-0"
              title="发现新版本"
            />
          </div>
          <button
            type="button"
            data-testid="sidebar-check-update-btn"
            :disabled="checkingUpdate"
            class="px-2.5 py-1 rounded-lg bg-white hover:bg-[#EEF4FF] border border-[#DFDBD2] hover:border-[#BFDBFE] text-slate-700 hover:text-[#1254CC] disabled:opacity-60 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
            @click="checkForUpdatesManual"
          >
            <Loader2 v-if="checkingUpdate" class="w-3 h-3 animate-spin" />
            <RefreshCw v-else class="w-3 h-3" />
            <span>{{ checkingUpdate ? '检查中...' : '检查更新' }}</span>
          </button>
        </div>
        <div v-else class="flex flex-col items-center gap-1.5">
          <span class="text-[10px] font-mono font-extrabold text-slate-500">v{{ currentVersion }}</span>
          <button
            type="button"
            data-testid="sidebar-check-update-btn"
            :disabled="checkingUpdate"
            class="relative p-1.5 rounded-lg bg-white hover:bg-[#EEF4FF] border border-[#DFDBD2] text-slate-600 hover:text-[#1254CC] disabled:opacity-60 transition cursor-pointer"
            :title="`检查更新（当前 v${currentVersion}）`"
            @click="checkForUpdatesManual"
          >
            <Loader2 v-if="checkingUpdate" class="w-3.5 h-3.5 animate-spin" />
            <RefreshCw v-else class="w-3.5 h-3.5" />
            <span
              v-if="hasAvailableUpdate"
              class="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-rose-500"
            />
          </button>
        </div>
      </div>
    </aside>

    <!-- Main Area Wrapper -->
    <div class="flex-1 flex flex-col min-w-0 transition-all duration-200" :class="sidebarCollapsed ? 'lg:pl-20' : 'lg:pl-68'">
      <!-- Global Top Header Bar (Desktop + Mobile) -->
      <header class="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-[#EAE6DF] px-3 sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 max-w-full overflow-x-clip">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            data-testid="mobile-menu-btn"
            class="lg:hidden min-w-[44px] min-h-[44px] w-11 h-11 p-2 rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] text-slate-700 flex items-center justify-center shrink-0"
            aria-label="打开完整菜单"
            @click="openMobileDrawer"
          >
            <Menu class="w-5 h-5" />
          </button>
          <BrandMark size="sm" badge class="lg:hidden shrink-0" />
          <div class="min-w-0">
            <div class="font-extrabold text-sm sm:text-base text-slate-900 truncate">{{ activePageTitle }}</div>
            <div v-if="isAndroidApp" class="lg:hidden text-[10px] font-bold text-emerald-700 truncate">
              {{ activeAccountSummary }} · 本机独立运行
            </div>
          </div>
        </div>

        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            v-if="hasRealAccounts && sandboxAccounts.length > 0"
            type="button"
            data-testid="toggle-demo-data-btn"
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition"
            :class="
              hideDemoData
                ? 'bg-[#FAF9F6] hover:bg-slate-100 border-[#DFDBD2] text-slate-600'
                : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
            "
            :title="hideDemoData ? '当前仅显示真实账号与真实数据，点击可临时查看体验沙盒' : '当前正在显示体验沙盒演示数据，点击切回纯净真实模式'"
            @click="toggleShowDemoSandbox"
          >
            <span
              class="w-2 h-2 rounded-full"
              :class="hideDemoData ? 'bg-emerald-500' : 'bg-amber-500'"
            />
            <span class="hidden sm:inline">{{ hideDemoData ? '显示体验沙盒' : '隐藏体验沙盒' }}</span>
          </button>

          <button
            type="button"
            data-testid="top-rights-mode-btn"
            class="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-xl border text-xs font-extrabold transition shrink-0"
            :class="
              isVip
                ? 'panlema-vip-pill hover:brightness-95'
                : 'bg-[#EEF4FF] hover:bg-blue-100 border-[#BFDBFE] text-[#1254CC]'
            "
            :title="isVip ? '已激活盘了嘛 VIP，点击查看权益或管理激活状态' : '当前为免费版，点击输入 VIP 激活码解锁升级版功能'"
            @click="openVipModal()"
          >
            <Crown v-if="!isVip" class="w-3.5 h-3.5 text-[#1769F5] shrink-0" />
            <template v-if="isVip">
              <span class="hidden sm:inline">👑 盘了嘛 VIP</span>
              <span class="sm:hidden">👑 VIP</span>
            </template>
            <template v-else>
              <span class="hidden xl:inline">免费版 · 输入 VIP 激活码</span>
              <span class="hidden sm:inline xl:hidden">输入 VIP 激活码</span>
              <span class="sm:hidden">VIP</span>
            </template>
          </button>

          <button
            v-if="!isAndroidApp"
            type="button"
            data-testid="top-client-downloads-btn"
            class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EEF4FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1254CC] text-xs font-extrabold transition"
            @click="navigate('client_downloads')"
          >
            <Download class="w-3.5 h-3.5 text-[#1769F5]" />
            <span class="hidden md:inline">桌面端 / 插件</span>
            <span class="md:hidden">下载</span>
          </button>

          <button
            type="button"
            data-testid="top-open-guide-btn"
            class="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-extrabold transition"
            @click="navigate('guide')"
          >
            <GraduationCap class="w-4 h-4 text-amber-600" />
            <span class="hidden sm:inline">新人指引中心</span>
            <span class="sm:hidden">指引</span>
          </button>

          <button
            type="button"
            data-testid="reopen-onboarding-btn"
            class="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-xs font-bold transition"
            @click="showOnboarding = true"
          >
            <HelpCircle class="w-3.5 h-3.5" />
            开启新手引导
          </button>

          <button
            type="button"
            class="relative p-2 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#EAE6DF] text-slate-600"
            title="消息通知"
            @click="navigate('notifications')"
          >
            <Bell class="w-4 h-4" />
            <span
              v-if="unreadNotifications > 0"
              class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center"
            >
              {{ unreadNotifications }}
            </span>
          </button>
        </div>
      </header>

      <!-- Workspace Content -->
      <main class="flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-12 min-w-0 overflow-x-clip">
        <div class="px-3 sm:px-6 lg:px-8 py-5 sm:py-6">
          <TransferView
            v-if="activePage === 'transfer'"
            :incoming-text="incomingTransferText"
            @consumed-incoming="incomingTransferText = ''"
            @go-shares="navigate('shares')"
            @send-to-push="handleSendToPush"
            @send-to-mobile-express="handleSendToMobileExpress"
          />
          <GuideView
            v-else-if="activePage === 'guide'"
            @navigate="navigate"
            @open-tour="showOnboarding = true"
            @try-demo="handleTryDemoFromOnboarding"
          />
          <ClientDownloadView
            v-else-if="activePage === 'client_downloads'"
            @navigate="navigate"
            @open-pwa-install="showPwaInstall = true"
          />
          <DrivesView
            v-else-if="activePage === 'drives'"
            :initial-open-target="pendingDriveOpenTarget"
            @consumed-target="pendingDriveOpenTarget = null"
          />
          <UploadView v-else-if="activePage === 'upload'" />
          <TransferBatchView v-else-if="activePage === 'transfer_batch'" />
          <TextConvertView
            v-else-if="activePage === 'text_convert'"
            :incoming-text="incomingTextConvert"
            @consumed-incoming="incomingTextConvert = ''"
            @send-to-push="handleSendToPush"
            @send-to-mobile-express="handleSendToMobileExpress"
          />
          <CrossTransferView
            v-else-if="activePage === 'cross_transfer'"
            @open-drive-dir="handleOpenDriveDir"
          />
          <AdRemoveView v-else-if="activePage === 'ad_remove'" />
          <AdAddView v-else-if="activePage === 'ad_add'" />
          <BatchRenameView v-else-if="activePage === 'batch_rename'" />
          <CreateShareView v-else-if="activePage === 'create_share'" />
          <SharesView
            v-else-if="activePage === 'shares'"
            @send-to-push="handleSendToPush"
            @send-to-mobile-express="handleSendToMobileExpress"
          />
          <MonitorView v-else-if="activePage === 'monitor'" />
          <SyncView v-else-if="activePage === 'sync'" />
          <SmartFollowView v-else-if="activePage === 'smart_follow'" />
          <SearchView
            v-else-if="activePage === 'search'"
            @send-to-transfer="handleSendToTransfer"
            @send-to-text-convert="handleSendToTextConvert"
          />
          <ResourceLibraryView v-else-if="activePage === 'library'" />
          <SubscriptionView
            v-else-if="activePage === 'subscriptions'"
            @send-to-transfer="handleSendToTransfer"
          />
          <SmartOrganizeView v-else-if="activePage === 'smart_organize'" />
          <TasksView v-else-if="activePage === 'tasks'" />
          <LogsView v-else-if="activePage === 'logs'" />
          <NotificationsView
            v-else-if="activePage === 'notifications'"
            @navigate="navigate"
            @updated-unread="unreadNotifications = $event"
          />
          <ApiKeysView v-else-if="activePage === 'api_keys'" />
          <PushMobileExpressView
            v-else-if="activePage === 'push_mobile_express'"
            :incoming-draft="incomingMobileExpressDraft"
            @consumed-draft="incomingMobileExpressDraft = null"
            @open-pwa-install="showPwaInstall = true"
          />
          <PushDashboardView v-else-if="activePage === 'push_dashboard'" @navigate="navigate" />
          <PushPostsView
            v-else-if="activePage === 'push_posts'"
            :incoming-draft="incomingPushDraft"
            @consumed-draft="incomingPushDraft = null"
            @navigate="navigate"
          />
          <PushTasksView v-else-if="activePage === 'push_tasks'" />
          <PushRecordsView v-else-if="activePage === 'push_records'" />
          <PushResourcesView v-else-if="activePage === 'push_resources'" @send-to-push="handleSendToPush" />
          <PushMaterialsView
            v-else-if="activePage === 'push_materials'"
            @send-to-push="handleSendToPush"
            @send-to-mobile-express="handleSendToMobileExpress"
            @send-to-qq-groups="handleSendToQqGroups"
          />
          <PushAccountsView v-else-if="activePage === 'push_accounts'" />
          <PushQqGroupsView
            v-else-if="activePage === 'push_qq_groups'"
            :incoming-draft="incomingQqDraft"
            @consumed-draft="incomingQqDraft = null"
          />
          <PushBulkSendsView v-else-if="activePage === 'push_bulk_sends'" />
          <PushSettingsView v-else-if="activePage === 'push_settings'" />
          <SettingsView
            v-else-if="activePage === 'settings'"
            @navigate="navigate"
            @open-rights="openVipModal()"
          />
        </div>
      </main>
    </div>

    <!-- Mobile Bottom Navigation Bar (5 Thumb-Friendly Tabs < 768px / Android) -->
    <nav
      data-testid="mobile-bottom-nav"
      class="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#EAE6DF] px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]"
    >
      <button
        v-for="item in mobileBottomItems"
        :key="item.key"
        type="button"
        :data-testid="item.testId"
        class="min-h-[52px] py-1.5 px-1 rounded-2xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-extrabold transition active:scale-95"
        :class="
          activePage === item.key
            ? 'text-white bg-[#1769F5] shadow-md shadow-[#1769F5]/25'
            : 'text-slate-700 hover:bg-[#FAF9F6]'
        "
        @click="navigate(item.key)"
      >
        <component :is="item.icon" class="w-4 h-4" :class="activePage === item.key ? 'text-amber-300' : 'text-slate-500'" />
        <span class="truncate max-w-full">{{ item.label }}</span>
      </button>
      <button
        type="button"
        data-testid="mobile-tab-all"
        class="min-h-[52px] py-1.5 px-1 rounded-2xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-extrabold transition active:scale-95"
        :class="mobileDrawerOpen ? 'text-white bg-slate-900' : 'text-slate-700 bg-[#FAF9F6] border border-[#EAE6DF]'"
        @click="openMobileDrawer"
      >
        <LayoutGrid class="w-4 h-4" />
        <span>更多</span>
      </button>
    </nav>

    <!-- Mobile Full 11-Group Drawer (Zero Feature Reduction) -->
    <Transition name="mobile-drawer">
      <div
        v-if="mobileDrawerOpen"
        data-testid="mobile-all-drawer"
        class="lg:hidden fixed inset-0 z-50 flex bg-slate-900/50 backdrop-blur-xs"
        @click.self="closeMobileDrawer"
      >
        <div
          data-testid="mobile-all-drawer-panel"
          class="panlema-mobile-drawer-panel bg-white shadow-2xl border-r border-[#E2DAC9]"
          :style="
            drawerTranslateX < 0
              ? {
                  transform: `translateX(${drawerTranslateX}px)`,
                  transition: drawerSwiping ? 'none' : 'transform 0.2s ease',
                }
              : undefined
          "
          @touchstart.passive="onDrawerTouchStart"
          @touchmove.passive="onDrawerTouchMove"
          @touchend="onDrawerTouchEnd"
          @touchcancel="onDrawerTouchEnd"
        >
          <div class="px-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] pb-3.5 border-b border-[#E2DAC9] bg-[#FCFBF7] flex items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <BrandMark size="sm" badge class="shrink-0" />
              <div class="min-w-0 flex-1">
                <div class="font-extrabold text-sm text-[#1F2437] truncate">盘了嘛 · 11 大板块</div>
                <div class="text-[11px] text-slate-500 font-semibold truncate">左滑或点右上角关闭</div>
              </div>
            </div>
            <button
              type="button"
              data-testid="close-mobile-drawer-btn"
              class="panlema-modal-close-btn rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 border border-slate-300/80 text-slate-800"
              aria-label="关闭菜单"
              title="关闭菜单"
              @click="closeMobileDrawer"
            >
              <X class="w-5 h-5 stroke-[2.4]" />
            </button>
          </div>
          <div v-if="!isAndroidApp" class="px-3 pt-2.5 shrink-0">
            <button
              type="button"
              class="w-full py-2.5 px-3 rounded-2xl bg-blue-50 border border-blue-200 text-blue-700 text-xs font-extrabold flex items-center justify-center gap-1.5"
              @click="closeMobileDrawer(); showPwaInstall = true"
            >
              <Smartphone class="w-4 h-4 shrink-0" />
              <span class="truncate">📲 添加到手机桌面</span>
            </button>
          </div>
          <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-4">
            <div v-for="group in navGroups" :key="group.id" class="space-y-1">
              <div class="px-2 text-[11px] font-extrabold text-slate-400 truncate">{{ group.title }}</div>
              <button
                v-for="item in group.items"
                :key="item.key"
                type="button"
                :data-testid="`drawer-nav-${item.key}`"
                class="w-full min-h-[40px] px-3 py-2 rounded-xl text-left text-xs font-bold flex items-center gap-2.5"
                :class="activePage === item.key ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-[#FAF9F6]'"
                @click="navigate(item.key)"
              >
                <component :is="item.icon" class="w-4 h-4 shrink-0" />
                <span class="flex-1 min-w-0 truncate">{{ item.label }}</span>
                <span
                  v-if="item.isVip"
                  class="px-1.5 py-0.5 rounded-md text-[9px] font-black shrink-0"
                  :class="
                    activePage === item.key
                      ? 'bg-amber-300/25 text-amber-200'
                      : isVip
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                  "
                >
                  VIP
                </span>
              </button>
            </div>
          </div>
          <div class="border-t border-[#EFE9DC] px-3.5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[#FCFBF7] flex items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-1.5 text-xs font-bold text-slate-600 min-w-0">
              <span class="px-2 py-0.5 rounded-lg bg-[#EEF4FF] border border-[#BFDBFE] text-[#1254CC] font-mono font-extrabold shrink-0">
                v{{ currentVersion }}
              </span>
            </div>
            <button
              type="button"
              data-testid="drawer-check-update-btn"
              :disabled="checkingUpdate"
              class="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#EEF4FF] border border-[#DFDBD2] text-slate-700 hover:text-[#1254CC] disabled:opacity-60 text-xs font-extrabold inline-flex items-center gap-1.5 transition shrink-0"
              @click="checkForUpdatesManual"
            >
              <Loader2 v-if="checkingUpdate" class="w-3.5 h-3.5 animate-spin" />
              <RefreshCw v-else class="w-3.5 h-3.5" />
              <span>{{ checkingUpdate ? '检查中...' : '检查更新' }}</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 10s Visual Onboarding Card -->
    <OnboardingModal
      :visible="showOnboarding"
      @close="closeOnboarding"
      @try-demo="handleTryDemoFromOnboarding"
    />

    <!-- Mobile PWA Add-to-Home-Screen Guided Modal -->
    <PwaInstallPrompt
      :visible="showPwaInstall"
      @close="showPwaInstall = false"
    />

    <!-- Real VIP Activation Code Modal -->
    <RightsModal
      :visible="showVipModal"
      :feature-name="vipModalFeature"
      @close="closeVipModal"
    />

    <!-- In-App Update Notification Modal (Plan A + Desktop OTA Hot Update) -->
    <AppUpdateModal
      :visible="showUpdateModal"
      :update-info="updateInfo"
      :ota-state="otaState"
      @close="closeUpdateModal"
      @skip="skipCurrentUpdate"
      @download="openCurrentUpdateDownload"
      @apply-ota="applyCurrentOtaUpdate"
      @relaunch-ota="relaunchForOtaUpdate"
    />

    <!-- Global Toast Notifications -->
    <ToastContainer />
  </div>
</template>

<style scoped>
.mobile-drawer-enter-active,
.mobile-drawer-leave-active {
  transition: opacity 0.2s ease;
}

.mobile-drawer-enter-active .panlema-mobile-drawer-panel,
.mobile-drawer-leave-active .panlema-mobile-drawer-panel {
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.mobile-drawer-enter-from,
.mobile-drawer-leave-to {
  opacity: 0;
}

.mobile-drawer-enter-from .panlema-mobile-drawer-panel,
.mobile-drawer-leave-to .panlema-mobile-drawer-panel {
  transform: translateX(-100%);
}
</style>
