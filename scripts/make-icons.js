'use strict';
// Renders assets/logo.svg to PNGs and a multi-size Windows icon.  npm run icons
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path'); const os = require('os');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
app.whenReady().then(async () => { try {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8');
  const pngs = [];
  const w = new BrowserWindow({ show: false, width: 256, height: 256, frame: false, transparent: true, useContentSize: true });
  const tmp = path.join(os.tmpdir(), 'bnc-icon.html');
  fs.writeFileSync(tmp, `<html><body style="margin:0;background:transparent;overflow:hidden"><img id="i" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" style="display:block"></body></html>`);
  await w.loadFile(tmp);
  for (const n of SIZES) {
    w.setContentSize(n, n);
    await w.webContents.executeJavaScript(`(() => { const i = document.getElementById('i'); i.width = ${n}; i.height = ${n}; return i.decode(); })()`);
    await new Promise(r => setTimeout(r, 300));
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: n, height: n });
    pngs.push(img.getSize().width === n ? img.toPNG() : img.resize({ width: n, height: n, quality: 'best' }).toPNG());
  }
  w.destroy();
  fs.writeFileSync(path.join(__dirname, '..', 'assets', 'icon.png'), pngs[pngs.length - 1]);
  const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(SIZES.length, 4);
  let offset = 6 + 16 * SIZES.length; const dir = [];
  SIZES.forEach((n, i) => {
    const d = Buffer.alloc(16);
    d[0] = n >= 256 ? 0 : n; d[1] = n >= 256 ? 0 : n; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6);
    d.writeUInt32LE(pngs[i].length, 8); d.writeUInt32LE(offset, 12); offset += pngs[i].length; dir.push(d);
  });
  fs.writeFileSync(path.join(__dirname, '..', 'assets', 'icon.ico'), Buffer.concat([head, ...dir, ...pngs]));
  console.log('icons written', SIZES.join(','));
  } catch (e) { console.error('icons failed:', e); process.exitCode = 1; }
  app.quit();
});
