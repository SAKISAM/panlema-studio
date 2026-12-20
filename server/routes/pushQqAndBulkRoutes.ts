import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  PushBulkSendCampaign,
  PushBulkSendItem,
  PushQqGroup,
  PushQqGroupLog,
  PushQqGroupPoolItem,
  PushQqGroupTask,
  PushRunMode,
} from '../../shared/types.js';
import { db, genId, writeSystemLog } from '../db.js';
import { renderSnippetTemplate, type PushAccountRow } from '../pushDb.js';
import { publishToPlatform, syncOneBotGroups } from '../adapters/pushPlatforms.js';
import { FriendlyError } from '../adapters/types.js';
import { saveTaskRecord } from '../services/pipeline.js';

export const pushQqAndBulkRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

function rowToQqGroup(row: any): PushQqGroup {
  return {
    id: row.id,
    accountId: row.account_id,
    groupId: row.group_id,
    groupName: row.group_name,
    memberCount: Number(row.member_count || 0),
    maxMemberCount: Number(row.max_member_count || 500),
    isValid: Boolean(row.is_valid),
    enabled: Boolean(row.enabled),
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
  };
}

function rowToQqTask(row: any): PushQqGroupTask {
  let scheduleTimes: string[] = [];
  try {
    scheduleTimes = JSON.parse(row.schedule_times_json || '[]');
  } catch {
    scheduleTimes = [];
  }
  const pendingCount = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM push_qq_group_pool WHERE qq_task_id = ? AND status = 'pending'")
      .get(row.id) as { cnt: number }
  ).cnt;
  return {
    id: row.id,
    name: row.name,
    groupId: row.group_id,
    groupName: row.group_name,
    accountId: row.account_id,
    scheduleTimes,
    sendMode: row.send_mode || 'round_robin',
    enabled: Boolean(row.enabled),
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    sentCount: Number(row.sent_count || 0),
    pendingPoolCount: pendingCount,
    lastSentAt: row.last_sent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToQqPoolItem(row: any): PushQqGroupPoolItem {
  return {
    id: row.id,
    qqTaskId: row.qq_task_id,
    resourceId: row.resource_id || '',
    title: row.title,
    shareUrl: row.share_url,
    passcode: row.passcode || '',
    messageText: row.message_text || '',
    status: row.status,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  };
}

function rowToQqLog(row: any): PushQqGroupLog {
  return {
    id: row.id,
    qqTaskId: row.qq_task_id || '',
    groupId: row.group_id,
    groupName: row.group_name,
    title: row.title,
    messagePreview: row.message_preview || '',
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    status: row.status,
    detail: row.detail || '',
    createdAt: row.created_at,
  };
}

function rowToBulkItem(row: any): PushBulkSendItem {
  return {
    id: row.id,
    bulkSendId: row.bulk_send_id,
    resourceId: row.resource_id || '',
    resourceTitle: row.resource_title,
    shareUrl: row.share_url || '',
    targetType: row.target_type === 'platform_account' ? 'platform_account' : 'qq_group',
    targetId: row.target_id,
    targetName: row.target_name,
    status: row.status,
    messagePreview: row.message_preview || '',
    detail: row.detail || '',
    sentAt: row.sent_at,
    createdAt: row.created_at,
  };
}

function rowToBulkCampaign(row: any, includeItems = false): PushBulkSendCampaign {
  let resourceIds: string[] = [];
  let targetGroups: Array<{ type: 'qq_group' | 'platform_account'; id: string; name: string }> = [];
  try {
    resourceIds = JSON.parse(row.resource_ids_json || '[]');
  } catch {
    resourceIds = [];
  }
  try {
    targetGroups = JSON.parse(row.target_groups_json || '[]');
  } catch {
    targetGroups = [];
  }
  const base: PushBulkSendCampaign = {
    id: row.id,
    name: row.name,
    mode: row.mode === 'real' ? 'real' : 'dry_run',
    intervalSeconds: Number(row.interval_seconds || 12),
    status: row.status,
    totalCount: Number(row.total_count || 0),
    sentCount: Number(row.sent_count || 0),
    successCount: Number(row.success_count || 0),
    failedCount: Number(row.failed_count || 0),
    resourceIds,
    targetGroups,
    templateText: row.template_text || '',
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
  if (includeItems) {
    const items = db
      .prepare('SELECT * FROM push_bulk_send_items WHERE bulk_send_id = ? ORDER BY created_at ASC')
      .all(row.id) as Array<any>;
    base.items = items.map(rowToBulkItem);
  }
  return base;
}

// ── 8. QQ Groups Sync, Scheduled Push, Pool & Logs ───────────────────────────
pushQqAndBulkRouter.get('/qq-groups', (req, res) => {
  const onlyValid = req.query.onlyValid === '1' || req.query.onlyValid === 'true';
  const rows = db
    .prepare('SELECT * FROM push_qq_groups ORDER BY is_valid DESC, member_count DESC')
    .all() as Array<any>;
  let groups = rows.map(rowToQqGroup);
  const totalCount = groups.length;
  const validCount = groups.filter((g) => g.isValid).length;
  if (onlyValid) {
    groups = groups.filter((g) => g.isValid);
  }
  res.json({ groups, summary: { total: totalCount, valid: validCount } });
});

pushQqAndBulkRouter.post(
  '/qq-groups/sync',
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '').trim();
    const account = (
      accountId
        ? db.prepare('SELECT * FROM push_accounts WHERE id = ?').get(accountId)
        : db.prepare("SELECT * FROM push_accounts WHERE platform = 'qq_group' ORDER BY created_at ASC LIMIT 1").get()
    ) as PushAccountRow | undefined;

    if (!account) {
      throw new FriendlyError('请先在「平台账号」中添加一个 QQ 群（OneBot/NapCat）账号', 400);
    }

    const synced = await syncOneBotGroups(account);
    const now = new Date().toISOString();
    let upserted = 0;

    for (const g of synced.groups) {
      const existing = db
        .prepare('SELECT id FROM push_qq_groups WHERE account_id = ? AND group_id = ?')
        .get(account.id, g.groupId) as { id: string } | undefined;
      if (existing) {
        db.prepare(
          'UPDATE push_qq_groups SET group_name = ?, member_count = ?, max_member_count = ?, is_valid = ?, last_synced_at = ? WHERE id = ?'
        ).run(g.groupName, g.memberCount, g.maxMemberCount, g.isValid ? 1 : 0, now, existing.id);
      } else {
        db.prepare(`
          INSERT INTO push_qq_groups (
            id, account_id, group_id, group_name, member_count, max_member_count,
            is_valid, enabled, last_synced_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          genId('pqqg'),
          account.id,
          g.groupId,
          g.groupName,
          g.memberCount,
          g.maxMemberCount,
          g.isValid ? 1 : 0,
          g.isValid ? 1 : 0,
          now,
          now
        );
      }
      upserted++;
    }

    const rows = db
      .prepare('SELECT * FROM push_qq_groups ORDER BY is_valid DESC, member_count DESC')
      .all() as Array<any>;
    res.json({
      ok: synced.ok,
      syncedCount: upserted,
      groups: rows.map(rowToQqGroup),
      message: synced.message,
    });
  })
);

pushQqAndBulkRouter.patch('/qq-groups/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM push_qq_groups WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该 QQ 群' });
    return;
  }
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
  const isValid = req.body?.isValid !== undefined ? (req.body.isValid ? 1 : 0) : existing.is_valid;
  const groupName = req.body?.groupName ? String(req.body.groupName).trim() : existing.group_name;
  db.prepare('UPDATE push_qq_groups SET enabled = ?, is_valid = ?, group_name = ? WHERE id = ?').run(
    enabled,
    isValid,
    groupName,
    id
  );
  res.json({ group: rowToQqGroup(db.prepare('SELECT * FROM push_qq_groups WHERE id = ?').get(id)) });
});

// Zero-config manual QQ group memo (only groupName required!)
pushQqAndBulkRouter.post('/qq-groups/manual', (req, res) => {
  const groupName = String(req.body?.groupName || '').trim();
  if (!groupName) {
    res.status(400).json({ error: '请填写群名（例如：2026考研资料1群）' });
    return;
  }
  const id = genId('pqqg');
  const groupId = String(req.body?.groupId || '').trim() || `memo_${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO push_qq_groups (
      id, account_id, group_id, group_name, member_count, max_member_count,
      is_valid, enabled, last_synced_at, created_at
    ) VALUES (?, 'manual_memo', ?, ?, 0, 500, 1, 1, ?, ?)
  `).run(id, groupId, groupName, now, now);

  res.status(201).json({
    group: rowToQqGroup(db.prepare('SELECT * FROM push_qq_groups WHERE id = ?').get(id)),
    message: `已记住群「${groupName}」，直接勾选即可群发！`,
  });
});

pushQqAndBulkRouter.delete('/qq-groups/:id', (req, res) => {
  db.prepare('DELETE FROM push_qq_groups WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true, message: '已从群清单移除' });
});

// Simple manual check-in when user pastes & sends in QQ ("✓ 已发")
pushQqAndBulkRouter.post('/qq-groups/checkin-send', (req, res) => {
  const groupId = String(req.body?.groupId || '').trim() || 'manual';
  const groupName = String(req.body?.groupName || '').trim();
  const title = String(req.body?.title || 'QQ群资源分享').trim();
  const messagePreview = String(req.body?.messagePreview || title).slice(0, 180);

  if (!groupName) {
    res.status(400).json({ error: '缺少群名称' });
    return;
  }

  const now = new Date().toISOString();
  const logId = genId('pqqlog');
  db.prepare(`
    INSERT INTO push_qq_group_logs (
      id, qq_task_id, group_id, group_name, title, message_preview, mode, status, detail, created_at
    ) VALUES (?, 'manual_checkin', ?, ?, ?, ?, 'real', 'success', ?, ?)
  `).run(logId, groupId, groupName, title, messagePreview, '人工极速复制粘贴发送并打卡完成', now);

  const todayPrefix = now.slice(0, 10);
  const todayCount = (
    db
      .prepare("SELECT COUNT(*) as cnt FROM push_qq_group_logs WHERE created_at LIKE ? AND status = 'success'")
      .get(`${todayPrefix}%`) as { cnt: number }
  ).cnt;

  res.status(201).json({
    log: rowToQqLog(db.prepare('SELECT * FROM push_qq_group_logs WHERE id = ?').get(logId)),
    todayCount,
    message: `✓ 已打卡「${groupName}」发送完成（今日累计已发 ${todayCount} 次）`,
  });
});

// QQ Group Scheduled Tasks
pushQqAndBulkRouter.get('/qq-group-tasks', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_qq_group_tasks ORDER BY created_at DESC').all() as Array<any>;
  res.json({ tasks: rows.map(rowToQqTask) });
});

pushQqAndBulkRouter.post('/qq-group-tasks', (req, res) => {
  const groupId = String(req.body?.groupId || '').trim();
  const groupRow = db.prepare('SELECT * FROM push_qq_groups WHERE group_id = ?').get(groupId) as any;
  const groupName = String(req.body?.groupName || groupRow?.group_name || `QQ群 ${groupId}`).trim();
  const name = String(req.body?.name || `${groupName} 定时推送`).trim();
  const accountId = String(req.body?.accountId || groupRow?.account_id || 'pacc_qqgroup_1');
  const scheduleTimes: string[] = Array.isArray(req.body?.scheduleTimes) && req.body.scheduleTimes.length > 0
    ? req.body.scheduleTimes
    : ['09:30', '13:30', '20:30'];
  const sendMode = ['round_robin', 'random', 'once'].includes(req.body?.sendMode)
    ? req.body.sendMode
    : 'round_robin';
  const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';

  if (!groupId) {
    res.status(400).json({ error: '请选择要推送的目标 QQ 群' });
    return;
  }

  const id = genId('pqqtask');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO push_qq_group_tasks (
      id, name, group_id, group_name, account_id, schedule_times_json, send_mode,
      enabled, mode, sent_count, last_sent_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, NULL, ?, ?)
  `).run(id, name, groupId, groupName, accountId, JSON.stringify(scheduleTimes), sendMode, mode, now, now);

  res.status(201).json({
    task: rowToQqTask(db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(id)),
    message: `已为「${groupName}」创建定时轮发任务`,
  });
});

pushQqAndBulkRouter.patch('/qq-group-tasks/:id', (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该 QQ 群定时任务' });
    return;
  }
  const now = new Date().toISOString();
  const name = req.body?.name ? String(req.body.name).trim() : existing.name;
  const scheduleTimesJson = Array.isArray(req.body?.scheduleTimes)
    ? JSON.stringify(req.body.scheduleTimes)
    : existing.schedule_times_json;
  const sendMode = ['round_robin', 'random', 'once'].includes(req.body?.sendMode)
    ? req.body.sendMode
    : existing.send_mode;
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
  const mode = req.body?.mode === 'real' ? 'real' : req.body?.mode === 'dry_run' ? 'dry_run' : existing.mode;

  db.prepare(`
    UPDATE push_qq_group_tasks
    SET name = ?, schedule_times_json = ?, send_mode = ?, enabled = ?, mode = ?, updated_at = ?
    WHERE id = ?
  `).run(name, scheduleTimesJson, sendMode, enabled, mode, now, id);

  res.json({
    task: rowToQqTask(db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(id)),
    message: 'QQ 群定时任务已更新',
  });
});

pushQqAndBulkRouter.delete('/qq-group-tasks/:id', (req, res) => {
  db.prepare('DELETE FROM push_qq_group_tasks WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// Per-QQ-group task independent resource pool
pushQqAndBulkRouter.get('/qq-group-tasks/:id/pool', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM push_qq_group_pool WHERE qq_task_id = ? ORDER BY created_at DESC')
    .all(String(req.params.id)) as Array<any>;
  res.json({ items: rows.map(rowToQqPoolItem) });
});

pushQqAndBulkRouter.post('/qq-group-tasks/:id/pool', (req, res) => {
  const qqTaskId = String(req.params.id);
  const task = db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(qqTaskId);
  if (!task) {
    res.status(404).json({ error: '找不到该 QQ 群任务' });
    return;
  }

  const inputs: Array<any> = Array.isArray(req.body?.resourceIds)
    ? req.body.resourceIds
        .map((rid: string) => db.prepare('SELECT * FROM push_resources WHERE id = ?').get(rid))
        .filter(Boolean)
        .map((r: any) => ({
          resourceId: r.id,
          title: r.custom_title || r.title,
          shareUrl: r.share_url,
          passcode: r.passcode,
        }))
    : req.body?.title
    ? [req.body]
    : [];

  if (inputs.length === 0) {
    res.status(400).json({ error: '请选择至少一条资源加入群发资源池' });
    return;
  }

  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO push_qq_group_pool (
      id, qq_task_id, resource_id, title, share_url, passcode, message_text, status, sent_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?)
  `);

  for (const item of inputs) {
    const msg =
      String(item.messageText || '').trim() ||
      `📢 上新啦！《${item.title}》\n🔗 ${item.shareUrl}${item.passcode ? `  提取码：${item.passcode}` : ''}\n（已测活绿灯有效，先存防失效）`;
    ins.run(
      genId('pqqp'),
      qqTaskId,
      String(item.resourceId || ''),
      String(item.title),
      String(item.shareUrl || ''),
      String(item.passcode || ''),
      msg,
      now
    );
  }

  const all = db
    .prepare('SELECT * FROM push_qq_group_pool WHERE qq_task_id = ? ORDER BY created_at DESC')
    .all(qqTaskId) as Array<any>;
  res.status(201).json({
    addedCount: inputs.length,
    items: all.map(rowToQqPoolItem),
    message: `已向该 QQ 群任务绑定 ${inputs.length} 条推送资源`,
  });
});

pushQqAndBulkRouter.delete('/qq-group-tasks/:id/pool/:itemId', (req, res) => {
  db.prepare('DELETE FROM push_qq_group_pool WHERE id = ? AND qq_task_id = ?').run(req.params.itemId, req.params.id);
  res.json({ ok: true });
});

// Send one immediately! (立即发送一条)
pushQqAndBulkRouter.post(
  '/qq-group-tasks/:id/send-one',
  wrap(async (req, res) => {
    const qqTaskId = String(req.params.id);
    const taskRow = db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(qqTaskId) as any;
    if (!taskRow) throw new FriendlyError('找不到该 QQ 群定时任务', 404);

    const task = rowToQqTask(taskRow);
    const pendingItems = db
      .prepare("SELECT * FROM push_qq_group_pool WHERE qq_task_id = ? AND status = 'pending' ORDER BY created_at ASC")
      .all(qqTaskId) as Array<any>;

    let chosen = pendingItems[0];
    if (!chosen) {
      // Fallback: pick latest item in pool if round_robin or use a push resource
      const allPool = db
        .prepare('SELECT * FROM push_qq_group_pool WHERE qq_task_id = ? ORDER BY created_at ASC')
        .all(qqTaskId) as Array<any>;
      if (allPool.length > 0) {
        chosen = task.sendMode === 'random' ? allPool[Math.floor(Math.random() * allPool.length)] : allPool[0];
      } else {
        const resFallback = db.prepare('SELECT * FROM push_resources ORDER BY created_at DESC LIMIT 1').get() as any;
        if (!resFallback) throw new FriendlyError('该群任务资源池为空，请先添加资源再发送', 400);
        chosen = {
          id: '',
          title: resFallback.custom_title || resFallback.title,
          share_url: resFallback.share_url,
          passcode: resFallback.passcode,
          message_text: `📢 上新啦！《${resFallback.custom_title || resFallback.title}》\n🔗 ${resFallback.share_url}${resFallback.passcode ? ` 提取码：${resFallback.passcode}` : ''}`,
        };
      }
    }

    const account = (
      db.prepare('SELECT * FROM push_accounts WHERE id = ?').get(task.accountId) ||
      db.prepare("SELECT * FROM push_accounts WHERE platform = 'qq_group' LIMIT 1").get()
    ) as PushAccountRow | undefined;

    const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : task.mode;
    const pub = account
      ? await publishToPlatform({
          account,
          title: chosen.title,
          content: chosen.message_text || `${chosen.title}\n${chosen.share_url}`,
          targetBoard: task.groupId,
          mode,
        })
      : {
          ok: true,
          postUrl: `https://push-demo.local/qq-group/${task.groupId}/msg-${Date.now()}`,
          targetBoard: task.groupId,
          message: `[演练试跑] 已向 QQ 群「${task.groupName}」推送 1 条消息`,
        };

    const now = new Date().toISOString();
    if (chosen.id) {
      db.prepare('UPDATE push_qq_group_pool SET status = ?, sent_at = ? WHERE id = ?').run(
        pub.ok ? 'sent' : 'failed',
        now,
        chosen.id
      );
    }
    if (pub.ok) {
      db.prepare(
        'UPDATE push_qq_group_tasks SET sent_count = sent_count + 1, last_sent_at = ?, updated_at = ? WHERE id = ?'
      ).run(now, now, qqTaskId);
    }

    const logId = genId('pqqlog');
    db.prepare(`
      INSERT INTO push_qq_group_logs (
        id, qq_task_id, group_id, group_name, title, message_preview, mode, status, detail, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      logId,
      qqTaskId,
      task.groupId,
      task.groupName,
      chosen.title,
      String(chosen.message_text || chosen.title).slice(0, 140),
      mode,
      pub.ok ? 'success' : 'failed',
      pub.message,
      now
    );

    if (account) {
      db.prepare(`
        INSERT INTO push_records (
          id, job_id, task_id, account_id, account_name, platform, target_board,
          title, content_preview, share_url, passcode, post_url, mode, status,
          error_message, check_status, check_message, last_checked_at, created_at
        ) VALUES (?, '', ?, ?, ?, 'qq_group', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', NULL, ?)
      `).run(
        genId('prec'),
        qqTaskId,
        account.id,
        account.name,
        `${task.groupName} (${task.groupId})`,
        chosen.title,
        String(chosen.message_text || '').slice(0, 140),
        chosen.share_url || '',
        chosen.passcode || '',
        pub.postUrl,
        mode,
        pub.ok ? 'success' : 'failed',
        pub.ok ? '' : pub.message,
        now
      );
    }

    res.json({
      ok: pub.ok,
      task: rowToQqTask(db.prepare('SELECT * FROM push_qq_group_tasks WHERE id = ?').get(qqTaskId)),
      log: rowToQqLog(db.prepare('SELECT * FROM push_qq_group_logs WHERE id = ?').get(logId)),
      message: pub.ok ? `已立即向「${task.groupName}」推送「${chosen.title}」` : pub.message,
    });
  })
);

pushQqAndBulkRouter.get('/qq-group-logs', (req, res) => {
  const qqTaskId = String(req.query.qqTaskId || '').trim();
  const rows = qqTaskId
    ? (db
        .prepare('SELECT * FROM push_qq_group_logs WHERE qq_task_id = ? ORDER BY created_at DESC LIMIT 100')
        .all(qqTaskId) as Array<any>)
    : (db.prepare('SELECT * FROM push_qq_group_logs ORDER BY created_at DESC LIMIT 100').all() as Array<any>);
  res.json({ logs: rows.map(rowToQqLog) });
});

// ── 9. Bulk Sends Workbench & Source Resource Traceability ───────────────────
pushQqAndBulkRouter.get('/bulk-sends', (_req, res) => {
  const rows = db.prepare('SELECT * FROM push_bulk_sends ORDER BY created_at DESC LIMIT 50').all() as Array<any>;
  res.json({ campaigns: rows.map((r) => rowToBulkCampaign(r, false)) });
});

pushQqAndBulkRouter.get('/bulk-sends/by-resource/:resourceId', (req, res) => {
  const resourceId = String(req.params.resourceId);
  const items = db
    .prepare('SELECT * FROM push_bulk_send_items WHERE resource_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(resourceId) as Array<any>;
  res.json({
    resourceId,
    total: items.length,
    items: items.map(rowToBulkItem),
  });
});

pushQqAndBulkRouter.get('/bulk-sends/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM push_bulk_sends WHERE id = ?').get(String(req.params.id));
  if (!row) {
    res.status(404).json({ error: '找不到该批量群发记录' });
    return;
  }
  res.json({ campaign: rowToBulkCampaign(row, true) });
});

pushQqAndBulkRouter.post(
  '/bulk-sends',
  wrap(async (req, res) => {
    const name = String(req.body?.name || `批量群发 ${new Date().toLocaleTimeString('zh-CN')}`).trim();
    const mode: PushRunMode = req.body?.mode === 'real' ? 'real' : 'dry_run';
    const intervalSeconds = Math.max(2, Number(req.body?.intervalSeconds || 12));
    const resourceIds: string[] = Array.isArray(req.body?.resourceIds) ? req.body.resourceIds : [];
    const targetGroups: Array<{ type: 'qq_group' | 'platform_account'; id: string; name: string }> = Array.isArray(
      req.body?.targetGroups
    )
      ? req.body.targetGroups
      : [];
    const templateText =
      String(req.body?.templateText || '').trim() ||
      '📢 精选资源上新：{title}\n🔗 {url}  提取码：{passcode}\n（已测活绿灯有效）';

    if (resourceIds.length === 0) throw new FriendlyError('请至少勾选 1 条待群发的资源', 400);
    if (targetGroups.length === 0) throw new FriendlyError('请至少勾选 1 个目标 QQ 群或分发渠道', 400);

    const resources = resourceIds
      .map((rid) => db.prepare('SELECT * FROM push_resources WHERE id = ?').get(String(rid)))
      .filter(Boolean) as Array<any>;
    if (resources.length === 0) throw new FriendlyError('所选资源不存在，请刷新后重试', 400);

    const qqAccount = db
      .prepare("SELECT * FROM push_accounts WHERE platform = 'qq_group' ORDER BY created_at ASC LIMIT 1")
      .get() as PushAccountRow | undefined;

    const campaignId = genId('pbulk');
    const now = new Date().toISOString();
    const totalCount = resources.length * targetGroups.length;

    db.prepare(`
      INSERT INTO push_bulk_sends (
        id, name, mode, interval_seconds, status, total_count, sent_count, success_count, failed_count,
        resource_ids_json, target_groups_json, template_text, created_at, finished_at
      ) VALUES (?, ?, ?, ?, 'running', ?, 0, 0, 0, ?, ?, ?, ?, NULL)
    `).run(
      campaignId,
      name,
      mode,
      intervalSeconds,
      totalCount,
      JSON.stringify(resources.map((r) => r.id)),
      JSON.stringify(targetGroups),
      templateText,
      now
    );

    let sentCount = 0;
    let successCount = 0;
    let failedCount = 0;

    const insItem = db.prepare(`
      INSERT INTO push_bulk_send_items (
        id, bulk_send_id, resource_id, resource_title, share_url, target_type, target_id, target_name,
        status, message_preview, detail, sent_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const r of resources) {
      const title = r.custom_title || r.title;
      const msg = renderSnippetTemplate(templateText, {
        title,
        url: r.share_url,
        passcode: r.passcode,
      });

      for (const target of targetGroups) {
        const ts = new Date().toISOString();
        let ok = true;
        let detail = '';

        if (target.type === 'platform_account') {
          const acc = db.prepare('SELECT * FROM push_accounts WHERE id = ?').get(target.id) as PushAccountRow | undefined;
          if (!acc) {
            ok = false;
            detail = '目标账号已删除';
          } else {
            const pub = await publishToPlatform({ account: acc, title, content: msg, mode });
            ok = pub.ok;
            detail = pub.message;
          }
        } else {
          if (qqAccount) {
            const pub = await publishToPlatform({
              account: qqAccount,
              title,
              content: msg,
              targetBoard: target.id,
              mode,
            });
            ok = pub.ok;
            detail = `${pub.message}（防刷屏间隔 ${intervalSeconds}s）`;
          } else {
            ok = true;
            detail = `[演练试跑] 已送达 QQ 群 ${target.name}（防刷屏间隔 ${intervalSeconds}s）`;
          }
        }

        sentCount++;
        if (ok) successCount++;
        else failedCount++;

        insItem.run(
          genId('pbi'),
          campaignId,
          r.id,
          title,
          r.share_url,
          target.type,
          target.id,
          target.name,
          ok ? 'success' : 'failed',
          msg.slice(0, 140),
          detail,
          ts,
          ts
        );

        // Also write into QQ group logs if QQ group target
        if (target.type === 'qq_group') {
          db.prepare(`
            INSERT INTO push_qq_group_logs (
              id, qq_task_id, group_id, group_name, title, message_preview, mode, status, detail, created_at
            ) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(genId('pqqlog'), target.id, target.name, title, msg.slice(0, 140), mode, ok ? 'success' : 'failed', detail, ts);
        }
      }

      db.prepare(
        "UPDATE push_resources SET distributed_count = distributed_count + 1, status = 'distributed', updated_at = ? WHERE id = ?"
      ).run(new Date().toISOString(), r.id);
    }

    const finishedAt = new Date().toISOString();
    const finalStatus = failedCount === 0 ? 'completed' : successCount > 0 ? 'partial' : 'completed';
    db.prepare(
      'UPDATE push_bulk_sends SET status = ?, sent_count = ?, success_count = ?, failed_count = ?, finished_at = ? WHERE id = ?'
    ).run(finalStatus, sentCount, successCount, failedCount, finishedAt, campaignId);

    const summary = `批量群发「${name}」完成：共 ${totalCount} 条投递，成功 ${successCount}、失败 ${failedCount}`;
    saveTaskRecord({
      type: 'push',
      title: `批量群发：${name}`,
      status: failedCount === 0 ? 'success' : 'partial',
      summary,
      steps: [
        {
          title: `群发 ${resources.length} 条资源 × ${targetGroups.length} 个渠道`,
          status: 'done',
          detail: summary,
          timestamp: finishedAt,
        },
      ],
      stats: { totalCount, successCount, failedCount, intervalSeconds, mode },
    });
    writeSystemLog(failedCount === 0 ? 'success' : 'warn', 'push_bulk', summary);

    const campaign = rowToBulkCampaign(db.prepare('SELECT * FROM push_bulk_sends WHERE id = ?').get(campaignId), true);
    res.status(201).json({ campaign, message: summary });
  })
);

pushQqAndBulkRouter.post('/bulk-sends/:id/cancel', (req, res) => {
  const id = String(req.params.id);
  const now = new Date().toISOString();
  db.prepare("UPDATE push_bulk_sends SET status = 'cancelled', finished_at = ? WHERE id = ?").run(now, id);
  const row = db.prepare('SELECT * FROM push_bulk_sends WHERE id = ?').get(id);
  if (!row) {
    res.status(404).json({ error: '找不到该批量群发任务' });
    return;
  }
  res.json({ campaign: rowToBulkCampaign(row, true), message: '批量群发任务已取消' });
});

pushQqAndBulkRouter.delete('/bulk-sends/:id', (req, res) => {
  db.prepare('DELETE FROM push_bulk_sends WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});
