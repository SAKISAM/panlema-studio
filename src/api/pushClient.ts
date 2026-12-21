import type {
  DriveType,
  PushAccount,
  PushAccountPreset,
  PushAutoTask,
  PushBulkSendCampaign,
  PushBulkSendItem,
  PushDashboardData,
  PushJob,
  PushMaterial,
  PushMergeGroup,
  PushPlatform,
  PushQqGroup,
  PushQqGroupLog,
  PushQqGroupPoolItem,
  PushQqGroupTask,
  PushRecord,
  PushResource,
  PushResourceCategory,
  PushRunMode,
  PushSettings,
  PushSnippet,
  PushTaskPoolItem,
  RuntimeProbeResult,
} from '@shared/types';

import { notifyVipRequired, VipRequiredError } from './vipError';
import { isAndroidNative } from '@/mobile-engine/nativeBridge';
import { handleMobileApiRequest } from '@/mobile-engine/router';

async function pushReq<T>(url: string, init?: RequestInit): Promise<T> {
  if (isAndroidNative()) {
    const mobileRes = await handleMobileApiRequest(url, init);
    if (!mobileRes.ok) {
      if (mobileRes.status === 403 && mobileRes.data?.code === 'VIP_REQUIRED') {
        const feature = String(mobileRes.data?.feature || '');
        notifyVipRequired(feature);
        throw new VipRequiredError(
          mobileRes.data?.error || '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
          feature
        );
      }
      throw new Error(mobileRes.data?.error || '分发操作遇到了一点状况，请稍后再试');
    }
    return mobileRes.data as T;
  }

  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.code === 'VIP_REQUIRED') {
      const feature = String(data?.feature || '');
      notifyVipRequired(feature);
      throw new VipRequiredError(
        data?.error || '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
        feature
      );
    }
    throw new Error(data?.error || '分发操作遇到了一点状况，请稍后再试');
  }
  return data as T;
}

export const pushApi = {
  // 1. Dashboard
  getDashboard(days: 7 | 14 = 7) {
    return pushReq<PushDashboardData>(`/api/push/dashboard?days=${days}`);
  },

  // 2. Posts & Job Controls
  getJobs(limit = 20) {
    return pushReq<{ jobs: PushJob[] }>(`/api/push/posts/jobs?limit=${limit}`);
  },

  getJob(id: string) {
    return pushReq<{ job: PushJob }>(`/api/push/posts/jobs/${id}`);
  },

  quickLogPost(payload: {
    title: string;
    content: string;
    shareUrl?: string;
    passcode?: string;
    platform?: string;
    platformName: string;
    editorUrl?: string;
  }) {
    return pushReq<{ record: PushRecord; message: string }>('/api/push/posts/quick-log', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  publishPost(payload: {
    title: string;
    content: string;
    shareUrl?: string;
    passcode?: string;
    driveType?: DriveType;
    mode: PushRunMode;
    targets: Array<{ accountId: string; targetBoard?: string }>;
    sourceType?: string;
    sourceId?: string;
    startPaused?: boolean;
  }) {
    return pushReq<{ job: PushJob; message: string }>('/api/push/posts/publish', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  pauseJob(id: string) {
    return pushReq<{ job: PushJob; message: string }>(`/api/push/posts/jobs/${id}/pause`, {
      method: 'POST',
    });
  },

  resumeJob(id: string) {
    return pushReq<{ job: PushJob; message: string }>(`/api/push/posts/jobs/${id}/resume`, {
      method: 'POST',
    });
  },

  cancelJob(id: string) {
    return pushReq<{ job: PushJob; message: string }>(`/api/push/posts/jobs/${id}/cancel`, {
      method: 'POST',
    });
  },

  checkPost(payload: { recordId?: string; jobId?: string; postUrl?: string; mode?: PushRunMode }) {
    return pushReq<{
      ok: boolean;
      checkStatus?: 'alive' | 'dead';
      aliveCount?: number;
      deadCount?: number;
      job?: PushJob;
      record?: PushRecord;
      message: string;
    }>('/api/push/posts/check-post', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // 3. Auto Tasks, Round-Robin Pool & Account Presets
  getAutoTasks() {
    return pushReq<{ tasks: PushAutoTask[] }>('/api/push/tasks');
  },

  createAutoTask(payload: {
    name: string;
    category: string;
    scheduleCron?: string;
    scheduleLabel?: string;
    roundMode: 'round_robin' | 'random' | 'sequential';
    accountIds: string[];
    templateSnippetId?: string;
    mode: PushRunMode;
    intervalSeconds?: number;
    autoPopulateCategory?: boolean;
  }) {
    return pushReq<{ task: PushAutoTask; message: string }>('/api/push/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAutoTask(id: string, payload: Record<string, unknown>) {
    return pushReq<{ task: PushAutoTask; message: string }>(`/api/push/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  pauseAutoTask(id: string) {
    return pushReq<{ task: PushAutoTask; message: string }>(`/api/push/tasks/${id}/pause`, {
      method: 'POST',
    });
  },

  resumeAutoTask(id: string) {
    return pushReq<{ task: PushAutoTask; message: string }>(`/api/push/tasks/${id}/resume`, {
      method: 'POST',
    });
  },

  runAutoTaskRound(id: string) {
    return pushReq<{
      task: PushAutoTask;
      dispatchedItem: PushTaskPoolItem;
      successCount: number;
      failedCount: number;
      message: string;
    }>(`/api/push/tasks/${id}/run-round`, { method: 'POST' });
  },

  deleteAutoTask(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/tasks/${id}`, { method: 'DELETE' });
  },

  batchDeleteAutoTasks(ids: string[]) {
    return pushReq<{ ok: boolean; deletedCount: number; message: string }>('/api/push/tasks/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },

  getTaskPool(taskId: string) {
    return pushReq<{ items: PushTaskPoolItem[] }>(`/api/push/tasks/${taskId}/pool`);
  },

  addToTaskPool(
    taskId: string,
    payload: {
      resourceIds?: string[];
      title?: string;
      shareUrl?: string;
      passcode?: string;
      category?: string;
    }
  ) {
    return pushReq<{ addedCount: number; items: PushTaskPoolItem[]; message: string }>(
      `/api/push/tasks/${taskId}/pool`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  cancelTaskPoolItem(taskId: string, itemId: string) {
    return pushReq<{ item: PushTaskPoolItem; message: string }>(
      `/api/push/tasks/${taskId}/pool/${itemId}/cancel`,
      { method: 'POST' }
    );
  },

  republishTaskPoolItem(taskId: string, itemId: string) {
    return pushReq<{ item: PushTaskPoolItem; successCount: number; message: string }>(
      `/api/push/tasks/${taskId}/pool/${itemId}/republish`,
      { method: 'POST' }
    );
  },

  deleteTaskPoolItem(taskId: string, itemId: string) {
    return pushReq<{ ok: boolean }>(`/api/push/tasks/${taskId}/pool/${itemId}`, { method: 'DELETE' });
  },

  getAccountPresets() {
    return pushReq<{ presets: PushAccountPreset[] }>('/api/push/account-presets');
  },

  createAccountPreset(payload: { name: string; description?: string; accountIds: string[] }) {
    return pushReq<{ preset: PushAccountPreset; message: string }>('/api/push/account-presets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteAccountPreset(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/account-presets/${id}`, { method: 'DELETE' });
  },

  // 4. Records
  getRecords(params?: { platform?: string; accountId?: string; status?: string; q?: string }) {
    const qs = new URLSearchParams({
      platform: params?.platform || 'all',
      accountId: params?.accountId || 'all',
      status: params?.status || 'all',
      q: params?.q || '',
    }).toString();
    return pushReq<{
      records: PushRecord[];
      summary: { total: number; success: number; failed: number; pending: number };
    }>(`/api/push/records?${qs}`);
  },

  republishRecord(id: string, mode: PushRunMode = 'dry_run') {
    return pushReq<{ record: PushRecord; message: string }>(`/api/push/records/${id}/republish`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  },

  deleteRecord(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/records/${id}`, { method: 'DELETE' });
  },

  // 5. Resources & Categories
  getCategories() {
    return pushReq<{ categories: PushResourceCategory[] }>('/api/push/categories');
  },

  createCategory(name: string, color = '#2563EB') {
    return pushReq<{ category: PushResourceCategory; message: string }>('/api/push/categories', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    });
  },

  deleteCategory(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/categories/${id}`, { method: 'DELETE' });
  },

  getResources(category = '全部', q = '') {
    const qs = new URLSearchParams({ category, q }).toString();
    return pushReq<{ resources: PushResource[]; total: number }>(`/api/push/resources?${qs}`);
  },

  createResource(payload: {
    title: string;
    customTitle?: string;
    category: string;
    driveType: DriveType;
    shareUrl: string;
    passcode?: string;
    description?: string;
  }) {
    return pushReq<{ resource: PushResource; message: string }>('/api/push/resources', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateResource(id: string, payload: { customTitle?: string; category?: string; description?: string; status?: string }) {
    return pushReq<{ resource: PushResource; message: string }>(`/api/push/resources/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteResource(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/resources/${id}`, { method: 'DELETE' });
  },

  syncLocalShares() {
    return pushReq<{ syncedCount: number; total: number; resources: PushResource[]; message: string }>(
      '/api/push/resources/sync-local',
      { method: 'POST' }
    );
  },

  syncExternalResources(payload: { apiUrl?: string; apiKey?: string }) {
    return pushReq<{ ok: boolean; syncedCount: number; message: string }>('/api/push/resources/sync-external', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  splitResource(id: string, payload: { count?: number; parts?: Array<{ title: string; shareUrl?: string; passcode?: string }> }) {
    return pushReq<{ created: PushResource[]; message: string }>(`/api/push/resources/${id}/split`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  switchResourceHead(id: string, coverIndex?: number) {
    return pushReq<{ resource: PushResource; message: string }>(`/api/push/resources/${id}/switch-head`, {
      method: 'POST',
      body: JSON.stringify({ coverIndex }),
    });
  },

  // 6. Verified Materials & Merge Groups
  getMaterials() {
    return pushReq<{ materials: PushMaterial[] }>('/api/push/materials');
  },

  syncVerifiedMaterials() {
    return pushReq<{ addedCount: number; materials: PushMaterial[]; message: string }>(
      '/api/push/materials/sync-verified',
      { method: 'POST' }
    );
  },

  getMergeGroups() {
    return pushReq<{ groups: PushMergeGroup[] }>('/api/push/merge-groups');
  },

  createMergeGroup(payload: {
    materialIds: string[];
    name?: string;
    category?: string;
    titleTemplate?: string;
    mergedTitle?: string;
    mergedContent?: string;
  }) {
    return pushReq<{ group: PushMergeGroup; message: string }>('/api/push/merge-groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteMergeGroup(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/merge-groups/${id}`, { method: 'DELETE' });
  },

  pushMergeGroupToQueue(id: string, taskId = '') {
    return pushReq<{
      group: PushMergeGroup;
      draft: { title: string; content: string; sourceType: string; sourceId: string };
      message: string;
    }>(`/api/push/merge-groups/${id}/push-queue`, {
      method: 'POST',
      body: JSON.stringify({ taskId }),
    });
  },

  // 7. Platform Accounts
  getAccounts(platform = 'all') {
    return pushReq<{
      accounts: PushAccount[];
      summary: { total: number; online: number; expired: number; warning: number };
    }>(`/api/push/accounts?platform=${encodeURIComponent(platform)}`);
  },

  createAccount(payload: {
    name: string;
    platform: PushPlatform;
    mode: 'sandbox' | 'real';
    nickname?: string;
    targetChannel?: string;
    siteUrl?: string;
    credentials?: Record<string, string>;
  }) {
    return pushReq<{ account: PushAccount; message: string }>('/api/push/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAccount(id: string, payload: Record<string, unknown>) {
    return pushReq<{ account: PushAccount; message: string }>(`/api/push/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteAccount(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/accounts/${id}`, { method: 'DELETE' });
  },

  verifyAccount(id: string) {
    return pushReq<{ ok: boolean; account: PushAccount; message: string }>(`/api/push/accounts/${id}/verify`, {
      method: 'POST',
    });
  },

  // 8. QQ Groups & Simple Quick Send
  getQqGroups(onlyValid = false) {
    return pushReq<{ groups: PushQqGroup[]; summary: { total: number; valid: number } }>(
      `/api/push/qq-groups?onlyValid=${onlyValid ? '1' : '0'}`
    );
  },

  syncQqGroups(accountId = '') {
    return pushReq<{ ok: boolean; syncedCount: number; groups: PushQqGroup[]; message: string }>(
      '/api/push/qq-groups/sync',
      { method: 'POST', body: JSON.stringify({ accountId }) }
    );
  },

  updateQqGroup(id: string, payload: { enabled?: boolean; isValid?: boolean; groupName?: string }) {
    return pushReq<{ group: PushQqGroup }>(`/api/push/qq-groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  addManualQqGroup(groupName: string, groupId = '') {
    return pushReq<{ group: PushQqGroup; message: string }>('/api/push/qq-groups/manual', {
      method: 'POST',
      body: JSON.stringify({ groupName, groupId }),
    });
  },

  deleteQqGroup(id: string) {
    return pushReq<{ ok: boolean; message: string }>(`/api/push/qq-groups/${id}`, {
      method: 'DELETE',
    });
  },

  checkinQqGroupSend(payload: { groupId: string; groupName: string; title: string; messagePreview?: string }) {
    return pushReq<{ log: PushQqGroupLog; todayCount: number; message: string }>('/api/push/qq-groups/checkin-send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getQqGroupTasks() {
    return pushReq<{ tasks: PushQqGroupTask[] }>('/api/push/qq-group-tasks');
  },

  createQqGroupTask(payload: {
    name?: string;
    groupId: string;
    groupName?: string;
    accountId?: string;
    scheduleTimes: string[];
    sendMode: 'round_robin' | 'random' | 'once';
    mode: PushRunMode;
  }) {
    return pushReq<{ task: PushQqGroupTask; message: string }>('/api/push/qq-group-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateQqGroupTask(id: string, payload: Record<string, unknown>) {
    return pushReq<{ task: PushQqGroupTask; message: string }>(`/api/push/qq-group-tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteQqGroupTask(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/qq-group-tasks/${id}`, { method: 'DELETE' });
  },

  getQqTaskPool(qqTaskId: string) {
    return pushReq<{ items: PushQqGroupPoolItem[] }>(`/api/push/qq-group-tasks/${qqTaskId}/pool`);
  },

  addQqTaskPool(qqTaskId: string, payload: { resourceIds?: string[]; title?: string; shareUrl?: string; passcode?: string; messageText?: string }) {
    return pushReq<{ addedCount: number; items: PushQqGroupPoolItem[]; message: string }>(
      `/api/push/qq-group-tasks/${qqTaskId}/pool`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  deleteQqTaskPoolItem(qqTaskId: string, itemId: string) {
    return pushReq<{ ok: boolean }>(`/api/push/qq-group-tasks/${qqTaskId}/pool/${itemId}`, { method: 'DELETE' });
  },

  sendOneQqGroupTask(qqTaskId: string, mode?: PushRunMode) {
    return pushReq<{ ok: boolean; task: PushQqGroupTask; log: PushQqGroupLog; message: string }>(
      `/api/push/qq-group-tasks/${qqTaskId}/send-one`,
      { method: 'POST', body: JSON.stringify({ mode }) }
    );
  },

  getQqGroupLogs(qqTaskId = '') {
    const qs = qqTaskId ? `?qqTaskId=${encodeURIComponent(qqTaskId)}` : '';
    return pushReq<{ logs: PushQqGroupLog[] }>(`/api/push/qq-group-logs${qs}`);
  },

  // 9. Bulk Sends
  getBulkSends() {
    return pushReq<{ campaigns: PushBulkSendCampaign[] }>('/api/push/bulk-sends');
  },

  getBulkSendDetail(id: string) {
    return pushReq<{ campaign: PushBulkSendCampaign }>(`/api/push/bulk-sends/${id}`);
  },

  getBulkSendsByResource(resourceId: string) {
    return pushReq<{ resourceId: string; total: number; items: PushBulkSendItem[] }>(
      `/api/push/bulk-sends/by-resource/${encodeURIComponent(resourceId)}`
    );
  },

  createBulkSend(payload: {
    name: string;
    mode: PushRunMode;
    intervalSeconds: number;
    resourceIds: string[];
    targetGroups: Array<{ type: 'qq_group' | 'platform_account'; id: string; name: string }>;
    templateText?: string;
  }) {
    return pushReq<{ campaign: PushBulkSendCampaign; message: string }>('/api/push/bulk-sends', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelBulkSend(id: string) {
    return pushReq<{ campaign: PushBulkSendCampaign; message: string }>(`/api/push/bulk-sends/${id}/cancel`, {
      method: 'POST',
    });
  },

  deleteBulkSend(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/bulk-sends/${id}`, { method: 'DELETE' });
  },

  // 10. Push Settings, Snippets & Runtime Probe
  getSettings() {
    return pushReq<{ settings: PushSettings }>('/api/push/settings');
  },

  updateSettings(payload: Record<string, unknown>) {
    return pushReq<{ settings: PushSettings; message: string }>('/api/push/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getSnippets() {
    return pushReq<{ snippets: PushSnippet[] }>('/api/push/snippets');
  },

  createSnippet(payload: { name: string; category?: string; content: string; isDefault?: boolean }) {
    return pushReq<{ snippet: PushSnippet; message: string }>('/api/push/snippets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSnippet(id: string, payload: Record<string, unknown>) {
    return pushReq<{ snippet: PushSnippet; message: string }>(`/api/push/snippets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteSnippet(id: string) {
    return pushReq<{ ok: boolean }>(`/api/push/snippets/${id}`, { method: 'DELETE' });
  },

  probeRuntime(cdpUrl?: string, oneBotUrl?: string) {
    return pushReq<RuntimeProbeResult>('/api/push/settings/probe-runtime', {
      method: 'POST',
      body: JSON.stringify({ cdpUrl, oneBotUrl }),
    });
  },
};
