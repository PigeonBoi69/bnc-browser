'use strict';
// Nextcloud over CalDAV with an app password: tasks (VTODO) and events (VEVENT).
const { parseICal } = require('./ical');
const X = require('./xml');

const authHeader = (u, p) => 'Basic ' + Buffer.from(u + ':' + p).toString('base64');

async function dav(url, method, user, pass, body, depth, fetchFn = fetch) {
  const r = await fetchFn(url, {
    method,
    headers: { Authorization: authHeader(user, pass), 'Content-Type': 'application/xml; charset=utf-8', Depth: String(depth), 'OCS-APIRequest': 'true' },
    body,
    redirect: 'follow',
  });
  if (r.status === 401) throw new Error('Nextcloud refused the login. Check the user name and app password.');
  if (r.status >= 400) throw new Error('Nextcloud answered ' + r.status);
  return r.text();
}

async function listCalendars(base, user, pass, fetchFn) {
  const root = base.replace(/\/+$/, '') + '/remote.php/dav/calendars/' + encodeURIComponent(user) + '/';
  const body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:displayname/><d:resourcetype/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>';
  const xml = await dav(root, 'PROPFIND', user, pass, body, 1, fetchFn);
  const out = [];
  for (const r of X.blocks(xml, 'response')) {
    if (!/<(?:[\w-]+:)?calendar\s*\/>/i.test(r)) continue;
    const comps = X.attrs(r, 'comp', 'name');
    out.push({
      url: new URL(X.first(r, 'href'), root).href,
      name: X.first(r, 'displayname') || 'Calendar',
      color: X.first(r, 'calendar-color').slice(0, 7),
      events: comps.includes('VEVENT'),
      tasks: comps.includes('VTODO'),
    });
  }
  return out;
}

const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

async function report(cal, user, pass, comp, range, fetchFn) {
  const tr = range ? `<c:time-range start="${stamp(range[0])}" end="${stamp(range[1])}"/>` : '';
  const data = range
    ? `<c:calendar-data><c:expand start="${stamp(range[0])}" end="${stamp(range[1])}"/></c:calendar-data>`
    : '<c:calendar-data/>';
  const body = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${data}</d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="${comp}">${tr}</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const xml = await dav(cal.url, 'REPORT', user, pass, body, 1, fetchFn);
  const items = [];
  for (const text of X.blocks(xml, 'calendar-data')) {
    for (const it of parseICal(X.decode(text))) items.push({ ...it, calendar: cal.name, color: cal.color });
  }
  return items;
}

async function upcomingEvents(user, pass, calendars, days = 14, fetchFn) {
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + days * 864e5);
  const lists = await Promise.all(calendars.filter(c => c.events).map(c => report(c, user, pass, 'VEVENT', [from, to], fetchFn)));
  return lists.flat().filter(e => e.start).sort((a, b) => a.start - b.start);
}

async function openTasks(user, pass, calendars, fetchFn) {
  const lists = await Promise.all(calendars.filter(c => c.tasks).map(c => report(c, user, pass, 'VTODO', null, fetchFn)));
  return lists.flat().filter(t => !t.completed && t.status !== 'CANCELLED').sort((a, b) => {
    if (a.due && b.due) return a.due - b.due;
    if (a.due) return -1;
    if (b.due) return 1;
    return 0;
  });
}

async function fetchAgenda(base, user, pass, fetchFn) {
  const cals = await listCalendars(base, user, pass, fetchFn);
  const [tasks, events] = await Promise.all([openTasks(user, pass, cals, fetchFn), upcomingEvents(user, pass, cals, 14, fetchFn)]);
  const ser = x => ({ summary: x.summary, location: x.location, color: x.color, allDay: x.allDay, start: x.start && x.start.toISOString(), due: x.due && x.due.toISOString() });
  return { tasks: tasks.map(ser), events: events.map(ser), calendars: cals.length };
}

module.exports = { listCalendars, fetchAgenda, openTasks, upcomingEvents };
