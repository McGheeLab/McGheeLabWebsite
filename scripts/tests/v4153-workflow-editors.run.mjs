/* v4153-workflow-editors.run.mjs — V4.153: the workflow editors in a real browser.
 * ============================================================================
 * Serves the working tree on 127.0.0.1 and opens two self-test pages headless, each of which drives the real
 * script against a stub firebridge / Firestore that records writes:
 *   - scripts/tests/v3811-admin-workflows-selftest.html — the Default Workflows editor (admin-workflows.js):
 *     V3.811's checks, plus V4.153's tab rows: a doc with `tabs` loads clean and saves its rows exactly (params rows
 *     untouched), `home` and `gate` survive a save, two rows given one group become one tab and write `tabs` with
 *     `pageIds` unique, clearing every group drops `tabs`, a page in two rows stays until its last row goes, the
 *     built-ins the doc lacks are listed and written only once edited, a built-in can be hidden but not deleted;
 *   - scripts/tests/v4153-workflow-chooser-selftest.html — Home's cards and builder (workflow-chooser.js): cards link
 *     to workflow.html?wf= (or the workflow's home), retired and hidden ones have none, counts read the flat
 *     canonical pageIds, the builder writes `tabs` rows only when a page has a group.
 *   - scripts/tests/v3809-nav-selftest.html — the bar (nav.js): pins, recents, the palette, and (V4.151) workflows
 *     as pages: the bar never changes into a workflow's chips; Workflows ▾ links to the workflow page and stars.
 * No Firebase, no network.
 *
 * Run:  node scripts/tests/v4153-workflow-editors.run.mjs
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 * ============================================================================ */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PORT = Number(process.env.ST_PORT || 8793);
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
// ST_PAGES=/scripts/tests/a.html,/scripts/tests/b.html runs other self-test pages the same way.
const PAGES = process.env.ST_PAGES ? process.env.ST_PAGES.split(',') : [
  '/scripts/tests/v3811-admin-workflows-selftest.html',
  '/scripts/tests/v4153-workflow-chooser-selftest.html',
  '/scripts/tests/v3809-nav-selftest.html',
];
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const file = path.join(ROOT, decodeURIComponent(u.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); server.close(); process.exit(2); }

let failed = 0;
for (const p of PAGES) {
  const OUT = path.join(os.tmpdir(), 'v4153-st-' + process.pid + '-' + path.basename(p) + '.json');
  const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}${p}`, '--script', HERE + 'v4153-selftest-page.browser.mjs', '--timeout', '60000'],
    { env: Object.assign({}, process.env, { ST_OUT: OUT }) });
  let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
  await new Promise((r) => run.on('close', r));
  let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); fs.unlinkSync(OUT); } catch (e) { /* none */ }
  console.log('\n=== ' + p);
  if (!R) { failed++; console.log(log); console.log('The browser script wrote no result.'); continue; }
  console.log(R.text);
  if (R.errors.length) console.log('page errors:\n  ' + R.errors.join('\n  '));
  if (!/ PASS \(/.test(R.title) || R.errors.length) failed++;
}
server.close();
console.log('\n' + (failed ? failed + ' page(s) FAILED' : 'all pages passed'));
process.exit(failed ? 1 : 0);
