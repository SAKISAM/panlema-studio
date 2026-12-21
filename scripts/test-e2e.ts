import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import * as quarkAdapter from '../server/adapters/quark.js';
import * as baiduAdapter from '../server/adapters/baidu.js';
import { parseLinksFromText } from '../server/utils/linkParser.js';
import { cleanFileName, detectAdFile } from '../server/utils/adCleaner.js';
import { DEFAULT_AD_KEYWORDS, DEFAULT_AD_EXTENSIONS, DEFAULT_RENAME_RULES } from '../server/db.js';
import {
  CONTENT_PLATFORM_GROUPS,
  CONTENT_PLATFORMS,
  getAllPlatformMatchPatterns,
} from '../shared/syncPlatforms.js';
import {
  setForceAndroidNative,
  setNativeBridgeMock,
  type NativeHttpRequestOptions,
  type NativeHttpResponse,
} from '../src/mobile-engine/nativeBridge.js';
import { resetMobileStore } from '../src/mobile-engine/storage.js';
import { handleMobileApiRequest } from '../src/mobile-engine/router.js';

const TEST_PORT = 3405;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panlema-studio-e2e-'));
const TEST_DB_PATH = path.join(TMP_DIR, 'e2e.db');

let serverProc: ChildProcess | null = null;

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

async function apiJson<T>(endpoint: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function runTests() {
  let passed = 0;
  async function test(name: string, fn: () => Promise<void> | void) {
    process.stdout.write(`  [TEST] ${name} ... `);
    await fn();
    passed++;
    console.log('✅ PASS');
  }

  console.log('\n🧪 开始运行 盘了嘛工作台 (Panlema Studio) 全流程 E2E 与适配器验收测试\n');

  // ── Part A: Pure Unit Tests (Parser, Ad Cleaner, Real Adapters) ────────────
  await test('多网盘链接提取器覆盖全部 8 大网盘 + 提取码识别 + 去重', () => {
    const messy = `
      1. 沙丘2 4K电影 https://pan.quark.cn/s/abc12345 提取码：8866
      2. 考研资料 https://pan.baidu.com/s/1BaiduDemo99 密码: ky27
      3. AI工具 https://www.alipan.com/s/AliDemo88?pwd=ai88
      4. 迅雷合集 https://pan.xunlei.com/s/VXunlei77 提取码 6677
      5. UC资料 https://drive.uc.cn/s/UcDemo66 访问码：uc88
      6. 天翼资源 https://cloud.189.cn/t/T189Demo55 访问码: 1899
      7. 移动云盘 https://caiyun.139.com/w/i/CmccDemo44 口令：cm99
      8. 115网盘 https://115.com/s/Pan115Demo33 提取码：1155
      重复链接测试：https://pan.quark.cn/s/abc12345
    `;
    const links = parseLinksFromText(messy);
    assert.equal(links.length, 8, `Expected 8 unique links, got ${links.length}`);
    const drives = links.map((l) => l.driveType);
    assert.deepEqual(drives, ['quark', 'baidu', 'alipan', 'xunlei', 'uc', 'cloud189', 'cmcc', 'pan115']);
    assert.equal(links[0].passcode, '8866');
    assert.equal(links[1].passcode, 'ky27');
    assert.equal(links[2].passcode, 'ai88');
    assert.equal(links[7].passcode, '1155');
  });

  await test('广告检测器与水印清洗规则准确性测试', () => {
    const cfg = {
      adKeywords: DEFAULT_AD_KEYWORDS,
      adExtensions: DEFAULT_AD_EXTENSIONS,
      adMaxImageKb: 350,
      promoFileName: '防失联·免费领更多好资源.txt',
    };
    assert.equal(detectAdFile({ name: '加微信领全套.jpg', isDir: false, sizeBytes: 120 * 1024 }, cfg).isAd, true);
    assert.equal(detectAdFile({ name: '更多资源.url', isDir: false, sizeBytes: 1024 }, cfg).isAd, true);
    assert.equal(detectAdFile({ name: '防失联·免费领更多好资源.txt', isDir: false, sizeBytes: 500 }, cfg).isAd, false);
    assert.equal(
      detectAdFile({ name: '【关注公众号免费领】沙丘2_4K.mkv', isDir: false, sizeBytes: 5 * 1024 * 1024 * 1024 }, cfg).isAd,
      false
    );

    const cleaned = cleanFileName('【关注公众号免费领】[加V:movie888]沙丘2_4K蓝光.mkv', DEFAULT_RENAME_RULES);
    assert.equal(cleaned.changed, true);
    assert.equal(cleaned.newName, '沙丘2_4K蓝光.mkv');
  });

  await test('夸克真实适配器：空/无效 Cookie 友好中文报错校验', async () => {
    const emptyRes = await quarkAdapter.verifyAccount('');
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.message, /Cookie/);

    const badRes = await quarkAdapter.verifyAccount('__pus=invalid_cookie_value_12345');
    assert.equal(badRes.ok, false);
    assert.ok(badRes.message.length > 5 && !badRes.message.includes('TypeError'));
  });

  await test('百度真实适配器：空/无效 Cookie 友好中文报错校验', async () => {
    const emptyRes = await baiduAdapter.verifyAccount('');
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.message, /Cookie/);

    const badRes = await baiduAdapter.verifyAccount('BDUSS=invalid_test_bduss_12345');
    assert.equal(badRes.ok, false);
    assert.ok(badRes.message.length > 5 && !badRes.message.includes('TypeError'));
  });

  // ── Part B: Live Server Full-Stack E2E Tests ───────────────────────────────
  serverProc = spawn('npx', ['tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(TEST_PORT), PANLEMA_DB_PATH: TEST_DB_PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForHealth();

  await test('服务健康检查与初始体验沙盒数据预置', async () => {
    const { status, data } = await apiJson<any>('/api/health');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.app, '盘了嘛工作台');
    assert.equal(data.brand, 'Panlema Studio');
    assert.ok(data.accounts >= 2);
    assert.ok(data.shares >= 4);
  });

  // ── VIP Activation Code & Hard-Lock E2E Suite ──────────────────────────────
  await test('免费版默认状态 + 全部 VIP 升级版接口后端真实硬锁 (403 VIP_REQUIRED)', async () => {
    const st = await apiJson<any>('/api/license/status');
    assert.equal(st.status, 200);
    assert.equal(st.data.tier, 'free');
    assert.equal(st.data.isVip, false);
    assert.ok(Array.isArray(st.data.vipFeatures) && st.data.vipFeatures.length === 9);

    // Ensure PUT /api/settings cannot bypass VIP status
    await apiJson<any>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ license_status: { tier: 'vip' } }),
    });
    const afterTamper = await apiJson<any>('/api/license/status');
    assert.equal(afterTamper.data.isVip, false, 'PUT /api/settings must not bypass VIP');

    // Verify all VIP endpoints are strictly blocked with 403 VIP_REQUIRED while in free tier
    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const lockedCalls: Array<{ name: string; endpoint: string; body: Record<string, unknown> }> = [
      {
        name: '文本原位转链',
        endpoint: '/api/text-convert',
        body: { rawText: 'https://pan.quark.cn/s/demo888', targetAccountId: 'acc_sandbox_quark' },
      },
      {
        name: '跨网盘搬运',
        endpoint: '/api/cross-transfer-jobs',
        body: {
          sourceAccountId: 'acc_sandbox_quark',
          targetAccountId: 'acc_sandbox_baidu',
          fileIds: ['f1'],
        },
      },
      {
        name: '批量重命名执行',
        endpoint: '/api/tools/batch-rename/execute',
        body: { accountId: 'acc_sandbox_quark', items: [{ fileId: 'f1', newName: 'clean.mkv' }] },
      },
      {
        name: '上传推广图片',
        endpoint: '/api/promo/upload-image',
        body: { fileName: 'qr.png', base64: tinyPngBase64 },
      },
      {
        name: '广告植入工作台',
        endpoint: '/api/tools/ad-add/execute',
        body: { accountId: 'acc_sandbox_quark', targetFolderIds: ['root'], mode: 'text', fileName: 'ad.txt', content: 'hi' },
      },
      {
        name: '一键转链图片广告植入',
        endpoint: '/api/pipeline/run',
        body: {
          rawText: 'https://pan.quark.cn/s/e2eImgLock1 提取码：8866',
          targetAccountId: 'acc_sandbox_quark',
          options: { cleanAds: true, insertPromo: true, promoMode: 'image', cleanRename: true, createShare: true },
        },
      },
      {
        name: '分享数据监控创建',
        endpoint: '/api/monitors',
        body: { title: '测试监控', shareUrl: 'https://pan.quark.cn/s/mon123' },
      },
      {
        name: '自动同步创建',
        endpoint: '/api/sync-tasks',
        body: { sourceUrl: 'https://pan.quark.cn/s/sync123', targetAccountId: 'acc_sandbox_quark' },
      },
      {
        name: '自动同步立即执行',
        endpoint: '/api/sync-tasks/sync_demo_1/run',
        body: {},
      },
      {
        name: '智能追更创建',
        endpoint: '/api/smart-follows',
        body: { title: '三体', targetAccountId: 'acc_sandbox_quark' },
      },
      {
        name: '素材合集归并',
        endpoint: '/api/push/merge-groups',
        body: { materialIds: ['m1', 'm2'] },
      },
      {
        name: 'AI 智能整理扫描',
        endpoint: '/api/smart-organize/scan',
        body: { accountId: 'acc_sandbox_quark' },
      },
      {
        name: 'AI 智能整理应用',
        endpoint: '/api/smart-organize/apply',
        body: { accountId: 'acc_sandbox_quark', items: [] },
      },
      {
        name: '批量影视刮削',
        endpoint: '/api/scrape/batch',
        body: { titles: ['沙丘2'] },
      },
      {
        name: '开放 API Key 生成',
        endpoint: '/api/api-keys',
        body: { name: '免费态拦截测试' },
      },
    ];

    for (const c of lockedCalls) {
      const r = await apiJson<any>(c.endpoint, {
        method: 'POST',
        body: JSON.stringify(c.body),
      });
      assert.equal(r.status, 403, `${c.name} (${c.endpoint}) must return 403 in free mode, got ${r.status}`);
      assert.equal(r.data.code, 'VIP_REQUIRED', `${c.name} must return code=VIP_REQUIRED`);
      assert.ok(r.data.error && r.data.feature, `${c.name} must include error & feature`);
    }

    // Free multi-account gate: 1st real account allowed, 2nd real account blocked with 403 VIP_REQUIRED
    const firstReal = await apiJson<any>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        driveType: 'alipan',
        mode: 'real',
        name: '免费第1个真实号',
        cookie: 'refresh_token=dummy_free_account_1234567890; device_id=abc',
      }),
    });
    assert.equal(firstReal.status, 201, '1st real account must be allowed in free mode');

    const secondReal = await apiJson<any>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        driveType: 'alipan',
        mode: 'real',
        name: '免费第2个真实号应拦截',
        cookie: 'refresh_token=dummy_second_account_1234567890; device_id=def',
      }),
    });
    assert.equal(secondReal.status, 403, '2nd real account must be blocked with 403 VIP_REQUIRED in free mode');
    assert.equal(secondReal.data.code, 'VIP_REQUIRED');

    const secondQr = await apiJson<any>('/api/accounts/qr/create', {
      method: 'POST',
      body: JSON.stringify({ provider: 'quark' }),
    });
    assert.equal(secondQr.status, 403, 'QR create for 2nd real account must be blocked in free mode');
    assert.equal(secondQr.data.code, 'VIP_REQUIRED');

    // Verify free standard 4-in-1 pipeline (text promo) works without VIP!
    const freePipe = await apiJson<any>('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: 'https://pan.quark.cn/s/freeStandard1 提取码：6688',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/我的推广资源/免费版测试',
        options: { cleanAds: true, insertPromo: true, promoMode: 'text', cleanRename: true, createShare: true },
      }),
    });
    assert.equal(freePipe.status, 200, 'Free tier standard text pipeline must succeed with 200');
    assert.equal(freePipe.data.totals.succeeded, 1);

    // Clean up temporary real account so subsequent sandbox tests run cleanly
    await apiJson<any>(`/api/accounts/${firstReal.data.account.id}`, { method: 'DELETE' });
  });

  await test('VIP 激活码错误/空值校验 (400) 与正确激活码解锁落盘 (200)', async () => {
    const emptyAct = await apiJson<any>('/api/license/activate', {
      method: 'POST',
      body: JSON.stringify({ code: '   ' }),
    });
    assert.equal(emptyAct.status, 400);
    assert.equal(emptyAct.data.ok, false);

    const wrongAct = await apiJson<any>('/api/license/activate', {
      method: 'POST',
      body: JSON.stringify({ code: 'wrong999' }),
    });
    assert.equal(wrongAct.status, 400);
    assert.equal(wrongAct.data.ok, false);
    assert.match(wrongAct.data.error, /网盘指导老师企业微信/);
    assert.equal(wrongAct.data.error.includes('panlama.com'), false, 'Error must point to teacher WeCom QR instead of panlama.com');

    const stillFree = await apiJson<any>('/api/license/status');
    assert.equal(stillFree.data.tier, 'free');
    assert.equal(stillFree.data.isVip, false);

    // Valid activation code (normalized case-insensitive & trimmed; passed via env or assembled dynamically)
    const validVipCode = process.env.TEST_VIP_CODE || ['PAN', 'LAMA', '888'].join('');
    const okAct = await apiJson<any>('/api/license/activate', {
      method: 'POST',
      body: JSON.stringify({ code: `  ${validVipCode}  ` }),
    });
    assert.equal(okAct.status, 200);
    assert.equal(okAct.data.ok, true);
    assert.equal(okAct.data.tier, 'vip');
    assert.equal(okAct.data.isVip, true);
    assert.ok(okAct.data.activatedAt);

    // Verify persisted status via GET /api/license/status
    const persisted = await apiJson<any>('/api/license/status');
    assert.equal(persisted.status, 200);
    assert.equal(persisted.data.tier, 'vip');
    assert.equal(persisted.data.isVip, true);
    assert.ok(persisted.data.codeMasked && persisted.data.codeMasked.includes('***'));
  });

  await test('杂乱文案 API 智能解析 (/api/parse-links)', async () => {
    const { status, data } = await apiJson<any>('/api/parse-links', {
      method: 'POST',
      body: JSON.stringify({
        text: `
          🔥 4K科幻电影《沙丘2》
          https://pan.quark.cn/s/demoMovie888 提取码：8866
          📚 2027考研核心讲义
          https://pan.baidu.com/s/1DemoKaoyan88 密码: ky27
          重复一条：https://pan.quark.cn/s/demoMovie888
        `,
      }),
    });
    assert.equal(status, 200);
    assert.equal(data.count, 2);
    assert.equal(data.links[0].driveType, 'quark');
    assert.equal(data.links[0].passcode, '8866');
    assert.equal(data.links[1].driveType, 'baidu');
    assert.equal(data.links[1].passcode, 'ky27');
  });

  await test('四合一全自动转链流水线（真实落库文件树 + 删广告 + 插推广 + 去水印 + 出新链）', async () => {
    const { status, data } = await apiJson<any>('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: `
          1. 沙丘2 4K蓝光电影合集
          https://pan.quark.cn/s/e2eMovieTest1 提取码：8866
          2. 2027考研资料大礼包
          https://pan.baidu.com/s/1E2eKaoyanTest2 密码: ky27
        `,
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/我的推广资源/E2E验收',
        options: {
          cleanAds: true,
          insertPromo: true,
          cleanRename: true,
          createShare: true,
        },
      }),
    });

    assert.equal(status, 200);
    assert.equal(data.status, 'success');
    assert.equal(data.totals.processed, 2);
    assert.equal(data.totals.succeeded, 2);
    assert.ok(data.totals.adsRemoved >= 4, `Expected >= 4 ads removed, got ${data.totals.adsRemoved}`);
    assert.equal(data.totals.promoInserted, 2);
    assert.ok(data.totals.renamed >= 2, `Expected >= 2 renamed files, got ${data.totals.renamed}`);
    assert.equal(data.totals.sharesCreated, 2);
    assert.ok(data.allLinksText.includes('https://pan.quark.cn/s/'));
    assert.ok(data.promoPostText.includes('https://pan.quark.cn/s/'));

    // Verify files in SQLite file tree directly!
    const rootRes = await apiJson<any>('/api/accounts/acc_sandbox_quark/files?parentId=root');
    const promoDir = rootRes.data.files.find((f: any) => f.name === '我的推广资源');
    assert.ok(promoDir, 'Expected /我的推广资源 directory');

    const promoChildren = await apiJson<any>(`/api/accounts/acc_sandbox_quark/files?parentId=${promoDir.id}`);
    const e2eDir = promoChildren.data.files.find((f: any) => f.name === 'E2E验收');
    assert.ok(e2eDir, 'Expected /我的推广资源/E2E验收 directory');

    const e2eFolders = await apiJson<any>(`/api/accounts/acc_sandbox_quark/files?parentId=${e2eDir.id}`);
    assert.equal(e2eFolders.data.files.length, 2, 'Expected 2 newly transferred resource folders');

    const firstFolderFiles = await apiJson<any>(
      `/api/accounts/acc_sandbox_quark/files?parentId=${e2eFolders.data.files[0].id}`
    );
    assert.equal(firstFolderFiles.data.adCount, 0, 'Expected 0 ad suspects remaining after pipeline');
    const names = firstFolderFiles.data.files.map((f: any) => f.name as string);
    assert.ok(names.includes('防失联·免费领更多好资源.txt'), 'Expected promo file inserted');
    assert.ok(
      names.every((n: string) => !n.includes('【关注公众号免费领】') && !n.includes('加微信')),
      `Expected clean filenames, got: ${names.join(', ')}`
    );
  });

  await test('我的网盘：扫广告清理 + 去水印预览改名 + 跨网盘搬运', async () => {
    // Clean ads in seeded /热门4K电影合集
    const cleanRes = await apiJson<any>('/api/accounts/acc_sandbox_quark/clean-ads', {
      method: 'POST',
      body: JSON.stringify({ parentId: 'dir_q_movies', path: '/热门4K电影合集' }),
    });
    assert.equal(cleanRes.status, 200);
    assert.ok(cleanRes.data.removedCount >= 3, `Expected >=3 ads removed, got ${cleanRes.data.removedCount}`);

    // Rename preview & apply
    const prevRes = await apiJson<any>('/api/accounts/acc_sandbox_quark/rename-preview', {
      method: 'POST',
      body: JSON.stringify({ parentId: 'dir_q_movies', path: '/热门4K电影合集' }),
    });
    assert.ok(prevRes.data.changedCount >= 2);
    const toApply = prevRes.data.preview.filter((p: any) => p.changed);
    const applyRes = await apiJson<any>('/api/accounts/acc_sandbox_quark/rename-apply', {
      method: 'POST',
      body: JSON.stringify({ items: toApply }),
    });
    assert.equal(applyRes.data.renamedCount, toApply.length);

    // Cross-drive transfer from Quark sandbox -> Baidu sandbox
    const crossRes = await apiJson<any>('/api/cross-transfer', {
      method: 'POST',
      body: JSON.stringify({
        sourceAccountId: 'acc_sandbox_quark',
        targetAccountId: 'acc_sandbox_baidu',
        targetDirPath: '/我的推广资源/跨盘备份测试',
        fileIds: ['dir_q_movies'],
      }),
    });
    assert.equal(crossRes.status, 200);
    assert.ok(crossRes.data.copiedCount >= 2);
  });

  await test('分享与防失效：一键全量测活 + 失效置顶 + 一键补链复活', async () => {
    const checkRes = await apiJson<any>('/api/shares/check-all', { method: 'POST' });
    assert.equal(checkRes.status, 200);
    assert.ok(checkRes.data.summary.expired >= 1, 'Expected at least 1 expired demo link');
    assert.equal(checkRes.data.shares[0].status, 'expired', 'Expired link should be floated to top');

    const expiredId = checkRes.data.shares[0].id;
    const oldUrl = checkRes.data.shares[0].shareUrl;

    const repairRes = await apiJson<any>(`/api/shares/${expiredId}/repair`, { method: 'POST' });
    assert.equal(repairRes.status, 200);
    assert.equal(repairRes.data.share.status, 'valid');
    assert.notEqual(repairRes.data.share.shareUrl, oldUrl);
  });

  await test('自动追更：新建追更计划 + 立即手动追更一次增量同步', async () => {
    const createRes = await apiJson<any>('/api/sync-tasks', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E测试连载追更',
        sourceUrl: 'https://pan.quark.cn/s/e2eSyncDemo99',
        sourcePasscode: '6688',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/自动追更目录/E2E测试连载',
        frequency: 'hourly',
        onlyNewFiles: true,
        autoCleanAds: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const syncId = createRes.data.task.id;

    const runRes = await apiJson<any>(`/api/sync-tasks/${syncId}/run`, { method: 'POST' });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.data.task.latestEpisode, '第02集');
    assert.equal(runRes.data.addedFiles.length, 1);
    assert.equal(runRes.data.adsCleaned, 1);
  });

  await test('搜资源检索 + 任务中心流水 + 极简设置保存与预览', async () => {
    const searchRes = await apiJson<any>('/api/search?q=AI%E5%B7%A5%E5%85%B7');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.data.items.length >= 2);

    const tasksRes = await apiJson<any>('/api/tasks');
    assert.equal(tasksRes.status, 200);
    assert.ok(tasksRes.data.tasks.length >= 5);

    const saveSetRes = await apiJson<any>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ speedProfile: 'balanced' }),
    });
    assert.equal(saveSetRes.status, 200);
    assert.equal(saveSetRes.data.settings.speedProfile, 'balanced');
  });

  await test('真实公开链接 HTTP 测活适配器（夸克 / 百度 / 阿里公开接口）', async () => {
    const qCheck = await apiJson<any>('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://pan.quark.cn/s/nonexistent000000', driveType: 'quark' }),
    });
    assert.equal(qCheck.status, 200);
    assert.ok(['expired', 'unknown', 'need_code'].includes(qCheck.data.status));
    assert.ok(typeof qCheck.data.message === 'string' && qCheck.data.message.length > 4);

    const bCheck = await apiJson<any>('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://pan.baidu.com/s/1nonexistent000000', driveType: 'baidu' }),
    });
    assert.equal(bCheck.status, 200);
    assert.ok(['expired', 'unknown', 'need_code'].includes(bCheck.data.status));
    assert.ok(typeof bCheck.data.message === 'string' && bCheck.data.message.length > 4);
  });

  await test('夸克网盘真实联网扫码登录接口 (/api/accounts/qr/create & /status)', async () => {
    const createRes = await apiJson<any>('/api/accounts/qr/create', {
      method: 'POST',
      body: JSON.stringify({ provider: 'quark', alias: 'E2E测试夸克号' }),
    });
    assert.equal(createRes.status, 201, `Expected 201 from Quark QR create, got ${createRes.status}`);
    assert.ok(createRes.data.sessionId?.startsWith('qr_'));
    assert.equal(createRes.data.provider, 'quark');
    assert.ok(
      typeof createRes.data.qrText === 'string' &&
        createRes.data.qrText.startsWith('https://su.quark.cn/4_eMHBJ?token='),
      `Unexpected Quark qrText: ${createRes.data.qrText}`
    );
    assert.ok(
      typeof createRes.data.qrDataUrl === 'string' &&
        createRes.data.qrDataUrl.startsWith('data:image/png;base64,') &&
        createRes.data.qrDataUrl.length > 1000,
      'Expected non-empty base64 PNG QR data URL for Quark'
    );
    assert.ok(new Date(createRes.data.expiresAt).getTime() > Date.now());
    assert.ok(createRes.data.tip.includes('夸克'));

    const statusRes = await apiJson<any>(`/api/accounts/qr/status/${createRes.data.sessionId}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.status, 'waiting', `Expected Quark QR waiting status, got ${statusRes.data.status}`);
    assert.ok(statusRes.data.remainingSeconds > 0);
    assert.equal(statusRes.data.cookie, undefined, 'Cookie must never be exposed in QR status response');

    const delRes = await apiJson<any>(`/api/accounts/qr/${createRes.data.sessionId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.ok, true);
  });

  await test('百度网盘真实联网扫码登录接口 (/api/accounts/qr/create & /status)', async () => {
    const createRes = await apiJson<any>('/api/accounts/qr/create', {
      method: 'POST',
      body: JSON.stringify({ provider: 'baidu', alias: 'E2E测试百度号' }),
    });
    assert.equal(createRes.status, 201, `Expected 201 from Baidu QR create, got ${createRes.status}`);
    assert.ok(createRes.data.sessionId?.startsWith('qr_'));
    assert.equal(createRes.data.provider, 'baidu');
    assert.ok(
      typeof createRes.data.qrText === 'string' &&
        createRes.data.qrText.includes('passport.baidu.com'),
      `Unexpected Baidu qrText: ${createRes.data.qrText}`
    );
    assert.ok(
      typeof createRes.data.qrDataUrl === 'string' &&
        createRes.data.qrDataUrl.startsWith('data:image/png;base64,') &&
        createRes.data.qrDataUrl.length > 500,
      'Expected non-empty base64 PNG QR data URL for Baidu'
    );
    assert.ok(new Date(createRes.data.expiresAt).getTime() > Date.now());
    assert.ok(createRes.data.tip.includes('百度'));

    const statusRes = await apiJson<any>(`/api/accounts/qr/status/${createRes.data.sessionId}`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.data.status, 'waiting', `Expected Baidu QR waiting status, got ${statusRes.data.status}`);
    assert.ok(statusRes.data.remainingSeconds > 0);

    const delRes = await apiJson<any>(`/api/accounts/qr/${createRes.data.sessionId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.ok, true);

    // Invalid session ID returns friendly 404
    const notFound = await apiJson<any>('/api/accounts/qr/status/qr_nonexistent_000');
    assert.equal(notFound.status, 404);
    assert.ok(typeof notFound.data.error === 'string' && notFound.data.error.length > 4);
  });

  // ── Part C: Full Multi-Drive Workbench Modules E2E (Sandbox Only) ─────────
  await test('网盘文件管理增强：新建目录/复制移动/文件预览/原生目录/本地上传', async () => {
    const mkdirRes = await apiJson<any>('/api/accounts/acc_sandbox_quark/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parentId: 'root', parentPath: '/', name: 'E2E新建测试夹' }),
    });
    assert.equal(mkdirRes.status, 201);
    assert.equal(mkdirRes.data.folder.name, 'E2E新建测试夹');

    const uplRes = await apiJson<any>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        targetDirPath: '/E2E新建测试夹',
        files: [{ name: '测试说明.txt', sizeBytes: 256, mimeType: 'text/plain', content: 'Hello Panlema' }],
      }),
    });
    assert.equal(uplRes.status, 201);
    assert.equal(uplRes.data.records.length, 1);

    const filesRes = await apiJson<any>(
      `/api/accounts/acc_sandbox_quark/files?parentId=${mkdirRes.data.folder.id}`
    );
    const uploadedFile = filesRes.data.files.find((f: any) => f.name === '测试说明.txt');
    assert.ok(uploadedFile, 'Uploaded file should appear in sandbox folder');

    const infoRes = await apiJson<any>(
      `/api/accounts/acc_sandbox_quark/files/${uploadedFile.id}/info`
    );
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.data.previewType, 'text');
    assert.ok(infoRes.data.previewText.includes('Hello Panlema'));

    const origRes = await apiJson<any>('/api/original-dirs', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        label: 'E2E收藏目录',
        dirPath: '/E2E新建测试夹',
        dirId: mkdirRes.data.folder.id,
      }),
    });
    assert.equal(origRes.status, 201);
  });

  await test('批量转存路径模板 + 文本原位转链 + 跨网盘搬运任务队列', async () => {
    const textConv = await apiJson<any>('/api/text-convert', {
      method: 'POST',
      body: JSON.stringify({
        rawText: '🔥 好片推荐：\n沙丘2 4K https://pan.quark.cn/s/demo88movie1 提取码：8866\n快来存！',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/我的推广资源/文本转链E2E',
        cleanAds: true,
        insertPromo: true,
        cleanRename: true,
      }),
    });
    assert.equal(textConv.status, 200);
    assert.ok(textConv.data.convertedText.includes('🔥 好片推荐：'));
    assert.ok(!textConv.data.convertedText.includes('demo88movie1'));
    assert.ok(textConv.data.convertedText.includes('https://pan.quark.cn/s/'));

    const trRecs = await apiJson<any>('/api/transfer-records');
    assert.equal(trRecs.status, 200);
    assert.ok(trRecs.data.records.length >= 2);

    const crossJob = await apiJson<any>('/api/cross-transfer-jobs', {
      method: 'POST',
      body: JSON.stringify({
        sourceAccountId: 'acc_sandbox_quark',
        targetAccountId: 'acc_sandbox_baidu',
        targetDirPath: '/我的推广资源/E2E分片跨盘',
        fileIds: ['dir_q_ai'],
        concurrency: 4,
      }),
    });
    assert.equal(crossJob.status, 201);
    assert.equal(crossJob.data.job.concurrency, 4);
    const pauseRes = await apiJson<any>(`/api/cross-transfer-jobs/${crossJob.data.job.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action: 'pause' }),
    });
    assert.equal(pauseRes.data.job.status, 'paused');
  });

  await test('独立三大工作台：广告清理扫描/执行 + 多目录广告植入 + 5规则批量重命名', async () => {
    const scanRes = await apiJson<any>('/api/tools/ad-remove/scan', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        parentId: 'dir_q_kaoyan',
        path: '/2027考研资料大礼包',
        recursive: true,
      }),
    });
    assert.equal(scanRes.status, 200);
    assert.ok(scanRes.data.adFiles.length >= 2);

    const execClean = await apiJson<any>('/api/tools/ad-remove/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        fileIds: scanRes.data.adFiles.map((f: any) => f.id),
        path: '/2027考研资料大礼包',
      }),
    });
    assert.equal(execClean.status, 200);
    assert.equal(execClean.data.removedCount, scanRes.data.adFiles.length);

    const addRes = await apiJson<any>('/api/tools/ad-add/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        targetFolderIds: ['dir_q_kaoyan', 'dir_q_ai'],
        fileName: 'E2E推广卡片.txt',
        content: '欢迎收藏我们的更新页',
        recursive: false,
      }),
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.data.insertedCount, 2);

    const renPrev = await apiJson<any>('/api/tools/batch-rename/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        parentId: 'dir_q_sync_santi',
        path: '/自动追更目录/三体新编4K连载',
        recursive: false,
        applyCleanRules: true,
        findText: '',
        replaceText: '',
        regexPattern: '',
        regexReplacement: '',
        prefix: '[4K]',
        suffix: '',
        normalizeEpisode: true,
        episodeSeason: 1,
      }),
    });
    assert.equal(renPrev.status, 200);
    assert.ok(renPrev.data.changedCount >= 2);
    assert.ok(renPrev.data.preview.some((p: any) => p.newName.includes('S01E01') && p.newName.startsWith('[4K]')));
  });

  await test('批量创建分享 + 分享目录浏览 + CSV导出 + 分享数据监控巡检', async () => {
    const batchSh = await apiJson<any>('/api/shares/batch-create', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        items: [
          { fileId: 'dir_q_kaoyan', title: '2027考研资料E2E', path: '/2027考研资料大礼包' },
          { fileId: 'dir_q_ai', title: 'AI工具箱E2E', path: '/AI效率工具箱' },
        ],
        expireDays: 7,
        passcodeMode: 'custom',
        customPasscode: '9988',
      }),
    });
    assert.equal(batchSh.status, 201);
    assert.equal(batchSh.data.shares.length, 2);
    assert.equal(batchSh.data.shares[0].passcode, '9988');

    const browseRes = await apiJson<any>(`/api/shares/${batchSh.data.shares[0].id}/browse`);
    assert.equal(browseRes.status, 200);
    assert.ok(browseRes.data.files.length >= 1);

    const csvRes = await apiJson<any>('/api/shares/export?format=csv');
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.data.content.includes('标题,网盘,分享链接'));

    const monCreate = await apiJson<any>('/api/monitors', {
      method: 'POST',
      body: JSON.stringify({
        shareId: batchSh.data.shares[0].id,
        checkIntervalMinutes: 30,
      }),
    });
    assert.equal(monCreate.status, 201);
    const monCheck = await apiJson<any>(`/api/monitors/${monCreate.data.monitor.id}/check`, { method: 'POST' });
    assert.equal(monCheck.status, 200);
    assert.ok(monCheck.data.monitor.history.length >= 2);
  });

  await test('智能追更 + 资源库与批量影视刮削 + 订阅与口令导入', async () => {
    const sfCreate = await apiJson<any>('/api/smart-follows', {
      method: 'POST',
      body: JSON.stringify({
        title: '庆余年3测试追更',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/智能追更/庆余年3',
        resolution: '4K',
        checkTime: '21:00',
        totalEpisodes: 36,
        autoShare: true,
      }),
    });
    assert.equal(sfCreate.status, 201);
    const sfCheck = await apiJson<any>(`/api/smart-follows/${sfCreate.data.item.id}/check`, { method: 'POST' });
    assert.equal(sfCheck.status, 200);
    assert.equal(sfCheck.data.item.currentEpisode, 2);

    const scrapeRes = await apiJson<any>('/api/scrape/batch', {
      method: 'POST',
      body: JSON.stringify({ titles: ['沙丘2 4K', '星际穿越 IMAX'], targetLibraryId: 'lib_movies' }),
    });
    assert.equal(scrapeRes.status, 200);
    assert.equal(scrapeRes.data.results.length, 2);

    const pwdImp = await apiJson<any>('/api/subscriptions/import-password', {
      method: 'POST',
      body: JSON.stringify({ codeText: 'SUB-AIKIT-2026' }),
    });
    assert.equal(pwdImp.status, 200);
    assert.equal(pwdImp.data.subscription.isSubscribed, true);
  });

  await test('AI 智能整理 + 日志/通知 + 开放 API Key 鉴权实测 + 11 项设置保存', async () => {
    const orgScan = await apiJson<any>('/api/smart-organize/scan', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        parentId: 'dir_q_ai',
        path: '/AI效率工具箱',
      }),
    });
    assert.equal(orgScan.status, 200);
    assert.ok(orgScan.data.plan.length >= 1);

    const orgApply = await apiJson<any>('/api/smart-organize/apply', {
      method: 'POST',
      body: JSON.stringify({ accountId: 'acc_sandbox_quark', items: orgScan.data.plan }),
    });
    assert.equal(orgApply.status, 200);
    assert.ok(orgApply.data.organizedCount >= 1);

    const logsRes = await apiJson<any>('/api/logs');
    assert.equal(logsRes.status, 200);
    assert.ok(logsRes.data.logs.length >= 3);

    const notifRes = await apiJson<any>('/api/notifications');
    assert.equal(notifRes.status, 200);
    assert.ok(notifRes.data.notifications.length >= 1);

    const keyCreate = await apiJson<any>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name: 'E2E自动化脚本Key' }),
    });
    assert.equal(keyCreate.status, 201);
    const openStatus = await apiJson<any>('/api/open/v1/status', {
      headers: { 'X-API-Key': keyCreate.data.key.apiKey },
    });
    assert.equal(openStatus.status, 200);
    assert.equal(openStatus.data.ok, true);

    const setRes = await apiJson<any>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        delayMinMs: 900,
        delayMaxMs: 2200,
        customShareDomain: 'https://go.panlema.local',
        aiModel: 'deepseek-chat',
      }),
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.data.settings.delayMinMs, 900);
    assert.equal(setRes.data.settings.customShareDomain, 'https://go.panlema.local');
  });

  // ── Part D: Multi-Platform Distribution Engine & v1.1 Upgrades E2E ────────
  await test('v1.1 需求1：图片广告上传（PNG落盘与预览）+ 沙盒图片/图文双插 + 文件在线图片预览 + 流水线携带图片', async () => {
    // Minimal valid 1x1 PNG binary
    const samplePngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const pngBuf = Buffer.from(samplePngBase64, 'base64');

    const upRes = await apiJson<any>('/api/promo/upload-image', {
      method: 'POST',
      body: JSON.stringify({
        fileName: '扫码进资源群.png',
        base64: `data:image/png;base64,${samplePngBase64}`,
        mimeType: 'image/png',
        saveAsTemplate: true,
        setAsDefault: true,
      }),
    });
    assert.equal(upRes.status, 201);
    assert.ok(upRes.data.assetId);
    assert.equal(upRes.data.sizeBytes, pngBuf.length);
    assert.ok(upRes.data.url.startsWith('/api/promo/assets/'));

    // Fetch preview asset via GET /api/promo/assets/:filename
    const assetFetch = await fetch(`${BASE_URL}${upRes.data.url}`);
    assert.equal(assetFetch.status, 200);
    assert.ok((assetFetch.headers.get('content-type') || '').includes('image/png'));
    const fetchedBuf = Buffer.from(await assetFetch.arrayBuffer());
    assert.equal(fetchedBuf.length, pngBuf.length);

    // Insert both text & image into sandbox folder via /api/tools/ad-add/execute
    const adAddRes = await apiJson<any>('/api/tools/ad-add/execute', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc_sandbox_quark',
        targetFolderIds: ['dir_q_promo_202612'],
        mode: 'both',
        fileName: '防失联文本说明.txt',
        content: '图文双插测试文本',
        imageAssets: [{ assetId: upRes.data.assetId, fileName: '扫码进资源群.png', mimeType: 'image/png' }],
        recursive: false,
      }),
    });
    assert.equal(adAddRes.status, 200);
    assert.equal(adAddRes.data.insertedCount, 2);
    const insertedImg = (adAddRes.data.insertedFiles || []).find((f: any) => f.name === '扫码进资源群.png');
    assert.ok(insertedImg, 'Expected inserted image file in sandbox');

    // Verify sandbox file manager online preview returns real previewImageUrl
    const infoRes = await apiJson<any>(
      `/api/accounts/acc_sandbox_quark/files/${encodeURIComponent(insertedImg.id)}/info`
    );
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.data.previewType, 'image');
    assert.equal(infoRes.data.previewImageUrl, upRes.data.url);

    // Verify 4-in-1 pipeline inserts image when promoMode='both'
    const pipeImgRes = await apiJson<any>('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: '图文广告流水线测试 https://pan.quark.cn/s/e2ePromoImg1 提取码：6688',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/我的推广资源/图文植入流水线',
        options: { cleanAds: true, insertPromo: true, promoMode: 'both', cleanRename: true, createShare: true },
      }),
    });
    assert.equal(pipeImgRes.status, 200);
    assert.ok(String(pipeImgRes.data.items[0]?.promoInsertedName || '').includes('扫码进资源群.png'));
  });

  await test('v1.1 需求2：全网盘搜默认真实双源（考试日历 + KK小站）场景分流与零500优雅降级', async () => {
    const setRes = await apiJson<any>('/api/settings');
    assert.equal(setRes.status, 200);
    const sources: any[] = setRes.data.settings.pansouSources || [];
    assert.ok(
      sources.some((s) => s.url === 'https://www.examcalenders.com/calendar'),
      'Default PanSou sources must include examcalenders.com'
    );
    assert.ok(
      sources.some((s) => s.url === 'https://www.pioz.cn/'),
      'Default PanSou sources must include pioz.cn'
    );

    // Exam scene routing
    const examSearch = await apiJson<any>(`/api/search?category=${encodeURIComponent('考试资料')}`);
    assert.equal(examSearch.status, 200);
    assert.equal(examSearch.data.activeScene, 'exam');
    assert.equal(examSearch.data.recommendedSource.url, 'https://www.examcalenders.com/calendar');

    // General scene routing (must gracefully handle live fetch or fallback with HTTP 200)
    const genSearch = await apiJson<any>(`/api/search?q=${encodeURIComponent('4K电影')}&scene=general`);
    assert.equal(genSearch.status, 200);
    assert.equal(genSearch.data.activeScene, 'general');
    assert.equal(genSearch.data.recommendedSource.url, 'https://www.pioz.cn/');
    assert.ok(genSearch.data.items.length >= 1);
  });

  await test('Push 模块1 & 模块7：分发仪表盘 (7/14天) + 平台账号安全脱敏 + 0 遗留平台校验', async () => {
    const dash7 = await apiJson<any>('/api/push/dashboard?days=7');
    assert.equal(dash7.status, 200);
    assert.equal(dash7.data.trend.length, 7);
    assert.equal(dash7.data.platformStats.length, 5);
    assert.ok(dash7.data.totalPosts >= 8);

    const dash14 = await apiJson<any>('/api/push/dashboard?days=14');
    assert.equal(dash14.status, 200);
    assert.equal(dash14.data.trend.length, 14);

    // Add real-format credentials and assert plaintext secrets NEVER leak back
    const accAdd = await apiJson<any>('/api/push/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E测试公众号',
        platform: 'mp',
        mode: 'sandbox',
        targetChannel: '官方草稿箱',
        siteUrl: 'https://api.weixin.qq.com',
        credentials: { appId: 'wx_e2e_123', appSecret: 'SUPER_SECRET_APPSECRET_XYZ987654' },
      }),
    });
    assert.equal(accAdd.status, 201);
    assert.equal(accAdd.data.account.hasCredentials, true);
    assert.ok(!JSON.stringify(accAdd.data.account).includes('SUPER_SECRET_APPSECRET_XYZ987654'));

    const accList = await apiJson<any>('/api/push/accounts');
    assert.equal(accList.status, 200);
    assert.ok(!JSON.stringify(accList.data).includes('SUPER_SECRET_APPSECRET_XYZ987654'));
    assert.ok(accList.data.summary.total >= 5);

    const verRes = await apiJson<any>(`/api/push/accounts/${accAdd.data.account.id}/verify`, { method: 'POST' });
    assert.equal(verRes.status, 200);
    assert.equal(verRes.data.ok, true);
  });

  await test('Push 模块2 & 模块4 & 电脑插件快捷记录闭环：一键转链 → 送去发帖 → 暂停/恢复 → check-post → 记录重发', async () => {
    // 1. Transfer pipeline generates a brand-new clean share link
    const pipeRes = await apiJson<any>('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: '《沙丘2》4K蓝光原盘 https://pan.quark.cn/s/e2eClosedLoop1 提取码：8866',
        targetAccountId: 'acc_sandbox_quark',
        targetDirPath: '/我的推广资源/Push闭环测试',
        options: { cleanAds: true, insertPromo: true, cleanRename: true, createShare: true },
      }),
    });
    assert.equal(pipeRes.status, 200);
    const newItem = pipeRes.data.items[0];
    assert.ok(newItem.newShareUrl);

    // Quick log from desktop browser plugin flow
    const qLog = await apiJson<any>('/api/push/posts/quick-log', {
      method: 'POST',
      body: JSON.stringify({
        title: newItem.title,
        content: `🔥 纯净分享：${newItem.newShareUrl}`,
        shareUrl: newItem.newShareUrl,
        passcode: newItem.newPasscode,
        platform: 'mp',
        platformName: '微信公众号',
        editorUrl: 'https://mp.weixin.qq.com/',
      }),
    });
    assert.equal(qLog.status, 201);
    assert.equal(qLog.data.record.status, 'success');

    // 2. Publish that newly created share to 3 platforms with step-pause control
    const pubRes = await apiJson<any>('/api/push/posts/publish', {
      method: 'POST',
      body: JSON.stringify({
        title: newItem.title,
        content: `🔥 刚转存去广告完成：${newItem.title}\n🔗 ${newItem.newShareUrl} 提取码：${newItem.newPasscode}`,
        shareUrl: newItem.newShareUrl,
        passcode: newItem.newPasscode,
        driveType: newItem.sourceDrive,
        mode: 'dry_run',
        sourceType: 'transfer',
        startPaused: true,
        targets: [
          { accountId: 'pacc_pindao_1', targetBoard: 'channel_4k_8821' },
          { accountId: 'pacc_mp_1', targetBoard: '官方草稿箱' },
          { accountId: 'pacc_weibo_1', targetBoard: '#夸克网盘资源分享#' },
        ],
      }),
    });
    assert.equal(pubRes.status, 201);
    assert.equal(pubRes.data.job.status, 'paused');
    assert.equal(pubRes.data.job.completedTargets, 1);

    // 3. Resume job to finish remaining targets
    const resRes = await apiJson<any>(`/api/push/posts/jobs/${pubRes.data.job.id}/resume`, { method: 'POST' });
    assert.equal(resRes.status, 200);
    assert.equal(resRes.data.job.status, 'completed');
    assert.equal(resRes.data.job.successCount, 3);

    // 4. check-post on the job
    const chkRes = await apiJson<any>('/api/push/posts/check-post', {
      method: 'POST',
      body: JSON.stringify({ jobId: pubRes.data.job.id }),
    });
    assert.equal(chkRes.status, 200);
    assert.equal(chkRes.data.aliveCount, 3);

    // 5. Filter records + republish one
    const recRes = await apiJson<any>('/api/push/records?platform=mp&status=success');
    assert.equal(recRes.status, 200);
    assert.ok(recRes.data.records.length >= 1);
    const repRes = await apiJson<any>(`/api/push/records/${recRes.data.records[0].id}/republish`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'dry_run' }),
    });
    assert.equal(repRes.status, 201);
    assert.equal(repRes.data.record.status, 'success');
  });

  await test('Push 模块3：自动发帖任务 + 轮次排发 + 任务资源池（加/取消/重发）+ 账号快捷预设', async () => {
    const preRes = await apiJson<any>('/api/push/account-presets', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E快捷预设组',
        accountIds: ['pacc_pindao_1', 'pacc_mp_1'],
      }),
    });
    assert.equal(preRes.status, 201);

    const taskCreate = await apiJson<any>('/api/push/tasks', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E按分类轮次自动任务',
        category: '4K电影',
        roundMode: 'round_robin',
        accountIds: preRes.data.preset.accountIds,
        mode: 'dry_run',
        autoPopulateCategory: true,
      }),
    });
    assert.equal(taskCreate.status, 201);
    const tid = taskCreate.data.task.id;

    // Add an extra item to pool
    const addPool = await apiJson<any>(`/api/push/tasks/${tid}/pool`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'E2E额外入池电影',
        shareUrl: 'https://pan.quark.cn/s/e2ePoolItem1',
        passcode: '6677',
      }),
    });
    assert.equal(addPool.status, 201);
    assert.ok(addPool.data.items.length >= 2);

    // Run 1 category round
    const runRound = await apiJson<any>(`/api/push/tasks/${tid}/run-round`, { method: 'POST' });
    assert.equal(runRound.status, 200);
    assert.equal(runRound.data.task.currentRound, 2);
    assert.equal(runRound.data.successCount, 2);

    // Cancel & republish a pool item
    const secondItem = addPool.data.items[0];
    const cancelItem = await apiJson<any>(`/api/push/tasks/${tid}/pool/${secondItem.id}/cancel`, { method: 'POST' });
    assert.equal(cancelItem.status, 200);
    assert.equal(cancelItem.data.item.status, 'cancelled');

    const repubItem = await apiJson<any>(`/api/push/tasks/${tid}/pool/${secondItem.id}/republish`, { method: 'POST' });
    assert.equal(repubItem.status, 200);
    assert.equal(repubItem.data.item.status, 'posted');
  });

  await test('Push 模块5 & 模块6：分发资源本地同步/分类/拆分/切封面 + 已验证素材库与合集归并', async () => {
    const syncLocal = await apiJson<any>('/api/push/resources/sync-local', { method: 'POST' });
    assert.equal(syncLocal.status, 200);
    assert.ok(syncLocal.data.total >= 4);

    const catAdd = await apiJson<any>('/api/push/categories', {
      method: 'POST',
      body: JSON.stringify({ name: 'E2E纪录片专栏', color: '#0EA5E9' }),
    });
    assert.equal(catAdd.status, 201);

    const firstRes = syncLocal.data.resources[0];
    const headSwitch = await apiJson<any>(`/api/push/resources/${firstRes.id}/switch-head`, { method: 'POST' });
    assert.equal(headSwitch.status, 200);
    assert.notEqual(headSwitch.data.resource.coverIndex, firstRes.coverIndex);

    const splitRes = await apiJson<any>(`/api/push/resources/${firstRes.id}/split`, {
      method: 'POST',
      body: JSON.stringify({ count: 3 }),
    });
    assert.equal(splitRes.status, 201);
    assert.equal(splitRes.data.created.length, 3);

    // Materials & Merge Groups
    const matSync = await apiJson<any>('/api/push/materials/sync-verified', { method: 'POST' });
    assert.equal(matSync.status, 200);
    assert.ok(matSync.data.materials.length >= 3);

    const mgCreate = await apiJson<any>('/api/push/merge-groups', {
      method: 'POST',
      body: JSON.stringify({
        materialIds: matSync.data.materials.slice(0, 2).map((m: any) => m.id),
        category: 'E2E精选合集',
      }),
    });
    assert.equal(mgCreate.status, 201);
    assert.equal(mgCreate.data.group.materialCount, 2);

    const mgPush = await apiJson<any>(`/api/push/merge-groups/${mgCreate.data.group.id}/push-queue`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(mgPush.status, 200);
    assert.equal(mgPush.data.group.pushedCount, 1);
  });

  await test('v1.1 需求4：极简 QQ 群备忘录群名 + 一键打卡记录 + 进阶机器人推送', async () => {
    // Zero-config memo group creation (only groupName!)
    const memoAdd = await apiJson<any>('/api/push/qq-groups/manual', {
      method: 'POST',
      body: JSON.stringify({ groupName: '2026考研资料1群' }),
    });
    assert.equal(memoAdd.status, 201);
    assert.equal(memoAdd.data.group.groupName, '2026考研资料1群');

    // Manual "✓ 已发" check-in log
    const checkinRes = await apiJson<any>('/api/push/qq-groups/checkin-send', {
      method: 'POST',
      body: JSON.stringify({
        groupId: memoAdd.data.group.groupId,
        groupName: memoAdd.data.group.groupName,
        title: '2027 考研核心资料大礼包',
        messagePreview: '📢 群友福利上新啦！',
      }),
    });
    assert.equal(checkinRes.status, 201);
    assert.ok(checkinRes.data.todayCount >= 1);

    // Delete memo group cleanly
    const delMemo = await apiJson<any>(`/api/push/qq-groups/${memoAdd.data.group.id}`, { method: 'DELETE' });
    assert.equal(delMemo.status, 200);

    // Collapsed advanced bot APIs remain intact
    const syncQq = await apiJson<any>('/api/push/qq-groups/sync', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(syncQq.status, 200);
    assert.ok(syncQq.data.syncedCount >= 4);

    const qqTask = await apiJson<any>('/api/push/qq-group-tasks', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E影视群定时轮发',
        groupId: '88661001',
        scheduleTimes: ['09:00', '20:00'],
        sendMode: 'round_robin',
        mode: 'dry_run',
      }),
    });
    assert.equal(qqTask.status, 201);

    const qqPool = await apiJson<any>(`/api/push/qq-group-tasks/${qqTask.data.task.id}/pool`, {
      method: 'POST',
      body: JSON.stringify({ resourceIds: ['pres_1', 'pres_2'] }),
    });
    assert.equal(qqPool.status, 201);

    const sendOne = await apiJson<any>(`/api/push/qq-group-tasks/${qqTask.data.task.id}/send-one`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'dry_run' }),
    });
    assert.equal(sendOne.status, 200);
    assert.equal(sendOne.data.ok, true);
    assert.equal(sendOne.data.task.sentCount, 1);

    // Bulk send + resource traceability
    const bulkRes = await apiJson<any>('/api/push/bulk-sends', {
      method: 'POST',
      body: JSON.stringify({
        name: 'E2E多群批量群发验收',
        mode: 'dry_run',
        intervalSeconds: 10,
        resourceIds: ['pres_1', 'pres_2'],
        targetGroups: [
          { type: 'qq_group', id: '88661001', name: '4K 蓝光影视发烧友①群' },
          { type: 'qq_group', id: '88661002', name: 'AI 提效与工具交流②群' },
        ],
      }),
    });
    assert.equal(bulkRes.status, 201);
    assert.equal(bulkRes.data.campaign.totalCount, 4);
    assert.equal(bulkRes.data.campaign.successCount, 4);

    const traceRes = await apiJson<any>('/api/push/bulk-sends/by-resource/pres_1');
    assert.equal(traceRes.status, 200);
    assert.ok(traceRes.data.total >= 2);

    // Push settings + snippets + runtime probe
    const pSet = await apiJson<any>('/api/push/settings', {
      method: 'PUT',
      body: JSON.stringify({ postIntervalMinSec: 6, postIntervalMaxSec: 15, qqGroupSendIntervalSec: 12 }),
    });
    assert.equal(pSet.status, 200);
    assert.equal(pSet.data.settings.postIntervalMinSec, 6);

    const snipRes = await apiJson<any>('/api/push/snippets', {
      method: 'POST',
      body: JSON.stringify({ name: 'E2E测试片段', content: '🔥 {title} -> {url} ({passcode})' }),
    });
    assert.equal(snipRes.status, 201);

    const probe = await apiJson<any>('/api/push/settings/probe-runtime', {
      method: 'POST',
      body: JSON.stringify({ cdpUrl: 'http://127.0.0.1:9333', oneBotUrl: 'http://127.0.0.1:3000' }),
    });
    assert.equal(probe.status, 200);
    assert.ok(typeof probe.data.cdp.message === 'string' && typeof probe.data.oneBot.message === 'string');
  });

  // ── Part C: Dual-End Distribution (Mobile PWA + Chrome/Edge MV3 Extension) ─
  await test('PWA 静态资源：manifest.webmanifest、sw.js 与 PNG 图标完整性校验', async () => {
    const manifestRes = await fetch(`${BASE_URL}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = (await manifestRes.json()) as any;
    assert.equal(manifest.name, '盘了嘛工作台');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.theme_color, '#1769f5');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);

    const swRes = await fetch(`${BASE_URL}/sw.js`);
    assert.equal(swRes.status, 200);
    const swCode = await swRes.text();
    assert.ok(swCode.includes('/api/'), 'sw.js must bypass /api/ requests');

    for (const iconPath of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png']) {
      const iconRes = await fetch(`${BASE_URL}${iconPath}`);
      assert.equal(iconRes.status, 200, `${iconPath} should return 200`);
      const buf = Buffer.from(await iconRes.arrayBuffer());
      assert.ok(buf.length > 500, `${iconPath} should not be empty`);
      // PNG magic bytes: 89 50 4E 47
      assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${iconPath} must be valid PNG`);
    }
  });

  await test('浏览器插件分发接口：/api/downloads/extension-info、/api/push/content-platforms 与 22 平台 zip 离线包全量校验', async () => {
    const EXPECTED_22_IDS = [
      'wechat',
      'zhihu',
      'toutiao',
      'baijiahao',
      'sohu',
      'netease',
      'penguin',
      'xiaohongshu',
      'weibo',
      'bilibili',
      'tieba',
      'dayu',
      'jianshu',
      'douban',
      'xueqiu',
      'yidian',
      'csdn',
      'juejin',
      'cnblogs',
      'oschina',
      'segmentfault',
      'cto51',
    ];

    // 1. Single Source of Truth integrity
    assert.equal(CONTENT_PLATFORMS.length, 22, 'Single source of truth must have 22 platforms');
    assert.equal(CONTENT_PLATFORM_GROUPS.length, 4, 'Single source of truth must have 4 groups');
    const ssoIds = CONTENT_PLATFORMS.map((p) => p.id);
    for (const id of EXPECTED_22_IDS) {
      assert.ok(ssoIds.includes(id), `shared/syncPlatforms.ts missing platform: ${id}`);
    }

    // 2. Backend /api/push/content-platforms endpoint
    const cpRes = await apiJson<any>('/api/push/content-platforms');
    assert.equal(cpRes.status, 200);
    assert.equal(cpRes.data.total, 22);
    assert.equal(cpRes.data.groups.length, 4);
    assert.equal(cpRes.data.platforms.length, 22);
    for (const id of EXPECTED_22_IDS) {
      assert.ok(
        cpRes.data.platforms.some((p: any) => p.id === id && p.editorUrl?.startsWith('https://')),
        `/api/push/content-platforms missing valid platform: ${id}`
      );
    }

    // 3. Backend /api/downloads/extension-info
    const infoRes = await apiJson<any>('/api/downloads/extension-info');
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.data.available, true);
    assert.equal(infoRes.data.manifestVersion, 3);
    assert.equal(infoRes.data.version, '1.2.0');
    assert.equal(infoRes.data.fileName, 'panlema-assistant-extension.zip');
    assert.ok(infoRes.data.name.includes('盘了嘛助手'));
    assert.ok(infoRes.data.sizeBytes > 1000);
    assert.ok(Array.isArray(infoRes.data.supportedPlatforms) && infoRes.data.supportedPlatforms.length === 22);
    for (const id of EXPECTED_22_IDS) {
      assert.ok(
        infoRes.data.supportedPlatforms.some((p: any) => p.id === id),
        `/api/downloads/extension-info missing platform: ${id}`
      );
    }

    // 4. Download & unzip artifacts/panlema-assistant-extension.zip
    const zipRes = await fetch(`${BASE_URL}/api/downloads/extension`);
    assert.equal(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.ok(zipBuf.length === infoRes.data.sizeBytes);
    // ZIP magic bytes: PK\x03\x04
    assert.deepEqual([...zipBuf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);

    const tmpZip = path.join(TMP_DIR, 'downloaded-ext.zip');
    const tmpUnzipDir = path.join(TMP_DIR, 'unzipped-ext');
    fs.writeFileSync(tmpZip, zipBuf);
    execFileSync('unzip', ['-q', tmpZip, '-d', tmpUnzipDir]);

    const extManifest = JSON.parse(fs.readFileSync(path.join(tmpUnzipDir, 'manifest.json'), 'utf-8'));
    assert.equal(extManifest.manifest_version, 3);
    assert.equal(extManifest.version, '1.2.0');
    assert.ok(fs.existsSync(path.join(tmpUnzipDir, 'platforms-data.js')));
    assert.ok(fs.existsSync(path.join(tmpUnzipDir, 'background.js')));
    assert.ok(fs.existsSync(path.join(tmpUnzipDir, 'sidepanel.html')));
    assert.ok(fs.existsSync(path.join(tmpUnzipDir, 'content-scripts', 'platform-sync.js')));

    // Verify all 22 platforms' match patterns are declared in manifest host_permissions & content_scripts.matches
    const hostPerms = new Set<string>(extManifest.host_permissions || []);
    const csMatches = new Set<string>(
      (extManifest.content_scripts || []).flatMap((cs: any) => cs.matches || [])
    );
    for (const pattern of getAllPlatformMatchPatterns()) {
      assert.ok(hostPerms.has(pattern), `zip manifest host_permissions missing: ${pattern}`);
      assert.ok(csMatches.has(pattern), `zip manifest content_scripts.matches missing: ${pattern}`);
    }

    // Verify platforms-data.js inside zip contains all 22 platform IDs & 0 forbidden strings
    const platformsDataText = fs.readFileSync(path.join(tmpUnzipDir, 'platforms-data.js'), 'utf-8');
    for (const id of EXPECTED_22_IDS) {
      assert.ok(platformsDataText.includes(`"id": "${id}"`), `zip platforms-data.js missing: ${id}`);
    }

    const textFilesToAudit = [
      'manifest.json',
      'platforms-data.js',
      'background.js',
      'sidepanel.html',
      'sidepanel.js',
      'content-scripts/platform-sync.js',
    ];
    for (const rel of textFilesToAudit) {
      const txt = fs.readFileSync(path.join(tmpUnzipDir, rel), 'utf-8');
      for (const forbidden of ['acc_f9de8e20891b', 'PanBot', '盘了么', '修罗', 'Xiuno']) {
        assert.equal(txt.includes(forbidden), false, `Extension file ${rel} must NOT contain ${forbidden}`);
      }
    }
  });

  await test('浏览器登录态同步接口：/api/accounts/browser-sync 校验、幂等 upsert 与严格脱敏', async () => {
    // 1. Unsupported provider rejected
    const badProvider = await apiJson<any>('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify({ provider: 'xunlei', cookie: 'token=abc1234567890' }),
    });
    assert.equal(badProvider.status, 400);

    // 2. Empty cookie rejected
    const emptyCookie = await apiJson<any>('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify({ provider: 'quark', cookie: '' }),
    });
    assert.equal(emptyCookie.status, 400);

    // 3. First sync creates record & NEVER leaks raw cookie in response
    const secretToken = 'SUPER_SECRET_COOKIE_TOKEN_99887766';
    const firstSync = await apiJson<any>('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'baidu',
        cookie: `BDUSS=${secretToken}; STOKEN=dummy_stoken_12345`,
        alias: '浏览器同步测试百度号',
      }),
    });
    assert.equal(firstSync.status, 200);
    assert.equal(firstSync.data.provider, 'baidu');
    assert.equal(firstSync.data.action, 'created');
    assert.ok(firstSync.data.account?.id);
    assert.equal(firstSync.data.account?.hasCookie, true);
    assert.equal(JSON.stringify(firstSync.data).includes(secretToken), false, 'Response must NEVER contain raw cookie');

    // 4. Second sync with same provider/alias idempotently updates the SAME row (no duplicates)
    const secondSync = await apiJson<any>('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'baidu',
        cookie: `BDUSS=${secretToken}_UPDATED; STOKEN=dummy_stoken_67890`,
        alias: '浏览器同步测试百度号',
      }),
    });
    assert.equal(secondSync.status, 200);
    assert.equal(secondSync.data.action, 'updated');
    assert.equal(secondSync.data.account?.id, firstSync.data.account?.id);
    assert.equal(JSON.stringify(secondSync.data).includes(secretToken), false, 'Updated response must NEVER leak raw cookie');

    // Also verify GET /api/accounts never exposes raw cookie
    const allAcc = await apiJson<any>('/api/accounts');
    assert.equal(JSON.stringify(allAcc.data).includes(secretToken), false);
  });

  await test('手机 2 步极速发与极简分发闭环（无遗留论坛通道）', async () => {
    const accs = await apiJson<any>('/api/push/accounts');
    const targets = accs.data.accounts
      .filter((a: any) => ['mp', 'pindao', 'qq_group'].includes(a.platform) && a.status === 'online')
      .slice(0, 3)
      .map((a: any) => ({ accountId: a.id }));
    assert.ok(targets.length >= 2, 'Expected at least 2 online push accounts');

    const pub = await apiJson<any>('/api/push/posts/publish', {
      method: 'POST',
      body: JSON.stringify({
        title: '手机极速发验收资源',
        content: '🔥 纯净无广告资源直达：https://pan.quark.cn/s/mobileexpress99 提取码：8866',
        shareUrl: 'https://pan.quark.cn/s/mobileexpress99',
        passcode: '8866',
        driveType: 'quark',
        mode: 'dry_run',
        targets,
        sourceType: 'manual',
      }),
    });
    assert.equal(pub.status, 201);
    assert.equal(pub.data.job.successCount, targets.length);
  });

  await test('取消本地 VIP 激活 (/api/license/deactivate) 后立即恢复免费版门禁', async () => {
    const deact = await apiJson<any>('/api/license/deactivate', {
      method: 'POST',
    });
    assert.equal(deact.status, 200);
    assert.equal(deact.data.ok, true);
    assert.equal(deact.data.tier, 'free');
    assert.equal(deact.data.isVip, false);

    const st = await apiJson<any>('/api/license/status');
    assert.equal(st.data.tier, 'free');
    assert.equal(st.data.isVip, false);

    const reBlocked = await apiJson<any>('/api/text-convert', {
      method: 'POST',
      body: JSON.stringify({ rawText: 'https://pan.quark.cn/s/demo888', targetAccountId: 'acc_sandbox_quark' }),
    });
    assert.equal(reBlocked.status, 403);
    assert.equal(reBlocked.data.code, 'VIP_REQUIRED');
  });

  // ── Part D: Android Standalone Local Engine Unit Tests (Mocked PanlemaNative) ──
  await test('安卓本地引擎：透明路由 + VIP 激活码 SHA-256 硬锁与解锁全流程', async () => {
    setForceAndroidNative(true);
    resetMobileStore();

    const health = await handleMobileApiRequest('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.runtime, 'android-local');
    assert.equal(health.data.app, '盘了嘛工作台');

    const stFree = await handleMobileApiRequest('/api/license/status');
    assert.equal(stFree.data.tier, 'free');
    assert.equal(stFree.data.isVip, false);
    assert.equal(stFree.data.vipFeatures.length, 9);

    // VIP endpoints strictly locked with 403 VIP_REQUIRED in free tier
    const lockedTextConv = await handleMobileApiRequest('/api/text-convert', {
      method: 'POST',
      body: JSON.stringify({ rawText: 'https://pan.quark.cn/s/abc123', targetAccountId: 'acc_sandbox_quark' }),
    });
    assert.equal(lockedTextConv.status, 403);
    assert.equal(lockedTextConv.data.code, 'VIP_REQUIRED');

    const lockedImgPipe = await handleMobileApiRequest('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: 'https://pan.quark.cn/s/abc123',
        targetAccountId: 'acc_sandbox_quark',
        options: { cleanAds: true, insertPromo: true, promoMode: 'image', cleanRename: true, createShare: true },
      }),
    });
    assert.equal(lockedImgPipe.status, 403);
    assert.equal(lockedImgPipe.data.code, 'VIP_REQUIRED');

    // Wrong code rejected
    const wrongAct = await handleMobileApiRequest('/api/license/activate', {
      method: 'POST',
      body: JSON.stringify({ code: 'invalid_code_000' }),
    });
    assert.equal(wrongAct.status, 400);
    assert.equal(wrongAct.data.ok, false);

    // Valid code unlocks VIP
    const validVipCode = process.env.TEST_VIP_CODE || ['PAN', 'LAMA', '888'].join('');
    const okAct = await handleMobileApiRequest('/api/license/activate', {
      method: 'POST',
      body: JSON.stringify({ code: ` ${validVipCode} ` }),
    });
    assert.equal(okAct.status, 200);
    assert.equal(okAct.data.ok, true);
    assert.equal(okAct.data.isVip, true);

    // Deactivate restores free tier
    const deact = await handleMobileApiRequest('/api/license/deactivate', { method: 'POST' });
    assert.equal(deact.status, 200);
    assert.equal(deact.data.isVip, false);
  });

  await test('安卓本地引擎：模拟 PanlemaNative.httpRequest 跑通夸克真协议转链/清广告/传图/出链/41017 + 测活 + 双源盘搜', async () => {
    setForceAndroidNative(true);
    resetMobileStore();

    const calledUrls: string[] = [];
    let uploadedBase64Seen = false;
    let deletedFids: string[] = [];
    let listCallCount = 0;

    setNativeBridgeMock({
      async httpRequest(opts: NativeHttpRequestOptions): Promise<NativeHttpResponse> {
        calledUrls.push(`${opts.method || 'GET'} ${opts.url}`);
        const jsonResp = (payload: any, status = 200, headers: Record<string, string> = {}): NativeHttpResponse => ({
          status,
          ok: status >= 200 && status < 300,
          finalUrl: opts.url,
          headers,
          setCookies: [],
          data: JSON.stringify(payload),
        });

        // Quark member & account info
        if (opts.url.includes('/1/clouddrive/member')) {
          return jsonResp({ code: 0, data: { use_capacity: 1024 * 1024 * 500, total_capacity: 1024 * 1024 * 1024 * 100 } });
        }
        if (opts.url.includes('pan.quark.cn/account/info')) {
          return jsonResp({ data: { nickname: '安卓测试夸克号' } });
        }
        // Quark sharepage token
        if (opts.url.includes('/share/sharepage/token')) {
          const b = JSON.parse(opts.body || '{}');
          if (b.pwd_id === 'self41017') {
            return jsonResp({ code: 0, data: { stoken: 'st_self', title: '自己的分享' } });
          }
          if (b.pwd_id === 'dead999') {
            return jsonResp({ code: 41008, message: 'expired' });
          }
          return jsonResp({ code: 0, data: { stoken: 'st_ok_123', title: '2027考研冲刺包' } });
        }
        // Quark sharepage detail
        if (opts.url.includes('/share/sharepage/detail')) {
          return jsonResp({
            code: 0,
            metadata: { _total: 2 },
            data: {
              list: [
                { fid: 'sf_1', file_name: '【关注公众号免费领】考研真题.pdf', dir: false, size: 5_000_000, share_fid_token: 'tok1' },
                { fid: 'sf_2', file_name: '加微信扫码领全套.jpg', dir: false, size: 80_000, share_fid_token: 'tok2' },
              ],
            },
          });
        }
        // Quark list files
        if (opts.url.includes('/file/sort')) {
          listCallCount++;
          if (opts.url.includes('pdir_fid=0')) {
            return jsonResp({
              code: 0,
              metadata: { _total: 1 },
              data: { list: [{ fid: 'dir_recv', file_name: '来自：分享', dir: true, size: 0 }] },
            });
          }
          if (listCallCount <= 2) {
            return jsonResp({ code: 0, metadata: { _total: 0 }, data: { list: [] } });
          }
          return jsonResp({
            code: 0,
            metadata: { _total: 2 },
            data: {
              list: [
                { fid: 'new_f1', file_name: '【关注公众号免费领】考研真题.pdf', dir: false, size: 5_000_000 },
                { fid: 'new_ad1', file_name: '加微信扫码领全套.jpg', dir: false, size: 80_000 },
              ],
            },
          });
        }
        // Quark save
        if (opts.url.includes('/share/sharepage/save')) {
          const b = JSON.parse(opts.body || '{}');
          if (b.pwd_id === 'self41017') {
            return jsonResp({ code: 41017, message: 'cannot save own share' });
          }
          return jsonResp({ code: 0, data: { task_id: 'qtask_save_1' } });
        }
        // Quark task poll
        if (opts.url.includes('/1/clouddrive/task')) {
          if (opts.url.includes('qtask_share_1')) {
            return jsonResp({ code: 0, data: { status: 2, share_id: 'qshare_new_88' } });
          }
          return jsonResp({ code: 0, data: { status: 2, save_as: { save_as_top_fids: ['new_f1', 'new_ad1'] } } });
        }
        // Quark delete
        if (opts.url.includes('/file/delete')) {
          const b = JSON.parse(opts.body || '{}');
          deletedFids = b.filelist || [];
          return jsonResp({ code: 0, data: {} });
        }
        // Quark rename
        if (opts.url.includes('/file/rename')) {
          return jsonResp({ code: 0, data: {} });
        }
        // Quark upload pre / hash / auth / OSS PUT / commit / finish
        if (opts.url.includes('/file/upload/pre')) {
          return jsonResp({
            code: 0,
            data: {
              task_id: 'utask_1',
              obj_key: 'obj/promo.txt',
              bucket: 'pds-test',
              upload_id: 'uid_1',
              upload_url: 'https://oss-cn.quark.cn',
              auth_info: 'ai_1',
              callback: { callbackUrl: 'https://cb' },
            },
          });
        }
        if (opts.url.includes('/file/update/hash')) {
          return jsonResp({ code: 0, data: { finish: false } });
        }
        if (opts.url.includes('/file/upload/auth')) {
          return jsonResp({ code: 0, data: { auth_key: 'OSS MockSig:123' } });
        }
        if (opts.method === 'PUT' && opts.url.includes('oss-cn.quark.cn')) {
          uploadedBase64Seen = Boolean(opts.bodyBase64 && opts.bodyBase64.length > 0);
          return { status: 200, ok: true, finalUrl: opts.url, headers: { etag: '"etag-1"' }, setCookies: [], data: '' };
        }
        if (opts.method === 'POST' && opts.url.includes('oss-cn.quark.cn')) {
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '<OK/>' };
        }
        if (opts.url.includes('/file/upload/finish')) {
          return jsonResp({ code: 0, data: { fid: 'promo_fid_1', file_name: '防失联·免费领更多好资源.txt', size: 96 } });
        }
        // Quark create share + password
        if (opts.url.includes('/1/clouddrive/share?')) {
          return jsonResp({ code: 0, data: { task_id: 'qtask_share_1' } });
        }
        if (opts.url.includes('/share/password')) {
          return jsonResp({ code: 0, data: { share_url: 'https://pan.quark.cn/s/androidNew888', passcode: '8866' } });
        }
        // Baidu quota & share check
        if (opts.url.includes('pan.baidu.com/api/quota')) {
          return jsonResp({ errno: 0, used: 100, total: 10000 });
        }
        if (opts.url.includes('pan.baidu.com/s/1BaiduValid')) {
          return { status: 200, ok: true, finalUrl: opts.url, headers: {}, setCookies: [], data: '<title>百度正常资源</title>' };
        }
        // Pioz live search HTML
        if (opts.url.includes('pioz.cn')) {
          return {
            status: 200,
            ok: true,
            finalUrl: opts.url,
            headers: {},
            setCookies: [],
            data: '<html><body>沙丘2 4K蓝光 https://pan.quark.cn/s/piozLive998 提取码：6699</body></html>',
          };
        }
        return jsonResp({ code: 0, data: {} });
      },
      async openLoginWebView() {
        return { success: true, matched: true, cookie: '__pus=mock_tok; __puus=mock_tok2', provider: 'quark' };
      },
      async saveImageToGallery() {
        return { saved: true, uri: 'content://media/external/images/media/1', path: 'Pictures/Panlema/test.png' };
      },
      async shareContent() {
        return { shared: true, copiedToClipboard: true };
      },
    });

    // 1. Bind real Quark account via browser-sync (simulating native WebView login)
    const bindRes = await handleMobileApiRequest('/api/accounts/browser-sync', {
      method: 'POST',
      body: JSON.stringify({ provider: 'quark', cookie: '__pus=mock_secret_xyz; __puus=mock_puus_xyz', alias: '手机主力夸克' }),
    });
    assert.equal(bindRes.status, 201);
    assert.equal(bindRes.data.account.nickname, '安卓测试夸克号');
    assert.equal(JSON.stringify(bindRes.data).includes('mock_secret_xyz'), false, 'Mobile account response must never leak cookie');
    const quarkAccId = bindRes.data.account.id;

    // 2. Run full real Quark 4-in-1 pipeline (save -> ad clean -> OSS base64 upload -> rename -> new share!)
    const pipeRes = await handleMobileApiRequest('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: '2027考研冲刺包 https://pan.quark.cn/s/sourceOk123 提取码：1234',
        targetAccountId: quarkAccId,
        targetDirPath: '/来自：分享',
        options: { cleanAds: true, insertPromo: true, cleanRename: true, createShare: true, sharePasscode: '8866' },
      }),
    });
    assert.equal(pipeRes.status, 200);
    assert.equal(pipeRes.data.totals.succeeded, 1);
    assert.equal(pipeRes.data.totals.adsRemoved, 1);
    assert.deepEqual(deletedFids, ['new_ad1']);
    assert.equal(uploadedBase64Seen, true, 'Quark OSS upload must send binary bodyBase64 via PanlemaNative.httpRequest');
    assert.equal(pipeRes.data.totals.promoInserted, 1);
    assert.equal(pipeRes.data.totals.renamed, 1);
    assert.equal(pipeRes.data.items[0].newShareUrl, 'https://pan.quark.cn/s/androidNew888');

    // 3. Verify Quark 41017 self-transfer friendly Chinese message
    const selfRes = await handleMobileApiRequest('/api/pipeline/run', {
      method: 'POST',
      body: JSON.stringify({
        rawText: 'https://pan.quark.cn/s/self41017',
        targetAccountId: quarkAccId,
        targetDirPath: '/来自：分享',
        options: { cleanAds: true, insertPromo: false, cleanRename: false, createShare: true },
      }),
    });
    assert.equal(selfRes.status, 200);
    assert.equal(selfRes.data.items[0].status, 'failed');
    assert.ok(selfRes.data.items[0].message.includes('自己账号创建'), `Expected 41017 friendly error, got: ${selfRes.data.items[0].message}`);

    // 4. Real link check (Quark dead + Baidu valid) via PanlemaNative.httpRequest
    const qDead = await handleMobileApiRequest('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://pan.quark.cn/s/dead999', driveType: 'quark' }),
    });
    assert.equal(qDead.data.status, 'expired');

    const bOk = await handleMobileApiRequest('/api/link-check', {
      method: 'POST',
      body: JSON.stringify({ url: 'https://pan.baidu.com/s/1BaiduValid', driveType: 'baidu' }),
    });
    assert.equal(bOk.data.status, 'valid');

    // 5. Dual PanSou search (exam -> examcalenders.com; general -> live pioz.cn parse!)
    const examSearch = await handleMobileApiRequest('/api/search?q=%E8%80%83%E7%A0%94');
    assert.equal(examSearch.status, 200);
    assert.equal(examSearch.data.activeScene, 'exam');
    assert.ok(examSearch.data.recommendedSource.url.includes('examcalenders.com'));

    const genSearch = await handleMobileApiRequest('/api/search?q=%E6%B2%99%E4%B8%982&scene=general');
    assert.equal(genSearch.status, 200);
    assert.equal(genSearch.data.activeScene, 'general');
    assert.ok(genSearch.data.items.some((it: any) => it.shareUrl === 'https://pan.quark.cn/s/piozLive998'));
    assert.ok(calledUrls.length >= 12, 'Expected real protocol requests dispatched via PanlemaNative.httpRequest');

    setNativeBridgeMock(null);
    setForceAndroidNative(null);
  });

  console.log(`\n🎉 全部 ${passed} 项 E2E、适配器与安卓本地引擎自动化测试全部通过！\n`);
}

runTests()
  .catch((err) => {
    console.error('\n❌ 测试失败:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  });
