import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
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
import { resolvePromoItemsToInsert } from '../server/services/promoAssets.js';
import { DOCX_MIME_TYPE } from '../server/utils/docxBuilder.js';
import { resolveMobilePromoItems } from '../src/mobile-engine/pipelineEngine.js';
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
            if (String(opts.body || '').includes('isdir=1')) {
              const pMatch = decodeURIComponent(String(opts.body || '')).match(/path=([^&]+)/);
              const createdPath = pMatch ? pMatch[1] : '/来自：分享';
              return jsonResp({ errno: 0, fs_id: 999, path: createdPath });
            }
            const pMatch = decodeURIComponent(String(opts.body || '')).match(/path=([^&]+)/);
            const filePath = pMatch ? pMatch[1] : '/手机跨盘/提示词优化文字版.docx';
            return jsonResp({ errno: 0, fs_id: 1888, path: filePath, size: 11264 });
          }
          if (opts.url.includes('pan.baidu.com/api/precreate')) {
            return jsonResp({ errno: 0, uploadid: 'mob_bd_upload_1', return_type: 1, block_list: [0] });
          }
          if (opts.url.includes('d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload')) {
            return jsonResp({ servers: [{ server: 'https://nj02ct01.pcs.baidu.com' }] });
          }
          if (opts.url.includes('nj02ct01.pcs.baidu.com/rest/2.0/pcs/superfile2')) {
            return jsonResp({ md5: 'mob_pcs_slice_md5_01' });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/config')) {
            return jsonResp({ code: 0, data: {} }, 200, ['__puus=mob_refreshed_puus; Domain=.quark.cn; Path=/']);
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
            if (opts.url.includes('pdir_fid=q_mob_folder_test')) {
              return jsonResp({
                code: 0,
                metadata: { _total: 1 },
                data: {
                  list: [
                    {
                      fid: 'q_mob_docx_1',
                      file_name: '提示词优化文字版.docx',
                      dir: false,
                      file_type: 1,
                      size: 24,
                    },
                  ],
                },
              });
            }
            return jsonResp({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
            return jsonResp({
              code: 0,
              data: [
                {
                  fid: 'q_mob_docx_1',
                  file_name: '提示词优化文字版.docx',
                  size: 24,
                  download_url: 'https://dl-mob.quark.cn/redirect_file_1',
                },
              ],
            });
          }
          if (opts.url === 'https://dl-mob.quark.cn/redirect_file_1') {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://cdn-mob.pds.quark.cn/real_docx_bytes' },
              setCookies: [],
              data: '',
            };
          }
          if (opts.url === 'https://cdn-mob.pds.quark.cn/real_docx_bytes') {
            const cookieHdr = opts.headers?.Cookie || opts.headers?.cookie || '';
            if (!cookieHdr.includes('__puus=mob_refreshed_puus')) {
              return { status: 403, ok: false, finalUrl: opts.url, headers: {}, setCookies: [], data: '' };
            }
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: { 'content-type': 'application/octet-stream' },
              setCookies: [],
              data: Buffer.from('Panlema Mobile Cross Doc').toString('base64'),
            };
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

      // 1) Real streaming cross-transfer on Android (Quark folder -> Baidu dynamic PCS multipart upload)
      const realMobJobRes = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: mobQuarkId,
          targetAccountId: mobBaiduId,
          targetDirPath: '/手机跨盘接收',
          fileIds: ['q_mob_folder_test'],
          sourceItems: [
            {
              id: 'q_mob_folder_test',
              name: '盘了嘛测试',
              path: '/来自：分享/盘了嘛测试',
              isDir: true,
              sizeBytes: 0,
            },
          ],
          waitForCompletion: true,
        }),
      });
      assert.equal(realMobJobRes.ok, true, 'Android real Quark -> Baidu streaming cross-transfer should succeed');
      assert.equal(realMobJobRes.status, 201);
      assert.equal(realMobJobRes.data.job.status, 'success');
      assert.equal(realMobJobRes.data.job.completedFiles, 1);
      assert.equal(realMobJobRes.data.job.items[0].targetPath, '/手机跨盘接收/盘了嘛测试/提示词优化文字版.docx');

      // Unsupported drive (e.g. alipan) on Android MUST still reject honestly without fake job
      const aliBind = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'alipan', mode: 'real', name: '手机阿里号', cookie: 'ali_token_1234567890123456' }),
      });
      const unsupportedRes = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: aliBind.data.account.id,
          targetAccountId: mobBaiduId,
          targetDirPath: '/跨盘',
          fileIds: ['any_file_1'],
        }),
      });
      assert.equal(unsupportedRes.ok, false);
      assert.equal(unsupportedRes.status, 400);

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
      assert.equal(pkg.version, '1.0.4');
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

    // ── 9. Quark -> Baidu Cross-Transfer: __puus Set-Cookie refresh + 302 redirect Cookie preservation + locateupload ──
    await test('夸克→百度跨盘搬运：自动刷新 __puus 下载凭证、302 跨子域保留 Cookie 防 403 与百度 locateupload 动态节点', async () => {
      insertRealAccount('acc_q_403_fix', '夸克测试源', 'quark', '__pus=long_lived_pus; __puus=stale_expired_puus');
      insertRealAccount('acc_b_403_fix', '百度测试目标', 'baidu', 'BDUSS=mock_bduss_ok; STOKEN=mock_stoken_ok');

      let redirectedCookieSeen = '';
      let usedDynamicPcsServer = false;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers || {}) as Record<string, string>;

        // 1) Quark /config issues fresh __puus
        if (url.includes('drive-pc.quark.cn/1/clouddrive/config')) {
          return makeJsonResponse(
            { code: 0, data: {} },
            200,
            { 'set-cookie': '__puus=fresh_valid_puus_999; Path=/; Domain=.quark.cn' }
          );
        }

        // 2) Quark /file/download returns initial CDN host that will 302 redirect to another *.quark.cn host
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
          assert.ok(
            String(headers.Cookie || '').includes('__puus=fresh_valid_puus_999'),
            'file/download should send refreshed __puus'
          );
          return makeJsonResponse({
            code: 0,
            data: [
              {
                fid: 'fid_apk_zip',
                file_name: 'Panlema-Studio-1.0.1-Android.apk.zip',
                size: 24,
                download_url: 'https://dl-entry.quark.cn/file/apk.zip',
              },
            ],
          });
        }

        // 3) First CDN hop 302-redirects to second *.pds.quark.cn subdomain
        if (url === 'https://dl-entry.quark.cn/file/apk.zip') {
          if (!String(headers.Cookie || '').includes('__puus=fresh_valid_puus_999')) {
            return makeBinaryResponse('Forbidden stale puus', 403);
          }
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://dl-pc-sz.pds.quark.cn/file/apk.zip?token=ok' },
          });
        }

        // 4) Second CDN hop MUST still carry refreshed __puus Cookie (preventing Node fetch cross-origin strip 403)
        if (url.startsWith('https://dl-pc-sz.pds.quark.cn/file/apk.zip')) {
          redirectedCookieSeen = String(headers.Cookie || '');
          if (!redirectedCookieSeen.includes('__puus=fresh_valid_puus_999')) {
            return makeBinaryResponse('Forbidden missing cookie after redirect', 403);
          }
          return makeBinaryResponse('PK\x03\x04_MOCK_ZIP_PAYLOAD_24');
        }

        // 5) Baidu target folder + bdstoken + precreate + locateupload + superfile2 + create
        if (url.includes('pan.baidu.com/api/list')) {
          return makeJsonResponse({ errno: 0, list: [] });
        }
        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_ok_102' } });
        }
        if (url.includes('pan.baidu.com/api/precreate')) {
          return makeJsonResponse({ errno: 0, return_type: 1, uploadid: 'up_102', block_list: [0] });
        }
        if (url.includes('d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload')) {
          return makeJsonResponse({
            error_code: 0,
            servers: [{ server: 'http://c5.pcs.baidu.com' }, { server: 'https://c5.pcs.baidu.com' }],
          });
        }
        if (url.includes('c5.pcs.baidu.com/rest/2.0/pcs/superfile2')) {
          usedDynamicPcsServer = true;
          return makeJsonResponse({ md5: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' });
        }
        if (url.includes('pan.baidu.com/api/create')) {
          return makeJsonResponse({ errno: 0, fs_id: 987654, path: '/Panlema-Studio-1.0.1-Android.apk.zip', size: 24 });
        }

        return makeJsonResponse({ code: 0, errno: 0, data: {} });
      }) as typeof fetch;

      const run = await startCrossTransferJob({
        sourceAccountId: 'acc_q_403_fix',
        targetAccountId: 'acc_b_403_fix',
        targetDirPath: '/',
        fileIds: ['fid_apk_zip'],
        sourceItems: [
          {
            id: 'fid_apk_zip',
            name: 'Panlema-Studio-1.0.1-Android.apk.zip',
            path: '/Panlema-Studio-1.0.1-Android.apk.zip',
            isDir: false,
            sizeBytes: 24,
          },
        ],
        concurrency: 3,
        waitForCompletion: true,
      });

      assert.equal(run.job.status, 'success', `Expected success, got ${run.job.status}: ${run.job.summary}`);
      assert.equal(run.job.completedFiles, 1);
      assert.ok(redirectedCookieSeen.includes('__puus=fresh_valid_puus_999'));
      assert.equal(usedDynamicPcsServer, true, 'Baidu upload should use dynamic HTTPS host from locateupload');

      // Verify refreshed cookie was also persisted back to SQLite accounts table
      const savedAcc = db.prepare('SELECT cookie FROM accounts WHERE id = ?').get('acc_q_403_fix') as { cookie: string };
      assert.ok(savedAcc.cookie.includes('__puus=fresh_valid_puus_999'));
    });

    // ── 10. Baidu Cross-Transfer: NO _YYYYMMDD_HHMMSS duplicate folders (rtype=0 + list reuse + lazy dir creation) ──
    await test('百度跨盘搬运防重复建目录：rtype=0 禁止自动重命名后缀、并发去重及下载全败零残留目录', async () => {
      insertRealAccount('acc_q_dup_src', '夸克源号', 'quark', '__pus=valid_pus; __puus=valid_puus');
      insertRealAccount('acc_b_dup_dst', '百度目标号', 'baidu', 'BDUSS=mock_bduss_ok; STOKEN=mock_stoken_ok');

      const baiduCreatedDirs: string[] = [];
      const seenCreateRtypes: string[] = [];
      let failAllDownloads = true;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const bodyText = typeof init?.body === 'string' ? init.body : '';

        // Quark source folder `盘了嘛浏览器插件` with 2 files + 1 empty notice subfolder `先保存再下载，用解压软件解压`
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
          if (url.includes('pdir_fid=q_ext_dir')) {
            return makeJsonResponse({
              code: 0,
              data: {
                list: [
                  { fid: 'q_notice_sub', file_name: '先保存再下载，用解压软件解压', dir: true, size: 0 },
                  { fid: 'q_zip_1', file_name: 'panlema-assistant-extension.zip', dir: false, size: 32 },
                  { fid: 'q_readme_2', file_name: 'README.txt', dir: false, size: 18 },
                ],
              },
            });
          }
          if (url.includes('pdir_fid=q_notice_sub')) {
            return makeJsonResponse({ code: 0, data: { list: [] } });
          }
          return makeJsonResponse({ code: 0, data: { list: [] } });
        }

        if (url.includes('drive-pc.quark.cn/1/clouddrive/config')) {
          return makeJsonResponse({ code: 0, data: {} });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
          const parsed = JSON.parse(bodyText || '{}');
          const fid = parsed?.fids?.[0] || 'q_zip_1';
          return makeJsonResponse({
            code: 0,
            data: [{ fid, file_name: `${fid}.bin`, size: 20, download_url: `https://dl-pc-sz.pds.quark.cn/${fid}` }],
          });
        }
        if (url.startsWith('https://dl-pc-sz.pds.quark.cn/')) {
          if (failAllDownloads) {
            return makeBinaryResponse('Forbidden', 403);
          }
          return makeBinaryResponse('MOCK_PAYLOAD_CONTENT');
        }

        // Baidu endpoints: simulate real Baidu rtype=1 default (renaming to _TIMESTAMP if rtype !== '0'!)
        if (url.includes('pan.baidu.com/api/list')) {
          const u = new URL(url);
          const dir = u.searchParams.get('dir') || '/';
          const children = baiduCreatedDirs
            .filter((p) => {
              const idx = p.lastIndexOf('/');
              const parent = idx <= 0 ? '/' : p.slice(0, idx);
              return parent === dir;
            })
            .map((p, i) => ({
              fs_id: 8000 + i,
              server_filename: p.slice(p.lastIndexOf('/') + 1),
              isdir: 1,
              size: 0,
              path: p,
            }));
          return makeJsonResponse({ errno: 0, list: children });
        }
        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_nodup' } });
        }
        if (url.includes('pan.baidu.com/api/precreate')) {
          return makeJsonResponse({ errno: 0, return_type: 2, uploadid: 'up_rapid' });
        }
        if (url.includes('pan.baidu.com/api/create')) {
          const params = new URLSearchParams(bodyText);
          const isDir = params.get('isdir') === '1';
          if (isDir) {
            const p = params.get('path') || '';
            const rtype = params.get('rtype') ?? '1'; // Real Baidu defaults to rtype=1 if omitted!
            seenCreateRtypes.push(rtype);
            if (baiduCreatedDirs.includes(p)) {
              if (rtype === '0') {
                return makeJsonResponse({ errno: -8 });
              }
              const dup = `${p}_20261223_150957`;
              baiduCreatedDirs.push(dup);
              return makeJsonResponse({ errno: 0, fs_id: 9999, path: dup });
            }
            baiduCreatedDirs.push(p);
            return makeJsonResponse({ errno: 0, fs_id: 8888, path: p });
          }
          return makeJsonResponse({ errno: 0, fs_id: 7777, path: params.get('path') || '/f', size: 20 });
        }

        return makeJsonResponse({ code: 0, errno: 0, data: {} });
      }) as typeof fetch;

      // Case A: All downloads fail -> ZERO folders should be created on Baidu!
      const failedJob = await startCrossTransferJob({
        sourceAccountId: 'acc_q_dup_src',
        targetAccountId: 'acc_b_dup_dst',
        targetDirPath: '/',
        fileIds: ['q_ext_dir'],
        sourceItems: [{ id: 'q_ext_dir', name: '盘了嘛浏览器插件', path: '/来自：分享/盘了嘛浏览器插件', isDir: true }],
        concurrency: 3,
        waitForCompletion: true,
      });
      assert.equal(failedJob.job.status, 'failed');
      assert.deepEqual(baiduCreatedDirs, [], 'Failed transfer with 0 downloaded files must NOT pre-create empty folders');

      // Case B: Downloads succeed (with 2 concurrent files + 1 empty subfolder) -> exact 2 folders, ZERO _TIMESTAMP duplicates!
      failAllDownloads = false;
      const okJob = await startCrossTransferJob({
        sourceAccountId: 'acc_q_dup_src',
        targetAccountId: 'acc_b_dup_dst',
        targetDirPath: '/',
        fileIds: ['q_ext_dir'],
        sourceItems: [{ id: 'q_ext_dir', name: '盘了嘛浏览器插件', path: '/来自：分享/盘了嘛浏览器插件', isDir: true }],
        concurrency: 3,
        waitForCompletion: true,
      });
      assert.equal(okJob.job.status, 'success');
      assert.equal(okJob.job.completedFiles, 2);
      assert.deepEqual(
        baiduCreatedDirs,
        ['/盘了嘛浏览器插件', '/盘了嘛浏览器插件/先保存再下载，用解压软件解压'],
        `Expected exact folder tree without _TIMESTAMP duplicates, got: ${JSON.stringify(baiduCreatedDirs)}`
      );
      assert.ok(seenCreateRtypes.every((r) => r === '0'), 'Every Baidu directory create call must pass rtype=0');
    });

    // ── 11. Baidu Batch Transfer: NO BDCLND %25 double-encoding + clean {原文件夹名} per link + failed record persisted ──
    await test('百度批量转存：防 BDCLND 双重编码导致误报提取码错误、逐条 {原文件夹名} 清洗及失败原因入库展示', async () => {
      insertRealAccount('acc_b_batch_fix', '百度批量号', 'baidu', 'BDUSS=mock_bduss_batch; STOKEN=mock_stoken_batch');

      const rawCopy = [
        '【超级会员V6】通过百度网盘分享的文件：网飞猫安卓版.a...',
        '链接:https://pan.baidu.com/s/1el46uX3vPCmQcoWUv9e6Cg?pwd=t0dv',
        '复制这段内容打开「百度网盘APP 即可获取」 |',
        '【超级会员V1】通过百度网盘分享的文件：嗨兔',
        '链接:https://pan.baidu.com/s/1F6tnyr0mITCAlq3JF9RNog?pwd=2027',
        '复制这段内容打开「百度网盘APP 即可获取」',
      ].join('\n');

      const transferTargetPaths: string[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers || {}) as Record<string, string>;
        const bodyText = typeof init?.body === 'string' ? init.body : '';

        if (url.includes('pan.baidu.com/share/verify')) {
          const u = new URL(url);
          const surl = u.searchParams.get('surl') || '';
          if (surl === 'F6tnyr0mITCAlq3JF9RNog') {
            return makeJsonResponse({ errno: 105, err_msg: '啊哦，链接已失效' });
          }
          // Real Baidu returns already-percent-encoded randsk AND Set-Cookie BDCLND
          const encodedRandsk = 'xYz%2FabC%2B123%3D%3D';
          return makeJsonResponse(
            { errno: 0, randsk: encodedRandsk },
            200,
            { 'set-cookie': `BDCLND=${encodedRandsk}; Path=/; Domain=pan.baidu.com` }
          );
        }

        if (url.includes('pan.baidu.com/share/list')) {
          const cookieHdr = String(headers.Cookie || '');
          // Real Baidu rejects double-encoded %252F / %253D with errno: -9!
          if (cookieHdr.includes('%252F') || cookieHdr.includes('%253D') || !cookieHdr.includes('BDCLND=xYz%2FabC%2B123%3D%3D')) {
            return makeJsonResponse({ errno: -9 });
          }
          return makeJsonResponse({
            errno: 0,
            share_id: 15701304919,
            uk: 638850311,
            title: '/我的资源/软件大全/网飞猫安卓版.apk',
            list: [{ fs_id: 551122, server_filename: '网飞猫安卓版.apk', isdir: 0, size: 35000000, path: '/网飞猫安卓版.apk' }],
          });
        }

        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_batch_11' } });
        }
        if (url.includes('pan.baidu.com/api/filemanager?opera=delete')) {
          throw new Error('Main .apk resource MUST NOT be deleted as an ad file!');
        }
        if (url.includes('pan.baidu.com/api/list')) {
          return makeJsonResponse({
            errno: 0,
            list: [{ fs_id: 661122, server_filename: '网飞猫安卓版.apk', isdir: 0, size: 35000000, path: '/我的推广资源/网飞猫安卓版/网飞猫安卓版.apk' }],
          });
        }
        if (url.includes('pan.baidu.com/api/create')) {
          const p = new URLSearchParams(bodyText).get('path') || '/我的推广资源/网飞猫安卓版';
          return makeJsonResponse({ errno: 0, fs_id: 771122, path: p });
        }
        if (url.includes('pan.baidu.com/share/transfer')) {
          const p = new URLSearchParams(bodyText).get('path') || '';
          transferTargetPaths.push(p);
          return makeJsonResponse({
            errno: 0,
            extra: { list: [{ from: '/网飞猫安卓版.apk', to: `${p}/网飞猫安卓版.apk`, to_fs_id: 661122 }] },
          });
        }
        if (url.includes('pan.baidu.com/share/set')) {
          const fids = JSON.parse(new URLSearchParams(bodyText).get('fid_list') || '[]');
          assert.deepEqual(fids, [661122], 'share/set must receive valid saved .apk fs_id');
          return makeJsonResponse({
            errno: 0,
            shareid: 889900,
            link: 'https://pan.baidu.com/s/1NewApkShareOk',
          });
        }

        return makeJsonResponse({ errno: 0, data: {} });
      }) as typeof fetch;

      const batchRes = await callLocalApi('/api/transfer/batch', {
        method: 'POST',
        body: JSON.stringify({
          rawText: rawCopy,
          targetAccountId: 'acc_b_batch_fix',
          pathTemplate: '/我的推广资源/{原文件夹名}',
          category: 'AI工具',
          cleanAds: true,
          insertPromo: false,
          cleanRename: false,
          createShare: true,
        }),
      });

      assert.equal(batchRes.status, 200);
      assert.equal(batchRes.data.totals.succeeded, 1);
      assert.equal(batchRes.data.totals.sharesCreated, 1);
      assert.equal(batchRes.data.totals.failed, 1);
      assert.equal(batchRes.data.items[0].title, '网飞猫安卓版.apk');
      assert.equal(batchRes.data.items[0].shareDegraded, false);
      assert.ok(String(batchRes.data.items[0].newShareUrl).includes('1NewApkShareOk'));
      assert.deepEqual(transferTargetPaths, ['/我的推广资源/网飞猫安卓版']);

      // Verify both succeeded AND failed items are saved in transfer_records with clear Chinese messages!
      const recRes = await callLocalApi('/api/transfer-records?mode=batch');
      assert.equal(recRes.status, 200);
      const failedRec = recRes.data.records.find(
        (r: any) => r.sourceUrl.includes('1F6tnyr0mITCAlq3JF9RNog') && r.status === 'failed'
      );
      assert.ok(failedRec, 'Failed batch transfer link MUST be persisted in transfer_records');
      assert.equal(failedRec.title, '嗨兔');
      assert.equal(failedRec.targetDirPath, '/我的推广资源/嗨兔');
      assert.ok(
        String(failedRec.message).includes('失效'),
        `Expected Chinese failure reason on failed record, got: ${failedRec.message}`
      );
    });

    // ── 12. Baidu One-Click Share Repair (/api/shares/:id/repair): real Baidu repair + clear deleted-file message ──
    await test('百度网盘一键补链：原文件存在时真实重新出链，原文件被删时给出明确中文原因而非提示不支持', async () => {
      insertRealAccount('acc_b_repair', '百度补链号', 'baidu', 'BDUSS=mock_bduss_rep; STOKEN=mock_stoken_rep');
      const now = new Date().toISOString();

      // Share #1: file still exists in Baidu Netdisk -> one-click repair succeeds!
      db.prepare(
        `INSERT OR REPLACE INTO shares (id, account_id, drive_type, title, source_url, share_url, passcode, file_ids_json, target_dir_path, status, status_message, views_count, saves_count, is_sandbox, last_checked_at, created_at)
         VALUES ('shr_bd_alive_file', 'acc_b_repair', 'baidu', '教程合集.zip', '', 'https://pan.baidu.com/s/1OldExpired', 'abcd', '[88001]', '/资料库', 'expired', '链接已失效', 0, 0, 0, ?, ?)`
      ).run(now, now);

      // Share #2: file was deleted from Baidu Netdisk -> clear deleted-file explanation!
      db.prepare(
        `INSERT OR REPLACE INTO shares (id, account_id, drive_type, title, source_url, share_url, passcode, file_ids_json, target_dir_path, status, status_message, views_count, saves_count, is_sandbox, last_checked_at, created_at)
         VALUES ('shr_bd_deleted_file', 'acc_b_repair', 'baidu', '已删文件.apk', '', 'https://pan.baidu.com/s/1OldDeleted', 'efgh', '[99999]', '/', 'expired', '链接已失效', 0, 0, 0, ?, ?)`
      ).run(now, now);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const bodyText = typeof init?.body === 'string' ? init.body : '';

        if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
          return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_repair' } });
        }
        if (url.includes('pan.baidu.com/share/set')) {
          const fids = JSON.parse(new URLSearchParams(bodyText).get('fid_list') || '[]');
          if (fids.includes(88001)) {
            return makeJsonResponse({ errno: 0, shareid: 334455, link: 'https://pan.baidu.com/s/1RepairedBaiduOk' });
          }
          return makeJsonResponse({ errno: 2, show_msg: '文件已被删除或移动，请刷新后重试' });
        }
        if (url.includes('pan.baidu.com/api/list')) {
          return makeJsonResponse({ errno: 0, list: [] });
        }
        return makeJsonResponse({ errno: 0 });
      }) as typeof fetch;

      const okRepair = await callLocalApi('/api/shares/shr_bd_alive_file/repair', { method: 'POST' });
      assert.equal(okRepair.status, 200);
      assert.equal(okRepair.data.share.status, 'valid');
      assert.ok(String(okRepair.data.share.shareUrl).includes('1RepairedBaiduOk'));

      const deletedRepair = await callLocalApi('/api/shares/shr_bd_deleted_file/repair', { method: 'POST' });
      assert.equal(deletedRepair.status, 400);
      assert.ok(!String(deletedRepair.data.error).includes('暂不支持一键补链'));
      assert.ok(
        String(deletedRepair.data.error).includes('已被删除或移走'),
        `Expected clear deleted-file explanation, got: ${deletedRepair.data.error}`
      );
    });

    // ── 13. Official Quark & Baidu Share Stats in Monitor & Shares Check-All ──
    await test('分享数据监控接入官方真实统计：百度返回真实浏览/转存数，夸克返回真实转存数并标记官方不统计浏览', async () => {
      insertRealAccount('acc_q_stats', '夸克统计号', 'quark', '__pus=mock_q_stats_cookie_123');
      insertRealAccount('acc_b_stats', '百度统计号', 'baidu', 'BDUSS=mock_b_stats_cookie_123; STOKEN=ok');

      let quarkSaves = 26;
      let baiduViews = 138;
      let baiduSaves = 49;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('drive-pc.quark.cn/1/clouddrive/share/sharepage/token')) {
          return makeJsonResponse({ code: 0, data: { stoken: 'st_ok', title: '盘了嘛工作台Mac版' } });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/share/mypage/detail')) {
          return makeJsonResponse({
            code: 0,
            data: {
              list: [
                {
                  share_id: 'qs_mac_1',
                  pwd_id: 'af4816d752ae',
                  share_url: 'https://pan.quark.cn/s/af4816d752ae',
                  title: '盘了嘛工作台Mac版',
                  click_pv: -1,
                  save_pv: quarkSaves,
                  download_pv: 11,
                },
              ],
            },
          });
        }
        if (url.includes('pan.baidu.com/s/1idxBcB-CtUooVxw2gJjWog')) {
          return new Response('<html><title>PlotDoor_免费高速下载|百度网盘</title><body>请输入提取码</body></html>', {
            status: 200,
          });
        }
        if (url.includes('pan.baidu.com/share/record')) {
          return makeJsonResponse({
            errno: 0,
            list: [
              {
                shareId: 43780812786,
                shortlink: 'https://pan.baidu.com/s/1idxBcB-CtUooVxw2gJjWog',
                vCnt: baiduViews,
                tCnt: baiduSaves,
                dCnt: 7,
              },
            ],
          });
        }
        return makeJsonResponse({ code: 0, errno: 0 });
      }) as typeof fetch;

      // 1) Create Quark monitor -> immediately syncs real saves (26) & marks viewsSupported = false
      const qMonCreate = await callLocalApi('/api/monitors', {
        method: 'POST',
        body: JSON.stringify({
          title: '盘了嘛工作台Mac版',
          shareUrl: 'https://pan.quark.cn/s/af4816d752ae',
          checkIntervalMinutes: 60,
        }),
      });
      assert.equal(qMonCreate.status, 201);
      assert.equal(qMonCreate.data.monitor.latestSaves, 26);
      assert.equal(qMonCreate.data.monitor.viewsSupported, false);

      // Patrol Quark monitor after saves increase -> updates to 34!
      quarkSaves = 34;
      const qMonCheck = await callLocalApi(`/api/monitors/${qMonCreate.data.monitor.id}/check`, { method: 'POST' });
      assert.equal(qMonCheck.status, 200);
      assert.equal(qMonCheck.data.monitor.latestSaves, 34);
      assert.equal(qMonCheck.data.monitor.history.length, 2);

      // 2) Create Baidu monitor -> immediately syncs BOTH real views (138) and saves (49), viewsSupported = true
      const bMonCreate = await callLocalApi('/api/monitors', {
        method: 'POST',
        body: JSON.stringify({
          title: 'PlotDoor资源',
          shareUrl: 'https://pan.baidu.com/s/1idxBcB-CtUooVxw2gJjWog?pwd=abcd',
          checkIntervalMinutes: 30,
        }),
      });
      assert.equal(bMonCreate.status, 201);
      assert.equal(bMonCreate.data.monitor.latestViews, 138);
      assert.equal(bMonCreate.data.monitor.latestSaves, 49);
      assert.equal(bMonCreate.data.monitor.viewsSupported, true);
    });

    // ── 14. Rich Text + Inline Embedded Images -> Standards-Compliant .docx Promo Document ──
    await test('文本广告嵌入图片：自动将 .txt 转为标准 Word (.docx) 图文混排文档并直传网盘（桌面端 + 安卓端双引擎校验）', async () => {
      // Build a real valid 200x120 PNG header + minimal IDAT/IEND structure (1x1 valid PNG scaled in IHDR check or real 1x1 PNG)
      const real1x1PngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

      const upRes = await callLocalApi('/api/promo/upload-image', {
        method: 'POST',
        body: JSON.stringify({
          fileName: '扫码进资源群.png',
          base64: `data:image/png;base64,${real1x1PngBase64}`,
          mimeType: 'image/png',
          saveAsTemplate: true,
        }),
      });
      assert.equal(upRes.status, 201);
      const assetId = String(upRes.data.assetId);
      assert.ok(assetId.endsWith('.png'));

      const richText = [
        '🎉 感谢保存本资源！',
        `[图片:扫码进资源群.png|${assetId}]`,
        '👉 微信扫码进资源更新群，链接失效随时私信「补链」！',
      ].join('\n');

      // 1) Verify resolvePromoItemsToInsert auto-converts .txt -> .docx and embeds image1.png
      const settingsRes = await callLocalApi('/api/settings');
      const resolved = resolvePromoItemsToInsert(settingsRes.data.settings, {
        mode: 'text',
        fileName: '防失联·免费领更多好资源.txt',
        content: richText,
      });
      assert.equal(resolved.length, 1);
      assert.equal(resolved[0].fileName, '防失联·免费领更多好资源.docx');
      assert.equal(resolved[0].mimeType, DOCX_MIME_TYPE);
      assert.equal(resolved[0].buffer[0], 0x50); // 'P'
      assert.equal(resolved[0].buffer[1], 0x4b); // 'K'
      const rawZipAscii = resolved[0].buffer.toString('latin1');
      assert.ok(rawZipAscii.includes('[Content_Types].xml'));
      assert.ok(rawZipAscii.includes('word/document.xml'));
      assert.ok(rawZipAscii.includes('word/media/image1.png'));

      // Verify ZIP CRC integrity & macOS native Word parser (`textutil`) on desktop .docx
      const desktopDocxPath = path.join(TMP_DIR, 'desktop_promo.docx');
      fs.writeFileSync(desktopDocxPath, resolved[0].buffer);
      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/unzip')) {
        const unzipOut = childProcess.execFileSync('/usr/bin/unzip', ['-t', desktopDocxPath], {
          encoding: 'utf8',
        });
        assert.ok(unzipOut.includes('No errors detected'));
      }
      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/textutil')) {
        const extractedTxt = childProcess.execFileSync(
          '/usr/bin/textutil',
          ['-convert', 'txt', '-stdout', desktopDocxPath],
          { encoding: 'utf8' }
        );
        assert.ok(extractedTxt.includes('感谢保存本资源'));
        assert.ok(extractedTxt.includes('微信扫码进资源更新群'));
      }

      // 2) Verify POST /api/tools/ad-add/execute uploads the exact .docx binary to real Quark cloud
      insertRealAccount('acc_q_docx', '夸克图文测试号', 'quark', '__pus=mock_q_docx_cookie_123');
      let uploadedQuarkName = '';
      let uploadedQuarkBytes = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({
            code: 0,
            data: { list: [{ fid: 'q_dir_target', file_name: '来自：分享', dir: true }] },
          });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/pre')) {
          const body = JSON.parse(String(init?.body || '{}'));
          uploadedQuarkName = body.file_name;
          uploadedQuarkBytes = Number(body.size || 0);
          return makeJsonResponse({
            code: 0,
            data: {
              task_id: 'q_task_docx',
              obj_key: 'obj/docx_1',
            },
          });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: true, fid: 'q_docx_fid_1' } });
        }
        if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/finish')) {
          return makeJsonResponse({
            code: 0,
            data: { fid: 'q_docx_fid_1', file_name: uploadedQuarkName, size: uploadedQuarkBytes },
          });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      const execRes = await callLocalApi('/api/tools/ad-add/execute', {
        method: 'POST',
        body: JSON.stringify({
          accountId: 'acc_q_docx',
          targetFolderIds: ['q_dir_target'],
          targetFolderPaths: { q_dir_target: '/来自：分享' },
          mode: 'text',
          fileName: '防失联·免费领更多好资源.txt',
          content: richText,
          recursive: false,
        }),
      });
      assert.equal(execRes.status, 200);
      assert.equal(uploadedQuarkName, '防失联·免费领更多好资源.docx');
      assert.ok(uploadedQuarkBytes > 800, `Expected valid .docx size > 800 bytes, got ${uploadedQuarkBytes}`);
      assert.deepEqual(execRes.data.insertedPaths, ['/来自：分享/防失联·免费领更多好资源.docx']);

      // 3) Verify Android mobile-engine Store-ZIP .docx parity
      resetMobileStore();
      await handleMobileApiRequest('POST', '/api/license/activate', {
        code: 'VIP-UNIT-MOBILE-DOCX',
      }).catch(() => {});
      const mStore = getMobileStore();
      mStore.promoAssets['m_img_1'] = {
        assetId: 'm_img_1',
        fileName: '群二维码.png',
        mimeType: 'image/png',
        sizeBytes: 68,
        base64: real1x1PngBase64,
        createdAt: new Date().toISOString(),
      };
      const mobileItems = resolveMobilePromoItems(mStore.settings, {
        mode: 'text',
        fileName: '防失联说明.txt',
        content: '欢迎保存安卓测试资源\n[图片:群二维码.png|m_img_1]\n长按识别二维码进群',
      });
      assert.equal(mobileItems.length, 1);
      assert.equal(mobileItems[0].fileName, '防失联说明.docx');
      assert.equal(mobileItems[0].mimeType, DOCX_MIME_TYPE);

      const mobileDocxPath = path.join(TMP_DIR, 'mobile_promo.docx');
      fs.writeFileSync(mobileDocxPath, Buffer.from(mobileItems[0].bytes));
      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/unzip')) {
        const mUnzipOut = childProcess.execFileSync('/usr/bin/unzip', ['-t', mobileDocxPath], {
          encoding: 'utf8',
        });
        assert.ok(mUnzipOut.includes('No errors detected'));
      }
      if (process.platform === 'darwin' && fs.existsSync('/usr/bin/textutil')) {
        const mTxt = childProcess.execFileSync(
          '/usr/bin/textutil',
          ['-convert', 'txt', '-stdout', mobileDocxPath],
          { encoding: 'utf8' }
        );
        assert.ok(mTxt.includes('欢迎保存安卓测试资源'));
        assert.ok(mTxt.includes('长按识别二维码进群'));
      }
    });

    // ── 22. Android Mobile Baidu Full Tooling Parity & Same-Account Re-Auth Dedup ──
    await test('Android 移动端百度全工具链对齐（清广告/图文广告植入/批量改名/批量建链/分享目录浏览/移动删除/重复授权去重）', async () => {
      resetMobileStore();
      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });

      const deletedPaths: string[] = [];
      const renamedPairs: Array<{ path: string; newname: string }> = [];
      const movedCalls: Array<{ path: string; dest: string }> = [];
      const uploadedPaths: string[] = [];

      setNativeBridgeMock({
        async httpRequest(opts) {
          const jsonResp = (payload: any, status = 200, setCookies: string[] = []) => ({
            status,
            ok: status >= 200 && status < 300,
            finalUrl: opts.url,
            headers: { 'content-type': 'application/json' },
            setCookies,
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            return jsonResp({ errno: 0, used: 2048, total: 1099511627776 });
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return jsonResp({ netdisk_name: 'Simon_L' });
          }
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return jsonResp({ errno: 0, result: { bdstoken: 'bd_tok_parity' } });
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            return jsonResp({
              errno: 0,
              list: [
                { fs_id: 3001, server_filename: '加微信领福利.url', isdir: 0, size: 128, path: '/来自：分享/加微信领福利.url' },
                { fs_id: 3002, server_filename: '【公众号：某某】正片第01集.mp4', isdir: 0, size: 52428800, path: '/来自：分享/【公众号：某某】正片第01集.mp4' },
              ],
            });
          }
          if (opts.url.includes('pan.baidu.com/api/filemanager?opera=delete')) {
            const fl = JSON.parse(new URLSearchParams(String(opts.body || '')).get('filelist') || '[]');
            deletedPaths.push(...fl);
            return jsonResp({ errno: 0 });
          }
          if (opts.url.includes('pan.baidu.com/api/filemanager?opera=rename')) {
            const fl = JSON.parse(new URLSearchParams(String(opts.body || '')).get('filelist') || '[]');
            renamedPairs.push(...fl);
            return jsonResp({ errno: 0 });
          }
          if (opts.url.includes('pan.baidu.com/api/filemanager?opera=move')) {
            const fl = JSON.parse(new URLSearchParams(String(opts.body || '')).get('filelist') || '[]');
            movedCalls.push(...fl);
            return jsonResp({ errno: 0 });
          }
          if (opts.url.includes('pan.baidu.com/api/precreate')) {
            return jsonResp({ errno: 0, uploadid: 'bd_up_doc_1', return_type: 1, block_list: [0] });
          }
          if (opts.url.includes('d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload')) {
            return jsonResp({ servers: [{ server: 'https://nj02ct01.pcs.baidu.com' }] });
          }
          if (opts.url.includes('nj02ct01.pcs.baidu.com/rest/2.0/pcs/superfile2')) {
            return jsonResp({ md5: 'bd_doc_slice_md5' });
          }
          if (opts.url.includes('pan.baidu.com/api/create')) {
            const params = new URLSearchParams(String(opts.body || ''));
            const p = params.get('path') || '/来自：分享/防失联.docx';
            if (params.get('isdir') !== '1') {
              uploadedPaths.push(p);
            }
            return jsonResp({ errno: 0, fs_id: 4001, path: p, size: Number(params.get('size') || 1024) });
          }
          if (opts.url.includes('pan.baidu.com/share/set')) {
            return jsonResp({ errno: 0, shareid: 889900, link: 'https://pan.baidu.com/s/1BaiduBatchParity' });
          }
          if (opts.url.includes('pan.baidu.com/share/verify')) {
            return jsonResp({ errno: 0, randsk: 'enc%2Frandsk%3D1' });
          }
          if (opts.url.includes('pan.baidu.com/share/list')) {
            return jsonResp({
              errno: 0,
              title: '正片第01集',
              list: [{ fs_id: 3002, server_filename: '正片第01集.mp4', isdir: 0, size: 52428800, path: '/正片第01集.mp4' }],
            });
          }
          return jsonResp({ errno: 0 });
        },
        async openLoginWebView() {
          return { success: true, matched: true, cookie: 'BDUSS=bd_1; STOKEN=st_1', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: '', path: '' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      // 1) Bind Baidu via browser-sync, then re-sync same Simon_L account -> must update in place (no duplicate card!)
      const sync1 = await handleMobileApiRequest('/api/accounts/browser-sync', {
        method: 'POST',
        body: JSON.stringify({ provider: 'baidu', cookie: 'BDUSS=bd_old_123456; STOKEN=st_old' }),
      });
      assert.equal(sync1.status, 201);
      assert.equal(sync1.data.action, 'created');
      const bdAccId = sync1.data.account.id;
      const countAfterFirst = getMobileStore().accounts.filter((a) => a.mode === 'real').length;

      const sync2 = await handleMobileApiRequest('/api/accounts/browser-sync', {
        method: 'POST',
        body: JSON.stringify({ provider: 'baidu', cookie: 'BDUSS=bd_new_654321; STOKEN=st_new' }),
      });
      assert.equal(sync2.ok, true);
      assert.equal(sync2.data.action, 'updated');
      assert.equal(sync2.data.account.id, bdAccId);
      assert.equal(getMobileStore().accounts.filter((a) => a.mode === 'real').length, countAfterFirst);

      // 2) Baidu Ad-Remove scan & execute
      const scanRes = await handleMobileApiRequest('/api/tools/ad-remove/scan', {
        method: 'POST',
        body: JSON.stringify({ accountId: bdAccId, parentId: '/来自：分享', path: '/来自：分享', recursive: false }),
      });
      assert.equal(scanRes.ok, true);
      assert.equal(scanRes.data.adFiles.length, 1);
      assert.equal(scanRes.data.adFiles[0].name, '加微信领福利.url');

      const delAdRes = await handleMobileApiRequest('/api/tools/ad-remove/execute', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bdAccId,
          fileIds: [scanRes.data.adFiles[0].id],
          filePaths: [scanRes.data.adFiles[0].path],
        }),
      });
      assert.equal(delAdRes.ok, true);
      assert.equal(delAdRes.data.removedCount, 1);
      assert.deepEqual(deletedPaths, ['/来自：分享/加微信领福利.url']);

      // 3) Baidu Ad-Add promo insertion (inline-image .docx uploaded to Baidu PCS)
      const real1x1Png =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=';
      const upImg = await handleMobileApiRequest('/api/promo/upload-image', {
        method: 'POST',
        body: JSON.stringify({ fileName: '群码.png', base64: real1x1Png, mimeType: 'image/png' }),
      });
      assert.equal(upImg.status, 201);

      const adAddRes = await handleMobileApiRequest('/api/tools/ad-add/execute', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bdAccId,
          targetFolderIds: ['/来自：分享'],
          targetFolderPaths: { '/来自：分享': '/来自：分享' },
          mode: 'text',
          fileName: '防失联说明.txt',
          content: `扫码进群防失联\n[图片:群码.png|${upImg.data.assetId}]`,
          recursive: false,
        }),
      });
      assert.equal(adAddRes.ok, true);
      assert.equal(adAddRes.data.insertedCount, 1);
      assert.deepEqual(uploadedPaths, ['/来自：分享/防失联说明.docx']);

      // 4) Baidu Batch Rename preview & execute
      const renPrev = await handleMobileApiRequest('/api/tools/batch-rename/preview', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bdAccId,
          parentId: '/来自：分享',
          path: '/来自：分享',
          recursive: false,
          applyCleanRules: false,
          findText: '【公众号：某某】',
          replaceText: '',
        }),
      });
      assert.equal(renPrev.ok, true);
      const changed = renPrev.data.preview.filter((p: any) => p.changed);
      assert.equal(changed.length, 1);
      assert.equal(changed[0].newName, '正片第01集.mp4');

      const renExec = await handleMobileApiRequest('/api/tools/batch-rename/execute', {
        method: 'POST',
        body: JSON.stringify({ accountId: bdAccId, items: changed }),
      });
      assert.equal(renExec.ok, true);
      assert.equal(renExec.data.renamedCount, 1);
      assert.equal(renamedPairs[0].path, '/来自：分享/【公众号：某某】正片第01集.mp4');
      assert.equal(renamedPairs[0].newname, '正片第01集.mp4');

      // 5) Baidu File Move
      const moveRes = await handleMobileApiRequest(`/api/accounts/${bdAccId}/files/move`, {
        method: 'POST',
        body: JSON.stringify({
          fileIds: ['3002'],
          filePaths: ['/来自：分享/正片第01集.mp4'],
          targetDirPath: '/影视归档',
        }),
      });
      assert.equal(moveRes.ok, true);
      assert.equal(moveRes.data.movedCount, 1);
      assert.equal(movedCalls[0].dest, '/影视归档');

      // 6) Baidu Batch Create Share + ShareDirBrowse
      const batchShareRes = await handleMobileApiRequest('/api/shares/batch-create', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bdAccId,
          items: [{ fileId: '3002', title: '正片第01集', path: '/影视归档' }],
          expireDays: 0,
          passcodeMode: 'custom',
          customPasscode: '2026',
        }),
      });
      assert.equal(batchShareRes.status, 201);
      const createdShareId = batchShareRes.data.shares[0].id;
      assert.ok(batchShareRes.data.shares[0].shareUrl.includes('pan.baidu.com/s/1BaiduBatchParity'));

      const browseRes = await handleMobileApiRequest(`/api/shares/${createdShareId}/browse`);
      assert.equal(browseRes.ok, true);
      assert.equal(browseRes.data.files.length, 1);
      assert.equal(browseRes.data.files[0].name, '正片第01集.mp4');
    });

    // ── 23. Android Cross-Transfer Vue 3 Reactivity Detached Snapshot & Async Poll Regression ──
    await test('Android 跨盘搬运 Vue 3 响应式快照隔离（禁止返回同一数组/对象引用导致队列(0)与 5% 假死）', async () => {
      setForceAndroidNative(true);
      resetMobileStore();

      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const jsonResp = (payload: any, status = 200): NativeHttpResponse => ({
            status,
            ok: status >= 200 && status < 300,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/member')) {
            return jsonResp({ code: 0, data: { nickname: '有气质的大雁', total_capacity: 1e12, use_capacity: 1e9 } });
          }
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            return jsonResp({ errno: 0, used: 1000, total: 2e12 });
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return jsonResp({ netdisk_name: 'Simon_L' });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
            if (opts.url.includes('pdir_fid=q_ext_dir')) {
              return jsonResp({
                code: 0,
                metadata: { _total: 1 },
                data: {
                  list: [
                    {
                      fid: 'q_ext_zip',
                      file_name: 'panlema-assistant-extension.zip',
                      dir: false,
                      file_type: 1,
                      size: 40652,
                    },
                  ],
                },
              });
            }
            return jsonResp({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/config')) {
            return jsonResp({ code: 0, data: {} });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
            await new Promise((r) => setTimeout(r, 40));
            return jsonResp({
              code: 0,
              data: [
                {
                  fid: 'q_ext_zip',
                  file_name: 'panlema-assistant-extension.zip',
                  size: 40652,
                  download_url: 'https://dl-test.quark.cn/panlema-assistant-extension.zip',
                },
              ],
            });
          }
          if (opts.url === 'https://dl-test.quark.cn/panlema-assistant-extension.zip') {
            await new Promise((r) => setTimeout(r, 40));
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: Buffer.from('PK\x03\x04panlema-extension-payload-39.7kb').toString('base64'),
            };
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            return jsonResp({ errno: 0, list: [] });
          }
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return jsonResp({ errno: 0, result: { bdstoken: 'bd_tok_999' } });
          }
          if (opts.url.includes('pan.baidu.com/api/precreate')) {
            return jsonResp({ errno: 0, uploadid: 'bd_up_999', return_type: 1, block_list: [0] });
          }
          if (opts.url.includes('d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload')) {
            return jsonResp({ servers: [{ server: 'https://c3.pcs.baidu.com' }] });
          }
          if (opts.url.includes('c3.pcs.baidu.com/rest/2.0/pcs/superfile2')) {
            return jsonResp({ md5: 'bd_chunk_md5_999' });
          }
          if (opts.url.includes('pan.baidu.com/api/create')) {
            const pMatch = decodeURIComponent(String(opts.body || '')).match(/path=([^&]+)/);
            const pathStr = pMatch ? pMatch[1] : '/跨盘搬运/盘了嘛浏览器插件/panlema-assistant-extension.zip';
            return jsonResp({ errno: 0, fs_id: 889900, path: pathStr, size: 40652 });
          }
          return jsonResp({ code: 0, errno: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'quark' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      // 1) Initial mount loadData() before creating job
      const initialJobsRes = await handleMobileApiRequest('/api/cross-transfer-jobs');
      assert.equal(initialJobsRes.data.jobs.length, 0);

      const qAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'quark', mode: 'real', cookie: '__pus=q1; __puus=q2' }),
      });
      const bAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'baidu', mode: 'real', cookie: 'BDUSS=b1; STOKEN=b2' }),
      });

      // 2) Fire-and-poll (waitForCompletion omitted = false, identical to CrossTransferView.vue!)
      const createRes = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: qAcc.data.account.id,
          targetAccountId: bAcc.data.account.id,
          targetDirPath: '/我的推广资源/跨盘搬运',
          fileIds: ['q_ext_dir'],
          sourceItems: [{ id: 'q_ext_dir', name: '盘了嘛浏览器插件', path: '/盘了嘛浏览器插件', isDir: true }],
          concurrency: 2,
        }),
      });
      assert.equal(createRes.status, 201);
      assert.equal(createRes.data.job.status, 'running');
      assert.equal(createRes.data.job.items[0].progress, 5);

      // 3) Immediately call GET /api/cross-transfer-jobs (simulating loadData() right after create)
      const afterCreateListRes = await handleMobileApiRequest('/api/cross-transfer-jobs');
      assert.notStrictEqual(
        initialJobsRes.data.jobs,
        afterCreateListRes.data.jobs,
        'GET /api/cross-transfer-jobs MUST return a fresh array reference so Vue 3 ref triggers reactivity'
      );
      assert.equal(initialJobsRes.data.jobs.length, 0, 'Previous snapshot must remain immutable at length 0');
      assert.equal(afterCreateListRes.data.jobs.length, 1, 'New snapshot must show 1 queued job immediately');

      // 4) Poll until completion and assert each poll returns a distinct job object reference advancing 5% -> 100%
      let finalJob: any = null;
      for (let attempt = 0; attempt < 25; attempt++) {
        await new Promise((r) => setTimeout(r, 25));
        const pollRes = await handleMobileApiRequest('/api/cross-transfer-jobs');
        const currentJob = pollRes.data.jobs[0];
        assert.notStrictEqual(
          createRes.data.job,
          currentJob,
          'Polled job MUST be a distinct object reference from createRes.data.job so detailJob modal re-renders'
        );
        if (currentJob.status === 'success' || currentJob.status === 'failed') {
          finalJob = currentJob;
          break;
        }
      }

      assert.ok(finalJob, 'Async cross-transfer job should finish within poll window');
      assert.equal(finalJob.status, 'success');
      assert.equal(finalJob.completedFiles, 1);
      assert.equal(finalJob.items[0].progress, 100);
      assert.equal(finalJob.items[0].chunksDone, 1);
      assert.equal(
        finalJob.items[0].targetPath,
        '/我的推广资源/跨盘搬运/盘了嘛浏览器插件/panlema-assistant-extension.zip'
      );
      // And the initial snapshot returned by POST must still have its original 5% snapshot (proving zero shared mutation!)
      assert.equal(createRes.data.job.items[0].progress, 5);
    });

    // ── 24. Android Baidu Login BDUSS-only -> Automatic pan.baidu.com STOKEN Exchange ──
    await test('Android 百度登录仅拿到 BDUSS 时自动通过原生 HTTP 换取 pan.baidu.com 专属 STOKEN（防缺 STOKEN 登录失败）', async () => {
      setForceAndroidNative(true);
      resetMobileStore();

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const cookieHdr = opts.headers?.Cookie || opts.headers?.cookie || '';
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            // Simulate real pan.baidu.com requirement: fails with errno -6 unless pan.baidu.com's REAL_PAN_STOKEN is present!
            if (cookieHdr.includes('BDUSS=fresh_bduss_123') && cookieHdr.includes('STOKEN=REAL_PAN_STOKEN_777')) {
              return {
                status: 200,
                ok: true,
                finalUrl: opts.url,
                headers: {},
                setCookies: [],
                data: JSON.stringify({ errno: 0, used: 12345, total: 9999999 }),
              };
            }
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: JSON.stringify({ errno: -6 }),
            };
          }
          if (opts.url.includes('passport.baidu.com/v3/login/api/auth')) {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://pan.baidu.com/disk/main?auth=ok' },
              // Passport emits its own passport-scoped STOKEN which must NOT be accepted as pan.baidu.com's STOKEN!
              setCookies: ['STOKEN=WRONG_PASSPORT_STOKEN; Domain=passport.baidu.com; Path=/; HttpOnly; Secure'],
              data: '',
            };
          }
          if (opts.url.includes('pan.baidu.com/disk/main')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: ['STOKEN=REAL_PAN_STOKEN_777; Domain=pan.baidu.com; Path=/; HttpOnly; Secure'],
              data: '<html></html>',
            };
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: JSON.stringify({ netdisk_name: 'Simon_Mobile' }),
            };
          }
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{}' };
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      // Browser-sync receives ONLY BDUSS (no STOKEN yet)
      const syncRes = await handleMobileApiRequest('/api/accounts/browser-sync', {
        method: 'POST',
        body: JSON.stringify({
          provider: 'baidu',
          cookie: 'BDUSS=fresh_bduss_123',
        }),
      });
      assert.equal(syncRes.status, 201);
      assert.equal(syncRes.ok, true);
      assert.equal(syncRes.data.account.status, 'online');
      assert.equal(syncRes.data.account.nickname, 'Simon_Mobile');
    });

    // ── 25. Baidu Time-Desc Pagination & In-App Security Verification Session Sync ──
    await test('Android 百度目录按最新时间倒序分页拉取（防新传输文件被名称排序沉底）与应用内删除安全验证会话写回', async () => {
      setForceAndroidNative(true);
      resetMobileStore();

      const requestedUrls: string[] = [];
      let capturedVerifyWebOpts: any = null;

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          requestedUrls.push(opts.url);
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: JSON.stringify({ errno: 0, used: 100, total: 999999 }),
            };
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: JSON.stringify({ netdisk_name: 'Simon_L' }),
            };
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            const isPage1 = opts.url.includes('page=1');
            const list = isPage1
              ? Array.from({ length: 200 }, (_, i) => ({
                  fs_id: 10000 + i,
                  server_filename: i === 0 ? '盘了嘛浏览器插件' : `旧文件夹_${i}`,
                  path: i === 0 ? '/盘了嘛浏览器插件' : `/旧文件夹_${i}`,
                  isdir: 1,
                  size: 0,
                  server_mtime: 1798102746 - i * 60,
                }))
              : [
                  {
                    fs_id: 20001,
                    server_filename: '第201个文件.zip',
                    path: '/第201个文件.zip',
                    isdir: 0,
                    size: 4096,
                    server_mtime: 1790000000,
                  },
                ];
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: JSON.stringify({ errno: 0, list }),
            };
          }
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{}' };
        },
        async openLoginWebView(opts) {
          capturedVerifyWebOpts = opts;
          return {
            success: true,
            cookie: 'BDUSS=bd1; STOKEN=st1; PANPSC=verified_panpsc_token_999',
            provider: 'baidu',
          };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const accRes = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'baidu', mode: 'real', cookie: 'BDUSS=bd1; STOKEN=st1' }),
      });
      const accId = accRes.data.account.id;

      const listRes = await handleMobileApiRequest(`/api/accounts/${accId}/files?parentId=root&path=/`);
      assert.equal(listRes.ok, true);
      assert.equal(listRes.data.files.length, 201, 'Should paginate past 200 items');
      assert.equal(listRes.data.files[0].name, '盘了嘛浏览器插件', 'Newest transferred folder must appear at index 0');
      assert.ok(
        requestedUrls.some((u) => u.includes('order=time&desc=1') && u.includes('_=')),
        'Baidu list query must request order=time&desc=1 with cache-buster'
      );

      const verifyRes = await handleMobileApiRequest(`/api/accounts/${accId}/baidu-security-verify`, {
        method: 'POST',
      });
      assert.equal(verifyRes.ok, true);
      assert.equal(verifyRes.data.ok, true);
      assert.equal(capturedVerifyWebOpts?.verifyMode, true);
      assert.ok(String(capturedVerifyWebOpts?.seedCookie || '').includes('BDUSS=bd1'));
    });

    // ── 26. Mid-Session Expired Baidu STOKEN Self-Healing During Cross-Transfer ──
    await test('Android 跨网盘搬运途中百度旧 STOKEN 过期（errno:-6）自动丢弃旧 STOKEN 并静默续期完成搬运', async () => {
      setForceAndroidNative(true);
      resetMobileStore();

      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });

      let baiduAccountVerifiedOnce = false;

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const ck = opts.headers?.Cookie || opts.headers?.cookie || '';
          const jsonResp = (payload: any, status = 200, setCookies: string[] = []): NativeHttpResponse => ({
            status,
            ok: status >= 200 && status < 300,
            finalUrl: opts.url,
            headers: {},
            setCookies,
            data: JSON.stringify(payload),
          });

          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/member')) {
            return jsonResp({ code: 0, data: { nickname: '有气质的大雁', total_capacity: 1e12, use_capacity: 1e9 } });
          }
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            // Valid initially at login time
            if (!baiduAccountVerifiedOnce && ck.includes('STOKEN=OLD_EXPIRED_STOKEN')) {
              baiduAccountVerifiedOnce = true;
              return jsonResp({ errno: 0, used: 100, total: 1e12 });
            }
            if (ck.includes('STOKEN=RENEWED_FRESH_STOKEN_2026')) {
              return jsonResp({ errno: 0, used: 100, total: 1e12 });
            }
            return jsonResp({ errno: -6 });
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return jsonResp({ netdisk_name: 'Simon_L' });
          }
          // Hours later during cross-transfer, OLD_EXPIRED_STOKEN fails with errno -6!
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) {
            if (ck.includes('STOKEN=RENEWED_FRESH_STOKEN_2026')) {
              return jsonResp({ errno: 0, result: { bdstoken: 'renewed_bdstoken_888' } });
            }
            return jsonResp({ errno: -6 });
          }
          // SSO exchange must NOT receive OLD_EXPIRED_STOKEN, and mints RENEWED_FRESH_STOKEN_2026
          if (opts.url.includes('passport.baidu.com/v3/login/api/auth')) {
            assert.ok(!ck.includes('OLD_EXPIRED_STOKEN'), 'SSO exchange must strip expired STOKEN');
            assert.ok(ck.includes('BDUSS=long_lived_bduss') && ck.includes('PTOKEN=long_lived_ptoken'));
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://pan.baidu.com/login?auth=ok' },
              setCookies: [],
              data: '',
            };
          }
          if (opts.url.includes('pan.baidu.com/login')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: ['STOKEN=RENEWED_FRESH_STOKEN_2026; Domain=.pan.baidu.com; Path=/; Secure; HttpOnly'],
              data: '<html></html>',
            };
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/sort')) {
            if (opts.url.includes('pdir_fid=q_heimao')) {
              return jsonResp({
                code: 0,
                metadata: { _total: 2 },
                data: {
                  list: [
                    { fid: 'q_hm_1', file_name: '安卓.apk', dir: false, file_type: 1, size: 128 },
                    { fid: 'q_hm_2', file_name: '说明.txt', dir: false, file_type: 1, size: 36 },
                  ],
                },
              });
            }
            return jsonResp({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/config')) {
            return jsonResp({ code: 0, data: {} });
          }
          if (opts.url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
            return jsonResp({
              code: 0,
              data: [{ fid: 'q_hm_1', file_name: '安卓.apk', size: 32, download_url: 'https://dl-test.quark.cn/hm.bin' }],
            });
          }
          if (opts.url === 'https://dl-test.quark.cn/hm.bin') {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: Buffer.from('heimao-binary-payload-data').toString('base64'),
            };
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            return jsonResp({ errno: 0, list: [] });
          }
          if (opts.url.includes('pan.baidu.com/api/precreate')) {
            assert.ok(ck.includes('STOKEN=RENEWED_FRESH_STOKEN_2026'), 'precreate must use auto-renewed STOKEN');
            return jsonResp({ errno: 0, uploadid: 'up_renew_1', return_type: 2, block_list: [] });
          }
          if (opts.url.includes('pan.baidu.com/api/create')) {
            assert.ok(ck.includes('STOKEN=RENEWED_FRESH_STOKEN_2026'), 'api/create must use auto-renewed STOKEN');
            return jsonResp({ errno: 0, fs_id: 991122, path: '/黑猫/安卓.apk', size: 32 });
          }
          return jsonResp({ errno: 0, code: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const qAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'quark', mode: 'real', cookie: '__pus=q1; __puus=q2' }),
      });
      const bAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          driveType: 'baidu',
          mode: 'real',
          cookie: 'BDUSS=long_lived_bduss; PTOKEN=long_lived_ptoken; STOKEN=OLD_EXPIRED_STOKEN',
        }),
      });

      // Start cross-transfer hours later when OLD_EXPIRED_STOKEN has expired -> should silently self-heal & succeed!
      const createRes = await handleMobileApiRequest('/api/cross-transfer-jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceAccountId: qAcc.data.account.id,
          targetAccountId: bAcc.data.account.id,
          targetDirPath: '/',
          fileIds: ['q_heimao'],
          sourceItems: [{ id: 'q_heimao', name: '黑猫', path: '/黑猫', isDir: true }],
          concurrency: 2,
          waitForCompletion: true,
        }),
      });
      assert.equal(createRes.status, 201);

      let finalJob = createRes.data.job;
      for (let i = 0; i < 20 && finalJob.status === 'running'; i++) {
        await new Promise((r) => setTimeout(r, 25));
        const poll = await handleMobileApiRequest('/api/cross-transfer-jobs');
        finalJob = poll.data.jobs[0];
      }
      assert.equal(finalJob.status, 'success', `Expected silent STOKEN renewal success, got: ${finalJob.summary}`);
      assert.equal(finalJob.completedFiles, 2);
    });

    // ── 27. Android wappass return_type=5 STOKEN renewal & anti-offline protection ──
    await test('安卓百度 wappass return_type=5 续期成功 + 无 PTOKEN 续期失败时绝不抹除原 STOKEN/BDUSS 导致掉线', async () => {
      const { exchangeBaiduCookieForPanStoken, getBaiduBdstoken, setBaiduCookieRefreshListener } = await import(
        '../src/mobile-engine/baiduClient.ts'
      );

      // Case A: wappass.baidu.com return_type=5 succeeds directly in 2 hops
      const seenUrls: string[] = [];
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          seenUrls.push(opts.url);
          if (opts.url.includes('wappass.baidu.com/v3/login/api/auth') && opts.url.includes('return_type=5')) {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://pan.baidu.com/disk/main?errmsg=Auth%20Login%20Sucess&errno=0&stoken=wap_tok' },
              setCookies: [],
              data: '',
            };
          }
          if (opts.url.includes('pan.baidu.com/disk/main?errmsg=Auth')) {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: '/disk/main?_at_=123' },
              setCookies: [
                'STOKEN=WAP_MINTED_STOKEN_2026; Domain=.pan.baidu.com; Path=/; Secure; HttpOnly',
                'csrfToken=csrf_wap_1; Domain=pan.baidu.com; Path=/',
              ],
              data: '',
            };
          }
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{}' };
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const wapRenewed = await exchangeBaiduCookieForPanStoken(
        'BDUSS=wap_bduss_ok; PTOKEN=wap_ptoken_ok; STOKEN=EXPIRED_STOKEN'
      );
      assert.ok(seenUrls[0]?.includes('wappass.baidu.com/v3/login/api/auth?return_type=5'), 'Should try wappass return_type=5 first');
      assert.ok(wapRenewed.includes('STOKEN=WAP_MINTED_STOKEN_2026'), 'Should mint new pan STOKEN via wappass');
      assert.ok(wapRenewed.includes('BDUSS=wap_bduss_ok'), 'Must preserve BDUSS');

      // Case B: No PTOKEN -> Baidu redirects with errno=2 and Set-Cookie: BDUSS=; expires=1970
      // MUST return original rawCookie untouched and NEVER fire cookieRefreshListener!
      let listenerFired = false;
      setBaiduCookieRefreshListener(() => {
        listenerFired = true;
      });
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          if (opts.url.includes('api/gettemplatevariable')) {
            return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{"errno":-6}' };
          }
          if (opts.url.includes('/v3/login/api/auth')) {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://pan.baidu.com/disk/main?_retry_=1&errno=2' },
              setCookies: [],
              data: '',
            };
          }
          if (opts.url.includes('pan.baidu.com/disk/main?_retry_=1')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [
                'BDUSS=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; domain=.baidu.com; secure; httponly',
                'BDUSS_BFESS=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; domain=.baidu.com; secure; httponly',
              ],
              data: '',
            };
          }
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{}' };
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const originalCookie = 'BDUSS=keep_my_bduss; STOKEN=keep_my_existing_stoken';
      const failedExchange = await exchangeBaiduCookieForPanStoken(originalCookie);
      assert.equal(failedExchange, originalCookie, 'Failed exchange MUST return original cookie untouched (no STOKEN stripping!)');
      await assert.rejects(() => getBaiduBdstoken(originalCookie), /BDUSS\/STOKEN/);
      assert.equal(listenerFired, false, 'Failed STOKEN refresh must NEVER overwrite stored account cookie');
      setBaiduCookieRefreshListener(null);
    });

    // ── 28. 50% upload self-heal retry on precreate errno:-6 + diagnostic tag on hard failure ──
    await test('百度 50% 写入阶段（precreate）遇到 errno:-6 自动二次续期重试，彻底失败时附带精准步骤/错误码标签', async () => {
      const { uploadBaiduTempFile, clearBaiduCookieCache } = await import('../src/mobile-engine/baiduClient.ts');
      clearBaiduCookieCache();

      let precreateCalls = 0;
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const ck = opts.headers?.Cookie || opts.headers?.cookie || '';
          const jsonResp = (payload: any): NativeHttpResponse => ({
            status: 200,
            ok: true,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('api/gettemplatevariable')) {
            return jsonResp({
              errno: 0,
              result: { bdstoken: ck.includes('FRESH_50_STOKEN') ? 'tok_fresh_50' : 'tok_stale_50' },
            });
          }
          if (opts.url.includes('wappass.baidu.com/v3/login/api/auth')) {
            return {
              status: 302,
              ok: false,
              finalUrl: opts.url,
              headers: { location: 'https://pan.baidu.com/disk/main?errno=0&stoken=fresh50' },
              setCookies: [],
              data: '',
            };
          }
          if (opts.url.includes('pan.baidu.com/disk/main?errno=0')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: ['STOKEN=FRESH_50_STOKEN; Domain=.pan.baidu.com; Path=/; Secure; HttpOnly'],
              data: '',
            };
          }
          if (opts.url.includes('api/precreate')) {
            precreateCalls++;
            if (!ck.includes('FRESH_50_STOKEN')) {
              return jsonResp({ errno: -6 });
            }
            return jsonResp({ errno: 0, uploadid: 'up_50_ok', return_type: 2, block_list: [] });
          }
          if (opts.url.includes('api/create')) {
            assert.ok(ck.includes('FRESH_50_STOKEN'), 'create must use refreshed 50% STOKEN');
            return jsonResp({ errno: 0, fs_id: 778899, path: '/盘了嘛/test.zip', size: 128 });
          }
          return jsonResp({ errno: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const uploaded = await uploadBaiduTempFile(
        'BDUSS=ok_bduss; PTOKEN=ok_ptoken; STOKEN=STALE_50_STOKEN',
        '/盘了嘛',
        'test.zip',
        { tempPath: '/virtual-sandbox/test.bin', sizeBytes: 128, blockMd5List: ['d41d8cd98f00b204e9800998ecf8427e'] }
      );
      assert.equal(precreateCalls, 2, 'Should auto-retry precreate once after refreshing STOKEN');
      assert.equal(uploaded.path, '/盘了嘛/test.zip');

      // When renewal cannot succeed (no PTOKEN), error MUST expose exact stage + errno + cookie flags
      clearBaiduCookieCache();
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          if (opts.url.includes('api/gettemplatevariable')) {
            return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{"errno":0,"result":{"bdstoken":"tok1"}}' };
          }
          if (opts.url.includes('api/precreate')) {
            return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{"errno":-6}' };
          }
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '{}' };
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      await assert.rejects(
        () =>
          uploadBaiduTempFile(
            'BDUSS=only_bduss; STOKEN=only_stoken',
            '/盘了嘛',
            'fail.zip',
            { tempPath: '/virtual-sandbox/test.bin', sizeBytes: 128, blockMd5List: ['d41d8cd98f00b204e9800998ecf8427e'] }
          ),
        /\[precreate errno=-6 HTTP=200 B:1\/S:1\/P:0\]/
      );
      clearBaiduCookieCache();
    });

    // ── 29. Native 0-byte placeholder file upload to Baidu (skips superfile2, commits size=0 cleanly) ──
    await test('百度 0 字节说明占位空文件原生直传（precreate size=0 + 跳过 superfile2 + create 落盘）', async () => {
      const { uploadBaiduTempFile, clearBaiduCookieCache } = await import('../src/mobile-engine/baiduClient.ts');
      clearBaiduCookieCache();
      let superfileCalled = false;
      let createBodySeen = '';
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const jsonResp = (payload: any): NativeHttpResponse => ({
            status: 200,
            ok: true,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('api/gettemplatevariable')) {
            return jsonResp({ errno: 0, result: { bdstoken: 'tok_zero_ok' } });
          }
          if (opts.url.includes('api/precreate')) {
            assert.ok(String(opts.body || '').includes('size=0'), 'precreate must pass size=0');
            return jsonResp({ errno: 0, uploadid: 'up_zero_1', return_type: 1, block_list: [] });
          }
          if (opts.url.includes('superfile2')) {
            superfileCalled = true;
            return jsonResp({ error_code: 1 });
          }
          if (opts.url.includes('api/create')) {
            createBodySeen = String(opts.body || '');
            return jsonResp({
              errno: 0,
              fs_id: 1027557475428424,
              path: '/黑猫/操作流程.txt',
              size: 0,
            });
          }
          return jsonResp({ errno: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const res = await uploadBaiduTempFile(
        'BDUSS=ok_bduss; STOKEN=ok_stoken',
        '/黑猫',
        '操作流程.txt',
        { tempPath: '/virtual-sandbox/empty.txt', sizeBytes: 0, blockMd5List: ['d41d8cd98f00b204e9800998ecf8427e'] }
      );
      assert.equal(superfileCalled, false, '0-byte file must skip superfile2 chunk upload');
      assert.ok(createBodySeen.includes('size=0'), 'create must commit size=0');
      assert.ok(createBodySeen.includes('d41d8cd98f00b204e9800998ecf8427e'), 'create must include empty MD5');
      assert.equal(res.sizeBytes, 0);
      assert.equal(res.path, '/黑猫/操作流程.txt');
      clearBaiduCookieCache();
    });

    // ── 30. Non-fatal cleanAds fallback on Baidu errno 132 in text-convert / pipeline ──
    await test('文本转链/流水线清理广告遇到百度 errno:132 时不中断转存与建链，保留成功并附带明确提示', async () => {
      setForceAndroidNative(true);
      resetMobileStore();
      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });
      const { clearBaiduCookieCache } = await import('../src/mobile-engine/baiduClient.ts');
      clearBaiduCookieCache();

      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const jsonResp = (payload: any): NativeHttpResponse => ({
            status: 200,
            ok: true,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('pan.baidu.com/api/quota')) {
            return jsonResp({ errno: 0, used: 100, total: 1e12 });
          }
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) {
            return jsonResp({ netdisk_name: 'Simon_L' });
          }
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return jsonResp({ errno: 0, result: { bdstoken: 'tok_132_test' } });
          }
          if (opts.url.includes('pan.baidu.com/share/verify')) {
            return jsonResp({ errno: 0, randsk: 'randsk_ok' });
          }
          if (opts.url.includes('pan.baidu.com/s/1i79U89n8g3X')) {
            return {
              status: 200,
              ok: true,
              finalUrl: opts.url,
              headers: {},
              setCookies: [],
              data: '<script>locals.mset({"shareid":9001,"share_uk":8001,"bdstoken":"tok_132_test","file_list":[{"fs_id":5001,"server_filename":"PlotDoor","isdir":1,"path":"/PlotDoor"}]});</script>',
            };
          }
          if (opts.url.includes('pan.baidu.com/share/list')) {
            return jsonResp({
              errno: 0,
              share_id: 9001,
              uk: 8001,
              list: [{ fs_id: 5001, server_filename: 'PlotDoor', isdir: 1, path: '/PlotDoor' }],
            });
          }
          if (opts.url.includes('pan.baidu.com/share/transfer')) {
            return jsonResp({
              errno: 0,
              extra: { list: [{ from: '/PlotDoor', to: '/来自：分享/文本转链/PlotDoor', to_fs_id: 6001 }] },
            });
          }
          if (opts.url.includes('pan.baidu.com/api/list')) {
            if (opts.url.includes(encodeURIComponent('/来自：分享/文本转链/PlotDoor'))) {
              return jsonResp({
                errno: 0,
                list: [
                  { fs_id: 6002, server_filename: 'PlotDoor.apk', isdir: 0, size: 12000000, path: '/来自：分享/文本转链/PlotDoor/PlotDoor.apk' },
                  { fs_id: 6003, server_filename: '加微信免费领更多资源.txt', isdir: 0, size: 120, path: '/来自：分享/文本转链/PlotDoor/加微信免费领更多资源.txt' },
                ],
              });
            }
            if (opts.url.includes(encodeURIComponent('/来自：分享/文本转链'))) {
              return jsonResp({
                errno: 0,
                list: [{ fs_id: 6001, server_filename: 'PlotDoor', isdir: 1, size: 0, path: '/来自：分享/文本转链/PlotDoor' }],
              });
            }
            return jsonResp({ errno: 0, list: [] });
          }
          if (opts.url.includes('pan.baidu.com/api/create')) {
            return jsonResp({ errno: 0, fs_id: 6000, path: '/来自：分享/文本转链' });
          }
          // Baidu delete triggers errno: 132 safety verification!
          if (opts.url.includes('pan.baidu.com/api/filemanager?opera=delete')) {
            return jsonResp({ errno: 132 });
          }
          if (opts.url.includes('pan.baidu.com/share/set')) {
            return jsonResp({ errno: 0, link: 'https://pan.baidu.com/s/1NewPlotDoorLink', shareid: 777123 });
          }
          return jsonResp({ errno: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const bAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'baidu', mode: 'real', cookie: 'BDUSS=ok132; STOKEN=ok132' }),
      });

      const tcRes = await handleMobileApiRequest('/api/text-convert', {
        method: 'POST',
        body: JSON.stringify({
          rawText: 'PlotDoor https://pan.baidu.com/s/1i79U89n8g3X?pwd=abcd 提取码: abcd',
          targetAccountId: bAcc.data.account.id,
          targetDirPath: '/来自：分享/文本转链',
          cleanAds: true,
          insertPromo: false,
          cleanRename: false,
        }),
      });
      assert.equal(tcRes.status, 200);
      assert.equal(tcRes.data.status, 'success', 'Must succeed transfer + share despite Baidu errno 132 on ad delete');
      assert.equal(tcRes.data.replacements[0].status, 'succeeded');
      assert.ok(tcRes.data.replacements[0].newUrl.includes('1NewPlotDoorLink'));
      assert.ok(tcRes.data.replacements[0].message.includes('清理广告已跳过'), 'Must clearly notify user that ad cleaning was skipped');
      assert.ok(tcRes.data.replacements[0].message.includes('132'), 'Must mention errno 132 reason');
      clearBaiduCookieCache();
    });

    // ── 31. Real binary local upload (contentBase64) & strict anti-fake-upload guard + promo asset deletion ──
    await test('手机端本地上传支持真实二进制文件（图片/PDF）直传网盘、严禁缺内容伪造成功，且支持彻底删除推广插图', async () => {
      setForceAndroidNative(true);
      resetMobileStore();
      await handleMobileApiRequest('/api/license/activate', {
        method: 'POST',
        body: JSON.stringify({ code: validVipCode }),
      });
      const { clearBaiduCookieCache } = await import('../src/mobile-engine/baiduClient.ts');
      clearBaiduCookieCache();

      let uploadedToBaiduPath = '';
      setNativeBridgeMock({
        async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
          const jsonResp = (payload: any): NativeHttpResponse => ({
            status: 200,
            ok: true,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: JSON.stringify(payload),
          });
          if (opts.url.includes('pan.baidu.com/api/quota')) return jsonResp({ errno: 0, used: 100, total: 1e12 });
          if (opts.url.includes('pan.baidu.com/rest/2.0/xpan/nas')) return jsonResp({ netdisk_name: 'Simon_L' });
          if (opts.url.includes('pan.baidu.com/api/gettemplatevariable')) return jsonResp({ errno: 0, result: { bdstoken: 'tok_upl' } });
          if (opts.url.includes('pan.baidu.com/api/list')) return jsonResp({ errno: 0, list: [] });
          if (opts.url.includes('pan.baidu.com/api/precreate')) return jsonResp({ errno: 0, uploadid: 'up_bin_1', return_type: 2, block_list: [] });
          if (opts.url.includes('pan.baidu.com/api/create')) {
            const m = String(opts.body || '').match(/path=([^&]+)/);
            if (m) uploadedToBaiduPath = decodeURIComponent(m[1]);
            return jsonResp({ errno: 0, fs_id: 889911, path: uploadedToBaiduPath || '/来自：分享/poster.png', size: 12 });
          }
          return jsonResp({ errno: 0 });
        },
        async openLoginWebView() {
          return { success: false, cookie: '', provider: 'baidu' };
        },
        async saveImageToGallery() {
          return { saved: true, uri: 'content://test/1' };
        },
        async shareContent() {
          return { shared: true, copiedToClipboard: true };
        },
      });

      const bAcc = await handleMobileApiRequest('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ driveType: 'baidu', mode: 'real', cookie: 'BDUSS=ok_u; STOKEN=ok_u' }),
      });

      // 1) Missing payload on real account MUST fail (never fake success!)
      const badUpl = await handleMobileApiRequest('/api/uploads', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bAcc.data.account.id,
          targetDirPath: '/来自：分享',
          files: [{ name: 'ghost.pdf', sizeBytes: 2048, mimeType: 'application/pdf' }],
        }),
      });
      assert.equal(badUpl.status, 400, 'Must reject upload with missing file bytes instead of faking success');

      // 2) Real binary base64 upload MUST actually upload to Baidu target folder
      const fakePngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]).toString('base64');
      const okUpl = await handleMobileApiRequest('/api/uploads', {
        method: 'POST',
        body: JSON.stringify({
          accountId: bAcc.data.account.id,
          targetDirPath: '/来自：分享',
          files: [{ name: 'poster.png', sizeBytes: 12, mimeType: 'image/png', contentBase64: fakePngBase64 }],
        }),
      });
      assert.equal(okUpl.status, 201);
      assert.equal(uploadedToBaiduPath, '/来自：分享/poster.png');
      assert.ok(okUpl.data.records[0].message.includes('真实直传至百度网盘'));

      // 3) Upload & delete promo image asset cleanly
      const imgUp = await handleMobileApiRequest('/api/promo/upload-image', {
        method: 'POST',
        body: JSON.stringify({
          fileName: 'qr.png',
          base64: `data:image/png;base64,${fakePngBase64}`,
          mimeType: 'image/png',
          saveAsTemplate: true,
        }),
      });
      assert.equal(imgUp.status, 201);
      const assetId = imgUp.data.assetId;
      const delRes = await handleMobileApiRequest(`/api/promo/assets/${encodeURIComponent(assetId)}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.data.ok, true);
      clearBaiduCookieCache();
    });

    // ── Desktop Cross-Transfer Hardening 1: Throttled progress persistence + activeJobs live merge ──
    await test('桌面跨盘加固1：进度节流落库与 activeJobs 内存实时态合并（下载/上传进度实时推进不卡 2%/50%）', async () => {
      insertRealAccount('acc_h1_src_q', '加固1源夸克', 'quark', '__pus=h1_src_quark_cookie');
      insertRealAccount('acc_h1_dst_u', '加固1目标UC', 'uc', '__pus=h1_dst_uc_cookie');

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
                fid: 'q_h1_big',
                file_name: 'large-movie.mkv',
                size: totalPayloadBytes,
                download_url: 'https://dl-quark.example/q_h1_big',
              },
            ],
          });
        }
        if (url === 'https://dl-quark.example/q_h1_big') {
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
          return makeJsonResponse({ code: 0, data: { fid: 'uc_h1_dir' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          return makeJsonResponse({
            code: 0,
            metadata: { part_size: 1024 * 1024 },
            data: {
              task_id: 'uc_h1_task',
              obj_key: 'uc/h1/large-movie.mkv',
              bucket: 'uc-pds',
              upload_id: 'uc_h1_uid',
              upload_url: 'https://pds.uc.cn',
              auth_info: 'uc_h1_auth',
              callback: { callbackUrl: 'https://cb.uc.cn' },
            },
          });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: false } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/auth')) {
          return makeJsonResponse({ code: 0, data: { auth_key: 'OSS H1:sig' } });
        }
        if (method === 'PUT' && url.includes('uc-pds.pds.uc.cn')) {
          putCallIndex++;
          if (putCallIndex === 1) {
            setTimeout(() => firstPutDone(), 10);
            return new Response('', { status: 200, headers: { etag: '"etag-h1-1"' } });
          }
          await secondPutGate;
          return new Response('', { status: 200, headers: { etag: '"etag-h1-2"' } });
        }
        if (method === 'POST' && url.includes('uc-pds.pds.uc.cn')) {
          return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          return makeJsonResponse({
            code: 0,
            data: { fid: 'uc_h1_fin', file_name: 'large-movie.mkv', size: totalPayloadBytes },
          });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      try {
        const started = await startCrossTransferJob({
          sourceAccountId: 'acc_h1_src_q',
          targetAccountId: 'acc_h1_dst_u',
          targetDirPath: '/进度加固测试',
          fileIds: ['q_h1_big'],
          sourceItems: [
            {
              id: 'q_h1_big',
              name: 'large-movie.mkv',
              path: '/large-movie.mkv',
              isDir: false,
              sizeBytes: totalPayloadBytes,
            },
          ],
          concurrency: 1,
          waitForCompletion: false,
        });

        await firstDlSentPromise;
        await new Promise((r) => setTimeout(r, 80));

        const midDlSingle = await callLocalApi(`/api/cross-transfer-jobs/${started.job.id}`);
        assert.equal(midDlSingle.status, 200);
        assert.equal(midDlSingle.data.job.status, 'running');
        assert.equal(midDlSingle.data.job.items[0].progress, 25, 'Download halfway should report 25%');
        assert.ok(midDlSingle.data.job.transferredBytes > 0);

        const midDlList = await callLocalApi('/api/cross-transfer-jobs');
        const listHit = midDlList.data.jobs.find((j: any) => j.id === started.job.id);
        assert.equal(listHit.items[0].progress, 25);

        releaseSecondDlChunk();
        await firstPutDonePromise;
        await new Promise((r) => setTimeout(r, 90));

        const midUpSingle = await callLocalApi(`/api/cross-transfer-jobs/${started.job.id}`);
        assert.equal(midUpSingle.data.job.items[0].progress, 75, 'Upload 1/2 chunk should report 75%');
        assert.equal(midUpSingle.data.job.items[0].chunksDone, 1);
        assert.equal(midUpSingle.data.job.items[0].chunksTotal, 2);

        const dbRow = db
          .prepare('SELECT items_json, transferred_bytes FROM cross_transfer_jobs WHERE id = ?')
          .get(started.job.id) as { items_json: string; transferred_bytes: number };
        const persistedItems = JSON.parse(dbRow.items_json);
        assert.ok(persistedItems[0].progress >= 50, 'Throttled DB snapshot must persist mid-transfer progress');
        assert.ok(dbRow.transferred_bytes > 0);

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

    // ── Desktop Cross-Transfer Hardening 2: POST /api/cross-transfer async jobId + VIP & param guard ──
    await test('桌面跨盘加固2：POST /api/cross-transfer 异步立即返回 jobId + VIP 权限与参数校验一致', async () => {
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

      const badParams = await callLocalApi('/api/cross-transfer', {
        method: 'POST',
        body: JSON.stringify({ sourceAccountId: 'acc_sandbox_quark', targetAccountId: 'acc_sandbox_baidu', fileIds: [] }),
      });
      assert.equal(badParams.status, 400);

      insertRealAccount('acc_h2_q', '加固2异步夸克', 'quark', '__pus=h2_q_cookie');
      insertRealAccount('acc_h2_u', '加固2异步UC', 'uc', '__pus=h2_u_cookie');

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
            data: [{ fid: 'q_h2_slow', file_name: 'slow.bin', size: 16, download_url: 'https://dl-quark.example/q_h2_slow' }],
          });
        }
        if (url === 'https://dl-quark.example/q_h2_slow') {
          await slowDlGate;
          return makeBinaryResponse('async-payload-16');
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
          return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
        }
        if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
          return makeJsonResponse({ code: 0, data: { fid: 'uc_h2_dir' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
          return makeJsonResponse({ code: 0, data: { task_id: 'ut_h2', obj_key: 'obj/slow.bin' } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
          return makeJsonResponse({ code: 0, data: { finish: true } });
        }
        if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
          return makeJsonResponse({ code: 0, data: { fid: 'uc_up_h2', file_name: 'slow.bin', size: 16 } });
        }
        return makeJsonResponse({ code: 0, data: {} });
      }) as typeof fetch;

      try {
        const t0 = Date.now();
        const res = await callLocalApi('/api/cross-transfer', {
          method: 'POST',
          body: JSON.stringify({
            sourceAccountId: 'acc_h2_q',
            targetAccountId: 'acc_h2_u',
            targetDirPath: '/异步队列测试',
            fileIds: ['q_h2_slow'],
            sourceItems: [{ id: 'q_h2_slow', name: 'slow.bin', path: '/slow.bin', isDir: false, sizeBytes: 16 }],
          }),
        });
        const elapsedMs = Date.now() - t0;
        assert.equal(res.status, 200);
        assert.ok(res.data.jobId && String(res.data.jobId).startsWith('ctj_'));
        assert.equal(res.data.job.id, res.data.jobId);
        assert.equal(res.data.status, 'running');
        assert.ok(elapsedMs < 1500, `Async POST /api/cross-transfer took ${elapsedMs}ms`);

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

    // ── Desktop Cross-Transfer Hardening 3: Chunk retry (Quark/UC/Baidu) + Baidu >4GB slices + 403/31360 ──
    await test('桌面跨盘加固3：分片指数退避重试（Quark/UC/Baidu）+ 百度 >4GB 动态分片 + 403/31360 精细报错', async () => {
      const GIB = 1024 * 1024 * 1024;
      const MIB = 1024 * 1024;

      assert.equal(baiduAdapter.selectBaiduBlockSize(1024), 4 * MIB);
      assert.equal(baiduAdapter.selectBaiduBlockSize(4 * GIB), 4 * MIB);
      assert.equal(baiduAdapter.selectBaiduBlockSize(4 * GIB + 1), 16 * MIB);
      assert.equal(baiduAdapter.selectBaiduBlockSize(16 * GIB), 16 * MIB);
      assert.equal(baiduAdapter.selectBaiduBlockSize(16 * GIB + 1), 32 * MIB);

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
      assert.deepEqual(observedDelays, [5, 10, 20]);

      setChunkRetryBaseDelayMsForTest(5);
      try {
        // Quark chunk PUT retries on 429 & 503
        let quarkPutAttempts = 0;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method || 'GET').toUpperCase();
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/pre')) {
            return makeJsonResponse({
              code: 0,
              metadata: { part_size: 1024 * 1024 },
              data: {
                task_id: 'q_rt_h3',
                obj_key: 'q/rt.bin',
                bucket: 'q-pds',
                upload_id: 'q_uid_h3',
                upload_url: 'https://pds.quark.cn',
                auth_info: 'q_auth_h3',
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
            return new Response('', { status: 200, headers: { etag: '"q-etag-h3"' } });
          }
          if (method === 'POST' && url.includes('q-pds.pds.quark.cn')) {
            return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
          }
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/upload/finish')) {
            return makeJsonResponse({ code: 0, data: { fid: 'q_rt_fid_h3', file_name: 'rt.bin', size: 128 } });
          }
          return makeJsonResponse({ code: 0, data: {} });
        }) as typeof fetch;

        const qUploaded = await quarkAdapter.uploadFile('__pus=q_cookie_h3', '0', 'rt.bin', Buffer.alloc(128, 1));
        assert.equal(qUploaded.id, 'q_rt_fid_h3');
        assert.equal(quarkPutAttempts, 3);

        // UC chunk PUT retries on 503
        let ucPutAttempts = 0;
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method || 'GET').toUpperCase();
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/pre')) {
            return makeJsonResponse({
              code: 0,
              metadata: { part_size: 1024 * 1024 },
              data: {
                task_id: 'u_rt_h3',
                obj_key: 'u/rt.bin',
                bucket: 'u-pds',
                upload_id: 'u_uid_h3',
                upload_url: 'https://pds.uc.cn',
                auth_info: 'u_auth_h3',
                callback: {},
              },
            });
          }
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/update/hash')) {
            return makeJsonResponse({ code: 0, data: { finish: false } });
          }
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/auth')) {
            return makeJsonResponse({ code: 0, data: { auth_key: 'OSS U:sig' } });
          }
          if (method === 'PUT' && url.includes('u-pds.pds.uc.cn')) {
            ucPutAttempts++;
            if (ucPutAttempts === 1) return new Response('Service Unavailable', { status: 503 });
            return new Response('', { status: 200, headers: { etag: '"u-etag-h3"' } });
          }
          if (method === 'POST' && url.includes('u-pds.pds.uc.cn')) {
            return new Response('<CompleteMultipartUploadResult/>', { status: 200 });
          }
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/upload/finish')) {
            return makeJsonResponse({ code: 0, data: { fid: 'u_rt_fid_h3', file_name: 'rt.bin', size: 128 } });
          }
          return makeJsonResponse({ code: 0, data: {} });
        }) as typeof fetch;

        const uUploaded = await ucAdapter.uploadFile('__pus=u_cookie_h3', '0', 'rt.bin', Buffer.alloc(128, 3));
        assert.equal(uUploaded.id, 'u_rt_fid_h3');
        assert.equal(ucPutAttempts, 2);

        // Baidu superfile2 chunk POST retries on 502 & 429 (up to 3 retries)
        let baiduPartAttempts = 0;
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('pan.baidu.com/api/gettemplatevariable')) {
            return makeJsonResponse({ errno: 0, result: { bdstoken: 'bds_rt_h3' } });
          }
          if (url.includes('pan.baidu.com/api/precreate')) {
            return makeJsonResponse({ errno: 0, return_type: 1, uploadid: 'bd_up_h3', block_list: [0] });
          }
          if (url.includes('d.pcs.baidu.com/rest/2.0/pcs/file?method=locateupload')) {
            return makeJsonResponse({ servers: [{ server: 'https://c2.pcs.baidu.com' }] });
          }
          if (url.includes('/rest/2.0/pcs/superfile2')) {
            baiduPartAttempts++;
            if (baiduPartAttempts === 1) return new Response('Bad Gateway', { status: 502 });
            if (baiduPartAttempts === 2) return new Response('Too Many Requests', { status: 429 });
            return makeJsonResponse({ md5: '0123456789abcdef0123456789abcdef' });
          }
          if (url.includes('pan.baidu.com/api/create')) {
            return makeJsonResponse({ errno: 0, fs_id: 889911, path: '/测试/bd.bin', size: 128 });
          }
          return makeJsonResponse({ errno: 0 });
        }) as typeof fetch;

        const bUploaded = await baiduAdapter.uploadFile(
          'BDUSS=bd_cookie_h3; STOKEN=bd_st_h3',
          '/测试',
          'bd.bin',
          Buffer.alloc(128, 2)
        );
        assert.equal(bUploaded.id, '889911');
        assert.equal(baiduPartAttempts, 3);

        // Baidu 31360 & HTTP 403 download response inspection (clear Chinese message, never mentions 沙盒)
        await assert.rejects(
          () =>
            baiduAdapter.inspectBaiduDownloadResponse(
              makeJsonResponse({ error_code: 31360, error_msg: 'url expired' }, 403),
              'movie.mkv'
            ),
          (err: any) => {
            assert.equal(err.statusCode, 403);
            assert.ok(err.message.includes('31360'));
            assert.equal(err.message.includes('沙盒'), false, 'Baidu 31360 error must not mention 沙盒');
            return true;
          }
        );

        await assert.rejects(
          () => baiduAdapter.inspectBaiduDownloadResponse(new Response('Forbidden', { status: 403 }), 'movie.mkv'),
          (err: any) => {
            assert.equal(err.statusCode, 403);
            assert.ok(err.message.includes('403') || err.message.includes('风控'));
            assert.equal(err.message.includes('沙盒'), false, 'Baidu 403 error must not mention 沙盒');
            return true;
          }
        );
      } finally {
        setChunkRetryBaseDelayMsForTest(null);
        globalThis.fetch = originalFetch;
      }
    });

    // ── Desktop Cross-Transfer Hardening 4: Orphan .part cleanup + statfs disk pre-check ──
    await test('桌面跨盘加固4：临时中转目录孤儿 .part 启动清理 + statfs 剩余空间预检（含 128MB 余量与降级）', async () => {
      const customTempDir = fs.mkdtempSync(path.join(TMP_DIR, 'panlema-temp-h4-'));
      const prevEnv = process.env.PANLEMA_TEMP_DIR;
      process.env.PANLEMA_TEMP_DIR = customTempDir;

      try {
        assert.equal(getTempTransferDir(), path.resolve(customTempDir));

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

        const lowDiskStatfs = (async () => ({
          bavail: 100, // 100MB (< 50MB + 128MB)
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

        const plentyDiskStatfs = (async () => ({
          bavail: 1024, // 1GB (> 50MB + 128MB)
          bsize: 1024 * 1024,
        })) as unknown as typeof fs.promises.statfs;
        const okCheck = await ensureSufficientTempDiskSpace(50 * 1024 * 1024, customTempDir, plentyDiskStatfs);
        assert.equal(okCheck.checked, true);
        assert.equal(okCheck.requiredBytes, 50 * 1024 * 1024 + TEMP_DISK_SAFETY_MARGIN_BYTES);

        const unsupportedStatfs = (async () => {
          throw Object.assign(new Error('ENOSYS'), { code: 'ENOSYS' });
        }) as unknown as typeof fs.promises.statfs;
        const degraded = await ensureSufficientTempDiskSpace(50 * 1024 * 1024, customTempDir, unsupportedStatfs);
        assert.equal(degraded.checked, false);

        // End-to-end pre-download space guard aborts before downloading when space is insufficient
        setStatfsImplForTest(lowDiskStatfs);
        insertRealAccount('acc_h4_q', '加固4低盘夸克', 'quark', '__pus=h4_q_cookie');
        insertRealAccount('acc_h4_u', '加固4低盘UC', 'uc', '__pus=h4_u_cookie');
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method || 'GET').toUpperCase();
          if (url.includes('drive-pc.quark.cn/1/clouddrive/file/download')) {
            return makeJsonResponse({
              code: 0,
              data: [{ fid: 'q_h4_huge', file_name: 'huge.mkv', size: 200 * 1024 * 1024, download_url: 'https://dl-quark.example/q_h4_huge' }],
            });
          }
          if (url.includes('pc-api.uc.cn/1/clouddrive/file/sort')) {
            return makeJsonResponse({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          if (method === 'POST' && url.includes('pc-api.uc.cn/1/clouddrive/file?')) {
            return makeJsonResponse({ code: 0, data: { fid: 'uc_h4_dir' } });
          }
          throw new Error(`Should not start download when disk space is insufficient: ${url}`);
        }) as typeof fetch;

        const lowDiskJob = await startCrossTransferJob({
          sourceAccountId: 'acc_h4_q',
          targetAccountId: 'acc_h4_u',
          targetDirPath: '/低空间测试',
          fileIds: ['q_h4_huge'],
          sourceItems: [
            { id: 'q_h4_huge', name: 'huge.mkv', path: '/huge.mkv', isDir: false, sizeBytes: 200 * 1024 * 1024 },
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
