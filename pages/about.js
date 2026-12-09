'use strict';
call('app:info').then(i => { $('#ver').textContent = 'Version ' + i.version; $('#chromium').textContent = i.chromium; $('#electron').textContent = i.electron; $('#data').textContent = i.data; });
$('#check').onclick = async () => {
  $('#res').textContent = 'Checking…';
  try {
    const r = await call('app:checkUpdate');
    $('#res').textContent = r.behind ? `Electron ${r.latest} is out (you have ${r.current}). Rebuild with “npm run update-engine”.` : 'You are on the latest engine.';
  } catch { $('#res').textContent = 'Could not reach the update check.'; }
};

$('#checkApp').onclick = async () => {
  $('#appRes').textContent = 'Checking…'; $('#installApp').hidden = true;
  try {
    const r = await call('update:check');
    if (!r.latest) $('#appRes').textContent = 'No release was found.';
    else if (r.available) { $('#appRes').textContent = `Version ${r.latest} is available (you have ${r.current}).`; $('#installApp').hidden = false; $('#installApp').textContent = r.portable ? 'Open the download page' : 'Install update'; }
    else $('#appRes').textContent = `You are on the latest version (${r.current}).`;
  } catch (e) { $('#appRes').textContent = 'Could not reach GitHub.'; }
};
$('#installApp').onclick = async () => { try { await call('update:install'); } catch (e) { $('#appRes').textContent = e.message; } };
