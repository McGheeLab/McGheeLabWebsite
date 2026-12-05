/* v4148-lab-dates.run.mjs — V4.148: the lab's dates in the Calendar's Upcoming Events and in My Week, in a real
 * browser. Serves the working tree; /rm/pages/calendar.html and /rm/pages/my-week.html are the real pages down to
 * their Firebase SDK, then the fake Firestore (grant cards, a configured semester, a calendar event, nothing else),
 * a stand-in firebridge (persona __ldUid: admin or stuA) and util.js's api with stand-in methods, then the pages' own
 * scripts from there on (firebase-bridge.js and the adapter left out).
 * What it pins: the Calendar merges the dates into its day groups with a Lab chip and a link, its own event still
 * there, one researchFoci query and none on a second opening within 10 minutes; a student sees only the grants they
 * are on; My Week's week view, month view and day strip show them with no read of their own; no uncaught error.
 * Run:  node scripts/tests/v4148-lab-dates.run.mjs   (BROWSER_MJS=…, LD_SHOTS=/dir)
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.LD_PORT || 8795);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4148-ld-' + process.pid + '.json');

const LAB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var uid = localStorage.getItem('__ldUid') || 'admin';
  var F = window.__F = FakeFirestore.create();
  window.firebase = { firestore: F.firestoreNamespace() };
  window.__ops = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) { window.__ops.push(op + ' ' + p); return null; });
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function day(off) { var d = new Date(); d.setHours(12); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  window.__day = day;
  var USERS = [{ id: 'admin', name: 'Pat PI', role: 'admin' }, { id: 'stuA', name: 'Ana', role: 'editor', category: 'grad' }];
  USERS.forEach(function (u) { F.seed('users/' + u.id, u); });
  function card(id, d) { F.seed('researchFoci/' + id, Object.assign({ id: id, level: 'grant', title: id, created_by: 'admin', member_uids: [], links: {} }, d)); }
  card('gDue', { title: 'R21 hydrogels', status: 'in_preparation', member_uids: ['stuA'], grant_meta: { target_deadline: day(2) } });
  card('gOther', { title: 'Foundation ask', status: 'in_preparation', grant_meta: { target_deadline: day(3) } });
  card('gAward', { title: 'ONR award', status: 'awarded', grant_meta: { period_end: day(4) } });
  card('gProp', { title: 'Student idea', status: 'in_preparation', approval: { status: 'proposed' }, created_by: 'stuA', grant_meta: { target_deadline: day(2) } });
  F.seed('researchFoci/k1', { id: 'k1', level: 'concept', title: 'Mechanics', links: {} });
  F.seed('userData/' + uid + '/calendarEvents/ev1', { summary: 'Seminar', start_at: day(2) + 'T15:00:00', end_at: day(2) + 'T16:00:00', all_day: false });
  F.resetCounts(); window.__ops = [];
  var me = USERS.filter(function (u) { return u.id === uid; })[0];
  window.firebridge = {
    db: function () { return F.db; },
    whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 30); }); },
    isAdmin: function () { return me.role === 'admin'; }, isLabMember: function () { return true; }, isReady: function () { return true; },
    getUser: function () { return { uid: me.id, displayName: me.name }; }, getProfile: function () { return { name: me.name, role: me.role }; },
    requireSignIn: function () { return Promise.resolve({ allowed: true }); }, onAuth: function (fn) { setTimeout(function () { fn(window.firebridge.getUser(), window.firebridge.getProfile()); }, 30); },
  };
  window.__api = [];
  var SEMS = { semesters: [{ id: 'sem-x', label: 'Spring term', start: day(5), end: day(120) }] };
  Object.assign(api, {
    load: function (route) { window.__api.push(route); return Promise.resolve(route === 'settings/semesters.json' ? JSON.parse(JSON.stringify(SEMS)) : {}); },
    save: function () { return Promise.resolve({ ok: true }); },
    invalidate: function () { return Promise.resolve(); },
  });
})();
</script>
`;

function cut(page, marker) {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages', page), 'utf8');
  const i = real.indexOf(marker);
  return { head: real.slice(0, i), rest: real.slice(i) };
}
/* The page's own /rm/js scripts after the cut, less the Firebase bridge, the adapter and the shell's helpers. */
function ownScripts(rest) {
  return rest.split('\n').filter((l) => /<script src="\/rm\/js\//.test(l) &&
    !/firebase-bridge|api-firestore-adapter|api-routes|chat-alert-watch|util\.js|nav\.js|sync-status|profile-bootstrap|local-cache|live-sync-helper/.test(l)).join('\n');
}
function calendarPage() {
  const { head, rest } = cut('calendar.html', '<script src="https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js"></script>');
  return head + LAB + ownScripts(rest) + '\n</body></html>';   // util.js is already in the head
}
function myWeekPage() {
  const { head, rest } = cut('my-week.html', '<!-- Firebase SDK -->');
  // util.js first (the stub fills its api), then the page's own scripts.
  return head + '<script src="/rm/js/util.js"></script>\n' + LAB + ownScripts(rest) + '\n</body></html>';
}
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/rm/pages/calendar.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(calendarPage()); return; }
  if (u.pathname === '/rm/pages/my-week.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(myWeekPage()); return; }
  if (u.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><body>blank</body></html>'); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4148-lab-dates.browser.mjs', '--timeout', '120000'],
  { env: Object.assign({}, process.env, { LD_BASE: `http://127.0.0.1:${PORT}`, LD_OUT: OUT, LD_SHOTS: process.env.LD_SHOTS || '' }) });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
server.close();
let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); fs.unlinkSync(OUT); } catch (e) { /* none */ }
if (!R) { console.log(log); console.log('\nThe browser script wrote no result.'); process.exit(1); }
let pass = 0, fail = 0;
for (const c of R.checks) {
  if (c.ok) { pass++; console.log('  ok    ' + c.name); }
  else { fail++; console.log('  FAIL  ' + c.name + (c.detail !== undefined ? '   → ' + JSON.stringify(c.detail) : '')); }
}
if (R.fatal) { fail++; console.log('  FAIL  the script stopped: ' + R.fatal); }
if (R.notes) R.notes.forEach((n) => console.log('  note  ' + n));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
