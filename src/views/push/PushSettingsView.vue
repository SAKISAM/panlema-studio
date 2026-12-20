<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type {
  PushAccountPreset,
  PushSettings,
  PushSnippet,
  RuntimeProbeResult,
} from '@shared/types';
import { pushApi } from '@/api/pushClient';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Save,
  Plus,
  Trash2,
  Wifi,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  FileText,
  Sliders,
  Loader2,
} from 'lucide-vue-next';

const toast = useToast();

const settings = ref<PushSettings | null>(null);
const snippets = ref<PushSnippet[]>([]);
const presets = ref<PushAccountPreset[]>([]);
const probeResult = ref<RuntimeProbeResult | null>(null);
const saving = ref(false);
const probing = ref(false);

// New snippet form
const newSnip = ref({
  name: '',
  category: '通用推广',
  content: '🔥【精选推荐】{title}\n👉 网盘链接：{url}\n🔑 提取码：{passcode}\n💡 建议先转存再看～',
  isDefault: false,
});

// New QQ preset form
const newQqPresetLabel = ref('');
const newQqPresetInterval = ref(20);
const newQqPresetTimes = ref('10:00, 18:00, 21:30');

async function loadAll() {
  try {
    const [setRes, snipRes, preRes] = await Promise.all([
      pushApi.getSettings(),
      pushApi.getSnippets(),
      pushApi.getAccountPresets(),
    ]);
    settings.value = setRes.settings;
    snippets.value = snipRes.snippets;
    presets.value = preRes.presets;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleSaveSettings() {
  if (!settings.value) return;
  saving.value = true;
  try {
    const res = await pushApi.updateSettings({
      postIntervalMinSec: settings.value.postIntervalMinSec,
      postIntervalMaxSec: settings.value.postIntervalMaxSec,
      qqGroupSendIntervalSec: settings.value.qqGroupSendIntervalSec,
      qqGroupSendPresets: settings.value.qqGroupSendPresets,
      mergeTitleTemplate: settings.value.mergeTitleTemplate,
      defaultCdpUrl: settings.value.defaultCdpUrl,
      defaultOneBotUrl: settings.value.defaultOneBotUrl,
      defaultMode: settings.value.defaultMode,
    });
    settings.value = res.settings;
    toast.success(res.message);
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    saving.value = false;
  }
}

function addQqPreset() {
  if (!settings.value || !newQqPresetLabel.value.trim()) return;
  const times = newQqPresetTimes.value
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  settings.value.qqGroupSendPresets.push({
    id: `qqp_${Date.now()}`,
    label: newQqPresetLabel.value.trim(),
    intervalSec: Math.max(5, Number(newQqPresetInterval.value || 15)),
    times: times.length > 0 ? times : ['09:30', '20:30'],
    description: '自定义 QQ 群发送节奏预设',
  });
  newQqPresetLabel.value = '';
  toast.info('已添加到预设列表，别忘了点右上角「保存分发设置」');
}

async function handleCreateSnippet() {
  if (!newSnip.value.name.trim() || !newSnip.value.content.trim()) {
    toast.error('请填写片段名称和内容');
    return;
  }
  const res = await pushApi.createSnippet(newSnip.value);
  snippets.value = [res.snippet, ...snippets.value];
  newSnip.value.name = '';
  toast.success(res.message);
}

async function handleDeleteSnippet(id: string) {
  await pushApi.deleteSnippet(id);
  snippets.value = snippets.value.filter((s) => s.id !== id);
  toast.success('已删除该文案片段');
}

async function handleDeletePreset(id: string) {
  await pushApi.deleteAccountPreset(id);
  presets.value = presets.value.filter((p) => p.id !== id);
  toast.success('已删除账号快捷预设');
}

async function handleProbeRuntime() {
  probing.value = true;
  try {
    probeResult.value = await pushApi.probeRuntime(
      settings.value?.defaultCdpUrl,
      settings.value?.defaultOneBotUrl
    );
    toast.info('已完成本机 Chrome CDP 与 OneBot 连通状态检测');
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    probing.value = false;
  }
}

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="push-settings-view">
    <PageGuideBanner
      page-key="push_settings"
      purpose="多平台分发专属设置：统一配置发帖防风控间隔、QQ 群发送间隔与快捷预设、常用文案片段模板（{title}/{url}/{passcode}）、合集标题规则与本机 Chrome CDP / OneBot 运行环境检测！"
      :steps="['按需要微调发帖间隔秒数与 QQ 群防刷屏预设，点右上角保存', '维护你的「常用文案片段」，在一键发帖时随时点一下自动套入链接和提取码', '点「检测本机运行环境」一键确认 Chrome CDP（微博/贴吧）和 OneBot（QQ群）是否在线']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">分发专属设置（Push Settings）</h1>
        <p class="text-sm text-slate-500 mt-1">防风控间隔 · QQ群预设 · 常用文案片段 · 账号快捷预设 · 运行环境探针</p>
      </div>
      <button
        type="button"
        data-testid="save-push-settings-btn"
        :disabled="saving"
        class="px-5 py-2.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-lg shadow-blue-600/20 shrink-0"
        @click="handleSaveSettings"
      >
        <Save class="w-4 h-4" />
        {{ saving ? '保存中...' : '保存分发设置' }}
      </button>
    </div>

    <div v-if="settings" class="space-y-5">
      <!-- 1. Anti-ban Intervals & Merge Rule -->
      <section class="studio-card p-5 space-y-4">
        <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-2">
          <Sliders class="w-4 h-4 text-blue-600" />
          1. 发帖防风控间隔 & 合集归并规则
        </h2>
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3.5 text-xs">
          <div>
            <label class="block font-bold text-slate-600 mb-1">发帖最小间隔（秒）</label>
            <input v-model.number="settings.postIntervalMinSec" type="number" min="1" max="300" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono font-bold text-sm" />
          </div>
          <div>
            <label class="block font-bold text-slate-600 mb-1">发帖最大间隔（秒）</label>
            <input v-model.number="settings.postIntervalMaxSec" type="number" min="2" max="600" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono font-bold text-sm" />
          </div>
          <div>
            <label class="block font-bold text-slate-600 mb-1">QQ 群默认发送间隔（秒）</label>
            <input v-model.number="settings.qqGroupSendIntervalSec" type="number" min="3" max="300" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono font-bold text-sm" />
          </div>
          <div>
            <label class="block font-bold text-slate-600 mb-1">全局默认运行模式</label>
            <select v-model="settings.defaultMode" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white font-bold text-sm">
              <option value="dry_run">🧪 演练试跑（推荐默认）</option>
              <option value="real">🚀 真实发送</option>
            </select>
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-600 mb-1">素材合集归并默认标题模板（支持 {category} {firstTitle} {count}）</label>
          <input v-model="settings.mergeTitleTemplate" type="text" class="w-full px-3.5 py-2.5 rounded-xl border border-[#DFDBD2] text-sm" />
        </div>
      </section>

      <!-- 2. QQ Group Send Presets -->
      <section class="studio-card p-5 space-y-3.5">
        <h2 class="font-extrabold text-base text-slate-900">2. QQ 群发送节奏快捷预设（qq-group-send-presets）</h2>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div v-for="(p, idx) in settings.qqGroupSendPresets" :key="p.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-1.5 text-xs">
            <div class="flex items-center justify-between">
              <span class="font-extrabold text-slate-900">{{ p.label }}</span>
              <button type="button" class="text-slate-400 hover:text-rose-600" @click="settings.qqGroupSendPresets.splice(idx, 1)">
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>
            <div class="text-[11px] text-blue-700 font-mono">间隔 {{ p.intervalSec }}s · {{ p.times.join(' / ') }}</div>
            <div class="text-[11px] text-slate-500">{{ p.description }}</div>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
          <input v-model="newQqPresetLabel" type="text" placeholder="新预设名（如：午休爆推）" class="sm:col-span-4 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs" />
          <input v-model.number="newQqPresetInterval" type="number" min="5" placeholder="间隔秒数" class="sm:col-span-2 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
          <input v-model="newQqPresetTimes" type="text" placeholder="10:00, 18:00, 21:30" class="sm:col-span-4 px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-mono" />
          <button type="button" class="sm:col-span-2 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center justify-center gap-1" @click="addQqPreset">
            <Plus class="w-3.5 h-3.5" /> 加预设
          </button>
        </div>
      </section>

      <!-- 3. Reusable Copy Snippets -->
      <section class="studio-card p-5 space-y-4">
        <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-2">
          <FileText class="w-4 h-4 text-indigo-600" />
          3. 常用文案片段模板管理（snippets，支持 {title} {url} {passcode}）
        </h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="push-snippets-list">
          <div v-for="s in snippets" :key="s.id" class="rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] p-3.5 space-y-1.5 text-xs">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5">
                <span class="font-extrabold text-slate-900">{{ s.name }}</span>
                <span v-if="s.isDefault" class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold">默认</span>
              </div>
              <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleDeleteSnippet(s.id)">
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>
            <pre class="text-[11px] text-slate-600 whitespace-pre-wrap bg-white rounded-xl border border-[#EAE6DF] p-2.5 font-sans">{{ s.content }}</pre>
          </div>
        </div>

        <div class="rounded-2xl bg-indigo-50/40 border border-indigo-200 p-4 space-y-2.5">
          <div class="text-xs font-extrabold text-indigo-900 flex items-center gap-1"><Sparkles class="w-3.5 h-3.5" /> 新增常用文案片段</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input v-model="newSnip.name" type="text" placeholder="片段名称（如：小红书爆款引流话术）" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
            <input v-model="newSnip.category" type="text" placeholder="所属分类（如：4K电影 / 通用推广）" class="px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          </div>
          <textarea v-model="newSnip.content" rows="3" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs" />
          <button type="button" data-testid="add-snippet-btn" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1" @click="handleCreateSnippet">
            <Plus class="w-3.5 h-3.5" /> 添加文案片段
          </button>
        </div>
      </section>

      <!-- 4. Account Quick Presets + 5. Runtime Environment Probe -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section class="studio-card p-5 space-y-3">
          <h2 class="font-extrabold text-base text-slate-900">4. 账号快捷预设管理（{{ presets.length }} 套）</h2>
          <div class="space-y-2">
            <div v-for="p in presets" :key="p.id" class="rounded-xl border border-[#EAE6DF] bg-[#FAF9F6] p-3 flex items-center justify-between text-xs">
              <div>
                <div class="font-bold text-slate-900">{{ p.name }}</div>
                <div class="text-[11px] text-slate-500">{{ p.description }} · 含 {{ p.accountIds.length }} 个账号</div>
              </div>
              <button type="button" class="text-slate-400 hover:text-rose-600" @click="handleDeletePreset(p.id)">
                <Trash2 class="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        <section class="studio-card p-5 space-y-3.5">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-1.5">
              <Wifi class="w-4 h-4 text-blue-600" />
              5. 运行环境连通检测（Chrome CDP / OneBot）
            </h2>
            <button
              type="button"
              data-testid="probe-runtime-btn"
              :disabled="probing"
              class="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1"
              @click="handleProbeRuntime"
            >
              <Loader2 v-if="probing" class="w-3.5 h-3.5 animate-spin" />
              <Wifi v-else class="w-3.5 h-3.5" />
              一键检测
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <label class="block font-bold text-slate-600 mb-1">默认 Chrome CDP 地址</label>
              <input v-model="settings.defaultCdpUrl" type="url" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono" />
            </div>
            <div>
              <label class="block font-bold text-slate-600 mb-1">默认 OneBot HTTP 地址</label>
              <input v-model="settings.defaultOneBotUrl" type="url" class="w-full px-3 py-2 rounded-xl border border-[#DFDBD2] font-mono" />
            </div>
          </div>

          <div v-if="probeResult" data-testid="runtime-probe-result" class="space-y-2 text-xs">
            <div class="rounded-xl p-3 border flex items-start gap-2" :class="probeResult.cdp.online ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'">
              <CheckCircle2 v-if="probeResult.cdp.online" class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <AlertTriangle v-else class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div><strong>Chrome CDP：</strong>{{ probeResult.cdp.message }}</div>
            </div>
            <div class="rounded-xl p-3 border flex items-start gap-2" :class="probeResult.oneBot.online ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'">
              <CheckCircle2 v-if="probeResult.oneBot.online" class="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <AlertTriangle v-else class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div><strong>OneBot v11：</strong>{{ probeResult.oneBot.message }}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
