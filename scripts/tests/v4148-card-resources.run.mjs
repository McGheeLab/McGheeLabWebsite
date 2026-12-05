/* v4148-card-resources.run.mjs — V4.148: a specialty card's protocols, equipment and tools, in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1. /rm/pages/research.html is the real page down to its Firebase SDK; after
 * that: the fake Firestore (scripts/tests/lib/fake-firestore.js) seeded with three specialties, a concept, protocols,
 * instruments, inventory and items; a stand-in firebridge (persona from localStorage __rrUid: admin, stuA, or
 * collab — a collaborator whose equipment reads are refused); a stand-in api (protocols/list.json from the fake);
 * util.js's ITEM_TYPES (research types only); then the REAL research-data.js, research-resources.js and research.js.
 * Every Firestore read and write is logged with its path and counted.
 *
 * What it pins (the plan's verification 1):
 *   A. the admin opens a specialty: the section, each group, its links, a deleted protocol marked; what it read;
 *   B. the editor: linked first, archived / retired / minor / non-tool things left out, unreadable ids kept, filter;
 *   C. save: one card update with the three link lists (the card's other links kept), one update per tool changed,
 *      the tool links on the items, the section redrawn;
 *   D. a student: the section without the pencil; a specialty with nothing linked has no section; a concept none;
 *   E. a collaborator whose equipment reads are refused: "not open to you", the rest shown;
 *   F. phone width: nothing overflows; G. no uncaught error.
 * Run:  node scripts/tests/v4148-card-resources.run.mjs   (BROWSER_MJS=…, RR_SHOTS=/dir for screenshots)
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.RR_PORT || 8794);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4148-rr-' + process.pid + '.json');

const STUB = `
<script src="/scripts/tests/lib/fake-firestore.js"></script>
<script>
(function () {
  var uid = localStorage.getItem('__rrUid') || 'admin';
  var F = window.__F = FakeFirestore.create();
  window.firebase = { firestore: F.firestoreNamespace() };
  window.__ops = []; window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { window.__errs.push('unhandled: ' + ((e.reason && e.reason.message) || e.reason)); });
  F.deny(function (op, p) {
    window.__ops.push(op + ' ' + p);
    if (uid === 'collab' && /^equipment(\\/|$)/.test(p)) return 'permission-denied';
    return null;
  });
  var USERS = [{ id: 'admin', name: 'Pat PI', role: 'admin' }, { id: 'stuA', name: 'Ana', role: 'editor', category: 'grad' },
    { id: 'collab', name: 'Cole', role: 'editor', category: 'collaborator' }];
  USERS.forEach(function (u) { F.seed('users/' + u.id, u); });
  F.seed('researchFoci/sp1', { id: 'sp1', level: 'specialty', title: 'Bioprinting', created_by: 'admin', order: 1,
    links: { protocol_ids: ['p1', 'pGone'], equipment_ids: ['e1'], inventory_ids: ['i1'], theme_id: 'th1', training_slugs: ['bsl2'] } });
  F.seed('researchFoci/sp2', { id: 'sp2', level: 'specialty', title: 'Imaging', created_by: 'admin', order: 2, links: {} });
  F.seed('researchFoci/sp3', { id: 'sp3', level: 'specialty', title: 'Empty specialty', created_by: 'admin', order: 3, links: {} });
  F.seed('researchFoci/k1', { id: 'k1', level: 'concept', title: 'Mechanobiology', created_by: 'admin', links: { specialty_ids: ['sp1'] } });
  F.seed('protocols/p1', { id: 'p1', title: 'Gel casting', status: 'published', ownerUid: 'admin' });
  F.seed('protocols/p2', { id: 'p2', title: 'Old staining', status: 'archived', ownerUid: 'admin' });
  F.seed('protocols/p3', { id: 'p3', title: 'Draft printing protocol', status: 'draft', ownerUid: 'stuA' });
  F.seed('equipment/e1', { name: 'Bioprinter', location: 'Rm 101', status: 'available' });
  F.seed('equipment/e2', { name: 'Confocal', location: 'Rm 102', status: 'maintenance' });
  F.seed('equipment/e3', { name: 'Old scope', status: 'retired' });
  F.seed('inventory/i1', { kind: 'item', name: 'Rheometer', category: 'equipment', vendor: 'TA Instruments' });
  F.seed('inventory/i2', { kind: 'item', name: 'Incubator', category: 'other', unit_price: 8000 });
  F.seed('inventory/i3', { kind: 'item', name: 'Pipette tips', category: 'consumable', unit_price: 5 });
  F.seed('inventory/i4', { kind: 'chemical', name: 'PEG', category: 'equipment' });
  F.seed('items/t1', { type: 'lab_tool', title: 'Gel analyzer', research_card_ids: ['sp1'], category: 'research' });
  F.seed('items/t2', { type: 'utility_tool', title: 'Plate mapper', category: 'research' });
  F.seed('items/t3', { type: 'paper', title: 'Paper X', category: 'research' });
  F.seed('items/t4', { type: 'research_project', title: 'Mech project', research_card_ids: ['sp2'], category: 'research' });
  F.seed('labThemes/th1', { name: 'Hydrogels' });
  F.resetCounts(); window.__ops = [];

  var me = USERS.filter(function (u) { return u.id === uid; })[0];
  window.firebridge = {
    db: function () { return F.db; },
    whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 40); }); },
    isAdmin: function () { return me.role === 'admin'; },
    isLabMember: function () { return me.role !== 'guest'; },
    getUser: function () { return { uid: me.id, displayName: me.name }; },
    getProfile: function () { return { name: me.name, role: me.role }; },
    requireSignIn: function () { return Promise.resolve(); },
  };
  window.__api = []; window.__inv = [];
  window.api = {
    load: function (route) {
      window.__api.push(route);
      if (route === 'protocols/list.json') return F.db.collection('protocols').get().then(function (s) {
        return { protocols: s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }) };
      });
      return Promise.resolve({});
    },
    save: function (route) { return Promise.reject(new Error('unexpected api.save ' + route)); },
    invalidate: function (route) { window.__inv.push(route); return Promise.resolve(); },
  };
  window.ITEM_TYPES = {
    research_project: { label: 'Project', category: 'research' }, grant: { label: 'Grant', category: 'research' },
    paper: { label: 'Paper', category: 'research' }, lab_tool: { label: 'Tool', category: 'research' },
    utility_tool: { label: 'Utility', category: 'research' }, course: { label: 'Course', category: 'teaching' },
  };
})();
</script>
<script src="/rm/js/toast.js"></script>
<script src="/rm/js/research-data.js"></script>
<script src="/rm/js/research-resources.js"></script>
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
  if (u.pathname === '/rm/pages/research.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(researchPage()); return; }
  if (u.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html><body>blank</body></html>'); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4148-card-resources.browser.mjs', '--timeout', '120000'],
  { env: Object.assign({}, process.env, { RR_BASE: `http://127.0.0.1:${PORT}`, RR_OUT: OUT, RR_SHOTS: process.env.RR_SHOTS || '' }) });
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
