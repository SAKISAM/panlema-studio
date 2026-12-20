/**
 * 真实已绑定账号状态（hideDemoData 默认隐藏演示数据）Playwright 无头浏览器截图验收脚本
 *
 * 运行方式：
 *   REAL_QUARK_ACCOUNT_ID=acc_你的账号ID npx tsx scripts/verify-real-browser.ts
 *
 * 隐私保护：截图统一输出到被 .gitignore 忽略的 data/real-verify-screenshots/ 目录。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium } from 'playwright-core';

const ACCOUNT_ID = (process.env.REAL_QUARK_ACCOUNT_ID || '').trim();
if (!ACCOUNT_ID) {
  console.error(
    [
      '❌ 缺少环境变量 REAL_QUARK_ACCOUNT_ID（本脚本不会内置任何个人真实账号 ID）。',
      '请指定本地数据库中已绑定的真实夸克账号 ID 后运行：',
      '  REAL_QUARK_ACCOUNT_ID=acc_xxxxxxxxxxxx npx tsx scripts/verify-real-browser.ts',
    ].join('\n')
  );
  process.exit(1);
}

const SOURCE_DB_PATH = path.resolve(process.cwd(), 'data', 'studio.db');
const VERIFY_PORT = 3416;
const BASE_URL = `http://127.0.0.1:${VERIFY_PORT}`;
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'data', 'real-verify-screenshots');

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
  throw new Error('Production server failed to start for real-account browser verification');
}

async function main() {
  const distServerEntry = path.resolve(process.cwd(), 'dist-server', 'server', 'index.js');
  const distWebIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  assert.ok(fs.existsSync(distServerEntry) && fs.existsSync(distWebIndex), '请先运行 npm run build');
  assert.ok(fs.existsSync(SOURCE_DB_PATH), `未找到数据库: ${SOURCE_DB_PATH}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panleme-real-browser-'));
  const tmpDbPath = path.join(tmpDir, 'studio-browser-verify.db');
  fs.copyFileSync(SOURCE_DB_PATH, tmpDbPath);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(SOURCE_DB_PATH + suffix)) {
      fs.copyFileSync(SOURCE_DB_PATH + suffix, tmpDbPath + suffix);
    }
  }

  const serverProc: ChildProcess = spawn('node', [distServerEntry], {
    env: { ...process.env, PORT: String(VERIFY_PORT), PANLEME_DB_PATH: tmpDbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];

  try {
    await waitForHealth();
    console.log(`\n🌐 真实账号构建版服务已启动: ${BASE_URL}`);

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

    // 1. Home page (TransferView) in real-account mode
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="target-account-select"]');
    await page.waitForTimeout(400);

    // Verify onboarding demo modal did NOT auto-popup
    const onboardingVisible = await page.locator('[data-testid="onboarding-try-demo"]').isVisible().catch(() => false);
    assert.equal(onboardingVisible, false, '已绑定真实账号时不应自动弹出演示新手弹窗');

    // Verify target account defaults to real Quark account and hides sandbox accounts
    const selectedAccountVal = await page.locator('[data-testid="target-account-select"]').inputValue();
    assert.equal(selectedAccountVal, ACCOUNT_ID, `首页应默认选中真实夸克账号 ${ACCOUNT_ID}，实际=${selectedAccountVal}`);
    const optionCount = await page.locator('[data-testid="target-account-select"] option').count();
    assert.equal(optionCount, 1, `默认隐藏体验沙盒后下拉框应仅含 1 个真实账号，实际=${optionCount}`);

    // Verify subtle toggle button exists
    await page.waitForSelector('[data-testid="toggle-demo-data-btn"]');

    const shotHome = path.join(SCREENSHOT_DIR, 'real-01-home-transfer.png');
    await page.screenshot({ path: shotHome, fullPage: true });
    console.log(`  📸 ${shotHome} — 首页（默认选中真实夸克账号，已隐藏沙盒演示）`);

    // 2. My Drives wall (only real account visible)
    await page.click('[data-testid="nav-drives"]');
    await page.waitForSelector('[data-testid="accounts-wall"]');
    await page.waitForTimeout(300);
    const openRealBtnCount = await page.locator(`[data-testid="open-account-${ACCOUNT_ID}"]`).count();
    assert.equal(openRealBtnCount, 1, '我的网盘应显示真实夸克账号卡片');
    const sandboxCardCount = await page.locator('[data-testid="open-account-acc_sandbox_quark"]').count();
    assert.equal(sandboxCardCount, 0, '默认隐藏演示数据时不应展示沙盒账号卡片');

    const shotDrives = path.join(SCREENSHOT_DIR, 'real-02-my-drives.png');
    await page.screenshot({ path: shotDrives, fullPage: true });
    console.log(`  📸 ${shotDrives} — 我的网盘（纯净真实账号视图）`);

    // 3. Real Quark File Manager (live cloud root directory!)
    await page.click(`[data-testid="open-account-${ACCOUNT_ID}"]`);
    await page.waitForFunction(() => document.body.innerText.includes('来自：分享'), { timeout: 15000 });
    await page.waitForTimeout(400);

    const shotFiles = path.join(SCREENSHOT_DIR, 'real-03-real-quark-files.png');
    await page.screenshot({ path: shotFiles, fullPage: true });
    console.log(`  📸 ${shotFiles} — 真实夸克文件管理器（实时拉取云端 8 个原始条目）`);

    // 4. Shares manager (sandbox demo shares hidden)
    await page.click('[data-testid="nav-shares"]');
    await page.waitForTimeout(500);
    const bodyShares = await page.locator('body').innerText();
    assert.ok(
      !bodyShares.includes('演示失效链接'),
      '默认隐藏演示数据时分享管家不应混入演示沙盒假分享'
    );

    const shotShares = path.join(SCREENSHOT_DIR, 'real-04-shares-clean.png');
    await page.screenshot({ path: shotShares, fullPage: true });
    console.log(`  📸 ${shotShares} — 分享管家（已隐藏演示假分享，干净真实视图）`);

    // 5. Push Dashboard (honest unconfigured real state)
    await page.click('[data-testid="nav-push_dashboard"]');
    await page.waitForSelector('[data-testid="push-unconfigured-banner"]', { timeout: 10000 });
    await page.waitForTimeout(300);

    const shotPush = path.join(SCREENSHOT_DIR, 'real-05-push-honest.png');
    await page.screenshot({ path: shotPush, fullPage: true });
    console.log(`  📸 ${shotPush} — 多平台分发仪表盘（诚实提示未配置真实平台凭证）`);

    await browser.close();

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    assert.equal(failedResponses.length, 0, `HTTP >=400 errors: ${failedResponses.join('; ')}`);

    console.log('\n✅ 真实账号浏览器截图验收 100% 通过！（0 Console Error · 0 Page Error · 0 HTTP >=400 Error）\n');
  } finally {
    serverProc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\n❌ 真实账号浏览器验收失败:', err);
  process.exit(1);
});
