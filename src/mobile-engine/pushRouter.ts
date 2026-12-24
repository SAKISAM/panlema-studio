import type {
  PushMergeGroup,
  PushQqGroup,
  PushRecord,
  PushResource,
  PushRunMode,
  PushSnippet,
} from '@shared/types';
import { assertMobileVip } from './licenseService';
import { getMobileStore, persistMobileStore } from './storage';
import { cloneMobilePayload, genId, MobileFriendlyError } from './utils';

export interface MobileRouteResponse {
  status: number;
  ok: boolean;
  data: any;
}

function ok(data: any, status = 200): MobileRouteResponse {
  return { status, ok: true, data: cloneMobilePayload(data) };
}

export async function handleMobilePushRoute(
  method: string,
  path: string,
  query: URLSearchParams,
  body: any
): Promise<MobileRouteResponse | null> {
  const store = getMobileStore();
  const push = store.push;
  const now = new Date().toISOString();

  // Dashboard
  if (method === 'GET' && path === '/api/push/dashboard') {
    const days = Number(query.get('days') || 7) === 14 ? 14 : 7;
    const trend = Array.from({ length: days }).map((_, idx) => {
      const d = new Date(Date.now() - (days - 1 - idx) * 86400000).toISOString().slice(0, 10);
      const dayRecs = push.records.filter((r) => (r.createdAt || '').startsWith(d));
      return {
        date: d,
        label: d.slice(5),
        total: dayRecs.length,
        success: dayRecs.filter((r) => r.status === 'success').length,
        failed: dayRecs.filter((r) => r.status === 'failed').length,
      };
    });
    return ok({
      todayPosts: push.records.filter((r) => (r.createdAt || '').startsWith(now.slice(0, 10))).length,
      totalPosts: push.records.length,
      successRate: push.records.length
        ? Math.round((push.records.filter((r) => r.status === 'success').length / push.records.length) * 100)
        : 100,
      pendingAutoTasks: push.autoTasks.filter((t) => t.status === 'active').length,
      expiredAccounts: push.accounts.filter((a) => a.status === 'expired').length,
      totalAccounts: push.accounts.length,
      activeQqTasks: push.qqGroupTasks.filter((t) => t.enabled).length,
      totalBulkSends: push.bulkSends.length,
      trend,
      platformStats: [],
      recentActivities: push.records.slice(0, 10),
    });
  }

  // Quick log post
  if (method === 'POST' && path === '/api/push/posts/quick-log') {
    const record: PushRecord = {
      id: genId('prec'),
      jobId: genId('pjob'),
      taskId: '',
      accountId: 'mobile_local',
      accountName: String(body?.platformName || '安卓手机极速发'),
      platform: (body?.platform || 'weibo') as any,
      targetBoard: String(body?.platformName || '社媒平台'),
      title: String(body?.title || '精选资源分享'),
      contentPreview: String(body?.content || '').slice(0, 180),
      shareUrl: String(body?.shareUrl || ''),
      passcode: String(body?.passcode || ''),
      postUrl: String(body?.editorUrl || ''),
      mode: 'real',
      status: 'success',
      errorMessage: '',
      checkStatus: 'alive',
      checkMessage: '手机端已一键复制并记录发帖',
      lastCheckedAt: now,
      createdAt: now,
    };
    push.records.unshift(record);
    persistMobileStore();
    return ok({ record, message: '已记录本次发帖！' }, 201);
  }

  if (method === 'GET' && path === '/api/push/posts/jobs') {
    return ok({ jobs: [] });
  }

  // Records
  if (method === 'GET' && path === '/api/push/records') {
    const q = (query.get('q') || '').trim().toLowerCase();
    const status = query.get('status') || 'all';
    const platform = query.get('platform') || 'all';
    let records = [...push.records];
    if (status !== 'all') records = records.filter((r) => r.status === status);
    if (platform !== 'all') records = records.filter((r) => r.platform === platform);
    if (q) records = records.filter((r) => r.title.toLowerCase().includes(q));
    return ok({
      records,
      summary: {
        total: records.length,
        success: records.filter((r) => r.status === 'success').length,
        failed: records.filter((r) => r.status === 'failed').length,
        pending: records.filter((r) => r.status === 'pending').length,
      },
    });
  }

  const delRecMatch = path.match(/^\/api\/push\/records\/([^/]+)$/);
  if (method === 'DELETE' && delRecMatch) {
    push.records = push.records.filter((r) => r.id !== delRecMatch[1]);
    persistMobileStore();
    return ok({ ok: true });
  }

  // Categories
  if (method === 'GET' && path === '/api/push/categories') {
    return ok({ categories: push.categories });
  }
  if (method === 'POST' && path === '/api/push/categories') {
    const cat = {
      id: genId('pcat'),
      name: String(body?.name || '新分类').trim(),
      color: String(body?.color || '#1769F5'),
      sortOrder: push.categories.length + 1,
      createdAt: now,
    };
    push.categories.push(cat);
    persistMobileStore();
    return ok({ category: cat, message: '分类已创建' }, 201);
  }

  // Resources
  if (method === 'GET' && path === '/api/push/resources') {
    const cat = query.get('category') || '全部';
    const q = (query.get('q') || '').trim().toLowerCase();
    let resources = [...push.resources];
    if (cat !== '全部') resources = resources.filter((r) => r.category === cat);
    if (q) resources = resources.filter((r) => r.title.toLowerCase().includes(q));
    return ok({ resources, total: resources.length });
  }
  if (method === 'POST' && path === '/api/push/resources') {
    const resource: PushResource = {
      id: genId('pres'),
      sourceShareId: '',
      sourceType: 'manual',
      title: String(body?.title || '未命名资源'),
      customTitle: String(body?.customTitle || body?.title || ''),
      category: String(body?.category || '通用'),
      driveType: body?.driveType || 'quark',
      shareUrl: String(body?.shareUrl || ''),
      passcode: String(body?.passcode || ''),
      coverUrl: '',
      coverIndex: 0,
      coverCandidates: [],
      tags: [],
      description: String(body?.description || ''),
      status: 'ready',
      parentResourceId: '',
      distributedCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    push.resources.unshift(resource);
    persistMobileStore();
    return ok({ resource, message: '资源已入库' }, 201);
  }
  if (method === 'POST' && path === '/api/push/resources/sync-local') {
    let added = 0;
    const existingUrls = new Set(push.resources.map((r) => r.shareUrl));
    for (const s of store.shares) {
      if (s.status === 'expired' || existingUrls.has(s.shareUrl)) continue;
      push.resources.unshift({
        id: genId('pres'),
        sourceShareId: s.id,
        sourceType: 'local_share',
        title: s.title,
        customTitle: s.title,
        category: '我的分享',
        driveType: s.driveType,
        shareUrl: s.shareUrl,
        passcode: s.passcode,
        coverUrl: '',
        coverIndex: 0,
        coverCandidates: [],
        tags: [],
        description: '',
        status: 'ready',
        parentResourceId: '',
        distributedCount: 0,
        createdAt: now,
        updatedAt: now,
      });
      existingUrls.add(s.shareUrl);
      added++;
    }
    persistMobileStore();
    return ok({ syncedCount: added, total: push.resources.length, resources: push.resources, message: `已从我的分享同步 ${added} 条有效资源` });
  }

  // Materials & Merge Groups
  if (method === 'GET' && path === '/api/push/materials') {
    return ok({ materials: push.materials });
  }
  if (method === 'POST' && path === '/api/push/materials/sync-verified') {
    let added = 0;
    const existing = new Set(push.materials.map((m) => m.shareUrl));
    for (const s of store.shares) {
      if (s.status === 'expired' || existing.has(s.shareUrl)) continue;
      push.materials.unshift({
        id: genId('pmat'),
        shareId: s.id,
        title: s.title,
        category: '有效分享',
        driveType: s.driveType,
        shareUrl: s.shareUrl,
        passcode: s.passcode,
        verifiedStatus: s.status === 'need_code' ? 'need_code' : 'valid',
        viewsCount: s.viewsCount || 0,
        savesCount: s.savesCount || 0,
        usedCount: 0,
        mergeGroupId: '',
        verifiedAt: now,
        createdAt: now,
      });
      existing.add(s.shareUrl);
      added++;
    }
    persistMobileStore();
    return ok({ addedCount: added, materials: push.materials, message: `已同步 ${added} 条有效素材` });
  }
  if (method === 'GET' && path === '/api/push/merge-groups') {
    return ok({ groups: push.mergeGroups });
  }
  if (method === 'POST' && path === '/api/push/merge-groups') {
    assertMobileVip('素材合集归并');
    const ids: string[] = Array.isArray(body?.materialIds) ? body.materialIds : [];
    const mats = push.materials.filter((m) => ids.includes(m.id));
    const mergedTitle = String(body?.mergedTitle || body?.name || `精选合集（共${mats.length}份）`);
    const mergedContent =
      String(body?.mergedContent || '') ||
      mats.map((m, i) => `${i + 1}. ${m.title}\n🔗 ${m.shareUrl}${m.passcode ? ` 提取码：${m.passcode}` : ''}`).join('\n\n');
    const group: PushMergeGroup = {
      id: genId('pmg'),
      name: mergedTitle,
      titleTemplate: String(body?.titleTemplate || '【合集】{category}'),
      category: String(body?.category || '专题合集'),
      materialIds: ids,
      mergedTitle,
      mergedContent,
      materialCount: mats.length,
      pushedCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    push.mergeGroups.unshift(group);
    persistMobileStore();
    return ok({ group, message: '素材合集已归并生成' }, 201);
  }
  const delMgMatch = path.match(/^\/api\/push\/merge-groups\/([^/]+)$/);
  if (method === 'DELETE' && delMgMatch) {
    push.mergeGroups = push.mergeGroups.filter((g) => g.id !== delMgMatch[1]);
    persistMobileStore();
    return ok({ ok: true });
  }
  const pushMgMatch = path.match(/^\/api\/push\/merge-groups\/([^/]+)\/push-queue$/);
  if (method === 'POST' && pushMgMatch) {
    assertMobileVip('素材合集归并');
    const g = push.mergeGroups.find((x) => x.id === pushMgMatch[1]);
    if (!g) throw new MobileFriendlyError('找不到该合集', 404);
    g.pushedCount += 1;
    g.updatedAt = now;
    persistMobileStore();
    return ok({
      group: g,
      draft: { title: g.mergedTitle, content: g.mergedContent, sourceType: 'merge_group', sourceId: g.id },
      message: '已送入发帖工作台',
    });
  }

  // QQ Groups
  if (method === 'GET' && path === '/api/push/qq-groups') {
    const onlyValid = query.get('onlyValid') === '1';
    const groups = onlyValid ? push.qqGroups.filter((g) => g.isValid) : push.qqGroups;
    return ok({ groups, summary: { total: push.qqGroups.length, valid: push.qqGroups.filter((g) => g.isValid).length } });
  }
  if (method === 'POST' && path === '/api/push/qq-groups/manual') {
    const groupName = String(body?.groupName || '').trim();
    if (!groupName) throw new MobileFriendlyError('请输入群名称', 400);
    const group: PushQqGroup = {
      id: genId('qqg'),
      accountId: 'manual',
      groupId: String(body?.groupId || genId('g')),
      groupName,
      memberCount: 0,
      maxMemberCount: 500,
      isValid: true,
      enabled: true,
      lastSyncedAt: now,
      createdAt: now,
    };
    push.qqGroups.unshift(group);
    persistMobileStore();
    return ok({ group, message: `已添加常用群「${groupName}」` }, 201);
  }
  const qqGroupMatch = path.match(/^\/api\/push\/qq-groups\/([^/]+)$/);
  if (method === 'DELETE' && qqGroupMatch) {
    push.qqGroups = push.qqGroups.filter((g) => g.id !== qqGroupMatch[1]);
    persistMobileStore();
    return ok({ ok: true, message: '已删除该群备忘' });
  }
  if (method === 'PATCH' && qqGroupMatch) {
    const hit = push.qqGroups.find((g) => g.id === qqGroupMatch[1]);
    if (!hit) throw new MobileFriendlyError('找不到该群', 404);
    if (body?.enabled !== undefined) hit.enabled = Boolean(body.enabled);
    if (body?.isValid !== undefined) hit.isValid = Boolean(body.isValid);
    if (body?.groupName) hit.groupName = String(body.groupName);
    persistMobileStore();
    return ok({ group: hit });
  }
  if (method === 'POST' && path === '/api/push/qq-groups/checkin-send') {
    const log = {
      id: genId('qqlog'),
      qqTaskId: 'manual_checkin',
      groupId: String(body?.groupId || ''),
      groupName: String(body?.groupName || 'QQ群'),
      title: String(body?.title || ''),
      messagePreview: String(body?.messagePreview || ''),
      mode: 'real' as PushRunMode,
      status: 'success' as const,
      detail: '手机端人工打卡已发送',
      createdAt: now,
    };
    push.qqGroupLogs.unshift(log);
    persistMobileStore();
    const today = now.slice(0, 10);
    const todayCount = push.qqGroupLogs.filter((l) => l.createdAt.startsWith(today)).length;
    return ok({ log, todayCount, message: `已打卡记录发送到「${log.groupName}」` });
  }
  if (method === 'POST' && path === '/api/push/qq-groups/sync') {
    return ok({
      ok: false,
      syncedCount: 0,
      groups: push.qqGroups,
      message: '自动 QQ 机器人（OneBot / NapCat）为电脑端配套功能；安卓手机端可直接用上方「极简 3 步复制转发 + 打卡」零风控发群！',
    });
  }
  if (method === 'GET' && path === '/api/push/qq-group-tasks') {
    return ok({ tasks: push.qqGroupTasks });
  }
  if (method === 'GET' && path === '/api/push/qq-group-logs') {
    return ok({ logs: push.qqGroupLogs });
  }

  // Auto tasks, accounts, bulk sends, settings, snippets
  if (method === 'GET' && path === '/api/push/tasks') return ok({ tasks: push.autoTasks });
  if (method === 'GET' && path === '/api/push/account-presets') return ok({ presets: push.accountPresets });
  if (method === 'GET' && path === '/api/push/accounts') {
    return ok({
      accounts: push.accounts,
      summary: { total: push.accounts.length, online: 0, expired: 0, warning: 0 },
    });
  }
  if (method === 'GET' && path === '/api/push/bulk-sends') return ok({ campaigns: push.bulkSends });
  if (method === 'GET' && path === '/api/push/settings') return ok({ settings: push.settings });
  if (method === 'PUT' && path === '/api/push/settings') {
    push.settings = { ...push.settings, ...(body || {}) };
    persistMobileStore();
    return ok({ settings: push.settings, message: '分发设置已保存' });
  }
  if (method === 'GET' && path === '/api/push/snippets') return ok({ snippets: push.snippets });
  if (method === 'POST' && path === '/api/push/snippets') {
    const snippet: PushSnippet = {
      id: genId('snip'),
      name: String(body?.name || '新模板'),
      category: String(body?.category || '通用'),
      content: String(body?.content || ''),
      isDefault: Boolean(body?.isDefault),
      useCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    push.snippets.unshift(snippet);
    persistMobileStore();
    return ok({ snippet, message: '模板已保存' }, 201);
  }
  if (method === 'POST' && path === '/api/push/settings/probe-runtime') {
    return ok({
      cdp: { url: push.settings.defaultCdpUrl, online: false, browser: '', openTabs: 0, message: '浏览器自动化为电脑桌面端配套能力' },
      oneBot: { url: push.settings.defaultOneBotUrl, online: false, nickname: '', message: '本地 QQ 机器人为电脑桌面端配套能力' },
      checkedAt: now,
    });
  }

  return ok({ ok: true, message: '安卓本地模式已处理该操作' });
}
