'use strict';
async function draw() {
  const m = await call('memory:info');
  $('#sum').textContent = `${fmtBytes(m.total)} in use across ${m.processes} processes` + (m.cap ? `. Limit ${fmtBytes(m.cap)}.` : '. No limit set.');
  const list = $('#list'); list.replaceChildren();
  for (const t of [...m.tabs].sort((a, b) => b.bytes - a.bytes)) {
    list.append(el('div', { className: 'row' }, el('div', { className: 'main' }, el('div', { className: 't', textContent: t.title + (t.active ? '  (this window\'s current tab)' : '') }), el('div', { className: 'u', textContent: t.loaded ? 'Loaded' : 'Unloaded' })), el('span', { textContent: t.loaded ? fmtBytes(t.bytes) : '0' })));
  }
}
$('#discard').onclick = async () => { await call('memory:discard'); draw(); };
draw(); setInterval(draw, 2500);
