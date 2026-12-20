<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type {
  DriveType,
  PushAccount,
  PushAccountPreset,
  PushDraftPayload,
  PushJob,
  PushMaterial,
  PushResource,
  PushRunMode,
  PushSnippet,
  ShareRecord,
} from '@shared/types';
import { api } from '@/api/client';
import { pushApi } from '@/api/pushClient';
import { PUSH_PLATFORM_MAP } from '@/constants/pushPlatforms';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Send,
  Play,
  Pause,
  XCircle,
  SearchCheck,
  Sparkles,
  FileText,
  FolderHeart,
  Link2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  FlaskConical,
  Rocket,
  BookmarkCheck,
  X,
} from 'lucide-vue-next';

const props = defineProps<{
  incomingDraft?: PushDraftPayload | null;
}>();

const emit = defineEmits<{
  (e: 'consumedDraft'): void;
}>();

const toast = useToast();
const { hideDemoData, refreshWorkspaceMode, toggleShowDemoSandbox } = useWorkspaceMode();

// Composer fields
const title = ref('');
const content = ref('');
const shareUrl = ref('');
const passcode = ref('');
const driveType = ref<DriveType>('quark');
const sourceType = ref('manual');
const sourceId = ref('');
const runMode = ref<PushRunMode>('dry_run');

// Data sources
const accounts = ref<PushAccount[]>([]);
const presets = ref<PushAccountPreset[]>([]);
const snippets = ref<PushSnippet[]>([]);
const shares = ref<ShareRecord[]>([]);
const resources = ref<PushResource[]>([]);
const materials = ref<PushMaterial[]>([]);
const jobs = ref<PushJob[]>([]);

// Selected target accounts & custom board overrides
const selectedAccountIds = ref<string[]>([]);
const boardOverrides = ref<Record<string, string>>({});

// Active job control bar
const activeJob = ref<PushJob | null>(null);
const publishing = ref(false);
const checkingJob = ref(false);

// Quick Import Modal
const importModalTab = ref<'shares' | 'resources' | 'materials' | null>(null);

watch(
  () => props.incomingDraft,
  (draft) => {
    if (!draft) return;
    title.value = draft.title || title.value;
    content.value = draft.content || content.value;
    shareUrl.value = draft.shareUrl || '';
    passcode.value = draft.passcode || '';
    driveType.value = draft.driveType || 'quark';
    sourceType.value = draft.sourceType || 'transfer';
    sourceId.value = draft.sourceId || '';
    toast.success(`已从站内联动自动装填「${draft.title || '新分享资源'}」，勾选平台后即可一键分发！`);
    emit('consumedDraft');
  },
  { immediate: true }
);

const progressPercent = computed(() => {
  if (!activeJob.value || activeJob.value.totalTargets === 0) return 0;
  return Math.round((activeJob.value.completedTargets / activeJob.value.totalTargets) * 100);
});

async function loadAll() {
  try {
    const [, accRes, preRes, snipRes, jobRes, shRes, resRes, matRes] = await Promise.all([
      refreshWorkspaceMode(),
      pushApi.getAccounts(),
      pushApi.getAccountPresets(),
      pushApi.getSnippets(),
      pushApi.getJobs(10),
      api.getShares(),
      pushApi.getResources(),
      pushApi.getMaterials(),
    ]);
    accounts.value = hideDemoData.value
      ? accRes.accounts.filter((a) => a.mode === 'real')
      : accRes.accounts;
    presets.value = preRes.presets;
    snippets.value = snipRes.snippets;
    jobs.value = hideDemoData.value
      ? jobRes.jobs.filter((j) => j.mode === 'real')
      : jobRes.jobs;
    shares.value = hideDemoData.value
      ? shRes.shares.filter((s) => !s.isSandbox)
      : shRes.shares;
    resources.value = resRes.resources;
    materials.value = matRes.materials;
    if (hideDemoData.value && accounts.value.length > 0) {
      runMode.value = 'real';
    }

    // Default board overrides
    for (const a of accounts.value) {
      if (!boardOverrides.value[a.id]) {
        boardOverrides.value[a.id] = a.targetChannel || '';
      }
    }
    if (selectedAccountIds.value.length === 0) {
      selectedAccountIds.value = accounts.value
        .filter((a) => a.status === 'online')
        .slice(0, 3)
        .map((a) => a.id);
    }
    if (!activeJob.value && jobs.value.length > 0) {
      activeJob.value = jobs.value[0];
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

function toggleAccount(id: string) {
  if (selectedAccountIds.value.includes(id)) {
    selectedAccountIds.value = selectedAccountIds.value.filter((x) => x !== id);
  } else {
    selectedAccountIds.value = [...selectedAccountIds.value, id];
  }
}

function applyPreset(preset: PushAccountPreset) {
  const validIds = new Set(accounts.value.map((a) => a.id));
  selectedAccountIds.value = preset.accountIds.filter((id) => validIds.has(id));
  toast.success(`已套用账号快捷预设「${preset.name}」（共 ${selectedAccountIds.value.length} 个平台账号）`);
}

function insertSnippet(snip: PushSnippet) {
  const rendered = snip.content
    .replace(/\{title\}/g, title.value || '精品网盘纯净资源')
    .replace(/\{url\}/g, shareUrl.value || 'https://pan.quark.cn/s/studio4k88a1')
    .replace(/\{passcode\}/g, passcode.value || '8866');
  content.value = content.value.trim() ? `${content.value.trim()}\n\n${rendered}` : rendered;
  toast.success(`已插入常用文案片段「${snip.name}」`);
}

function importFromShare(sh: ShareRecord) {
  title.value = sh.title;
  shareUrl.value = sh.shareUrl;
  passcode.value = sh.passcode;
  driveType.value = sh.driveType;
  sourceType.value = 'share';
  sourceId.value = sh.id;
  const defSnip = snippets.value.find((s) => s.isDefault) || snippets.value[0];
  content.value = defSnip
    ? defSnip.content
        .replace(/\{title\}/g, sh.title)
        .replace(/\{url\}/g, sh.shareUrl)
        .replace(/\{passcode\}/g, sh.passcode || '无需提取码')
    : `🔥【纯净无广告】${sh.title}\n🔗 ${sh.shareUrl}${sh.passcode ? ` 提取码：${sh.passcode}` : ''}`;
  importModalTab.value = null;
  toast.success(`已从「分享管家」导入：${sh.title}`);
}

function importFromResource(r: PushResource) {
  title.value = r.customTitle || r.title;
  shareUrl.value = r.shareUrl;
  passcode.value = r.passcode;
  driveType.value = r.driveType;
  sourceType.value = 'resource';
  sourceId.value = r.id;
  const defSnip = snippets.value.find((s) => s.isDefault) || snippets.value[0];
  content.value = defSnip
    ? defSnip.content
        .replace(/\{title\}/g, r.customTitle || r.title)
        .replace(/\{url\}/g, r.shareUrl)
        .replace(/\{passcode\}/g, r.passcode || '无需提取码')
    : `🔥 ${r.customTitle || r.title}\n🔗 ${r.shareUrl}${r.passcode ? ` 提取码：${r.passcode}` : ''}`;
  importModalTab.value = null;
  toast.success(`已从「分发资源池」导入：${r.customTitle || r.title}`);
}

function importFromMaterial(m: PushMaterial) {
  title.value = m.title;
  shareUrl.value = m.shareUrl;
  passcode.value = m.passcode;
  driveType.value = m.driveType;
  sourceType.value = 'material';
  sourceId.value = m.id;
  content.value = `✅【已测活绿灯有效】${m.title}\n🔗 网盘直达：${m.shareUrl}${m.passcode ? `\n🔑 提取码：${m.passcode}` : ''}\n💡 建议先转存再观看，防和谐防失效～`;
  importModalTab.value = null;
  toast.success(`已从「已验证素材库」导入：${m.title}`);
}

function fillQuickDemo() {
  title.value = '【4K蓝光纯净版】沙丘2 + 星际穿越 IMAX 重制合集（无广告二维码）';
  shareUrl.value = 'https://pan.quark.cn/s/studio4k88a1';
  passcode.value = '8866';
  content.value =
    '🔥【纯净无广告】沙丘2 + 星际穿越 4K IMAX 重制合集\n\n✅ 已自动清理全部推广二维码与多余网址\n👉 夸克直达：https://pan.quark.cn/s/studio4k88a1\n🔑 提取码：8866\n\n💡 建议先转存到自己网盘再观看，防止和谐失效～';
  toast.info('已填入演示发帖内容，点下方「一键发起多平台发帖」立刻试跑！');
}

async function handlePublish(startPaused = false) {
  if (!title.value.trim() || !content.value.trim()) {
    toast.error('请先填写帖子标题和正文（或点「导入资源 / 填入演示内容」）');
    return;
  }
  if (selectedAccountIds.value.length === 0) {
    toast.error('请至少勾选 1 个目标平台账号');
    return;
  }
  publishing.value = true;
  try {
    const res = await pushApi.publishPost({
      title: title.value.trim(),
      content: content.value.trim(),
      shareUrl: shareUrl.value.trim(),
      passcode: passcode.value.trim(),
      driveType: driveType.value,
      mode: runMode.value,
      sourceType: sourceType.value,
      sourceId: sourceId.value,
      startPaused,
      targets: selectedAccountIds.value.map((accId) => ({
        accountId: accId,
        targetBoard: boardOverrides.value[accId] || '',
      })),
    });
    activeJob.value = res.job;
    jobs.value = [res.job, ...jobs.value.filter((j) => j.id !== res.job.id)];
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    publishing.value = false;
  }
}

async function handlePauseJob() {
  if (!activeJob.value) return;
  const res = await pushApi.pauseJob(activeJob.value.id);
  activeJob.value = res.job;
  toast.info(res.message);
}

async function handleResumeJob() {
  if (!activeJob.value) return;
  const res = await pushApi.resumeJob(activeJob.value.id);
  activeJob.value = res.job;
  toast.success(res.message);
}

async function handleCancelJob() {
  if (!activeJob.value) return;
  const res = await pushApi.cancelJob(activeJob.value.id);
  activeJob.value = res.job;
  toast.info(res.message);
}

async function handleCheckJobPosts() {
  if (!activeJob.value) return;
  checkingJob.value = true;
  try {
    const res = await pushApi.checkPost({ jobId: activeJob.value.id });
    if (res.job) activeJob.value = res.job;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    checkingJob.value = false;
  }
}

watch(hideDemoData, () => {
  selectedAccountIds.value = [];
  void loadAll();
});

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-posts-view">
    <PageGuideBanner
      page-key="push_posts"
      purpose="一键多平台发帖与作业控制中心：一次编辑或直接导入网盘资源，同时分发到修罗论坛、QQ频道、微信公众号、微博、百度贴吧与 QQ 群！"
      :steps="['点击「导入资源」或从一键转链/分享管家直接送进来，再点常用文案片段秒填排版', '勾选目标平台账号并确认板块/子频道（可切换 🧪演练试跑 或 🚀真实发送）', '发送后在下方「发帖作业控制栏」实时看进度、暂停/恢复/取消，并一键帖子测活']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">一键发帖与作业控制</h1>
        <p class="text-sm text-slate-500 mt-1">支持 6 大平台同时并发投递、站内资源一键导入、演练/实发双模式切换与发后链接测活。</p>
      </div>

      <!-- Dry-Run vs Real Mode Switch -->
      <div class="flex items-center gap-2 bg-white border border-[#EAE6DF] p-1.5 rounded-2xl shrink-0">
        <button
          type="button"
          data-testid="push-mode-dry-run"
          class="px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition"
          :class="runMode === 'dry_run' ? 'bg-amber-400 text-slate-950 shadow-xs' : 'text-slate-500 hover:text-slate-800'"
          @click="runMode = 'dry_run'"
        >
          <FlaskConical class="w-3.5 h-3.5" />
          🧪 演练试跑模式
        </button>
        <button
          type="button"
          data-testid="push-mode-real"
          class="px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition"
          :class="runMode === 'real' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'"
          @click="runMode = 'real'"
        >
          <Rocket class="w-3.5 h-3.5" />
          🚀 真实发送模式
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <!-- Left: Composer + Quick Imports + Snippets -->
      <section class="lg:col-span-7 studio-card p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-extrabold text-base text-slate-900">1. 编辑发帖内容（支持一键导入站内资源）</h2>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold inline-flex items-center gap-1" @click="importModalTab = 'shares'">
              <Link2 class="w-3.5 h-3.5" /> 分享管家
            </button>
            <button type="button" class="px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1" @click="importModalTab = 'resources'">
              <FolderHeart class="w-3.5 h-3.5" /> 分发资源池
            </button>
            <button type="button" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold inline-flex items-center gap-1" @click="importModalTab = 'materials'">
              <BookmarkCheck class="w-3.5 h-3.5" /> 素材库
            </button>
            <button type="button" data-testid="push-fill-demo-btn" class="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1" @click="fillQuickDemo">
              <Sparkles class="w-3.5 h-3.5" /> 演示内容
            </button>
          </div>
        </div>

        <div class="space-y-3">
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">帖子 / 消息标题</label>
            <input
              v-model="title"
              data-testid="push-post-title-input"
              type="text"
              placeholder="例如：【4K蓝光纯净版】沙丘2 + 星际穿越 IMAX 合集"
              class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div class="sm:col-span-8">
              <label class="block text-xs font-bold text-slate-600 mb-1">携带网盘链接（可选）</label>
              <input
                v-model="shareUrl"
                data-testid="push-post-url-input"
                type="text"
                placeholder="https://pan.quark.cn/s/..."
                class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono"
              />
            </div>
            <div class="sm:col-span-4">
              <label class="block text-xs font-bold text-slate-600 mb-1">提取码</label>
              <input
                v-model="passcode"
                data-testid="push-post-passcode-input"
                type="text"
                placeholder="如 8866"
                class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono"
              />
            </div>
          </div>

          <!-- Snippets quick insert bar -->
          <div class="space-y-1.5">
            <div class="text-xs font-bold text-slate-500 flex items-center gap-1">
              <FileText class="w-3.5 h-3.5 text-indigo-500" />
              点击一键插入常用文案片段（自动替换 {title} / {url} / {passcode}）：
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="s in snippets"
                :key="s.id"
                type="button"
                class="px-2.5 py-1 rounded-full bg-[#FAF9F6] hover:bg-indigo-50 border border-[#EAE6DF] hover:border-indigo-200 text-xs font-bold text-slate-700 transition"
                @click="insertSnippet(s)"
              >
                + {{ s.name }}
              </button>
            </div>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">发帖正文内容</label>
            <textarea
              v-model="content"
              data-testid="push-post-content-input"
              rows="7"
              placeholder="输入要发布到各平台的图文正文，或点击上方常用文案片段一键生成..."
              class="w-full px-3.5 py-3 rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
        </div>
      </section>

      <!-- Right: Multi-Platform Target Selector -->
      <section class="lg:col-span-5 studio-card p-5 space-y-4 flex flex-col justify-between">
        <div class="space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-extrabold text-base text-slate-900">2. 选择目标平台与板块（已选 {{ selectedAccountIds.length }}）</h2>
          </div>

          <!-- Quick Presets -->
          <div v-if="presets.length > 0" class="flex flex-wrap gap-1.5">
            <button
              v-for="p in presets"
              :key="p.id"
              type="button"
              class="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-[11px] font-bold"
              @click="applyPreset(p)"
            >
              ⚡ {{ p.name }}
            </button>
          </div>

          <!-- Account Cards -->
          <div v-if="accounts.length === 0" class="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-xs text-amber-900 space-y-2">
            <div class="font-extrabold">当前尚未配置真实发帖平台账号</div>
            <p class="text-amber-800/90 leading-relaxed">
              请先在「平台账号」配置真实 Cookie/Token，或点下方按钮切到演练模式体验多平台自动分发。
            </p>
            <button
              type="button"
              class="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold"
              @click="toggleShowDemoSandbox"
            >
              切演练模式体验
            </button>
          </div>
          <div v-else class="space-y-2 max-h-80 overflow-y-auto pr-1">
            <div
              v-for="acc in accounts"
              :key="acc.id"
              class="rounded-2xl border p-3 transition space-y-2"
              :class="selectedAccountIds.includes(acc.id) ? 'border-blue-500 bg-blue-50/40' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
            >
              <label class="flex items-center justify-between gap-2 cursor-pointer">
                <div class="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    :checked="selectedAccountIds.includes(acc.id)"
                    class="rounded text-blue-600"
                    @change="toggleAccount(acc.id)"
                  />
                  <span
                    class="px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0"
                    :class="[PUSH_PLATFORM_MAP[acc.platform]?.badgeBg, PUSH_PLATFORM_MAP[acc.platform]?.badgeText]"
                  >
                    {{ PUSH_PLATFORM_MAP[acc.platform]?.emoji }} {{ PUSH_PLATFORM_MAP[acc.platform]?.shortName }}
                  </span>
                  <span class="font-bold text-xs text-slate-900 truncate">{{ acc.name }}</span>
                </div>
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  :class="acc.status === 'online' ? 'bg-emerald-500' : acc.status === 'expired' ? 'bg-rose-500' : 'bg-amber-400'"
                />
              </label>

              <div v-if="selectedAccountIds.includes(acc.id)" class="flex items-center gap-2 pl-6">
                <span class="text-[11px] text-slate-500 shrink-0">{{ PUSH_PLATFORM_MAP[acc.platform]?.boardLabel }}:</span>
                <input
                  v-model="boardOverrides[acc.id]"
                  type="text"
                  class="flex-1 px-2.5 py-1 rounded-lg border border-[#DFDBD2] bg-white text-xs"
                />
              </div>
            </div>
          </div>
        </div>

        <div class="space-y-2 pt-3 border-t border-[#F0ECE4]">
          <button
            type="button"
            data-testid="push-publish-btn"
            :disabled="publishing"
            class="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
            @click="handlePublish(false)"
          >
            <Loader2 v-if="publishing" class="w-4 h-4 animate-spin" />
            <Send v-else class="w-4 h-4" />
            {{
              publishing
                ? '正在并发推送到选定平台...'
                : `${runMode === 'dry_run' ? '🧪 演练试跑' : '🚀 真实发送'}（同时发往 ${selectedAccountIds.length} 个账号）`
            }}
          </button>
          <button
            type="button"
            data-testid="push-publish-step-btn"
            :disabled="publishing || selectedAccountIds.length < 2"
            class="w-full py-2 px-4 rounded-xl bg-[#FAF9F6] hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 text-xs font-bold disabled:opacity-50"
            @click="handlePublish(true)"
          >
            ⏸️ 首条试发后暂停（用于核对效果再点「恢复继续」）
          </button>
        </div>
      </section>
    </div>

    <!-- Live Job Control Bar (Pause / Resume / Cancel / check-post) -->
    <section v-if="activeJob" data-testid="push-job-control-bar" class="studio-card p-5 space-y-4 border-2 border-blue-200">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold"
              :class="{
                'bg-emerald-100 text-emerald-800': activeJob.status === 'completed',
                'bg-amber-100 text-amber-800': activeJob.status === 'paused' || activeJob.status === 'partial',
                'bg-blue-100 text-blue-800': activeJob.status === 'running',
                'bg-rose-100 text-rose-800': activeJob.status === 'failed' || activeJob.status === 'cancelled',
              }"
            >
              作业状态：{{
                activeJob.status === 'completed'
                  ? '全部完成'
                  : activeJob.status === 'paused'
                  ? '已暂停'
                  : activeJob.status === 'cancelled'
                  ? '已取消'
                  : activeJob.status === 'partial'
                  ? '部分成功'
                  : activeJob.status === 'running'
                  ? '执行中'
                  : '失败'
              }}
            </span>
            <h3 class="font-extrabold text-sm sm:text-base text-slate-900">{{ activeJob.title }}</h3>
          </div>
          <p class="text-xs text-slate-500 mt-1">
            模式：{{ activeJob.mode === 'dry_run' ? '🧪 演练试跑' : '🚀 真实发送' }} · 进度 {{ activeJob.completedTargets }}/{{ activeJob.totalTargets }}（成功 {{ activeJob.successCount }}，失败 {{ activeJob.failedCount }}）· {{ formatTimeAgo(activeJob.createdAt) }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="activeJob.status === 'running'"
            type="button"
            data-testid="job-pause-btn"
            class="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1"
            @click="handlePauseJob"
          >
            <Pause class="w-3.5 h-3.5" /> 暂停
          </button>
          <button
            v-if="activeJob.status === 'paused'"
            type="button"
            data-testid="job-resume-btn"
            class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
            @click="handleResumeJob"
          >
            <Play class="w-3.5 h-3.5" /> 恢复继续
          </button>
          <button
            v-if="activeJob.status === 'running' || activeJob.status === 'paused'"
            type="button"
            data-testid="job-cancel-btn"
            class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1"
            @click="handleCancelJob"
          >
            <XCircle class="w-3.5 h-3.5" /> 取消剩余
          </button>
          <button
            type="button"
            data-testid="job-check-post-btn"
            :disabled="checkingJob"
            class="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1"
            @click="handleCheckJobPosts"
          >
            <Loader2 v-if="checkingJob" class="w-3.5 h-3.5 animate-spin" />
            <SearchCheck v-else class="w-3.5 h-3.5" />
            发帖后链接一键测活 (check-post)
          </button>
        </div>
      </div>

      <!-- Progress Bar -->
      <div class="space-y-1">
        <div class="h-2.5 rounded-full bg-slate-100 overflow-hidden">
          <div class="h-full bg-gradient-to-r from-blue-600 to-emerald-500 rounded-full transition-all duration-300" :style="{ width: `${progressPercent}%` }" />
        </div>
      </div>

      <!-- Target Delivery Matrix -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div
          v-for="t in activeJob.targets"
          :key="t.accountId"
          class="rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] p-3 text-xs space-y-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="px-2 py-0.5 rounded-md border font-bold shrink-0" :class="[PUSH_PLATFORM_MAP[t.platform]?.badgeBg, PUSH_PLATFORM_MAP[t.platform]?.badgeText]">
                {{ PUSH_PLATFORM_MAP[t.platform]?.shortName }}
              </span>
              <span class="font-bold text-slate-900 truncate">{{ t.accountName }}</span>
            </div>
            <span class="font-extrabold shrink-0"
              :class="{
                'text-emerald-600': t.status === 'success',
                'text-rose-600': t.status === 'failed',
                'text-amber-600': t.status === 'pending',
                'text-slate-400': t.status === 'cancelled',
              }"
            >
              {{ t.status === 'success' ? '✓ 已发布' : t.status === 'failed' ? '✗ 失败' : t.status === 'cancelled' ? '已取消' : '待发' }}
            </span>
          </div>
          <div v-if="t.postUrl" class="font-mono text-[11px] text-blue-700 truncate">{{ t.postUrl }}</div>
          <div v-if="t.errorMessage" class="text-rose-600 font-medium">{{ t.errorMessage }}</div>
          <div v-if="t.checkStatus && t.checkStatus !== 'unchecked'" class="inline-flex items-center gap-1 text-[11px] font-bold" :class="t.checkStatus === 'alive' ? 'text-emerald-700' : 'text-rose-600'">
            <CheckCircle2 v-if="t.checkStatus === 'alive'" class="w-3.5 h-3.5" />
            <AlertTriangle v-else class="w-3.5 h-3.5" />
            {{ t.checkMessage }}
          </div>
        </div>
      </div>
    </section>

    <!-- Quick Import Modal -->
    <div v-if="importModalTab" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" @click.self="importModalTab = null">
      <div class="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
        <div class="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div class="font-extrabold text-base">从站内一键导入发帖资源</div>
          <button type="button" class="p-1.5 rounded-full bg-white/15" @click="importModalTab = null"><X class="w-5 h-5" /></button>
        </div>
        <div class="px-6 pt-4 flex gap-2 border-b border-[#EAE6DF] pb-3">
          <button type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="importModalTab === 'shares' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'" @click="importModalTab = 'shares'">分享管家 ({{ shares.length }})</button>
          <button type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="importModalTab === 'resources' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'" @click="importModalTab = 'resources'">分发资源池 ({{ resources.length }})</button>
          <button type="button" class="px-3 py-1.5 rounded-xl text-xs font-bold" :class="importModalTab === 'materials' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'" @click="importModalTab = 'materials'">已验证素材库 ({{ materials.length }})</button>
        </div>
        <div class="p-5 max-h-96 overflow-y-auto space-y-2.5">
          <template v-if="importModalTab === 'shares'">
            <div v-for="sh in shares" :key="sh.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="font-bold text-sm text-slate-900 truncate">{{ sh.title }}</div>
                <div class="text-xs text-slate-500 font-mono truncate">{{ DRIVE_MAP[sh.driveType]?.shortName }} · {{ sh.shareUrl }}</div>
              </div>
              <button type="button" class="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold shrink-0" @click="importFromShare(sh)">导入发帖</button>
            </div>
          </template>
          <template v-else-if="importModalTab === 'resources'">
            <div v-for="r in resources" :key="r.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="font-bold text-sm text-slate-900 truncate">{{ r.customTitle || r.title }}</div>
                <div class="text-xs text-slate-500 font-mono truncate">{{ r.category }} · {{ r.shareUrl }}</div>
              </div>
              <button type="button" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold shrink-0" @click="importFromResource(r)">导入发帖</button>
            </div>
          </template>
          <template v-else>
            <div v-for="m in materials" :key="m.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="font-bold text-sm text-slate-900 truncate">{{ m.title }}</div>
                <div class="text-xs text-slate-500 font-mono truncate">{{ m.category }} · {{ m.shareUrl }}</div>
              </div>
              <button type="button" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0" @click="importFromMaterial(m)">导入发帖</button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
