/* paper-sync-e2e.test.mjs — V4.119: the paper builder's sync, end to end.
 * ============================================================================
 * rm/js/paper-yjs.js is loaded and run verbatim (the bytes the site ships)
 * against the Firestore emulator with the REAL firestore.rules, as signed-in
 * authors and a mentor, with the Yjs the Cloud Functions install. Nothing is
 * mocked except the browser shell (window, document, navigator).
 *
 * What it pins (plan: CodeLog/ClaudesPlan/V4.119_paper_safe_sync.md):
 *   1. a failed read of the saved state stops the open and writes nothing;
 *   2. an edit that commits late, with a lower `seq` than one already seen,
 *      still reaches a co-author who is live;
 *   3. an edit left below the compactor's mark still reaches a fresh open,
 *      and one stranded long ago is held back, counted, not applied;
 *   4. a new saved state is applied to a page that is already open;
 *   5. a new client's `seq` sorts after every `seq` it has seen, so the
 *      listener of a tab still running the old code receives it;
 *   6. two people opening a brand-new paper together end with ONE structure
 *      and ONE seed;
 *   7. an edit whose write is refused is kept, reported, and written when the
 *      refusal ends;
 *   8. disconnect() resolves only when the last edit is written;
 *   9. presence stops when the tab is hidden and starts again when shown;
 *  10. a mentor's open writes nothing.
 *
 * Setup + run (same harness as paper-checkout-rules.test.mjs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node paper-sync-e2e.test.mjs"
 *
 * To see what the code before V4.119 did, point it at an older copy:
 *   PAPER_YJS_SRC=/path/to/old/paper-yjs.js  (same command)
 * ============================================================================ */

import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { doc, setDoc, updateDoc, getDocs, getDoc, deleteDoc, collection, serverTimestamp, setLogLevel } from 'firebase/firestore';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const Y = require(process.env.YJS_PATH || '../../functions/node_modules/yjs');   // YJS_PATH: try another Yjs build

const ROOT = new URL('../../', import.meta.url).pathname;
const SRC = process.env.PAPER_YJS_SRC || (ROOT + 'rm/js/paper-yjs.js');
const SOURCE = readFileSync(SRC, 'utf8');
const LEGACY = !/useYjs/.test(SOURCE);           // a copy from before V4.119
const PID = 'demo-mcgheelab-paper';

/* PAPER_RULES=/path/to/firestore.rules runs everything against another copy of the rules: the ones live in
 * production before V4.119's are deployed. The page reaches the site (FTP, end of turn) before
 * `firebase deploy --only firestore:rules` is run by hand, so it must work on both. */
const RULES_FILE = process.env.PAPER_RULES || (ROOT + 'firestore.rules');
const RULES = readFileSync(RULES_FILE, 'utf8');
const UNRULED = !/yjs_control/.test(RULES);       // the seed-claim rule is not in this copy
const env = await initializeTestEnvironment({
  projectId: PID,
  firestore: { rules: RULES, host: '127.0.0.1', port: 8199 },
});

/* ── reporting ── */
let pass = 0, fail = 0;
const failures = [];
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); failures.push(name); fail++; }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function section(t) { console.log('\n── ' + t + ' ──'); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  const t0 = Date.now();
  for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(40); }
}
const quietWarn = console.warn; console.warn = () => {};   // the module logs each refusal; the assertions say what matters

/* ── the browser shell ── */
function makeDocument() {
  const L = {};
  return {
    visibilityState: 'visible',
    addEventListener(t, f) { (L[t] = L[t] || []).push(f); },
    removeEventListener(t, f) { L[t] = (L[t] || []).filter((x) => x !== f); },
    fire(t) { (L[t] || []).slice().forEach((f) => { try { f({ type: t }); } catch (e) {} }); },
  };
}
const TIMING = { throttle: 30, heartbeat: 250, presenceIdle: 60000, retryBase: 60, refusedRetry: 250, snapshotWait: 4000, disconnectWait: 5000 };
const OPEN = [];

/* One device: its own Firestore client (so its own cache), its own copy of the module. */
function device(uid, name, wrapDb, source) {
  let db = env.authenticatedContext(uid).firestore();
  const raw = db;
  if (wrapDb) db = wrapDb(db);
  const document = makeDocument();
  const window = { __Y: Y, addEventListener() {}, removeEventListener() {} };
  const firebridge = { db: () => db, getUser: () => ({ uid, email: uid + '@test.lab' }), getProfile: () => ({ name: name || uid }) };
  const api = { invalidate: async () => {} };
  let src = source || SOURCE;
  if (!/useYjs/.test(src)) src = src.replace('import(YJS_CDN)', 'Promise.resolve(window.__Y)');
  new Function('window', 'firebase', 'firebridge', 'api', 'document', 'navigator', src)
    .call(window, window, firebase, firebridge, api, document, {});
  const PY = window.PaperYjs;
  if (PY.useYjs) PY.useYjs(Y);
  return {
    uid, db: raw, document, PY,
    async open(paperId, opts) {
      const conn = await PY.connect(paperId, Object.assign({ timing: TIMING, touchActivity: false }, opts || {}));
      OPEN.push(conn); return conn;
    },
  };
}

/* ── server-side helpers (rules off: what the Admin SDK or the compactor writes) ── */
async function admin(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }
async function seedPaper(id, mirror) {
  await admin(async (d) => {
    for (const u of ['lead', 'coau', 'third', 'mentor', 'other']) await setDoc(doc(d, 'users/' + u), { role: 'editor' });
    await setDoc(doc(d, 'projects/' + id), { type: 'paper', title: id, status: 'drafting', lead_author_uid: 'lead', coauthor_uids: ['coau', 'third'] });
    await setDoc(doc(d, 'papers/' + id), Object.assign({ authorUids: ['lead', 'coau', 'third'], mentorUids: ['mentor'], title: id, status: 'drafting', checkedOutByUid: null }, mirror || {}));
  });
}
async function logIds(id) { let ids = []; await admin(async (d) => { ids = (await getDocs(collection(d, `papers/${id}/yjs_updates`))).docs.map((x) => x.id); }); return ids.sort(); }
const pad = (n) => String(n).padStart(16, '0');
const b64 = (u8) => Buffer.from(u8).toString('base64');
const probe = (conn) => conn.yDoc.getText('probe').toString();
/* A second replica of `fromDoc`, an insert made on it, and the Yjs update that carries the insert. */
function ghostEdit(fromDoc, text) {
  const g = new Y.Doc(); Y.applyUpdate(g, Y.encodeStateAsUpdate(fromDoc));
  let u = null; g.on('update', (x) => { u = x; });
  g.getText('probe').insert(g.getText('probe').length, text);
  return { doc: g, bytes: b64(u) };
}

console.log(LEGACY ? '\n(running against a copy from BEFORE V4.119: ' + SRC + ')' : '\n(rm/js/paper-yjs.js)');
if (UNRULED) console.log('(rules WITHOUT the seed claim: ' + RULES_FILE + ')');

/* ════════ 1. a failed read of the saved state stops the open ════════ */
section('1. a failed read of the saved state');
{
  const P = 'p-failed-read'; await seedPaper(P);
  const failing = (db) => {
    const isSnap = (ref) => ref && ref.path === `papers/${P}/yjs_snapshot/state`;
    const offline = () => Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
    const wrapDoc = (ref) => new Proxy(ref, { get(t, k) {
      if (isSnap(t) && k === 'get') return () => Promise.reject(offline());
      if (isSnap(t) && k === 'onSnapshot') return (...a) => {
        const obs = a.find((x) => x && typeof x === 'object' && typeof x.error === 'function');
        const fns = a.filter((x) => typeof x === 'function');
        const err = obs ? obs.error.bind(obs) : fns[1];
        setTimeout(() => { if (err) err(offline()); }, 10); return () => {};
      };
      if (k === 'collection') return (n) => wrapCol(t.collection(n));
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
    const wrapCol = (col) => new Proxy(col, { get(t, k) {
      if (k === 'doc') return (id) => wrapDoc(id === undefined ? t.doc() : t.doc(id));
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
    return new Proxy(db, { get(t, k) {
      if (k === 'collection') return (n) => wrapCol(t.collection(n));
      const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
    } });
  };
  // the paper has content: one edit in the log
  const seedDoc = new Y.Doc(); let u0 = null; seedDoc.on('update', (x) => { u0 = x; }); seedDoc.getText('probe').insert(0, 'REAL ');
  await admin(async (d) => { await setDoc(doc(d, `papers/${P}/yjs_snapshot/state`), { stateBase64: b64(Y.encodeStateAsUpdate(seedDoc)), seq: pad(Date.now()) + '-aa-aaaaaa', savedAt: serverTimestamp(), savedBy: 'compactor' }); });
  const dev = device('lead', 'Lead', failing);
  let conn = null, err = null;
  try { conn = await dev.open(P); } catch (e) { err = e; }
  truthy('the open is refused', !!err && !conn, conn ? 'connect() resolved with an EMPTY document (text: ' + JSON.stringify(probe(conn)) + ') — the editor would now seed over the real paper' : '');
  truthy('the error says why', !!err && /load/i.test(String(err.code || err.message)), err ? String(err.code || err.message) : 'no error');
  await sleep(200);
  eq('nothing was written to the edit log', (await logIds(P)).length, 0);
}

/* ════════ 2. a late commit with a lower seq reaches a live co-author ════════ */
section('2. an edit that commits late still reaches a live co-author');
{
  const P = 'p-late-live'; await seedPaper(P);
  const lead = await device('lead', 'Lead').open(P);
  lead.yDoc.getText('probe').insert(0, 'A ');
  await until(async () => (await logIds(P)).length >= 1, 3000);
  const ghost = ghostEdit(lead.yDoc, 'LATE ');             // typed a minute ago by a third author…
  const opener = await device('coau', 'Coau').open(P);     // …a co-author opens now and has seen the newest seq
  eq('the co-author opens with what is there', probe(opener), 'A ');
  const lowSeq = pad(Date.now() - 60000) + '-gh-ghost1';   // …and the third author's write commits only now
  await setDoc(doc(device('third').db, `papers/${P}/yjs_updates/${lowSeq}`), { bytes: ghost.bytes, seq: lowSeq, originId: 'ghost', authorUid: 'third', ts: serverTimestamp() });
  const got = await until(() => /LATE/.test(probe(opener)), 2500);
  truthy('the live co-author receives it', got, 'still ' + JSON.stringify(probe(opener)) + ' — every later edit by that author is now invisible to them');
  const fresh = await device('third', 'Third').open(P);
  truthy('a fresh open has it', /LATE/.test(probe(fresh)), JSON.stringify(probe(fresh)));
}

/* ════════ 3. edits below the compactor's mark ════════ */
section('3. edits left below the compactor\'s mark');
{
  const P = 'p-stranded'; await seedPaper(P);
  const s0 = new Y.Doc(); s0.getText('probe').insert(0, 'BASE ');
  const mark = pad(Date.now()) + '-cc-compac';
  const old = ghostEdit(s0, 'OLD ');                        // stranded two days ago, by an earlier compaction
  const oldSeq = pad(Date.now() - 2 * 86400000) + '-gh-oldold';
  await admin(async (d) => {
    await setDoc(doc(d, `papers/${P}/yjs_updates/${oldSeq}`), { bytes: old.bytes, seq: oldSeq, originId: 'ghost-old', authorUid: 'third', ts: new Date(Date.now() - 2 * 86400000) });
    await setDoc(doc(d, `papers/${P}/yjs_snapshot/state`), { stateBase64: b64(Y.encodeStateAsUpdate(s0)), seq: mark, savedAt: serverTimestamp(), savedBy: 'compactor' });
  });
  await sleep(60);
  const freshEdit = ghostEdit(s0, 'FRESH ');                // commits after the compaction, stamped before its mark
  const lowSeq = pad(Date.now() - 120000) + '-gh-fresh1';
  await setDoc(doc(device('third').db, `papers/${P}/yjs_updates/${lowSeq}`), { bytes: freshEdit.bytes, seq: lowSeq, originId: 'ghost-fresh', authorUid: 'third', ts: serverTimestamp() });
  const conn = await device('lead', 'Lead').open(P);
  truthy('the saved state is loaded', /BASE/.test(probe(conn)), JSON.stringify(probe(conn)));
  truthy('an edit committed after the compaction is loaded', /FRESH/.test(probe(conn)), JSON.stringify(probe(conn)) + ' — it is in the log and no one will ever load it');
  truthy('an edit stranded long ago is not applied unannounced', !/OLD/.test(probe(conn)), JSON.stringify(probe(conn)));
  eq('…and it is counted as held', conn.heldCount, 1);
}

/* ════════ 4. a new saved state reaches an open page ════════ */
section('4. a new saved state reaches a page that is already open');
{
  const P = 'p-generation'; await seedPaper(P);
  const s0 = new Y.Doc(); s0.getText('probe').insert(0, 'BASE ');
  await admin(async (d) => { await setDoc(doc(d, `papers/${P}/yjs_snapshot/state`), { stateBase64: b64(Y.encodeStateAsUpdate(s0)), seq: pad(Date.now()) + '-cc-gen001', savedAt: serverTimestamp(), savedBy: 'compactor' }); });
  const conn = await device('lead', 'Lead').open(P);
  eq('opens on the first saved state', probe(conn), 'BASE ');
  s0.getText('probe').insert(5, 'COMPACTED ');             // content this page never received as an edit
  await admin(async (d) => { await setDoc(doc(d, `papers/${P}/yjs_snapshot/state`), { stateBase64: b64(Y.encodeStateAsUpdate(s0)), seq: pad(Date.now()) + '-cc-gen002', savedAt: serverTimestamp(), savedBy: 'compactor' }); });
  truthy('the open page takes the new one', await until(() => /COMPACTED/.test(probe(conn)), 2500), JSON.stringify(probe(conn)));
}

/* ════════ 5. a new client's seq sorts after every seq it has seen ════════ */
section('5. the seq a client writes sorts after every seq it has seen');
{
  const P = 'p-fast-clock'; await seedPaper(P);
  const g = new Y.Doc(); let u = null; g.on('update', (x) => { u = x; }); g.getText('probe').insert(0, 'FAST ');
  const future = pad(Date.now() + 3600000) + '-ff-future';  // written by a laptop whose clock is an hour fast
  await setDoc(doc(device('third').db, `papers/${P}/yjs_updates/${future}`), { bytes: b64(u), seq: future, originId: 'fast', authorUid: 'third', ts: serverTimestamp() });
  const conn = await device('lead', 'Lead').open(P);
  conn.yDoc.getText('probe').insert(0, 'MINE ');
  const ids = await until(async () => { const x = await logIds(P); return x.length >= 2 ? x : null; }, 3000);
  const mine = (ids || []).find((x) => x !== future);
  truthy('it sorts after the fast clock\'s edit, so an old tab listening on `seq >` receives it', !!mine && mine > future, 'wrote ' + mine + ' (the fast one is ' + future + ')');
}

/* ════════ 6. two people open a brand-new paper together ════════ */
section('6. two people open a brand-new paper together');
{
  const P = 'p-brand-new'; await seedPaper(P);
  const dA = device('lead', 'Lead'), dB = device('coau', 'Coau');
  const [a, b] = await Promise.all([dA.open(P), dB.open(P)]);
  if (!dA.PY.ensureStructure) {
    bad('one structure, one seed', 'this copy has no ensureStructure / claimSeed: each opener creates its own top-level keys and seeds');
  } else {
    truthy('both opens are confirmed by the server', a.serverConfirmed && b.serverConfirmed);
    truthy('neither found any history', !a.hadHistory && !b.hadHistory);
    dA.PY.ensureStructure(a, { persist: true }); dB.PY.ensureStructure(b, { persist: true });
    const [wa, wb] = await Promise.all([a.claimSeed('template'), b.claimSeed('template')]);
    if (UNRULED) {
      // Without the rule there is no claim to take: a new paper must still get its template, as before V4.119.
      eq('with the claim\'s rule not deployed, seeding is not blocked', [wa, wb], [true, true]);
      truthy('…and the page knows the claim is missing', a.seedClaimMissing() && b.seedClaimMissing());
    } else eq('exactly one of them may seed', [wa, wb].filter(Boolean).length, 1);
    const [w, l] = wa ? [a, b] : [b, a];
    const secs = w.yDoc.getMap('paper').get('sections');
    w.yDoc.transact(() => { ['Introduction', 'Methods'].forEach((label) => { const m = new Y.Map(); secs.push([m]); m.set('label', label); }); });
    await w.flush(4000); await w.seedDone();
    const labels = (c) => c.yDoc.getMap('paper').get('sections').toArray().map((m) => m.get('label'));
    truthy('the other one receives the seed in ITS sections array', await until(() => labels(l).length === 2, 3000), JSON.stringify(labels(l)));
    eq('both hold the same sections', labels(l), labels(w));
    const third = await device('third', 'Third').open(P);
    eq('a later open sees one seed', labels(third), ['Introduction', 'Methods']);
    truthy('…and finds history, so it will not seed', third.hadHistory);
    if (!UNRULED) eq('…and may not claim', await third.claimSeed('template'), false);
    eq('nothing is missing for it', dA.PY.missingStructure(third), []);
  }
}

/* ════════ 7. a refused write is kept ════════ */
section('7. an edit whose write is refused is kept');
{
  const P = 'p-refused'; await seedPaper(P);
  const conn = await device('coau', 'Coau').open(P);
  conn.yDoc.getText('probe').insert(0, 'BEFORE ');
  await until(async () => (await logIds(P)).length >= 1, 3000);
  await admin(async (d) => { await updateDoc(doc(d, 'papers/' + P), { checkedOutByUid: 'lead' }); });   // checked out by someone else, mid-session
  const states = [];
  if (conn.onSaveState) conn.onSaveState((s) => states.push(s.state));
  conn.yDoc.getText('probe').insert(0, 'DURING ');
  if (!conn.onSaveState) {
    await sleep(700);
    await admin(async (d) => { await updateDoc(doc(d, 'papers/' + P), { checkedOutByUid: null }); });
    await sleep(700);
    const fresh = await device('lead', 'Lead').open(P);
    truthy('the refused edit is written once the refusal ends', /DURING/.test(probe(fresh)), 'a fresh open has ' + JSON.stringify(probe(fresh)) + ' — the writer still sees "DURING" on screen and it was never saved');
  } else {
    truthy('the page is told it is not saved', await until(() => conn.getSaveState().state === 'error', 3000), JSON.stringify(states));
    eq('the refused edit is not in the log', (await logIds(P)).length, 1);
    await admin(async (d) => { await updateDoc(doc(d, 'papers/' + P), { checkedOutByUid: null }); });
    truthy('it is written once the refusal ends', await until(() => conn.getSaveState().state === 'saved', 4000), JSON.stringify(conn.getSaveState()));
    const fresh = await device('lead', 'Lead').open(P);
    truthy('a fresh open has both edits', /DURING/.test(probe(fresh)) && /BEFORE/.test(probe(fresh)), JSON.stringify(probe(fresh)));
  }
}

/* ════════ 8. disconnect() waits for the last edit ════════ */
section('8. disconnect() resolves when the last edit is written');
{
  const P = 'p-disconnect'; await seedPaper(P);
  const conn = await device('lead', 'Lead').open(P);
  conn.yDoc.getText('probe').insert(0, 'LAST WORDS');
  await conn.disconnect();
  eq('the edit is in the log when disconnect() resolves', (await logIds(P)).length, 1);
}

/* ════════ 9. presence follows the tab ════════ */
section('9. presence stops when the tab is hidden');
{
  const P = 'p-presence'; await seedPaper(P);
  const dev = device('lead', 'Lead');
  const conn = await dev.open(P);
  const here = async () => { let e = false; await admin(async (d) => { e = (await getDoc(doc(d, `papers/${P}/presence/lead`))).exists(); }); return e; };
  truthy('present while the tab is visible', await until(here, 3000));
  dev.document.visibilityState = 'hidden'; dev.document.fire('visibilitychange');
  truthy('gone once it is hidden', await until(async () => !(await here()), 3000), 'the presence record is still there');
  await sleep(TIMING.heartbeat * 3);
  truthy('and it stays gone: no heartbeat from a hidden tab', !(await here()), 'a heartbeat rewrote it');
  dev.document.visibilityState = 'visible'; dev.document.fire('visibilitychange');
  truthy('back when the tab is shown', await until(here, 3000));
  await conn.disconnect();
  truthy('removed on disconnect', await until(async () => !(await here()), 3000));
}

/* ════════ 10. a mentor's open writes nothing ════════ */
section('10. a mentor opens read-only');
{
  const P = 'p-mentor'; await seedPaper(P);
  const lead = await device('lead', 'Lead').open(P);
  lead.yDoc.getText('probe').insert(0, 'TEXT ');
  await until(async () => (await logIds(P)).length >= 1, 3000);
  const dev = device('mentor', 'Mentor');
  const conn = await dev.open(P);
  eq('the mentor reads the paper', probe(conn), 'TEXT ');
  if (dev.PY.ensureStructure) {
    dev.PY.ensureStructure(conn, { persist: false });
    truthy('the missing keys exist locally', conn.yDoc.getMap('paper').has('sections'));
  }
  await sleep(400);
  eq('the edit log is untouched', (await logIds(P)).length, 1);
}

/* ════════ 11. a tab still running the old code, beside a new one ════════ */
section('11. a tab still running the code from before V4.119, beside a new one');
{
  let OLD = null;
  try { OLD = execSync('git show 2d238fe1:rm/js/paper-yjs.js', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) {}
  if (LEGACY || !OLD) {
    console.log('  --    skipped (' + (LEGACY ? 'already running the old code' : 'commit 2d238fe1 is not in this clone') + ')');
  } else {
    const P = 'p-old-and-new'; await seedPaper(P);
    const oldTab = await device('lead', 'Lead', null, OLD).open(P);
    const newTab = await device('coau', 'Coau').open(P);
    oldTab.yDoc.getText('probe').insert(0, 'old ');
    truthy('the new page receives the old tab\'s edit', await until(() => /old/.test(probe(newTab)), 3000), JSON.stringify(probe(newTab)));
    newTab.yDoc.getText('probe').insert(0, 'new ');
    truthy('the old tab receives the new page\'s edit', await until(() => /new/.test(probe(oldTab)), 3000), JSON.stringify(probe(oldTab)));
    oldTab.yDoc.getText('probe').insert(0, 'again ');
    truthy('and back again', await until(() => /again/.test(probe(newTab)), 3000), JSON.stringify(probe(newTab)));
    await newTab.flush(3000); await sleep(400);
    const freshOld = await device('third', 'Third', null, OLD).open(P);
    eq('a fresh open on the old code reads what both wrote', probe(freshOld), probe(newTab));
    const freshNew = await device('third', 'Third').open(P);
    eq('a fresh open on the new code reads the same', probe(freshNew), probe(newTab));
  }
}

/* ── done ── */
for (const c of OPEN) { try { c.disconnect(); } catch (e) {} }
console.warn = quietWarn;
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) console.log('failed: ' + failures.join(' · '));
await sleep(300);
await env.cleanup().catch(() => {});
process.exit(fail ? 1 : 0);
