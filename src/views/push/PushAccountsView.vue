<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { PushAccount, PushPlatform } from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_LIST, PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Plus,
  ShieldCheck,
  CalendarCheck2,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Lock,
  X,
  Loader2,
  Sparkles,
} from 'lucide-vue-next';

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode, toggleShowDemoSandbox } = useWorkspaceMode();

const rawAccounts = ref<PushAccount[]>([]);
const platformFilter = ref<'all' | PushPlatform>('all');
const busyId = ref('');
const batchCheckinBusy = ref(false);

const accounts = computed(() =>
  hideDemoData.value ? rawAccounts.value.filter((a) => a.mode === 'real') : rawAccounts.value
);

const hiddenSandboxCount = computed(() =>
  hideDemoData.value ? rawAccounts.value.filter((a) => a.mode === 'sandbox').length : 0
);

const summary = computed(() => ({
  total: accounts.value.length,
  online: accounts.value.filter((a) => a.status === 'online').length,
  expired: accounts.value.filter((a) => a.status === 'expired').length,
  warning: accounts.value.filter((a) => a.status === 'warning' || a.status === 'offline').length,
  xiuluoCount: accounts.value.filter((a) => a.platform === 'xiuluo').length,
}));

// Add Account Modal
const showAddModal = ref(false);
const form = ref({
  name: '',
  platform: 'xiuluo' as PushPlatform,
  mode: 'sandbox' as 'sandbox' | 'real',
  nickname: '',
  targetChannel: '',
  siteUrl: '',
  // Platform-specific credential fields
  cookie: '',
  fid: '2',
  appId: '',
  token: '',
  channelId: '',
  appSecret: '',
  author: '',
  thumbMediaId: '',
  oneBotUrl: 'http://127.0.0.1:3000',
  accessToken: '',
  defaultGroupId: '',
  cdpUrl: 'http://127.0.0.1:9333',
  topic: '#夸克网盘资源分享#',
  tiebaName: '',
});

const activePlatformMeta = computed(() => PUSH_PLATFORM_MAP[form.value.platform]);

async function loadAccounts() {
  try {
    const [, res] = await Promise.all([refreshWorkspaceMode(), pushApi.getAccounts(platformFilter.value)]);
    rawAccounts.value = res.accounts;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCreateAccount() {
  const p = form.value.platform;
  const credentials: Record<string, string> = {};
  let targetChannel = form.value.targetChannel;
  let siteUrl = form.value.siteUrl;

  if (p === 'xiuluo') {
    credentials.siteUrl = form.value.siteUrl;
    credentials.cookie = form.value.cookie;
    credentials.fid = form.value.fid;
    targetChannel = targetChannel || `fid=${form.value.fid}`;
  } else if (p === 'pindao') {
    credentials.appId = form.value.appId;
    credentials.token = form.value.token;
    credentials.channelId = form.value.channelId;
    targetChannel = form.value.channelId || targetChannel;
    siteUrl = 'https://api.sgroup.qq.com';
  } else if (p === 'mp') {
    credentials.appId = form.value.appId;
    credentials.appSecret = form.value.appSecret;
    credentials.author = form.value.author;
    credentials.thumbMediaId = form.value.thumbMediaId;
    targetChannel = '官方草稿箱 /cgi-bin/draft/add';
    siteUrl = 'https://api.weixin.qq.com';
  } else if (p === 'qq_group') {
    credentials.oneBotUrl = form.value.oneBotUrl;
    credentials.accessToken = form.value.accessToken;
    credentials.defaultGroupId = form.value.defaultGroupId;
    targetChannel = form.value.defaultGroupId || targetChannel;
    siteUrl = form.value.oneBotUrl;
  } else if (p === 'weibo') {
    credentials.cdpUrl = form.value.cdpUrl;
    credentials.topic = form.value.topic;
    targetChannel = form.value.topic || '#网盘分享#';
    siteUrl = 'https://weibo.com';
  } else if (p === 'baiduTieba') {
    credentials.cdpUrl = form.value.cdpUrl;
    credentials.tiebaName = form.value.tiebaName;
    targetChannel = form.value.tiebaName || '资源分享吧';
    siteUrl = 'https://tieba.baidu.com';
  }

  try {
    const res = await pushApi.createAccount({
      name: form.value.name.trim() || `${PUSH_PLATFORM_MAP[p].name}账号`,
      platform: p,
      mode: form.value.mode,
      nickname: form.value.nickname.trim(),
      targetChannel,
      siteUrl,
      credentials,
    });
    toast.success(res.message);
    showAddModal.value = false;
    form.value.name = '';
    form.value.cookie = '';
    form.value.token = '';
    form.value.appSecret = '';
    form.value.accessToken = '';
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleVerify(acc: PushAccount) {
  busyId.value = acc.id;
  try {
    const res = await pushApi.verifyAccount(acc.id);
    if (res.ok) toast.success(res.message);
    else toast.info(res.message);
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyId.value = '';
  }
}

async function handleSingleCheckin(acc: PushAccount) {
  busyId.value = acc.id;
  try {
    const res = await pushApi.checkinAccount(acc.id);
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    busyId.value = '';
  }
}

async function handleBatchCheckin() {
  batchCheckinBusy.value = true;
  try {
    const res = await pushApi.checkinBatch();
    toast.success(res.message);
    await loadAccounts();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    batchCheckinBusy.value = false;
  }
}

async function handleDelete(acc: PushAccount) {
  await pushApi.deleteAccount(acc.id);
  toast.success(`已删除平台账号「${acc.name}」`);
  await loadAccounts();
}

onMounted(() => {
  void loadAccounts();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-accounts-view">
    <PageGuideBanner
      page-key="push_accounts"
      purpose="6 大平台账号统一管理与自动签到：覆盖修罗论坛、QQ频道、微信公众号、QQ群（OneBot）、微博与百度贴吧（Chrome CDP），所有凭证仅存本机 SQLite 绝不暴露明文！"
      :steps="['查看顶部「过期账号告警」并点账号卡片上的「一键测活」校验连通状态', '点击「修罗论坛一键批量签到」每天自动签到攒积分保持发帖权限', '点「添加平台账号」按清晰中文 3 步指引绑定真实凭证，或先用演练模式测试']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">平台账号与自动签到</h1>
        <p class="text-sm text-slate-500 mt-1">
          共 {{ summary.total }} 个账号（在线 {{ summary.online }} · 过期告警 {{ summary.expired }} · 警告/离线 {{ summary.warning }}）
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="push-batch-checkin-btn"
          :disabled="batchCheckinBusy"
          class="px-4 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-md"
          @click="handleBatchCheckin"
        >
          <Loader2 v-if="batchCheckinBusy" class="w-4 h-4 animate-spin" />
          <CalendarCheck2 v-else class="w-4 h-4" />
          论坛一键批量签到 ({{ summary.xiuluoCount }})
        </button>
        <button
          type="button"
          data-testid="push-add-account-btn"
          class="px-4 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-blue-600/20"
          @click="showAddModal = true"
        >
          <Plus class="w-4 h-4" /> 添加平台账号
        </button>
      </div>
    </div>

    <!-- Expired Alert Banner -->
    <div v-if="summary.expired > 0" class="rounded-2xl bg-rose-50 border-2 border-rose-200 px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-900">
      <div class="flex items-center gap-2 font-bold">
        <AlertTriangle class="w-5 h-5 text-rose-600 shrink-0" />
        <span>发现 {{ summary.expired }} 个分发平台账号已过期或凭证失效，请点击对应账号的「一键测活」或更新凭证！</span>
      </div>
    </div>

    <!-- Platform Filter Tabs -->
    <div class="flex flex-wrap gap-1.5">
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition"
        :class="platformFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-white border border-[#EAE6DF] text-slate-600'"
        @click="platformFilter = 'all'; loadAccounts()"
      >
        全部 6 大平台
      </button>
      <button
        v-for="p in PUSH_PLATFORM_LIST"
        :key="p.id"
        type="button"
        class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
        :class="platformFilter === p.id ? 'bg-blue-600 text-white' : 'bg-white border border-[#EAE6DF] text-slate-700'"
        @click="platformFilter = p.id; loadAccounts()"
      >
        {{ p.emoji }} {{ p.name }}
      </button>
    </div>

    <!-- Empty Unconfigured Real Push State -->
    <div
      v-if="accounts.length === 0"
      class="studio-card p-8 text-center space-y-3"
    >
      <div class="font-extrabold text-slate-900 text-base">
        {{ hiddenSandboxCount > 0 ? '未配置真实发帖平台账号' : '当前筛选下暂无平台账号' }}
      </div>
      <p class="text-xs text-slate-500 max-w-xl mx-auto">
        {{
          hiddenSandboxCount > 0
            ? `已自动隐藏 ${hiddenSandboxCount} 个演练演示账号。点右上角「添加平台账号」填入真实 Cookie/Token，或切回演练模式体验多平台分发流程。`
            : '点击右上角「添加平台账号」开始绑定。'
        }}
      </p>
      <div class="flex items-center justify-center gap-2">
        <button
          type="button"
          class="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-extrabold"
          @click="form.mode = 'real'; showAddModal = true"
        >
          + 配置真实账号
        </button>
        <button
          v-if="hiddenSandboxCount > 0"
          type="button"
          class="px-3.5 py-2 rounded-xl bg-white border border-[#DFDBD2] text-slate-700 text-xs font-bold"
          @click="toggleShowDemoSandbox"
        >
          显示体验沙盒 ({{ hiddenSandboxCount }})
        </button>
      </div>
    </div>

    <!-- Accounts Grid -->
    <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-4" data-testid="push-accounts-list">
      <div
        v-for="acc in accounts"
        :key="acc.id"
        class="studio-card p-5 space-y-3 transition"
        :class="acc.status === 'expired' ? 'border-2 border-rose-300 bg-rose-50/30' : ''"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-lg border text-xs font-bold" :class="[PUSH_PLATFORM_MAP[acc.platform]?.badgeBg, PUSH_PLATFORM_MAP[acc.platform]?.badgeText]">
                {{ PUSH_PLATFORM_MAP[acc.platform]?.emoji }} {{ PUSH_PLATFORM_MAP[acc.platform]?.name }}
              </span>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1"
                :class="acc.status === 'online' ? 'bg-emerald-100 text-emerald-800' : acc.status === 'expired' ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-800'"
              >
                <CheckCircle2 v-if="acc.status === 'online'" class="w-3 h-3" />
                <AlertTriangle v-else class="w-3 h-3" />
                {{ acc.status === 'online' ? '在线正常' : acc.status === 'expired' ? '已过期' : '待连接' }}
              </span>
              <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                {{ acc.mode === 'sandbox' ? '演练演示' : '真实通道' }}
              </span>
            </div>
            <h3 class="font-extrabold text-base text-slate-900">{{ acc.name }}</h3>
            <div class="text-xs text-slate-500">
              目标：<strong>{{ acc.targetChannel || '默认板块' }}</strong> · 昵称：{{ acc.nickname || '-' }}
            </div>
          </div>

          <button type="button" class="p-1.5 rounded-xl text-slate-400 hover:text-rose-600" @click="handleDelete(acc)">
            <Trash2 class="w-4 h-4" />
          </button>
        </div>

        <div class="rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-3 py-2 text-xs text-slate-600 space-y-1">
          <div class="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
            <Lock class="w-3.5 h-3.5" />
            凭证状态：{{ acc.hasCredentials ? '已加密安全存入本机 SQLite（绝不回传明文）' : '尚未配置真实凭证' }}
          </div>
          <div>{{ acc.statusMessage }}</div>
          <div v-if="acc.platform === 'xiuluo'" class="text-[11px] text-indigo-700 font-bold pt-0.5">
            📅 论坛签到：连续 {{ acc.checkinStreak }} 天 · {{ acc.lastCheckinMsg || '今日未签到' }}
          </div>
          <div class="text-[10px] text-slate-400">上次测活：{{ formatTimeAgo(acc.lastCheckedAt) }}</div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            :data-testid="`verify-pacc-${acc.id}`"
            :disabled="busyId === acc.id"
            class="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1"
            @click="handleVerify(acc)"
          >
            <Loader2 v-if="busyId === acc.id" class="w-3.5 h-3.5 animate-spin" />
            <ShieldCheck v-else class="w-3.5 h-3.5" />
            一键测活
          </button>

          <button
            v-if="acc.platform === 'xiuluo'"
            type="button"
            :data-testid="`checkin-pacc-${acc.id}`"
            :disabled="busyId === acc.id"
            class="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1"
            @click="handleSingleCheckin(acc)"
          >
            <CalendarCheck2 class="w-3.5 h-3.5 text-amber-600" />
            单号签到领积分
          </button>
        </div>
      </div>
    </div>

    <!-- Add Platform Account Modal (with Per-Platform Chinese Config Guide) -->
    <div v-if="showAddModal" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="showAddModal = false">
      <div class="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div class="font-extrabold text-base">绑定新分发平台账号（6 大平台全支持）</div>
          <button type="button" class="p-1.5 rounded-full bg-white/15" @click="showAddModal = false"><X class="w-5 h-5" /></button>
        </div>
        <div class="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          <!-- Choose Platform -->
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button
              v-for="p in PUSH_PLATFORM_LIST"
              :key="p.id"
              type="button"
              class="p-2.5 rounded-xl border text-left text-xs font-bold transition"
              :class="form.platform === p.id ? 'border-blue-600 bg-blue-50 text-blue-900' : 'border-[#EAE6DF] bg-[#FAF9F6] text-slate-700'"
              @click="form.platform = p.id"
            >
              <div>{{ p.emoji }} {{ p.name }}</div>
              <div class="text-[10px] font-normal text-slate-500 mt-0.5 truncate">{{ p.deliveryMode }}</div>
            </button>
          </div>

          <!-- Clear Chinese Setup Guide for Selected Platform -->
          <div class="rounded-2xl bg-amber-50/70 border border-amber-200 p-4 space-y-1.5 text-xs text-amber-950">
            <div class="font-extrabold flex items-center gap-1.5">
              <Sparkles class="w-4 h-4 text-amber-600" />
              {{ activePlatformMeta.guideTitle }}
            </div>
            <ol class="list-decimal pl-4 space-y-1 text-amber-900">
              <li v-for="(step, idx) in activePlatformMeta.guideSteps" :key="idx">{{ step }}</li>
            </ol>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">账号备注名</label>
              <input v-model="form.name" type="text" :placeholder="`如：我的${activePlatformMeta.shortName}主力号`" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">运行通道模式</label>
              <select v-model="form.mode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
                <option value="sandbox">🧪 体验演练模式（零风险测试）</option>
                <option value="real">🚀 真实渠道模式（发真实接口）</option>
              </select>
            </div>
          </div>

          <!-- Platform-Specific Fields -->
          <div v-if="form.platform === 'xiuluo'" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">站点 URL</label>
              <input v-model="form.siteUrl" type="url" placeholder="https://bbs.example.com" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">板块 FID</label>
              <input v-model="form.fid" type="text" placeholder="如 2" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-bold text-slate-600 mb-1">登录 Cookie（仅存本机 SQLite）</label>
              <input v-model="form.cookie" type="password" placeholder="bbs_sid=...; bbs_token=..." class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
          </div>

          <div v-else-if="form.platform === 'pindao'" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Bot AppID</label>
              <input v-model="form.appId" type="text" placeholder="1020xxxxx" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Bot Token</label>
              <input v-model="form.token" type="password" placeholder="机器人 Token" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-bold text-slate-600 mb-1">目标子频道 Channel ID</label>
              <input v-model="form.channelId" type="text" placeholder="例如 channel_4k_8821" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
          </div>

          <div v-else-if="form.platform === 'mp'" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">公众号 AppID</label>
              <input v-model="form.appId" type="text" placeholder="wx..." class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">AppSecret</label>
              <input v-model="form.appSecret" type="password" placeholder="开发者密码" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">作者署名</label>
              <input v-model="form.author" type="text" placeholder="每日资源精选" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">默认封面 thumb_media_id（可选）</label>
              <input v-model="form.thumbMediaId" type="text" placeholder="微信永久素材 media_id" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
          </div>

          <div v-else-if="form.platform === 'qq_group'" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">OneBot v11 / NapCat HTTP 地址</label>
              <input v-model="form.oneBotUrl" type="url" placeholder="http://127.0.0.1:3000" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Access Token（可选）</label>
              <input v-model="form.accessToken" type="password" placeholder="HTTP 鉴权 Token" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-bold text-slate-600 mb-1">默认 QQ 群号</label>
              <input v-model="form.defaultGroupId" type="text" placeholder="例如 88661001" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
          </div>

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">本机 Chrome CDP 地址</label>
              <input v-model="form.cdpUrl" type="url" placeholder="http://127.0.0.1:9333" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
            </div>
            <div v-if="form.platform === 'weibo'">
              <label class="block text-xs font-bold text-slate-600 mb-1">默认微博话题 / 超话</label>
              <input v-model="form.topic" type="text" placeholder="#夸克网盘资源分享#" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
            </div>
            <div v-else>
              <label class="block text-xs font-bold text-slate-600 mb-1">目标贴吧名称</label>
              <input v-model="form.tiebaName" type="text" placeholder="4K电影资源吧" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
            </div>
          </div>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" class="px-4 py-2 rounded-xl border border-[#DFDBD2] text-xs font-bold" @click="showAddModal = false">取消</button>
            <button type="button" data-testid="submit-push-account-btn" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold" @click="handleCreateAccount">安全保存账号</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
