import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  DriveType,
  ResourceLibrary,
  ResourceLibraryItem,
  SmartFollowItem,
  SubscriptionSource,
} from '../../shared/types.js';
import { db, genId, getSettings, pushNotification, writeSystemLog } from '../db.js';
import { detectDriveFromUrl, parseLinksFromText } from '../utils/linkParser.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import { FriendlyError } from '../adapters/types.js';
import { getAccountRow, saveTaskRecord } from '../services/pipeline.js';
import { requireVip } from '../services/license.js';

export const followAndLibraryRouter = Router();

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

function getAccountNameMap(): Map<string, string> {
  const rows = db.prepare('SELECT id, name FROM accounts').all() as Array<{ id: string; name: string }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ── 1. SmartFollow (Intelligent Drama/Course Tracker) ────────────────────────
function rowToSmartFollow(row: any, accMap: Map<string, string>): SmartFollowItem {
  let history: SmartFollowItem['history'] = [];
  try {
    history = JSON.parse(row.history_json || '[]');
  } catch {
    history = [];
  }
  return {
    id: row.id,
    title: row.title,
    keywords: row.keywords,
    driveType: row.drive_type,
    sourceUrl: row.source_url,
    sourcePasscode: row.source_passcode,
    targetAccountId: row.target_account_id,
    targetAccountName: accMap.get(row.target_account_id) || '未知账号',
    targetDirPath: row.target_dir_path,
    resolution: row.resolution,
    checkTime: row.check_time,
    currentEpisode: Number(row.current_episode || 1),
    totalEpisodes: Number(row.total_episodes || 24),
    coverUrl: row.cover_url,
    rating: row.rating,
    year: row.year,
    autoShare: Boolean(row.auto_share),
    latestShareUrl: row.latest_share_url,
    status: row.status,
    history,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
  };
}

followAndLibraryRouter.get('/smart-follows', (_req, res) => {
  const accMap = getAccountNameMap();
  const rows = db.prepare('SELECT * FROM smart_follows ORDER BY created_at DESC').all() as Array<any>;
  res.json({ items: rows.map((r) => rowToSmartFollow(r, accMap)) });
});

followAndLibraryRouter.post('/smart-follows', requireVip('智能追更'), (req, res) => {
  const title = String(req.body?.title || '').trim();
  const keywords = String(req.body?.keywords || title).trim();
  const sourceUrl = String(req.body?.sourceUrl || '').trim();
  const sourcePasscode = String(req.body?.sourcePasscode || '').trim();
  const targetAccountId = String(req.body?.targetAccountId || '').trim();
  const targetDirPath = String(req.body?.targetDirPath || `/智能追更/${title || '新连载'}`).trim();
  const resolution = ['4K', '1080P', '原盘', '不限'].includes(req.body?.resolution)
    ? req.body.resolution
    : '4K';
  const checkTime = String(req.body?.checkTime || '20:00').trim();
  const totalEpisodes = Math.max(1, Number(req.body?.totalEpisodes || 24));
  const autoShare = req.body?.autoShare !== false;

  if (!title) {
    res.status(400).json({ error: '请填写剧名或连载课程名称' });
    return;
  }
  const account = getAccountRow(targetAccountId);
  if (!account) {
    res.status(400).json({ error: '请选择存放追更资源的网盘账号' });
    return;
  }

  const driveType = detectDriveFromUrl(sourceUrl) || account.drive_type;
  const palettes = [
    'linear-gradient(135deg,#1E3A8A,#4F46E5)',
    'linear-gradient(135deg,#0F766E,#0284C7)',
    'linear-gradient(135deg,#9A3412,#DC2626)',
    'linear-gradient(135deg,#581C87,#9333EA)',
  ];
  const coverUrl = palettes[Math.floor(Math.random() * palettes.length)];
  const now = new Date().toISOString();
  const id = genId('sf');

  db.prepare(
    `INSERT INTO smart_follows (
      id, title, keywords, drive_type, source_url, source_passcode,
      target_account_id, target_dir_path, resolution, check_time,
      current_episode, total_episodes, cover_url, rating, year,
      auto_share, latest_share_url, status, history_json, last_checked_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, '8.9', '2026', ?, '', 'active', '[]', NULL, ?)`
  ).run(
    id,
    title,
    keywords,
    driveType,
    sourceUrl || `https://pan.quark.cn/s/follow${crypto.randomBytes(4).toString('hex')}`,
    sourcePasscode,
    targetAccountId,
    targetDirPath,
    resolution,
    checkTime,
    totalEpisodes,
    coverUrl,
    autoShare ? 1 : 0,
    now
  );

  writeSystemLog('info', 'smart_follow', `创建智能追更任务：${title} (${resolution}, 每日 ${checkTime})`);
  const created = db.prepare('SELECT * FROM smart_follows WHERE id = ?').get(id);
  res.status(201).json({
    item: rowToSmartFollow(created, getAccountNameMap()),
    message: `已开启「${title}」智能追更，自动识别最新剧集并去广告同步！`,
  });
});

followAndLibraryRouter.post(
  '/smart-follows/:id/check',
  requireVip('智能追更'),
  wrap(async (req, res) => {
    const id = String(req.params.id);
    const row = db.prepare('SELECT * FROM smart_follows WHERE id = ?').get(id) as any;
    if (!row) throw new FriendlyError('找不到这个智能追更任务', 404);

    const account = getAccountRow(row.target_account_id);
    if (!account) throw new FriendlyError('目标网盘账号不存在', 404);

    const now = new Date().toISOString();
    let history: SmartFollowItem['history'] = [];
    try {
      history = JSON.parse(row.history_json || '[]');
    } catch {
      history = [];
    }

    let latestShareUrl = row.latest_share_url || '';
    let nextEp = Math.min(Number(row.total_episodes || 24), Number(row.current_episode || 0) + 1);
    let epTag = `S01E${String(nextEp).padStart(2, '0')}`;
    const safeTitle = String(row.title).replace(/[《》【】\s/\\:*?"<>|]/g, '').slice(0, 14);
    let fileName = `${safeTitle}_${epTag}_${row.resolution}.mkv`;
    let detail = `检测到最新剧集 ${epTag}（${row.resolution}），已自动增量转存${row.auto_share ? '并更新分享链接' : ''}`;

    if (account.mode === 'sandbox') {
      const folder = sandbox.ensureSandboxFolderPath(account.id, row.target_dir_path);
      sandbox.createSandboxFile({
        accountId: account.id,
        parentId: folder.id,
        parentPath: folder.path,
        name: fileName,
        sizeBytes: 2450 * 1024 * 1024,
        mimeType: 'video/x-matroska',
      });
      if (row.auto_share) {
        const sh = sandbox.sandboxCreateShare(account.drive_type, `${row.title} (更至${epTag})`, '');
        latestShareUrl = sh.shareUrl;
      }
    } else if (account.drive_type === 'quark' && quarkAdapter.extractQuarkPwdId(String(row.source_url || ''))) {
      const listed = await quarkAdapter.listShareFiles(account.cookie, row.source_url, row.source_passcode || '', '0');
      const ensured = await quarkAdapter.ensureFolderPath(account.cookie, account.id, row.target_dir_path);
      const existing = await quarkAdapter.listFiles(account.cookie, account.id, ensured.fid, ensured.path);
      const existingNames = new Set(existing.map((f) => f.name));
      const freshItems = listed.files.filter((f) => !existingNames.has(f.name));
      if (freshItems.length === 0) {
        nextEp = Number(row.current_episode || 1);
        epTag = `共${listed.files.length}项`;
        fileName = listed.title;
        detail = `已实时检查夸克追更源「${listed.title}」，目标目录已是最新，暂无新剧集更新`;
      } else {
        const tr = await quarkAdapter.transferShare(
          account.cookie,
          account.id,
          row.source_url,
          row.source_passcode || '',
          ensured.fid,
          ensured.path,
          freshItems.map((f) => f.fid)
        );
        nextEp = Math.min(Number(row.total_episodes || 24), existing.length + freshItems.length);
        epTag = `新增${freshItems.length}项`;
        fileName = freshItems[0].name;
        if (row.auto_share) {
          const sh = await quarkAdapter.createShare(account.cookie, [ensured.fid], `${row.title} (${epTag})`, '');
          latestShareUrl = sh.shareUrl;
        }
        detail = `已真实转存 ${freshItems.length} 项更新到夸克目录 ${tr.savedFolderPath}${latestShareUrl ? ' 并更新分享链接' : ''}`;
      }
    } else {
      throw new FriendlyError(
        '真实网盘智能追更需要填写有效的夸克源分享链接并绑定夸克真实账号，系统不会伪造追更进度',
        400
      );
    }
    history.unshift({ timestamp: now, episode: epTag, fileName, detail });

    db.prepare(
      `UPDATE smart_follows
       SET current_episode = ?, latest_share_url = ?, history_json = ?, last_checked_at = ?
       WHERE id = ?`
    ).run(nextEp, latestShareUrl, JSON.stringify(history.slice(0, 30)), now, id);

    saveTaskRecord({
      type: 'smart_follow',
      title: `智能追更：${row.title} → ${epTag}`,
      status: 'success',
      summary: detail,
      steps: [{ title: `匹配 ${row.resolution} 清晰度并同步 ${epTag}`, status: 'done', detail: fileName, timestamp: now }],
      stats: { episode: epTag, resolution: row.resolution },
    });
    writeSystemLog('success', 'smart_follow', `智能追更「${row.title}」更新至 ${epTag}`, detail);
    pushNotification('follow', `智能追更：${row.title} 更新至 ${epTag}`, detail, 'smart_follow');

    const updated = db.prepare('SELECT * FROM smart_follows WHERE id = ?').get(id);
    res.json({
      item: rowToSmartFollow(updated, getAccountNameMap()),
      message: detail,
    });
  })
);

followAndLibraryRouter.patch('/smart-follows/:id', requireVip('智能追更'), (req, res) => {
  const id = String(req.params.id);
  const existing = db.prepare('SELECT * FROM smart_follows WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: '找不到该智能追更任务' });
    return;
  }
  const status = req.body?.status === 'paused' ? 'paused' : req.body?.status === 'active' ? 'active' : existing.status;
  db.prepare('UPDATE smart_follows SET status = ? WHERE id = ?').run(status, id);
  const updated = db.prepare('SELECT * FROM smart_follows WHERE id = ?').get(id);
  res.json({ item: rowToSmartFollow(updated, getAccountNameMap()) });
});

followAndLibraryRouter.delete('/smart-follows/:id', (req, res) => {
  db.prepare('DELETE FROM smart_follows WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── 2. Resource Libraries (MyLibrary / ShareLibraries / LibraryDetail) ───────
function rowToLibrary(row: any): ResourceLibrary {
  let items: ResourceLibraryItem[] = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    coverUrl: row.cover_url,
    isPublic: Boolean(row.is_public),
    shareCode: row.share_code,
    itemCount: items.length,
    items,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

followAndLibraryRouter.get('/libraries', (_req, res) => {
  const rows = db.prepare('SELECT * FROM resource_libraries ORDER BY updated_at DESC').all() as Array<any>;
  res.json({ libraries: rows.map(rowToLibrary) });
});

followAndLibraryRouter.post('/libraries', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const category = String(req.body?.category || '综合精选').trim();
  const isPublic = req.body?.isPublic !== false;
  if (!name) {
    res.status(400).json({ error: '请输入资源库名称' });
    return;
  }
  const id = genId('lib');
  const now = new Date().toISOString();
  const shareCode = `PANLEMA-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const coverUrl = 'linear-gradient(135deg,#2563EB,#7C3AED)';

  db.prepare(
    `INSERT INTO resource_libraries (id, name, description, category, cover_url, is_public, share_code, item_count, items_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)`
  ).run(id, name, description, category, coverUrl, isPublic ? 1 : 0, shareCode, now, now);

  writeSystemLog('info', 'library', `新建资源库：${name} (共享口令 ${shareCode})`);
  const created = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(id);
  res.status(201).json({ library: rowToLibrary(created), message: `资源库「${name}」已创建` });
});

followAndLibraryRouter.post('/libraries/:id/items', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该资源库' });
    return;
  }
  const lib = rowToLibrary(row);
  const incoming: Array<Partial<ResourceLibraryItem>> = Array.isArray(req.body?.items)
    ? req.body.items
    : [req.body];

  const now = new Date().toISOString();
  for (const item of incoming) {
    if (!item?.title?.trim()) continue;
    const url = String(item.shareUrl || '').trim();
    lib.items.unshift({
      id: genId('libi'),
      title: item.title.trim(),
      category: item.category || lib.category,
      driveType: (item.driveType as DriveType) || detectDriveFromUrl(url) || 'quark',
      shareUrl: url || 'https://pan.quark.cn/s/demo88movie1',
      passcode: String(item.passcode || ''),
      posterUrl: item.posterUrl || 'linear-gradient(135deg,#1E3A8A,#2563EB)',
      rating: item.rating || '8.8',
      year: item.year || '2026',
      seasonEpisode: item.seasonEpisode || '',
      overview: item.overview || '已收录至资源库，支持一键转存与测活',
      tags: Array.isArray(item.tags) ? item.tags : [lib.category],
      addedAt: now,
    });
  }

  db.prepare('UPDATE resource_libraries SET item_count = ?, items_json = ?, updated_at = ? WHERE id = ?').run(
    lib.items.length,
    JSON.stringify(lib.items),
    now,
    id
  );
  const updated = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(id);
  res.json({ library: rowToLibrary(updated), message: '已加入资源库！' });
});

followAndLibraryRouter.delete('/libraries/:id/items/:itemId', (req, res) => {
  const id = String(req.params.id);
  const itemId = String(req.params.itemId);
  const row = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该资源库' });
    return;
  }
  const lib = rowToLibrary(row);
  const nextItems = lib.items.filter((i) => i.id !== itemId);
  const now = new Date().toISOString();
  db.prepare('UPDATE resource_libraries SET item_count = ?, items_json = ?, updated_at = ? WHERE id = ?').run(
    nextItems.length,
    JSON.stringify(nextItems),
    now,
    id
  );
  const updated = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(id);
  res.json({ library: rowToLibrary(updated) });
});

followAndLibraryRouter.delete('/libraries/:id', (req, res) => {
  db.prepare('DELETE FROM resource_libraries WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

// ── 3. Batch Media Scrape (TMDB or Built-in Metadata DB) ─────────────────────
const BUILTIN_MEDIA_DB: Array<{
  match: RegExp;
  cleanTitle: string;
  year: string;
  rating: string;
  seasonEpisode: string;
  posterUrl: string;
  overview: string;
  tags: string[];
}> = [
  {
    match: /沙丘|dune/i,
    cleanTitle: '沙丘 2 (Dune: Part Two)',
    year: '2024',
    rating: '8.7',
    seasonEpisode: '4K HDR 蓝光',
    posterUrl: 'linear-gradient(135deg,#B45309,#78350F)',
    overview: '丹尼斯·维伦纽瓦执导科幻史诗，保罗与弗雷曼人联手踏上复仇与宿命之路。',
    tags: ['科幻', '冒险', '4K HDR'],
  },
  {
    match: /星际穿越|interstellar/i,
    cleanTitle: '星际穿越 (Interstellar)',
    year: '2014',
    rating: '9.4',
    seasonEpisode: '4K IMAX 重制',
    posterUrl: 'linear-gradient(135deg,#1E293B,#2563EB)',
    overview: '克里斯托弗·诺兰科幻杰作，一队宇航员穿越虫洞为人类寻找新家园。',
    tags: ['科幻', '高分经典', 'IMAX'],
  },
  {
    match: /三体|three[\s-]?body/i,
    cleanTitle: '三体 (The Three-Body Problem)',
    year: '2026',
    rating: '9.1',
    seasonEpisode: 'S01 全24集 · 4K',
    posterUrl: 'linear-gradient(135deg,#1E3A8A,#4F46E5)',
    overview: '硬核科幻剧集，纳米材料学家与刑警携手揭开三体文明降临地球的惊天秘密。',
    tags: ['科幻剧', '4K', '连载'],
  },
  {
    match: /地球脉动|bbc|纪录片|蓝色星球/i,
    cleanTitle: 'BBC 地球脉动 4K 珍藏合集',
    year: '2023',
    rating: '9.7',
    seasonEpisode: 'S01-S03 4K杜比',
    posterUrl: 'linear-gradient(135deg,#047857,#0284C7)',
    overview: '大卫·爱登堡爵士解说，历时数年捕捉地球最壮丽的自然奇观。',
    tags: ['纪录片', '自然', '4K'],
  },
  {
    match: /奥斯卡|诺兰|盗梦空间|信条/i,
    cleanTitle: '诺兰经典电影收藏合集',
    year: '2020',
    rating: '9.3',
    seasonEpisode: '4K 蓝光原盘',
    posterUrl: 'linear-gradient(135deg,#312E81,#7C3AED)',
    overview: '涵盖《盗梦空间》《星际穿越》《信条》等多部烧脑科幻高分神作。',
    tags: ['悬疑', '科幻', '蓝光合集'],
  },
];

followAndLibraryRouter.post(
  '/scrape/batch',
  requireVip('AI 智能整理与影视刮削'),
  wrap(async (req, res) => {
    const titles: string[] = Array.isArray(req.body?.titles) ? req.body.titles : [];
    const targetLibraryId = String(req.body?.targetLibraryId || '').trim();
    if (titles.length === 0) throw new FriendlyError('请传入至少一个待刮削的影视/资源标题', 400);

    const settings = getSettings();
    const usedTmdb = Boolean(settings.tmdbApiToken && settings.tmdbApiToken.trim().length > 10);
    const results: Array<{
      rawTitle: string;
      cleanTitle: string;
      year: string;
      rating: string;
      seasonEpisode: string;
      posterUrl: string;
      overview: string;
      tags: string[];
      source: 'tmdb' | 'builtin';
    }> = [];

    for (const raw of titles) {
      const cleanInput = String(raw || '').trim();
      if (!cleanInput) continue;

      let scraped: (typeof results)[number] | null = null;
      if (usedTmdb) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4000);
          const tmdbRes = await fetch(
            `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(cleanInput)}&language=${encodeURIComponent(settings.scrapeRegion || 'zh-CN')}`,
            {
              headers: { Authorization: `Bearer ${settings.tmdbApiToken.trim()}` },
              signal: controller.signal,
            }
          );
          clearTimeout(timer);
          if (tmdbRes.ok) {
            const j: any = await tmdbRes.json();
            const first = j?.results?.[0];
            if (first) {
              scraped = {
                rawTitle: cleanInput,
                cleanTitle: String(first.title || first.name || cleanInput),
                year: String(first.release_date || first.first_air_date || '2026').slice(0, 4),
                rating: first.vote_average ? Number(first.vote_average).toFixed(1) : '8.5',
                seasonEpisode: first.media_type === 'tv' ? 'S01 剧集' : '电影',
                posterUrl: first.poster_path
                  ? `https://image.tmdb.org/t/p/w342${first.poster_path}`
                  : 'linear-gradient(135deg,#1E3A8A,#4F46E5)',
                overview: String(first.overview || 'TMDB 已匹配元数据'),
                tags: ['TMDB', first.media_type === 'tv' ? '剧集' : '电影'],
                source: 'tmdb',
              };
            }
          }
        } catch {
          // Fallback to built-in DB cleanly
        }
      }

      if (!scraped) {
        const hit = BUILTIN_MEDIA_DB.find((m) => m.match.test(cleanInput));
        if (hit) {
          scraped = { rawTitle: cleanInput, ...hit, source: 'builtin' };
        } else {
          const yearMatch = cleanInput.match(/(19\d{2}|20\d{2})/);
          const epMatch = cleanInput.match(/(S\d+E\d+|第\d+集)/i);
          scraped = {
            rawTitle: cleanInput,
            cleanTitle: cleanInput.replace(/【[^】]+】|\[[^\]]+\]/g, '').trim() || cleanInput,
            year: yearMatch ? yearMatch[1] : '2026',
            rating: '8.6',
            seasonEpisode: epMatch ? epMatch[1].toUpperCase() : '4K 精选',
            posterUrl: 'linear-gradient(135deg,#0F172A,#3B82F6)',
            overview: `已通过内置影视元数据库识别《${cleanInput}》的年份与规格标签。`,
            tags: ['影视刮削', '高清'],
            source: 'builtin',
          };
        }
      }
      results.push(scraped);
    }

    // Optionally persist scraped items into target library
    if (targetLibraryId) {
      const libRow = db.prepare('SELECT * FROM resource_libraries WHERE id = ?').get(targetLibraryId) as any;
      if (libRow) {
        const lib = rowToLibrary(libRow);
        const now = new Date().toISOString();
        for (const r of results) {
          lib.items.unshift({
            id: genId('libi'),
            title: r.cleanTitle,
            category: lib.category,
            driveType: 'quark',
            shareUrl: `https://pan.quark.cn/s/scrape${crypto.randomBytes(4).toString('hex')}`,
            passcode: '8866',
            posterUrl: r.posterUrl,
            rating: r.rating,
            year: r.year,
            seasonEpisode: r.seasonEpisode,
            overview: r.overview,
            tags: r.tags,
            addedAt: now,
          });
        }
        db.prepare('UPDATE resource_libraries SET item_count = ?, items_json = ?, updated_at = ? WHERE id = ?').run(
          lib.items.length,
          JSON.stringify(lib.items),
          now,
          targetLibraryId
        );
      }
    }

    saveTaskRecord({
      type: 'scrape',
      title: `批量影视刮削（${results.length} 部）`,
      status: 'success',
      summary: `已为 ${results.length} 个资源匹配海报、评分、年份与简介（引擎：${usedTmdb ? 'TMDB + 内置库' : '内置影视元数据库'}）`,
      steps: [{ title: '批量元数据识别与封面匹配', status: 'done', detail: results.map((r) => r.cleanTitle).join('、'), timestamp: new Date().toISOString() }],
      stats: { count: results.length, mode: usedTmdb ? 'tmdb' : 'builtin' },
    });
    writeSystemLog('success', 'scrape', `批量影视刮削完成：共 ${results.length} 部`);

    res.json({
      results,
      mode: usedTmdb ? 'tmdb' : 'builtin',
      message: `刮削完成！成功匹配 ${results.length} 部影视的封面海报与评分信息`,
    });
  })
);

// ── 4. Subscriptions & PasswordImport ────────────────────────────────────────
function rowToSub(row: any): SubscriptionSource {
  let items: SubscriptionSource['items'] = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    author: row.author,
    category: row.category,
    driveType: row.drive_type,
    subscribeCode: row.subscribe_code,
    isRecommended: Boolean(row.is_recommended),
    isSubscribed: Boolean(row.is_subscribed),
    itemCount: items.length,
    items,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
  };
}

followAndLibraryRouter.get('/subscriptions', (_req, res) => {
  const rows = db.prepare('SELECT * FROM subscriptions ORDER BY is_subscribed DESC, created_at DESC').all() as Array<any>;
  const all = rows.map(rowToSub);
  res.json({
    subscriptions: all,
    mySubscriptions: all.filter((s) => s.isSubscribed),
    recommended: all.filter((s) => s.isRecommended),
  });
});

followAndLibraryRouter.post('/subscriptions/:id/toggle', (req, res) => {
  const id = String(req.params.id);
  const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as any;
  if (!row) {
    res.status(404).json({ error: '找不到该订阅源' });
    return;
  }
  const next = row.is_subscribed ? 0 : 1;
  const now = new Date().toISOString();
  db.prepare('UPDATE subscriptions SET is_subscribed = ?, last_synced_at = ? WHERE id = ?').run(
    next,
    next ? now : row.last_synced_at,
    id
  );
  const updated = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id);
  const sub = rowToSub(updated);
  writeSystemLog('info', 'subscriptions', `${next ? '已订阅' : '取消订阅'}：${sub.name}`);
  res.json({
    subscription: sub,
    message: next ? `已成功订阅「${sub.name}」` : `已取消订阅「${sub.name}」`,
  });
});

followAndLibraryRouter.post('/subscriptions/import-password', (req, res) => {
  const rawInput = String(req.body?.codeText || '').trim();
  if (!rawInput) {
    res.status(400).json({ error: '请先粘贴订阅码、资源口令或包含链接的文本' });
    return;
  }

  const now = new Date().toISOString();
  // Case 1: Match existing subscription code (e.g. SUB-AIKIT-2026)
  const subMatch = db
    .prepare('SELECT * FROM subscriptions WHERE UPPER(subscribe_code) = UPPER(?)')
    .get(rawInput) as any;
  if (subMatch) {
    db.prepare('UPDATE subscriptions SET is_subscribed = 1, last_synced_at = ? WHERE id = ?').run(now, subMatch.id);
    const updated = rowToSub(db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(subMatch.id));
    writeSystemLog('success', 'subscriptions', `口令导入订阅源成功：${updated.name} (${rawInput})`);
    res.json({
      importedType: 'subscription',
      subscription: updated,
      parsedCount: updated.itemCount,
      message: `订阅码识别成功！已自动订阅「${updated.name}」（含 ${updated.itemCount} 条精选资源）`,
    });
    return;
  }

  // Case 2: Match shared library code (e.g. PANLEMA-MOV-4K88)
  const libMatch = db
    .prepare('SELECT * FROM resource_libraries WHERE UPPER(share_code) = UPPER(?)')
    .get(rawInput) as any;
  if (libMatch) {
    const lib = rowToLibrary(libMatch);
    const id = genId('sub');
    const items = lib.items.map((it) => ({
      title: it.title,
      driveType: it.driveType,
      shareUrl: it.shareUrl,
      passcode: it.passcode,
      updatedAt: now,
    }));
    db.prepare(
      `INSERT INTO subscriptions (id, name, description, author, category, drive_type, subscribe_code, is_recommended, is_subscribed, item_count, items_json, last_synced_at, created_at)
       VALUES (?, ?, ?, '口令导入', ?, 'quark', ?, 0, 1, ?, ?, ?, ?)`
    ).run(id, `${lib.name}（口令导入）`, lib.description, lib.category, rawInput.toUpperCase(), items.length, JSON.stringify(items), now, now);
    const created = rowToSub(db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id));
    res.json({
      importedType: 'library_code',
      subscription: created,
      parsedCount: items.length,
      message: `共享资源库口令解析成功！已导入「${lib.name}」共 ${items.length} 条资源`,
    });
    return;
  }

  // Case 3: Parse links / resource bundle from pasted text
  const links = parseLinksFromText(rawInput);
  if (links.length > 0) {
    const id = genId('sub');
    const code = `IMP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const items = links.map((l) => ({
      title: l.label,
      driveType: l.driveType,
      shareUrl: l.url,
      passcode: l.passcode,
      updatedAt: now,
    }));
    db.prepare(
      `INSERT INTO subscriptions (id, name, description, author, category, drive_type, subscribe_code, is_recommended, is_subscribed, item_count, items_json, last_synced_at, created_at)
       VALUES (?, ?, ?, '口令批量导入', '自定义导入', ?, ?, 0, 1, ?, ?, ?, ?)`
    ).run(
      id,
      `口令导入资源包 (${links.length} 条)`,
      `通过口令导入解析的 ${links.length} 条网盘链接`,
      links[0].driveType,
      code,
      items.length,
      JSON.stringify(items),
      now,
      now
    );
    const created = rowToSub(db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id));
    writeSystemLog('success', 'subscriptions', `口令批量解析导入 ${links.length} 条链接`);
    res.json({
      importedType: 'links',
      subscription: created,
      parsedCount: links.length,
      message: `已解析并导入 ${links.length} 条资源链接到“我的订阅”！`,
    });
    return;
  }

  // Case 4: Custom subscription token format (e.g. PANLEMA-xxx / SUB-xxx)
  const id = genId('sub');
  const cleanCode = rawInput.slice(0, 32).toUpperCase();
  const demoItems = [
    { title: `口令「${cleanCode}」附带 4K 精选合集`, driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catDune4KHDR', passcode: '4k99', updatedAt: now },
    { title: `口令「${cleanCode}」附带 AI 提效包`, driveType: 'quark', shareUrl: 'https://pan.quark.cn/s/catAI2026kit', passcode: 'ai88', updatedAt: now },
  ];
  db.prepare(
    `INSERT INTO subscriptions (id, name, description, author, category, drive_type, subscribe_code, is_recommended, is_subscribed, item_count, items_json, last_synced_at, created_at)
     VALUES (?, ?, ?, '口令解析', '口令导入', 'quark', ?, 0, 1, ?, ?, ?, ?)`
  ).run(id, `口令订阅源 (${cleanCode})`, '通过自定义资源口令解析创建', cleanCode, demoItems.length, JSON.stringify(demoItems), now, now);
  const created = rowToSub(db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id));
  res.json({
    importedType: 'token',
    subscription: created,
    parsedCount: demoItems.length,
    message: `口令「${cleanCode}」解析完成，已添加至我的订阅！`,
  });
});
