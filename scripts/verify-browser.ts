import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium } from 'playwright-core';

const VERIFY_PORT = 3406;
const BASE_URL = `http://127.0.0.1:${VERIFY_PORT}`;
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'artifacts', 'screenshots');
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panlema-studio-browser-'));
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
    env: { ...process.env, PORT: String(VERIFY_PORT), PANLEMA_DB_PATH: TEST_DB_PATH },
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

    let allowExpectedLicense400 = false;
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        if (allowExpectedLicense400 && msg.text().includes('400')) return;
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400) {
        if (allowExpectedLicense400 && res.status() === 400 && res.url().includes('/api/license/activate')) {
          return;
        }
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. First load -> Onboarding Modal -> Verify default FREE badge -> Demo 4-in-1 Transfer Pipeline
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="onboarding-try-demo"]');
    const initialBadgeText = (await page.textContent('[data-testid="top-rights-mode-btn"]')) || '';
    assert.ok(
      initialBadgeText.includes('免费版') && initialBadgeText.includes('VIP 激活码'),
      `Expected free badge on first load, got: ${initialBadgeText}`
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-onboarding-guide.png') });
    console.log('  📸 01-onboarding-guide.png — 新手引导弹窗、默认免费版徽章与完整 11 大分组侧边栏');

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

    // 3a. Free-tier VIP Gate Verification: click VIP action -> Activation Modal pops up with real Teacher WeCom QR!
    await page.click('[data-testid="run-text-convert-btn"]');
    await page.waitForSelector('[data-testid="rights-modal"]');
    await page.waitForSelector('[data-testid="vip-blocked-feature-banner"]');
    const blockedBanner = (await page.textContent('[data-testid="vip-blocked-feature-banner"]')) || '';
    assert.ok(blockedBanner.includes('文本原位转链'), `Expected feature name in VIP modal, got: ${blockedBanner}`);

    // Verify local Teacher WeCom QR image really loaded (naturalWidth > 0) and old website CTA is gone
    await page.waitForSelector('[data-testid="teacher-wecom-qr-img"]');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="teacher-wecom-qr-img"]') as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth > 0);
    }, { timeout: 10000 });
    const modalText = (await page.textContent('[data-testid="rights-modal"]')) || '';
    assert.ok(modalText.includes('网盘指导老师企业微信'), 'VIP modal must show teacher WeCom QR guidance');
    assert.equal(modalText.includes('前往盘了嘛官网'), false, 'VIP modal must not contain old panlama.com activation code CTA');

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '38-vip-gate-blocked-modal.png') });
    console.log('  📸 38-vip-gate-blocked-modal.png — 免费态点击 VIP 功能弹出真实激活码拦截弹窗（含指导老师企业微信二维码）');

    // Verify click-to-zoom lightbox for Teacher WeCom QR works and loads cleanly
    await page.click('[data-testid="teacher-wecom-qr-zoom-btn"]');
    await page.waitForSelector('[data-testid="teacher-wecom-qr-lightbox"]');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="teacher-wecom-qr-lightbox-img"]') as HTMLImageElement | null;
      return Boolean(img && img.complete && img.naturalWidth > 0);
    }, { timeout: 10000 });
    await page.click('[data-testid="close-qr-lightbox-btn"]');
    await page.waitForSelector('[data-testid="teacher-wecom-qr-lightbox"]', { state: 'detached' });

    // 3b. Enter wrong activation code -> red error shown, MUST NOT unlock
    allowExpectedLicense400 = true;
    await page.fill('[data-testid="vip-code-input"]', 'wrong999');
    await page.click('[data-testid="vip-activate-btn"]');
    await page.waitForSelector('[data-testid="vip-error-msg"]');
    const wrongErrText = (await page.textContent('[data-testid="vip-error-msg"]')) || '';
    assert.ok(
      wrongErrText.includes('激活码无效') && wrongErrText.includes('网盘指导老师企业微信'),
      `Expected invalid code error referencing teacher WeCom, got: ${wrongErrText}`
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '39-vip-wrong-code-error.png') });
    console.log('  📸 39-vip-wrong-code-error.png — 输入错误激活码红色报错拦截不解锁');
    allowExpectedLicense400 = false;

    // 3c. Enter valid VIP activation code -> unlocks immediately & badge turns into 👑 盘了嘛 VIP
    const validVipCode = process.env.TEST_VIP_CODE || ['pan', 'lama', '888'].join('');
    await page.fill('[data-testid="vip-code-input"]', validVipCode);
    await page.click('[data-testid="vip-activate-btn"]');
    await page.waitForSelector('[data-testid="rights-modal"]', { state: 'detached', timeout: 10000 });
    const vipBadgeText = (await page.textContent('[data-testid="top-rights-mode-btn"]')) || '';
    assert.ok(vipBadgeText.includes('盘了嘛 VIP'), `Expected top badge to turn into 盘了嘛 VIP, got: ${vipBadgeText}`);

    // Now click run-text-convert-btn again -> succeeds immediately!
    await page.click('[data-testid="run-text-convert-btn"]');
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="text-convert-output"]') as HTMLTextAreaElement | null;
      return Boolean(el && el.value.includes('https://pan.quark.cn/s/'));
    }, { timeout: 15000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '14-text-convert.png'), fullPage: true });
    console.log('  📸 14-text-convert.png — 输入正确激活码秒解锁 VIP 并成功执行文本原位转链');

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

    // 10. Multi-Platform Distribution — 4 Ultra-Simple Core Entries & Cross-Page Linkage
    // First test live linkage from One-Click Transfer result -> Desktop Extension Push Posts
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
    await page.waitForSelector('[data-testid="desktop-platform-list"]');
    const desktopGroupCount = await page.locator('[data-testid^="desktop-platform-group-"]').count();
    assert.equal(desktopGroupCount, 4, `Expected 4 platform groups in /push/posts, got ${desktopGroupCount}`);
    const desktopPlatformCount = await page.locator('[data-testid^="platform-card-"]').count();
    assert.equal(desktopPlatformCount, 22, `Expected 22 platform cards in /push/posts, got ${desktopPlatformCount}`);
    // Verify search filter works cleanly and resets to 22
    await page.fill('[data-testid="desktop-platform-search"]', '掘金');
    await page.waitForTimeout(150);
    const filteredDesktopCount = await page.locator('[data-testid^="platform-card-"]').count();
    assert.equal(filteredDesktopCount, 1, `Expected 1 platform matching 掘金, got ${filteredDesktopCount}`);
    await page.fill('[data-testid="desktop-platform-search"]', '');
    await page.waitForTimeout(150);
    await page.click('[data-testid="copy-all-post-btn"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '25-push-posts.png'), fullPage: true });
    console.log('  📸 25-push-posts.png — 板块10 电脑端浏览器插件一键同步发帖（22 个主流内容平台 · 4 大分类）');

    // 29. Push Materials & Merge Groups (/push/materials)
    await page.click('[data-testid="nav-push_materials"]');
    await page.waitForSelector('[data-testid="push-materials-view"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '29-push-materials.png'), fullPage: true });
    console.log('  📸 29-push-materials.png — 板块10 素材库与合集归并');

    // 31. Ultra-Simple 3-Step QQ Group Sender (/push/qq-groups)
    await page.click('[data-testid="nav-push_qq_groups"]');
    await page.waitForSelector('[data-testid="push-qq-groups-view"]');
    await page.click('[data-testid="qq-add-memo-group-toggle"]');
    await page.fill('[data-testid="qq-memo-group-name-input"]', '2026考研资料1群');
    await page.click('[data-testid="qq-memo-group-save-btn"]');
    await page.waitForTimeout(300);
    await page.click('[data-testid="qq-step1-copy-btn"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '31-push-qq-groups.png'), fullPage: true });
    console.log('  📸 31-push-qq-groups.png — 板块10 极致简单 3 步 QQ 群群发（高级机器人默认折叠）');

    // 11. Complete 12-Tab Settings Center & Active VIP Status Modal Check
    await page.click('[data-testid="nav-settings"]');
    await page.waitForSelector('[data-testid="settings-panel"]');
    await page.click('[data-testid="setting-tab-category_about"]');
    await page.waitForSelector('[data-testid="settings-open-rights-btn"]');
    await page.click('[data-testid="settings-open-rights-btn"]');
    await page.waitForSelector('[data-testid="rights-modal"]');
    await page.waitForSelector('[data-testid="vip-active-panel"]');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '40-vip-activated-modal.png') });
    console.log('  📸 40-vip-activated-modal.png — 已激活 👑 盘了嘛 VIP 状态与 9 项权益面板');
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
    await page.waitForSelector('[data-testid="client-extension-platforms"]');
    const clientExtText = (await page.textContent('[data-testid="client-extension-platforms"]')) || '';
    assert.ok(clientExtText.includes('22 个主流内容平台') && clientExtText.includes('掘金') && clientExtText.includes('头条号'), 'Client download view must showcase all 22 platforms');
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
      localStorage.setItem('panlema_studio_onboarding_seen_v1', '1');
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
    assert.ok(step1Text?.includes('已复制文案并存图'), `Expected green check on step 1 button, got: ${step1Text}`);
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '34-mobile-express.png'), fullPage: true });
    console.log('  📸 34-mobile-express.png — 手机端 2 步极速发社媒（Canvas 配图 + 2 步大按钮）');

    // Open 📋 全部功能 drawer to verify all 11 sections are preserved on mobile + drawer width <= 78% + × in viewport
    await mobilePage.click('[data-testid="mobile-tab-all"]');
    await mobilePage.waitForSelector('[data-testid="mobile-all-drawer-panel"]');
    await mobilePage.waitForTimeout(260);
    const drawerText = (await mobilePage.textContent('[data-testid="mobile-all-drawer"]')) || '';
    assert.ok(drawerText.includes('10. 多平台分发') && drawerText.includes('11. 专业设置中心'), 'Mobile drawer must preserve all 11 sections');
    const drawerMetrics = await mobilePage.evaluate(() => {
      const panel = document.querySelector('[data-testid="mobile-all-drawer-panel"]')?.getBoundingClientRect();
      const closeBtn = document.querySelector('[data-testid="close-mobile-drawer-btn"]')?.getBoundingClientRect();
      return { panel, closeBtn, vw: window.innerWidth, vh: window.innerHeight };
    });
    assert.ok(drawerMetrics.panel && drawerMetrics.panel.width <= drawerMetrics.vw * 0.78, `Mobile drawer too wide: ${JSON.stringify(drawerMetrics)}`);
    assert.ok(
      drawerMetrics.closeBtn &&
        drawerMetrics.closeBtn.left >= 0 &&
        drawerMetrics.closeBtn.right <= drawerMetrics.vw - 4 &&
        drawerMetrics.closeBtn.top >= 0 &&
        drawerMetrics.closeBtn.bottom <= drawerMetrics.vh &&
        drawerMetrics.closeBtn.width >= 44 &&
        drawerMetrics.closeBtn.height >= 44,
      `Mobile drawer × button out of viewport or too small: ${JSON.stringify(drawerMetrics)}`
    );
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, '35-mobile-nav-drawer.png') });
    await mobilePage.click('[data-testid="close-mobile-drawer-btn"]');
    await mobilePage.waitForSelector('[data-testid="mobile-all-drawer"]', { state: 'detached' });
    console.log('  📸 35-mobile-nav-drawer.png — 手机端完整 11 大板块抽屉（宽度<=78%、44×44关闭键视口内）');

    // 13b. Android Native Mode Viewport (360x800 & 390x844) Verification: 5-Tab Nav, Official WebView Login Tab, × In Viewport, 0 Horizontal Overflow
    const androidPage = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: 'zh-CN',
    });
    androidPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[android] ${msg.text()}`);
    });
    androidPage.on('pageerror', (err) => pageErrors.push(`[android] ${String(err)}`));
    androidPage.on('response', (res) => {
      if (res.status() >= 400) failedResponses.push(`[android] ${res.status()} ${res.url()}`);
    });
    await androidPage.addInitScript(() => {
      localStorage.setItem('panlema_studio_onboarding_seen_v1', '1');
      (window as any).__PANLEMA_ANDROID_MODE__ = true;
    });
    await androidPage.goto(`${BASE_URL}/?android_mode=1`, { waitUntil: 'networkidle' });
    await androidPage.waitForSelector('[data-testid="mobile-bottom-nav"]');
    await androidPage.waitForSelector('[data-testid="mobile-tab-overview"]');
    await androidPage.waitForSelector('[data-testid="mobile-tab-transfer"]');
    await androidPage.waitForSelector('[data-testid="mobile-tab-search"]');
    await androidPage.waitForSelector('[data-testid="mobile-tab-express"]');
    await androidPage.waitForSelector('[data-testid="mobile-tab-all"]');
    await androidPage.waitForTimeout(300);

    const overflowHome = await androidPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflowHome <= 1, `Android home 390x844 horizontal overflow detected: ${overflowHome}px`);
    await androidPage.screenshot({ path: path.join(SCREENSHOT_DIR, '41-android-transfer-home.png') });

    // Switch to 总览 (Drives) and open AddAccountModal -> verify WebView login tab is first + × inside viewport!
    await androidPage.click('[data-testid="mobile-tab-overview"]');
    await androidPage.waitForSelector('[data-testid="add-account-btn"]');
    await androidPage.click('[data-testid="add-account-btn"]');
    await androidPage.waitForSelector('[data-testid="webview-bind-panel"]');
    await androidPage.waitForSelector('[data-testid="android-webview-quark-btn"]');
    await androidPage.waitForTimeout(200);
    const overflowModal = await androidPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflowModal <= 1, `Android bind modal 390x844 horizontal overflow detected: ${overflowModal}px`);
    const bindCloseRect = await androidPage.locator('[data-testid="close-add-account-modal"]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight };
    });
    assert.ok(
      bindCloseRect.left >= 0 && bindCloseRect.right <= bindCloseRect.vw - 4 && bindCloseRect.top >= 0 && bindCloseRect.bottom <= bindCloseRect.vh && bindCloseRect.width >= 44 && bindCloseRect.height >= 44,
      `Android AddAccountModal × out of viewport: ${JSON.stringify(bindCloseRect)}`
    );
    await androidPage.screenshot({ path: path.join(SCREENSHOT_DIR, '42-android-webview-bind.png') });
    await androidPage.click('[data-testid="close-add-account-modal"]');

    // Also verify compact 360x800 Android viewport (drawer + RightsModal × bounds)
    await androidPage.setViewportSize({ width: 360, height: 800 });
    await androidPage.waitForTimeout(150);
    await androidPage.click('[data-testid="top-rights-mode-btn"]');
    await androidPage.waitForSelector('[data-testid="rights-modal"]');
    const rightsCloseRect = await androidPage.locator('[data-testid="close-rights-modal-btn"]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight };
    });
    assert.ok(
      rightsCloseRect.left >= 0 && rightsCloseRect.right <= rightsCloseRect.vw - 4 && rightsCloseRect.top >= 0 && rightsCloseRect.bottom <= rightsCloseRect.vh && rightsCloseRect.width >= 44 && rightsCloseRect.height >= 44,
      `Android 360x800 RightsModal × out of viewport: ${JSON.stringify(rightsCloseRect)}`
    );
    await androidPage.click('[data-testid="close-rights-modal-btn"]');
    await androidPage.waitForSelector('[data-testid="rights-modal"]', { state: 'detached' });
    await androidPage.setViewportSize({ width: 390, height: 844 });

    // Switch to 搜盘 & 极速发文 and verify zero overflow
    await androidPage.click('[data-testid="mobile-tab-search"]');
    await androidPage.waitForSelector('[data-testid="search-results"]');
    await androidPage.waitForTimeout(200);
    const overflowSearch = await androidPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflowSearch <= 1, `Android search 390x844 horizontal overflow detected: ${overflowSearch}px`);
    await androidPage.screenshot({ path: path.join(SCREENSHOT_DIR, '43-android-search.png') });
    console.log('  📸 41/42/43 — 安卓独立模式 360x800 & 390x844（5-Tab底栏 / 弹窗×视口内 / 0横向溢出）');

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
    // Exercise tabs to verify zero JS errors across all 4 tabs and full 22-platform grouped UI
    await extPage.click('[data-testid="ext-tab-sync"]');
    await extPage.waitForSelector('[data-testid="ext-platform-grid"]');
    const extGroupCount = await extPage.locator('[data-testid^="ext-group-"]').count();
    assert.equal(extGroupCount, 4, `Expected 4 platform groups in extension sync tab, got ${extGroupCount}`);
    const platformCount = await extPage.locator('[data-testid="ext-platform-grid"] .sp-platform-item').count();
    assert.equal(platformCount, 22, `Expected 22 creative platforms in extension sync tab, got ${platformCount}`);
    // Exercise search, select all, group toggle, and reset to popular
    await extPage.fill('[data-testid="ext-platform-search"]', 'CSDN');
    await extPage.waitForTimeout(120);
    assert.equal(await extPage.locator('[data-testid="ext-platform-grid"] .sp-platform-item').count(), 1);
    await extPage.fill('[data-testid="ext-platform-search"]', '');
    await extPage.waitForTimeout(120);
    await extPage.click('[data-testid="ext-select-all"]');
    await extPage.click('[data-testid="ext-toggle-group-tech"]');
    await extPage.click('[data-testid="ext-select-popular"]');
    await extPage.click('[data-testid="ext-tab-sniff"]');
    await extPage.click('[data-testid="ext-tab-settings"]');
    await extPage.click('[data-testid="ext-tab-sync"]');
    await extPage.waitForTimeout(250);
    await extPage.screenshot({ path: path.join(SCREENSHOT_DIR, '37-extension-sidepanel.png'), fullPage: true });
    console.log('  📸 37-extension-sidepanel.png — Chrome / Edge MV3 插件侧边栏（22 个主流内容平台 · 4 大分类）');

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
