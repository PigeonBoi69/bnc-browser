// Minimal iCalendar reader for what Nextcloud sends back: events and tasks.
// Enough for titles, start/due times, status. No recurrence maths: the server
// expands recurring events for the time range we ask for.

function unfold(text) {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter(Boolean);
}

function parseDate(value, params = "") {
  if (!value) return null;
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (m) return { date: new Date(+m[1], m[2] - 1, +m[3]), allDay: true };
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!m) return null;
  const n = m.slice(1, 7).map(Number);
  const date = m[7]
    ? new Date(Date.UTC(n[0], n[1] - 1, n[2], n[3], n[4], n[5]))
    : new Date(n[0], n[1] - 1, n[2], n[3], n[4], n[5]); // floating or TZID: treated as local
  return { date, allDay: false };
}

function unescapeText(s) {
  return s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

function parseICal(text) {
  const items = [];
  let cur = null, inAlarm = false;
  for (const line of unfold(text)) {
    if (line == "BEGIN:VALARM") { inAlarm = true; continue; }
    if (line == "END:VALARM") { inAlarm = false; continue; }
    if (inAlarm) continue;
    if (line.startsWith("BEGIN:")) {
      const t = line.slice(6);
      if (t == "VEVENT" || t == "VTODO") cur = { type: t, props: {} };
      continue;
    }
    if (line.startsWith("END:")) {
      const t = line.slice(4);
      if (cur && cur.type == t) { items.push(finish(cur)); cur = null; }
      continue;
    }
    if (!cur) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const head = line.slice(0, i), value = line.slice(i + 1);
    const [name, ...params] = head.split(";");
    const key = name.toUpperCase();
    if (!(key in cur.props)) cur.props[key] = { value, params: params.join(";") };
  }
  return items;
}

function finish({ type, props }) {
  const p = k => props[k] && props[k].value;
  const start = props.DTSTART && parseDate(props.DTSTART.value, props.DTSTART.params);
  const due = props.DUE && parseDate(props.DUE.value, props.DUE.params);
  return {
    type,
    uid: p("UID") || "",
    summary: unescapeText(p("SUMMARY") || "(no title)"),
    location: unescapeText(p("LOCATION") || ""),
    start: start ? start.date : null,
    allDay: start ? start.allDay : false,
    end: (props.DTEND && (parseDate(props.DTEND.value) || {}).date) || null,
    due: due ? due.date : null,
    dueAllDay: due ? due.allDay : false,
    status: (p("STATUS") || "").toUpperCase(),
    completed: !!props.COMPLETED || (p("STATUS") || "").toUpperCase() == "COMPLETED" || p("PERCENT-COMPLETE") == "100",
    priority: Number(p("PRIORITY") || 0),
  };
}
module.exports = { parseICal, parseDate, unfold };
