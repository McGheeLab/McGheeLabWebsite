/* v4147-lab-grants.run.mjs — V4.147: Lab Management › Grant writing (Grants, Current & pending) in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1. /rm/pages/research.html is the real page down to its Firebase SDK; after
 * that:
 *   - the fake Firestore (scripts/tests/lib/fake-firestore.js), seeded with eight grant cards in every state (one a
 *     student's proposal), an aim, and the lab's people;
 *   - a stand-in firebridge (persona from localStorage __lgUid: 'admin' or 'stuA') and a stand-in `api`: the
 *     protocols, the admin's Grant accounts, receipts and monthly summary (__lgSummary=0 leaves it out), the users
 *     list, and projects/papers.json for the drafts. Every api.load is logged with its route;
 *   - a stand-in LIBRARY_ASSOC (the drafts' titles and statuses);
 *   - the REAL research-data.js, research-composer.js, research-create.js, finance-summary.js, lab-grants.js and
 *     lab-management.js, in the page's order;
 *   - a stand-in research.js that reads the cards with RESEARCH_DATA.listAll and publishes the map
 *     (RESEARCH_MAP + rf:map-loaded, with reload()), 200 ms late.
 * Every Firestore read and write is logged with its path (the fake's deny hook) and counted.
 *
 * What it pins (the plan's verification):
 *   A. the pipeline as the admin: the groups in order, deadline order, countdowns, periods, drafts, people, protocols
 *      (amber within 60 days, red expired), the pot's balance and runway from the summary, receipts for an account in
 *      no pot, Link an account; what it read;
 *   B. without a summary: the receipts line and the note to upload it;
 *   C. Details: what it shows, the objectives limit, effort per period, one write, the card's other fields kept;
 *   D. Current & pending: who is on what, Current / Pending / Being written, the form's fields, missing ones marked,
 *      "include as pending", another person, the text of Copy all;
 *   E. + New grant and Start the draft make the draft with no dialog;
 *   F. a student: no money, no Details, no picker, no finance reads; the protocols still show;
 *   G. the grant review's Funding & compliance section;
 *   K. V4.150 feeder grants: "Feeds into" / "Feeder grant" on the rows and the review, set under Details;
 *   J. Finances › Grant accounts: the monthly summary refused when it is not the exporter's shape (nothing saved),
 *      saved when it is, shown as a table and on the account it covers, kept across a reload, removed;
 *   H. phone width: nothing overflows; I. no uncaught error.
 *
 * Run:  node scripts/tests/v4147-lab-grants.run.mjs
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 *       LG_SHOTS=/some/dir to save screenshots.
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.LG_PORT || 8793);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4147-lg-' + process.pid + '.json');

/* ── the lab ── */
const STUB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var uid = localStorage.getItem('__lgUid') || 'admin';
  var withSummary = localStorage.getItem('__lgSummary') !== '0';
  var F = window.__F = FakeFirestore.create();
  window.__ops = []; window.__api = []; window.__saves = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) { window.__ops.push(op + ' ' + p); return null; });

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function day(off) { var d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  window.__day = day;

  var USERS = [
    { id: 'admin', name: 'Pat PI', role: 'admin' },
    { id: 'stuA', name: 'Ana', role: 'editor', category: 'grad' },
    { id: 'stuB', name: 'Ben', role: 'editor', category: 'undergrad' },
    { id: 'stuC', name: 'Cal', role: 'editor', category: 'alumni' },
  ];
  USERS.forEach(function (u) { F.seed('users/' + u.id, u); });

  var thisYear = new Date().getFullYear();
  function grant(id, d) {
    F.seed('researchFoci/' + id, Object.assign({ id: id, level: 'grant', title: id, links: { concept_ids: ['k1'] },
      member_uids: [], created_by: 'admin', order: 0, status: 'in_preparation' }, d));
  }
  F.seed('researchFoci/k1', { id: 'k1', level: 'concept', title: 'Mechanobiology', links: {} });
  grant('g1', { title: 'R01 tissue mechanics', status: 'awarded', one_liner: 'Tissue mechanics, mapped',
    grant_meta: { agency: 'NIH', mechanism: 'R01', target_deadline: 'TBD', award_number: 'R01GM000001',
      period_start: (thisYear - 1) + '-04-01', period_end: (thisYear + 2) + '-03-31',
      account_numbers: ['3062920'], amount_total: 1500000, major_goals: 'Map the mechanics of tissue.' },
    links: { concept_ids: ['k1'], compliance_ids: ['iac1', 'irb1'] },
    member_uids: ['stuA', 'stuB'], source_draft_id: 'g1-grant',
    member_effort: { admin: { pm: [1.2, 1.2, 1.2], overlap: '' }, stuA: { pm: [6, 6, 6], overlap: '' } } });
  grant('g2', { title: 'CAREER award', status: 'submitted', one_liner: 'A career of measuring cells',
    grant_meta: { agency: 'NSF', mechanism: 'CAREER', target_deadline: day(-3), period_start: (thisYear + 1) + '-07-01', period_end: (thisYear + 6) + '-06-30' },
    links: { concept_ids: ['k1'], feeds_grant_ids: ['g1'] },   // V4.150: a feeder of g1
    member_uids: ['stuA'] });
  grant('g3', { title: 'DoD idea', grant_meta: { agency: 'DoD', target_deadline: day(10) } });
  grant('g4', { title: 'Foundation ask', grant_meta: { agency: 'Foundation', target_deadline: day(100) } });
  grant('g5', { title: 'Someday grant', grant_meta: { target_deadline: 'TBD' } });
  grant('g6', { title: 'Old seed grant', status: 'completed', grant_meta: { agency: 'UA', period_start: '2020-01-01', period_end: '2023-12-31', account_numbers: ['5555555'] } });
  grant('g7', { title: 'Student idea', created_by: 'stuA', approval: { status: 'proposed', proposed_by: 'stuA', proposed_at: '2026-11-01' },
    grant_meta: { agency: 'NIH', mechanism: 'F31', target_deadline: day(50) } });
  grant('g8', { title: 'New award, no account', status: 'awarded', grant_meta: { agency: 'ONR', period_start: day(-30), period_end: day(700) } });
  F.seed('researchFoci/a1', { id: 'a1', level: 'aim', title: 'Aim 1', links: { grant_ids: ['g1'] } });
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

  var SUMMARY = {
    kind: 'rm-finance-summary', version: 1, generated_at: '2026-12-04T18:25:39-07:00', fiscal_year: 2027, as_of_month: '2026-11',
    pots: [
      { fund: 'onr', name: 'ONR grant', kind: 'sponsored', accounts: [{ account: '3062920', short: 'ONR' }],
        balance: 250000, burn_per_month: 20000, runway_months: 12.5, runs_out: null, end_date: (thisYear + 2) + '-03-31',
        budget_loaded: 400000, fy_spent: 80000, fy_projected_total: 240000, year_end_balance: 150000, by_month: [] },
      { fund: 'startup', name: 'Startup-side accounts', kind: 'institutional', accounts: [{ account: '1101935', short: 'NEI startup' }],
        balance: -1000, burn_per_month: 9000, runway_months: null, runs_out: '2027-01', end_date: null,
        budget_loaded: null, fy_spent: 50000, fy_projected_total: 100000, year_end_balance: -40000, by_month: [] },
    ],
  };
  var papers = [{ id: 'g1-grant', title: 'R01 draft', paper_type: 'grant', status: 'drafting' }];
  window.api = {
    load: function (route) {
      window.__api.push(route);
      var admin = me.role === 'admin';
      if (route === 'compliance/iacuc.json') return Promise.resolve({ protocols: [
        { id: 'iac1', protocol_number: '2024-0101', title: 'Mouse colon', expiration_date: day(30), status: 'active' },
        { id: 'iac2', protocol_number: '2025-0202', title: 'Rat bone', expiration_date: day(200), status: 'active' } ] });
      if (route === 'compliance/irb.json') return Promise.resolve({ protocols: [
        { id: 'irb1', protocol_number: 'IRB-7', title: 'Patient biopsies', expiration_date: day(-5), status: 'expired' } ] });
      if (route === 'finance/projects.json') return Promise.resolve({ projects: admin ? [
        { id: 'onr-award', name: 'ONR award', account_number: '3062920', total_budget: 500000, end_date: (thisYear + 2) + '-03-31', status: 'active' },
        { id: 'startup', name: 'Startup', account_number: '1101935', status: 'active' } ] : [] });
      if (route === 'finance/receipts.json') return Promise.resolve({ receipts: admin ? [
        { id: 'r1', account_number: '5555555', amount: 40 }, { id: 'r2', account_number: '3062920', amount: 12.5 },
        { id: 'r3', account_number: '1101935-STUSP', amount: 95 } ] : [] });
      if (route === 'finance/summary.json') return Promise.resolve(admin && withSummary ? Object.assign({ id: 'current', updatedAt: { seconds: 1 } }, JSON.parse(JSON.stringify(SUMMARY))) : {});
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
      return p ? { id: id, title: p.title, kind: 'grant', status: p.status, active: true } : { id: id, title: id, kind: 'unknown', status: '', active: false };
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
<script src="/rm/js/lab-management.js"></script>
<script>
/* the stand-in research.js: reads the cards, publishes the map 200 ms after sign-in, re-publishes on reload() */
(function () {
  var RD = window.RESEARCH_DATA;
  document.getElementById('research-root').innerHTML = '<p id="hub-stub">HUB</p>';
  async function load() {
    var all = await RD.listAll();
    var me = firebridge.getUser().uid, admin = firebridge.isAdmin();
    var foci = all.filter(function (f) { return !(RD.isDeclined(f) && !admin && RD.proposerOf(f) !== me); });
    var byId = {}; all.forEach(function (c) { byId[c.id] = c; });
    window.__mapLoads = (window.__mapLoads || 0) + 1;
    window.RESEARCH_MAP = { all: all, foci: foci, byId: function (id) { return byId[id] || null; },
      titleOf: function (c) { return c.title; }, iconHtml: function () { return ''; }, isAdmin: admin,
      statusPill: function (f) { return '<span class="rf-status" data-st="' + (f.status || '') + '">' + (f.status || '') + '</span>'; },
      reload: load };
    document.dispatchEvent(new CustomEvent('rf:map-loaded', { detail: window.RESEARCH_MAP }));
  }
  firebridge.whenAuthResolved().then(function () { setTimeout(load, 200); });
})();
</script>
</body>
</html>
`;

/* Finances › Grant accounts (projects-grants.js) for the upload checks: the real page down to nav.js, then the fake
 * Firestore, a stand-in firebridge (the admin) and a stand-in api whose finance/summary.json reads and writes the
 * fake's userData/admin/financeSummary/current the way the adapter does (set with merge, plus updatedAt). */
const ACCOUNTS_STUB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var F = window.__F = FakeFirestore.create();
  window.__ops = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) { window.__ops.push(op + ' ' + p); return null; });
  var saved = sessionStorage.getItem('__fsDoc');
  if (saved) F.seed('userData/admin/financeSummary/current', JSON.parse(saved));
  window.firebridge = {
    db: function () { return F.db; }, isAdmin: function () { return true; }, isLabMember: function () { return true; },
    getUser: function () { return { uid: 'admin', displayName: 'Pat PI' }; }, requireSignIn: function () { return Promise.resolve(); },
  };
  var DOC = 'userData/admin/financeSummary/current';
  // util.js (loaded above, as on the real page) declares the global \`api\`; replace its methods.
  Object.assign(api, {
    load: function (route) {
      if (route === 'finance/projects.json') return Promise.resolve({ projects: [
        { id: 'onr-award', name: 'ONR award', account_number: '3062920', status: 'active' },
        { id: 'misc', name: 'Misc', account_number: '7777777', status: 'active' } ] });
      if (route === 'inventory/items.json') return Promise.resolve({ items: [] });
      if (route === 'finance/summary.json') return F.db.doc(DOC).get().then(function (d) { return d.exists ? Object.assign({ id: d.id }, d.data()) : {}; });
      return Promise.resolve({});
    },
    save: function (route, data) {
      if (route !== 'finance/summary.json') return Promise.reject(new Error('unexpected api.save ' + route));
      return F.db.doc(DOC).set(Object.assign({}, data, { updatedAt: '2026-12-04T00:00:00Z' }), { merge: true }).then(function () {
        sessionStorage.setItem('__fsDoc', JSON.stringify(F.read(DOC)));
      });
    },
    invalidate: function () { return Promise.resolve(); },
  });
})();
</script>
<script src="/rm/js/toast.js"></script>
<script src="/rm/js/forms.js"></script>
<script src="/rm/js/finance-summary.js"></script>
<script src="/rm/js/projects-grants.js"></script>
</body>
</html>
`;
function accountsPage() {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages/projects-grants.html'), 'utf8');
  return real.slice(0, real.indexOf('  <script src="/rm/js/nav.js"></script>')) + ACCOUNTS_STUB;
}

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
  if (u.pathname === '/rm/pages/projects-grants.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(accountsPage()); return;
  }
  if (u.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><body>blank</body></html>'); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }

const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', process.env.LG_SCRIPT || (HERE + 'v4147-lab-grants.browser.mjs'), '--timeout', '120000'],
  { env: Object.assign({}, process.env, { LG_BASE: `http://127.0.0.1:${PORT}`, LG_OUT: OUT, LG_SHOTS: process.env.LG_SHOTS || '' }) });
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
