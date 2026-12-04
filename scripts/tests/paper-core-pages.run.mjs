/* paper-core-pages.run.mjs — V4.125: the browser pages that guard each slice of the paper core (phase 5).
 *
 *   node scripts/tests/paper-core-pages.run.mjs            every page below
 *   node scripts/tests/paper-core-pages.run.mjs v3649-selftest paper-tokens-golden    only these
 *
 * Each page reports into #r (data-pass, data-fail, data-detail, data-done), as run-all.sh's browser layer reads
 * them; paper-tokens-golden compares the four paragraph renderers with the corpus recorded before the scanner
 * moved (scripts/tests/fixtures/paper-tokens-golden.json). Serves the repo on port 8784 for the run and stops it.
 * Needs BROWSER_MJS (the browser-automation driver) or the skill at its usual place. No Firebase.
 *
 *   node scripts/tests/paper-core-pages.run.mjs --styles <out.json>
 *       V4.132: record the computed style of everything paper-core-styles.html draws (paper-core-styles.capture.mjs);
 *       compare two records with `node scripts/tests/paper-core-styles.capture.mjs --compare a.json b.json`.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const ROOT = new URL('../../', import.meta.url).pathname;
const PORT = 8784;
const BROWSER = process.env.BROWSER_MJS || [
  os.homedir() + '/.claude/skills/browser-automation/browser.mjs',
  os.homedir() + '/.claude-mcgheelab-gmail/skills/browser-automation/browser.mjs',
].find((p) => fs.existsSync(p));
if (!BROWSER) { console.error('browser-automation driver not found (set BROWSER_MJS)'); process.exit(2); }

const ALL = ['paper-tokens-golden', 'v3647-caret', 'v3649-selftest', 'v3650-selftest', 'v4127-events-selftest', 'v4128-bind-selftest', 'v4129-mount-selftest', 'v4130-comments-selftest', 'v4131-pickers-selftest'];
const want = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const PAGES = want.length ? ALL.filter((p) => want.includes(p)) : ALL;

const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1200));
const si = process.argv.indexOf('--styles');
if (si > 0) {
  const outFile = process.argv[si + 1];
  let code = 0;
  try {
    const out = execFileSync('node', [BROWSER, 'http://127.0.0.1:' + PORT + '/scripts/tests/paper-core-styles.html',
      '--script', ROOT + 'scripts/tests/paper-core-styles.capture.mjs', '--timeout', '60000'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: Object.assign({}, process.env, { STYLES_OUT: outFile }) });
    console.log(out.split('\n').slice(-25).join('\n'));
  } catch (e) { code = 1; console.log('did not finish: ' + String(e.stdout || e.message).slice(-800)); }
  srv.kill();
  process.exit(code);
}
let failed = 0;
const READ = "(()=>{const e=document.getElementById('r');return e.dataset.pass+' passed, '+e.dataset.fail+' failed'+(e.dataset.detail?' | '+e.dataset.detail:'');})()";
try {
  for (const page of PAGES) {
    const url = 'http://127.0.0.1:' + PORT + '/scripts/tests/' + page + '.html' + (page === 'paper-tokens-golden' ? '?mode=check' : '');
    let line = '', errs = [];
    try {
      const out = execFileSync('node', [BROWSER, url, '--wait', "#r[data-done='1']", '--timeout', '60000', '--eval', READ],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      line = (out.split('\n').find((l) => /^eval\b/.test(l)) || '').replace(/^eval\s*/, '');
      try { line = JSON.parse(line); } catch (e) { /* plain */ }
      errs = out.split('\n').filter((l) => /console errors\/warnings \([1-9]/.test(l));
    } catch (e) {
      line = 'did not finish: ' + String(e.stdout || e.message).split('\n').slice(-6).join(' ').slice(0, 600);
    }
    const ok = / 0 failed/.test(String(line)) && !errs.length;
    if (!ok) failed++;
    console.log((ok ? '  ok    ' : '  FAIL  ') + page.padEnd(22) + ' ' + line + (errs.length ? '  ' + errs.join(' ') : ''));
  }
} finally {
  srv.kill();
}
console.log('\n' + (PAGES.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
