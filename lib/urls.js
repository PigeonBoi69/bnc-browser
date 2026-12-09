'use strict';
// Address bar input -> URL, and the bnc:// internal pages.

const PAGES = ['newtab', 'settings', 'bookmarks', 'history', 'downloads', 'about', 'memory', 'extensions', 'error'];
const ALIASES = { home: 'newtab', options: 'settings', preferences: 'settings', config: 'settings', downloads: 'downloads', help: 'about' };

function internalPage(url) {
  const m = /^bnc:\/\/([a-z]+)(?:[/?#]|$)/i.exec(url || '');
  if (!m) return null;
  const name = m[1].toLowerCase();
  const page = ALIASES[name] || name;
  return PAGES.includes(page) ? page : null;
}

// What the user typed -> something loadable. `searchUrl` has {q}.
function resolveInput(text, searchUrl) {
  const t = String(text || '').trim();
  if (!t) return 'bnc://newtab';
  if (/^bnc:/i.test(t)) {
    const m = /^bnc:\/*([a-z]*)(.*)$/i.exec(t);
    const name = (m[1] || 'newtab').toLowerCase();
    return 'bnc://' + (ALIASES[name] || name) + m[2];
  }
  if (/^(https?|file|about|view-source|chrome|devtools):/i.test(t)) return t;
  if (/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?([/?#].*)?$/i.test(t)) return 'http://' + t;
  if (/^\[[0-9a-f:]+\](:\d+)?([/?#].*)?$/i.test(t)) return 'http://' + t;
  if (!/\s/.test(t) && /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t)) return 'https://' + t;
  return searchUrl.replace('{q}', encodeURIComponent(t));
}

// What the address bar shows for a loaded URL.
function displayUrl(url) {
  if (!url || url === 'bnc://newtab') return '';
  return url.replace(/^https:\/\//, '').replace(/^([^/?#]+)\/$/, '$1');
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

module.exports = { PAGES, internalPage, resolveInput, displayUrl, hostOf };
