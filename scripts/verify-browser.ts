import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium } from 'playwright-core';

const VERIFY_PORT = 3406;
const BASE_URL = `http://127.0.0.1:${VERIFY_PORT}`;
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'artifacts', 'screenshots');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panleme-studio-browser-'));
const TEST_DB_PATH = path.join(TMP_DIR, 'verify.db');

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function resolveChromeExecutable(): string | undefined {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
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
  throw new Error('Production server failed to start for browser verification');
}

async function main() {
  const distServerEntry = path.resolve(process.cwd(), 'dist-server', 'server', 'index.js');
  const distWebIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  assert.ok(fs.existsSync(distServerEntry) && fs.existsSync(distWebIndex), '请先运行 npm run build 再执行浏览器验收');

  const serverProc: ChildProcess = spawn('node', [distServerEntry], {
    env: { ...process.env, PORT: String(VERIFY_PORT), PANLEME_DB_PATH: TEST_DB_PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];

  try {
    await waitForHealth();
    console.log(`\n🌐 生产单端口服务已就绪: ${BASE_URL}`);

    const executablePath = resolveChromeExecutable();
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 920 },
      locale: 'zh-CN',
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
    });

    // 1. First load -> Onboarding Modal -> Demo 4-in-1 Transfer Pipeline
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="onboarding-try-demo"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-onboarding-guide.png') });
    console.log('  📸 01-onboarding-guide.png — 新手引导弹窗与完整 10 大分组侧边栏');

    await page.click('[data-testid="onboarding-try-demo"]');
    await page.waitForSelector('[data-testid="parsed-links-list"]');
    await page.click('[data-testid="run-pipeline-btn"]');
    await page.waitForSelector('[data-testid="pipeline-result-card"]', { timeout: 15000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-transfer-pipeline-result.png'), fullPage: true });
    console.log('  📸 02-transfer-pipeline-result.png — 板块1 一键转链四合一流水线');

    // 1b. Full Interactive Guide Center (/guide)
    await page.click('[data-testid="nav-guide"]');
    await page.waitForSelector('[data-testid="guide-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '13-guide-center.png'), fullPage: true });
    console.log('  📸 13-guide-center.png — 板块1 新人指引中心（5 阶段全功能地图）');

    // 2. Drives + QR Bind (Quark & Baidu) + File Browser + Uploads
    await page.click('[data-testid="nav-drives"]');
    await page.waitForSelector('[data-testid="accounts-wall"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-my-drives-wall.png') });

    await page.click('[data-testid="add-account-btn"]');
    await page.waitForSelector('[data-testid="qr-code-image"]', { timeout: 15000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="qr-code-image"]') as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth >= 150 && img.src.startsWith('data:image/png;base64,'));
    }, { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '11-quark-qr-bind.png') });

    const prevSrc = await page.getAttribute('[data-testid="qr-code-image"]', 'src');
    await page.click('[data-testid="qr-provider-baidu"]');
    await page.waitForFunction(
      (oldSrc) => {
        const img = document.querySelector('[data-testid="qr-code-image"]') as HTMLImageElement | null;
        return Boolean(img && img.complete && img.naturalWidth >= 150 && img.src !== oldSrc);
      },
      prevSrc,
      { timeout: 15000 }
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '12-baidu-qr-bind.png') });
    await page.click('[data-testid="close-add-account-modal"]');

    await page.click('[data-testid="open-account-acc_sandbox_quark"]');
    await page.waitForSelector('[data-testid="file-browser"]');
    await page.getByText('热门4K电影合集').first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-drive-file-browser.png') });
    console.log('  📸 03/04/11/12 — 板块2 我的网盘、夸克/百度扫码与完整文件管理器');

    await page.click('[data-testid="nav-upload"]');
    await page.waitForSelector('[data-testid="upload-view"]');

    // 3. Batch Transfer + TextConvert + CrossTransfer
    await page.click('[data-testid="nav-transfer_batch"]');
    await page.waitForSelector('[data-testid="transfer-batch-view"]');

    await page.click('[data-testid="nav-text_convert"]');
    await page.waitForSelector('[data-testid="text-convert-view"]');
    await page.click('[data-testid="text-convert-demo-btn"]');
    await page.click('[data-testid="run-text-convert-btn"]');
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="text-convert-output"]') as HTMLTextAreaElement | null;
      return Boolean(el && el.value.includes('https://pan.quark.cn/s/'));
    }, { timeout: 15000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '14-text-convert.png'), fullPage: true });
    console.log('  📸 14-text-convert.png — 板块3 文本原位转链替换');

    await page.click('[data-testid="nav-cross_transfer"]');
    await page.waitForSelector('[data-testid="cross-transfer-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '15-cross-transfer.png') });
    console.log('  📸 15-cross-transfer.png — 板块3 跨网盘搬运中心');

    // 4. Standalone AdRemove + AdAdd + BatchRename
    await page.click('[data-testid="nav-ad_remove"]');
    await page.waitForSelector('[data-testid="ad-remove-view"]');
    await page.click('[data-testid="ad-remove-scan-btn"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '16-ad-remove.png') });

    await page.click('[data-testid="nav-ad_add"]');
    await page.waitForSelector('[data-testid="ad-add-view"]');

    await page.click('[data-testid="nav-batch_rename"]');
    await page.waitForSelector('[data-testid="batch-rename-view"]');
    await page.click('[data-testid="batch-rename-preview-btn"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '17-batch-rename.png'), fullPage: true });
    console.log('  📸 16/17 — 板块4 独立广告清理 / 广告植入 / 5规则批量重命名');

    // 5. CreateShare + Shares + Monitor
    await page.click('[data-testid="nav-create_share"]');
    await page.waitForSelector('[data-testid="create-share-view"]');

    await page.click('[data-testid="nav-shares"]');
    await page.waitForSelector('[data-testid="shares-list"]');
    await page.click('[data-testid="check-all-shares-btn"]');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-shares-link-manager.png'), fullPage: true });

    await page.click('[data-testid="nav-monitor"]');
    await page.waitForSelector('[data-testid="monitor-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '18-share-monitor.png') });
    console.log('  📸 05/18 — 板块5 批量分享、测活管家与分享数据监控');

    // 6. Auto Sync + Smart Follow
    await page.click('[data-testid="nav-sync"]');
    await page.waitForSelector('[data-testid="sync-tasks-list"]');
    await page.click('[data-testid="run-sync-sync_demo_1"]');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-auto-sync.png') });

    await page.click('[data-testid="nav-smart_follow"]');
    await page.waitForSelector('[data-testid="smart-follow-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '19-smart-follow.png') });
    console.log('  📸 06/19 — 板块6 自动同步与智能追更');

    // 7. Search + Resource Library + Subscriptions & PasswordImport
    await page.click('[data-testid="nav-search"]');
    await page.waitForSelector('[data-testid="search-results"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-search-resources.png') });

    await page.click('[data-testid="nav-library"]');
    await page.waitForSelector('[data-testid="resource-library-view"]');
    await page.click('[data-testid="open-library-lib_movies"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '20-resource-library.png') });

    await page.click('[data-testid="nav-subscriptions"]');
    await page.waitForSelector('[data-testid="subscription-view"]');
    await page.click('[data-testid="sub-tab-password"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '21-subscriptions-import.png') });
    console.log('  📸 07/20/21 — 板块7 全网盘搜、海报资源库与订阅口令导入');

    // 8. AI SmartOrganize
    await page.click('[data-testid="nav-smart_organize"]');
    await page.waitForSelector('[data-testid="smart-organize-view"]');
    await page.click('[data-testid="smart-organize-scan-btn"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '22-ai-smart-organize.png') });
    console.log('  📸 22-ai-smart-organize.png — 板块8 AI 智能整理方案预览');

    // 9. Tasks + Logs + Notifications + API Keys
    await page.click('[data-testid="nav-tasks"]');
    await page.waitForSelector('[data-testid="tasks-panel"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-task-center.png') });

    await page.click('[data-testid="nav-logs"]');
    await page.waitForSelector('[data-testid="logs-view"]');

    await page.click('[data-testid="nav-notifications"]');
    await page.waitForSelector('[data-testid="notifications-view"]');

    await page.click('[data-testid="nav-api_keys"]');
    await page.waitForSelector('[data-testid="api-keys-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '23-api-keys.png') });
    console.log('  📸 08/23 — 板块9 任务中心、系统日志、消息通知与开放 API Key');

    // 10. Multi-Platform Distribution — All 10 Distribution Modules & Cross-Page Linkage
    // First test live linkage from One-Click Transfer result -> Push Posts
    await page.click('[data-testid="nav-transfer"]');
    await page.waitForSelector('[data-testid="fill-sample-btn"]');
    await page.click('[data-testid="fill-sample-btn"]');
    await page.waitForSelector('[data-testid="parsed-links-list"]');
    await page.click('[data-testid="run-pipeline-btn"]');
    await page.waitForSelector('[data-testid="transfer-send-to-push-btn"]', { timeout: 15000 });
    await page.click('[data-testid="transfer-send-to-push-btn"]');
    await page.waitForSelector('[data-testid="push-posts-view"]');
    // Assert form was auto-filled with linked title & URL
    const autoFilledUrl = await page.inputValue('[data-testid="push-post-url-input"]');
    assert.ok(autoFilledUrl.startsWith('https://'), `Expected auto-filled shareUrl in /push/posts, got: ${autoFilledUrl}`);
    await page.click('[data-testid="push-publish-btn"]');
    await page.waitForSelector('[data-testid="push-job-control-bar"]', { timeout: 10000 });
    await page.click('[data-testid="job-check-post-btn"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '25-push-posts.png'), fullPage: true });
    console.log('  📸 25-push-posts.png — 板块10 一键转链联动送发 + 作业控制与测活');

    // 24. Push Dashboard (/push/dashboard)
    await page.click('[data-testid="nav-push_dashboard"]');
    await page.waitForSelector('[data-testid="push-dashboard-view"]');
    await page.click('[data-testid="trend-14d-btn"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '24-push-dashboard.png'), fullPage: true });
    console.log('  📸 24-push-dashboard.png — 板块10 分发仪表盘（7/14天趋势图与时间线）');

    // 26. Push Auto Tasks & Round-Robin Pool (/push/tasks)
    await page.click('[data-testid="nav-push_tasks"]');
    await page.waitForSelector('[data-testid="push-tasks-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '26-push-tasks.png'), fullPage: true });
    console.log('  📸 26-push-tasks.png — 板块10 自动发帖任务与轮次资源池');

    // 27. Push Records (/push/records)
    await page.click('[data-testid="nav-push_records"]');
    await page.waitForSelector('[data-testid="push-records-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '27-push-records.png') });
    console.log('  📸 27-push-records.png — 板块10 全平台发帖记录明细');

    // 28. Push Resources Poster Wall (/push/resources)
    await page.click('[data-testid="nav-push_resources"]');
    await page.waitForSelector('[data-testid="push-resources-view"]');
    await page.click('[data-testid="sync-local-shares-btn"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '28-push-resources.png'), fullPage: true });
    console.log('  📸 28-push-resources.png — 板块10 分发资源中心海报墙');

    // 29. Push Materials & Merge Groups (/push/materials)
    await page.click('[data-testid="nav-push_materials"]');
    await page.waitForSelector('[data-testid="push-materials-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '29-push-materials.png'), fullPage: true });
    console.log('  📸 29-push-materials.png — 板块10 已验证素材库与合集归并');

    // 30. Push Accounts & Forum Batch Check-in (/push/accounts)
    await page.click('[data-testid="nav-push_accounts"]');
    await page.waitForSelector('[data-testid="push-accounts-view"]');
    await page.click('[data-testid="push-batch-checkin-btn"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '30-push-accounts.png'), fullPage: true });
    console.log('  📸 30-push-accounts.png — 板块10 6大平台账号与修罗论坛批量签到');

    // 31. Push QQ Groups Scheduled Push (/push/qq-groups)
    await page.click('[data-testid="nav-push_qq_groups"]');
    await page.waitForSelector('[data-testid="push-qq-groups-view"]');
    await page.click('[data-testid="qq-send-one-pqqtask_1"]');
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '31-push-qq-groups.png'), fullPage: true });
    console.log('  📸 31-push-qq-groups.png — 板块10 QQ群定时推送、资源池与日志');

    // 32. Push Bulk Sends Workbench (/push/bulk-sends)
    await page.click('[data-testid="nav-push_bulk_sends"]');
    await page.waitForSelector('[data-testid="push-bulk-sends-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '32-push-bulk-sends.png'), fullPage: true });
    console.log('  📸 32-push-bulk-sends.png — 板块10 批量群发工作台与来源追溯');

    // 33. Push Exclusive Settings (/push/settings)
    await page.click('[data-testid="nav-push_settings"]');
    await page.waitForSelector('[data-testid="push-settings-view"]');
    await page.click('[data-testid="probe-runtime-btn"]');
    await page.waitForSelector('[data-testid="runtime-probe-result"]', { timeout: 10000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '33-push-settings.png'), fullPage: true });
    console.log('  📸 33-push-settings.png — 板块10 分发专属设置与运行环境探针');

    // 11. Complete 12-Tab Settings Center & Open-Core Rights Modal Check
    await page.click('[data-testid="nav-settings"]');
    await page.waitForSelector('[data-testid="settings-panel"]');
    await page.click('[data-testid="setting-tab-category_about"]');
    await page.waitForSelector('[data-testid="settings-open-rights-btn"]');
    await page.click('[data-testid="settings-open-rights-btn"]');
    await page.waitForSelector('[data-testid="rights-modal"]');
    await page.click('[data-testid="close-rights-modal-btn"]');
    await page.click('[data-testid="setting-tab-random_delay"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-simple-settings.png'), fullPage: true });
    console.log('  📸 09-simple-settings.png — 板块11 完整 12 项专业设置中心');

    // 12. Three-End Distribution Center (/downloads/client)
    await page.click('[data-testid="nav-client_downloads"]');
    await page.waitForSelector('[data-testid="client-download-view"]');
    await page.waitForSelector('[data-testid="desktop-installer-card"]');
    await page.waitForSelector('[data-testid="download-extension-zip-btn"]');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="mobile-pwa-qr-img"]') as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth >= 150 && img.src.startsWith('data:image/png;base64,'));
    }, { timeout: 10000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '36-client-download-center.png'), fullPage: true });
    console.log('  📸 36-client-download-center.png — 客户端分发与安装中心（插件下载 + 手机扫码）');

    // 13. Mobile Viewport (390x844) + 4-Tab Nav + Mobile Express Publishing + Full 11-Section Drawer
    const mobilePage = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: 'zh-CN',
    });
    mobilePage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mobilePage.on('pageerror', (err) => pageErrors.push(`[mobile] ${String(err)}`));
    mobilePage.on('response', (res) => {
      if (res.status() >= 400) failedResponses.push(`[mobile] ${res.status()} ${res.url()}`);
    });
    await mobilePage.addInitScript(() => {
      localStorage.setItem('panleme_studio_onboarding_seen_v1', '1');
    });
    await mobilePage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('[data-testid="mobile-bottom-nav"]');
    await mobilePage.waitForTimeout(300);
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '10-mobile-home.png') });
    console.log('  📸 10-mobile-home.png — 手机端首页与 4 大拇指底部导航');

    // Switch to 🚀 极速发 (/push/mobile-express) via bottom tab
    await mobilePage.click('[data-testid="mobile-tab-express"]');
    await mobilePage.waitForSelector('[data-testid="mobile-express-view"]');
    await mobilePage.waitForFunction(() => {
      const img = document.querySelector('[data-testid="promo-card-preview-img"]') as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth >= 800 && img.src.startsWith('data:image/png;base64,'));
    }, { timeout: 10000 });
    // Click Step 1 on Xiaohongshu card -> turns green with checkmark
    await mobilePage.click('[data-testid="express-step1-xiaohongshu"]');
    await mobilePage.waitForTimeout(250);
    const step1Text = await mobilePage.textContent('[data-testid="express-step1-xiaohongshu"]');
    assert.ok(step1Text?.includes('已存图并复制文案'), `Expected green check on step 1 button, got: ${step1Text}`);
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '34-mobile-express.png'), fullPage: true });
    console.log('  📸 34-mobile-express.png — 手机端 2 步极速发社媒（Canvas 配图 + 2 步大按钮）');

    // Open 📋 全部功能 drawer to verify all 11 sections are preserved on mobile
    await mobilePage.click('[data-testid="mobile-tab-all"]');
    await mobilePage.waitForSelector('[data-testid="mobile-all-drawer"]');
    await mobilePage.waitForTimeout(250);
    const drawerText = (await mobilePage.textContent('[data-testid="mobile-all-drawer"]')) || '';
    assert.ok(drawerText.includes('10. 多平台自动分发') && drawerText.includes('11. 专业设置中心'), 'Mobile drawer must preserve all 11 sections');
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '35-mobile-nav-drawer.png') });
    console.log('  📸 35-mobile-nav-drawer.png — 手机端完整 11 大板块抽屉（零精简）');

    // 14. Chrome / Edge MV3 Extension SidePanel Direct UI Verification
    const extHtmlPath = path.resolve(process.cwd(), 'extension', 'dist', 'sidepanel.html');
    assert.ok(fs.existsSync(extHtmlPath), '请先运行 npm run build:extension 构建浏览器插件');
    const extPage = await browser.newPage({
      viewport: { width: 420, height: 840 },
      locale: 'zh-CN',
    });
    extPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[extension] ${msg.text()}`);
    });
    extPage.on('pageerror', (err) => pageErrors.push(`[extension] ${String(err)}`));
    extPage.on('response', (res) => {
      if (res.status() >= 400) failedResponses.push(`[extension] ${res.status()} ${res.url()}`);
    });
    await extPage.goto(`file://${extHtmlPath}`, { waitUntil: 'load' });
    await extPage.waitForSelector('[data-testid="extension-sidepanel"]');
    // Exercise tabs to verify zero JS errors across all 4 tabs
    await extPage.click('[data-testid="ext-tab-sync"]');
    await extPage.waitForSelector('[data-testid="ext-platform-grid"]');
    const platformCount = await extPage.locator('[data-testid="ext-platform-grid"] .sp-platform-item').count();
    assert.equal(platformCount, 7, `Expected 7 creative platforms in extension sync tab, got ${platformCount}`);
    await extPage.click('[data-testid="ext-tab-sniff"]');
    await extPage.click('[data-testid="ext-tab-settings"]');
    await extPage.click('[data-testid="ext-tab-sync"]');
    await extPage.waitForTimeout(250);
    await extPage.screenshot({ path: path.join(SCREENSHOT_DIR, '37-extension-sidepanel.png'), fullPage: true });
    console.log('  📸 37-extension-sidepanel.png — Chrome / Edge MV3 插件侧边栏（7 大平台文章同步助手）');

    await browser.close();

    assert.equal(consoleErrors.length, 0, `Console errors found:\n${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Page errors found:\n${pageErrors.join('\n')}`);
    assert.equal(failedResponses.length, 0, `HTTP 4xx/5xx responses found:\n${failedResponses.join('\n')}`);

    console.log('\n🎉 Playwright 无头浏览器全 11 大板块 + 手机 PWA 极速发 + 客户端下载中心 + MV3 插件侧边栏验收通过！0 Console Error · 0 Page Error · 0 HTTP 4xx/5xx\n');
  } finally {
    serverProc.kill('SIGTERM');
    try {
      fs.rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error('\n❌ 浏览器验收失败:', err);
  process.exit(1);
});
