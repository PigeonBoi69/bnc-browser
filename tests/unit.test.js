'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const urls = require('../lib/urls');
const mem = require('../lib/memory');
const importers = require('../lib/importers');
const ical = require('../lib/ical');
const nextcloud = require('../lib/nextcloud');
const { startFake } = require('./fake-nextcloud');
const S = 'https://search.bncplayer.com/search?q={q}';

test('address bar input', () => {
  assert.equal(urls.resolveInput('example.com/a b', S).startsWith('https://search'), true);
  assert.equal(urls.resolveInput('example.com/a', S), 'https://example.com/a');
  assert.equal(urls.resolveInput('hello world', S), 'https://search.bncplayer.com/search?q=hello%20world');
  assert.equal(urls.resolveInput('localhost:3000', S), 'http://localhost:3000');
  assert.equal(urls.resolveInput('192.168.1.14:8080/x', S), 'http://192.168.1.14:8080/x');
  assert.equal(urls.resolveInput('https://a.b/c', S), 'https://a.b/c');
  assert.equal(urls.resolveInput('bnc://settings', S), 'bnc://settings');
  assert.equal(urls.resolveInput('bnc://options#memory', S), 'bnc://settings#memory');
  assert.equal(urls.resolveInput('', S), 'bnc://newtab');
  assert.equal(urls.resolveInput('javascript:alert(1)', S).startsWith('https://search'), true, 'javascript: is a search, not a script');
});
test('internal pages', () => {
  assert.equal(urls.internalPage('bnc://memory'), 'memory');
  assert.equal(urls.internalPage('bnc://nope'), null);
  assert.equal(urls.displayUrl('bnc://newtab'), '');
  assert.equal(urls.displayUrl('https://example.com/'), 'example.com');
});

const tab = (id, mb, age, o = {}) => ({ id, bytes: mb * mem.MB, lastActive: 1000 - age, active: false, pinned: false, audible: false, loaded: true, ...o });
test('memory plan: oldest background tabs go first until under 90% of the cap', () => {
  const tabs = [tab(1, 300, 50), tab(2, 300, 10), tab(3, 300, 30), tab(4, 300, 0, { active: true })];
  const p = mem.planDiscards({ capBytes: 1000 * mem.MB, totalBytes: 1400 * mem.MB, tabs });
  assert.deepEqual(p.discard, [1, 3]);         // 1400 -> 1100 -> 800 (target 900)
  assert.equal(p.over, true); assert.equal(p.stillOver, false);
});
test('memory plan: never touches active, pinned, audible or already unloaded tabs', () => {
  const tabs = [tab(1, 400, 90, { pinned: true }), tab(2, 400, 80, { audible: true }), tab(3, 400, 70, { loaded: false }), tab(4, 400, 0, { active: true })];
  const p = mem.planDiscards({ capBytes: 500 * mem.MB, totalBytes: 1600 * mem.MB, tabs });
  assert.deepEqual(p.discard, []); assert.equal(p.stillOver, true);
});
test('memory plan: under the cap or no cap does nothing', () => {
  assert.deepEqual(mem.planDiscards({ capBytes: 0, totalBytes: 9e9, tabs: [tab(1, 1, 1)] }).discard, []);
  assert.equal(mem.planDiscards({ capBytes: 1e9, totalBytes: 5e8, tabs: [tab(1, 1, 1)] }).over, false);
});
test('memory cap values', () => {
  assert.equal(mem.clampCapMb(0), 0); assert.equal(mem.clampCapMb('abc'), 0); assert.equal(mem.clampCapMb(100), 768);
  assert.equal(mem.clampCapMb(4096), 4096); assert.equal(mem.clampCapMb(1e9), 65536);
  assert.equal(mem.heapFlagMb(0), 0); assert.equal(mem.heapFlagMb(2048), 716); assert.equal(mem.heapFlagMb(65536), 4096);
});

test('import: Chrome/Edge/Brave Bookmarks file', () => {
  const j = { roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [
    { type: 'url', name: 'Home Assistant', url: 'http://192.168.1.50:8123/' },
    { type: 'folder', name: 'Servers', children: [{ type: 'url', name: 'CasaOS', url: 'http://192.168.1.112/' }, { type: 'url', name: 'bad', url: 'javascript:1' }] }] },
    other: { type: 'folder', name: 'Other', children: [{ type: 'url', name: 'News', url: 'https://example.com/n' }] } } };
  const r = importers.parseChromium(JSON.stringify(j));
  assert.deepEqual(r.map(b => [b.title, b.folder]), [['Home Assistant', 'Bookmarks bar'], ['CasaOS', 'Bookmarks bar / Servers'], ['News', 'Other bookmarks']]);
});
test('import: Netscape HTML', () => {
  const html = '<DL><p><DT><H3>Money</H3><DL><p><DT><A HREF="https://bank.example/" ADD_DATE="1">My &amp; Bank</A></DL><p><DT><A HREF="https://top.example/">Top</A></DL>';
  const r = importers.parseNetscape(html);
  assert.deepEqual(r, [{ title: 'My & Bank', url: 'https://bank.example/', folder: 'Money' }, { title: 'Top', url: 'https://top.example/', folder: '' }]);
});
test('import: Firefox places.sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const f = path.join(os.tmpdir(), 'places-test-' + process.pid + '.sqlite');
  fs.rmSync(f, { force: true });
  const db = new DatabaseSync(f);
  db.exec(`CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT); CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, title TEXT);
    INSERT INTO moz_bookmarks VALUES (1,2,NULL,0,'root'),(2,2,NULL,1,'menu'),(3,2,NULL,1,'toolbar'),(10,2,NULL,3,'Servers');
    INSERT INTO moz_places VALUES (1,'https://search.bncplayer.com/'),(2,'place:folder=1');
    INSERT INTO moz_bookmarks VALUES (11,1,1,10,'BNC Search'),(12,1,2,3,'smart');`);
  db.close();
  const r = importers.readFirefox(f);
  assert.deepEqual(r, [{ title: 'BNC Search', url: 'https://search.bncplayer.com/', folder: 'Bookmarks bar / Servers' }]);
  fs.rmSync(f, { force: true });
});

test('calendar parsing', () => {
  const [t] = ical.parseICal('BEGIN:VTODO\r\nSUMMARY:Pay power\\, water\r\nDUE;VALUE=DATE:20261215\r\nBEGIN:VALARM\r\nSUMMARY:ignore\r\nEND:VALARM\r\nEND:VTODO');
  assert.equal(t.summary, 'Pay power, water'); assert.equal(t.due.getDate(), 15); assert.equal(t.completed, false);
  const [e] = ical.parseICal('BEGIN:VEVENT\r\nSUMMARY:Den\r\n tist\r\nDTSTART:20261210T000000Z\r\nEND:VEVENT');
  assert.equal(e.summary, 'Dentist'); assert.equal(e.start.toISOString(), '2026-12-10T00:00:00.000Z');
});

test('Nextcloud client against the fake server', async () => {
  const f = await startFake();
  try {
    const url = 'http://127.0.0.1:' + f.port;
    const a = await nextcloud.fetchAgenda(url, f.user, f.pass);
    assert.equal(a.calendars, 1);
    assert.equal(a.tasks.length, 4); assert.equal(a.tasks[0].summary, 'Renew car registration');
    assert.ok(a.events.length >= 3);
    await assert.rejects(nextcloud.fetchAgenda(url, f.user, 'wrong'), /refused the login/);
  } finally { f.server.close(); }
});

test('update: release parsing, checksum and version rules', async () => {
  const upd = require('../lib/update');
  const P = upd.DOWNLOAD_PREFIX + 'v0.2.0/';
  const doc = { tag_name: 'v0.2.0', name: 'BNC Browser 0.2.0', body: 'notes', html_url: 'https://github.com/x', assets: [
    { name: 'BNC-Browser-0.2.0-setup.exe', size: 5, browser_download_url: P + 'BNC-Browser-0.2.0-setup.exe' },
    { name: 'BNC-Browser-0.2.0-setup.exe.sha256', size: 90, browser_download_url: P + 'BNC-Browser-0.2.0-setup.exe.sha256' },
    { name: 'BNC-Browser-0.2.0-portable.exe', size: 5, browser_download_url: P + 'BNC-Browser-0.2.0-portable.exe' }] };
  const r = upd.parseRelease(doc);
  assert.equal(r.version, '0.2.0'); assert.ok(r.sha256); assert.ok(r.portable);
  assert.equal(upd.isDifferent(r, '0.1.2'), true);
  assert.equal(upd.isDifferent(r, '0.2.0'), false);
  // an installer hosted anywhere else is refused
  const evil = JSON.parse(JSON.stringify(doc)); evil.assets[0].browser_download_url = 'https://evil.example.com/setup.exe';
  assert.equal(upd.parseRelease(evil), null);
  assert.equal(upd.parseRelease({ tag_name: 'v1', assets: [] }), null);
  const text = 'ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789  BNC-Browser-0.2.0-setup.exe';
  assert.equal(upd.parseSum(text), text.slice(0, 64).toLowerCase());
  assert.equal(upd.parseSum('nonsense'), '');
  const f = require('path').join(require('os').tmpdir(), 'bnc-sum-test.bin'); require('fs').writeFileSync(f, 'hello');
  assert.equal(await upd.sha256File(f), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});
