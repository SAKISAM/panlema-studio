/**
 * 盘了嘛工作台 (Panlema Studio) Electron OTA Bundle Builder
 * Packages built `dist/` + `dist-server/` into `artifacts/panlema-ota-v<version>.tar.gz`,
 * calculates exact SHA-256 checksum, and prints the ready-to-publish `app-version.json` `ota` snippet.
 *
 * Usage:
 *   npm run build && npm run build:ota
 *   tsx scripts/build-ota-bundle.ts --version 1.0.2 --min-shell 1.0.1 --base-url https://panlama.com/ota
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const otaManager = require('../desktop/otaManager.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = '1';
      }
    }
  }
  return args;
}

function collectFilesRecursive(
  baseDir: string,
  prefixInArchive: string,
  out: Array<{ name: string; content: Buffer }>
) {
  const entries = fs.readdirSync(baseDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const fullPath = path.join(baseDir, entry.name);
    const archivePath = `${prefixInArchive}/${entry.name}`;
    if (entry.isDirectory()) {
      collectFilesRecursive(fullPath, archivePath, out);
    } else if (entry.isFile()) {
      out.push({ name: archivePath, content: fs.readFileSync(fullPath) });
    }
  }
}

function main() {
  const cli = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = String(cli.version || pkg.version || '1.0.1').trim().replace(/^[vV]/, '');
  const minShellVersion = String(cli['min-shell'] || cli.minShell || '1.0.1').trim().replace(/^[vV]/, '');
  const baseUrl = String(cli['base-url'] || cli.baseUrl || 'https://panlama.com/ota').replace(/\/+$/, '');

  const distDir = path.join(ROOT, 'dist');
  const distServerDir = path.join(ROOT, 'dist-server');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('找不到 dist/index.html，请先执行 npm run build');
  }
  if (!fs.existsSync(path.join(distServerDir, 'server', 'index.js'))) {
    throw new Error('找不到 dist-server/server/index.js，请先执行 npm run build');
  }

  const entries: Array<{ name: string; content: Buffer }> = [];
  collectFilesRecursive(distDir, 'dist', entries);
  collectFilesRecursive(distServerDir, 'dist-server', entries);

  entries.push({
    name: 'package.json',
    content: Buffer.from(
      JSON.stringify({ name: 'panlema-studio-ota', version, private: true, type: 'module' }, null, 2),
      'utf8'
    ),
  });

  entries.push({
    name: 'meta.json',
    content: Buffer.from(
      JSON.stringify(
        {
          version,
          minShellVersion,
          builtAt: new Date().toISOString(),
          fileCount: entries.length + 1,
        },
        null,
        2
      ),
      'utf8'
    ),
  });

  const gzBuffer: Buffer = otaManager.buildTarGzFromEntries(entries);
  const sha256: string = otaManager.sha256Buffer(gzBuffer);

  const outDir = path.join(ROOT, 'artifacts');
  fs.mkdirSync(outDir, { recursive: true });
  const fileName = `panlema-ota-v${version}.tar.gz`;
  const outPath = path.join(outDir, fileName);
  fs.writeFileSync(outPath, gzBuffer);

  const otaSnippet = {
    version,
    bundleUrl: `${baseUrl}/${fileName}`,
    sha256,
    minShellVersion,
    sizeBytes: gzBuffer.length,
  };

  const manifestSnippetPath = path.join(outDir, `ota-manifest-v${version}.json`);
  fs.writeFileSync(manifestSnippetPath, JSON.stringify({ ota: otaSnippet }, null, 2), 'utf8');

  console.log(`\n✅ OTA 热更新资源包已生成：${outPath}`);
  console.log(`   - 包含文件数：${entries.length}`);
  console.log(`   - 包体积：${(gzBuffer.length / 1024).toFixed(1)} KB (${gzBuffer.length} bytes)`);
  console.log(`   - SHA-256：${sha256}`);
  console.log(`   - 清单片段已保存：${manifestSnippetPath}`);
  console.log('\n📋 可直接写入 app-version.json 的 ota 字段：');
  console.log(JSON.stringify({ ota: otaSnippet }, null, 2));
}

main();
