'use strict';
const $ = s => document.querySelector(s);
const ICONS = {
  back: '<path d="M10 3 5 8l5 5"/>', fwd: '<path d="m6 3 5 5-5 5"/>',
  reload: '<path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13 2.5V5h-2.5"/>', stop: '<path d="m4 4 8 8M12 4l-8 8"/>',
  plus: '<path d="M8 3v10M3 8h10"/>', star: '<path d="m8 2 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.8l-3.8 2 .7-4.3-3.1-3 4.3-.6z"/>',
  menu: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/>', dl: '<path d="M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7"/>',
  info: '<circle cx="8" cy="8" r="5.5"/><path d="M8 7.5v3.5M8 5.2v.1"/>', shield: '<path d="M8 2 3 4v4c0 3 2.2 5 5 6 2.8-1 5-3 5-6V4z"/>', media: '<path d="M3 6v4h2.5L9 13V3L5.5 6z"/><path d="M11.5 5.5a3.5 3.5 0 0 1 0 5"/>', play: '<path d="M5 3.5v9l7-4.5z"/>', pause: '<path d="M5 3.5v9M11 3.5v9"/>', back10: '<path d="M8 3.5 4 8l4 4.5M12 3.5 8 8l4 4.5"/>', fwd10: '<path d="M4 3.5 8 8l-4 4.5M8 3.5 12 8l-4 4.5"/>', mute: '<path d="M3 6v4h2.5L9 13V3L5.5 6z"/><path d="m11.5 6 3 4M14.5 6l-3 4"/>', folder: '<path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/>', more: '<path d="m4 4 4 4-4 4M9 4l4 4-4 4"/>', up: '<path d="m4 10 4-4 4 4"/>', down: '<path d="m4 6 4 4 4-4"/>', x: '<path d="m4 4 8 8M12 4l-8 8"/>',
};
const icon = n => `<svg viewBox="0 0 16 16">${ICONS[n]}</svg>`;
for (const [id, n] of [['back', 'back'], ['fwd', 'fwd'], ['newtab', 'plus'], ['star', 'star'], ['menu', 'menu'], ['dl', 'dl'], ['findprev', 'up'], ['findnext', 'down'], ['findclose', 'x'], ['noticeclose', 'x'], ['shield', 'shield'], ['media', 'media']]) $('#' + id).innerHTML = icon(n);

let st = null, sugs = [], sel = -1, dropOpen = false, editingGroup = null;
const cmd = (n, a) => ui.cmd(n, a);

// ---- tabs and groups -------------------------------------------------------
function colorVar(name) { return `var(--${name || 'grey'})`; }

function renderTabs() {
  const host = $('#tabs');
  host.replaceChildren();
  const seen = new Set();
  for (const t of st.tabs) {
    const g = t.groupId && st.groups.find(g => g.id === t.groupId);
    if (g && !seen.has(g.id)) {
      seen.add(g.id);
      host.append(chip(g));
    }
    if (g && g.collapsed && !t.active) continue;
    host.append(tabEl(t, g));
  }
}

function chip(g) {
  const c = document.createElement('div');
  c.className = 'chip' + (g.collapsed ? ' collapsed' : '') + (!g.name ? ' empty' : '');
  c.style.setProperty('--gc', colorVar(g.color));
  c.dataset.group = g.id;
  if (editingGroup === g.id) {
    const inp = document.createElement('input');
    inp.value = g.name; inp.placeholder = 'Name';
    const done = save => { editingGroup = null; if (save) cmd('renameGroup', [g.id, inp.value.trim()]); else render(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); e.stopPropagation(); });
    inp.addEventListener('blur', () => { if (editingGroup === g.id) done(true); });
    c.append(inp);
    setTimeout(() => { inp.focus(); inp.select(); });
  } else {
    c.textContent = g.name;
    c.title = g.name ? g.name : 'Unnamed group';
    c.addEventListener('click', () => cmd('toggleGroup', g.id));
    c.addEventListener('dblclick', () => { editingGroup = g.id; render(); });
    c.addEventListener('contextmenu', e => { e.preventDefault(); cmd('groupMenu', g.id); });
  }
  c.addEventListener('dragover', e => { e.preventDefault(); });
  c.addEventListener('drop', e => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData('text/plain'));
    const first = st.tabs.find(t => t.groupId === g.id);
    if (id) cmd('moveTab', [id, first ? first.id : null, g.id]);
  });
  return c;
}

function tabEl(t, g) {
  const el = document.createElement('div');
  el.className = 'tab' + (t.active ? ' active' : '') + (t.pinned ? ' pinned' : '') + (t.discarded ? ' discarded' : '') + (g ? ' ingroup' : '');
  if (g) el.style.setProperty('--gc', colorVar(g.color));
  el.draggable = true;
  el.dataset.id = t.id;
  el.title = t.title + (t.discarded ? '\nUnloaded to save memory. Click to load it again.' : '');
  const lead = document.createElement('span');
  if (t.loading) lead.className = 'spin';
  else {
    lead.className = 'fav';
    if (t.favicon) { const i = document.createElement('img'); i.src = t.favicon; i.onerror = () => { lead.textContent = letter(t); i.remove(); }; lead.append(i); }
    else lead.textContent = letter(t);
  }
  const title = document.createElement('span');
  title.className = 'title'; title.textContent = t.title;
  el.append(lead, title);
  if (t.audible) { const s = document.createElement('span'); s.className = 'snd'; s.title = 'Playing sound'; el.append(s); }
  const x = document.createElement('button');
  x.className = 'close'; x.textContent = '×'; x.title = 'Close tab';
  x.addEventListener('click', e => { e.stopPropagation(); cmd('closeTab', t.id); });
  el.append(x);
  el.addEventListener('mousedown', e => { if (e.button === 0 && !e.target.closest('.close')) cmd('activate', t.id); if (e.button === 1) { e.preventDefault(); cmd('closeTab', t.id); } });
  el.addEventListener('contextmenu', e => { e.preventDefault(); cmd('tabMenu', t.id); });
  el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', String(t.id)); e.dataTransfer.effectAllowed = 'move'; });
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over-before'); });
  el.addEventListener('dragleave', () => el.classList.remove('over-before'));
  el.addEventListener('drop', e => {
    e.preventDefault(); el.classList.remove('over-before');
    const id = Number(e.dataTransfer.getData('text/plain'));
    if (id && id !== t.id) cmd('moveTab', [id, t.id, t.groupId || null]);
  });
  return el;
}
const letter = t => ((t.title || '?').trim().charAt(0) || '?').toUpperCase();

// ---- toolbar ---------------------------------------------------------------
function renderToolbar() {
  $('#back').disabled = !st.canBack; $('#fwd').disabled = !st.canForward;
  $('#reload').innerHTML = icon(st.loading ? 'stop' : 'reload');
  $('#lock').innerHTML = icon(st.secure ? 'lock' : 'info');
  $('#lock').className = 'icon' + (st.secure ? ' secure' : '');
  $('#lock').title = st.secure ? 'Connection is encrypted' : (st.activeUrl.startsWith('http:') ? 'Not secure' : '');
  $('#star').className = 'icon' + (st.bookmarked ? ' on' : '');
  const sh = $('#shield'); sh.hidden = !/^https?:/.test(st.activeUrl);
  sh.className = 'icon' + (st.adBlock && !st.adPaused ? '' : ' off');
  sh.innerHTML = icon('shield') + (st.adBlock && !st.adPaused && st.adCount ? `<span class="cnt">${st.adCount > 99 ? '99+' : st.adCount}</span>` : '');
  $('#media').hidden = !st.media; $('#media').className = 'icon' + (st.media ? ' on' : '');
  $('#dl').className = 'icon' + (st.downloadsActive ? ' busy' : '');
  $('#menu').className = 'icon' + (st.update ? ' busy' : '');
  $('#menu').title = st.update ? `Menu (update ${st.update.version} available)` : 'Menu';
  if (document.activeElement !== $('#addr')) $('#addr').value = st.address;
}

let icons = {}, iconKey = '';
async function loadIcons() { icons = (await cmd('barIcons')) || {}; renderBar(); }
function renderBar() {
  const bar = $('#bmbar');
  bar.hidden = !st.bookmarksBar;
  bar.replaceChildren();
  if (!st.bar.length) {
    const s = document.createElement('span'); s.className = 'none';
    s.innerHTML = 'Bookmarks you add show here. <a id="imp">Import from another browser</a>';
    bar.append(s);
    s.querySelector('#imp').onclick = () => cmd('openBookmark', 'bnc://settings#import');
    return;
  }
  for (const b of st.bar) {
    const btn = document.createElement('button');
    let pic;
    if (b.folder !== undefined) { pic = document.createElement('span'); pic.className = 'fold'; pic.innerHTML = icon('folder'); }
    else if (icons[b.host]) { pic = new Image(); pic.alt = ''; pic.src = icons[b.host]; pic.onerror = () => { const f = document.createElement('span'); f.className = 'fav'; f.textContent = letter(b); pic.replaceWith(f); }; }
    else { pic = document.createElement('span'); pic.className = 'fav'; pic.textContent = letter(b); }
    const sp = document.createElement('span'); sp.textContent = b.title;
    btn.append(pic, sp);
    btn.dataset.key = b.folder !== undefined ? 'folder:' + b.folder : b.id;
    if (b.folder !== undefined) btn.onclick = () => cmd('barFolder', b.folder);
    else {
      btn.title = b.url;
      btn.onclick = () => cmd('openBookmark', b.url);
      btn.onauxclick = e => { if (e.button === 1) cmd('openBookmark', b.url); };
      btn.oncontextmenu = e => { e.preventDefault(); cmd('bookmarkMenu', b.id); };
    }
    bar.append(btn);
  }
  // Whatever does not fit goes behind a ">>" button, like other browsers.
  const more = document.createElement('button'); more.className = 'more'; more.innerHTML = icon('more'); more.hidden = true; more.title = 'More bookmarks';
  bar.append(more);
  const kids = [...bar.querySelectorAll('button:not(.more)')], limit = bar.clientWidth - 8;
  const hidden = [];
  let over = false;
  for (const k of kids) {
    if (!over && k.offsetLeft + k.offsetWidth > limit) over = true;
    if (over) { k.hidden = true; hidden.push(k.dataset.key); }
  }
  if (hidden.length) {
    // make room for the ">>" button itself
    more.hidden = false;
    for (let i = kids.length - 1 - hidden.length; i >= 0 && more.offsetLeft < kids[i].offsetLeft + kids[i].offsetWidth; i--) { kids[i].hidden = true; hidden.unshift(kids[i].dataset.key); }
    more.onclick = () => cmd('barOverflow', hidden);
  }
}

function renderFind() {
  const f = st.find;
  $('#findbar').hidden = !f.active;
  $('#findcount').textContent = f.text ? (f.matches ? `${f.ordinal} of ${f.matches}` : 'No matches') : '';
}

function renderNotice() {
  $('#notice').hidden = !st.notice;
  $('#noticetext').textContent = st.notice ? st.notice.text : '';
}

function render() {
  document.body.className = st.tabLayout;
  const key = st.iconVer + '|' + st.bar.map(b => b.host).join(',');
  if (key !== iconKey) { iconKey = key; loadIcons(); }
  renderTabs(); renderToolbar(); renderBar(); renderFind(); renderNotice();
}

// ---- address bar -------------------------------------------------------------
const addr = $('#addr');
function setOverlay(on) { if (on !== dropOpen) { dropOpen = on; cmd('overlay', on); $('#drop').hidden = !on; } }
function closeDrop() { sugs = []; sel = -1; setOverlay(false); $('#drop').replaceChildren(); }

function drawDrop() {
  const drop = $('#drop');
  drop.replaceChildren();
  if (!sugs.length) return setOverlay(false);
  setOverlay(true);
  const box = document.createElement('div');
  box.id = 'sug';
  const r = $('#omni').getBoundingClientRect();
  Object.assign(box.style, { left: r.left + 'px', top: (r.bottom + 4) + 'px', width: r.width + 'px' });
  sugs.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'sug' + (i === sel ? ' sel' : '');
    row.innerHTML = '<span class="k"></span><span class="t"></span><span class="u"></span>';
    row.children[0].textContent = s.primary ? '' : ({ search: 'Search', bookmark: 'Bookmark', history: 'History' })[s.kind];
    row.children[1].textContent = s.title;
    row.children[2].textContent = s.kind === 'search' ? '' : s.url.replace(/^https?:\/\//, '');
    row.addEventListener('mousedown', e => { e.preventDefault(); go(s.url); });
    box.append(row);
  });
  drop.append(box);
}

function go(text) { closeDrop(); addr.blur(); cmd('navigate', text); cmd('focusPage'); }

let sugTimer = null, sugSeq = 0;
addr.addEventListener('input', () => {
  clearTimeout(sugTimer);
  const text = addr.value, seq = ++sugSeq;
  sugTimer = setTimeout(async () => {
    const list = await ui.suggest(text);
    if (seq !== sugSeq || document.activeElement !== addr) return;
    sugs = list; sel = -1; drawDrop();
  }, 90);
});
addr.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!sugs.length) return;
    e.preventDefault();
    sel += e.key === 'ArrowDown' ? 1 : -1;
    if (sel < -1) sel = sugs.length - 1;
    if (sel >= sugs.length) sel = -1;
    drawDrop();
    if (sel >= 0) addr.value = sugs[sel].kind === 'search' ? sugs[sel].title : sugs[sel].url;
  } else if (e.key === 'Enter') {
    e.preventDefault();
    go(sel >= 0 && sugs[sel] ? sugs[sel].url : addr.value);
  } else if (e.key === 'Escape') {
    closeDrop(); addr.value = st.address; addr.blur(); cmd('focusPage');
  }
});
addr.addEventListener('focus', () => { addr.value = st.activeUrl === 'bnc://newtab' ? '' : st.activeUrl; addr.select(); });
addr.addEventListener('blur', () => { setTimeout(() => { closeDrop(); if (!popKind) cmd('overlay', false); if (st) addr.value = st.address; }, 120); });
// A click on the empty, transparent part of this layer means the user meant the page underneath.
document.addEventListener('mousedown', e => { if (!popKind && !dropOpen && (e.target === document.documentElement || e.target === document.body || e.target.id === 'app')) { cmd('overlay', false); cmd('focusPage'); } });
$('#drop').addEventListener('mousedown', e => { if (e.target.id === 'drop') { closeDrop(); addr.blur(); } });

// ---- wiring ----------------------------------------------------------------------
$('#back').onclick = () => cmd('back');
$('#fwd').onclick = () => cmd('forward');
$('#reload').onclick = () => cmd(st && st.loading ? 'stop' : 'reload');
$('#newtab').onclick = () => cmd('newTab');
$('#star').onclick = () => cmd('starClick');
$('#menu').onclick = () => cmd('menu');
$('#dl').onclick = () => cmd('openBookmark', 'bnc://downloads');
$('#noticereload').onclick = () => cmd('reloadNotice');
$('#noticeclose').onclick = () => cmd('dismissNotice');

const fq = $('#findq');
fq.addEventListener('input', () => cmd('find', [fq.value, true]));
fq.addEventListener('keydown', e => {
  if (e.key === 'Enter') cmd('find', [fq.value, !e.shiftKey]);
  if (e.key === 'Escape') cmd('findClose');
});
$('#findnext').onclick = () => cmd('find', [fq.value, true]);
$('#findprev').onclick = () => cmd('find', [fq.value, false]);
$('#findclose').onclick = () => cmd('findClose');

// ---- popovers: bookmark editor, ad blocker, media ----------------------------------
let popKind = '';
function openPop(kind, anchor, build) {
  const drop = $('#drop'); drop.replaceChildren();
  const box = document.createElement('div'); box.className = 'pop';
  const r = anchor.getBoundingClientRect();
  box.style.top = (r.bottom + 6) + 'px';
  box.style.left = Math.max(8, Math.min(innerWidth - 328, r.right - 320)) + 'px';
  build(box); drop.append(box); popKind = kind; setOverlay(true);
}
function closePop() { if (!popKind) return; popKind = ''; $('#drop').replaceChildren(); setOverlay(false); cmd('focusPage'); }
$('#drop').addEventListener('mousedown', e => { if (popKind && e.target.id === 'drop') closePop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && popKind) closePop(); });
function h(tag, props, ...kids) { const n = Object.assign(document.createElement(tag), props || {}); n.append(...kids.filter(k => k != null)); return n; }

ui.on('edit-bookmark', b => {
  const anchor = $('#star');
  openPop('edit', anchor, box => {
    const name = h('input', { type: 'text', value: b.title }), url = h('input', { type: 'text', value: b.url });
    const save = () => { cmd('saveBookmark', { id: b.id, title: name.value, url: url.value }); closePop(); };
    box.append(h('h4', { textContent: b.fresh ? 'Bookmark added' : 'Edit bookmark' }), h('label', { textContent: 'Name' }), name, h('label', { textContent: 'Address' }), url,
      h('div', { className: 'btns' },
        h('button', { className: 'del', textContent: 'Remove', onclick: () => { cmd('deleteBookmark', b.id); closePop(); } }),
        h('button', { textContent: 'Cancel', onclick: closePop }),
        h('button', { className: 'primary', textContent: 'Save', onclick: save })));
    box.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    setTimeout(() => { name.focus(); name.select(); }, 20);
  });
});

$('#shield').onclick = () => openPop('ad', $('#shield'), box => {
  const host = (() => { try { return new URL(st.activeUrl).hostname; } catch { return ''; } })();
  box.append(h('h4', { textContent: 'Ad blocker' }));
  if (!st.adBlock) box.append(h('div', { className: 'dim', textContent: 'Turned off for all sites.' }), h('div', { className: 'btns' }, h('button', { className: 'primary', textContent: 'Turn on', onclick: () => { cmd('adToggle'); closePop(); } })));
  else {
    box.append(h('div', { className: 'dim', textContent: st.adPaused ? `Paused on ${host}.` : `${st.adCount} blocked on this page.` }),
      h('div', { className: 'btns' }, h('button', { textContent: 'Turn off everywhere', onclick: () => { cmd('adToggle'); closePop(); } }),
        h('button', { className: 'primary', textContent: st.adPaused ? 'Resume here' : 'Pause on this site', onclick: () => { cmd('adPause'); closePop(); } })));
  }
});

const fmt = x => { x = Math.floor(x || 0); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); };
let mediaTimer = null;
async function drawMedia(box) {
  const list = await cmd('mediaInfo');
  box.replaceChildren(h('h4', { textContent: 'Playing' }));
  if (!list || !list.length) box.append(h('div', { className: 'dim', textContent: 'Nothing is playing.' }));
  for (const m of list || []) {
    const btn = (ic, title, fn) => h('button', { title, innerHTML: icon(ic), onclick: async () => { await fn(); drawMedia(box); } });
    box.append(h('div', { className: 'mi' },
      h('div', { className: 'tt', textContent: m.title || m.tab }),
      h('div', { className: 'sub', textContent: (m.artist ? m.artist + ' · ' : '') + m.host }),
      h('div', { className: 'row ctl' },
        btn('back10', 'Back 10 seconds', () => cmd('mediaSeek', [m.id, -10])),
        btn(m.playing ? 'pause' : 'play', m.playing ? 'Pause' : 'Play', () => cmd('mediaToggle', m.id)),
        btn('fwd10', 'Forward 10 seconds', () => cmd('mediaSeek', [m.id, 10])),
        btn('mute', m.muted ? 'Unmute tab' : 'Mute tab', () => cmd('mediaMute', m.id)),
        h('button', { className: 'goto', textContent: 'Go to tab', onclick: () => { cmd('activate', m.id); closePop(); } }),
        h('span', { className: 't', textContent: m.duration ? fmt(m.time) + ' / ' + fmt(m.duration) : '' }))));
  }
}
$('#media').onclick = () => openPop('media', $('#media'), box => { drawMedia(box); clearInterval(mediaTimer); mediaTimer = setInterval(() => popKind === 'media' ? drawMedia(box) : clearInterval(mediaTimer), 2000); });

// ---- tab search (Ctrl+Shift+A) -------------------------------------------------------
ui.on('open-tabsearch', () => {
  if (!st) return;
  openPop('tabsearch', $('#omni'), box => {
    box.style.width = Math.min(620, innerWidth - 24) + 'px';
    box.style.left = Math.max(12, ($('#omni').getBoundingClientRect().left + $('#omni').getBoundingClientRect().right) / 2 - parseFloat(box.style.width) / 2) + 'px';
    const q = h('input', { type: 'text', placeholder: 'Search open tabs', spellcheck: false });
    const list = h('div', { className: 'tslist' });
    let rows = [], sel = 0;
    const gname = id => { const g = (st.groups || []).find(x => x.id === id); return g ? g.name || 'Group' : ''; };
    const draw = () => {
      const needle = q.value.trim().toLowerCase();
      rows = st.tabs.filter(t => !needle || (t.title + ' ' + t.url + ' ' + gname(t.groupId)).toLowerCase().includes(needle));
      if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
      list.replaceChildren(...rows.slice(0, 40).map((t, i) => {
        const row = h('div', { className: 'ts' + (i === sel ? ' sel' : '') },
          h('span', { className: 'tt', textContent: (t.title || t.url || 'New tab') + (t.pinned ? '  (pinned)' : '') }),
          h('span', { className: 'tu', textContent: [gname(t.groupId), t.discarded ? 'unloaded' : '', (t.url || '').replace(/^https?:\/\//, '').slice(0, 60)].filter(Boolean).join(' · ') }));
        row.onmousedown = e => { e.preventDefault(); pick(t); };
        return row;
      }));
      if (!rows.length) list.replaceChildren(h('div', { className: 'dim', textContent: 'No tab matches.' }));
    };
    const pick = t => { closePop(); cmd('activate', t.id); };
    q.addEventListener('input', () => { sel = 0; draw(); });
    q.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, Math.min(rows.length, 40) - 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
      else if (e.key === 'Enter' && rows[sel]) { pick(rows[sel]); e.preventDefault(); }
    });
    box.append(q, list); draw();
    setTimeout(() => q.focus(), 20);
  });
});

ui.on('state', s => { st = s; render(); });
ui.on('ask-rename-group', id => { editingGroup = id; if (st) render(); });
ui.on('open-find', () => { cmd('find', [fq.value, true]); setTimeout(() => { fq.focus(); fq.select(); }, 30); });
ui.on('focus-address', () => { addr.focus(); });
ui.ready().then(s => { st = s; render(); });
