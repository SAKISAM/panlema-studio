<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { PushDraftPayload } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { DRIVE_MAP, SAMPLE_MESSY_TEXT } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { FileText, Sparkles, ArrowRight, Copy, Loader2, CheckCircle2, Send, Smartphone } from 'lucide-vue-next';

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
const rawText = ref('');
const convertedText = ref('');
const replacements = ref<Array<{ title: string; oldUrl: string; newUrl: string | null; oldPasscode: string; newPasscode: string; status: 'success' | 'failed' }>>([]);
const cleanAds = ref(true);
const insertPromo = ref(true);
const cleanRename = ref(true);
const running = ref(false);

watch(
  () => props.incomingText,
  (val) => {
    if (val && val.trim()) {
      rawText.value = val;
      convertedText.value = '';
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
  toast.info('已填入整段推广文案，点“一键原位转链替换”看看原排版保留效果！');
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
      cleanAds: cleanAds.value,
      insertPromo: insertPromo.value,
      cleanRename: cleanRename.value,
      keepPasscodeFormat: true,
    });
    convertedText.value = res.convertedText;
    replacements.value = res.replacements;
    toast.success(res.summary);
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
  if (!convertedText.value.trim()) return null;
  const firstOk = replacements.value.find((r) => r.status === 'success' && r.newUrl);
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
      purpose="粘贴别人的长段推广文案（含表情、序号、介绍），自动把里面所有网盘链接批量转存并按原排版原地替换成你自己的链接！"
      :steps="['左侧粘贴原推广文案（或点右上角填入演示文案）', '选好接收网盘账号和目录', '点一键原位转链，右侧直接输出排版不变的成品文案并复制']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">文本原位转链工具（TextConvert）</h1>
        <p class="text-sm text-slate-500 mt-1">完美保留原文案结构、Emoji 与话术，仅将他人分享链接和提取码原位替换成你的专属纯净链接。</p>
      </div>
      <button
        type="button"
        data-testid="text-convert-demo-btn"
        class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs shrink-0"
        @click="fillDemo"
      >
        <Sparkles class="w-4 h-4 text-amber-600" />
        填入演示推广文案
      </button>
    </div>

    <!-- Config Strip -->
    <section class="studio-card p-4 sm:p-5 flex flex-wrap items-center gap-3 justify-between">
      <div class="flex flex-wrap items-center gap-3 flex-1">
        <select v-model="targetAccountId" class="px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-semibold">
          <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
            {{ acc.name }}（{{ DRIVE_MAP[acc.driveType]?.shortName }} · {{ acc.mode === 'sandbox' ? '沙盒' : '真实' }}）
          </option>
        </select>
        <input v-model="targetDirPath" type="text" class="px-3.5 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs sm:text-sm w-56" />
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
        {{ running ? '正在批量转存并原位替换...' : '一键原位转链替换' }}
      </button>
    </section>

    <!-- Side-by-Side Original vs Converted -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <section class="studio-card p-5 space-y-2.5">
        <div class="flex items-center justify-between">
          <h2 class="font-extrabold text-sm text-slate-800">原文案（粘贴区）</h2>
          <span class="text-xs text-slate-400">支持任意微信群 / 公众号 / 小红书文案</span>
        </div>
        <textarea
          v-model="rawText"
          data-testid="text-convert-input"
          rows="13"
          placeholder="把别人发的整段带多个链接的推广文案粘到这里..."
          class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-4 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      </section>

      <section class="studio-card p-5 space-y-2.5 border-emerald-200">
        <div class="flex items-center justify-between">
          <h2 class="font-extrabold text-sm text-emerald-800 flex items-center gap-1.5">
            <CheckCircle2 v-if="convertedText" class="w-4 h-4 text-emerald-600" />
            原位替换后的成品文案
          </h2>
          <div v-if="convertedText" class="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              data-testid="text-convert-send-to-mobile-express-btn"
              class="px-3 py-1 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-xs inline-flex items-center gap-1"
              @click="sendConvertedToMobileExpress"
            >
              <Smartphone class="w-3.5 h-3.5" />
              📱 手机 2 步极速发
            </button>
            <button
              type="button"
              data-testid="text-convert-send-to-push-btn"
              class="px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs inline-flex items-center gap-1"
              @click="sendConvertedToPush"
            >
              <Send class="w-3.5 h-3.5" />
              🚀 送去多平台发帖
            </button>
            <button
              type="button"
              data-testid="text-convert-copy-btn"
              class="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1"
              @click="copyResult"
            >
              <Copy class="w-3.5 h-3.5" />
              一键复制成品文案
            </button>
          </div>
        </div>
        <textarea
          v-model="convertedText"
          data-testid="text-convert-output"
          rows="13"
          readonly
          placeholder="点击上方「一键原位转链替换」后，这里会自动输出原排版替换好的成品文案..."
          class="w-full rounded-2xl border border-emerald-200 bg-emerald-50/30 p-4 text-sm leading-relaxed text-slate-800 focus:outline-none"
        />
      </section>
    </div>

    <!-- Replacement Diff Table -->
    <section v-if="replacements.length > 0" class="studio-card p-5 space-y-2.5">
      <h3 class="font-extrabold text-sm text-slate-800">链接替换对照明细（{{ replacements.length }} 条）</h3>
      <div v-for="(rep, idx) in replacements" :key="idx" class="rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] p-3 text-xs flex flex-col sm:flex-row sm:items-center gap-2">
        <span class="font-bold text-slate-900 shrink-0">{{ rep.title }}</span>
        <span class="text-rose-600 line-through truncate">{{ rep.oldUrl }}</span>
        <ArrowRight class="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
        <span class="text-emerald-700 font-mono font-bold truncate">{{ rep.newUrl || '替换失败' }}</span>
        <span v-if="rep.newPasscode" class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold shrink-0">码: {{ rep.newPasscode }}</span>
      </div>
    </section>
  </div>
</template>
