'use strict';
// Web pages get nothing. Only bnc:// pages (settings, new tab, ...) get a bridge,
// and the main process checks the sender again on every call.
const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'bnc:') {
  contextBridge.exposeInMainWorld('bnc', { call: (name, arg) => ipcRenderer.invoke('page', name, arg) });
}
