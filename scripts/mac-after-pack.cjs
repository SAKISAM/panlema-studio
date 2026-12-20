// 盘了嘛工作台 (Panlema Studio) macOS afterPack ad-hoc signing & verification hook
// Performs inside-out recursive ad-hoc signing when no Apple Developer certificate
// (CSC_LINK) is configured, then strictly verifies the resulting bundle so broken
// linker-signed Electron signatures can never ship in a DMG.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const MACHO_MAGICS = new Set([
  0xfeedface, // MH_MAGIC
  0xcefaedfe, // MH_CIGAM
  0xfeedfacf, // MH_MAGIC_64
  0xcffaedfe, // MH_CIGAM_64
  0xcafebabe, // FAT_MAGIC
  0xbebafeca, // FAT_CIGAM
]);

function isMachOBinary(filePath) {
  let fd;
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size < 4) return false;
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
    if (bytesRead < 4) return false;
    const magic = buf.readUInt32BE(0);
    return MACHO_MAGICS.has(magic);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function pathDepth(p) {
  return p.split(path.sep).length;
}

function runCommand(cmd, args, options = {}) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
  } catch (err) {
    const stdout = err && err.stdout ? String(err.stdout).trim() : '';
    const stderr = err && err.stderr ? String(err.stderr).trim() : '';
    const details = [stdout, stderr].filter(Boolean).join('\n');
    throw new Error(
      `[mac-after-pack] Command failed: ${cmd} ${args.join(' ')}${details ? `\n${details}` : ''}`
    );
  }
}

function collectSignTargets(appPath) {
  const leafBinaries = [];
  const nestedBundles = [];
  const nestedFrameworks = [];
  const nestedApps = [];

  const isFrameworkMainBinary = (fullPath) => {
    // e.g. .../Foo.framework/Versions/A/Foo
    const parts = fullPath.split(path.sep);
    const fileName = parts[parts.length - 1];
    let fwIdx = -1;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i].endsWith('.framework')) {
        fwIdx = i;
        break;
      }
    }
    if (fwIdx === -1) return false;
    const fwName = parts[fwIdx].slice(0, -'.framework'.length);
    return (
      fileName === fwName &&
      parts.length === fwIdx + 4 &&
      parts[fwIdx + 1] === 'Versions'
    );
  };

  const isAppMainBinary = (fullPath) => {
    // e.g. .../Something.app/Contents/MacOS/<binary>
    const parent = path.basename(path.dirname(fullPath));
    const grandParent = path.basename(path.dirname(path.dirname(fullPath)));
    return parent === 'MacOS' && grandParent === 'Contents';
  };

  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (entry.name === '_CodeSignature') continue;

        if (entry.name.endsWith('.app')) {
          nestedApps.push(fullPath);
          walk(fullPath);
        } else if (entry.name.endsWith('.framework')) {
          nestedFrameworks.push(fullPath);
          walk(fullPath);
        } else if (entry.name.endsWith('.xpc') || entry.name.endsWith('.plugin')) {
          nestedBundles.push(fullPath);
          walk(fullPath);
        } else {
          walk(fullPath);
        }
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        const isNativeLib =
          lower.endsWith('.dylib') || lower.endsWith('.so') || lower.endsWith('.node');

        if (isNativeLib) {
          leafBinaries.push(fullPath);
        } else if (
          !isAppMainBinary(fullPath) &&
          !isFrameworkMainBinary(fullPath) &&
          isMachOBinary(fullPath)
        ) {
          // Standalone Mach-O executables inside frameworks (e.g. chrome_crashpad_handler, ShipIt)
          leafBinaries.push(fullPath);
        }
      }
    }
  };

  walk(path.join(appPath, 'Contents', 'Frameworks'));
  walk(path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked'));

  const sortDeepestFirst = (a, b) => pathDepth(b) - pathDepth(a) || a.localeCompare(b);
  leafBinaries.sort(sortDeepestFirst);
  nestedBundles.sort(sortDeepestFirst);
  nestedFrameworks.sort(sortDeepestFirst);
  nestedApps.sort(sortDeepestFirst);

  return { leafBinaries, nestedBundles, nestedFrameworks, nestedApps };
}

function adhocSign(targetPath, extraArgs = []) {
  runCommand('codesign', ['--force', '--sign', '-', '--timestamp=none', ...extraArgs, targetPath]);
}

function resolveAppBundlePath(context) {
  const productFilename =
    context &&
    context.packager &&
    context.packager.appInfo &&
    context.packager.appInfo.productFilename;

  if (productFilename) {
    const expected = path.join(context.appOutDir, `${productFilename}.app`);
    if (fs.existsSync(expected)) return expected;
  }

  const entries = fs.readdirSync(context.appOutDir, { withFileTypes: true });
  const appDir = entries.find((e) => e.isDirectory() && e.name.endsWith('.app'));
  if (!appDir) {
    throw new Error(`[mac-after-pack] No .app bundle found in ${context.appOutDir}`);
  }
  return path.join(context.appOutDir, appDir.name);
}

/**
 * electron-builder afterPack hook
 * @param {import('electron-builder').AfterPackContext} context
 */
async function afterPack(context) {
  if (!context || context.electronPlatformName !== 'darwin') {
    return;
  }

  if (process.env.CSC_LINK && process.env.CSC_LINK.trim()) {
    console.log(
      '[mac-after-pack] CSC_LINK detected — skipping local ad-hoc signing so electron-builder signs with Apple Developer certificate.'
    );
    return;
  }

  const appPath = resolveAppBundlePath(context);
  const bundleId =
    (context.packager && context.packager.appInfo && context.packager.appInfo.id) ||
    'cn.panlema.studio';

  console.log(`[mac-after-pack] Starting inside-out ad-hoc signing for ${appPath} (id=${bundleId})`);

  // 1. Strip any macOS extended attributes / Finder detritus before signing
  runCommand('xattr', ['-cr', appPath]);

  // 2. Collect nested signable artifacts inside-out
  const { leafBinaries, nestedBundles, nestedFrameworks, nestedApps } = collectSignTargets(appPath);

  console.log(
    `[mac-after-pack] Targets: ${leafBinaries.length} leaf binaries, ${nestedBundles.length} nested bundles, ${nestedFrameworks.length} frameworks, ${nestedApps.length} helper apps`
  );

  // 3. Sign inside-out: leaf Mach-O binaries/dylibs -> nested bundles -> frameworks -> helper apps -> main app
  for (const binPath of leafBinaries) {
    adhocSign(binPath);
  }
  for (const bundlePath of nestedBundles) {
    adhocSign(bundlePath);
  }
  for (const fwPath of nestedFrameworks) {
    adhocSign(fwPath);
  }
  for (const helperAppPath of nestedApps) {
    adhocSign(helperAppPath);
  }

  // 4. Sign the main .app bundle with explicit bundle identifier (binds Info.plist & seals Resources)
  adhocSign(appPath, ['--identifier', bundleId]);

  // 5. Immediately verify deep & strict integrity — fail build if anything is invalid
  const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], {
    encoding: 'utf8',
  });
  const verifyOut = `${verify.stdout || ''}\n${verify.stderr || ''}`.trim();
  if (verify.status !== 0) {
    throw new Error(
      `[mac-after-pack] codesign --verify failed (exit=${verify.status}):\n${verifyOut}`
    );
  }
  if (verifyOut) {
    console.log(`[mac-after-pack] codesign --verify:\n${verifyOut}`);
  }

  // 6. Inspect signature metadata (codesign -dv writes to stderr)
  const inspect = spawnSync('codesign', ['-dv', '--verbose=2', appPath], {
    encoding: 'utf8',
  });
  const detailOut = `${inspect.stdout || ''}\n${inspect.stderr || ''}`.trim();
  if (inspect.status !== 0) {
    throw new Error(
      `[mac-after-pack] codesign -dv failed (exit=${inspect.status}):\n${detailOut}`
    );
  }

  console.log(`[mac-after-pack] codesign -dv:\n${detailOut}`);

  if (!detailOut.includes(`Identifier=${bundleId}`)) {
    throw new Error(
      `[mac-after-pack] Signature identifier mismatch: expected Identifier=${bundleId}`
    );
  }
  if (detailOut.includes('Info.plist=not bound') || !/Info\.plist entries=\d+/.test(detailOut)) {
    throw new Error('[mac-after-pack] Signature verification failed: Info.plist is not bound!');
  }
  if (
    detailOut.includes('Sealed Resources=none') ||
    !/Sealed Resources version=\d+/.test(detailOut)
  ) {
    throw new Error('[mac-after-pack] Signature verification failed: Sealed Resources are missing!');
  }

  console.log(`[mac-after-pack] ✅ Verified valid ad-hoc signature for ${path.basename(appPath)}`);
}

module.exports = afterPack;
module.exports.default = afterPack;
