<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { SmartFollowItem } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import { Tv, Plus, RefreshCw, Pause, Play, Trash2, Star, Clock, Loader2, Share2 } from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, filterDemoList, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const rawItems = ref<SmartFollowItem[]>([]);
const items = computed(() => filterDemoList(rawItems.value));
const checkingId = ref('');
const showCreate = ref(false);

const title = ref('');
const keywords = ref('');
const sourceUrl = ref('');
const sourcePasscode = ref('');
const targetAccountId = ref('');
const targetDirPath = ref('/智能追更/新剧集');
const targetDirId = ref('');
const selectedAccount = computed(
  () => accounts.value.find((a) => a.id === targetAccountId.value) || null
);
const resolution = ref<'4K' | '1080P' | '原盘' | '不限'>('4K');
const checkTime = ref('20:00');
const totalEpisodes = ref(24);
const autoShare = ref(true);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === targetAccountId.value)) {
    targetAccountId.value = pickPreferredAccount(list)?.id || list[0].id;
  }
});

async function loadData() {
  try {
    const [, sfRes] = await Promise.all([refreshWorkspaceMode(), api.getSmartFollows()]);
    rawItems.value = sfRes.items;
    const preferred = pickPreferredAccount(accounts.value);
    if (preferred) {
      targetAccountId.value = preferred.id;
    }
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleCreate() {
  if (!requireVipAction('智能追更')) return;
  if (!title.value.trim()) {
    toast.error('请填写剧名或连载课程标题');
    return;
  }
  try {
    const res = await api.createSmartFollow({
      title: title.value.trim(),
      keywords: keywords.value.trim() || title.value.trim(),
      sourceUrl: sourceUrl.value.trim(),
      sourcePasscode: sourcePasscode.value.trim(),
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value.trim() || `/智能追更/${title.value.trim()}`,
      targetDirId: targetDirId.value || undefined,
      resolution: resolution.value,
      checkTime: checkTime.value,
      totalEpisodes: totalEpisodes.value,
      autoShare: autoShare.value,
    });
    toast.success(res.message);
    showCreate.value = false;
    title.value = '';
    keywords.value = '';
    sourceUrl.value = '';
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  }
}

async function handleCheck(item: SmartFollowItem) {
  if (!requireVipAction('智能追更')) return;
  checkingId.value = item.id;
  try {
    const res = await api.checkSmartFollow(item.id);
    toast.success(res.message);
    await loadData();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    checkingId.value = '';
  }
}

async function toggleStatus(item: SmartFollowItem) {
  if (!requireVipAction('智能追更')) return;
  await api.updateSmartFollow(item.id, item.status === 'active' ? 'paused' : 'active');
  await loadData();
}

async function handleDelete(id: string) {
  await api.deleteSmartFollow(id);
  await loadData();
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="smart-follow-view">
    <PageGuideBanner
      page-key="smart_follow"
      purpose="专门针对连载影视剧、纪录片和更新课程的智能追更引擎：按清晰度偏好定时探针，自动识别最新 E01..E24 增量转存并更新分享！"
      :steps="['点「新建智能追更」填剧名、4K/1080P清晰度与每日检查时间', '点卡片上的「立即探测新集」触发自动识别并转存最新一集', '开启自动更新分享后，每次更新自动产出最新分享链']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">智能追更（SmartFollow）</h1>
        <p class="text-sm text-slate-500 mt-1">清晰度偏好（4K / 1080P / 原盘）、剧集进度条（E01..E24）、封面海报自动匹配与增量出链。</p>
      </div>
      <button
        type="button"
        data-testid="open-create-smart-follow-btn"
        class="px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm inline-flex items-center gap-1.5 shadow-md shadow-indigo-600/20 shrink-0"
        @click="showCreate = !showCreate"
      >
        <Plus class="w-4 h-4" />
        新建智能追更
      </button>
    </div>

    <!-- Create Form -->
    <section v-if="showCreate" class="studio-card p-5 space-y-4 border-indigo-200 bg-indigo-50/20">
      <h2 class="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
        <Tv class="w-4 h-4 text-indigo-600" />
        添加连载追更计划
      </h2>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <input v-model="title" type="text" placeholder="剧名/课程名（如：庆余年第三季）" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm" />
        <input v-model="keywords" type="text" placeholder="匹配关键词（逗号分隔，如：4K,HDR）" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm" />
        <input v-model="sourceUrl" type="text" placeholder="源分享链接（选填）" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm" />
        <select v-model="targetAccountId" class="px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm font-semibold">
          <option v-for="acc in accounts" :key="acc.id" :value="acc.id">{{ acc.name }}</option>
        </select>
        <DirectoryPicker
          v-model="targetDirPath"
          v-model:dir-id="targetDirId"
          :account="selectedAccount"
          placeholder="/智能追更/目录名"
          compact
        />
        <div class="grid grid-cols-3 gap-2">
          <select v-model="resolution" class="px-2 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold">
            <option value="4K">4K</option>
            <option value="1080P">1080P</option>
            <option value="原盘">原盘</option>
            <option value="不限">不限</option>
          </select>
          <input v-model="checkTime" type="time" class="px-2 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          <input v-model.number="totalEpisodes" type="number" min="1" placeholder="总集数" class="px-2 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-bold" />
        </div>
      </div>
      <div class="flex items-center justify-between">
        <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
          <input v-model="autoShare" type="checkbox" class="rounded text-indigo-600" />
          每次追更到新集后自动更新并生成分享链接
        </label>
        <button type="button" data-testid="submit-smart-follow-btn" class="px-5 py-2 rounded-xl bg-indigo-600 text-white font-bold text-xs" @click="handleCreate">
          保存并开始追更
        </button>
      </div>
    </section>

    <!-- Poster Follow Cards -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div v-for="item in items" :key="item.id" class="studio-card p-5 flex gap-4">
        <!-- Poster Cover -->
        <div
          class="w-24 h-34 rounded-2xl shrink-0 p-2.5 text-white flex flex-col justify-between shadow-md"
          :style="{ background: item.coverUrl || 'linear-gradient(135deg,#1E3A8A,#4F46E5)' }"
        >
          <div class="flex items-center justify-between">
            <span class="px-1.5 py-0.5 rounded bg-black/40 text-[10px] font-extrabold">{{ item.resolution }}</span>
            <span class="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-300">
              <Star class="w-3 h-3 fill-amber-300" /> {{ item.rating }}
            </span>
          </div>
          <div>
            <div class="text-xs font-extrabold leading-snug line-clamp-2">{{ item.title }}</div>
            <div class="text-[10px] text-white/75 mt-0.5">{{ item.year }}</div>
          </div>
        </div>

        <!-- Details -->
        <div class="min-w-0 flex-1 flex flex-col justify-between gap-2.5">
          <div class="space-y-1.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                class="px-2 py-0.5 rounded-full text-[11px] font-bold"
                :class="item.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
              >
                {{ item.status === 'active' ? '追更中' : '已暂停' }}
              </span>
              <span class="px-2 py-0.5 rounded border text-[11px] font-bold" :class="[DRIVE_MAP[item.driveType]?.badgeBg, DRIVE_MAP[item.driveType]?.badgeText]">
                {{ DRIVE_MAP[item.driveType]?.shortName }}
              </span>
              <span class="text-xs font-extrabold text-indigo-700">
                已追至 E{{ String(item.currentEpisode).padStart(2, '0') }} / E{{ String(item.totalEpisodes).padStart(2, '0') }}
              </span>
            </div>

            <h3 class="font-extrabold text-slate-900 text-base truncate">{{ item.title }}</h3>

            <!-- Episode Progress Bar -->
            <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                class="h-full bg-gradient-to-r from-indigo-500 to-blue-500 rounded-full transition-all"
                :style="{ width: `${Math.min(100, Math.round((item.currentEpisode / Math.max(1, item.totalEpisodes)) * 100))}%` }"
              />
            </div>

            <div class="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
              <span class="flex items-center gap-1"><Clock class="w-3 h-3" /> 每日 {{ item.checkTime }} 探针</span>
              <span>存入：{{ item.targetAccountName }} {{ item.targetDirPath }}</span>
              <span>上次检测：{{ formatTimeAgo(item.lastCheckedAt) }}</span>
            </div>

            <div v-if="item.latestShareUrl" class="text-[11px] text-blue-700 font-mono truncate flex items-center gap-1">
              <Share2 class="w-3 h-3 shrink-0" />
              {{ item.latestShareUrl }}
            </div>
          </div>

          <div class="flex items-center gap-2 pt-1">
            <button
              type="button"
              :data-testid="`check-smart-follow-${item.id}`"
              :disabled="checkingId === item.id"
              class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs inline-flex items-center gap-1.5"
              @click="handleCheck(item)"
            >
              <Loader2 v-if="checkingId === item.id" class="w-3.5 h-3.5 animate-spin" />
              <RefreshCw v-else class="w-3.5 h-3.5" />
              立即探测新集
            </button>
            <button type="button" class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-600" @click="toggleStatus(item)">
              <Pause v-if="item.status === 'active'" class="w-3.5 h-3.5" />
              <Play v-else class="w-3.5 h-3.5" />
            </button>
            <button type="button" class="p-1.5 rounded-xl border border-[#DFDBD2] text-slate-400 hover:text-rose-600" @click="handleDelete(item.id)">
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
