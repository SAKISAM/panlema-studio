// 盘了嘛工作台 (Panlema Studio) Electron Desktop Shell
// Starts the compiled 11-module backend on a free local port with SQLite
// persisted in app.getPath('userData')/panlema-studio.db, opens native window + tray.

'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const { fork } = require('node:child_process');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  shell,
  ipcMain,
  dialog,
  utilityProcess,
} = require('electron');
const otaManager = require('./otaManager.cjs');

const APP_NAME = '盘了嘛工作台';
const DEFAULT_PORT = 3005;
const HOST = '127.0.0.1';

let mainWindow = null;
let tray = null;
let serverChild = null;
let serverPort = DEFAULT_PORT;
let isQuitting = false;
let activeOtaVersion = '';

// Ensure single instance
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function checkPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, HOST);
  });
}

async function findAvailablePort(startPort = DEFAULT_PORT, maxAttempts = 50) {
  for (let i = 0; i < maxAttempts; i++) {
    const candidate = startPort + i;
    // eslint-disable-next-line no-await-in-loop
    if (await checkPortFree(candidate)) {
      return candidate;
    }
  }
  throw new Error(`在端口 ${startPort}-${startPort + maxAttempts - 1} 之间未找到空闲本地端口`);
}

function resolveRuntimePaths() {
  const appRoot = app.getAppPath();
  const resRoot = app.isPackaged ? process.resourcesPath : appRoot;
  const unpackedRoot = path.join(resRoot, 'app.asar.unpacked');

  const serverCandidates = app.isPackaged
    ? [
        path.join(unpackedRoot, 'dist-server', 'server', 'index.js'),
        path.join(appRoot, 'dist-server', 'server', 'index.js'),
        path.join(resRoot, 'dist-server', 'server', 'index.js'),
      ]
    : [
        path.join(appRoot, 'dist-server', 'server', 'index.js'),
        path.join(resRoot, 'dist-server', 'server', 'index.js'),
      ];
  const serverEntry = serverCandidates.find((p) => fs.existsSync(p)) || serverCandidates[0];

  const staticCandidates = [
    path.join(resRoot, 'dist'),
    path.join(appRoot, 'dist'),
  ];
  const staticDir =
    staticCandidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) ||
    staticCandidates.find((p) => fs.existsSync(p)) ||
    staticCandidates[0];

  const artifactsCandidates = [
    path.join(resRoot, 'artifacts'),
    path.join(appRoot, 'artifacts'),
  ];
  const artifactsDir =
    artifactsCandidates.find((p) =>
      fs.existsSync(path.join(p, 'panlema-assistant-extension.zip'))
    ) ||
    artifactsCandidates.find((p) => fs.existsSync(p)) ||
    artifactsCandidates[0];

  const extensionZipCandidates = [
    path.join(resRoot, 'artifacts', 'panlema-assistant-extension.zip'),
    path.join(artifactsDir, 'panlema-assistant-extension.zip'),
    path.join(appRoot, 'artifacts', 'panlema-assistant-extension.zip'),
  ];
  const extensionZip =
    extensionZipCandidates.find((p) => fs.existsSync(p)) || extensionZipCandidates[0];

  const iconCandidates = [
    path.join(resRoot, 'icon.png'),
    path.join(appRoot, 'desktop', 'resources', 'icon.png'),
    path.join(appRoot, 'public', 'icons', 'icon-512.png'),
  ];
  const iconPath = iconCandidates.find((p) => fs.existsSync(p)) || '';

  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  const dbPath = path.join(userDataDir, 'panlema-studio.db');

  const nodeModulesCandidates = app.isPackaged
    ? [
        path.join(unpackedRoot, 'node_modules'),
        path.join(appRoot, 'node_modules'),
        path.join(resRoot, 'node_modules'),
      ]
    : [path.join(appRoot, 'node_modules')];
  const builtinNodeModulesDir =
    nodeModulesCandidates.find((p) => fs.existsSync(p)) || nodeModulesCandidates[0];

  return {
    appRoot,
    resRoot,
    userDataDir,
    serverEntry,
    staticDir,
    artifactsDir,
    extensionZip,
    iconPath,
    dbPath,
    builtinNodeModulesDir,
  };
}

function waitForBackendHealth(port, child, getLogs, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    const onEarlyExit = (code) => {
      const logs = getLogs();
      finish(
        new Error(
          `本地后端进程提前退出 (code=${code})${logs ? `\n--- 后端日志 ---\n${logs}` : ''}`
        )
      );
    };
    if (child && typeof child.once === 'function') {
      child.once('exit', onEarlyExit);
    }

    const attempt = () => {
      if (settled) return;
      const req = http.get(
        { hostname: HOST, port, path: '/api/health', timeout: 2000 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 400) {
            if (child && typeof child.removeListener === 'function') {
              child.removeListener('exit', onEarlyExit);
            }
            finish();
            return;
          }
          retry();
        }
      );
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };

    const retry = () => {
      if (settled) return;
      if (Date.now() >= deadline) {
        const logs = getLogs();
        finish(
          new Error(
            `本地后端服务未在 ${timeoutMs / 1000} 秒内就绪 (http://${HOST}:${port})${logs ? `\n--- 后端日志 ---\n${logs}` : ''}`
          )
        );
        return;
      }
      setTimeout(attempt, 250);
    };

    attempt();
  });
}

function stopBackendServer() {
  if (!serverChild) return;
  try {
    serverChild.kill();
  } catch {
    // ignore
  }
  serverChild = null;
}

async function spawnAndVerifyBackend({ paths, serverEntry, staticDir, otaVersion }) {
  stopBackendServer();
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`找不到已编译的后端入口：${serverEntry}，请先运行 npm run build`);
  }

  serverPort = await findAvailablePort(DEFAULT_PORT);
  const env = {
    ...process.env,
    PORT: String(serverPort),
    HOST,
    PANLEMA_DB_PATH: paths.dbPath,
    PANLEMA_STATIC_DIR: staticDir,
    PANLEMA_ARTIFACTS_DIR: paths.artifactsDir,
    PANLEMA_EXTENSION_ZIP: paths.extensionZip,
    PANLEMA_SHELL_VERSION: app.getVersion(),
    ...(otaVersion ? { PANLEMA_OTA_VERSION: otaVersion } : {}),
    NODE_ENV: 'production',
  };

  // Use real writable userDataDir as cwd (never app.asar which fails chdir on packaged apps)
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    serverChild = utilityProcess.fork(serverEntry, [], {
      env,
      cwd: paths.userDataDir,
      serviceName: 'panlema-studio-backend',
      stdio: 'pipe',
    });
  } else {
    serverChild = fork(serverEntry, [], {
      execPath: process.execPath,
      cwd: paths.userDataDir,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'pipe',
    });
  }

  const recentLogs = [];
  const pushLog = (prefix, chunk) => {
    const text = String(chunk || '').trim();
    if (!text) return;
    recentLogs.push(`${prefix} ${text}`);
    if (recentLogs.length > 40) recentLogs.shift();
  };

  if (serverChild.stdout) {
    serverChild.stdout.on('data', (chunk) => {
      pushLog('[stdout]', chunk);
    });
  }
  if (serverChild.stderr) {
    serverChild.stderr.on('data', (chunk) => {
      const msg = String(chunk).trim();
      pushLog('[stderr]', msg);
      console.error('[Panlema Backend stderr]', msg);
    });
  }

  await waitForBackendHealth(serverPort, serverChild, () => recentLogs.join('\n'), 20000);
  return { port: serverPort, paths };
}

async function startBackendServer() {
  const paths = resolveRuntimePaths();
  const shellVersion = app.getVersion();

  const otaRuntime = otaManager.resolveActiveOtaRuntime({
    userDataDir: paths.userDataDir,
    shellVersion,
    builtinNodeModulesDir: paths.builtinNodeModulesDir,
  });

  if (otaRuntime.useOta) {
    try {
      otaManager.recordOtaBootAttempt(paths.userDataDir, otaRuntime.version);
      const started = await spawnAndVerifyBackend({
        paths,
        serverEntry: otaRuntime.serverEntry,
        staticDir: otaRuntime.staticDir,
        otaVersion: otaRuntime.version,
      });
      otaManager.recordOtaBootSuccess(paths.userDataDir, otaRuntime.version);
      activeOtaVersion = otaRuntime.version;
      return started;
    } catch (otaErr) {
      console.error(
        `[Panlema OTA] 热更版本 v${otaRuntime.version} 启动失败，自动回退到内置版本 v${shellVersion}:`,
        otaErr
      );
      otaManager.recordOtaBootFailure(
        paths.userDataDir,
        otaRuntime.version,
        otaErr && otaErr.message ? otaErr.message : String(otaErr)
      );
      stopBackendServer();
      activeOtaVersion = '';
    }
  }

  activeOtaVersion = '';
  return spawnAndVerifyBackend({
    paths,
    serverEntry: paths.serverEntry,
    staticDir: paths.staticDir,
    otaVersion: '',
  });
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function createMainWindow(port, iconPath) {
  const win = new BrowserWindow({
    title: `${APP_NAME} · Panlema Studio`,
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#F6F2E8',
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url) && !url.startsWith(`http://${HOST}:${port}`)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  win.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  void win.loadURL(`http://${HOST}:${port}/`);
  return win;
}

function createSystemTray(port, iconPath) {
  let trayImg = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  if (!trayImg.isEmpty()) {
    trayImg = trayImg.resize({ width: 18, height: 18 });
  }

  tray = new Tray(trayImg);
  tray.setToolTip(`${APP_NAME} (http://${HOST}:${port})`);

  const buildMenu = () =>
    Menu.buildFromTemplate([
      {
        label: `打开 ${APP_NAME}`,
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: `在默认浏览器打开 (端口 ${serverPort})`,
        click: () => {
          void shell.openExternal(`http://${HOST}:${serverPort}/`);
        },
      },
      { type: 'separator' },
      {
        label: '重启本地后端服务',
        click: async () => {
          try {
            const { port: nextPort } = await startBackendServer();
            tray.setToolTip(`${APP_NAME} (http://${HOST}:${nextPort})`);
            tray.setContextMenu(buildMenu());
            if (mainWindow) {
              void mainWindow.loadURL(`http://${HOST}:${nextPort}/`);
            }
          } catch (err) {
            dialog.showErrorBox('重启服务失败', String(err && err.message ? err.message : err));
          }
        },
      },
      { type: 'separator' },
      {
        label: `完全退出 ${APP_NAME}`,
        click: () => {
          isQuitting = true;
          stopBackendServer();
          app.quit();
        },
      },
    ]);

  tray.setContextMenu(buildMenu());
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
    }
  });
}

// Safe IPC handlers for preload bridge
ipcMain.handle('panlema:get-desktop-info', () => {
  const paths = resolveRuntimePaths();
  const shellVersion = app.getVersion();
  return {
    appName: APP_NAME,
    version: activeOtaVersion || shellVersion,
    shellVersion,
    activeVersion: activeOtaVersion || shellVersion,
    otaActive: Boolean(activeOtaVersion),
    otaSupported: true,
    platform: process.platform,
    arch: process.arch,
    port: serverPort,
    baseUrl: `http://${HOST}:${serverPort}`,
    dbPath: paths.dbPath,
  };
});

ipcMain.handle('panlema:open-external', async (_event, url) => {
  if (typeof url !== 'string' || !isSafeExternalUrl(url)) {
    return { ok: false, error: '仅允许打开 http/https 链接' };
  }
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('panlema:apply-ota-update', async (event, payload) => {
  const paths = resolveRuntimePaths();
  const shellVersion = app.getVersion();
  try {
    const result = await otaManager.applyOtaUpdate({
      userDataDir: paths.userDataDir,
      shellVersion,
      version: payload && payload.version,
      bundleUrl: payload && payload.bundleUrl,
      sha256: payload && payload.sha256,
      minShellVersion: payload && payload.minShellVersion,
      builtinNodeModulesDir: paths.builtinNodeModulesDir,
      onProgress: (progress) => {
        try {
          if (event && event.sender && !event.sender.isDestroyed()) {
            event.sender.send('panlema:ota-progress', progress);
          }
        } catch {
          // ignore progress send error
        }
      },
    });
    return { ok: true, ...result };
  } catch (err) {
    return {
      ok: false,
      error: String(err && err.message ? err.message : err || 'OTA 热更新失败'),
    };
  }
});

ipcMain.handle('panlema:relaunch-app', () => {
  isQuitting = true;
  stopBackendServer();
  app.relaunch();
  app.exit(0);
  return { ok: true };
});

app.whenReady().then(async () => {
  try {
    const { port, paths } = await startBackendServer();
    mainWindow = createMainWindow(port, paths.iconPath);
    createSystemTray(port, paths.iconPath);
  } catch (err) {
    dialog.showErrorBox(
      `${APP_NAME} 启动失败`,
      `本地后端服务启动异常：\n${String(err && err.message ? err.message : err)}`
    );
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  stopBackendServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    stopBackendServer();
    app.quit();
  }
});
