<script setup lang="ts">
import { Sparkles, ClipboardPaste, Wand2, Share2, X, Zap } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';

defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'tryDemo'): void;
}>();
</script>

<template>
  <div
    v-if="visible"
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
    @click.self="emit('close')"
  >
    <div class="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-[#EAE6DF] overflow-hidden">
      <!-- Top warm banner -->
      <div class="bg-gradient-to-r from-[#1769F5] via-[#1254CC] to-[#1E3A8A] px-6 sm:px-8 py-6 text-white relative">
        <button
          type="button"
          class="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 transition"
          aria-label="关闭引导"
          @click="emit('close')"
        >
          <X class="w-5 h-5" />
        </button>
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-semibold mb-3">
          <Sparkles class="w-3.5 h-3.5 text-[#F8B800]" />
          盘了嘛官方工作台 · 10 秒快速上手
        </div>
        <div class="flex items-center gap-3">
          <BrandMark size="md" badge />
          <h2 class="text-2xl sm:text-3xl font-bold tracking-tight">欢迎来到盘了嘛工作台！</h2>
        </div>
        <p class="text-blue-100 text-sm sm:text-base mt-2">
          把别人发的杂乱网盘链接，3 步全自动变成<strong class="text-white">干干净净、带你自己推广信息</strong>的新链接。
        </p>
      </div>

      <!-- 3 visual steps -->
      <div class="p-6 sm:p-8 space-y-5">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-4 flex flex-col gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
              <ClipboardPaste class="w-5 h-5" />
            </div>
            <div class="text-xs font-bold text-blue-600">第 1 步</div>
            <div class="font-bold text-slate-900 text-base">整段文案直接粘贴</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              不管多乱的微信群/小红书文案，直接粘进去，系统自动挑出夸克、百度、阿里等链接和提取码。
            </p>
          </div>

          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-4 flex flex-col gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center font-bold">
              <Wand2 class="w-5 h-5" />
            </div>
            <div class="text-xs font-bold text-amber-600">第 2 步</div>
            <div class="font-bold text-slate-900 text-base">自动清广告 + 换水印</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              默认全开！自动删掉别人夹带的二维码/广告图，洗掉文件名水印，再塞进你自己的推广文件。
            </p>
          </div>

          <div class="rounded-2xl bg-[#F8F7F4] border border-[#EAE6DF] p-4 flex flex-col gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
              <Share2 class="w-5 h-5" />
            </div>
            <div class="text-xs font-bold text-emerald-600">第 3 步</div>
            <div class="font-bold text-slate-900 text-base">一键复制发出去</div>
            <p class="text-xs text-slate-600 leading-relaxed">
              自动生成你的全新分享链接和成品推广文案，点一下就能发群或发小红书，还帮你盯着链接挂没挂。
            </p>
          </div>
        </div>

        <div class="rounded-2xl bg-amber-50 border border-amber-200/80 px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-center gap-2.5">
          <span class="text-lg">💡</span>
          <span>
            <strong>零门槛先体验：</strong>我们已经帮你准备好了「体验沙盒网盘」，不用填任何账号也能立刻跑一遍完整流程！
          </span>
        </div>

        <div class="flex flex-col sm:flex-row gap-3 pt-1">
          <button
            type="button"
            data-testid="onboarding-try-demo"
            class="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-base shadow-lg shadow-blue-600/20 transition"
            @click="emit('tryDemo')"
          >
            <Zap class="w-5 h-5" />
            知道了，马上填入演示文案试一次！
          </button>
          <button
            type="button"
            data-testid="onboarding-close"
            class="px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm transition"
            @click="emit('close')"
          >
            我自己先逛逛
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
