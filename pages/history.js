'use strict';
async function draw() {
  const items = await call('history:list', $('#f').value);
  const list = $('#list'); list.replaceChildren();
  if (!items.length) { list.append(el('p', { className: 'empty', textContent: 'Nothing here.' })); return; }
  let last = '';
  for (const h of items) {
    const d = new Date(h.last), label = d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    if (label !== last) { list.append(el('div', { className: 'group-h', textContent: label })); last = label; }
    list.append(el('div', { className: 'row' },
      el('div', { className: 'main' }, el('div', { className: 't' }, el('a', { href: h.url, textContent: h.title || h.url })), el('div', { className: 'u', textContent: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '  ' + h.url })),
      el('button', { className: 'btn quiet', textContent: 'Remove', onclick: async () => { await call('history:remove', h.url); draw(); } })));
  }
}
$('#f').oninput = draw;
$('#clear').onclick = async () => { await call('history:clear'); draw(); };
draw();
