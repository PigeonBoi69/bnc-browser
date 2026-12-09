'use strict';
// Shared helpers for bnc:// pages. `bnc.call` is the only way in to the browser.
const $ = (s, r = document) => r.querySelector(s);
const call = (n, a) => bnc.call(n, a);
function el(tag, props, ...kids) {
  const e = Object.assign(document.createElement(tag), props || {});
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
const fmtBytes = b => b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.round(b / 1024) + ' KB';
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const faviconFor = u => 'https://' + hostOf(u) + '/favicon.ico';
