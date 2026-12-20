<script setup lang="ts">
import { Crown, CheckCircle2, Sparkles, ShieldCheck, X, Unlock, ExternalLink } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import { usePlanMode, type PlanDisplayMode } from '@/composables/usePlanMode';
import { useToast } from '@/composables/useToast';

defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { mode, allModes, setMode } = usePlanMode();
const toast = useToast();

const freeFeatures = [
  '盘了嘛助手开源浏览器插件（Chrome / Edge 免翻墙直装）',
  '一键四合一转链：自动清广告 + 植入推广 + 去水印改名',
  '夸克 / 百度网盘真实扫码登录与文件管理器',
  '分享链接批量测活、失效红灯置顶与一键补链',
  '手机 2 步极速发 PWA（自动生成 3:4 / 16:9 推广配图卡）',
  '全本机 SQLite 存储，零云端强制上传，MIT 开源透明',
];

const vipFeatures = [
  '多平台极简分发矩阵（浏览器插件同步 6 大主流平台 / 手机 2 步极速发 / QQ 群极速群发）',
  '素材库合集归并一键分发与进阶 QQ 群自动机器人推送支持',
  '跨网盘大文件分片搬运与智能追更（4K 剧集 / 课程连载增量同步）',
  'AI 智能整理分类方案与 TMDB 影视海报元数据批量刮削',
  '开放 API Key 与多端配置同步（预留盘了嘛官网账号体系鉴权）',
  '盘了嘛官方会员社群指导、防风控策略与专属更新通道',
];

function selectMode(next: PlanDisplayMode) {
  setMode(next);
  const hit = allModes.find((m) => m.id === next);
  toast.success(`已切换权益展示视角：${hit?.badge || next}（本机功能继续全量可用）`);
}
</script>

<template>
  <div
    v-if="visible"
    data-testid="rights-modal"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    @click.self="emit('close')"
  >
    <div class="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-[#E2DAC9]">
      <!-- Header -->
      <div class="bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] px-6 py-5 text-white relative">
        <button
          type="button"
          data-testid="close-rights-modal-btn"
          class="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 transition"
          aria-label="关闭权益说明"
          @click="emit('close')"
        >
          <X class="w-4 h-4" />
        </button>

        <div class="flex items-center gap-3">
          <BrandMark size="md" badge />
          <div>
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F8B800]/25 border border-[#F8B800]/50 text-[#FEF3C7] text-[11px] font-extrabold mb-1">
              <Crown class="w-3.5 h-3.5 text-[#F8B800]" />
              盘了嘛 Open-Core 免费 / VIP 权益体系
            </div>
            <h2 class="text-xl sm:text-2xl font-extrabold tracking-tight">权益模式与版本对比说明</h2>
          </div>
        </div>
      </div>

      <div class="p-6 space-y-5">
        <!-- Mode Switcher -->
        <div class="space-y-2">
          <div class="text-xs font-extrabold text-slate-500">切换当前工作台权益模式标识（本地版默认全功能解锁，方便阿川与学员零门槛体验）</div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              v-for="item in allModes"
              :key="item.id"
              type="button"
              :data-testid="`plan-mode-${item.id}`"
              class="rounded-2xl border-2 p-3.5 text-left transition"
              :class="
                mode === item.id
                  ? 'border-[#1769F5] bg-[#EEF4FF] shadow-sm'
                  : 'border-[#E2DAC9] bg-[#FCFBF7] hover:border-[#BFDBFE]'
              "
              @click="selectMode(item.id)"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-extrabold text-xs text-[#1F2437]">{{ item.badge }}</span>
                <span
                  v-if="mode === item.id"
                  class="px-2 py-0.5 rounded-full bg-[#1769F5] text-white text-[10px] font-bold"
                >
                  当前
                </span>
              </div>
              <p class="text-[11px] text-slate-600 mt-1.5 leading-relaxed">{{ item.subtitle }}</p>
            </button>
          </div>
        </div>

        <!-- Free vs VIP Comparison -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <!-- Open-Source Free -->
          <div class="rounded-2xl border border-[#BFDBFE] bg-[#EEF4FF]/55 p-5 space-y-3">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <ShieldCheck class="w-5 h-5 text-[#1769F5]" />
                <h3 class="font-extrabold text-base text-[#1F2437]">公开免费版（MIT 开源）</h3>
              </div>
              <span class="px-2.5 py-0.5 rounded-full bg-[#1769F5] text-white text-[11px] font-extrabold">永久免费</span>
            </div>
            <ul class="space-y-2 text-xs text-slate-700">
              <li v-for="feat in freeFeatures" :key="feat" class="flex items-start gap-2">
                <CheckCircle2 class="w-4 h-4 text-[#1769F5] shrink-0 mt-0.5" />
                <span>{{ feat }}</span>
              </li>
            </ul>
          </div>

          <!-- VIP Membership -->
          <div class="rounded-2xl border-2 border-[#F8B800] bg-gradient-to-b from-[#FFFBEB] to-white p-5 space-y-3">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <Crown class="w-5 h-5 text-[#C47F00]" />
                <h3 class="font-extrabold text-base text-[#1F2437]">盘了嘛 VIP 会员权益</h3>
              </div>
              <span class="px-2.5 py-0.5 rounded-full bg-[#F8B800] text-[#1F2437] text-[11px] font-extrabold">专业矩阵</span>
            </div>
            <ul class="space-y-2 text-xs text-slate-700">
              <li v-for="feat in vipFeatures" :key="feat" class="flex items-start gap-2">
                <Sparkles class="w-4 h-4 text-[#C47F00] shrink-0 mt-0.5" />
                <span>{{ feat }}</span>
              </li>
            </ul>
          </div>
        </div>

        <!-- Local Unlock Guarantee + Official Website Auth Hook -->
        <div class="rounded-2xl bg-[#F6F2E8] border border-[#E2DAC9] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-start gap-2.5 text-xs text-[#1F2437]">
            <Unlock class="w-4 h-4 text-[#2F9E5B] shrink-0 mt-0.5" />
            <div>
              <strong>当前为本地单机工作台（已全功能解锁）：</strong>
              所有 11 大板块均已开放体验；后续商业化发布时，可一键对接「盘了嘛」官网账号鉴权（<code>panlama.com</code>）完成 VIP 自动激活。
            </div>
          </div>
          <a
            href="https://panlama.com"
            target="_blank"
            rel="noopener noreferrer"
            class="px-4 py-2 rounded-xl bg-[#1769F5] hover:bg-[#1254CC] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            访问盘了嘛官网
            <ExternalLink class="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  </div>
</template>
