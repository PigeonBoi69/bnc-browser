'use strict';
call('app:info').then(i => { $('#ver').textContent = 'Version ' + i.version; $('#chromium').textContent = i.chromium; $('#electron').textContent = i.electron; $('#data').textContent = i.data; });
$('#check').onclick = async () => {
  $('#res').textContent = 'Checking…';
  try {
    const r = await call('app:checkUpdate');
    $('#res').textContent = r.behind ? `Electron ${r.latest} is out (you have ${r.current}). Rebuild with “npm run update-engine”.` : 'You are on the latest engine.';
  } catch { $('#res').textContent = 'Could not reach the update check.'; }
};
