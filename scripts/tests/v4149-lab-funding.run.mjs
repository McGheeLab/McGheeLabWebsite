/* v4149-lab-funding.run.mjs — V4.149: Lab Management › Grant writing › Funding, and a concept card's funding matches,
 * in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1. /rm/pages/research.html is the real page down to its Firebase SDK; after
 * that:
 *   - the fake Firestore (scripts/tests/lib/fake-firestore.js), seeded with a specialty, four concepts (one a
 *     student's proposal, one whose id has capitals and a dash), a grant, and the lab's people. __lfSeed='old' adds a
 *     catalog stored in two parts; documents the script saved with __persist() (sessionStorage) are seeded back, so
 *     what one page wrote is there on the next;
 *   - a stand-in firebridge (persona from localStorage __lfUid: admin, stuA — a grad student — or guestG) and a
 *     stand-in api (the users list; projects/papers.json for the drafts Start a grant makes);
 *   - a stand-in LIBRARY_ASSOC;
 *   - the REAL research-data.js, research-create.js, research-composer.js, finance-summary.js, lab-grants.js,
 *     lab-funding.js, lab-management.js and research.js, in the page's order.
 * Every Firestore read and write is logged with its path (the fake's deny hook) and counted.
 *
 * What it pins (the plan's verification):
 *   A. Funding as the admin, no catalog: the sub-tab, the empty state, one read;
 *   B. Copy concepts for matching: the approved concepts only, with specialty and one-liner; the steps shown;
 *   C. a file that is not the contract (another key, not JSON) is refused, nothing written;
 *   D. import: the catalog document, the matches on two concept cards (one found by grantx's lowercased id), the one
 *      not on the map named, three writes, the cards' other fields kept;
 *   E. the list: the admin's default (faculty), close-date order, every stage, funder, search, a concept's matches in
 *      rank order (the address says so; whole-program matches named), why it fits;
 *   F. Start a grant from the list: the composer pre-filled (concept ticked, funder, mechanism, where, url; no
 *      target date), the card and its draft made;
 *   G. the concept card: Funding matches from the card (no read), Start a grant pre-fills, All → opens Funding on
 *      that concept in place; an admin's concept with no matches says how; a specialty has no section;
 *   H. a student: the list from PhD-student opportunities, no import, no Start a grant, no writes; the card without
 *      buttons; a concept with no matches has no section;
 *   I. a guest: "for lab members", no catalog read;
 *   J. a catalog stored in two parts is read whole; a new import removes the part it no longer needs;
 *   K. phone width: nothing overflows; L. no uncaught error.
 *
 * Run:  node scripts/tests/v4149-lab-funding.run.mjs
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 *       LF_SHOTS=/some/dir to save screenshots.
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.LF_PORT || 8795);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4149-lf-' + process.pid + '.json');

const STUB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var uid = localStorage.getItem('__lfUid') || 'admin';
  var seedMode = localStorage.getItem('__lfSeed') || '';
  var F = window.__F = FakeFirestore.create();
  window.firebase = { firestore: F.firestoreNamespace() };
  window.__ops = []; window.__api = []; window.__saves = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) { window.__ops.push(op + ' ' + p); return null; });

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function day(off) { var d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  window.__day = day;

  var USERS = [
    { id: 'admin', name: 'Pat PI', role: 'admin', category: 'pi' },
    { id: 'stuA', name: 'Ana', role: 'editor', category: 'grad' },
    { id: 'guestG', name: 'Gus', role: 'guest', category: 'guest' },
  ];
  USERS.forEach(function (u) { F.seed('users/' + u.id, u); });
  F.seed('researchFoci/sp1', { id: 'sp1', level: 'specialty', title: 'Bioprinting', created_by: 'admin', order: 1, links: {} });
  F.seed('researchFoci/k1', { id: 'k1', level: 'concept', title: 'Mechanobiology', one_liner: 'Cells feel their matrix',
    created_by: 'admin', links: { specialty_ids: ['sp1'] }, order: 1 });
  F.seed('researchFoci/Mech-Two', { id: 'Mech-Two', level: 'concept', title: 'Gut models', created_by: 'admin', links: {}, order: 2 });
  F.seed('researchFoci/k3', { id: 'k3', level: 'concept', title: 'Empty concept', created_by: 'admin', links: {}, order: 3 });
  F.seed('researchFoci/kP', { id: 'kP', level: 'concept', title: 'Student idea', created_by: 'stuA', links: {},
    approval: { status: 'proposed', proposed_by: 'stuA', proposed_at: '2026-11-01' } });
  F.seed('researchFoci/g1', { id: 'g1', level: 'grant', title: 'Existing grant', created_by: 'admin', status: 'in_preparation',
    links: { concept_ids: ['k1'] }, grant_meta: { agency: 'NSF', target_deadline: 'TBD' } });
  if (seedMode === 'old') {
    var old = function (id) { return { id: id, name: 'Old ' + id, agency: 'NIH', mechanism: 'R03', award_type: 'Research', career_stage: 'pi',
      url: '', last_updated: '', purpose: '', eligibility: '', budget: '', deadline_pattern: '', fit_notes: '', next_deadlines: [] }; };
    F.seed('labPlan/fundingCatalog', { kind: 'rm-funding-catalog', version: 1, count: 3, parts: 2, entries: [old('old/a.md'), old('old/b.md')],
      imported_at: '2026-06-01T00:00:00Z', imported_by: 'admin' });
    F.seed('labPlan/fundingCatalog-2', { part: 2, entries: [old('old/c.md')] });
  }
  var saved = {}; try { saved = JSON.parse(sessionStorage.getItem('__lfDocs') || '{}'); } catch (e) { saved = {}; }
  Object.keys(saved).forEach(function (p) { if (saved[p]) F.seed(p, saved[p]); });
  window.__persist = function (paths) {
    var o = {}; try { o = JSON.parse(sessionStorage.getItem('__lfDocs') || '{}'); } catch (e) { o = {}; }
    paths.forEach(function (p) { o[p] = F.read(p) || null; });
    sessionStorage.setItem('__lfDocs', JSON.stringify(o));
    return Object.keys(o).length;
  };
  F.resetCounts(); window.__ops = [];

  var me = USERS.filter(function (u) { return u.id === uid; })[0];
  window.firebridge = {
    db: function () { return F.db; },
    whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 60); }); },
    isAdmin: function () { return me.role === 'admin'; },
    isLabMember: function () { return me.role !== 'guest'; },
    getUser: function () { return { uid: me.id, displayName: me.name, email: me.id + '@example.org' }; },
    getProfile: function () { return { name: me.name, role: me.role, category: me.category }; },
    requireSignIn: function () { return Promise.resolve(); },
  };
  var papers = [];
  window.api = {
    load: function (route) {
      window.__api.push(route);
      if (route === 'lab/users.json') return Promise.resolve({ users: USERS.map(function (u) { return Object.assign({}, u); }) });
      if (route === 'projects/papers.json') return Promise.resolve({ papers: papers.slice() });
      return Promise.resolve({});
    },
    save: function (route, data) {
      window.__saves.push(route);
      if (route === 'projects/papers.json') { papers = data.papers.slice(); return Promise.resolve({ ok: true }); }
      return Promise.reject(new Error('unexpected api.save ' + route));
    },
    invalidate: function () { return Promise.resolve(); },
  };
  window.LIBRARY_ASSOC = {
    resolve: function (id) {
      var p = papers.filter(function (x) { return x.id === id; })[0];
      return p ? { id: id, title: p.title, kind: 'grant', status: p.status || 'drafting', active: true } : { id: id, title: id, kind: 'unknown', status: '', active: false };
    },
    invalidate: function () {}, loadDraftInfo: function () { return Promise.resolve(); },
  };
})();
</script>
<script src="/rm/js/toast.js"></script>
<script src="/rm/js/research-data.js"></script>
<script src="/rm/js/research-create.js"></script>
<script src="/rm/js/research-composer.js"></script>
<script src="/rm/js/finance-summary.js"></script>
<script src="/rm/js/lab-grants.js"></script>
<script src="/rm/js/lab-funding.js"></script>
<script src="/rm/js/lab-management.js"></script>
<script src="/rm/js/research.js"></script>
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

const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4149-lab-funding.browser.mjs', '--timeout', '180000'],
  { env: Object.assign({}, process.env, { LF_BASE: `http://127.0.0.1:${PORT}`, LF_OUT: OUT, LF_SHOTS: process.env.LF_SHOTS || '' }) });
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
