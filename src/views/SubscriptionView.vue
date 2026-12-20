<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { SubscriptionSource } from '@shared/types';
import { api } from '@/api/client';
import { DRIVE_MAP } from '@/constants/drives';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import { Rss, KeyRound, CheckCircle2, Plus, Zap, Sparkles } from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'sendToTransfer', text: string): void;
}>();

const toast = useToast();
const activeTab = ref<'my' | 'recommended' | 'password'>('my');
const mySubs = ref<SubscriptionSource[]>([]);
const recommended = ref<SubscriptionSource[]>([]);
const codeText = ref('');
const importing = ref(false);

async function loadData() {
  try {
    const res = await api.getSubscriptions();
    mySubs.value = res.mySubscriptions;
    recommended.value = res.recommended;
  } catch (err: any) {
    toast.error(err.message);
  }
}

async function handleToggle(sub: SubscriptionSource) {
  const res = await api.toggleSubscription(sub.id);
  toast.success(res.message);
  await loadData();
}

async function handleImportPassword() {
  if (!codeText.value.trim()) {
    toast.error('请先粘贴订阅码、资源口令或包含链接的文本');
    return;
  }
  importing.value = true;
  try {
    const res = await api.importByPassword(codeText.value.trim());
    toast.success(res.message);
    codeText.value = '';
    activeTab.value = 'my';
    await loadData();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    importing.value = false;
  }
}

function sendSubToTransfer(sub: SubscriptionSource) {
  const txt = sub.items
    .map((it) => `${it.title}\n${it.shareUrl}${it.passcode ? ` 提取码：${it.passcode}` : ''}`)
    .join('\n\n');
  emit('sendToTransfer', txt);
  toast.success(`已把订阅源「${sub.name}」的 ${sub.items.length} 条资源送进一键转链！`);
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="subscription-view">
    <PageGuideBanner
      page-key="subscriptions"
      purpose="一键订阅精选资源频道，或粘贴别人发给你的订阅码/共享资源库口令（如 SUB-AIKIT-2026 / PANLEME-MOV-4K88）批量解析导入！"
      :steps="['在「推荐订阅源」里一键订阅感兴趣的专题频道', '在「口令批量导入」粘贴订阅码或带链接的口令一键导入', '在「我的订阅」点一键送去转链批量收录到自己网盘']"
    />

    <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">订阅与口令导入（Subscriptions）</h1>
        <p class="text-sm text-slate-500 mt-1">我的订阅（MySubscriptions）、推荐订阅源（RecommendedSubscriptions）与口令导入（PasswordImport）。</p>
      </div>

      <div class="inline-flex p-1 rounded-2xl bg-white border border-[#EAE6DF]">
        <button
          type="button"
          data-testid="sub-tab-my"
          class="px-3.5 py-2 rounded-xl text-xs font-bold transition"
          :class="activeTab === 'my' ? 'bg-blue-600 text-white' : 'text-slate-600'"
          @click="activeTab = 'my'"
        >
          我的订阅 ({{ mySubs.length }})
        </button>
        <button
          type="button"
          data-testid="sub-tab-recommended"
          class="px-3.5 py-2 rounded-xl text-xs font-bold transition"
          :class="activeTab === 'recommended' ? 'bg-blue-600 text-white' : 'text-slate-600'"
          @click="activeTab = 'recommended'"
        >
          推荐订阅源 ({{ recommended.length }})
        </button>
        <button
          type="button"
          data-testid="sub-tab-password"
          class="px-3.5 py-2 rounded-xl text-xs font-bold transition"
          :class="activeTab === 'password' ? 'bg-blue-600 text-white' : 'text-slate-600'"
          @click="activeTab = 'password'"
        >
          🔑 口令导入
        </button>
      </div>
    </div>

    <!-- My Subscriptions -->
    <div v-if="activeTab === 'my'" class="space-y-4">
      <div v-if="mySubs.length === 0" class="studio-card p-10 text-center text-sm text-slate-400">
        还没有订阅任何频道，切到「推荐订阅源」或「口令导入」添加吧！
      </div>
      <div v-for="sub in mySubs" :key="sub.id" class="studio-card p-5 space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">已订阅</span>
              <span class="px-2 py-0.5 rounded border text-[11px] font-bold" :class="[DRIVE_MAP[sub.driveType]?.badgeBg, DRIVE_MAP[sub.driveType]?.badgeText]">
                {{ DRIVE_MAP[sub.driveType]?.shortName }}
              </span>
              <span class="text-xs font-mono text-slate-500">{{ sub.subscribeCode }}</span>
            </div>
            <h3 class="font-extrabold text-base text-slate-900">{{ sub.name }}</h3>
            <p class="text-xs text-slate-500">{{ sub.description }} · 作者：{{ sub.author }}</p>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1"
              @click="sendSubToTransfer(sub)"
            >
              <Zap class="w-3.5 h-3.5 text-amber-300" />
              全套送去转链 ({{ sub.itemCount }})
            </button>
            <button type="button" class="px-3 py-2 rounded-xl border border-[#DFDBD2] text-xs font-bold text-slate-600" @click="handleToggle(sub)">
              取消订阅
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-[#F0ECE4]">
          <div v-for="(it, idx) in sub.items" :key="idx" class="rounded-xl bg-[#FAF9F6] border border-[#EAE6DF] px-3 py-2 text-xs flex items-center justify-between gap-2">
            <span class="font-bold text-slate-800 truncate">{{ it.title }}</span>
            <span class="font-mono text-blue-600 shrink-0">{{ it.passcode ? `码:${it.passcode}` : '公开' }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Recommended Subscriptions -->
    <div v-else-if="activeTab === 'recommended'" class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div v-for="sub in recommended" :key="sub.id" class="studio-card p-5 flex flex-col justify-between gap-4">
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold inline-flex items-center gap-1">
              <Rss class="w-3 h-3" /> {{ sub.category }}
            </span>
            <span class="text-xs font-mono text-slate-400">{{ sub.subscribeCode }}</span>
          </div>
          <h3 class="font-extrabold text-base text-slate-900">{{ sub.name }}</h3>
          <p class="text-xs text-slate-500 leading-relaxed">{{ sub.description }}</p>
        </div>

        <div class="flex items-center justify-between pt-3 border-t border-[#F0ECE4]">
          <span class="text-xs text-slate-500">含 {{ sub.itemCount }} 条精选资源 · {{ sub.author }}</span>
          <button
            type="button"
            class="px-4 py-2 rounded-xl font-bold text-xs inline-flex items-center gap-1 transition"
            :class="sub.isSubscribed ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-blue-600 hover:bg-blue-700 text-white'"
            @click="handleToggle(sub)"
          >
            <CheckCircle2 v-if="sub.isSubscribed" class="w-3.5 h-3.5" />
            <Plus v-else class="w-3.5 h-3.5" />
            {{ sub.isSubscribed ? '已订阅' : '一键订阅' }}
          </button>
        </div>
      </div>
    </div>

    <!-- PasswordImport -->
    <section v-else class="studio-card p-6 space-y-4">
      <div class="flex items-center justify-between flex-wrap gap-2">
        <h2 class="font-extrabold text-base text-slate-900 flex items-center gap-2">
          <KeyRound class="w-5 h-5 text-blue-600" />
          订阅码 / 资源口令一键导入（PasswordImport）
        </h2>
        <div class="flex gap-2">
          <button
            type="button"
            class="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1"
            @click="codeText = 'SUB-AIKIT-2026'"
          >
            <Sparkles class="w-3.5 h-3.5" /> 填入测试订阅码
          </button>
          <button
            type="button"
            class="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold"
            @click="codeText = 'PANLEME-MOV-4K88'"
          >
            填入测试资源库口令
          </button>
        </div>
      </div>

      <textarea
        v-model="codeText"
        data-testid="password-import-input"
        rows="5"
        placeholder="粘贴订阅码（如 SUB-AIKIT-2026）、共享资源库口令（如 PANLEME-MOV-4K88），或直接粘贴多条网盘链接批量导入..."
        class="w-full rounded-2xl border border-[#DFDBD2] bg-[#FAF9F6] focus:bg-white p-4 text-sm font-mono"
      />

      <div class="flex justify-end">
        <button
          type="button"
          data-testid="password-import-submit-btn"
          :disabled="importing"
          class="px-6 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-extrabold text-sm shadow-md shadow-blue-600/20"
          @click="handleImportPassword"
        >
          {{ importing ? '正在解析导入...' : '一键解析并导入到我的订阅' }}
        </button>
      </div>
    </section>
  </div>
</template>
