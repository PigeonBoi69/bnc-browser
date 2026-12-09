'use strict';
const { contextBridge, ipcRenderer } = require('electron');
try { require('electron-chrome-extensions/browser-action').injectBrowserAction(); } catch (e) { console.error('browser-action', e.message); }
contextBridge.exposeInMainWorld('ui', {
  cmd: (name, arg) => ipcRenderer.invoke('ui:cmd', name, arg),
  suggest: text => ipcRenderer.invoke('ui:suggest', text),
  ready: () => ipcRenderer.invoke('ui:ready'),
  on: (channel, cb) => {
    if (!['state', 'ask-rename-group', 'open-find', 'focus-address', 'edit-bookmark', 'open-tabsearch'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, v) => cb(v));
  },
});
