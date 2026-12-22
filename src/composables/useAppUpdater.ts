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

const checkingUpdate = ref(false);
const showUpdateModal = ref(false);
const updateInfo = ref<AppUpdateCheckResult | null>(null);
const latestAvailableVersion = ref('');

export function useAppUpdater() {
  const toast = useToast();

  const hasAvailableUpdate = computed(() => Boolean(latestAvailableVersion.value));

  async function checkForUpdatesSilent(): Promise<AppUpdateCheckResult> {
    const result = await checkAppUpdate({ manual: false });
    if (result.hasUpdate) {
      updateInfo.value = result;
      latestAvailableVersion.value = result.latestVersion;
      showUpdateModal.value = true;
    }
    return result;
  }

  async function checkForUpdatesManual(): Promise<AppUpdateCheckResult | null> {
    if (checkingUpdate.value) return null;
    checkingUpdate.value = true;
    try {
      const result = await checkAppUpdate({ manual: true });
      if (result.error) {
        toast.warning(result.friendlyMessage || UPDATE_CONNECT_ERROR_MESSAGE);
        return result;
      }
      if (result.hasUpdate) {
        updateInfo.value = result;
        latestAvailableVersion.value = result.latestVersion;
        showUpdateModal.value = true;
        return result;
      }
      latestAvailableVersion.value = '';
      toast.success(result.friendlyMessage || `当前已是最新版本 v${APP_VERSION}`);
      return result;
    } finally {
      checkingUpdate.value = false;
    }
  }

  function closeUpdateModal() {
    if (updateInfo.value?.forceUpdate) return;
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

  return {
    currentVersion: APP_VERSION,
    checkingUpdate,
    showUpdateModal,
    updateInfo,
    hasAvailableUpdate,
    checkForUpdatesSilent,
    checkForUpdatesManual,
    closeUpdateModal,
    skipCurrentUpdate,
    openCurrentUpdateDownload,
  };
}
