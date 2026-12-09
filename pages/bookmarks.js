'use strict';
let items = [];
function draw() {
  const q = $('#f').value.toLowerCase();
  const list = $('#list'); list.replaceChildren();
  const shown = items.filter(b => !q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q));
  $('#count').textContent = items.length ? `${items.length} bookmark${items.length === 1 ? '' : 's'}` : '';
  if (!shown.length) { list.append(el('p', { className: 'empty', textContent: items.length ? 'Nothing matches.' : 'No bookmarks yet. Press Ctrl+D on a page, or import from another browser in Settings.' })); return; }
  const folders = [...new Set(shown.map(b => b.folder || ''))].sort((a, b) => a.localeCompare(b));
  for (const f of folders) {
    if (folders.length > 1 || f) list.append(el('div', { className: 'group-h', textContent: f || 'Unfiled' }));
    for (const b of shown.filter(b => (b.folder || '') === f)) {
      list.append(el('div', { className: 'row' },
        el('div', { className: 'main' }, el('div', { className: 't' }, el('a', { href: b.url, textContent: b.title })), el('div', { className: 'u', textContent: b.url })),
        el('button', { className: 'btn quiet', textContent: 'Remove', onclick: async () => { items = await call('bookmarks:remove', b.id); draw(); } })));
    }
  }
}
$('#f').oninput = draw;
call('bookmarks:list').then(l => { items = l; draw(); });
