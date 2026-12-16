/* v4171-notebook-help.run.mjs — V4.171: the Lab Notebook's "?" against the real notebook, in a browser.
 * ============================================================================
 * The help (rm/js/notebook-help.js) is words about controls: "click ＋ at the bottom", "click Portfolio". Each step
 * can ring the control it names ("Show me"). When the notebook moves or renames a control, the words go stale and
 * the ring finds nothing. This test is what notices.
 *
 * It starts the recording stage (scripts/training_video/stage.mjs: the real RM pages and the real web Scientia,
 * with Firebase replaced by an in-memory stand-in and a made-up lab member), then does what the help tells a
 * beginner to do: opens the simple notebook from a topic, adds two pictures from the computer, adds a text box, goes
 * to last week and back, opens Scientia, makes a note under an assigned project and shares it, finds Image panel in
 * the long list; at each point it asks the help whether the step's own control is on the screen. It also checks that
 * the ring is round the control and the panel off it (1280, 700 and 390 px wide), the keyboard's focus, the video
 * over a walkthrough, and a touch phone, where the app shows its phone layout and the help has to say so.
 *
 * The browser may ask only the stage for anything: every other request is refused, and the run fails if a page asked
 * for the lab's own services.
 *
 * Run:  node scripts/tests/v4171-notebook-help.run.mjs            (ST_SHOTS=<dir> also writes screenshots)
 *       BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 * Needs the sample pictures: python3 scripts/training_video/make_assets.py
 * ============================================================================ */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startStage, ROOT } from '../training_video/stage.mjs';

const HERE = new URL('./', import.meta.url).pathname;
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');
const ASSETS = path.join(ROOT, 'scripts', 'training_video', 'assets');

if (!fs.existsSync(BROWSER_MJS)) { console.log('NO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); process.exit(2); }
if (!fs.existsSync(path.join(ASSETS, 'scratch_0h.jpg'))) { console.log('No sample pictures in ' + ASSETS + ' — run: python3 scripts/training_video/make_assets.py. Nothing was checked.'); process.exit(2); }

const stage = await startStage({ port: Number(process.env.ST_PORT || 0), quiet: true });
const OUT = path.join(os.tmpdir(), 'v4171-help-' + process.pid + '.json');
if (process.env.ST_SHOTS) fs.mkdirSync(process.env.ST_SHOTS, { recursive: true });
// the browser opens on a picture of the stage, so the scenario can refuse outside requests before any page loads
const run = spawn('node', [BROWSER_MJS, stage.base + '/__assets/scratch_0h.jpg', '--script', HERE + 'v4171-notebook-help.browser.mjs', '--timeout', '90000'],
  { env: Object.assign({}, process.env, { ST_OUT: OUT, ST_BASE: stage.base, ST_ASSETS: ASSETS }) });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
await stage.close();

let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); fs.unlinkSync(OUT); } catch (e) { /* none */ }
if (!R) { console.log(log); console.log('\nThe browser script wrote no result. FAILED'); process.exit(1); }
for (const c of R.checks) console.log((c.pass ? '  ok    ' : '  FAIL  ') + c.name + (c.pass || !c.detail ? '' : '\n          ' + c.detail));
if (R.errors.length) console.log('\npage errors:\n  ' + R.errors.join('\n  '));
const refused = Object.keys(R.refused || {});
if (refused.length) console.log('\nrefused, outside the stage: ' + refused.map(h => h + ' ×' + R.refused[h]).join(', '));
const bad = R.failed + R.errors.length;
console.log('\n' + R.checks.length + ' checks, ' + (bad ? R.failed + ' FAILED' + (R.errors.length ? ', ' + R.errors.length + ' page error(s)' : '') : 'all passed'));
process.exit(bad ? 1 : 0);
