/* v4151-workflow-page.run.mjs — V4.151–V4.153: a workflow as a page with tabs, in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1 with these answered in flight, nothing else:
 *   - /rm/pages/workflow.html: the real page down to its Firebase SDK; after that a stand-in firebridge (auth
 *     resolves; admin from localStorage __wfAdmin; a small in-memory Firestore with three users, Ann a mentee of
 *     the signed-in person) and the REAL nav.js, page-registry.js and workflow-page.js. The head is real:
 *     lm-routes.js, frame-host.js, icons.js, the sheets.
 *   - every page the Student research workflow frames (my-week, team-focus, tasks, huddle, …): small pages that load
 *     the REAL lm-routes.js first and hold links to click; research.html is a stand-in Lab Management with the two
 *     halves of Vision & semester (#lv-vision, #lv-semester) and its own tab bar;
 *   - /rm/js/page-time-tracker.js, presence.js, shell-popouts.js: empty (they talk to Firebase).
 * No Firebase, no network.
 *
 * What it pins:
 *   A. ?wf=student-research opens on the landing tab, Week › My Week, in an embedded frame named for the tab; the
 *      tab bar is the seed's (Lab vision … Lab progress, groups with counts); the address names tab and sub-tab;
 *      the framed page's title is hidden; the document title names the tab and the workflow;
 *   B. Lab vision frames Lab Management with part=vision: its own tab bar and the semester half are hidden;
 *      Lab progress the other half;
 *   C. a link inside a tab to another tab of the workflow switches in place (no reload); to a page outside it, the
 *      window goes there;
 *   D. a sub-tab switches the frame and the address; Back returns, in place;
 *   E. the person picker (admin): lists the people; picking Ann sends uid to Team Focus, and My Week becomes her
 *      week read-only (Outcomes, view=week) with a note; Tasks says it shows your own; "Me" undoes it;
 *   F. × on a tab removes the page (your version), and the tab bar redraws; Workflows ▾ › Reset brings it back;
 *   G. the bar: the workflow pins are seeded once (admin: Lab Management + Student research) and drawn as chips; the
 *      current workflow's chip is active; Workflows ▾ lists Student research, names it, stars it; Task Scheduling
 *      is not listed; Inbox & archive is (admin);
 *   H. the old shell URL lands on the workflow page, on the tab it named; ?wf=lab-management opens Lab Management;
 *      the retired workflow says where its pages went;
 *   I. a member who is not an admin and mentors nobody: no person picker, no Inbox & archive, Student research seeded;
 *   P. no uncaught error in any of it.
 *
 * Run:  node scripts/tests/v4151-workflow-page.run.mjs
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.WF_PORT || 8794);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4151-wf-' + process.pid + '.json');

const STUB_BRIDGE = `
<script>
  window.__wfAdmin = localStorage.getItem('__wfAdmin') !== '0';
  window.__writes = [];
  (function () {
    var store = {};
    var users = [
      { id: 'me', data: { name: 'Pat PI', role: window.__wfAdmin ? 'admin' : 'member', category: 'faculty' } },
      { id: 'u-ann', data: { name: 'Ann Student', role: 'member', category: 'grad', mentor_uids: ['me'] } },
      { id: 'u-bo', data: { name: 'Bo Postdoc', role: 'member', category: 'postdoc' } },
      { id: 'u-old', data: { name: 'Old Alum', role: 'member', category: 'alumni' } },
    ];
    try { Object.assign(store, JSON.parse(localStorage.getItem('__wfStore') || '{}')); } catch (e) {}
    function persist() { localStorage.setItem('__wfStore', JSON.stringify(store)); }
    function snapOf(list) { return { docs: list, empty: !list.length, size: list.length, forEach: function (f) { list.forEach(f); } }; }
    function docRef(p) {
      return {
        id: p.split('/').pop(),
        collection: function (n) { return colRef(p + '/' + n); },
        get: function () { return Promise.resolve({ exists: !!store[p], id: p.split('/').pop(), data: function () { return store[p]; } }); },
        set: function (d, o) { window.__writes.push(p); store[p] = Object.assign((o && o.merge && store[p]) || {}, JSON.parse(JSON.stringify(d))); persist(); return Promise.resolve(); },
        update: function (d) { window.__writes.push(p); store[p] = Object.assign(store[p] || {}, d); persist(); return Promise.resolve(); },
        delete: function () { window.__writes.push(p + ' (delete)'); delete store[p]; persist(); return Promise.resolve(); },
      };
    }
    function colRef(p, filter) {
      return {
        doc: function (id) { return docRef(p + '/' + id); },
        where: function (f, op, v) { return colRef(p, { f: f, op: op, v: v }); },
        orderBy: function () { return colRef(p, filter); },
        limit: function () { return colRef(p, filter); },
        get: function () {
          if (p !== 'users') return Promise.resolve(snapOf([]));
          var list = users.filter(function (u) {
            if (!filter || filter.op !== 'array-contains') return true;
            return (u.data[filter.f] || []).indexOf(filter.v) >= 0;
          }).map(function (u) { return { id: u.id, data: function () { return u.data; } }; });
          return Promise.resolve(snapOf(list));
        },
      };
    }
    var db = { collection: function (n) { return colRef(n); } };
    window.firebridge = {
      whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 40); }); },
      requireSignIn: function () { return Promise.resolve({ allowed: true }); },
      loadAccessGrant: function () { return Promise.resolve(); },
      isAdmin: function () { return window.__wfAdmin; },
      isLabMember: function () { return true; },
      getUser: function () { return { uid: 'me', displayName: 'Pat PI' }; },
      getProfile: function () { return { name: 'Pat PI' }; },
      canAccessPage: function () { return true; },
      hasExplicitPageGrant: function () { return false; },
      hasAnyCapabilityFor: function () { return false; },
      canonicalPageId: function (id) { return id; },
      onAuth: function () {},
      db: function () { return db; },
    };
  })();
  window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
</script>`;

function workflowPage() {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages/workflow.html'), 'utf8');
  const cut = real.indexOf('<!-- Firebase SDK -->');
  return real.slice(0, cut) + STUB_BRIDGE +
    '\n<script src="/rm/js/nav.js"></script>\n<script src="/rm/js/page-registry.js"></script>\n<script src="/rm/js/workflow-page.js"></script>\n</body>\n</html>\n';
}

function stubPage(name, extra = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<script src="/rm/js/lm-routes.js"></script>
<link rel="stylesheet" href="/rm/css/tokens.css"><link rel="stylesheet" href="/rm/css/style.css">
<title>${name}</title></head><body><div class="page">
<div class="page-header"><h1 class="page-title">${name}</h1></div>
<p id="stub">${name}</p>
${extra}
<p><a id="to-huddle" href="/rm/pages/huddle.html">huddle</a> · <a id="to-library" href="/rm/pages/library.html">library</a>
 · <a id="to-pmr" href="/rm/pages/pmr.html">pmr</a> · <a id="to-self" href="?x=1">self</a></p>
</div></body></html>`;
}
function researchStub() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<script src="/rm/js/lm-routes.js"></script>
<link rel="stylesheet" href="/rm/css/tokens.css"><link rel="stylesheet" href="/rm/css/style.css">
<title>Lab Management</title></head><body><div class="page lm-page">
<div class="page-header"><h1 class="page-title">Lab Management</h1></div>
<nav class="tab-bar lm-tabs" id="lm-tabs"><a class="tab-btn">Vision &amp; semester</a></nav>
<div class="lm-subtabs" id="lm-subtabs"></div>
<p id="stub">LAB MANAGEMENT</p>
<div class="lv"><section class="lv-section" id="lv-vision">VISION</section><section class="lv-section" id="lv-semester">SEMESTER</section></div>
<a id="to-card" href="/rm/pages/research.html?id=c1">a card</a>
</div></body></html>`;
}

const PAGES = ['my-week', 'team-focus', 'tasks', 'huddle', 'calendar', 'scheduler', 'meetings', 'outcomes', 'actions',
  'activity-overview', 'pmr', 'library', 'explorer', 'notebook'];
const STUBS = { '/rm/pages/research.html': researchStub, '/__blank': () => '<!DOCTYPE html><html><body>blank</body></html>',
  '/rm/pages/workflow.html': workflowPage, '/rm/index.html': () => stubPage('Home') };
PAGES.forEach((p) => { STUBS['/rm/pages/' + p + '.html'] = () => stubPage(p); });
// A plain page with the real bar (H: an old ?workflow= link).
STUBS['/rm/pages/explorer.html'] = () => '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><script src="/rm/js/icons.js"></script>' +
  '<link rel="stylesheet" href="/rm/css/tokens.css"><link rel="stylesheet" href="/rm/css/style.css"><title>Explorer</title></head><body>' +
  '<div class="page"><p id="stub">explorer</p></div>' + STUB_BRIDGE + '<script src="/rm/js/nav.js"></script></body></html>';
const EMPTY_JS = new Set(['/rm/js/page-time-tracker.js', '/rm/js/presence.js', '/rm/js/shell-popouts.js', '/rm/js/chat-alert-watch.js']);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (STUBS[u.pathname]) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(STUBS[u.pathname]()); return;
  }
  if (EMPTY_JS.has(u.pathname)) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('/* stub */'); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }

const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4151-workflow-page.browser.mjs', '--timeout', '90000'],
  { env: Object.assign({}, process.env, { WF_BASE: `http://127.0.0.1:${PORT}`, WF_OUT: OUT, WF_SHOTS: process.env.WF_SHOTS || '' }) });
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
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
