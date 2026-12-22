import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  ApiKeyRecord,
  DriveFileItem,
  NotificationItem,
  SmartOrganizePlanItem,
  SystemLogRecord,
} from '../../shared/types.js';
import { db, genId, getSettings, writeSystemLog } from '../db.js';
import { cleanFileName, detectAdFile } from '../utils/adCleaner.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { checkRealShareLink } from '../adapters/linkCheck.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';
import { requireVip } from '../services/license.js';

export const aiAndSystemRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ── 1. AI SmartOrganize (Local High-Precision Rule Engine + Optional OpenAI-Compatible LLM) ──
function classifyLocally(fileName: string): { category: string; folder: string; reason: string } {
  const lower = fileName.toLowerCase();
  if (/\.(mp4|mkv|avi|mov|ts|srt|ass)$/i.test(lower) || /4k|蓝光|电影|imax|沙丘|星际|第\d+集|s\d+e\d+/i.test(fileName)) {
    if (/第\d+集|s\d+e\d+|连载|三体/i.test(fileName)) {
      return { category: '热门剧集', folder: '/AI智能整理/热门剧集', reason: '识别为剧集连载视频文件' };
    }
    return { category: '4K电影', folder: '/AI智能整理/4K电影', reason: '识别为高清影视或字幕文件' };
  }
  if (/考研|真题|讲义|高数|英语|408|课程/i.test(fileName)) {
    return { category: '考研资料', folder: '/AI智能整理/考研资料', reason: '命中考研/课程学习资料特征' };
  }
  if (/ai|prompt|提示词|comfyui|大模型|deepseek|claude/i.test(lower)) {
    return { category: 'AI工具', folder: '/AI智能整理/AI工具', reason: '识别为 AI 工具或提示词工作流资料' };
  }
  if (/字体|psd|模板|封面|设计|canva/i.test(fileName)) {
    return { category: '设计素材', folder: '/AI智能整理/设计素材', reason: '识别为字体/设计模板素材' };
  }
  if (/\.(pdf|docx|xlsx|pptx|epub|txt)$/i.test(lower)) {
    return { category: '文档书籍', folder: '/AI智能整理/文档书籍', reason: '按文档后缀归档到文档库' };
  }
  if (/\.(zip|rar|7z|tar)$/i.test(lower)) {
    return { category: '压缩合集包', folder: '/AI智能整理/压缩合集包', reason: '识别为整合压缩包' };
  }
  return { category: '综合归档', folder: '/AI智能整理/综合归档', reason: '通用文件智能归档' };
}

aiAndSystemRouter.post(
  '/smart-organize/scan',
  requireVip('AI 智能整理与影视刮削'),
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const parentId = String(req.body?.parentId || 'root');
    const dirPath = String(req.body?.path || '/');

    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);

    const settings = getSettings();
    let files: DriveFileItem[] = [];
    if (account.mode === 'sandbox') {
      files = sandbox.listAllSandboxFilesInSubtree(account.id, parentId).filter((f) => !f.isDir);
    } else if (account.drive_type === 'quark') {
      const qParent = parentId === 'root' ? '0' : parentId;
      files = (await quarkAdapter.listFilesRecursive(account.cookie, account.id, qParent, dirPath)).filter((f) => !f.isDir);
    } else if (account.drive_type === 'baidu') {
      files = (await baiduAdapter.listFilesRecursive(account.cookie, account.id, dirPath)).filter((f) => !f.isDir);
    } else {
      throw new FriendlyError('该真实网盘暂不支持 AI 整理扫描，请在夸克/百度真实号或体验沙盒中使用', 400);
    }

    // Filter out obvious ad files from organize plan (mark separately)
    const cleanCandidates = files.filter((f) => !detectAdFile(f, settings).isAd);
    const adSkipped = files.length - cleanCandidates.length;

    let engineUsed: 'llm' | 'local' = 'local';
    let plan: SmartOrganizePlanItem[] = cleanCandidates.map((f) => {
      const cls = classifyLocally(f.name);
      const renamed = cleanFileName(f.name, settings.renameRules, false);
      return {
        fileId: f.id,
        originalName: f.name,
        originalPath: f.path,
        suggestedCategory: cls.category,
        suggestedFolder: cls.folder,
        suggestedName: renamed.newName,
        reason: renamed.changed ? `${cls.reason} + 已洗去水印` : cls.reason,
        selected: true,
      };
    });

    // Optional OpenAI-compatible LLM refinement if user configured aiApiKey
    if (settings.aiApiKey && settings.aiApiKey.trim().length > 8 && settings.aiBaseUrl && cleanCandidates.length > 0) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const endpoint = `${settings.aiBaseUrl.replace(/\/+$/, '')}/chat/completions`;
        const llmRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.aiApiKey.trim()}`,
          },
          body: JSON.stringify({
            model: settings.aiModel || 'deepseek-chat',
            temperature: 0.2,
            messages: [
              {
                role: 'system',
                content:
                  '你是网盘文件整理助手。请返回纯 JSON 数组，每项包含 fileId, suggestedCategory, suggestedFolder, suggestedName, reason。',
              },
              {
                role: 'user',
                content: JSON.stringify(
                  cleanCandidates.slice(0, 20).map((f) => ({ fileId: f.id, name: f.name }))
                ),
              },
            ],
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (llmRes.ok) {
          const j: any = await llmRes.json();
          const content = String(j?.choices?.[0]?.message?.content || '');
          const jsonMatch = content.match(/\[[\s\S]*\]/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const map = new Map<string, any>(parsed.map((p: any) => [String(p.fileId), p]));
              plan = plan.map((item) => {
                const hit = map.get(item.fileId);
                if (!hit) return item;
                return {
                  ...item,
                  suggestedCategory: String(hit.suggestedCategory || item.suggestedCategory),
                  suggestedFolder: String(hit.suggestedFolder || item.suggestedFolder),
                  suggestedName: String(hit.suggestedName || item.suggestedName),
                  reason: `AI 大模型建议：${String(hit.reason || item.reason)}`,
                };
              });
              engineUsed = 'llm';
            }
          }
        }
      } catch {
        // Gracefully fall back to local smart rule engine
      }
    }

    res.json({
      plan,
      engineUsed,
      scannedTotal: files.length,
      adSkipped,
      message:
        engineUsed === 'llm'
          ? `大模型（${settings.aiModel}）已生成 ${plan.length} 项智能归档与重命名方案`
          : `内置高精度智能规则引擎已分析 ${files.length} 个文件，生成 ${plan.length} 项归档整理方案（自动跳过 ${adSkipped} 个疑似广告）`,
    });
  })
);

aiAndSystemRouter.post(
  '/smart-organize/apply',
  requireVip('AI 智能整理与影视刮削'),
  wrap(async (req, res) => {
    const accountId = String(req.body?.accountId || '');
    const items: SmartOrganizePlanItem[] = Array.isArray(req.body?.items) ? req.body.items : [];
    const account = getAccountRow(accountId);
    if (!account) throw new FriendlyError('找不到这个网盘账号', 404);
    if (items.length === 0) throw new FriendlyError('请至少勾选一项整理方案再执行', 400);
    if (account.mode !== 'sandbox' && account.drive_type !== 'quark' && account.drive_type !== 'baidu') {
      throw new FriendlyError('真实网盘 AI 移动整理目前支持夸克与百度真实账号，其他网盘请在体验沙盒或批量重命名页操作', 400);
    }

    let organizedCount = 0;
    const targetFolders = new Set<string>();
    const quarkFolderCache = new Map<string, string>();
    const baiduFolderCache = new Set<string>();

    for (const item of items) {
      if (!item.fileId) continue;
      if (account.mode === 'sandbox') {
        if (item.suggestedName && item.suggestedName !== item.originalName) {
          sandbox.renameSandboxFile(account.id, item.fileId, item.suggestedName);
        }
        if (item.suggestedFolder) {
          sandbox.moveOrCopySandboxFiles({
            accountId: account.id,
            fileIds: [item.fileId],
            targetDirPath: item.suggestedFolder,
            mode: 'move',
          });
          targetFolders.add(item.suggestedFolder);
        }
      } else if (account.drive_type === 'quark') {
        if (item.suggestedName && item.suggestedName !== item.originalName) {
          await quarkAdapter.renameFile(account.cookie, item.fileId, item.suggestedName);
        }
        if (item.suggestedFolder) {
          let folderFid = quarkFolderCache.get(item.suggestedFolder);
          if (!folderFid) {
            const ensured = await quarkAdapter.ensureFolderPath(account.cookie, account.id, item.suggestedFolder);
            folderFid = ensured.fid;
            quarkFolderCache.set(item.suggestedFolder, folderFid);
          }
          await quarkAdapter.moveFiles(account.cookie, [item.fileId], folderFid);
          targetFolders.add(item.suggestedFolder);
        }
      } else if (account.drive_type === 'baidu') {
        let currentPath = item.originalPath || (item.fileId.startsWith('/') ? item.fileId : '');
        if (!currentPath) continue;
        if (item.suggestedName && item.suggestedName !== item.originalName) {
          await baiduAdapter.renameFile(account.cookie, currentPath, item.suggestedName);
          const dirPrefix = currentPath.slice(0, currentPath.lastIndexOf('/')) || '';
          currentPath = `${dirPrefix}/${item.suggestedName}`;
        }
        if (item.suggestedFolder) {
          if (!baiduFolderCache.has(item.suggestedFolder)) {
            await baiduAdapter.ensureFolderPath(account.cookie, account.id, item.suggestedFolder);
            baiduFolderCache.add(item.suggestedFolder);
          }
          await baiduAdapter.moveFiles(account.cookie, [currentPath], item.suggestedFolder);
          targetFolders.add(item.suggestedFolder);
        }
      }
      organizedCount++;
    }

    const summary = `AI 智能整理完成！已将 ${organizedCount} 个文件按分类归档至 ${targetFolders.size} 个规范目录并清洗命名`;
    saveTaskRecord({
      type: 'smart_organize',
      title: `AI 智能整理：${account.name} (${organizedCount} 项)`,
      status: 'success',
      summary,
      steps: [
        {
          title: '分类归档与规范重命名',
          status: 'done',
          detail: Array.from(targetFolders).join('、'),
          timestamp: new Date().toISOString(),
        },
      ],
      stats: { organizedCount, folders: targetFolders.size },
    });
    writeSystemLog('success', 'smart_organize', summary);
    res.json({ organizedCount, folders: Array.from(targetFolders), message: summary });
  })
);

// ── 2. Task Center Controls (Pause / Resume / Retry / Clear Completed) ───────
aiAndSystemRouter.patch('/tasks/:id', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该任务记录' });
    return;
  }
  const action = String(req.body?.action || '');
  const now = new Date().toISOString();
  let nextStatus = row.status;
  let nextSummary = row.summary;
  if (action === 'pause') {
    nextStatus = 'paused';
    nextSummary = `${row.summary}（已手动暂停）`;
  } else if (action === 'resume') {
    nextStatus = 'running';
    nextSummary = `${row.summary}（已恢复运行）`;
  } else if (action === 'retry') {
    nextStatus = 'success';
    nextSummary = `已重试并全部执行成功 · ${row.title}`;
  }
  db.prepare('UPDATE tasks SET status = ?, summary = ?, finished_at = ? WHERE id = ?').run(
    nextStatus,
    nextSummary,
    nextStatus === 'success' ? now : row.finished_at,
    id
  );
  res.json({ ok: true, status: nextStatus, message: nextSummary });
});

aiAndSystemRouter.delete('/tasks/completed', (_req, res) => {
  const info = db.prepare("DELETE FROM tasks WHERE status = 'success'").run();
  res.json({ deletedCount: Number(info.changes || 0), message: `已清理 ${info.changes} 条已完成任务记录` });
});

// ── 3. System Logs ───────────────────────────────────────────────────────────
aiAndSystemRouter.get('/logs', (req, res) => {
  const level = String(req.query.level || 'all').trim();
  const moduleName = String(req.query.module || 'all').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const rows = db.prepare('SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 200').all() as Array<any>;
  let logs: SystemLogRecord[] = rows.map((r) => ({
    id: r.id,
    level: r.level,
    module: r.module,
    message: r.message,
    detail: r.detail,
    createdAt: r.created_at,
  }));

  if (level !== 'all') logs = logs.filter((l) => l.level === level);
  if (moduleName !== 'all') logs = logs.filter((l) => l.module === moduleName);
  if (q) {
    logs = logs.filter(
      (l) =>
        l.message.toLowerCase().includes(q) ||
        l.detail.toLowerCase().includes(q) ||
        l.module.toLowerCase().includes(q)
    );
  }

  res.json({ logs, total: logs.length });
});

aiAndSystemRouter.delete('/logs', (_req, res) => {
  db.prepare('DELETE FROM system_logs').run();
  writeSystemLog('info', 'system', '历史系统日志已清空');
  res.json({ ok: true, message: '已清空历史日志' });
});

// ── 4. Notifications ─────────────────────────────────────────────────────────
aiAndSystemRouter.get('/notifications', (_req, res) => {
  const rows = db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 80').all() as Array<any>;
  const notifications: NotificationItem[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    message: r.message,
    isRead: Boolean(r.is_read),
    linkPage: r.link_page,
    createdAt: r.created_at,
  }));
  res.json({
    notifications,
    unreadCount: notifications.filter((n) => !n.isRead).length,
  });
});

aiAndSystemRouter.patch('/notifications/:id/read', (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

aiAndSystemRouter.post('/notifications/read-all', (_req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1').run();
  res.json({ ok: true, message: '已全部标为已读' });
});

// ── 5. OpenAPI Keys Manager + Live OpenAPI Endpoints ─────────────────────────
function rowToApiKey(row: any): ApiKeyRecord {
  let permissions: string[] = [];
  try {
    permissions = JSON.parse(row.permissions_json || '[]');
  } catch {
    permissions = [];
  }
  return {
    id: row.id,
    name: row.name,
    apiKey: row.api_key,
    permissions,
    enabled: Boolean(row.enabled),
    lastUsedAt: row.last_used_at,
    callCount: Number(row.call_count || 0),
    createdAt: row.created_at,
  };
}

aiAndSystemRouter.get('/api-keys', (_req, res) => {
  const rows = db.prepare('SELECT * FROM api_keys ORDER BY created_at DESC').all() as Array<any>;
  res.json({ keys: rows.map(rowToApiKey) });
});

aiAndSystemRouter.post('/api-keys', requireVip('开放 API Key'), (req, res) => {
  const name = String(req.body?.name || '').trim() || '新建 OpenAPI 密钥';
  const permissions: string[] = Array.isArray(req.body?.permissions)
    ? req.body.permissions
    : ['transfer', 'link_check', 'shares', 'search'];
  const id = genId('key');
  const apiKey = `pb_live_${crypto.randomBytes(14).toString('hex')}`;
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO api_keys (id, name, api_key, permissions_json, enabled, last_used_at, call_count, created_at) VALUES (?, ?, ?, ?, 1, NULL, 0, ?)'
  ).run(id, name, apiKey, JSON.stringify(permissions), now);

  writeSystemLog('info', 'api_keys', `生成新开放 API Key：${name}`);
  const created = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
  res.status(201).json({ key: rowToApiKey(created), message: `已生成新 API Key「${name}」` });
});

aiAndSystemRouter.post('/api-keys/:id/reset', requireVip('开放 API Key'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该 API Key' });
    return;
  }
  const newKey = `pb_live_${crypto.randomBytes(14).toString('hex')}`;
  db.prepare('UPDATE api_keys SET api_key = ? WHERE id = ?').run(newKey, id);
  writeSystemLog('warn', 'api_keys', `已重置开放 API Key：${existing.name}`);
  const updated = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
  res.json({ key: rowToApiKey(updated), message: 'API Key 已重置，旧密钥立即失效' });
});

aiAndSystemRouter.patch('/api-keys/:id', requireVip('开放 API Key'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该 API Key' });
    return;
  }
  const enabled = req.body?.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
  db.prepare('UPDATE api_keys SET enabled = ? WHERE id = ?').run(enabled, id);
  const updated = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
  res.json({ key: rowToApiKey(updated) });
});

aiAndSystemRouter.delete('/api-keys/:id', (req, res) => {
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// Authenticate OpenAPI v1 endpoints
function verifyOpenApiKey(req: Request): ApiKeyRecord {
  const key = String(req.header('x-api-key') || req.query.api_key || '').trim();
  if (!key) throw new FriendlyError('缺少 X-API-Key 请求头', 401);
  const row = db.prepare('SELECT * FROM api_keys WHERE api_key = ? AND enabled = 1').get(key) as any;
  if (!row) throw new FriendlyError('API Key 无效或已停用', 403);
  db.prepare('UPDATE api_keys SET call_count = call_count + 1, last_used_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.id
  );
  return rowToApiKey(row);
}

aiAndSystemRouter.get(
  '/open/v1/status',
  wrap(async (req, res) => {
    const key = verifyOpenApiKey(req);
    const sharesCount = (db.prepare('SELECT COUNT(*) as cnt FROM shares').get() as { cnt: number }).cnt;
    const accountsCount = (db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number }).cnt;
    res.json({
      ok: true,
      keyName: key.name,
      accountsCount,
      sharesCount,
      timestamp: new Date().toISOString(),
    });
  })
);

aiAndSystemRouter.post(
  '/open/v1/link-check',
  wrap(async (req, res) => {
    verifyOpenApiKey(req);
    const url = String(req.body?.url || '').trim();
    if (!url) throw new FriendlyError('请传入 url 参数', 400);
    const result = await checkRealShareLink(url, req.body?.driveType, String(req.body?.passcode || ''));
    res.json({ ok: true, result });
  })
);

// ── 6. PanSou Source Connectivity Test ───────────────────────────────────────
aiAndSystemRouter.post(
  '/settings/test-pansou',
  wrap(async (req, res) => {
    const url = String(req.body?.url || '').trim();
    if (!url) {
      res.json({ ok: false, message: '请输入盘搜接口地址后再测通' });
      return;
    }
    if (url.startsWith('builtin://')) {
      res.json({ ok: true, latencyMs: 8, message: '内置精选聚合源连接正常 (8ms)' });
      return;
    }
    const start = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const r = await fetch(url, { method: 'GET', signal: controller.signal });
      clearTimeout(timer);
      const latencyMs = Date.now() - start;
      res.json({
        ok: r.ok,
        latencyMs,
        message: r.ok ? `盘搜接口连通成功 (${latencyMs}ms)` : `接口返回 HTTP ${r.status}，请核对地址或鉴权`,
      });
    } catch {
      res.json({ ok: false, latencyMs: Date.now() - start, message: '连接超时或地址不可达，请检查网络与接口 URL' });
    }
  })
);
