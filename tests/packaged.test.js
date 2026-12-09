'use strict';
// Smoke test of the built app: node --test tests/packaged.test.js (after npm run dist:win)
const test = require('node:test'); const assert = require('node:assert/strict'); const path = require('path'); const fs = require('fs');
const { launch } = require('./harness');
const exe = path.join(__dirname, '..', 'release', 'win-unpacked', 'BNC Browser.exe');
test('the packaged app starts, shows the new tab and serves bnc:// pages', { skip: !fs.existsSync(exe), timeout: 60000 }, async () => {
  const app = await launch({ exe });
  try {
    await app.waitFor(`return __bnc.tabs()[0].view && __bnc.tabs()[0].view.webContents.getURL().startsWith('bnc://newtab')`);
    await app.run(`__bnc.commands.navigate('bnc://settings')`);
    await app.waitFor(`return __bnc.tabs()[0].view.webContents.getURL().startsWith('bnc://settings')`);
    const ua = await app.run(`return __bnc.ses().getUserAgent()`);
    assert.ok(!/Electron/.test(ua));
    await app.waitFor(`return __bnc.ses().extensions.getAllExtensions().some(e => e.name.includes('Bitwarden'))`, 30000);
  } finally { await app.quit(); }
});
