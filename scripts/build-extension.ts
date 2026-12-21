import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONTENT_PLATFORM_GROUPS,
  CONTENT_PLATFORMS,
  EDITOR_TYPE_LABELS,
  POPULAR_CONTENT_PLATFORM_IDS,
  getAllPlatformMatchPatterns,
} from '../shared/syncPlatforms.js';

const ROOT = process.cwd();
const EXT_SRC = path.resolve(ROOT, 'extension');
const EXT_DIST = path.resolve(EXT_SRC, 'dist');
const ARTIFACTS_DIR = path.resolve(ROOT, 'artifacts');
const ZIP_PATH = path.resolve(ARTIFACTS_DIR, 'panlema-assistant-extension.zip');

const COPY_ITEMS = [
  'manifest.json',
  'platforms-data.js',
  'background.js',
  'sidepanel.html',
  'sidepanel.css',
  'sidepanel.js',
  'content-scripts',
  'icons',
];

function generatePlatformsDataJs(): string {
  assert.equal(CONTENT_PLATFORMS.length, 22, `Expected 22 content platforms, got ${CONTENT_PLATFORMS.length}`);
  assert.equal(CONTENT_PLATFORM_GROUPS.length, 4, `Expected 4 content platform groups, got ${CONTENT_PLATFORM_GROUPS.length}`);

  const payload = {
    groups: CONTENT_PLATFORM_GROUPS,
    platforms: CONTENT_PLATFORMS.map((p) => ({
      id: p.id,
      name: p.name,
      shortName: p.shortName,
      group: p.group,
      icon: p.icon,
      brandColor: p.brandColor,
      editorUrl: p.editorUrl,
      loginUrl: p.loginUrl,
      matchPatterns: p.matchPatterns,
      cookieDomains: p.cookieDomains,
      authCookieNames: p.authCookieNames,
      editorType: p.editorType,
      popular: p.popular,
      fallbackHint: p.fallbackHint,
      selectors: p.selectors,
    })),
    popularIds: POPULAR_CONTENT_PLATFORM_IDS,
    editorTypeLabels: EDITOR_TYPE_LABELS,
  };

  return [
    '// Auto-generated from shared/syncPlatforms.ts — Single Source of Truth (22 platforms)',
    '// Do not edit manually; run `npm run build:extension` to regenerate.',
    '(function (root) {',
    `  root.PANLEMA_SYNC_DATA = ${JSON.stringify(payload, null, 2)};`,
    "})(typeof globalThis !== 'undefined' ? globalThis : self);",
    '',
  ].join('\n');
}

function copyRecursive(src: string, dest: string) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function validateManifest(distDir: string) {
  const manifestFile = path.join(distDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestFile), 'Missing extension/dist/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf-8'));

  assert.equal(manifest.manifest_version, 3, 'manifest_version must be 3');
  assert.ok(manifest.name && manifest.version, 'manifest must have name and version');
  assert.ok(manifest.side_panel?.default_path, 'manifest must define side_panel.default_path');
  assert.ok(manifest.background?.service_worker, 'manifest must define background.service_worker');

  // Verify all 22 platforms' matchPatterns are covered in both host_permissions and content_scripts.matches
  const hostPerms = new Set<string>(manifest.host_permissions || []);
  const csMatches = new Set<string>(
    (manifest.content_scripts || []).flatMap((cs: any) => cs.matches || [])
  );

  for (const pattern of getAllPlatformMatchPatterns()) {
    assert.ok(hostPerms.has(pattern), `manifest.host_permissions missing platform pattern: ${pattern}`);
    assert.ok(csMatches.has(pattern), `manifest.content_scripts.matches missing platform pattern: ${pattern}`);
  }

  const requiredFiles = [
    manifest.side_panel.default_path,
    manifest.background.service_worker,
    'platforms-data.js',
    ...Object.values(manifest.icons || {}),
    ...(manifest.content_scripts || []).flatMap((cs: any) => cs.js || []),
  ] as string[];

  for (const rel of requiredFiles) {
    const full = path.join(distDir, rel);
    assert.ok(fs.existsSync(full), `Referenced extension file missing: ${rel}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size > 0, `Referenced extension file is empty: ${rel}`);
  }

  return manifest;
}

function main() {
  console.log('\n📦 开始构建 盘了嘛助手 (Panlema Assistant) Chrome / Edge (MV3) 开源浏览器插件（22 平台版）...\n');

  // 0. Sync Single Source of Truth -> extension/platforms-data.js
  const generatedJs = generatePlatformsDataJs();
  fs.writeFileSync(path.join(EXT_SRC, 'platforms-data.js'), generatedJs, 'utf-8');

  // 1. Clean and copy into extension/dist
  fs.rmSync(EXT_DIST, { recursive: true, force: true });
  fs.mkdirSync(EXT_DIST, { recursive: true });

  for (const item of COPY_ITEMS) {
    const src = path.join(EXT_SRC, item);
    assert.ok(fs.existsSync(src), `Missing extension source: ${src}`);
    copyRecursive(src, path.join(EXT_DIST, item));
  }

  // 2. Validate MV3 manifest, 22-platform domain coverage, and all assets
  const manifest = validateManifest(EXT_DIST);

  // 3. Package artifacts/panlema-assistant-extension.zip
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  if (fs.existsSync(ZIP_PATH)) {
    fs.unlinkSync(ZIP_PATH);
  }

  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path '${EXT_DIST}\\*' -DestinationPath '${ZIP_PATH}' -Force`,
      ],
      { stdio: 'pipe' }
    );
  } else {
    execFileSync('zip', ['-r', '-q', ZIP_PATH, '.'], { cwd: EXT_DIST });
  }

  assert.ok(fs.existsSync(ZIP_PATH), 'Failed to create artifacts/panlema-assistant-extension.zip');
  const zipStat = fs.statSync(ZIP_PATH);
  assert.ok(zipStat.size > 1000, `Extension zip looks too small (${zipStat.size} bytes)`);

  // Verify zip integrity on POSIX
  if (process.platform !== 'win32') {
    execFileSync('unzip', ['-t', ZIP_PATH], { stdio: 'pipe' });
  }

  console.log(`✅ 单一数据源同步完成: shared/syncPlatforms.ts -> extension/platforms-data.js (${CONTENT_PLATFORMS.length} 个平台 / ${CONTENT_PLATFORM_GROUPS.length} 大分组)`);
  console.log(`✅ 插件构建目录: ${EXT_DIST}`);
  console.log(`✅ 插件离线压缩包: ${ZIP_PATH} (${(zipStat.size / 1024).toFixed(1)} KB)`);
  console.log(`✅ Manifest 校验通过: ${manifest.name} v${manifest.version} (MV${manifest.manifest_version})\n`);
}

main();
