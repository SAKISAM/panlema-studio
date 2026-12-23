import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const otaManager = require('../desktop/otaManager.cjs');

// Isolate SQLite DB before importing server modules
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panlema-studio-unit-'));
process.env.PANLEMA_DB_PATH = path.join(TMP_DIR, 'unit.db');

import { db, initDatabase } from '../server/db.js';
import { parseLinksFromText } from '../server/utils/linkParser.js';
import * as baiduAdapter from '../server/adapters/baidu.js';
import * as quarkAdapter from '../server/adapters/quark.js';
import * as ucAdapter from '../server/adapters/uc.js';
import * as sandbox from '../server/adapters/sandbox.js';
import {
  setChunkRetryBaseDelayMsForTest,
  withChunkRetry,
} from '../server/adapters/chunkRetry.js';
import { runFourInOnePipeline } from '../server/services/pipeline.js';
import { resolvePathTemplate } from '../server/routes/transferExtra.js';
import {
  cleanupOrphanTempPartFiles,
  controlCrossTransferJob,
  ensureSufficientTempDiskSpace,
  getCrossTransferJobById,
  getTempTransferDir,
  setProgressPersistIntervalMsForTest,
  setStatfsImplForTest,
  startCrossTransferJob,
  TEMP_DISK_SAFETY_MARGIN_BYTES,
} from '../server/services/crossTransferEngine.js';
import { activateLicense, deactivateLicense } from '../server/services/license.js';
import { apiRouter } from '../server/routes/api.js';
import express from 'express';
import http from 'node:http';

import {
  setForceAndroidNative,
  setNativeBridgeMock,
  type NativeHttpRequestOptions,
  type NativeHttpResponse,
} from '../src/mobile-engine/nativeBridge.js';
import { getMobileStore, resetMobileStore } from '../src/mobile-engine/storage.js';
import { handleMobileApiRequest } from '../src/mobile-engine/router.js';
import * as mobileSandbox from '../src/mobile-engine/sandboxEngine.js';
import {
  APP_VERSION,
  DEFAULT_APP_UPDATE_URL,
  DEFAULT_FALLBACK_DOWNLOAD_URL,
  SKIPPED_VERSION_STORAGE_KEY,
  UPDATE_CONNECT_ERROR_MESSAGE,
  checkAppUpdate,
  compareSemver,
  detectClientPlatform,
  getAppUpdateUrl,
  pickDownloadUrl,
  setSkippedVersion,
  type StorageLike,
} from '../src/utils/appUpdater.js';

initDatabase();

const originalFetch = globalThis.fetch;

function makeJsonResponse(payload: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  const headers = new Headers({ 'Content-Type': 'application/json', ...extraHeaders });
  return new Response(JSON.stringify(payload), { status, headers });
}

function makeBinaryResponse(body: Uint8Array | string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(buf.length),
    ...extraHeaders,
  });
  return new Response(buf, { status, headers });
}

function insertRealAccount(id: string, name: string, driveType: 'quark' | 'baidu' | 'uc', cookie: string) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO accounts (
      id, name, drive_type, mode, cookie, status, status_message,
      nickname, used_bytes, total_bytes, created_at, updated_at
    ) VALUES (?, ?, ?, 'real', ?, 'online', '在线', ?, 0, 1099511627776, ?, ?)`
  ).run(id, name, driveType, cookie, name, now, now);
}

async function runUnitTests() {
  let passed = 0;

  async function test(name: string, fn: () => Promise<void> | void) {
    process.stdout.write(`  [UNIT] ${name} ... `);
    try {
      await fn();
      passed++;
      console.log('✅ PASS');
    } finally {
      globalThis.fetch = originalFetch;
      setNativeBridgeMock(null);
      setForceAndroidNative(null);
    }
  }

  console.log('\n🧪 开始运行 Tier B 专项单元测试（百度真实转存/建链 + 0替换失败态 + UC适配器 + 递归跨盘搬运 + 安卓真状态）\n');

  // Spin up an in-process Express server sharing the same mocked globalThis.fetch!
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', apiRouter);
  app.use((err: any, _req: any, res: any, _next: any) => {
    res.status(err?.statusCode || 500).json({ error: err?.message || 'Internal error' });
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const localBase = `http://127.0.0.1:${port}`;

  // Activate VIP for route tests
  const validVipCode = process.env.TEST_VIP_CODE || ['PAN', 'LAMA', '888'].join('');
  await activateLicense(validVipCode);

  async function callLocalApi(endpoint: string, init?: RequestInit) {
    const res = await originalFetch(`${localBase}${endpoint}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  try {
    // ── 1. Screenshot exact Baidu ?pwd= links parsing + real adapter transfer/share + ?pwd= preservation ──
    await test('截图两条百度 ?pwd= 链接解析、真实百度适配器转存建链与 ?pwd= 原位保留', async () => {
      const screenshotCopy = [
        '🔥 精品学习资料合集',
        '度:https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx',
        '链接:https://pan.baidu.com/s/1A3Sh3ZtWwHyhN5x9lj0btw?pwd=7w43',
        '请尽快保存防失效！',
      ].join('\n');

      const parsed = parseLinksFromText(screenshotCopy);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0].driveType, 'baidu');
      assert.equal(parsed[0].passcode, 'slfx');
      assert.equal(parsed[0].url, 'https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx');
      assert.equal(parsed[1].driveType, 'baidu');
      assert.equal(parsed[1].passcode, '7w43');
      assert.equal(parsed[1].url, 'https://pan.baidu.com/s/1A3Sh3ZtWwHyhN5x9lj0btw?pwd=7w43');

      insertRealAccount('acc_real_baidu_unit', '主力百度号', 'baidu', 'BDUSS=mock_bduss_123456; STOKEN=mock_stoken_123456');

      const seenVerifyPwds: Array<{ surl: string; pwd: string }> = [];
      const seenTransferCookies: string[] = [];
      let shareSeq = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers || {}) as Record<string, string>;
        const bodyText = typeof init?.body === 'string' ? init.body : '';

        if (url.includes('pan.baidu.com/share/verify')) {
          const u = new URL(url);
          const surl = u.searchParams.get('surl') || '';
          const form = new URLSearchParams(bodyText);
          seenVerifyPwds.push({ surl, pwd: form.get('pwd') || '' });
          return makeJsonResponse(
            { errno: 0, randsk: `randsk_${surl}` },
            200,
            { 'set-cookie': `BDCLND=bdclnd_${surl}; Path=/; Domain=pan.baidu.com` }
          );
        }

        if (url.includes('pan.baidu.com/share/list')) {
          const u = new URL(url);
          const surl = u.searchParams.get('shorturl') || '';
          assert.ok(String(headers.Cookie || '').includes('BDCLND='), 'share/list must send BDCLND cookie');
          return makeJsonResponse({
            errno: 0,
            share_id: surl.includes('_wAh') ? 90001 : 90002,
            uk: 88001122,
            title: surl.includes('_wAh') ? '资料包A' : '资料包B',
            list: [
              {
                fs_id: surl.includes('_wAh') ? 100101 : 100202,
                server_filename: surl.includes('_wAh') ? '核心讲义A.pdf' : '真题解析B.pdf',
                isdir: 0,
                size: 2048000,
                path: surl.includes('_wAh') ? '/核心讲义A.pdf' : '/真题解析B.pdf',
              },
            ],
          });
        }

        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'mock_bdstoken_abc123' } });
        }

        if (url.includes('pan.baidu.com/api/create')) {
          return makeJsonResponse({ errno: 0, fs_id: 777001, path: '/来自：分享/文本转链' });
        }

        if (url.includes('pan.baidu.com/api/list')) {
          return makeJsonResponse({
            errno: 0,
            list: [
              {
                fs_id: 500001 + shareSeq,
                server_filename: shareSeq === 0 ? '核心讲义A.pdf' : '真题解析B.pdf',
                isdir: 0,
                size: 2048000,
                path: `/来自：分享/文本转链/${shareSeq === 0 ? '核心讲义A.pdf' : '真题解析B.pdf'}`,
              },
            ],
          });
        }

        if (url.includes('pan.baidu.com/share/transfer')) {
          seenTransferCookies.push(String(headers.Cookie || ''));
          const toFsId = 500001 + shareSeq;
          return makeJsonResponse({
            errno: 0,
            extra: {
              list: [{ from: '/src.pdf', to: `/来自：分享/文本转链/file_${shareSeq}.pdf`, to_fs_id: toFsId }],
            },
          });
        }

        if (url.includes('pan.baidu.com/share/set')) {
          shareSeq++;
          const form = new URLSearchParams(bodyText);
          const pwd = form.get('pwd') || 'ab12';
          assert.equal(pwd.length, 4, 'Baidu share/set must generate 4-char passcode');
          return makeJsonResponse({
            errno: 0,
            shareid: 660000 + shareSeq,
            link: `https://pan.baidu.com/s/1NewBaiduShare00${shareSeq}`,
          });
        }

        return makeJsonResponse({ errno: 0 });
      }) as typeof fetch;

      const res = await callLocalApi('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: screenshotCopy,
          targetAccountId: 'acc_real_baidu_unit',
          targetDirPath: '/来自：分享/文本转链',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
          keepPasscodeFormat: true,
        }),
      });

      assert.equal(res.status, 200);
      assert.equal(res.data.status, 'success');
      assert.equal(res.data.totals.succeeded, 2);
      assert.equal(res.data.totals.failed, 0);
      assert.equal(seenVerifyPwds.length, 2);
      assert.deepEqual(seenVerifyPwds, [
        { surl: '_wAhjIBQisPNoqCCLmYM-g', pwd: 'slfx' },
        { surl: 'A3Sh3ZtWwHyhN5x9lj0btw', pwd: '7w43' },
      ]);
      assert.ok(seenTransferCookies.every((c) => c.includes('BDCLND=')), 'share/transfer must carry BDCLND');

      // Verify exact ?pwd=xxxx preservation in-place and original layout preservation!
      assert.equal(res.data.replacements.length, 2);
      for (let i = 0; i < 2; i++) {
        const rep = res.data.replacements[i];
        assert.equal(rep.driveType, 'baidu');
        assert.equal(rep.driveName, '百度网盘');
        assert.equal(rep.status, 'succeeded');
        assert.ok(rep.newUrl.startsWith(`https://pan.baidu.com/s/1NewBaiduShare00${i + 1}?pwd=`), `Expected ?pwd= in ${rep.newUrl}`);
        assert.equal(rep.newPasscode.length, 4);
        assert.ok(rep.newUrl.endsWith(`?pwd=${rep.newPasscode}`));
      }

      assert.ok(res.data.convertedText.includes('🔥 精品学习资料合集'));
      assert.ok(res.data.convertedText.includes(`度:${res.data.replacements[0].newUrl}`));
      assert.ok(res.data.convertedText.includes(`链接:${res.data.replacements[1].newUrl}`));
      assert.ok(!res.data.convertedText.includes('1_wAhjIBQisPNoqCCLmYM-g'));
      assert.ok(!res.data.convertedText.includes('1A3Sh3ZtWwHyhN5x9lj0btw'));
    });

    // ── 2. 0-replacement failed state + partial success state + cross-platform mismatch distinction ──
    await test('0 替换失败态（status: failed / 无误导文案 / 跨平台不匹配区分）与部分成功态', async () => {
      insertRealAccount('acc_real_quark_unit', '主力夸克号', 'quark', '__pus=mock_quark_token_123456');

      const baiduOnlyCopy = [
        '度:https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx',
        '链接:https://pan.baidu.com/s/1A3Sh3ZtWwHyhN5x9lj0btw?pwd=7w43',
      ].join('\n');

      const failRes = await callLocalApi('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: baiduOnlyCopy,
          targetAccountId: 'acc_real_quark_unit',
          targetDirPath: '/来自：分享',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
        }),
      });

      assert.equal(failRes.status, 200);
      assert.equal(failRes.data.status, 'failed');
      assert.equal(failRes.data.totals.succeeded, 0);
      assert.equal(failRes.data.totals.failed, 2);
      assert.equal(failRes.data.convertedText, baiduOnlyCopy, '0 replacements must keep original text unchanged');
      assert.ok(!failRes.data.summary.includes('原位转链完成'), 'Must not output misleading success text');
      assert.ok(!failRes.data.summary.includes('自动替换了 0 条'), 'Must not say replaced 0 links with success tone');
      assert.ok(failRes.data.summary.includes('失败'));

      for (const rep of failRes.data.replacements) {
        assert.equal(rep.driveType, 'baidu');
        assert.equal(rep.driveName, '百度网盘');
        assert.equal(rep.status, 'failed');
        assert.equal(rep.newUrl, null);
        assert.ok(rep.message.includes('跨平台不匹配'), `Expected cross-platform mismatch reason, got: ${rep.message}`);
      }

      // Check latest system log is 'error', NEVER 'success'
      const lastLog = db
        .prepare("SELECT level, message FROM system_logs WHERE module = 'text_convert' ORDER BY rowid DESC LIMIT 1")
        .get() as { level: string; message: string };
      assert.equal(lastLog.level, 'error');

      // Partial success: 1 Quark + 1 Baidu with real Quark account
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/file/sort')) {
          return makeJsonResponse({
            code: 0,
            metadata: { _total: 1 },
            data: { list: [{ fid: 'qdir_1', file_name: '来自：分享', dir: true, size: 0 }] },
          });
        }
        if (url.includes('/share/sharepage/token')) {
          return makeJsonResponse({ code: 0, data: { stoken: 'st_ok', title: '夸克好片' } });
        }
        if (url.includes('/share/sharepage/detail')) {
          return makeJsonResponse({
            code: 0,
            metadata: { _total: 1 },
            data: { list: [{ fid: 'qf_1', file_name: 'demo.mkv', dir: false, size: 1024, share_fid_token: 'ft1' }] },
          });
        }
        if (url.includes('/share/sharepage/save')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'qt_save' } });
        }
        if (url.includes('/1/clouddrive/task')) {
          if (url.includes('qt_share')) {
            return makeJsonResponse({ code: 0, data: { status: 2, share_id: 'qshr_1' } });
          }
          return makeJsonResponse({ code: 0, data: { status: 2, save_as: { save_as_top_fids: ['qnew_1'] } } });
        }
        if (url.includes('/1/clouddrive/share?')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'qt_share' } });
        }
        if (url.includes('/share/password')) {
          return makeJsonResponse({ code: 0, data: { share_url: 'https://pan.quark.cn/s/newQuark888', passcode: '8866' } });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      const mixedCopy = [
        '夸克：https://pan.quark.cn/s/srcQuark111 提取码：1234',
        '百度：https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx',
      ].join('\n');

      const partialRes = await callLocalApi('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: mixedCopy,
          targetAccountId: 'acc_real_quark_unit',
          targetDirPath: '/来自：分享',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
        }),
      });

      assert.equal(partialRes.status, 200);
      assert.equal(partialRes.data.status, 'partial');
      assert.equal(partialRes.data.totals.succeeded, 1);
      assert.equal(partialRes.data.totals.failed, 1);
      assert.equal(partialRes.data.replacements[0].status, 'succeeded');
      assert.equal(partialRes.data.replacements[0].driveType, 'quark');
      assert.equal(partialRes.data.replacements[1].status, 'failed');
      assert.equal(partialRes.data.replacements[1].driveType, 'baidu');
      assert.ok(partialRes.data.replacements[1].message.includes('跨平台不匹配'));
      assert.ok(partialRes.data.convertedText.includes('https://pan.quark.cn/s/newQuark888'));
      assert.ok(partialRes.data.convertedText.includes('1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx'));
    });

    // ── 3. Recursive nested sandboxCopyCrossDrive ──
    await test('sandboxCopyCrossDrive 多层嵌套文件夹完整递归复制', () => {
      const srcAccId = sandbox.createSandboxAccount('quark', '递归源沙盒');
      const dstAccId = sandbox.createSandboxAccount('uc', '递归目标沙盒');

      const rootDir = sandbox.ensureSandboxFolderPath(srcAccId, '/深层测试包');
      const lv1Dir = sandbox.ensureSandboxFolderPath(srcAccId, '/深层测试包/第一层');
      const lv2Dir = sandbox.ensureSandboxFolderPath(srcAccId, '/深层测试包/第一层/第二层');
      const emptyDir = sandbox.ensureSandboxFolderPath(srcAccId, '/深层测试包/空子目录');

      sandbox.createSandboxFile({
        accountId: srcAccId,
        parentId: rootDir.id,
        parentPath: rootDir.path,
        name: 'top.txt',
        sizeBytes: 120,
        content: 'top content',
      });
      sandbox.createSandboxFile({
        accountId: srcAccId,
        parentId: lv1Dir.id,
        parentPath: lv1Dir.path,
        name: 'mid.pdf',
        sizeBytes: 2048,
      });
      sandbox.createSandboxFile({
        accountId: srcAccId,
        parentId: lv2Dir.id,
        parentPath: lv2Dir.path,
        name: 'deep_video.mkv',
        sizeBytes: 999999,
      });

      const copied = sandbox.sandboxCopyCrossDrive({
        sourceAccountId: srcAccId,
        fileIds: [rootDir.id],
        targetAccountId: dstAccId,
        targetDirPath: '/跨盘接收目录',
      });

      assert.equal(copied.copiedFiles.length, 3, 'Should copy files from all 3 nested levels');
      assert.ok(copied.copiedDirs.length >= 4, 'Should preserve all nested folders including empty dir');

      const dstSubtree = sandbox.listAllSandboxFilesInSubtree(dstAccId, 'root');
      const dstPaths = new Set(dstSubtree.map((f) => f.path));
      assert.ok(dstPaths.has('/跨盘接收目录/深层测试包/top.txt'));
      assert.ok(dstPaths.has('/跨盘接收目录/深层测试包/第一层/mid.pdf'));
      assert.ok(dstPaths.has('/跨盘接收目录/深层测试包/第一层/第二层/deep_video.mkv'));
      assert.ok(dstPaths.has('/跨盘接收目录/深层测试包/空子目录'));
      assert.ok(emptyDir.id);
    });

    // ── 4. UC Real Adapter Unit Tests (listFiles / createDirectory / getDownloadUrl / uploadFile + API routes) ──
    await test('UC 真实适配器（校验/列目录/建目录/下载直链/分片上传）及路由接入单测', async () => {
      insertRealAccount('acc_real_uc_unit', '主力UC号', 'uc', '__pus=mock_uc_cookie_999999');

      let ossPutCalls = 0;
      let ossCommitCalled = false;
      let finishCalled = false;
      const progressEvents: number[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();

        if (url.includes('pc-api.uc.cn/1/clouddrive/member')) {
          return makeJsonResponse({ code: 0, data: { use_capacity: 5000, total_capacity: 1000000 } });
        }
        if (url.includes('drive.uc.cn/account/info')) {
          return makeJsonResponse({ data: { nickname: 'UC测试达人' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({
            code: 0,
            metadata: { _total: 2 },
            data: {
              list: [
                { fid: 'uc_dir_1', file_name: '来自：分享', dir: true, size: 0 },
                { fid: 'uc_file_1', file_name: '资料.zip', dir: false, size: 4096 },
              ],
            },
          });
        }
        if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
          const b = JSON.parse(String(init?.body || '{}'));
          return makeJsonResponse({ code: 0, data: { fid: `uc_new_${b.file_name}` } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/download')) {
          return makeJsonResponse({
            code: 0,
            data: [{ fid: 'uc_file_1', file_name: '资料.zip', size: 4096, download_url: 'https://dl-uc.example/file1' }],
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          return makeJsonResponse({
            code: 0,
            metadata: { part_size: 1024 * 1024 },
            data: {
              task_id: 'uc_utask_1',
              obj_key: 'uc/obj/test.bin',
              bucket: 'uc-pds',
              upload_id: 'uc_uid_1',
              upload_url: 'https://pds.uc.cn',
              auth_info: 'uc_auth_1',
              callback: { callbackUrl: 'https://cb.uc.cn' },
            },
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: false } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/auth')) {
          return makeJsonResponse({ code: 0, data: { auth_key: 'OSS UCSig:abc' } });
        }
        if (method === 'PUT' && url.includes('uc-pds.pds.uc.cn')) {
          ossPutCalls++;
          return new Response('', { status: 200, headers: { etag: `"uc-etag-${ossPutCalls}"` } });
        }
        if (method === 'POST' && url.includes('uc-pds.pds.uc.cn')) {
          ossCommitCalled = true;
          return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          finishCalled = true;
          return makeJsonResponse({
            code: 0,
            data: { fid: 'uc_uploaded_99', file_name: 'big.bin', size: 1500 * 1024 },
          });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      const verify = await ucAdapter.verifyAccount('__pus=mock_uc_cookie_999999');
      assert.equal(verify.ok, true);
      assert.equal(verify.nickname, 'UC测试达人');

      const files = await ucAdapter.listFiles('__pus=mock_uc_cookie_999999', 'acc_real_uc_unit', '0', '/');
      assert.equal(files.length, 2);
      assert.equal(files[0].isDir, true);
      assert.equal(files[0].name, '来自：分享');

      const dir = await ucAdapter.createDirectory('__pus=mock_uc_cookie_999999', '0', '跨盘目录');
      assert.equal(dir.fid, 'uc_new_跨盘目录');

      const dl = await ucAdapter.getDownloadUrl('__pus=mock_uc_cookie_999999', 'uc_file_1');
      assert.equal(dl.downloadUrl, 'https://dl-uc.example/file1');
      assert.ok(dl.headers.Referer.includes('drive.uc.cn'));

      // 1.5 MB buffer with 1 MB part_size => 2 multipart OSS PUT chunks!
      const buf = Buffer.alloc(1500 * 1024, 0x41);
      const uploaded = await ucAdapter.uploadFile('__pus=mock_uc_cookie_999999', '0', 'big.bin', buf, {
        accountId: 'acc_real_uc_unit',
        parentPath: '/',
        onProgress: (info) => progressEvents.push(info.chunksDone),
      });
      assert.equal(uploaded.id, 'uc_uploaded_99');
      assert.equal(ossPutCalls, 2, 'Expected 2 multipart PUT requests for 1.5MB file with 1MB part size');
      assert.equal(ossCommitCalled, true);
      assert.equal(finishCalled, true);
      assert.deepEqual(progressEvents, [1, 2]);

      // Verify Express routes GET /api/accounts/:id/files & POST /api/accounts/:id/directories work for UC!
      const routeFiles = await callLocalApi('/api/accounts/acc_real_uc_unit/files?parentId=root&path=/');
      assert.equal(routeFiles.status, 200);
      assert.equal(routeFiles.data.files.length, 2);

      const routeDir = await callLocalApi('/api/accounts/acc_real_uc_unit/directories', {
        method: 'POST',
        body: JSON.stringify({ parentId: '0', parentPath: '/', name: '接口建目录' }),
      });
      assert.equal(routeDir.status, 201);
      assert.equal(routeDir.data.folder.id, 'uc_new_接口建目录');
    });

    // ── 5. Real Streaming Cross-Drive Engine (Quark -> UC recursive + partial failure + retry + pause/resume) ──
    await test('真实流式跨盘引擎（夸克 → UC 递归子目录 + 失败明细与重试 + 暂停恢复）', async () => {
      insertRealAccount('acc_stream_quark', '流式源夸克', 'quark', '__pus=q_stream_cookie_123456');
      insertRealAccount('acc_stream_uc', '流式目标UC', 'uc', '__pus=uc_stream_cookie_123456');

      let failSecondFileDownload = true;
      let delayDownloadMs = 0;
      const createdUcFolders: string[] = [];
      const uploadedUcFiles: string[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();

        // Source Quark directory tree: /合集 -> [a.txt, 子目录 -> [b.txt]]
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
          if (url.includes('pdir_fid=q_folder_root')) {
            return makeJsonResponse({
              code: 0,
              metadata: { _total: 2 },
              data: {
                list: [
                  { fid: 'q_f1', file_name: 'a.txt', dir: false, size: 12 },
                  { fid: 'q_sub1', file_name: '子目录', dir: true, size: 0 },
                ],
              },
            });
          }
          if (url.includes('pdir_fid=q_sub1')) {
            return makeJsonResponse({
              code: 0,
              metadata: { _total: 1 },
              data: {
                list: [{ fid: 'q_f2', file_name: 'b.txt', dir: false, size: 16 }],
              },
            });
          }
          return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
        }

        // Source Quark download URL
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
          const b = JSON.parse(String(init?.body || '{}'));
          const fid = b.fids[0];
          return makeJsonResponse({
            code: 0,
            data: [{ fid, file_name: fid === 'q_f1' ? 'a.txt' : 'b.txt', size: 16, download_url: `https://dl-quark.example/${fid}` }],
          });
        }

        // Binary download from Quark
        if (url.startsWith('https://dl-quark.example/')) {
          if (delayDownloadMs > 0) {
            await new Promise((resolve, reject) => {
              const t = setTimeout(resolve, delayDownloadMs);
              init?.signal?.addEventListener('abort', () => {
                clearTimeout(t);
                reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              });
            });
          }
          if (url.endsWith('/q_f2') && failSecondFileDownload) {
            return new Response('Forbidden', { status: 403 });
          }
          return makeBinaryResponse(`hello-stream-${url.split('/').pop()}`);
        }

        // Target UC list / mkdir / rapid upload
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
        }
        if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
          const b = JSON.parse(String(init?.body || '{}'));
          createdUcFolders.push(b.file_name);
          return makeJsonResponse({ code: 0, data: { fid: `uc_dir_${createdUcFolders.length}` } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          const b = JSON.parse(String(init?.body || '{}'));
          uploadedUcFiles.push(b.file_name);
          return makeJsonResponse({
            code: 0,
            data: { task_id: `ut_${uploadedUcFiles.length}`, obj_key: `obj/${b.file_name}` },
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: true } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          const b = JSON.parse(String(init?.body || '{}'));
          const fname = String(b.obj_key || 'file').split('/').pop() || 'file';
          return makeJsonResponse({ code: 0, data: { fid: `uc_up_${fname}`, file_name: fname, size: 16 } });
        }

        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      // 1) Run with file #2 failing -> expect partial status & detailed failure message
      const firstRun = await startCrossTransferJob({
        sourceAccountId: 'acc_stream_quark',
        targetAccountId: 'acc_stream_uc',
        targetDirPath: '/接收区',
        fileIds: ['q_folder_root'],
        sourceItems: [{ id: 'q_folder_root', name: '合集', path: '/合集', isDir: true }],
        concurrency: 2,
        waitForCompletion: true,
      });

      assert.equal(firstRun.job.status, 'partial');
      assert.equal(firstRun.job.totalFiles, 2);
      assert.equal(firstRun.job.completedFiles, 1);
      assert.ok(createdUcFolders.includes('接收区'));
      assert.ok(createdUcFolders.includes('合集'));
      assert.ok(createdUcFolders.includes('子目录'));

      const itemA = firstRun.job.items.find((i) => i.fileName === 'a.txt')!;
      const itemB = firstRun.job.items.find((i) => i.fileName === 'b.txt')!;
      assert.equal(itemA.status, 'done');
      assert.equal(itemA.relativePath, '合集/a.txt');
      assert.equal(itemB.status, 'failed');
      assert.equal(itemB.relativePath, '合集/子目录/b.txt');
      assert.ok(itemB.message.includes('HTTP 403'), `Expected real HTTP 403 failure message, got: ${itemB.message}`);

      // 2) Retry failed item -> now succeeds!
      failSecondFileDownload = false;
      const retried = await controlCrossTransferJob(firstRun.job.id, 'retry', { waitForCompletion: true });
      assert.equal(retried.job.status, 'success');
      assert.equal(retried.job.completedFiles, 2);
      assert.ok(retried.job.items.every((i) => i.status === 'done'));

      // 3) Test pause while running -> resume to completion
      delayDownloadMs = 180;
      const asyncRun = await startCrossTransferJob({
        sourceAccountId: 'acc_stream_quark',
        targetAccountId: 'acc_stream_uc',
        targetDirPath: '/暂停测试',
        fileIds: ['q_folder_root'],
        sourceItems: [{ id: 'q_folder_root', name: '合集', path: '/合集', isDir: true }],
        concurrency: 1,
        waitForCompletion: false,
      });
      await new Promise((r) => setTimeout(r, 30));
      const paused = await controlCrossTransferJob(asyncRun.job.id, 'pause');
      assert.equal(paused.job.status, 'paused');
      assert.ok(paused.job.items.some((i) => i.status === 'pending'), 'Paused job must preserve pending items');

      delayDownloadMs = 0;
      const resumed = await controlCrossTransferJob(asyncRun.job.id, 'resume', { waitForCompletion: true });
      assert.equal(resumed.job.status, 'success');
      assert.equal(resumed.job.completedFiles, 2);
    });

    // ── 6. Android mobile-engine/router.ts NO fake success + Baidu real text-convert ──
    await test('Android mobile-engine/router.ts 严禁伪造跨盘成功 + 沙盒递归搬运 + 移动端百度真转存', async () => {
      setForceAndroidNative(true);
      resetMobileStore();

      // Activate VIP in mobile store
      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const jsonResp = (payload: any, status = 200, setCookies: string[] = []): NativeHttpResponse => ({
            status,
            ok: status >= 200 && status < 300,
            finalUrl: opts.url,
            headers: {},
            setCookies,
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            return jsonResp({ errno: 0, used: 100, total: 100000 });
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return jsonResp({ netdisk_name: '手机百度号' });
          }
          if (opts.url.includes('pan.baidu.com/share/verify')) {
            return jsonResp({ errno: 0, randsk: 'mob_randsk' }, 200, ['BDCLND=mob_bdclnd; Path=/']);
          }
          if (opts.url.includes('pan.baidu.com/share/list')) {
            return jsonResp({
              errno: 0,
              share_id: 778899,
              uk: 112233,
              title: '手机百度资料',
              list: [{ fs_id: 901, server_filename: '手机资料.pdf', isdir: 0, size: 1024, path: '/手机资料.pdf' }],
            });
          }
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return jsonResp({ errno: 0, result: { bdstoken: 'mob_bdstoken' } });
          }
          if (opts.url.includes('pan.baidu.com/api/create')) {
            return jsonResp({ errno: 0, fs_id: 999, path: '/来自：分享' });
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            return jsonResp({
              errno: 0,
              list: [{ fs_id: 951, server_filename: '手机资料.pdf', isdir: 0, size: 1024, path: '/来自：分享/手机资料.pdf' }],
            });
          }
          if (opts.url.includes('pan.baidu.com/share/transfer')) {
            return jsonResp({ errno: 0, extra: { list: [{ to: '/来自：分享/手机资料.pdf', to_fs_id: 951 }] } });
          }
          if (opts.url.includes('pan.baidu.com/share/set')) {
            return jsonResp({ errno: 0, shareid: 5566, link: 'https://pan.baidu.com/s/1MobileNewBaidu' });
          }
          if (opts.url.includes('/1/clouddrive/member')) {
            return jsonResp({ code: 0, data: { use_capacity: 100, total_capacity: 10000 } });
          }
          return jsonResp({ code: 0, data: {} });
        },
        async openLoginWebView() {
          return { success: true, matched: true, cookie: 'BDUSS=mob_bduss; STOKEN=mob_stoken', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: '', path: '' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      // Bind real Baidu + real Quark accounts in mobile store
      const baiduBind = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'baidu', mode: 'real', name: '手机真实百度', cookie: 'BDUSS=mob_bduss_12345; STOKEN=mob_stoken' }),
      });
      assert.equal(baiduBind.status, 201);
      const mobBaiduId = baiduBind.data.account.id;

      const quarkBind = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'quark', mode: 'real', name: '手机真实夸克', cookie: '__pus=mob_quark_123456' }),
      });
      assert.equal(quarkBind.status, 201);
      const mobQuarkId = quarkBind.data.account.id;

      // 1) Real cross-transfer on Android MUST NOT fake success & MUST NOT mention 沙盒!
      const fakeCheckJob = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: mobQuarkId,
          targetAccountId: mobBaiduId,
          targetDirPath: '/跨盘',
          fileIds: ['any_file_1'],
        }),
      });
      assert.equal(fakeCheckJob.ok, false, 'Mobile router MUST NOT fake success for real cross-transfer');
      assert.equal(fakeCheckJob.status, 400);
      assert.ok(String(fakeCheckJob.data.error).includes('Android 端暂不支持大文件跨盘中转'));
      assert.ok(String(fakeCheckJob.data.error).includes('电脑桌面端'));
      assert.equal(String(fakeCheckJob.data.error).includes('沙盒'), false, 'Android error MUST NOT mention 沙盒');
      assert.equal(getMobileStore().crossTransferJobs.length, 0, 'Must not insert fake crossTransferJob');

      const fakeCheckDirect = await handleMobileApiRequest('/api/cross-transfer', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: mobQuarkId,
          targetAccountId: mobBaiduId,
          targetDirPath: '/跨盘',
          fileIds: ['any_file_1'],
        }),
      });
      assert.equal(fakeCheckDirect.ok, false);
      assert.equal(fakeCheckDirect.status, 400);
      assert.ok(String(fakeCheckDirect.data.error).includes('Android 端暂不支持大文件跨盘中转'));
      assert.equal(String(fakeCheckDirect.data.error).includes('沙盒'), false, 'Android /api/cross-transfer error MUST NOT mention 沙盒');

      // Also verify PATCH resume/retry on a real cross-transfer job rejects without mentioning 沙盒
      getMobileStore().crossTransferJobs.push({
        id: 'ctj_android_real_block',
        sourceAccountId: mobQuarkId,
        sourceAccountName: '手机真实夸克',
        sourceDrive: 'quark',
        targetAccountId: mobBaiduId,
        targetAccountName: '手机真实百度',
        targetDrive: 'baidu',
        targetDirPath: '/跨盘',
        status: 'paused',
        totalFiles: 1,
        completedFiles: 0,
        totalBytes: 1024,
        transferredBytes: 0,
        concurrency: 2,
        items: [],
        summary: 'paused',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const fakeResumeCheck = await handleMobileApiRequest('/api/cross-transfer-jobs/ctj_android_real_block', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resume' }),
      });
      assert.equal(fakeResumeCheck.ok, false);
      assert.equal(fakeResumeCheck.status, 400);
      assert.ok(String(fakeResumeCheck.data.error).includes('Android 端暂不支持大文件跨盘中转'));
      assert.equal(String(fakeResumeCheck.data.error).includes('沙盒'), false, 'Android PATCH resume error MUST NOT mention 沙盒');
      getMobileStore().crossTransferJobs = getMobileStore().crossTransferJobs.filter((j) => j.id !== 'ctj_android_real_block');

      // 2) Sandbox -> Sandbox on Android DOES perform real recursive copy
      const nestedDir = mobileSandbox.ensureSandboxFolderPath('acc_sandbox_quark', '/手机多层/子层');
      mobileSandbox.createSandboxFile({
        accountId: 'acc_sandbox_quark',
        parentId: nestedDir.id,
        parentPath: nestedDir.path,
        name: 'deep.txt',
        sizeBytes: 512,
        mimeType: 'text/plain',
      });
      const rootFolder = getMobileStore().sandboxFiles.find(
        (f) => f.accountId === 'acc_sandbox_quark' && f.path === '/手机多层'
      )!;
      const sbJob = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: 'acc_sandbox_quark',
          targetAccountId: 'acc_sandbox_baidu',
          targetDirPath: '/手机跨盘接收',
          fileIds: [rootFolder.id],
        }),
      });
      assert.equal(sbJob.status, 201);
      assert.equal(sbJob.data.job.status, 'success');
      assert.equal(sbJob.data.job.totalFiles, 1);
      assert.ok(
        getMobileStore().sandboxFiles.some(
          (f) => f.accountId === 'acc_sandbox_baidu' && f.path === '/手机跨盘接收/手机多层/子层/deep.txt'
        ),
        'Mobile sandbox cross-transfer must recursively copy nested folders'
      );

      // 3) Mobile Baidu real text-convert preserves ?pwd=xxxx
      const mobTextRes = await handleMobileApiRequest('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: '度:https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx',
          targetAccountId: mobBaiduId,
          targetDirPath: '/来自：分享',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
        }),
      });
      assert.equal(mobTextRes.status, 200);
      assert.equal(mobTextRes.data.status, 'success');
      assert.equal(mobTextRes.data.replacements[0].driveType, 'baidu');
      assert.equal(mobTextRes.data.replacements[0].status, 'succeeded');
      assert.ok(mobTextRes.data.convertedText.includes('https://pan.baidu.com/s/1MobileNewBaidu?pwd='));

      // 4) Mobile 0-replacement text-convert returns failed honestly
      const mobFailRes = await handleMobileApiRequest('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: '度:https://pan.baidu.com/s/1_wAhjIBQisPNoqCCLmYM-g?pwd=slfx',
          targetAccountId: mobQuarkId,
          targetDirPath: '/来自：分享',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
        }),
      });
      assert.equal(mobFailRes.status, 200);
      assert.equal(mobFailRes.data.status, 'failed');
      assert.equal(mobFailRes.data.totals.succeeded, 0);
      assert.equal(mobFailRes.data.replacements[0].status, 'failed');
      assert.ok(mobFailRes.data.replacements[0].message.includes('跨平台不匹配'));
    });

    // ── 7. App Updater: unified version, compareSemver, detectClientPlatform, pickDownloadUrl ──
    await test('统一版本号 + compareSemver + detectClientPlatform + 平台下载链接精准匹配', async () => {
      const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8')) as {
        version: string;
      };
      assert.equal(pkg.version, '1.0.2');
      assert.equal(APP_VERSION, pkg.version);

      const healthRes = await callLocalApi('/api/health');
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.data.version, pkg.version);

      // compareSemver edge cases
      assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
      assert.equal(compareSemver('1.10.0', '1.2.0'), 1);
      assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
      assert.equal(compareSemver('v1.0.1', '1.0.1'), 0);
      assert.equal(compareSemver('1.2', '1.2.0'), 0);
      assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
      assert.equal(compareSemver('1.2.0', '1.10.0'), -1);
      assert.equal(compareSemver('1.0.1', '1.0.1-beta.1'), 1);
      assert.equal(compareSemver('1.0.1-beta.2', '1.0.1-beta.1'), 1);
      assert.equal(compareSemver('1.0.1-rc.1', '1.0.1-beta.9'), 1);

      // detectClientPlatform across Mac / Win / Android / Web
      assert.equal(detectClientPlatform({ isDesktop: true, desktopPlatform: 'darwin' }), 'mac');
      assert.equal(detectClientPlatform({ isDesktop: true, desktopPlatform: 'win32' }), 'win');
      assert.equal(
        detectClientPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Electron/36.9.5' }),
        'mac'
      );
      assert.equal(
        detectClientPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/36.9.5' }),
        'win'
      );
      assert.equal(detectClientPlatform({ isAndroidNative: true }), 'android');
      setForceAndroidNative(true);
      assert.equal(detectClientPlatform(), 'android');
      setForceAndroidNative(false);
      assert.equal(
        detectClientPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0' }),
        'web'
      );

      // pickDownloadUrl matching + fallback + safety guard
      const downloads = {
        mac: 'https://panlama.com/dl/Panlema-Studio-1.1.0-mac.dmg',
        win: 'https://panlama.com/dl/Panlema-Studio-1.1.0-win.exe',
        android: 'https://panlama.com/dl/Panlema-Studio-1.1.0-android.apk',
        fallback: 'https://panlama.com/download-hub',
      };
      assert.equal(pickDownloadUrl(downloads, 'mac'), downloads.mac);
      assert.equal(pickDownloadUrl(downloads, 'win'), downloads.win);
      assert.equal(pickDownloadUrl(downloads, 'android'), downloads.android);
      assert.equal(pickDownloadUrl(downloads, 'web'), downloads.fallback);
      assert.equal(pickDownloadUrl({}, 'mac'), DEFAULT_FALLBACK_DOWNLOAD_URL);
      assert.equal(pickDownloadUrl({ mac: 'javascript:alert(1)' }, 'mac'), DEFAULT_FALLBACK_DOWNLOAD_URL);

      // VITE_APP_UPDATE_URL env override
      assert.equal(getAppUpdateUrl(), DEFAULT_APP_UPDATE_URL);
      process.env.VITE_APP_UPDATE_URL = 'https://staging.panlama.com/custom-version.json';
      try {
        assert.equal(getAppUpdateUrl(), 'https://staging.panlama.com/custom-version.json');
      } finally {
        delete process.env.VITE_APP_UPDATE_URL;
      }
    });

    // ── 8. App Updater: checkAppUpdate full matrix ──
    await test('checkAppUpdate 全场景（有更新 / 无更新 / 跳过此版本 / 手动忽略跳过 / 强制更新 / 网络超时静默失败）', async () => {
      const memStore = new Map<string, string>();
      const mockStorage: StorageLike = {
        getItem: (k) => (memStore.has(k) ? memStore.get(k)! : null),
        setItem: (k, v) => {
          memStore.set(k, v);
        },
        removeItem: (k) => {
          memStore.delete(k);
        },
      };

      let seenCacheMode: RequestCache | undefined;
      let seenUrl = '';
      const makeMockFetch = (manifest: Record<string, unknown>): typeof fetch =>
        (async (input: RequestInfo | URL, init?: RequestInit) => {
          seenUrl = String(input);
          seenCacheMode = init?.cache;
          return makeJsonResponse(manifest);
        }) as typeof fetch;

      // 1) Normal update available
      const normalManifest = {
        latest: '1.2.0',
        releasedAt: '2026-12-22',
        notes: ['新增跨网盘流式搬运', '修复百度提取码保留问题'],
        downloads: {
          mac: 'https://panlama.com/dl/mac-1.2.0.dmg',
          win: 'https://panlama.com/dl/win-1.2.0.exe',
          android: 'https://panlama.com/dl/android-1.2.0.apk',
          fallback: 'https://panlama.com/tools',
        },
      };
      const hasUpd = await checkAppUpdate({
        manual: false,
        currentVersion: '1.0.1',
        platform: 'mac',
        storage: mockStorage,
        fetchImpl: makeMockFetch(normalManifest),
      });
      assert.equal(seenUrl, DEFAULT_APP_UPDATE_URL);
      assert.equal(seenCacheMode, 'no-store');
      assert.equal(hasUpd.hasUpdate, true);
      assert.equal(hasUpd.forceUpdate, false);
      assert.equal(hasUpd.suppressedBySkip, false);
      assert.equal(hasUpd.latestVersion, '1.2.0');
      assert.equal(hasUpd.downloadUrl, 'https://panlama.com/dl/mac-1.2.0.dmg');
      assert.deepEqual(hasUpd.notes, normalManifest.notes);

      // 2) Already up-to-date (no update)
      const noUpd = await checkAppUpdate({
        manual: true,
        currentVersion: '1.2.0',
        platform: 'win',
        storage: mockStorage,
        fetchImpl: makeMockFetch(normalManifest),
      });
      assert.equal(noUpd.hasUpdate, false);
      assert.equal(noUpd.error, undefined);
      assert.equal(noUpd.friendlyMessage, '当前已是最新版本 v1.2.0');

      // 3) Skipped version suppresses silent check
      setSkippedVersion('1.2.0', mockStorage);
      assert.equal(memStore.get(SKIPPED_VERSION_STORAGE_KEY), '1.2.0');
      const silentSkipped = await checkAppUpdate({
        manual: false,
        currentVersion: '1.0.1',
        platform: 'mac',
        storage: mockStorage,
        fetchImpl: makeMockFetch(normalManifest),
      });
      assert.equal(silentSkipped.hasUpdate, false);
      assert.equal(silentSkipped.suppressedBySkip, true);
      assert.equal(silentSkipped.latestVersion, '1.2.0');

      // 4) Manual check ignores skipped version and still surfaces update modal
      const manualOverridesSkip = await checkAppUpdate({
        manual: true,
        currentVersion: '1.0.1',
        platform: 'android',
        storage: mockStorage,
        fetchImpl: makeMockFetch(normalManifest),
      });
      assert.equal(manualOverridesSkip.hasUpdate, true);
      assert.equal(manualOverridesSkip.suppressedBySkip, false);
      assert.equal(manualOverridesSkip.downloadUrl, 'https://panlama.com/dl/android-1.2.0.apk');

      // 5) Force update (explicit forceUpdate: true) bypasses skipped version even on silent check
      const forceExplicit = await checkAppUpdate({
        manual: false,
        currentVersion: '1.0.1',
        platform: 'win',
        storage: mockStorage,
        fetchImpl: makeMockFetch({ ...normalManifest, forceUpdate: true }),
      });
      assert.equal(forceExplicit.hasUpdate, true);
      assert.equal(forceExplicit.forceUpdate, true);
      assert.equal(forceExplicit.suppressedBySkip, false);
      assert.equal(forceExplicit.downloadUrl, 'https://panlama.com/dl/win-1.2.0.exe');

      // 6) Force update via minVersion > currentVersion
      const forceByMin = await checkAppUpdate({
        manual: false,
        currentVersion: '1.0.1',
        platform: 'web',
        storage: mockStorage,
        fetchImpl: makeMockFetch({ ...normalManifest, minVersion: '1.1.0' }),
      });
      assert.equal(forceByMin.hasUpdate, true);
      assert.equal(forceByMin.forceUpdate, true);
      assert.equal(forceByMin.downloadUrl, 'https://panlama.com/tools');

      // 7) Network timeout: silent check swallows error quietly; manual check returns friendly message
      const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        })) as typeof fetch;

      const silentTimeout = await checkAppUpdate({
        manual: false,
        timeoutMs: 220,
        currentVersion: '1.0.1',
        storage: mockStorage,
        fetchImpl: hangingFetch,
      });
      assert.equal(silentTimeout.hasUpdate, false);
      assert.equal(silentTimeout.error, 'timeout');
      assert.equal(silentTimeout.friendlyMessage, undefined);

      const manualTimeout = await checkAppUpdate({
        manual: true,
        timeoutMs: 220,
        currentVersion: '1.0.1',
        storage: mockStorage,
        fetchImpl: hangingFetch,
      });
      assert.equal(manualTimeout.hasUpdate, false);
      assert.equal(manualTimeout.error, 'timeout');
      assert.equal(manualTimeout.friendlyMessage, UPDATE_CONNECT_ERROR_MESSAGE);

      // 8) Network rejection (offline / DNS failure)
      const failingFetch = (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch;
      const silentNetErr = await checkAppUpdate({
        manual: false,
        currentVersion: '1.0.1',
        storage: mockStorage,
        fetchImpl: failingFetch,
      });
      assert.equal(silentNetErr.hasUpdate, false);
      assert.ok(silentNetErr.error);
      assert.equal(silentNetErr.friendlyMessage, undefined);
    });

    // ── 9. One-click transfer-only mode (createShare: false) ──
    await test('一键转存仅转存模式（createShare: false）不建分享并保留成功结果', async () => {
      const res = await runFourInOnePipeline({
        links: [
          {
            url: 'https://pan.quark.cn/s/onlysave1234',
            passcode: '8888',
            driveType: 'quark',
            label: '仅转存测试资源',
          },
        ],
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/来自：分享',
        options: {
          cleanAds: true,
          insertPromo: false,
          cleanRename: true,
          createShare: false,
        },
      });
      assert.equal(res.status, 'success');
      assert.equal(res.totals.succeeded, 1);
      assert.equal(res.totals.failed, 0);
      assert.equal(res.totals.sharesCreated, 0);
      assert.equal(res.items.length, 1);
      assert.equal(res.items[0].status, 'success');
      assert.equal(res.items[0].transferSucceeded, true);
      assert.equal(res.items[0].shareDegraded, false);
      assert.equal(res.items[0].newShareUrl, null);
      assert.equal(res.items[0].newShareId, null);
      assert.ok(res.items[0].message.includes('仅转存模式'));
    });

    // ── 10. Graceful degradation when transfer succeeds but createShare is restricted ──
    await test('转存成功但创建分享受限时优雅降级保留转存成功状态', async () => {
      insertRealAccount('acc_real_quark_degrade', '夸克降级测号', 'quark', '__pus=degrade_test_cookie');
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/1/clouddrive/file/sort')) {
          return makeJsonResponse({
            code: 0,
            data: {
              list: [
                {
                  fid: 'q_saved_dir_1',
                  file_name: '已转存成功课程',
                  dir: false,
                  size: 4096,
                  format_type: 'application/pdf',
                },
              ],
            },
          });
        }
        if (url.includes('/1/clouddrive/share/sharepage/token')) {
          return makeJsonResponse({ code: 0, data: { stoken: 'stk_degrade', title: '降级测试资源' } });
        }
        if (url.includes('/1/clouddrive/share/sharepage/detail')) {
          return makeJsonResponse({
            code: 0,
            data: {
              list: [{ fid: 'sf1', share_fid_token: 'tok1', file_name: '已转存成功课程.pdf', dir: false, size: 4096 }],
            },
          });
        }
        if (url.includes('/1/clouddrive/share/sharepage/save')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'tsk_degrade' } });
        }
        if (url.includes('/1/clouddrive/task')) {
          return makeJsonResponse({
            code: 0,
            data: { status: 2, save_as: { save_as_top_fids: ['q_saved_dir_1'] } },
          });
        }
        // Fail on createShare (share/submit)
        if (url.includes('/1/clouddrive/share')) {
          return makeJsonResponse({ code: 41010, message: '分享操作过于频繁，请稍后再试' });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      try {
        const res = await runFourInOnePipeline({
          links: [
            {
              url: 'https://pan.quark.cn/s/degrade9988',
              passcode: '',
              driveType: 'quark',
              label: '降级测试资源',
            },
          ],
          targetAccountId: 'acc_real_quark_degrade',
          targetDirPath: '/来自：分享',
          targetDirId: 'fid_from_share_existing',
          options: {
            cleanAds: false,
            insertPromo: false,
            cleanRename: false,
            createShare: true,
          },
        });
        assert.equal(res.status, 'success');
        assert.equal(res.totals.succeeded, 1);
        assert.equal(res.totals.failed, 0);
        assert.equal(res.totals.sharesCreated, 0);
        const item = res.items[0];
        assert.equal(item.status, 'success');
        assert.equal(item.transferSucceeded, true);
        assert.equal(item.shareDegraded, true);
        assert.equal(item.newShareUrl, null);
        assert.ok(item.message.includes('文件已成功转存到目标目录'));
        assert.ok(item.message.includes('受限'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    // ── 11. Mixed Quark + Baidu links auto-match bound real accounts by platform ──
    await test('混合夸克+百度链接自动按平台匹配已绑定账号，未绑定平台单条报错不影响其他成功', async () => {
      insertRealAccount('acc_real_quark_mix', '夸克混合主号', 'quark', '__pus=mix_quark_cookie');
      insertRealAccount('acc_real_baidu_mix', '百度混合主号', 'baidu', 'BDUSS=mix_bduss; STOKEN=mix_stoken');

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        // Quark endpoints
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({
            code: 0,
            data: {
              list: [
                { fid: 'q_mix_dir', file_name: '来自：分享', dir: true, size: 0 },
                { fid: 'q_mix_file', file_name: '夸克电影.mp4', dir: false, size: 2048 },
              ],
            },
          });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/share/sharepage/token')) {
          return makeJsonResponse({ code: 0, data: { stoken: 'stk_mix', title: '夸克混合测试' } });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/share/sharepage/detail')) {
          return makeJsonResponse({
            code: 0,
            data: { list: [{ fid: 'sf_mix', share_fid_token: 'tok_mix', file_name: '夸克电影.mp4', dir: false, size: 2048 }] },
          });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/share/sharepage/save')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'tsk_mix' } });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/task')) {
          return makeJsonResponse({ code: 0, data: { status: 2, save_as: { save_as_top_fids: ['q_mix_file'] } } });
        }
        // Baidu endpoints
        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'mix_bds_tok' } });
        }
        if (url.includes('pan.baidu.com/share/verify')) {
          return makeJsonResponse({ errno: 0, randsk: 'mix_randsk' });
        }
        if (url.includes('pan.baidu.com/share/list')) {
          return makeJsonResponse({
            errno: 0,
            share_id: '778899',
            uk: '334455',
            title: '百度混合资料',
            list: [{ fs_id: 9001, server_filename: '百度资料.pdf', isdir: 0, size: 1024, path: '/百度资料.pdf' }],
          });
        }
        if (url.includes('pan.baidu.com/api/create')) {
          return makeJsonResponse({ errno: 0, fs_id: 1001, path: '/来自：分享' });
        }
        if (url.includes('pan.baidu.com/api/list')) {
          return makeJsonResponse({
            errno: 0,
            list: [{ fs_id: 9002, server_filename: '百度资料.pdf', isdir: 0, size: 1024, path: '/来自：分享/百度资料.pdf' }],
          });
        }
        if (url.includes('pan.baidu.com/share/transfer')) {
          return makeJsonResponse({
            errno: 0,
            extra: { list: [{ from: '/百度资料.pdf', to: '/来自：分享/百度资料.pdf', to_fs_id: 9002 }] },
          });
        }
        return makeJsonResponse({ code: 0, errno: 0, data: {} });
      }) as typeof fetch;

      try {
        const res = await runFourInOnePipeline({
          links: [
            { url: 'https://pan.quark.cn/s/mixquark01', passcode: '', driveType: 'quark', label: '夸克混合测试' },
            { url: 'https://pan.baidu.com/s/1mixbaidu02?pwd=abcd', passcode: 'abcd', driveType: 'baidu', label: '百度混合资料' },
            { url: 'https://www.alipan.com/s/mixali03', passcode: '', driveType: 'alipan', label: '阿里未绑定测试' },
          ],
          targetAccountId: 'acc_real_quark_mix',
          targetDirPath: '/来自：分享',
          options: { cleanAds: false, insertPromo: false, cleanRename: false, createShare: false },
        });
        assert.equal(res.status, 'partial');
        assert.equal(res.totals.succeeded, 2);
        assert.equal(res.totals.failed, 1);
        assert.equal(res.items[0].status, 'success');
        assert.equal(res.items[0].targetDrive, 'quark');
        assert.equal(res.items[1].status, 'success');
        assert.equal(res.items[1].targetDrive, 'baidu');
        assert.equal(res.items[2].status, 'failed');
        assert.ok(res.items[2].message.includes('未绑定'));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    // ── 12. transferExtra.ts single-layer directory path preservation ──
    await test('transferExtra.ts 单层目录（/来自：分享）不再被截断为 /我的推广资源', async () => {
      assert.equal(resolvePathTemplate('/来自：分享', '综合资源', '测试资源'), '/来自：分享');
      assert.equal(resolvePathTemplate('/单层目录/', '4K电影', '沙丘'), '/单层目录');
      assert.equal(resolvePathTemplate('/', '4K电影', '沙丘'), '/');
      assert.equal(resolvePathTemplate('/推广/{分类}', '考研资料', '数学'), '/推广/考研资料');

      const batchRes = await callLocalApi('/api/transfer/batch', {
        method: 'POST',
        body: JSON.stringify({
          rawText: 'https://pan.quark.cn/s/batchsingle123',
          targetAccountId: 'acc_sandbox_quark',
          pathTemplate: '/来自：分享',
          category: '综合资源',
          cleanAds: false,
          insertPromo: false,
          cleanRename: false,
          createShare: false,
        }),
      });
      assert.equal(batchRes.status, 200);
      assert.equal(batchRes.data.resolvedDir, '/来自：分享');
      assert.ok(String(batchRes.data.items?.[0]?.savedFolderPath || '').startsWith('/来自：分享'));
    });

    // ── 13. filesExtra.ts /directories nested subfolder queries for Quark & Baidu ──
    await test('filesExtra.ts /directories 支持夸克与百度按 parentId/parentPath 逐级读取子目录', async () => {
      insertRealAccount('acc_real_quark_dirs', '夸克目录测号', 'quark', '__pus=dirs_quark');
      insertRealAccount('acc_real_baidu_dirs', '百度目录测号', 'baidu', 'BDUSS=dirs_bduss; STOKEN=dirs_stoken');

      const seenUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/sort') && url.includes('pdir_fid=fid_from_share')) {
          return makeJsonResponse({
            code: 0,
            data: {
              list: [
                { fid: 'fid_sub_1', file_name: '子文件夹A', dir: true, size: 0 },
                { fid: 'fid_file_1', file_name: '视频.mp4', dir: false, size: 100 },
              ],
            },
          });
        }
        if (url.includes('pan.baidu.com/api/list') && url.includes(encodeURIComponent('/来自：分享/二级目录'))) {
          return makeJsonResponse({
            errno: 0,
            list: [
              { fs_id: 5001, server_filename: '三级文件夹B', isdir: 1, size: 0, path: '/来自：分享/二级目录/三级文件夹B' },
              { fs_id: 5002, server_filename: '说明.txt', isdir: 0, size: 50, path: '/来自：分享/二级目录/说明.txt' },
            ],
          });
        }
        return makeJsonResponse({ code: 0, errno: 0, data: { list: [] }, list: [] });
      }) as typeof fetch;

      try {
        const qRes = await callLocalApi(
          '/api/accounts/acc_real_quark_dirs/directories?parentId=fid_from_share&parentPath=' +
            encodeURIComponent('/来自：分享')
        );
        assert.equal(qRes.status, 200);
        assert.equal(qRes.data.directories.length, 1);
        assert.equal(qRes.data.directories[0].id, 'fid_sub_1');
        assert.equal(qRes.data.directories[0].path, '/来自：分享/子文件夹A');

        const bRes = await callLocalApi(
          '/api/accounts/acc_real_baidu_dirs/directories?parentPath=' +
            encodeURIComponent('/来自：分享/二级目录')
        );
        assert.equal(bRes.status, 200);
        assert.equal(bRes.data.directories.length, 1);
        assert.equal(bRes.data.directories[0].name, '三级文件夹B');
        assert.equal(bRes.data.directories[0].path, '/来自：分享/二级目录/三级文件夹B');
        assert.ok(seenUrls.some((u) => u.includes('pdir_fid=fid_from_share')));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    // ── 14. Baidu write operations: deleteFiles, renameFile, moveFiles + toolsRoutes wiring ──
    await test('baidu.ts 删广告（delete）、重命名（rename）、移动（move）与服务路由单测', async () => {
      insertRealAccount('acc_real_baidu_ops', '百度写操作号', 'baidu', 'BDUSS=ops_bduss; STOKEN=ops_stoken');
      const capturedOps: Array<{ opera: string; body: string }> = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'ops_bds_tok' } });
        }
        if (url.includes('pan.baidu.com/api/filemanager')) {
          const parsed = new URL(url);
          capturedOps.push({ opera: parsed.searchParams.get('opera') || '', body: String(init?.body || '') });
          return makeJsonResponse({ errno: 0, info: [] });
        }
        return makeJsonResponse({ errno: 0 });
      }) as typeof fetch;

      try {
        const delCount = await baiduAdapter.deleteFiles('BDUSS=ops; STOKEN=ok', ['/来自：分享/扫码进群.jpg']);
        assert.equal(delCount, 1);

        await baiduAdapter.renameFile('BDUSS=ops; STOKEN=ok', '/来自：分享/【公众号】电影.mkv', '电影.mkv');
        const moveCount = await baiduAdapter.moveFiles('BDUSS=ops; STOKEN=ok', ['/来自：分享/电影.mkv'], '/AI智能整理/4K电影');
        assert.equal(moveCount, 1);

        // Also test via Express route /api/tools/ad-remove/execute & /api/tools/batch-rename/execute
        const delRoute = await callLocalApi('/api/tools/ad-remove/execute', {
          method: 'POST',
          body: JSON.stringify({
            accountId: 'acc_real_baidu_ops',
            fileIds: ['9001'],
            filePaths: ['/来自：分享/广告二维码.png'],
            fileNames: ['广告二维码.png'],
            path: '/来自：分享',
          }),
        });
        assert.equal(delRoute.status, 200);
        assert.equal(delRoute.data.removedCount, 1);

        const renameRoute = await callLocalApi('/api/tools/batch-rename/execute', {
          method: 'POST',
          body: JSON.stringify({
            accountId: 'acc_real_baidu_ops',
            items: [{ fileId: '9002', filePath: '/来自：分享/旧名.mp4', newName: '新名.mp4' }],
          }),
        });
        assert.equal(renameRoute.status, 200);
        assert.equal(renameRoute.data.renamedCount, 1);

        assert.equal(capturedOps.filter((o) => o.opera === 'delete').length, 2);
        assert.equal(capturedOps.filter((o) => o.opera === 'rename').length, 2);
        assert.equal(capturedOps.filter((o) => o.opera === 'move').length, 1);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    // ── 15. Electron OTA Manager: SHA-256 verification, path-traversal block, atomic switch, crash rollback, minShellVersion ──
    await test('Electron OTA 热更新管理器（SHA-256 校验/篡改拒绝、路径穿越拦截、原子切换、崩溃自动回退、minShellVersion 门槛）', async () => {
      const otaTmpRoot = fs.mkdtempSync(path.join(TMP_DIR, 'ota-userData-'));

      // Build a valid .tar.gz OTA bundle
      const validTarGz: Buffer = otaManager.buildTarGzFromEntries([
        { name: 'dist/index.html', content: '<!doctype html><html><body>v1.0.2 OTA</body></html>' },
        { name: 'dist-server/server/index.js', content: 'console.log("ota-server-1.0.2");\n' },
        { name: 'package.json', content: JSON.stringify({ type: 'module', version: '1.0.2' }) },
      ]);
      const validSha256: string = otaManager.sha256Buffer(validTarGz);

      // 1) SHA-256 mismatch MUST reject and clean temp/staging files
      await assert.rejects(
        () =>
          otaManager.applyOtaUpdate({
            userDataDir: otaTmpRoot,
            shellVersion: '1.0.1',
            version: '1.0.2',
            bundleUrl: 'https://panlama.com/ota/panlema-ota-v1.0.2.tar.gz',
            sha256: '0'.repeat(64),
            minShellVersion: '1.0.1',
            fetchImpl: (async () => makeBinaryResponse(validTarGz)) as typeof fetch,
          }),
        /SHA-256 校验失败/
      );
      assert.equal(fs.existsSync(path.join(otaTmpRoot, 'ota', 'staging-1.0.2')), false);
      assert.equal(fs.existsSync(path.join(otaTmpRoot, 'ota', 'active.json')), false);

      // 2) Path traversal (`../evil.js` and `/etc/evil`) MUST be blocked!
      const evilTraversalTarGz: Buffer = otaManager.buildTarGzFromEntries([
        { name: 'dist/index.html', content: '<html>ok</html>' },
        { name: 'dist-server/server/index.js', content: 'ok' },
        { name: '../escaped-evil.txt', content: 'pwned' },
      ]);
      const evilSha = otaManager.sha256Buffer(evilTraversalTarGz);
      await assert.rejects(
        () =>
          otaManager.applyOtaUpdate({
            userDataDir: otaTmpRoot,
            shellVersion: '1.0.1',
            version: '1.0.2',
            bundleUrl: 'https://panlama.com/ota/evil.tar.gz',
            sha256: evilSha,
            fetchImpl: (async () => makeBinaryResponse(evilTraversalTarGz)) as typeof fetch,
          }),
        /目录穿越|路径穿越/
      );
      assert.equal(fs.existsSync(path.join(otaTmpRoot, 'ota', 'escaped-evil.txt')), false);

      const absTraversalTarGz: Buffer = otaManager.buildTarGzFromEntries([
        { name: '/etc/evil-ota.txt', content: 'pwned' },
      ]);
      await assert.rejects(
        () =>
          otaManager.applyOtaUpdate({
            userDataDir: otaTmpRoot,
            shellVersion: '1.0.1',
            version: '1.0.2',
            bundleUrl: 'https://panlama.com/ota/abs-evil.tar.gz',
            sha256: otaManager.sha256Buffer(absTraversalTarGz),
            fetchImpl: (async () => makeBinaryResponse(absTraversalTarGz)) as typeof fetch,
          }),
        /绝对路径穿越/
      );

      // 3) minShellVersion gate rejects when shellVersion < minShellVersion
      await assert.rejects(
        () =>
          otaManager.applyOtaUpdate({
            userDataDir: otaTmpRoot,
            shellVersion: '1.0.0',
            version: '1.1.0',
            bundleUrl: 'https://panlama.com/ota/v1.1.0.tar.gz',
            sha256: validSha256,
            minShellVersion: '1.0.1',
            fetchImpl: (async () => makeBinaryResponse(validTarGz)) as typeof fetch,
          }),
        /低于热更最低要求/
      );

      // 4) Valid bundle passes SHA-256, extracts cleanly, atomically writes active.json + current
      const applied = await otaManager.applyOtaUpdate({
        userDataDir: otaTmpRoot,
        shellVersion: '1.0.1',
        version: '1.0.2',
        bundleUrl: 'https://panlama.com/ota/panlema-ota-v1.0.2.tar.gz',
        sha256: validSha256,
        minShellVersion: '1.0.1',
        fetchImpl: (async () => makeBinaryResponse(validTarGz)) as typeof fetch,
      });
      assert.equal(applied.ok, true);
      assert.equal(applied.version, '1.0.2');

      const resolved = otaManager.resolveActiveOtaRuntime({
        userDataDir: otaTmpRoot,
        shellVersion: '1.0.1',
      });
      assert.equal(resolved.useOta, true);
      assert.equal(resolved.version, '1.0.2');
      assert.ok(resolved.staticDir.endsWith('dist'));
      assert.ok(resolved.serverEntry.endsWith(path.join('dist-server', 'server', 'index.js')));

      // If shell was later upgraded to >= 1.0.2 via installer, old OTA 1.0.2 is automatically bypassed
      const bypassedByNewShell = otaManager.resolveActiveOtaRuntime({
        userDataDir: otaTmpRoot,
        shellVersion: '1.0.2',
      });
      assert.equal(bypassedByNewShell.useOta, false);
      assert.equal(bypassedByNewShell.reason, 'ota_not_newer_than_shell');

      // 5) Simulated boot crash triggers automatic rollback to built-in dist + dist-server
      otaManager.recordOtaBootFailure(otaTmpRoot, '1.0.2', 'SyntaxError: simulated crash');
      const afterCrash = otaManager.resolveActiveOtaRuntime({
        userDataDir: otaTmpRoot,
        shellVersion: '1.0.1',
      });
      assert.equal(afterCrash.useOta, false);
      assert.equal(afterCrash.reason, 'previous_boot_failed');

      // 6) checkAppUpdate OTA eligibility matrix (desktop eligible vs shell too old vs android/web fallback)
      const otaManifest = {
        latest: '1.0.2',
        releasedAt: '2026-12-23',
        notes: ['新增应用内秒级热更新'],
        downloads: { mac: 'https://panlama.com/dl/mac-1.0.2.dmg' },
        ota: {
          version: '1.0.2',
          bundleUrl: 'https://panlama.com/ota/panlema-ota-v1.0.2.tar.gz',
          sha256: validSha256,
          minShellVersion: '1.0.1',
        },
      };
      const mockManifestFetch = (async () => makeJsonResponse(otaManifest)) as typeof fetch;

      const desktopOtaOk = await checkAppUpdate({
        manual: true,
        currentVersion: '1.0.1',
        shellVersion: '1.0.1',
        platform: 'mac',
        otaSupported: true,
        fetchImpl: mockManifestFetch,
        storage: null,
      });
      assert.equal(desktopOtaOk.hasUpdate, true);
      assert.equal(desktopOtaOk.otaEligible, true);
      assert.equal(desktopOtaOk.ota?.version, '1.0.2');

      const oldShellFallback = await checkAppUpdate({
        manual: true,
        currentVersion: '1.0.0',
        shellVersion: '1.0.0',
        platform: 'mac',
        otaSupported: true,
        fetchImpl: mockManifestFetch,
        storage: null,
      });
      assert.equal(oldShellFallback.hasUpdate, true);
      assert.equal(oldShellFallback.otaEligible, false);
      assert.equal(oldShellFallback.otaIneligibleReason, 'shell_version_too_old');

      const androidFallback = await checkAppUpdate({
        manual: true,
        currentVersion: '1.0.1',
        shellVersion: '1.0.1',
        platform: 'android',
        otaSupported: false,
        fetchImpl: mockManifestFetch,
        storage: null,
      });
      assert.equal(androidFallback.hasUpdate, true);
      assert.equal(androidFallback.otaEligible, false);
      assert.equal(androidFallback.otaIneligibleReason, 'non_desktop_platform');
    });

    // ── 16. v1.0.2: Real-time activeJobs merge + throttled DB progress persistence (no 2%/50% freeze) ──
    await test('v1.0.2 进度节流落库与 activeJobs 内存实时态合并（下载/上传进度实时推进不卡 2%/50%）', async () => {
      insertRealAccount('acc_v102_src_q', 'v102源夸克', 'quark', '__pus=v102_src_quark_cookie');
      insertRealAccount('acc_v102_dst_u', 'v102目标UC', 'uc', '__pus=v102_dst_uc_cookie');

      // Use 60ms throttle interval in test so we verify both in-memory merge AND throttled DB writes quickly
      setProgressPersistIntervalMsForTest(60);
      const totalPayloadBytes = 2 * 1024 * 1024; // 2 MB -> 2 chunks (1MB each)
      let releaseSecondDlChunk!: () => void;
      const secondDlGate = new Promise<void>((r) => {
        releaseSecondDlChunk = r;
      });
      let firstDlChunkSent!: () => void;
      const firstDlSentPromise = new Promise<void>((r) => {
        firstDlChunkSent = r;
      });
      let releaseSecondPut!: () => void;
      const secondPutGate = new Promise<void>((r) => {
        releaseSecondPut = r;
      });
      let firstPutDone!: () => void;
      const firstPutDonePromise = new Promise<void>((r) => {
        firstPutDone = r;
      });

      let putCallIndex = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();

        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
          return makeJsonResponse({
            code: 0,
            data: [
              {
                fid: 'q_big_1',
                file_name: 'large-movie.mkv',
                size: totalPayloadBytes,
                download_url: 'https://dl-quark.example/q_big_1',
              },
            ],
          });
        }
        if (url === 'https://dl-quark.example/q_big_1') {
          const half = new Uint8Array(totalPayloadBytes / 2).fill(0x55);
          const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
              controller.enqueue(half);
              firstDlChunkSent();
              await secondDlGate;
              controller.enqueue(half);
              controller.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': String(totalPayloadBytes),
            },
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
        }
        if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
          return makeJsonResponse({ code: 0, data: { fid: 'uc_v102_dir' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          return makeJsonResponse({
            code: 0,
            metadata: { part_size: 1024 * 1024 },
            data: {
              task_id: 'uc_v102_task',
              obj_key: 'uc/v102/large-movie.mkv',
              bucket: 'uc-pds',
              upload_id: 'uc_v102_uid',
              upload_url: 'https://pds.uc.cn',
              auth_info: 'uc_v102_auth',
              callback: { callbackUrl: 'https://cb.uc.cn' },
            },
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: false } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/auth')) {
          return makeJsonResponse({ code: 0, data: { auth_key: 'OSS V102:sig' } });
        }
        if (method === 'PUT' && url.includes('uc-pds.pds.uc.cn')) {
          putCallIndex++;
          if (putCallIndex === 1) {
            setTimeout(() => firstPutDone(), 10);
            return new Response('', { status: 200, headers: { etag: '"etag-1"' } });
          }
          await secondPutGate;
          return new Response('', { status: 200, headers: { etag: '"etag-2"' } });
        }
        if (method === 'POST' && url.includes('uc-pds.pds.uc.cn')) {
          return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          return makeJsonResponse({
            code: 0,
            data: { fid: 'uc_v102_fin', file_name: 'large-movie.mkv', size: totalPayloadBytes },
          });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      try {
        const started = await startCrossTransferJob({
          sourceAccountId: 'acc_v102_src_q',
          targetAccountId: 'acc_v102_dst_u',
          targetDirPath: '/v102进度测试',
          fileIds: ['q_big_1'],
          sourceItems: [
            {
              id: 'q_big_1',
              name: 'large-movie.mkv',
              path: '/large-movie.mkv',
              isDir: false,
              sizeBytes: totalPayloadBytes,
            },
          ],
          concurrency: 1,
          waitForCompletion: false,
        });

        // Wait until first 50% of download arrives
        await firstDlSentPromise;
        await new Promise((r) => setTimeout(r, 80));

        // 1) In-memory real-time progress via GET /api/cross-transfer-jobs/:id and list endpoint
        const midDlSingle = await callLocalApi(`/api/cross-transfer-jobs/${started.job.id}`);
        assert.equal(midDlSingle.status, 200);
        assert.equal(midDlSingle.data.job.status, 'running');
        assert.equal(midDlSingle.data.job.items[0].progress, 25, 'Download halfway should report 25% (not stuck at 2%)');
        assert.ok(midDlSingle.data.job.transferredBytes > 0, 'transferredBytes must advance during download');

        const midDlList = await callLocalApi('/api/cross-transfer-jobs');
        const listHit = midDlList.data.jobs.find((j: any) => j.id === started.job.id);
        assert.equal(listHit.items[0].progress, 25);

        // Release download -> enter upload chunk #1 -> wait for chunk #1 done while chunk #2 is gated
        releaseSecondDlChunk();
        await firstPutDonePromise;
        await new Promise((r) => setTimeout(r, 90));

        const midUpSingle = await callLocalApi(`/api/cross-transfer-jobs/${started.job.id}`);
        assert.equal(midUpSingle.data.job.items[0].progress, 75, 'Upload 1/2 chunk should report 75% (not stuck at 50%)');
        assert.equal(midUpSingle.data.job.items[0].chunksDone, 1);
        assert.equal(midUpSingle.data.job.items[0].chunksTotal, 2);

        // Verify throttled DB persistence also wrote intermediate progress (> 50%) directly to SQLite!
        const dbRow = db
          .prepare('SELECT items_json, transferred_bytes FROM cross_transfer_jobs WHERE id = ?')
          .get(started.job.id) as { items_json: string; transferred_bytes: number };
        const persistedItems = JSON.parse(dbRow.items_json);
        assert.ok(
          persistedItems[0].progress >= 50,
          `Expected throttled DB snapshot progress >= 50, got ${persistedItems[0].progress}`
        );
        assert.ok(dbRow.transferred_bytes > 0);

        // Finish upload
        releaseSecondPut();
        for (let i = 0; i < 40; i++) {
          const cur = getCrossTransferJobById(started.job.id);
          if (cur && cur.status !== 'running') break;
          await new Promise((r) => setTimeout(r, 25));
        }
        const doneJob = getCrossTransferJobById(started.job.id)!;
        assert.equal(doneJob.status, 'success');
        assert.equal(doneJob.items[0].progress, 100);
        assert.equal(doneJob.items[0].chunksDone, 2);
      } finally {
        setProgressPersistIntervalMsForTest(null);
        globalThis.fetch = originalFetch;
      }
    });

    // ── 17. v1.0.2: POST /api/cross-transfer async returns jobId immediately + VIP & param validation ──
    await test('v1.0.2 POST /api/cross-transfer 异步立即返回 jobId（不阻塞）+ VIP 权限与参数校验一致', async () => {
      // 1) VIP gate check in free mode
      deactivateLicense();
      try {
        const freeBlock = await callLocalApi('/api/cross-transfer', {
          method: 'POST',
          body: JSON.stringify({
            sourceAccountId: 'acc_sandbox_quark',
            targetAccountId: 'acc_sandbox_baidu',
            fileIds: ['dir_q_movies'],
          }),
        });
        assert.equal(freeBlock.status, 403);
        assert.equal(freeBlock.data.code, 'VIP_REQUIRED');
      } finally {
        await activateLicense(validVipCode);
      }

      // 2) Missing params return 400
      const badParams = await callLocalApi('/api/cross-transfer', {
        method: 'POST',
        body: JSON.stringify({ sourceAccountId: 'acc_sandbox_quark', targetAccountId: 'acc_sandbox_baidu', fileIds: [] }),
      });
      assert.equal(badParams.status, 400);

      // 3) Slow real streaming job returns immediately with jobId & status=running (does NOT block!)
      insertRealAccount('acc_async_q', '异步源夸克', 'quark', '__pus=async_q_cookie');
      insertRealAccount('acc_async_u', '异步目标UC', 'uc', '__pus=async_u_cookie');

      let releaseSlowDownload!: () => void;
      const slowDlGate = new Promise<void>((r) => {
        releaseSlowDownload = r;
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
          return makeJsonResponse({
            code: 0,
            data: [{ fid: 'q_slow_1', file_name: 'slow.bin', size: 16, download_url: 'https://dl-quark.example/q_slow_1' }],
          });
        }
        if (url === 'https://dl-quark.example/q_slow_1') {
          await slowDlGate;
          return makeBinaryResponse('async-payload-16');
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
        }
        if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
          return makeJsonResponse({ code: 0, data: { fid: 'uc_async_dir' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'ut_async', obj_key: 'obj/slow.bin' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: true } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          return makeJsonResponse({ code: 0, data: { fid: 'uc_up_slow', file_name: 'slow.bin', size: 16 } });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      try {
        const t0 = Date.now();
        const res = await callLocalApi('/api/cross-transfer', {
          method: 'POST',
          body: JSON.stringify({
            sourceAccountId: 'acc_async_q',
            targetAccountId: 'acc_async_u',
            targetDirPath: '/异步队列测试',
            fileIds: ['q_slow_1'],
            sourceItems: [{ id: 'q_slow_1', name: 'slow.bin', path: '/slow.bin', isDir: false, sizeBytes: 16 }],
          }),
        });
        const elapsedMs = Date.now() - t0;
        assert.equal(res.status, 200);
        assert.ok(res.data.jobId && String(res.data.jobId).startsWith('ctj_'), 'Must return jobId immediately');
        assert.equal(res.data.job.id, res.data.jobId);
        assert.equal(res.data.status, 'running', 'Real transfer must start asynchronously without blocking');
        assert.ok(elapsedMs < 1500, `Async POST /api/cross-transfer should return promptly, took ${elapsedMs}ms`);

        // Release download and verify background task finishes
        releaseSlowDownload();
        for (let i = 0; i < 40; i++) {
          const polled = await callLocalApi(`/api/cross-transfer-jobs/${res.data.jobId}`);
          if (polled.data.job.status === 'success') break;
          await new Promise((r) => setTimeout(r, 25));
        }
        const finalPolled = await callLocalApi(`/api/cross-transfer-jobs/${res.data.jobId}`);
        assert.equal(finalPolled.data.job.status, 'success');
      } finally {
        releaseSlowDownload();
        globalThis.fetch = originalFetch;
      }
    });

    // ── 18. v1.0.2: Chunk retry with exponential backoff + Baidu >4GB dynamic block size + dlink 302 Cookie/UA & 403/31360 ──
    await test('v1.0.2 分片指数退避重试（Quark/UC/Baidu）+ 百度 >4GB 动态分片 + dlink 302 重定向与 403/31360 报错', async () => {
      const GIB = 1024 * 1024 * 1024;
      const MIB = 1024 * 1024;

      // 1) Baidu dynamic block size calculation
      assert.equal(baiduAdapter.selectBaiduBlockSize(1024), 4 * MIB);
      assert.equal(baiduAdapter.selectBaiduBlockSize(4 * GIB), 4 * MIB, 'Exactly 4GB uses 4MB');
      assert.equal(baiduAdapter.selectBaiduBlockSize(4 * GIB + 1), 16 * MIB, '>4GB uses 16MB');
      assert.equal(baiduAdapter.selectBaiduBlockSize(16 * GIB), 16 * MIB, 'Exactly 16GB uses 16MB');
      assert.equal(baiduAdapter.selectBaiduBlockSize(16 * GIB + 1), 32 * MIB, '>16GB uses 32MB');

      // 2) Exponential backoff retry delays & max 3 retries
      const observedDelays: number[] = [];
      let attempts = 0;
      const retryResult = await withChunkRetry(
        async () => {
          attempts++;
          if (attempts <= 3) {
            throw Object.assign(new Error('fetch failed: ECONNRESET'), { code: 'ECONNRESET' });
          }
          return 'ok-on-4th';
        },
        {
          maxRetries: 3,
          baseDelayMs: 5,
          onRetry: (_attempt, delayMs) => observedDelays.push(delayMs),
        }
      );
      assert.equal(retryResult, 'ok-on-4th');
      assert.equal(attempts, 4);
      assert.deepEqual(observedDelays, [5, 10, 20], 'Expected exponential backoff 1x, 2x, 4x');

      // 3) Adapter-level chunk upload retry on 429 & 503 for Quark, UC, and Baidu
      setChunkRetryBaseDelayMsForTest(5);
      try {
        // Quark chunk retry: fails 429 then 503 then succeeds
        let quarkPutAttempts = 0;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method || 'GET').toUpperCase();
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/pre')) {
            return makeJsonResponse({
              code: 0,
              metadata: { part_size: 1024 * 1024 },
              data: {
                task_id: 'q_rt_1',
                obj_key: 'q/rt.bin',
                bucket: 'q-pds',
                upload_id: 'q_uid',
                upload_url: 'https://pds.quark.cn',
                auth_info: 'q_auth',
                callback: {},
              },
            });
          }
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/update/hash')) {
            return makeJsonResponse({ code: 0, data: { finish: false } });
          }
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/auth')) {
            return makeJsonResponse({ code: 0, data: { auth_key: 'OSS Q:sig' } });
          }
          if (method === 'PUT' && url.includes('q-pds.pds.quark.cn')) {
            quarkPutAttempts++;
            if (quarkPutAttempts === 1) return new Response('Too Many Requests', { status: 429 });
            if (quarkPutAttempts === 2) return new Response('Service Unavailable', { status: 503 });
            return new Response('', { status: 200, headers: { etag: '"q-etag-ok"' } });
          }
          if (method === 'POST' && url.includes('q-pds.pds.quark.cn')) {
            return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
          }
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/finish')) {
            return makeJsonResponse({ code: 0, data: { fid: 'q_rt_fid', file_name: 'rt.bin', size: 128 } });
          }
          return makeJsonResponse({ code: 0, data: {} });
        }) as typeof fetch;

        const qUploaded = await quarkAdapter.uploadFile('__pus=q_cookie', '0', 'rt.bin', Buffer.alloc(128, 1));
        assert.equal(qUploaded.id, 'q_rt_fid');
        assert.equal(quarkPutAttempts, 3, 'Quark chunk PUT should retry on 429 and 503');

        // Baidu superfile2 chunk retry: fails 502 then succeeds
        let baiduPartAttempts = 0;
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_rt_tok' } });
          }
          if (url.includes('pan.baidu.com/api/precreate')) {
            return makeJsonResponse({ errno: 0, return_type: 1, uploadid: 'bd_up_1', block_list: [0] });
          }
          if (url.includes('c3.pcs.baidu.com/rest/2.0/pcs/superfile2')) {
            baiduPartAttempts++;
            if (baiduPartAttempts === 1) {
              return new Response('Bad Gateway', { status: 502 });
            }
            return makeJsonResponse({ md5: '0123456789abcdef0123456789abcdef' });
          }
          if (url.includes('pan.baidu.com/api/create')) {
            return makeJsonResponse({ errno: 0, fs_id: 889900, path: '/测试/bd.bin', size: 128 });
          }
          return makeJsonResponse({ errno: 0 });
        }) as typeof fetch;

        const bUploaded = await baiduAdapter.uploadFile(
          'BDUSS=bd_cookie; STOKEN=bd_st',
          '/测试',
          'bd.bin',
          Buffer.alloc(128, 2)
        );
        assert.equal(bUploaded.id, '889900');
        assert.equal(baiduPartAttempts, 2, 'Baidu superfile2 chunk POST should retry on 502');

        // 4) Baidu dlink cross-origin 302 redirect preserves Cookie + User-Agent across *.baidupcs.com
        const redirectHops: Array<{ url: string; cookie: string; ua: string }> = [];
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const headers = (init?.headers || {}) as Record<string, string>;
          redirectHops.push({ url, cookie: headers.Cookie || '', ua: headers['User-Agent'] || '' });
          if (url.startsWith('https://d.pcs.baidu.com/file/123')) {
            return new Response('', {
              status: 302,
              headers: {
                location: 'https://bjbgp01.baidupcs.com/file/final?fin=test.mkv',
                'set-cookie': 'PCS_HOP=hop1; Path=/',
              },
            });
          }
          return makeBinaryResponse('baidu-302-ok');
        }) as typeof fetch;

        const dlRes = await baiduAdapter.fetchBaiduDownloadStream(
          'https://d.pcs.baidu.com/file/123',
          'BDUSS=my_bduss; STOKEN=my_stoken'
        );
        assert.equal(await dlRes.text(), 'baidu-302-ok');
        assert.equal(redirectHops.length, 2);
        assert.equal(redirectHops[1].ua, 'pan.baidu.com');
        assert.ok(redirectHops[1].cookie.includes('BDUSS=my_bduss'), '302 hop to baidupcs.com must preserve BDUSS Cookie');
        assert.ok(redirectHops[1].cookie.includes('PCS_HOP=hop1'), '302 hop must merge Set-Cookie');

        // 5) Baidu 403 / 31360 returns clear plain-language Chinese error and NEVER mentions 沙盒
        globalThis.fetch = (async () =>
          makeJsonResponse({ error_code: 31360, error_msg: 'url expired' }, 403)) as typeof fetch;
        await assert.rejects(
          () => baiduAdapter.fetchBaiduDownloadStream('https://d.pcs.baidu.com/file/31360', 'BDUSS=x'),
          (err: any) => {
            assert.ok(err.message.includes('31360'));
            assert.equal(err.message.includes('沙盒'), false, 'Baidu 31360 error MUST NOT mention 沙盒');
            return true;
          }
        );

        globalThis.fetch = (async () => new Response('Forbidden', { status: 403 })) as typeof fetch;
        await assert.rejects(
          () => baiduAdapter.fetchBaiduDownloadStream('https://d.pcs.baidu.com/file/403', 'BDUSS=x'),
          (err: any) => {
            assert.ok(err.message.includes('403') || err.message.includes('风控'));
            assert.equal(err.message.includes('沙盒'), false, 'Baidu 403 error MUST NOT mention 沙盒');
            return true;
          }
        );
      } finally {
        setChunkRetryBaseDelayMsForTest(null);
        globalThis.fetch = originalFetch;
      }
    });

    // ── 19. v1.0.2: Temp transfer dir orphan .part cleanup + statfs disk space pre-check ──
    await test('v1.0.2 临时中转目录孤儿 .part 启动清理 + statfs 剩余空间预检（含 128MB 安全余量与降级）', async () => {
      const customTempDir = fs.mkdtempSync(path.join(TMP_DIR, 'panlema-temp-check-'));
      const prevEnv = process.env.PANLEMA_TEMP_DIR;
      process.env.PANLEMA_TEMP_DIR = customTempDir;

      try {
        assert.equal(getTempTransferDir(), path.resolve(customTempDir));

        // 1) Orphan .part files cleaned while non-.part files preserved
        const orphan1 = path.join(customTempDir, '1700000_aaa.part');
        const orphan2 = path.join(customTempDir, '1700001_bbb.part');
        const keepFile = path.join(customTempDir, 'keep-me.txt');
        fs.writeFileSync(orphan1, 'orphan1');
        fs.writeFileSync(orphan2, 'orphan2');
        fs.writeFileSync(keepFile, 'keep');

        const cleaned = cleanupOrphanTempPartFiles();
        assert.equal(cleaned.scanned, 2);
        assert.equal(cleaned.removed, 2);
        assert.equal(fs.existsSync(orphan1), false);
        assert.equal(fs.existsSync(orphan2), false);
        assert.equal(fs.existsSync(keepFile), true);

        // 2) Disk space pre-check rejects when available < fileSize + 128MB
        const lowDiskStatfs = (async () => ({
          bavail: 100, // 100 * 1MB = 100MB (< 50MB + 128MB)
          bsize: 1024 * 1024,
        })) as unknown as typeof fs.promises.statfs;
        await assert.rejects(
          () => ensureSufficientTempDiskSpace(50 * 1024 * 1024, customTempDir, lowDiskStatfs),
          (err: any) => {
            assert.equal(err.statusCode, 507);
            assert.ok(err.message.includes('磁盘空间不足'));
            assert.ok(err.message.includes('128 MB'));
            return true;
          }
        );

        // 3) Sufficient disk space passes cleanly
        const plentyDiskStatfs = (async () => ({
          bavail: 1024, // 1024 * 1MB = 1GB (> 50MB + 128MB)
          bsize: 1024 * 1024,
        })) as unknown as typeof fs.promises.statfs;
        const okCheck = await ensureSufficientTempDiskSpace(50 * 1024 * 1024, customTempDir, plentyDiskStatfs);
        assert.equal(okCheck.checked, true);
        assert.equal(okCheck.requiredBytes, 50 * 1024 * 1024 + TEMP_DISK_SAFETY_MARGIN_BYTES);

        // 4) Unsupported statfs degrades gracefully instead of crashing
        const unsupportedStatfs = (async () => {
          throw Object.assign(new Error('ENOSYS'), { code: 'ENOSYS' });
        }) as unknown as typeof fs.promises.statfs;
        const degraded = await ensureSufficientTempDiskSpace(50 * 1024 * 1024, customTempDir, unsupportedStatfs);
        assert.equal(degraded.checked, false);

        // 5) Real cross-transfer job fails cleanly with 507 disk space message before downloading
        setStatfsImplForTest(lowDiskStatfs);
        insertRealAccount('acc_lowdisk_q', '低盘源夸克', 'quark', '__pus=lowdisk_q');
        insertRealAccount('acc_lowdisk_u', '低盘目标UC', 'uc', '__pus=lowdisk_u');
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method || 'GET').toUpperCase();
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
            return makeJsonResponse({
              code: 0,
              data: [{ fid: 'q_huge', file_name: 'huge.mkv', size: 200 * 1024 * 1024, download_url: 'https://dl-quark.example/q_huge' }],
            });
          }
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
            return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
            return makeJsonResponse({ code: 0, data: { fid: 'uc_low_dir' } });
          }
          throw new Error(`Should not start download when disk space is insufficient: ${url}`);
        }) as typeof fetch;

        const lowDiskJob = await startCrossTransferJob({
          sourceAccountId: 'acc_lowdisk_q',
          targetAccountId: 'acc_lowdisk_u',
          targetDirPath: '/低空间测试',
          fileIds: ['q_huge'],
          sourceItems: [
            { id: 'q_huge', name: 'huge.mkv', path: '/huge.mkv', isDir: false, sizeBytes: 200 * 1024 * 1024 },
          ],
          concurrency: 1,
          waitForCompletion: true,
        });
        assert.equal(lowDiskJob.job.status, 'failed');
        assert.ok(lowDiskJob.job.items[0].message.includes('磁盘空间不足'));
      } finally {
        setStatfsImplForTest(null);
        globalThis.fetch = originalFetch;
        if (prevEnv === undefined) {
          delete process.env.PANLEMA_TEMP_DIR;
        } else {
          process.env.PANLEMA_TEMP_DIR = prevEnv;
        }
      }
    });

    console.log(`\n🎉 全部 ${passed} 项单元测试 100% PASS！\n`);
  } finally {
    server.close();
  }
}

runUnitTests()
  .catch((err) => {
    console.error('\n❌ 单元测试失败:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
