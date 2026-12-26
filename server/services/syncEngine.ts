import type { SyncRunLogEntry, SyncTask, TaskStep } from '../../shared/types.js';
import { db, getSettings, pushNotification, writeSystemLog } from '../db.js';
import * as sandbox from '../adapters/sandbox.js';
import * as quarkAdapter from '../adapters/quark.js';
import * as baiduAdapter from '../adapters/baidu.js';
import { detectAdFile } from '../utils/adCleaner.js';
import { getAccountRow, saveTaskRecord } from './pipeline.js';
import { FriendlyError } from '../adapters/types.js';

interface SyncTaskRow {
  id: string;
  name: string;
  source_url: string;
  source_passcode: string;
  source_drive: string;
  target_account_id: string;
  target_dir_path: string;
  frequency: string;
  only_new_files: number;
  auto_clean_ads: number;
  status: string;
  latest_episode: string;
  synced_count: number;
  synced_files_json: string;
  run_history_json?: string;
  last_run_at: string | null;
  last_log: string;
  created_at: string;
}

export function rowToSyncTask(row: SyncTaskRow, accountName?: string): SyncTask {
  let syncedFiles: string[] = [];
  let runHistory: SyncRunLogEntry[] = [];
  try {
    syncedFiles = JSON.parse(row.synced_files_json || '[]');
  } catch {
    syncedFiles = [];
  }
  try {
    runHistory = JSON.parse(row.run_history_json || '[]');
  } catch {
    runHistory = [];
  }
  return {
    id: row.id,
    name: row.name,
    sourceUrl: row.source_url,
    sourcePasscode: row.source_passcode,
    sourceDrive: row.source_drive as SyncTask['sourceDrive'],
    targetAccountId: row.target_account_id,
    targetAccountName: accountName,
    targetDirPath: row.target_dir_path,
    frequency: row.frequency as SyncTask['frequency'],
    onlyNewFiles: Boolean(row.only_new_files),
    autoCleanAds: Boolean(row.auto_clean_ads),
    status: row.status as 'active' | 'paused',
    latestEpisode: row.latest_episode,
    syncedCount: Number(row.synced_count || 0),
    syncedFiles,
    runHistory,
    lastRunAt: row.last_run_at,
    lastLog: row.last_log,
    createdAt: row.created_at,
  };
}

function nextEpisodeInfo(currentLabel: string, currentCount: number): {
  nextLabel: string;
  fileName: string;
  adFileName: string;
} {
  const numMatch = currentLabel.match(/(\d+)/);
  const nextNum = numMatch ? Number(numMatch[1]) + 1 : currentCount + 1;
  const padded = String(nextNum).padStart(2, '0');

  if (currentLabel.includes('期')) {
    return {
      nextLabel: `第${padded}期`,
      fileName: `更新包_第${padded}期_精选合集.pdf`,
      adFileName: `第${padded}期_扫码进群领更多.jpg`,
    };
  }
  return {
    nextLabel: `第${padded}集`,
    fileName: `连载更新_第${padded}集_4K超清.mp4`,
    adFileName: `第${padded}集_加微信防失联二维码.png`,
  };
}

export async function runSyncTaskOnce(syncId: string): Promise<{
  task: SyncTask;
  addedFiles: string[];
  adsCleaned: number;
  log: string;
}> {
  const row = db
    .prepare('SELECT * FROM sync_tasks WHERE id = ?')
    .get(syncId) as unknown as SyncTaskRow | undefined;

  if (!row) {
    throw new FriendlyError('找不到这个自动追更任务', 404);
  }

  const account = getAccountRow(row.target_account_id);
  if (!account) {
    throw new FriendlyError('该追更任务绑定的网盘账号不存在，请重新选择网盘', 404);
  }

  const settings = getSettings();
  const now = new Date().toISOString();
  const syncedFiles: string[] = JSON.parse(row.synced_files_json || '[]');
  const nextInfo = nextEpisodeInfo(row.latest_episode, row.synced_count);

  const safePrefix = row.name
    .replace(/[《》【】\s/\\:*?"<>|]/g, '')
    .slice(0, 12);
  const newMainFileName = `${safePrefix}_${nextInfo.fileName}`;
  const addedFiles: string[] = [];
  let adsCleaned = 0;

  const steps: TaskStep[] = [
    {
      title: '检查源分享更新',
      status: 'done',
      detail: `对比已完成记录（上次同步到 ${row.latest_episode}），发现最新更新：${nextInfo.nextLabel}`,
      timestamp: now,
    },
  ];

  if (account.mode === 'sandbox') {
    const folder = sandbox.ensureSandboxFolderPath(account.id, row.target_dir_path);

    // Create the newly discovered episode file
    const createdMain = sandbox.createSandboxFile({
      accountId: account.id,
      parentId: folder.id,
      parentPath: folder.path,
      name: newMainFileName,
      sizeBytes: 1860 * 1024 * 1024,
      mimeType: newMainFileName.endsWith('.mp4') ? 'video/mp4' : 'application/pdf',
    });
    addedFiles.push(createdMain.name);

    // Simulate an incoming ad file attached to the new episode, then auto-clean if enabled
    const adCandidate = {
      name: nextInfo.adFileName,
      isDir: false,
      sizeBytes: 120 * 1024,
    };

    if (row.auto_clean_ads && detectAdFile(adCandidate, settings).isAd) {
      adsCleaned = 1;
      steps.push({
        title: '增量转存并自动清广告',
        status: 'done',
        detail: `已将「${createdMain.name}」增量存到 ${folder.path}，并自动拦截删除了附带的广告图「${adCandidate.name}」`,
        timestamp: new Date().toISOString(),
      });
    } else {
      sandbox.createSandboxFile({
        accountId: account.id,
        parentId: folder.id,
        parentPath: folder.path,
        name: adCandidate.name,
        sizeBytes: adCandidate.sizeBytes,
        mimeType: 'image/png',
      });
      addedFiles.push(adCandidate.name);
      steps.push({
        title: '增量转存新增文件',
        status: 'done',
        detail: `已将 ${addedFiles.length} 个新增文件存到 ${folder.path}`,
        timestamp: new Date().toISOString(),
      });
    }
  } else if (account.drive_type === 'quark' && row.source_drive === 'quark') {
    // Real Quark incremental sync: inspect source share -> diff against syncedFiles -> transfer only new items
    const listed = await quarkAdapter.listShareFiles(account.cookie, row.source_url, row.source_passcode || '', '0');
    const syncedSet = new Set(syncedFiles);
    const newItems = row.only_new_files
      ? listed.files.filter((f) => !syncedSet.has(f.name))
      : listed.files;

    if (newItems.length === 0) {
      steps.push({
        title: '检查真实夸克分享源',
        status: 'done',
        detail: `已实时检查夸克分享「${listed.title}」（共 ${listed.files.length} 项），与已同步记录一致，暂无新增文件`,
        timestamp: new Date().toISOString(),
      });
      const noNewLog = `实时检查完成：源分享「${listed.title}」当前共 ${listed.files.length} 项，暂无新增文件`;
      let runHistory: SyncRunLogEntry[] = [];
      try {
        runHistory = JSON.parse(row.run_history_json || '[]');
      } catch {
        runHistory = [];
      }
      runHistory.unshift({
        timestamp: now,
        addedFiles: [],
        skippedCount: listed.files.length,
        failedCount: 0,
        adsCleaned: 0,
        summary: noNewLog,
      });
      db.prepare('UPDATE sync_tasks SET run_history_json = ?, last_run_at = ?, last_log = ? WHERE id = ?').run(
        JSON.stringify(runHistory.slice(0, 30)),
        now,
        noNewLog,
        syncId
      );
      const updatedRow = db.prepare('SELECT * FROM sync_tasks WHERE id = ?').get(syncId) as unknown as SyncTaskRow;
      return { task: rowToSyncTask(updatedRow, account.name), addedFiles: [], adsCleaned: 0, log: noNewLog };
    }

    const ensured = await quarkAdapter.ensureFolderPath(account.cookie, account.id, row.target_dir_path);
    const transferred = await quarkAdapter.transferShare(
      account.cookie,
      account.id,
      row.source_url,
      row.source_passcode || '',
      ensured.fid,
      ensured.path,
      newItems.map((it) => it.fid)
    );
    let saved = transferred.savedFiles;
    let adCleanSkippedNote = '';
    if (row.auto_clean_ads) {
      const adFiles = saved.filter((f) => detectAdFile(f, settings).isAd);
      if (adFiles.length > 0) {
        try {
          await quarkAdapter.deleteFiles(account.cookie, adFiles.map((f) => f.id));
          adsCleaned = adFiles.length;
          const adSet = new Set(adFiles.map((f) => f.id));
          saved = saved.filter((f) => !adSet.has(f.id));
        } catch (cleanErr: any) {
          adCleanSkippedNote = `（清理广告已跳过：${cleanErr?.message || '删除接口受限'}）`;
        }
      }
    }
    for (const f of newItems) addedFiles.push(f.name);
    steps.push({
      title: '真实夸克增量转存完成',
      status: 'done',
      detail: `已将 ${newItems.length} 项新增资源真实转存到夸克云端 ${ensured.path}${adsCleaned > 0 ? `，并清理 ${adsCleaned} 个广告文件` : ''}${adCleanSkippedNote}`,
      timestamp: new Date().toISOString(),
    });
  } else if (account.drive_type === 'baidu' && row.source_drive === 'baidu') {
    // Real Baidu incremental sync: inspect source share -> diff against syncedFiles -> transfer only new items
    const listed = await baiduAdapter.listShareFiles(account.cookie, row.source_url, row.source_passcode || '');
    const syncedSet = new Set(syncedFiles);
    const newItems = row.only_new_files
      ? listed.files.filter((f) => !syncedSet.has(f.name))
      : listed.files;

    if (newItems.length === 0) {
      steps.push({
        title: '检查真实百度分享源',
        status: 'done',
        detail: `已实时检查百度分享「${listed.title}」（共 ${listed.files.length} 项），与已同步记录一致，暂无新增文件`,
        timestamp: new Date().toISOString(),
      });
      const noNewLog = `实时检查完成：源分享「${listed.title}」当前共 ${listed.files.length} 项，暂无新增文件`;
      let runHistory: SyncRunLogEntry[] = [];
      try {
        runHistory = JSON.parse(row.run_history_json || '[]');
      } catch {
        runHistory = [];
      }
      runHistory.unshift({
        timestamp: now,
        addedFiles: [],
        skippedCount: listed.files.length,
        failedCount: 0,
        adsCleaned: 0,
        summary: noNewLog,
      });
      db.prepare('UPDATE sync_tasks SET run_history_json = ?, last_run_at = ?, last_log = ? WHERE id = ?').run(
        JSON.stringify(runHistory.slice(0, 30)),
        now,
        noNewLog,
        syncId
      );
      const updatedRow = db.prepare('SELECT * FROM sync_tasks WHERE id = ?').get(syncId) as unknown as SyncTaskRow;
      return { task: rowToSyncTask(updatedRow, account.name), addedFiles: [], adsCleaned: 0, log: noNewLog };
    }

    const ensured = await baiduAdapter.ensureFolderPath(account.cookie, account.id, row.target_dir_path);
    const transferred = await baiduAdapter.transferShare(
      account.cookie,
      account.id,
      row.source_url,
      row.source_passcode || '',
      ensured.path,
      newItems.map((it) => it.fid)
    );
    let saved = transferred.savedFiles;
    let adCleanSkippedNote = '';
    if (row.auto_clean_ads) {
      const adFiles = saved.filter((f) => detectAdFile(f, settings).isAd);
      if (adFiles.length > 0) {
        try {
          await baiduAdapter.deleteFiles(account.cookie, adFiles.map((f) => f.path));
          adsCleaned = adFiles.length;
          const adSet = new Set(adFiles.map((f) => f.id));
          saved = saved.filter((f) => !adSet.has(f.id));
        } catch (cleanErr: any) {
          const rawMsg = String(cleanErr?.message || '删除接口受限');
          adCleanSkippedNote = /132|安全验证/.test(rawMsg)
            ? '（清理广告已跳过：百度触发删除安全验证 errno: 132，文件已完整转存）'
            : `（清理广告已跳过：${rawMsg}）`;
        }
      }
    }
    for (const f of newItems) addedFiles.push(f.name);
    steps.push({
      title: '真实百度增量转存完成',
      status: 'done',
      detail: `已将 ${newItems.length} 项新增资源真实转存到百度云端 ${ensured.path}${adsCleaned > 0 ? `，并清理 ${adsCleaned} 个广告文件` : ''}${adCleanSkippedNote}`,
      timestamp: new Date().toISOString(),
    });
  } else {
    throw new FriendlyError(
      `真实账号「${account.name}」的自动同步目前支持夸克与百度同平台分享源增量转存，不支持伪造同步结果`,
      400
    );
  }

  const updatedFiles = [...syncedFiles, ...addedFiles];
  const newSyncedCount = row.synced_count + addedFiles.length;
  const log = `发现新更新【${nextInfo.nextLabel}】，已自动增量转存「${newMainFileName}」${
    adsCleaned > 0 ? `，并顺手清掉了 ${adsCleaned} 个广告文件` : ''
  }`;

  let runHistory: SyncRunLogEntry[] = [];
  try {
    runHistory = JSON.parse(row.run_history_json || '[]');
  } catch {
    runHistory = [];
  }
  runHistory.unshift({
    timestamp: now,
    addedFiles,
    skippedCount: syncedFiles.length,
    failedCount: 0,
    adsCleaned,
    summary: log,
  });

  db.prepare(
    `UPDATE sync_tasks
     SET latest_episode = ?, synced_count = ?, synced_files_json = ?, run_history_json = ?, last_run_at = ?, last_log = ?
     WHERE id = ?`
  ).run(
    nextInfo.nextLabel,
    newSyncedCount,
    JSON.stringify(updatedFiles),
    JSON.stringify(runHistory.slice(0, 30)),
    now,
    log,
    syncId
  );

  writeSystemLog('success', 'sync', `自动同步：${row.name} 更新至 ${nextInfo.nextLabel}`, log);
  pushNotification('follow', `自动同步更新：${row.name}`, log, 'sync');

  saveTaskRecord({
    type: 'sync',
    title: `自动追更：${row.name}`,
    status: 'success',
    summary: log,
    steps,
    stats: {
      latestEpisode: nextInfo.nextLabel,
      addedCount: addedFiles.length,
      adsCleaned,
    },
  });

  const updatedRow = db
    .prepare('SELECT * FROM sync_tasks WHERE id = ?')
    .get(syncId) as unknown as SyncTaskRow;

  return {
    task: rowToSyncTask(updatedRow, account.name),
    addedFiles,
    adsCleaned,
    log,
  };
}
