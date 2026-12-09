'use strict';
// Update check against the project's GitHub releases. Pure helpers, so they can be tested.
const crypto = require('crypto');
const fs = require('fs');

const REPO = 'PigeonBoi69/bnc-browser';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

const clean = v => String(v || '').replace(/^v/i, '').trim();

// Reads a GitHub "latest release" document. Returns null when it has no usable installer.
function parseRelease(doc) {
  if (!doc || !Array.isArray(doc.assets)) return null;
  const version = clean(doc.tag_name);
  const setup = doc.assets.find(a => /-setup\.exe$/i.test(a.name));
  const sum = setup && doc.assets.find(a => a.name === setup.name + '.sha256');
  const portable = doc.assets.find(a => /-portable\.exe$/i.test(a.name));
  if (!version || !setup) return null;
  const ok = u => typeof u === 'string' && u.startsWith(DOWNLOAD_PREFIX);
  if (!ok(setup.browser_download_url)) return null;
  return {
    version, name: doc.name || ('BNC Browser ' + version), notes: String(doc.body || '').slice(0, 1200), page: doc.html_url || '',
    setup: { url: setup.browser_download_url, size: setup.size || 0, name: setup.name },
    sha256: sum && ok(sum.browser_download_url) ? sum.browser_download_url : '',
    portable: portable && ok(portable.browser_download_url) ? portable.browser_download_url : '',
  };
}

// The newest published release is the one to be on. Different from what is running = update.
const isDifferent = (release, current) => !!release && clean(release.version) !== clean(current);

function parseSum(text) { const m = /\b([a-f0-9]{64})\b/i.exec(String(text || '')); return m ? m[1].toLowerCase() : ''; }

function sha256File(file) {
  return new Promise((res, rej) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', d => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')));
  });
}

module.exports = { API, REPO, DOWNLOAD_PREFIX, parseRelease, isDifferent, parseSum, sha256File, clean };
