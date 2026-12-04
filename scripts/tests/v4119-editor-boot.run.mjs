/* v4119-editor-boot.run.mjs — V4.119: the REAL paper editor page, in a real
 * browser, against the local Firestore and Auth emulators.
 * ============================================================================
 * paper-sync-e2e.test.mjs runs rm/js/paper-yjs.js in Node. This runs what a
 * student has open: rm/pages/paper-builder.html with every script it loads,
 * the site's own firebase-bridge and data adapter, IndexedDB persistence on.
 * The only change to the page is a few lines put in front of
 * firebase-bridge.js that point the Firebase SDK at the emulators (project
 * demo-mcgheelab-paper) and sign in the test account named in ?__as=.
 *
 * What it pins:
 *   A. a brand-new paper is seeded once (title, the template's six sections),
 *      the seed claim is closed, and typing reaches a second device;
 *   B. that second device, a co-author, does not seed it again;
 *   C. an existing paper opens with its content and is not seeded;
 *   D. THE FAILURE V4.119 IS ABOUT, in the browser: a device that has the
 *      papers list cached but has never opened this paper, with the lab cloud
 *      unreachable. The page must refuse to open it, show why, and write
 *      nothing — and when the connection returns, the paper is as it was;
 *   E. the same steps on the code from before V4.119 (commit 2d238fe1, served
 *      on a second port): the page seeds a template into an empty document.
 *      That is reported, not asserted on the coin flip that follows (whether
 *      the real paper or the seeded one wins when the writes land).
 *   H. V4.120: the page asks the server job to fold the paper when a tab that
 *      wrote is left. The request the page makes (to the production address)
 *      is caught in the browser and handed to functions/paper-yjs-job-core.js
 *      here, on the emulator, so nothing reaches the real function; the rest
 *      of the run, and a device that opens the paper afterwards, then work on
 *      a saved state the job wrote.
 *   I, J. V4.121: the Versions panel (list, Save version, compare, rename;
 *      the snapshot fallback where the job keeps no versions).
 *   K, L. V4.122: putting things back. With the lead and a co-author both on
 *      the paper: a paragraph, a section (while the co-author types
 *      elsewhere), the whole paper; refused while the co-author is in a
 *      paragraph it would change, and while someone else holds the claim; not
 *      offered to a mentor. From an earlier snapshot where the job keeps no
 *      versions: the copy kept first is a snapshot.
 *   B (V4.129, audit C1): while the lead writes, the co-author adds a
 *      paragraph to the same section; the lead's paragraph keeps its element
 *      and focus, and their next words follow their last.
 *
 * Run (needs network for the Firebase SDK and KaTeX from their CDNs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore,auth --project demo-mcgheelab-paper \
 *     "node v4119-editor-boot.run.mjs"
 *   BROWSER_MJS=/path/to/browser-automation/browser.mjs to say where the
 *   browser driver is (default ~/.claude/skills/browser-automation/browser.mjs).
 * ============================================================================ */
// The Admin SDK (for the server job) goes wherever this points, and to the real project when it is unset.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8199';
process.env.GCLOUD_PROJECT = 'demo-mcgheelab-paper';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const Y = require(process.env.YJS_PATH || '../../functions/node_modules/yjs');
const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PID = 'demo-mcgheelab-paper';
const OLD_COMMIT = '2d238fe1';
const PORT = 8777, PORT_OLD = 8778;
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');

/* V4.120 — the server job, as the Cloud Functions run it, on the emulator. */
const adminSdk = require(ROOT + 'functions/node_modules/firebase-admin');
adminSdk.initializeApp({ projectId: PID });
const jobCore = require(ROOT + 'functions/paper-yjs-job-core.js');
const JOB_ASKS = [];
const jobEnv = {
  versions: require(ROOT + 'functions/paper-version-write.js'),     // V4.121: as deployed, the job keeps versions
  db: adminSdk.firestore(), Y: require(ROOT + 'functions/node_modules/yjs'), FieldValue: adminSdk.firestore.FieldValue, now: Date.now,
  log: { log() {}, warn() {}, error() {} },
  // The Auth emulator's tokens are unsigned: read the account out of the payload.
  verifyIdToken: async (t) => { const p = JSON.parse(Buffer.from(String(t).split('.')[1] || '', 'base64url').toString('utf8')); if (!p.user_id) throw new Error('no user'); return { uid: p.user_id }; },
};

let pass = 0, fail = 0; const failures = [];
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); failures.push(name); fail++; }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function section(t) { console.log('\n── ' + t + ' ──'); }

/* ── the site, served from the working tree; the old port swaps in the files V4.119 changed ── */
const SHIM = `/* test shim (v4119-editor-boot.run.mjs): emulators, demo project, signed in as ?__as= */
(function () {
  var P = new URLSearchParams(location.search);
  var init = firebase.initializeApp;
  firebase.initializeApp = function (cfg, name) { return init.call(firebase, Object.assign({}, cfg, { projectId: '${PID}' }), name); };
  var fs0 = firebase.firestore, au0 = firebase.auth, fDone = false, aDone = false;
  firebase.firestore = new Proxy(fs0, { apply: function (t, th, args) { var i = Reflect.apply(t, firebase, args); if (!fDone) { fDone = true; i.useEmulator('127.0.0.1', 8199); } return i; } });
  firebase.auth = new Proxy(au0, { apply: function (t, th, args) {
    var i = Reflect.apply(t, firebase, args);
    if (!aDone) { aDone = true; i.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
      var as = P.get('__as') || sessionStorage.getItem('__as');
      if (as) { sessionStorage.setItem('__as', as); i.signInWithEmailAndPassword(as, 'password123').catch(function (e) { console.error('[shim] sign-in failed: ' + e.message); }); } }
    return i; } });
  if (firebase.firestore === fs0 || firebase.auth === au0) throw new Error('[shim] could not wrap the Firebase SDK; refusing to run against anything but the emulators');
})();
`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const CHANGED = ['rm/js/paper-yjs.js', 'rm/js/paper-editor.js', 'rm/js/paper-blocks.js', 'rm/js/paper-tree-build.js', 'rm/js/paper-import-engine.js', 'rm/js/paper-figures.js'];
const OLD = {};
for (const f of CHANGED) { try { OLD['/' + f] = execSync(`git show ${OLD_COMMIT}:${f}`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) {} }
let readPaper = null;   // set once the emulator is seeded: (id) => what the paper holds now
let setLock = null;
let setClaim = null;
function serve(port, old) {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/__read') {     // asked by the browser script between steps
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      Promise.resolve(readPaper ? readPaper(id) : null).then((v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); },
        (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (u === '/__lock') {     // check the paper out to someone else (or back in), as paper-author-sync would mirror it
      const q = new URL(req.url, 'http://x').searchParams;
      Promise.resolve(setLock ? setLock(q.get('id'), q.get('by') || null) : null).then(() => { res.writeHead(200); res.end('ok'); }, (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (u === '/__claim') {    // someone else holds (or lets go of) the restore claim
      const q = new URL(req.url, 'http://x').searchParams;
      Promise.resolve(setClaim ? setClaim(q.get('id'), q.get('by') || null, q.get('name') || '') : null).then(() => { res.writeHead(200); res.end('ok'); }, (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (u === '/__job') {      // the page's request for the server job, forwarded by the browser script
      let body = ''; req.on('data', (c) => { body += c; });
      req.on('end', () => {
        let json = null; try { json = body ? JSON.parse(body) : null; } catch (e) {}
        // p-real stands for a paper served by a function from before V4.121: it folds, and keeps no versions
        const envFor = (json && json.paperId === 'p-real') ? Object.assign({}, jobEnv, { versions: null }) : jobEnv;
        jobCore.handleRequest(envFor, { method: req.method, authorization: req.headers.authorization || '', body: json }).then((r) => {
          JOB_ASKS.push({ paperId: json && json.paperId, reason: json && json.reason, status: r.status, result: r.json, token: /^Bearer \S+\.\S+\./.test(req.headers.authorization || '') });
          res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.json == null ? '' : JSON.stringify(r.json));
        }, (e) => { res.writeHead(500); res.end(String(e)); });
      });
      return;
    }
    if (u === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>blank</title>'); return; }
    if (/\/sw\.js$/.test(u)) { res.writeHead(404); res.end(); return; }           // no service worker between runs
    if (old && OLD[u]) { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' }); res.end(OLD[u]); return; }
    const file = path.join(ROOT, u);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    let body = fs.readFileSync(file);
    if (u === '/rm/js/firebase-bridge.js') body = Buffer.concat([Buffer.from(SHIM), body]);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

/* ── emulators: rules, two accounts, three papers ── */
/* PAPER_RULES=/path/to/firestore.rules: run against another copy of the rules (the ones live before V4.119's are deployed). */
const RULES = fs.readFileSync(process.env.PAPER_RULES || (ROOT + 'firestore.rules'), 'utf8');
const UNRULED = !/yjs_control/.test(RULES);
const UNVERSIONED = !/versionBlobs/.test(RULES);       // rules from before V4.121: the page may not read versions yet
const UNCLAIMED = !/docId == 'restore'/.test(RULES);   // rules from before V4.122: no restore claim, and an admin's browser may still rewind a paper
if (UNRULED) console.log('(rules WITHOUT the seed claim: ' + process.env.PAPER_RULES + ')');
const env = await initializeTestEnvironment({ projectId: PID, firestore: { rules: RULES, host: '127.0.0.1', port: 8199 } });
async function account(email, name) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', returnSecureToken: true }) });
  const j = await r.json(); if (!j.localId) throw new Error('auth emulator: ' + JSON.stringify(j));
  return { uid: j.localId, email, name };
}
const lead = await account('lead@test.lab', 'Lead Student');
const coau = await account('coau@test.lab', 'Co Author');
const mentor = await account('mentor@test.lab', 'Mentor Person');
async function raw(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }

/* A paper as the code before V4.119 made it: the repo's own tree builder on a bare Y.Doc. */
const vctx = { window: {}, console, document: {} };
vctx.window.PaperSchemas = { shortId: (p) => p + Math.random().toString(36).slice(2, 10), newValueEntry: (v) => Object.assign({ id: '', key: '', kind: 'text', note: '', value: '', num: null, unit: '', sigfigs: null, inv_id: '', inv_kind: 'item', snapshot: { name: '', vendor: '', catalogue_number: '' }, format: '', refreshed_at: null }, v || {}) };
vm.createContext(vctx);
vm.runInContext(OLD['/rm/js/paper-tree-build.js'] ? OLD['/rm/js/paper-tree-build.js'].toString() : fs.readFileSync(ROOT + 'rm/js/paper-tree-build.js', 'utf8'), vctx);
const REAL_TEXT = 'REAL CONTENT that must survive.';
function realState() {
  const d = new Y.Doc();
  d.transact(() => { vctx.window.PaperTreeBuild.buildInto(d.getMap('paper'), { tree: { meta: { title: 'A real paper' },
    sections: [{ id: 'sec-real', kind: 'introduction', label: 'Introduction', children: [{ id: 'blk-real', kind: 'paragraph', body: REAL_TEXT }] }] } }, Y); });
  return Buffer.from(Y.encodeStateAsUpdate(d)).toString('base64');
}
const pad = (n) => String(n).padStart(16, '0');
await raw(async (d) => {
  for (const a of [lead, coau, mentor]) await setDoc(doc(d, 'users/' + a.uid), { role: 'editor', name: a.name, email: a.email });
  const row = (id, title) => ({ id, type: 'paper', title, status: 'drafting', lead_author: lead.name, lead_author_uid: lead.uid, lead_author_email: lead.email,
    coauthor_uids: [coau.uid], coauthor_emails: [coau.email], template_id: 'mebp-journal', paper_type: 'journal', target_journal: '', notes: '', updatedAt: Timestamp.now() });
  const mirror = (title) => ({ authorUids: [lead.uid, coau.uid], mentorUids: [mentor.uid], title, status: 'drafting', is_library_entry: false, checkedOutByUid: null });
  await setDoc(doc(d, 'projects/p-new'), row('p-new', 'Boot test paper'));          await setDoc(doc(d, 'papers/p-new'), mirror('Boot test paper'));
  for (const id of ['p-real', 'p-real-old']) {
    await setDoc(doc(d, 'projects/' + id), row(id, 'A real paper')); await setDoc(doc(d, 'papers/' + id), mirror('A real paper'));
    await setDoc(doc(d, `papers/${id}/yjs_snapshot/state`), { stateBase64: realState(), seq: pad(Date.now() - 3600000) + '-cc-compac', savedAt: Timestamp.fromMillis(Date.now() - 3600000), savedBy: 'compactor' });
  }
});
/* What the paper holds now: the saved state and every edit in the log, as any complete loader would see it. */
async function read(id) {
  const out = { log: 0, sections: [], text: '', title: '', seed: null, state: null, versions: [], snapshots: [], bySection: [], claim: null };
  await raw(async (d) => {
    const y = new Y.Doc();
    const s = await getDoc(doc(d, `papers/${id}/yjs_snapshot/state`));
    if (s.exists() && s.data().stateBase64) Y.applyUpdate(y, Buffer.from(s.data().stateBase64, 'base64'));
    if (s.exists()) out.state = { savedBy: s.data().savedBy || '', seq: s.data().seq || '' };
    const ups = await getDocs(collection(d, `papers/${id}/yjs_updates`));
    out.log = ups.size;
    ups.docs.forEach((u) => { try { Y.applyUpdate(y, Buffer.from(u.data().bytes, 'base64')); } catch (e) {} });
    const pm = y.getMap('paper'), secs = pm.get('sections');
    if (secs) secs.toArray().forEach((sec) => { out.sections.push(String(sec.get('label') || '')); const ch = sec.get('children'); let own = '';
      if (ch) ch.toArray().forEach((b) => { out.text += String(b.get('body') || '') + ' '; own += String(b.get('body') || '') + ' '; const sk = b.get('skeleton_items'); if (sk) sk.toArray().forEach((it) => { out.text += String(it.get('text') || '') + ' '; }); });
      out.bySection.push(own); });
    const cl = await getDoc(doc(d, `papers/${id}/yjs_control/restore`)); out.claim = cl.exists() ? { by: cl.data().by, name: cl.data().name || '', done: cl.data().done === true } : null;
    const meta = pm.get('meta'); out.title = meta && meta.get('title') ? String(meta.get('title')) : '';
    const c = await getDoc(doc(d, `papers/${id}/yjs_control/seed`)); out.seed = c.exists() ? { by: c.data().by, done: c.data().done === true, kind: c.data().kind } : null;
    out.versions = (await getDocs(collection(d, `papers/${id}/versions`))).docs.map((v) => ({ n: v.data().n, kind: v.data().kind, label: v.data().label || '', labelBy: v.data().labelBy || '' })).sort((a, b) => a.n - b.n);
    out.snapshots = (await getDocs(collection(d, `papers/${id}/snapshots`))).docs.map((v) => v.data().name || '');
  });
  return out;
}

readPaper = read;
setLock = (id, by) => raw(async (d) => { await setDoc(doc(d, 'papers/' + id), { checkedOutByUid: by }, { merge: true }); });
setClaim = (id, by, name) => raw(async (d) => {
  const ref = doc(d, `papers/${id}/yjs_control/restore`);
  if (by) await setDoc(ref, { by, name, at: Timestamp.now(), what: 'the whole paper from version 1', done: false }); else await deleteDoc(ref);
});
const servers = [await serve(PORT, false), await serve(PORT_OLD, true)];
if (!fs.existsSync(BROWSER_MJS)) { console.log('\nNO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); process.exit(2); }
const OUT = path.join(os.tmpdir(), 'v4119-editor-boot-' + process.pid + '.json');
console.log('\ndriving the browser (about two minutes: two of the cases wait for Firestore to give up on a dead connection)…');
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', process.env.V4119_SCRIPT || (HERE + 'v4119-editor-boot.browser.mjs'), '--timeout', '60000'],
  { env: Object.assign({}, process.env, { V4119_OUT: OUT, V4119_BASE: `http://localhost:${PORT}`, V4119_OLD: `http://localhost:${PORT_OLD}` }), stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
if (!R) { console.log(log.split('\n').slice(0, 40).join('\n')); bad('the browser run produced a result', 'no result file'); }

if (R) {
  if (R.error) bad('the browser script ran to the end', R.error);
  const six = ['Abstract', 'Introduction', 'Materials and Methods', 'Results', 'Discussion', 'Conclusion'];

  section('A. a brand-new paper, opened by its lead author');
  const pNew = await read('p-new');
  eq('the page shows the template\'s six sections', R.a && R.a.sections, six);
  eq('the title is the paper\'s', R.a && R.a.title, 'Boot test paper');
  truthy('no warning banner', R.a && !R.a.banner, R.a && R.a.banner);
  eq('the paper holds six sections, once', pNew.sections, six);
  eq('…and its title', pNew.title, 'Boot test paper');
  if (UNRULED) eq('no claim could be written (its rule is not deployed), and the paper was seeded all the same', pNew.seed, null);
  else truthy('the seed claim is closed, by the lead', !!pNew.seed && pNew.seed.done && pNew.seed.by === lead.uid && pNew.seed.kind === 'template', JSON.stringify(pNew.seed));
  truthy('what was typed is in the paper', /Hello from the browser\./.test(pNew.text), JSON.stringify(pNew.text.slice(0, 120)));
  truthy('the page does not say "Not saved"', R.aTyped && !R.aTyped.notSaved && !/not saved/i.test(R.aTyped.save || ''), R.aTyped && (R.aTyped.notSaved || R.aTyped.save));
  /* V4.144: the row was made without member_uids (as "+ New manuscript" made them); its lead opening it writes the roster */
  let roster = null; await raw(async (d) => { const x = (await getDoc(doc(d, 'projects/p-new'))).data() || {}; roster = { uids: x.member_uids || null, roles: (x.members || []).map((m) => m.uid + ':' + m.role) }; });
  eq('(V4.144) opened by its lead, the manuscript\'s RM row gains its roster: member_uids', roster && roster.uids, [lead.uid, coau.uid]);
  eq('…and members, lead first', roster && roster.roles, [lead.uid + ':lead', coau.uid + ':co-author']);

  section('B. a co-author opens it on a second device');
  eq('six sections, not twelve', R.b && R.b.sections, six);
  truthy('the co-author sees what the lead typed', R.b && /Hello from the browser\./.test(R.b.content), R.b && JSON.stringify((R.b.content || '').slice(0, 160)));
  eq('the lead\'s page, reloaded, still shows six', R.aReload && R.aReload.sections, six);
  truthy('…and the text', R.aReload && /Hello from the browser\./.test(R.aReload.content));
  /* V4.129 (audit C1) */
  truthy('while the lead writes, the co-author adds a paragraph to the same section; the lead sees it', R.c1Before && R.c1Before.inPara && R.c1 && R.c1.blocks > R.c1Before.blocks, JSON.stringify({ before: R.c1Before, after: R.c1, err: R.c1Err }));
  truthy('…and the lead\'s paragraph keeps its element and its focus', R.c1 && R.c1.same && R.c1.focused, JSON.stringify(R.c1));
  truthy('…so what the lead types next follows what they typed before', R.c1Typed && /Hello from the browser\. Still here\./.test(R.c1Typed.content), R.c1Typed && JSON.stringify((R.c1Typed.content || '').slice(0, 200)));

  section('F. a write the lab cloud refuses (the paper is checked out by someone else, mid-session)');
  truthy('the page says Not saved, in red under the top bar', R.f && /^Not saved:/.test(R.f.notSaved || ''), R.f && JSON.stringify({ notSaved: R.f.notSaved, save: R.f.save }));
  eq('…and beside the title', R.f && R.f.save, 'Not saved');
  truthy('what was typed stays on the page', R.f && /Typed while refused\./.test(R.f.content), R.f && JSON.stringify((R.f.content || '').slice(0, 200)));
  truthy('it is not in the paper yet', R.fPaperDuring && !/Typed while refused\./.test(R.fPaperDuring.text), R.fPaperDuring && R.fPaperDuring.text.slice(0, 160));
  truthy('once the refusal ends it is written, and the notice goes', R.fAfter && !R.fAfter.notSaved && R.fPaper && /Typed while refused\./.test(R.fPaper.text),
    JSON.stringify({ notSaved: R.fAfter && R.fAfter.notSaved, text: R.fPaper && R.fPaper.text.slice(0, 160) }));

  section('G. a list in a paragraph');
  truthy('it lays out as a list once the paragraph is left', R.g && !R.g.focused && R.g.items >= 2, JSON.stringify(R.g));

  section('C. an existing paper');
  eq('opens with its one section', R.c && R.c.sections, ['Introduction']);
  truthy('…and its text', R.c && R.c.content.indexOf(REAL_TEXT) >= 0, R.c && JSON.stringify((R.c.content || '').slice(0, 160)));
  eq('…and its title', R.c && R.c.title, 'A real paper');

  section('D. V4.119: the papers list is cached, this paper never opened here, the lab cloud unreachable');
  const real = R.dPaper || { sections: [], text: '', title: '', seed: 'unread', log: -1 };   // read after the connection came back, BEFORE Try again
  truthy('the device really had the list cached (the paper\'s row was on screen before the cut)', R.dWarm, 'the list never showed the paper; the case did not run');
  truthy('the page refuses to open it', R.d && /could not load|cannot be reached|could not be loaded/i.test((R.d.banner || '') + ' ' + (R.d.content || '')), R.d && JSON.stringify({ banner: R.d.banner, content: (R.d.content || '').slice(0, 120) }));
  eq('it shows no sections', R.d && R.d.sections, []);
  truthy('it offers Try again', R.d && /try again/i.test(R.d.content || ''), R.d && (R.d.content || '').slice(0, 160));
  eq('nothing was written to the paper (its edit log, once the connection came back)', real.log, R.dBefore ? R.dBefore.log : 'no reading');
  eq('the paper is as it was', { sections: real.sections, text: real.text.trim(), title: real.title }, { sections: ['Introduction'], text: REAL_TEXT, title: 'A real paper' });
  eq('no seed claim was taken', real.seed, null);
  truthy('after the connection returns, Try again opens the paper', R.dAfter && R.dAfter.content.indexOf(REAL_TEXT) >= 0, R.dAfter && JSON.stringify({ banner: R.dAfter.banner, content: (R.dAfter.content || '').slice(0, 120) }));

  section('H. V4.120: the page asks the server job to fold the paper');
  const asks = JOB_ASKS.filter((a) => a.paperId === 'p-new');
  truthy('the page asked when the tab that wrote was left', asks.length >= 1 && asks[0].reason === 'leave', JSON.stringify(JOB_ASKS).slice(0, 300));
  truthy('with the person\'s sign-in token', asks.length >= 1 && asks.every((a) => a.token), JSON.stringify(asks.map((a) => a.token)));
  truthy('the job folded what the page had written', asks.length >= 1 && asks[0].status === 200 && asks[0].result.folded >= 1, asks[0] && JSON.stringify(asks[0]).slice(0, 300));
  eq('the paper\'s saved state is the job\'s', pNew.state, { savedBy: 'paper-yjs-job', seq: '0' });
  const unforced = asks.filter((a) => a.reason !== 'now');     // (Save version, further down, asks with "now" and is meant to run)
  truthy('a second ask inside the wait is answered without a run', unforced.length < 2 || unforced.slice(1).every((a) => a.status === 200 && (a.result.skipped === 'waiting' || a.result.skipped === 'locked')), JSON.stringify(unforced.slice(1)).slice(0, 300));
  eq('nothing was asked for a paper nobody wrote in', JOB_ASKS.filter((a) => a.paperId !== 'p-new' && a.reason !== 'now').length, 0);
  eq('a device that opens it afterwards shows the six sections', R.h && R.h.sections, six);
  truthy('…and everything typed, before the fold and after', R.h && /Hello from the browser\./.test(R.h.content) && /Typed while refused\./.test(R.h.content), R.h && JSON.stringify((R.h.content || '').slice(0, 200)));
  truthy('…with no warning', R.h && !R.h.banner && !R.h.notSaved, R.h && JSON.stringify({ banner: R.h.banner, notSaved: R.h.notSaved }));
  eq('the paper still holds six sections, once', pNew.sections, six);

  section('I. V4.121: the Versions panel, on a paper the job keeps versions of');
  const pv = await read('p-new');
  const I1 = R.i1 || { rows: [], notes: [] }, I2 = R.i2 || { rows: [] }, I3 = R.i3 || { ins: [], rows: [] }, I4 = R.i4 || {}, I5 = R.i5 || { rows: [] };
  truthy('the job has been keeping versions of it', pv.versions.length >= 2 && pv.versions[0].kind === 'auto', JSON.stringify(pv.versions));
  truthy('the panel opens on the current draft', I1.rows.length >= 1 && /current draft/i.test(I1.rows[0]) && /current draft/i.test(I1.dname || ''), JSON.stringify(I1).slice(0, 300));
  if (UNVERSIONED) {
    truthy('with the rules from before V4.121 it says versions will appear, and shows none', I1.rows.length === 1 && I1.notes.some((n) => /will appear here once/.test(n)), JSON.stringify(I1).slice(0, 300));
    truthy('Save version is kept by the job, and the panel says it will be listed later', /Saved as version \d+\. It will be listed/.test(I2.notice || '') && pv.versions.some((v) => v.kind === 'named' && v.label === 'Draft one'), JSON.stringify({ notice: I2.notice, versions: pv.versions }));
    truthy('the draft still opens as text', (I3.err || []).length === 0);
  } else {
    truthy('it lists the automatic versions, with who wrote', I1.rows.some((r) => /Automatic/.test(r) && /Lead Student/.test(r)), JSON.stringify(I1.rows));
    truthy('Save version: the panel reports the number and shows the named version', /^Saved as version \d+\.$/.test(I2.notice || '') && I2.rows.some((r) => /Draft one/.test(r)) && /Draft one/.test(I2.dname || ''), JSON.stringify({ notice: I2.notice, dname: I2.dname, rows: I2.rows }).slice(0, 400));
    truthy('…and the job wrote it, named, by the lead', pv.versions.some((v) => v.kind === 'named' && /^Draft one/.test(v.label)), JSON.stringify(pv.versions));
    truthy('after more typing, the draft compared with the newest version marks exactly the new words', I3.ins.join(' ').indexOf('Added after the version.') >= 0 && (I3.del || []).length === 0 && /1 paragraph changed/.test(I3.sum || ''), JSON.stringify({ ins: I3.ins, del: I3.del, sum: I3.sum, lead: I3.lead }));
    truthy('the named version says who saved it', /saved by Lead Student/.test(I4.dmeta || ''), I4.dmeta);
    truthy('an author renames it, in the panel and in the lab cloud', I5.rows.some((r) => /Draft one, renamed/.test(r)) && pv.versions.some((v) => v.label === 'Draft one, renamed' && v.labelBy === lead.uid), JSON.stringify({ rows: I5.rows, versions: pv.versions }).slice(0, 400));
  }
  eq('nothing in the panel reported an error', [(I1.err || []).length, (I2.err || []).length, (I3.err || []).length], [0, 0, 0]);

  section('J. V4.121: Save version where the job keeps no versions yet (a function not yet updated)');
  const pr = await read('p-real');
  const J2 = R.j2 || {}, J3 = R.j3 || { rows: [] }, J4 = R.j4 || {};
  truthy('the panel saves a snapshot the old way and says so', /Saved as a snapshot/.test(J2.notice || '') && pr.snapshots.indexOf('Old way') >= 0 && pr.versions.length === 0, JSON.stringify({ notice: J2.notice, snapshots: pr.snapshots, versions: pr.versions, errors: J2.pageErrors, err: J2.err, asks: JOB_ASKS.filter((a) => a.paperId === 'p-real') }).slice(0, 900));
  truthy('Earlier snapshots lists it', J3.rows.some((r) => /Old way/.test(r)), JSON.stringify(J3.rows));
  truthy('…and it opens in the same view: compared with the draft, nothing changed', /Nothing changed/.test(J4.sum || '') && (J4.err || []).length === 0, JSON.stringify(J4).slice(0, 300));

  section('K. V4.122: putting things back, with a co-author on the paper');
  const K1 = R.k1 || { buttons: [] }, K2 = R.k2 || {}, K3 = R.k3 || {}, K4 = R.k4 || {}, K5 = R.k5 || {}, K6 = R.k6 || {}, K7 = R.k7 || {}, K8 = R.k8 || {}, K9 = R.k9 || {}, K10 = R.k10 || {}, K11 = R.k11 || {};
  const kA = R.kPaperA || { versions: [], text: '', bySection: [] }, kB = R.kPaperB || { versions: [], text: '', bySection: [] }, kC = R.kPaperC || { versions: [], text: '', bySection: [] }, k0 = R.kPaper0 || { log: 0, text: '' };
  if (UNVERSIONED) console.log('  --    skipped: with rules from before V4.121 the panel lists no versions to restore from (section L restores from a snapshot)');
  else {
    truthy('"Restore from this…" compares the version with the draft and offers the whole paper, the section and the paragraph',
      /everything that differs between version \d+ and the manuscript as it is now/.test(K1.rbox || '') && ['Put the whole manuscript back', 'Put this section back as it was', 'Put this back as it was'].every((b) => K1.buttons.indexOf(b) >= 0)
      && (K1.ins || []).join(' ').indexOf('Added after the version.') >= 0, JSON.stringify(K1).slice(0, 500));
    truthy('pressing one asks first, saying what will change and that a copy is kept', /^Put a paragraph of “Abstract” back as it was in version \d+\? Its content goes back to how it was\..*kept as a version first\.$/.test(K2.ask || ''), K2.ask);
    truthy('the paragraph is put back, and the panel names the copy', /^Put back\. The manuscript as it was just before is kept as version \d+\.$/.test(K3.notice || '') && /Nothing changed/.test(K3.sum || ''), JSON.stringify({ notice: K3.notice, sum: K3.sum, err: K3.err }));
    truthy('…in the editor under the panel, without a reload', K4.content && !/Added after the version\./.test(K4.content) && /Hello from the browser\./.test(K4.content), (K4.content || '').slice(0, 200));
    truthy('…and on the co-author\'s page, which was open all along', K5.content && !/Added after the version\./.test(K5.content) && /Hello from the browser\./.test(K5.content) && !K5.banner && !K5.notSaved, JSON.stringify({ c: (K5.content || '').slice(0, 160), banner: K5.banner, notSaved: K5.notSaved }));
    truthy('…and in the paper', !/Added after the version\./.test(kA.text) && /Hello from the browser\./.test(kA.text), kA.text.slice(0, 200));
    truthy('the copy kept first is a version of kind "before", named for the restore', kA.versions.some((v) => v.kind === 'before' && /^Before putting a paragraph of “Abstract” back from version \d+$/.test(v.label)), JSON.stringify(kA.versions));
    truthy('no edit was deleted to do it, and the saved state is still the job\'s', kA.log >= k0.log && kA.state && kA.state.savedBy === 'paper-yjs-job', JSON.stringify({ before: k0.log, after: kA.log, state: kA.state }));
    if (UNCLAIMED) eq('with the rules from before V4.122 no claim could be written, and the restore ran all the same', kA.claim, null);
    else truthy('the claim names the one who restored, and is marked done once the edit is saved', kA.claim && kA.claim.by === lead.uid && kA.claim.name === 'Lead Student' && kA.claim.done === true, JSON.stringify(kA.claim));

    truthy('a section is put back while a co-author types in another section', /^Put back\./.test(K6.notice || '') && kB.bySection.length === 6 && !/Second addition\./.test(kB.bySection[0]) && /Hello from the browser\./.test(kB.bySection[0]), JSON.stringify({ notice: K6.notice, ask: K6.ask, s0: (kB.bySection[0] || '').slice(0, 160) }));
    truthy('…and everything the co-author typed is in the paper', /The co-author is writing in the second section while the first is put back\./.test(kB.bySection[1] || ''), JSON.stringify((kB.bySection[1] || '').slice(0, 200)));
    truthy('…on both pages', /The co-author is writing in the second section while the first is put back\./.test(K7.lead || '') && /The co-author is writing in the second section while the first is put back\./.test(K7.coau || '') && !/Second addition\./.test(K7.coau || ''), JSON.stringify(K7).slice(0, 400));
    truthy('a restore that would change the paragraph a co-author is in is refused, naming them', /^Co Author is writing in a paragraph this would change\./.test(K8.ask || '') && !K8.hasGo, JSON.stringify(K8));
    truthy('a restore started while someone else holds the claim stops, naming them, and changes nothing', /^Maria is putting part of this manuscript back, and it has not finished saving\./.test(K9.ask || '') && /The co-author is writing in the second section/.test((R.kPaperHeld || { text: '' }).text), JSON.stringify({ ask: K9.ask, notice: K9.notice }));
    truthy('the whole paper is put back as the named version had it', /^Put back\./.test(K10.notice || '') && !/The co-author is writing/.test(kC.text) && /Hello from the browser\./.test(kC.text) && kC.sections.length === 6, JSON.stringify({ notice: K10.notice, text: kC.text.slice(0, 200) }));
    truthy('…and the list shows the copies kept and the versions named for the restores', kC.versions.filter((v) => v.kind === 'before').length >= 2 && kC.versions.some((v) => v.kind === 'restored' && /^Put .* back from version \d+$/.test(v.label)), JSON.stringify(kC.versions));
    truthy('a mentor reads the versions and is offered no restore', K11.rows && K11.rows.length > 1 && K11.hasRestore === false && K11.hasSave === false, JSON.stringify(K11).slice(0, 300));
    eq('nothing in the panel reported an error', [(K3.err || []).length, (K6.err || []).length, (K10.err || []).length], [0, 0, 0]);
  }

  section('L. V4.122: putting back from an earlier snapshot, where the job keeps no versions');
  const L1 = R.l1 || { buttons: [] }, L2 = R.l2 || {}, lp = R.lPaper || { text: '', snapshots: [], versions: [] }, l0 = R.lPaper0 || { log: 0 };
  truthy('the snapshot offers the same buttons', L1.buttons.indexOf('Put this back as it was') >= 0 && /the snapshot “Old way”/.test(L1.rbox || ''), JSON.stringify(L1).slice(0, 300));
  truthy('the paragraph is put back, and the copy kept first is said to be a snapshot', /^Put back\. The manuscript as it was just before is kept as a snapshot, under Earlier snapshots\.$/.test(L2.notice || ''), JSON.stringify({ notice: L2.notice, ask: L2.ask, err: L2.err }));
  eq('the paper reads as the snapshot did', lp.text.trim(), REAL_TEXT);
  truthy('the copy is there, named for the restore, and holds what was typed since', lp.snapshots.some((n) => /^Before putting a paragraph of “Introduction” back from the snapshot “Old way”$/.test(n)) && lp.versions.length === 0, JSON.stringify(lp.snapshots));
  truthy('the edit log only grew: nothing was deleted, and the saved state was not overwritten', lp.log > l0.log && JSON.stringify(lp.state) === JSON.stringify(l0.state), JSON.stringify({ before: l0.log, after: lp.log, state: lp.state, was: l0.state }));

  section('E. the same steps on the code from before V4.119 (reported)');
  const realOld = await read('p-real-old');
  if (!Object.keys(OLD).length) console.log('  --    skipped: commit ' + OLD_COMMIT + ' is not in this clone');
  else if (!R.eWarm) console.log('  --    the list never showed the paper; the case did not run');
  else {
    const seededOver = R.e && R.e.sections.length === 6;
    console.log('  ' + (seededOver ? 'seen ' : 'note ') + '  the old page showed ' + JSON.stringify(R.e && R.e.sections) + (seededOver ? ' — the template, seeded into an empty document while the real paper sat unread on the server' : ''));
    const wrote = realOld.log - (R.eBefore ? R.eBefore.log : 0);
    console.log('  note   it wrote ' + wrote + ' edit(s) to the real paper once the connection returned');
    const harmed = realOld.sections.join('|') !== 'Introduction' || realOld.text.indexOf(REAL_TEXT) < 0 || realOld.title !== 'A real paper';
    console.log('  note   the real paper afterwards: sections ' + JSON.stringify(realOld.sections) + ', title ' + JSON.stringify(realOld.title) +
      (harmed ? '  ← REPLACED OR DAMAGED' : '  (it survived this time; which side wins is decided by two random client ids)'));
    truthy('the old code does what V4.119 says it does: it seeds over a paper it could not read', seededOver && wrote > 0,
      'the old page did not seed here; the browser-level reasoning behind V4.119 would be wrong');
  }
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('failed: ' + failures.join(' · ')); console.log('\n--- browser log (head) ---\n' + log.split('\n').slice(0, 60).join('\n')); }
try { fs.unlinkSync(OUT); } catch (e) {}
servers.forEach((s) => s.close());
await env.cleanup().catch(() => {});
await adminSdk.app().delete().catch(() => {});
process.exit(fail ? 1 : 0);
