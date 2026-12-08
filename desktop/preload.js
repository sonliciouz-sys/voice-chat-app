'use strict';
// Only these explicitly selected native capabilities are exposed to web code.
// The Voicey UI cannot access Node.js, the file system or Electron internals.
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('voiceyDesktop', Object.freeze({
  enabled: true,
  getAppInfo: () => ipcRenderer.invoke('voicey:get-info'),
  getRememberedLogin: () => ipcRenderer.invoke('voicey:remembered-get'),
  setRememberedLogin: value => ipcRenderer.invoke('voicey:remembered-save', value),
  getUpdateStatus: () => ipcRenderer.invoke('voicey:updater-status'),
  checkForDesktopUpdate: () => ipcRenderer.invoke('voicey:updater-check'),
  installDesktopUpdate: () => ipcRenderer.invoke('voicey:updater-install'),
  onDesktopUpdate: fn => {if (typeof fn==='function')ipcRenderer.on('voicey:update-available', (_,release)=>fn(release));},
  onToggleMicrophone: fn => {
    if (typeof fn !== 'function') return;
    ipcRenderer.on('voicey:toggle-mic', () => fn());
  }
}));
