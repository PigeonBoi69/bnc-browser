// Dev helper: node tests/shot.js  -> build/ui.png and build/page.png
const fs = require('fs'); const path = require('path');
const { launch } = require('./harness');
(async () => {
  const app = await launch();
  const out = path.join(__dirname, '..', 'build'); fs.mkdirSync(out, { recursive: true });
  const { startFake } = require('./fake-nextcloud'); const fake = await startFake();
  await app.run(`await __bnc.pageApi['nextcloud:save']({ url: 'http://127.0.0.1:${fake.port}', user: 'brock', pass: ${JSON.stringify(fake.pass)} })`);
  for (const [n, u] of [['Servers', 'https://example.com'], ['Servers', 'https://example.org'], ['Money', 'https://example.net']]) {
    await app.run(`__bnc.commands.newTab(); __bnc.commands.navigate(${JSON.stringify(u)})`);
  }
  await app.run(`
    const T = __bnc.tabs(); __bnc.commands.newGroup(T[1].id); __bnc.commands.renameGroup([__bnc.groups()[0].id, 'Servers']);
    __bnc.commands.moveTab([T[2].id, null, __bnc.groups()[0].id]); __bnc.commands.newGroup(T[3].id); __bnc.commands.renameGroup([__bnc.groups()[1].id, 'Money']);`);
  await app.sleep(4000);
  await app.run(`__bnc.commands.activate(__bnc.tabs()[0].id); __bnc.tabs()[0].view.webContents.reload(); for (const [t,u] of [['Home Assistant','http://192.168.1.50:8123'],['Jellyfin','https://jellyfin.example.com'],['CasaOS','http://192.168.1.112'],['Unraid','http://192.168.1.14'],['Vaultwarden','https://vault.example.com']]) await __bnc.pageApi['pins:add']({title:t,url:u});`);
  await app.sleep(3500);
  const shot = async (name, expr) => { const b64 = await app.run(`const i = await (${expr}).capturePage(); return i.toPNG().toString('base64')`); fs.writeFileSync(path.join(out, name), Buffer.from(b64, 'base64')); };
  await shot('ui.png', '__bnc.chrome().webContents');
  await shot('page.png', '__bnc.tabs()[0].view.webContents');
  for (const p of process.argv.slice(2)) { await app.run(`__bnc.commands.navigate('bnc://${p}')`); await app.sleep(1500); await shot(p + '.png', '__bnc.tabs()[0].view.webContents'); }
  await app.quit(); fake.server.close();
})();
