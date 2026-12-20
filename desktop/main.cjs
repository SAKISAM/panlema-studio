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

const APP_NAME = '盘了嘛工作台';
const DEFAULT_PORT = 3005;
const HOST = '127.0.0.1';

let mainWindow = null;
let tray = null;
let serverChild = null;
let serverPort = DEFAULT_PORT;
let isQuitting = false;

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

async function startBackendServer() {
  stopBackendServer();
  const paths = resolveRuntimePaths();
  if (!fs.existsSync(paths.serverEntry)) {
    throw new Error(`找不到已编译的后端入口：${paths.serverEntry}，请先运行 npm run build`);
  }

  serverPort = await findAvailablePort(DEFAULT_PORT);
  const env = {
    ...process.env,
    PORT: String(serverPort),
    HOST,
    PANLEMA_DB_PATH: paths.dbPath,
    PANLEMA_STATIC_DIR: paths.staticDir,
    PANLEMA_ARTIFACTS_DIR: paths.artifactsDir,
    PANLEMA_EXTENSION_ZIP: paths.extensionZip,
    NODE_ENV: 'production',
  };

  // Use real writable userDataDir as cwd (never app.asar which fails chdir on packaged apps)
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    serverChild = utilityProcess.fork(paths.serverEntry, [], {
      env,
      cwd: paths.userDataDir,
      serviceName: 'panlema-studio-backend',
      stdio: 'pipe',
    });
  } else {
    serverChild = fork(paths.serverEntry, [], {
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
  return {
    appName: APP_NAME,
    version: app.getVersion(),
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
