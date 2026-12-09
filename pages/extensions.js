'use strict';
let changed = false;
function note(msg) { const e = $('#err'); e.hidden = !msg; e.textContent = msg || ''; }
async function draw() {
  const list = await call('ext:list'); const box = $('#list'); box.replaceChildren();
  if (!list.length) box.append(el('div', { className: 'empty', textContent: 'No extensions yet.' }));
  for (const x of list) {
    const sw = el('input', { type: 'checkbox', checked: x.enabled });
    sw.onchange = async () => { await call('ext:toggle', { dir: x.dir, enabled: sw.checked }); changed = true; $('#restart').hidden = false; };
    const act = [el('label', { className: 'sw' }, sw, 'On')];
    if (!x.bundled) act.push(el('button', { className: 'btn quiet', textContent: 'Remove', onclick: async () => { await call('ext:remove', { dir: x.dir }); changed = true; $('#restart').hidden = false; draw(); } }));
    box.append(el('div', { className: 'ext' },
      el('div', {}, el('span', { className: 'n', textContent: x.name }), el('span', { className: 'v', textContent: x.version }), x.bundled ? el('span', { className: 'tag', textContent: 'built in' }) : null, !x.loaded && x.enabled ? el('span', { className: 'tag', textContent: 'loads after restart' }) : null),
      x.description ? el('div', { className: 'd', textContent: x.description }) : null,
      x.perms.length ? el('div', { className: 'p', textContent: 'Can access: ' + x.perms.join(', ') }) : null,
      el('div', { className: 'a' }, ...act)));
  }
}
async function add(kind) {
  note('');
  try { const r = await call(kind); if (r && !r.cancelled) draw(); } catch (e) { note(e.message); }
}
$('#addFolder').onclick = () => add('ext:addFolder');
$('#addFile').onclick = () => add('ext:addFile');
$('#restartNow').onclick = () => call('ext:restart');
draw();
