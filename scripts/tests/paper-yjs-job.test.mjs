/* paper-yjs-job.test.mjs — V4.120: the server job that folds a paper's edits.
 * ============================================================================
 * functions/paper-yjs-job-core.js is run as the Cloud Functions run it (Admin
 * SDK, the Yjs the functions install) against the Firestore emulator, and what
 * it writes is then read by the page's own code: rm/js/paper-yjs.js as it is
 * now, as it was in V4.119, and as it was before V4.119 (commit 2d238fe1, the
 * code the phone app carries until its next build). Real firestore.rules for
 * every page; the job itself is the Admin SDK and is not subject to them.
 *
 * What it pins (plan: CodeLog/ClaudesPlan/V4.120_paper_yjs_job.md):
 *    1. every edit in the log is folded, whatever its `seq`; nothing is
 *       deleted until it has been in the saved state for the wait;
 *    2. an edit that commits while the job runs is neither lost nor deleted;
 *    3. the saved state is replaced only if it is the one that was read;
 *    4. one run at a time; a stale lock is taken over;
 *    5. the cap, and coming back for the rest;
 *    6. a state too large is not written, and automatic runs stop;
 *    7. a failure waits longer each time, then stops; a killed run counts;
 *    8. edits an old compaction stranded are held aside, not folded;
 *    9. an edit whose predecessor has not arrived survives being folded;
 *   10. the check that refuses a saved state that lost an edit;
 *   11. the page from before V4.119 reads the job's saved state, and with an
 *       empty log hears a co-author whose clock is slow;
 *   12. a page open during a fold is unchanged by it;
 *   13. the wait before deleting is what keeps a slow loader whole (and what
 *       happens without it), and the page's second read of the saved state;
 *   14. who may ask for the job; 15. the sweep reads flagged papers only;
 *   16. onPaperAuthorSync copies only on change (and once a day), and raises
 *       the flag once;
 *   17. the page asks for the job, and stops asking when it is not there;
 *   18. another writer of the saved state (an admin's restore; the compactor
 *       this replaces, run from git beside the job): the job deletes nothing
 *       it can no longer vouch for;
 *   19. a log under 200 folded edits is never trimmed, so the page from
 *       before V4.119 can still rebuild a paper from the log alone;
 *   20. a reset, a deletion, a lost lock, a failing transaction mid-run;
 *   21. the page's second read when the mark changed under it;
 *   22. the sign-in token a leaving page sends;
 *   23. V4.121: a fold that changes the paper writes a version; who changed which paragraph (a move is not an
 *       edit); a named version; a compile's; a paper that shrank; read back by the page's comparison code;
 *   24. the version step failing, or the run being capped, never costs the fold.
 *
 * Run (same harness as paper-sync-e2e.test.mjs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node paper-yjs-job.test.mjs"
 * ============================================================================ */

// The Admin SDK goes wherever FIRESTORE_EMULATOR_HOST points, and to the real
// project when it is unset. Set it before anything loads: this file never
// leaves the emulator.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8199';
process.env.GCLOUD_PROJECT = 'demo-mcgheelab-paper';

import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import http from 'node:http';
import vm from 'node:vm';
import { setLogLevel } from 'firebase/firestore';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const PID = 'demo-mcgheelab-paper';
const Y = require(ROOT + 'functions/node_modules/yjs');
const adminSdk = require(ROOT + 'functions/node_modules/firebase-admin');
adminSdk.initializeApp({ projectId: PID });
const adb = adminSdk.firestore();
const { FieldValue, Timestamp } = adminSdk.firestore;
const core = require(ROOT + 'functions/paper-yjs-job-core.js');
const authorSync = require(ROOT + 'functions/paper-author-sync.js');
/* V4.121 — versions: the writer the job is given, the page's own comparison code (the copy the functions run), and the
 * repo's tree builder to make papers with sections and paragraphs. */
const versionsMod = require(ROOT + 'functions/paper-version-write.js');
const { Core } = require(ROOT + 'functions/shared/load.js');
const bctx = { window: {}, console, document: {} };
bctx.window.PaperSchemas = { shortId: (p) => p + Math.random().toString(36).slice(2, 10), newValueEntry: (v) => Object.assign({ id: '', key: '', kind: 'text', note: '', value: '', num: null, unit: '', sigfigs: null, inv_id: '', inv_kind: 'item', snapshot: { name: '', vendor: '', catalogue_number: '' }, format: '', refreshed_at: null }, v || {}) };
vm.createContext(bctx);
vm.runInContext(readFileSync(ROOT + 'rm/js/paper-tree-build.js', 'utf8'), bctx);
const Build = bctx.window.PaperTreeBuild;
/* V4.122 — the page's restore, to put back a paragraph from a version the job wrote (section 25). Run in this
 * realm, as a page runs it (a plain object made in a vm context is not one Yjs will store). */
const rwin = {};
for (const f of ['rm/js/paper-version-core.js', 'rm/js/paper-export-bundle.js', 'rm/js/paper-restore.js']) new Function('window', readFileSync(ROOT + f, 'utf8')).call(rwin, rwin);
const Restore = rwin.PaperRestore;

const SOURCE = readFileSync(ROOT + 'rm/js/paper-yjs.js', 'utf8');
const gitShow = (rev) => { try { return execSync('git show ' + rev + ':rm/js/paper-yjs.js', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return ''; } };
const LEGACY = gitShow('2d238fe1');      // before V4.119
const V4119 = gitShow('0b604220');       // V4.119

const env = await initializeTestEnvironment({
  projectId: PID,
  firestore: { rules: readFileSync(process.env.PAPER_RULES || (ROOT + 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8199 },
});

/* ── reporting ── */
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;       // ONLY=4,13 runs those sections
const want = (n) => !ONLY || ONLY.indexOf(String(n)) >= 0;
let pass = 0, fail = 0;
const failures = [];
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); failures.push(name); fail++; }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function section(t) { const n = /^(\d+)\./.exec(t); if (n && !want(n[1])) return; console.log('\n── ' + t + ' ──'); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  const t0 = Date.now();
  for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(40); }
}
const quietWarn = console.warn, quietInfo = console.info;
console.warn = () => {}; console.info = () => {};

/* ── the job, with a clock the test moves ── */
let skew = 0;
const now = () => Date.now() + skew;
const MIN = 60000;
const quiet = { log() {}, warn() {}, error() {} };
/* trimAt: 0 here (no threshold), so that the sections about deleting need only a handful of edits; section 19 pins the real one. */
/* The job as deployed: it is always given the version writer (V4.121), so every section below runs with it. */
const jobEnv = (cfg, hooks) => ({ db: adb, Y, FieldValue, now, log: quiet, cfg: Object.assign({ trimAt: 0 }, cfg || {}), hooks: hooks || null, versions: versionsMod });
const noVersions = (cfg, hooks) => { const e = jobEnv(cfg, hooks); e.versions = null; return e; };   // a function from before V4.121
const vEnv = jobEnv;
const run = (P, reason, cfg, hooks, opts) => core.runJob(jobEnv(cfg, hooks), P, Object.assign({ reason: reason || 'sweep' }, opts || {}));

/* ── what the server holds ── */
const pad = (n) => String(n).padStart(16, '0');
const b64 = (u8) => Buffer.from(u8).toString('base64');
const stateOf = async (P) => { const s = await adb.doc(`papers/${P}/yjs_snapshot/state`).get(); return s.exists ? s.data() : null; };
const textOf = (st) => { const d = new Y.Doc(); if (st && st.stateBase64) Y.applyUpdate(d, Buffer.from(st.stateBase64, 'base64')); return d.getText('probe').toString(); };
const jobOf = async (P) => { const s = await adb.doc(`papers/${P}/yjs_control/job`).get(); return s.exists ? s.data() : null; };
const paperOf = async (P) => { const s = await adb.doc(`papers/${P}`).get(); return s.exists ? s.data() : null; };
const logIds = async (P) => (await adb.collection(`papers/${P}/yjs_updates`).get()).docs.map((d) => d.id).sort();
async function seedPaper(P, mirror) {
  for (const u of ['lead', 'coau', 'third', 'mentor', 'other']) await adb.doc('users/' + u).set({ role: 'editor' });
  await adb.doc('users/boss').set({ role: 'admin' });
  await adb.doc('projects/' + P).set({ type: 'paper', title: P, status: 'drafting', lead_author_uid: 'lead', coauthor_uids: ['coau', 'third'] });
  await adb.doc('papers/' + P).set(Object.assign({ authorUids: ['lead', 'coau', 'third'], mentorUids: ['mentor'], title: P, status: 'drafting', is_library_entry: false, checkedOutByUid: null }, mirror || {}));
}
/* A writer whose every insert is one edit. */
function writer(base) {
  const d = new Y.Doc(); if (base) Y.applyUpdate(d, base);
  const ups = []; d.on('update', (u) => ups.push(u));
  const t = d.getText('probe');
  return { d, text: () => t.toString(), type(s) { const n = ups.length; t.insert(t.length, s); return ups[n]; }, erase(i, n) { const k = ups.length; t.delete(i, n); return ups[k]; } };
}
let seqN = 0;
/* An edit in the log. `clock`: how far the writer's clock is from the server's (its seq); `ts`: an explicit commit time. */
async function putEdit(P, bytes, o) {
  o = o || {};
  const seq = o.seq || (pad(Date.now() + (o.clock || 0)) + '-tt-' + String(++seqN).padStart(6, '0'));
  await adb.doc(`papers/${P}/yjs_updates/${seq}`).set({ bytes: b64(bytes), seq, originId: 'test', authorUid: o.uid || 'lead', ts: o.ts || FieldValue.serverTimestamp() });
  return seq;
}

/* A paper as the old compactor left it: a saved state with a real mark written an hour ago, and three edits in the
 * log: one STRANDED below the mark long before it, one RECENT below the mark but committed as it was written, one ABOVE. */
async function markedPaper(P) {
  await seedPaper(P);
  const base = new Y.Doc(); base.getText('probe').insert(0, 'BASE ');
  const baseBytes = Y.encodeStateAsUpdate(base);
  const hourAgo = Date.now() - 60 * MIN;
  const mark = pad(hourAgo) + '-cc-compac';
  await adb.doc(`papers/${P}/yjs_snapshot/state`).set({ stateBase64: b64(baseBytes), seq: mark, savedAt: Timestamp.fromMillis(hourAgo), savedBy: 'compactor', compactedFrom: 240 });
  const below = (n) => pad(hourAgo - n * MIN) + '-gh-ghost' + n;
  const sId = await putEdit(P, writer(baseBytes).type('STRANDED '), { seq: below(30), ts: Timestamp.fromMillis(hourAgo - 20 * MIN) });
  await putEdit(P, writer(baseBytes).type('RECENT '), { seq: below(5), ts: Timestamp.fromMillis(hourAgo - 2 * MIN) });
  await putEdit(P, writer(baseBytes).type('ABOVE '));
  return { mark, sId };
}

/* ── the browser shell (as paper-sync-e2e.test.mjs) ── */
function makeDocument() {
  const L = {};
  return {
    visibilityState: 'visible',
    addEventListener(t, f) { (L[t] = L[t] || []).push(f); },
    removeEventListener(t, f) { L[t] = (L[t] || []).filter((x) => x !== f); },
    fire(t) { (L[t] || []).slice().forEach((f) => { try { f({ type: t }); } catch (e) {} }); },
  };
}
const TIMING = { throttle: 30, heartbeat: 250, presenceIdle: 60000, retryBase: 60, refusedRetry: 250, snapshotWait: 4000, disconnectWait: 5000, jobOpenDelay: 40, jobLeaveEvery: 0, jobOffAfterFail: 60000 };
const OPEN = [];
/* One device. o: { source, wrapDb, token (the user can mint a sign-in token), fetch, storage } */
function device(uid, o) {
  o = o || {};
  let db = env.authenticatedContext(uid).firestore();
  if (o.wrapDb) db = o.wrapDb(db);
  const document = makeDocument();
  const window = { __Y: Y, addEventListener() {}, removeEventListener() {} };
  if (o.fetch) window.fetch = o.fetch;
  if (o.storage) window.localStorage = o.storage;
  const user = { uid, email: uid + '@test.lab' };
  if (o.getIdToken) user.getIdToken = o.getIdToken;
  else if (o.token) user.getIdToken = async () => 'tok-' + uid;
  const firebridge = { db: () => db, getUser: () => user, getProfile: () => ({ name: uid }) };
  const api = { invalidate: async () => {} };
  let src = o.source || SOURCE;
  if (!/useYjs/.test(src)) src = src.replace('import(YJS_CDN)', 'Promise.resolve(window.__Y)');
  new Function('window', 'firebase', 'firebridge', 'api', 'document', 'navigator', src)
    .call(window, window, firebase, firebridge, api, document, {});
  const PY = window.PaperYjs;
  if (PY.useYjs) PY.useYjs(Y);
  return {
    uid, document, PY,
    async open(P, opts) {
      const conn = await PY.connect(P, Object.assign({ timing: TIMING, touchActivity: false, jobUrl: '' }, opts || {}));
      OPEN.push(conn); return conn;
    },
  };
}
const probe = (conn) => conn.yDoc.getText('probe').toString();
/* Holds every read of one paper's edit log until release() — a slow connection between a loader's two reads. */
function gateLog(P) {
  let release; const gate = new Promise((r) => { release = r; });
  const wrapQuery = (q) => new Proxy(q, { get(t, k) {
    if (k === 'get') return (...a) => gate.then(() => t.get(...a));
    if (k === 'where' || k === 'orderBy' || k === 'limit' || k === 'startAfter') return (...a) => wrapQuery(t[k](...a));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const wrapDoc = (ref) => new Proxy(ref, { get(t, k) {
    if (k === 'collection') return (n) => (n === 'yjs_updates' && t.path === 'papers/' + P ? wrapQuery(t.collection(n)) : t.collection(n));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const wrapCol = (col) => new Proxy(col, { get(t, k) {
    if (k === 'doc') return (id) => wrapDoc(id === undefined ? t.doc() : t.doc(id));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const wrapDb = (db) => new Proxy(db, { get(t, k) {
    if (k === 'collection') return (n) => (n === 'papers' ? wrapCol(t.collection(n)) : t.collection(n));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  return { wrapDb, release: () => release() };
}

console.log('\n(functions/paper-yjs-job-core.js on Yjs ' + require(ROOT + 'functions/node_modules/yjs/package.json').version + ')');
if (!LEGACY || !V4119) console.log('(git history not available: the old-page cases are skipped)');

/* ════════ 1. fold everything; delete nothing until the wait is over ════════ */
section('1. every edit is folded, whatever its seq; nothing is deleted before the wait');
if (want(1)) {
  const P = 'j-fold'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 6; i++) await putEdit(P, w.type('e' + i + ' '), { clock: -i * MIN });   // later commits carry EARLIER seqs
  const r = await run(P);
  eq('six edits folded', r.folded, 6);
  const st = await stateOf(P);
  eq('the saved state reads as the writer wrote it', textOf(st), w.text());
  eq('its mark sorts below every seq', st.seq, '0');
  eq('it names its writer', st.savedBy, 'paper-yjs-job');
  eq('the log is untouched', (await logIds(P)).length, 6);
  const j = await jobOf(P);
  eq('the six ids are remembered for a later run', j.folds.length === 1 && j.folds[0].ids.length, 6);
  truthy('…with the chain id the saved state carries', !!st.chain && j.folds[0].chain === st.chain, JSON.stringify({ state: st.chain, record: j.folds[0].chain }));
  eq('the lock is released', j.lockAt, 0);
  eq('the paper stays flagged: a delete is owed', (await paperOf(P)).yjsDirty, true);

  eq('an automatic run before the wait is over does not start', (await run(P)).skipped, 'waiting');
  const r3 = await run(P, 'now');
  eq('a person\'s run inside the wait deletes nothing', [r3.deleted, r3.folded, (await logIds(P)).length], [0, 0, 6]);

  const late = await putEdit(P, w.type('late '));
  skew += 16 * MIN;
  const r4 = await run(P);
  eq('after the wait: the six are deleted, the new one folded', [r4.deleted, r4.folded], [6, 1]);
  eq('only the new one is left in the log', await logIds(P), [late]);
  eq('the saved state has everything', textOf(await stateOf(P)), w.text());
  skew += 16 * MIN;
  const r5 = await run(P);
  eq('the last one is deleted in its turn', [r5.deleted, r5.folded, (await logIds(P)).length], [1, 0, 0]);
  eq('nothing is owed: the flag is clear', (await paperOf(P)).yjsDirty, false);
  eq('and no ids are kept', (await jobOf(P)).folds.length, 0);
  skew += 3 * MIN;
  const before = (await stateOf(P)).savedAt.toMillis();
  const r6 = await run(P);
  eq('a run with nothing to do writes no saved state', [r6.folded, r6.deleted, (await stateOf(P)).savedAt.toMillis() === before], [0, 0, true]);
}

/* ════════ 2. an edit that commits during the run ════════ */
section('2. an edit that commits while the job runs');
if (want(2)) {
  const P = 'j-during'; await seedPaper(P);
  const w = writer();
  await putEdit(P, w.type('one ')); await putEdit(P, w.type('two '));
  let lateSeq = '';
  const r = await run(P, 'sweep', null, { beforeStateWrite: async () => { lateSeq = await putEdit(P, w.type('DURING ')); } });
  eq('the two it read are folded', r.folded, 2);
  truthy('the one that arrived is not in this saved state', !/DURING/.test(textOf(await stateOf(P))));
  truthy('and is not marked for deletion', (await jobOf(P)).folds[0].ids.indexOf(lateSeq) < 0);
  skew += 16 * MIN;
  const r2 = await run(P);
  eq('next run: the two are deleted, the late one folded', [r2.deleted, r2.folded], [2, 1]);
  eq('it is in the saved state', textOf(await stateOf(P)), w.text());
  eq('and still in the log until its own wait is over', await logIds(P), [lateSeq]);
}

/* ════════ 3. the saved state is replaced only if it is the one that was read ════════ */
section('3. someone else writes the saved state during the run');
if (want(3)) {
  const P = 'j-race'; await seedPaper(P);
  const w = writer(); await putEdit(P, w.type('typed '));
  const restore = new Y.Doc(); restore.getText('probe').insert(0, 'RESTORED ');
  const writeRestore = () => adb.doc(`papers/${P}/yjs_snapshot/state`).set({ stateBase64: b64(Y.encodeStateAsUpdate(restore)), seq: '', savedAt: FieldValue.serverTimestamp(), savedBy: 'boss', fromSnapshot: 'v1' });
  const r = await run(P, 'sweep', null, { beforeStateWrite: writeRestore });
  truthy('no saved state at the read, one at the write: the job stands down', r.lostRace === 'state-changed' && r.folded === 0, JSON.stringify(r));
  eq('the other writer\'s state stands', (await stateOf(P)).savedBy, 'boss');
  eq('nothing is marked for deletion', ((await jobOf(P)).folds || []).length, 0);
  skew += 2 * MIN;
  restore.getText('probe').insert(0, 'AGAIN ');
  const r2 = await run(P, 'sweep', null, { beforeStateWrite: writeRestore });
  truthy('a saved state changed between the read and the write: the job stands down', r2.lostRace === 'state-changed' && r2.folded === 0, JSON.stringify(r2));
  eq('the newer one stands', textOf(await stateOf(P)), 'AGAIN RESTORED ');
  skew += 2 * MIN;
  const r3 = await run(P);
  eq('the next run folds onto it', r3.folded, 1);
  const st = await stateOf(P);
  truthy('with both the restore and the edit', /AGAIN RESTORED/.test(textOf(st)) && /typed/.test(textOf(st)), textOf(st));
  truthy('and the restore\'s label is gone from a state that is no longer it', st.fromSnapshot === undefined && st.savedBy === 'paper-yjs-job', JSON.stringify({ f: st.fromSnapshot, by: st.savedBy }));
}

/* ════════ 4. one run at a time ════════ */
section('4. the lock');
if (want(4)) {
  const P = 'j-lock'; await seedPaper(P);
  const w = writer(); await putEdit(P, w.type('x '));
  const slow = run(P, 'sweep', null, { afterRead: () => sleep(500) });
  await sleep(150);
  const second = await run(P, 'now');
  eq('a second run, even one a person asked for, does not start', second.skipped, 'locked');
  eq('the first finishes', (await slow).folded, 1);
  const P2 = 'j-lock-stale'; await seedPaper(P2);
  await putEdit(P2, writer().type('y '));
  await adb.doc(`papers/${P2}/yjs_control/job`).set({ v: 1, lockAt: now() - 11 * MIN, lockBy: 'dead', fails: 1, notBefore: 0 });
  eq('a lock eleven minutes old (its run died) is taken over', (await run(P2)).folded, 1);
  // Two runs started in the same instant. Whichever takes the lock holds it for three seconds, longer than any
  // retry of the other's transaction, so the other must find it held; and the two are never inside at once.
  const P3 = 'j-lock-both'; await seedPaper(P3);
  await putEdit(P3, writer().type('z '));
  let inside = 0, most = 0;
  const hold = { afterRead: async () => { inside++; most = Math.max(most, inside); await sleep(3000); inside--; } };
  const two = await Promise.all([run(P3, 'now', null, hold), run(P3, 'now', null, hold)]);
  eq('two runs started in the same instant: one folds, the other is turned away', two.map((x) => x.skipped || ('folded ' + x.folded)).sort(), ['folded 1', 'locked']);
  eq('…and they were never both inside', most, 1);
}

/* ════════ 5. the cap ════════ */
section('5. more edits than one run takes');
if (want(5)) {
  const P = 'j-cap'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 12; i++) await putEdit(P, w.type(i + ' '));
  const cfg = { capEdits: 5 };
  const r1 = await run(P, 'sweep', cfg);
  eq('the first run takes five, the oldest', [r1.folded, r1.more], [5, true]);
  eq('…in the order they were committed', textOf(await stateOf(P)), '0 1 2 3 4 ');
  eq('the paper stays flagged', (await paperOf(P)).yjsDirty, true);
  truthy('and may be run again within about a minute', (await jobOf(P)).notBefore - now() <= MIN + 1000);
  const r2 = await run(P, 'now', cfg);
  const r3 = await run(P, 'now', cfg);
  eq('two more runs take the rest', [r2.folded, r3.folded, r3.more], [5, 2, false]);
  eq('all twelve are in the saved state', textOf(await stateOf(P)), w.text());
  skew += 16 * MIN;
  eq('and are deleted together after the wait', (await run(P, 'sweep', cfg)).deleted, 12);
  eq('the log is empty', (await logIds(P)).length, 0);
}

/* ════════ 6. the size guard ════════ */
section('6. a saved state too large to store');
if (want(6)) {
  const P = 'j-big'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 4; i++) await putEdit(P, w.type('a long enough line of text, number ' + i + '. '));
  const r = await run(P, 'sweep', { maxStateChars: 120 });
  eq('the run stops and says why', r.stuck, 'too-big');
  eq('no saved state is written', await stateOf(P), null);
  eq('no edit is deleted or marked', [(await logIds(P)).length, ((await jobOf(P)).folds || []).length], [4, 0]);
  const p = await paperOf(P);
  eq('the paper is marked, and no longer flagged for the sweep', [p.yjsStuck, p.yjsDirty], ['too-big', false]);
  skew += 60 * MIN;
  eq('automatic runs do not start again', (await run(P, 'sweep', { maxStateChars: 120 }, null, { dirty: true })).skipped, 'stuck');
  const r2 = await run(P, 'now');
  eq('a person\'s run, once it fits, folds it', r2.folded, 4);
  const p2 = await paperOf(P), j2 = await jobOf(P);
  eq('and clears the mark', [p2.yjsStuck, j2.stuck, j2.fails], [undefined, undefined, 0]);
}

/* ════════ 7. failure ════════ */
section('7. a failure waits longer each time, then stops');
if (want(7)) {
  const P = 'j-fail'; await seedPaper(P);
  const w = writer(); await putEdit(P, w.type('kept '));
  const boom = { afterRead: async () => { throw new Error('boom'); } };
  const waits = [];
  let last = null;
  for (let i = 0; i < 5; i++) {
    last = await run(P, 'sweep', null, boom);
    const j = await jobOf(P);
    waits.push(Math.round((j.notBefore - now()) / MIN));
    if (i === 0) {
      eq('the failure is recorded, the lock released', [last.error, j.fails, j.lockAt], ['boom', 1, 0]);
      eq('the paper is flagged again for the sweep', (await paperOf(P)).yjsDirty, true);
      eq('and an automatic run before the wait is over does not start', (await run(P)).skipped, 'waiting');
    }
    skew += (waits[i] + 1) * MIN;
  }
  eq('the waits double: 15, 30, 60, 120, 240 minutes', waits, [15, 30, 60, 120, 240]);
  const j = await jobOf(P), p = await paperOf(P);
  eq('after five in a row the paper is marked stuck and unflagged', [j.stuck, p.yjsStuck, p.yjsDirty], ['failed', 'failed', false]);
  eq('automatic runs stop', (await run(P)).skipped, 'stuck');
  eq('nothing was lost meanwhile', [(await logIds(P)).length, await stateOf(P)], [1, null]);
  const r = await run(P, 'now');
  const j2 = await jobOf(P), p2 = await paperOf(P);
  eq('a person\'s run succeeds and clears it', [r.folded, j2.fails, j2.stuck, p2.yjsStuck], [1, 0, undefined, undefined]);

  const P2 = 'j-killed'; await seedPaper(P2, { yjsDirty: true });
  await putEdit(P2, writer().type('z '));
  // a run that is killed (memory, time) writes nothing at the end: only what the lock transaction stamped is there
  await adb.doc(`papers/${P2}/yjs_control/job`).set({ v: 1, lockAt: now() - 20 * MIN, lockBy: 'dead', fails: 5, notBefore: now() - MIN });
  const rk = await run(P2, 'sweep', null, null, { dirty: true });
  eq('five killed runs count as five failures: automatic runs stop', rk.skipped, 'stuck');
  const pk = await paperOf(P2);
  eq('and the sweep stops visiting', [pk.yjsDirty, pk.yjsStuck], [false, 'failed']);
}

/* ════════ 8. edits an old compaction stranded ════════ */
section('8. taking over a paper the old compactor left a mark on');
if (want(8)) {
  const P = 'j-takeover'; const m = await markedPaper(P);
  const mark = m.mark, sId = m.sId;
  const pageBefore = await device('lead').open(P);
  truthy('the page (V4.120) shows the two it should and holds the stranded one', /RECENT/.test(probe(pageBefore)) && /ABOVE/.test(probe(pageBefore)) && !/STRANDED/.test(probe(pageBefore)) && pageBefore.heldCount === 1, probe(pageBefore) + ' held ' + pageBefore.heldCount);
  const r = await run(P);
  eq('the job folds the same two and holds the same one', [r.folded, r.held], [2, 1]);
  const st = await stateOf(P);
  truthy('the saved state has what the page showed, no more', /BASE/.test(textOf(st)) && /RECENT/.test(textOf(st)) && /ABOVE/.test(textOf(st)) && !/STRANDED/.test(textOf(st)), textOf(st));
  eq('the compactor\'s mark and count are gone', [st.seq, st.compactedFrom], ['0', undefined]);
  const heldDocs = (await adb.collection(`papers/${P}/yjs_held`).get()).docs;
  eq('the stranded edit is kept whole, out of the log', [heldDocs.length, heldDocs[0] && heldDocs[0].id, heldDocs[0] && heldDocs[0].data().heldMark, (await logIds(P)).indexOf(sId)], [1, sId, mark, -1]);
  truthy('…with its bytes', heldDocs[0] && Buffer.from(heldDocs[0].data().bytes, 'base64').length > 0);
  const pageAfter = await device('coau').open(P);
  eq('a page that opens afterwards shows the same text, and holds nothing', [probe(pageAfter).split(' ').sort().join(' '), pageAfter.heldCount], [probe(pageBefore).split(' ').sort().join(' '), 0]);
  if (V4119) {
    const p19 = await device('third', { source: V4119 }).open(P);
    eq('so does a page on V4.119', [probe(p19).split(' ').sort().join(' '), p19.heldCount], [probe(pageBefore).split(' ').sort().join(' '), 0]);
  }
}

/* ════════ 9. an edit whose predecessor has not arrived ════════ */
section('9. an edit that arrives before the one it follows');
if (want(9)) {
  const P = 'j-pending'; await seedPaper(P);
  const w = writer();
  const one = w.type('ONE '), two = w.type('TWO ');
  const twoId = await putEdit(P, two);                        // the second reaches the log first
  const r = await run(P);
  eq('it is folded', r.folded, 1);
  eq('it cannot show yet', textOf(await stateOf(P)), '');
  skew += 16 * MIN;
  eq('it is deleted from the log after the wait', [(await run(P)).deleted, (await logIds(P)).indexOf(twoId)], [1, -1]);
  await putEdit(P, one);                                       // the first arrives at last
  skew += 3 * MIN;
  eq('the one it follows is folded', (await run(P)).folded, 1);
  eq('and both show: the saved state had kept the early one', textOf(await stateOf(P)), 'ONE TWO ');
}

/* ════════ 10. the check before writing ════════ */
section('10. a saved state that lost an edit is refused');
if (want(10)) {
  const w = writer();
  const a = w.type('A '), b = w.type('B '), del = w.erase(0, 2);
  const full = Y.encodeStateAsUpdate(w.d);
  const only = (ups) => { const d = new Y.Doc(); ups.forEach((u) => Y.applyUpdate(d, u)); return Y.encodeStateAsUpdate(d); };
  const items = [a, b, del].map((u) => ({ b64: b64(u) }));
  const throws = (fn) => { try { fn(); return false; } catch (e) { return /self-check/.test(e.message); } };
  truthy('a state holding all three passes', !throws(() => core.selfCheck(Y, full, '', items)));
  truthy('a state missing an insert is refused', throws(() => core.selfCheck(Y, only([a, del]), '', items)));
  truthy('a state missing a deletion is refused', throws(() => core.selfCheck(Y, only([a, b]), '', items)));
  truthy('a state missing what the old saved state held is refused', throws(() => core.selfCheck(Y, only([b]), b64(only([a])), [{ b64: b64(b) }])));
  const early = writer(); early.type('X '); const second = early.type('Y ');
  truthy('an edit still waiting for its predecessor passes (it is carried, not lost)', !throws(() => core.selfCheck(Y, only([second]), '', [{ b64: b64(second) }])));
  // and the whole run: a Yjs that drops the last edit from what it encodes
  const P = 'j-check'; await seedPaper(P);
  const w2 = writer(); const first = w2.type('first '); await putEdit(P, first); await putEdit(P, w2.type('second '));
  const lossy = Object.assign({}, Y, { encodeStateAsUpdate: () => only([first]) });
  const r = await core.runJob({ db: adb, Y: lossy, FieldValue, now, log: quiet }, P, { reason: 'sweep' });
  truthy('a run whose state lost an edit fails', /self-check/.test(r.error || ''), JSON.stringify(r));
  eq('and writes nothing, marks nothing', [await stateOf(P), ((await jobOf(P)).folds || []).length, (await logIds(P)).length], [null, 0, 2]);
}

/* ════════ 11. the page from before V4.119 ════════ */
if (LEGACY && want(11)) {
  section('11. the page from before V4.119 (the phone app until its next build)');
  const P = 'j-legacy'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 3; i++) await putEdit(P, w.type('w' + i + ' '));
  await run(P);
  const a = await device('lead', { source: LEGACY }).open(P);
  eq('reads the job\'s saved state while the folded edits are still in the log', probe(a), w.text());
  skew += 16 * MIN; await run(P);
  eq('(the log is now empty)', (await logIds(P)).length, 0);
  const b = await device('coau', { source: LEGACY }).open(P);
  eq('reads it with an empty log', probe(b), w.text());
  await putEdit(P, w.type('SLOW '), { clock: -60 * MIN });    // a co-author whose clock is an hour slow
  truthy('and hears a co-author whose clock is an hour slow', await until(() => /SLOW/.test(probe(b)), 2500), probe(b));

  // why '0' and not '': the same, against a saved state with no mark (what an admin's restore writes)
  const P2 = 'j-legacy-nomark'; await seedPaper(P2);
  const w2 = writer(); w2.type('base ');
  await adb.doc(`papers/${P2}/yjs_snapshot/state`).set({ stateBase64: b64(Y.encodeStateAsUpdate(w2.d)), seq: '', savedAt: FieldValue.serverTimestamp(), savedBy: 'boss' });
  const c = await device('lead', { source: LEGACY }).open(P2);
  await putEdit(P2, w2.type('SLOW '), { clock: -60 * MIN });
  await sleep(1200);
  truthy('(with no mark at all, the old page listens above its own clock and misses that co-author)', !/SLOW/.test(probe(c)), probe(c));
}

/* ════════ 12. a page that is open during a fold ════════ */
section('12. a page that is open while the job folds');
if (want(12)) {
  const P = 'j-open'; await seedPaper(P);
  const a = await device('lead').open(P);
  a.yDoc.getText('probe').insert(0, 'typed here ');
  await a.flush(3000);
  await until(async () => (await logIds(P)).length >= 1, 3000);
  const r = await run(P);
  truthy('the job folds what the page wrote', r.folded >= 1, JSON.stringify(r));
  await sleep(500);
  eq('the page\'s text is unchanged by the new saved state', probe(a), 'typed here ');
  a.yDoc.getText('probe').insert(0, 'and more ');
  await a.flush(3000);
  const b = await device('coau').open(P);
  eq('a second page opens on saved state plus log, with nothing twice', probe(b), 'and more typed here ');
  eq('nothing is held back, and it counts as a paper with history', [b.heldCount, b.hadHistory], [0, true]);
  skew += 16 * MIN; await run(P);
  await sleep(400);
  eq('after the folded edits are deleted, both pages still agree', [probe(a), probe(b)], ['and more typed here ', 'and more typed here ']);
  b.yDoc.getText('probe').insert(0, 'B ');
  truthy('and still hear each other', await until(() => /^B /.test(probe(a)), 3000), probe(a));
}

/* ════════ 13. the wait before deleting ════════ */
section('13. a loader that is slow between its two reads');
if (want(13)) {
  const NOWAIT = { graceMs: 0, trimAt: 0 };       // delete as soon as folded: what the compactor did
  const setup = async (P) => { await seedPaper(P); const w = writer(); for (let i = 0; i < 4; i++) await putEdit(P, w.type('s' + i + ' ')); return w; };
  if (LEGACY) {
    const P = 'j-slow-legacy'; const w = await setup(P);
    const g = gateLog(P);
    const opening = device('lead', { source: LEGACY, wrapDb: g.wrapDb }).open(P);   // reads "no saved state", then waits on the log
    await sleep(400);
    await run(P);
    g.release();
    eq('the old page, with the job: the log is still there, the paper is whole', probe(await opening), w.text());

    const P2 = 'j-slow-legacy-nowait'; await setup(P2);
    const g2 = gateLog(P2);
    const opening2 = device('lead', { source: LEGACY, wrapDb: g2.wrapDb }).open(P2);
    await sleep(400);
    await run(P2, 'sweep', NOWAIT); await run(P2, 'now', NOWAIT);
    g2.release();
    eq('(the old page, had the edits been deleted at once: an empty paper, which it would then seed)', probe(await opening2), '');
  }
  const P3 = 'j-slow-now'; const w3 = await setup(P3);
  const g3 = gateLog(P3);
  const opening3 = device('lead', { wrapDb: g3.wrapDb }).open(P3);
  await sleep(400);
  await run(P3, 'sweep', NOWAIT); await run(P3, 'now', NOWAIT);
  eq('(the log really was emptied under it)', (await logIds(P3)).length, 0);
  g3.release();
  const c3 = await opening3;
  eq('this page, even then: its second read of the saved state makes it whole', probe(c3), w3.text());
  eq('and it knows the paper has history, so it will not seed it', [c3.hadHistory, c3.serverConfirmed], [true, true]);
}

/* ════════ 14. who may ask ════════ */
section('14. the HTTPS entry');
if (want(14)) {
  const P = 'j-http'; await seedPaper(P);
  await adb.doc('papers/lib-row').set({ title: 'A library paper', authorUids: ['lead'] });   // the library's rows live in `papers` too
  await putEdit(P, writer().type('h '));
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad token'); return { uid: m[1] }; };
  const call = (uid, body, method) => core.handleRequest(Object.assign(jobEnv(), { verifyIdToken }),
    { method: method || 'POST', authorization: uid ? 'Bearer tok-' + uid : '', body });
  eq('GET is a health probe', (await call(null, null, 'GET')).status, 200);
  eq('no token', (await call(null, { paperId: P })).status, 401);
  eq('a token that does not verify', (await core.handleRequest(Object.assign(jobEnv(), { verifyIdToken }), { method: 'POST', authorization: 'Bearer nonsense', body: { paperId: P } })).status, 401);
  eq('no paper id', (await call('lead', {})).status, 400);
  eq('a path for a paper id', (await call('lead', { paperId: 'a/b' })).status, 400);
  eq('a paper that does not exist', (await call('lead', { paperId: 'nope' })).status, 404);
  eq('a library row is not a builder paper', (await call('lead', { paperId: 'lib-row' })).status, 404);
  eq('a lab member not on the paper', (await call('other', { paperId: P, reason: 'open' })).status, 403);
  eq('a mentor may not force a run', (await call('mentor', { paperId: P, reason: 'now' })).status, 403);
  eq('nothing has run yet', await jobOf(P), null);
  const m = await call('mentor', { paperId: P, reason: 'open' });
  eq('a mentor\'s open may start one', [m.status, m.json.folded], [200, 1]);
  const a = await call('coau', { paperId: P, reason: 'leave' });
  eq('an author asking again inside the wait is told so, cheaply', [a.status, a.json.skipped], [200, 'waiting']);
  const f = await call('coau', { paperId: P, reason: 'now' });
  eq('an author may force a run', [f.status, f.json.ok, f.json.skipped], [200, true, undefined]);
  eq('an admin may too', (await call('boss', { paperId: P, reason: 'now' })).status, 200);
  eq('the flag is raised by a run that owes a delete, though the caller found it clear', (await paperOf(P)).yjsDirty, true);
}

/* ════════ 15. the sweep ════════ */
section('15. the sweep visits flagged papers and no others');
if (want(15)) {
  for (const d of (await adb.collection('papers').where('yjsDirty', '==', true).get()).docs) await d.ref.update({ yjsDirty: false });
  await seedPaper('s-flagged', { yjsDirty: true }); await seedPaper('s-quiet'); await seedPaper('s-flagged-empty', { yjsDirty: true });
  const wa = writer(), wb = writer();
  await putEdit('s-flagged', wa.type('fold me ')); await putEdit('s-quiet', wb.type('not yet '));
  const r = await core.sweep(jobEnv());
  eq('two papers are flagged, two are run', [r.flagged, r.ran], [2, 2]);
  eq('the flagged paper is folded', textOf(await stateOf('s-flagged')), 'fold me ');
  eq('the flagged paper with nothing to fold is unflagged', (await paperOf('s-flagged-empty')).yjsDirty, false);
  eq('the unflagged paper is not touched: no saved state, no job record', [await stateOf('s-quiet'), await jobOf('s-quiet')], [null, null]);
  eq('the library row is not touched', (await adb.collection('papers/lib-row/yjs_control').get()).size, 0);
  const r2 = await core.sweep(jobEnv());
  eq('the next sweep finds one (it owes a delete) and waits', [r2.flagged, r2.results[0].skipped], [1, 'waiting']);
  skew += 16 * MIN;
  const r3 = await core.sweep(jobEnv());
  eq('after the wait it deletes, and the paper is unflagged', [r3.results[0].deleted, (await paperOf('s-flagged')).yjsDirty], [1, false]);
  eq('then nothing is flagged', (await core.sweep(jobEnv())).flagged, 0);
}

/* ════════ 16. onPaperAuthorSync ════════ */
section('16. onPaperAuthorSync copies only on change, and raises the flag once');
if (want(16)) {
  const P = 'a-sync';
  let userReads = 0;
  const counting = new Proxy(adb, { get(t, k) {
    if (k === 'collection') return (n) => { if (n === 'users') userReads++; return t.collection(n); };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const sync = (before, after) => authorSync._onProjectWrite(counting, P, before, after);
  await adb.doc('users/lead').set({ role: 'editor', mentor_uids: ['mentor'] });
  await adb.doc('users/coau').set({ role: 'editor' });
  const t1 = Timestamp.fromMillis(Date.now() - 20 * MIN), t2 = Timestamp.fromMillis(Date.now() - 10 * MIN), t3 = Timestamp.now();
  const row = { type: 'paper', title: 'Sync', status: 'drafting', lead_author_uid: 'lead', coauthor_uids: ['coau'], updatedAt: t1 };
  eq('a new paper is copied', await sync(undefined, row), 'copied');
  let m = await paperOf(P);
  eq('…authors, mentors, and flagged for the sweep', [m.authorUids, m.mentorUids, m.is_library_entry, m.yjsDirty], [['lead', 'coau'], ['mentor'], false, true]);
  const stamp = m.updatedAt.toMillis();
  userReads = 0;
  eq('an activity touch while flagged: nothing to do', await sync(row, Object.assign({}, row, { updatedAt: t2 })), 'unchanged');
  m = await paperOf(P);
  eq('…no profile is read, and the copy is not rewritten', [userReads, m.updatedAt.toMillis() === stamp], [0, true]);
  await adb.doc('papers/' + P).update({ yjsDirty: false });                 // the job ran
  eq('the next touch raises the flag', await sync(Object.assign({}, row, { updatedAt: t2 }), Object.assign({}, row, { updatedAt: t3 })), 'flagged');
  eq('…with one write and no profile read', [(await paperOf(P)).yjsDirty, userReads], [true, 0]);
  truthy('…and the copy\'s time moves with it (the papers lists sort on it)', (await paperOf(P)).updatedAt.toMillis() > stamp);
  await adb.doc('papers/' + P).update({ yjsDirty: false });
  eq('a write that moves nothing (a retried trigger) does not raise it', await sync(row, row), 'unchanged');
  eq('…the flag stays clear', (await paperOf(P)).yjsDirty, false);
  await adb.doc('papers/' + P).update({ yjsStuck: 'too-big' });
  eq('a paper the job has given up on is not flagged by a touch', [await sync(row, Object.assign({}, row, { updatedAt: t3 })), (await paperOf(P)).yjsDirty], ['unchanged', false]);
  await adb.doc('papers/' + P).update({ yjsStuck: FieldValue.delete() });
  // the copy is trusted for a day, counted from the last FULL copy: after that a touch makes it again, which is what
  // repairs a mentor list gone stale. The flag write moves `updatedAt`; it must not restart the day.
  await adb.doc('users/lead').set({ role: 'editor', mentor_uids: [] });
  const ago = (h) => Timestamp.fromMillis(Date.now() - h * 60 * MIN);
  await adb.doc('papers/' + P).update({ copiedAt: ago(23) });
  eq('a touch on a copy made 23 hours ago leaves it', [await sync(row, Object.assign({}, row, { updatedAt: Timestamp.now() })), (await paperOf(P)).mentorUids], ['flagged', ['mentor']]);
  // the paper is edited every day: each touch raises the flag (and moves updatedAt), the job clears it, a day passes
  const seen = [];
  for (let day = 0; day < 3; day++) {
    const mm = await paperOf(P);
    await adb.doc('papers/' + P).update({ yjsDirty: false, copiedAt: Timestamp.fromMillis(mm.copiedAt.toMillis() - 23 * 60 * MIN) });
    userReads = 0;
    seen.push(await sync(row, Object.assign({}, row, { updatedAt: Timestamp.now() })));
  }
  eq('edited every 23 hours: the second day\'s touch makes the copy again, and the clock starts over', seen, ['copied', 'flagged', 'copied']);
  eq('…so a mentor removed in between loses access', (await paperOf(P)).mentorUids, []);
  truthy('…and the copy\'s own time is what was judged, not updatedAt (which the flag write keeps fresh)', Date.now() - (await paperOf(P)).updatedAt.toMillis() < 60000);
  await adb.doc('papers/' + P).update({ copiedAt: FieldValue.delete(), yjsDirty: false });
  eq('a copy from before V4.120 (no time on it) is made again once', [await sync(row, Object.assign({}, row, { updatedAt: Timestamp.now() })), !!(await paperOf(P)).copiedAt], ['copied', true]);
  await adb.doc('users/lead').set({ role: 'editor', mentor_uids: ['mentor'] });
  const row2 = Object.assign({}, row, { coauthor_uids: ['coau', 'third'], updatedAt: t3 });
  eq('a new co-author is copied', [await sync(row, row2), (await paperOf(P)).authorUids], ['copied', ['lead', 'coau', 'third']]);
  eq('a checkout is copied', [await sync(row2, Object.assign({}, row2, { checked_out_by_uid: 'lead' })), (await paperOf(P)).checkedOutByUid], ['copied', 'lead']);
  await adb.doc('papers/' + P).delete();
  eq('a touch on a paper whose copy is missing makes the copy', [await sync(row2, Object.assign({}, row2, { updatedAt: Timestamp.now() })), (await paperOf(P)).authorUids], ['copied', ['lead', 'coau', 'third']]);
  await adb.doc('papers/' + P).update({ title: 'stale' });
  eq('…and one whose copy is out of date repairs it', [await sync(row2, row2), (await paperOf(P)).title], ['copied', 'Sync']);
  eq('a row that stops being a paper clears its authors', [await sync(row2, Object.assign({}, row2, { type: 'course' })), (await paperOf(P)).authorUids], ['cleared', []]);
  eq('a row that never was a paper mints nothing', [await authorSync._onProjectWrite(adb, 'a-course', undefined, { type: 'course', title: 'x' }), await paperOf('a-course')], ['ignored', null]);
}

/* ════════ 17. the page asks ════════ */
section('17. the page asks for the job');
if (want(17)) {
  const hits = [];
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad token'); return { uid: m[1] }; };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    let json = null; try { json = body ? JSON.parse(body) : null; } catch (e) {}
    const r = await core.handleRequest(Object.assign(jobEnv(), { verifyIdToken }), { method: req.method, authorization: req.headers.authorization || '', body: json });
    hits.push({ reason: json && json.reason, paperId: json && json.paperId, status: r.status, result: r.json });
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.json == null ? '' : JSON.stringify(r.json));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const jobUrl = 'http://127.0.0.1:' + server.address().port + '/paperYjsJob';
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };

  const P = 'c-open'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 8; i++) await putEdit(P, w.type('o' + i + ' '));
  const few = await device('lead', { token: true, storage: store() }).open(P, { jobUrl, timing: Object.assign({}, TIMING, { jobOpenAt: 20 }) });
  await sleep(300);
  eq('an open that read few edits does not ask', [few.logRead, hits.length], [8, 0]);
  const many = await device('coau', { token: true, storage: store() }).open(P, { jobUrl, timing: Object.assign({}, TIMING, { jobOpenAt: 5 }) });
  truthy('an open that read many asks once, as "open"', await until(() => hits.length === 1 && hits[0].reason === 'open' && hits[0].paperId === P, 3000), JSON.stringify(hits));
  eq('and the job folded them', [hits[0].status, hits[0].result.folded, textOf(await stateOf(P))], [200, 8, w.text()]);
  truthy('the page that asked takes the new saved state without a change to its text', (await sleep(300), probe(many) === w.text()), probe(many));

  // folded edits kept in the log are not a reason to ask: only edits the saved state does not reach are counted
  const PK = 'c-kept'; await seedPaper(PK);
  const wk = writer();
  for (let i = 0; i < 12; i++) await putEdit(PK, wk.type('k' + i + ' '));
  await run(PK, 'sweep', { trimAt: core.DEFAULTS.trimAt });          // folded, and kept in the log (12 is under the threshold)
  hits.length = 0;
  const kept = await device('lead', { token: true, storage: store() }).open(PK, { jobUrl, timing: Object.assign({}, TIMING, { jobOpenAt: 5 }) });
  await sleep(300);
  eq('an open that read 12 edits, all already folded, does not ask', [kept.logRead, kept.logNew, hits.length], [12, 0, 0]);
  for (let i = 0; i < 6; i++) await putEdit(PK, wk.type('n' + i + ' '));
  const kept2 = await device('coau', { token: true, storage: store() }).open(PK, { jobUrl, timing: Object.assign({}, TIMING, { jobOpenAt: 5 }) });
  truthy('six more arrive: the next open counts those six, and asks', kept2.logRead === 18 && kept2.logNew === 6 && await until(() => hits.length === 1 && hits[0].reason === 'open', 3000), JSON.stringify({ read: kept2.logRead, fresh: kept2.logNew, hits }));

  const P2 = 'c-leave'; await seedPaper(P2);
  hits.length = 0;
  const dev = device('lead', { token: true, storage: store() });
  const conn = await dev.open(P2, { jobUrl });
  dev.document.visibilityState = 'hidden'; dev.document.fire('visibilitychange');
  await sleep(250);
  eq('a tab that wrote nothing does not ask when hidden', hits.length, 0);
  dev.document.visibilityState = 'visible'; dev.document.fire('visibilitychange');
  conn.yDoc.getText('probe').insert(0, 'wrote ');
  await conn.flush(3000);
  dev.document.visibilityState = 'hidden'; dev.document.fire('visibilitychange');
  truthy('a tab that wrote asks when hidden, as "leave"', await until(() => hits.length === 1 && hits[0].reason === 'leave', 3000), JSON.stringify(hits));
  eq('and its edit is folded', textOf(await stateOf(P2)), 'wrote ');
  dev.document.visibilityState = 'visible'; dev.document.fire('visibilitychange');
  dev.document.visibilityState = 'hidden'; dev.document.fire('visibilitychange');
  await sleep(250);
  eq('hidden again with nothing new: it does not ask again', hits.length, 1);
  dev.document.visibilityState = 'visible'; dev.document.fire('visibilitychange');
  conn.yDoc.getText('probe').insert(0, 'last ');
  await conn.disconnect();
  truthy('disconnect() asks once its last edit is written', await until(() => hits.length === 2 && hits[1].reason === 'leave', 3000), JSON.stringify(hits));
  eq('…and the job is still inside its wait, which costs the server two reads', hits[1].result.skipped, 'waiting');
  const forced = await (await device('coau', { token: true, storage: store() }).open(P2, { jobUrl })).requestJob('now');
  eq('requestJob("now") runs it and returns what it did', [forced.status, forced.json.folded], [200, 1]);

  const reader = await device('mentor', { token: true, storage: store() }).open(P, { jobUrl });
  const refused = await reader.requestJob('now');
  const again = await reader.requestJob('open');
  eq('a refusal about one paper (403) does not turn asking off', [refused.status, again && again.status], [403, 200]);

  // the function is not there
  await new Promise((r) => server.close(r));
  let tries = 0;
  const counted = (url, init) => { tries++; return fetch(url, init); };
  const shared = store();
  const P3 = 'c-down'; await seedPaper(P3);
  const d3 = device('lead', { token: true, storage: shared, fetch: counted });
  const c3 = await d3.open(P3, { jobUrl });
  c3.yDoc.getText('probe').insert(0, 'still saved ');
  await c3.flush(3000);
  eq('the edit is written whatever the job does', (await logIds(P3)).length, 1);
  d3.document.visibilityState = 'hidden'; d3.document.fire('visibilitychange');
  truthy('with the function unreachable, the page tries once', await until(() => tries === 1, 3000), 'tries ' + tries);
  await sleep(300);
  for (let i = 0; i < 3; i++) {
    d3.document.visibilityState = 'visible'; d3.document.fire('visibilitychange');
    c3.yDoc.getText('probe').insert(0, 'more ' + i + ' ');
    await c3.flush(3000);
    d3.document.visibilityState = 'hidden'; d3.document.fire('visibilitychange');
    await sleep(150);
  }
  eq('and does not try again', tries, 1);
  const other = await device('lead', { token: true, storage: shared, fetch: counted }).open(P3, { jobUrl, timing: Object.assign({}, TIMING, { jobOpenAt: 1 }) });
  await sleep(300);
  eq('nor does another tab on the same device', [other.logRead >= 1, tries], [true, 1]);
  eq('requestJob resolves null while asking is off', await other.requestJob('now'), null);
  eq('the save state is unaffected', c3.getSaveState().state, 'saved');
}

/* ════════ 18. another writer of the saved state ════════ */
section('18. someone else overwrites the saved state after the job folded into it');
if (want(18)) {
  // (a) the plain case: a blind write of an older state, the log untouched
  const P = 'k-overwrite'; await seedPaper(P);
  const w = writer();
  const older = Y.encodeStateAsUpdate(w.d);                   // an empty document: the "version" someone restores
  await putEdit(P, w.type('alpha ')); await putEdit(P, w.type('beta '));
  const r1 = await run(P);
  const chain1 = (await stateOf(P)).chain;
  truthy('the job\'s saved state carries a chain id, and so does its record of what it folded', r1.folded === 2 && !!chain1 && (await jobOf(P)).folds[0].chain === chain1);
  await adb.doc(`papers/${P}/yjs_snapshot/state`).set({ stateBase64: b64(older), seq: '', savedAt: FieldValue.serverTimestamp(), savedBy: 'boss' });   // blind, as Restore and the compactor write
  skew += 16 * MIN;
  const r2 = await run(P);
  eq('after the wait the job deletes NOTHING: the saved state is no longer one that holds those edits', [r2.deleted, r2.forgotten], [0, 2]);
  eq('…it folds them again, onto the state that is there', r2.folded, 2);
  const st = await stateOf(P);
  truthy('…under a new chain', !!st.chain && st.chain !== chain1 && st.savedBy === 'paper-yjs-job', JSON.stringify({ chain1, chain: st.chain, by: st.savedBy }));
  eq('nothing was lost', textOf(st), w.text());
  eq('and the edits are still in the log until their own wait is over', (await logIds(P)).length, 2);

  // (b) the compactor this job replaces, as deployed before it (functions/yjs-compactor.js at 0b604220), still running:
  // it reads, a co-author types, the job folds, THEN the compactor writes its state blind and deletes what it read.
  let compactorSrc = '';
  try { compactorSrc = execSync('git show 0b604220:functions/yjs-compactor.js', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) {}
  if (!compactorSrc) console.log('  --    (b) skipped: commit 0b604220 is not in this clone');
  else {
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', 'process', 'console', compactorSrc + '\nmodule.exports._compactPaper = _compactPaper;\n')(
      createRequire(ROOT + 'functions/index.js'), mod, mod.exports, process, { log() {}, warn() {}, error() {} });
    // A database whose write of the saved state waits: the compactor between its read and its write.
    let release, reached; const gate = new Promise((r) => { release = r; }); const at = new Promise((r) => { reached = r; });
    const wrapDoc = (ref) => new Proxy(ref, { get(t, k) {
      if (k === 'collection') return (n) => wrapCol(t.collection(n));
      if (k === 'set' && /yjs_snapshot\/state$/.test(t.path)) return async (...a) => { reached(); await gate; return t.set(...a); };
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
    const wrapCol = (col) => new Proxy(col, { get(t, k) {
      if (k === 'doc') return (id) => wrapDoc(t.doc(id));
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
    const slowDb = new Proxy(adb, { get(t, k) {
      if (k === 'collection') return (n) => wrapCol(t.collection(n));
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
    const P2 = 'k-compactor'; await seedPaper(P2);
    const w2 = writer();
    const batch = adb.batch();
    for (let i = 0; i < 205; i++) {                             // the compactor acts above 200
      const seq = pad(Date.now() - 100000 + i) + '-tt-' + String(i).padStart(6, '0');
      batch.set(adb.doc(`papers/${P2}/yjs_updates/${seq}`), { bytes: b64(w2.type('e' + i + ' ')), seq, originId: 'test', authorUid: 'lead', ts: FieldValue.serverTimestamp() });
    }
    await batch.commit();
    const compacting = mod.exports._compactPaper(slowDb, P2);   // reads no saved state and 205 edits, then waits at its write
    await at;
    const typed = await putEdit(P2, w2.type('TYPED-MEANWHILE '));
    const j1 = await run(P2);
    eq('the job folds all 206', j1.folded, 206);
    release();
    const c = await compacting;
    const afterC = await stateOf(P2);
    truthy('the compactor then writes its own saved state, without the new edit, and deletes the 205 it read', c.compacted === 205 && afterC.savedBy === 'compactor' && !/TYPED-MEANWHILE/.test(textOf(afterC)), JSON.stringify(c));
    eq('the new edit is still in the log', await logIds(P2), [typed]);
    skew += 16 * MIN;
    const j2 = await run(P2);
    eq('the job, after its wait, deletes nothing (it would have deleted the new edit)', [j2.deleted, j2.forgotten], [0, 206]);
    eq('the new edit is still in the log', (await logIds(P2)).indexOf(typed) >= 0, true);
    truthy('and is folded onto the compactor\'s state', j2.folded === 1 && /TYPED-MEANWHILE/.test(textOf(await stateOf(P2))), JSON.stringify(j2));
    const page = await device('lead').open(P2);
    eq('a page that opens now has every word', probe(page), w2.text());
  }
}

/* ════════ 19. how many folded edits gather before any is deleted ════════ */
section('19. the threshold: a short log is never trimmed');
if (want(19)) {
  const REAL = { trimAt: core.DEFAULTS.trimAt };
  eq('the default is the compactor\'s 200', core.DEFAULTS.trimAt, 200);
  const P = 't-threshold'; await seedPaper(P);
  const w = writer();
  for (let i = 0; i < 6; i++) await putEdit(P, w.type('k' + i + ' '));
  eq('six edits are folded', (await run(P, 'sweep', REAL)).folded, 6);
  skew += 16 * MIN;
  const r2 = await run(P, 'sweep', REAL);
  eq('after the wait they are NOT deleted: six is under the threshold', [r2.deleted, r2.folded, (await logIds(P)).length], [0, 0, 6]);
  eq('nothing more is owed: the flag is clear', (await paperOf(P)).yjsDirty, false);
  if (LEGACY) {
    // the reason for the threshold: the old page, when its read of the saved state fails, has only the log
    const failingState = (db) => {
      const wrapS = (ref) => new Proxy(ref, { get(t, k) {
        if (k === 'get') return () => Promise.reject(Object.assign(new Error('offline'), { code: 'unavailable' }));
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
      const wrapC = (col) => new Proxy(col, { get(t, k) {
        if (k === 'doc') return (id) => (id === 'state' ? wrapS(t.doc(id)) : t.doc(id));
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
      const wrapD = (ref) => new Proxy(ref, { get(t, k) {
        if (k === 'collection') return (n) => (n === 'yjs_snapshot' ? wrapC(t.collection(n)) : t.collection(n));
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
      const wrapP = (col) => new Proxy(col, { get(t, k) {
        if (k === 'doc') return (id) => wrapD(t.doc(id));
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
      return new Proxy(db, { get(t, k) {
        if (k === 'collection') return (n) => (n === 'papers' ? wrapP(t.collection(n)) : t.collection(n));
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
    };
    const old = await device('lead', { source: LEGACY, wrapDb: failingState }).open(P);
    eq('the page from before V4.119, its read of the saved state failing, still rebuilds the paper from the log', probe(old), w.text());
  }
  // "more than": with a threshold of 6, six stay and the seventh takes all seven out
  const P6 = 't-threshold-6'; await seedPaper(P6);
  const w6 = writer();
  for (let i = 0; i < 6; i++) await putEdit(P6, w6.type('q' + i + ' '));
  await run(P6, 'sweep', { trimAt: 6 });
  skew += 16 * MIN;
  eq('exactly at the threshold: kept', [(await run(P6, 'sweep', { trimAt: 6 })).deleted, (await logIds(P6)).length], [0, 6]);
  await putEdit(P6, w6.type('q6 '));
  skew += 3 * MIN; await run(P6, 'sweep', { trimAt: 6 });
  skew += 16 * MIN;
  eq('one over: all seven are deleted', [(await run(P6, 'sweep', { trimAt: 6 })).deleted, (await logIds(P6)).length], [7, 0]);
  const batch = adb.batch();
  for (let i = 0; i < 200; i++) {
    const seq = pad(Date.now() + i) + '-tt-' + String(900000 + i);
    batch.set(adb.doc(`papers/${P}/yjs_updates/${seq}`), { bytes: b64(w.type('m' + i + ' ')), seq, originId: 'test', authorUid: 'lead', ts: FieldValue.serverTimestamp() });
  }
  await batch.commit();
  skew += 3 * MIN;
  const r3 = await run(P, 'sweep', REAL);
  eq('two hundred more are folded; now 206 wait, and the paper is flagged', [r3.folded, r3.owes, (await paperOf(P)).yjsDirty], [200, 206, true]);
  skew += 16 * MIN;
  const r4 = await run(P, 'sweep', REAL);
  eq('after the wait all 206 are deleted', [r4.deleted, (await logIds(P)).length], [206, 0]);
  eq('and the saved state has every word', textOf(await stateOf(P)), w.text());
}

/* ════════ 20. the paper changes under a run ════════ */
section('20. a reset, a deletion, a lost lock, a failing transaction');
if (want(20)) {
  const three = async (P) => { await seedPaper(P); const w = writer(); for (let i = 0; i < 3; i++) await putEdit(P, w.type('r' + i + ' ')); return w; };
  const wipeLog = async (P) => { for (const d of (await adb.collection(`papers/${P}/yjs_updates`).get()).docs) await d.ref.delete(); };

  await three('r-reset');
  const r = await run('r-reset', 'sweep', null, { beforeStateWrite: () => wipeLog('r-reset') });   // an admin's Reset: the log goes first
  eq('a paper with no saved state, reset while the job runs: the job does not bring it back', [r.lostRace, r.folded, await stateOf('r-reset')], ['log-gone', 0, null]);

  await three('r-gone');
  const r2 = await run('r-gone', 'sweep', null, { beforeStateWrite: () => adb.doc('papers/r-gone').delete() });
  eq('a paper deleted while the job runs: nothing is written under it', [r2.skipped, await stateOf('r-gone'), await jobOf('r-gone')], ['no-paper', null, null]);

  await three('r-gone-all');
  const r3 = await run('r-gone-all', 'sweep', null, { beforeStateWrite: () => adb.recursiveDelete(adb.doc('papers/r-gone-all')) });
  truthy('…nor when its whole tree is deleted (the builder\'s Delete)', (r3.skipped === 'lock-lost' || r3.skipped === 'no-paper') && (await stateOf('r-gone-all')) === null && (await jobOf('r-gone-all')) === null, JSON.stringify(r3));

  await three('r-lock');
  const r4 = await run('r-lock', 'sweep', null, { afterRead: () => adb.doc('papers/r-lock/yjs_control/job').set({ lockBy: 'another-run', lockAt: now() }, { merge: true }) });
  const j4 = await jobOf('r-lock');
  eq('a run that has lost its lock writes no saved state and leaves the other\'s lock alone', [r4.skipped, await stateOf('r-lock'), j4.lockBy], ['lock-lost', null, 'another-run']);

  // A transaction whose commit landed but whose acknowledgement was lost is run again by the SDK. The lock and the
  // release must each survive that: here both are run twice.
  await three('r-twice');
  let nth = 0, calls = 0;
  const twice = new Proxy(adb, { get(t, k) {
    if (k === 'runTransaction') return async (fn, ...a) => { const n = ++nth; calls++; const first = await t.runTransaction(fn, ...a); if (n === 1 || n === 3) return t.runTransaction(fn, ...a); return first; };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const r5 = await core.runJob(Object.assign(jobEnv(), { db: twice }), 'r-twice', { reason: 'sweep' });
  const j5 = await jobOf('r-twice');
  eq('the lock taken twice by the same run is still its own, and the release run twice is still a release', [r5.skipped, r5.folded, calls, j5.lockAt, j5.fails, (await paperOf('r-twice')).yjsDirty], [undefined, 3, 3, 0, 0, true]);

  for (const d of (await adb.collection('papers').where('yjsDirty', '==', true).get()).docs) await d.ref.update({ yjsDirty: false });
  await three('s-first'); await three('s-second');
  await adb.doc('papers/s-first').update({ yjsDirty: true }); await adb.doc('papers/s-second').update({ yjsDirty: true });
  let failOnce = true;
  const flaky = new Proxy(adb, { get(t, k) {
    if (k === 'runTransaction') return (...a) => { if (failOnce) { failOnce = false; return Promise.reject(new Error('deadline exceeded')); } return t.runTransaction(...a); };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const sw = await core.sweep(Object.assign(jobEnv(), { db: flaky }));
  truthy('a paper whose lock cannot be taken does not stop the sweep', sw.ran === 2 && /^lock: /.test(sw.results[0].error || '') && sw.results[1].folded === 3, JSON.stringify(sw.results));
}

/* ════════ 21. the page's second read, and a mark that changes under it ════════ */
section('21. the saved state changes between the page\'s two reads of it');
if (want(21)) {
  const P = 'j-takeover-late'; const m = await markedPaper(P);
  // Holds the page's SECOND read of the saved state: it has read the compactor's state and the log by then.
  let release, reached; const gate = new Promise((r) => { release = r; }); const at = new Promise((r) => { reached = r; });
  const wrapS = (ref) => new Proxy(ref, { get(t, k) {
    if (k === 'get') return (...a) => { reached(); return gate.then(() => t.get(...a)); };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const wrapC = (col) => new Proxy(col, { get(t, k) {
    if (k === 'doc') return (id) => (id === 'state' ? wrapS(t.doc(id)) : t.doc(id));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const wrapD = (ref) => new Proxy(ref, { get(t, k) {
    if (k === 'collection') return (n) => (n === 'yjs_snapshot' && t.path === 'papers/' + P ? wrapC(t.collection(n)) : t.collection(n));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const wrapP = (col) => new Proxy(col, { get(t, k) {
    if (k === 'doc') return (id) => wrapD(t.doc(id));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const wrapDb = (db) => new Proxy(db, { get(t, k) {
    if (k === 'collection') return (n) => (n === 'papers' ? wrapP(t.collection(n)) : t.collection(n));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const opening = device('lead', { wrapDb }).open(P);
  await at;
  const r = await run(P);                         // the job takes the paper over: the stranded edit aside, its own mark written
  eq('(the job took the paper over meanwhile)', [r.folded, r.held, (await stateOf(P)).seq], [2, 1, '0']);
  release();
  const page = await opening;
  truthy('the page still holds back the edit the old mark stranded, though the mark is gone', !/STRANDED/.test(probe(page)) && /RECENT/.test(probe(page)) && /ABOVE/.test(probe(page)) && page.heldCount >= 1, probe(page) + ' held ' + page.heldCount);
  const other = await device('coau').open(P);
  eq('and shows what every other page shows', probe(page).split(' ').sort().join(' '), probe(other).split(' ').sort().join(' '));
}

/* ════════ 22. the sign-in token sent with a request ════════ */
section('22. the token a leaving page sends');
if (want(22)) {
  const jwt = (expMs, tag) => 'h.' + Buffer.from(JSON.stringify({ exp: Math.floor(expMs / 1000), tag })).toString('base64url') + '.s';
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
  const rig = (tokens, statuses) => {
    const sent = [];
    return { sent,
      getIdToken: async () => (tokens.length > 1 ? tokens.shift() : tokens[0]),
      fetch: async (url, init) => { sent.push(init.headers.Authorization.replace('Bearer ', '')); const s = statuses.length ? statuses.shift() : 200; return { ok: s === 200, status: s, json: async () => ({}) }; } };
  };
  const leave = async (dev, conn, text) => {
    dev.document.visibilityState = 'visible'; dev.document.fire('visibilitychange');
    conn.yDoc.getText('probe').insert(0, text); await conn.flush(3000); await sleep(60);
    dev.document.visibilityState = 'hidden'; dev.document.fire('visibilitychange'); await sleep(150);
  };
  const P = 'c-token'; await seedPaper(P);
  const LONG = jwt(Date.now() + 3600000, 'long'), SHORT = jwt(Date.now() + 30000, 'short'), NEXT = jwt(Date.now() + 3600000, 'next');
  const a = rig([LONG, NEXT], []);
  const da = device('lead', { getIdToken: a.getIdToken, fetch: a.fetch, storage: store() });
  await leave(da, await da.open(P, { jobUrl: 'http://job.test/x' }), 'a ');
  eq('a token with an hour left is sent as it is', a.sent, [LONG]);
  const b = rig([SHORT, NEXT], []);
  const dbv = device('coau', { getIdToken: b.getIdToken, fetch: b.fetch, storage: store() });
  await leave(dbv, await dbv.open(P, { jobUrl: 'http://job.test/x' }), 'b ');
  eq('one with thirty seconds left is not: a new one is fetched and sent', b.sent, [NEXT]);
  const c = rig([LONG], [401, 200]);
  const dc = device('third', { getIdToken: c.getIdToken, fetch: c.fetch, storage: store() });
  const cc = await dc.open(P, { jobUrl: 'http://job.test/x' });
  await leave(dc, cc, 'c ');
  await leave(dc, cc, 'd ');
  eq('a 401 does not turn asking off: the next leave asks again', c.sent.length, 2);
  truthy('and requestJob still goes out', (await cc.requestJob('now')) !== null);
}

/* ════════ 23. versions ════════ */
section('23. a version is written when a fold changes the paper, and says who changed what');
if (want(23)) {
  const P = 'v-paper'; await seedPaper(P);
  await adb.doc('users/lead').set({ role: 'editor', name: 'Lena Lead' });
  await adb.doc('users/coau').set({ role: 'editor', name: 'Cole Coauthor' });
  await adb.doc('users/third').set({ role: 'editor', displayName: 'Theo Third' });
  const truth = new Y.Doc();
  const pm0 = truth.getMap('paper');
  const edit = (fn) => { let u = null; const h = (x) => { u = u ? Y.mergeUpdates([u, x]) : x; }; truth.on('update', h); truth.transact(() => fn(truth.getMap('paper'))); truth.off('update', h); return u; };
  const secOf = (pm, id) => pm.get('sections').toArray().find((s) => s.get('id') === id);
  const kids = (pm, id) => secOf(pm, id).get('children');
  const at = (pm, sid, bid) => kids(pm, sid).toArray().findIndex((b) => b.get('id') === bid);
  const para = (id, body) => ({ id, kind: 'paragraph', body });
  const e0 = edit((pm) => Build.buildInto(pm, { tree: { meta: { title: 'Gels' }, sections: [
    { id: 's-intro', kind: 'introduction', label: 'Introduction', children: [para('p1', 'Alpha beta gamma.'), para('p2', 'Second paragraph here.')] },
    { id: 's-meth', kind: 'methods', label: 'Methods', children: [para('p3', 'Methods text to remove.')] }] } }, Y));
  await putEdit(P, e0, { uid: 'lead' });
  const r1 = await core.runJob(vEnv(), P, { reason: 'sweep' });
  const vdoc = async (n) => { const d = await adb.doc(`papers/${P}/versions/${String(n).padStart(6, '0')}`).get(); return d.exists ? d.data() : null; };
  const blobCount = async () => (await adb.collection(`papers/${P}/versionBlobs`).get()).size;
  const v1 = await vdoc(1);
  eq('the first fold writes version 1', [r1.folded, r1.version && r1.version.n, v1 && v1.kind, v1 && v1.title, v1 && v1.sections.map((s) => s.label)], [1, 1, 'auto', 'Gels', ['Introduction', 'Methods']]);
  eq('…its words counted, its blocks indexed in order', [v1.words, v1.sections[0].blocks.map((b) => b.i)], [10, ['p1', 'p2']]);
  eq('…its content stored once: two sections, and one blob for the four libraries, which are all empty and so the same', await blobCount(), 3);
  eq('the job\'s record names it', (await jobOf(P)).lastVersion, 1);
  eq('the first version names whose edits it holds', [v1.changes.first, v1.changes.by, v1.names], [true, ['lead'], { lead: 'Lena Lead' }]);

  // three people, three kinds of change
  const eCoau = edit((pm) => { const b = kids(pm, 's-intro').get(at(pm, 's-intro', 'p1')).get('body'); b.insert(b.length, ' Delta added.'); });
  const eThird = edit((pm) => { kids(pm, 's-intro').delete(at(pm, 's-intro', 'p2'), 1); Build.appendBlock(kids(pm, 's-meth'), para('p2', 'Second paragraph here.'), Y); });   // a move: delete and re-insert
  const eLead = edit((pm) => {
    Build.appendBlock(kids(pm, 's-meth'), para('p4', 'A new paragraph.'), Y);
    kids(pm, 's-meth').delete(at(pm, 's-meth', 'p3'), 1);
    const lab = secOf(pm, 's-intro').get('label');
    if (typeof lab === 'string') secOf(pm, 's-intro').set('label', 'Background'); else { lab.delete(0, lab.length); lab.insert(0, 'Background'); }
    const eqn = new Y.Map(); pm.get('equation_library').push([eqn]); eqn.set('id', 'eq1'); eqn.set('name', 'Hooke'); eqn.set('latex', 'F=kx'); eqn.set('type', 'display');
  });
  await putEdit(P, eCoau, { uid: 'coau' }); await putEdit(P, eThird, { uid: 'third' }); await putEdit(P, eLead, { uid: 'lead' });
  skew += 16 * MIN;
  const r2 = await core.runJob(vEnv(), P, { reason: 'sweep' });
  const v2 = await vdoc(2);
  const of = (id) => (v2.changes.list.find((e) => e.b === id) || {});
  eq('the next fold writes version 2', [r2.version && r2.version.n, v2.prev, v2.kind], [2, 1, 'auto']);
  eq('the paragraph a co-author typed in: changed, by that co-author alone', [of('p1').t, of('p1').by], ['changed', ['coau']]);
  eq('the paragraph that was MOVED is recorded as moved, not as changed, and credited to the one who moved it', [of('p2').t, of('p2').from, of('p2').by], ['moved', 's-intro', ['third']]);
  eq('the new paragraph: added, by the lead alone (though someone else also changed that section\'s list)', [of('p4').t, of('p4').by], ['added', ['lead']]);
  eq('the deleted paragraph: removed, by the one who took it out', [of('p3').t, of('p3').by], ['removed', ['lead']]);
  eq('the counts', [v2.changes.changed, v2.changes.added, v2.changes.removed, v2.changes.moved], [1, 1, 1, 1]);
  eq('the section renamed, by the lead', v2.changes.secs.filter((e) => e.t === 'renamed').map((e) => [e.s, e.was, e.label, e.by]), [['s-intro', 'Introduction', 'Background', ['lead']]]);
  eq('the equation library changed, by the lead', v2.changes.libs, [{ k: 'equation_library', by: ['lead'] }]);
  eq('everyone credited is named', v2.names, { coau: 'Cole Coauthor', third: 'Theo Third', lead: 'Lena Lead' });
  eq('only what changed is stored again: two sections and one library', await blobCount(), 6);
  const lb = (await adb.doc(`papers/${P}/yjs_control/lastBy`).get()).data();
  truthy('who last changed each paragraph is one small record', lb && lb.blocks.p1.by[0] === 'coau' && lb.blocks.p1.n === 2 && lb.blocks.p4 && lb.blocks.p3 === undefined, JSON.stringify(lb));

  // read back as the page will: the two versions, only the blobs that differ, and the page's comparison
  const blobsFor = async (v, other) => { const out = {}; const want2 = v.sections.filter((s) => !other.sections.some((o) => o.hash === s.hash)).map((s) => s.hash).concat(Core.LIBS.map((k) => v.libs[k]).filter((h, i) => other.libs[Core.LIBS[i]] !== h));
    for (const h of want2) out[h] = JSON.parse((await adb.doc(`papers/${P}/versionBlobs/${h}`).get()).data().json); return out; };
  const cmp = Core.compare(Core.fromVersion(v1, await blobsFor(v1, v2)), Core.fromVersion(v2, await blobsFor(v2, v1)));
  const blockOf = (id) => { for (const s of cmp.sections) for (const b of s.blocks) if (b.id === id && b.state !== 'moved-away') return b; return null; };
  eq('compared in the page\'s code: the inserted words are marked', JSON.parse(JSON.stringify(blockOf('p1').parts[0].runs)).filter((x) => x.t !== 'eq'), [{ t: 'ins', s: ' Delta added.' }]);
  eq('…the move, the addition, the removal, the renamed section, the new equation', [blockOf('p2').state, blockOf('p2').note, blockOf('p4').state, blockOf('p3').state, cmp.sections[0].notes, cmp.libs.map((l) => l.label + ':' + l.entries[0].state)],
    ['moved', 'Moved from Background', 'added', 'removed', ['Renamed from “Introduction”'], ['Equations:added']]);

  // a fold that leaves the content as it was
  const eNoop = edit((pm) => { const b = kids(pm, 's-intro').get(at(pm, 's-intro', 'p1')).get('body'); b.insert(0, 'x'); b.delete(0, 1); });
  await putEdit(P, eNoop, { uid: 'coau' });
  skew += 16 * MIN;
  const r3 = await core.runJob(vEnv(), P, { reason: 'sweep' });
  eq('a fold that changes no content writes no version', [r3.folded, r3.version && r3.version.skipped, await vdoc(3)], [1, 'unchanged', null]);

  // an author names the present state
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad'); return { uid: m[1] }; };
  const call = (uid, body, withVersions) => core.handleRequest(Object.assign(withVersions === false ? noVersions() : vEnv(), { verifyIdToken }), { method: 'POST', authorization: 'Bearer tok-' + uid, body });
  const named = await call('coau', { paperId: P, reason: 'now', version: { label: '  Sent to Maria  ', note: 'Before the methods rewrite.' } });
  const v3 = await vdoc(3);
  eq('Save version: a named version, though nothing changed since the last', [named.status, named.json.ok, named.json.version.n, v3.kind, v3.label, v3.note, v3.askedBy, v3.names.coau, v3.changes.changed + v3.changes.added + v3.changes.removed], [200, true, 3, 'named', 'Sent to Maria', 'Before the methods rewrite.', 'coau', 'Cole Coauthor', 0]);
  eq('…and no content is stored again', await blobCount(), 6);
  eq('a mentor may not save a version', (await call('mentor', { paperId: P, reason: 'now', version: { label: 'x' } })).status, 403);
  eq('a function that has not been updated says it keeps no versions', (await call('coau', { paperId: P, reason: 'now', version: { label: 'x' } }, false)).json.versions, false);
  // a named version of edits not yet folded folds them first
  const eMore = edit((pm) => { const b = kids(pm, 's-meth').get(at(pm, 's-meth', 'p4')).get('body'); b.insert(b.length, ' With more.'); });
  await putEdit(P, eMore, { uid: 'third' });
  const named2 = await call('lead', { paperId: P, reason: 'now', version: { label: 'After Theo' } });
  const v4 = await vdoc(4);
  eq('Save version with edits waiting: they are folded, and the version holds them', [named2.json.folded, v4.label, v4.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+'))], [1, 'After Theo', ['p4:changed:third']]);
  // a compile: of a paper that has not changed since the last version, it is noted ON that version; of one that has, a version is written
  const comp = await call('lead', { paperId: P, reason: 'now', version: { kind: 'compiled' } });
  eq('a compile of unchanged content writes no version: it names the one that holds this content', [comp.json.ok, comp.json.version.n, comp.json.version.skipped, await vdoc(5)], [true, 4, 'unchanged', null]);
  const att = await call('lead', { paperId: P, reason: 'now', version: { attach: comp.json.version.n, compile: 'abc123' } });
  const att2 = await call('lead', { paperId: P, reason: 'now', version: { attach: comp.json.version.n, compile: 'abc123' } });
  eq('…and the compile is noted on it, once', [att.json.attached, att2.json.unchanged, (await vdoc(4)).compiles], [true, true, ['abc123']]);
  const eC = edit((pm) => { const b = kids(pm, 's-meth').get(at(pm, 's-meth', 'p4')).get('body'); b.insert(b.length, ' Compiled.'); });
  await putEdit(P, eC, { uid: 'lead' });
  const comp2 = await call('lead', { paperId: P, reason: 'now', version: { kind: 'compiled' } });
  await call('lead', { paperId: P, reason: 'now', version: { attach: comp2.json.version.n, compile: 'def456' } });
  eq('a compile of changed content: a version of kind "compiled", with the compile noted', [comp2.json.version.n, (await vdoc(5)).kind, (await vdoc(5)).compiles], [5, 'compiled', ['def456']]);
  eq('attaching to a version that is not there', (await call('lead', { paperId: P, reason: 'now', version: { attach: 99, compile: 'x' } })).status, 404);

  // the paper replaced by something much smaller (what old code can still do)
  const eLong = edit((pm) => Build.appendBlock(kids(pm, 's-meth'), para('p5', new Array(61).join('word ').trim()), Y));
  await putEdit(P, eLong, { uid: 'lead' });
  skew += 16 * MIN;
  eq('(the paper grows to a size worth guarding)', (await core.runJob(vEnv(), P, { reason: 'sweep' })).version.n, 6);
  const eWipe = edit((pm) => { const s = pm.get('sections'); s.delete(0, s.length); Build.appendSection ? Build.appendSection(s, { id: 's-new', kind: 'abstract', label: 'Abstract', children: [para('pz', 'Tiny.')] }, Y) : null; });
  await putEdit(P, eWipe, { uid: 'other' });
  skew += 16 * MIN;
  const r6 = await core.runJob(vEnv(), P, { reason: 'sweep' });
  eq('a version that shares nothing with the one before and is a fifth its size is flagged', [r6.version && r6.version.flag, (await vdoc(7)).flag], ['shrunk', 'shrunk']);
}

/* ════════ 23b. content that arrives whole ════════ */
section('23. (continued) content that arrives with its section, or through an import');
if (want(23)) {
  const P = 'v-arrive'; await seedPaper(P);
  for (const u of ['lead', 'coau', 'third']) await adb.doc('users/' + u).set({ role: 'editor', name: u });
  const truth = new Y.Doc();
  const edit = (fn) => { let u = null; const h = (x) => { u = u ? Y.mergeUpdates([u, x]) : x; }; truth.on('update', h); truth.transact(() => fn(truth.getMap('paper'))); truth.off('update', h); return u; };
  const para = (id, body) => ({ id, kind: 'paragraph', body });
  const tree = (p1) => ({ tree: { meta: { title: 'Arrive' }, sections: [{ id: 's1', kind: 'introduction', label: 'Introduction', children: [para('p1', p1), para('p2', 'Stays as it is.')] }] } });
  await putEdit(P, edit((pm) => Build.buildInto(pm, tree('First wording.'), Y)), { uid: 'lead' });
  await core.runJob(jobEnv(), P, { reason: 'sweep' });
  const vdoc = async (n) => (await adb.doc(`papers/${P}/versions/${String(n).padStart(6, '0')}`).get()).data();
  // a co-author adds a whole section, paragraphs and all, in one edit
  await putEdit(P, edit((pm) => Build.appendSection(pm.get('sections'), { id: 's2', kind: 'methods', label: 'Methods', children: [para('q1', 'New one.'), para('q2', 'New two.')] }, Y)), { uid: 'coau' });
  skew += 16 * MIN; await core.runJob(jobEnv(), P, { reason: 'sweep' });
  const v2 = await vdoc(2);
  eq('a section added with its paragraphs: each paragraph is credited to the one who added it', v2.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+')).sort(), ['q1:added:coau', 'q2:added:coau']);
  eq('…and so is the section', v2.changes.secs.map((e) => e.s + ':' + e.t + ':' + e.by.join('+')), ['s2:added:coau']);
  eq('…and "who last changed it" has them', [(await adb.doc(`papers/${P}/yjs_control/lastBy`).get()).data().blocks.q1.by], [['coau']]);
  // someone imports the paper in place (every section rebuilt), with one paragraph reworded
  const t2 = tree('Second wording.'); t2.tree.sections.push({ id: 's2', kind: 'methods', label: 'Methods', children: [para('q1', 'New one.'), para('q2', 'New two.')] });
  await putEdit(P, edit((pm) => Build.buildInto(pm, t2, Y, { replace: true })), { uid: 'third' });
  skew += 16 * MIN; await core.runJob(jobEnv(), P, { reason: 'sweep' });
  const v3 = await vdoc(3);
  eq('an import in place: only the paragraph whose words changed is listed, credited to the one who imported', v3.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+')), ['p1:changed:third']);
  // a section removed takes its paragraphs with it
  await putEdit(P, edit((pm) => { const s = pm.get('sections'); s.delete(s.toArray().findIndex((x) => x.get('id') === 's2'), 1); }), { uid: 'lead' });
  skew += 16 * MIN; await core.runJob(jobEnv(), P, { reason: 'sweep' });
  const v4 = await vdoc(4);
  eq('a section removed: its paragraphs are removed, by the one who removed it', [v4.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+')).sort(), v4.changes.secs.map((e) => e.s + ':' + e.t + ':' + e.by.join('+'))], [['q1:removed:lead', 'q2:removed:lead'], ['s2:removed:lead']]);
}

/* ════════ 24. a version can never fail a fold ════════ */
section('24. the version step fails, or the run is capped');
if (want(24)) {
  const P = 'v-fail'; await seedPaper(P);
  const w = writer(); await putEdit(P, w.type('kept '));
  const broken = Object.assign({}, versionsMod, { write: async () => { throw new Error('quota'); } });
  const r = await core.runJob(Object.assign(jobEnv(), { versions: broken }), P, { reason: 'sweep' });
  const j = await jobOf(P);
  eq('the fold stands, the lock is released, the error is on the job\'s record', [r.folded, r.error, r.versionError, textOf(await stateOf(P)), j.lockAt, j.fails, j.versionError], [1, undefined, 'quota', 'kept ', 0, 0, 'quota']);
  await putEdit(P, w.type('more '));
  skew += 16 * MIN;
  const r2 = await core.runJob(vEnv(), P, { reason: 'sweep' });
  eq('the next run writes the version, and clears the error', [r2.version && r2.version.n, (await jobOf(P)).versionError], [1, undefined]);

  // the version step never answers
  const P4 = 'v-stall'; await seedPaper(P4);
  await putEdit(P4, writer().type('held '));
  const stalled = Object.assign({}, versionsMod, { write: () => new Promise(() => {}) });
  const rs = await core.runJob(Object.assign(jobEnv({ versionDeadlineMs: 150 }), { versions: stalled }), P4, { reason: 'sweep' });
  const js = await jobOf(P4);
  truthy('a version step that never answers is given up on: the fold stands, the lock is released, nothing counts as a failure', rs.folded === 1 && /did not finish/.test(rs.versionError || '') && js.lockAt === 0 && js.fails === 0 && textOf(await stateOf(P4)) === 'held ', JSON.stringify({ rs, lockAt: js.lockAt, fails: js.fails }));

  // the names survive a fold whose version was not written
  const P5 = 'v-carry'; await seedPaper(P5);
  const t5 = new Y.Doc();
  const edit5 = (fn) => { let u = null; const h = (x) => { u = u ? Y.mergeUpdates([u, x]) : x; }; t5.on('update', h); t5.transact(() => fn(t5.getMap('paper'))); t5.off('update', h); return u; };
  const body5 = (pm) => pm.get('sections').get(0).get('children').get(0).get('body');
  await putEdit(P5, edit5((pm) => Build.buildInto(pm, { tree: { meta: { title: 'Carry' }, sections: [{ id: 's1', kind: 'introduction', label: 'Introduction', children: [{ id: 'p9', kind: 'paragraph', body: 'Original.' }] }] } }, Y)), { uid: 'lead' });
  await core.runJob(jobEnv(), P5, { reason: 'sweep' });
  await putEdit(P5, edit5((pm) => { const b = body5(pm); b.delete(0, b.length); b.insert(0, 'Rewritten by one person.'); }), { uid: 'coau' });
  skew += 16 * MIN;
  const rf = await core.runJob(Object.assign(jobEnv(), { versions: broken }), P5, { reason: 'sweep' });
  await putEdit(P5, edit5((pm) => { const b = body5(pm); b.insert(b.length, '!'); }), { uid: 'third' });
  skew += 16 * MIN;
  await core.runJob(jobEnv(), P5, { reason: 'sweep' });
  const v5 = (await adb.doc(`papers/${P5}/versions/000002`).get()).data();
  eq('a fold whose version failed hands its credits on: the next version names both who rewrote and who added', [rf.versionError, v5.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.slice().sort().join('+')), v5.changes.gap, (await jobOf(P5)).carry], ['quota', ['p9:changed:coau+third'], undefined, undefined]);
  // …and a fold cut short before it could leave them is owned up to
  await putEdit(P5, edit5((pm) => { const b = body5(pm); b.insert(b.length, ' More.'); }), { uid: 'lead' });
  const j5 = await jobOf(P5);
  await adb.doc(`papers/${P5}/yjs_control/job`).update({ foldSeq: (j5.foldSeq || 0) + 1 });        // as a run killed between the saved state and the version leaves it
  skew += 16 * MIN;
  await core.runJob(jobEnv(), P5, { reason: 'sweep' });
  eq('a fold that was cut short left no names: the next version says so', (await adb.doc(`papers/${P5}/versions/000003`).get()).data().changes.gap, true);

  const P2 = 'v-capped'; await seedPaper(P2);
  const w2 = writer();
  for (let i = 0; i < 7; i++) await putEdit(P2, w2.type(i + ' '));
  const c1 = await core.runJob(vEnv({ capEdits: 3 }), P2, { reason: 'sweep' });
  eq('a run that hit the cap writes no version: the paper is not whole yet', [c1.folded, c1.more, c1.version], [3, true, undefined]);
  const c2 = await core.runJob(vEnv({ capEdits: 3 }), P2, { reason: 'now' });
  const c3 = await core.runJob(vEnv({ capEdits: 3 }), P2, { reason: 'now' });
  eq('the run that finishes it does', [c2.version, c3.folded, c3.more, c3.version && c3.version.n], [undefined, 1, false, 1]);
  const verifyIdToken = async (t) => ({ uid: t.replace('tok-', '') });
  const P3 = 'v-capped-ask'; await seedPaper(P3);
  const w3 = writer();
  for (let i = 0; i < 7; i++) await putEdit(P3, w3.type(i + ' '));
  const asked = await core.handleRequest(Object.assign(vEnv({ capEdits: 3 }), { verifyIdToken }), { method: 'POST', authorization: 'Bearer tok-lead', body: { paperId: P3, reason: 'now', version: { label: 'All of it' } } });
  eq('Save version on a paper with more edits than one run takes: it goes on until the version is of everything', [asked.json.ok, asked.json.version && asked.json.version.kind, textOf(await stateOf(P3))], [true, 'named', w3.text()]);
}

/* ════════ 25. the copy kept before a restore, the restore, and the version after it ════════ */
section('25. a restore: the copy kept first, the paragraph put back from a stored version, the version after');
if (want(25)) {
  const P = 'v-restore'; await seedPaper(P);
  await adb.doc('users/lead').set({ role: 'editor', name: 'Lena Lead' });
  await adb.doc('users/coau').set({ role: 'editor', name: 'Cole Coauthor' });
  const page = new Y.Doc();                                    // the paper as the restoring author's page holds it
  const edit = (fn) => { let u = null; const h = (x) => { u = u ? Y.mergeUpdates([u, x]) : x; }; page.on('update', h); fn(page.getMap('paper')); page.off('update', h); return u; };
  const body = (pm, sid, bid) => pm.get('sections').toArray().find((x) => x.get('id') === sid).get('children').toArray().find((b) => b.get('id') === bid).get('body');
  const para = (id, text) => ({ id, kind: 'paragraph', body: text });
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad'); return { uid: m[1] }; };
  const call = (uid, body2) => core.handleRequest(Object.assign(vEnv(), { verifyIdToken }), { method: 'POST', authorization: 'Bearer tok-' + uid, body: body2 });
  const vdoc = async (n) => { const d = await adb.doc(`papers/${P}/versions/${String(n).padStart(6, '0')}`).get(); return d.exists ? d.data() : null; };
  const versionCount = async () => (await adb.collection(`papers/${P}/versions`).get()).size;

  await putEdit(P, edit((pm) => page.transact(() => Build.buildInto(pm, { tree: { meta: { title: 'Gels' }, sections: [
    { id: 's-res', kind: 'results', label: 'Results', children: [para('p1', 'Gels reached 30 kPa after ten minutes [@smith2020].'), para('p2', 'Cells spread within four hours.')] }] } }, Y))), { uid: 'lead' });
  eq('(version 1: the paper as first written)', (await core.runJob(vEnv(), P, { reason: 'sweep' })).version.n, 1);

  // the copy asked for when nothing has changed since the last version: that version is the copy
  const b0 = await call('lead', { paperId: P, reason: 'now', version: { kind: 'before', label: 'Before putting a paragraph back' } });
  eq('a copy asked for when the last version already holds the paper: no new version, and the answer names that one', [b0.status, b0.json.ok, b0.json.version.n, b0.json.version.skipped, await versionCount()], [200, true, 1, 'unchanged', 1]);

  // a co-author rewrites p1; the lead decides to put it back, and the copy is kept first
  await putEdit(P, edit((pm) => page.transact(() => { const b = body(pm, 's-res', 'p1'); b.delete(0, b.length); b.insert(0, 'Gels were soft.'); })), { uid: 'coau' });
  skew += 16 * MIN;
  const b1 = await call('lead', { paperId: P, reason: 'now', version: { kind: 'before', label: 'Before putting a paragraph of “Results” back from version 1' } });
  const v2 = await vdoc(2);
  eq('the copy kept before a restore: the waiting edit is folded, and version 2 is of kind "before", named, and the asker\'s', [b1.json.ok, b1.json.folded, b1.json.version.n, v2.kind, v2.label, v2.askedBy, v2.names.lead],
    [true, 1, 2, 'before', 'Before putting a paragraph of “Results” back from version 1', 'lead', 'Lena Lead']);
  eq('…it records the co-author\'s rewrite as theirs', v2.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+')), ['p1:changed:coau']);
  eq('a mentor may not ask for one', (await call('mentor', { paperId: P, reason: 'now', version: { kind: 'before', label: 'x' } })).status, 403);

  // the page reads version 1 back from what the job stored, and puts the paragraph back with the page's own code
  const v1 = await vdoc(1);
  const blobs = {};
  for (const h of v1.sections.map((x) => x.hash).concat(Core.LIBS.map((k) => v1.libs[k]))) blobs[h] = JSON.parse((await adb.doc(`papers/${P}/versionBlobs/${h}`).get()).data().json);
  const target = Core.fromVersion(v1, blobs);
  let rep = null;
  const eRestore = edit(() => { rep = Restore.apply({ Y, yDoc: page }, target, { kind: 'block', id: 'p1' }); });
  eq('the page puts the paragraph back from the stored version, exactly', [rep.changed, rep.equal, rep.blocks.patched, body(page.getMap('paper'), 's-res', 'p1').toString()], [true, true, ['p1'], 'Gels reached 30 kPa after ten minutes [@smith2020].']);
  await putEdit(P, eRestore, { uid: 'lead' });
  skew += 16 * MIN;
  const a1 = await call('lead', { paperId: P, reason: 'now', version: { kind: 'restored', label: 'Put a paragraph of “Results” back from version 1' } });
  const v3 = await vdoc(3);
  eq('the version after: kind "restored", named, the paragraph changed by the one who restored it', [a1.json.version.n, v3.kind, v3.label, v3.changes.list.map((e) => e.b + ':' + e.t + ':' + e.by.join('+'))],
    [3, 'restored', 'Put a paragraph of “Results” back from version 1', ['p1:changed:lead']]);
  eq('…and the section reads as it did in version 1: the same hash, so nothing is stored again', [v3.sections[0].hash === v1.sections[0].hash, v3.contentHash === v1.contentHash], [true, true]);
  const loaded = new Y.Doc(); Y.applyUpdate(loaded, Buffer.from((await stateOf(P)).stateBase64, 'base64'));
  eq('the saved state every page loads holds the restored text', body(loaded.getMap('paper'), 's-res', 'p1').toString(), 'Gels reached 30 kPa after ten minutes [@smith2020].');

  const a2 = await call('lead', { paperId: P, reason: 'now', version: { kind: 'restored', label: 'again' } });
  eq('a "restored" version of a paper that has not changed since is not written twice', [a2.json.version.skipped, a2.json.version.n, await versionCount()], ['unchanged', 3, 3]);
  const odd = await call('lead', { paperId: P, reason: 'now', version: { kind: 'no-such-kind', label: 'Named after all' } });
  eq('a kind the job does not know is a version an author is naming', [(await vdoc(4)).kind, odd.json.version.n], ['named', 4]);
}

/* ════════ 26. the copy a page keeps first, and catching up ════════ */
section('26. conn.keepBefore: a version from the job, or a snapshot; conn.catchUp: every edit the server has');
if (want(26)) {
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad token'); return { uid: m[1] }; };
  const hits = [];
  let mode = 'versions';                 // 'versions' | 'old' (a function from before V4.121) | 'busy' | 'broken'
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    let json = null; try { json = body ? JSON.parse(body) : null; } catch (e) {}
    hits.push({ kind: json && json.version && json.version.kind, label: json && json.version && json.version.label });
    if (mode === 'broken') { res.writeHead(500); res.end('boom'); return; }
    if (mode === 'busy') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, skipped: 'locked' })); return; }
    const r = await core.handleRequest(Object.assign(mode === 'old' ? noVersions() : jobEnv(), { verifyIdToken }), { method: req.method, authorization: req.headers.authorization || '', body: json });
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.json == null ? '' : JSON.stringify(r.json));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const jobUrl = 'http://127.0.0.1:' + server.address().port + '/paperYjsJob';
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
  const versionsOf = async (P) => (await adb.collection(`papers/${P}/versions`).get()).docs.map((d) => d.data()).sort((a, b) => a.n - b.n);
  const snapsOf = async (P) => (await adb.collection(`papers/${P}/snapshots`).get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
  const fails = async (p) => { try { await p; return ''; } catch (e) { return String((e && e.message) || e); } };
  const KT = Object.assign({}, TIMING, { keepJobWait: 4000, keepSnapshotWait: 4000, keepBusyWait: 60, keepBusyTries: 3 });

  const P = 'k-keep'; await seedPaper(P);
  const conn = await device('lead', { token: true, storage: store() }).open(P, { jobUrl, timing: KT });
  conn.yDoc.getText('probe').insert(0, 'typed just now ');           // not yet written when the copy is asked for
  const k1 = await conn.keepBefore('Before putting the whole paper back from version 3');
  const v = await versionsOf(P);
  eq('the copy is a version from the job: what the page had typed is written, folded, and in it', [k1, v.length, v[0].kind, v[0].label, v[0].askedBy, textOf(await stateOf(P)), hits[0].kind],
    [{ n: 1 }, 1, 'before', 'Before putting the whole paper back from version 3', 'lead', 'typed just now ', 'before']);
  const k2 = await conn.keepBefore('Before something else');
  eq('asked again with nothing new: the same version is the copy, and no other is written', [k2, (await versionsOf(P)).length, (await snapsOf(P)).length], [{ n: 1 }, 1, 0]);

  // the job is busy with the paper for a moment (someone has just left it): asked again, it answers
  const PB = 'k-busy-once'; await seedPaper(PB);
  const cb = await device('lead', { token: true, storage: store() }).open(PB, { jobUrl, timing: KT });
  cb.yDoc.getText('probe').insert(0, 'worth waiting for ');
  mode = 'busy';
  setTimeout(() => { mode = 'versions'; }, 90);
  const asksBefore = hits.length;
  const kb = await cb.keepBefore('Before a restore');
  eq('a job that is busy for a moment is asked again, and the copy is a version after all', [kb, hits.length - asksBefore > 1, (await snapsOf(PB)).length], [{ n: 1 }, true, 0]);

  // the job cannot: three ways, each ends in a whole snapshot
  for (const [m, why] of [['old', 'a function that keeps no versions'], ['busy', 'the job still busy with this paper after four tries'], ['broken', 'the function failing']]) {
    mode = m;
    const Pm = 'k-' + m; await seedPaper(Pm);
    const c = await device('coau', { token: true, storage: store() }).open(Pm, { jobUrl, timing: KT });
    c.yDoc.getText('probe').insert(0, 'kept as it is ');
    const k = await c.keepBefore('Before a restore', 'why');
    const sn = (await snapsOf(Pm))[0] || {};
    const back = new Y.Doc(); if (sn.stateBase64) Y.applyUpdate(back, Buffer.from(sn.stateBase64, 'base64'));
    eq('with ' + why + ': a whole snapshot, signed, holding the paper as it is', [k.snapshot === sn.id, sn.name, sn.message, sn.takenBy, sn.before, back.getText('probe').toString(), (await versionsOf(Pm)).length],
      [true, 'Before a restore', 'why', 'coau', true, 'kept as it is ', 0]);
  }
  mode = 'versions';

  // no copy: the caller must not go on
  const reader = await device('mentor', { token: true, storage: store() }).open(P, { jobUrl, timing: KT });
  const noMentor = await fails(reader.keepBefore('Before x'));
  truthy('a mentor gets no copy, and no snapshot is written in their name', /only an author/.test(noMentor) && (await snapsOf(P)).length === 0, noMentor);
  const PL = 'k-locked'; await seedPaper(PL, { checkedOutByUid: 'someone-else' });
  const lockedOut = await device('lead', { token: true, storage: store() }).open(PL, { jobUrl, timing: KT });
  lockedOut.yDoc.getText('probe').insert(0, 'refused ');
  const before = hits.length;
  const noSave = await fails(lockedOut.keepBefore('Before x'));
  truthy('a page whose own typing the server refused gets no copy: it would lack that typing', /has not all reached/.test(noSave) && hits.length === before && (await snapsOf(PL)).length === 0, noSave);
  const PD = 'k-down'; await seedPaper(PD);
  const refuseSnap = (db) => new Proxy(db, { get(t, k) {
    if (k === 'collection') return (n) => { const col = t.collection(n); if (n !== 'papers') return col;
      return new Proxy(col, { get(ct, ck) { if (ck === 'doc') return (id) => { const ref = ct.doc(id); return new Proxy(ref, { get(rt, rk) {
        if (rk === 'collection') return (sub) => (sub === 'snapshots' ? { add: () => Promise.reject(Object.assign(new Error('too large'), { code: 'invalid-argument' })) } : rt.collection(sub));
        const rv = rt[rk]; return typeof rv === 'function' ? rv.bind(rt) : rv; } }); };
        const cv = ct[ck]; return typeof cv === 'function' ? cv.bind(ct) : cv; } }); };
    const v2 = t[k]; return typeof v2 === 'function' ? v2.bind(t) : v2; } });
  mode = 'broken';
  const down = await device('lead', { token: true, storage: store(), wrapDb: refuseSnap }).open(PD, { jobUrl, timing: KT });
  const noCopy = await fails(down.keepBefore('Before x'));
  truthy('the job failing AND the snapshot refused: keepBefore rejects', /too large/.test(noCopy), noCopy);
  mode = 'versions';
  await new Promise((r) => server.close(r));

  /* catchUp. This page's live listener on the edit log is cut (it never delivers), which is what a listener that
   * has fallen behind looks like from the inside. */
  const mute = (PP, st) => { const wrapQuery = (q) => new Proxy(q, { get(t, k) {
      if (k === 'onSnapshot') return () => () => {};
      if (k === 'get') return (...a) => (st.dead ? new Promise(() => {}) : (st.fail ? Promise.reject(new Error('unavailable')) : t.get(...a)));
      if (k === 'where' || k === 'orderBy' || k === 'limit' || k === 'startAfter') return (...a) => wrapQuery(t[k](...a));
      const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; } });
    const wrapDoc = (ref) => new Proxy(ref, { get(t, k) { if (k === 'collection') return (n) => (n === 'yjs_updates' && t.path === 'papers/' + PP ? wrapQuery(t.collection(n)) : t.collection(n)); const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; } });
    const wrapCol = (col) => new Proxy(col, { get(t, k) { if (k === 'doc') return (id) => wrapDoc(id === undefined ? t.doc() : t.doc(id)); const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; } });
    return (db) => new Proxy(db, { get(t, k) { if (k === 'collection') return (n) => (n === 'papers' ? wrapCol(t.collection(n)) : t.collection(n)); const x = t[k]; return typeof x === 'function' ? x.bind(t) : x; } }); };
  const PC = 'k-catch'; await seedPaper(PC);
  const st = { dead: false, fail: false };
  const deaf = await device('lead', { wrapDb: mute(PC, st) }).open(PC);
  const other = await device('coau').open(PC);
  other.yDoc.getText('probe').insert(0, 'from the co-author ');
  await other.flush(3000);
  await sleep(400);
  eq('(a page whose listener has fallen behind does not have a co-author\'s edit)', probe(deaf), '');
  eq('catchUp asks the server, applies what is new, and says the server answered', [await deaf.catchUp(3000), probe(deaf)], [true, 'from the co-author ']);
  eq('…asked again with nothing new: still true, and nothing is applied twice', [await deaf.catchUp(3000), probe(deaf)], [true, 'from the co-author ']);
  deaf.yDoc.getText('probe').insert(0, 'mine ');
  await deaf.flush(3000);
  eq('…its own edits are not applied to itself again', [await deaf.catchUp(3000), probe(deaf)], [true, 'mine from the co-author ']);
  st.fail = true;
  eq('when the server cannot be asked it says so', await deaf.catchUp(3000), false);
  st.fail = false; st.dead = true;
  const t0 = Date.now();
  eq('…and when the server never answers, after the wait it was given', [await deaf.catchUp(250), Date.now() - t0 < 2000], [false, true]);
}

/* ════════ 27. an import over an existing paper keeps a copy first ════════ */
section('27. importing a bundle over a paper: the copy first, or no import');
if (want(27)) {
  const verifyIdToken = async (t) => { const m = /^tok-(.+)$/.exec(t); if (!m) throw new Error('bad token'); return { uid: m[1] }; };
  let up = true;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (!up) { res.writeHead(500); res.end('down'); return; }
    let json = null; try { json = body ? JSON.parse(body) : null; } catch (e) {}
    const r = await core.handleRequest(Object.assign(jobEnv(), { verifyIdToken }), { method: req.method, authorization: req.headers.authorization || '', body: json });
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(r.json == null ? '' : JSON.stringify(r.json));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const jobUrl = 'http://127.0.0.1:' + server.address().port + '/paperYjsJob';
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } }; };
  const ENGINE = readFileSync(ROOT + 'rm/js/paper-import-engine.js', 'utf8');
  const KT = Object.assign({}, TIMING, { keepJobWait: 4000, keepSnapshotWait: 4000, keepBusyWait: 80, keepBusyTries: 3 });
  /* The import engine as the papers list runs it, for one signed-in person. PaperYjs.connect is given the test's
   * job address and timings: nothing here may reach the real function. */
  function engine(uid, o) {
    const dev = device(uid, Object.assign({ token: true, storage: store() }, o || {}));
    const win = { PaperTreeBuild: Build, PaperSchemas: bctx.window.PaperSchemas,
      PaperYjs: Object.assign({}, dev.PY, { connect: (id, opts) => dev.PY.connect(id, Object.assign({ timing: KT, touchActivity: false, jobUrl }, opts || {})).then((c) => { OPEN.push(c); return c; }) }) };
    const fb = { db: () => { throw new Error('not used here'); }, getUser: () => ({ uid }), getProfile: () => ({ name: uid }) };
    new Function('window', 'firebase', 'firebridge', 'api', 'atob', 'Blob', ENGINE).call(win, win, firebase, fb, { load: async () => ({ items: [] }) }, (x) => Buffer.from(x, 'base64').toString('binary'), globalThis.Blob);
    return { run: win.PaperImportEngine.run, dev };
  }
  const para = (id, text) => ({ id, kind: 'paragraph', body: text });
  const bundle = (text) => ({ tree: { meta: { title: 'Gels' }, sections: [{ id: 's1', kind: 'results', label: 'Results', children: [para('p1', text)] }] } });
  const bodyNow = async (P) => {             // what the paper holds: its saved state and every edit in the log
    const d = new Y.Doc(); const stt = await stateOf(P); if (stt && stt.stateBase64) Y.applyUpdate(d, Buffer.from(stt.stateBase64, 'base64'));
    for (const e of (await adb.collection(`papers/${P}/yjs_updates`).get()).docs) Y.applyUpdate(d, Buffer.from(e.data().bytes, 'base64'));
    const secs = d.getMap('paper').get('sections'); return secs && secs.length ? secs.get(0).get('children').toArray().map((b) => String(b.get('body'))).join('|') : '';
  };
  const versionsOf = async (P) => (await adb.collection(`papers/${P}/versions`).get()).docs.map((d) => d.data()).sort((a, b) => a.n - b.n);

  const P = 'i-update'; await seedPaper(P, { checkedOutByUid: 'lead' });
  const first = await engine('lead').run({ manifest: bundle('The paper as first imported.'), assets: {}, slug: P, mode: 'create' });
  eq('(a new paper is imported; nothing is kept first, there being nothing)', [first.ok, first.before, await bodyNow(P)], [true, null, 'The paper as first imported.']);
  // (the importing page asked the job as it left, so version 1 exists by now; a co-author's edit then waits in the log)
  truthy('(the job folded the new paper when the importing page left it)', await until(async () => (await versionsOf(P)).length === 1 && (await jobOf(P)).lockAt === 0, 6000));
  const late = new Y.Doc(); Y.applyUpdate(late, Buffer.from((await stateOf(P)).stateBase64, 'base64'));
  let lateEdit = null; late.on('update', (u) => { lateEdit = u; });
  const lb = late.getMap('paper').get('sections').get(0).get('children').get(0).get('body'); lb.insert(lb.length, ' Then a co-author added this.');
  await adb.doc('papers/' + P).update({ checkedOutByUid: null });       // (typed before the paper was checked out)
  await putEdit(P, lateEdit, { uid: 'coau' });
  await adb.doc('papers/' + P).update({ checkedOutByUid: 'lead' });
  skew += 16 * MIN;
  const second = await engine('lead').run({ manifest: bundle('The paper as edited in the repository.'), assets: {}, slug: P, mode: 'update' });
  const vs = await versionsOf(P);
  const kept = vs.find((x) => x.kind === 'before');
  const blob = kept ? JSON.parse((await adb.doc(`papers/${P}/versionBlobs/${kept.sections[0].hash}`).get()).data().json) : null;
  eq('an update keeps a version first, and that version is the paper as it WAS, the last edit included', [second.ok, second.before && second.before.n === (kept && kept.n), kept && kept.label, blob && blob.children[0].body, kept && kept.changes.list.map((e) => e.b + ':' + e.by.join('+'))],
    [true, true, 'Before the bundle was imported over it', 'The paper as first imported. Then a co-author added this.', ['p1:coau']]);
  eq('…and then replaces the paper', await bodyNow(P), 'The paper as edited in the repository.');

  // no copy can be kept: the job is down and the snapshot is refused
  up = false;
  const refuseSnap = (db) => new Proxy(db, { get(t, k) {
    if (k === 'collection') return (n) => { const col = t.collection(n); if (n !== 'papers') return col;
      return new Proxy(col, { get(ct, ck) { if (ck === 'doc') return (id) => { const ref = ct.doc(id); return new Proxy(ref, { get(rt, rk) {
        if (rk === 'collection') return (sub) => (sub === 'snapshots' ? { add: () => Promise.reject(Object.assign(new Error('refused'), { code: 'permission-denied' })) } : rt.collection(sub));
        const rv = rt[rk]; return typeof rv === 'function' ? rv.bind(rt) : rv; } }); };
        const cv = ct[ck]; return typeof cv === 'function' ? cv.bind(ct) : cv; } }); };
    const v2 = t[k]; return typeof v2 === 'function' ? v2.bind(t) : v2; } });
  let msg = '';
  try { await engine('lead', { wrapDb: refuseSnap }).run({ manifest: bundle('A third text that must not land.'), assets: {}, slug: P, mode: 'update' }); } catch (e) { msg = String(e.message || e); }
  truthy('with no copy kept, the import does not run and says why', /could not be kept/.test(msg) && /not imported/.test(msg), msg);
  eq('…and the paper is as it was', await bodyNow(P), 'The paper as edited in the repository.');
  // the job down, the snapshot allowed: the copy is a snapshot, and the import runs
  const third = await engine('lead').run({ manifest: bundle('A fourth text.'), assets: {}, slug: P, mode: 'update' });
  const snaps = (await adb.collection(`papers/${P}/snapshots`).get()).docs.map((d) => d.data());
  eq('with the job down the copy is a snapshot, and the import runs', [third.ok, !!(third.before && third.before.snapshot), snaps.length, snaps[0] && snaps[0].name, await bodyNow(P)],
    [true, true, 1, 'Before the bundle was imported over it', 'A fourth text.']);
  await new Promise((r) => server.close(r));
}

/* ── done ── */
for (const c of OPEN) { try { c.disconnect(); } catch (e) {} }
console.warn = quietWarn; console.info = quietInfo;
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) console.log('failed: ' + failures.join(' · '));
await sleep(300);
await env.cleanup().catch(() => {});
await adminSdk.app().delete().catch(() => {});
process.exit(fail ? 1 : 0);
