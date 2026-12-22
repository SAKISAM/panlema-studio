<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Smartphone, X, Share, PlusSquare, Download, CheckCircle2 } from 'lucide-vue-next';

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const deferredPrompt = ref<BeforeInstallPromptEvent | null>(null);
const installed = ref(false);
const installing = ref(false);

const isIos = computed(() => {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
});

const isStandalone = computed(() => {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as any).standalone)
  );
});

function handleBeforeInstall(e: Event) {
  e.preventDefault();
  deferredPrompt.value = e as BeforeInstallPromptEvent;
}

function handleAppInstalled() {
  installed.value = true;
  deferredPrompt.value = null;
}

async function triggerAndroidInstall() {
  if (!deferredPrompt.value) return;
  installing.value = true;
  try {
    await deferredPrompt.value.prompt();
    const choice = await deferredPrompt.value.userChoice;
    if (choice.outcome === 'accepted') {
      installed.value = true;
    }
    deferredPrompt.value = null;
  } finally {
    installing.value = false;
  }
}

onMounted(() => {
  window.addEventListener('beforeinstallprompt', handleBeforeInstall);
  window.addEventListener('appinstalled', handleAppInstalled);
});

onUnmounted(() => {
  window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  window.removeEventListener('appinstalled', handleAppInstalled);
});
</script>

<template>
  <div
    v-if="props.visible"
    data-testid="pwa-install-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-md shadow-2xl border border-[#EAE6DF]">
      <!-- Sticky Header -->
      <div class="panlema-modal-header px-4 sm:px-5 py-3.5 sm:py-4 bg-gradient-to-r from-[#1769F5] to-[#1254CC] text-white">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Smartphone class="w-5 h-5 text-amber-300" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="font-extrabold text-sm sm:text-base leading-tight truncate">📲 添加到手机桌面</h3>
            <p class="text-[11px] sm:text-xs text-blue-100 mt-0.5 truncate">免下载安装包 · 1 秒变成桌面独立 App 图标</p>
          </div>
        </div>
        <button
          type="button"
          data-testid="close-pwa-modal-btn"
          class="panlema-modal-close-btn bg-white/20 hover:bg-white/30 border border-white/30 text-white"
          aria-label="关闭添加到桌面弹窗"
          title="关闭"
          @click="emit('close')"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <div class="panlema-modal-body p-4 sm:p-5 space-y-3.5">
        <div
          v-if="isStandalone || installed"
          class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-center gap-3 text-emerald-800 text-sm font-bold"
        >
          <CheckCircle2 class="w-6 h-6 text-emerald-600 shrink-0" />
          <span>太棒了！你已经在独立桌面 App 模式下使用盘了嘛工作台！</span>
        </div>

        <!-- Android One-Click Install when browser supports beforeinstallprompt -->
        <div
          v-else-if="deferredPrompt"
          class="rounded-2xl bg-blue-50 border border-blue-200 p-4 space-y-3"
        >
          <div class="text-sm font-extrabold text-blue-900">检测到你的浏览器支持一键安装桌面图标！</div>
          <button
            type="button"
            data-testid="pwa-native-install-btn"
            :disabled="installing"
            class="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-md shadow-blue-600/25"
            @click="triggerAndroidInstall"
          >
            <Download class="w-4 h-4" />
            {{ installing ? '正在添加到桌面...' : '一键添加到手机桌面（免应用商店）' }}
          </button>
        </div>

        <!-- iOS Safari Visual Guide -->
        <div
          class="rounded-2xl border p-4 space-y-2.5"
          :class="isIos ? 'border-blue-300 bg-blue-50/50' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-900">🍎 苹果 iPhone（Safari 浏览器）</span>
            <span v-if="isIos" class="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-bold">当前设备</span>
          </div>
          <ol class="space-y-2 text-xs text-slate-700">
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">1</span>
              <span class="flex items-center gap-1 flex-wrap">点击 Safari 底部中间的 <strong>分享按钮</strong> <Share class="w-3.5 h-3.5 inline text-blue-600" /></span>
            </li>
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">2</span>
              <span class="flex items-center gap-1 flex-wrap">向上滑动菜单，点击 <strong>「添加到主屏幕」</strong> <PlusSquare class="w-3.5 h-3.5 inline text-blue-600" /></span>
            </li>
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">3</span>
              <span>点右上角 <strong>「添加」</strong>，手机桌面即刻出现盘了嘛蓝色云朵图标！</span>
            </li>
          </ol>
        </div>

        <!-- Android Browser Guide -->
        <div
          class="rounded-2xl border p-4 space-y-2.5"
          :class="!isIos ? 'border-emerald-300 bg-emerald-50/40' : 'border-[#EAE6DF] bg-[#FAF9F6]'"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-extrabold text-slate-900">🤖 安卓手机（Chrome / Edge / 夸克 / 系统浏览器）</span>
            <span v-if="!isIos" class="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">推荐</span>
          </div>
          <ol class="space-y-2 text-xs text-slate-700">
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">1</span>
              <span>点浏览器右上角或底部 <strong>「⋮ 菜单」</strong> 按钮</span>
            </li>
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">2</span>
              <span>选择 <strong>「添加到主屏幕」</strong> 或 <strong>「安装应用」</strong></span>
            </li>
            <li class="flex items-start gap-2">
              <span class="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center shrink-0">3</span>
              <span>确认后即可像独立 App 一样全屏秒开，支持 2 步极速发社媒！</span>
            </li>
          </ol>
        </div>

      </div>

      <div class="panlema-modal-footer px-4 sm:px-5 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6]">
        <button
          type="button"
          class="w-full min-h-[42px] py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm transition"
          @click="emit('close')"
        >
          我知道了，关闭
        </button>
      </div>
    </div>
  </div>
</template>
