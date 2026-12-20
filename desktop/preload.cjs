// 盘了嘛工作台 (Panlema Studio) Electron Preload Bridge
// Exposes minimal, validated desktop capabilities to the renderer.

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('panlemaDesktop', {
  isDesktop: true,
  platform: process.platform,
  getDesktopInfo: () => ipcRenderer.invoke('panlema:get-desktop-info'),
  openExternal: (url) => ipcRenderer.invoke('panlema:open-external', String(url || '')),
});
