/* outcomes.run.mjs — V4.152: the Outcomes page in a real browser, with a stand-in firebridge.
 * Serves the working tree on 127.0.0.1; /rm/pages/outcomes.html is the real page down to its Firebase SDK, then a
 * stand-in firebridge whose db() answers userData/{who}/dayPlans (a date-range query over a fixed week of items) and
 * users/{who}; then the real outcomes.js. No Firebase, no network.
 *
 * Pins: your week groups into Results / Barriers / No result / No outcome yet with the right counts; a waiting item of
 * your own links to My Week's day; links and the barrier reason show; Week view draws seven days; the week buttons move
 * the URL's week and re-query; ?who= names the person and has no "Record" link; a denied read says so; no page error.
 *
 * Run:  node scripts/tests/outcomes.run.mjs        (BROWSER_MJS=… names the browser-automation driver) */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.OC_PORT || 8793);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const OUT = path.join(os.tmpdir(), 'outcomes-' + process.pid + '.json');

const STUB_BRIDGE = `
<script>
  window.__queries = [];
  window.__errs = [];
  addEventListener('error', function (e) { window.__errs.push(e.message); });
  var ME = 'me1';
  function wk(off) {   // the Monday of this week + off days, local
    var d = new Date(); var dow = d.getDay();
    d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow) + off);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  var PLANS = [
    { id: 'a', date: wk(0), type: 'work', title: 'Image plate', status: 'done', outcome: { kind: 'result', summary: 'GFP up', links: [{ kind: 'figure_board_item', url: '/rm/pages/figure-board.html?paper=p&item=i', title: 'Fig 2 panel' }], notebook_entry_ids: ['nb-1'] } },
    { id: 'b', date: wk(1), type: 'equipment', title: 'Run ELISA', status: 'skipped', outcome: { kind: 'barrier', summary: 'Reader down' } },
    { id: 'c', date: wk(2), type: 'task', title: 'Seed <cells>', status: 'done', outcome: { kind: 'no_result' } },
    { id: 'd', date: wk(3), type: 'meeting', title: 'Planned only', status: 'planned' },
    { id: 'g', date: wk(3), type: 'work', title: 'Cancelled', status: 'cancelled' },
    { id: '_prefs', auto_distribute: true },
    { id: 'n', date: wk(9), type: 'work', title: 'Next week item', status: 'planned' },
  ];
  function snapOf(rows) { return { docs: rows.map(function (r) { return { id: r.id, data: function () { var o = Object.assign({}, r); delete o.id; return o; } }; }) }; }
  function query(who, conds) {
    return { where: function (f, op, v) { return query(who, conds.concat([[f, op, v]])); },
      get: function () {
        window.__queries.push({ who: who, conds: conds });
        if (who === 'denied') { var e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return Promise.reject(e); }
        var rows = PLANS.filter(function (p) {
          if (p.id === '_prefs') return true;
          return conds.every(function (c) { return c[1] === '>=' ? p[c[0]] >= c[2] : p[c[0]] <= c[2]; });
        });
        return Promise.resolve(snapOf(rows));
      } };
  }
  window.firebridge = {
    requireSignIn: function () { return Promise.resolve({ allowed: true }); },
    whenAuthResolved: function () { return Promise.resolve(); },
    getUser: function () { return { uid: ME, displayName: 'Me Myself' }; },
    getProfile: function () { return { name: 'Me Myself' }; },
    isLabMember: function () { return true; },
    isAdmin: function () { return true; },
    db: function () { return {
      collection: function (c) { return { doc: function (id) {
        if (c === 'users') return { get: function () { return Promise.resolve({ exists: true, data: function () { return { name: id === 'stu1' ? 'Sam Student' : id }; } }); } };
        return { collection: function () { return query(id, []); } };
      } }; },
    }; },
  };
</script>`;

function page() {
  const real = fs.readFileSync(path.join(ROOT, 'rm/pages/outcomes.html'), 'utf8');
  const cut = real.indexOf('<!-- Firebase SDK -->');
  return real.slice(0, cut) + STUB_BRIDGE + '\n<script src="/rm/js/outcomes.js"></script>\n</body>\n</html>\n';
}
const STUBS = { '/rm/pages/outcomes.html': page, '/__blank': () => '<!DOCTYPE html><html><body>blank</body></html>' };
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (STUBS[u.pathname]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(STUBS[u.pathname]()); return; }
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS); server.close(); process.exit(2); }
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'outcomes.browser.mjs', '--timeout', '45000'],
  { env: Object.assign({}, process.env, { OC_BASE: `http://127.0.0.1:${PORT}`, OC_OUT: OUT, OC_SHOTS: process.env.OC_SHOTS || '' }) });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
server.close();
let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); fs.unlinkSync(OUT); } catch (e) { /* none */ }
if (!R) { console.log(log); console.log('\nThe browser script wrote no result.'); process.exit(1); }
let pass = 0, fail = 0;
for (const c of R.checks) {
  if (c.ok) { pass++; console.log('  ok    ' + c.name); } else { fail++; console.log('  FAIL  ' + c.name + (c.detail !== undefined ? '   → ' + JSON.stringify(c.detail) : '')); }
}
if (R.fatal) { fail++; console.log('  FAIL  the script stopped: ' + R.fatal); }
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
