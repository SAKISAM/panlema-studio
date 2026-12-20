import { computed, ref } from 'vue';
import type { DriveAccount } from '@shared/types';
import { api } from '@/api/client';

const allAccounts = ref<DriveAccount[]>([]);
const hideDemoData = ref<boolean>(false);
const loaded = ref<boolean>(false);
let inFlightPromise: Promise<void> | null = null;
let inFlightRunId: symbol | null = null;

export function sortAccountsRealFirst(a: DriveAccount, b: DriveAccount): number {
  const score = (acc: DriveAccount) => {
    let s = 0;
    if (acc.mode === 'real') s += 10;
    if (acc.status === 'online') s += 5;
    return s;
  };
  return score(b) - score(a);
}

export function pickPreferredAccount(
  accounts: DriveAccount[],
  savedId?: string
): DriveAccount | null {
  if (!accounts || accounts.length === 0) return null;
  const sorted = [...accounts].sort(sortAccountsRealFirst);
  const hasReal = sorted.some((a) => a.mode === 'real');

  if (savedId) {
    const saved = sorted.find((a) => a.id === savedId);
    // If real accounts exist, prefer a real account over a legacy sandbox lastTargetAccountId
    if (saved && (!hasReal || saved.mode === 'real')) {
      return saved;
    }
  }
  return sorted[0] || null;
}

export function defaultDirForAccount(account: DriveAccount | null, savedDir?: string): string {
  const isLegacyDemoDir = !savedDir || savedDir.startsWith('/我的推广资源');
  if (account?.mode === 'real') {
    return isLegacyDemoDir ? '/来自：分享' : savedDir!;
  }
  return savedDir || '/我的推广资源/2026-12';
}

export function useWorkspaceMode() {
  const realAccounts = computed(() =>
    allAccounts.value.filter((a) => a.mode === 'real').sort(sortAccountsRealFirst)
  );
  const sandboxAccounts = computed(() =>
    allAccounts.value.filter((a) => a.mode === 'sandbox')
  );
  const hasRealAccounts = computed(() => realAccounts.value.length > 0);
  const sandboxAccountIds = computed(() => new Set(sandboxAccounts.value.map((a) => a.id)));

  const visibleAccounts = computed(() => {
    const base = hideDemoData.value && hasRealAccounts.value ? realAccounts.value : allAccounts.value;
    return [...base].sort(sortAccountsRealFirst);
  });

  function isDemoRecord(item: {
    id?: string;
    isSandbox?: boolean;
    mode?: string;
    accountId?: string;
    targetAccountId?: string;
    sourceAccountId?: string;
    title?: string;
    shareUrl?: string;
  }): boolean {
    if (item.isSandbox === true) return true;
    if (item.mode === 'sandbox' || item.mode === 'dry_run') return true;
    if (item.id && (/_demo_|^acc_sandbox_|^od_[1-4]$|^push_acc_demo/.test(item.id))) return true;
    if (item.accountId && sandboxAccountIds.value.has(item.accountId)) return true;
    if (item.targetAccountId && sandboxAccountIds.value.has(item.targetAccountId)) return true;
    if (item.sourceAccountId && sandboxAccountIds.value.has(item.sourceAccountId)) return true;
    if (item.title && item.title.includes('演示')) return true;
    return false;
  }

  function filterDemoList<T extends Record<string, any>>(items: T[]): T[] {
    if (!hideDemoData.value) return items;
    return items.filter((item) => !isDemoRecord(item));
  }

  async function refreshWorkspaceMode(force = false): Promise<void> {
    if (inFlightPromise && !force) {
      return inFlightPromise;
    }
    const runId = Symbol('workspace-refresh');
    const task = (async () => {
      try {
        const [accRes, setRes] = await Promise.all([api.getAccounts(), api.getSettings()]);
        allAccounts.value = accRes.accounts;
        hideDemoData.value = Boolean(setRes.settings.hideDemoData);
        loaded.value = true;
      } catch {
        // non-fatal
      } finally {
        if (inFlightRunId === runId) {
          inFlightPromise = null;
        }
      }
    })();
    inFlightRunId = runId;
    inFlightPromise = task;
    return task;
  }

  async function setHideDemoData(hide: boolean): Promise<void> {
    hideDemoData.value = hide;
    try {
      const res = await api.updateSettings({ hideDemoData: hide });
      hideDemoData.value = Boolean(res.settings.hideDemoData);
    } catch {
      // keep optimistic value if offline
    }
  }

  async function toggleShowDemoSandbox(): Promise<void> {
    await setHideDemoData(!hideDemoData.value);
  }

  return {
    allAccounts,
    realAccounts,
    sandboxAccounts,
    hasRealAccounts,
    visibleAccounts,
    hideDemoData,
    loaded,
    isDemoRecord,
    filterDemoList,
    refreshWorkspaceMode,
    setHideDemoData,
    toggleShowDemoSandbox,
    pickPreferredAccount,
    defaultDirForAccount,
  };
}
