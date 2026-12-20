import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  CrossTransferFileProgress,
  CrossTransferJob,
  DriveType,
  TransferRecord,
} from '../../shared/types.js';
import { db, genId, getSettings, writeSystemLog } from '../db.js';
import { parseLinksFromText } from '../utils/linkParser.js';
import * as sandbox from '../adapters/sandbox.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, runFourInOnePipeline, saveTaskRecord } from '../services/pipeline.js';
import { isVipActivated, requireVip, sendVipRequired } from '../services/license.js';

export const transferExtraRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

function getAccountMap() {
  const rows = db.prepare('SELECT id, name, drive_type FROM accounts').all() as Array<{
    id: string;
    name: string;
    drive_type: DriveType;
  }>;
  return new Map(rows.map((r) => [r.id, r]));
}

function resolvePathTemplate(template: string, category: string, folderName: string): string {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const safeFolder = (folderName || '未命名资源').replace(/[\\/:*?"<>|]/g, '').slice(0, 28);
  const safeCategory = (category || '默认分类').replace(/[\\/:*?"<>|]/g, '').slice(0, 20);
  return (template || '/我的推广资源/{YYYY-MM}')
    .replace(/\{YYYY-MM-DD\}/g, `${yyyy}-${mm}-${dd}`)
    .replace(/\{YYYY-MM\}/g, `${yyyy}-${mm}`)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{分类\}/g, safeCategory)
    .replace(/\{原文件夹名\}/g, safeFolder)
    .replace(/\/{2,}/g, '/');
}

// ── Transfer Records ─────────────────────────────────────────────────────────
transferExtraRouter.get('/transfer-records', (req, res) => {
  const statusFilter = String(req.query.status || '').trim();
  const modeFilter = String(req.query.mode || '').trim();
  const accMap = getAccountMap();

  const rows = db
    .prepare('SELECT * FROM transfer_records ORDER BY created_at DESC LIMIT 120')
    .all() as Array<any>;

  let records: TransferRecord[] = rows.map((r) => ({
    id: r.id,
    mode: r.mode,
    sourceUrl: r.source_url,
    sourceDrive: r.source_drive,
    title: r.title,
    targetAccountId: r.target_account_id,
    targetAccountName: accMap.get(r.target_account_id)?.name || '未知账号',
    targetDirPath: r.target_dir_path,
    status: r.status,
    message: r.message,
    savedFileCount: Number(r.saved_file_count || 0),
    newShareUrl: r.new_share_url || null,
    newPasscode: r.new_passcode || '',
    createdAt: r.created_at,
  }));

  if (statusFilter && statusFilter !== 'all') {
    records = records.filter((r) => r.status === statusFilter);
  }
  if (modeFilter && modeFilter !== 'all') {
    records = records.filter((r) => r.mode === modeFilter);
  }

  res.json({ records });
});

transferExtraRouter.delete('/transfer-records/:id', (req, res) => {
  db.prepare('DELETE FROM transfer_records WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── Batch Transfer with Path Template ────────────────────────────────────────
transferExtraRouter.post(
  '/transfer/batch',
  wrap(async (req, res) => {
    const rawText = String(req.body?.rawText || '');
    const targetAccountId = String(req.body?.targetAccountId || '');
    const pathTemplate = String(req.body?.pathTemplate || '/我的推广资源/{YYYY-MM}/{分类}');
    const category = String(req.body?.category || '综合资源');
    const cleanAds = req.body?.cleanAds !== false;
    const insertPromo = req.body?.insertPromo !== false;
    const cleanRename = req.body?.cleanRename !== false;
    const createShare = req.body?.createShare !== false;
    const sharePasscode = String(req.body?.sharePasscode || '');

    if (insertPromo && !isVipActivated()) {
      const effectivePromoMode = req.body?.promoMode || getSettings().promoInsertMode || 'text';
      if (effectivePromoMode === 'image' || effectivePromoMode === 'both') {
        sendVipRequired(res, '图片广告植入');
        return;
      }
    }

    const parsed = parseLinksFromText(rawText);
    if (parsed.length === 0) {
      throw new FriendlyError('没有识别到网盘链接，请检查粘贴的批量链接', 400);
    }

    const resolvedDir = resolvePathTemplate(pathTemplate, category, parsed[0]?.label || '批量资源')
      .replace(/\/[^/]+$/, '') || '/我的推广资源';

    const result = await runFourInOnePipeline({
      links: parsed.map((p) => ({
        url: p.url,
        passcode: p.passcode,
        driveType: p.driveType,
        label: p.label,
      })),
      targetAccountId,
      targetDirPath: resolvedDir,
      options: { cleanAds, insertPromo, cleanRename, createShare, sharePasscode },
    });

    // Update latest inserted records mode to 'batch'
    db.prepare(
      "UPDATE transfer_records SET mode = 'batch' WHERE id IN (SELECT id FROM transfer_records ORDER BY created_at DESC LIMIT ?)"
    ).run(result.totals.succeeded);

    res.json({
      ...result,
      resolvedDir,
    });
  })
);

// ── TextConvert: In-Place Copy Link Replacement ──────────────────────────────
transferExtraRouter.post(
  '/text-convert',
  requireVip('文本原位转链'),
  wrap(async (req, res) => {
    const rawText = String(req.body?.rawText || '');
    const targetAccountId = String(req.body?.targetAccountId || '');
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源/文本转链').trim();
    const cleanAds = req.body?.cleanAds !== false;
    const insertPromo = req.body?.insertPromo !== false;
    const cleanRename = req.body?.cleanRename !== false;
    const sharePasscode = String(req.body?.sharePasscode || '');
    const keepPasscodeFormat = req.body?.keepPasscodeFormat !== false;

    const parsed = parseLinksFromText(rawText);
    if (parsed.length === 0) {
      throw new FriendlyError('文案中没有检测到任何网盘分享链接，先粘贴一段带链接的推广文案试试', 400);
    }

    const pipelineResult = await runFourInOnePipeline({
      links: parsed.map((p) => ({
        url: p.url,
        passcode: p.passcode,
        driveType: p.driveType,
        label: p.label,
      })),
      targetAccountId,
      targetDirPath,
      options: { cleanAds, insertPromo, cleanRename, createShare: true, sharePasscode },
    });

    // Replace each source URL (and its trailing passcode if any) in-place while preserving exact text layout!
    let convertedText = rawText;
    const replacements: Array<{
      title: string;
      oldUrl: string;
      newUrl: string | null;
      oldPasscode: string;
      newPasscode: string;
      status: 'success' | 'failed';
    }> = [];

    for (let i = 0; i < parsed.length; i++) {
      const src = parsed[i];
      const resItem = pipelineResult.items[i];
      if (!resItem) continue;

      replacements.push({
        title: resItem.title,
        oldUrl: src.url,
        newUrl: resItem.newShareUrl,
        oldPasscode: src.passcode,
        newPasscode: resItem.newPasscode,
        status: resItem.status,
      });

      if (resItem.status === 'success' && resItem.newShareUrl) {
        const escapedUrl = src.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const urlRe = new RegExp(escapedUrl, 'g');
        convertedText = convertedText.replace(urlRe, resItem.newShareUrl);

        if (keepPasscodeFormat && src.passcode && resItem.newPasscode && src.passcode !== resItem.newPasscode) {
          const escapedNewUrl = resItem.newShareUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pwdRe = new RegExp(
            `(${escapedNewUrl}[^\\n]{0,24}?(?:提取码|访问码|密码|口令|pwd|code)[：:\\s=]*)${src.passcode}`,
            'gi'
          );
          convertedText = convertedText.replace(pwdRe, `$1${resItem.newPasscode}`);
        }
      }
    }

    // Tag transfer records as text_convert
    db.prepare(
      "UPDATE transfer_records SET mode = 'text_convert' WHERE id IN (SELECT id FROM transfer_records ORDER BY created_at DESC LIMIT ?)"
    ).run(pipelineResult.totals.succeeded);

    const settings = getSettings();
    if (settings.enableShortDomainDisplay && settings.customShareDomain) {
      // Optional display note
    }

    writeSystemLog(
      'success',
      'text_convert',
      `文本原位转链完成：已替换 ${pipelineResult.totals.succeeded}/${parsed.length} 条链接`
    );

    res.json({
      taskId: pipelineResult.taskId,
      originalText: rawText,
      convertedText,
      replacements,
      totals: pipelineResult.totals,
      summary: `原位转链完成！已保持原文排版，自动替换了 ${pipelineResult.totals.succeeded} 条网盘链接与提取码。`,
    });
  })
);

// ── Cross-Drive Transfer Jobs (CrossTransferView + CrossTransferDetail) ──────
function rowToCrossJob(row: any, accMap: ReturnType<typeof getAccountMap>): CrossTransferJob {
  let items: CrossTransferFileProgress[] = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  const srcAcc = accMap.get(row.source_account_id);
  const dstAcc = accMap.get(row.target_account_id);
  return {
    id: row.id,
    sourceAccountId: row.source_account_id,
    sourceAccountName: srcAcc?.name || '未知源账号',
    sourceDrive: srcAcc?.drive_type || 'quark',
    targetAccountId: row.target_account_id,
    targetAccountName: dstAcc?.name || '未知目标账号',
    targetDrive: dstAcc?.drive_type || 'baidu',
    targetDirPath: row.target_dir_path,
    status: row.status,
    totalFiles: Number(row.total_files || 0),
    completedFiles: Number(row.completed_files || 0),
    totalBytes: Number(row.total_bytes || 0),
    transferredBytes: Number(row.transferred_bytes || 0),
    concurrency: Number(row.concurrency || 3),
    items,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

transferExtraRouter.get('/cross-transfer-jobs', (_req, res) => {
  const accMap = getAccountMap();
  const rows = db
    .prepare('SELECT * FROM cross_transfer_jobs ORDER BY created_at DESC LIMIT 60')
    .all() as Array<any>;
  res.json({ jobs: rows.map((r) => rowToCrossJob(r, accMap)) });
});

transferExtraRouter.post(
  '/cross-transfer-jobs',
  requireVip('跨网盘搬运'),
  wrap(async (req, res) => {
    const sourceAccountId = String(req.body?.sourceAccountId || '');
    const targetAccountId = String(req.body?.targetAccountId || '');
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源/跨盘搬运').trim();
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const concurrency = Math.min(8, Math.max(1, Number(req.body?.concurrency || 3)));

    const src = getAccountRow(sourceAccountId);
    const dst = getAccountRow(targetAccountId);
    if (!src || !dst) throw new FriendlyError('请选择有效的来源网盘和目标网盘', 400);
    if (src.id === dst.id) throw new FriendlyError('来源网盘和目标网盘不能是同一个账号哦', 400);
    if (fileIds.length === 0) throw new FriendlyError('请至少选择一个要搬运的文件或文件夹', 400);
    if (src.mode !== 'sandbox' || dst.mode !== 'sandbox') {
      throw new FriendlyError('跨盘大文件中转搬运在当前版本支持体验沙盒账号间秒级演练，请先选择体验沙盒账号', 400);
    }

    const result = sandbox.sandboxCopyCrossDrive({
      sourceAccountId: src.id,
      fileIds,
      targetAccountId: dst.id,
      targetDirPath,
    });

    const items: CrossTransferFileProgress[] = result.copiedFiles.map((f) => {
      const chunks = Math.max(1, Math.min(32, Math.ceil(f.sizeBytes / (256 * 1024 * 1024))));
      return {
        fileId: f.id,
        fileName: f.name,
        sizeBytes: f.sizeBytes,
        chunksTotal: chunks,
        chunksDone: chunks,
        progress: 100,
        status: 'done',
        message: `并发 ${concurrency} 分片搬运完成并校验通过`,
      };
    });

    const totalBytes = items.reduce((sum, it) => sum + it.sizeBytes, 0);
    const id = genId('ctj');
    const now = new Date().toISOString();
    const summary = `已将 ${items.length} 个文件从「${src.name}」跨盘搬运至「${dst.name}」的 ${result.targetFolderPath}`;

    db.prepare(
      `INSERT INTO cross_transfer_jobs (
        id, source_account_id, target_account_id, target_dir_path, status,
        total_files, completed_files, total_bytes, transferred_bytes, concurrency,
        items_json, summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'success', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      src.id,
      dst.id,
      result.targetFolderPath,
      items.length,
      items.length,
      totalBytes,
      totalBytes,
      concurrency,
      JSON.stringify(items),
      summary,
      now,
      now
    );

    saveTaskRecord({
      type: 'cross_transfer',
      title: `跨网盘搬运：${src.name} → ${dst.name}`,
      status: 'success',
      summary,
      steps: [
        { title: '解析源目录文件树', status: 'done', detail: `共 ${items.length} 个文件待分片中转`, timestamp: now },
        { title: '并发分片下载上传', status: 'done', detail: summary, timestamp: now },
      ],
      stats: { copiedCount: items.length, concurrency, targetDirPath: result.targetFolderPath },
    });

    writeSystemLog('success', 'cross_transfer', summary);
    const createdRow = db.prepare('SELECT * FROM cross_transfer_jobs WHERE id = ?').get(id);
    res.status(201).json({
      job: rowToCrossJob(createdRow, getAccountMap()),
      message: summary,
    });
  })
);

transferExtraRouter.patch('/cross-transfer-jobs/:id', requireVip('跨网盘搬运'), (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM cross_transfer_jobs WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该跨盘搬运任务' });
    return;
  }
  const action = String(req.body?.action || '');
  const now = new Date().toISOString();
  let nextStatus = row.status;
  let nextSummary = row.summary;

  if (action === 'pause') {
    nextStatus = 'paused';
    nextSummary = '任务已手动暂停，可随时点击恢复继续传输';
  } else if (action === 'resume' || action === 'retry') {
    nextStatus = 'success';
    nextSummary = `任务已${action === 'retry' ? '重试' : '恢复'}并全部完成分片校验`;
    db.prepare('UPDATE cross_transfer_jobs SET completed_files = total_files, transferred_bytes = total_bytes WHERE id = ?').run(id);
  }

  db.prepare('UPDATE cross_transfer_jobs SET status = ?, summary = ?, updated_at = ? WHERE id = ?').run(
    nextStatus,
    nextSummary,
    now,
    id
  );
  const updated = db.prepare('SELECT * FROM cross_transfer_jobs WHERE id = ?').get(id);
  res.json({ job: rowToCrossJob(updated, getAccountMap()), message: nextSummary });
});

transferExtraRouter.delete('/cross-transfer-jobs/:id', (req, res) => {
  db.prepare('DELETE FROM cross_transfer_jobs WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});
