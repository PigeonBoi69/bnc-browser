'use strict';
$('#to-settings').onclick = () => { location.href = 'bnc://settings#nextcloud'; };
$('#search').addEventListener('submit', e => { e.preventDefault(); const v = $('#q').value.trim(); if (v) call('go', v); });
document.addEventListener('keydown', e => { if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#q').focus(); } });

async function tiles() {
  const list = $('#tiles');
  list.replaceChildren();
  for (const s of await call('topsites')) {
    const fav = el('span', { className: 'ico', textContent: (s.title || hostOf(s.url) || '?').charAt(0).toUpperCase() });
    if (s.icon) { const img = new Image(); img.alt = ''; img.onload = () => fav.replaceChildren(img); img.src = s.icon; }
    const li = el('li', {}, el('a', { href: s.url }, fav, el('span', { className: 'lab', textContent: s.title || hostOf(s.url) })));
    if (s.pinned) li.append(el('button', { className: 'rm', title: 'Remove', textContent: '×', onclick: async () => { await call('pins:remove', s.url); tiles(); } }));
    list.append(li);
  }
  list.append(el('li', {}, el('button', { className: 'add', onclick: () => $('#dlg').showModal() }, el('span', { className: 'ico', textContent: '+' }), el('span', { className: 'lab', textContent: 'Add' }))));
}
$('#tf').addEventListener('submit', async e => {
  if (e.submitter && e.submitter.value !== 'ok') return;
  const f = new FormData(e.target);
  let url = String(f.get('url')).trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  await call('pins:add', { title: String(f.get('title')).trim(), url });
  e.target.reset(); tiles();
});

const sameDay = (a, b) => a.toDateString() === b.toDateString();
function msg(box, text, cls, linkText) {
  const p = el('p', { className: 'msg ' + (cls || ''), textContent: text });
  if (linkText) p.append(' ', el('a', { textContent: linkText, onclick: () => { location.href = 'bnc://settings#nextcloud'; } }));
  box.replaceChildren(p);
}
const count = (sel, n) => { $(sel + ' .n').textContent = n ? String(n) : ''; };

async function agenda() {
  const tb = $('#tasks .body'), eb = $('#events .body');
  let a;
  try { a = await call('agenda'); } catch (e) { return; }
  if (!a.configured) { msg(tb, 'Not connected.', '', 'Add your Nextcloud'); msg(eb, 'Not connected.', '', 'Add your Nextcloud'); return; }
  if (a.error) { msg(tb, a.error, 'err', 'Check settings'); msg(eb, a.error, 'err'); return; }
  const today = new Date(); today.setHours(0, 0, 0, 0);

  count('#tasks', a.tasks.length);
  if (!a.tasks.length) msg(tb, 'Nothing to do.');
  else tb.replaceChildren(...a.tasks.slice(0, 30).map(t => {
    const due = t.due && new Date(t.due);
    const late = due && due < today, now = due && sameDay(due, new Date());
    return el('div', { className: 'r' },
      el('span', { className: 'when' + (late ? ' late' : now ? ' today' : ''), textContent: due ? (now ? 'Today' : due.toLocaleDateString([], { day: 'numeric', month: 'short' })) : '' }),
      el('span', { className: 'what', textContent: t.summary }));
  }));

  count('#events', a.events.length);
  if (!a.events.length) msg(eb, 'Nothing on the calendar.');
  else {
    const kids = []; let last = '';
    for (const e of a.events.slice(0, 40)) {
      const st = new Date(e.start), label = sameDay(st, new Date()) ? 'Today' : sameDay(st, new Date(Date.now() + 864e5)) ? 'Tomorrow' : st.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
      if (label !== last) { kids.push(el('div', { className: 'day', textContent: label })); last = label; }
      const dot = el('span', { className: 'dot' }); if (e.color) dot.style.background = e.color;
      const what = el('span', { className: 'what' }, dot, e.summary);
      if (e.location) what.append(el('small', { textContent: e.location }));
      kids.push(el('div', { className: 'r' }, el('span', { className: 'when', textContent: e.allDay ? 'All day' : st.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }), what));
    }
    eb.replaceChildren(...kids);
  }

}
tiles(); agenda();
setInterval(agenda, 5 * 60000);
window.addEventListener('focus', agenda);
