<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { NavPageKey, PushDashboardData } from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Send,
  CheckCircle2,
  AlertTriangle,
  Bot,
  TrendingUp,
  Clock,
  ArrowRight,
  RefreshCw,
  MessageSquare,
  Megaphone,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'navigate', page: NavPageKey): void;
}>();

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode, toggleShowDemoSandbox } = useWorkspaceMode();
const days = ref<7 | 14>(7);
const loading = ref(false);
const data = ref<PushDashboardData | null>(null);
const realPushAccountCount = ref(0);
const totalPushAccountCount = ref(0);

const isUnconfiguredRealPush = computed(
  () => hideDemoData.value && realPushAccountCount.value === 0
);

async function loadDashboard() {
  loading.value = true;
  try {
    const [, dashRes, accRes] = await Promise.all([
      refreshWorkspaceMode(),
      pushApi.getDashboard(days.value),
      pushApi.getAccounts(),
    ]);
    data.value = dashRes;
    totalPushAccountCount.value = accRes.accounts.length;
    realPushAccountCount.value = accRes.accounts.filter((a) => a.mode === 'real').length;
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loading.value = false;
  }
}

function switchDays(next: 7 | 14) {
  if (days.value === next) return;
  days.value = next;
  void loadDashboard();
}

const maxTrendValue = computed(() => {
  if (!data.value || data.value.trend.length === 0) return 5;
  return Math.max(4, ...data.value.trend.map((t) => t.total));
});

const chartPoints = computed(() => {
  if (!data.value) return [];
  const items = data.value.trend;
  const w = 640;
  const h = 180;
  const padX = 28;
  const padY = 20;
  const usableW = w - padX * 2;
  const usableH = h - padY * 2;
  const maxV = maxTrendValue.value;

  return items.map((item, idx) => {
    const x = items.length === 1 ? padX + usableW / 2 : padX + (idx / (items.length - 1)) * usableW;
    const yTotal = padY + usableH - (item.total / maxV) * usableH;
    const ySuccess = padY + usableH - (item.success / maxV) * usableH;
    return { ...item, x, yTotal, ySuccess };
  });
});

const totalLinePath = computed(() => {
  if (chartPoints.value.length === 0) return '';
  return chartPoints.value.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yTotal.toFixed(1)}`).join(' ');
});

const totalAreaPath = computed(() => {
  if (chartPoints.value.length === 0) return '';
  const first = chartPoints.value[0];
  const last = chartPoints.value[chartPoints.value.length - 1];
  return `${totalLinePath.value} L ${last.x.toFixed(1)} 160 L ${first.x.toFixed(1)} 160 Z`;
});

const successLinePath = computed(() => {
  if (chartPoints.value.length === 0) return '';
  return chartPoints.value.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.ySuccess.toFixed(1)}`).join(' ');
});

onMounted(() => {
  void loadDashboard();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-dashboard-view">
    <PageGuideBanner
      page-key="push_dashboard"
      purpose="多平台分发总控仪表盘：一眼看清今日/累计发帖数、发布成功率、自动排发任务、过期账号告警、近 7/14 天趋势与最近发帖活动！"
      :steps="['先看红色「过期账号告警」并前往平台账号一键测活或论坛批量签到', '点击右上角「去一键发帖」立即把网盘纯净链接分发到 6 大平台', '切换近 7 天 / 14 天趋势图掌握各渠道发帖产出节奏']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold mb-1.5">
          <TrendingUp class="w-3.5 h-3.5" />
          盘了嘛多平台分发引擎 · 6 大渠道自动推发大盘
        </div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">分发仪表盘</h1>
        <p class="text-sm text-slate-500 mt-1">实时汇总修罗论坛、QQ 频道、微信公众号、微博、百度贴吧与 QQ 群的分发产出与健康度。</p>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
          @click="loadDashboard"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="loading ? 'animate-spin' : ''" />
          刷新数据
        </button>
        <button
          type="button"
          data-testid="dashboard-goto-posts"
          class="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 shadow-lg shadow-blue-600/20"
          @click="emit('navigate', 'push_posts')"
        >
          <Send class="w-4 h-4" />
          立即一键发帖
        </button>
      </div>
    </div>

    <!-- Honest Real vs Sandbox Boundary Banner -->
    <div
      v-if="isUnconfiguredRealPush"
      data-testid="push-unconfigured-banner"
      class="studio-card p-6 border-2 border-amber-200 bg-amber-50/40 space-y-3"
    >
      <div class="flex items-start justify-between gap-4 flex-wrap">
        <div class="space-y-1">
          <div class="font-extrabold text-base text-slate-900">
            未配置真实发帖平台账号（已自动隐藏演练演示数据）
          </div>
          <p class="text-xs text-slate-600 leading-relaxed">
            6 大分发平台（修罗论坛 / QQ 频道 / 微信公众号 / QQ 群 / 微博 / 百度贴吧）目前均未填入真实 Cookie / AppSecret / Token，因此不会将演练沙盒统计数据混充真实运营数据。
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold"
            @click="emit('navigate', 'push_accounts')"
          >
            去配置真实平台账号
          </button>
          <button
            type="button"
            class="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 text-xs font-bold"
            @click="toggleShowDemoSandbox"
          >
            切演练模式体验 ({{ totalPushAccountCount }} 个演示账号)
          </button>
        </div>
      </div>
    </div>

    <div v-else-if="data" class="space-y-6">
      <!-- 4 Core KPI Cards -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="studio-card p-5 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'push_records')">
          <div class="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>今日发帖 / 累计发帖</span>
            <Send class="w-4 h-4 text-blue-600" />
          </div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-3xl font-extrabold text-slate-900">{{ data.todayPosts }}</span>
            <span class="text-xs font-bold text-slate-400">/ 累计 {{ data.totalPosts }} 篇</span>
          </div>
          <div class="mt-2 text-[11px] font-semibold text-blue-600">查看全部发帖明细 →</div>
        </div>

        <div class="studio-card p-5 border-emerald-200 bg-emerald-50/35">
          <div class="flex items-center justify-between text-xs font-bold text-emerald-700">
            <span>多平台发布成功率</span>
            <CheckCircle2 class="w-4 h-4 text-emerald-600" />
          </div>
          <div class="mt-2 text-3xl font-extrabold text-emerald-700">{{ data.successRate }}%</div>
          <div class="mt-2 text-[11px] font-semibold text-emerald-700/80">覆盖全部 6 大平台渠道</div>
        </div>

        <div class="studio-card p-5 cursor-pointer hover:border-indigo-300 transition" @click="emit('navigate', 'push_tasks')">
          <div class="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>待执行自动任务</span>
            <Bot class="w-4 h-4 text-indigo-600" />
          </div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-3xl font-extrabold text-slate-900">{{ data.pendingAutoTasks }}</span>
            <span class="text-xs font-bold text-slate-400">个自动排发 · {{ data.activeQqTasks }} 个QQ群定时</span>
          </div>
          <div class="mt-2 text-[11px] font-semibold text-indigo-600">管理轮次排发任务 →</div>
        </div>

        <div
          class="studio-card p-5 cursor-pointer transition"
          :class="data.expiredAccounts > 0 ? 'border-2 border-rose-300 bg-rose-50/45' : 'hover:border-emerald-300'"
          @click="emit('navigate', 'push_accounts')"
        >
          <div class="flex items-center justify-between text-xs font-bold" :class="data.expiredAccounts > 0 ? 'text-rose-700' : 'text-slate-500'">
            <span>过期账号告警</span>
            <AlertTriangle class="w-4 h-4" :class="data.expiredAccounts > 0 ? 'text-rose-600' : 'text-emerald-500'" />
          </div>
          <div class="mt-2 flex items-baseline gap-2">
            <span class="text-3xl font-extrabold" :class="data.expiredAccounts > 0 ? 'text-rose-600' : 'text-emerald-600'">
              {{ data.expiredAccounts }}
            </span>
            <span class="text-xs font-bold text-slate-500">/ 共 {{ data.totalAccounts }} 个平台账号</span>
          </div>
          <div class="mt-2 text-[11px] font-bold" :class="data.expiredAccounts > 0 ? 'text-rose-600' : 'text-emerald-600'">
            {{ data.expiredAccounts > 0 ? '点此立即修复/测活账号 →' : '全部账号状态健康 →' }}
          </div>
        </div>
      </section>

      <!-- Trend Chart + Platform Breakdown -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <!-- SVG 7/14-Day Trend Chart -->
        <section class="lg:col-span-8 studio-card p-5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="font-extrabold text-base text-slate-900">近 {{ days }} 天发帖趋势图</h2>
              <p class="text-xs text-slate-500">蓝线为总发帖数，绿线为发布成功数</p>
            </div>
            <div class="flex gap-1.5">
              <button
                type="button"
                data-testid="trend-7d-btn"
                class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
                :class="days === 7 ? 'bg-blue-600 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600'"
                @click="switchDays(7)"
              >
                近 7 天
              </button>
              <button
                type="button"
                data-testid="trend-14d-btn"
                class="px-3 py-1.5 rounded-xl text-xs font-bold transition"
                :class="days === 14 ? 'bg-blue-600 text-white' : 'bg-[#FAF9F6] border border-[#EAE6DF] text-slate-600'"
                @click="switchDays(14)"
              >
                近 14 天
              </button>
            </div>
          </div>

          <div class="w-full overflow-x-auto">
            <svg viewBox="0 0 640 205" class="w-full min-w-[480px] h-52" role="img" aria-label="发帖趋势图">
              <defs>
                <linearGradient id="pushTrendGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#2563EB" stop-opacity="0.22" />
                  <stop offset="100%" stop-color="#2563EB" stop-opacity="0.02" />
                </linearGradient>
              </defs>
              <!-- Horizontal grid lines -->
              <line v-for="i in 4" :key="i" x1="24" :y1="20 + (i - 1) * 46.6" x2="616" :y2="20 + (i - 1) * 46.6" stroke="#ECE8E0" stroke-dasharray="4 4" />
              <!-- Area & Lines -->
              <path v-if="totalAreaPath" :d="totalAreaPath" fill="url(#pushTrendGrad)" />
              <path v-if="totalLinePath" :d="totalLinePath" fill="none" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
              <path v-if="successLinePath" :d="successLinePath" fill="none" stroke="#10B981" stroke-width="2" stroke-dasharray="5 3" stroke-linecap="round" stroke-linejoin="round" />
              <!-- Data points & labels -->
              <g v-for="pt in chartPoints" :key="pt.date">
                <circle :cx="pt.x" :cy="pt.yTotal" r="4" fill="#2563EB" stroke="#ffffff" stroke-width="2" />
                <text :x="pt.x" :y="pt.yTotal - 9" text-anchor="middle" font-size="10" font-weight="700" fill="#1E40AF">{{ pt.total }}</text>
                <text :x="pt.x" y="182" text-anchor="middle" font-size="10" font-weight="600" fill="#64748B">{{ pt.label }}</text>
              </g>
            </svg>
          </div>
        </section>

        <!-- 6-Platform Breakdown + Quick Entries -->
        <section class="lg:col-span-4 studio-card p-5 space-y-4">
          <h2 class="font-extrabold text-base text-slate-900">6 大平台分发占比</h2>
          <div class="space-y-2.5">
            <div v-for="ps in data.platformStats" :key="ps.platform" class="space-y-1">
              <div class="flex items-center justify-between text-xs font-bold">
                <span class="text-slate-700">
                  {{ PUSH_PLATFORM_MAP[ps.platform]?.emoji }} {{ PUSH_PLATFORM_MAP[ps.platform]?.name }}
                </span>
                <span class="text-slate-500">{{ ps.success }}/{{ ps.total }} 成功</span>
              </div>
              <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  class="h-full rounded-full transition-all"
                  :style="{
                    width: `${data.totalPosts ? Math.max(6, Math.round((ps.total / data.totalPosts) * 100)) : 0}%`,
                    backgroundColor: PUSH_PLATFORM_MAP[ps.platform]?.accentHex || '#2563EB',
                  }"
                />
              </div>
            </div>
          </div>

          <div class="pt-3 border-t border-[#F0ECE4] grid grid-cols-2 gap-2">
            <button type="button" class="px-3 py-2 rounded-xl bg-[#FAF9F6] hover:bg-blue-50 border border-[#EAE6DF] text-xs font-bold text-slate-700 flex items-center justify-center gap-1" @click="emit('navigate', 'push_qq_groups')">
              <MessageSquare class="w-3.5 h-3.5 text-blue-600" /> QQ 群定时
            </button>
            <button type="button" class="px-3 py-2 rounded-xl bg-[#FAF9F6] hover:bg-indigo-50 border border-[#EAE6DF] text-xs font-bold text-slate-700 flex items-center justify-center gap-1" @click="emit('navigate', 'push_bulk_sends')">
              <Megaphone class="w-3.5 h-3.5 text-indigo-600" /> 批量群发 ({{ data.totalBulkSends }})
            </button>
          </div>
        </section>
      </div>

      <!-- Recent Activity Timeline -->
      <section class="studio-card p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-2">
            <Clock class="w-4 h-4 text-blue-600" />
            最近发帖活动时间线
          </h2>
          <button type="button" class="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1" @click="emit('navigate', 'push_records')">
            全部发帖记录 <ArrowRight class="w-3.5 h-3.5" />
          </button>
        </div>

        <div class="divide-y divide-[#F0ECE4]">
          <div v-for="rec in data.recentActivities" :key="rec.id" class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <span
                class="w-2.5 h-2.5 rounded-full shrink-0"
                :class="rec.status === 'success' ? 'bg-emerald-500' : 'bg-rose-500'"
              />
              <span
                class="px-2 py-0.5 rounded-lg border font-bold shrink-0"
                :class="[PUSH_PLATFORM_MAP[rec.platform]?.badgeBg, PUSH_PLATFORM_MAP[rec.platform]?.badgeText]"
              >
                {{ PUSH_PLATFORM_MAP[rec.platform]?.emoji }} {{ PUSH_PLATFORM_MAP[rec.platform]?.shortName }}
              </span>
              <span class="font-bold text-slate-900 truncate">{{ rec.title }}</span>
              <span class="text-slate-400 shrink-0 hidden md:inline">→ {{ rec.accountName }}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="px-2 py-0.5 rounded-full font-bold" :class="rec.mode === 'dry_run' ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-blue-50 text-blue-700 border border-blue-200'">
                {{ rec.mode === 'dry_run' ? '演练' : '实发' }}
              </span>
              <span class="text-slate-400">{{ formatTimeAgo(rec.createdAt) }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
