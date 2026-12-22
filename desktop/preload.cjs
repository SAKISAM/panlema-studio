// 盘了嘛工作台 (Panlema Studio) Electron Preload Bridge
// Exposes minimal, validated desktop capabilities to the renderer.

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('panlemaDesktop', {
  isDesktop: true,
  platform: process.platform,
  getDesktopInfo: () => ipcRenderer.invoke('panlema:get-desktop-info'),
  openExternal: (url) => ipcRenderer.invoke('panlema:open-external', String(url || '')),
  applyOtaUpdate: (payload) => ipcRenderer.invoke('panlema:apply-ota-update', payload),
  onOtaProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event, progress) => listener(progress);
    ipcRenderer.on('panlema:ota-progress', handler);
    return () => ipcRenderer.removeListener('panlema:ota-progress', handler);
  },
  relaunchApp: () => ipcRenderer.invoke('panlema:relaunch-app'),
});
