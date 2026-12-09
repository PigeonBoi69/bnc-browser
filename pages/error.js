const q = new URLSearchParams(location.search);
const code = Number(q.get('code') || 0), url = q.get('url') || (location.protocol === 'bnc:' ? location.href : '');
const isCert = code <= -200 && code >= -220;
const KINDS = {
  '-105': ['This site can’t be found', 'The address doesn’t exist or your DNS can’t resolve it.', ['Check the spelling of the address', 'Check that your internet or DNS server is working']],
  '-106': ['You’re offline', 'This computer isn’t connected to a network.', ['Check your network cable, Wi-Fi or VPN']],
  '-102': ['The site refused the connection', 'Something is there, but it said no.', ['Check the port number', 'The service may be stopped or firewalled']],
  '-118': ['The site took too long to respond', 'It didn’t answer in time.', ['Try again in a moment', 'Check the server is running']],
  '-7': ['The site took too long to respond', 'It didn’t answer in time.', ['Try again in a moment']],
  '-130': ['The proxy refused the connection', 'The proxy server could not be used.', ['Check your proxy settings']],
  '-20': ['This port is blocked', 'Browsers refuse a few ports that are used by other services.', ['Use a different port for the service']],
  '-109': ['This address can’t be reached', 'There is no route to that machine.', ['Check you are on the right network or VPN']],
  '-324': ['The site sent nothing', 'It closed the connection without a reply.', ['Try again, or check the server logs']],
};
let kind = KINDS[code];
if (isCert) kind = ['The connection isn’t private', 'The site’s security certificate can’t be trusted, so your data could be seen by others.', ['A self-signed certificate on your own server is a common cause', 'Check that your computer’s date and time are right']];
if (!q.has('code')) kind = ['Page not found', 'There is no BNC page at this address.', ['Check the address', 'Settings, History, Bookmarks, Downloads, Memory and About are the pages that exist']];
kind = kind || ['This page can’t be opened', q.get('desc') || 'Something went wrong while loading it.', ['Try again in a moment']];
document.title = kind[0];
document.getElementById('head').textContent = kind[0];
document.getElementById('why').textContent = kind[1];
document.getElementById('code').textContent = q.has('code') ? (q.get('desc') || 'ERROR') : '404';
document.getElementById('addr').textContent = url;
for (const t of kind[2]) { const li = document.createElement('li'); li.textContent = t; document.getElementById('tips').append(li); }
document.getElementById('retry').onclick = () => (url && !/^bnc:/.test(url) ? call('error:retry', url) : location.assign('bnc://newtab'));
document.getElementById('home').onclick = () => location.assign('bnc://newtab');
if (isCert && /^https:/i.test(url)) {
  document.getElementById('adv').hidden = false;
  document.getElementById('advtext').textContent = 'Only continue if this is a server you run yourself. BNC Browser will remember this one certificate for this site and warn you again if it changes.';
  document.getElementById('trust').onclick = () => call('error:trust', url).catch(e => { document.getElementById('advtext').textContent = e.message; });
}
