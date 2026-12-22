import { computed, ref } from 'vue';
import {
  APP_VERSION,
  UPDATE_CONNECT_ERROR_MESSAGE,
  checkAppUpdate,
  openUpdateDownloadUrl,
  setSkippedVersion,
  type AppUpdateCheckResult,
} from '@/utils/appUpdater';
import { useToast } from '@/composables/useToast';

export interface OtaUiState {
  stage: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'activating' | 'ready' | 'error';
  percent: number;
  message: string;
  error: string;
}

const activeVersion = ref(APP_VERSION);
const checkingUpdate = ref(false);
const showUpdateModal = ref(false);
const updateInfo = ref<AppUpdateCheckResult | null>(null);
const latestAvailableVersion = ref('');
const otaState = ref<OtaUiState>({
  stage: 'idle',
  percent: 0,
  message: '',
  error: '',
});

let desktopVersionSynced = false;

async function syncDesktopActiveVersion() {
  if (desktopVersionSynced) return;
  desktopVersionSynced = true;
  try {
    if (typeof window !== 'undefined' && window.panlemaDesktop?.getDesktopInfo) {
      const info = await window.panlemaDesktop.getDesktopInfo();
      const ver = info?.activeVersion || info?.version;
      if (ver) {
        activeVersion.value = String(ver).trim().replace(/^[vV]/, '');
      }
    }
  } catch {
    // ignore
  }
}

export function useAppUpdater() {
  const toast = useToast();
  void syncDesktopActiveVersion();

  const hasAvailableUpdate = computed(() => Boolean(latestAvailableVersion.value));

  function resetOtaState() {
    otaState.value = { stage: 'idle', percent: 0, message: '', error: '' };
  }

  async function checkForUpdatesSilent(): Promise<AppUpdateCheckResult> {
    await syncDesktopActiveVersion();
    const result = await checkAppUpdate({ manual: false });
    if (result.currentVersion) activeVersion.value = result.currentVersion;
    if (result.hasUpdate) {
      updateInfo.value = result;
      latestAvailableVersion.value = result.latestVersion;
      resetOtaState();
      showUpdateModal.value = true;
    }
    return result;
  }

  async function checkForUpdatesManual(): Promise<AppUpdateCheckResult | null> {
    if (checkingUpdate.value) return null;
    checkingUpdate.value = true;
    try {
      await syncDesktopActiveVersion();
      const result = await checkAppUpdate({ manual: true });
      if (result.currentVersion) activeVersion.value = result.currentVersion;
      if (result.error) {
        toast.warning(result.friendlyMessage || UPDATE_CONNECT_ERROR_MESSAGE);
        return result;
      }
      if (result.hasUpdate) {
        updateInfo.value = result;
        latestAvailableVersion.value = result.latestVersion;
        resetOtaState();
        showUpdateModal.value = true;
        return result;
      }
      latestAvailableVersion.value = '';
      toast.success(result.friendlyMessage || `当前已是最新版本 v${activeVersion.value}`);
      return result;
    } finally {
      checkingUpdate.value = false;
    }
  }

  function closeUpdateModal() {
    if (updateInfo.value?.forceUpdate) return;
    if (
      otaState.value.stage === 'downloading' ||
      otaState.value.stage === 'verifying' ||
      otaState.value.stage === 'extracting' ||
      otaState.value.stage === 'activating'
    ) {
      return;
    }
    showUpdateModal.value = false;
  }

  function skipCurrentUpdate() {
    const latest = updateInfo.value?.latestVersion;
    if (latest) {
      setSkippedVersion(latest);
      toast.info(`已跳过 v${latest} 版本提醒，可随时在设置中手动检查更新`);
    }
    showUpdateModal.value = false;
  }

  async function openCurrentUpdateDownload() {
    const url = updateInfo.value?.downloadUrl;
    if (!url) return;
    await openUpdateDownloadUrl(url);
  }

  async function applyCurrentOtaUpdate() {
    const ota = updateInfo.value?.ota;
    const bridge = typeof window !== 'undefined' ? window.panlemaDesktop : undefined;
    if (!ota || !bridge?.applyOtaUpdate) {
      await openCurrentUpdateDownload();
      return;
    }

    otaState.value = {
      stage: 'downloading',
      percent: 5,
      message: `正在准备下载 v${ota.version} 热更资源包...`,
      error: '',
    };

    const unsubscribe = bridge.onOtaProgress
      ? bridge.onOtaProgress((progress) => {
          otaState.value = {
            stage: progress.stage,
            percent: progress.percent,
            message: progress.message,
            error: progress.stage === 'error' ? progress.message : '',
          };
        })
      : () => {};

    try {
      const res = await bridge.applyOtaUpdate({
        version: ota.version,
        bundleUrl: ota.bundleUrl,
        sha256: ota.sha256,
        minShellVersion: ota.minShellVersion,
      });
      if (!res?.ok) {
        const errMsg = res?.error || '应用内热更新失败，请改用「前往下载页」手动更新';
        otaState.value = {
          stage: 'error',
          percent: 0,
          message: errMsg,
          error: errMsg,
        };
        toast.error(errMsg);
        return;
      }
      otaState.value = {
        stage: 'ready',
        percent: 100,
        message: `v${ota.version} 热更新已就绪，点击下方按钮立即重启生效！`,
        error: '',
      };
      toast.success(`v${ota.version} 热更新下载并校验完成！`);
    } catch (err: any) {
      const errMsg = err?.message || '应用内热更新失败，请稍后重试或前往下载页';
      otaState.value = {
        stage: 'error',
        percent: 0,
        message: errMsg,
        error: errMsg,
      };
      toast.error(errMsg);
    } finally {
      unsubscribe();
    }
  }

  async function relaunchForOtaUpdate() {
    const bridge = typeof window !== 'undefined' ? window.panlemaDesktop : undefined;
    if (bridge?.relaunchApp) {
      await bridge.relaunchApp();
    }
  }

  return {
    currentVersion: activeVersion,
    checkingUpdate,
    showUpdateModal,
    updateInfo,
    otaState,
    hasAvailableUpdate,
    checkForUpdatesSilent,
    checkForUpdatesManual,
    closeUpdateModal,
    skipCurrentUpdate,
    openCurrentUpdateDownload,
    applyCurrentOtaUpdate,
    relaunchForOtaUpdate,
  };
}
