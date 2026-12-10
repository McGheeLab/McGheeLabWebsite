/* ================================================================
   ics-scraper.js — Phase 7.5: ICS calendar subscription scrape
   ================================================================
   For users on Outlook (or any system that publishes a calendar
   share URL), we don't need OAuth — they paste the .ics URL into
   RM Settings → Connections, and a scheduled function fetches it
   every 30 minutes, parses VEVENT blocks, and writes events to
   userData/{uid}/calendarEvents/{eventId}.

   The same collection holds Google Calendar events from the OAuth
   scraper, distinguished by the `source` field.

   ICS URLs are themselves a "secret share link" — anyone with the
   URL can read the calendar — so we store them in the user's
   private subcollection (rules permit owner-only read).

   Setup:
     firebase deploy --only functions:scrapeIcsCalendars,functions:scrapeIcsNow
   ================================================================ */

const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onRequest } = require('firebase-functions/v2/https');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

const ALLOWED_ORIGINS = [
  'https://mcgheelab.com',
  'https://www.mcgheelab.com',
  'http://localhost:8000',
];

function setCors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.includes(origin)) res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Max-Age', '3600');
}

/* Minimal ICS parser — handles VEVENT blocks with the fields we need
 * (DTSTART, DTEND, SUMMARY, LOCATION, DESCRIPTION, UID, ORGANIZER, RRULE,
 * EXDATE, RECURRENCE-ID, STATUS). It does not expand repeating events:
 * buildInstances() below does (V4.158). Outlook's published feed does NOT
 * pre-expand a series; it sends the series once with an RRULE.
 *
 * Returns array of raw events: { uid, summary, location, description,
 * start_raw/start_params, end_raw/end_params, start_iso, end_iso, all_day,
 * organizer_email, html_link, rrule, exdates[], recurrence_raw/params, status }.
 */
function parseIcs(text) {
  // Unfold lines (RFC 5545 §3.1: continuation lines start with whitespace).
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;

    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const left = line.slice(0, colon);
    const value = line.slice(colon + 1);
    // Property name may have parameters separated by ';'
    const semi = left.indexOf(';');
    const prop = (semi < 0 ? left : left.slice(0, semi)).toUpperCase();
    const params = {};
    if (semi >= 0) {
      for (const part of left.slice(semi + 1).split(';')) {
        const eq = part.indexOf('=');
        if (eq < 0) continue;
        params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
      }
    }

    if (prop === 'UID') cur.uid = value;
    else if (prop === 'SUMMARY') cur.summary = unescapeText(value);
    else if (prop === 'LOCATION') cur.location = unescapeText(value);
    else if (prop === 'DESCRIPTION') cur.description = unescapeText(value);
    else if (prop === 'DTSTART') {
      cur.start_raw = value;
      cur.start_params = params;
      cur.start_iso = icsDateToIso(value, params);
      cur.all_day = (params.VALUE === 'DATE') || /^\d{8}$/.test(value);
    }
    else if (prop === 'DTEND') {
      cur.end_raw = value;
      cur.end_params = params;
      cur.end_iso = icsDateToIso(value, params);
    }
    else if (prop === 'RRULE') cur.rrule = value;
    else if (prop === 'EXDATE') (cur.exdates = cur.exdates || []).push({ value, params });
    else if (prop === 'ORGANIZER') {
      // ORGANIZER;CN=Alex McGhee:mailto:alex@example.com
      const m = value.match(/^mailto:(.+)$/i);
      cur.organizer_email = m ? m[1] : value;
    }
    else if (prop === 'URL') cur.html_link = value;
    else if (prop === 'RECURRENCE-ID') { cur.recurrence_raw = value; cur.recurrence_params = params; }
    else if (prop === 'STATUS') cur.status = value.toLowerCase();
  }
  return events;
}

function unescapeText(s) {
  return String(s || '')
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function icsDateToIso(s, params) {
  if (!s) return '';
  // YYYYMMDD            (date only — all-day)
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;
  }
  // YYYYMMDDTHHMMSSZ    (UTC)              → emit ...Z
  // YYYYMMDDTHHMMSS     with TZID param    → parse against TZID and emit -07:00 etc
  // YYYYMMDDTHHMMSS     no params, no Z    → floating local; emit naked ISO so JS
  //                                          Date treats it as the browser's local zone.
  const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (m) {
    const [, y, mo, d, h, mn, sec, z] = m;
    const naive = `${y}-${mo}-${d}T${h}:${mn}:${sec}`;
    if (z === 'Z') return naive + 'Z';
    if (params && params.TZID) {
      // Resolve TZID → UTC offset using Intl.DateTimeFormat. This handles
      // "US Mountain Standard Time" and the IANA-style names Outlook publishes.
      const offset = tzOffsetMinutes(params.TZID, y, mo, d, h, mn);
      if (offset != null) {
        // Phoenix returns offset = -420 (local is 7h behind UTC) → ISO "-07:00".
        const sign = offset >= 0 ? '+' : '-';
        const abs = Math.abs(offset);
        const oh = String(Math.floor(abs / 60)).padStart(2, '0');
        const om = String(abs % 60).padStart(2, '0');
        return naive + sign + oh + ':' + om;
      }
    }
    // Floating local — return without timezone so JS Date treats it as local.
    return naive;
  }
  return s;
}

// Map common Outlook/Microsoft TZID strings to IANA names. Outlook publishes
// "Pacific Standard Time", "Eastern Standard Time", etc. — these are not IANA
// names. Also accept IANA names directly so other clients keep working.
const TZID_TO_IANA = {
  'pacific standard time': 'America/Los_Angeles',
  'mountain standard time': 'America/Denver',
  'us mountain standard time': 'America/Phoenix',
  'central standard time': 'America/Chicago',
  'eastern standard time': 'America/New_York',
  'us eastern standard time': 'America/Indiana/Indianapolis',
  'alaskan standard time': 'America/Anchorage',
  'hawaiian standard time': 'Pacific/Honolulu',
  'gmt standard time': 'Europe/London',
  'w. europe standard time': 'Europe/Berlin',
  'romance standard time': 'Europe/Paris',
  'central europe standard time': 'Europe/Budapest',
  'china standard time': 'Asia/Shanghai',
  'tokyo standard time': 'Asia/Tokyo',
  'india standard time': 'Asia/Kolkata',
  'aus eastern standard time': 'Australia/Sydney',
  'utc': 'UTC',
};

function tzOffsetMinutes(tzid, y, mo, d, h, mn) {
  if (!tzid) return null;
  const lower = tzid.toLowerCase().replace(/^"|"$/g, '');
  const iana = TZID_TO_IANA[lower] || tzid.replace(/^"|"$/g, '');
  try {
    // Use Intl to format the wall-clock time in `iana` and compute offset.
    const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mn, 0));
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: iana, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = fmt.formatToParts(dt).reduce((a, p) => (a[p.type] = p.value, a), {});
    const inTz = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
                          +parts.hour, +parts.minute, +parts.second);
    return Math.round((inTz - dt.getTime()) / 60000);
  } catch (err) {
    return null;
  }
}

/* ── V4.158: repeating events, and writing only what changed ─────────────────
 * Outlook's published feed sends a series ONCE: a VEVENT with an RRULE (and
 * EXDATEs), plus one VEVENT per changed occurrence carrying the series UID and
 * a RECURRENCE-ID. Before V4.158 each series became one document (its first
 * date) and each changed occurrence overwrote it (same UID, same doc id), so
 * a weekly meeting showed once, usually months in the past.
 *
 * buildInstances() expands every series inside the window, on the wall clock
 * of its TZID (a 1 pm Pacific meeting stays at 1 pm Pacific across daylight
 * saving), drops EXDATEs, lets a RECURRENCE-ID replace the occurrence it
 * names, and leaves out cancelled and declined items. Document ids: a one-off
 * event keeps 'ics-<uid>' as before; an occurrence is
 * 'ics-<uid>-<its original start, UTC, YYYYMMDDTHHMM>' ('-YYYYMMDD' all-day),
 * so an override lands on the document of the date it replaces.
 *
 * planWrites() compares each document's fingerprint with the map kept in
 * userData/{uid}/private/outlookCalendarIndex and returns only the documents
 * that are new or changed, and the ids that left the feed (inside the window;
 * a document that only aged out of the window stays, as history).
 * ─────────────────────────────────────────────────────────────────────────── */

const DAY_MS = 86400000;
const WINDOW_PAST_DAYS = 400;      // the published feed reaches about a year back
const WINDOW_FUTURE_DAYS = 366;
const MAX_DOCS_PER_USER = 3000;    // keeps the fingerprint map far under the 1 MiB document limit
const WEEKDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const NOT_HAPPENING = /^\s*(canceled|cancelled|declined)\s*:/i;

function pad(n, k) { return String(n).padStart(k || 2, '0'); }

function ianaOf(tzid) {
  if (!tzid) return null;
  const clean = String(tzid).replace(/^"|"$/g, '');
  return TZID_TO_IANA[clean.toLowerCase()] || clean;
}

/* Minutes east of UTC in `iana` at instant `ms`; null for an unknown zone. */
function offsetAt(iana, ms) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: iana, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const p = fmt.formatToParts(new Date(ms)).reduce((a, x) => (a[x.type] = x.value, a), {});
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
  } catch (err) {
    return null;
  }
}

/* A wall-clock time in a zone → its instant (ms). Floating (no zone) is read as UTC; it is only ever compared with
   other floating times of the same feed. */
function wallToMs(w, tz) {
  const naive = Date.UTC(w.y, w.m - 1, w.d, w.h || 0, w.mn || 0, w.s || 0);
  if (!tz || tz === 'UTC') return naive;
  let off = offsetAt(tz, naive);
  if (off == null) return naive;
  const again = offsetAt(tz, naive - off * 60000);   // second pass settles a guess made across a clock change
  if (again != null) off = again;
  return naive - off * 60000;
}

/* 'YYYYMMDD' | 'YYYYMMDDTHHMMSS[Z]' with its params → { allDay, y, m, d, h, mn, s, tz, utc, ms } or null. */
function readTime(raw, params) {
  const v = String(raw || '').trim();
  let m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    return { allDay: true, y: +m[1], m: +m[2], d: +m[3], h: 0, mn: 0, s: 0, tz: null, utc: false,
             ms: Date.UTC(+m[1], +m[2] - 1, +m[3]) };
  }
  m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const utc = m[7] === 'Z';
  const w = { allDay: false, y: +m[1], m: +m[2], d: +m[3], h: +m[4], mn: +m[5], s: +m[6], utc,
              tz: utc ? 'UTC' : ianaOf(params && params.TZID) };
  if (params && params.VALUE === 'DATE') { w.allDay = true; w.h = w.mn = w.s = 0; w.tz = null; }
  w.ms = w.allDay ? Date.UTC(w.y, w.m - 1, w.d) : wallToMs(w, w.tz);
  return w;
}

/* The shape icsDateToIso writes: 'YYYY-MM-DD' (all-day), '…Z' (UTC), '…±HH:MM' (zoned), naked (floating). */
function wallToIso(w) {
  const date = `${pad(w.y, 4)}-${pad(w.m)}-${pad(w.d)}`;
  if (w.allDay) return date;
  const naive = `${date}T${pad(w.h)}:${pad(w.mn)}:${pad(w.s)}`;
  if (w.utc || w.tz === 'UTC') return naive + 'Z';
  if (!w.tz) return naive;
  const off = offsetAt(w.tz, w.ms != null ? w.ms : wallToMs(w, w.tz));
  if (off == null) return naive;
  const a = Math.abs(off);
  return naive + (off >= 0 ? '+' : '-') + pad(Math.floor(a / 60)) + ':' + pad(a % 60);
}

function dayNum(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / DAY_MS); }
function dayParts(n) { const t = new Date(n * DAY_MS); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; }
function weekdayOf(n) { return new Date(n * DAY_MS).getUTCDay(); }
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

/* RRULE text → rule, or null when it uses a part this expander does not handle (the series then stays one
   document, as before V4.158). */
function parseRule(text) {
  const r = { FREQ: null, INTERVAL: 1 };
  for (const part of String(text || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).toUpperCase();
    const v = part.slice(eq + 1);
    if (k === 'FREQ') r.FREQ = v.toUpperCase();
    else if (k === 'INTERVAL') r.INTERVAL = Math.max(1, parseInt(v, 10) || 1);
    else if (k === 'COUNT') r.COUNT = parseInt(v, 10) || null;
    else if (k === 'UNTIL') r.UNTIL = v;
    else if (k === 'WKST') r.WKST = v.toUpperCase();
    else if (k === 'BYDAY') {
      r.BYDAY = v.split(',').map((x) => {
        const mm = x.trim().toUpperCase().match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
        return mm ? { n: mm[1] ? parseInt(mm[1], 10) : 0, wd: WEEKDAY[mm[2]] } : null;
      });
    }
    else if (k === 'BYMONTHDAY') r.BYMONTHDAY = v.split(',').map((x) => parseInt(x, 10));
    else if (k === 'BYMONTH') r.BYMONTH = v.split(',').map((x) => parseInt(x, 10));
    else if (k === 'BYSETPOS') r.BYSETPOS = v.split(',').map((x) => parseInt(x, 10));
    else return null;                                   // BYWEEKNO, BYYEARDAY, BYHOUR, …
  }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ)) return null;
  if ((r.BYDAY || []).some((x) => !x)) return null;
  if ([r.BYMONTHDAY, r.BYMONTH, r.BYSETPOS].some((a) => (a || []).some((x) => isNaN(x)))) return null;
  if (r.FREQ === 'YEARLY' && r.BYDAY && !r.BYMONTH) return null;   // nth weekday of the year
  return r;
}

/* The day numbers in month (y, m) that rule r picks. */
function monthDays(y, m, r, startDay) {
  const dim = daysInMonth(y, m);
  let days = [];
  if (r.BYMONTHDAY) days = r.BYMONTHDAY.map((x) => (x > 0 ? x : dim + 1 + x));
  else if (r.BYDAY) {
    for (const { n, wd } of r.BYDAY) {
      const all = [];
      for (let d = 1; d <= dim; d++) if (weekdayOf(dayNum(y, m, d)) === wd) all.push(d);
      if (!n) days.push(...all);
      else days.push(n > 0 ? all[n - 1] : all[all.length + n]);
    }
  } else days = [startDay];
  days = [...new Set(days.filter((d) => d >= 1 && d <= dim))].sort((a, b) => a - b);
  if (r.BYSETPOS) {
    days = [...new Set(r.BYSETPOS.map((p) => (p > 0 ? days[p - 1] : days[days.length + p])).filter(Boolean))]
      .sort((a, b) => a - b);
  }
  return days.map((d) => dayNum(y, m, d));
}

/* Day numbers of a series' occurrences, in order, from its first day through lastDay. COUNT counts from the first
   occurrence; pastUntil(day) says when UNTIL has passed. */
function seriesDays(r, first, lastDay, pastUntil) {
  const out = [];
  const s = dayParts(first);
  const wkst = WEEKDAY[r.WKST] != null ? WEEKDAY[r.WKST] : 1;
  const week0 = first - ((weekdayOf(first) - wkst + 7) % 7);
  let count = 0;
  for (let k = 0; k < 20000; k++) {
    let start;
    let days;
    if (r.FREQ === 'DAILY') {
      start = first + k * r.INTERVAL;
      days = [start];
      if (r.BYDAY) days = days.filter((n) => r.BYDAY.some((b) => b.wd === weekdayOf(n)));
    } else if (r.FREQ === 'WEEKLY') {
      start = week0 + 7 * r.INTERVAL * k;
      const wds = r.BYDAY ? r.BYDAY.map((b) => b.wd) : [weekdayOf(first)];
      days = [...new Set(wds.map((wd) => start + ((wd - wkst + 7) % 7)))].sort((a, b) => a - b);
    } else if (r.FREQ === 'MONTHLY') {
      const idx = s.y * 12 + (s.m - 1) + k * r.INTERVAL;
      const y = Math.floor(idx / 12);
      const mo = (idx % 12) + 1;
      start = dayNum(y, mo, 1);
      days = monthDays(y, mo, r, s.d);
    } else {
      const y = s.y + k * r.INTERVAL;
      start = dayNum(y, 1, 1);
      days = [];
      for (const mo of (r.BYMONTH ? [...r.BYMONTH].sort((a, b) => a - b) : [s.m])) days.push(...monthDays(y, mo, r, s.d));
    }
    if (start > lastDay) break;
    if (r.BYMONTH && r.FREQ !== 'YEARLY') days = days.filter((n) => r.BYMONTH.includes(dayParts(n).m));
    for (const n of days) {
      if (n < first) continue;
      if (pastUntil(n)) return out;
      count += 1;
      if (r.COUNT && count > r.COUNT) return out;
      if (n > lastDay) return out;
      out.push(n);
    }
  }
  return out;
}

function untilTest(r, startW) {
  if (!r.UNTIL) return () => false;
  const u = readTime(r.UNTIL, {});
  if (!u) return () => false;
  if (startW.allDay || u.allDay) {
    const last = dayNum(u.y, u.m, u.d);
    return (n) => n > last;
  }
  const untilMs = u.utc ? u.ms : wallToMs(u, startW.tz);   // a floating UNTIL is read in the series' zone
  return (n) => wallToMs({ ...dayParts(n), h: startW.h, mn: startW.mn, s: startW.s }, startW.tz) > untilMs;
}

function safeId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, '_'); }

function occurrenceStamp(w) {
  return w.allDay ? `${pad(w.y, 4)}${pad(w.m)}${pad(w.d)}`
    : new Date(w.ms).toISOString().replace(/[-:]/g, '').slice(0, 13);
}

/* The end of an occurrence: the series' length on the wall clock (an hour meeting stays an hour across a clock
   change); an end in another zone than the start keeps the absolute length and is written in UTC. */
function occurrenceEnd(occ, startW, endW) {
  if (!endW) return null;
  if (startW.allDay || endW.tz === startW.tz) {
    const len = Date.UTC(endW.y, endW.m - 1, endW.d, endW.h, endW.mn, endW.s)
      - Date.UTC(startW.y, startW.m - 1, startW.d, startW.h, startW.mn, startW.s);
    const t = new Date(Date.UTC(occ.y, occ.m - 1, occ.d, occ.h, occ.mn, occ.s) + len);
    const e = { allDay: startW.allDay, y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(),
                h: t.getUTCHours(), mn: t.getUTCMinutes(), s: t.getUTCSeconds(), tz: startW.tz, utc: startW.utc };
    e.ms = e.allDay ? Date.UTC(e.y, e.m - 1, e.d) : wallToMs(e, e.tz);
    return e;
  }
  const t = new Date(occ.ms + (endW.ms - startW.ms));
  return { allDay: false, y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(),
           mn: t.getUTCMinutes(), s: t.getUTCSeconds(), tz: 'UTC', utc: true, ms: t.getTime() };
}

/* Raw events → the calendarEvents documents for [loMs, hiMs]. Returns { docs, unsupported } (series whose RRULE
   this expander does not handle; each stays one document). */
function buildInstances(events, loMs, hiMs) {
  const docs = [];
  let unsupported = 0;
  const loDay = Math.floor(loMs / DAY_MS) - 1;
  const hiDay = Math.floor(hiMs / DAY_MS) + 1;

  const replaced = {};   // series uid → keys of the occurrences a RECURRENCE-ID event replaces
  for (const ev of events) {
    if (!ev.uid || !ev.recurrence_raw) continue;
    const rid = readTime(ev.recurrence_raw, ev.recurrence_params);
    if (!rid) continue;
    const set = replaced[ev.uid] || (replaced[ev.uid] = new Set());
    set.add('t' + rid.ms);
    set.add('d' + dayNum(rid.y, rid.m, rid.d) + (rid.allDay ? '' : 'x'));
  }

  function emit(ev, docId, startW, endW, seriesUid) {
    const endMs = endW ? endW.ms : startW.ms;
    if (endMs < loMs || startW.ms > hiMs) return;
    docs.push({
      id: docId,
      source: 'ics',
      summary: ev.summary || '',
      description: ev.description || '',
      location: ev.location || '',
      organizer_email: ev.organizer_email || '',
      start_at: wallToIso(startW),
      end_at: endW ? wallToIso(endW) : '',
      all_day: !!startW.allDay,
      attendees: [],
      recurring_event_id: seriesUid || '',
      html_link: ev.html_link || '',
    });
  }

  for (const ev of events) {
    if (!ev.uid || !ev.start_raw) continue;
    if (ev.status === 'cancelled' || NOT_HAPPENING.test(ev.summary || '')) continue;
    const startW = readTime(ev.start_raw, ev.start_params);
    if (!startW) continue;
    const endW = ev.end_raw ? readTime(ev.end_raw, ev.end_params) : null;
    const base = 'ics-' + safeId(ev.uid);

    if (ev.recurrence_raw) {           // one changed occurrence: the document of the date it replaces
      const rid = readTime(ev.recurrence_raw, ev.recurrence_params);
      if (rid) emit(ev, base.slice(0, 150) + '-' + occurrenceStamp(rid), startW, endW, ev.uid);
      continue;
    }
    const rule = ev.rrule ? parseRule(ev.rrule) : null;
    if (!rule) {
      if (ev.rrule) unsupported += 1;
      emit(ev, base.slice(0, 200), startW, endW, ev.rrule ? ev.uid : '');
      continue;
    }

    const skip = new Set(replaced[ev.uid] || []);
    for (const x of ev.exdates || []) {
      for (const v of String(x.value).split(',')) {
        const t = readTime(v, x.params);
        if (!t) continue;
        skip.add('t' + t.ms);
        skip.add('d' + dayNum(t.y, t.m, t.d) + (t.allDay ? '' : 'x'));
      }
    }
    const first = dayNum(startW.y, startW.m, startW.d);
    for (const n of seriesDays(rule, first, hiDay, untilTest(rule, startW))) {
      if (n < loDay) continue;
      const occ = { ...startW, ...dayParts(n) };
      occ.ms = occ.allDay ? Date.UTC(occ.y, occ.m - 1, occ.d) : wallToMs(occ, occ.tz);
      if (skip.has('t' + occ.ms) || skip.has('d' + n + (occ.allDay ? '' : 'x')) || (occ.allDay && skip.has('d' + n + 'x'))) continue;
      emit(ev, base.slice(0, 150) + '-' + occurrenceStamp(occ), occ, occurrenceEnd(occ, startW, endW), ev.uid);
    }
  }
  return { docs, unsupported };
}

/* FNV-1a over the fields a person sees: a change to any of them rewrites the document. */
function fingerprint(d) {
  const s = JSON.stringify([d.summary, d.description, d.location, d.organizer_email, d.start_at, d.end_at,
    d.all_day, d.recurring_event_id, d.html_link]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/* prev: { docId: 'start_at|fingerprint' } from the last run. → { next, writes, deletes }. */
function planWrites(prev, docs, loIso) {
  const next = {};
  const writes = [];
  for (const d of docs) {
    const fp = d.start_at + '|' + fingerprint(d);
    if (next[d.id] === fp) continue;               // the same document twice in one feed
    next[d.id] = fp;
    if (!prev || prev[d.id] !== fp) writes.push(d);
  }
  const deletes = [];
  for (const [id, fp] of Object.entries(prev || {})) {
    if (next[id]) continue;
    if (String(fp).slice(0, 10) < loIso) continue;  // aged out of the window: the document stays, as history
    deletes.push(id);
  }
  return { next, writes, deletes };
}

async function scrapeOneUser(db, uid) {
  const credRef = db.collection('userData').doc(uid).collection('private').doc('outlookCalendar');
  const credSnap = await credRef.get();
  if (!credSnap.exists) return { uid, skipped: 'no-credential' };
  const cred = credSnap.data();
  if (!cred.icsUrl) return { uid, skipped: 'no-url' };

  let text;
  try {
    const r = await fetch(cred.icsUrl, {
      headers: { 'User-Agent': 'McGheeLabRM/1.0 (mcgheealex@gmail.com)' },
    });
    if (!r.ok) throw new Error('fetch failed (' + r.status + ')');
    text = await r.text();
  } catch (err) {
    await credRef.set({
      lastSyncAt: FieldValue.serverTimestamp(),
      lastSyncError: err.message,
    }, { merge: true });
    return { uid, error: 'fetch-failed: ' + err.message };
  }

  let events;
  try {
    events = parseIcs(text);
  } catch (err) {
    await credRef.set({
      lastSyncAt: FieldValue.serverTimestamp(),
      lastSyncError: 'parse: ' + err.message,
    }, { merge: true });
    return { uid, error: 'parse-failed: ' + err.message };
  }

  // V4.158: every occurrence of a series in the window, and only the documents that changed since the last run.
  const nowMs = Date.now();
  const loMs = nowMs - WINDOW_PAST_DAYS * DAY_MS;
  const hiMs = nowMs + WINDOW_FUTURE_DAYS * DAY_MS;
  let { docs, unsupported } = buildInstances(events, loMs, hiMs);
  if (docs.length > MAX_DOCS_PER_USER) {
    docs = docs.map((d) => [Math.abs((Date.parse(d.start_at) || 0) - nowMs), d])
      .sort((a, b) => a[0] - b[0]).slice(0, MAX_DOCS_PER_USER).map((x) => x[1]);
  }

  const archive = db.collection('userData').doc(uid).collection('calendarEvents');
  const indexRef = db.collection('userData').doc(uid).collection('private').doc('outlookCalendarIndex');
  const indexSnap = await indexRef.get();
  let prev = indexSnap.exists ? (indexSnap.data().fps || {}) : null;
  if (!prev) {
    // This user's first run since V4.158: one bounded read of what the one-document-per-series sync wrote, so the
    // documents this run replaces are removed. Later runs read only the index document.
    const old = await archive.where('source', '==', 'ics').select('start_at').limit(MAX_DOCS_PER_USER).get();
    prev = {};
    old.forEach((d) => { prev[d.id] = (d.get('start_at') || '') + '|v1'; });
  }
  const loIso = new Date(loMs).toISOString().slice(0, 10);
  const { next, writes, deletes } = planWrites(prev, docs, loIso);

  const ops = writes.map((d) => ['set', d]).concat(deletes.map((id) => ['delete', id]));
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const [kind, x] of ops.slice(i, i + 400)) {
      if (kind === 'set') batch.set(archive.doc(x.id), { ...x, synced_at: FieldValue.serverTimestamp() }, { merge: true });
      else batch.delete(archive.doc(x));
    }
    await batch.commit();
  }
  if (ops.length || !indexSnap.exists) {
    await indexRef.set({ fps: next, count: Object.keys(next).length, updatedAt: FieldValue.serverTimestamp() });
  }

  await credRef.set({
    lastSyncAt: FieldValue.serverTimestamp(),
    lastSyncEpoch: Math.floor(Date.now() / 1000),
    lastSyncError: null,
    lastSyncCount: docs.length,
    lastSyncWritten: writes.length,
    lastSyncDeleted: deletes.length,
    lastSyncUnsupported: unsupported,
  }, { merge: true });
  return { uid, events: docs.length, written: writes.length, deleted: deletes.length };
}

const scrapeIcsCalendars = onSchedule(
  {
    schedule: 'every 30 minutes',
    timeZone: 'America/Phoenix',
    memory: '512MiB',
    timeoutSeconds: 540,
  },
  async () => {
    const db = getFirestore();
    const credSnap = await db.collectionGroup('private')
      .where('provider', '==', 'outlook')
      .get();
    const results = [];
    for (const doc of credSnap.docs) {
      const uid = doc.ref.parent.parent.id;
      try {
        const r = await scrapeOneUser(db, uid);
        results.push(r);
      } catch (err) {
        results.push({ uid, error: 'unhandled: ' + err.message });
      }
    }
    console.log('[ics-scrape] run complete', JSON.stringify(results));
  }
);

/* On-demand scrape, called by the Settings → "Sync now" button. */
const scrapeIcsNow = onRequest(
  { cors: false, timeoutSeconds: 540 },
  async (req, res) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
    if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization header' });
      return;
    }
    let uid;
    try {
      const decoded = await getAuth().verifyIdToken(authHeader.slice('Bearer '.length));
      uid = decoded.uid;
    } catch (err) {
      res.status(401).json({ error: 'Invalid ID token: ' + err.message });
      return;
    }

    try {
      const db = getFirestore();
      const r = await scrapeOneUser(db, uid);
      res.json({ ok: true, result: r });
    } catch (err) {
      console.error('[scrapeIcsNow] failed for', uid, err);
      res.status(500).json({ error: err.message });
    }
  }
);

module.exports = {
  scrapeIcsCalendars,
  scrapeIcsNow,
  // Pure parts, for functions/test/ics-scraper.test.js.
  _internal: { parseIcs, buildInstances, planWrites, parseRule, seriesDays, readTime, wallToIso, fingerprint },
};
