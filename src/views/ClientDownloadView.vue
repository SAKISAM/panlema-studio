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
import BrandMark from '@/components/BrandMark.vue';
import {
  Laptop,
  Smartphone,
  Download,
  CheckCircle2,
  ShieldCheck,
  QrCode,
  Copy,
  ArrowRight,
  PlusSquare,
  Globe,
  Sparkles,
  Monitor,
  Puzzle,
  HardDrive,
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
      <strong>📱 你正在使用盘了嘛工作台安卓独立 App（cn.panlema.studio）：</strong>
      本机已具备完整网盘登录、转链、广告清理、双源盘搜与极速发文能力；下方的 Windows / macOS 安装包与 Chrome / Edge 插件为电脑端配套工具，可在电脑访问官网或发布页下载。
    </div>

    <PageGuideBanner
      page-key="client_downloads"
      purpose="盘了嘛三端分发中心：一站式获取「盘了嘛工作台」Windows/macOS 桌面安装包、「盘了嘛助手」开源 Chrome/Edge 浏览器插件，以及「手机 2 步极速发」PWA 桌标！"
      :steps="['电脑重度运营：安装桌面客户端（.exe / .dmg），双击即启全 11 板块本地后端', '浏览器轻量同步：下载盘了嘛助手离线插件包，30 秒拖入 Edge/Chrome 扩展页', '手机随时随地发：扫码打开手机 2 步极速发并添加到主屏幕变独立图标']"
    />

    <!-- Top Hero -->
    <section class="rounded-3xl bg-gradient-to-r from-[#1F2437] via-[#1254CC] to-[#1769F5] text-white p-6 sm:p-8 shadow-xl flex flex-col lg:flex-row lg:items-center justify-between gap-5">
      <div class="space-y-2.5 max-w-2xl">
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold">
          <Sparkles class="w-4 h-4 text-[#F8B800]" />
          盘了嘛三端分发体系 · 桌面安装包 + 开源浏览器插件 + 手机 PWA 极速发
        </div>
        <div class="flex items-center gap-3">
          <BrandMark size="md" badge />
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">盘了嘛客户端与三端分发中心</h1>
        </div>
        <p class="text-sm text-blue-100 leading-relaxed">
          重型 11 板块多网盘后端封装为 Windows（<code class="font-mono">.exe</code>）/ macOS（<code class="font-mono">.dmg</code>）原生桌面安装包，数据 100% 存本机；浏览器端提供轻量开源「盘了嘛助手」插件；手机端免应用商店扫码即添 PWA 桌标！
        </p>
      </div>
      <div class="flex flex-wrap gap-2.5 shrink-0">
        <button
          type="button"
          class="px-5 py-3 rounded-2xl bg-[#F8B800] hover:bg-amber-400 text-[#1F2437] font-extrabold text-sm inline-flex items-center gap-2 shadow-lg"
          @click="emit('navigate', 'push_mobile_express')"
        >
          <Smartphone class="w-4 h-4" />
          体验手机 2 步极速发
          <ArrowRight class="w-4 h-4" />
        </button>
      </div>
    </section>

    <!-- CARD 1 (FULL WIDTH): Desktop Client Installers (.exe + .dmg) -->
    <section class="studio-card overflow-hidden" data-testid="desktop-installer-card">
      <div class="px-6 py-5 bg-gradient-to-r from-[#1769F5] to-[#1254CC] text-white flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Monitor class="w-6 h-6 text-[#F8B800]" />
          </div>
          <div>
            <h2 class="font-extrabold text-lg leading-tight">🖥️ 盘了嘛工作台 · 桌面客户端安装包（Panlema Studio）</h2>
            <p class="text-xs text-blue-100 mt-0.5">内置完整 11 板块后端 + 自动找空闲端口 + 本机 SQLite 持久化 + 系统托盘常驻</p>
          </div>
        </div>
        <span class="px-3 py-1 rounded-full bg-[#F8B800] text-[#1F2437] text-xs font-extrabold shrink-0">
          Windows .exe + macOS .dmg
        </span>
      </div>

      <div class="p-6 space-y-5">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <!-- Windows NSIS -->
          <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-4 flex flex-col justify-between gap-3">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span class="font-extrabold text-sm text-[#1F2437]">🪟 Windows 安装包</span>
                <span class="px-2 py-0.5 rounded-full bg-[#EEF4FF] text-[#1254CC] text-[10px] font-bold">x64 NSIS</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-Windows-Setup.exe</div>
              <p class="text-xs text-slate-500 leading-relaxed">支持 Windows 10 / 11，自定义安装目录、自动创建桌面快捷方式与系统托盘图标。</p>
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
                <span class="font-extrabold text-sm text-[#1F2437]">🍎 macOS 安装包</span>
                <span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">arm64 / x64</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-macOS-arm64.dmg</div>
              <p class="text-xs text-slate-500 leading-relaxed">原生支持 M1/M2/M3/M4 芯片与 Intel Mac，拖拽至 Applications 即可双击运行。</p>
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
                <span class="font-extrabold text-sm text-emerald-950">🤖 安卓独立版 APK</span>
                <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">真机直装</span>
              </div>
              <div class="text-xs font-mono text-slate-600 break-all">Panlema-Studio-{{ APP_VERSION }}-Android.apk</div>
              <p class="text-xs text-slate-600 leading-relaxed">
                100% 手机端独立运行，无需电脑后台！内置官方网页一键登录夸克/百度、本地转链洗广告、直接存图到相册并拉起系统分享。
              </p>
            </div>
            <button
              type="button"
              class="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              @click="emit('navigate', 'push_mobile_express')"
            >
              <Smartphone class="w-3.5 h-3.5" />
              体验手机极速发文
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
                <h2 class="font-extrabold text-lg leading-tight">🧩 盘了嘛助手 · 开源浏览器插件（MV3）</h2>
                <p class="text-xs text-blue-100 mt-0.5">Panlema Assistant · 轻量开源分发 · 兼容 Chrome / Edge</p>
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
                  {{ loading ? '正在检测离线包...' : extInfo?.available ? `离线安装包体积：${extInfo.sizeLabel} · Manifest V${extInfo.manifestVersion}` : '离线包尚未构建，请运行 npm run build:extension' }}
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
                一键下载插件包
              </a>
            </div>

            <!-- Key Capabilities -->
            <div class="space-y-2">
              <div class="text-xs font-extrabold text-slate-500">盘了嘛助手自带 4 大核心超能力</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div class="rounded-xl bg-[#EEF4FF] border border-[#BFDBFE] p-2.5 font-bold text-[#1254CC]">🔗 1 键关联夸克/百度账号（零配置上手）</div>
                <div class="rounded-xl bg-indigo-50/70 border border-indigo-200 p-2.5 font-bold text-indigo-900">🔍 任意网页一键抓取网盘链接与提取码</div>
                <div class="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5 font-bold text-emerald-900">🚀 22 个主流内容平台一键同步发布（覆盖 20+ 平台）</div>
                <div class="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5 font-bold text-amber-900">⚙️ 自由连本机桌面端或自建小主机后端</div>
              </div>
            </div>

            <!-- 22 Supported Platforms Grouped Matrix -->
            <div class="rounded-2xl bg-[#FCFBF7] border border-[#E2DAC9] p-3.5 space-y-2.5" data-testid="client-extension-platforms">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-extrabold text-[#1F2437]">✅ 完整覆盖 {{ CONTENT_PLATFORMS.length }} 个主流内容平台（4 大分类）</span>
                <span class="text-[11px] font-bold text-[#1769F5]">图文 / 社媒 / 知识 / 技术</span>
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
              <div class="font-extrabold text-sm text-[#1F2437]">📖 3 步极简安装指引（30 秒搞定）</div>
              <ol class="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                <li class="flex items-start gap-2.5">
                  <span class="w-5 h-5 rounded-full bg-[#1769F5] text-white text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">1</span>
                  <span>点击上方 <strong>「一键下载插件包」</strong>，把下载到的 <code class="px-1.5 py-0.5 rounded bg-slate-100 font-mono">panlema-assistant-extension.zip</code> 右键解压成一个文件夹。</span>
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

            <!-- Edge Store Domestic Distribution Tip -->
            <div class="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex items-start gap-3">
              <ShieldCheck class="w-5 h-5 text-[#2F9E5B] shrink-0 mt-0.5" />
              <div class="text-xs text-emerald-950 space-y-1 leading-relaxed">
                <div class="font-extrabold">💡 学员免翻墙分发说明（Microsoft Edge 商店 + 开源离线包双通道）</div>
                <p>
                  国内 Windows/Mac 用户自带的 <strong>Microsoft Edge 扩展商店全程国内直连免翻墙</strong>，后续上架 Edge Add-ons 后学员点 1 下「获取」即可自动更新；现阶段直接把本页导出的 <code class="font-mono font-bold">panlema-assistant-extension.zip</code> 发到学员群也能 30 秒拖入直装！
                </p>
              </div>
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
                <h2 class="font-extrabold text-lg leading-tight">📱 手机 2 步极速发 · 免安装 PWA 桌标</h2>
                <p class="text-xs text-emerald-100 mt-0.5">安卓 & 苹果通吃 · 免应用商店 · 添加到主屏幕秒变 App</p>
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
                <div class="font-extrabold text-sm text-[#1F2437]">手机扫一扫，直接打开「手机 2 步极速发」</div>
                <p class="text-xs text-slate-500 leading-relaxed">
                  如果当前是本机 <code class="font-mono">127.0.0.1</code>，可把下方地址改成你的电脑局域网 IP（如 <code class="font-mono">http://192.168.1.8:3005</code>）或公网域名，二维码会实时更新！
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
                    🚀 直接打开极速发工作台
                  </button>
                  <button
                    type="button"
                    data-testid="client-open-pwa-modal-btn"
                    class="px-3.5 py-2 rounded-xl bg-[#EEF4FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1254CC] font-extrabold text-xs inline-flex items-center gap-1.5"
                    @click="emit('openPwaInstall')"
                  >
                    <PlusSquare class="w-3.5 h-3.5" />
                    弹出桌面安装指引
                  </button>
                </div>
              </div>
            </div>

            <!-- iOS & Android 3-Step Plain Chinese Guide -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="rounded-2xl border border-[#BFDBFE] bg-[#EEF4FF]/55 p-4 space-y-2">
                <div class="font-extrabold text-xs text-[#1254CC]">🍎 苹果 iPhone（Safari）3 步添桌标</div>
                <ol class="space-y-1.5 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  <li>用苹果自带 <strong>Safari</strong> 打开上方网址</li>
                  <li>点底部中间 <strong>「分享 ↑」</strong> → 下滑点 <strong>「添加到主屏幕」</strong></li>
                  <li>点右上角 <strong>「添加」</strong>，手机桌面出现盘了嘛独立图标！</li>
                </ol>
              </div>

              <div class="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
                <div class="font-extrabold text-xs text-emerald-900">🤖 安卓手机 3 步添桌标</div>
                <ol class="space-y-1.5 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  <li>用 <strong>Chrome / Edge / 系统浏览器</strong> 打开上方网址</li>
                  <li>点弹窗 <strong>「一键添加到桌面」</strong> 或右上角 <strong>「⋮ 菜单」</strong></li>
                  <li>选择 <strong>「添加到主屏幕 / 安装应用」</strong>，全屏秒开！</li>
                </ol>
              </div>
            </div>

            <div class="rounded-2xl bg-amber-50/80 border border-amber-200 p-4 text-xs text-amber-950 leading-relaxed">
              <strong>✨ 为什么强烈推荐手机 PWA 极速发？</strong>
              无需折腾苹果企业签、免安卓报毒拦截；打开后底部 4 个大拇指 Tab（⚡转链 / 🚀极速发 / ☁️网盘 / 📋全部功能）随手可点，盘了嘛 11 大专业功能一个不少！
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
