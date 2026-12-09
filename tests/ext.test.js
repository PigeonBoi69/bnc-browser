'use strict';
// Bitwarden (Chrome build) running inside BNC Browser. Needs: npm run fetch-bitwarden
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'); const fs = require('fs'); const path = require('path');
const { launch, sleep } = require('./harness');
const has = fs.existsSync(path.join(__dirname, '..', 'extensions', 'bitwarden', 'manifest.json'));

test('Bitwarden loads, shows in the toolbar, opens its popup and injects into login pages', { skip: !has, timeout: 120000 }, async () => {
  const site = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Login</title><form><input type="text" name="user" autocomplete="username"><input type="password" name="pw" autocomplete="current-password"></form>'); });
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  const app = await launch();
  try {
    await app.waitFor(`return __bnc.extensions() && __bnc.ses().extensions.getAllExtensions().some(e => e.name.includes('Bitwarden'))`, 30000);
    // toolbar button with its icon
    await app.waitFor(`return await __bnc.chrome().webContents.executeJavaScript("(() => { const r = document.querySelector('#actions').shadowRoot; const b = r && r.querySelector('.action'); return !!b && getComputedStyle(b).backgroundImage.includes('crx://'); })()")`, 20000);
    // content script world in a page with a login form
    const url = `http://127.0.0.1:${site.address().port}/`;
    await app.run(`__bnc.commands.navigate(${JSON.stringify(url)})`);
    await app.waitFor(`return __bnc.tabs()[0].title === 'Login'`);
    const worlds = await app.run(`
      const wc = __bnc.tabs()[0].view.webContents;
      const seen = [];
      wc.debugger.attach('1.3');
      wc.debugger.on('message', (_e, m, p) => { if (m === 'Runtime.executionContextCreated') seen.push(p.context.origin); });
      await wc.debugger.sendCommand('Runtime.enable');
      wc.reload();
      await new Promise(r => setTimeout(r, 3500));
      wc.debugger.detach();
      return JSON.stringify(seen);`);
    assert.ok(JSON.parse(worlds).some(o => o.startsWith('chrome-extension://')), 'a Bitwarden content script world exists: ' + worlds);
    // popup
    await app.run(`await __bnc.chrome().webContents.executeJavaScript("document.querySelector('#actions').shadowRoot.querySelector('[part=action]').click()")`);
    await app.waitFor(`return __bnc.electron.webContents.getAllWebContents().some(w => w.getURL().includes('popup/index.html'))`, 15000);
    await app.waitFor(`const w = __bnc.electron.webContents.getAllWebContents().find(w => w.getURL().includes('popup/index.html')); return (await w.executeJavaScript('document.body.innerText')).includes('Log in')`, 20000);
    const text = await app.run(`const w = __bnc.electron.webContents.getAllWebContents().find(w => w.getURL().includes('popup/index.html')); return await w.executeJavaScript('document.body.innerText')`);
    assert.match(text, /Log in/);
    // the popup must sit inside the browser window, not hang out of it
    const fit = JSON.parse(await app.run(`
      const w = __bnc.electron.webContents.getAllWebContents().find(w => w.getURL().includes('popup/index.html'));
      const pb = __bnc.electron.BrowserWindow.fromWebContents(w).getBounds(), wb = __bnc.win().getBounds();
      return JSON.stringify({ left: pb.x - wb.x, right: wb.x + wb.width - (pb.x + pb.width), top: pb.y - wb.y });`));
    assert.ok(fit.left >= 0 && fit.right >= 0 && fit.top > 40, 'popup inside window: ' + JSON.stringify(fit));
  } finally { await app.quit(); site.close(); }
});
