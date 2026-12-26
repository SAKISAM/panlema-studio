<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import QRCode from 'qrcode';
import type { ExtensionDownloadInfo, NavPageKey } from '@shared/types';
import { CONTENT_PLATFORM_GROUPS, CONTENT_PLATFORMS } from '@shared/syncPlatforms';
import { api } from '@/api/client';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { APP_VERSION } from '@/utils/appUpdater';
import { useToast } from '@/composables/useToast';
import PageGuideBanner from '@/components/PageGuideBanner.vue';
import {
  Laptop,
  Smartphone,
  Download,
  CheckCircle2,
  QrCode,
  Copy,
  PlusSquare,
  Globe,
  Monitor,
  Puzzle,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'navigate', page: NavPageKey): void;
  (e: 'openPwaInstall'): void;
}>();

const toast = useToast();
const isAndroidApp = computed(() => isAndroidNative());

const extInfo = ref<ExtensionDownloadInfo | null>(null);
const loading = ref(true);
const mobileOrigin = ref('');
const qrDataUrl = ref('');

const mobileExpressUrl = computed(() => {
  const base = (mobileOrigin.value || window.location.origin).replace(/\/+$/, '');
  return `${base}/#/push/mobile-express`;
});

async function refreshQr() {
  try {
    qrDataUrl.value = await QRCode.toDataURL(mobileExpressUrl.value, {
      width: 240,
      margin: 2,
      color: {
        dark: '#1F2437',
        light: '#FFFFFF',
      },
    });
  } catch {
    qrDataUrl.value = '';
  }
}

watch(mobileExpressUrl, () => {
  void refreshQr();
});

async function copyMobileUrl() {
  try {
    await navigator.clipboard.writeText(mobileExpressUrl.value);
    toast.success('已复制手机端访问网址，发到微信文件传输助手即可秒开！');
  } catch {
    toast.info(mobileExpressUrl.value);
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制 ${label}！`);
  } catch {
    toast.info(text);
  }
}

onMounted(async () => {
  mobileOrigin.value = window.location.origin;
  void refreshQr();
  try {
    extInfo.value = await api.getExtensionDownloadInfo();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="space-y-6 max-w-6xl mx-auto" data-testid="client-download-view">
    <div
      v-if="isAndroidApp"
      class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs sm:text-sm text-emerald-950 leading-relaxed"
    >
      你正在使用安卓 App，核心功能都可在手机上完成。以下安装包和浏览器插件供电脑使用。
    </div>

    <PageGuideBanner
      page-key="client_downloads"
      purpose="电脑装桌面端，浏览器装插件，手机扫码即用。数据保存在本机。"
      :steps="['桌面端：下载安装包，打开即用', '浏览器插件：下载并解压，拖入扩展管理页', '手机：扫码打开，添加到主屏幕']"
    />

    <!-- CARD 1 (FULL WIDTH): Desktop Client Installers (.exe + .dmg) -->
    <section class="studio-card overflow-hidden" data-testid="desktop-installer-card">
      <div class="px-6 py-5 bg-gradient-to-r from-[#1769F5] to-[#1254CC] text-white flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Monitor class="w-6 h-6 text-[#F8B800]" />
          </div>
          <div>
            <h2 class="font-extrabold text-lg leading-tight">桌面端</h2>
            <p class="text-xs text-blue-100 mt-0.5">完整功能，无需另外部署</p>
          </div>
        </div>
      </div>

      <div class="p-6 space-y-5">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <!-- Windows NSIS -->
          <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 flex flex-col justify-between gap-3">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-sm text-[#1F2437]">Windows</span>
                <span class="px-2 py-0.5 rounded-full bg-[#EEF4FF] text-[#1254CC] text-[10px] font-bold">x64 NSIS</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-Windows-Setup.exe</div>
              <p class="text-xs text-slate-500 leading-relaxed">Windows 10 / 11</p>
            </div>
            <button
              type="button"
              class="w-full py-2.5 px-3 rounded-xl bg-[#1769F5] hover:bg-[#1254CC] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              @click="copyText(`git tag v${APP_VERSION} && git push origin v${APP_VERSION}`, 'GitHub Actions 一键出包命令')"
            >
              <Download class="w-3.5 h-3.5" />
              复制 CI 自动构建指令
            </button>
          </div>

          <!-- macOS Apple Silicon -->
          <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 flex flex-col justify-between gap-3">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-sm text-[#1F2437]">macOS</span>
                <span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">arm64 / x64</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-macOS-arm64.dmg</div>
              <p class="text-xs text-slate-500 leading-relaxed">Apple 芯片与 Intel 均可，拖入 Applications 即可</p>
            </div>
            <button
              type="button"
              class="w-full py-2.5 px-3 rounded-xl bg-[#1F2437] hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              @click="copyText('npm run desktop:pack:mac', 'macOS DMG 打包命令')"
            >
              <Laptop class="w-3.5 h-3.5" />
              复制 macOS 打包命令
            </button>
          </div>

            <!-- Android APK Highlight -->
          <div class="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-col justify-between gap-2.5">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-sm text-emerald-950">安卓 App</span>
                <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">APK</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-Android.apk</div>
              <p class="text-xs text-slate-600 leading-relaxed">
                手机独立运行，不依赖电脑
              </p>
            </div>
            <button
              type="button"
              class="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              @click="emit('navigate', 'push_mobile_express')"
            >
              <Smartphone class="w-3.5 h-3.5" />
              试用手机发帖
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Dual Cards: Open-Source Extension vs Mobile H5/PWA -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <!-- LEFT CARD: Open-Source Browser Extension -->
      <section class="studio-card overflow-hidden flex flex-col justify-between" data-testid="desktop-extension-card">
        <div>
          <div class="px-6 py-5 bg-gradient-to-r from-[#1769F5] to-[#2563EB] text-white flex items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                <Puzzle class="w-6 h-6 text-[#F8B800]" />
              </div>
              <div>
                <h2 class="font-extrabold text-lg leading-tight">浏览器插件</h2>
                <p class="text-xs text-blue-100 mt-0.5">盘了嘛助手 · Chrome / Edge</p>
              </div>
            </div>
            <span
              v-if="extInfo"
              class="px-2.5 py-1 rounded-full bg-white/20 text-xs font-extrabold shrink-0"
            >
              v{{ extInfo.version }}
            </span>
          </div>

          <div class="p-6 space-y-5">
            <!-- Package Status Strip -->
            <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 flex flex-wrap items-center justify-between gap-3">
              <div class="space-y-1">
                <div class="text-sm font-extrabold text-[#1F2437] flex items-center gap-1.5">
                  <CheckCircle2 v-if="extInfo?.available" class="w-4 h-4 text-[#2F9E5B]" />
                  {{ extInfo?.fileName || 'panlema-assistant-extension.zip' }}
                </div>
                <div class="text-xs text-slate-500">
                  {{ loading ? '正在检测离线包...' : extInfo?.available ? `${extInfo.sizeLabel}` : '离线包尚未构建，请运行 npm run build:extension' }}
                </div>
              </div>

              <a
                v-if="extInfo?.available"
                :href="extInfo.downloadUrl"
                download="panlema-assistant-extension.zip"
                data-testid="download-extension-zip-btn"
                class="px-5 py-3 rounded-2xl bg-[#1769F5] hover:bg-[#1254CC] text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-lg shadow-[#1769F5]/25 transition"
              >
                <Download class="w-4 h-4" />
                下载插件
              </a>
            </div>

            <!-- Key Capabilities -->
            <div class="space-y-2">
              <div class="text-xs font-extrabold text-slate-500">能做什么</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div class="rounded-xl bg-[#EEF4FF] border border-[#BFDBFE] p-2.5 font-bold text-[#1254CC]">关联夸克、百度账号</div>
                <div class="rounded-xl bg-indigo-50/70 border border-indigo-200 p-2.5 font-bold text-indigo-900">抓取网页里的网盘链接</div>
                <div class="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5 font-bold text-emerald-900">同步发布到多个平台</div>
                <div class="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5 font-bold text-amber-900">连接本机或自建后端</div>
              </div>
            </div>

            <!-- 22 Supported Platforms Grouped Matrix -->
            <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-3.5 space-y-2.5" data-testid="client-extension-platforms">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-extrabold text-[#1F2437]">支持 {{ CONTENT_PLATFORMS.length }} 个主流内容平台</span>
              </div>
              <div class="space-y-2">
                <div v-for="group in CONTENT_PLATFORM_GROUPS" :key="group.id" class="space-y-1">
                  <div class="text-[11px] font-bold text-slate-500">
                    {{ group.icon }} {{ group.name }}（{{ CONTENT_PLATFORMS.filter((p) => p.group === group.id).length }}）
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    <span
                      v-for="p in CONTENT_PLATFORMS.filter((item) => item.group === group.id)"
                      :key="p.id"
                      class="px-2 py-0.5 rounded-lg bg-white border border-[#E2DAC9] text-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <span>{{ p.icon }}</span>
                      <span>{{ p.shortName }}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3-Step Visual Install Guide -->
            <div class="rounded-2xl border border-[#E2DAC9] p-4 space-y-3">
              <div class="font-extrabold text-sm text-[#1F2437]">安装步骤</div>
              <ol class="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                <li class="flex items-start gap-2.5">
                  <span class="w-5 h-5 rounded-full bg-[#1769F5] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">1</span>
                  <span>点击上方 <strong>「下载插件」</strong>，把下载到的 <code class="px-1.5 py-0.5 rounded bg-slate-100 font-mono">panlema-assistant-extension.zip</code> 右键解压成一个文件夹。</span>
                </li>
                <li class="flex items-start gap-2.5">
                  <span class="w-5 h-5 rounded-full bg-[#1769F5] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">2</span>
                  <div class="space-y-1.5">
                    <div>打开浏览器扩展管理页，并在右上角开启 <strong>「开发人员模式」</strong>：</div>
                    <div class="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        class="px-2.5 py-1 rounded-lg bg-[#EEF4FF] hover:bg-blue-100 text-[#1254CC] font-mono font-bold text-[11px] inline-flex items-center gap-1"
                        @click="copyText('edge://extensions', 'Edge 扩展页地址')"
                      >
                        edge://extensions <Copy class="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono font-bold text-[11px] inline-flex items-center gap-1"
                        @click="copyText('chrome://extensions', 'Chrome 扩展页地址')"
                      >
                        chrome://extensions <Copy class="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </li>
                <li class="flex items-start gap-2.5">
                  <span class="w-5 h-5 rounded-full bg-[#1769F5] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">3</span>
                  <span>点击 <strong>「加载解压缩的扩展」</strong>（或直接把解压出来的文件夹拖进窗口），浏览器右上角出现盘了嘛蓝色云朵图标，点一下即刻展开侧边栏！</span>
                </li>
              </ol>
            </div>

          </div>
        </div>
      </section>

      <!-- RIGHT CARD: Mobile H5 / PWA Zero-Install Home Screen Icon -->
      <section class="studio-card overflow-hidden flex flex-col justify-between" data-testid="mobile-pwa-card">
        <div>
          <div class="px-6 py-5 bg-gradient-to-r from-[#2F9E5B] to-teal-600 text-white flex items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                <Smartphone class="w-6 h-6 text-[#F8B800]" />
              </div>
              <div>
                <h2 class="font-extrabold text-lg leading-tight">手机网页版</h2>
                <p class="text-xs text-emerald-100 mt-0.5">安卓、iPhone 均可，无需安装</p>
              </div>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-white/20 text-xs font-extrabold shrink-0">PWA</span>
          </div>

          <div class="p-6 space-y-5">
            <!-- QR Code & Editable LAN/Domain Address -->
            <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-5 flex flex-col sm:flex-row items-center gap-5">
              <div class="bg-white p-3 rounded-2xl border border-[#E2DAC9] shadow-xs shrink-0">
                <img
                  v-if="qrDataUrl"
                  :src="qrDataUrl"
                  data-testid="mobile-pwa-qr-img"
                  alt="手机端扫码直达二维码"
                  class="w-40 h-40 object-contain"
                />
                <div v-else class="w-40 h-40 flex items-center justify-center text-slate-300">
                  <QrCode class="w-12 h-12" />
                </div>
              </div>

              <div class="space-y-3 flex-1 min-w-0 w-full">
                <div class="font-extrabold text-sm text-[#1F2437]">手机扫码打开</div>
                <p class="text-xs text-slate-500 leading-relaxed">
                  手机打不开时，把下方地址改成电脑的局域网 IP，如 <code class="font-mono">http://192.168.1.8:3005</code>
                </p>

                <div class="flex items-center gap-1.5">
                  <div class="relative flex-1 min-w-0">
                    <Globe class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      v-model="mobileOrigin"
                      type="text"
                      class="w-full pl-8 pr-3 py-2 rounded-xl border border-[#DFDBD2] bg-white text-xs font-mono text-slate-800"
                    />
                  </div>
                  <button
                    type="button"
                    class="px-3 py-2 rounded-xl bg-[#1F2437] hover:bg-slate-800 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1"
                    @click="copyMobileUrl"
                  >
                    <Copy class="w-3.5 h-3.5" />
                    复制
                  </button>
                </div>

                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="px-3.5 py-2 rounded-xl bg-[#2F9E5B] hover:bg-emerald-700 text-white font-extrabold text-xs inline-flex items-center gap-1.5"
                    @click="emit('navigate', 'push_mobile_express')"
                  >
                    打开手机发帖
                  </button>
                  <button
                    type="button"
                    data-testid="client-open-pwa-modal-btn"
                    class="px-3.5 py-2 rounded-xl bg-[#EEF4FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1254CC] font-extrabold text-xs inline-flex items-center gap-1.5"
                    @click="emit('openPwaInstall')"
                  >
                    <PlusSquare class="w-3.5 h-3.5" />
                    安装指引
                  </button>
                </div>
              </div>
            </div>

            <!-- iOS & Android 3-Step Plain Chinese Guide -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="rounded-2xl border border-[#BFDBFE] bg-[#EEF4FF]/55 p-4 space-y-2">
                <div class="font-extrabold text-xs text-[#1254CC]">iPhone（Safari）</div>
                <ol class="space-y-1.5 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  <li>用苹果自带 <strong>Safari</strong> 打开上方网址</li>
                  <li>点底部中间 <strong>「分享 ↑」</strong> → 下滑点 <strong>「添加到主屏幕」</strong></li>
                  <li>点右上角 <strong>「添加」</strong>，手机桌面出现盘了嘛独立图标！</li>
                </ol>
              </div>

              <div class="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
                <div class="font-extrabold text-xs text-emerald-900">安卓手机</div>
                <ol class="space-y-1.5 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  <li>用 <strong>Chrome / Edge / 系统浏览器</strong> 打开上方网址</li>
                  <li>点弹窗 <strong>「一键添加到桌面」</strong> 或右上角 <strong>「⋮ 菜单」</strong></li>
                  <li>选择 <strong>「添加到主屏幕 / 安装应用」</strong>，全屏秒开！</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
