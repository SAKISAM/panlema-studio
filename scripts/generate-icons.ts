import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

function resolveChrome(): string | undefined {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

// Official Panlema ("盘了嘛") cloud silhouette + upward stepped arrow emblem
function buildPanlemaIconSvg(size: number, mode: 'rounded' | 'square' | 'circle' | 'foreground' = 'rounded'): string {
  if (mode === 'foreground') {
    // Adaptive icon foreground: safe zone centered inside 108dp canvas (transparent background)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <g transform="translate(8, 52) scale(0.41)">
    <path fill="#FFFFFF" d="M267 584C267 498 330 426 420 402C432 400 433 389 438 372C464 291 543 233 636 233C739 233 824 315 832 423C918 422 989 494 989 584C989 671 918 741 832 741H419L350 723C300 698 267 646 267 584Z"/>
    <path fill="#1769F5" d="M350 741L424 619Q433 602 452 602H536V528Q536 505 559 505H636L702 420L678 400L789 360V498L750 466L674 553Q666 564 650 564H596V636Q596 659 573 659H459L410 741Z"/>
  </g>
</svg>`;
  }

  const rx = mode === 'circle' ? 256 : mode === 'rounded' ? 112 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="panlemaBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1769F5"/>
      <stop offset="100%" stop-color="#1254CC"/>
    </linearGradient>
    <clipPath id="clipShape">
      <rect width="512" height="512" rx="${rx}"/>
    </clipPath>
  </defs>
  <g clip-path="url(#clipShape)">
    <rect width="512" height="512" fill="url(#panlemaBg)"/>
    <circle cx="412" cy="96" r="88" fill="#FFFFFF" opacity="0.08"/>
    <circle cx="96" cy="420" r="108" fill="#FFFFFF" opacity="0.06"/>
    <g transform="translate(-80, -14) scale(0.54)">
      <path fill="#FFFFFF" d="M267 584C267 498 330 426 420 402C432 400 433 389 438 372C464 291 543 233 636 233C739 233 824 315 832 423C918 422 989 494 989 584C989 671 918 741 832 741H419L350 723C300 698 267 646 267 584Z"/>
      <path fill="#1769F5" d="M350 741L424 619Q433 602 452 602H536V528Q536 505 559 505H636L702 420L678 400L789 360V498L750 466L674 553Q666 564 650 564H596V636Q596 659 573 659H459L410 741Z"/>
    </g>
  </g>
</svg>`;
}

function buildSplashHtml(width: number, height: number): string {
  const iconSize = Math.round(Math.min(width, height) * 0.24);
  const titleSize = Math.max(20, Math.round(Math.min(width, height) * 0.055));
  const subSize = Math.max(12, Math.round(Math.min(width, height) * 0.028));
  return `<!doctype html><html><body style="margin:0;padding:0;width:${width}px;height:${height}px;background:linear-gradient(160deg,#f7f8fc 0%,#eef4ff 100%);display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;overflow:hidden;">
    <div style="box-shadow:0 16px 40px rgba(23,105,245,0.22);border-radius:${Math.round(iconSize * 0.22)}px;overflow:hidden;width:${iconSize}px;height:${iconSize}px;">
      ${buildPanlemaIconSvg(iconSize, 'rounded')}
    </div>
    <div style="margin-top:${Math.round(iconSize * 0.22)}px;font-size:${titleSize}px;font-weight:800;color:#1F2437;letter-spacing:1px;">盘了嘛工作台</div>
    <div style="margin-top:8px;font-size:${subSize}px;font-weight:600;color:#64748B;">多网盘一键转链 · 广告清理 · 极速分发</div>
  </body></html>`;
}

interface IconTarget {
  out: string;
  size: number;
  mode: 'rounded' | 'square' | 'circle' | 'foreground';
}

const TARGETS: IconTarget[] = [
  { out: 'public/icons/icon-192.png', size: 192, mode: 'rounded' },
  { out: 'public/icons/icon-512.png', size: 512, mode: 'rounded' },
  { out: 'public/icons/apple-touch-icon.png', size: 180, mode: 'square' },
  { out: 'extension/icons/icon-16.png', size: 16, mode: 'rounded' },
  { out: 'extension/icons/icon-48.png', size: 48, mode: 'rounded' },
  { out: 'extension/icons/icon-128.png', size: 128, mode: 'rounded' },
  { out: 'desktop/resources/icon.png', size: 512, mode: 'rounded' },
  // Android Launcher Icons (all densities)
  { out: 'android/app/src/main/res/mipmap-mdpi/ic_launcher.png', size: 48, mode: 'rounded' },
  { out: 'android/app/src/main/res/mipmap-mdpi/ic_launcher_round.png', size: 48, mode: 'circle' },
  { out: 'android/app/src/main/res/mipmap-mdpi/ic_launcher_foreground.png', size: 108, mode: 'foreground' },
  { out: 'android/app/src/main/res/mipmap-hdpi/ic_launcher.png', size: 72, mode: 'rounded' },
  { out: 'android/app/src/main/res/mipmap-hdpi/ic_launcher_round.png', size: 72, mode: 'circle' },
  { out: 'android/app/src/main/res/mipmap-hdpi/ic_launcher_foreground.png', size: 162, mode: 'foreground' },
  { out: 'android/app/src/main/res/mipmap-xhdpi/ic_launcher.png', size: 96, mode: 'rounded' },
  { out: 'android/app/src/main/res/mipmap-xhdpi/ic_launcher_round.png', size: 96, mode: 'circle' },
  { out: 'android/app/src/main/res/mipmap-xhdpi/ic_launcher_foreground.png', size: 216, mode: 'foreground' },
  { out: 'android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png', size: 144, mode: 'rounded' },
  { out: 'android/app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png', size: 144, mode: 'circle' },
  { out: 'android/app/src/main/res/mipmap-xxhdpi/ic_launcher_foreground.png', size: 324, mode: 'foreground' },
  { out: 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', size: 192, mode: 'rounded' },
  { out: 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png', size: 192, mode: 'circle' },
  { out: 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png', size: 432, mode: 'foreground' },
];

const SPLASH_TARGETS = [
  { out: 'android/app/src/main/res/drawable/splash.png', width: 480, height: 800 },
  { out: 'android/app/src/main/res/drawable-port-mdpi/splash.png', width: 320, height: 480 },
  { out: 'android/app/src/main/res/drawable-port-hdpi/splash.png', width: 480, height: 800 },
  { out: 'android/app/src/main/res/drawable-port-xhdpi/splash.png', width: 720, height: 1280 },
  { out: 'android/app/src/main/res/drawable-port-xxhdpi/splash.png', width: 960, height: 1600 },
  { out: 'android/app/src/main/res/drawable-port-xxxhdpi/splash.png', width: 1280, height: 1920 },
  { out: 'android/app/src/main/res/drawable-land-mdpi/splash.png', width: 480, height: 320 },
  { out: 'android/app/src/main/res/drawable-land-hdpi/splash.png', width: 800, height: 480 },
  { out: 'android/app/src/main/res/drawable-land-xhdpi/splash.png', width: 1280, height: 720 },
  { out: 'android/app/src/main/res/drawable-land-xxhdpi/splash.png', width: 1600, height: 960 },
  { out: 'android/app/src/main/res/drawable-land-xxxhdpi/splash.png', width: 1920, height: 1280 },
];

async function main() {
  const executablePath = resolveChrome();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });

    for (const t of TARGETS) {
      const fullPath = path.resolve(process.cwd(), t.out);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      await page.setViewportSize({ width: t.size, height: t.size });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;width:${t.size}px;height:${t.size}px;">${buildPanlemaIconSvg(t.size, t.mode)}</body></html>`
      );
      await page.screenshot({
        path: fullPath,
        omitBackground: t.mode !== 'square',
        clip: { x: 0, y: 0, width: t.size, height: t.size },
      });
      const stat = fs.statSync(fullPath);
      console.log(`Generated ${t.out} (${t.size}x${t.size}, ${stat.size} bytes)`);
    }

    for (const s of SPLASH_TARGETS) {
      const fullPath = path.resolve(process.cwd(), s.out);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.setContent(buildSplashHtml(s.width, s.height));
      await page.screenshot({
        path: fullPath,
        clip: { x: 0, y: 0, width: s.width, height: s.height },
      });
      const stat = fs.statSync(fullPath);
      console.log(`Generated ${s.out} (${s.width}x${s.height}, ${stat.size} bytes)`);
    }

    await page.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
