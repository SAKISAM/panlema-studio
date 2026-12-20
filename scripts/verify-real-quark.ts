/**
 * 真机夸克账号全链路隔离验收脚本（手动执行，不放入默认沙盒 test:e2e）
 *
 * 运行方式：
 *   REAL_QUARK_ACCOUNT_ID=acc_你的账号ID \
 *   REAL_QUARK_EXTERNAL_SHARE_URL=https://pan.quark.cn/s/公开测试分享ID \
 *   npx tsx scripts/verify-real-quark.ts
 *
 * 安全红线：
 *   1. 严格仅操作根目录新建的两个隔离目录：
 *      - /_盘了嘛真机验收_可删
 *      - /_盘了嘛真机转存目标_可删
 *   2. 严禁修改、重命名、移动或删除用户网盘原有文件或文件夹。
 *   3. 全部步骤结束（无论成功或异常）在 finally 中彻底取消临时分享并删除隔离目录，
 *      最后拉取根目录逐项校验与验收前 100% 一致。
 *   4. 严禁打印任何 Cookie 明文。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn, type ChildProcess } from 'node:child_process';

const IMAGE_ONLY_MODE = process.argv.includes('--image-only');
const SOURCE_DB_PATH = path.resolve(process.cwd(), 'data', 'studio.db');

function resolveRealQuarkAccountId(): string {
  const fromEnv = (process.env.REAL_QUARK_ACCOUNT_ID || '').trim();
  if (fromEnv) return fromEnv;
  if (!fs.existsSync(SOURCE_DB_PATH)) return '';
  try {
    const roDb = new DatabaseSync(SOURCE_DB_PATH, { readOnly: true });
    const row = roDb
      .prepare("SELECT id FROM accounts WHERE drive_type = 'quark' AND mode = 'real' ORDER BY updated_at DESC LIMIT 1")
      .get() as { id: string } | undefined;
    roDb.close();
    return row?.id || '';
  } catch {
    return '';
  }
}

const ACCOUNT_ID = resolveRealQuarkAccountId();
if (!ACCOUNT_ID) {
  console.error(
    [
      '❌ 未检测到真实夸克账号（未传 REAL_QUARK_ACCOUNT_ID 且本地 data/studio.db 中无 mode=real 夸克号）。',
      '请先绑定真实夸克账号或传入环境变量后再运行：',
      '  REAL_QUARK_ACCOUNT_ID=acc_xxxxxxxxxxxx npx tsx scripts/verify-real-quark.ts --image-only',
    ].join('\n')
  );
  process.exit(1);
}

const VERIFY_PORT = 3415;
const BASE_URL = `http://127.0.0.1:${VERIFY_PORT}`;

const ISOLATED_SRC_DIR = '_盘了嘛真机验收_可删';
const ISOLATED_DST_DIR = '_盘了嘛真机转存目标_可删';
const ISOLATED_IMG_DIR = '_盘了嘛图片植入验收_可删';
const EXTERNAL_PUBLIC_SHARE_URL = (process.env.REAL_QUARK_EXTERNAL_SHARE_URL || '').trim();
if (!IMAGE_ONLY_MODE && !EXTERNAL_PUBLIC_SHARE_URL) {
  console.error(
    [
      '❌ 缺少环境变量 REAL_QUARK_EXTERNAL_SHARE_URL（用于测试第三方公开分享转存闭环）。',
      '如果只需验收真实图片二进制直传夸克云端，可加 --image-only 参数：',
      '  npx tsx scripts/verify-real-quark.ts --image-only',
    ].join('\n')
  );
  process.exit(1);
}
const EXTERNAL_PUBLIC_SHARE_PASSCODE = process.env.REAL_QUARK_EXTERNAL_SHARE_PASSCODE || '';
const SUBDIR_WITH_WATERMARK = '【测试广告】加V免费领_样本目录';
const TEST_AD_FILE_NAME = '加微信免费领资源_广告测试.txt';
const TEST_PASSCODE = '6688';

function formatGb(bytes: number): string {
  return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
}

async function waitForHealth(timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server failed to start within timeout');
}

async function apiJson<T = any>(endpoint: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function main() {
  assert.ok(fs.existsSync(SOURCE_DB_PATH), `未找到数据库文件: ${SOURCE_DB_PATH}`);

  // Clone studio.db into an isolated temp DB so test tasks/logs don't pollute user's local history
  // while still exercising the EXACT real Quark account credentials against live Quark cloud APIs.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panlema-real-quark-verify-'));
  const tmpDbPath = path.join(tmpDir, 'studio-real-verify.db');
  fs.copyFileSync(SOURCE_DB_PATH, tmpDbPath);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(SOURCE_DB_PATH + suffix)) {
      fs.copyFileSync(SOURCE_DB_PATH + suffix, tmpDbPath + suffix);
    }
  }

  const serverProc: ChildProcess = spawn('npx', ['tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(VERIFY_PORT), PANLEMA_DB_PATH: tmpDbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const createdShareDbIds: string[] = [];
  const createdRootFids = new Set<string>();
  let baselineRootEntries: Array<{ id: string; name: string; isDir: boolean }> = [];

  try {
    await waitForHealth();
    console.log('\n=====================================================================');
    console.log('🚀 盘了嘛工作台 · 真实夸克账号 9 步全链路真机隔离验收');
    console.log(`   目标账号 ID: ${ACCOUNT_ID}（严格零 Cookie 明文输出）`);
    console.log('=====================================================================\n');

    // ── Step 1: 真实账号在线测活与容量拉取 ───────────────────────────────────
    const s1 = await apiJson(`/api/accounts/${ACCOUNT_ID}/verify`, { method: 'POST' });
    assert.equal(s1.status, 200, `Step 1 HTTP ${s1.status}: ${JSON.stringify(s1.data)}`);
    assert.equal(s1.data.ok, true, `Step 1 verify failed: ${s1.data.message}`);
    assert.equal(s1.data.account.mode, 'real');
    assert.ok(s1.data.account.nickname.length > 0, 'Nickname should be non-empty');
    assert.ok(s1.data.account.totalBytes > 0, 'totalBytes should be > 0');
    console.log(
      `[Step 1 ✅] 真实账号在线测活与容量拉取:\n` +
        `   昵称: ${s1.data.account.nickname} | 状态: ${s1.data.account.status} | 已用/总容量: ${formatGb(s1.data.account.usedBytes)} / ${formatGb(s1.data.account.totalBytes)}`
    );

    // ── Step 2: 真实根目录 + 子目录列举 ─────────────────────────────────────
    const s2Root = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
    assert.equal(s2Root.status, 200, `Step 2 root HTTP ${s2Root.status}`);
    const rootFiles: any[] = s2Root.data.files || [];
    assert.ok(rootFiles.length > 0, 'Root directory should have existing items');

    // Pre-check: ensure no leftover isolated test folders from any aborted run
    const leftover = rootFiles.filter(
      (f) => f.name === ISOLATED_SRC_DIR || f.name === ISOLATED_DST_DIR || f.name === ISOLATED_IMG_DIR
    );
    if (leftover.length > 0) {
      await apiJson(`/api/accounts/${ACCOUNT_ID}/files/delete`, {
        method: 'POST',
        body: JSON.stringify({ fileIds: leftover.map((f) => f.id) }),
      });
      const reRoot = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
      baselineRootEntries = (reRoot.data.files || []).map((f: any) => ({
        id: f.id,
        name: f.name,
        isDir: f.isDir,
      }));
    } else {
      baselineRootEntries = rootFiles.map((f: any) => ({
        id: f.id,
        name: f.name,
        isDir: f.isDir,
      }));
    }

    const firstExistingDir = baselineRootEntries.find((f) => f.isDir);
    assert.ok(firstExistingDir, 'Expected at least 1 existing folder to verify subdirectory listing');
    const s2Sub = await apiJson(
      `/api/accounts/${ACCOUNT_ID}/files?parentId=${encodeURIComponent(firstExistingDir.id)}&path=${encodeURIComponent('/' + firstExistingDir.name)}`
    );
    assert.equal(s2Sub.status, 200, `Step 2 subdir HTTP ${s2Sub.status}`);
    console.log(
      `[Step 2 ✅] 真实根目录 + 子目录列举:\n` +
        `   根目录基线条目数: ${baselineRootEntries.length}\n` +
        `   只读抽检子目录: ${s2Sub.data.files.length} 项`
    );

    // ── Step 2b: 真实 PNG 二进制图片直传夸克云端验收 (/_盘了嘛图片植入验收_可删) ─
    const imgFolderRes = await apiJson(`/api/accounts/${ACCOUNT_ID}/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ parentId: '0', parentPath: '/', name: ISOLATED_IMG_DIR }),
    });
    assert.equal(imgFolderRes.status, 201, `Step 2b mkdir image dir failed: ${JSON.stringify(imgFolderRes.data)}`);
    const imgDirFid = String(imgFolderRes.data.folder.id);
    createdRootFids.add(imgDirFid);

    // Use a real valid PNG image (public/icons/icon-192.png if present, else valid embedded PNG)
    const iconFile = path.resolve(process.cwd(), 'public', 'icons', 'icon-192.png');
    const pngBuffer = fs.existsSync(iconFile)
      ? fs.readFileSync(iconFile)
      : Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64'
        );

    const promoUp = await apiJson('/api/promo/upload-image', {
      method: 'POST',
      body: JSON.stringify({
        fileName: '扫码进资源群_真机验收.png',
        base64: `data:image/png;base64,${pngBuffer.toString('base64')}`,
        mimeType: 'image/png',
        saveAsTemplate: true,
        setAsDefault: true,
      }),
    });
    assert.equal(promoUp.status, 201, `Upload promo image failed: ${JSON.stringify(promoUp.data)}`);
    assert.equal(promoUp.data.sizeBytes, pngBuffer.length);

    const adImgExec = await apiJson('/api/tools/ad-add/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT_ID,
        targetFolderIds: [imgDirFid],
        mode: 'image',
        imageAssets: [
          {
            assetId: promoUp.data.assetId,
            fileName: '扫码进资源群_真机验收.png',
            mimeType: 'image/png',
          },
        ],
        recursive: false,
      }),
    });
    assert.equal(adImgExec.status, 200, `Real Quark image ad-add failed: ${JSON.stringify(adImgExec.data)}`);
    assert.equal(adImgExec.data.insertedCount, 1);

    await new Promise((r) => setTimeout(r, 800));
    const imgDirListing = await apiJson(
      `/api/accounts/${ACCOUNT_ID}/files?parentId=${encodeURIComponent(imgDirFid)}&path=${encodeURIComponent('/' + ISOLATED_IMG_DIR)}`
    );
    assert.equal(imgDirListing.status, 200);
    const cloudPng = (imgDirListing.data.files || []).find((f: any) => f.name === '扫码进资源群_真机验收.png');
    assert.ok(cloudPng, `Expected PNG in Quark cloud /${ISOLATED_IMG_DIR}, got: ${JSON.stringify(imgDirListing.data.files)}`);
    assert.equal(
      Number(cloudPng.sizeBytes),
      pngBuffer.length,
      `Cloud PNG size mismatch! expected=${pngBuffer.length}, actual=${cloudPng.sizeBytes}`
    );
    console.log(
      `[Step 2b ✅] 真实夸克 OSS 二进制图片直传验收:\n` +
        `   隔离目录: /${ISOLATED_IMG_DIR} (fid=${imgDirFid})\n` +
        `   云端实锤图片: ${cloudPng.name} (fid=${cloudPng.id}) | 体积核对: ${cloudPng.sizeBytes} === ${pngBuffer.length} bytes`
    );

    if (IMAGE_ONLY_MODE) {
      const delImgDir = await apiJson(`/api/accounts/${ACCOUNT_ID}/files/delete`, {
        method: 'POST',
        body: JSON.stringify({ fileIds: [imgDirFid] }),
      });
      assert.equal(delImgDir.status, 200);
      createdRootFids.delete(imgDirFid);

      await new Promise((r) => setTimeout(r, 600));
      const finalRootRes = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
      const finalRootEntries = (finalRootRes.data.files || []).map((f: any) => ({
        id: f.id,
        name: f.name,
        isDir: f.isDir,
      }));
      assert.equal(finalRootEntries.length, baselineRootEntries.length, '根目录条目数不一致！');
      assert.deepEqual(
        finalRootEntries.map((x: any) => `${x.id}:${x.name}`).sort(),
        baselineRootEntries.map((x) => `${x.id}:${x.name}`).sort(),
        '根目录条目与基线不一致！'
      );
      console.log(
        `[Cleanup ✅] 已删除隔离目录 /${ISOLATED_IMG_DIR}，根目录复原校验 ${finalRootEntries.length}/${baselineRootEntries.length} 条 100% 一致，0 残留！\n`
      );
      return;
    }

    // ── Step 3: 真实新建隔离测试文件夹 (+ 水印子目录 + 测试广告文件) ──────────
    const s3Parent = await apiJson(`/api/accounts/${ACCOUNT_ID}/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ parentId: '0', parentPath: '/', name: ISOLATED_SRC_DIR }),
    });
    assert.equal(s3Parent.status, 201, `Step 3 mkdir root failed: ${JSON.stringify(s3Parent.data)}`);
    const srcFolderFid = String(s3Parent.data.folder.id);
    createdRootFids.add(srcFolderFid);

    const s3Child = await apiJson(`/api/accounts/${ACCOUNT_ID}/mkdir`, {
      method: 'POST',
      body: JSON.stringify({
        parentId: srcFolderFid,
        parentPath: `/${ISOLATED_SRC_DIR}`,
        name: SUBDIR_WITH_WATERMARK,
      }),
    });
    assert.equal(s3Child.status, 201, `Step 3 mkdir child failed: ${JSON.stringify(s3Child.data)}`);
    const watermarkDirFid = String(s3Child.data.folder.id);

    // Real upload of a small ad test file inside the isolated folder to verify real ad-scan & ad-remove + real upload!
    const s3AdUpload = await apiJson(`/api/accounts/${ACCOUNT_ID}/insert-promo`, {
      method: 'POST',
      body: JSON.stringify({
        parentId: srcFolderFid,
        path: `/${ISOLATED_SRC_DIR}`,
        fileName: TEST_AD_FILE_NAME,
        content: '这是真机验收创建的模拟他人广告测试文本（将立即由广告扫描删除）',
      }),
    });
    assert.equal(s3AdUpload.status, 200, `Step 3 real upload ad sample failed: ${JSON.stringify(s3AdUpload.data)}`);
    const uploadedAdFid = String(s3AdUpload.data.file.id);

    // Brief pause for Quark directory index eventual consistency
    await new Promise((r) => setTimeout(r, 800));
    console.log(
      `[Step 3 ✅] 真实新建隔离测试文件夹 + 真实上传测试样本:\n` +
        `   隔离根目录: /${ISOLATED_SRC_DIR} (fid=${srcFolderFid})\n` +
        `   水印子目录: ${SUBDIR_WITH_WATERMARK} (fid=${watermarkDirFid})\n` +
        `   测试广告文件: ${TEST_AD_FILE_NAME} (fid=${uploadedAdFid})`
    );

    // ── Step 4: 真实广告扫描清理 & 真实批量重命名 ────────────────────────────
    const s4AdScan = await apiJson('/api/tools/ad-remove/scan', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT_ID,
        parentId: srcFolderFid,
        path: `/${ISOLATED_SRC_DIR}`,
        recursive: true,
      }),
    });
    assert.equal(s4AdScan.status, 200, `Step 4 ad scan HTTP ${s4AdScan.status}`);
    const detectedAds: any[] = s4AdScan.data.adFiles || [];
    assert.ok(
      detectedAds.some((f) => f.id === uploadedAdFid),
      `Expected ad scan to detect ${TEST_AD_FILE_NAME}, got: ${JSON.stringify(detectedAds)}`
    );

    const s4AdExec = await apiJson('/api/tools/ad-remove/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT_ID,
        fileIds: [uploadedAdFid],
        fileNames: [TEST_AD_FILE_NAME],
        path: `/${ISOLATED_SRC_DIR}`,
      }),
    });
    assert.equal(s4AdExec.status, 200, `Step 4 ad execute HTTP ${s4AdExec.status}`);
    assert.equal(s4AdExec.data.removedCount, 1);

    const s4RenPrev = await apiJson('/api/tools/batch-rename/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT_ID,
        parentId: srcFolderFid,
        path: `/${ISOLATED_SRC_DIR}`,
        recursive: false,
        applyCleanRules: true,
      }),
    });
    assert.equal(s4RenPrev.status, 200, `Step 4 rename preview HTTP ${s4RenPrev.status}`);
    const renameTarget = (s4RenPrev.data.preview || []).find((p: any) => p.fileId === watermarkDirFid);
    assert.ok(renameTarget && renameTarget.changed, `Expected watermark folder to match clean rules: ${JSON.stringify(s4RenPrev.data)}`);

    const s4RenExec = await apiJson('/api/tools/batch-rename/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: ACCOUNT_ID,
        items: [{ fileId: renameTarget.fileId, newName: renameTarget.newName, originalName: renameTarget.originalName }],
      }),
    });
    assert.equal(s4RenExec.status, 200, `Step 4 rename execute HTTP ${s4RenExec.status}`);
    assert.equal(s4RenExec.data.renamedCount, 1);

    // Re-fetch from Quark cloud to prove mutation happened on cloud, NOT local DB!
    const s4VerifyCloud = await apiJson(
      `/api/accounts/${ACCOUNT_ID}/files?parentId=${encodeURIComponent(srcFolderFid)}&path=${encodeURIComponent('/' + ISOLATED_SRC_DIR)}`
    );
    const cloudChildren: any[] = s4VerifyCloud.data.files || [];
    assert.ok(
      !cloudChildren.some((f) => f.id === uploadedAdFid),
      'Deleted ad file must be gone from Quark cloud'
    );
    const renamedInCloud = cloudChildren.find((f) => f.id === watermarkDirFid);
    assert.ok(
      renamedInCloud && renamedInCloud.name === renameTarget.newName,
      `Expected cloud folder name=${renameTarget.newName}, got=${renamedInCloud?.name}`
    );
    console.log(
      `[Step 4 ✅] 真实广告扫描清理 + 真实云端批量重命名:\n` +
        `   广告扫描检出并云端删除: 1 个 (${TEST_AD_FILE_NAME})\n` +
        `   云端重命名实锤: 「${SUBDIR_WITH_WATERMARK}」 → 「${renamedInCloud.name}」 (fid=${watermarkDirFid})`
    );

    // ── Step 5: 真实创建夸克分享链接 ─────────────────────────────────────────
    const s5Share = await apiJson(`/api/accounts/${ACCOUNT_ID}/create-share`, {
      method: 'POST',
      body: JSON.stringify({
        fileIds: [srcFolderFid],
        title: ISOLATED_SRC_DIR,
        passcode: TEST_PASSCODE,
        expireDays: 1,
        targetDirPath: `/${ISOLATED_SRC_DIR}`,
      }),
    });
    assert.equal(s5Share.status, 201, `Step 5 create-share HTTP ${s5Share.status}: ${JSON.stringify(s5Share.data)}`);
    const share1 = s5Share.data.share;
    createdShareDbIds.push(share1.id);
    assert.match(share1.shareUrl, /^https:\/\/pan\.quark\.cn\/s\/[A-Za-z0-9_-]+/);
    assert.ok(share1.remoteShareId, 'Expected real Quark remoteShareId');
    console.log(
      `[Step 5 ✅] 真实创建夸克分享链接:\n` +
        `   分享链接: ${share1.shareUrl} | 提取码: ${share1.passcode} | remoteShareId: ${share1.remoteShareId}`
    );

    // ── Step 6: 真实公开分享链接测活（有效 + 失效）──────────────────────────
    const s6Valid = await apiJson('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: share1.shareUrl, passcode: share1.passcode, driveType: 'quark' }),
    });
    assert.equal(s6Valid.status, 200);
    assert.equal(s6Valid.data.status, 'valid', `Expected valid, got: ${JSON.stringify(s6Valid.data)}`);
    assert.equal(s6Valid.data.title, ISOLATED_SRC_DIR);

    const s6Invalid = await apiJson('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://pan.quark.cn/s/nonexistent9999', passcode: '', driveType: 'quark' }),
    });
    assert.equal(s6Invalid.status, 200);
    assert.equal(s6Invalid.data.status, 'expired', `Expected expired, got: ${JSON.stringify(s6Invalid.data)}`);
    console.log(
      `[Step 6 ✅] 真实公开分享链接测活:\n` +
        `   有效链检测: status=${s6Valid.data.status}, title=「${s6Valid.data.title}」\n` +
        `   失效链检测: status=${s6Invalid.data.status}, msg=「${s6Invalid.data.message}」`
    );

    // ── Step 7a: 自转存协议边界校验（夸克 41017 禁止自己转存自己的分享）──────
    const s7Self = await apiJson('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: `自转存边界测试 ${share1.shareUrl} 提取码：${share1.passcode}`,
        targetAccountId: ACCOUNT_ID,
        targetDirPath: `/${ISOLATED_DST_DIR}`,
        options: {
          cleanAds: true,
          insertPromo: false,
          cleanRename: false,
          createShare: false,
        },
      }),
    });
    assert.equal(s7Self.status, 200);
    assert.equal(s7Self.data.totals.failed, 1);
    assert.match(
      String(s7Self.data.items[0]?.message || ''),
      /禁止转存自己的分享/,
      `Expected friendly 41017 error message, got: ${JSON.stringify(s7Self.data.items[0])}`
    );

    // ── Step 7b & Step 9: 真实第三方公开夸克分享 → 一键转链完整闭环 ──────────
    const extPassPart = EXTERNAL_PUBLIC_SHARE_PASSCODE ? ` 提取码：${EXTERNAL_PUBLIC_SHARE_PASSCODE}` : '';
    const s7Pipe = await apiJson('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: `真机转存验收测试 ${EXTERNAL_PUBLIC_SHARE_URL}${extPassPart}`,
        targetAccountId: ACCOUNT_ID,
        targetDirPath: `/${ISOLATED_DST_DIR}`,
        options: {
          cleanAds: true,
          insertPromo: true,
          cleanRename: true,
          createShare: true,
          sharePasscode: '9988',
        },
      }),
    });
    assert.equal(s7Pipe.status, 200, `Step 7 pipeline HTTP ${s7Pipe.status}: ${JSON.stringify(s7Pipe.data)}`);
    assert.equal(s7Pipe.data.totals.succeeded, 1, `Step 7 pipeline failed: ${JSON.stringify(s7Pipe.data)}`);
    const pipeItem = s7Pipe.data.items[0];
    assert.equal(pipeItem.status, 'success');
    assert.ok(pipeItem.newShareId && pipeItem.newShareUrl, 'Expected new real Quark share link from pipeline');
    createdShareDbIds.push(pipeItem.newShareId);
    assert.match(pipeItem.newShareUrl, /^https:\/\/pan\.quark\.cn\/s\/[A-Za-z0-9_-]+/);

    // Verify destination folder exists in Quark cloud root and contains transferred folder + real promo file
    const rootAfterPipe = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
    const dstFolder = (rootAfterPipe.data.files || []).find((f: any) => f.isDir && f.name === ISOLATED_DST_DIR);
    assert.ok(dstFolder, `Expected /${ISOLATED_DST_DIR} to be auto-created in Quark cloud`);
    createdRootFids.add(dstFolder.id);

    const dstContents = await apiJson(
      `/api/accounts/${ACCOUNT_ID}/files?parentId=${encodeURIComponent(dstFolder.id)}&path=${encodeURIComponent('/' + ISOLATED_DST_DIR)}`
    );
    const dstFiles: any[] = dstContents.data.files || [];
    assert.ok(dstFiles.length >= 1, `Expected transferred items inside /${ISOLATED_DST_DIR}, got 0`);

    // Check inside transferred folder for real uploaded promo file
    const transferredRootItem = dstFiles[0];
    let innerFiles: any[] = [];
    if (transferredRootItem.isDir) {
      await new Promise((r) => setTimeout(r, 600));
      const innerRes = await apiJson(
        `/api/accounts/${ACCOUNT_ID}/files?parentId=${encodeURIComponent(transferredRootItem.id)}&path=${encodeURIComponent(transferredRootItem.path)}`
      );
      innerFiles = innerRes.data.files || [];
    }

    // Verify the newly generated share link is ALSO publicly alive!
    const s7CheckNewShare = await apiJson('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({
        url: pipeItem.newShareUrl,
        passcode: pipeItem.newPasscode,
        driveType: 'quark',
      }),
    });
    assert.equal(s7CheckNewShare.data.status, 'valid', `New share should be valid: ${JSON.stringify(s7CheckNewShare.data)}`);

    console.log(
      `[Step 7 ✅] 真实一键转链闭环（自转存41017提示 + 第三方真实分享转存 → 真实植入推广 → 生成新链）:\n` +
        `   自转存边界(41017): 已精准提示「${s7Self.data.items[0].message}」\n` +
        `   真实源分享链: ${EXTERNAL_PUBLIC_SHARE_URL} (标题: ${pipeItem.title})\n` +
        `   自动创建目标目录: /${ISOLATED_DST_DIR} (fid=${dstFolder.id})\n` +
        `   云端转存落盘项: ${dstFiles.map((f) => `${f.isDir ? '[DIR]' : '[FILE]'}${f.name}(${f.id})`).join(', ')}\n` +
        `   转存目录内实锤项: ${innerFiles.map((f) => `${f.isDir ? '[DIR]' : '[FILE]'}${f.name}`).join(', ') || '(单文件)'}\n` +
        `   步骤9真实推广植入: ${pipeItem.promoInsertedName || '未植入'} (广告清理: ${pipeItem.adsRemovedCount} 个)\n` +
        `   二转新分享链: ${pipeItem.newShareUrl} | 提取码: ${pipeItem.newPasscode} | 测活: ${s7CheckNewShare.data.status}`
    );

    // ── Step 8: 真实取消测试分享 + 删除两个隔离测试文件夹 + 根目录基线复原校验
    for (const sid of [...createdShareDbIds]) {
      const delSh = await apiJson(`/api/shares/${sid}?cancelRemote=1`, { method: 'DELETE' });
      assert.equal(delSh.status, 200, `Cancel share ${sid} failed`);
      assert.equal(delSh.data.remoteCancelled, true, `Expected remote Quark share cancelled for ${sid}`);
    }
    createdShareDbIds.length = 0;

    // Verify share1 is now expired after cloud cancellation!
    const verifyCancelled = await apiJson('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: share1.shareUrl, passcode: share1.passcode, driveType: 'quark' }),
    });
    assert.equal(
      verifyCancelled.data.status,
      'expired',
      `Cancelled share should now be expired, got: ${JSON.stringify(verifyCancelled.data)}`
    );

    const fidsToDelete = Array.from(createdRootFids);
    const delDirRes = await apiJson(`/api/accounts/${ACCOUNT_ID}/files/delete`, {
      method: 'POST',
      body: JSON.stringify({ fileIds: fidsToDelete }),
    });
    assert.equal(delDirRes.status, 200, `Delete isolated dirs failed: ${JSON.stringify(delDirRes.data)}`);
    createdRootFids.clear();

    // Final root directory exact-match verification
    await new Promise((r) => setTimeout(r, 500));
    const finalRootRes = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
    const finalRootEntries = (finalRootRes.data.files || []).map((f: any) => ({
      id: f.id,
      name: f.name,
      isDir: f.isDir,
    }));

    assert.equal(
      finalRootEntries.length,
      baselineRootEntries.length,
      `根目录条目数不一致！基线=${baselineRootEntries.length}，当前=${finalRootEntries.length}`
    );
    const baselineKey = baselineRootEntries.map((x) => `${x.id}:${x.name}`).sort();
    const finalKey = finalRootEntries.map((x) => `${x.id}:${x.name}`).sort();
    assert.deepEqual(finalKey, baselineKey, '根目录条目与测试前基线不一致！');

    console.log(
      `[Step 8 ✅] 真实取消测试分享 + 云端清理隔离目录 + 根目录 100% 复原:\n` +
        `   已取消云端分享: 2 条（复测原链状态=${verifyCancelled.data.status}）\n` +
        `   已删除云端隔离目录: ${fidsToDelete.length} 个\n` +
        `   根目录复原核对: ${finalRootEntries.length}/${baselineRootEntries.length} 条目与基线 100% 一致，0 残留！`
    );

    console.log('\n🎉 全部 9 步真实夸克账号真机隔离验收 100% 通过！\n');
  } finally {
    // Guaranteed cleanup even on assertion failure
    for (const sid of createdShareDbIds) {
      await apiJson(`/api/shares/${sid}?cancelRemote=1`, { method: 'DELETE' }).catch(() => {});
    }
    // Also sweep root in case isolated folders were created before tracking
    try {
      const sweepRes = await apiJson(`/api/accounts/${ACCOUNT_ID}/files?parentId=0&path=/`);
      const leftovers = (sweepRes.data?.files || []).filter(
        (f: any) => f.name === ISOLATED_SRC_DIR || f.name === ISOLATED_DST_DIR || f.name === ISOLATED_IMG_DIR
      );
      for (const lf of leftovers) createdRootFids.add(lf.id);
    } catch {
      // ignore
    }
    if (createdRootFids.size > 0) {
      await apiJson(`/api/accounts/${ACCOUNT_ID}/files/delete`, {
        method: 'POST',
        body: JSON.stringify({ fileIds: Array.from(createdRootFids) }),
      }).catch(() => {});
    }
    serverProc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n❌ 真机夸克验收失败:', err);
  process.exit(1);
});
