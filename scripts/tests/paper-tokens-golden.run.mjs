/* paper-tokens-golden.run.mjs — V4.125: record or check the paragraph renderers' golden corpus.
 *
 *   node scripts/tests/paper-tokens-golden.run.mjs            check against scripts/tests/fixtures/paper-tokens-golden.json
 *   node scripts/tests/paper-tokens-golden.run.mjs --record   write that file from the code as it is (run once, before
 *                                                             the scanner moved; never to make a failing check pass)
 *
 * Needs BROWSER_MJS (the browser-automation driver) or the skill at its usual place. Serves the repo on port 8783.
 * No Firebase.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = 8783;
const BROWSER = process.env.BROWSER_MJS || [
  os.homedir() + '/.claude/skills/browser-automation/browser.mjs',
  os.homedir() + '/.claude-mcgheelab-gmail/skills/browser-automation/browser.mjs',
].find((p) => fs.existsSync(p));
if (!BROWSER) { console.error('browser-automation driver not found (set BROWSER_MJS)'); process.exit(2); }
const RECORD = process.argv.includes('--record');
const FIXTURE = ROOT + 'scripts/tests/fixtures/paper-tokens-golden.json';

const srv = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
let code = 0;
try {
  const url = 'http://localhost:' + PORT + '/scripts/tests/paper-tokens-golden.html?mode=' + (RECORD ? 'record' : 'check');
  const evalJs = RECORD ? "document.getElementById('golden').value"
    : "(()=>{const e=document.getElementById('r');return e.dataset.pass+' passed, '+e.dataset.fail+' failed'+(e.dataset.detail?' | '+e.dataset.detail:'');})()";
  const out = execFileSync('node', [BROWSER, url, '--wait', "#r[data-done='1']", '--timeout', '60000', '--eval', evalJs],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const line = out.split('\n').find((l) => /^eval\b/.test(l)) || '';
  let val = line.replace(/^eval\s*/, '');
  try { val = JSON.parse(val); } catch (e) { /* plain */ }
  if (RECORD) {
    const g = JSON.parse(val);
    fs.mkdirSync(ROOT + 'scripts/tests/fixtures', { recursive: true });
    fs.writeFileSync(FIXTURE, JSON.stringify(g, null, 0) + '\n');
    console.log('recorded ' + g.rows.length + ' cases to scripts/tests/fixtures/paper-tokens-golden.json');
  } else {
    console.log('paper-tokens-golden: ' + val);
    if (!/ 0 failed/.test(String(val))) code = 1;
  }
  const errs = out.split('\n').filter((l) => /console errors\/warnings \([1-9]/.test(l));
  if (errs.length) console.log(errs.join('\n'));
} catch (e) {
  console.error(String(e.stdout || e.message).slice(0, 2000)); code = 1;
} finally {
  srv.kill();
}
process.exit(code);
