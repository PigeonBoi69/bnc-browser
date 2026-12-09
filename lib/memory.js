'use strict';
// Memory cap policy. The browser has no hard OS limit on itself (Windows job
// objects are not reachable from Electron), so this decides which background
// tabs to unload when the total goes over the cap. Pure function: the caller
// supplies the numbers and does the unloading.

const MB = 1024 * 1024;

// tabs: [{ id, bytes, lastActive, active, pinned, audible, loaded }]
// Returns { discard: [ids], over: bool, stillOver: bool }.
// Drops least-recently-used first, until the total is under 90% of the cap
// (so it does not bounce straight back over).
function planDiscards({ capBytes, totalBytes, baseBytes, tabs }) {
  if (!capBytes || totalBytes <= capBytes) return { discard: [], over: false, stillOver: false };
  const target = capBytes * 0.9;
  let total = totalBytes;
  const discard = [];
  const candidates = tabs
    .filter(t => t.loaded && !t.active && !t.audible && !t.pinned)
    .sort((a, b) => a.lastActive - b.lastActive);
  for (const t of candidates) {
    if (total <= target) break;
    discard.push(t.id);
    total -= t.bytes;
  }
  return { discard, over: true, stillOver: total > capBytes };
}

// A value that cannot work: the browser process and GPU alone use a few hundred MB.
function clampCapMb(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return 0;      // 0 = no cap
  return Math.min(Math.max(n, 768), 65536);
}

// V8 heap limit for each renderer so one runaway page cannot eat the whole cap.
function heapFlagMb(capMb) {
  if (!capMb) return 0;
  return Math.max(256, Math.min(4096, Math.floor(capMb * 0.35)));
}

module.exports = { MB, planDiscards, clampCapMb, heapFlagMb };
