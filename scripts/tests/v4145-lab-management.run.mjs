/* v4145-lab-management.run.mjs — V4.145: Lab Management's tabs in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1 with these answered in flight, nothing else:
 *   - /rm/pages/research.html: the real page down to its Firebase SDK; after that a stand-in firebridge (auth resolves,
 *     admin from localStorage __lmAdmin) and a stand-in research.js that draws a hub with three links, then the real
 *     lab-management.js. The head is real: lm-routes.js, the sheets, icons.js.
 *   - the folded pages (projects, receipts, budget, analytics, projects-grants, grant-biosketch, grant-facilities,
 *     library) and tasks/notebook: small pages that load the REAL lm-routes.js first and hold links to click;
 *   - /__slow?path=…&on=1 makes one of them answer three seconds late.
 * No Firebase, no network.
 *
 * What it pins (the plan's phase-1 verification):
 *   A. an old page opened on its own moves to its tab (item passed); its frame is named for the tab, carries
 *      embed=1, hides its title; the tab, the address and the document title agree;
 *   B. a link in the frame that stays in the tab (another item) navigates the frame only;
 *   C. a link in the frame to another tab switches the tab in place (no reload);
 *   D. Back returns to the last tab, in place, and its frame is the same frame;
 *   E. a tab hidden longer than the drop time loses its frame; a quick flip keeps it;
 *   F. a tab link on the map (the topic link) switches in place and passes the topic to the frame;
 *      the Library's own tab bar is hidden in the Topics frame;
 *   G. a link in a frame to a page that is no tab opens that page in the window;
 *   H. a framed page that navigates itself away is followed;
 *   I. Finances for a member who is not an admin: Receipts only, and the address corrected to it;
 *   J. Finances for an admin: four sub-tabs; a sub-tab switches the frame, the address and the title;
 *   K. a frame still loading after the fail time shows "Open it on its own" (?solo=1); it goes when the page loads;
 *   L. All outputs: ?outputs=1 opens it and loads outputs-manager.js; the old Outputs link on the hub does the same
 *      in place; a card's page has no All outputs;
 *   M. ?solo=1 stays; the Library's Papers stays; library.html?tab=themes moves to Topics;
 *   N. Grant writing: Grants is drawn in the page (research.js's list); Biosketches is a frame;
 *   O. a card's page: Tools and back to the map keep the card (the address too); the map tab again goes to the hub;
 *   V. (V4.146) the bare page opens on Vision & semester; the map tab is ?tab=map;
 *   P. no uncaught error in any of it.
 *
 * Run:  node scripts/tests/v4145-lab-management.run.mjs
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.LM_PORT || 8791);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'v4145-lm-' + process.pid + '.json');

/* ── the stand-ins ── */
const STUB_BRIDGE = `
<script>
  window.__lmAdmin = localStorage.getItem('__lmAdmin') !== '0';
  window.firebridge = {
    whenAuthResolved: function () { return new Promise(function (r) { setTimeout(r, 60); }); },
    isAdmin: function () { return window.__lmAdmin; },
    isLabMember: function () { return true; },
    getUser: function () { return null; },
    requireSignIn: function () { return Promise.resolve(); },
  };
  window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno); });
  document.addEventListener('DOMContentLoaded', function () {
    var id = new URLSearchParams(location.search).get('id');
    document.getElementById('research-root').innerHTML = id
      ? '<div class="rf-detail"><p id="card-stub">CARD ' + id + '</p></div>'
      : '<div class="rf-hub"><p id="hub-stub">HUB</p>' +
        '<a id="topic-link" href="/rm/pages/research.html?tab=topics&theme=t1">Topic one</a> · ' +
        '<a id="card-link" href="/rm/pages/research.html?id=c1">Card one</a> · ' +
        '<a id="outputs-link" href="/rm/pages/outputs.html">All outputs (old link)</a></div>';
    var g = document.getElementById('lm-grants-root');
    if (g) g.innerHTML = '<p id="grants-stub">GRANTS</p>';
  });
</script>`;

function researchPage() {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages/research.html'), 'utf8');
  const cut = real.indexOf('<!-- Firebase SDK -->');
  return real.slice(0, cut) + STUB_BRIDGE + '\n<script src="/rm/js/lab-management.js"></script>\n</body>\n</html>\n';
}

function oldPage(name, extra = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<script src="/rm/js/lm-routes.js"></script>
<link rel="stylesheet" href="/rm/css/tokens.css"><link rel="stylesheet" href="/rm/css/style.css">
<title>${name}</title></head><body><div class="page">
${extra}
<div class="page-header"><h1 class="page-title">${name}</h1></div>
<p id="stub">${name}</p>
<p><a id="to-item" href="/rm/pages/projects.html?view=tools&item=i2">item two</a></p>
<p><a id="to-receipts" href="/rm/pages/receipts.html">receipts</a></p>
<p><a id="to-tasks" href="/rm/pages/tasks.html">tasks</a></p>
</div></body></html>`;
}

const STUBS = {
  '/rm/pages/projects.html': () => oldPage('Projects'),
  '/rm/pages/receipts.html': () => oldPage('Receipts'),
  '/rm/pages/budget.html': () => oldPage('Budget'),
  '/rm/pages/analytics.html': () => oldPage('Analytics'),
  '/rm/pages/projects-grants.html': () => oldPage('Grant Accounts'),
  '/rm/pages/grant-biosketch.html': () => oldPage('Biosketches'),
  '/rm/pages/grant-facilities.html': () => oldPage('Facilities'),
  '/rm/pages/outputs.html': () => oldPage('Outputs'),
  '/rm/pages/library.html': () => oldPage('Library', '<div class="tab-bar" id="lib-hub-tabs"><a class="tab-btn">Papers</a></div>'),
  '/rm/pages/tasks.html': () => oldPage('Tasks'),
  '/rm/pages/notebook.html': () => oldPage('Notebook'),
  '/rm/pages/research.html': researchPage,
  '/__blank': () => '<!DOCTYPE html><html><body>blank</body></html>',
};
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };
const slow = new Set();

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/__slow') {
    const p = u.searchParams.get('path');
    if (u.searchParams.get('on') === '1') slow.add(p); else slow.delete(p);
    res.writeHead(204); res.end(); return;
  }
  const send = () => {
    if (STUBS[u.pathname]) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(STUBS[u.pathname]()); return;
    }
    const file = path.join(ROOT, decodeURIComponent(u.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  };
  if (slow.has(u.pathname)) setTimeout(send, 3000); else send();
});

await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }

const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', process.env.LM_SCRIPT || (HERE + 'v4145-lab-management.browser.mjs'), '--timeout', '60000'],
  { env: Object.assign({}, process.env, { LM_BASE: `http://127.0.0.1:${PORT}`, LM_OUT: OUT, LM_SHOTS: process.env.LM_SHOTS || '' }) });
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
