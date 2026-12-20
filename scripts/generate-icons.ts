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

// Official Panleme ("盘了嘛") cloud silhouette + upward stepped arrow emblem
function buildPanlemeIconSvg(size: number, rounded = true): string {
  const rx = rounded ? 112 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="panlemeBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1769F5"/>
      <stop offset="100%" stop-color="#1254CC"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#panlemeBg)"/>
  <circle cx="412" cy="96" r="88" fill="#FFFFFF" opacity="0.08"/>
  <circle cx="96" cy="420" r="108" fill="#FFFFFF" opacity="0.06"/>
  <g transform="translate(-80, -14) scale(0.54)">
    <path fill="#FFFFFF" d="M267 584C267 498 330 426 420 402C432 400 433 389 438 372C464 291 543 233 636 233C739 233 824 315 832 423C918 422 989 494 989 584C989 671 918 741 832 741H419L350 723C300 698 267 646 267 584Z"/>
    <path fill="#1769F5" d="M350 741L424 619Q433 602 452 602H536V528Q536 505 559 505H636L702 420L678 400L789 360V498L750 466L674 553Q666 564 650 564H596V636Q596 659 573 659H459L410 741Z"/>
  </g>
</svg>`;
}

const TARGETS = [
  { out: 'public/icons/icon-192.png', size: 192, rounded: true },
  { out: 'public/icons/icon-512.png', size: 512, rounded: true },
  { out: 'public/icons/apple-touch-icon.png', size: 180, rounded: false },
  { out: 'extension/icons/icon-16.png', size: 16, rounded: true },
  { out: 'extension/icons/icon-48.png', size: 48, rounded: true },
  { out: 'extension/icons/icon-128.png', size: 128, rounded: true },
  { out: 'desktop/resources/icon.png', size: 512, rounded: true },
];

async function main() {
  const executablePath = resolveChrome();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  try {
    for (const t of TARGETS) {
      const fullPath = path.resolve(process.cwd(), t.out);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      const page = await browser.newPage({
        viewport: { width: t.size, height: t.size },
        deviceScaleFactor: 1,
      });
      await page.setContent(
        `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;width:${t.size}px;height:${t.size}px;">${buildPanlemeIconSvg(t.size, t.rounded)}</body></html>`
      );
      await page.screenshot({
        path: fullPath,
        omitBackground: t.rounded,
        clip: { x: 0, y: 0, width: t.size, height: t.size },
      });
      await page.close();
      const stat = fs.statSync(fullPath);
      console.log(`Generated ${t.out} (${t.size}x${t.size}, ${stat.size} bytes)`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
