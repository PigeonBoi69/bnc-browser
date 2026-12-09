'use strict';
const CAPS = [[0, 'No limit'], [1536, '1.5 GB'], [2048, '2 GB'], [3072, '3 GB'], [4096, '4 GB'], [6144, '6 GB'], [8192, '8 GB'], [12288, '12 GB'], [16384, '16 GB'], [-1, 'Other…']];
let cur;

async function load() {
  cur = await call('settings:get');
  for (const k of ['searchUrl', 'suggestUrl', 'tabLayout']) $('#' + k).value = cur[k] || '';
  for (const k of ['bookmarksBar', 'restoreSession', 'sendGpc', 'adBlock', 'autoUpdate']) $('#' + k).checked = !!cur[k];
  $('#vwUrl').value = cur.vaultwardenUrl || '';
  $('#ncUrl').value = cur.nextcloud.url; $('#ncUser').value = cur.nextcloud.user;
  $('#ncPass').placeholder = cur.nextcloud.hasPassword ? 'Saved. Leave empty to keep it' : '';
  const sel = $('#memoryCap');
  sel.replaceChildren();
  let found = false;
  for (const [mb, label] of CAPS) {
    const o = el('option', { value: mb, textContent: label });
    if (mb === cur.memoryCapMb) { o.selected = true; found = true; }
    sel.append(o);
  }
  if (!found) { const o = el('option', { value: cur.memoryCapMb, textContent: cur.memoryCapMb + ' MB', selected: true }); sel.insertBefore(o, sel.lastChild); }
  live();
}

for (const k of ['searchUrl', 'suggestUrl', 'vwUrl']) {
  $('#' + k).addEventListener('change', () => call('settings:set', k === 'vwUrl' ? { vaultwardenUrl: $('#vwUrl').value.trim() } : { [k]: $('#' + k).value.trim() }).then(load));
}
$('#makeDefault').onclick = () => call('default:set');
$('#tabLayout').onchange = () => call('settings:set', { tabLayout: $('#tabLayout').value });
for (const k of ['bookmarksBar', 'restoreSession', 'sendGpc', 'adBlock', 'autoUpdate']) $('#' + k).onchange = () => call('settings:set', { [k]: $('#' + k).checked });
$('#memoryCap').onchange = async () => {
  let v = Number($('#memoryCap').value);
  if (v === -1) { $('#capOther').hidden = false; $('#capOther').focus(); return; }
  $('#capOther').hidden = true;
  await call('settings:set', { memoryCapMb: v });
  load();
};

$('#capOther').addEventListener('change', async () => { await call('settings:set', { memoryCapMb: Number($('#capOther').value) || 0 }); $('#capOther').hidden = true; load(); });

async function live() {
  const m = await call('memory:info');
  const used = fmtBytes(m.total);
  $('#memLive').textContent = m.cap ? `Using ${used} of ${fmtBytes(m.cap)} right now.` : `Using ${used} right now. No limit is set.`;
}
setInterval(live, 4000);
$('#discardNow').onclick = async () => { const n = await call('memory:discard'); $('#memLive').textContent = n ? `Unloaded ${n} tab${n > 1 ? 's' : ''}.` : 'No background tabs to unload.'; setTimeout(live, 1500); };

$('#ncSave').onclick = async () => {
  const s = $('#ncStatus'); s.className = ''; s.textContent = 'Testing…';
  try {
    const r = await call('nextcloud:save', { url: $('#ncUrl').value, user: $('#ncUser').value.trim(), pass: $('#ncPass').value });
    $('#ncPass').value = ''; s.className = 'ok'; s.textContent = `Connected. ${r.calendars} calendar${r.calendars === 1 ? '' : 's'} found.`; load();
  } catch (e) { s.className = 'err'; s.textContent = String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''); }
};
$('#ncForget').onclick = async () => { await call('nextcloud:forget'); $('#ncStatus').textContent = 'Disconnected.'; load(); };
$('#vwOpen').onclick = async () => { if (!(await call('vaultwarden:open'))) { $('#vwUrl').focus(); } };

async function sources() {
  const host = $('#sources');
  host.replaceChildren();
  const list = await call('import:detect');
  if (!list.length) host.append(el('p', { className: 'hint', textContent: 'No other browsers found.' }));
  for (const s of list) {
    const b = el('button', { className: 'btn', textContent: 'Import', onclick: async () => {
      $('#impStatus').className = ''; $('#impStatus').textContent = 'Importing…';
      try { const r = await call('import:run', s.id); $('#impStatus').className = 'ok'; $('#impStatus').textContent = `Added ${r.added} bookmark${r.added === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} already here` : ''}.`; }
      catch (e) { $('#impStatus').className = 'err'; $('#impStatus').textContent = String(e.message || e); }
    } });
    host.append(el('div', { className: 'src' }, el('span', { textContent: s.label }), b));
  }
}
$('#impFile').onclick = async () => {
  try { const r = await call('import:file'); if (!r.cancelled) { $('#impStatus').className = 'ok'; $('#impStatus').textContent = `Added ${r.added} bookmark${r.added === 1 ? '' : 's'}.`; } }
  catch (e) { $('#impStatus').className = 'err'; $('#impStatus').textContent = String(e.message || e); }
};

$('#clear').onclick = async () => {
  await call('data:clear', { history: $('#cH').checked, cookies: $('#cC').checked, cache: $('#cK').checked });
  $('#clearStatus').className = 'ok'; $('#clearStatus').textContent = 'Done.';
};

// highlight the section in view
const links = [...document.querySelectorAll('#nav a')];
function mark() { const h = location.hash || '#general'; links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === h)); }
window.addEventListener('hashchange', mark); mark();
load(); sources();
