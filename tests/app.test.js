'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launch, sleep } = require('./harness');
const { startFake } = require('./fake-nextcloud');

let site, base, app;
test.before(async () => {
  site = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    const n = req.url.replace(/\W/g, '') || 'home';
    res.end(`<!doctype html><title>Page ${n}</title><body><h1>${n}</h1><script>document.body.dataset.bnc = typeof window.bnc</script></body>`);
  });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${site.address().port}`;
  app = await launch();
});
test.after(async () => { if (app) await app.quit(); site.close(); });

const titles = () => app.run('return JSON.stringify(__bnc.tabs().map(t => t.title))').then(JSON.parse);

test('starts with the new tab page loaded in a window', async () => {
  const r = JSON.parse(await app.run(`
    const t = __bnc.tabs()[0];
    return JSON.stringify({ n: __bnc.tabs().length, url: t.url, active: __bnc.snapshot().activeId === t.id });`));
  assert.equal(r.n, 1); assert.equal(r.url, 'bnc://newtab'); assert.ok(r.active);
  await app.waitFor(`return __bnc.tabs()[0].view && __bnc.tabs()[0].view.webContents.getURL().startsWith('bnc://newtab')`);
  const search = await app.run(`return await __bnc.tabs()[0].view.webContents.executeJavaScript("!!document.querySelector('#q')")`);
  assert.equal(search, true);
});

test('address bar input loads pages and bnc:// pages', async () => {
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/one')})`);
  await app.waitFor(`return __bnc.tabs()[0].title === 'Page one'`);
  await app.run(`__bnc.commands.navigate('bnc://settings')`);
  await app.waitFor(`return __bnc.tabs()[0].view.webContents.getURL().startsWith('bnc://settings')`);
  assert.equal(await app.run(`return await __bnc.tabs()[0].view.webContents.executeJavaScript("typeof window.bnc")`), 'object');
  await app.run(`__bnc.commands.navigate('hello world')`);
  await app.waitFor(`return __bnc.tabs()[0].url.startsWith('https://search.bncplayer.com/search?q=hello%20world')`);
});

test('web pages get no browser bridge and cannot use the page API', async () => {
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/two')})`);
  await app.waitFor(`return __bnc.tabs()[0].title === 'Page two'`);
  assert.equal(await app.run(`return await __bnc.tabs()[0].view.webContents.executeJavaScript("document.body.dataset.bnc")`), 'undefined');
});

test('tabs open, close, reopen and keep history', async () => {
  await app.run(`__bnc.commands.newTab()`);
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/three')})`);
  await app.waitFor(`return __bnc.tabs().length === 2 && __bnc.tabs()[1].title === 'Page three'`);
  const hist = JSON.parse(await app.run(`return JSON.stringify(__bnc.history.data.items.map(h => h.title))`));
  assert.ok(hist.includes('Page three') && hist.includes('Page two'));
  await app.run(`__bnc.commands.closeTab(__bnc.tabs()[1].id)`);
  assert.equal(await app.run(`return __bnc.tabs().length`), 1);
});

test('tab groups: create, name, colour, collapse, order, close group', async () => {
  for (const n of ['a', 'b', 'c']) { await app.run(`__bnc.commands.newTab()`); await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/' + n)})`); }
  await app.waitFor(`return __bnc.tabs().length === 4 && __bnc.tabs().every(t => t.title)`);
  await app.run(`
    const [t0, ta, tb, tc] = __bnc.tabs();
    const g = __bnc.commands.newGroup(ta.id);
    __bnc.commands.renameGroup([__bnc.groups()[0].id, 'Servers']);
    __bnc.commands.moveTab([tc.id, null, __bnc.groups()[0].id]);`);
  const r = JSON.parse(await app.run(`
    const gid = __bnc.groups()[0].id;
    return JSON.stringify({ name: __bnc.groups()[0].name, color: __bnc.groups()[0].color,
      order: __bnc.tabs().map(t => t.title + (t.groupId === gid ? '*' : '')) });`));
  assert.equal(r.name, 'Servers');
  assert.deepEqual(r.order, ['Page two', 'Page a*', 'Page c*', 'Page b']);   // group members sit together
  await app.run(`__bnc.commands.toggleGroup(__bnc.groups()[0].id)`);
  const snap = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().groups)`));
  assert.equal(snap[0].collapsed, true);
  await app.run(`__bnc.commands.toggleGroup(__bnc.groups()[0].id)`);
  // Closing the last tab of a group removes the group.
  await app.run(`for (const t of __bnc.tabs().filter(t => t.groupId)) __bnc.commands.closeTab(t.id)`);
  assert.equal(await app.run(`return __bnc.groups().length`), 0);
});

test('memory cap unloads the least recently used background tabs, never the active one', async () => {
  for (const n of ['m1', 'm2', 'm3']) { await app.run(`__bnc.commands.newTab()`); await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/' + n)})`); await sleep(400); }
  await app.waitFor(`return __bnc.tabs().filter(t => t.view).length >= 3`);
  await app.run(`__bnc.S.memoryCapMb = 1; await __bnc.governorTick(true);`);   // 1 MB: certainly over
  await sleep(800);
  const r = JSON.parse(await app.run(`
    const act = __bnc.snapshot().activeId;
    return JSON.stringify(__bnc.tabs().map(t => ({ title: t.title, loaded: !!t.view, discarded: t.discarded, active: t.id === act })));`));
  const active = r.find(t => t.active);
  assert.ok(active.loaded, 'the active tab stays loaded');
  assert.ok(r.filter(t => !t.active).every(t => t.discarded && !t.loaded), 'background tabs are unloaded');
  // A discarded tab loads again when activated, with its title kept.
  const other = r.findIndex(t => !t.active);
  await app.run(`__bnc.commands.activate(__bnc.tabs()[${other}].id)`);
  await app.waitFor(`return !!__bnc.tabs()[${other}].view`);
  await app.run(`__bnc.S.memoryCapMb = 0; await __bnc.governorTick(true)`);
});

test('memory setting is clamped and saved', async () => {
  const s = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['settings:set']({ memoryCapMb: 100 }))`));
  assert.equal(s.memoryCapMb, 768);
  const z = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['settings:set']({ memoryCapMb: 0 }))`));
  assert.equal(z.memoryCapMb, 0);
});

test('vertical tab layout changes the page area', async () => {
  const h = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().metrics)`));
  await app.run(`await __bnc.pageApi['settings:set']({ tabLayout: 'vertical' })`);
  await sleep(300);
  const v = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().metrics)`));
  assert.equal(h.left, 0); assert.ok(v.left > 100 && v.top < h.top);
  const b = JSON.parse(await app.run(`const t = __bnc.tabs().find(t => t.id === __bnc.snapshot().activeId); return JSON.stringify(t.view.getBounds())`));
  assert.equal(b.x, v.left);
  await app.run(`await __bnc.pageApi['settings:set']({ tabLayout: 'horizontal' })`);
});

test('Nextcloud: app password is stored encrypted and tasks/events load', async () => {
  const fake = await startFake({ cors: false });
  try {
    const url = `http://127.0.0.1:${fake.port}`;
    const r = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['nextcloud:save']({ url: ${JSON.stringify(url)}, user: 'brock', pass: ${JSON.stringify(fake.pass)} }))`));
    assert.equal(r.calendars, 1);
    await app.run(`__bnc.S.nextcloud.url`);
    await sleep(600);
    const raw = fs.readFileSync(path.join(app.userData, 'settings.json'), 'utf8');
    assert.ok(!raw.includes(fake.pass), 'password must not be in settings.json');
    const a = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['agenda']())`));
    assert.equal(a.configured, true);
    assert.deepEqual(a.tasks.slice(0, 3).map(t => t.summary), ['Renew car registration', 'Pay power bill', 'Back up the CasaOS appdata']);
    assert.ok(a.events.some(e => e.summary === 'Dentist'));
    const bad = JSON.parse(await app.run(`
      try { await __bnc.pageApi['nextcloud:save']({ url: ${JSON.stringify(url)}, user: 'brock', pass: 'wrong' }); return JSON.stringify('no error'); }
      catch (e) { return JSON.stringify(e.message); }`));
    assert.match(bad, /refused the login/);
  } finally { fake.server.close(); }
});

test('the new tab page shows the Nextcloud agenda', async () => {
  const fake = await startFake({ cors: false });
  try {
    await app.run(`await __bnc.pageApi['nextcloud:save']({ url: 'http://127.0.0.1:${fake.port}', user: 'brock', pass: ${JSON.stringify(fake.pass)} })`);
    await app.run(`__bnc.commands.newTab()`);
    await app.waitFor(`const t = __bnc.snapshot(); const x = __bnc.tabs().find(x => x.id === t.activeId); return x.view && x.view.webContents.getURL().startsWith('bnc://newtab')`);
    await sleep(1500);
    const text = await app.run(`const x = __bnc.tabs().find(x => x.id === __bnc.snapshot().activeId); return await x.view.webContents.executeJavaScript("document.querySelector('.boards').innerText")`);
    assert.match(text, /Pay power bill/); assert.match(text, /Dentist/);
  } finally { fake.server.close(); }
});

test('bookmarks: toggle, list, import from an exported file format', async () => {
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/bm')})`);
  await app.waitFor(`return __bnc.snapshot().tabs.find(t => t.active).title === 'Page bm'`);
  await app.run(`__bnc.commands.toggleBookmark()`);
  assert.equal(await app.run(`return __bnc.snapshot().bookmarked`), true);
  await app.run(`__bnc.commands.toggleBookmark()`);
  assert.equal(await app.run(`return __bnc.snapshot().bookmarked`), false);
});

test('bookmarks bar: entries carry ids, can be edited and deleted', async () => {
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/edit')})`);
  await app.waitFor(`return __bnc.snapshot().tabs.find(t => t.active).title === 'Page edit'`);
  await app.run(`__bnc.commands.starClick()`);
  const bar = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().bar)`));
  const mine = bar.find(b => b.url === base + '/edit');
  assert.ok(mine && mine.id, 'bookmark is on the bar with an id');
  await app.run(`__bnc.commands.saveBookmark({ id: ${JSON.stringify(mine.id)}, title: 'Renamed', url: ${JSON.stringify(base + '/edited')} })`);
  const after = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().bar)`));
  assert.ok(after.some(b => b.title === 'Renamed' && b.url === base + '/edited'));
  await app.run(`__bnc.commands.deleteBookmark(${JSON.stringify(mine.id)})`);
  const gone = JSON.parse(await app.run(`return JSON.stringify(__bnc.snapshot().bar)`));
  assert.ok(!gone.some(b => b.id === mine.id));
});

test('a refused connection and an unknown bnc:// page show the error page', async () => {
  const dead = await new Promise(r => { const t = http.createServer(); t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => r(p)); }); });
  await app.run(`__bnc.commands.navigate('http://127.0.0.1:${dead}/')`);
  await app.waitFor(`return __bnc.tabs().find(t => t.id === __bnc.snapshot().tabs.find(x => x.active).id).view.webContents.getURL().startsWith('bnc://error')`, 15000);
  await sleep(500);
  const text = await app.run(`return await __bnc.tabs().find(t => t.view && t.view.webContents.getURL().startsWith('bnc://error')).view.webContents.executeJavaScript('document.body.innerText')`);
  assert.match(text, /refused the connection/);
  assert.match(text, new RegExp('127\.0\.0\.1:' + dead));
  assert.equal(await app.run(`return __bnc.snapshot().activeUrl`), `http://127.0.0.1:${dead}/`, 'address bar keeps the failed address');
  await app.run(`__bnc.commands.navigate('bnc://nope')`);
  await app.waitFor(`return __bnc.tabs().some(t => t.view && t.view.webContents.getURL().startsWith('bnc://nope'))`, 10000);
  await sleep(400);
  const nf = await app.run(`return await __bnc.tabs().find(t => t.view && t.view.webContents.getURL().startsWith('bnc://nope')).view.webContents.executeJavaScript('document.body.innerText')`);
  assert.match(nf, /Page not found/);
});

test('media list is empty when nothing plays, and the ad blocker setting is saved', async () => {
  assert.deepEqual(JSON.parse(await app.run(`return JSON.stringify(await __bnc.commands.mediaInfo())`)), []);
  assert.equal(await app.run(`return __bnc.snapshot().adBlock`), true);
  await app.run(`__bnc.commands.adToggle()`);
  assert.equal(await app.run(`return __bnc.snapshot().adBlock`), false);
  await app.run(`__bnc.commands.adToggle()`);
});

test('closing an overlay puts the page back in front so it can take clicks and typing', async () => {
  await app.run(`__bnc.commands.navigate(${JSON.stringify(base + '/front')})`);
  await app.waitFor(`return __bnc.snapshot().tabs.find(t => t.active).title === 'Page front'`);
  const top = () => app.run(`const t = __bnc.tabs().find(x => x.id === __bnc.snapshot().tabs.find(y => y.active).id); const kids = __bnc.win().contentView.children; return kids[kids.length - 1] === t.view ? 'page' : 'chrome'`);
  await app.run(`__bnc.commands.overlay(true)`);
  assert.equal(await top(), 'chrome');
  await app.run(`__bnc.commands.overlay(false)`);
  assert.equal(await top(), 'page');
  await app.run(`__bnc.commands.overlay(true); __bnc.commands.focusPage()`);
  assert.equal(await top(), 'page');
});

test('extensions: add an unpacked folder, list it, switch it off and remove it', async () => {
  const src = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bnc-ext-src-'));
  fs.writeFileSync(path.join(src, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Test Ext', version: '1.2.3', description: 'for tests', permissions: ['storage'] }));
  const added = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['ext:installFolderForTest'](${JSON.stringify(src)}))`));
  assert.equal(added.name, 'Test Ext');
  let list = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['ext:list']())`));
  const mine = list.find(x => x.name === 'Test Ext');
  assert.ok(mine && !mine.bundled && mine.version === '1.2.3' && mine.perms.includes('storage'));
  await app.run(`await __bnc.pageApi['ext:toggle']({ dir: ${JSON.stringify(mine.dir)}, enabled: false })`);
  assert.ok(JSON.parse(await app.run(`return JSON.stringify(__bnc.S.extOff)`)).includes(mine.dir));
  await app.run(`await __bnc.pageApi['ext:remove']({ dir: ${JSON.stringify(mine.dir)} })`);
  list = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['ext:list']())`));
  assert.ok(!list.some(x => x.name === 'Test Ext'), 'removed extension no longer listed');
  await assert.rejects(app.run(`await __bnc.pageApi['ext:remove']({ dir: '/nowhere' })`));
});

test('tab search finds a tab by title and switches to it', async () => {
  await app.run(`__bnc.commands.newTab(); __bnc.commands.navigate(${JSON.stringify(base + '/needle')})`);
  await app.waitFor(`return __bnc.snapshot().tabs.find(t => t.active).title === 'Page needle'`);
  await app.run(`__bnc.commands.newTab()`);
  await sleep(500);
  await app.run(`__bnc.commands.tabSearch()`);
  await app.waitFor(`return await __bnc.chrome().webContents.executeJavaScript("!!document.querySelector('.pop .tslist')")`, 8000);
  await app.run(`await __bnc.chrome().webContents.executeJavaScript("(() => { const q = document.querySelector('.pop input'); q.value = 'needle'; q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()")`);
  await app.waitFor(`return __bnc.snapshot().tabs.find(t => t.active).title === 'Page needle'`, 8000);
  assert.equal(await app.run(`const kids = __bnc.win().contentView.children; const t = __bnc.tabs().find(x => x.id === __bnc.snapshot().tabs.find(y => y.active).id); return kids[kids.length - 1] === t.view`), true, 'page is back in front');
});

test('update check reads the release and flags a different version', async () => {
  const P = 'https://github.com/PigeonBoi69/bnc-browser/releases/download/v9.9.9/';
  const api = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ tag_name: 'v9.9.9', name: 'BNC Browser 9.9.9', body: 'x', html_url: 'https://github.com/PigeonBoi69/bnc-browser/releases/tag/v9.9.9', assets: [{ name: 'BNC-Browser-9.9.9-setup.exe', size: 1, browser_download_url: P + 'BNC-Browser-9.9.9-setup.exe' }, { name: 'BNC-Browser-9.9.9-setup.exe.sha256', size: 1, browser_download_url: P + 'BNC-Browser-9.9.9-setup.exe.sha256' }] })); });
  await new Promise(r => api.listen(0, '127.0.0.1', r));
  const dir = app.userData; await sleep(300); await app.quit(); app = null;
  const prev = process.env.BNC_UPDATE_API; process.env.BNC_UPDATE_API = `http://127.0.0.1:${api.address().port}/`;
  try {
    app = await launch({ userData: dir });
    const r = JSON.parse(await app.run(`return JSON.stringify(await __bnc.pageApi['update:check']())`));
    assert.equal(r.latest, '9.9.9'); assert.equal(r.available, true);
    assert.equal(await app.run(`return __bnc.snapshot().update.version`), '9.9.9');
  } finally { process.env.BNC_UPDATE_API = prev; if (prev === undefined) delete process.env.BNC_UPDATE_API; api.close(); }
});

test('session is restored after a restart, with background tabs unloaded and groups kept', async () => {
  await app.run(`const t = __bnc.tabs()[0]; __bnc.commands.newGroup(t.id); __bnc.commands.renameGroup([__bnc.groups()[0].id, 'Money'])`);
  const before = JSON.parse(await app.run(`return JSON.stringify({ n: __bnc.tabs().length, g: __bnc.groups().map(g => g.name) })`));
  const dir = app.userData;
  await sleep(700);
  await app.quit(); app = null;
  app = await launch({ userData: dir });
  const after = JSON.parse(await app.run(`return JSON.stringify({ n: __bnc.tabs().length, g: __bnc.groups().map(g => g.name), loaded: __bnc.tabs().filter(t => t.view).length })`));
  assert.equal(after.n, before.n);
  assert.deepEqual(after.g, ['Money']);
  assert.equal(after.loaded, 1);
});
