/* v4146-lab-vision.run.mjs — V4.146: Lab Management's Vision & semester tab in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1. /rm/pages/research.html is the real page down to its Firebase SDK; after
 * that:
 *   - the fake Firestore (scripts/tests/lib/fake-firestore.js), seeded with a small lab: three cards under a grant,
 *     two students with semester and weekly foci, PMRs (one at its usual id, one found through the index), an
 *     alumnus and a guest who must not be read, a note filed under the grant;
 *   - a stand-in firebridge (persona from localStorage __lvUid: 'admin' or 'stuA'; __lvDeny=1 refuses labPlan, as
 *     before the rules deploy) and a stand-in `api` (the users list, the semesters, the tenure dossier);
 *   - the REAL focus-areas.js, semesters.js, research-data.js, research-composer.js, scientia-notes.js,
 *     lab-vision.js and lab-management.js, in the page's order;
 *   - a stand-in research.js that publishes the map (RESEARCH_MAP + rf:map-loaded) 300 ms late, as a slow load would.
 * Every Firestore read and write is logged with its path (the fake's deny hook) and counted.
 *
 * What it pins (the plan's verification, plus the cost block):
 *   A. the bare page opens on Vision; the statement is sanitized; empty horizons say so; the tenure milestones not
 *      done; From the lab under This year and This semester (one PMR found through the index);
 *   B. the foci in order with their goals; people under the nearest picked focus (an output under an aim under the
 *      picked grant goes to the aim); weekly marks; open tasks only; loose weekly work; barriers open and tagged
 *      only; Also in progress; the alumnus and the guest are never read;
 *   C. the cost: 16 reads to open (2 plan docs, 4–5 per person), no listeners; notebooks read only when opened
 *      (2 queries); flipping tabs reads nothing;
 *   D. admin edits: statement, a horizon (merged, the other kept), the semester goal; add, move, edit the goal of,
 *      and remove a focus — each one write, the stored doc as expected;
 *   E. the semester picker: next semester has no plan; Back returns; Refresh re-reads;
 *   F. a student: no editing, no tenure, only their own rows and reads;
 *   G. labPlan denied (before the rules deploy): "not set up yet", the people still show;
 *   H. phone width: nothing overflows; I. no uncaught error.
 *
 * Run:  node scripts/tests/v4146-lab-vision.run.mjs
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 *       LV_SHOTS=/some/dir to save screenshots.
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.LV_PORT || 8792);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4146-lv-' + process.pid + '.json');

/* ── the lab ── */
const STUB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var uid = localStorage.getItem('__lvUid') || 'admin';
  var denyPlan = localStorage.getItem('__lvDeny') === '1';
  var F = window.__F = FakeFirestore.create();
  window.__ops = []; window.__api = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) {
    window.__ops.push(op + ' ' + p);
    if (denyPlan && /^labPlan\\//.test(p)) return 'permission-denied';
    return null;
  });

  var USERS = [
    { id: 'admin', name: 'Pat PI', role: 'admin' },
    { id: 'stuA', name: 'Ana', role: 'editor', category: 'grad' },
    { id: 'stuB', name: 'Ben', role: 'editor', category: 'undergrad' },
    { id: 'stuC', name: 'Cal', role: 'editor', category: 'alumni' },
    { id: 'guest1', name: 'Gus', role: 'guest' },
  ];
  USERS.forEach(function (u) { F.seed('users/' + u.id, u); });

  F.seed('labPlan/vision', {
    statement_html: '<p>We build <b>tools</b> that measure cells.</p><script>window.__pwned = 1<\\/script><img src=x onerror="window.__pwned=1">',
    horizons: { five_year: { text_html: '<p>Five-year text</p>' } },
  });
  F.seed('labPlan/semester-sem-fall-2026', {
    semesterId: 'sem-fall-2026', label: 'Fall 2026', goal_html: '',
    foci: [{ card_id: 'a2', goal: 'Finish the aim 2 figures', order: 1 }, { card_id: 'g1', goal: 'Data for the renewal', order: 0 }],
  });

  function fa(owner, id, d) { F.seed('userData/' + owner + '/focusAreas/' + id, Object.assign({ id: id, ownerUid: owner, created_at: '2026-09-0' + (id.length % 9) }, d)); }
  fa('stuA', 'sfA1', { horizon: 'semester', semesterId: 'sem-fall-2026', title: 'Aim 1 assays', status: 'confirmed',
    focus_ref: { id: 'a1', title: 'Aim 1', level: 'aim' }, tasks: [{ id: 't1', text: 'Order beads', done: false }, { id: 't2', text: 'Finished task', done: true }] });
  fa('stuA', 'sfA2', { horizon: 'semester', semesterId: 'sem-fall-2026', title: 'MRI pilot', status: 'proposed', focus_ref: { id: 'g2', title: 'MRI', level: 'grant' } });
  fa('stuA', 'wA1', { weekId: '2026-W40', title: 'Run assay', semester_focus_id: 'sfA1', status: 'reported', report: { outcome: 'success' } });
  fa('stuA', 'wA2', { weekId: '2026-W41', title: 'Repeat assay', semester_focus_id: 'sfA1', status: 'confirmed' });
  fa('stuA', 'wA3', { weekId: '2026-W30', title: 'Summer week', semester_focus_id: 'sfA1', status: 'reported', report: { outcome: 'partial' } });
  fa('stuB', 'sfB1', { horizon: 'semester', semesterId: 'sem-fall-2026', title: 'Paper figures', status: 'confirmed', focus_ref: { id: 'o1', title: 'Aim 2 paper', level: 'output' } });
  fa('stuB', 'sfB2', { horizon: 'semester', semesterId: 'sem-spring-2027', title: 'Next term', status: 'proposed', focus_ref: { id: 'g1', title: 'R01', level: 'grant' } });
  fa('stuB', 'wB1', { weekId: '2026-W45', title: 'Loose aim 1 week', status: 'reported', report: { outcome: 'failure' }, focus_ref: { id: 'a1', title: 'Aim 1', level: 'aim' } });
  fa('stuC', 'sfC1', { horizon: 'semester', semesterId: 'sem-fall-2026', title: 'Alumnus focus', status: 'confirmed', focus_ref: { id: 'g1' } });

  F.seed('userData/stuA/pmr/2026-fall', {
    goals: { this_year: { text_html: '<p>Two papers this year</p>' }, short_term: { text_html: '<p>Finish aim 1</p>' } },
    barriers: [
      { id: 'b1', title: 'Bead supply', status: 'open', focus_ref: { id: 'a1', title: 'Aim 1', level: 'aim' } },
      { id: 'b2', title: 'Resolved barrier', status: 'resolved', focus_ref: { id: 'a1' } },
      { id: 'b3', title: 'Discussed barrier', status: 'open', discussed_at: '2026-10-01', focus_ref: { id: 'a1' } },
      { id: 'b4', title: 'Scope creep', status: 'discussing', focus_ref: { id: 's1', title: 'Microfluidics', level: 'specialty' } },
      { id: 'b5', title: 'Untagged barrier', status: 'open' },
    ],
  });
  F.seed('userData/stuB/pmr/_index', { periods: [{ id: '2026-fall-rot1', label: 'Fall 2026 (rotation 1)' }] });
  F.seed('userData/stuB/pmr/2026-fall-rot1', { goals: { short_term: { text_html: '<p>Ben semester goal</p>' } }, barriers: [] });
  F.seed('scientiaNotes/n1', { rmIds: ['g1'], visibility: 'lab', title: 'Bead protocol notes', ownerUid: 'stuA', ownerName: 'Ana', type: 'note', modified: '2026-11-01' });
  F.resetCounts(); window.__ops = [];

  var me = USERS.filter(function (u) { return u.id === uid; })[0];
  window.firebridge = {
    db: function () { return F.db; },
    whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 60); }); },
    isAdmin: function () { return me.role === 'admin'; },
    isLabMember: function () { return me.role !== 'guest'; },
    getUser: function () { return { uid: me.id, displayName: me.name, email: me.id + '@example.org' }; },
    getProfile: function () { return { name: me.name, role: me.role }; },
    requireSignIn: function () { return Promise.resolve(); },
  };
  window.api = {
    load: function (route) {
      window.__api.push(route);
      if (route === 'lab/users.json') return Promise.resolve({ users: USERS.map(function (u) { return Object.assign({}, u); }) });
      if (route === 'settings/semesters.json') return Promise.resolve({ semesters: [
        { id: 'sem-fall-2026', label: 'Fall 2026', start: '2026-08-20', end: '2026-12-20' },
        { id: 'sem-spring-2027', label: 'Spring 2027', start: '2027-01-10', end: '2027-05-10' },
      ] });
      if (route === 'career/tenure_dossier.json') return Promise.resolve({ milestones: [
        { title: 'Third-year review', due_date: '2027-01-15', status: 'upcoming' },
        { title: 'Already done', due_date: '2026-01-15', status: 'completed' },
      ] });
      return Promise.resolve({});
    },
    invalidate: function () { return Promise.resolve(); },
    save: function () { return Promise.reject(new Error('api.save is not used by the Vision tab')); },
  };
})();
</script>
<script src="/rm/js/toast.js"></script>
<script src="/rm/js/focus-areas.js"></script>
<script src="/rm/js/semesters.js"></script>
<script src="/rm/js/research-data.js"></script>
<script src="/rm/js/research-composer.js"></script>
<script src="/rm/js/scientia-notes.js"></script>
<script src="/rm/js/lab-vision.js"></script>
<script src="/rm/js/lab-management.js"></script>
<script>
/* the stand-in research.js: the map arrives 300 ms after sign-in, as research.js's own load would */
(function () {
  var CARDS = [
    { id: 's1', level: 'specialty', title: 'Microfluidics', links: {} },
    { id: 'k1', level: 'concept', title: 'Mechanobiology', links: { specialty_ids: ['s1'] } },
    { id: 'g1', level: 'grant', title: 'R01 colorectal', links: { concept_ids: ['k1'] } },
    { id: 'g2', level: 'grant', title: 'MRI', links: {} },
    { id: 'a1', level: 'aim', title: 'Aim 1', links: { grant_ids: ['g1'] } },
    { id: 'a2', level: 'aim', title: 'Aim 2', links: { grant_ids: ['g1'] } },
    { id: 'o1', level: 'output', title: 'Aim 2 paper', links: { aim_ids: ['a2'], grant_ids: ['g1'] } },
  ];
  var byId = {}; CARDS.forEach(function (c) { byId[c.id] = c; });
  document.getElementById('research-root').innerHTML = '<p id="hub-stub">HUB</p>';
  firebridge.whenAuthResolved().then(function () {
    setTimeout(function () {
      window.RESEARCH_MAP = { all: CARDS, foci: CARDS, byId: function (id) { return byId[id] || null; },
        titleOf: function (c) { return c.title; }, iconHtml: function () { return ''; }, isAdmin: firebridge.isAdmin() };
      document.dispatchEvent(new CustomEvent('rf:map-loaded', { detail: window.RESEARCH_MAP }));
    }, 300);
  });
})();
</script>
</body>
</html>
`;

function researchPage() {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages/research.html'), 'utf8');
  return real.slice(0, real.indexOf('<!-- Firebase SDK -->')) + STUB;
}

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/rm/pages/research.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(researchPage()); return;
  }
  if (u.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><body>blank</body></html>'); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }

const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', process.env.LV_SCRIPT || (HERE + 'v4146-lab-vision.browser.mjs'), '--timeout', '90000'],
  { env: Object.assign({}, process.env, { LV_BASE: `http://127.0.0.1:${PORT}`, LV_OUT: OUT, LV_SHOTS: process.env.LV_SHOTS || '' }) });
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
