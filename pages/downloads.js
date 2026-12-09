'use strict';
async function draw() {
  const items = await call('downloads:list');
  const list = $('#list'); list.replaceChildren();
  if (!items.length) { list.append(el('p', { className: 'empty', textContent: 'Files you download appear here.' })); return; }
  for (const d of items) {
    const status = d.state === 'progressing' ? (d.total ? `${fmtBytes(d.received)} of ${fmtBytes(d.total)}` : fmtBytes(d.received))
      : d.state === 'completed' ? fmtBytes(d.total || d.received) : d.state === 'cancelled' ? 'Cancelled' : 'Failed';
    const act = el('div', {});
    if (d.state === 'completed') act.append(el('button', { className: 'btn quiet', textContent: 'Open', onclick: () => call('downloads:open', d.id) }), el('button', { className: 'btn quiet', textContent: 'Show in folder', onclick: () => call('downloads:show', d.id) }));
    list.append(el('div', { className: 'row' }, el('div', { className: 'main' }, el('div', { className: 't', textContent: d.name }), el('div', { className: 'u', textContent: status + '  ' + hostOf(d.url) })), act));
  }
}
$('#clear').onclick = async () => { await call('downloads:clear'); draw(); };
draw(); setInterval(draw, 1500);
