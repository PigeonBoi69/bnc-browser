'use strict';
// Downloads the open-source Chrome build of the Bitwarden extension from
// Bitwarden's own GitHub releases and unpacks it into extensions/bitwarden.
// Not committed to the repo (GPL, 100+ MB unpacked); run once: npm run fetch-bitwarden
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
(async () => {
  const rels = await (await fetch('https://api.github.com/repos/bitwarden/clients/releases?per_page=40', { headers: { 'user-agent': 'bnc-browser' } })).json();
  const rel = rels.find(r => r.tag_name.startsWith('browser-v') && r.assets.some(a => /^oss-dist-chrome-.*\.zip$/.test(a.name)));
  if (!rel) throw new Error('no Bitwarden browser release found');
  const asset = rel.assets.find(a => /^oss-dist-chrome-.*\.zip$/.test(a.name));
  const tmp = path.join(__dirname, '..', 'build', 'dl'); fs.mkdirSync(tmp, { recursive: true });
  const zip = path.join(tmp, asset.name);
  console.log('downloading', asset.name, (asset.size / 1e6).toFixed(0) + ' MB from', rel.html_url);
  fs.writeFileSync(zip, Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer()));
  const dest = path.join(__dirname, '..', 'extensions', 'bitwarden');
  fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
  execFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dest]);
  // A fixed public key gives the unpacked extension the same id on every install, so its
  // saved vault state and server address survive moving or updating the app folder.
  const mp = path.join(dest, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  // Electron has no chrome.scripting, which is how Bitwarden's background normally injects its
  // autofill scripts. Declaring them as ordinary content scripts (as Bitwarden's own Firefox
  // build does) makes the inline autofill menu work.
  const have = new Set(m.content_scripts.flatMap(c => c.js || []));
  const extra = ['content/bootstrap-autofill-overlay.js', 'content/bootstrap-autofill-overlay-menu.js', 'content/bootstrap-autofill-overlay-notifications.js'].filter(f => !have.has(f) && fs.existsSync(path.join(dest, f)));
  if (extra.length) m.content_scripts.push({ all_frames: true, js: extra, matches: ['*://*/*'], exclude_matches: ['*://*/*.xml*'], run_at: 'document_start' });
  // Bitwarden's passkey scripts replace navigator.credentials on every page and cannot finish a
  // passkey flow inside this browser; on sites that offer passkeys they hijack focus and block the
  // autofill menu. Blank them so the site's own sign-in and Bitwarden's login autofill work.
  for (const f of ['content/fido2-page-script.js', 'content/fido2-content-script.js']) {
    const fp = path.join(dest, f);
    if (fs.existsSync(fp)) fs.writeFileSync(fp, '// BNC Browser: Bitwarden passkey interception disabled.' + String.fromCharCode(10));
  }
  const bg = path.join(dest, 'background.js');
  const shim = fs.readFileSync(path.join(__dirname, 'scripting-shim.js'), 'utf8');
  const cur = fs.readFileSync(bg, 'utf8');
  if (!cur.includes('BNC Browser: minimal chrome.scripting')) fs.writeFileSync(bg, shim + String.fromCharCode(10) + cur);
  m.key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAvbVTybTEP5zc1vlh4RyRg4wESNGlPL+kyDdHeV/FjXrM99fcsH+ttj14szry0Qn2g59DCcyDCFimN31R9CUGysSbLUpGn92nSQUCfHBz8cwVfKnicA++P2UCdL3OWZ67APPkbKyI24FzdMCYRFCgHdXLkOsYEDg41UIAMGrqvTcYYw6HS2u/X/9/a71GLyxw/L8UQPF1hB6xi0uUX0WdnGzbk3xETJ/n8SOSY1/FuW/H+zpLOOPEOtuK4WfRupT8rEmzxQNy8SPAFQKgahPxGh0LeNV8A6DZQLtnWxzNp2zwkq9ZfLzP74iMqA4ab2cvUXmmtm7a0K9A0j/6iWS9+wIDAQAB';
  fs.writeFileSync(mp, JSON.stringify(m));
  console.log('unpacked', m.name, m.version, 'manifest', m.manifest_version);
})().catch(e => { console.error(e.message); process.exit(1); });
