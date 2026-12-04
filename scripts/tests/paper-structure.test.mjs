/* paper-structure.test.mjs — V4.119: the paper map's top-level keys. V4.120: the one Yjs.
 *
 * Pure Node, no emulator. Loads rm/js/paper-yjs.js verbatim and the Yjs the
 * Cloud Functions install (functions/node_modules/yjs).
 *
 *   node scripts/tests/paper-structure.test.mjs
 *
 * What it pins:
 *   1. WHY the change was needed: the editor's old "create the keys if they
 *      are missing", run on a document that had loaded nothing, replaced an
 *      existing paper about half the time (Yjs keeps the key from the higher
 *      client id and deletes the other with everything in it).
 *   2. ensureStructure() run the same way never does.
 *   3. Two openers of a brand-new paper converge on ONE of each key, and both
 *      keep what they put in it.
 *   4. The struct each key is made of is the same bytes every time, and
 *      applying it twice changes nothing.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Y = require(process.env.YJS_PATH || '../../functions/node_modules/yjs');   // YJS_PATH: try another Yjs build
const ROOT = new URL('../../', import.meta.url).pathname;

const ctx = { window: { addEventListener() {}, removeEventListener() {} }, console, btoa, atob, setTimeout, clearTimeout, setInterval, clearInterval };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(ROOT + 'rm/js/paper-yjs.js', 'utf8'), ctx);
const PY = ctx.window.PaperYjs;

let pass = 0, fail = 0;
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); fail++; }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }

const KEYS = ['meta', 'sections', 'equation_library', 'figure_unplaced', 'table_unplaced', 'value_library'];
const sync = (a, b) => { Y.applyUpdate(b, Y.encodeStateAsUpdate(a)); Y.applyUpdate(a, Y.encodeStateAsUpdate(b)); };

/* The editor's init as it was before V4.119 (rm/js/paper-editor.js:256-288 at 2d238fe1). */
function legacyInit(doc, title) {
  const pm = doc.getMap('paper');
  doc.transact(() => {
    if (!pm.has('meta')) { pm.set('meta', new Y.Map()); pm.get('meta').set('title', new Y.Text(title || '')); }
    ['sections', 'equation_library', 'figure_unplaced', 'table_unplaced', 'value_library']
      .forEach((k) => { if (!pm.has(k)) pm.set(k, new Y.Array()); });
  });
}
/* A real paper: made by one session, with a section and an equation in it. */
function realPaper() {
  const d = new Y.Doc(); legacyInit(d, 'The real paper');
  const pm = d.getMap('paper');
  d.transact(() => {
    const sec = new Y.Map(); pm.get('sections').push([sec]); sec.set('label', 'Introduction');
    const eq = new Y.Map(); pm.get('equation_library').push([eq]); eq.set('id', 'eq-1');
  });
  return d;
}
const intact = (d) => {
  const pm = d.getMap('paper');
  return pm.get('sections').length === 1 && pm.get('sections').get(0).get('label') === 'Introduction'
    && pm.get('equation_library').length === 1 && pm.get('meta').get('title').toString() === 'The real paper';
};

console.log('\n── 1. the old init, run on a document that loaded nothing ──');
{
  let harmed = 0; const N = 300;
  for (let i = 0; i < N; i++) {
    const real = realPaper();
    const opener = new Y.Doc(); legacyInit(opener, '');      // the failed read left it empty
    sync(real, opener);
    if (!intact(real)) harmed++;
  }
  truthy('it replaces part or all of the real paper in a large share of runs (' + harmed + ' of ' + N + ')', harmed > N * 0.25,
    'only ' + harmed + ' — the reasoning behind V4.119 would be wrong');
}

console.log('\n── 2. ensureStructure, run the same way ──');
{
  let harmed = 0; const N = 300;
  for (let i = 0; i < N; i++) {
    const real = realPaper();
    const opener = new Y.Doc(); PY.ensureStructureIn(Y, opener, true);
    opener.getMap('paper').get('sections').push([new Y.Map()]);   // and it even wrote into its own keys
    sync(real, opener);
    if (!intact(real) || !intact(opener)) harmed++;
  }
  eq('the real paper survives every time (' + N + ' runs)', harmed, 0);
}

console.log('\n── 3. two openers of a brand-new paper ──');
{
  const a = new Y.Doc(), b = new Y.Doc();
  eq('everything is missing at first', PY.missingStructure(a), KEYS);
  eq('ensureStructure makes all six', PY.ensureStructureIn(Y, a, true), KEYS);
  PY.ensureStructureIn(Y, b, true);
  const sa = a.getMap('paper').get('sections'), sb = b.getMap('paper').get('sections');
  a.transact(() => { const m = new Y.Map(); sa.push([m]); m.set('label', 'from A'); });
  b.transact(() => { const m = new Y.Map(); sb.push([m]); m.set('label', 'from B'); });
  a.getMap('paper').get('meta').get('title').insert(0, 'Title');
  sync(a, b);
  const labels = (d) => d.getMap('paper').get('sections').toArray().map((m) => m.get('label')).sort();
  eq('both keep what each put in', labels(a), ['from A', 'from B']);
  eq('and agree', labels(b), labels(a));
  truthy('the array each one held is still the live one', a.getMap('paper').get('sections') === sa && b.getMap('paper').get('sections') === sb);
  eq('the title crossed too', b.getMap('paper').get('meta').get('title').toString(), 'Title');
  eq('nothing is missing afterwards', PY.missingStructure(a).concat(PY.missingStructure(b)), []);
  eq('a second ensureStructure makes nothing', PY.ensureStructureIn(Y, a, true), []);
}

console.log('\n── 4. the structs are fixed ──');
{
  const hex = (u) => Buffer.from(u).toString('hex');
  let same = true;
  PY.STRUCTURE.forEach((s) => { if (hex(PY.structureUpdate(Y, s)) !== hex(PY.structureUpdate(Y, s))) same = false; });
  truthy('each key\'s update is the same bytes every time', same);
  eq('the client ids are the ones recorded here (changing one splits old papers from new)',
    PY.STRUCTURE.map((s) => s.key + ':' + s.client), ['meta:1', 'sections:2', 'equation_library:3', 'figure_unplaced:4', 'table_unplaced:5', 'value_library:6']);
  const d = new Y.Doc(); PY.ensureStructureIn(Y, d, true);
  const before = hex(Y.encodeStateAsUpdate(d));
  PY.STRUCTURE.forEach((s) => Y.applyUpdate(d, PY.structureUpdate(Y, s)));
  eq('applying them again changes nothing', hex(Y.encodeStateAsUpdate(d)), before);
  let localOnly = 0; const v = new Y.Doc(); v.on('update', (u, origin) => { if (origin !== 'remote') localOnly++; });
  PY.ensureStructureIn(Y, v, false);
  eq('persist:false marks them as not-to-be-written', localOnly, 0);
  // an old paper that lacks only the newest key gets only that key, and keeps its content
  const old = new Y.Doc(); const pm = old.getMap('paper');
  old.transact(() => { pm.set('meta', new Y.Map()); pm.get('meta').set('title', new Y.Text('Old')); pm.set('sections', new Y.Array()); pm.get('sections').push([new Y.Map()]); });
  eq('an older paper gets only the keys it lacks', PY.ensureStructureIn(Y, old, true), ['equation_library', 'figure_unplaced', 'table_unplaced', 'value_library']);
  truthy('and keeps what it had', pm.get('sections').length === 1 && pm.get('meta').get('title').toString() === 'Old');
}

/* V4.120 — the one Yjs. The browser loads rm/vendor/yjs/yjs.mjs; the Cloud Functions install the npm package.
 * They must be the same Yjs: the fixed structs above are only fixed if every build makes the same bytes. */
console.log('\n── the Yjs the site ships is the Yjs the functions install ──');
{
  const fnPkg = JSON.parse(fs.readFileSync(ROOT + 'functions/package.json', 'utf8'));
  const installed = JSON.parse(fs.readFileSync(ROOT + 'functions/node_modules/yjs/package.json', 'utf8')).version;
  const lib0 = JSON.parse(fs.readFileSync(ROOT + 'functions/node_modules/lib0/package.json', 'utf8')).version;
  const file = fs.readFileSync(ROOT + 'rm/vendor/yjs/yjs.mjs', 'utf8');
  const banner = /^\/\*! Yjs (\S+) with lib0 (\S+) /.exec(file) || [];
  truthy('functions/package.json pins one exact version', /^\d+\.\d+\.\d+$/.test(fnPkg.dependencies.yjs), fnPkg.dependencies.yjs);
  eq('…and it is the one installed', installed, fnPkg.dependencies.yjs);
  eq('rm/vendor/yjs/yjs.mjs says it is that version', [banner[1], banner[2]], [installed, lib0]);
  const quiet = console.error; console.error = () => {};      // Yjs notes that this process now holds two copies of it
  const V = await import(ROOT + 'rm/vendor/yjs/yjs.mjs');
  console.error = quiet;
  const P = require('../../functions/node_modules/yjs');
  eq('it exports what the package exports', Object.keys(V).sort(), Object.keys(P).sort());
  eq('the fixed structs are the same bytes from both', PY.STRUCTURE.map((sp) => Buffer.from(PY.structureUpdate(V, sp)).toString('hex')),
    PY.STRUCTURE.map((sp) => Buffer.from(PY.structureUpdate(P, sp)).toString('hex')));
  // a document written by one is read by the other, both ways
  const a = new V.Doc(); a.getText('t').insert(0, 'browser'); const b = new P.Doc(); P.applyUpdate(b, V.encodeStateAsUpdate(a));
  b.getText('t').insert(7, ' and functions'); V.applyUpdate(a, P.encodeStateAsUpdate(b));
  eq('a document written by one is read by the other', [a.getText('t').toString(), b.getText('t').toString()], ['browser and functions', 'browser and functions']);
  const users = ['rm/js/paper-yjs.js', 'rm/js/protocol-yjs.js', 'rm/js/lab-notebook.js'];
  const src = users.map((f) => fs.readFileSync(ROOT + f, 'utf8'));
  eq('the three that load Yjs load that one address', src.map((t) => t.includes("'/rm/vendor/yjs/yjs.mjs'")), [true, true, true]);
  eq('…and none loads it from a CDN', src.map((t) => /import\(\s*['"]https?:[^'"]*yjs/.test(t) || /['"]https?:\/\/[^'"]*\/yjs@/.test(t)), [false, false, false]);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
