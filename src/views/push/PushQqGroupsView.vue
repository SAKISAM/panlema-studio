<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type {
  PromoTemplate,
  PushDraftPayload,
  PushQqGroup,
  PushQqGroupLog,
  PushQqGroupTask,
  ShareRecord,
} from '@shared/types';
import { api } from '@/api/client';
import { pushApi } from '@/api/pushClient';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Copy,
  CheckCircle2,
  Plus,
  Trash2,
  ExternalLink,
  MessageSquare,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Send,
  Sparkles,
  ScrollText,
  Image as ImageIcon,
  Wrench,
} from 'lucide-vue-next';

const props = defineProps<{
  incomingDraft?: PushDraftPayload | null;
}>();

const emit = defineEmits<{
  (e: 'consumedDraft'): void;
}>();

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode } = useWorkspaceMode();
const isAndroidApp = computed(() => isAndroidNative());

// Step 1: Resource & QQ short message
const shares = ref<ShareRecord[]>([]);
const selectedShareId = ref('');
const resourceTitle = ref('');
const shareUrl = ref('');
const passcode = ref('');
const messageText = ref('');
const imageTemplates = ref<PromoTemplate[]>([]);

// Step 2: Simple memo-style group checklist
const groups = ref<PushQqGroup[]>([]);
const checkedGroupIds = ref<string[]>([]);
const newGroupName = ref('');
const addingGroup = ref(false);
const showAddGroupInput = ref(false);

// Step 3: Copy + Open QQ + Check-in state
const copiedOnce = ref(false);
const sentTodayIds = ref<Record<string, boolean>>({});
const logs = ref<PushQqGroupLog[]>([]);
const checkingInId = ref('');

// Advanced collapsed section (NapCat / OneBot)
const showAdvancedBot = ref(false);
const botTasks = ref<PushQqGroupTask[]>([]);
const syncingBot = ref(false);
const sendingBotTaskId = ref('');

const checkedGroups = computed(() =>
  groups.value.filter((g) => checkedGroupIds.value.includes(g.id))
);

const completedCheckedCount = computed(() =>
  checkedGroups.value.filter((g) => sentTodayIds.value[g.id]).length
);

const progressPercent = computed(() => {
  if (checkedGroups.value.length === 0) return 0;
  return Math.round((completedCheckedCount.value / checkedGroups.value.length) * 100);
});

const todayLogCount = computed(() => {
  const today = new Date().toISOString().slice(0, 10);
  return logs.value.filter((l) => l.status === 'success' && String(l.createdAt || '').startsWith(today)).length;
});

function buildQqMessage(titleVal: string, urlVal: string, codeVal: string) {
  const cleanTitle = titleVal.trim() || '精选纯净网盘资源';
  const cleanUrl = urlVal.trim();
  const cleanCode = codeVal.trim();
  if (!cleanUrl) {
    return `📢 群友福利上新啦！《${cleanTitle}》\n✅ 已清广告无水印，先存防失效～`;
  }
  return `📢 群友福利上新啦！《${cleanTitle}》\n🔗 链接：${cleanUrl}${cleanCode ? `  提取码：${cleanCode}` : ''}\n✅ 已清理广告并测活有效，建议先转存到自己网盘！`;
}

function applyShare(sh: ShareRecord) {
  selectedShareId.value = sh.id;
  resourceTitle.value = sh.title;
  shareUrl.value = sh.shareUrl;
  passcode.value = sh.passcode || '';
  messageText.value = buildQqMessage(sh.title, sh.shareUrl, sh.passcode || '');
  sentTodayIds.value = {};
  copiedOnce.value = false;
}

function onSelectShareChange(ev: Event) {
  const id = (ev.target as HTMLSelectElement).value;
  const hit = shares.value.find((s) => s.id === id);
  if (hit) applyShare(hit);
}

watch(
  () => props.incomingDraft,
  (draft) => {
    if (!draft) return;
    resourceTitle.value = draft.title || '合集精选资源';
    shareUrl.value = draft.shareUrl || '';
    passcode.value = draft.passcode || '';
    messageText.value =
      draft.content && draft.content.trim()
        ? draft.content.trim()
        : buildQqMessage(resourceTitle.value, shareUrl.value, passcode.value);
    sentTodayIds.value = {};
    copiedOnce.value = false;
    toast.success(`已自动装填「${resourceTitle.value}」到 QQ 群极速群发！`);
    emit('consumedDraft');
  },
  { immediate: true }
);

async function loadData() {
  try {
    const [, shRes, gRes, lRes, tRes, setRes] = await Promise.all([
      refreshWorkspaceMode(),
      api.getShares(),
      pushApi.getQqGroups(true),
      pushApi.getQqGroupLogs(),
      pushApi.getQqGroupTasks(),
      api.getSettings(),
    ]);
    shares.value = (hideDemoData.value ? shRes.shares.filter((s) => !s.isSandbox) : shRes.shares).slice(0, 20);
    groups.value = gRes.groups;
    logs.value = lRes.logs;
    botTasks.value = tRes.tasks;
    imageTemplates.value = (setRes.settings.promoTemplates || []).filter(
      (t) => t.type === 'image' && t.imageAssetId
    );

    if (checkedGroupIds.value.length === 0 && groups.value.length > 0) {
      checkedGroupIds.value = groups.value.slice(0, 4).map((g) => g.id);
    }

    if (!props.incomingDraft && !messageText.value) {
      if (shares.value.length > 0) {
        const best = shares.value.find((s) => s.status !== 'expired') || shares.value[0];
        applyShare(best);
      } else {
        resourceTitle.value = '最新4K精选纯净资源合集';
        shareUrl.value = 'https://pan.quark.cn/s/studio4k88a1';
        passcode.value = '8866';
        messageText.value = buildQqMessage(resourceTitle.value, shareUrl.value, passcode.value);
      }
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

function toggleGroupCheck(id: string) {
  if (checkedGroupIds.value.includes(id)) {
    checkedGroupIds.value = checkedGroupIds.value.filter((x) => x !== id);
  } else {
    checkedGroupIds.value = [...checkedGroupIds.value, id];
  }
}

async function handleAddManualGroup() {
  const name = newGroupName.value.trim();
  if (!name) {
    toast.error('输个群名就行，例如：2026考研资料1群');
    return;
  }
  addingGroup.value = true;
  try {
    const res = await pushApi.addManualQqGroup(name);
    groups.value = [res.group, ...groups.value];
    if (!checkedGroupIds.value.includes(res.group.id)) {
      checkedGroupIds.value = [res.group.id, ...checkedGroupIds.value];
    }
    newGroupName.value = '';
    showAddGroupInput.value = false;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    addingGroup.value = false;
  }
}

async function handleDeleteGroup(g: PushQqGroup) {
  await pushApi.deleteQqGroup(g.id);
  groups.value = groups.value.filter((x) => x.id !== g.id);
  checkedGroupIds.value = checkedGroupIds.value.filter((x) => x !== g.id);
  toast.success(`已移除「${g.groupName}」`);
}

async function handleCopyMessage() {
  const text = messageText.value.trim();
  if (!text) {
    toast.error('请先选一条资源或写好要发的群消息');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  copiedOnce.value = true;
  toast.success('✅ 已复制群消息！现在点「打开 QQ 粘贴发送」，发完一个群就点一下旁边的「✓ 已发」打卡！');
}

function handleOpenQq() {
  if (!copiedOnce.value && messageText.value.trim()) {
    void handleCopyMessage();
  }
  // Try launching QQ client safely via hidden iframe without leaving SPA
  try {
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = 'tencent://message/';
    document.body.appendChild(iframe);
    setTimeout(() => iframe.remove(), 1200);
  } catch {
    // ignore
  }
  toast.info('已为你唤起 QQ！若未自动弹起，直接切到 QQ 聊天窗口 Ctrl+V / Cmd+V 粘贴发送即可～');
}

async function handleCheckinSent(g: PushQqGroup) {
  checkingInId.value = g.id;
  try {
    const res = await pushApi.checkinQqGroupSend({
      groupId: g.groupId,
      groupName: g.groupName,
      title: resourceTitle.value.trim() || 'QQ群资源分享',
      messagePreview: messageText.value.trim().slice(0, 140),
    });
    sentTodayIds.value[g.id] = true;
    logs.value = [res.log, ...logs.value];
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    checkingInId.value = '';
  }
}

// Advanced NapCat/OneBot helpers (collapsed by default)
async function handleSyncBotGroups() {
  syncingBot.value = true;
  try {
    const res = await pushApi.syncQqGroups();
    if (res.ok) toast.success(res.message);
    else toast.info(res.message);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    syncingBot.value = false;
  }
}

async function handleBotSendOne(task: PushQqGroupTask) {
  sendingBotTaskId.value = task.id;
  try {
    const res = await pushApi.sendOneQqGroupTask(task.id);
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    sendingBotTaskId.value = '';
  }
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="push-qq-groups-view">
    <div
      v-if="isAndroidApp"
      class="rounded-2xl bg-[#EEF4FF] border border-[#BFDBFE] p-4 text-xs sm:text-sm text-[#1F2437] leading-relaxed"
    >
      <strong class="text-[#1254CC]">📱 安卓手机端提示：</strong>
      上方「3 步复制转发 + 打卡」可在手机直接顺畅使用；底部的本地 QQ 机器人属于电脑桌面端配套能力，手机端无需配置。
    </div>

    <PageGuideBanner
      page-key="push_qq_groups"
      purpose="极致简单的 3 步 QQ 群极速群发：不需要懂任何协议、端口或机器人 Token！像微信备忘录一样记几个群名，一键复制消息 → 跳 QQ 粘贴发群 → 点「✓ 已发」打卡计数！"
      :steps="['第 1 步：选一条刚转链好的新资源，自动拼出高转化 QQ 群短消息', '第 2 步：像备忘录一样点「+ 记一个群名」勾选今天要发的群', '第 3 步：点大按钮「一键复制」→「打开 QQ 粘贴发送」，发完一个群点一下「✓ 已发」打卡']"
    />

    <!-- Simple Friendly Header -->
    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-xs font-extrabold mb-1.5">
          <MessageSquare class="w-3.5 h-3.5" />
          零配置 · 10 秒上手 · 0 封号风控
        </div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">💬 QQ 群极速群发（3 步傻瓜版）</h1>
        <p class="text-sm text-slate-500 mt-1">
          今日累计已发 <strong>{{ todayLogCount }}</strong> 次 · 本轮勾选进度 <strong>{{ completedCheckedCount }}/{{ checkedGroups.length }}</strong> 个群
        </p>
      </div>
    </div>

    <!-- Step 1: Pick Resource & Auto Short Message -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">1</span>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">选要发的资源（自动拼好 QQ 群短消息）</h2>
        </div>
        <button
          type="button"
          class="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1"
          @click="messageText = buildQqMessage(resourceTitle, shareUrl, passcode)"
        >
          <Sparkles class="w-3.5 h-3.5" /> 重新生成高转化短消息
        </button>
      </div>

      <div v-if="shares.length > 0" class="space-y-1.5">
        <label class="block text-xs font-bold text-slate-600">点一下导入刚转链好的新链接</label>
        <select
          :value="selectedShareId"
          data-testid="qq-simple-share-select"
          class="w-full px-3.5 py-2.5 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] text-sm font-semibold text-slate-800"
          @change="onSelectShareChange"
        >
          <option v-for="s in shares" :key="s.id" :value="s.id">
            [{{ DRIVE_MAP[s.driveType]?.shortName || s.driveType }}] {{ s.title }} {{ s.passcode ? `· 提取码:${s.passcode}` : '' }}
          </option>
        </select>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1">将要发送到 QQ 群的消息（可直接修改）</label>
        <textarea
          v-model="messageText"
          data-testid="qq-simple-message-input"
          rows="4"
          class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-3.5 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      </div>

      <div v-if="imageTemplates.length > 0" class="rounded-2xl bg-amber-50/50 border border-amber-200 p-3 flex items-center gap-3">
        <img
          :src="imageTemplates[0].imageUrl || `/api/promo/assets/${imageTemplates[0].imageAssetId}`"
          :alt="imageTemplates[0].fileName"
          class="w-12 h-12 rounded-xl object-cover border border-amber-300 bg-white shrink-0"
        />
        <div class="text-xs min-w-0 flex-1">
          <div class="font-bold text-amber-900 flex items-center gap-1">
            <ImageIcon class="w-3.5 h-3.5" /> 可选附带推广图：{{ imageTemplates[0].fileName }}
          </div>
          <div class="text-[11px] text-amber-800/80">群发文字的同时可顺手发这张二维码/海报图提升进群转化。</div>
        </div>
      </div>
    </section>

    <!-- Step 2: Memo-Style Group Checklist -->
    <section class="studio-card p-5 sm:p-6 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="w-7 h-7 rounded-xl bg-blue-600 text-white text-sm font-extrabold flex items-center justify-center">2</span>
          <h2 class="text-base sm:text-lg font-extrabold text-slate-900">勾要发的群清单（不用填群号/端口/Token！）</h2>
        </div>
        <button
          type="button"
          data-testid="qq-add-memo-group-toggle"
          class="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs inline-flex items-center gap-1 shadow-sm"
          @click="showAddGroupInput = !showAddGroupInput"
        >
          <Plus class="w-4 h-4" /> + 记一个群名
        </button>
      </div>

      <!-- Inline Quick Add Group Memo -->
      <div v-if="showAddGroupInput" class="rounded-2xl bg-blue-50/60 border border-blue-200 p-3.5 flex flex-col sm:flex-row gap-2">
        <input
          v-model="newGroupName"
          data-testid="qq-memo-group-name-input"
          type="text"
          placeholder="像备忘录一样输个群名，例如：2026考研资料1群、4K电影福利群..."
          class="flex-1 px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold"
          @keyup.enter="handleAddManualGroup"
        />
        <button
          type="button"
          data-testid="qq-memo-group-save-btn"
          :disabled="addingGroup"
          class="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs shrink-0"
          @click="handleAddManualGroup"
        >
          {{ addingGroup ? '保存中...' : '保存群名' }}
        </button>
      </div>

      <!-- Step 3: Oversized Copy & Launch QQ Buttons -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <button
          type="button"
          data-testid="qq-step1-copy-btn"
          class="py-4 px-5 rounded-2xl font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.99]"
          :class="
            copiedOnce
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
              : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-blue-600/25'
          "
          @click="handleCopyMessage"
        >
          <CheckCircle2 v-if="copiedOnce" class="w-5 h-5" />
          <Copy v-else class="w-5 h-5" />
          {{ copiedOnce ? '✅ 已复制群消息（可点此再复制）' : '📋 第 1 步：一键复制群消息' }}
        </button>

        <button
          type="button"
          data-testid="qq-step2-open-btn"
          class="py-4 px-5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.99]"
          @click="handleOpenQq"
        >
          <ExternalLink class="w-5 h-5 text-amber-300" />
          💬 第 2 步：打开 QQ 粘贴发送
        </button>
      </div>

      <!-- Progress Bar -->
      <div v-if="checkedGroups.length > 0" class="space-y-1.5 pt-1">
        <div class="flex items-center justify-between text-xs font-bold">
          <span class="text-slate-600">第 3 步 · 每发完一个群点右侧「✓ 已发」打卡防漏发：</span>
          <span class="text-emerald-700">{{ completedCheckedCount }} / {{ checkedGroups.length }} 已发 ({{ progressPercent }}%)</span>
        </div>
        <div class="h-2.5 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full bg-emerald-500 rounded-full transition-all duration-300" :style="{ width: `${progressPercent}%` }" />
        </div>
      </div>

      <!-- Checklist Cards -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="qq-simple-group-list">
        <div
          v-for="g in groups"
          :key="g.id"
          class="rounded-2xl border-2 p-3.5 flex items-center justify-between gap-2.5 transition"
          :class="
            sentTodayIds[g.id]
              ? 'border-emerald-400 bg-emerald-50/60'
              : checkedGroupIds.includes(g.id)
              ? 'border-blue-400 bg-blue-50/35'
              : 'border-[#EAE6DF] bg-[#FAF9F6] opacity-75'
          "
        >
          <label class="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
            <input
              type="checkbox"
              :checked="checkedGroupIds.includes(g.id)"
              class="w-4 h-4 rounded text-blue-600"
              @change="toggleGroupCheck(g.id)"
            />
            <div class="min-w-0">
              <div class="font-extrabold text-sm text-slate-900 truncate">{{ g.groupName }}</div>
              <div class="text-[11px] text-slate-400">
                {{ sentTodayIds[g.id] ? '✅ 本轮已发送并打卡' : '勾选后粘贴发送' }}
              </div>
            </div>
          </label>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :data-testid="`qq-checkin-${g.id}`"
              :disabled="checkingInId === g.id"
              class="px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1 transition"
              :class="
                sentTodayIds[g.id]
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white hover:bg-emerald-600 hover:text-white border border-emerald-300 text-emerald-700'
              "
              @click="handleCheckinSent(g)"
            >
              <CheckCircle2 class="w-3.5 h-3.5" />
              {{ sentTodayIds[g.id] ? '✓ 已发' : '✓ 标为已发' }}
            </button>
            <button
              type="button"
              class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
              title="移除此群"
              @click="handleDeleteGroup(g)"
            >
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Recent Check-in & Send History -->
    <section class="studio-card p-5 space-y-3" data-testid="qq-group-logs-list">
      <h2 class="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
        <ScrollText class="w-4 h-4 text-blue-600" />
        最近群发打卡记录（{{ logs.length }} 条）
      </h2>
      <div class="divide-y divide-[#F0ECE4] max-h-56 overflow-y-auto">
        <div v-if="logs.length === 0" class="py-6 text-center text-xs text-slate-400">暂无打卡记录，发完一个群点「✓ 标为已发」自动记录</div>
        <div v-for="log in logs" :key="log.id" class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <CheckCircle2 class="w-4 h-4 text-emerald-500 shrink-0" />
            <span class="font-bold text-blue-700 shrink-0">{{ log.groupName }}</span>
            <span class="font-bold text-slate-900 truncate">{{ log.title }}</span>
            <span class="text-slate-400 truncate hidden md:inline">· {{ log.detail }}</span>
          </div>
          <span class="text-[11px] text-slate-400 shrink-0">{{ formatTimeAgo(log.createdAt) }}</span>
        </div>
      </div>
    </section>

    <!-- Collapsed by default: Advanced Auto Bot (NapCat / OneBot) -->
    <section class="studio-card p-5 space-y-4 border-dashed border-[#DFDBD2]" data-testid="qq-advanced-bot-section">
      <button
        type="button"
        data-testid="toggle-advanced-qq-bot-btn"
        class="w-full flex items-center justify-between gap-2 text-left"
        @click="showAdvancedBot = !showAdvancedBot"
      >
        <div class="flex items-center gap-2">
          <Wrench class="w-4 h-4 text-slate-500" />
          <div>
            <div class="font-extrabold text-sm text-slate-800">进阶：自动机器人推送（NapCat / OneBot v11 · 默认收起）</div>
            <div class="text-[11px] text-slate-500">普通用户完全无需打开；仅当你本机已部署 NapCat/OneBot 自动机器人时展开使用。</div>
          </div>
        </div>
        <ChevronDown v-if="showAdvancedBot" class="w-4 h-4 text-slate-500 shrink-0" />
        <ChevronRight v-else class="w-4 h-4 text-slate-500 shrink-0" />
      </button>

      <div v-if="showAdvancedBot" class="space-y-4 pt-3 border-t border-[#F0ECE4]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs text-slate-600">
            已连接 OneBot HTTP (默认 <code>http://127.0.0.1:3000</code>) 时，可一键同步群列表并执行定时/立即推送。
          </div>
          <button
            type="button"
            data-testid="sync-qq-groups-btn"
            :disabled="syncingBot"
            class="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
            @click="handleSyncBotGroups"
          >
            <RefreshCw class="w-3.5 h-3.5" :class="syncingBot ? 'animate-spin' : ''" />
            从 OneBot 同步群列表
          </button>
        </div>

        <div class="space-y-2.5" data-testid="qq-group-tasks-list">
          <div v-for="task in botTasks" :key="task.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div class="space-y-0.5">
              <div class="font-extrabold text-slate-900">{{ task.name }} · {{ task.groupName }}</div>
              <div class="text-slate-500">时间点：{{ task.scheduleTimes.join(' / ') }} · 累计已推 {{ task.sentCount }} 条</div>
            </div>
            <button
              type="button"
              :data-testid="`qq-send-one-${task.id}`"
              :disabled="sendingBotTaskId === task.id"
              class="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1"
              @click="handleBotSendOne(task)"
            >
              <Send class="w-3.5 h-3.5" /> 立即机器人发送一条
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
