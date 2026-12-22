import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  DriveType,
  TextConvertReplacement,
  TransferRecord,
} from '../../shared/types.js';
import { db, getSettings, writeSystemLog } from '../db.js';
import { DRIVE_NAMES, parseLinksFromText } from '../utils/linkParser.js';
import { FriendlyError } from '../adapters/types.js';
import { runFourInOnePipeline } from '../services/pipeline.js';
import {
  controlCrossTransferJob,
  deleteCrossTransferJob,
  getCrossTransferJobById,
  listCrossTransferJobs,
  startCrossTransferJob,
} from '../services/crossTransferEngine.js';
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

export function resolvePathTemplate(template: string, category: string, folderName: string): string {
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const safeFolder = (folderName || '未命名资源').replace(/[\\/:*?"<>|]/g, '').slice(0, 28);
  const safeCategory = (category || '默认分类').replace(/[\\/:*?"<>|]/g, '').slice(0, 20);
  const raw = (template || '').trim() || '/我的推广资源';
  const replaced = raw
    .replace(/\{YYYY-MM-DD\}/g, `${yyyy}-${mm}-${dd}`)
    .replace(/\{YYYY-MM\}/g, `${yyyy}-${mm}`)
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{分类\}/g, safeCategory)
    .replace(/\{原文件夹名\}/g, safeFolder)
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/');
  if (replaced === '/') return '/';
  const withLead = replaced.startsWith('/') ? replaced : `/${replaced}`;
  return withLead.replace(/\/+$/, '') || '/';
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
    const targetDirId = String(req.body?.targetDirId || '').trim();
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

    // Preserve user's chosen directory path (including single-level paths like `/来自：分享`) without truncation!
    const hasPlaceholder = /\{(?:YYYY-MM-DD|YYYY-MM|YYYY|分类|原文件夹名)\}/.test(pathTemplate);
    const resolvedDir = resolvePathTemplate(pathTemplate, category, parsed[0]?.label || '批量资源');

    const result = await runFourInOnePipeline({
      links: parsed.map((p) => ({
        url: p.url,
        passcode: p.passcode,
        driveType: p.driveType,
        label: p.label,
      })),
      targetAccountId,
      targetDirPath: resolvedDir,
      targetDirId: !hasPlaceholder && targetDirId ? targetDirId : undefined,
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

function formatReplacementUrl(
  oldUrl: string,
  newUrl: string,
  newPasscode: string,
  keepPasscodeFormat: boolean
): string {
  if (!keepPasscodeFormat || !newPasscode) return newUrl;
  const hadEmbeddedPwd = /[?&](?:pwd|password|code)=[A-Za-z0-9]{4,8}/i.test(oldUrl);
  if (!hadEmbeddedPwd) return newUrl;
  try {
    const parsed = new URL(newUrl);
    parsed.searchParams.set('pwd', newPasscode);
    return parsed.toString();
  } catch {
    return newUrl.includes('?') ? `${newUrl}&pwd=${newPasscode}` : `${newUrl}?pwd=${newPasscode}`;
  }
}

// ── TextConvert: In-Place Copy Link Replacement ──────────────────────────────
transferExtraRouter.post(
  '/text-convert',
  requireVip('文本原位转链'),
  wrap(async (req, res) => {
    const rawText = String(req.body?.rawText || '');
    const targetAccountId = String(req.body?.targetAccountId || '');
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源/文本转链').trim();
    const targetDirId = String(req.body?.targetDirId || '').trim();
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
      targetDirId: targetDirId || undefined,
      autoMatchPlatform: false,
      options: { cleanAds, insertPromo, cleanRename, createShare: true, sharePasscode },
    });

    // Replace each source URL (and its trailing or embedded ?pwd= passcode if any) in-place while preserving exact text layout!
    let convertedText = rawText;
    const replacements: TextConvertReplacement[] = [];

    for (let i = 0; i < parsed.length; i++) {
      const src = parsed[i];
      const resItem = pipelineResult.items[i];
      if (!resItem) continue;

      const isSucceeded = resItem.status === 'success' && Boolean(resItem.newShareUrl);
      const effectiveNewUrl = isSucceeded && resItem.newShareUrl
        ? formatReplacementUrl(src.url, resItem.newShareUrl, resItem.newPasscode, keepPasscodeFormat)
        : null;

      replacements.push({
        title: resItem.title,
        driveType: src.driveType,
        driveName: DRIVE_NAMES[src.driveType] || src.driveName || '网盘',
        oldUrl: src.url,
        newUrl: effectiveNewUrl,
        oldPasscode: src.passcode,
        newPasscode: resItem.newPasscode,
        status: isSucceeded ? 'succeeded' : 'failed',
        message: isSucceeded
          ? resItem.message || '已成功转存并原位替换'
          : resItem.message || '转存建链失败',
      });

      if (isSucceeded && effectiveNewUrl) {
        const escapedUrl = src.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const urlRe = new RegExp(escapedUrl, 'g');
        convertedText = convertedText.replace(urlRe, effectiveNewUrl);

        if (keepPasscodeFormat && src.passcode && resItem.newPasscode && src.passcode !== resItem.newPasscode) {
          const escapedNewUrl = effectiveNewUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pwdRe = new RegExp(
            `(${escapedNewUrl}[^\\n]{0,24}?(?:提取码|访问码|密码|口令|pwd|code)[：:\\s=]*)${src.passcode}`,
            'gi'
          );
          convertedText = convertedText.replace(pwdRe, `$1${resItem.newPasscode}`);
        }
      }
    }

    const succeededCount = replacements.filter((r) => r.status === 'succeeded').length;
    const failedCount = replacements.filter((r) => r.status === 'failed').length;
    const topStatus: 'success' | 'partial' | 'failed' =
      succeededCount === 0 ? 'failed' : failedCount > 0 ? 'partial' : 'success';

    // Only tag successful transfer records as text_convert
    if (succeededCount > 0) {
      db.prepare(
        "UPDATE transfer_records SET mode = 'text_convert' WHERE id IN (SELECT id FROM transfer_records ORDER BY created_at DESC LIMIT ?)"
      ).run(succeededCount);
    }

    const firstFailureMsg = replacements.find((r) => r.status === 'failed')?.message || '';
    const summary =
      topStatus === 'success'
        ? `原位转链完成！已保持原文排版，成功替换 ${succeededCount}/${parsed.length} 条网盘链接与提取码。`
        : topStatus === 'partial'
        ? `部分转链完成：成功替换 ${succeededCount}/${parsed.length} 条链接，另有 ${failedCount} 条失败（失败链接已保留原样，请查看下方原因）。`
        : `原位转链失败：0/${parsed.length} 条链接替换成功，原文未做变更。${firstFailureMsg ? `原因：${firstFailureMsg}` : '请查看下方失败明细。'}`;

    writeSystemLog(
      topStatus === 'success' ? 'success' : topStatus === 'partial' ? 'warn' : 'error',
      'text_convert',
      topStatus === 'failed'
        ? `文本原位转链失败：0/${parsed.length} 条替换成功`
        : `文本原位转链完成：已替换 ${succeededCount}/${parsed.length} 条链接`,
      summary
    );

    res.json({
      taskId: pipelineResult.taskId,
      status: topStatus,
      originalText: rawText,
      convertedText,
      replacements,
      totals: pipelineResult.totals,
      summary,
    });
  })
);

// ── Cross-Drive Transfer Jobs (CrossTransferView + CrossTransferDetail) ──────
transferExtraRouter.get('/cross-transfer-jobs', (_req, res) => {
  res.json({ jobs: listCrossTransferJobs() });
});

transferExtraRouter.get('/cross-transfer-jobs/:id', (req, res) => {
  const job = getCrossTransferJobById(String(req.params.id));
  if (!job) {
    res.status(404).json({ error: '找不到该跨盘搬运任务' });
    return;
  }
  res.json({ job });
});

transferExtraRouter.post(
  '/cross-transfer-jobs',
  requireVip('跨网盘搬运'),
  wrap(async (req, res) => {
    const sourceAccountId = String(req.body?.sourceAccountId || '');
    const targetAccountId = String(req.body?.targetAccountId || '');
    const targetDirPath = String(req.body?.targetDirPath || '/我的推广资源/跨盘搬运').trim();
    const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const sourceItems = Array.isArray(req.body?.sourceItems) ? req.body.sourceItems : undefined;
    const concurrency = Math.min(8, Math.max(1, Number(req.body?.concurrency || 3)));
    const waitForCompletion = Boolean(req.body?.waitForCompletion);

    const { job, message } = await startCrossTransferJob({
      sourceAccountId,
      targetAccountId,
      targetDirPath,
      fileIds,
      sourceItems,
      concurrency,
      waitForCompletion,
    });

    res.status(201).json({ job, message });
  })
);

transferExtraRouter.patch(
  '/cross-transfer-jobs/:id',
  requireVip('跨网盘搬运'),
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const action = String(req.body?.action || '') as 'pause' | 'resume' | 'retry';
    if (action !== 'pause' && action !== 'resume' && action !== 'retry') {
      throw new FriendlyError('无效的任务操作类型', 400);
    }
    const waitForCompletion = Boolean(req.body?.waitForCompletion);
    const { job, message } = await controlCrossTransferJob(id, action, { waitForCompletion });
    res.json({ job, message });
  })
);

transferExtraRouter.delete('/cross-transfer-jobs/:id', (req, res) => {
  deleteCrossTransferJob(String(req.params.id));
  res.json({ ok: true });
});
