<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type {
  PushAccount,
  PushBulkSendCampaign,
  PushBulkSendItem,
  PushQqGroup,
  PushResource,
  PushRunMode,
} from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Megaphone,
  Send,
  History,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Eye,
  Trash2,
  X,
} from 'lucide-vue-next';

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();

const resources = ref<PushResource[]>([]);
const qqGroups = ref<PushQqGroup[]>([]);
const accounts = ref<PushAccount[]>([]);
const campaigns = ref<PushBulkSendCampaign[]>([]);

// Workbench selection
const campaignName = ref('');
const runMode = ref<PushRunMode>('dry_run');
const intervalSeconds = ref(12);
const templateText = ref('📢 精选资源上新：{title}\n🔗 {url}  提取码：{passcode}\n（已测活绿灯有效，建议先存再看）');
const selectedResourceIds = ref<string[]>([]);
const selectedTargets = ref<Array<{ type: 'qq_group' | 'platform_account'; id: string; name: string }>>([]);
const sending = ref(false);

// Detail modal & Resource traceability
const detailCampaign = ref<PushBulkSendCampaign | null>(null);
const traceResourceId = ref('');
const traceItems = ref<PushBulkSendItem[]>([]);

watch(hideDemoData, () => {
  void loadData();
});

async function loadData() {
  try {
    const [, rRes, qRes, aRes, cRes] = await Promise.all([
      refreshWorkspaceMode(),
      pushApi.getResources(),
      pushApi.getQqGroups(true),
      pushApi.getAccounts(),
      pushApi.getBulkSends(),
    ]);
    resources.value = rRes.resources;
    qqGroups.value = qRes.groups;
    accounts.value = hideDemoData.value
      ? aRes.accounts.filter((a) => a.mode === 'real')
      : aRes.accounts;
    campaigns.value = hideDemoData.value
      ? cRes.campaigns.filter((c) => c.mode === 'real')
      : cRes.campaigns;

    if (selectedResourceIds.value.length === 0 && resources.value.length > 0) {
      selectedResourceIds.value = resources.value.slice(0, 2).map((r) => r.id);
    }
    if (selectedTargets.value.length === 0 && qqGroups.value.length > 0) {
      selectedTargets.value = qqGroups.value.slice(0, 2).map((g) => ({
        type: 'qq_group',
        id: g.groupId,
        name: g.groupName,
      }));
    }
    if (!traceResourceId.value && resources.value.length > 0) {
      traceResourceId.value = resources.value[0].id;
      await loadResourceTrace(traceResourceId.value);
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

function toggleResource(id: string) {
  if (selectedResourceIds.value.includes(id)) {
    selectedResourceIds.value = selectedResourceIds.value.filter((x) => x !== id);
  } else {
    selectedResourceIds.value = [...selectedResourceIds.value, id];
  }
}

function isTargetSelected(type: 'qq_group' | 'platform_account', id: string) {
  return selectedTargets.value.some((t) => t.type === type && t.id === id);
}

function toggleTarget(type: 'qq_group' | 'platform_account', id: string, name: string) {
  if (isTargetSelected(type, id)) {
    selectedTargets.value = selectedTargets.value.filter((t) => !(t.type === type && t.id === id));
  } else {
    selectedTargets.value = [...selectedTargets.value, { type, id, name }];
  }
}

async function handleLaunchBulkSend() {
  if (selectedResourceIds.value.length === 0) {
    toast.error('请至少勾选 1 条待群发资源');
    return;
  }
  if (selectedTargets.value.length === 0) {
    toast.error('请至少勾选 1 个目标 QQ 群或分发渠道');
    return;
  }
  sending.value = true;
  try {
    const res = await pushApi.createBulkSend({
      name: campaignName.value.trim() || `批量群发（${selectedResourceIds.value.length} 资源 × ${selectedTargets.value.length} 渠道）`,
      mode: runMode.value,
      intervalSeconds: intervalSeconds.value,
      resourceIds: selectedResourceIds.value,
      targetGroups: selectedTargets.value,
      templateText: templateText.value,
    });
    toast.success(res.message);
    detailCampaign.value = res.campaign;
    campaignName.value = '';
    await loadData();
    if (traceResourceId.value) await loadResourceTrace(traceResourceId.value);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    sending.value = false;
  }
}

async function openDetail(id: string) {
  const res = await pushApi.getBulkSendDetail(id);
  detailCampaign.value = res.campaign;
}

async function loadResourceTrace(resId: string) {
  traceResourceId.value = resId;
  if (!resId) {
    traceItems.value = [];
    return;
  }
  const res = await pushApi.getBulkSendsByResource(resId);
  traceItems.value = res.items;
}

async function handleDeleteCampaign(id: string) {
  await pushApi.deleteBulkSend(id);
  campaigns.value = campaigns.value.filter((c) => c.id !== id);
  toast.success('已删除该批量群发记录');
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-bulk-sends-view">
    <PageGuideBanner
      page-key="push_bulk_sends"
      purpose="独立批量群发工作台与历史追溯：一次勾选多条资源 + 多个 QQ 群/多平台渠道，设定防刷屏间隔发起一次性批量群发，并支持按来源资源追溯全部历史群发记录！"
      :steps="['左侧勾选多条待发资源，右侧勾选多个目标 QQ 群或平台渠道', '设置防刷屏间隔秒数与演练/实发模式，点「立即发起批量群发」', '在下方查看每次群发进度、成功/失败明细，或按来源资源一键追溯历史发过哪些群']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">批量群发与群发记录</h1>
      <p class="text-sm text-slate-500 mt-1">多资源 × 多 QQ 群/多渠道一次性并发投递，完整记录每一条送达结果与来源追溯。</p>
    </div>

    <!-- Bulk Send Workbench -->
    <section class="studio-card p-5 space-y-5">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- Step 1: Select Multiple Resources -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <h2 class="font-extrabold text-sm text-slate-900">1. 勾选待群发资源（已选 {{ selectedResourceIds.length }}）</h2>
          </div>
          <div class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            <label
              v-for="r in resources"
              :key="r.id"
              class="flex items-center gap-2.5 p-2.5 rounded-xl border text-xs cursor-pointer transition"
              :class="selectedResourceIds.includes(r.id) ? 'border-blue-500 bg-blue-50/45' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
            >
              <input type="checkbox" :checked="selectedResourceIds.includes(r.id)" class="rounded text-blue-600" @change="toggleResource(r.id)" />
              <div class="min-w-0 flex-1">
                <div class="font-bold text-slate-900 truncate">{{ r.customTitle || r.title }}</div>
                <div class="text-[11px] text-slate-500 font-mono truncate">{{ r.category }} · {{ r.shareUrl }}</div>
              </div>
            </label>
          </div>
        </div>

        <!-- Step 2: Select Target QQ Groups & Channels -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <h2 class="font-extrabold text-sm text-slate-900">2. 勾选目标 QQ 群 / 渠道（已选 {{ selectedTargets.length }}）</h2>
          </div>
          <div class="space-y-2 max-h-56 overflow-y-auto pr-1">
            <div class="text-[11px] font-bold text-slate-400">有效 QQ 群</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <label
                v-for="g in qqGroups"
                :key="g.id"
                class="flex items-center gap-2 p-2 rounded-xl border text-xs cursor-pointer"
                :class="isTargetSelected('qq_group', g.groupId) ? 'border-blue-500 bg-blue-50/45' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
              >
                <input type="checkbox" :checked="isTargetSelected('qq_group', g.groupId)" class="rounded text-blue-600" @change="toggleTarget('qq_group', g.groupId, g.groupName)" />
                <span class="font-bold truncate">💬 {{ g.groupName }}</span>
              </label>
            </div>

            <div class="text-[11px] font-bold text-slate-400 pt-1">其他分发平台渠道</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <label
                v-for="acc in accounts.filter((a) => a.platform !== 'qq_group')"
                :key="acc.id"
                class="flex items-center gap-2 p-2 rounded-xl border text-xs cursor-pointer"
                :class="isTargetSelected('platform_account', acc.id) ? 'border-indigo-500 bg-indigo-50/45' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
              >
                <input type="checkbox" :checked="isTargetSelected('platform_account', acc.id)" class="rounded text-indigo-600" @change="toggleTarget('platform_account', acc.id, acc.name)" />
                <span class="font-bold truncate">{{ PUSH_PLATFORM_MAP[acc.platform]?.emoji }} {{ acc.name }}</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      <!-- Config & Launch Bar -->
      <div class="pt-4 border-t border-[#F0ECE4] grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div class="sm:col-span-4">
          <label class="block text-xs font-bold text-slate-600 mb-1">本次群发批次名称（可选）</label>
          <input v-model="campaignName" type="text" placeholder="如：周末爆款影视多群联合群发" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
        </div>
        <div class="sm:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1">防刷屏间隔（秒）</label>
          <input v-model.number="intervalSeconds" type="number" min="2" max="120" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono font-bold" />
        </div>
        <div class="sm:col-span-2">
          <label class="block text-xs font-bold text-slate-600 mb-1">发送模式</label>
          <select v-model="runMode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
            <option value="dry_run">🧪 演练试跑</option>
            <option value="real">🚀 真实群发</option>
          </select>
        </div>
        <div class="sm:col-span-4">
          <button
            type="button"
            data-testid="launch-bulk-send-btn"
            :disabled="sending"
            class="w-full py-2.5 px-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
            @click="handleLaunchBulkSend"
          >
            <Loader2 v-if="sending" class="w-4 h-4 animate-spin" />
            <Megaphone v-else class="w-4 h-4" />
            立即发起批量群发（共 {{ selectedResourceIds.length * selectedTargets.length }} 条）
          </button>
        </div>
      </div>
    </section>

    <!-- Campaigns History + Source Resource Traceability -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <section class="lg:col-span-7 studio-card p-5 space-y-3" data-testid="bulk-sends-history">
        <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-1.5">
          <Send class="w-4 h-4 text-blue-600" />
          批量群发批次记录（{{ campaigns.length }}）
        </h2>
        <div class="space-y-2.5">
          <div v-for="c in campaigns" :key="c.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-2 text-xs">
            <div class="flex items-center justify-between gap-2">
              <div class="font-extrabold text-slate-900">{{ c.name }}</div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" class="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-bold inline-flex items-center gap-1" @click="openDetail(c.id)">
                  <Eye class="w-3.5 h-3.5" /> 明细
                </button>
                <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleDeleteCampaign(c.id)">
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div class="h-2 rounded-full bg-slate-200 overflow-hidden">
              <div class="h-full bg-emerald-500 rounded-full" :style="{ width: `${c.totalCount ? Math.round((c.sentCount / c.totalCount) * 100) : 100}%` }" />
            </div>
            <div class="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span>进度 {{ c.sentCount }}/{{ c.totalCount }}</span>
              <span class="text-emerald-700 font-bold">成功 {{ c.successCount }}</span>
              <span v-if="c.failedCount > 0" class="text-rose-600 font-bold">失败 {{ c.failedCount }}</span>
              <span>间隔 {{ c.intervalSeconds }}s</span>
              <span>{{ formatTimeAgo(c.createdAt) }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Trace Historical Bulk Sends by Source Resource -->
      <section class="lg:col-span-5 studio-card p-5 space-y-3" data-testid="bulk-resource-trace">
        <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-1.5">
          <History class="w-4 h-4 text-indigo-600" />
          按来源资源追溯历史群发
        </h2>
        <select
          :value="traceResourceId"
          class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold"
          @change="loadResourceTrace(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="r in resources" :key="r.id" :value="r.id">{{ r.customTitle || r.title }}</option>
        </select>

        <div class="space-y-2 max-h-72 overflow-y-auto">
          <div v-if="traceItems.length === 0" class="text-xs text-slate-400 py-6 text-center">该资源暂无批量群发历史记录</div>
          <div v-for="item in traceItems" :key="item.id" class="rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] p-2.5 text-xs space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-900 truncate">{{ item.targetName }}</span>
              <span class="inline-flex items-center gap-0.5 text-[11px] font-bold" :class="item.status === 'success' ? 'text-emerald-600' : 'text-rose-600'">
                <CheckCircle2 v-if="item.status === 'success'" class="w-3 h-3" />
                <AlertTriangle v-else class="w-3 h-3" />
                {{ item.status === 'success' ? '送达' : '失败' }}
              </span>
            </div>
            <div class="text-[11px] text-slate-500 truncate">{{ item.detail }}</div>
            <div class="text-[10px] text-slate-400">{{ formatTimeAgo(item.createdAt) }}</div>
          </div>
        </div>
      </section>
    </div>

    <!-- Detail Modal -->
    <div v-if="detailCampaign" data-testid="bulk-send-detail-modal" class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs" @click.self="detailCampaign = null">
      <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
        <div class="panlema-modal-header px-4 sm:px-6 py-3.5 sm:py-4 bg-slate-900 text-white">
          <div class="min-w-0 flex-1">
            <div class="font-extrabold text-sm truncate">批量群发明细 · {{ detailCampaign.name }}</div>
            <div class="text-[11px] text-slate-300 truncate mt-0.5">成功 {{ detailCampaign.successCount }} / 失败 {{ detailCampaign.failedCount }} / 总计 {{ detailCampaign.totalCount }}</div>
          </div>
          <button
            type="button"
            class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
            aria-label="关闭批量群发明细弹窗"
            @click="detailCampaign = null"
          >
            <X class="w-5 h-5 stroke-[2.4]" />
          </button>
        </div>
        <div class="panlema-modal-body p-4 sm:p-5 space-y-2">
          <div v-for="it in detailCampaign.items || []" :key="it.id" class="rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] p-3 text-xs space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-slate-900 truncate min-w-0">{{ it.resourceTitle }} → {{ it.targetName }}</span>
              <span class="font-extrabold shrink-0" :class="it.status === 'success' ? 'text-emerald-600' : 'text-rose-600'">
                {{ it.status === 'success' ? '✓ 成功' : '✗ 失败' }}
              </span>
            </div>
            <div class="text-[11px] text-slate-500 break-words">{{ it.detail }}</div>
          </div>
        </div>
        <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex justify-end">
          <button type="button" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold" @click="detailCampaign = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
