/* v4133-manuscript.run.mjs — V4.133: a paper being written, open in the lab notebook, in a real browser against the
 * local Firestore and Auth emulators.
 * ============================================================================
 * The web Scientia (rm/scientia/scientia.html: Gabe's app, cloud-sync.js, lab-mode.js) is served from the working
 * tree with two changes made in flight, nothing else:
 *   - a prelude after <head>: the lab's cloud hub answered in the page (a record with one note, one RM paper project
 *     whose manuscript is p1, and the lab's library paper), and every other Cloud Function address answered here
 *     too, so nothing reaches the real project;
 *   - one line in cloud-sync.js, run after the Firebase SDK has loaded and before it is started: point the SDK at the
 *     emulators (project demo-mcgheelab-paper) and sign in the account named in ?__as=.
 * The paper itself is real: p1 in the emulator, with two sections, a citation, a version, a lead author and a mentor.
 *
 * What it pins (the plan's verification for phase 6):
 *   A. the project's pane in the Portfolio offers Write and lists the manuscript's sections from its latest version;
 *   B. Write opens the first section as a page (the address names it), drawn by the paper core: the paper's title, the
 *      rail of sections, the toolbar, the paragraphs; the citation is a chip with the lab library's label;
 *   C. typing in a paragraph reaches the paper; the notebook redrawing itself twenty times (a sync, an edit
 *      elsewhere) leaves the paragraph, its element, its focus and its caret alone;
 *   D. the next section; one session for the paper however many pages were drawn;
 *   E. Cmd+K in a paragraph cites a paper of the lab library: its key read once, the chip in the paragraph, the token
 *      in the paper;
 *   F. beside a note: the window in two, the note live; Close puts it back;
 *   G. (V4.138) a manuscript card in a note: its sections; a section opens to its paragraphs; Pop out puts one beside
 *      the card as its paragraph card; + Note… on that card connects a note (its card, wired); Open; Links names it;
 *   H. leaving: the page lets go, and a minute later (here, two seconds) the paper's connection closes and its
 *      presence goes;
 *   I. a mentor: the page reads, says why it is read only, and no paragraph can be written in;
 *   J. no browser dialog, no uncaught error, nothing sent to a real Cloud Function.
 *
 *   K–P (V4.134). Break out puts a paragraph on the note as a card; writing in the card reaches the paper and the page
 *      beside it; twenty redraws of the note keep the caret; leaving writes the plain copy back; a wire to it is listed
 *      in Links; the paragraph removed greys the card, and Put it back restores it; the card keeps its own view; a note
 *      with a card opens on the card's copy without connecting.
 *   Q (V4.135). Who last changed a paragraph, on hover, from the job's record; the column setting followed at once;
 *      "/" at the start of a word opens the paper's inserts ("and/or" does not), Escape leaves it, a pick replaces it.
 *   R (V4.144). + Insert → Manuscript… lists every manuscript you write or mentor (papers/{id}.authorUids, mentorUids),
 *      a manuscript whose RM row has no member_uids (no Portfolio row) included.
 *
 * Run (needs network for the Firebase SDK and KaTeX from their CDNs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore,auth --project demo-mcgheelab-paper "node v4133-manuscript.run.mjs"
 *   BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the browser driver is.
 * ============================================================================ */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { doc, setDoc, getDoc, getDocs, collection, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const Y = require(process.env.YJS_PATH || '../../functions/node_modules/yjs');
const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PID = 'demo-mcgheelab-paper';
const PORT = 8786;
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');

let pass = 0, fail = 0; const failures = [];
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); failures.push(name); fail++; }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function section(t) { console.log('\n── ' + t + ' ──'); }

/* ── the frame's prelude: the hub answered in the page, every other Cloud Function refused here ── */
const STATE = { app: 'Scientia In Situ', sid: 'sidM', syncSeq: 5, savedAt: '2026-12-04T09:00:00',
  stores: {
    settings: [{ id: 'main', dataEpoch: 1, seeded: true }],
    documents: [{ id: 'd1', type: 'note', title: 'Gel notes', blockIds: [], created: '2026-12-01T10:00:00', modified: '2026-12-01T10:00:00' },
      { id: 'd2', type: 'note', title: 'Manuscript planning', blockIds: [], created: '2026-12-01T10:00:00', modified: '2026-12-01T10:00:00' },
      { id: 'd3', type: 'note', title: 'Rheology run 3', blockIds: [], created: '2026-12-01T10:00:00', modified: '2026-12-01T10:00:00' }],
    projects: [{ id: 'rm-p-p1', name: 'Gel stiffness paper', rm: true, rmSource: 'project', rmId: 'p1', rmKind: 'paper', rmStatus: 'drafting', rmRole: 'lead',
      rmLine: 'For Soft Matter', rmParents: [], rmUrl: '/rm/pages/paper-builder.html?paper=p1', rmDraftId: 'p1', rmAssigned: true, created: '2026-12-01T10:00:00', modified: '2026-12-01T10:00:00' }],
    library: [{ id: 'item-lee', rm: true, rmId: 'item-lee', kind: 'paper', title: 'Traction forces in confined cells', authors: [{ family: 'Lee', given: 'B' }], container: 'Biophysical Journal', year: 2023,
      doi: '10.1000/lee2023', url: '', csl: { title: 'Traction forces in confined cells' }, added: '2026-10-05' }],
  }, counts: { settings: 1, documents: 3, projects: 1, library: 1 } };
const PRELUDE = '<script>(' + (function (STATE, PID) {
  window.__popups = []; window.__rej = []; window.__fn = [];
  ['prompt', 'alert', 'confirm'].forEach(function (k) { window[k] = function () { window.__popups.push(k); return false; }; });
  window.addEventListener('unhandledrejection', function (e) { window.__rej.push(String((e.reason && e.reason.stack) || e.reason)); });
  window.addEventListener('error', function (e) { var m = String(e.message || e); if (/ResizeObserver loop/.test(m)) return; window.__rej.push('error: ' + m); });
  window.open = function (href) { (window.__opened = window.__opened || []).push(String(href)); return null; };
  var SEQ = STATE.syncSeq;
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var u = typeof input === 'string' ? input : input.url;
    if (u.indexOf('cloudfunctions.net/') < 0) return realFetch(input, init);
    var ok = function (o) { return Promise.resolve(new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } })); };
    if (u.indexOf('/scientiaHub/') < 0) { window.__fn.push(u.split('cloudfunctions.net/')[1]); return Promise.resolve(new Response('{"ok":false,"error":"not in this test"}', { status: 503, headers: { 'Content-Type': 'application/json' } })); }
    var full = u.split('/scientiaHub/')[1], p = full.split('?')[0];
    if (p === 'api/sync/hello') return ok({ ok: true, auth: true, local: false, device: 'Lab', deviceId: 'u', notebook: true, sid: STATE.sid, seq: SEQ, records: 4, savedAt: STATE.savedAt, conflicts: 0 });
    if (p === 'api/sync/state' || p === 'api/snapshot') return ok(STATE);
    if (p === 'api/sync/pull') return ok({ ok: true, sid: STATE.sid, seq: SEQ, more: false, conflicts: 0, ops: [] });
    if (p === 'api/sync/push') return ok({ ok: true, sid: STATE.sid, seq: SEQ, echo: [], conflicts: 0 });
    if (p === 'api/sync/conflicts') return ok({ ok: true, conflicts: [] });
    if (p === 'api/media/list') return ok({ ok: true, files: {} });
    if (p === 'api/ping') return ok({ ok: true, images: 'images', data: false, notebook: 'cloud' });
    if (p === 'api/notebook') return ok({ ok: true, path: 'cloud', record: { savedAt: STATE.savedAt, records: 4, syncSeq: SEQ } });
    if (p === 'api/rm/sync') return ok({ ok: true, projects: { ok: true, projects: 1, themes: 0, written: 0 } });
    if (p === 'api/rm/members') return ok({ ok: true, members: [] });
    return ok({ ok: true, items: [], total: 0 });
  };
  /* cloud-sync.js calls this once the Firebase SDK has loaded, before it starts it (the test server adds the call) */
  window.__emuShim = function () {
    var P = new URLSearchParams(location.search), as = P.get('__as') || sessionStorage.getItem('__as');
    if (as) sessionStorage.setItem('__as', as);
    var init = firebase.initializeApp;
    firebase.initializeApp = function (cfg, name) { return init.call(firebase, Object.assign({}, cfg, { projectId: PID }), name); };
    var fs0 = firebase.firestore, au0 = firebase.auth, fDone = false, aDone = false;
    firebase.firestore = new Proxy(fs0, { apply: function (t, th, args) { var i = Reflect.apply(t, firebase, args); if (!fDone) { fDone = true; i.useEmulator('127.0.0.1', 8199); } return i; } });
    firebase.auth = new Proxy(au0, { apply: function (t, th, args) {
      var i = Reflect.apply(t, firebase, args);
      if (!aDone) {
        aDone = true; i.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
        var signed = as ? i.signInWithEmailAndPassword(as, 'password123').catch(function (e) { console.error('[shim] sign-in failed: ' + e.message); }) : Promise.resolve();
        var on = i.onAuthStateChanged.bind(i);
        i.onAuthStateChanged = function (cb, eb) { var off = null, dead = false; signed.then(function () { if (!dead) off = on(cb, eb); }); return function () { dead = true; if (off) off(); }; };
      }
      return i; } });
    if (firebase.firestore === fs0 || firebase.auth === au0) throw new Error('[shim] could not wrap the Firebase SDK; refusing to run against anything but the emulators');
  };
}).toString() + ')(' + JSON.stringify(STATE) + ', ' + JSON.stringify(PID) + ');<\/script>';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf' };
let readPaper = null;
function serve(port) {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/__read') {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      Promise.resolve(readPaper(id)).then((v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); }, (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (u === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>blank</title>'); return; }
    if (/\/sw\.js$/.test(u)) { res.writeHead(404); res.end(); return; }
    const file = path.join(ROOT, u);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    let body = fs.readFileSync(file);
    if (u === '/rm/scientia/scientia.html') {
      const s = body.toString('utf8'), m = /<head[^>]*>/.exec(s);
      if (!m) { res.writeHead(500); res.end('no <head> to hook'); return; }
      body = Buffer.from(s.slice(0, m.index + m[0].length) + PRELUDE + s.slice(m.index + m[0].length));
    }
    if (u === '/rm/scientia/cloud-sync.js') {
      const s = body.toString('utf8'), hook = 'try { if (!firebase.apps.length) firebase.initializeApp(CFG); }';
      if (s.indexOf(hook) < 0) { res.writeHead(500); res.end('cloud-sync.js changed: the emulator hook has no place'); return; }
      body = Buffer.from(s.replace(hook, 'try { window.__emuShim(); if (!firebase.apps.length) firebase.initializeApp(CFG); }'));
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

/* ── the emulator: rules, three accounts, the paper ── */
const RULES = fs.readFileSync(ROOT + 'firestore.rules', 'utf8');
const env = await initializeTestEnvironment({ projectId: PID, firestore: { rules: RULES, host: '127.0.0.1', port: 8199 } });
async function account(email, name) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', returnSecureToken: true }) });
  const j = await r.json(); if (!j.localId) throw new Error('auth emulator: ' + JSON.stringify(j));
  return { uid: j.localId, email, name };
}
const lead = await account('lead@ms.lab', 'Lead Student');
const coau = await account('coau@ms.lab', 'Co Author');
const mentor = await account('mentor@ms.lab', 'Mentor Person');
async function raw(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }
const vctx = { window: {}, console, document: {} };
vctx.window.PaperSchemas = { shortId: (p) => p + Math.random().toString(36).slice(2, 10), newValueEntry: (v) => Object.assign({}, v || {}) };
vm.createContext(vctx);
vm.runInContext(fs.readFileSync(ROOT + 'rm/js/paper-tree-build.js', 'utf8'), vctx);
const INTRO = 'Granular gels stiffen as they pack [@smith2024].';
function paperState() {
  const d = new Y.Doc();
  d.transact(() => { vctx.window.PaperTreeBuild.buildInto(d.getMap('paper'), { tree: { meta: { title: 'Gel stiffness over time' }, sections: [
    { id: 'sec-intro', kind: 'introduction', label: 'Introduction', children: [{ id: 'blk-i1', kind: 'paragraph', body: INTRO }] },
    { id: 'sec-res', kind: 'results', label: 'Results', children: [{ id: 'blk-r1', kind: 'paragraph', body: 'Gels reached 30 kPa after 10 min.' }, { id: 'blk-r2', kind: 'paragraph', body: 'Cells spread within 4 h.' }] },
  ] } }, Y); });
  return Buffer.from(Y.encodeStateAsUpdate(d)).toString('base64');
}
const pad = (n) => String(n).padStart(16, '0');
await raw(async (d) => {
  for (const a of [lead, coau, mentor]) await setDoc(doc(d, 'users/' + a.uid), { role: 'editor', name: a.name, email: a.email });
  await setDoc(doc(d, 'projects/p1'), { id: 'p1', type: 'paper', title: 'Gel stiffness paper', status: 'drafting', lead_author: lead.name, lead_author_uid: lead.uid, lead_author_email: lead.email,
    coauthor_uids: [coau.uid], coauthor_emails: [coau.email], template_id: 'mebp-journal', paper_type: 'journal', target_journal: 'Soft Matter', updatedAt: Timestamp.now() });
  await setDoc(doc(d, 'papers/p1'), { authorUids: [lead.uid, coau.uid], mentorUids: [mentor.uid], title: 'Gel stiffness paper', status: 'drafting', is_library_entry: false, checkedOutByUid: null });
  /* V4.144 — a manuscript made with "+ New manuscript" before V4.144: its RM row has no member_uids, so the hub never
     mirrors it (STATE has no row for it); paper-author-sync has made its papers/{id} */
  await setDoc(doc(d, 'projects/p2'), { id: 'p2', type: 'paper', title: 'A new manuscript', status: 'drafting', lead_author: lead.name, lead_author_uid: lead.uid, lead_author_email: lead.email,
    coauthor_uids: [], coauthor_emails: [], template_id: 'blank', paper_type: 'journal', target_journal: 'TBD', updatedAt: Timestamp.now() });
  await setDoc(doc(d, 'papers/p2'), { authorUids: [lead.uid], mentorUids: [mentor.uid], title: 'A new manuscript', status: 'drafting', is_library_entry: false, checkedOutByUid: null });
  /* V4.135 — the job's record of who last changed each paragraph */
  await setDoc(doc(d, 'papers/p1/yjs_control/lastBy'), { blocks: { 'blk-r2': { by: [coau.uid], at: Timestamp.fromMillis(Date.now() - 2 * 3600000), n: 1 } }, n: 1 });
  await setDoc(doc(d, 'papers/p1/yjs_snapshot/state'), { stateBase64: paperState(), seq: pad(Date.now() - 3600000) + '-cc-compac', savedAt: Timestamp.fromMillis(Date.now() - 3600000), savedBy: 'job' });
  await setDoc(doc(d, 'papers/p1/versions/000001'), { n: 1, kind: 'auto', atMs: Date.now() - 3600000, title: 'Gel stiffness over time', words: 15, label: '', note: '',
    sections: [{ id: 'sec-intro', label: 'Introduction', kind: 'introduction', status: 'draft', words: 7, hash: 'a', blocks: [] }, { id: 'sec-res', label: 'Results', kind: 'results', status: 'complete', words: 11, hash: 'b', blocks: [] }], libs: {}, v: 1 });
  const lib = (key, family, year, title) => ({ type: 'paper', title, meta: { library: { is_library_entry: true, citation_key: key, authors: [{ family, given: 'A' }], year, journal: 'Soft Matter', title } } });
  await setDoc(doc(d, 'items/item-smith'), lib('smith2024', 'Smith', 2024, 'Granular hydrogels for printed tissue'));
  await setDoc(doc(d, 'items/item-lee'), lib('lee2023', 'Lee', 2023, 'Traction forces in confined cells'));
});
/* What the paper holds now, as any complete loader would see it; and who is in it. */
readPaper = async (id) => {
  const out = { log: 0, text: '', presence: [] };
  await raw(async (d) => {
    const y = new Y.Doc();
    const s = await getDoc(doc(d, `papers/${id}/yjs_snapshot/state`));
    if (s.exists() && s.data().stateBase64) Y.applyUpdate(y, Buffer.from(s.data().stateBase64, 'base64'));
    const ups = await getDocs(collection(d, `papers/${id}/yjs_updates`)); out.log = ups.size;
    ups.docs.forEach((u) => { try { Y.applyUpdate(y, Buffer.from(u.data().bytes, 'base64')); } catch (e) {} });
    const secs = y.getMap('paper').get('sections');
    if (secs) secs.toArray().forEach((sec) => { const ch = sec.get('children'); if (ch) ch.toArray().forEach((b) => { out.text += String(b.get('body') || '') + '\n'; }); });
    out.presence = (await getDocs(collection(d, `papers/${id}/presence`))).docs.map((p) => p.id);
  });
  return out;
};

const srv = await serve(PORT);
if (!fs.existsSync(BROWSER_MJS)) { console.log('\nNO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); process.exit(2); }
const OUT = path.join(os.tmpdir(), 'v4133-manuscript-' + process.pid + '.json');
console.log('\ndriving the browser (about a minute)…');
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4133-manuscript.browser.mjs', '--timeout', '60000'],
  { env: Object.assign({}, process.env, { V4133_OUT: OUT, V4133_BASE: `http://localhost:${PORT}`, V4133_LEAD: lead.uid, V4133_MENTOR: mentor.uid, V4133_SHOTS: process.env.V4133_SHOTS || '' }), stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
if (!R) { console.log(log.split('\n').slice(0, 60).join('\n')); bad('the browser run produced a result', 'no result file'); }

if (R) {
  if (R.error) { bad('the browser script ran to the end', R.error); console.log('  page then: ' + JSON.stringify(R.errJ || {}).slice(0, 1500)); }
  truthy('the notebook started and signed in to the emulator', R.boot);
  section('A. the Portfolio');
  truthy('the project offers Write', R.a && R.a.write, JSON.stringify(R.a));
  eq('its pane lists the manuscript\'s sections, from the latest version', R.a && R.a.secs, ['Introduction', 'Results']);
  truthy('…a finished one marked', R.a && R.a.done === 1, JSON.stringify(R.a));

  section('B. Write opens the first section as a page');
  eq('the address names the first section', R.b && R.b.hash, '#/manuscript/p1/sec-intro');
  eq('the paper\'s title', R.b && R.b.title, 'Gel stiffness over time');
  eq('the rail lists both sections', R.b && R.b.rail, ['Introduction', 'Results']);
  truthy('the toolbar is drawn (Cite among its buttons)', R.b && R.b.toolbar >= 5 && R.b.cite, JSON.stringify(R.b && { n: R.b.toolbar, cite: R.b.cite }));
  truthy('the section\'s paragraph is drawn by the paper core', R.b && R.b.blocks === 1 && /Granular gels stiffen/.test(R.b.text || ''), JSON.stringify(R.b));
  truthy('the citation is a chip with the lab library\'s label', R.b && /Smith/.test(R.b.chip || ''), R.b && R.b.chip);
  /* V4.144: within ten seconds. The test paper is built with its sections only, so the first open adds the library
     keys (paper-yjs.js ensureStructure) and the page says Saving… until that edit lands; read at once, the check
     failed with V4.143's code as well. */
  truthy('it says Saved (within ten seconds: the first open adds the keys the test paper lacks)', R.bSaved, R.bSavedText + ' (at once: ' + (R.b && R.b.save) + ')');
  eq('Portfolio is the lit tab', R.b && R.b.tab, 'portfolio');
  eq('…and, opened from the Portfolio, the way back is the Portfolio (V4.140)', R.b && R.b.crumb, '‹ Portfolio');

  truthy('Comments opens the paper\'s comments pane beside the page, and closes it', R.bPane && R.bPane.pane && R.bPane.title === 'Comments' && R.bPane.closed, JSON.stringify(R.bPane));

  section('C. writing, and the notebook redrawing itself');
  const p1 = R.cPaper || { text: '' };
  truthy('what was typed is in the paper', /Typed in the notebook\./.test(p1.text), JSON.stringify(p1.text.slice(0, 200)));
  truthy('twenty redraws of the notebook leave the paragraph\'s element and focus', R.c && R.c.same && R.c.focused, JSON.stringify(R.c));
  truthy('…so the next words follow the last', R.cPaper2 && /Typed in the notebook\. And more\./.test(R.cPaper2.text), R.cPaper2 && JSON.stringify(R.cPaper2.text.slice(0, 200)));

  section('D. the next section');
  eq('the address and the page move to Results', R.d && [R.d.hash, R.d.blocks], ['#/manuscript/p1/sec-res', 2]);
  eq('one session for the paper, held by one page', R.d && R.d.sessions, [{ paperId: 'p1', users: 1, open: true, closing: false }]);

  section('E. Cmd+K cites a paper of the lab library');
  truthy('the cite picker opens on Cmd+K in a paragraph', R.e && R.e.picker, JSON.stringify(R.e));
  truthy('the pick lands as a chip in the paragraph', R.e && /Lee/.test(R.e.chips || ''), R.e && R.e.chips);
  truthy('…and as its token in the paper', R.ePaper && /\[@lee2023\]/.test(R.ePaper.text), R.ePaper && JSON.stringify(R.ePaper.text.slice(0, 300)));

  section('F. beside a note');
  truthy('the window is in two: the section on one side, the note on the other', R.f && R.f.besides && R.f.pane && R.f.note, JSON.stringify(R.f));
  truthy('Close puts it back', R.fClosed && !R.fClosed.besides && !R.fClosed.pane, JSON.stringify(R.fClosed));

  section('R. (V4.144) the manuscripts + Insert → Manuscript… offers');
  eq('the author: every manuscript they write, the one with no Portfolio row included', R.r, ['A new manuscript you write it', 'Gel stiffness paper you write it']);
  eq('the mentor: every manuscript they mentor', R.rMentor && R.rMentor.map && R.rMentor.map((x) => x.id + ' ' + x.role).sort(), ['p1 mentor', 'p2 mentor']);

  section('G. (V4.138) a manuscript card in a note');
  truthy('+ Insert → Manuscript… asks only for the manuscript: the card is named by it', R.g && R.g.label === 'Gel stiffness over time' && /Gel stiffness over time/.test(R.g.text || ''), JSON.stringify(R.g && { label: R.g.label, err: R.g.err }));
  eq('…and lists its sections', R.g && R.g.secs, ['Introduction', 'Results']);
  truthy('…each with its state and words, and the whole\'s; no paragraph shown until a section is opened', R.g && /2 sections · \d+ words/.test(R.g.text || '') && /Results\s+draft · \d+ words/.test(R.g.text || '') && R.g.paras0 === 0, R.g && R.g.text);
  truthy('…its plain copy is in the note for search and the installed app', R.g && /^Manuscript: Gel stiffness over time\nIntroduction · Results$/.test(R.g.copy || ''), R.g && JSON.stringify(R.g.copy));
  truthy('a section opened: its paragraphs, numbered, read as a reader reads them, each with Pop out', R.g && R.g.paras && R.g.paras.length === 2 && /^¶1 Gels reached 30 kPa/.test(R.g.paras[0]) && /Pop out$/.test(R.g.paras[0]) && /^¶2 Cells spread within 4 h\. Pop out$/.test(R.g.paras[1]) && /\(Lee 2023\)/.test(R.g.paras.join(' ')) && !/\[@/.test(R.g.paras.join(' ')), JSON.stringify(R.g && R.g.paras));
  truthy('Pop out: the paragraph\'s card is on this note, beside the manuscript card, named by its place', R.g && R.g.pop && R.g.pop.doc === 'd2' && R.g.pop.right && R.g.pop.label === 'Results, paragraph 2' && /Cells spread/.test(R.g.pop.copy || ''), JSON.stringify(R.g && R.g.pop));
  truthy('…and the card\'s row says it is on this note', R.g && R.g.pop && R.g.pop.rowOn && /On this note$/.test(R.g.pop.row), JSON.stringify(R.g && R.g.pop));
  truthy('+ Note… on the paragraph card opens the note picker', R.g && R.g.picker, JSON.stringify(R.g && R.g.picker));
  truthy('…the note picked: its card beside the paragraph card, wired to it as supports', R.g && R.g.note && R.g.note.wires.length === 1 && R.g.note.wires[0].rel === 'supports' && R.g.note.wires[0].kind === 'noteref' && R.g.note.wires[0].ref === 'd3' && R.g.note.wires[0].doc === 'd2' && R.g.note.wires[0].right, JSON.stringify(R.g && R.g.note));
  eq('…the paragraph card lists it', R.g && R.g.note && R.g.note.notes, ['Rheology run 3']);
  truthy('…and the manuscript card\'s row counts it', R.g && R.g.note && /On this note · 1 note$/.test(R.g.note.row) && !R.g.note.overlay, JSON.stringify(R.g && R.g.note));
  eq('the same note again is refused', R.g && R.g.again, 'refused');
  eq('Open goes to the open section', R.g && R.g.opened, '#/manuscript/p1/sec-res');
  truthy('(V4.140) opened from the card, the page offers the way back to the note it was on', R.g && R.g.back && R.g.back.text === '‹ Manuscript planning' && /at the card you opened this from/.test(R.g.back.title), JSON.stringify(R.g && R.g.back));
  truthy('…which goes back to that note, at the manuscript card', R.g && R.g.backTo && R.g.backTo.hash === '#/doc/d2' && R.g.backTo.sel === R.g.id, JSON.stringify(R.g && R.g.backTo));
  truthy('a section card made by V4.133 draws as a manuscript card: its paper, and the sections of its latest version', R.g && R.g.old && R.g.old.paper === 'Gel stiffness over time' && JSON.stringify(R.g.old.secs) === JSON.stringify(['Introduction', 'Results']), JSON.stringify(R.g && R.g.old));
  truthy('Links on the page names the note connected to the paragraph', R.g && /Paragraph 2/.test(R.g.links || '') && /On Manuscript planning/.test(R.g.links || '') && /supports/.test(R.g.links || '') && /Rheology run 3/.test(R.g.links || ''), R.g && R.g.links);

  section('K. (V4.134) Break out: a paragraph on the note, as a card');
  truthy('the card is on the note, live (the paragraph itself)', R.k && R.k.card && R.k.live >= 1, JSON.stringify(R.k));
  eq('…named by its place', R.k && R.k.label, 'Results, paragraph 1');
  truthy('…its plain copy read as a reader reads it', R.k && /30 kPa/.test(R.k.copy || '') && !/\[@/.test(R.k.copy || ''), R.k && R.k.copy);
  eq('the page\'s paragraph says which note it is on', R.k && R.k.chip, 'On Gel notes');

  section('L. writing in the card');
  eq('a citation in the paragraph being written stays one piece (its own lock does not make it editable)', R.lChip0, 'false');
  truthy('what is typed in the card is in the paper', R.lPaper && /Typed in the card\./.test(R.lPaper.text), R.lPaper && JSON.stringify(R.lPaper.text.slice(0, 300)));
  truthy('…and in the page beside it, at once (one paragraph, two places)', R.l && /Typed in the card\./.test(R.l.page), R.l && R.l.page);
  truthy('twenty redraws of the note keep the card\'s paragraph, its focus and its caret', R.l && R.l.inCard && R.l.same && R.l.focused, JSON.stringify(R.l));
  truthy('…so the next words follow the last', R.lPaper2 && /Typed in the card\. Still here\./.test(R.lPaper2.text), R.lPaper2 && JSON.stringify(R.lPaper2.text.slice(0, 300)));
  truthy('Cmd+K in the card opens the cite picker, not the note\'s Search', R.l2 && R.l2.picker && !R.l2.search, JSON.stringify(R.l2));
  truthy('…and Escape closes it', R.l2 && R.l2.closed, JSON.stringify(R.l2));

  section('M. leaving the card');
  truthy('its plain copy is written back, as a reader reads it', R.m && /Typed in the card\. Still here\./.test(R.m.copy) && /\(Lee 2023\)/.test(R.m.copy) && !/\[@/.test(R.m.copy), R.m && R.m.copy);
  truthy('…and the paragraph\'s source, to put it back from', R.m && /\[@lee2023\]/.test(R.m.src) && /Still here\./.test(R.m.src), R.m && R.m.src);

  section('N. wired like any component');
  truthy('Links on the page lists the card, its note, and what is wired to it', /Paragraph 1/.test(R.n || '') && /On Gel notes/.test(R.n || '') && /supports/.test(R.n || '') && /Stiffness data/.test(R.n || ''), R.n);

  section('O. the paragraph removed from the paper');
  truthy('the card greys, keeps its text, and offers Put it back', R.o && R.o.gone && /No longer in the manuscript/.test(R.o.text) && /Still here/.test(R.o.text), JSON.stringify(R.o));
  truthy('…the paper no longer has it', R.oPaper && !/Still here\./.test(R.oPaper.text), R.oPaper && JSON.stringify(R.oPaper.text.slice(0, 300)));
  truthy('Put it back: the paragraph is in the paper again, with its last text', R.oPaper2 && /Typed in the card\. Still here\./.test(R.oPaper2.text) && /\[@lee2023\]/.test(R.oPaper2.text), R.oPaper2 && JSON.stringify(R.oPaper2.text.slice(0, 300)));
  truthy('…and the card is that paragraph, live', R.oBack && R.oBack.block && R.oBack.block !== 'blk-r1' && R.oBack.live >= 1, JSON.stringify(R.oBack));

  section('P. the card\'s own view');
  eq('Outline, chosen on the card, is the card\'s', R.p, 'skeleton');

  section('Q. (V4.135) the page: who last changed a paragraph, its column, "/" in a paragraph');
  truthy('hovering a paragraph says who last changed it (the job\'s record; the name read once)', R.q && /Co Author/.test(R.q.by) && /^Last changed by Co Author/.test(R.q.title), JSON.stringify(R.q));
  truthy('Settings → the page\'s column, Wide: the column is wider', R.q && R.q.wide && R.q.col === '960px', JSON.stringify(R.q));
  truthy('"and/or" opens nothing', R.q && R.q.andOr === false, JSON.stringify(R.q));
  truthy('"/" at the start of a word opens the paper\'s inserts', R.q && R.q.slash, JSON.stringify(R.q));
  truthy('…Escape leaves the "/" as typed, and the next key follows it', R.qPaper && /and\/or \/2/.test(R.qPaper.text), R.qPaper && JSON.stringify(R.qPaper.text.slice(0, 400)));
  truthy('…Citation opens the cite picker, and the pick takes the "/"\'s place', R.q && R.q.cite && R.qPaper && /and\/or \/2 \[@lee2023\]/.test(R.qPaper.text), R.qPaper && JSON.stringify(R.qPaper.text.slice(0, 400)));

  section('H. leaving');
  truthy('while open, the paper showed its writer present', R.hBefore && R.hBefore.presence.indexOf(lead.uid) >= 0, R.hBefore && JSON.stringify(R.hBefore.presence));
  eq('the page lets go of the paper; it closes a moment later', R.h && R.h.sessions, []);
  truthy('…and its presence goes with it', R.hPaper && R.hPaper.presence.indexOf(lead.uid) < 0, R.hPaper && JSON.stringify(R.hPaper.presence));
  truthy('a note with a paragraph card opens on the card\'s copy, and connects nothing', R.h2 && /Still here/.test(R.h2.copy) && R.h2.live === 0 && R.h2.sessions.length === 0, JSON.stringify(R.h2));

  section('I. a mentor');
  truthy('the mentor\'s notebook started and signed in', R.iBoot);
  truthy('the page opens, and says why it is read only', R.i && /authors write it/.test(R.i.why || '') && R.i.save === 'Read only', JSON.stringify(R.i));
  truthy('no paragraph can be written in, and no writing tools are offered', R.i && R.i.editable === 0 && R.i.blocks >= 1 && R.i.tools === 0, JSON.stringify(R.i));

  section('J. nothing else');
  eq('no browser dialog', R.j && R.j.popups, []);
  eq('no uncaught error', R.j && R.j.rej, []);
  eq('nothing sent to a Cloud Function but the stand-in hub (and the paper job, refused here)', R.j && R.j.fn.filter((u) => !/^paperYjsJob/.test(u)), []);
  eq('Settings → Features: every feature has its preview, description and group', R.j && R.j.audit, []);
  eq('…Manuscripts from RM among them, on in the standard notebook', R.j && R.j.feature, { on: true, group: 'structures' });
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('failed: ' + failures.join(' · ')); console.log('\n--- browser log (head) ---\n' + log.split('\n').slice(0, 60).join('\n')); }
try { fs.unlinkSync(OUT); } catch (e) {}
srv.close();
await env.cleanup().catch(() => {});
process.exit(fail ? 1 : 0);
