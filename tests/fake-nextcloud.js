// Just enough CalDAV to exercise the new tab: one calendar holding tasks and events.
const http = require("node:http");

function startFake({ user = "brock", pass = "app-pass-test", cors = false } = {}) {
  const today = new Date();
  const ymd = (d, h) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}` + (h == null ? "" : `T${String(h).padStart(2, "0")}0000`);
  const day = n => new Date(today.getTime() + n * 864e5);
  const todos = [
    ["Renew car registration", ymd(day(-2))], ["Pay power bill", ymd(day(0))],
    ["Back up the CasaOS appdata", ymd(day(3))], ["Order printer filament", null],
  ];
  const events = [
    ["Dentist", ymd(day(0), 15), "Rosny Park"], ["Server maintenance", ymd(day(1), 9), ""],
    ["Mum's birthday", ymd(day(5)), ""], ["Fortnightly money check", ymd(day(9), 19), ""],
  ];
  const ics = items => items.join("");
  const vtodo = ([s, due], i) => `BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:t${i}\r\nSUMMARY:${s}\r\n${due ? `DUE;VALUE=DATE:${due}\r\n` : ""}END:VTODO\r\nEND:VCALENDAR\r\n`;
  const vevent = ([s, st, loc], i) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:e${i}\r\nSUMMARY:${s}\r\nDTSTART${st.length == 8 ? ";VALUE=DATE" : ""}:${st}\r\n${loc ? `LOCATION:${loc}\r\n` : ""}END:VEVENT\r\nEND:VCALENDAR\r\n`;
  const resp = (href, inner) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${inner}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = x => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">${x}</d:multistatus>`;
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", d => body += d);
    req.on("end", () => {
      requests.push(req.method + " " + req.url);
      if (cors) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, depth, ocs-apirequest");
        res.setHeader("Access-Control-Allow-Methods", "PROPFIND, REPORT");
        if (req.method == "OPTIONS") return res.writeHead(204).end();
      }
      const want = "Basic " + Buffer.from(user + ":" + pass).toString("base64");
      if (req.headers.authorization !== want) { res.writeHead(401); return res.end(); }
      res.setHeader("Content-Type", "application/xml");
      const base = `/remote.php/dav/calendars/${user}/`;
      if (req.method == "PROPFIND") {
        return res.writeHead(207).end(wrap(
          resp(base, "<d:resourcetype><d:collection/></d:resourcetype>") +
          resp(base + "personal/", `<d:displayname>Personal</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><a:calendar-color>#3fd0d8</a:calendar-color><c:supported-calendar-component-set><c:comp name="VEVENT"/><c:comp name="VTODO"/></c:supported-calendar-component-set>`)));
      }
      if (req.method == "REPORT") {
        const items = body.includes('name="VTODO"') ? todos.map(vtodo) : events.map(vevent);
        return res.writeHead(207).end(wrap(items.map((x, i) => resp(base + "personal/" + i + ".ics", `<c:calendar-data>${x.replace(/&/g, "&amp;")}</c:calendar-data>`)).join("")));
      }
      res.writeHead(405).end();
    });
  });
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port, user, pass, requests })));
}
module.exports = { startFake };
