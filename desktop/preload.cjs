// 盘了嘛工作台 (Panleme Studio) Electron Preload Bridge
// Exposes minimal, validated desktop capabilities to the renderer.

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('panlemeDesktop', {
  isDesktop: true,
  platform: process.platform,
  getDesktopInfo: () => ipcRenderer.invoke('panleme:get-desktop-info'),
  openExternal: (url) => ipcRenderer.invoke('panleme:open-external', String(url || '')),
});
