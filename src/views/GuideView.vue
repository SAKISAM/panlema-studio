<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { NavPageKey } from '@shared/types';
import { api } from '@/api/client';
import {
  CheckCircle2,
  ArrowRight,
  Cloud,
  Zap,
  Eraser,
  Link2,
  RefreshCw,
  BookOpen,
  PlayCircle,
  Send,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'navigate', page: NavPageKey): void;
  (e: 'openTour'): void;
  (e: 'tryDemo'): void;
}>();

const stats = ref({
  totalAccounts: 0,
  realAccounts: 0,
  sharesCount: 0,
  expiredShares: 0,
  syncCount: 0,
  librariesCount: 0,
});

const stages: Array<{
  step: number;
  title: string;
  color: string;
  icon: any;
  actions: Array<{ label: string; desc: string; page: NavPageKey }>;
}> = [
  {
    step: 1,
    title: '1　绑定网盘',
    color: 'from-blue-600 to-indigo-600',
    icon: Cloud,
    actions: [
      { label: '我的网盘', desc: '绑定账号，浏览和管理文件', page: 'drives' },
      { label: '本地上传', desc: '上传文件到指定目录', page: 'upload' },
    ],
  },
  {
    step: 2,
    title: '2　找资源，存进网盘',
    color: 'from-indigo-600 to-violet-600',
    icon: Zap,
    actions: [
      { label: '一键转链', desc: '粘贴文案，换成自己的链接', page: 'transfer' },
      { label: '文本转链', desc: '保留原文排版，只换链接', page: 'text_convert' },
      { label: '批量转存', desc: '按日期或分类自动建目录', page: 'transfer_batch' },
      { label: '跨盘搬运', desc: '在不同网盘之间搬文件', page: 'cross_transfer' },
      { label: '全网盘搜', desc: '按关键词查找资源', page: 'search' },
    ],
  },
  {
    step: 3,
    title: '3　整理文件',
    color: 'from-rose-500 to-orange-500',
    icon: Eraser,
    actions: [
      { label: '广告清理', desc: '找出并删除夹带的广告', page: 'ad_remove' },
      { label: '广告植入', desc: '批量放入你的推广素材', page: 'ad_add' },
      { label: '批量改名', desc: '去广告词、替换、加前后缀', page: 'batch_rename' },
      { label: 'AI 整理', desc: '自动归类和规范命名', page: 'smart_organize' },
    ],
  },
  {
    step: 4,
    title: '4　分享与监控',
    color: 'from-emerald-600 to-teal-600',
    icon: Link2,
    actions: [
      { label: '批量分享', desc: '一次生成多条分享链接', page: 'create_share' },
      { label: '分享与测活', desc: '检查失效链接并补链', page: 'shares' },
      { label: '数据监控', desc: '重点链接失效时提醒', page: 'monitor' },
    ],
  },
  {
    step: 5,
    title: '5　自动化',
    color: 'from-amber-500 to-orange-600',
    icon: RefreshCw,
    actions: [
      { label: '自动同步', desc: '源链接更新后自动转存', page: 'sync' },
      { label: '智能追更', desc: '按剧名和清晰度追连载', page: 'smart_follow' },
      { label: '资源库', desc: '用海报卡片整理资源', page: 'library' },
      { label: '订阅导入', desc: '订阅频道或用口令导入', page: 'subscriptions' },
      { label: 'API Key', desc: '让脚本和机器人调用', page: 'api_keys' },
    ],
  },
  {
    step: 6,
    title: '6　发帖推广',
    color: 'from-rose-600 to-indigo-600',
    icon: Send,
    actions: [
      { label: '电脑发帖', desc: '用浏览器插件同步到多个平台', page: 'push_posts' },
      { label: '手机发帖', desc: '自动配图和文案，跳转 App 发布', page: 'push_mobile_express' },
      { label: 'QQ 群发', desc: '复制消息，逐群标记进度', page: 'push_qq_groups' },
      { label: '素材合集', desc: '把多条分享合成一篇', page: 'push_materials' },
    ],
  },
];

onMounted(async () => {
  try {
    const [accRes, shareRes, syncRes, libRes] = await Promise.all([
      api.getAccounts(),
      api.getShares(),
      api.getSyncTasks(),
      api.getLibraries(),
    ]);
    stats.value = {
      totalAccounts: accRes.accounts.length,
      realAccounts: accRes.accounts.filter((a) => a.mode === 'real').length,
      sharesCount: shareRes.summary.total,
      expiredShares: shareRes.summary.expired,
      syncCount: syncRes.tasks.length,
      librariesCount: libRes.libraries.length,
    };
  } catch {
    // non-fatal
  }
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="guide-view">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <p class="text-sm text-slate-600 leading-relaxed">按顺序走一遍，或直接打开需要的功能。</p>
      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#DFDBD2] text-slate-700 font-semibold text-sm inline-flex items-center gap-1.5 transition"
          @click="emit('openTour')"
        >
          快速了解
        </button>
        <button
          type="button"
          data-testid="guide-try-demo-btn"
          class="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm inline-flex items-center gap-1.5 transition"
          @click="emit('tryDemo')"
        >
          <PlayCircle class="w-4 h-4" />
          用示例试一次
        </button>
      </div>
    </div>

    <!-- Live Readiness Checklist -->
    <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'drives')">
        <CheckCircle2 class="w-7 h-7 shrink-0" :class="stats.totalAccounts > 0 ? 'text-emerald-500' : 'text-slate-300'" />
        <div>
          <div class="text-xs font-bold text-slate-500">已绑定网盘</div>
          <div class="text-lg font-extrabold text-slate-900">
            {{ stats.totalAccounts }} 个
          </div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'shares')">
        <CheckCircle2 class="w-7 h-7 shrink-0" :class="stats.expiredShares === 0 ? 'text-emerald-500' : 'text-rose-500'" />
        <div>
          <div class="text-xs font-bold text-slate-500">我的分享</div>
          <div class="text-lg font-extrabold text-slate-900">
            {{ stats.sharesCount }} 条 <span v-if="stats.expiredShares > 0" class="text-xs text-rose-600">({{ stats.expiredShares }} 失效)</span>
          </div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'sync')">
        <CheckCircle2 class="w-7 h-7 shrink-0 text-blue-500" />
        <div>
          <div class="text-xs font-bold text-slate-500">自动同步</div>
          <div class="text-lg font-extrabold text-slate-900">{{ stats.syncCount }} 个</div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'library')">
        <BookOpen class="w-7 h-7 shrink-0 text-indigo-500" />
        <div>
          <div class="text-xs font-bold text-slate-500">资源库</div>
          <div class="text-lg font-extrabold text-slate-900">{{ stats.librariesCount }} 个</div>
        </div>
      </div>
    </section>

    <!-- 5-Stage Complete Feature Map -->
    <div class="space-y-5">
      <section v-for="stage in stages" :key="stage.step" class="studio-card overflow-hidden">
        <div class="px-5 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6] flex items-center gap-3">
          <div class="w-10 h-10 rounded-2xl bg-gradient-to-br text-white flex items-center justify-center shadow-sm shrink-0" :class="stage.color">
            <component :is="stage.icon" class="w-5 h-5" />
          </div>
          <div>
            <h2 class="font-extrabold text-slate-900 text-base sm:text-lg">{{ stage.title }}</h2>
          </div>
        </div>

        <div class="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <button
            v-for="act in stage.actions"
            :key="act.page"
            type="button"
            :data-testid="`guide-goto-${act.page}`"
            class="text-left rounded-2xl border border-[#EAE6DF] bg-[#FAF9F6] hover:bg-blue-50/60 hover:border-blue-300 p-4 flex flex-col justify-between gap-2.5 transition group"
            @click="emit('navigate', act.page)"
          >
            <div>
              <div class="font-extrabold text-sm text-slate-900 group-hover:text-blue-700 flex items-center justify-between gap-2">
                <span>{{ act.label }}</span>
                <ArrowRight class="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition shrink-0" />
              </div>
              <p class="text-xs text-slate-500 mt-1 leading-relaxed">{{ act.desc }}</p>
            </div>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
