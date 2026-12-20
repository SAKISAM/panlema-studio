<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { NavPageKey } from '@shared/types';
import { api } from '@/api/client';
import {
  GraduationCap,
  CheckCircle2,
  ArrowRight,
  Cloud,
  Zap,
  Eraser,
  Link2,
  RefreshCw,
  Sparkles,
  BookOpen,
  PlayCircle,
  Send,
  Download,
  Smartphone,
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
  subtitle: string;
  color: string;
  icon: any;
  actions: Array<{ label: string; desc: string; page: NavPageKey }>;
}> = [
  {
    step: 1,
    title: '第一步 · 绑定网盘与管理文件',
    subtitle: '支持夸克/百度手机扫码直登，以及其他 8 大网盘 Cookie 绑定，内置体验沙盒零门槛练手',
    color: 'from-blue-600 to-indigo-600',
    icon: Cloud,
    actions: [
      { label: '我的网盘与文件管理', desc: '扫码绑定账号、浏览目录、新建/移动/预览文件', page: 'drives' },
      { label: '本地上传与上传记录', desc: '上传本地推广素材或文件到指定网盘目录', page: 'upload' },
    ],
  },
  {
    step: 2,
    title: '第二步 · 搜资源、转存与跨盘搬运',
    subtitle: '把别人的杂乱文案或全网好资源，一键批量存进自己的网盘，甚至原位替换整段推广文案',
    color: 'from-indigo-600 to-violet-600',
    icon: Zap,
    actions: [
      { label: '⚡ 一键转链（四合一主页）', desc: '粘贴杂乱文案 → 自动清广告/插推广/改名/出新链', page: 'transfer' },
      { label: '📝 文本原位转链', desc: '保持原推广文案排版，原地把别人链接换成自己的', page: 'text_convert' },
      { label: '📥 批量转存与路径模板', desc: '按日期/分类自动建目录批量转存并查历史明细', page: 'transfer_batch' },
      { label: '🔄 跨网盘搬运', desc: '夸克搬百度、阿里搬迅雷，支持并发分片与断点续传', page: 'cross_transfer' },
      { label: '🔍 全网盘搜', desc: '按关键词/网盘/分类搜全网资源，一键测活并转存', page: 'search' },
    ],
  },
  {
    step: 3,
    title: '第三步 · 深度清理广告、植入推广与批量改名',
    subtitle: '三大独立专业工作台，先扫描预览确认再执行，绝不帮别人打广告，也不怕误删文件',
    color: 'from-rose-500 to-orange-500',
    icon: Eraser,
    actions: [
      { label: '🧹 广告清理工作台', desc: '扫描目录列出所有二维码/网址广告与命中原因，勾选清理', page: 'ad_remove' },
      { label: '📢 广告植入工作台', desc: '批量向多个文件夹顶层或递归植入你的防失联引流卡', page: 'ad_add' },
      { label: '✏️ 批量重命名工作台', desc: '去广告词/查找替换/正则/前缀后缀/S01E01 预览执行', page: 'batch_rename' },
      { label: '🤖 AI 智能整理', desc: '扫描杂乱目录自动规划分类归档与规范命名方案', page: 'smart_organize' },
    ],
  },
  {
    step: 4,
    title: '第四步 · 批量分享、防失效测活与数据监控',
    subtitle: '统一批量出链、全量红绿灯测活、一键补链复活，并对核心流量链接开启定时监控告警',
    color: 'from-emerald-600 to-teal-600',
    icon: Link2,
    actions: [
      { label: '🎁 批量创建分享', desc: '多文件夹统一设有效期/提取码，按自定义模板导出', page: 'create_share' },
      { label: '🔗 分享与链接测活', desc: '全量测活、在线看分享目录、红灯置顶一键补链与导出', page: 'shares' },
      { label: '📊 分享数据监控', desc: '持续追踪浏览量/转存量趋势、失效告警与剧集探针', page: 'monitor' },
    ],
  },
  {
    step: 5,
    title: '第五步 · 自动追更、海报资源库与开放接口',
    subtitle: '让连载剧集与课程自动追更，搭建高颜值海报资源库，并开放 API Key 对接群机器人',
    color: 'from-amber-500 to-orange-600',
    icon: RefreshCw,
    actions: [
      { label: '🔁 自动同步任务', desc: '定时比对源分享增量变化并自动同步，查看基线历史', page: 'sync' },
      { label: '📺 智能追更', desc: '按剧名/4K清晰度追连载 E01..E24，自动匹配封面出链', page: 'smart_follow' },
      { label: '🗂️ 资源库与影视刮削', desc: '海报卡片库 + TMDB 批量刮削 + 共享口令导出', page: 'library' },
      { label: '📡 订阅与口令导入', desc: '一键订阅精选源，或粘贴订阅码/口令批量导入', page: 'subscriptions' },
      { label: '🔑 开放 API & 专业设置', desc: '签发 OpenAPI Key、查看日志通知、配置全部设置', page: 'api_keys' },
    ],
  },
  {
    step: 6,
    title: '第六步 · 一键多平台分发推广（盘了嘛自动分发）',
    subtitle: '把刚转存清理好的纯净网盘链接，一键分发到修罗论坛、QQ频道、微信公众号、微博、百度贴吧与 QQ 群，形成「转存 → 清广告 → 出新链 → 发 6 大平台」闭环！',
    color: 'from-rose-600 to-indigo-600',
    icon: Send,
    actions: [
      { label: '📊 分发仪表盘', desc: '查看今日/累计发帖、成功率、7/14天趋势图与过期账号告警', page: 'push_dashboard' },
      { label: '📱 手机 2 步极速发', desc: '自动生成高清推广配图卡 + 5 大平台文案，10 秒直达 App 0 风控手发', page: 'push_mobile_express' },
      { label: '🚀 一键发帖与作业控制', desc: '6 大平台并发发帖、演练/实发切换、暂停恢复与帖子测活', page: 'push_posts' },
      { label: '🤖 自动发帖与轮次池', desc: '按分类轮次自动排发、任务资源池与账号快捷预设', page: 'push_tasks' },
      { label: '🖼️ 分发资源中心 & 素材合集', desc: '同步本地网盘分享、拆分/切封面、多条合集归并推队列', page: 'push_resources' },
      { label: '👤 平台账号与论坛签到', desc: '统一管理 6 大平台账号与修罗论坛一键批量签到领积分', page: 'push_accounts' },
      { label: '💬 QQ群定时 & 📣 批量群发', desc: 'OneBot 同步活跃群、定时轮发、多资源多群一次性群发与追溯', page: 'push_qq_groups' },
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
    <!-- Hero Banner -->
    <section class="rounded-3xl bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] text-white p-6 sm:p-8 shadow-xl shadow-[#1769F5]/20 relative overflow-hidden">
      <div class="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div class="space-y-2.5 max-w-2xl">
          <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold">
            <GraduationCap class="w-4 h-4 text-[#F8B800]" />
            盘了嘛工作台（Panlema Studio）· 11 大板块零精简全功能地图
          </div>
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">新人指引中心 · 6 阶段玩转网盘与多平台自动分发</h1>
          <p class="text-sm sm:text-base text-blue-100 leading-relaxed">
            所有专业功能一个没少，全部按「绑网盘 → 搜/转资源 → 清广告/改名 → 分享监控 → 自动追更 → 一键多平台分发推广」排好顺序。点任意卡片即可直达功能，每页顶部都有可折叠的 3 步提示条！
          </p>
        </div>

        <div class="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0">
          <button
            type="button"
            data-testid="guide-try-demo-btn"
            class="px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-lg transition"
            @click="emit('tryDemo')"
          >
            <PlayCircle class="w-4 h-4" />
            马上填入演示文案试跑一次
          </button>
          <button
            type="button"
            class="px-5 py-2.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center justify-center gap-1.5 transition"
            @click="emit('openTour')"
          >
            <Sparkles class="w-4 h-4 text-amber-300" />
            打开 10 秒弹窗速览卡
          </button>
        </div>
      </div>
    </section>

    <!-- Dual Client Distribution Highlight Strip -->
    <section class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <button
        type="button"
        data-testid="guide-goto-client_downloads"
        class="studio-card p-5 text-left border-2 border-blue-200 bg-gradient-to-r from-blue-50/80 to-indigo-50/80 hover:border-blue-400 transition flex items-center justify-between gap-4 group"
        @click="emit('navigate', 'client_downloads')"
      >
        <div class="flex items-start gap-3">
          <div class="w-11 h-11 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-600/20">
            <Download class="w-5 h-5" />
          </div>
          <div>
            <div class="font-extrabold text-sm sm:text-base text-slate-900 group-hover:text-[#1769F5]">📦 桌面安装包 / 盘了嘛助手插件 / 手机桌标（三端分发中心）</div>
            <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">下载 Chrome/Edge 文章同步助手离线包（免 F12 抄 Cookie），或手机扫码添加到主屏幕！</p>
          </div>
        </div>
        <ArrowRight class="w-5 h-5 text-blue-600 shrink-0 group-hover:translate-x-0.5 transition" />
      </button>

      <button
        type="button"
        data-testid="guide-goto-push_mobile_express"
        class="studio-card p-5 text-left border-2 border-emerald-200 bg-gradient-to-r from-emerald-50/80 to-teal-50/80 hover:border-emerald-400 transition flex items-center justify-between gap-4 group"
        @click="emit('navigate', 'push_mobile_express')"
      >
        <div class="flex items-start gap-3">
          <div class="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-600/20">
            <Smartphone class="w-5 h-5" />
          </div>
          <div>
            <div class="font-extrabold text-sm sm:text-base text-slate-900 group-hover:text-emerald-700">📱 手机 2 步极速发社媒</div>
            <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">实时生成小红书/抖音高清配图卡 + 5 大平台爆款文案，10 秒 0 风控直达 App 发帖！</p>
          </div>
        </div>
        <ArrowRight class="w-5 h-5 text-emerald-600 shrink-0 group-hover:translate-x-0.5 transition" />
      </button>
    </section>

    <!-- Live Readiness Checklist -->
    <section class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'drives')">
        <CheckCircle2 class="w-7 h-7 shrink-0" :class="stats.totalAccounts > 0 ? 'text-emerald-500' : 'text-slate-300'" />
        <div>
          <div class="text-xs font-bold text-slate-500">已绑定网盘</div>
          <div class="text-lg font-extrabold text-slate-900">
            {{ stats.totalAccounts }} 个 <span v-if="stats.realAccounts > 0" class="text-xs text-blue-600">(含 {{ stats.realAccounts }} 真实)</span>
          </div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'shares')">
        <CheckCircle2 class="w-7 h-7 shrink-0" :class="stats.expiredShares === 0 ? 'text-emerald-500' : 'text-rose-500'" />
        <div>
          <div class="text-xs font-bold text-slate-500">链接管家</div>
          <div class="text-lg font-extrabold text-slate-900">
            {{ stats.sharesCount }} 条 <span v-if="stats.expiredShares > 0" class="text-xs text-rose-600">({{ stats.expiredShares }} 失效)</span>
          </div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'sync')">
        <CheckCircle2 class="w-7 h-7 shrink-0 text-blue-500" />
        <div>
          <div class="text-xs font-bold text-slate-500">自动同步任务</div>
          <div class="text-lg font-extrabold text-slate-900">{{ stats.syncCount }} 个运行中</div>
        </div>
      </div>
      <div class="studio-card p-4 flex items-center gap-3 cursor-pointer hover:border-blue-300 transition" @click="emit('navigate', 'library')">
        <BookOpen class="w-7 h-7 shrink-0 text-indigo-500" />
        <div>
          <div class="text-xs font-bold text-slate-500">海报资源库</div>
          <div class="text-lg font-extrabold text-slate-900">{{ stats.librariesCount }} 个专题库</div>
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
            <p class="text-xs text-slate-500 mt-0.5">{{ stage.subtitle }}</p>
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
            <span class="text-[11px] font-bold text-blue-600">直达该功能 →</span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>
