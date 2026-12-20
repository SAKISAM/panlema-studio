import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  DriveType,
  PushAccountPreset,
  PushAutoTask,
  PushDashboardData,
  PushJob,
  PushJobTargetItem,
  PushMaterial,
  PushMergeGroup,
  PushPlatform,
  PushRecord,
  PushResource,
  PushResourceCategory,
  PushRunMode,
  PushSnippet,
  PushTaskPoolItem,
} from '../../shared/types.js';
import { db, genId, pushNotification, writeSystemLog } from '../db.js';
import {
  COVER_PALETTE_CANDIDATES,
  getPublicPushSettings,
  getRawPushSettings,
  renderSnippetTemplate,
  rowToPushAccount,
  updatePushSettings,
  type PushAccountRow,
} from '../pushDb.js';
import {
  checkinXiuluoAccount,
  checkPublishedPostUrl,
  probeRuntimeEnvironment,
  publishToPlatform,
  verifyPlatformAccount,
} from '../adapters/pushPlatforms.js';
import { FriendlyError } from '../adapters/types.js';
import { saveTaskRecord } from '../services/pipeline.js';

export const pushRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ── Row Mappers ──────────────────────────────────────────────────────────────
function rowToPushJob(row: any): PushJob {
  let targets: PushJobTargetItem[] = [];
  try {
    targets = JSON.parse(row.targets_json || '[]');
  } catch {
    targets = [];
  }
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    shareUrl: row.share_url || '',
    passcode: row.passcode || '',
    driveType: (row.drive_type || 'quark') as DriveType,
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    status: row.status,
    totalTargets: Number(row.total_targets || 0),
    completedTargets: Number(row.completed_targets || 0),
    successCount: Number(row.success_count || 0),
    failedCount: Number(row.failed_count || 0),
    targets,
    sourceType: row.source_type || 'manual',
    sourceId: row.source_id || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function rowToPushRecord(row: any): PushRecord {
  return {
    id: row.id,
    jobId: row.job_id || '',
    taskId: row.task_id || '',
    accountId: row.account_id,
    accountName: row.account_name,
    platform: row.platform as PushPlatform,
    targetBoard: row.target_board || '',
    title: row.title,
    contentPreview: row.content_preview || '',
    shareUrl: row.share_url || '',
    passcode: row.passcode || '',
    postUrl: row.post_url || '',
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    status: row.status,
    errorMessage: row.error_message || '',
    checkStatus: row.check_status || 'unchecked',
    checkMessage: row.check_message || '',
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
  };
}

function rowToPushAutoTask(row: any): PushAutoTask {
  let accountIds: string[] = [];
  try {
    accountIds = JSON.parse(row.account_ids_json || '[]');
  } catch {
    accountIds = [];
  }
  const poolStats = db
    .prepare(
      `SELECT COUNT(*) as total, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
       FROM push_task_pool_items WHERE task_id = ?`
    )
    .get(row.id) as { total: number; pending: number | null };
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    status: row.status === 'paused' ? 'paused' : 'active',
    scheduleCron: row.schedule_cron,
    scheduleLabel: row.schedule_label,
    roundMode: row.round_mode || 'round_robin',
    currentRound: Number(row.current_round || 1),
    accountIds,
    templateSnippetId: row.template_snippet_id || '',
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    intervalSeconds: Number(row.interval_seconds || 12),
    totalPosted: Number(row.total_posted || 0),
    pendingPoolCount: Number(poolStats?.pending || 0),
    totalPoolCount: Number(poolStats?.total || 0),
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTaskPoolItem(row: any): PushTaskPoolItem {
  return {
    id: row.id,
    taskId: row.task_id,
    resourceId: row.resource_id || '',
    title: row.title,
    shareUrl: row.share_url,
    passcode: row.passcode || '',
    driveType: (row.drive_type || 'quark') as DriveType,
    category: row.category || '综合精选',
    status: row.status,
    roundNo: Number(row.round_no || 0),
    postUrl: row.post_url || '',
    errorMessage: row.error_message || '',
    postedAt: row.posted_at,
    createdAt: row.created_at,
  };
}

function rowToPushResource(row: any): PushResource {
  let coverCandidates: string[] = COVER_PALETTE_CANDIDATES;
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.cover_candidates_json || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) coverCandidates = parsed;
  } catch {
    // default
  }
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    sourceShareId: row.source_share_id || '',
    sourceType: row.source_type || 'local_share',
    title: row.title,
    customTitle: row.custom_title || row.title,
    category: row.category || '综合精选',
    driveType: (row.drive_type || 'quark') as DriveType,
    shareUrl: row.share_url,
    passcode: row.passcode || '',
    coverUrl: row.cover_url || coverCandidates[0],
    coverIndex: Number(row.cover_index || 0),
    coverCandidates,
    tags,
    description: row.description || '',
    status: row.status || 'ready',
    parentResourceId: row.parent_resource_id || '',
    distributedCount: Number(row.distributed_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToPushMaterial(row: any): PushMaterial {
  return {
    id: row.id,
    shareId: row.share_id || '',
    title: row.title,
    category: row.category || '综合精选',
    driveType: (row.drive_type || 'quark') as DriveType,
    shareUrl: row.share_url,
    passcode: row.passcode || '',
    verifiedStatus: row.verified_status === 'need_code' ? 'need_code' : 'valid',
    viewsCount: Number(row.views_count || 0),
    savesCount: Number(row.saves_count || 0),
    usedCount: Number(row.used_count || 0),
    mergeGroupId: row.merge_group_id || '',
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
  };
}

function rowToMergeGroup(row: any): PushMergeGroup {
  let materialIds: string[] = [];
  try {
    materialIds = JSON.parse(row.material_ids_json || '[]');
  } catch {
    materialIds = [];
  }
  return {
    id: row.id,
    name: row.name,
    titleTemplate: row.title_template,
    mergedTitle: row.merged_title,
    mergedContent: row.merged_content,
    category: row.category,
    materialIds,
    materialCount: Number(row.material_count || materialIds.length),
    pushedCount: Number(row.pushed_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToSnippet(row: any): PushSnippet {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    content: row.content,
    isDefault: Boolean(row.is_default),
    useCount: Number(row.use_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getPushAccountRow(id: string): PushAccountRow | undefined {
  return db.prepare('SELECT * FROM push_accounts WHERE id = ?').get(id) as PushAccountRow | undefined;
}

// ── 1. Dashboard (/api/push/dashboard) ───────────────────────────────────────
pushRouter.get('/dashboard', (req, res) => {
  const days = Number(req.query.days) === 14 ? 14 : 7;
  const allRecords = db
    .prepare('SELECT * FROM push_records ORDER BY created_at DESC')
    .all() as Array<any>;

  const todayStr = new Date().toISOString().slice(0, 10);
  const todayPosts = allRecords.filter((r) => String(r.created_at || '').startsWith(todayStr)).length;
  const totalPosts = allRecords.length;
  const successTotal = allRecords.filter((r) => r.status === 'success').length;
  const successRate = totalPosts > 0 ? Math.round((successTotal / totalPosts) * 1000) / 10 : 100;

  const pendingAutoTasks = (
    db.prepare("SELECT COUNT(*) as cnt FROM push_auto_tasks WHERE status = 'active'").get() as { cnt: number }
  ).cnt;
  const expiredAccounts = (
    db.prepare("SELECT COUNT(*) as cnt FROM push_accounts WHERE status = 'expired'").get() as { cnt: number }
  ).cnt;
  const totalAccounts = (
    db.prepare('SELECT COUNT(*) as cnt FROM push_accounts').get() as { cnt: number }
  ).cnt;
  const activeQqTasks = (
    db.prepare('SELECT COUNT(*) as cnt FROM push_qq_group_tasks WHERE enabled = 1').get() as { cnt: number }
  ).cnt;
  const totalBulkSends = (
    db.prepare('SELECT COUNT(*) as cnt FROM push_bulk_sends').get() as { cnt: number }
  ).cnt;

  // Build daily trend for last 7 or 14 days
  const trend: PushDashboardData['trend'] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    const isoDate = d.toISOString().slice(0, 10);
    const label = `${d.getMonth() + 1}/${d.getDate()}`;
    const dayRecs = allRecords.filter((r) => String(r.created_at || '').startsWith(isoDate));
    const succ = dayRecs.filter((r) => r.status === 'success').length;
    const fail = dayRecs.filter((r) => r.status === 'failed').length;
    trend.push({ date: isoDate, label, total: dayRecs.length, success: succ, failed: fail });
  }

  const platforms: PushPlatform[] = ['xiuluo', 'pindao', 'mp', 'qq_group', 'weibo', 'baiduTieba'];
  const platformStats = platforms.map((p) => {
    const pRecs = allRecords.filter((r) => r.platform === p);
    return {
      platform: p,
      total: pRecs.length,
      success: pRecs.filter((r) => r.status === 'success').length,
    };
  });

  const payload: PushDashboardData = {
    todayPosts,
    totalPosts,
    successRate,
    pendingAutoTasks,
    expiredAccounts,
    totalAccounts,
    activeQqTasks,
    totalBulkSends,
    trend,
    platformStats,
    recentActivities: allRecords.slice(0, 12).map(rowToPushRecord),
  };

  res.json(payload);
});

// ── 2. One-Click Publish & Job Control (/api/push/posts/*) ───────────────────
pushRouter.get('/posts/jobs', (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const rows = db
    .prepare('SELECT * FROM push_jobs ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<any>;
  res.json({ jobs: rows.map(rowToPushJob) });
});

pushRouter.get('/posts/jobs/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(String(req.params.id));
  if (!row) {
    res.status(404).json({ error: '找不到该发帖作业' });
    return;
  }
  res.json({ job: rowToPushJob(row) });
});

async function executeJobPendingTargets(jobId: string, maxSteps = 999): Promise<PushJob> {
  const row = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(jobId) as any;
  if (!row) throw new FriendlyError('找不到该发帖作业', 404);
  const job = rowToPushJob(row);

  let stepsDone = 0;
  for (const target of job.targets) {
    if (stepsDone >= maxSteps) break;
    if (target.status !== 'pending') continue;

    // Re-check DB status in case job was paused/cancelled concurrently
    const freshStatus = (db.prepare('SELECT status FROM push_jobs WHERE id = ?').get(jobId) as any)?.status;
    if (freshStatus === 'paused' || freshStatus === 'cancelled') {
      break;
    }

    const acc = getPushAccountRow(target.accountId);
    const now = new Date().toISOString();
    if (!acc) {
      target.status = 'failed';
      target.errorMessage = '对应平台账号已删除';
      target.finishedAt = now;
    } else {
      const pub = await publishToPlatform({
        account: acc,
        title: job.title,
        content: job.content,
        targetBoard: target.targetBoard,
        mode: job.mode,
      });

      const recId = genId('prec');
      db.prepare(`
        INSERT INTO push_records (
          id, job_id, task_id, account_id, account_name, platform, target_board,
          title, content_preview, share_url, passcode, post_url, mode, status,
          error_message, check_status, check_message, last_checked_at, created_at
        ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', NULL, ?)
      `).run(
        recId,
        job.id,
        acc.id,
        acc.name,
        acc.platform,
        pub.targetBoard,
        job.title,
        job.content.slice(0, 140),
        job.shareUrl,
        job.passcode,
        pub.postUrl,
        job.mode,
        pub.ok ? 'success' : 'failed',
        pub.ok ? '' : pub.message,
        now
      );

      target.recordId = recId;
      target.targetBoard = pub.targetBoard;
      target.status = pub.ok ? 'success' : 'failed';
      target.postUrl = pub.postUrl;
      target.errorMessage = pub.ok ? '' : pub.message;
      target.checkStatus = 'unchecked';
      target.finishedAt = now;
    }
    stepsDone++;
  }

  const completedTargets = job.targets.filter((t) =>
    ['success', 'failed', 'cancelled'].includes(t.status)
  ).length;
  const successCount = job.targets.filter((t) => t.status === 'success').length;
  const failedCount = job.targets.filter((t) => t.status === 'failed').length;
  const pendingCount = job.targets.filter((t) => t.status === 'pending').length;

  const freshRow = db.prepare('SELECT status FROM push_jobs WHERE id = ?').get(jobId) as any;
  let nextStatus: PushJob['status'] = freshRow?.status || 'running';
  if (nextStatus !== 'paused' && nextStatus !== 'cancelled') {
    if (pendingCount === 0) {
      if (failedCount === 0) nextStatus = 'completed';
      else if (successCount > 0) nextStatus = 'partial';
      else nextStatus = 'failed';
    } else {
      nextStatus = 'running';
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE push_jobs
    SET status = ?, completed_targets = ?, success_count = ?, failed_count = ?,
        targets_json = ?, updated_at = ?, finished_at = ?
    WHERE id = ?
  `).run(
    nextStatus,
    completedTargets,
    successCount,
    failedCount,
    JSON.stringify(job.targets),
    now,
    pendingCount === 0 ? now : null,
    jobId
  );

  const updated = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(jobId);
  return rowToPushJob(updated);
}

pushRouter.post(
  '/posts/publish',
  wrap(async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const content = String(req.body?.content || '').trim();
    const shareUrl = String(req.body?.shareUrl || '').trim();
    const passcode = String(req.body?.passcode || '').trim();
    const driveType = (req.body?.driveType || 'quark') as DriveType;
    const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';
    const sourceType = String(req.body?.sourceType || 'manual');
    const sourceId = String(req.body?.sourceId || '');
    const startPaused = Boolean(req.body?.startPaused);
    const targetsInput: Array<{ accountId: string; targetBoard?: string }> = Array.isArray(req.body?.targets)
      ? req.body.targets
      : Array.isArray(req.body?.accountIds)
      ? req.body.accountIds.map((id: string) => ({ accountId: id }))
      : [];

    if (!title) throw new FriendlyError('请填写帖子标题', 400);
    if (!content) throw new FriendlyError('请填写帖子正文或一键套用常用文案片段', 400);
    if (targetsInput.length === 0) throw new FriendlyError('请至少选择一个目标发布平台账号', 400);

    const targets: PushJobTargetItem[] = [];
    for (const t of targetsInput) {
      const acc = getPushAccountRow(String(t.accountId));
      if (!acc) continue;
      targets.push({
        accountId: acc.id,
        accountName: acc.name,
        platform: acc.platform,
        targetBoard: String(t.targetBoard || acc.target_channel || '默认板块'),
        status: 'pending',
        checkStatus: 'unchecked',
      });
    }
    if (targets.length === 0) throw new FriendlyError('所选平台账号均不存在，请刷新后重试', 400);

    const jobId = genId('pjob');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO push_jobs (
        id, title, content, share_url, passcode, drive_type, mode, status,
        total_targets, completed_targets, success_count, failed_count,
        targets_json, source_type, source_id, created_at, updated_at, finished_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, NULL)
    `).run(
      jobId,
      title,
      content,
      shareUrl,
      passcode,
      driveType,
      mode,
      startPaused ? 'paused' : 'running',
      targets.length,
      JSON.stringify(targets),
      sourceType,
      sourceId,
      now,
      now
    );

    // If startPaused is requested (e.g. step control demo/E2E), process 1 item then pause; otherwise run all targets
    let finalJob: PushJob;
    if (startPaused) {
      // Execute first target then hold remaining in paused state so user/test can pause/resume/cancel
      db.prepare("UPDATE push_jobs SET status = 'running' WHERE id = ?").run(jobId);
      await executeJobPendingTargets(jobId, 1);
      if (targets.length > 1) {
        db.prepare("UPDATE push_jobs SET status = 'paused', updated_at = ? WHERE id = ?").run(new Date().toISOString(), jobId);
      }
      finalJob = rowToPushJob(db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(jobId));
    } else {
      finalJob = await executeJobPendingTargets(jobId, 999);
    }

    // Update resource distributed_count if linked to a push resource
    if (sourceType === 'resource' && sourceId) {
      db.prepare(
        "UPDATE push_resources SET distributed_count = distributed_count + 1, status = 'distributed', updated_at = ? WHERE id = ?"
      ).run(now, sourceId);
    }

    const summary = `多平台分发（${mode === 'dry_run' ? '演练试跑' : '真实发送'}）：${title}，共 ${finalJob.totalTargets} 个目标，成功 ${finalJob.successCount}、失败 ${finalJob.failedCount}`;
    saveTaskRecord({
      type: 'push',
      title: `一键多平台发帖：${title}`,
      status: finalJob.failedCount === 0 ? 'success' : finalJob.successCount > 0 ? 'partial' : 'failed',
      summary,
      steps: finalJob.targets.map((t) => ({
        title: `${t.accountName} (${t.targetBoard})`,
        status: t.status === 'success' ? 'done' : t.status === 'failed' ? 'failed' : 'pending',
        detail: t.postUrl || t.errorMessage || '等待发送',
        timestamp: t.finishedAt || now,
      })),
      stats: { total: finalJob.totalTargets, success: finalJob.successCount, failed: finalJob.failedCount, mode },
    });
    writeSystemLog(finalJob.failedCount === 0 ? 'success' : 'warn', 'push', summary);

    res.status(201).json({ job: finalJob, message: summary });
  })
);

pushRouter.post('/posts/jobs/:id/pause', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该发帖作业' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE push_jobs SET status = 'paused', updated_at = ? WHERE id = ?").run(now, id);
  const job = rowToPushJob(db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(id));
  res.json({ job, message: '作业已暂停，剩余目标待恢复后继续投递' });
});

pushRouter.post(
  '/posts/jobs/:id/resume',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(id) as any;
    if (!row) throw new FriendlyError('找不到该发帖作业', 404);
    db.prepare("UPDATE push_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      id
    );
    const job = await executeJobPendingTargets(id, 999);
    res.json({ job, message: `作业已恢复并完成剩余投递（成功 ${job.successCount}/${job.totalTargets}）` });
  })
);

pushRouter.post('/posts/jobs/:id/cancel', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该发帖作业' });
    return;
  }
  const job = rowToPushJob(row);
  const now = new Date().toISOString();
  for (const t of job.targets) {
    if (t.status === 'pending' || t.status === 'running') {
      t.status = 'cancelled';
      t.errorMessage = '已被用户手动取消';
      t.finishedAt = now;
    }
  }
  db.prepare(
    "UPDATE push_jobs SET status = 'cancelled', targets_json = ?, updated_at = ?, finished_at = ? WHERE id = ?"
  ).run(JSON.stringify(job.targets), now, now, id);
  const updated = rowToPushJob(db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(id));
  res.json({ job: updated, message: '已取消该发帖作业的剩余投递目标' });
});

pushRouter.post(
  '/posts/check-post',
  wrap(async (req, res) => {
    const recordId = String(req.body?.recordId || '').trim();
    const jobId = String(req.body?.jobId || '').trim();
    const postUrl = String(req.body?.postUrl || '').trim();
    const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';

    const now = new Date().toISOString();

    if (recordId) {
      const rec = db.prepare('SELECT * FROM push_records WHERE id = ?').get(recordId) as any;
      if (!rec) throw new FriendlyError('找不到对应的发帖记录', 404);
      const checked = await checkPublishedPostUrl(rec.post_url, rec.mode === 'real' ? 'real' : 'dry_run');
      const checkStatus = checked.alive ? 'alive' : 'dead';
      db.prepare(
        'UPDATE push_records SET check_status = ?, check_message = ?, last_checked_at = ? WHERE id = ?'
      ).run(checkStatus, checked.message, now, recordId);

      // Sync check status back into job targets if linked
      if (rec.job_id) {
        const jRow = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(rec.job_id) as any;
        if (jRow) {
          const job = rowToPushJob(jRow);
          let mutated = false;
          for (const t of job.targets) {
            if (t.recordId === recordId || (t.postUrl && t.postUrl === rec.post_url)) {
              t.checkStatus = checkStatus;
              t.checkMessage = checked.message;
              mutated = true;
            }
          }
          if (mutated) {
            db.prepare('UPDATE push_jobs SET targets_json = ?, updated_at = ? WHERE id = ?').run(
              JSON.stringify(job.targets),
              now,
              rec.job_id
            );
          }
        }
      }
      res.json({
        ok: checked.alive,
        checkStatus,
        statusCode: checked.statusCode,
        message: checked.message,
        record: rowToPushRecord(db.prepare('SELECT * FROM push_records WHERE id = ?').get(recordId)),
      });
      return;
    }

    if (jobId) {
      const jRow = db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(jobId) as any;
      if (!jRow) throw new FriendlyError('找不到该发帖作业', 404);
      const job = rowToPushJob(jRow);
      let aliveCount = 0;
      let deadCount = 0;
      for (const t of job.targets) {
        if (!t.postUrl) continue;
        const checked = await checkPublishedPostUrl(t.postUrl, job.mode);
        t.checkStatus = checked.alive ? 'alive' : 'dead';
        t.checkMessage = checked.message;
        if (checked.alive) aliveCount++;
        else deadCount++;
        if (t.recordId) {
          db.prepare(
            'UPDATE push_records SET check_status = ?, check_message = ?, last_checked_at = ? WHERE id = ?'
          ).run(t.checkStatus, checked.message, now, t.recordId);
        }
      }
      db.prepare('UPDATE push_jobs SET targets_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(job.targets),
        now,
        jobId
      );
      res.json({
        ok: deadCount === 0,
        aliveCount,
        deadCount,
        job: rowToPushJob(db.prepare('SELECT * FROM push_jobs WHERE id = ?').get(jobId)),
        message: `帖子链接测活完成：${aliveCount} 条正常可访问${deadCount > 0 ? `，${deadCount} 条异常` : ''}`,
      });
      return;
    }

    if (!postUrl) throw new FriendlyError('请传入 recordId、jobId 或 postUrl', 400);
    const checked = await checkPublishedPostUrl(postUrl, mode);
    res.json({
      ok: checked.alive,
      checkStatus: checked.alive ? 'alive' : 'dead',
      statusCode: checked.statusCode,
      message: checked.message,
    });
  })
);

// ── 3. Auto Posting Tasks, Round-Robin Pool & Account Presets ────────────────
pushRouter.get('/tasks', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_auto_tasks ORDER BY created_at DESC').all() as Array<any>;
  res.json({ tasks: rows.map(rowToPushAutoTask) });
});

pushRouter.post('/tasks', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const category = String(req.body?.category || '4K电影').trim();
  const scheduleCron = String(req.body?.scheduleCron || '0 */2 * * *').trim();
  const scheduleLabel = String(req.body?.scheduleLabel || '每 2 小时按分类轮发 1 条').trim();
  const roundMode = ['round_robin', 'random', 'sequential'].includes(req.body?.roundMode)
    ? req.body.roundMode
    : 'round_robin';
  const accountIds: string[] = Array.isArray(req.body?.accountIds) ? req.body.accountIds : [];
  const templateSnippetId = String(req.body?.templateSnippetId || 'psnip_1');
  const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';
  const intervalSeconds = Math.max(3, Number(req.body?.intervalSeconds || 12));

  if (!name) {
    res.status(400).json({ error: '请填写自动发帖任务名称' });
    return;
  }
  if (accountIds.length === 0) {
    res.status(400).json({ error: '请至少选择一个执行发帖的平台账号' });
    return;
  }

  const id = genId('ptask');
  const now = new Date().toISOString();
  const nextRun = new Date(Date.now() + 3600_000).toISOString();

  db.prepare(`
    INSERT INTO push_auto_tasks (
      id, name, category, status, schedule_cron, schedule_label, round_mode, current_round,
      account_ids_json, template_snippet_id, mode, interval_seconds, total_posted,
      last_run_at, next_run_at, created_at, updated_at
    ) VALUES (?, ?, ?, 'active', ?, ?, ?, 1, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
  `).run(
    id,
    name,
    category,
    scheduleCron,
    scheduleLabel,
    roundMode,
    JSON.stringify(accountIds),
    templateSnippetId,
    mode,
    intervalSeconds,
    nextRun,
    now,
    now
  );

  // Auto-populate matching category resources into pool if requested
  if (req.body?.autoPopulateCategory) {
    const matchedRes =
      category === '全部'
        ? (db.prepare('SELECT * FROM push_resources ORDER BY created_at DESC LIMIT 10').all() as Array<any>)
        : (db.prepare('SELECT * FROM push_resources WHERE category = ? ORDER BY created_at DESC LIMIT 10').all(category) as Array<any>);
    const insPool = db.prepare(`
      INSERT INTO push_task_pool_items (
        id, task_id, resource_id, title, share_url, passcode, drive_type, category,
        status, round_no, post_url, error_message, posted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '', '', NULL, ?)
    `);
    for (const r of matchedRes) {
      insPool.run(genId('ppool'), id, r.id, r.custom_title || r.title, r.share_url, r.passcode, r.drive_type, r.category, now);
    }
  }

  const created = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(id);
  res.status(201).json({ task: rowToPushAutoTask(created), message: `自动发帖任务「${name}」创建成功！` });
});

pushRouter.patch('/tasks/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该自动发帖任务' });
    return;
  }
  const now = new Date().toISOString();
  const name = req.body?.name ? String(req.body.name).trim() : existing.name;
  const category = req.body?.category ? String(req.body.category).trim() : existing.category;
  const status = req.body?.status === 'paused' ? 'paused' : req.body?.status === 'active' ? 'active' : existing.status;
  const scheduleLabel = req.body?.scheduleLabel ? String(req.body.scheduleLabel).trim() : existing.schedule_label;
  const roundMode = ['round_robin', 'random', 'sequential'].includes(req.body?.roundMode)
    ? req.body.roundMode
    : existing.round_mode;
  const accountIdsJson = Array.isArray(req.body?.accountIds)
    ? JSON.stringify(req.body.accountIds)
    : existing.account_ids_json;
  const mode = req.body?.mode === 'real' ? 'real' : req.body?.mode === 'dry_run' ? 'dry_run' : existing.mode;
  const intervalSeconds = req.body?.intervalSeconds
    ? Math.max(3, Number(req.body.intervalSeconds))
    : existing.interval_seconds;

  db.prepare(`
    UPDATE push_auto_tasks
    SET name = ?, category = ?, status = ?, schedule_label = ?, round_mode = ?,
        account_ids_json = ?, mode = ?, interval_seconds = ?, updated_at = ?
    WHERE id = ?
  `).run(name, category, status, scheduleLabel, roundMode, accountIdsJson, mode, intervalSeconds, now, id);

  const updated = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(id);
  res.json({ task: rowToPushAutoTask(updated), message: '自动发帖任务已更新' });
});

pushRouter.post('/tasks/:id/pause', (req, res) => {
  const id = String(req.params.id);
  db.prepare("UPDATE push_auto_tasks SET status = 'paused', updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    id
  );
  const updated = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(id);
  if (!updated) {
    res.status(404).json({ error: '找不到该自动发帖任务' });
    return;
  }
  res.json({ task: rowToPushAutoTask(updated), message: '自动发帖任务已暂停' });
});

pushRouter.post('/tasks/:id/resume', (req, res) => {
  const id = String(req.params.id);
  db.prepare("UPDATE push_auto_tasks SET status = 'active', updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    id
  );
  const updated = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(id);
  if (!updated) {
    res.status(404).json({ error: '找不到该自动发帖任务' });
    return;
  }
  res.json({ task: rowToPushAutoTask(updated), message: '自动发帖任务已恢复运行' });
});

pushRouter.delete('/tasks/:id', (req, res) => {
  db.prepare('DELETE FROM push_auto_tasks WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

pushRouter.post('/tasks/batch-delete', (req, res) => {
  const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
  let deletedCount = 0;
  const del = db.prepare('DELETE FROM push_auto_tasks WHERE id = ?');
  for (const id of ids) {
    const info = del.run(String(id));
    deletedCount += Number(info.changes || 0);
  }
  res.json({ ok: true, deletedCount, message: `已批量删除 ${deletedCount} 个自动发帖任务` });
});

// Task resource pool endpoints
pushRouter.get('/tasks/:id/pool', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM push_task_pool_items WHERE task_id = ? ORDER BY created_at DESC')
    .all(String(req.params.id)) as Array<any>;
  res.json({ items: rows.map(rowToTaskPoolItem) });
});

pushRouter.post('/tasks/:id/pool', (req, res) => {
  const taskId = String(req.params.id);
  const task = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(taskId) as any;
  if (!task) {
    res.status(404).json({ error: '找不到该自动发帖任务' });
    return;
  }

  const itemsInput: Array<any> = Array.isArray(req.body?.items)
    ? req.body.items
    : req.body?.resourceIds && Array.isArray(req.body.resourceIds)
    ? req.body.resourceIds
        .map((rid: string) => db.prepare('SELECT * FROM push_resources WHERE id = ?').get(rid))
        .filter(Boolean)
        .map((r: any) => ({
          resourceId: r.id,
          title: r.custom_title || r.title,
          shareUrl: r.share_url,
          passcode: r.passcode,
          driveType: r.drive_type,
          category: r.category,
        }))
    : req.body?.title
    ? [req.body]
    : [];

  if (itemsInput.length === 0) {
    res.status(400).json({ error: '请选择要加入任务资源池的资源或填写标题和链接' });
    return;
  }

  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO push_task_pool_items (
      id, task_id, resource_id, title, share_url, passcode, drive_type, category,
      status, round_no, post_url, error_message, posted_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '', '', NULL, ?)
  `);
  const createdIds: string[] = [];
  for (const item of itemsInput) {
    const pid = genId('ppool');
    ins.run(
      pid,
      taskId,
      String(item.resourceId || ''),
      String(item.title || '待分发资源'),
      String(item.shareUrl || ''),
      String(item.passcode || ''),
      String(item.driveType || 'quark'),
      String(item.category || task.category || '综合精选'),
      now
    );
    createdIds.push(pid);
  }

  const allPool = db
    .prepare('SELECT * FROM push_task_pool_items WHERE task_id = ? ORDER BY created_at DESC')
    .all(taskId) as Array<any>;
  res.status(201).json({
    addedCount: createdIds.length,
    items: allPool.map(rowToTaskPoolItem),
    message: `已向任务资源池加入 ${createdIds.length} 条资源`,
  });
});

pushRouter.post('/tasks/:id/pool/:itemId/cancel', (req, res) => {
  const { id, itemId } = req.params;
  db.prepare("UPDATE push_task_pool_items SET status = 'cancelled' WHERE id = ? AND task_id = ?").run(itemId, id);
  const updated = db.prepare('SELECT * FROM push_task_pool_items WHERE id = ?').get(itemId);
  if (!updated) {
    res.status(404).json({ error: '找不到该资源池条目' });
    return;
  }
  res.json({ item: rowToTaskPoolItem(updated), message: '已取消该条资源的待发排期' });
});

pushRouter.post(
  '/tasks/:id/pool/:itemId/republish',
  wrap(async (req, res) => {
    const taskId = String(req.params.id);
    const itemId = String(req.params.itemId);
    const taskRow = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(taskId) as any;
    const poolRow = db
      .prepare('SELECT * FROM push_task_pool_items WHERE id = ? AND task_id = ?')
      .get(itemId, taskId) as any;
    if (!taskRow || !poolRow) throw new FriendlyError('找不到对应的任务或资源池条目', 404);

    const task = rowToPushAutoTask(taskRow);
    const snippetRow = db.prepare('SELECT * FROM push_snippets WHERE id = ?').get(task.templateSnippetId) as any;
    const tpl =
      snippetRow?.content ||
      '🔥【纯净无广告】{title}\n👉 网盘链接：{url}\n🔑 提取码：{passcode}';
    const content = renderSnippetTemplate(tpl, {
      title: poolRow.title,
      url: poolRow.share_url,
      passcode: poolRow.passcode,
    });

    const now = new Date().toISOString();
    let firstUrl = '';
    let successCnt = 0;
    let lastErr = '';
    for (const accId of task.accountIds) {
      const acc = getPushAccountRow(accId);
      if (!acc) continue;
      const pub = await publishToPlatform({
        account: acc,
        title: poolRow.title,
        content,
        mode: task.mode,
      });
      db.prepare(`
        INSERT INTO push_records (
          id, job_id, task_id, account_id, account_name, platform, target_board,
          title, content_preview, share_url, passcode, post_url, mode, status,
          error_message, check_status, check_message, last_checked_at, created_at
        ) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', NULL, ?)
      `).run(
        genId('prec'),
        taskId,
        acc.id,
        acc.name,
        acc.platform,
        pub.targetBoard,
        poolRow.title,
        content.slice(0, 140),
        poolRow.share_url,
        poolRow.passcode,
        pub.postUrl,
        task.mode,
        pub.ok ? 'success' : 'failed',
        pub.ok ? '' : pub.message,
        now
      );
      if (pub.ok) {
        successCnt++;
        if (!firstUrl) firstUrl = pub.postUrl;
      } else {
        lastErr = pub.message;
      }
    }

    db.prepare(
      'UPDATE push_task_pool_items SET status = ?, post_url = ?, error_message = ?, posted_at = ?, round_no = ? WHERE id = ?'
    ).run(
      successCnt > 0 ? 'posted' : 'failed',
      firstUrl,
      successCnt > 0 ? '' : lastErr,
      now,
      task.currentRound,
      itemId
    );
    db.prepare('UPDATE push_auto_tasks SET total_posted = total_posted + ?, last_run_at = ?, updated_at = ? WHERE id = ?').run(
      successCnt,
      now,
      now,
      taskId
    );

    const updatedItem = rowToTaskPoolItem(db.prepare('SELECT * FROM push_task_pool_items WHERE id = ?').get(itemId));
    res.json({
      item: updatedItem,
      successCount: successCnt,
      message: `已重新发布「${poolRow.title}」至 ${successCnt} 个平台账号`,
    });
  })
);

pushRouter.delete('/tasks/:id/pool/:itemId', (req, res) => {
  db.prepare('DELETE FROM push_task_pool_items WHERE id = ? AND task_id = ?').run(req.params.itemId, req.params.id);
  res.json({ ok: true });
});

// Run one category round-robin dispatch for an auto task
pushRouter.post(
  '/tasks/:id/run-round',
  wrap(async (req, res) => {
    const taskId = String(req.params.id);
    const taskRow = db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(taskId) as any;
    if (!taskRow) throw new FriendlyError('找不到该自动发帖任务', 404);
    const task = rowToPushAutoTask(taskRow);

    const pendingItems = db
      .prepare("SELECT * FROM push_task_pool_items WHERE task_id = ? AND status = 'pending' ORDER BY created_at ASC")
      .all(taskId) as Array<any>;

    if (pendingItems.length === 0) {
      throw new FriendlyError('该任务的待发资源池已空，请先点「资源池」添加新资源再执行轮次排发', 400);
    }

    const chosen =
      task.roundMode === 'random'
        ? pendingItems[Math.floor(Math.random() * pendingItems.length)]
        : pendingItems[0];

    const snippetRow = db.prepare('SELECT * FROM push_snippets WHERE id = ?').get(task.templateSnippetId) as any;
    const tpl =
      snippetRow?.content || '🔥【纯净无广告】{title}\n👉 链接：{url}\n🔑 提取码：{passcode}';
    const content = renderSnippetTemplate(tpl, {
      title: chosen.title,
      url: chosen.share_url,
      passcode: chosen.passcode,
    });

    const now = new Date().toISOString();
    let successCount = 0;
    let failedCount = 0;
    let firstPostUrl = '';
    let lastError = '';

    for (const accId of task.accountIds) {
      const acc = getPushAccountRow(accId);
      if (!acc) continue;
      const pub = await publishToPlatform({
        account: acc,
        title: chosen.title,
        content,
        mode: task.mode,
      });
      db.prepare(`
        INSERT INTO push_records (
          id, job_id, task_id, account_id, account_name, platform, target_board,
          title, content_preview, share_url, passcode, post_url, mode, status,
          error_message, check_status, check_message, last_checked_at, created_at
        ) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', NULL, ?)
      `).run(
        genId('prec'),
        taskId,
        acc.id,
        acc.name,
        acc.platform,
        pub.targetBoard,
        chosen.title,
        content.slice(0, 140),
        chosen.share_url,
        chosen.passcode,
        pub.postUrl,
        task.mode,
        pub.ok ? 'success' : 'failed',
        pub.ok ? '' : pub.message,
        now
      );
      if (pub.ok) {
        successCount++;
        if (!firstPostUrl) firstPostUrl = pub.postUrl;
      } else {
        failedCount++;
        lastError = pub.message;
      }
    }

    const roundNo = task.currentRound;
    db.prepare(
      'UPDATE push_task_pool_items SET status = ?, round_no = ?, post_url = ?, error_message = ?, posted_at = ? WHERE id = ?'
    ).run(
      successCount > 0 ? 'posted' : 'failed',
      roundNo,
      firstPostUrl,
      successCount > 0 ? '' : lastError,
      now,
      chosen.id
    );

    db.prepare(
      'UPDATE push_auto_tasks SET current_round = current_round + 1, total_posted = total_posted + ?, last_run_at = ?, updated_at = ? WHERE id = ?'
    ).run(successCount, now, now, taskId);

    const updatedTask = rowToPushAutoTask(db.prepare('SELECT * FROM push_auto_tasks WHERE id = ?').get(taskId));
    res.json({
      task: updatedTask,
      dispatchedItem: rowToTaskPoolItem(db.prepare('SELECT * FROM push_task_pool_items WHERE id = ?').get(chosen.id)),
      successCount,
      failedCount,
      message: `第 ${roundNo} 轮排发完成！「${chosen.title}」已发往 ${successCount} 个平台账号`,
    });
  })
);

// Account Quick Presets
pushRouter.get('/account-presets', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_account_presets ORDER BY created_at DESC').all() as Array<any>;
  const presets: PushAccountPreset[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || '',
    accountIds: JSON.parse(r.account_ids_json || '[]'),
    createdAt: r.created_at,
  }));
  res.json({ presets });
});

pushRouter.post('/account-presets', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const accountIds: string[] = Array.isArray(req.body?.accountIds) ? req.body.accountIds : [];
  if (!name || accountIds.length === 0) {
    res.status(400).json({ error: '请填写预设名称并至少勾选 1 个平台账号' });
    return;
  }
  const id = genId('ppreset');
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO push_account_presets (id, name, description, account_ids_json, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, name, description, JSON.stringify(accountIds), now);
  res.status(201).json({
    preset: { id, name, description, accountIds, createdAt: now },
    message: `已保存账号快捷预设「${name}」（含 ${accountIds.length} 个账号）`,
  });
});

pushRouter.delete('/account-presets/:id', (req, res) => {
  db.prepare('DELETE FROM push_account_presets WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── 4. Post Records (/api/push/records) ──────────────────────────────────────
pushRouter.get('/records', (req, res) => {
  const platform = String(req.query.platform || 'all').trim();
  const accountId = String(req.query.accountId || 'all').trim();
  const status = String(req.query.status || 'all').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const rows = db.prepare('SELECT * FROM push_records ORDER BY created_at DESC LIMIT 300').all() as Array<any>;
  let records = rows.map(rowToPushRecord);

  if (platform !== 'all') records = records.filter((r) => r.platform === platform);
  if (accountId !== 'all') records = records.filter((r) => r.accountId === accountId);
  if (status !== 'all') records = records.filter((r) => r.status === status);
  if (q) {
    records = records.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.accountName.toLowerCase().includes(q) ||
        r.targetBoard.toLowerCase().includes(q) ||
        r.errorMessage.toLowerCase().includes(q)
    );
  }

  res.json({
    records,
    summary: {
      total: records.length,
      success: records.filter((r) => r.status === 'success').length,
      failed: records.filter((r) => r.status === 'failed').length,
      pending: records.filter((r) => r.status === 'pending').length,
    },
  });
});

pushRouter.post(
  '/records/:id/republish',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const oldRow = db.prepare('SELECT * FROM push_records WHERE id = ?').get(id) as any;
    if (!oldRow) throw new FriendlyError('找不到该发帖记录', 404);

    const acc = getPushAccountRow(oldRow.account_id);
    if (!acc) throw new FriendlyError('原发布账号已删除，无法直接重发', 400);

    const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';
    const pub = await publishToPlatform({
      account: acc,
      title: oldRow.title,
      content: `${oldRow.content_preview || oldRow.title}\n🔗 ${oldRow.share_url}${oldRow.passcode ? ` 提取码：${oldRow.passcode}` : ''}`,
      targetBoard: oldRow.target_board,
      mode,
    });

    const now = new Date().toISOString();
    const newId = genId('prec');
    db.prepare(`
      INSERT INTO push_records (
        id, job_id, task_id, account_id, account_name, platform, target_board,
        title, content_preview, share_url, passcode, post_url, mode, status,
        error_message, check_status, check_message, last_checked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', NULL, ?)
    `).run(
      newId,
      oldRow.job_id || '',
      oldRow.task_id || '',
      acc.id,
      acc.name,
      acc.platform,
      pub.targetBoard,
      oldRow.title,
      oldRow.content_preview,
      oldRow.share_url,
      oldRow.passcode,
      pub.postUrl,
      mode,
      pub.ok ? 'success' : 'failed',
      pub.ok ? '' : pub.message,
      now
    );

    const newRec = rowToPushRecord(db.prepare('SELECT * FROM push_records WHERE id = ?').get(newId));
    res.status(201).json({
      record: newRec,
      message: pub.ok ? `重新发布成功！返回链接：${pub.postUrl}` : `重新发布失败：${pub.message}`,
    });
  })
);

pushRouter.delete('/records/:id', (req, res) => {
  db.prepare('DELETE FROM push_records WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── 5. Distribution Resource Center (/api/push/resources & /categories) ──────
pushRouter.get('/categories', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM push_resource_categories ORDER BY sort_order ASC, created_at ASC')
    .all() as Array<any>;
  const categories: PushResourceCategory[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color,
    sortOrder: Number(r.sort_order || 0),
    createdAt: r.created_at,
  }));
  res.json({ categories });
});

pushRouter.post('/categories', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const color = String(req.body?.color || '#2563EB').trim();
  if (!name) {
    res.status(400).json({ error: '请输入分类名称' });
    return;
  }
  const id = genId('pcat');
  const now = new Date().toISOString();
  try {
    db.prepare(
      'INSERT INTO push_resource_categories (id, name, color, sort_order, created_at) VALUES (?, ?, ?, 99, ?)'
    ).run(id, name, color, now);
  } catch {
    res.status(400).json({ error: `分类「${name}」已经存在啦` });
    return;
  }
  res.status(201).json({
    category: { id, name, color, sortOrder: 99, createdAt: now },
    message: `已添加本地自定义分类「${name}」`,
  });
});

pushRouter.delete('/categories/:id', (req, res) => {
  db.prepare('DELETE FROM push_resource_categories WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

pushRouter.get('/resources', (req, res) => {
  const category = String(req.query.category || '全部').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const rows = db.prepare('SELECT * FROM push_resources ORDER BY created_at DESC').all() as Array<any>;
  let resources = rows.map(rowToPushResource);
  if (category && category !== '全部') {
    resources = resources.filter((r) => r.category === category);
  }
  if (q) {
    resources = resources.filter(
      (r) =>
        r.customTitle.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
    );
  }
  res.json({ resources, total: resources.length });
});

pushRouter.post('/resources', (req, res) => {
  const title = String(req.body?.title || '').trim();
  const shareUrl = String(req.body?.shareUrl || '').trim();
  if (!title || !shareUrl) {
    res.status(400).json({ error: '请填写资源标题和网盘分享链接' });
    return;
  }
  const id = genId('pres');
  const now = new Date().toISOString();
  const customTitle = String(req.body?.customTitle || title).trim();
  const category = String(req.body?.category || '4K电影').trim();
  const driveType = (req.body?.driveType || 'quark') as DriveType;
  const passcode = String(req.body?.passcode || '').trim();
  const description = String(req.body?.description || '').trim();
  const tags: string[] = Array.isArray(req.body?.tags) ? req.body.tags : [category];
  const coverUrl = String(req.body?.coverUrl || COVER_PALETTE_CANDIDATES[Math.floor(Math.random() * COVER_PALETTE_CANDIDATES.length)]);

  db.prepare(`
    INSERT INTO push_resources (
      id, source_share_id, source_type, title, custom_title, category, drive_type,
      share_url, passcode, cover_url, cover_index, cover_candidates_json, tags_json,
      description, status, parent_resource_id, distributed_count, created_at, updated_at
    ) VALUES (?, '', 'manual', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'ready', '', 0, ?, ?)
  `).run(
    id,
    title,
    customTitle,
    category,
    driveType,
    shareUrl,
    passcode,
    coverUrl,
    JSON.stringify(COVER_PALETTE_CANDIDATES),
    JSON.stringify(tags),
    description,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id);
  res.status(201).json({ resource: rowToPushResource(created), message: `已添加分发资源「${customTitle}」` });
});

pushRouter.patch('/resources/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该分发资源' });
    return;
  }
  const now = new Date().toISOString();
  const customTitle = req.body?.customTitle !== undefined ? String(req.body.customTitle).trim() : existing.custom_title;
  const category = req.body?.category !== undefined ? String(req.body.category).trim() : existing.category;
  const description = req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
  const status = req.body?.status !== undefined ? String(req.body.status) : existing.status;

  db.prepare(
    'UPDATE push_resources SET custom_title = ?, category = ?, description = ?, status = ?, updated_at = ? WHERE id = ?'
  ).run(customTitle || existing.title, category, description, status, now, id);

  const updated = db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id);
  res.json({ resource: rowToPushResource(updated), message: '资源信息已更新' });
});

pushRouter.delete('/resources/:id', (req, res) => {
  db.prepare('DELETE FROM push_resources WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// Native 1-click sync from Panlema Studio local shares table!
pushRouter.post('/resources/sync-local', (_req, res) => {
  const shares = db
    .prepare("SELECT * FROM shares WHERE status != 'expired' ORDER BY created_at DESC")
    .all() as Array<any>;
  const existingUrls = new Set(
    (db.prepare('SELECT share_url FROM push_resources').all() as Array<{ share_url: string }>).map((r) => r.share_url)
  );
  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO push_resources (
      id, source_share_id, source_type, title, custom_title, category, drive_type,
      share_url, passcode, cover_url, cover_index, cover_candidates_json, tags_json,
      description, status, parent_resource_id, distributed_count, created_at, updated_at
    ) VALUES (?, ?, 'local_share', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', '', 0, ?, ?)
  `);

  let syncedCount = 0;
  for (let i = 0; i < shares.length; i++) {
    const sh = shares[i];
    if (existingUrls.has(sh.share_url)) continue;
    const title = String(sh.title || '网盘分享资源');
    const category = /电影|4K|蓝光|沙丘|星际/i.test(title)
      ? '4K电影'
      : /考研|英语|高数|资料/i.test(title)
      ? '考研资料'
      : /AI|提示词|ComfyUI|工具/i.test(title)
      ? 'AI工具'
      : /设计|字体|模板|PSD/i.test(title)
      ? '设计素材'
      : '4K电影';
    const coverIdx = i % COVER_PALETTE_CANDIDATES.length;
    ins.run(
      genId('pres'),
      sh.id,
      title,
      title,
      category,
      sh.drive_type || 'quark',
      sh.share_url,
      sh.passcode || '',
      COVER_PALETTE_CANDIDATES[coverIdx],
      coverIdx,
      JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify([category, '本地同步']),
      `一键同步自盘了嘛工作台本地网盘分享（${sh.target_dir_path || '/'}）`,
      now,
      now
    );
    existingUrls.add(sh.share_url);
    syncedCount++;
  }

  const all = (db.prepare('SELECT * FROM push_resources ORDER BY created_at DESC').all() as Array<any>).map(
    rowToPushResource
  );
  res.json({
    syncedCount,
    total: all.length,
    resources: all,
    message:
      syncedCount > 0
        ? `已从盘了嘛工作台本地网盘一键同步 ${syncedCount} 条有效分享进入分发资源中心！`
        : '本地网盘所有有效分享均已在分发资源中心中，无需重复导入',
  });
});

// External API Key sync (optional third-party resource station pull)
pushRouter.post(
  '/resources/sync-external',
  wrap(async (req, res) => {
    const raw = getRawPushSettings();
    const apiUrl = String(req.body?.apiUrl || raw.externalSyncApiUrl || '').trim();
    const apiKey = String(req.body?.apiKey || raw.externalSyncApiKey || '').trim();

    if (req.body?.apiUrl !== undefined || req.body?.apiKey) {
      updatePushSettings({
        ...(req.body?.apiUrl !== undefined ? { externalSyncApiUrl: apiUrl } : {}),
        ...(req.body?.apiKey ? { externalSyncApiKey: apiKey } : {}),
      });
    }

    if (!apiUrl) {
      res.json({
        ok: true,
        syncedCount: 0,
        message: '未填写外部资源站 URL（推荐直接使用「一键同步盘了嘛本地网盘分享」，无需配置外部 Key）',
      });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const r = await fetch(apiUrl, {
        headers: apiKey ? { 'X-API-Key': apiKey, Authorization: `Bearer ${apiKey}` } : {},
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!r.ok) {
        res.json({ ok: false, syncedCount: 0, message: `外部资源接口返回 HTTP ${r.status}，请核对地址与 API Key` });
        return;
      }
      const data: any = await r.json().catch(() => ({}));
      const list: any[] = Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : [];
      const now = new Date().toISOString();
      let syncedCount = 0;
      const ins = db.prepare(`
        INSERT INTO push_resources (
          id, source_share_id, source_type, title, custom_title, category, drive_type,
          share_url, passcode, cover_url, cover_index, cover_candidates_json, tags_json,
          description, status, parent_resource_id, distributed_count, created_at, updated_at
        ) VALUES (?, '', 'external_api', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '同步自外部 API 资源站', 'ready', '', 0, ?, ?)
      `);
      for (const item of list.slice(0, 20)) {
        if (!item?.title || !item?.shareUrl) continue;
        ins.run(
          genId('pres'),
          String(item.title),
          String(item.title),
          String(item.category || '4K电影'),
          String(item.driveType || 'quark'),
          String(item.shareUrl),
          String(item.passcode || ''),
          COVER_PALETTE_CANDIDATES[0],
          JSON.stringify(COVER_PALETTE_CANDIDATES),
          JSON.stringify(['外部API']),
          now,
          now
        );
        syncedCount++;
      }
      res.json({ ok: true, syncedCount, message: `外部 API 同步完成，新增 ${syncedCount} 条资源` });
    } catch {
      res.json({ ok: false, syncedCount: 0, message: '无法连接外部资源接口，请检查地址可达性或使用本地一键同步' });
    }
  })
);

// Split one resource into multiple sub-resources
pushRouter.post('/resources/:id/split', (req, res) => {
  const id = String(req.params.id);
  const parent = db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id) as any;
  if (!parent) {
    res.status(404).json({ error: '找不到要拆分的资源' });
    return;
  }

  const partsInput: Array<{ title: string; shareUrl?: string; passcode?: string }> = Array.isArray(req.body?.parts)
    ? req.body.parts
    : [];
  const count = Math.min(8, Math.max(2, Number(req.body?.count || partsInput.length || 2)));
  const now = new Date().toISOString();

  const created: PushResource[] = [];
  const ins = db.prepare(`
    INSERT INTO push_resources (
      id, source_share_id, source_type, title, custom_title, category, drive_type,
      share_url, passcode, cover_url, cover_index, cover_candidates_json, tags_json,
      description, status, parent_resource_id, distributed_count, created_at, updated_at
    ) VALUES (?, ?, 'split', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, 0, ?, ?)
  `);

  for (let i = 0; i < count; i++) {
    const customPart = partsInput[i];
    const partTitle = customPart?.title?.trim() || `${parent.custom_title || parent.title}（拆分第 ${i + 1} 辑）`;
    const partUrl = customPart?.shareUrl?.trim() || `${parent.share_url}${parent.share_url.includes('?') ? '&' : '?'}part=${i + 1}`;
    const partCode = customPart?.passcode !== undefined ? customPart.passcode : parent.passcode;
    const coverIdx = (Number(parent.cover_index || 0) + i + 1) % COVER_PALETTE_CANDIDATES.length;
    const newId = genId('pres');
    ins.run(
      newId,
      parent.source_share_id || '',
      partTitle,
      partTitle,
      parent.category,
      parent.drive_type,
      partUrl,
      partCode,
      COVER_PALETTE_CANDIDATES[coverIdx],
      coverIdx,
      parent.cover_candidates_json || JSON.stringify(COVER_PALETTE_CANDIDATES),
      JSON.stringify([parent.category, '拆分资源']),
      `拆分自「${parent.custom_title || parent.title}」`,
      parent.id,
      now,
      now
    );
    created.push(rowToPushResource(db.prepare('SELECT * FROM push_resources WHERE id = ?').get(newId)));
  }

  res.status(201).json({
    created,
    message: `已将「${parent.custom_title || parent.title}」成功拆分为 ${created.length} 条独立分发资源`,
  });
});

// Switch cover head image (switch-head)
pushRouter.post('/resources/:id/switch-head', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该资源' });
    return;
  }
  const resource = rowToPushResource(row);
  const candidates = resource.coverCandidates.length > 0 ? resource.coverCandidates : COVER_PALETTE_CANDIDATES;
  const nextIndex =
    typeof req.body?.coverIndex === 'number'
      ? Math.abs(req.body.coverIndex) % candidates.length
      : (resource.coverIndex + 1) % candidates.length;
  const nextCover = req.body?.coverUrl ? String(req.body.coverUrl).trim() : candidates[nextIndex];
  const now = new Date().toISOString();

  db.prepare('UPDATE push_resources SET cover_url = ?, cover_index = ?, updated_at = ? WHERE id = ?').run(
    nextCover,
    nextIndex,
    now,
    id
  );

  const updated = rowToPushResource(db.prepare('SELECT * FROM push_resources WHERE id = ?').get(id));
  res.json({ resource: updated, message: `已切换至第 ${nextIndex + 1} 张封面头图！` });
});

// ── 6. Verified Materials & Merge Groups (/api/push/materials & /merge-groups) ─
pushRouter.get('/materials', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_materials ORDER BY created_at DESC').all() as Array<any>;
  res.json({ materials: rows.map(rowToPushMaterial) });
});

pushRouter.post('/materials/sync-verified', (_req, res) => {
  const validShares = db
    .prepare("SELECT * FROM shares WHERE status IN ('valid', 'need_code') ORDER BY created_at DESC")
    .all() as Array<any>;
  const existingUrls = new Set(
    (db.prepare('SELECT share_url FROM push_materials').all() as Array<{ share_url: string }>).map((r) => r.share_url)
  );
  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO push_materials (
      id, share_id, title, category, drive_type, share_url, passcode,
      verified_status, views_count, saves_count, used_count, merge_group_id, verified_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)
  `);

  let added = 0;
  for (const sh of validShares) {
    if (existingUrls.has(sh.share_url)) continue;
    const title = String(sh.title || '已验证分享素材');
    const category = /电影|4K|蓝光/i.test(title)
      ? '4K电影'
      : /考研|学习|课程/i.test(title)
      ? '考研资料'
      : /AI|工具/i.test(title)
      ? 'AI工具'
      : '综合精选';
    ins.run(
      genId('pmat'),
      sh.id,
      title,
      category,
      sh.drive_type || 'quark',
      sh.share_url,
      sh.passcode || '',
      sh.status === 'need_code' ? 'need_code' : 'valid',
      Number(sh.views_count || 0),
      Number(sh.saves_count || 0),
      now,
      now
    );
    existingUrls.add(sh.share_url);
    added++;
  }

  const all = (db.prepare('SELECT * FROM push_materials ORDER BY created_at DESC').all() as Array<any>).map(
    rowToPushMaterial
  );
  res.json({
    addedCount: added,
    materials: all,
    message: added > 0 ? `已从本地测活管家同步 ${added} 条已验证素材！` : '所有已测活通过的分享均已同步至素材库',
  });
});

pushRouter.get('/merge-groups', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_merge_groups ORDER BY created_at DESC').all() as Array<any>;
  res.json({ groups: rows.map(rowToMergeGroup) });
});

pushRouter.post('/merge-groups', (req, res) => {
  const materialIds: string[] = Array.isArray(req.body?.materialIds) ? req.body.materialIds : [];
  if (materialIds.length < 2) {
    res.status(400).json({ error: '请至少勾选 2 条已验证素材进行合集归并' });
    return;
  }

  const materials: PushMaterial[] = [];
  for (const mid of materialIds) {
    const row = db.prepare('SELECT * FROM push_materials WHERE id = ?').get(String(mid));
    if (row) materials.push(rowToPushMaterial(row));
  }
  if (materials.length < 2) {
    res.status(400).json({ error: '所选有效素材不足 2 条' });
    return;
  }

  const settings = getPublicPushSettings();
  const category = String(req.body?.category || materials[0].category || '合集专题').trim();
  const titleTemplate = String(req.body?.titleTemplate || settings.mergeTitleTemplate).trim();
  const mergedTitle =
    String(req.body?.mergedTitle || '').trim() ||
    titleTemplate
      .replace(/\{category\}/g, category)
      .replace(/\{firstTitle\}/g, materials[0].title)
      .replace(/\{count\}/g, String(materials.length));
  const name = String(req.body?.name || mergedTitle).trim();

  const lines = materials.map(
    (m, i) =>
      `${i + 1}. ${m.title}\n🔗 链接：${m.shareUrl}${m.passcode ? `  提取码：${m.passcode}` : ''}`
  );
  const mergedContent =
    String(req.body?.mergedContent || '').trim() ||
    `🔥 以下 ${materials.length} 条资源全部已测活绿灯有效，无任何广告二维码：\n\n${lines.join('\n\n')}\n\n💡 建议先转存到自己网盘再观看，防和谐防失效～`;

  const id = genId('pmg');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO push_merge_groups (
      id, name, title_template, merged_title, merged_content, category,
      material_ids_json, material_count, pushed_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    name,
    titleTemplate,
    mergedTitle,
    mergedContent,
    category,
    JSON.stringify(materials.map((m) => m.id)),
    materials.length,
    now,
    now
  );

  const updMat = db.prepare('UPDATE push_materials SET merge_group_id = ? WHERE id = ?');
  for (const m of materials) updMat.run(id, m.id);

  const group = rowToMergeGroup(db.prepare('SELECT * FROM push_merge_groups WHERE id = ?').get(id));
  res.status(201).json({
    group,
    message: `已将 ${materials.length} 条素材一键归并为高转化合集帖「${group.mergedTitle}」`,
  });
});

pushRouter.delete('/merge-groups/:id', (req, res) => {
  const id = String(req.params.id);
  db.prepare("UPDATE push_materials SET merge_group_id = '' WHERE merge_group_id = ?").run(id);
  db.prepare('DELETE FROM push_merge_groups WHERE id = ?').run(id);
  res.json({ ok: true });
});

pushRouter.post('/merge-groups/:id/push-queue', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM push_merge_groups WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该合集归并组' });
    return;
  }
  const group = rowToMergeGroup(row);
  const taskId = String(req.body?.taskId || '').trim();
  const now = new Date().toISOString();

  // Optionally enqueue into a target auto task pool if taskId supplied
  if (taskId) {
    const task = db.prepare('SELECT id FROM push_auto_tasks WHERE id = ?').get(taskId);
    if (task) {
      db.prepare(`
        INSERT INTO push_task_pool_items (
          id, task_id, resource_id, title, share_url, passcode, drive_type, category,
          status, round_no, post_url, error_message, posted_at, created_at
        ) VALUES (?, ?, ?, ?, '', '', 'quark', ?, 'pending', 0, '', '', NULL, ?)
      `).run(genId('ppool'), taskId, group.id, group.mergedTitle, group.category, now);
    }
  }

  db.prepare('UPDATE push_merge_groups SET pushed_count = pushed_count + 1, updated_at = ? WHERE id = ?').run(now, id);
  const updated = rowToMergeGroup(db.prepare('SELECT * FROM push_merge_groups WHERE id = ?').get(id));
  res.json({
    group: updated,
    draft: {
      title: updated.mergedTitle,
      content: updated.mergedContent,
      sourceType: 'merge_group',
      sourceId: updated.id,
    },
    message: taskId ? '合集帖已加入自动发帖任务资源池！' : '合集帖已装填就绪，正在送往一键发帖工作台！',
  });
});

// ── 7. Platform Accounts & Forum Check-in (/api/push/accounts) ───────────────
pushRouter.get('/accounts', (req, res) => {
  const platform = String(req.query.platform || 'all').trim();
  const rows = db.prepare('SELECT * FROM push_accounts ORDER BY created_at ASC').all() as unknown as PushAccountRow[];
  let accounts = rows.map(rowToPushAccount);
  if (platform !== 'all') {
    accounts = accounts.filter((a) => a.platform === platform);
  }
  const allAccounts = rows.map(rowToPushAccount);
  res.json({
    accounts,
    summary: {
      total: allAccounts.length,
      online: allAccounts.filter((a) => a.status === 'online').length,
      expired: allAccounts.filter((a) => a.status === 'expired').length,
      warning: allAccounts.filter((a) => a.status === 'warning' || a.status === 'offline').length,
      xiuluoCount: allAccounts.filter((a) => a.platform === 'xiuluo').length,
    },
  });
});

pushRouter.post('/accounts', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const platform = String(req.body?.platform || 'xiuluo') as PushPlatform;
  const validPlatforms: PushPlatform[] = ['xiuluo', 'pindao', 'mp', 'qq_group', 'weibo', 'baiduTieba'];
  if (!validPlatforms.includes(platform)) {
    res.status(400).json({ error: '不支持的分发平台类型' });
    return;
  }
  if (!name) {
    res.status(400).json({ error: '请填写账号备注名称' });
    return;
  }

  const mode = req.body?.mode === 'real' ? 'real' : 'sandbox';
  const nickname = String(req.body?.nickname || name).trim();
  const targetChannel = String(req.body?.targetChannel || '').trim();
  const siteUrl = String(req.body?.siteUrl || '').trim();
  const credentials = typeof req.body?.credentials === 'object' && req.body.credentials ? req.body.credentials : {};

  const id = genId('pacc');
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30 * 86400_000).toISOString();

  db.prepare(`
    INSERT INTO push_accounts (
      id, name, platform, mode, status, status_message, nickname, target_channel, site_url,
      credentials_json, expires_at, last_checkin_at, checkin_streak, last_checkin_msg,
      last_checked_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'online', ?, ?, ?, ?, ?, ?, NULL, 0, '', ?, ?, ?)
  `).run(
    id,
    name,
    platform,
    mode,
    mode === 'sandbox' ? '演练演示账号就绪' : '凭证已安全存入本机 SQLite，点击一键测活验证连通性',
    nickname,
    targetChannel,
    siteUrl,
    JSON.stringify(credentials),
    expiresAt,
    now,
    now,
    now
  );

  const created = getPushAccountRow(id)!;
  writeSystemLog('info', 'push_accounts', `新增分发平台账号：${name} (${platform})`);
  res.status(201).json({
    account: rowToPushAccount(created),
    message: `平台账号「${name}」已保存，凭证仅存于本机数据库绝不泄露`,
  });
});

pushRouter.patch('/accounts/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = getPushAccountRow(id);
  if (!existing) {
    res.status(404).json({ error: '找不到该平台账号' });
    return;
  }

  let oldCreds: Record<string, string> = {};
  try {
    oldCreds = JSON.parse(existing.credentials_json || '{}');
  } catch {
    oldCreds = {};
  }
  const incomingCreds = typeof req.body?.credentials === 'object' && req.body.credentials ? req.body.credentials : {};
  const mergedCreds: Record<string, string> = { ...oldCreds };
  for (const [k, v] of Object.entries(incomingCreds)) {
    if (String(v || '').trim() !== '') {
      mergedCreds[k] = String(v).trim();
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE push_accounts
    SET name = ?, mode = ?, nickname = ?, target_channel = ?, site_url = ?, credentials_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    req.body?.name ? String(req.body.name).trim() : existing.name,
    req.body?.mode === 'real' ? 'real' : req.body?.mode === 'sandbox' ? 'sandbox' : existing.mode,
    req.body?.nickname !== undefined ? String(req.body.nickname).trim() : existing.nickname,
    req.body?.targetChannel !== undefined ? String(req.body.targetChannel).trim() : existing.target_channel,
    req.body?.siteUrl !== undefined ? String(req.body.siteUrl).trim() : existing.site_url,
    JSON.stringify(mergedCreds),
    now,
    id
  );

  res.json({ account: rowToPushAccount(getPushAccountRow(id)!), message: '账号配置已更新' });
});

pushRouter.delete('/accounts/:id', (req, res) => {
  db.prepare('DELETE FROM push_accounts WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

pushRouter.post(
  '/accounts/:id/verify',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = getPushAccountRow(id);
    if (!row) throw new FriendlyError('找不到该平台账号', 404);

    const check = await verifyPlatformAccount(row);
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE push_accounts SET status = ?, status_message = ?, nickname = ?, last_checked_at = ?, updated_at = ? WHERE id = ?'
    ).run(check.status, check.message, check.nickname || row.nickname, now, now, id);

    if (check.status === 'expired') {
      pushNotification('alert', `分发账号凭证过期：${row.name}`, check.message, 'push_accounts');
    }

    res.json({
      ok: check.ok,
      account: rowToPushAccount(getPushAccountRow(id)!),
      message: check.message,
    });
  })
);

pushRouter.post(
  '/accounts/:id/checkin',
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = getPushAccountRow(id);
    if (!row) throw new FriendlyError('找不到该论坛账号', 404);
    const r = await checkinXiuluoAccount(row);
    const now = new Date().toISOString();
    if (r.ok) {
      db.prepare(
        "UPDATE push_accounts SET last_checkin_at = ?, checkin_streak = checkin_streak + 1, last_checkin_msg = ?, status = 'online', updated_at = ? WHERE id = ?"
      ).run(now, r.message, now, id);
    } else {
      db.prepare('UPDATE push_accounts SET last_checkin_msg = ?, updated_at = ? WHERE id = ?').run(r.message, now, id);
    }
    res.json({
      ok: r.ok,
      points: r.points || 0,
      account: rowToPushAccount(getPushAccountRow(id)!),
      message: r.message,
    });
  })
);

pushRouter.post(
  '/accounts/checkin-batch',
  wrap(async (_req, res) => {
    const forums = db
      .prepare("SELECT * FROM push_accounts WHERE platform = 'xiuluo' ORDER BY created_at ASC")
      .all() as unknown as PushAccountRow[];
    const now = new Date().toISOString();
    let successCount = 0;
    let failedCount = 0;
    const results: Array<{ accountId: string; name: string; ok: boolean; message: string }> = [];

    for (const row of forums) {
      const r = await checkinXiuluoAccount(row);
      if (r.ok) {
        successCount++;
        db.prepare(
          "UPDATE push_accounts SET last_checkin_at = ?, checkin_streak = checkin_streak + 1, last_checkin_msg = ?, status = 'online', updated_at = ? WHERE id = ?"
        ).run(now, r.message, now, row.id);
      } else {
        failedCount++;
        db.prepare('UPDATE push_accounts SET last_checkin_msg = ?, updated_at = ? WHERE id = ?').run(r.message, now, row.id);
      }
      results.push({ accountId: row.id, name: row.name, ok: r.ok, message: r.message });
    }

    const summary = `修罗论坛批量签到完成：成功 ${successCount} 个${failedCount > 0 ? `，失败 ${failedCount} 个` : ''}`;
    writeSystemLog(failedCount === 0 ? 'success' : 'warn', 'push_checkin', summary);
    res.json({
      total: forums.length,
      successCount,
      failedCount,
      results,
      message: summary,
    });
  })
);

// ── 10. Push Settings, Snippets & Runtime Probe ──────────────────────────────
pushRouter.get('/settings', (_req, res) => {
  res.json({ settings: getPublicPushSettings() });
});

pushRouter.put('/settings', (req, res) => {
  const updated = updatePushSettings(req.body || {});
  writeSystemLog('info', 'push_settings', '已更新多平台分发专属设置');
  res.json({ settings: updated, message: '分发专属设置已保存生效！' });
});

pushRouter.get('/snippets', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM push_snippets ORDER BY is_default DESC, use_count DESC, created_at DESC')
    .all() as Array<any>;
  res.json({ snippets: rows.map(rowToSnippet) });
});

pushRouter.post('/snippets', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const category = String(req.body?.category || '通用推广').trim();
  const content = String(req.body?.content || '').trim();
  const isDefault = Boolean(req.body?.isDefault);
  if (!name || !content) {
    res.status(400).json({ error: '请填写片段名称和文案内容' });
    return;
  }
  const id = genId('psnip');
  const now = new Date().toISOString();
  if (isDefault) {
    db.prepare('UPDATE push_snippets SET is_default = 0').run();
  }
  db.prepare(
    'INSERT INTO push_snippets (id, name, category, content, is_default, use_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)'
  ).run(id, name, category, content, isDefault ? 1 : 0, now, now);
  const created = rowToSnippet(db.prepare('SELECT * FROM push_snippets WHERE id = ?').get(id));
  res.status(201).json({ snippet: created, message: `已创建常用文案片段「${name}」` });
});

pushRouter.patch('/snippets/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM push_snippets WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该文案片段' });
    return;
  }
  const now = new Date().toISOString();
  if (req.body?.isDefault) {
    db.prepare('UPDATE push_snippets SET is_default = 0').run();
  }
  db.prepare(
    'UPDATE push_snippets SET name = ?, category = ?, content = ?, is_default = ?, updated_at = ? WHERE id = ?'
  ).run(
    req.body?.name ? String(req.body.name).trim() : existing.name,
    req.body?.category ? String(req.body.category).trim() : existing.category,
    req.body?.content ? String(req.body.content).trim() : existing.content,
    req.body?.isDefault !== undefined ? (req.body.isDefault ? 1 : 0) : existing.is_default,
    now,
    id
  );
  res.json({
    snippet: rowToSnippet(db.prepare('SELECT * FROM push_snippets WHERE id = ?').get(id)),
    message: '文案片段已更新',
  });
});

pushRouter.delete('/snippets/:id', (req, res) => {
  db.prepare('DELETE FROM push_snippets WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

pushRouter.post(
  '/settings/probe-runtime',
  wrap(async (req, res) => {
    const current = getPublicPushSettings();
    const cdpUrl = String(req.body?.cdpUrl || current.defaultCdpUrl);
    const oneBotUrl = String(req.body?.oneBotUrl || current.defaultOneBotUrl);
    const result = await probeRuntimeEnvironment(cdpUrl, oneBotUrl);
    res.json(result);
  })
);
