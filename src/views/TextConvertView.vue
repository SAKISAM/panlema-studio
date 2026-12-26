<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { DriveType, PushDraftPayload, TextConvertReplacement } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, SAMPLE_MESSY_TEXT } from '@/constants/drives';
import { parseLinksFromText } from '@/mobile-engine/utils';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import DirectoryPicker from '@/components/DirectoryPicker.vue';
import {
  FileText,
  Sparkles,
  ArrowRight,
  Copy,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Send,
  Smartphone,
  Link2,
} from 'lucide-vue-next';

const props = defineProps<{ incomingText?: string }>();
const emit = defineEmits<{
  (e: 'consumedIncoming'): void;
  (e: 'sendToPush', draft: PushDraftPayload): void;
  (e: 'sendToMobileExpress', draft: PushDraftPayload): void;
}>();

const toast = useToast();
const { requireVipAction } = useLicense();
const { visibleAccounts, refreshWorkspaceMode, pickPreferredAccount } = useWorkspaceMode();
const accounts = computed(() => visibleAccounts.value);
const targetAccountId = ref('');
const targetDirPath = ref('/来自：分享/文本转链');
const targetDirId = ref('');
const rawText = ref('');
const convertedText = ref('');
const convertStatus = ref<'idle' | 'success' | 'partial' | 'failed'>('idle');
const convertSummary = ref('');
const replacements = ref<TextConvertReplacement[]>([]);
const cleanAds = ref(true);
const insertPromo = ref(true);
const cleanRename = ref(true);
const running = ref(false);

const selectedAccount = computed(
  () => accounts.value.find((a) => a.id === targetAccountId.value) || null
);

// Real-time input link detection & platform mismatch pre-check
const detectedLinks = computed(() => parseLinksFromText(rawText.value));

const detectedDriveSummary = computed(() => {
  const counts = new Map<DriveType, number>();
  for (const l of detectedLinks.value) {
    counts.set(l.driveType, (counts.get(l.driveType) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([driveType, count]) => ({
    driveType,
    name: DRIVE_MAP[driveType]?.name || driveType,
    shortName: DRIVE_MAP[driveType]?.shortName || driveType,
    badgeBg: DRIVE_MAP[driveType]?.badgeBg || 'bg-slate-100 border-slate-300',
    badgeText: DRIVE_MAP[driveType]?.badgeText || 'text-slate-700',
    count,
  }));
});

const mismatchedLinks = computed(() => {
  if (!selectedAccount.value || selectedAccount.value.mode === 'sandbox') return [];
  return detectedLinks.value.filter((l) => l.driveType !== selectedAccount.value!.driveType);
});

const suggestedMatchingAccount = computed(() => {
  if (mismatchedLinks.value.length === 0) return null;
  const firstDrive = mismatchedLinks.value[0].driveType;
  return accounts.value.find((a) => a.mode === 'real' && a.driveType === firstDrive) || null;
});

const succeededCount = computed(
  () => replacements.value.filter((r) => r.status === 'succeeded').length
);

watch(
  () => props.incomingText,
  (val) => {
    if (val && val.trim()) {
      rawText.value = val;
      convertedText.value = '';
      convertStatus.value = 'idle';
      convertSummary.value = '';
      replacements.value = [];
      emit('consumedIncoming');
    }
  },
  { immediate: true }
);

watch(accounts, (list) => {
  if (list.length > 0 && !list.some((a) => a.id === targetAccountId.value)) {
    const preferred = pickPreferredAccount(list);
    if (preferred) {
      targetAccountId.value = preferred.id;
      targetDirPath.value = preferred.mode === 'real' ? '/来自：分享/文本转链' : '/我的推广资源/文本转链';
    }
  }
});

async function loadAccounts() {
  await refreshWorkspaceMode();
  const preferred = pickPreferredAccount(accounts.value);
  if (preferred) {
    targetAccountId.value = preferred.id;
    targetDirPath.value = preferred.mode === 'real' ? '/来自：分享/文本转链' : '/我的推广资源/文本转链';
  }
}

function fillDemo() {
  rawText.value = SAMPLE_MESSY_TEXT;
  convertedText.value = '';
  convertStatus.value = 'idle';
  convertSummary.value = '';
  replacements.value = [];
  toast.info('已填入示例，点「开始转换」试一次');
}

function switchToSuggestedAccount() {
  if (!suggestedMatchingAccount.value) return;
  targetAccountId.value = suggestedMatchingAccount.value.id;
  toast.info(`已切换到「${suggestedMatchingAccount.value.name}」`);
}

async function handleConvert() {
  if (!requireVipAction('文本原位转链')) return;
  if (!rawText.value.trim()) {
    toast.error('请先粘贴包含网盘链接的推广文案');
    return;
  }
  running.value = true;
  try {
    const res = await api.runTextConvert({
      rawText: rawText.value,
      targetAccountId: targetAccountId.value,
      targetDirPath: targetDirPath.value,
      targetDirId: targetDirId.value || undefined,
      cleanAds: cleanAds.value,
      insertPromo: insertPromo.value,
      cleanRename: cleanRename.value,
      keepPasscodeFormat: true,
    });
    convertedText.value = res.convertedText;
    replacements.value = res.replacements;
    convertStatus.value = res.status;
    convertSummary.value = res.summary;

    if (res.status === 'failed') {
      toast.error(res.summary);
    } else if (res.status === 'partial') {
      toast.warning(res.summary);
    } else {
      toast.success(res.summary);
    }
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    running.value = false;
  }
}

async function copyResult() {
  try {
    await navigator.clipboard.writeText(convertedText.value);
    toast.success('已复制原位替换后的成品推广文案！');
  } catch {
    toast.info('请手动选中右侧文本框复制');
  }
}

function buildConvertedDraft(): PushDraftPayload | null {
  if (!convertedText.value.trim() || succeededCount.value === 0) return null;
  const firstOk = replacements.value.find((r) => r.status === 'succeeded' && r.newUrl);
  return {
    title: firstOk?.title || '精选纯净网盘资源合集',
    content: convertedText.value,
    shareUrl: firstOk?.newUrl || '',
    passcode: firstOk?.newPasscode || '',
    sourceType: 'text_convert',
  };
}

function sendConvertedToPush() {
  const draft = buildConvertedDraft();
  if (draft) emit('sendToPush', draft);
}

function sendConvertedToMobileExpress() {
  const draft = buildConvertedDraft();
  if (draft) emit('sendToMobileExpress', draft);
}

onMounted(() => {
  void loadAccounts();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="text-convert-view">
    <PageGuideBanner
      page-key="text_convert"
      purpose="保留原文排版，只把别人的网盘链接换成你的。"
      :steps="['左侧粘贴原文，链接会自动识别', '选择同平台的网盘账号和目录', '转换后在右侧复制成品，下方核对明细']"
    >
      <button
        type="button"
        data-testid="text-convert-demo-btn"
        class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs shrink-0"
        @click="fillDemo"
      >
        <Sparkles class="w-4 h-4 text-amber-600" />
        试试示例
      </button>
    </PageGuideBanner>

    <!-- Config Strip -->
    <section class="studio-card p-4 sm:p-5 flex flex-wrap items-center gap-3 justify-between">
      <div class="flex flex-wrap items-center gap-3 flex-1">
        <select
          v-model="targetAccountId"
          data-testid="text-convert-account-select"
          class="px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-semibold"
        >
          <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
            {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
          </option>
        </select>
        <div class="w-full sm:w-72">
          <DirectoryPicker
            v-model="targetDirPath"
            v-model:dir-id="targetDirId"
            :account="selectedAccount"
            placeholder="/来自：分享/文本转链"
            compact
          />
        </div>
        <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700"><input v-model="cleanAds" type="checkbox" class="rounded text-blue-600" /> 清广告</label>
        <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700"><input v-model="insertPromo" type="checkbox" class="rounded text-blue-600" /> 插推广</label>
        <label class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700"><input v-model="cleanRename" type="checkbox" class="rounded text-blue-600" /> 洗水印</label>
      </div>

      <button
        type="button"
        data-testid="run-text-convert-btn"
        :disabled="running"
        class="px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-md shadow-blue-600/20"
        @click="handleConvert"
      >
        <Loader2 v-if="running" class="w-4 h-4 animate-spin" />
        <FileText v-else class="w-4 h-4" />
        {{ running ? '正在转换...' : '开始转换' }}
      </button>
    </section>

    <!-- Side-by-Side Original vs Converted -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="studio-card p-5 space-y-2.5">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h2 class="font-extrabold text-sm text-slate-800 flex items-center gap-2">
            原文
            <span
              v-if="detectedLinks.length > 0"
              data-testid="text-convert-detected-count"
              class="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Link2 class="w-3 h-3" />
              已识别 {{ detectedLinks.length }} 条链接
            </span>
          </h2>
          <div v-if="detectedDriveSummary.length > 0" class="flex items-center gap-1.5 flex-wrap">
            <span
              v-for="item in detectedDriveSummary"
              :key="item.driveType"
              class="px-2 py-0.5 rounded-full border text-[11px] font-bold"
              :class="[item.badgeBg, item.badgeText]"
            >
              {{ item.shortName }} ×{{ item.count }}
            </span>
          </div>
          <span v-else class="text-xs text-slate-400">支持夸克、百度网盘链接原位替换</span>
        </div>

        <!-- Real-time Platform Mismatch Pre-Check Alert -->
        <div
          v-if="mismatchedLinks.length > 0 && selectedAccount"
          data-testid="text-convert-mismatch-warning"
          class="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 flex items-start justify-between gap-2"
        >
          <div class="flex items-start gap-2">
            <AlertTriangle class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p class="font-extrabold">
                有 {{ mismatchedLinks.length }} 条非{{ DRIVE_MAP[selectedAccount.driveType]?.name }}链接
              </p>
              <p class="text-amber-800 mt-0.5">
                当前选中了「{{ selectedAccount.name }}」（{{ DRIVE_MAP[selectedAccount.driveType]?.name }}真实账号），无法直接转存
                {{ Array.from(new Set(mismatchedLinks.map((l) => l.driveName))).join('、') }}链接；请先切换到对应网盘账号！
              </p>
            </div>
          </div>
          <button
            v-if="suggestedMatchingAccount"
            type="button"
            class="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
            @click="switchToSuggestedAccount"
          >
            切到{{ DRIVE_MAP[suggestedMatchingAccount.driveType]?.shortName }}账号
          </button>
        </div>

        <textarea
          v-model="rawText"
          data-testid="text-convert-input"
          rows="13"
          placeholder="粘贴包含夸克或百度网盘链接的整段文案"
          class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-4 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      </section>

      <section
        class="studio-card p-5 space-y-2.5"
        :class="
          convertStatus === 'failed'
            ? 'border-rose-300'
            : convertStatus === 'partial'
            ? 'border-amber-300'
            : 'border-emerald-200'
        "
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <h2
            class="font-extrabold text-sm flex items-center gap-1.5"
            :class="
              convertStatus === 'failed'
                ? 'text-rose-800'
                : convertStatus === 'partial'
                ? 'text-amber-800'
                : 'text-emerald-800'
            "
          >
            <AlertCircle v-if="convertStatus === 'failed'" class="w-4 h-4 text-rose-600" />
            <AlertTriangle v-else-if="convertStatus === 'partial'" class="w-4 h-4 text-amber-600" />
            <CheckCircle2 v-else-if="convertedText && convertStatus === 'success'" class="w-4 h-4 text-emerald-600" />
            {{
              convertStatus === 'failed'
                ? '未转换，原文未改动'
                : convertStatus === 'partial'
                ? '部分已替换'
                : '成品'
            }}
          </h2>
          <div v-if="convertedText && succeededCount > 0" class="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              data-testid="text-convert-send-to-mobile-express-btn"
              class="px-3 py-1 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-xs inline-flex items-center gap-1"
              @click="sendConvertedToMobileExpress"
            >
              <Smartphone class="w-3.5 h-3.5" />
              手机发帖
            </button>
            <button
              type="button"
              data-testid="text-convert-send-to-push-btn"
              class="px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs inline-flex items-center gap-1"
              @click="sendConvertedToPush"
            >
              <Send class="w-3.5 h-3.5" />
              电脑发帖
            </button>
            <button
              type="button"
              data-testid="text-convert-copy-btn"
              class="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1"
              @click="copyResult"
            >
              <Copy class="w-3.5 h-3.5" />
              复制成品
            </button>
          </div>
        </div>

        <!-- Failure / Partial Warning Banner in Output Panel -->
        <div
          v-if="convertStatus === 'failed'"
          data-testid="text-convert-failed-banner"
          class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2"
        >
          <AlertCircle class="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p class="font-extrabold">原文未变更，请查看下方失败原因</p>
            <p class="text-rose-700 mt-0.5">{{ convertSummary }}</p>
          </div>
        </div>

        <div
          v-else-if="convertStatus === 'partial'"
          data-testid="text-convert-partial-banner"
          class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2"
        >
          <AlertTriangle class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p class="font-extrabold">部分链接替换成功，失败链接已保持原样</p>
            <p class="text-amber-800 mt-0.5">{{ convertSummary }}</p>
          </div>
        </div>

        <textarea
          v-model="convertedText"
          data-testid="text-convert-output"
          rows="13"
          readonly
          placeholder="点击上方「开始转换」后，成品会显示在这里"
          class="w-full rounded-2xl border p-4 text-sm leading-relaxed text-slate-800 focus:outline-none"
          :class="
            convertStatus === 'failed'
              ? 'border-rose-200 bg-rose-50/30'
              : convertStatus === 'partial'
              ? 'border-amber-200 bg-amber-50/30'
              : 'border-emerald-200 bg-emerald-50/30'
          "
        />
      </section>
    </div>

    <!-- Replacement Diff Table -->
    <section v-if="replacements.length > 0" class="studio-card p-5 space-y-2.5" data-testid="text-convert-replacements">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h3 class="font-extrabold text-sm text-slate-800">
          替换明细（成功 {{ succeededCount }} · 失败 {{ replacements.length - succeededCount }}）
        </h3>
      </div>

      <div
        v-for="(rep, idx) in replacements"
        :key="idx"
        class="rounded-xl border p-3 text-xs space-y-1.5"
        :class="
          rep.status === 'succeeded'
            ? 'bg-[#FAF9F6] border-[#EAE6DF]'
            : rep.status === 'skipped'
            ? 'bg-slate-50 border-slate-200'
            : 'bg-rose-50/50 border-rose-200'
        "
      >
        <div class="flex flex-col sm:flex-row sm:items-center gap-2">
          <!-- Platform Badge -->
          <span
            class="px-2 py-0.5 rounded-full border font-bold text-[11px] shrink-0 w-fit"
            :class="[
              DRIVE_MAP[rep.driveType]?.badgeBg || 'bg-slate-100 border-slate-300',
              DRIVE_MAP[rep.driveType]?.badgeText || 'text-slate-700',
            ]"
          >
            {{ rep.driveName || DRIVE_MAP[rep.driveType]?.name || '网盘' }}
          </span>

          <!-- Status Tag -->
          <span
            class="px-2 py-0.5 rounded-full font-extrabold text-[11px] shrink-0 w-fit"
            :class="
              rep.status === 'succeeded'
                ? 'bg-emerald-100 text-emerald-800'
                : rep.status === 'skipped'
                ? 'bg-slate-200 text-slate-700'
                : 'bg-rose-100 text-rose-800'
            "
          >
            {{ rep.status === 'succeeded' ? '替换成功' : rep.status === 'skipped' ? '已跳过' : '替换失败' }}
          </span>

          <span class="font-bold text-slate-900 shrink-0">{{ rep.title }}</span>
          <span
            class="truncate"
            :class="rep.status === 'succeeded' ? 'text-rose-600 line-through' : 'text-slate-600 font-mono'"
          >
            {{ rep.oldUrl }}
          </span>
          <ArrowRight class="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
          <span
            class="font-mono font-bold truncate"
            :class="rep.status === 'succeeded' ? 'text-emerald-700' : 'text-rose-700'"
          >
            {{ rep.newUrl || '未替换（保持原文）' }}
          </span>
          <span v-if="rep.newPasscode" class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold shrink-0 w-fit">
            码: {{ rep.newPasscode }}
          </span>
        </div>

        <!-- Detailed Reason Line -->
        <p
          v-if="rep.message"
          class="text-[11px] pl-1"
          :class="rep.status === 'succeeded' ? 'text-slate-500' : 'text-rose-700 font-semibold'"
        >
          {{ rep.status === 'succeeded' ? '说明：' : '失败原因：' }}{{ rep.message }}
        </p>
      </div>
    </section>
  </div>
</template>
