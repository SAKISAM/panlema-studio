<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { ApiKeyRecord } from '@shared/types';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import { formatTimeAgo } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { KeyRound, Plus, Copy, RefreshCw, Trash2, Terminal, CheckCircle2, Play } from 'lucide-vue-next';

const toast = useToast();
const { requireVipAction } = useLicense();
const keys = ref<ApiKeyRecord[]>([]);
const newKeyName = ref('');
const testOutput = ref('');
const testing = ref(false);

const origin = computed(() => (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3005'));
const sampleKey = computed(() => keys.value[0]?.apiKey || 'pb_live_your_api_key');

async function loadKeys() {
  const res = await api.getApiKeys();
  keys.value = res.keys;
}

async function handleCreate() {
  if (!requireVipAction('开放 API Key')) return;
  try {
    const res = await api.createApiKey(newKeyName.value.trim() || '外部脚本调用密钥');
    toast.success(res.message);
    newKeyName.value = '';
    await loadKeys();
  } catch (err: any) {
    if (!isVipRequiredError(err)) toast.error(err.message);
  }
}

async function handleReset(key: ApiKeyRecord) {
  if (!requireVipAction('开放 API Key')) return;
  try {
    const res = await api.resetApiKey(key.id);
    toast.info(res.message);
    await loadKeys();
  } catch (err: any) {
    if (!isVipRequiredError(err)) toast.error(err.message);
  }
}

async function handleToggle(key: ApiKeyRecord) {
  if (!requireVipAction('开放 API Key')) return;
  try {
    await api.toggleApiKey(key.id, !key.enabled);
    await loadKeys();
  } catch (err: any) {
    if (!isVipRequiredError(err)) toast.error(err.message);
  }
}

async function handleDelete(key: ApiKeyRecord) {
  await api.deleteApiKey(key.id);
  toast.info('已删除该 API Key');
  await loadKeys();
}

async function copyKey(val: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success('已复制 API Key 到剪贴板！');
  } catch {
    toast.info(val);
  }
}

async function handleLiveTest(key: ApiKeyRecord) {
  testing.value = true;
  try {
    const res = await api.testOpenApiStatus(key.apiKey);
    testOutput.value = JSON.stringify(res, null, 2);
    toast.success(`OpenAPI 鉴权通过！调用次数已累加`);
    await loadKeys();
  } catch (err: any) {
    testOutput.value = JSON.stringify({ error: err.message }, null, 2);
    toast.error(err.message);
  } finally {
    testing.value = false;
  }
}

onMounted(() => {
  void loadKeys();
});
</script>

<template>
  <div class="space-y-6 max-w-5xl mx-auto" data-testid="api-keys-view">
    <PageGuideBanner
      page-key="api_keys"
      purpose="签发本机 OpenAPI Key，让微信群机器人、Telegram Bot、快捷指令或 Python 脚本远程调用本工作台执行测活与转存！"
      :steps="['输入备注名一键生成 OpenAPI Key（可随时重置或停用）', '点「实测调用」直接验证 X-API-Key 鉴权接口是否跑通', '复制下方 cURL / Python 示例代码接入你的自动化脚本']"
    />

    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">开放 API Key（ApiKeys）</h1>
      <p class="text-sm text-slate-500 mt-1">标准 HTTP + <code class="text-blue-700 font-bold">X-API-Key</code> 鉴权接口，方便外部脚本与群机器人联动。</p>
    </div>

    <!-- Create Key Bar -->
    <section class="studio-card p-5 flex flex-col sm:flex-row gap-3">
      <input
        v-model="newKeyName"
        data-testid="new-apikey-name-input"
        type="text"
        placeholder="输入密钥用途备注（如：微信群机器人 / 苹果快捷指令）"
        class="flex-1 px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white text-sm"
      />
      <button
        type="button"
        data-testid="create-apikey-btn"
        class="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 shadow-md shadow-blue-600/20 shrink-0"
        @click="handleCreate"
      >
        <Plus class="w-4 h-4" />
        生成新 API Key
      </button>
    </section>

    <!-- Keys List -->
    <section class="space-y-3">
      <div v-for="k in keys" :key="k.id" class="studio-card p-5 space-y-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="space-y-1.5 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <KeyRound class="w-4 h-4 text-blue-600" />
              <span class="font-extrabold text-slate-900 text-sm">{{ k.name }}</span>
              <span
                class="px-2 py-0.5 rounded-full text-[11px] font-bold"
                :class="k.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'"
              >
                {{ k.enabled ? '启用中' : '已停用' }}
              </span>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <code class="px-3 py-1 rounded-lg bg-slate-900 text-emerald-300 text-xs font-mono">{{ k.apiKey }}</code>
              <button type="button" class="text-xs font-bold text-blue-600 hover:underline inline-flex items-center gap-1" @click="copyKey(k.apiKey)">
                <Copy class="w-3.5 h-3.5" /> 复制
              </button>
            </div>
            <div class="text-xs text-slate-500">
              累计调用：<strong>{{ k.callCount }}</strong> 次 · 最近调用：{{ formatTimeAgo(k.lastUsedAt) }}
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              :data-testid="`test-apikey-${k.id}`"
              :disabled="testing || !k.enabled"
              class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs inline-flex items-center gap-1"
              @click="handleLiveTest(k)"
            >
              <Play class="w-3.5 h-3.5" /> 实测调用
            </button>
            <button type="button" class="px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-bold text-slate-700 inline-flex items-center gap-1" @click="handleReset(k)">
              <RefreshCw class="w-3.5 h-3.5" /> 重置
            </button>
            <button type="button" class="px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-bold text-slate-700" @click="handleToggle(k)">
              {{ k.enabled ? '停用' : '启用' }}
            </button>
            <button type="button" class="p-2 rounded-xl border border-[#DFDBD2] text-slate-400 hover:text-rose-600" @click="handleDelete(k)">
              <Trash2 class="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Live Test Output -->
    <section v-if="testOutput" class="studio-card p-5 border-emerald-200 bg-emerald-50/30 space-y-2">
      <div class="text-xs font-extrabold text-emerald-800 flex items-center gap-1.5">
        <CheckCircle2 class="w-4 h-4 text-emerald-600" />
        实测接口返回结果 (GET /api/open/v1/status)
      </div>
      <pre class="rounded-xl bg-slate-900 text-emerald-300 p-4 text-xs overflow-x-auto">{{ testOutput }}</pre>
    </section>

    <!-- Standard OpenAPI Docs -->
    <section class="studio-card p-5 space-y-4">
      <h2 class="font-extrabold text-sm text-slate-900 flex items-center gap-2">
        <Terminal class="w-4 h-4 text-indigo-600" />
        标准调用文档示例
      </h2>
      <div class="space-y-3 text-xs">
        <div>
          <div class="font-bold text-slate-700 mb-1">1. 查询工作台状态与账号统计（cURL）</div>
          <pre class="rounded-xl bg-slate-900 text-slate-100 p-3.5 overflow-x-auto">curl -H "X-API-Key: {{ sampleKey }}" {{ origin }}/api/open/v1/status</pre>
        </div>
        <div>
          <div class="font-bold text-slate-700 mb-1">2. 远程调用网盘链接测活（cURL）</div>
          <pre class="rounded-xl bg-slate-900 text-slate-100 p-3.5 overflow-x-auto">curl -X POST {{ origin }}/api/open/v1/link-check \
  -H "Content-Type: application/json" \
  -H "X-API-Key: {{ sampleKey }}" \
  -d '{"url":"https://pan.quark.cn/s/studio4k88a1","passcode":"8866"}'</pre>
        </div>
      </div>
    </section>
  </div>
</template>
