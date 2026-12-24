<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  DriveAccount,
  DriveType,
  QrLoginStatus,
  QrProvider,
  QrSessionCreateResponse,
} from '@shared/types';
import { DRIVE_LIST, DRIVE_MAP, formatBytes } from '@/constants/drives';
import { api } from '@/api/client';
import { isVipRequiredError } from '@/api/vipError';
import {
  isAndroidNative,
  isRealCapacitorAndroid,
  nativeCheckInstalledAuthApps,
  nativeOpenAppForAuth,
  nativeOpenLoginWebView,
} from '@/mobile-engine/nativeBridge';
import { useToast } from '@/composables/useToast';
import { useLicense } from '@/composables/useLicense';
import { useWorkspaceMode } from '@/composables/useWorkspaceMode';
import {
  X,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Sparkles,
  ShieldCheck,
  Loader2,
  KeyRound,
  RefreshCw,
  Smartphone,
  Clock,
  Globe,
  Zap,
  Download,
} from 'lucide-vue-next';

const props = defineProps<{
  visible: boolean;
  initialProvider?: QrProvider;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'created', account?: DriveAccount): void;
}>();

const toast = useToast();
const { isVip, requireVipAction } = useLicense();
const { realAccounts } = useWorkspaceMode();
const hasOnlineRealAccounts = computed(() => realAccounts.value.some((a) => a.status === 'online'));

const isAndroidApp = computed(() => isAndroidNative());

type BindTab = 'webview' | 'qr' | 'cookie';
const activeTab = ref<BindTab>(isRealCapacitorAndroid() ? 'webview' : 'qr');
const webviewProvider = ref<QrProvider>('quark');
const webviewAlias = ref('');
const webviewLoggingIn = ref(false);
const webviewError = ref('');
const appJumpLoading = ref(false);
const appJumpProvider = ref<QrProvider>('quark');
const appJumpWaitingConfirm = ref(false);
const appJumpStatusMessage = ref('');
const installedApps = ref<{ quark: boolean; baiduNetdisk: boolean; baiduApp: boolean }>({
  quark: false,
  baiduNetdisk: false,
  baiduApp: false,
});

// ── QR Scan Login State ──────────────────────────────────────────────────────
const qrProvider = ref<QrProvider>('quark');
const qrAlias = ref('');
const qrLoading = ref(false);
const qrSession = ref<QrSessionCreateResponse | null>(null);
const qrStatus = ref<QrLoginStatus>('waiting');
const qrMessage = ref('正在生成安全登录二维码...');
const qrError = ref('');
const qrRemainingSeconds = ref(180);
const boundAccount = ref<DriveAccount | null>(null);

let pollTimer: ReturnType<typeof setInterval> | null = null;
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let autoCloseTimer: ReturnType<typeof setTimeout> | null = null;
let requestNonce = 0;

// ── Manual Cookie Fallback State ─────────────────────────────────────────────
const selectedDrive = ref<DriveType>('quark');
const accountName = ref('');
const cookieText = ref('');
const testing = ref(false);
const saving = ref(false);
const testResult = ref<{
  ok: boolean;
  message: string;
  nickname?: string;
  usedBytes?: number;
  totalBytes?: number;
} | null>(null);

const currentDriveMeta = computed(() => DRIVE_MAP[selectedDrive.value]);

const formattedCountdown = computed(() => {
  const sec = Math.max(0, qrRemainingSeconds.value);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const qrProviderConfig = computed(() => {
  if (qrProvider.value === 'baidu') {
    return {
      name: '百度网盘',
      accentHex: '#2563EB',
      appName: '百度网盘 App（或百度 App）',
      steps: '打开手机百度网盘 App → 点扫一扫 → 扫描下方二维码并点击确认登录',
    };
  }
  return {
    name: '夸克网盘',
    accentHex: '#4F46E5',
    appName: '夸克 App',
    steps: '打开手机夸克 App → 点右上角扫一扫 → 扫描下方二维码并点击确认登录',
  };
});

function stopQrTimers(cancelRemote = false) {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (autoCloseTimer) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }
  if (cancelRemote && qrSession.value && qrStatus.value !== 'confirmed') {
    const oldId = qrSession.value.sessionId;
    void api.cancelQrLogin(oldId).catch(() => {});
  }
}

async function startQrLogin() {
  stopQrTimers(true);
  if (hasOnlineRealAccounts.value && !isVip.value) {
    qrLoading.value = false;
    qrStatus.value = 'error';
    qrError.value = '免费版已绑定 1 个真实网盘账号，绑定第 2 个及以上真实账号需输入 VIP 激活码解锁';
    qrMessage.value = qrError.value;
    requireVipAction('多网盘不限账号');
    return;
  }
  const nonce = ++requestNonce;

  qrLoading.value = true;
  qrError.value = '';
  qrSession.value = null;
  boundAccount.value = null;
  qrStatus.value = 'waiting';
  qrMessage.value = `正在向${qrProviderConfig.value.name}官方申请真实登录二维码...`;
  qrRemainingSeconds.value = 180;

  try {
    const session = await api.createQrLogin(qrProvider.value, qrAlias.value.trim() || undefined);
    if (nonce !== requestNonce || !props.visible || (activeTab.value !== 'qr' && !appJumpWaitingConfirm.value)) {
      void api.cancelQrLogin(session.sessionId).catch(() => {});
      return;
    }

    qrSession.value = session;
    qrStatus.value = 'waiting';
    qrMessage.value =
      qrProvider.value === 'quark'
        ? '等待手机夸克 App 扫码...'
        : '等待手机百度网盘 / 百度 App 扫码...';

    const expMs = new Date(session.expiresAt).getTime();
    qrRemainingSeconds.value = Math.max(1, Math.ceil((expMs - Date.now()) / 1000));

    // 1-second visual countdown
    countdownTimer = setInterval(() => {
      if (qrRemainingSeconds.value > 0 && (qrStatus.value === 'waiting' || qrStatus.value === 'scanned')) {
        qrRemainingSeconds.value--;
      }
      if (qrRemainingSeconds.value <= 0 && (qrStatus.value === 'waiting' || qrStatus.value === 'scanned')) {
        qrStatus.value = 'expired';
        qrMessage.value = '二维码已过期，请点下方「刷新二维码」重新生成';
        stopQrTimers(false);
      }
    }, 1000);

    // 2-second status polling
    pollTimer = setInterval(() => {
      void pollOnce(session.sessionId, nonce);
    }, 2000);
  } catch (err: any) {
    if (nonce !== requestNonce) return;
    qrStatus.value = 'error';
    qrError.value = err?.message || '暂时无法获取登录二维码，请稍后重试或切到手动粘贴 Cookie';
    qrMessage.value = qrError.value;
  } finally {
    if (nonce === requestNonce) {
      qrLoading.value = false;
    }
  }
}

let pollingInFlight = false;
async function pollOnce(sessionId: string, nonce: number) {
  if (pollingInFlight || nonce !== requestNonce) return;
  pollingInFlight = true;
  try {
    const res = await api.getQrLoginStatus(sessionId, qrAlias.value.trim() || undefined);
    if (nonce !== requestNonce || !props.visible) return;

    qrStatus.value = res.status;
    qrMessage.value = res.message;
    if (typeof res.remainingSeconds === 'number') {
      qrRemainingSeconds.value = res.remainingSeconds;
    }

    if (res.status === 'confirmed') {
      stopQrTimers(false);
      appJumpWaitingConfirm.value = false;
      boundAccount.value = res.account || null;
      toast.success(
        `🎉 绑定成功！已自动连接「${res.account?.name || qrProviderConfig.value.name}」`
      );
      emit('created', res.account);
      autoCloseTimer = setTimeout(() => {
        if (props.visible) {
          emit('close');
        }
      }, 1500);
    } else if (res.status === 'expired' || res.status === 'error') {
      stopQrTimers(false);
      if (res.status === 'error') {
        qrError.value = res.message;
      }
    }
  } catch {
    // Keep polling through transient network glitches
  } finally {
    pollingInFlight = false;
  }
}

async function handleQrTabDirectJump() {
  if (!qrSession.value) return;
  if (qrProvider.value === 'baidu') {
    switchTab('webview');
    await handleNativeWebViewLogin('baidu', true);
    return;
  }
  const r = await nativeOpenAppForAuth({
    provider: qrProvider.value,
    qrUrl: qrSession.value.qrText,
    qrDataUrl: qrSession.value.qrDataUrl,
    mode: 'auto',
  });
  if (r.launched) {
    toast.info(r.message);
    return;
  }
  if (r.message) toast.info(r.message);
  switchTab('webview');
  await handleNativeWebViewLogin(qrProvider.value, true);
}

function selectQrProvider(provider: QrProvider) {
  if (qrProvider.value === provider && qrSession.value && qrStatus.value === 'waiting') {
    return;
  }
  qrProvider.value = provider;
  selectedDrive.value = provider;
  void startQrLogin();
}

function switchTab(tab: BindTab) {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
  if (tab === 'qr') {
    void startQrLogin();
  } else {
    stopQrTimers(true);
  }
}

function handleClose() {
  requestNonce++;
  appJumpWaitingConfirm.value = false;
  appJumpStatusMessage.value = '';
  stopQrTimers(true);
  emit('close');
}

function handleAppForegroundResume() {
  if (!props.visible) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (qrSession.value && (qrStatus.value === 'waiting' || qrStatus.value === 'scanned')) {
    const sid = qrSession.value.sessionId;
    const currentNonce = requestNonce;
    void pollOnce(sid, currentNonce);
    setTimeout(() => {
      if (props.visible && qrSession.value?.sessionId === sid && qrStatus.value !== 'confirmed') {
        void pollOnce(sid, currentNonce);
      }
    }, 900);
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleAppForegroundResume);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleAppForegroundResume);
  }
  if (isAndroidNative()) {
    void nativeCheckInstalledAuthApps()
      .then((res) => {
        installedApps.value = res;
      })
      .catch(() => {});
  }
});

watch(
  () => props.visible,
  (val) => {
    if (val) {
      activeTab.value = isRealCapacitorAndroid() ? 'webview' : 'qr';
      qrProvider.value = props.initialProvider || 'quark';
      webviewProvider.value = qrProvider.value;
      selectedDrive.value = qrProvider.value;
      qrAlias.value = '';
      webviewAlias.value = '';
      webviewError.value = '';
      appJumpWaitingConfirm.value = false;
      appJumpStatusMessage.value = '';
      testResult.value = null;
      cookieText.value = '';
      accountName.value = '';
      if (isAndroidNative()) {
        void nativeCheckInstalledAuthApps()
          .then((res) => {
            installedApps.value = res;
          })
          .catch(() => {});
      }
      if (activeTab.value === 'qr') {
        void startQrLogin();
      }
    } else {
      requestNonce++;
      stopQrTimers(true);
    }
  }
);

async function handleNativeWebViewLogin(provider: QrProvider, autoJumpApp = false) {
  if (hasOnlineRealAccounts.value && !requireVipAction('多网盘不限账号')) {
    return;
  }
  webviewProvider.value = provider;
  webviewLoggingIn.value = true;
  webviewError.value = '';
  try {
    const res = await nativeOpenLoginWebView({
      provider,
      ...(provider === 'quark' ? { url: 'https://pan.quark.cn/' } : {}),
      autoJumpApp,
      targetCookieKeys: provider === 'baidu' ? ['BDUSS', 'STOKEN'] : ['__pus', '__puus', '__kps'],
    });
    if (res.cancelled) {
      webviewError.value = '已取消网页登录，你可以随时再点一次按钮登录';
      return;
    }
    if (!res.success || !res.cookie) {
      webviewError.value = '还没有拿到登录状态，请在弹出的官方页面完成登录后再点右上角「完成授权」';
      return;
    }
    const synced = await api.browserSyncAccount({
      provider,
      cookie: res.cookie,
      alias: webviewAlias.value.trim() || undefined,
    });
    toast.success(`🎉 绑定成功！已自动连接「${synced.account?.name || (provider === 'baidu' ? '百度网盘' : '夸克网盘')}」`);
    emit('created', synced.account || undefined);
    handleClose();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      webviewError.value = err?.message || '网页登录授权失败，请重试或改用扫码/粘贴方式';
      toast.error(webviewError.value);
    }
  } finally {
    webviewLoggingIn.value = false;
  }
}

async function handleOneTapAppJump(provider: QrProvider, mode: 'auto' | 'scan_gallery' = 'auto') {
  if (hasOnlineRealAccounts.value && !requireVipAction('多网盘不限账号')) {
    return;
  }
  // Baidu official Android 1-tap SSO uses SAPI GrantWebActivity (openapp://<pkg>/passport/grantweb)
  // via wappass.baidu.com na2wap protocol — works for BOTH 百度网盘 App and 百度 App without QR "系统错误"!
  if (provider === 'baidu' && mode === 'auto') {
    stopQrTimers(true);
    appJumpWaitingConfirm.value = false;
    await handleNativeWebViewLogin('baidu', true);
    return;
  }

  stopQrTimers(true);
  const nonce = ++requestNonce;
  appJumpProvider.value = provider;
  qrProvider.value = provider;
  qrAlias.value = webviewAlias.value.trim() || qrAlias.value.trim();
  appJumpLoading.value = true;
  webviewError.value = '';
  appJumpStatusMessage.value = '';

  try {
    const session = await api.createQrLogin(provider, qrAlias.value || undefined);
    if (nonce !== requestNonce || !props.visible) {
      void api.cancelQrLogin(session.sessionId).catch(() => {});
      return;
    }

    qrSession.value = session;
    qrStatus.value = 'waiting';
    const expMs = new Date(session.expiresAt).getTime();
    qrRemainingSeconds.value = Math.max(1, Math.ceil((expMs - Date.now()) / 1000));

    const jumpRes = await nativeOpenAppForAuth({
      provider,
      qrUrl: session.qrText,
      qrDataUrl: session.qrDataUrl,
      mode,
    });

    if (jumpRes.launched) {
      appJumpWaitingConfirm.value = true;
      appJumpStatusMessage.value = jumpRes.message;
      qrMessage.value = jumpRes.message;
      toast.info(jumpRes.message);

      countdownTimer = setInterval(() => {
        if (qrRemainingSeconds.value > 0 && (qrStatus.value === 'waiting' || qrStatus.value === 'scanned')) {
          qrRemainingSeconds.value--;
        }
        if (qrRemainingSeconds.value <= 0 && (qrStatus.value === 'waiting' || qrStatus.value === 'scanned')) {
          qrStatus.value = 'expired';
          appJumpWaitingConfirm.value = false;
          stopQrTimers(false);
        }
      }, 1000);

      pollTimer = setInterval(() => {
        void pollOnce(session.sessionId, nonce);
      }, 1800);
      return;
    }

    // Fallback: cancel unused QR session and open official SSO WebView (with native app-scheme passthrough!)
    void api.cancelQrLogin(session.sessionId).catch(() => {});
    qrSession.value = null;
    if (jumpRes.message) {
      toast.info(jumpRes.message);
    }
    appJumpLoading.value = false;
    await handleNativeWebViewLogin(provider);
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      webviewError.value = err?.message || '拉起网盘 App 授权失败，请尝试下方网页登录';
      toast.error(webviewError.value);
    }
  } finally {
    appJumpLoading.value = false;
  }
}

watch(selectedDrive, () => {
  testResult.value = null;
});

onBeforeUnmount(() => {
  requestNonce++;
  stopQrTimers(true);
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleAppForegroundResume);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleAppForegroundResume);
  }
});

// ── Manual Cookie Actions ────────────────────────────────────────────────────

async function handleTestCookie() {
  testing.value = true;
  testResult.value = null;
  try {
    const res = await api.testCookie(selectedDrive.value, cookieText.value);
    testResult.value = res;
    if (res.ok) {
      toast.success('太好了！账号检测在线正常');
    } else {
      toast.error(res.message);
    }
  } catch (err: any) {
    testResult.value = { ok: false, message: err.message || '测试失败，请检查网络' };
  } finally {
    testing.value = false;
  }
}

async function handleSaveReal() {
  if (hasOnlineRealAccounts.value && !requireVipAction('多网盘不限账号')) {
    return;
  }
  if (!cookieText.value.trim()) {
    toast.error('请先粘贴你的浏览器 Cookie，或者直接切回左侧「手机扫码一键绑定」');
    return;
  }
  saving.value = true;
  try {
    const res = await api.createAccount({
      driveType: selectedDrive.value,
      mode: 'real',
      name: accountName.value.trim() || `我的${currentDriveMeta.value.name}`,
      cookie: cookieText.value.trim(),
    });
    toast.success(`已成功绑定「${currentDriveMeta.value.name}」真实账号！`);
    emit('created', res.account);
    handleClose();
  } catch (err: any) {
    if (!isVipRequiredError(err)) {
      toast.error(err.message);
    }
  } finally {
    saving.value = false;
  }
}

async function handleCreateSandbox() {
  saving.value = true;
  try {
    const drive = activeTab.value === 'qr' ? qrProvider.value : selectedDrive.value;
    const meta = DRIVE_MAP[drive];
    const res = await api.createAccount({
      driveType: drive,
      mode: 'sandbox',
      name: (activeTab.value === 'qr' ? qrAlias.value : accountName.value).trim() || `演示${meta.name}账号`,
    });
    toast.success(`已为你创建「${meta.name}」体验沙盒账号，零配置立刻可用！`);
    emit('created', res.account);
    handleClose();
  } catch (err: any) {
    toast.error(err.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div
    v-if="visible"
    data-testid="add-account-modal"
    class="panlema-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs"
    @click.self="handleClose"
  >
    <div class="panlema-modal-panel bg-white rounded-3xl max-w-2xl shadow-2xl border border-[#EAE6DF]">
      <!-- Sticky Header -->
      <div class="panlema-modal-header px-4 sm:px-6 py-4 border-b border-[#EAE6DF] bg-[#FAF9F6]">
        <div class="min-w-0 flex-1">
          <h3 class="text-base sm:text-xl font-extrabold text-slate-900 flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span>绑定我的网盘</span>
            <span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[11px] sm:text-xs font-bold shrink-0">
              {{ isAndroidApp ? '单机直登' : '零门槛扫码' }}
            </span>
          </h3>
          <p class="text-[11px] sm:text-xs text-slate-500 mt-0.5 line-clamp-2">
            {{ isAndroidApp ? '登录凭证只保存在你自己的手机本地存储中，绝不上传任何第三方服务器' : '登录凭证只保存在你自己的电脑本地数据库，绝不上传任何第三方服务器' }}
          </p>
        </div>
        <button
          type="button"
          data-testid="close-add-account-modal"
          class="panlema-modal-close-btn bg-slate-100 hover:bg-slate-200 border border-slate-300/80 text-slate-700"
          aria-label="关闭绑定网盘弹窗"
          title="关闭"
          @click="handleClose"
        >
          <X class="w-5 h-5 stroke-[2.4]" />
        </button>
      </div>

      <!-- Mode Switcher Tabs -->
      <div class="px-4 sm:px-6 pt-3 pb-1 bg-white shrink-0">
        <div
          class="grid gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-[#F4F2ED] border border-[#EAE6DF]"
          :class="isAndroidApp ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-[1.35fr_1fr]'"
        >
          <button
            v-if="isAndroidApp"
            type="button"
            data-testid="tab-webview-bind"
            class="min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition text-center leading-snug"
            :class="
              activeTab === 'webview'
                ? 'bg-white text-blue-700 shadow-sm ring-1 ring-blue-600/15'
                : 'text-slate-600 hover:text-slate-900'
            "
            @click="switchTab('webview')"
          >
            <Globe class="w-4 h-4 shrink-0" />
            <span>⚡ 拉起 App / 一键直登（推荐）</span>
          </button>

          <button
            type="button"
            data-testid="tab-qr-bind"
            class="min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition text-center leading-snug"
            :class="
              activeTab === 'qr'
                ? 'bg-white text-blue-700 shadow-sm ring-1 ring-blue-600/15'
                : 'text-slate-600 hover:text-slate-900'
            "
            @click="switchTab('qr')"
          >
            <span>{{ isAndroidApp ? '📱 扫码登录' : '📱 手机扫码一键绑定（10 秒搞定，推荐）' }}</span>
          </button>

          <button
            type="button"
            data-testid="tab-cookie-bind"
            class="min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition text-center leading-snug"
            :class="
              activeTab === 'cookie'
                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-300/60'
                : 'text-slate-600 hover:text-slate-900'
            "
            @click="switchTab('cookie')"
          >
            <KeyRound class="w-4 h-4 shrink-0" />
            <span>{{ isAndroidApp ? '手动粘贴授权' : '高级方式：手动粘贴 Cookie' }}</span>
          </button>
        </div>
      </div>

      <!-- Scrollable Body -->
      <div class="panlema-modal-body px-4 sm:px-6 py-4 space-y-4">
        <!-- ══════════ TAB 0 (ANDROID DEFAULT): ONE-TAP APP JUMP + NATIVE WEBVIEW LOGIN ══════════ -->
        <div v-if="activeTab === 'webview'" class="space-y-4" data-testid="webview-bind-panel">
          <div class="rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 p-4 space-y-1.5">
            <div class="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Zap class="w-4 h-4 text-[#1769F5]" />
              一键拉起本机夸克 / 百度 App 免密授权（3 秒绑好）
            </div>
            <p class="text-xs text-slate-600 leading-relaxed">
              点击下方按钮将直接唤起你手机上已登录的夸克或百度系 App，点一下「确认登录」切回本软件即自动绑定完成，无需输密码、无需第二台手机！
            </p>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1.5">
              给这个网盘起个好记的名字（选填）
            </label>
            <input
              v-model="webviewAlias"
              type="text"
              placeholder="例如：我的夸克主力号"
              class="w-full px-4 py-3 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>

          <!-- Primary 1-Tap Native App Jump Buttons -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="android-jump-quark-btn"
              :disabled="appJumpLoading || webviewLoggingIn"
              class="min-h-[54px] py-3.5 px-4 rounded-2xl bg-[#1769F5] hover:bg-[#1254CC] disabled:opacity-60 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md shadow-[#1769F5]/25 transition"
              @click="handleOneTapAppJump('quark', 'auto')"
            >
              <Loader2 v-if="appJumpLoading && appJumpProvider === 'quark'" class="w-4 h-4 animate-spin" />
              <Zap v-else class="w-4 h-4" />
              <span>⚡ 一键拉起夸克 App 授权</span>
            </button>

            <button
              type="button"
              data-testid="android-jump-baidu-btn"
              :disabled="appJumpLoading || webviewLoggingIn"
              class="min-h-[54px] py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition"
              @click="handleOneTapAppJump('baidu', 'auto')"
            >
              <Loader2 v-if="appJumpLoading && appJumpProvider === 'baidu'" class="w-4 h-4 animate-spin" />
              <Zap v-else class="w-4 h-4" />
              <span>⚡ 一键拉起百度授权</span>
            </button>
          </div>

          <!-- Waiting for External App Confirmation Card -->
          <div
            v-if="appJumpWaitingConfirm && qrSession"
            data-testid="android-jump-waiting-card"
            class="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs sm:text-sm font-extrabold text-amber-950 flex items-center gap-2">
                <Loader2 class="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                <span>{{ qrMessage || appJumpStatusMessage }}</span>
              </div>
              <span class="text-[11px] font-mono font-bold text-amber-800 shrink-0">
                {{ formattedCountdown }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                class="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold inline-flex items-center gap-1 transition"
                @click="qrSession && pollOnce(qrSession.sessionId, requestNonce)"
              >
                <RefreshCw class="w-3.5 h-3.5" />
                我已点确认，立即检测
              </button>
              <button
                type="button"
                class="px-3 py-1.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold transition"
                @click="handleOneTapAppJump(appJumpProvider, 'scan_gallery')"
              >
                存码到相册并用扫一扫确认
              </button>
            </div>
          </div>

          <!-- Secondary Built-in WebView Login Fallback -->
          <div class="rounded-2xl bg-[#FAF9F6] border border-[#EAE6DF] p-3.5 space-y-2.5">
            <div class="text-xs font-bold text-slate-600">
              备选方式：没装客户端或想换其他账号？可在应用内直接网页登录
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="android-webview-quark-btn"
                :disabled="webviewLoggingIn || appJumpLoading"
                class="py-2.5 px-3 rounded-xl bg-white hover:bg-blue-50 border border-[#DFDBD2] text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition"
                @click="handleNativeWebViewLogin('quark')"
              >
                <Loader2 v-if="webviewLoggingIn && webviewProvider === 'quark'" class="w-3.5 h-3.5 animate-spin text-blue-600" />
                <Globe v-else class="w-3.5 h-3.5 text-blue-600" />
                <span>夸克网页验证码登录</span>
              </button>

              <button
                type="button"
                data-testid="android-webview-baidu-btn"
                :disabled="webviewLoggingIn || appJumpLoading"
                class="py-2.5 px-3 rounded-xl bg-white hover:bg-blue-50 border border-[#DFDBD2] text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition"
                @click="handleNativeWebViewLogin('baidu')"
              >
                <Loader2 v-if="webviewLoggingIn && webviewProvider === 'baidu'" class="w-3.5 h-3.5 animate-spin text-slate-700" />
                <Globe v-else class="w-3.5 h-3.5 text-slate-700" />
                <span>百度网页/唤端登录</span>
              </button>
            </div>
          </div>

          <div
            v-if="webviewError"
            class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-bold text-rose-700 flex items-center gap-2"
          >
            <AlertCircle class="w-4 h-4 shrink-0 text-rose-600" />
            <span>{{ webviewError }}</span>
          </div>
        </div>

        <!-- ══════════ TAB 1: QR CODE SCAN BINDING (DEFAULT ON DESKTOP) ══════════ -->
        <div v-else-if="activeTab === 'qr'" class="space-y-3.5" data-testid="qr-bind-panel">
          <!-- Provider Switcher -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="qr-provider-quark"
                class="px-3.5 py-2 rounded-2xl border-2 text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition"
                :class="
                  qrProvider === 'quark'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-800 shadow-xs'
                    : 'border-[#EAE6DF] bg-white text-slate-600 hover:bg-slate-50'
                "
                @click="selectQrProvider('quark')"
              >
                <span class="w-2.5 h-2.5 rounded-full bg-indigo-600" />
                夸克网盘
                <span class="px-1.5 py-0.5 rounded-md bg-indigo-600 text-white text-[10px]">主力推荐</span>
              </button>

              <button
                type="button"
                data-testid="qr-provider-baidu"
                class="px-4 py-2.5 rounded-2xl border-2 text-sm font-extrabold flex items-center gap-2 transition"
                :class="
                  qrProvider === 'baidu'
                    ? 'border-blue-600 bg-blue-50 text-blue-800 shadow-xs'
                    : 'border-[#EAE6DF] bg-white text-slate-600 hover:bg-slate-50'
                "
                @click="selectQrProvider('baidu')"
              >
                <span class="w-2.5 h-2.5 rounded-full bg-blue-600" />
                百度网盘
              </button>
            </div>

            <button
              type="button"
              class="text-xs text-slate-500 hover:text-blue-600 font-semibold text-left sm:text-right"
              @click="switchTab('cookie')"
            >
              想绑阿里 / 迅雷 / 115？点这里 →
            </button>
          </div>

          <!-- Big Plain-Chinese Instruction Banner -->
          <div class="rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50/70 border border-blue-200/80 px-4 py-3.5 flex items-start gap-3">
            <div class="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
              <Smartphone class="w-5 h-5" />
            </div>
            <div class="space-y-0.5">
              <div class="text-sm sm:text-base font-extrabold text-slate-900">
                {{ qrProviderConfig.steps }}
              </div>
              <p class="text-xs text-slate-600">
                全程零配置、不用手动抓包复制任何信息，手机点一下「确认登录」，这里立刻自动绑好并显示真实网盘空间！
              </p>
            </div>
          </div>

          <!-- QR Code Showcase Stage -->
          <div class="flex flex-col items-center justify-center rounded-3xl bg-[#FAF9F6] border border-[#EAE6DF] py-4 px-4 space-y-3">
            <!-- Countdown Pill -->
            <div class="flex items-center gap-2">
              <span
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border"
                :class="
                  qrStatus === 'confirmed'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : qrStatus === 'scanned'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : qrStatus === 'expired' || qrStatus === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-white border-[#EAE6DF] text-slate-700'
                "
              >
                <Clock class="w-3.5 h-3.5" />
                <template v-if="qrStatus === 'confirmed'">已自动绑定完成</template>
                <template v-else-if="qrStatus === 'expired'">二维码已过期</template>
                <template v-else-if="qrStatus === 'error'">获取遇到问题</template>
                <template v-else>有效倒计时 {{ formattedCountdown }}</template>
              </span>
            </div>

            <!-- Big QR Box -->
            <div class="relative w-52 h-52 rounded-3xl bg-white border-2 border-[#EAE6DF] shadow-md flex items-center justify-center p-2.5 overflow-hidden">
              <!-- Loading State -->
              <div v-if="qrLoading" class="flex flex-col items-center gap-2.5 text-slate-500">
                <Loader2 class="w-9 h-9 animate-spin text-blue-600" />
                <span class="text-xs font-bold">正在获取官方二维码...</span>
              </div>

              <!-- Real QR Image -->
              <img
                v-else-if="qrSession?.qrDataUrl"
                :src="qrSession.qrDataUrl"
                :alt="`${qrProviderConfig.name}真实登录二维码`"
                data-testid="qr-code-image"
                class="w-full h-full object-contain rounded-xl transition"
                :class="{
                  'opacity-20 blur-[2px]': qrStatus === 'expired' || qrStatus === 'error' || qrStatus === 'confirmed',
                }"
              />

              <!-- Error Fallback when no image -->
              <div v-else class="flex flex-col items-center gap-2 text-center px-3">
                <AlertCircle class="w-9 h-9 text-rose-500" />
                <span class="text-xs font-semibold text-rose-700">{{ qrError || '获取二维码失败' }}</span>
              </div>

              <!-- Overlay: Confirmed Success -->
              <div
                v-if="qrStatus === 'confirmed'"
                data-testid="qr-confirmed-overlay"
                class="absolute inset-0 bg-emerald-50/92 flex flex-col items-center justify-center text-center p-4 space-y-2"
              >
                <CheckCircle2 class="w-14 h-14 text-emerald-500" />
                <div class="text-base font-extrabold text-emerald-900">扫码绑定成功！</div>
                <div v-if="boundAccount" class="text-xs text-emerald-800 font-semibold space-y-0.5">
                  <div>{{ boundAccount.nickname || boundAccount.name }}</div>
                  <div v-if="boundAccount.totalBytes">
                    空间：{{ formatBytes(boundAccount.usedBytes) }} / {{ formatBytes(boundAccount.totalBytes) }}
                  </div>
                </div>
              </div>

              <!-- Overlay: Expired or Error -->
              <div
                v-else-if="!qrLoading && (qrStatus === 'expired' || qrStatus === 'error')"
                class="absolute inset-0 bg-white/88 flex flex-col items-center justify-center text-center p-4 space-y-3"
              >
                <AlertCircle class="w-9 h-9 text-rose-500" />
                <div class="text-xs font-bold text-slate-800 leading-snug">
                  {{ qrStatus === 'expired' ? '二维码已过期' : qrError || '扫码失败，请重试' }}
                </div>
                <button
                  type="button"
                  data-testid="qr-refresh-btn"
                  class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition"
                  @click="startQrLogin"
                >
                  <RefreshCw class="w-3.5 h-3.5" />
                  刷新二维码
                </button>
              </div>
            </div>

            <!-- Live Status Bar -->
            <div class="flex flex-col items-center gap-2 text-center">
              <div
                data-testid="qr-status-text"
                class="inline-flex items-center gap-2 text-sm font-bold"
                :class="
                  qrStatus === 'confirmed'
                    ? 'text-emerald-700'
                    : qrStatus === 'scanned'
                    ? 'text-amber-700'
                    : qrStatus === 'expired' || qrStatus === 'error'
                    ? 'text-rose-600'
                    : 'text-blue-700'
                "
              >
                <span
                  v-if="qrStatus === 'waiting'"
                  class="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse"
                />
                <Loader2 v-else-if="qrStatus === 'scanned'" class="w-4 h-4 animate-spin text-amber-600" />
                <CheckCircle2 v-else-if="qrStatus === 'confirmed'" class="w-4 h-4 text-emerald-600" />
                <AlertCircle v-else class="w-4 h-4 text-rose-500" />
                <span>{{ qrMessage }}</span>
              </div>

              <button
                v-if="!qrLoading && qrStatus !== 'confirmed'"
                type="button"
                class="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-blue-600 transition"
                @click="startQrLogin"
              >
                <RefreshCw class="w-3.5 h-3.5" />
                扫不出来？点这里换一张新二维码
              </button>

              <!-- Android single-phone shortcut right under QR code -->
              <div v-if="isAndroidApp && qrSession && qrStatus !== 'confirmed'" class="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-1 shadow-xs transition"
                  @click="handleQrTabDirectJump"
                >
                  <Zap class="w-3.5 h-3.5" />
                  直接拉起{{ qrProvider === 'quark' ? '夸克' : '百度' }}确认
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-[#DFDBD2] text-slate-700 text-xs font-bold inline-flex items-center gap-1 transition"
                  @click="
                    nativeOpenAppForAuth({
                      provider: qrProvider,
                      qrUrl: qrSession.qrText,
                      qrDataUrl: qrSession.qrDataUrl,
                      mode: 'scan_gallery',
                    }).then((r) => toast.info(r.message))
                  "
                >
                  <Download class="w-3.5 h-3.5" />
                  存码到相册并打开扫一扫
                </button>
              </div>
            </div>
          </div>

          <!-- Optional Account Alias Input -->
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1.5">
              给这个网盘起个好记的名字（选填，不填会自动用你的网盘昵称）
            </label>
            <input
              v-model="qrAlias"
              type="text"
              :placeholder="`例如：我的${qrProviderConfig.name}主力号`"
              class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
        </div>

        <!-- ══════════ TAB 2: ADVANCED MANUAL COOKIE (FALLBACK) ══════════ -->
        <div v-else class="space-y-5" data-testid="cookie-bind-panel">
          <!-- Drive Selector -->
          <div>
            <label class="block text-sm font-bold text-slate-800 mb-2.5">先选你要绑定的网盘</label>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                v-for="drive in DRIVE_LIST"
                :key="drive.type"
                type="button"
                class="px-3 py-2.5 rounded-xl border text-sm font-semibold transition flex items-center justify-center gap-1.5"
                :class="
                  selectedDrive === drive.type
                    ? 'border-blue-600 bg-blue-50 text-blue-700 ring-2 ring-blue-600/15'
                    : 'border-[#EAE6DF] bg-white hover:bg-slate-50 text-slate-700'
                "
                @click="selectedDrive = drive.type"
              >
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  :style="{ backgroundColor: drive.accentHex }"
                />
                {{ drive.name }}
              </button>
            </div>
          </div>

          <!-- 3-Step Plain Chinese Visual Guide -->
          <div class="rounded-2xl bg-blue-50/60 border border-blue-100 p-4 space-y-3">
            <div class="flex items-center justify-between">
              <span class="text-sm font-bold text-blue-900 flex items-center gap-1.5">
                <ShieldCheck class="w-4 h-4 text-blue-600" />
                照着下面 3 步做，30 秒拿到 {{ currentDriveMeta.name }} Cookie
              </span>
              <a
                :href="currentDriveMeta.webUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
              >
                打开网页版
                <ExternalLink class="w-3.5 h-3.5" />
              </a>
            </div>
            <ol class="space-y-2">
              <li
                v-for="(step, idx) in currentDriveMeta.cookieSteps"
                :key="idx"
                class="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed"
              >
                <span class="w-5 h-5 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                  {{ idx + 1 }}
                </span>
                <span>{{ step }}</span>
              </li>
            </ol>
          </div>

          <!-- Form Fields -->
          <div class="space-y-3">
            <div>
              <label class="block text-sm font-semibold text-slate-700 mb-1">给账号起个好记的名字（选填）</label>
              <input
                v-model="accountName"
                type="text"
                :placeholder="`例如：我的${currentDriveMeta.name}主力号`"
                class="w-full px-4 py-2.5 rounded-xl border border-[#DFDBD2] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-sm font-semibold text-slate-700">粘贴你的浏览器 Cookie</label>
                <button
                  type="button"
                  :disabled="testing"
                  class="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-700 disabled:opacity-50"
                  @click="handleTestCookie"
                >
                  <Loader2 v-if="testing" class="w-3.5 h-3.5 animate-spin" />
                  测试账号是否在线
                </button>
              </div>
              <textarea
                v-model="cookieText"
                rows="3"
                placeholder="把从浏览器复制的那一长串 Cookie 粘贴到这里..."
                class="w-full px-4 py-3 rounded-xl border border-[#DFDBD2] bg-white text-xs sm:text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <!-- Test result feedback -->
            <div
              v-if="testResult"
              class="rounded-xl px-4 py-3 text-sm flex items-start gap-2.5 border"
              :class="
                testResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              "
            >
              <CheckCircle2 v-if="testResult.ok" class="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <AlertCircle v-else class="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div class="font-semibold">{{ testResult.message }}</div>
                <div v-if="testResult.ok && testResult.totalBytes" class="text-xs opacity-80 mt-0.5">
                  已用空间：{{ formatBytes(testResult.usedBytes || 0) }} / 总空间：{{ formatBytes(testResult.totalBytes) }}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            :disabled="saving"
            class="w-full py-3 px-5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-blue-600/20 transition"
            @click="handleSaveReal"
          >
            保存真实网盘账号
          </button>
        </div>
      </div>

      <!-- Fixed Bottom Footer: Sandbox Shortcut + Close -->
      <div class="panlema-modal-footer px-4 sm:px-6 py-3 border-t border-[#EAE6DF] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          :disabled="saving"
          class="min-h-[40px] inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs transition shrink-0"
          @click="handleCreateSandbox"
        >
          <Sparkles class="w-3.5 h-3.5 text-amber-600" />
          一键创建演示沙盒
        </button>
        <button
          type="button"
          class="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-[#DFDBD2] text-slate-700 font-bold text-xs transition shrink-0"
          @click="handleClose"
        >
          关闭
        </button>
      </div>
    </div>
  </div>
</template>
