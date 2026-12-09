'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const {
  app, BrowserWindow, WebContentsView, session, protocol, ipcMain, Menu, dialog, shell, net,
  safeStorage, clipboard, nativeImage,
} = require('electron');
const { Store } = require('./lib/store');
const urls = require('./lib/urls');
const mem = require('./lib/memory');
const nextcloud = require('./lib/nextcloud');
const importers = require('./lib/importers');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const upd = require('./lib/update');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

// ---------- start-up that must happen before the app is ready -------------

const TEST = !!process.env.BNC_TEST;            // tests use their own data folder
if (process.env.BNC_USER_DATA) app.setPath('userData', process.env.BNC_USER_DATA);
// The portable exe keeps its data in a folder next to itself, so it can live on a USB stick.
else if (process.env.PORTABLE_EXECUTABLE_DIR) app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'BNC Browser Data'));

const DEFAULTS = {
  searchUrl: 'https://search.bncplayer.com/search?q={q}',
  suggestUrl: 'https://search.bncplayer.com/suggest?q={q}',
  tabLayout: 'horizontal',
  bookmarksBar: true,
  memoryCapMb: 0,
  sendGpc: true,
  restoreSession: true,
  nextcloud: { url: '', user: '', pass: '' },       // pass is encrypted with Windows DPAPI
  vaultwardenUrl: '',
  sitePermissions: {},
  pins: [],
  adBlock: true,
  autoUpdate: true,
  extOff: [],                 // extension folders the user switched off
  extGone: [],                // extension folders to delete at the next start
  adAllow: [],                // sites where the blocker is paused
  certAllow: {},              // host -> certificate fingerprint accepted by the user
};
const settings = new Store(path.join(app.getPath('userData'), 'settings.json'), DEFAULTS);
const S = settings.data;

// Per-process JS heap ceiling derived from the memory cap; needs a restart to change.
const heapMb = mem.heapFlagMb(S.memoryCapMb);
if (heapMb) app.commandLine.appendSwitch('js-flags', `--max-old-space-size=${heapMb}`);
app.commandLine.appendSwitch('enable-features', 'WebUIDarkMode');
protocol.registerSchemesAsPrivileged([
  { scheme: 'bnc', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

if (!TEST && !app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------- data ------------------------------------------------------------

const dataFile = n => path.join(app.getPath('userData'), n);
const bookmarks = new Store(dataFile('bookmarks.json'), { items: [] });          // {id,title,url,folder,added}
const history = new Store(dataFile('history.json'), { items: [] });              // {url,title,last,count}
const downloads = new Store(dataFile('downloads.json'), { items: [] });
const iconStore = new Store(dataFile('icons.json'), { hosts: {}, fail: {} });      // host -> data: URL
const sessionFile = new Store(dataFile('session.json'), { tabs: [], groups: [], active: null });

const GROUP_COLORS = ['blue', 'cyan', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey'];
let win = null, chrome = null, ses = null, extensions = null;
let tabs = [];                  // see makeTab
let groups = [];                // {id,name,color,collapsed}
let activeId = null;
let nextId = 1;
let overlay = false;
let findState = { text: '', active: false, matches: 0, ordinal: 0 };
let notice = null;
let memoryInfo = { total: 0, cap: 0 };
const lastCert = {};            // host -> fingerprint of the last rejected certificate
const closedStack = [];         // for reopen closed tab

const uid = () => nextId++;
const searchUrl = () => S.searchUrl || DEFAULTS.searchUrl;

// ---------- layout -----------------------------------------------------------

const TABSTRIP_H = 38, TOOLBAR_H = 42, BMBAR_H = 30, SIDEBAR_W = 236;
function layoutMetrics() {
  const vertical = S.tabLayout === 'vertical';
  const bm = (S.bookmarksBar ? BMBAR_H : 0) + (findState.active ? 36 : 0) + (notice ? 30 : 0);
  return vertical
    ? { top: TOOLBAR_H + bm, left: SIDEBAR_W, overlayH: TOOLBAR_H }
    : { top: TABSTRIP_H + TOOLBAR_H + bm, left: 0, overlayH: TABSTRIP_H };
}

function layout() {
  if (!win) return;
  const [w, h] = win.getContentSize();
  chrome.setBounds({ x: 0, y: 0, width: w, height: h });
  const m = layoutMetrics();
  const t = activeTab();
  if (t && t.view) t.view.setBounds({ x: m.left, y: m.top, width: Math.max(0, w - m.left), height: Math.max(0, h - m.top) });
  try { win.setTitleBarOverlay({ color: '#0b0d0f', symbolColor: '#dfe5ea', height: m.overlayH }); } catch {}
}

// ---------- tabs ---------------------------------------------------------------

const activeTab = () => tabs.find(t => t.id === activeId) || null;
const tabById = id => tabs.find(t => t.id === id) || null;

function makeTab(url, opts = {}) {
  const t = {
    id: uid(), url: url || 'bnc://newtab', title: '', favicon: '', groupId: opts.groupId || null,
    pinned: !!opts.pinned, view: null, lastActive: Date.now(), loading: false, audible: false,
    discarded: false, canBack: false, canForward: false, zoom: 0,
  };
  return t;
}

function ensureView(t) {
  if (t.view) return t.view;
  const view = new WebContentsView({
    webPreferences: {
      session: ses, preload: path.join(__dirname, 'preload-page.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true,
    },
  });
  view.setBackgroundColor('#0b0d0f');
  t.view = view; t.discarded = false;
  wireContents(t, view.webContents);
  if (extensions && win) extensions.addTab(view.webContents, win);
  view.webContents.setZoomLevel(t.zoom || 0);
  view.webContents.loadURL(t.url).catch(() => {});
  return view;
}

function wireContents(t, wc) {
  const upd = () => { t.canBack = wc.navigationHistory.canGoBack(); t.canForward = wc.navigationHistory.canGoForward(); push(); };
  wc.on('page-title-updated', (_e, title) => { t.title = title; recordHistory(t); push(); });
  wc.on('page-favicon-updated', (_e, icons) => { t.favicon = icons[0] || ''; rememberIcon(t); push(); });
  wc.on('did-start-loading', () => { t.loading = true; push(); });
  wc.on('did-stop-loading', () => { t.loading = false; upd(); });
  wc.on('did-navigate', (_e, rawUrl) => {
    const url = rawUrl.replace(/^(bnc:\/\/[a-z]+)\/$/, '$1');
    if (/^bnc:\/\/error/.test(url) && t.failed) t.url = t.failed;       // keep showing the address that failed
    else { t.url = url; t.failed = null; t.title = ''; t.favicon = ''; recordHistory(t); }
    upd(); saveSession();
  });
  wc.on('did-start-navigation', (_e, _url, inPlace, isMain) => { if (isMain && !inPlace) { t.blocked = 0; push(); } });
  wc.on('did-fail-load', (_e, code, desc, failedUrl, isMain) => {
    if (!isMain || code === -3 || /^bnc:/i.test(failedUrl)) return;     // -3 = the user moved on
    t.failed = failedUrl;
    wc.loadURL(`bnc://error?code=${code}&desc=${encodeURIComponent(desc)}&url=${encodeURIComponent(failedUrl)}`).catch(() => {});
  });
  wc.on('certificate-error', (e, url, error, cert, cb) => {
    const h = urls.hostOf(url);
    if (S.certAllow[h] && S.certAllow[h] === cert.fingerprint) { e.preventDefault(); cb(true); return; }
    lastCert[h] = cert.fingerprint;
    cb(false);
  });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) { t.url = url; upd(); saveSession(); } });
  wc.on('console-message', (e, lv, msg, line, src) => {
    const d = e && e.message !== undefined ? e : { level: lv, message: msg, sourceId: src };
    if (/^chrome-extension:/.test(String(d.sourceId || '')) && (d.level === 'error' || d.level === 'warning' || d.level >= 2)) {
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'extension.log'), `${new Date().toISOString()} PAGE ${String(d.message).slice(0, 600).replace(/\s+/g, ' ')}
`); } catch {}
    }
  });
  wc.on('audio-state-changed', () => { t.audible = wc.isCurrentlyAudible(); if (t.audible) t.mediaSeen = Date.now(); push(); });
  wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { t.title = 'This tab crashed'; push(); } });
  wc.on('found-in-page', (_e, r) => { if (t.id === activeId) { findState.matches = r.matches; findState.ordinal = r.activeMatchOrdinal; push(); } });
  wc.on('enter-html-full-screen', () => { if (t.id === activeId) { win.setFullScreen(true); t.view.setBounds(fullBounds()); chromeHidden(true); } });
  wc.on('leave-html-full-screen', () => { win.setFullScreen(false); chromeHidden(false); layout(); });
  wc.on('before-input-event', (e, input) => { if (shortcut(input)) e.preventDefault(); });
  wc.on('context-menu', (_e, p) => pageMenu(t, wc, p));
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (/^(https?|bnc):/i.test(url)) openTab(url, { background: disposition === 'background-tab', groupId: t.groupId, afterId: t.id });
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (/^(javascript|data):/i.test(url) && !/^data:image\//i.test(url)) e.preventDefault();
  });
}

function fullBounds() { const [w, h] = win.getContentSize(); return { x: 0, y: 0, width: w, height: h }; }
function chromeHidden(h) { chrome.setVisible(!h); }

function attachActive() {
  const t = activeTab();
  for (const o of tabs) if (o !== t && o.view && o.attached) { win.contentView.removeChildView(o.view); o.attached = false; }
  if (t) {
    const v = ensureView(t);
    // Re-adding an attached view moves it to the front, which is how the page comes back over the interface layer after an overlay closes.
    if (!t.attached || !overlay) { win.contentView.addChildView(v); t.attached = true; }
    t.lastActive = Date.now();
    if (extensions) { try { extensions.selectTab(v.webContents); } catch {} }
    layout();
    // The chrome view sits under the pages; bring it forward only for overlays.
    if (overlay) win.contentView.addChildView(chrome);
    if (!/^bnc:\/\/newtab/.test(t.url)) v.webContents.focus();
  }
  push();
}

function openTab(url, opts = {}) {
  const t = makeTab(url, opts);
  let idx = tabs.length;
  const after = opts.afterId && tabs.findIndex(x => x.id === opts.afterId);
  if (after >= 0 && after != null) idx = after + 1;
  // Keep a group's tabs together.
  if (t.groupId) { const last = tabs.map(x => x.groupId).lastIndexOf(t.groupId); if (last >= 0 && !(after >= 0)) idx = last + 1; }
  tabs.splice(idx, 0, t);
  if (!opts.background) { activeId = t.id; attachActive(); } else push();
  saveSession();
  return t;
}

function closeTab(id) {
  const i = tabs.findIndex(t => t.id === id);
  if (i < 0) return;
  const t = tabs[i];
  if (t.url && t.url !== 'bnc://newtab') closedStack.push({ url: t.url, title: t.title, groupId: t.groupId });
  if (closedStack.length > 20) closedStack.shift();
  if (t.view) { if (t.attached) win.contentView.removeChildView(t.view); try { t.view.webContents.close(); } catch {} }
  tabs.splice(i, 1);
  pruneGroups();
  if (activeId === id) {
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (!next) { openTab('bnc://newtab'); return; }
    activeId = next.id;
    attachActive();
  } else push();
  saveSession();
}

function activate(id) {
  const t = tabById(id);
  if (!t) return;
  if (t.groupId) { const g = groups.find(g => g.id === t.groupId); if (g && g.collapsed) g.collapsed = false; }
  activeId = id;
  findState = { text: '', active: false, matches: 0, ordinal: 0 };
  attachActive();
  saveSession();
}

function discardTab(t) {
  if (!t.view || t.id === activeId) return false;
  if (t.attached) { win.contentView.removeChildView(t.view); t.attached = false; }
  try { t.view.webContents.close(); } catch {}
  t.view = null; t.discarded = true; t.audible = false; t.loading = false;
  return true;
}

function pruneGroups() {
  const used = new Set(tabs.map(t => t.groupId).filter(Boolean));
  groups = groups.filter(g => used.has(g.id));
}

// ---------- groups ---------------------------------------------------------------

function newGroup(tabId, name = '') {
  const t = tabById(tabId);
  if (!t) return;
  const color = GROUP_COLORS[groups.length % GROUP_COLORS.length];
  const g = { id: uid(), name, color, collapsed: false };
  groups.push(g);
  t.groupId = g.id;
  t.pinned = false;
  regroup();
  push(); saveSession();
  return g;
}

// Tabs of a group sit side by side; keep the array in that order.
function regroup() {
  const out = [], done = new Set();
  const pinned = tabs.filter(t => t.pinned);
  out.push(...pinned);
  for (const t of tabs) {
    if (t.pinned || done.has(t.id)) continue;
    if (t.groupId) {
      for (const o of tabs) if (!o.pinned && o.groupId === t.groupId) { out.push(o); done.add(o.id); }
    } else { out.push(t); done.add(t.id); }
  }
  tabs = out;
}

function moveTab(id, beforeId, groupId) {
  const t = tabById(id);
  if (!t) return;
  tabs = tabs.filter(x => x !== t);
  const i = beforeId ? tabs.findIndex(x => x.id === beforeId) : -1;
  if (groupId !== undefined) t.groupId = groupId;
  tabs.splice(i < 0 ? tabs.length : i, 0, t);
  regroup(); pruneGroups(); push(); saveSession();
}

// ---------- history, bookmarks ------------------------------------------------------

function recordHistory(t) {
  if (!/^https?:/i.test(t.url)) return;
  const items = history.data.items;
  let e = items.find(x => x.url === t.url);
  if (!e) { e = { url: t.url, title: t.title || t.url, last: Date.now(), count: 0 }; items.unshift(e); }
  if (t.title) e.title = t.title;
  e.last = Date.now();
  if (!t._counted || t._counted !== t.url) { e.count++; t._counted = t.url; }
  if (items.length > 6000) items.length = 5000;
  history.save();
}

// Favicons are fetched once and kept as data: URLs, so the bookmarks bar and new tab
// show them instantly, offline, and without the sites being contacted on every start.
let iconVer = 0;
const iconBusy = new Set();
let iconQueue = 0;
async function cacheIcon(host, url) {
  if (!host || iconStore.data.hosts[host] || iconBusy.has(host)) return;
  const failed = iconStore.data.fail[host];
  if (failed && Date.now() - failed < 7 * 864e5) return;
  iconBusy.add(host);
  try {
    while (iconQueue >= 3) await new Promise(r => setTimeout(r, 200));
    iconQueue++;
    try {
      const r = await net.fetch(url, { signal: AbortSignal.timeout(5000) });
      const type = (r.headers.get('content-type') || '').split(';')[0].trim();
      const buf = Buffer.from(await r.arrayBuffer());
      if (!r.ok || buf.length < 50 || buf.length > 80000 || !(/^image\//.test(type) || /\.ico(\?|$)/.test(url))) throw new Error('not an icon');
      iconStore.data.hosts[host] = `data:${/^image\//.test(type) ? type : 'image/x-icon'};base64,${buf.toString('base64')}`;
      delete iconStore.data.fail[host];
      iconStore.save(); iconVer++; push();
    } finally { iconQueue--; }
  } catch { iconStore.data.fail[host] = Date.now(); iconStore.save(); }
  finally { iconBusy.delete(host); }
}
function rememberIcon(t) {
  if (!t.favicon || !/^https?:/i.test(t.url)) return;
  const h = urls.hostOf(t.url);
  if (/^data:image\//.test(t.favicon) && !iconStore.data.hosts[h]) { iconStore.data.hosts[h] = t.favicon; iconStore.save(); }
  else cacheIcon(h, t.favicon);
}
function iconFor(host, origin) {
  const hit = iconStore.data.hosts[host];
  if (hit) return hit;
  if (origin) cacheIcon(host, origin.replace(/\/$/, '') + '/favicon.ico');
  return '';
}

function isBookmarked(url) { return bookmarks.data.items.some(b => b.url === url); }
function toggleBookmark(url, title) {
  const items = bookmarks.data.items;
  const i = items.findIndex(b => b.url === url);
  if (i >= 0) items.splice(i, 1); else items.push({ id: uid() + '-' + Date.now(), title: title || url, url, folder: '', added: Date.now() });
  bookmarks.save(); push();
}

function topSites(limit = 12) {
  const pins = (S.pins || []).map(p => ({ ...p, pinned: true, icon: iconFor(urls.hostOf(p.url), new URL(p.url).origin) }));
  const have = new Set(pins.map(p => urls.hostOf(p.url)));
  const byHost = new Map();
  for (const e of history.data.items) {
    const h = urls.hostOf(e.url);
    if (!h || have.has(h)) continue;
    const cur = byHost.get(h) || { url: new URL(e.url).origin + '/', title: h, count: 0, icon: iconFor(h, new URL(e.url).origin) };
    cur.count += e.count;
    byHost.set(h, cur);
  }
  const top = [...byHost.values()].sort((a, b) => b.count - a.count);
  return [...pins, ...top].slice(0, limit);
}

// ---------- state for the UI ------------------------------------------------------------

// ---------- media controls ------------------------------------------------------------------------
const MEDIA_WINDOW = 10 * 60 * 1000;      // a tab counts as "playing something" for ten minutes after it last made sound
function mediaTabs() { return tabs.filter(t => t.view && (t.audible || (t.mediaSeen && Date.now() - t.mediaSeen < MEDIA_WINDOW))); }
function mediaVisible() { return mediaTabs().length; }
const MEDIA_JS = `(() => {
  const els = [...document.querySelectorAll('video,audio')].filter(e => e.duration > 0 || !e.paused);
  const m = els.sort((a, b) => (b.paused ? 0 : 1) - (a.paused ? 0 : 1))[0];
  const md = navigator.mediaSession && navigator.mediaSession.metadata;
  return m ? { playing: !m.paused, time: m.currentTime, duration: isFinite(m.duration) ? m.duration : 0, title: md ? md.title : '', artist: md ? md.artist : '' } : null;
})()`;
async function mediaInfo() {
  const out = [];
  for (const t of mediaTabs()) {
    let info = null;
    try { info = await t.view.webContents.executeJavaScript(MEDIA_JS, true); } catch {}
    out.push({ id: t.id, tab: t.title || urls.hostOf(t.url), host: urls.hostOf(t.url), muted: t.view.webContents.audioMuted, ...(info || { playing: false, time: 0, duration: 0, title: '', artist: '' }) });
  }
  return out;
}
const mediaRun = (id, js) => { const t = tabs.find(x => x.id === id); return t && t.view ? t.view.webContents.executeJavaScript(`(() => { const els = [...document.querySelectorAll('video,audio')].filter(e => e.duration > 0 || !e.paused); const m = els.sort((a, b) => (b.paused ? 0 : 1) - (a.paused ? 0 : 1))[0]; if (!m) return; ${js} })()`, true).catch(() => {}) : null; };

function barEntries() {
  const out = [], folders = new Map();
  for (const b of bookmarks.data.items) {
    const f = b.folder || '';
    if (!f || f === 'Bookmarks bar') { iconFor(urls.hostOf(b.url), safeOrigin(b.url)); out.push({ id: b.id, title: b.title, url: b.url, host: urls.hostOf(b.url) }); }
    else if (f.startsWith('Bookmarks bar / ')) {
      const top = f.slice(16).split(' / ')[0];
      if (!folders.has(top)) { const e = { folder: top, title: top }; folders.set(top, e); out.push(e); }
    }
  }
  return out.slice(0, 80);
}
const safeOrigin = u => { try { return new URL(u).origin; } catch { return ''; } };

let pushQueued = false, lastTop = 0;
function push() {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    const m = layoutMetrics();
    if (m.top !== lastTop) { lastTop = m.top; layout(); }
    sendState();
  });
}

function snapshot() {
  const act = activeTab();
  const m = layoutMetrics();
  return {
    tabs: tabs.map(t => ({
      id: t.id, title: t.title || (t.url === 'bnc://newtab' ? 'New tab' : urls.hostOf(t.url) || t.url),
      url: t.url, favicon: t.favicon, groupId: t.groupId, pinned: t.pinned, loading: t.loading,
      audible: t.audible, discarded: t.discarded, active: t.id === activeId,
    })),
    groups,
    activeId,
    address: act ? urls.displayUrl(act.url) : '',
    activeUrl: act ? act.url : '',
    secure: !!act && /^https:/i.test(act.url),
    canBack: !!act && act.canBack, canForward: !!act && act.canForward, loading: !!act && act.loading,
    bookmarked: !!act && isBookmarked(act.url),
    bookmarksBar: S.bookmarksBar,
    bar: barEntries(), iconVer,
    adBlock: S.adBlock, adPaused: !!act && S.adAllow.includes(urls.hostOf(act.url)), adCount: act ? (act.blocked || 0) : 0,
    media: mediaVisible(), update: updateInfo ? { version: updateInfo.version } : null,
    tabLayout: S.tabLayout,
    metrics: m,
    find: findState,
    notice,
    downloadsActive: downloads.data.items.filter(d => d.state === 'progressing').length,
    memory: memoryInfo,
    maximized: win ? win.isMaximized() : false,
    colors: GROUP_COLORS,
  };
}

function sendState() {
  if (!chrome || chrome.webContents.isDestroyed()) return;
  chrome.webContents.send('state', snapshot());
}

function saveSession() {
  const d = sessionFile.data;
  d.tabs = tabs.map(t => ({ url: t.url, title: t.title, favicon: t.favicon, groupId: t.groupId, pinned: t.pinned }));
  d.groups = groups;
  d.active = tabs.findIndex(t => t.id === activeId);
  sessionFile.save();
}

// ---------- commands from the browser UI -------------------------------------------------

function navigateActive(text) {
  const t = activeTab();
  if (!t) return;
  const url = urls.resolveInput(text, searchUrl());
  t.url = url;
  ensureView(t).webContents.loadURL(url).catch(() => {});
  push();
}

function groupMenu(g) {
  const items = [
    { label: 'Rename group', click: () => chrome.webContents.send('ask-rename-group', g.id) },
    { label: 'Colour', submenu: GROUP_COLORS.map(c => ({ label: c[0].toUpperCase() + c.slice(1), type: 'radio', checked: g.color === c, click: () => { g.color = c; push(); saveSession(); } })) },
    { type: 'separator' },
    { label: g.collapsed ? 'Expand group' : 'Collapse group', click: () => { g.collapsed = !g.collapsed; push(); saveSession(); } },
    { label: 'New tab in group', click: () => openTab('bnc://newtab', { groupId: g.id }) },
    { label: 'Ungroup tabs', click: () => { tabs.forEach(t => { if (t.groupId === g.id) t.groupId = null; }); pruneGroups(); push(); saveSession(); } },
    { label: 'Close group', click: () => { tabs.filter(t => t.groupId === g.id).forEach(t => closeTab(t.id)); } },
  ];
  Menu.buildFromTemplate(items).popup({ window: win });
}

function tabMenu(t) {
  const items = [
    { label: 'New tab to the right', click: () => openTab('bnc://newtab', { afterId: t.id, groupId: t.groupId }) },
    { label: 'Reload', click: () => t.view && t.view.webContents.reload() },
    { label: t.pinned ? 'Unpin tab' : 'Pin tab', click: () => { t.pinned = !t.pinned; if (t.pinned) t.groupId = null; regroup(); pruneGroups(); push(); saveSession(); } },
    { type: 'separator' },
    { label: 'Add to new group', click: () => { const g = newGroup(t.id); if (g) chrome.webContents.send('ask-rename-group', g.id); } },
  ];
  if (groups.length) {
    items.push({ label: 'Add to group', submenu: groups.map(g => ({ label: g.name || 'Unnamed (' + g.color + ')', click: () => moveTab(t.id, null, g.id) })) });
  }
  if (t.groupId) items.push({ label: 'Remove from group', click: () => moveTab(t.id, null, null) });
  items.push({ type: 'separator' },
    { label: 'Unload tab to save memory', enabled: t.id !== activeId && !!t.view, click: () => { discardTab(t); push(); } },
    { label: 'Close tab', click: () => closeTab(t.id) },
    { label: 'Close other tabs', click: () => tabs.filter(o => o.id !== t.id && !o.pinned).forEach(o => closeTab(o.id)) });
  Menu.buildFromTemplate(items).popup({ window: win });
}

const commands = {
  newTab: () => openTab('bnc://newtab'),
  closeTab: id => closeTab(id),
  activate: id => activate(id),
  navigate: text => navigateActive(text),
  back: () => { const t = activeTab(); if (t && t.view) t.view.webContents.navigationHistory.goBack(); },
  forward: () => { const t = activeTab(); if (t && t.view) t.view.webContents.navigationHistory.goForward(); },
  reload: () => { const t = activeTab(); if (t) { if (t.view && t.failed) t.view.webContents.loadURL(t.failed).catch(() => {}); else if (t.view) t.view.webContents.reload(); else ensureView(t); } },
  stop: () => { const t = activeTab(); if (t && t.view) t.view.webContents.stop(); },
  home: () => navigateActive('bnc://newtab'),
  tabMenu: id => { const t = tabById(id); if (t) tabMenu(t); },
  groupMenu: id => { const g = groups.find(g => g.id === id); if (g) groupMenu(g); },
  toggleGroup: id => { const g = groups.find(g => g.id === id); if (g) { g.collapsed = !g.collapsed; push(); saveSession(); } },
  renameGroup: ([id, name]) => { const g = groups.find(g => g.id === id); if (g) { g.name = String(name).slice(0, 40); push(); saveSession(); } },
  newGroup: id => newGroup(id),
  moveTab: ([id, before, group]) => moveTab(id, before, group),
  toggleBookmark: () => { const t = activeTab(); if (t && /^https?:/i.test(t.url)) toggleBookmark(t.url, t.title); },
  mediaInfo: () => mediaInfo(),
  barIcons: () => { const o = {}; for (const b of barEntries()) if (b.host && iconStore.data.hosts[b.host]) o[b.host] = iconStore.data.hosts[b.host]; return o; },
  mediaToggle: id => mediaRun(id, 'm.paused ? m.play() : m.pause();'),
  mediaSeek: ([id, d]) => mediaRun(id, `m.currentTime = Math.max(0, m.currentTime + ${Number(d) || 0});`),
  mediaMute: id => { const t = tabs.find(x => x.id === id); if (t && t.view) { t.view.webContents.audioMuted = !t.view.webContents.audioMuted; push(); } },
  tabSearch: () => { overlay = true; chrome.webContents.send('open-tabsearch'); win.contentView.addChildView(chrome); chrome.webContents.focus(); },
  adToggle: () => { S.adBlock = !S.adBlock; settings.save(); const t = activeTab(); if (t && t.view) t.view.webContents.reload(); push(); },
  adPause: () => { const t = activeTab(); if (!t) return; const h = urls.hostOf(t.url); S.adAllow = S.adAllow.includes(h) ? S.adAllow.filter(x => x !== h) : [...S.adAllow, h]; settings.save(); if (t.view) t.view.webContents.reload(); push(); },
  starClick: () => {
    const t = activeTab();
    if (!t || !/^https?:/i.test(t.url)) return;
    if (!isBookmarked(t.url)) toggleBookmark(t.url, t.title);
    const b = bookmarks.data.items.find(x => x.url === t.url);
    if (b) chrome.webContents.send('edit-bookmark', { ...b, fresh: true });
  },
  bookmarkMenu: id => {
    const b = bookmarks.data.items.find(x => x.id === id);
    if (!b) return;
    Menu.buildFromTemplate([
      { label: 'Open', click: () => navigateActive(b.url) },
      { label: 'Open in new tab', click: () => openTab(b.url) },
      { type: 'separator' },
      { label: 'Edit…', click: () => chrome.webContents.send('edit-bookmark', b) },
      { label: 'Copy link', click: () => clipboard.writeText(b.url) },
      { label: 'Delete', click: () => commands.deleteBookmark(b.id) },
    ]).popup({ window: win });
  },
  saveBookmark: b => updateBookmark(b),
  deleteBookmark: id => { const i = bookmarks.data.items.findIndex(b => b.id === id); if (i >= 0) { bookmarks.data.items.splice(i, 1); bookmarks.save(); push(); } },
  barFolder: name => Menu.buildFromTemplate(folderMenu('Bookmarks bar / ' + name)).popup({ window: win }),
  barOverflow: ids => {
    const items = ids.map(id => bookmarks.data.items.find(b => b.id === id)).filter(Boolean);
    const folders = ids.filter(x => typeof x === 'string' && x.startsWith('folder:')).map(x => x.slice(7));
    const t = [...folders.map(f => ({ label: f, submenu: folderMenu('Bookmarks bar / ' + f) })), ...items.map(b => ({ label: b.title.slice(0, 60), click: () => navigateActive(b.url) }))];
    if (t.length) Menu.buildFromTemplate(t).popup({ window: win });
  },
  openBookmark: url => navigateActive(url),
  overlay: on => { overlay = !!on; if (overlay) win.contentView.addChildView(chrome); else attachActive(); },
  find: ([text, forward]) => {
    const t = activeTab();
    if (!t || !t.view) return;
    findState.text = text; findState.active = true;
    if (!text) { t.view.webContents.stopFindInPage('clearSelection'); findState.matches = 0; findState.ordinal = 0; push(); return; }
    t.view.webContents.findInPage(text, { forward: forward !== false, findNext: text === findState._last });
    findState._last = text;
  },
  findClose: () => { const t = activeTab(); if (t && t.view) t.view.webContents.stopFindInPage('clearSelection'); findState = { text: '', active: false, matches: 0, ordinal: 0 }; push(); if (t && t.view) t.view.webContents.focus(); },
  zoom: dir => {
    const t = activeTab();
    if (!t || !t.view) return;
    const wc = t.view.webContents;
    t.zoom = dir === 0 ? 0 : Math.max(-4, Math.min(5, wc.getZoomLevel() + dir));
    wc.setZoomLevel(t.zoom);
  },
  devtools: () => { const t = activeTab(); if (t && t.view) t.view.webContents.toggleDevTools(); },
  print: () => { const t = activeTab(); if (t && t.view) t.view.webContents.print(); },
  menu: () => appMenu(),
  winMin: () => win.minimize(),
  winMax: () => (win.isMaximized() ? win.unmaximize() : win.maximize()),
  winClose: () => win.close(),
  dismissNotice: () => { notice = null; push(); },
  reloadNotice: () => { const t = tabById(notice && notice.tabId); notice = null; if (t && t.view) t.view.webContents.reload(); push(); },
  focusPage: () => { if (overlay) { overlay = false; attachActive(); } const t = activeTab(); if (t && t.view) t.view.webContents.focus(); },
};

function appMenu() {
  const updateItem = updateInfo ? [{ label: `Update to ${updateInfo.version}…`, click: () => installUpdate().catch(e => dialog.showErrorBox('Update failed', e.message)) }, { type: 'separator' }] : [];
  const open = u => () => openTab(u);
  Menu.buildFromTemplate([
    ...updateItem,
    { label: 'New tab', accelerator: 'Ctrl+T', click: () => openTab('bnc://newtab') },
    { label: 'Reopen closed tab', accelerator: 'Ctrl+Shift+T', click: reopenClosed },
    { label: 'Search tabs', accelerator: 'Ctrl+Shift+A', click: () => commands.tabSearch() },
    { type: 'separator' },
    { label: 'Bookmarks', click: open('bnc://bookmarks') },
    { label: 'History', accelerator: 'Ctrl+H', click: open('bnc://history') },
    { label: 'Downloads', accelerator: 'Ctrl+J', click: open('bnc://downloads') },
    { type: 'separator' },
    { label: 'Find in page', accelerator: 'Ctrl+F', click: () => chrome.webContents.send('open-find') },
    { label: 'Zoom in', click: () => commands.zoom(1) }, { label: 'Zoom out', click: () => commands.zoom(-1) }, { label: 'Reset zoom', click: () => commands.zoom(0) },
    { label: 'Print', accelerator: 'Ctrl+P', click: commands.print },
    { label: 'Developer tools', accelerator: 'F12', click: commands.devtools },
    { type: 'separator' },
    { label: 'Extensions', click: open('bnc://extensions') },
    { label: 'Memory', click: open('bnc://memory') },
    { label: 'Settings', click: open('bnc://settings') },
    { label: 'About BNC Browser', click: open('bnc://about') },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]).popup({ window: win });
}

function updateBookmark(b) {
  const cur = bookmarks.data.items.find(x => x.id === b.id);
  if (!cur) return false;
  let url = String(b.url || '').trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { new URL(url); } catch { return false; }
  cur.title = String(b.title || '').trim() || url;
  cur.url = url;
  if (typeof b.folder === 'string') cur.folder = b.folder.trim();
  bookmarks.save(); push();
  return true;
}

// Menu template for one bookmarks-bar folder: its bookmarks, then sub-folders.
function folderMenu(prefix) {
  const items = bookmarks.data.items;
  const out = items.filter(b => (b.folder || '') === prefix).map(b => ({ label: b.title.slice(0, 60), click: () => navigateActive(b.url) }));
  const subs = [...new Set(items.map(b => b.folder || '').filter(f => f.startsWith(prefix + ' / ')).map(f => f.slice(prefix.length + 3).split(' / ')[0]))];
  for (const sub of subs) out.push({ label: sub, submenu: folderMenu(prefix + ' / ' + sub) });
  return out.length ? out : [{ label: '(empty)', enabled: false }];
}

function reopenClosed() {
  const c = closedStack.pop();
  if (c) openTab(c.url, { groupId: groups.some(g => g.id === c.groupId) ? c.groupId : null });
}

function cycle(dir) {
  const i = tabs.findIndex(t => t.id === activeId);
  const visible = tabs.filter(t => !(t.groupId && (groups.find(g => g.id === t.groupId) || {}).collapsed) || t.id === activeId);
  const j = visible.findIndex(t => t.id === activeId);
  const n = visible[(j + dir + visible.length) % visible.length];
  if (n) activate(n.id);
  return i;
}

function shortcut(input) {
  if (input.type !== 'keyDown') return false;
  const k = input.key, ctrl = input.control || input.meta, shift = input.shift, alt = input.alt;
  if (ctrl && !alt) {
    switch (k.toLowerCase()) {
      case 't': shift ? reopenClosed() : openTab('bnc://newtab'); return true;
      case 'w': closeTab(activeId); return true;
      case 'n': return false;
      case 'a': if (!shift) return false; commands.tabSearch(); return true;
      case 'l': overlay = true; chrome.webContents.send('focus-address'); win.contentView.addChildView(chrome); chrome.webContents.focus(); return true;
      case 'k': chrome.webContents.send('focus-address'); chrome.webContents.focus(); return true;
      case 'f': chrome.webContents.send('open-find'); chrome.webContents.focus(); return true;
      case 'd': commands.toggleBookmark(); return true;
      case 'r': commands.reload(); return true;
      case 'h': openTab('bnc://history'); return true;
      case 'j': openTab('bnc://downloads'); return true;
      case 'p': commands.print(); return true;
      case 'tab': cycle(shift ? -1 : 1); return true;
      case 'pageup': cycle(-1); return true;
      case 'pagedown': cycle(1); return true;
      case '=': case '+': commands.zoom(1); return true;
      case '-': commands.zoom(-1); return true;
      case '0': commands.zoom(0); return true;
      default:
        if (/^[1-9]$/.test(k)) { const t = k === '9' ? tabs[tabs.length - 1] : tabs[Number(k) - 1]; if (t) activate(t.id); return true; }
    }
  }
  if (alt && k === 'ArrowLeft') { commands.back(); return true; }
  if (alt && k === 'ArrowRight') { commands.forward(); return true; }
  if (k === 'F5') { commands.reload(); return true; }
  if (k === 'F12') { commands.devtools(); return true; }
  if (k === 'Escape') { if (findState.active) { commands.findClose(); return true; } }
  return false;
}

function pageMenu(t, wc, p) {
  const items = [];
  if (p.linkURL) items.push(
    { label: 'Open link in new tab', click: () => openTab(p.linkURL, { background: true, afterId: t.id, groupId: t.groupId }) },
    { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
  if (p.mediaType === 'image') items.push(
    { label: 'Open image in new tab', click: () => openTab(p.srcURL, { afterId: t.id }) },
    { label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) },
    { label: 'Save image as…', click: () => wc.downloadURL(p.srcURL) }, { type: 'separator' });
  if (p.selectionText) items.push({ label: 'Copy', role: 'copy' },
    { label: 'Search BNC Search for “' + p.selectionText.slice(0, 24) + (p.selectionText.length > 24 ? '…' : '') + '”', click: () => openTab(searchUrl().replace('{q}', encodeURIComponent(p.selectionText)), { afterId: t.id }) }, { type: 'separator' });
  if (p.isEditable) items.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
  if (p.misspelledWord) for (const s of p.dictionarySuggestions.slice(0, 4)) items.unshift({ label: s, click: () => wc.replaceMisspelling(s) });
  items.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: 'Reload', click: () => wc.reload() }, { type: 'separator' },
    { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
  Menu.buildFromTemplate(items).popup({ window: win });
}

// ---------- the pages (bnc://) API -----------------------------------------------------

function seal(text) {
  if (!text) return '';
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows could not encrypt the password here.');
  return safeStorage.encryptString(text).toString('base64');
}
function unseal(b64) {
  if (!b64) return '';
  try { return safeStorage.decryptString(Buffer.from(b64, 'base64')); } catch { return ''; }
}

function publicSettings() {
  return {
    searchUrl: S.searchUrl, suggestUrl: S.suggestUrl, tabLayout: S.tabLayout, bookmarksBar: S.bookmarksBar,
    memoryCapMb: S.memoryCapMb, sendGpc: S.sendGpc, restoreSession: S.restoreSession, vaultwardenUrl: S.vaultwardenUrl, adBlock: S.adBlock, autoUpdate: S.autoUpdate,
    nextcloud: { url: S.nextcloud.url, user: S.nextcloud.user, hasPassword: !!S.nextcloud.pass },
    pins: S.pins,
  };
}

function applySettings(patch) {
  const before = { layout: S.tabLayout, bar: S.bookmarksBar, cap: S.memoryCapMb };
  const allowed = ['searchUrl', 'suggestUrl', 'tabLayout', 'bookmarksBar', 'memoryCapMb', 'sendGpc', 'restoreSession', 'vaultwardenUrl', 'adBlock', 'autoUpdate'];
  for (const k of allowed) if (k in patch) S[k] = patch[k];
  if (patch.searchUrl !== undefined && !String(S.searchUrl).includes('{q}')) S.searchUrl = DEFAULTS.searchUrl;
  if (patch.suggestUrl !== undefined && S.suggestUrl && !String(S.suggestUrl).includes('{q}')) S.suggestUrl = '';
  if (!['horizontal', 'vertical'].includes(S.tabLayout)) S.tabLayout = 'horizontal';
  S.memoryCapMb = mem.clampCapMb(S.memoryCapMb);
  if (S.vaultwardenUrl && !/^https?:\/\//i.test(S.vaultwardenUrl)) S.vaultwardenUrl = 'https://' + S.vaultwardenUrl;
  settings.save();
  if (before.layout !== S.tabLayout || before.bar !== S.bookmarksBar) layout();
  if (before.cap !== S.memoryCapMb) { governorTick(); }
  push();
  return publicSettings();
}

const pageApi = {
  'settings:get': () => publicSettings(),
  'settings:set': patch => applySettings(patch || {}),
  'bookmarks:list': () => bookmarks.data.items,
  'bookmarks:update': b => { updateBookmark(b); return bookmarks.data.items; },
  'bookmarks:remove': id => { const i = bookmarks.data.items.findIndex(b => b.id === id); if (i >= 0) bookmarks.data.items.splice(i, 1); bookmarks.save(); push(); return bookmarks.data.items; },
  'bookmarks:add': b => { if (/^https?:/i.test(b.url)) bookmarks.data.items.push({ id: uid() + '-' + Date.now(), title: b.title || b.url, url: b.url, folder: b.folder || '', added: Date.now() }); bookmarks.save(); push(); return bookmarks.data.items; },
  'history:list': q => {
    const needle = String(q || '').toLowerCase();
    return history.data.items.filter(e => !needle || e.url.toLowerCase().includes(needle) || (e.title || '').toLowerCase().includes(needle)).slice(0, 500);
  },
  'history:clear': () => { history.data.items = []; history.flush(); return true; },
  'history:remove': url => { history.data.items = history.data.items.filter(e => e.url !== url); history.save(); return true; },
  'downloads:list': () => downloads.data.items.slice(0, 200),
  'downloads:open': id => { const d = downloads.data.items.find(x => x.id === id); if (d) shell.openPath(d.path); return true; },
  'downloads:show': id => { const d = downloads.data.items.find(x => x.id === id); if (d) shell.showItemInFolder(d.path); return true; },
  'downloads:clear': () => { downloads.data.items = downloads.data.items.filter(d => d.state === 'progressing'); downloads.save(); return true; },
  'topsites': () => topSites(),
  'pins:add': p => { if (/^https?:/i.test(p.url)) { S.pins.push({ title: p.title || urls.hostOf(p.url), url: p.url }); settings.save(); } return topSites(); },
  'pins:remove': url => { S.pins = S.pins.filter(p => p.url !== url); settings.save(); return topSites(); },
  'agenda': async () => {
    const n = S.nextcloud;
    if (!n.url || !n.user || !n.pass) return { configured: false };
    try { return { configured: true, ...(await nextcloud.fetchAgenda(n.url, n.user, unseal(n.pass), (u, o) => net.fetch(u, o))) }; }
    catch (e) { return { configured: true, error: e.message }; }
  },
  'nextcloud:save': async ({ url, user, pass }) => {
    let u = String(url || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
    const password = pass || unseal(S.nextcloud.pass);
    if (!u || !user || !password) throw new Error('Enter the address, user name and app password.');
    const cals = await nextcloud.listCalendars(u, user, password, (a, b) => net.fetch(a, b));
    S.nextcloud = { url: u, user, pass: pass ? seal(pass) : S.nextcloud.pass };
    settings.save();
    return { calendars: cals.length };
  },
  'nextcloud:forget': () => { S.nextcloud = { url: '', user: '', pass: '' }; settings.save(); return true; },
  'memory:info': async () => { await governorTick(true); return memoryInfo; },
  'memory:discard': () => { let n = 0; for (const t of tabs) if (discardTab(t)) n++; push(); governorTick(true); return n; },
  'import:detect': () => importers.detect().map(({ id, label, kind }) => ({ id, label, kind })),
  'import:run': async id => {
    const src = importers.detect().find(s => s.id === id);
    if (!src) throw new Error('That browser profile is gone.');
    return addImported(importers.load(src));
  },
  'import:file': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import bookmarks', filters: [{ name: 'Bookmarks', extensions: ['html', 'htm', 'json'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return { added: 0, skipped: 0, cancelled: true };
    const f = r.filePaths[0];
    return addImported(/\.json$/i.test(f) ? importers.parseChromium(fs.readFileSync(f, 'utf8')) : importers.load({ kind: 'html', file: f }));
  },
  'data:clear': async ({ history: h, cookies, cache }) => {
    if (h) { history.data.items = []; history.flush(); }
    if (cookies) await ses.clearStorageData();
    if (cache) await ses.clearCache();
    return true;
  },
  'app:info': () => ({ version: app.getVersion(), electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, data: app.getPath('userData') }),
  'update:check': () => checkForUpdate(),
  'update:install': () => installUpdate(),
  'app:checkUpdate': async () => {
    const r = await net.fetch('https://registry.npmjs.org/electron/latest', { headers: { accept: 'application/json' } });
    const latest = (await r.json()).version;
    return { latest, current: process.versions.electron, behind: cmpVer(latest, process.versions.electron) > 0 };
  },
  'ext:list': () => extensionList(),
  'ext:addFolder': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose an unpacked extension folder', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { cancelled: true };
    return installExtensionFolder(r.filePaths[0]);
  },
  'ext:addFile': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose an extension package', properties: ['openFile'], filters: [{ name: 'Extension package', extensions: ['crx', 'zip'] }] });
    if (r.canceled || !r.filePaths[0]) return { cancelled: true };
    return installExtensionPackage(r.filePaths[0]);
  },
  ...(process.env.BNC_TEST ? { 'ext:installFolderForTest': dir => installExtensionFolder(dir) } : {}),
  'ext:toggle': ({ dir, enabled }) => {
    const known = extensionDirs().includes(dir); if (!known) throw new Error('Unknown extension.');
    S.extOff = S.extOff.filter(x => x !== dir); if (!enabled) S.extOff.push(dir); settings.save(); return true;
  },
  'ext:remove': ({ dir }) => {
    if (!extensionDirs().includes(dir) || isBundled(dir)) throw new Error('Only extensions you added can be removed.');
    if (!S.extGone.includes(dir)) S.extGone.push(dir); settings.save(); return true;
  },
  'ext:restart': () => { app.relaunch(); app.exit(0); return true; },
  'open': url => { openTab(url); return true; },
  'error:retry': url => { const t = activeTab(); if (t && /^(https?|file):/i.test(url)) { t.failed = null; t.url = url; ensureView(t).webContents.loadURL(url).catch(() => {}); } return true; },
  'error:trust': url => {
    const h = urls.hostOf(url);
    if (!lastCert[h]) throw new Error('No certificate to trust for that address.');
    S.certAllow[h] = lastCert[h]; settings.save();
    return pageApi['error:retry'](url);
  },
  'go': text => { navigateActive(String(text)); return true; },
  'default:set': () => { app.setAsDefaultProtocolClient('http'); app.setAsDefaultProtocolClient('https'); shell.openExternal('ms-settings:defaultapps'); return true; },
  'vaultwarden:open': () => { if (S.vaultwardenUrl) openTab(S.vaultwardenUrl); return !!S.vaultwardenUrl; },
};

function cmpVer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

function addImported(list) {
  const have = new Set(bookmarks.data.items.map(b => b.url));
  let added = 0;
  for (const b of list) {
    if (have.has(b.url)) continue;
    have.add(b.url);
    bookmarks.data.items.push({ id: uid() + '-' + Date.now() + '-' + added, title: b.title, url: b.url, folder: b.folder || '', added: Date.now() });
    added++;
  }
  bookmarks.save(); push();
  return { added, skipped: list.length - added };
}

function fromBncPage(e) {
  const u = e.senderFrame && e.senderFrame.url;
  return typeof u === 'string' && u.startsWith('bnc://');
}

// ---------- address bar suggestions -------------------------------------------------------

async function suggest(text) {
  const q = String(text || '').trim();
  if (!q || q.startsWith('bnc:')) return [];
  const low = q.toLowerCase();
  const local = [];
  for (const b of bookmarks.data.items) if (b.title.toLowerCase().includes(low) || b.url.toLowerCase().includes(low)) local.push({ kind: 'bookmark', title: b.title, url: b.url });
  for (const h of history.data.items) {
    if (local.length > 7) break;
    if ((h.title || '').toLowerCase().includes(low) || h.url.toLowerCase().includes(low)) if (!local.some(x => x.url === h.url)) local.push({ kind: 'history', title: h.title, url: h.url });
  }
  let remote = [];
  if (S.suggestUrl && q.length > 1) {
    try {
      const ctl = AbortSignal.timeout(900);
      const r = await net.fetch(S.suggestUrl.replace('{q}', encodeURIComponent(q)), { signal: ctl });
      const j = await r.json();
      if (Array.isArray(j) && Array.isArray(j[1])) remote = j[1].slice(0, 5).map(s => ({ kind: 'search', title: String(s), url: searchUrl().replace('{q}', encodeURIComponent(String(s))) }));
    } catch {}
  }
  return [{ kind: 'search', title: q, url: urls.resolveInput(q, searchUrl()), primary: true }, ...local.slice(0, 5), ...remote].slice(0, 9);
}

// ---------- memory governor ------------------------------------------------------------------

let governing = false;
async function governorTick(force) {
  if (governing) return;
  governing = true;
  try {
    const metrics = app.getAppMetrics();
    const byPid = new Map(metrics.map(m => [m.pid, m]));
    const bytes = m => (m ? (m.memory.privateBytes || m.memory.workingSetSize) * 1024 : 0);
    const total = metrics.reduce((s, m) => s + bytes(m), 0);
    const perTab = tabs.map(t => {
      let pid = 0;
      try { pid = t.view ? t.view.webContents.getOSProcessId() : 0; } catch {}
      return { id: t.id, title: t.title || urls.hostOf(t.url) || t.url, bytes: bytes(byPid.get(pid)), lastActive: t.lastActive, active: t.id === activeId, pinned: t.pinned, audible: t.audible, loaded: !!t.view };
    });
    const capBytes = (S.memoryCapMb || 0) * mem.MB;
    memoryInfo = { total, cap: capBytes, tabs: perTab.map(p => ({ id: p.id, title: p.title, bytes: p.bytes, loaded: p.loaded, active: p.active })), processes: metrics.length };
    if (capBytes) {
      const plan = mem.planDiscards({ capBytes, totalBytes: total, tabs: perTab });
      for (const id of plan.discard) { const t = tabById(id); if (t) discardTab(t); }
      if (plan.discard.length) memoryInfo.lastDiscard = { count: plan.discard.length, at: Date.now() };
      if (plan.stillOver) {
        const a = perTab.find(p => p.active);
        const was = notice && notice.tabId;
        if (a && !was) notice = { tabId: a.id, text: `Memory cap reached. “${(a.title || 'This tab').slice(0, 40)}” is using ${(a.bytes / mem.MB) | 0} MB and nothing else can be unloaded.` };
      } else if (notice) notice = null;
    } else if (notice) notice = null;
    push();
  } finally { governing = false; }
}

// ---------- session, protocol, downloads, permissions --------------------------------------------

// ---------- updates ---------------------------------------------------------------------------------
let updateInfo = null, updateBusy = false;
const portableRun = () => !!process.env.PORTABLE_EXECUTABLE_DIR;
async function checkForUpdate() {
  const r = await net.fetch((process.env.BNC_TEST && process.env.BNC_UPDATE_API) || upd.API, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('GitHub answered ' + r.status);
  const rel = upd.parseRelease(await r.json());
  updateInfo = rel && upd.isDifferent(rel, app.getVersion()) ? rel : null;
  push();
  return { current: app.getVersion(), latest: rel ? rel.version : '', available: !!updateInfo, notes: rel ? rel.notes : '', portable: portableRun() };
}

// Downloads the installer, checks its SHA-256 against the one published with the release, then
// runs it silently and restarts into the new version. Refuses anything that does not match.
async function installUpdate() {
  if (!updateInfo || updateBusy) return false;
  if (portableRun()) { openTab(updateInfo.page || 'https://github.com/' + upd.REPO + '/releases'); return true; }
  const rel = updateInfo;
  if (!rel.sha256) throw new Error('This release has no checksum file, so BNC Browser will not install it.');
  const ask = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Install and restart', 'Not now'], defaultId: 0, cancelId: 1, noLink: true,
    message: `Update to BNC Browser ${rel.version}?`, detail: 'It downloads from this project’s GitHub releases, is checked against its published checksum, then installs and restarts. Your tabs come back after the restart.',
  });
  if (ask.response !== 0) return false;
  updateBusy = true;
  try {
    const want = upd.parseSum(await (await net.fetch(rel.sha256, { signal: AbortSignal.timeout(20000) })).text());
    if (!want) throw new Error('The checksum file could not be read.');
    const file = path.join(app.getPath('temp'), rel.setup.name);
    const r = await net.fetch(rel.setup.url);
    if (!r.ok) throw new Error('Download failed (' + r.status + ').');
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    if ((await upd.sha256File(file)) !== want) { fs.rmSync(file, { force: true }); throw new Error('The download did not match its checksum, so it was thrown away.'); }
    require('child_process').spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 300);
    return true;
  } finally { updateBusy = false; }
}
function scheduleUpdateChecks() {
  const run = () => { if (S.autoUpdate) checkForUpdate().catch(() => {}); };
  setTimeout(run, 45 * 1000);
  setInterval(run, 12 * 3600 * 1000);
}

// ---------- ad blocker ----------------------------------------------------------------------------
// Ghostery's engine (MPL-2.0) with the uBlock-style "ads and trackers" lists. Lists are
// downloaded once and cached on disk, so later starts are offline and instant.
let blocker = null;
const tabOfContents = id => tabs.find(t => t.view && t.view.webContents.id === id);
const adPausedFor = url => S.adAllow.includes(urls.hostOf(url));
async function setupAdBlock() {
  try {
    const cache = dataFile('adblock-engine.bin');
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(net.fetch.bind(net), {
      path: cache,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
    const cosmetic = blocker.onInjectCosmeticFilters;
    blocker.onInjectCosmeticFilters = async (e, url, msg) => { if (S.adBlock && !adPausedFor(url)) return cosmetic(e, url, msg); };
    blocker.enableBlockingInSession(ses);
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      const t = tabOfContents(d.webContentsId);
      if (!S.adBlock || !t || adPausedFor(t.url)) return cb({});
      blocker.onBeforeRequest(d, r => { if (r && (r.cancel || r.redirectURL)) { t.blocked = (t.blocked || 0) + 1; if (!t.blockTimer) t.blockTimer = setTimeout(() => { t.blockTimer = null; push(); }, 500); } cb(r || {}); });
    });
    const headers = blocker.onHeadersReceived;
    ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, cb) => {
      const t = tabOfContents(d.webContentsId);
      if (!S.adBlock || (t && adPausedFor(t.url))) return cb({});
      headers(d, cb);
    });
  } catch (e) { console.error('adblock', e.message); }
}

function setupSession() {
  ses = session.fromPartition('persist:bnc');
  const ua = ses.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ bnc-browser\/\S+/i, '');
  ses.setUserAgent(ua);
  app.userAgentFallback = ua;

  // Extension background messages go to a local log (userData/extension.log, trimmed at 1 MB)
  // so a misbehaving extension such as Bitwarden can be diagnosed. Nothing leaves the computer.
  const extLog = path.join(app.getPath('userData'), 'extension.log');
  try { if (fs.existsSync(extLog) && fs.statSync(extLog).size > 1e6) fs.renameSync(extLog, extLog + '.old'); } catch {}
  ses.serviceWorkers.on('console-message', (_e, d) => {
    try { fs.appendFileSync(extLog, `${new Date().toISOString()} L${d.level} ${String(d.message).slice(0, 600).replace(/\s+/g, ' ')}
`); } catch {}
  });

  ses.webRequest.onBeforeSendHeaders((d, cb) => {
    if (S.sendGpc && /^https?:/i.test(d.url)) { d.requestHeaders['Sec-GPC'] = '1'; d.requestHeaders['DNT'] = '1'; }
    cb({ requestHeaders: d.requestHeaders });
  });

  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    let name = item.getFilename().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'download';
    let full = path.join(dir, name), n = 1;
    const ext = path.extname(name), base = path.basename(name, ext);
    while (fs.existsSync(full)) full = path.join(dir, `${base} (${n++})${ext}`);
    item.setSavePath(full);
    const rec = { id: uid() + '-' + Date.now(), name: path.basename(full), url: item.getURL(), path: full, total: item.getTotalBytes(), received: 0, state: 'progressing', time: Date.now() };
    downloads.data.items.unshift(rec);
    item.on('updated', () => { rec.received = item.getReceivedBytes(); rec.total = item.getTotalBytes(); push(); });
    item.once('done', (_ev, state) => { rec.state = state; rec.received = item.getReceivedBytes(); downloads.save(); push(); });
    push();
  });

  const SAFE = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'window-management', 'speaker-selection', 'deprecated-sync-clipboard-read']);
  const ASK = { media: 'use your camera or microphone', geolocation: 'know your location', notifications: 'show notifications', 'clipboard-read': 'read your clipboard', midi: 'use MIDI devices', 'display-capture': 'share your screen' };
  const originOf = d => { try { return new URL(d.requestingUrl || d.embeddingOrigin || '').origin; } catch { return ''; } };
  ses.setPermissionCheckHandler((_wc, perm, origin) => {
    if (SAFE.has(perm)) return true;
    const rec = S.sitePermissions[origin] || {};
    return rec[perm] === true;
  });
  ses.setPermissionRequestHandler(async (_wc, perm, cb, details) => {
    if (SAFE.has(perm)) return cb(true);
    const origin = originOf(details);
    if (origin.startsWith('bnc://')) return cb(false);
    if (!ASK[perm] || !origin) return cb(false);
    const rec = S.sitePermissions[origin] || (S.sitePermissions[origin] = {});
    if (typeof rec[perm] === 'boolean') return cb(rec[perm]);
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Permission request', message: `${urls.hostOf(origin) || origin} wants to ${ASK[perm]}.`,
      checkboxLabel: 'Remember my choice for this site', checkboxChecked: true,
    });
    const allow = r.response === 0;
    if (r.checkboxChecked) { rec[perm] = allow; settings.save(); }
    cb(allow);
  });

  const PAGES_DIR = path.join(__dirname, 'pages');
  ses.protocol.handle('bnc', async req => {
    const u = new URL(req.url);
    const name = u.hostname.toLowerCase();
    const known = urls.internalPage('bnc://' + name);
    let rel = u.pathname === '/' || u.pathname === '' ? `${known || 'error'}.html` : decodeURIComponent(u.pathname.slice(1));
    const file = path.normalize(path.join(PAGES_DIR, rel));
    if (!file.startsWith(PAGES_DIR + path.sep) || !fs.existsSync(file)) {
      const page = await fs.promises.readFile(path.join(PAGES_DIR, 'error.html'));
      return new Response(page, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self'" } });
    }
    const body = await fs.promises.readFile(file);
    const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
    return new Response(body, { headers: { 'content-type': type, 'content-security-policy': "default-src 'self'; img-src * data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'" } });
  });
}

// ---------- extensions (Chrome Web Store style, e.g. Bitwarden) ----------------------

const userExtRoot = () => path.join(app.getPath('userData'), 'extensions');
const isBundled = dir => !path.resolve(dir).startsWith(path.resolve(userExtRoot()));

function extensionDirs() {
  const roots = [path.join(__dirname, 'extensions'), path.join(process.resourcesPath || '', 'extensions')];
  const out = [];
  for (const r of roots) {
    try { for (const d of fs.readdirSync(r)) { const p = path.join(r, d); if (fs.existsSync(path.join(p, 'manifest.json'))) out.push(p); } } catch {}
  }
  const mine = userExtRoot();
  try { for (const d of fs.readdirSync(mine)) { const p = path.join(mine, d); if (fs.existsSync(path.join(p, 'manifest.json'))) out.push(p); } } catch {}
  return out;
}

// Extensions the user added live in userData/extensions. Deleting one that is loaded is done at
// the next start, because the extension layer cannot unload a running extension safely.
function sweepRemovedExtensions() {
  for (const dir of S.extGone) { try { if (!isBundled(dir)) fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  if (S.extGone.length) { S.extGone = []; settings.save(); }
}

function readManifest(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } }

async function extensionList() {
  const loaded = new Map(ses.extensions.getAllExtensions().map(e => [path.resolve(e.path), e]));
  const out = [];
  for (const dir of extensionDirs()) {
    const m = readManifest(dir); if (!m) continue;
    const e = loaded.get(path.resolve(dir));
    out.push({
      dir, id: e ? e.id : '', name: e && e.name ? e.name : (m.name || path.basename(dir)), version: m.version || '',
      description: /^__MSG_/.test(m.description || '') ? '' : (m.description || ''),
      bundled: isBundled(dir), enabled: !S.extOff.includes(dir), loaded: !!e, removed: S.extGone.includes(dir),
      perms: [...(m.permissions || []), ...(m.host_permissions || [])].map(String).slice(0, 12),
    });
  }
  return out.filter(x => !x.removed);
}

// Put an unpacked extension folder into the user's extensions, then load it.
async function installExtensionFolder(src) {
  const m = readManifest(src);
  if (!m) throw new Error('That folder has no manifest.json, so it is not an unpacked extension.');
  if (m.manifest_version !== 3 && m.manifest_version !== 2) throw new Error('Unsupported manifest version.');
  const safe = String(m.short_name || m.name || 'extension').replace(/[^\w.-]+/g, '_').replace(/^__MSG_.*$/, 'extension').slice(0, 40) + '-' + Date.now().toString(36);
  const dest = path.join(userExtRoot(), safe);
  fs.mkdirSync(userExtRoot(), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  const e = await ses.extensions.loadExtension(dest, { allowFileAccess: false });
  return { name: e.name, id: e.id };
}

// .crx (Chrome package) or .zip -> a folder, using Windows' own unzip.
async function installExtensionPackage(file) {
  const buf = fs.readFileSync(file);
  let zip = buf;
  if (buf.slice(0, 4).toString() === 'Cr24') {
    const ver = buf.readUInt32LE(4);
    const off = ver === 3 ? 12 + buf.readUInt32LE(8) : ver === 2 ? 16 + buf.readUInt32LE(8) + buf.readUInt32LE(12) : -1;
    if (off < 0) throw new Error('Unknown .crx format.');
    zip = buf.slice(off);
  }
  const tmp = fs.mkdtempSync(path.join(app.getPath('temp'), 'bnc-ext-'));
  const zipPath = path.join(tmp, 'pkg.zip'), out = path.join(tmp, 'out');
  fs.writeFileSync(zipPath, zip);
  await new Promise((res, rej) => require('child_process').execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${out.replace(/'/g, "''")}' -Force`], { windowsHide: true }, e => e ? rej(new Error('Could not unpack that file.')) : res()));
  let root = out;
  if (!fs.existsSync(path.join(root, 'manifest.json'))) { const sub = fs.readdirSync(out).map(d => path.join(out, d)).find(d => fs.existsSync(path.join(d, 'manifest.json'))); if (sub) root = sub; }
  try { return await installExtensionFolder(root); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function setupExtensions() {
  sweepRemovedExtensions();
  extensions = new ElectronChromeExtensions({
    session: ses,
    createTab: async details => {
      const t = openTab(details.url || 'bnc://newtab', { background: details.active === false });
      const v = ensureView(t);
      return [v.webContents, win];
    },
    selectTab: wc => { const t = tabs.find(x => x.view && x.view.webContents === wc); if (t) activate(t.id); },
    removeTab: wc => { const t = tabs.find(x => x.view && x.view.webContents === wc); if (t) closeTab(t.id); },
    assignTabDetails: (details, wc) => { const t = tabs.find(x => x.view && x.view.webContents === wc); if (t) { details.discarded = t.discarded; } },
  });
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
  for (const dir of extensionDirs()) {
    if (S.extOff.includes(dir)) continue;
    try { await ses.extensions.loadExtension(dir, { allowFileAccess: false }); }
    catch (e) { console.error('extension failed', dir, e.message); }
  }
}

// ---------- window --------------------------------------------------------------------------------

function createWindow() {
  const st = new Store(dataFile('window.json'), { width: 1360, height: 860, maximized: false });
  const b = st.data;
  win = new BrowserWindow({
    width: b.width, height: b.height, x: b.x, y: b.y, minWidth: 560, minHeight: 420,
    title: 'BNC Browser', backgroundColor: '#0b0d0f', show: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b0d0f', symbolColor: '#dfe5ea', height: TABSTRIP_H },
  });
  Menu.setApplicationMenu(null);

  chrome = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: false, nodeIntegration: false },
  });
  chrome.setBackgroundColor('#00000000');
  win.contentView.addChildView(chrome);
  chrome.webContents.on('before-input-event', (e, input) => { if (shortcut(input)) e.preventDefault(); });
  chrome.webContents.on('will-navigate', e => e.preventDefault());
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  chrome.webContents.loadFile(path.join(__dirname, 'ui', 'index.html'));

  win.on('resize', layout);
  win.on('maximize', () => { layout(); push(); });
  win.on('unmaximize', () => { layout(); push(); });
  win.on('close', () => {
    const r = win.getNormalBounds();
    Object.assign(st.data, { width: r.width, height: r.height, x: r.x, y: r.y, maximized: win.isMaximized() });
    st.flush(); saveSession(); sessionFile.flush(); settings.flush(); history.flush(); bookmarks.flush(); downloads.flush();
  });
  win.on('closed', () => { win = null; });
  if (b.maximized) win.maximize();
  win.show();
  chrome.webContents.once('did-finish-load', () => { restoreOrOpen(); });
}

function restoreOrOpen(extraUrls = []) {
  const d = sessionFile.data;
  if (S.restoreSession && d.tabs.length) {
    groups = (d.groups || []).map(g => ({ ...g }));
    const idMap = new Map();
    for (const g of groups) { const nid = uid(); idMap.set(g.id, nid); g.id = nid; }
    for (const s of d.tabs) {
      const t = makeTab(s.url, { pinned: s.pinned, groupId: idMap.get(s.groupId) || null });
      t.title = s.title || ''; t.favicon = s.favicon || ''; t.discarded = true;
      tabs.push(t);
    }
    pruneGroups();
    const a = tabs[Math.max(0, Math.min(d.active, tabs.length - 1))];
    activeId = a.id;
    attachActive();
  } else openTab('bnc://newtab');
  for (const u of extraUrls) openTab(u);
}

// ---------- ipc wiring -----------------------------------------------------------------------------

function wireIpc() {
  ipcMain.handle('ui:cmd', (e, name, arg) => {
    if (e.sender !== chrome.webContents) return;
    const f = commands[name];
    if (f) return f(arg);
  });
  ipcMain.handle('ui:suggest', (e, text) => (e.sender === chrome.webContents ? suggest(text) : []));
  ipcMain.handle('ui:ready', e => { if (e.sender === chrome.webContents) { governorTick(); return snapshot(); } });
  ipcMain.handle('page', async (e, name, arg) => {
    if (!fromBncPage(e)) throw new Error('not allowed');
    const f = pageApi[name];
    if (!f) throw new Error('unknown call');
    return f(arg);
  });
}

// ---------- boot -----------------------------------------------------------------------------------------

function urlsFromArgv(argv) {
  return argv.slice(1).filter(a => /^(https?:\/\/|bnc:\/\/)/i.test(a));
}

app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  for (const u of urlsFromArgv(argv)) openTab(u);
});

app.whenReady().then(() => {
  setupSession();
  wireIpc();
  createWindow();
  setupExtensions().catch(e => console.error('extensions', e));
  setupAdBlock();
  scheduleUpdateChecks();
  const extra = urlsFromArgv(process.argv);
  if (extra.length) chrome.webContents.once('did-finish-load', () => setTimeout(() => extra.forEach(u => openTab(u)), 50));
  setInterval(() => governorTick().catch(() => {}), 3000);
  if (process.env.BNC_TEST) globalThis.__bnc = { extensions: () => extensions, electron: require('electron'), tabs: () => tabs, groups: () => groups, commands, pageApi, S, snapshot, governorTick, discardTab, win: () => win, chrome: () => chrome, ses: () => ses, bookmarks, history, push };
});

app.on('window-all-closed', () => app.quit());
app.on('web-contents-created', (_e, wc) => {
  // Nothing may open a new top-level window or attach a webview on its own.
  wc.on('will-attach-webview', e => e.preventDefault());
});
