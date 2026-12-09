'use strict';
// Bookmark import: Chrome/Edge/Brave (Bookmarks JSON), Firefox (places.sqlite),
// and Netscape HTML exports from anywhere. Returns [{ title, url, folder }].
const fs = require('fs');
const os = require('os');
const path = require('path');

function walkChromium(node, trail, out) {
  if (!node) return;
  if (node.type === 'url' && /^https?:/i.test(node.url || '')) out.push({ title: node.name || node.url, url: node.url, folder: trail.join(' / ') });
  for (const c of node.children || []) walkChromium(c, node.type === 'folder' && node.name ? [...trail, node.name] : trail, out);
}
function parseChromium(text) {
  const j = JSON.parse(text), out = [];
  for (const [key, label] of [['bookmark_bar', 'Bookmarks bar'], ['other', 'Other bookmarks'], ['synced', 'Mobile bookmarks']]) {
    if (j.roots && j.roots[key]) walkChromium({ ...j.roots[key], name: '' }, [label], out);
  }
  return out;
}

function parseNetscape(html) {
  const out = [], stack = [];
  const re = /<DT><H3[^>]*>([\s\S]*?)<\/H3>|<DT><A\s+([^>]*)>([\s\S]*?)<\/A>|<\/DL>/gi;
  let m;
  const unesc = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) stack.push(unesc(m[1]));
    else if (m[2] !== undefined) {
      const href = /HREF="([^"]*)"/i.exec(m[2]);
      if (href && /^https?:/i.test(href[1])) out.push({ title: unesc(m[3]) || href[1], url: unesc(href[1]), folder: stack.join(' / ') });
    } else stack.pop();
  }
  return out;
}

function readFirefox(file) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = path.join(os.tmpdir(), 'bnc-places-' + process.pid + '.sqlite');
  fs.copyFileSync(file, tmp);                       // Firefox keeps the original locked
  for (const ext of ['-wal']) { try { fs.copyFileSync(file + ext, tmp + ext); } catch {} }
  const db = new DatabaseSync(tmp, { readOnly: true });
  try {
    const rows = db.prepare(`SELECT b.id, b.parent, b.type, b.title, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk`).all();
    const byId = new Map(rows.map(r => [r.id, r]));
    const names = { 1: '', 2: 'Bookmarks menu', 3: 'Bookmarks bar', 4: 'Other bookmarks', 5: 'Mobile bookmarks' };
    const trail = id => {
      const parts = [];
      for (let r = byId.get(id); r && r.id > 1; r = byId.get(r.parent)) parts.unshift(names[r.id] || r.title || '');
      return parts.filter(Boolean).join(' / ');
    };
    return rows.filter(r => r.type === 1 && /^https?:/i.test(r.url || '')).map(r => ({ title: r.title || r.url, url: r.url, folder: trail(r.parent) }));
  } finally {
    db.close();
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) { try { fs.unlinkSync(f); } catch {} }
  }
}

// Installed browsers we can read from.
function detect(env = process.env) {
  const L = env.LOCALAPPDATA || '', A = env.APPDATA || '';
  const found = [];
  for (const [name, rel] of [
    ['Chrome', 'Google/Chrome/User Data'], ['Edge', 'Microsoft/Edge/User Data'],
    ['Brave', 'BraveSoftware/Brave-Browser/User Data'], ['Chromium', 'Chromium/User Data'], ['Vivaldi', 'Vivaldi/User Data'],
  ]) {
    const root = path.join(L, rel);
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter(d => d === 'Default' || /^Profile \d+$/.test(d)); } catch {}
    for (const d of dirs) {
      const file = path.join(root, d, 'Bookmarks');
      if (fs.existsSync(file)) found.push({ id: `${name}:${d}`, label: `${name} (${d})`, kind: 'chromium', file });
    }
  }
  const ffRoot = path.join(A, 'Mozilla/Firefox/Profiles');
  try {
    for (const d of fs.readdirSync(ffRoot)) {
      const file = path.join(ffRoot, d, 'places.sqlite');
      if (fs.existsSync(file)) found.push({ id: 'Firefox:' + d, label: `Firefox (${d.replace(/^[^.]*\./, '')})`, kind: 'firefox', file });
    }
  } catch {}
  return found;
}

function load(src) {
  if (src.kind === 'chromium') return parseChromium(fs.readFileSync(src.file, 'utf8'));
  if (src.kind === 'firefox') return readFirefox(src.file);
  if (src.kind === 'html') return parseNetscape(fs.readFileSync(src.file, 'utf8'));
  throw new Error('unknown source');
}

module.exports = { parseChromium, parseNetscape, readFirefox, detect, load };
