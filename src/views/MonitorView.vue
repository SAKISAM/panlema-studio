<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ShareMonitorRecord, ShareRecord } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Activity,
  Plus,
  RefreshCw,
  Pause,
  Play,
  Trash2,
  Eye,
  Download,
  AlertTriangle,
  CheckCircle2,
  BarChart3,
  X,
  Loader2,
} from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const { hideDemoData, filterDemoList, refreshWorkspaceMode } = useWorkspaceMode();
const rawMonitors = ref<ShareMonitorRecord[]>([]);
const rawShares = ref<ShareRecord[]>([]);
const monitors = computed(() => filterDemoList(rawMonitors.value));
const shares = computed(() => (hideDemoData.value ? rawShares.value.filter((s) => !s.isSandbox) : rawShares.value));
const checkingId = ref('');
const detailMonitor = ref<ShareMonitorRecord | null>(null);

// MonitorCreate form
const showCreateForm = ref(false);
const selectedShareId = ref('');
const title = ref('');
const shareUrl = ref('');
const passcode = ref('');
const intervalMinutes = ref(60);
const alertOnExpire = ref(true);

watch(selectedShareId, (id, prevId) => {
  if (!id) {
    const prev = shares.value.find((s) => s.id === prevId);
    if (prev && shareUrl.value === prev.shareUrl) shareUrl.value = '';
    if (prev && title.value === prev.title) title.value = '';
    if (prev && passcode.value === prev.passcode) passcode.value = '';
    return;
  }
  const picked = shares.value.find((s) => s.id === id);
  if (picked) {
    shareUrl.value = picked.shareUrl || '';
    title.value = picked.title || '';
    passcode.value = picked.passcode || '';
  }
});

function isQuarkNoOfficialViews(mon: ShareMonitorRecord): boolean {
  if (mon.viewsSupported === false) return true;
  if (mon.driveType !== 'quark') return false;
  return !/studio|demo|expired|pb[0-9a-f]{10}|panlemaKy/i.test(mon.shareUrl || '');
}

async function loadData() {
  try {
    const [, monRes, shrRes] = await Promise.all([
      refreshWorkspaceMode(),
      api.getMonitors(),
      api.getShares(),
    ]);
    rawMonitors.value = monRes.monitors;
    rawShares.value = shrRes.shares;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCreate() {
  if (!requireVipAction('分享数据监控')) return;
  try {
    const res = await api.createMonitor({
      shareId: selectedShareId.value || undefined,
      title: title.value.trim() || undefined,
      shareUrl: shareUrl.value.trim() || undefined,
      passcode: passcode.value.trim() || undefined,
      checkIntervalMinutes: intervalMinutes.value,
      alertOnExpire: alertOnExpire.value,
    });
    toast.success(res.message);
    showCreateForm.value = false;
    selectedShareId.value = '';
    title.value = '';
    shareUrl.value = '';
    passcode.value = '';
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  }
}

async function handleCheck(mon: ShareMonitorRecord) {
  if (!requireVipAction('分享数据监控')) return;
  checkingId.value = mon.id;
  try {
    const res = await api.checkMonitor(mon.id);
    if (res.monitor.latestStatus === 'expired') toast.error(res.message);
    else toast.success(res.message);
    await loadData();
    if (detailMonitor.value?.id === mon.id) detailMonitor.value = res.monitor;
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    checkingId.value = '';
  }
}

async function toggleStatus(mon: ShareMonitorRecord) {
  if (!requireVipAction('分享数据监控')) return;
  const next = mon.status === 'active' ? 'paused' : 'active';
  await api.updateMonitor(mon.id, next);
  await loadData();
}

async function handleDelete(id: string) {
  await api.deleteMonitor(id);
  if (detailMonitor.value?.id === id) detailMonitor.value = null;
  await loadData();
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="monitor-view">
    <PageGuideBanner
      page-key="monitor"
      purpose="为你自己分享出去的核心推广链接建立重点监控：持续追踪链接存活状态与浏览/转存走势，一旦失效立刻告警提醒补链。"
      :steps="['点「新建监控任务」选择你已创建的分享或贴入推广链接', '点击「立即巡检」检测最新存活状态与数据记录', '点「趋势详情」查看历史巡检记录与失效告警日志']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">分享数据监控（Monitor）</h1>
        <p class="text-sm text-slate-500 mt-1">重点推广分享链接存活巡检、失效即时告警与数据记录中心。</p>
      </div>
      <button
        type="button"
        data-testid="open-create-monitor-btn"
        class="px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm inline-flex items-center gap-1.5 shadow-md shadow-blue-600/20 shrink-0"
        @click="showCreateForm = !showCreateForm"
      >
        <Plus class="w-4 h-4" />
        新建监控任务
      </button>
    </div>

    <!-- MonitorCreate Form -->
    <section v-if="showCreateForm" class="studio-card p-5 space-y-4 border-blue-200 bg-blue-50/20">
      <h2 class="font-extrabold text-sm text-slate-900">创建分享监控（MonitorCreate）</h2>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">从我的分享快速选择</label>
          <select v-model="selectedShareId" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-semibold">
            <option value="">-- 或在右侧手填任意链接 --</option>
            <option v-for="s in shares" :key="s.id" :value="s.id">{{ s.title }}</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">监控分享链接（选左侧自动带出，也可手填）</label>
          <input v-model="shareUrl" type="text" placeholder="https://pan.quark.cn/s/..." class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono" />
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">监控标题 / 巡检频率(分钟)</label>
          <div class="flex gap-2">
            <input v-model="title" type="text" placeholder="任务名称" class="flex-1 px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
            <input v-model.number="intervalMinutes" type="number" min="5" class="w-20 px-2.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" />
          </div>
        </div>
      </div>
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div class="flex gap-4 text-xs font-bold text-slate-700">
          <label class="inline-flex items-center gap-1.5 cursor-pointer"><input v-model="alertOnExpire" type="checkbox" class="rounded text-blue-600" /> 失效立刻发通知告警</label>
        </div>
        <button type="button" data-testid="submit-create-monitor-btn" class="px-5 py-2 rounded-xl bg-blue-600 text-white font-bold text-xs" @click="handleCreate">
          保存并开始监控
        </button>
      </div>
    </section>

    <!-- Monitors List -->
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div
        v-for="mon in monitors"
        :key="mon.id"
        class="studio-card p-5 space-y-3"
        :class="mon.latestStatus === 'expired' ? 'border-2 border-rose-300 bg-rose-50/25' : ''"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="px-2 py-0.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1"
                :class="mon.latestStatus === 'expired' ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-800'"
              >
                <AlertTriangle v-if="mon.latestStatus === 'expired'" class="w-3 h-3" />
                <CheckCircle2 v-else class="w-3 h-3" />
                {{ mon.latestStatus === 'expired' ? '失效告警' : '存活正常' }}
              </span>
              <span class="px-2 py-0.5 rounded border text-[11px] font-bold" :class="[DRIVE_MAP[mon.driveType]?.badgeBg, DRIVE_MAP[mon.driveType]?.badgeText]">
                {{ DRIVE_MAP[mon.driveType]?.shortName }}
              </span>
              <span class="text-[11px] text-slate-400">每 {{ mon.checkIntervalMinutes }} 分钟</span>
            </div>
            <h3 class="font-extrabold text-slate-900 text-base truncate">{{ mon.title }}</h3>
            <div class="text-xs font-mono text-blue-700 truncate">{{ mon.shareUrl }}</div>
          </div>
          <Activity class="w-5 h-5 text-blue-500 shrink-0" />
        </div>

        <div class="grid grid-cols-3 gap-2 rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 text-center items-center">
          <div>
            <div class="text-[11px] text-slate-400 flex items-center justify-center gap-1"><Eye class="w-3 h-3" /> 浏览量</div>
            <template v-if="isQuarkNoOfficialViews(mon)">
              <div class="text-xs font-bold text-slate-500 mt-1 leading-tight">官方不统计</div>
              <div class="text-[10px] text-slate-400 leading-tight mt-0.5">夸克仅统计转存</div>
            </template>
            <div v-else class="text-lg font-extrabold text-slate-900">{{ mon.latestViews }}</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400 flex items-center justify-center gap-1"><Download class="w-3 h-3" /> 转存量</div>
            <div class="text-lg font-extrabold text-blue-700">{{ mon.latestSaves }}</div>
          </div>
          <div>
            <div class="text-[11px] text-slate-400">巡检次数</div>
            <div class="text-lg font-extrabold text-emerald-700">{{ mon.history.length }}</div>
          </div>
        </div>

        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-[11px] text-slate-400">上次巡检：{{ formatTimeAgo(mon.lastCheckedAt) }}</span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              :data-testid="`check-monitor-${mon.id}`"
              :disabled="checkingId === mon.id"
              class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1"
              @click="handleCheck(mon)"
            >
              <Loader2 v-if="checkingId === mon.id" class="w-3.5 h-3.5 animate-spin" />
              <RefreshCw v-else class="w-3.5 h-3.5" />
              立即巡检
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs inline-flex items-center gap-1"
              @click="detailMonitor = mon"
            >
              <BarChart3 class="w-3.5 h-3.5" />
              趋势详情
            </button>
            <button type="button" class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-600" @click="toggleStatus(mon)">
              <Pause v-if="mon.status === 'active'" class="w-3.5 h-3.5" />
              <Play v-else class="w-3.5 h-3.5" />
            </button>
            <button type="button" class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-400 hover:text-rose-600" @click="handleDelete(mon.id)">
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- MonitorDetail Modal -->
    <div v-if="detailMonitor" data-testid="monitor-detail-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="detailMonitor = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base truncate">监控趋势与告警详情</h3>
            <p class="text-xs text-slate-300 truncate mt-0.5">{{ detailMonitor.title }}</p>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭监控详情弹窗"
            @click="detailMonitor = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>

        <div class="panlema-modal-body p-4 sm:p-6 space-y-5">
          <!-- Bar Trend Visualizer -->
          <div class="space-y-2">
            <div class="text-xs font-extrabold text-slate-700">历史转存量与浏览量变化</div>
            <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3.5 sm:p-4 space-y-2.5">
              <div v-for="(pt, idx) in detailMonitor.history" :key="idx" class="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 text-xs">
                <div class="flex items-center justify-between sm:contents">
                  <span class="sm:w-24 text-slate-400 shrink-0">{{ formatTimeAgo(pt.timestamp) }}</span>
                  <span class="sm:hidden font-bold text-slate-700">
                    {{ isQuarkNoOfficialViews(detailMonitor) ? `累计转存 ${pt.saves} 次（夸克官方不统计浏览）` : `浏览 ${pt.views} / 转存 ${pt.saves}` }}
                  </span>
                </div>
                <div class="flex-1 h-2.5 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    class="h-full rounded-full"
                    :class="pt.status === 'expired' ? 'bg-rose-500' : 'bg-blue-600'"
                    :style="{ width: `${Math.min(100, Math.max(8, Math.round((pt.saves / Math.max(1, detailMonitor.latestSaves)) * 100)))}%` }"
                  />
                </div>
                <span class="hidden sm:inline w-48 text-right font-bold text-slate-700 shrink-0">
                  {{ isQuarkNoOfficialViews(detailMonitor) ? `转存 ${pt.saves} 次（官方无浏览量）` : `浏览 ${pt.views} / 转存 ${pt.saves}` }}
                </span>
              </div>
            </div>
          </div>

          <!-- Alerts Log -->
          <div class="space-y-2">
            <div class="text-xs font-extrabold text-slate-700">告警与巡检日志（{{ detailMonitor.alerts.length }}）</div>
            <div class="space-y-1.5">
              <div
                v-for="al in detailMonitor.alerts"
                :key="al.id"
                class="rounded-xl px-3.5 py-2.5 text-xs border"
                :class="al.level === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800 font-bold' : 'bg-[#FAF9F6] border-[#EAE6DF] text-slate-700'"
              >
                <div>{{ al.message }}</div>
                <div class="text-[11px] opacity-70 mt-0.5">{{ formatTimeAgo(al.timestamp) }}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="detailMonitor = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
