import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  DriveType,
  ShareMonitorAlert,
  ShareMonitorPoint,
  ShareMonitorRecord,
  ShareRecord,
  ShareStatus,
} from '../../shared/types.js';
import { db, genId, pushNotification, writeSystemLog } from '../db.js';
import { detectDriveFromUrl } from '../utils/linkParser.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { checkRealShareLink } from '../adapters/linkCheck.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';
import { requireVip } from '../services/license.js';

export const sharesExtraRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ── 1. Batch Create Share (CreateShare) ──────────────────────────────────────
sharesExtraRouter.post(
  '/shares/batch-create',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const items: Array<{ fileId: string; title: string; path?: string }> = Array.isArray(req.body?.items)
      ? req.body.items
      : [];
    const expireDays = Number(req.body?.expireDays ?? 0); // 0=permanent, 1, 7, 30
    const passcodeMode = String(req.body?.passcodeMode || 'random') as 'none' | 'random' | 'custom';
    const customPasscode = String(req.body?.customPasscode || '').trim();
    const exportTemplate = String(
      req.body?.exportTemplate || '{{INDEX}}. {{TITLE}}\n链接：{{URL}}{{PASSCODE_PART}}'
    );

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (items.length === 0) throw new FriendlyError('请至少选择一个文件或文件夹再批量创建分享', 400);

    const createdShares: ShareRecord[] = [];
    const now = new Date().toISOString();

    for (const item of items) {
      let passcode = '';
      if (passcodeMode === 'custom') {
        passcode = customPasscode || '8866';
      } else if (passcodeMode === 'random') {
        passcode = crypto.randomBytes(2).toString('hex');
      }

      let shareUrl = '';
      let finalCode = passcode;
      let remoteShareId = '';
      if (account.mode === 'sandbox') {
        const resShare = sandbox.sandboxCreateShare(account.drive_type, item.title, passcode);
        shareUrl = resShare.shareUrl;
        finalCode = passcodeMode === 'none' ? '' : resShare.passcode;
      } else if (account.drive_type === 'quark') {
        const resShare = await quarkAdapter.createShare(account.cookie, [item.fileId], item.title, passcode, expireDays);
        shareUrl = resShare.shareUrl;
        finalCode = passcodeMode === 'none' ? '' : resShare.passcode;
        remoteShareId = resShare.shareId || '';
      } else if (account.drive_type === 'baidu') {
        const resShare = await baiduAdapter.createShare(account.cookie, [item.fileId], item.title, passcode, expireDays);
        shareUrl = resShare.shareUrl;
        finalCode = resShare.passcode;
        remoteShareId = resShare.shareId || '';
      } else {
        throw new FriendlyError('当前真实网盘暂不支持批量创建分享，请使用夸克/百度真实号或体验沙盒', 400);
      }

      const id = genId('shr');
      const expireLabel = expireDays === 0 ? '永久有效' : `${expireDays} 天有效`;
      db.prepare(
        `INSERT INTO shares (
          id, account_id, drive_type, title, source_url, share_url, passcode,
          file_ids_json, target_dir_path, status, status_message,
          views_count, saves_count, expire_days, remote_share_id, is_sandbox, last_checked_at, created_at
        ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, 'valid', ?, 0, 0, ?, ?, ?, ?, ?)`
      ).run(
        id,
        account.id,
        account.drive_type,
        item.title,
        shareUrl,
        finalCode,
        JSON.stringify([item.fileId]),
        item.path || '/',
        `批量创建成功（${expireLabel}）`,
        expireDays,
        remoteShareId,
        account.mode === 'sandbox' ? 1 : 0,
        now,
        now
      );

      createdShares.push({
        id,
        accountId: account.id,
        accountName: account.name,
        driveType: account.drive_type,
        title: item.title,
        sourceUrl: '',
        shareUrl,
        passcode: finalCode,
        fileIds: [item.fileId],
        targetDirPath: item.path || '/',
        status: 'valid',
        statusMessage: `批量创建成功（${expireLabel}）`,
        viewsCount: 0,
        savesCount: 0,
        expireDays,
        remoteShareId,
        isSandbox: account.mode === 'sandbox',
        lastCheckedAt: now,
        createdAt: now,
      });
    }

    const exportedText = createdShares
      .map((s, idx) => {
        const passPart = s.passcode ? ` 提取码：${s.passcode}` : '';
        return exportTemplate
          .replace(/\{\{INDEX\}\}/g, String(idx + 1))
          .replace(/\{\{TITLE\}\}/g, s.title)
          .replace(/\{\{URL\}\}/g, s.shareUrl)
          .replace(/\{\{PASSCODE\}\}/g, s.passcode)
          .replace(/\{\{PASSCODE_PART\}\}/g, passPart);
      })
      .join('\n\n');

    saveTaskRecord({
      type: 'create_share',
      title: `批量创建分享（${createdShares.length} 条 · ${account.name}）`,
      status: 'success',
      summary: `已为 ${createdShares.length} 个资源批量生成分享链接并存入分享管家`,
      steps: [
        {
          title: '批量生成分享链接',
          status: 'done',
          detail: createdShares.map((s) => s.title).join('、'),
          timestamp: now,
        },
      ],
      stats: { count: createdShares.length, expireDays, passcodeMode },
    });
    writeSystemLog('success', 'create_share', `批量创建 ${createdShares.length} 条分享链接 (${account.name})`);

    res.status(201).json({
      shares: createdShares,
      exportedText,
      message: `批量创建完成！已生成 ${createdShares.length} 条分享链接`,
    });
  })
);

// ── 2. ShareDirBrowse: Inspect Directory Inside a Share ──────────────────────
sharesExtraRouter.get(
  '/shares/:id/browse',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM shares WHERE id = ?').get(id) as any;
    if (!row) throw new FriendlyError('找不到该分享记录', 404);

    let fileIds: string[] = [];
    try {
      fileIds = JSON.parse(row.file_ids_json || '[]');
    } catch {
      fileIds = [];
    }

    const items: Array<{ id: string; name: string; isDir: boolean; sizeBytes: number; path: string }> = [];
    if (row.is_sandbox) {
      for (const fid of fileIds) {
        const f = sandbox.getSandboxFileById(fid);
        if (!f) continue;
        if (f.isDir) {
          const children = sandbox.listSandboxFiles(row.account_id, f.id);
          for (const c of children) {
            items.push({ id: c.id, name: c.name, isDir: c.isDir, sizeBytes: c.sizeBytes, path: c.path });
          }
        } else {
          items.push({ id: f.id, name: f.name, isDir: f.isDir, sizeBytes: f.sizeBytes, path: f.path });
        }
      }
      if (items.length === 0) {
        const dirFiles = sandbox.listSandboxFiles(row.account_id, 'root').slice(0, 6);
        for (const c of dirFiles) {
          items.push({ id: c.id, name: c.name, isDir: c.isDir, sizeBytes: c.sizeBytes, path: c.path });
        }
      }
    } else if (row.drive_type === 'quark' && row.share_url) {
      const account = getAccountRow(row.account_id);
      const listed = await quarkAdapter.listShareFiles(
        account?.cookie || '',
        row.share_url,
        row.passcode || '',
        '0'
      );
      for (const f of listed.files) {
        items.push({
          id: f.fid,
          name: f.name,
          isDir: f.isDir,
          sizeBytes: f.sizeBytes,
          path: `/${f.name}`,
        });
      }
    } else if (row.drive_type === 'baidu' && row.share_url) {
      const account = getAccountRow(row.account_id);
      const listed = await baiduAdapter.listShareFiles(
        account?.cookie || '',
        row.share_url,
        row.passcode || ''
      );
      for (const f of listed.files) {
        items.push({
          id: f.fid,
          name: f.name,
          isDir: f.isDir,
          sizeBytes: f.sizeBytes,
          path: f.path || `/${f.name}`,
        });
      }
    } else {
      items.push({
        id: fileIds[0] || 'real_root',
        name: row.title,
        isDir: true,
        sizeBytes: 0,
        path: row.target_dir_path || '/',
      });
    }

    res.json({
      shareId: row.id,
      title: row.title,
      shareUrl: row.share_url,
      passcode: row.passcode,
      targetDirPath: row.target_dir_path,
      files: items,
    });
  })
);

// ── 3. Export Shares (CSV / TXT) ─────────────────────────────────────────────
sharesExtraRouter.get('/shares/export', (req, res) => {
  const format = String(req.query.format || 'txt').toLowerCase();
  const statusFilter = String(req.query.status || 'all');
  let rows = db.prepare('SELECT * FROM shares ORDER BY created_at DESC').all() as Array<any>;
  if (statusFilter !== 'all') {
    rows = rows.filter((r) => r.status === statusFilter);
  }

  if (format === 'csv') {
    const header = '标题,网盘,分享链接,提取码,状态,浏览量,转存量,创建时间';
    const lines = rows.map((r) => {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      return [
        esc(r.title),
        esc(r.drive_type),
        esc(r.share_url),
        esc(r.passcode),
        esc(r.status),
        r.views_count,
        r.saves_count,
        esc(r.created_at),
      ].join(',');
    });
    res.json({ format: 'csv', content: [header, ...lines].join('\n'), count: rows.length });
    return;
  }

  const text = rows
    .map(
      (r, idx) =>
        `${idx + 1}. ${r.title}\n链接：${r.share_url}${r.passcode ? `  提取码：${r.passcode}` : ''}  [${
          r.status === 'expired' ? '已失效' : '有效'
        }]`
    )
    .join('\n\n');
  res.json({ format: 'txt', content: text, count: rows.length });
});

// ── 4. Share Data Monitors (Monitor + MonitorCreate + MonitorDetail) ─────────
function isDemoShareUrl(url: string): boolean {
  return /studio|demo|expired|pb[0-9a-f]{10}|panlemaKy/i.test(url || '');
}

function rowToMonitor(row: any): ShareMonitorRecord {
  let history: ShareMonitorPoint[] = [];
  let alerts: ShareMonitorAlert[] = [];
  try {
    history = JSON.parse(row.history_json || '[]');
  } catch {
    history = [];
  }
  try {
    alerts = JSON.parse(row.alerts_json || '[]');
  } catch {
    alerts = [];
  }
  const isDemo = isDemoShareUrl(String(row.share_url || ''));
  const viewsSupported = isDemo || row.drive_type !== 'quark';
  return {
    id: row.id,
    shareId: row.share_id,
    title: row.title,
    shareUrl: row.share_url,
    driveType: row.drive_type,
    passcode: row.passcode,
    status: row.status,
    checkIntervalMinutes: Number(row.check_interval_minutes || 60),
    alertOnExpire: Boolean(row.alert_on_expire),
    alertOnUpdate: Boolean(row.alert_on_update),
    latestStatus: row.latest_status,
    latestViews: Number(row.latest_views || 0),
    latestSaves: Number(row.latest_saves || 0),
    viewsSupported,
    latestEpisode: row.latest_episode || '',
    history,
    alerts,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
  };
}

async function fetchOfficialStatsForShare(params: {
  shareUrl: string;
  driveType: DriveType;
  shareId?: string;
}): Promise<{ matched: boolean; views: number; saves: number; viewsSupported: boolean }> {
  const { shareUrl, driveType, shareId } = params;
  let remoteShareId = '';
  let preferredAccountId = '';

  if (shareId) {
    const sr = db
      .prepare('SELECT account_id, remote_share_id FROM shares WHERE id = ?')
      .get(shareId) as { account_id?: string; remote_share_id?: string } | undefined;
    if (sr) {
      preferredAccountId = String(sr.account_id || '');
      remoteShareId = String(sr.remote_share_id || '');
    }
  }

  const candidateAccounts = db
    .prepare("SELECT id, cookie, drive_type FROM accounts WHERE mode = 'real' AND drive_type = ?")
    .all(driveType) as Array<{ id: string; cookie: string; drive_type: string }>;

  candidateAccounts.sort((a, b) => (a.id === preferredAccountId ? -1 : b.id === preferredAccountId ? 1 : 0));

  if (driveType === 'quark') {
    for (const acc of candidateAccounts) {
      if (!acc.cookie) continue;
      const map = await quarkAdapter.fetchMyShareStats(acc.cookie);
      const hit = quarkAdapter.lookupQuarkShareStat(map, shareUrl, remoteShareId);
      if (hit) {
        const views = hit.views !== null ? hit.views : 0;
        if (shareId) {
          db.prepare('UPDATE shares SET views_count = ?, saves_count = ? WHERE id = ?').run(views, hit.saves, shareId);
        }
        return { matched: true, views, saves: hit.saves, viewsSupported: hit.views !== null };
      }
    }
    return { matched: false, views: 0, saves: 0, viewsSupported: false };
  }

  if (driveType === 'baidu') {
    for (const acc of candidateAccounts) {
      if (!acc.cookie) continue;
      const map = await baiduAdapter.fetchMyShareStats(acc.cookie);
      const hit = baiduAdapter.lookupBaiduShareStat(map, shareUrl, remoteShareId);
      if (hit) {
        if (shareId) {
          db.prepare('UPDATE shares SET views_count = ?, saves_count = ? WHERE id = ?').run(hit.views, hit.saves, shareId);
        }
        return { matched: true, views: hit.views, saves: hit.saves, viewsSupported: true };
      }
    }
    return { matched: false, views: 0, saves: 0, viewsSupported: true };
  }

  return { matched: false, views: 0, saves: 0, viewsSupported: true };
}

export async function runSingleMonitorPatrol(id: string): Promise<{ monitor: ShareMonitorRecord; message: string }> {
  const row = db.prepare('SELECT * FROM share_monitors WHERE id = ?').get(id) as any;
  if (!row) throw new FriendlyError('找不到这个监控任务', 404);

  const monitor = rowToMonitor(row);
  const now = new Date().toISOString();

  let newStatus: ShareStatus = monitor.latestStatus;
  let checkMsg = '链接状态正常';
  const isDemoLink = isDemoShareUrl(monitor.shareUrl);

  let nextViews = monitor.latestViews;
  let nextSaves = monitor.latestSaves;
  let deltaViews = 0;
  let deltaSaves = 0;
  let officialMatched = false;

  if (isDemoLink) {
    const r = sandbox.sandboxCheckShareLink(monitor.shareUrl, monitor.latestStatus);
    newStatus = r.status;
    checkMsg = r.message;
    deltaViews = newStatus !== 'expired' ? Math.floor(15 + Math.random() * 45) : 0;
    deltaSaves = newStatus !== 'expired' ? Math.floor(4 + Math.random() * 18) : 0;
    nextViews = monitor.latestViews + deltaViews;
    nextSaves = monitor.latestSaves + deltaSaves;
  } else {
    const [r, official] = await Promise.all([
      checkRealShareLink(monitor.shareUrl, monitor.driveType, monitor.passcode),
      fetchOfficialStatsForShare({
        shareUrl: monitor.shareUrl,
        driveType: monitor.driveType,
        shareId: monitor.shareId,
      }),
    ]);
    newStatus = r.status;
    checkMsg = r.message;
    if (official.matched) {
      officialMatched = true;
      deltaViews = Math.max(0, official.views - monitor.latestViews);
      deltaSaves = Math.max(0, official.saves - monitor.latestSaves);
      nextViews = official.views;
      nextSaves = official.saves;
    }
  }

  const history = [
    ...monitor.history.slice(-19),
    {
      timestamp: now,
      status: newStatus,
      views: nextViews,
      saves: nextSaves,
      episodeLabel: monitor.latestEpisode || '官方巡检',
    },
  ];

  const alerts = [...monitor.alerts];
  if (newStatus === 'expired' && monitor.alertOnExpire) {
    const msg = `告警：检测到「${monitor.title}」分享已失效，请尽快补链！`;
    alerts.unshift({ id: genId('al'), level: 'error', message: msg, timestamp: now });
    pushNotification('alert', `分享失效告警：${monitor.title}`, msg, 'shares');
  } else {
    const statSummary = isDemoLink
      ? `浏览 +${deltaViews}，转存 +${deltaSaves}`
      : !officialMatched
      ? '非当前已绑定账号发出的分享，网盘官方不公开统计数'
      : monitor.driveType === 'quark'
      ? `累计转存 ${nextSaves} 次（本次 +${deltaSaves}，夸克官方不统计浏览量）`
      : `累计浏览 ${nextViews} 次（+${deltaViews}），累计转存 ${nextSaves} 次（+${deltaSaves}）`;
    alerts.unshift({
      id: genId('al'),
      level: 'info',
      message: `巡检通过：${statSummary}（${checkMsg}）`,
      timestamp: now,
    });
  }

  db.prepare(
    `UPDATE share_monitors
     SET latest_status = ?, latest_views = ?, latest_saves = ?, history_json = ?, alerts_json = ?, last_checked_at = ?
     WHERE id = ?`
  ).run(
    newStatus,
    nextViews,
    nextSaves,
    JSON.stringify(history),
    JSON.stringify(alerts.slice(0, 30)),
    now,
    id
  );

  writeSystemLog(
    newStatus === 'expired' ? 'error' : 'success',
    'monitor',
    `分享监控巡检：${monitor.title} → ${newStatus === 'expired' ? '红灯失效' : '绿灯有效'} (累计转存 ${nextSaves})`
  );

  const updated = db.prepare('SELECT * FROM share_monitors WHERE id = ?').get(id);
  const userMessage =
    newStatus === 'expired'
      ? `告警：「${monitor.title}」已失效！`
      : isDemoLink
      ? `巡检完成：状态绿灯，新增转存 +${deltaSaves}`
      : !officialMatched
      ? `巡检完成：状态绿灯有效（外部链接无法读取网盘后台统计数）`
      : monitor.driveType === 'quark'
      ? `巡检完成：绿灯有效，官方累计转存 ${nextSaves} 次（本次 +${deltaSaves}）`
      : `巡检完成：绿灯有效，官方累计浏览 ${nextViews} 次、转存 ${nextSaves} 次`;

  return {
    monitor: rowToMonitor(updated),
    message: userMessage,
  };
}

let monitorSchedulerStarted = false;
export function startShareMonitorScheduler(): void {
  if (monitorSchedulerStarted) return;
  monitorSchedulerStarted = true;
  const timer = setInterval(async () => {
    try {
      const activeRows = db
        .prepare("SELECT id, share_url, check_interval_minutes, last_checked_at FROM share_monitors WHERE status = 'active'")
        .all() as Array<{ id: string; share_url: string; check_interval_minutes: number; last_checked_at: string | null }>;
      const nowMs = Date.now();
      for (const r of activeRows) {
        if (isDemoShareUrl(r.share_url)) continue;
        const intervalMs = Math.max(5, Number(r.check_interval_minutes || 60)) * 60_000;
        const lastMs = r.last_checked_at ? Date.parse(r.last_checked_at) : 0;
        if (!Number.isFinite(lastMs) || nowMs - lastMs >= intervalMs) {
          await runSingleMonitorPatrol(r.id).catch(() => {});
        }
      }
    } catch {
      // ignore scheduler cycle error
    }
  }, 60_000);
  timer.unref?.();
}

sharesExtraRouter.get('/monitors', (_req, res) => {
  const rows = db.prepare('SELECT * FROM share_monitors ORDER BY created_at DESC').all() as Array<any>;
  res.json({ monitors: rows.map(rowToMonitor) });
});

sharesExtraRouter.post(
  '/monitors',
  requireVip('分享数据监控'),
  wrap(async (req, res) => {
    const shareId = String(req.body?.shareId || '').trim();
    let title = String(req.body?.title || '').trim();
    let shareUrl = String(req.body?.shareUrl || '').trim();
    let passcode = String(req.body?.passcode || '').trim();
    let driveType = (req.body?.driveType as DriveType) || undefined;
    let initViews = 0;
    let initSaves = 0;
    let initStatus: ShareStatus = 'valid';

    if (shareId) {
      const shareRow = db.prepare('SELECT * FROM shares WHERE id = ?').get(shareId) as any;
      if (shareRow) {
        title = title || shareRow.title;
        shareUrl = shareUrl || shareRow.share_url;
        passcode = passcode || shareRow.passcode;
        driveType = driveType || shareRow.drive_type;
        initViews = Number(shareRow.views_count || 0);
        initSaves = Number(shareRow.saves_count || 0);
        initStatus = shareRow.status || 'valid';
      }
    }

    if (!shareUrl) {
      res.status(400).json({ error: '请填写要监控的分享链接，或从已有分享中选择一条' });
      return;
    }

    const detected = driveType || detectDriveFromUrl(shareUrl) || 'quark';
    const finalTitle = title || '重点分享监控任务';
    const interval = Math.max(5, Number(req.body?.checkIntervalMinutes || 60));
    const alertOnExpire = req.body?.alertOnExpire !== false;
    const alertOnUpdate = Boolean(req.body?.alertOnUpdate);
    const isDemo = isDemoShareUrl(shareUrl);

    let baselineNote = '监控任务已创建，基线状态已记录';
    if (!isDemo) {
      const [liveCheck, official] = await Promise.all([
        checkRealShareLink(shareUrl, detected, passcode).catch(() => null),
        fetchOfficialStatsForShare({ shareUrl, driveType: detected, shareId }).catch(() => null),
      ]);
      if (liveCheck && (liveCheck.status === 'valid' || liveCheck.status === 'need_code' || liveCheck.status === 'expired')) {
        initStatus = liveCheck.status === 'need_code' ? 'valid' : liveCheck.status;
      }
      if (official?.matched) {
        initViews = official.views;
        initSaves = official.saves;
        baselineNote =
          detected === 'quark'
            ? `已同步夸克官方数据：当前累计转存 ${initSaves} 次（夸克官方不统计浏览量）`
            : `已同步百度官方数据：当前累计浏览 ${initViews} 次、转存 ${initSaves} 次`;
      } else {
        baselineNote = '监控已建立（非当前已绑定账号发出的分享，仅监控链接存活状态）';
      }
    }

    const now = new Date().toISOString();
    const id = genId('mon');

    const initHistory: ShareMonitorPoint[] = [
      { timestamp: now, status: initStatus, views: initViews, saves: initSaves, episodeLabel: '基线采集' },
    ];
    const initAlerts: ShareMonitorAlert[] = [
      { id: genId('al'), level: initStatus === 'expired' ? 'error' : 'info', message: baselineNote, timestamp: now },
    ];

    db.prepare(
      `INSERT INTO share_monitors (
        id, share_id, title, share_url, drive_type, passcode, status,
        check_interval_minutes, alert_on_expire, alert_on_update,
        latest_status, latest_views, latest_saves, latest_episode,
        history_json, alerts_json, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
    ).run(
      id,
      shareId,
      finalTitle,
      shareUrl,
      detected,
      passcode,
      interval,
      alertOnExpire ? 1 : 0,
      alertOnUpdate ? 1 : 0,
      initStatus,
      initViews,
      initSaves,
      JSON.stringify(initHistory),
      JSON.stringify(initAlerts),
      now,
      now
    );

    writeSystemLog('info', 'monitor', `新建分享监控：${finalTitle} (每 ${interval} 分钟检查一次)`);
    const created = db.prepare('SELECT * FROM share_monitors WHERE id = ?').get(id);
    res.status(201).json({ monitor: rowToMonitor(created), message: `已为「${finalTitle}」开启监控并同步最新数据` });
  })
);

sharesExtraRouter.post(
  '/monitors/:id/check',
  requireVip('分享数据监控'),
  wrap(async (req, res) => {
    const result = await runSingleMonitorPatrol(String(req.params.id));
    res.json(result);
  })
);

sharesExtraRouter.patch('/monitors/:id', requireVip('分享数据监控'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM share_monitors WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该监控任务' });
    return;
  }
  const status = req.body?.status === 'paused' ? 'paused' : req.body?.status === 'active' ? 'active' : existing.status;
  db.prepare('UPDATE share_monitors SET status = ? WHERE id = ?').run(status, id);
  const updated = db.prepare('SELECT * FROM share_monitors WHERE id = ?').get(id);
  res.json({ monitor: rowToMonitor(updated) });
});

sharesExtraRouter.delete('/monitors/:id', (req, res) => {
  db.prepare('DELETE FROM share_monitors WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});
