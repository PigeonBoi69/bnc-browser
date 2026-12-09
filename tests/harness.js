'use strict';
// Starts the real app and drives its main process over the Node inspector.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const electron = require('electron');            // path to electron.exe
const root = path.join(__dirname, '..');

const getJson = url => new Promise((res, rej) => http.get(url, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch({ userData, args = [], exe } = {}) {
  userData = userData || fs.mkdtempSync(path.join(os.tmpdir(), 'bnc-test-'));
  const port = 9300 + Math.floor(Math.random() * 600);
  const env = { ...process.env, BNC_TEST: '1', BNC_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  const proc = spawn(exe || electron, exe ? [`--inspect=${port}`, ...args] : [`--inspect=${port}`, root, ...args], { stdio: 'ignore', env });
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { target = (await getJson(`http://127.0.0.1:${port}/json/list`))[0]; } catch {}
  }
  if (!target) { proc.kill(); throw new Error('no inspector'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) wait.get(d.id)(d); };
  const send = (method, params) => new Promise(r => { const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  // Evaluate an expression in the main process; promises are awaited.
  const run = async expr => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, replMode: false });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails));
    return r.result.result.value;
  };
  for (let i = 0; i < 60; i++) { if (await run('return !!globalThis.__bnc && __bnc.tabs().length > 0').catch(() => false)) break; await sleep(500); }
  return {
    userData, run, sleep,
    async waitFor(expr, ms = 15000) { const t = Date.now(); for (;;) { const v = await run(expr).catch(() => false); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting for: ' + expr); await sleep(250); } },
    async quit() { try { await run('__bnc.electron.app.exit(0)'); } catch {} ws.close(); await sleep(500); proc.kill(); },
  };
}
module.exports = { launch, sleep };
