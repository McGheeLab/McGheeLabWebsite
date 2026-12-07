/* ================================================================
   scientia-hub-quiet.emulator.js — V4.154 — the hub's background syncs
   run when there is something to do, on real Firestore code paths, and
   what each call reads (counted by wrapping the Firestore client).
   Against the Firestore EMULATOR only. Not part of run-all:
     firebase emulators:exec --only firestore --project demo-scientia \
       "node functions/test/scientia-hub-quiet.emulator.js"
   ================================================================ */
'use strict';
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('set FIRESTORE_EMULATOR_HOST (this test never touches the real database)'); process.exit(2); }
process.env.GCLOUD_PROJECT = 'demo-scientia';
const assert = require('assert');
const admin = require('firebase-admin'); admin.initializeApp({ projectId: 'demo-scientia' });
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const F = require('@google-cloud/firestore');
const { FirestoreHub, shareEnv, _syncsOffReset } = require('../scientia-hub');
const C = require('../scientia-hub-core');
const SH = require('../scientia-share-core');

/* ---- every document read, counted the way Firestore bills it (an empty query costs one) ---- */
let READS = 0;
const wrap = (proto, name, count) => { const f = proto[name]; proto[name] = async function (...a) { const r = await f.apply(this, a); READS += count(r, a); return r; }; };
wrap(F.Query.prototype, 'get', r => Math.max(1, r.size));
wrap(F.DocumentReference.prototype, 'get', () => 1);
wrap(F.Firestore.prototype, 'getAll', r => r.length);
wrap(F.Transaction.prototype, 'get', r => (r && typeof r.size === 'number') ? Math.max(1, r.size) : 1);
const db = getFirestore();
wrap(Object.getPrototypeOf(db.collection('x').count()), 'get', () => 1);
async function reads(fn) { const before = READS; const out = await fn(); return { out, n: READS - before }; }

let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log('✓ ' + name); } catch (e) { failed++; console.error('✗ ' + name + '\n   ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n   ')); } }
const put = (store, rec) => ({ store, id: rec.id, rec, prev: null, base: Number.MAX_SAFE_INTEGER });
const ago = ms => Timestamp.fromMillis(Date.now() - ms);
/** every job's interval passed (as if the last run were three hours ago); `keep` names stamps left as they are */
async function age(uid, keep) {
  const f = {}; for (const j of C.QUIET_JOBS) if (!(keep || []).includes(j.at)) f[j.at] = ago(3 * 3600e3);
  if (!(keep || []).includes('mirrorAt')) f.mirrorAt = ago(3 * 3600e3);
  await db.doc('userData/' + uid + '/scientia/hub').set(f, { merge: true });
}
const hubDoc = async uid => (await db.doc('userData/' + uid + '/scientia/hub').get()).data() || {};

(async () => {
  const U = 'quietU' + Date.now().toString(36), who = { uid: U, name: 'Ada', kind: 'browser' };
  const hub = new FirestoreHub(U);
  await db.doc('users/' + U).set({ role: 'member', name: 'Ada' });
  for (let i = 1; i <= 3; i++) await db.doc('items/qlib' + i + U).set({ type: 'paper', title: 'Paper ' + i, meta: { library: { is_library_entry: true, doi: '10.1/q' + i, year: '2024', authors: [{ family: 'Lee', given: 'A' }] } } });
  // a notebook of 10 notes and 300 components, and a project from RM
  const ops = [put('projects', { id: 'rm-p-q', rm: true, rmId: 'pq', name: 'Gel stiffness', rmKind: 'project' })];
  for (let n = 0; n < 10; n++) {
    const ids = []; for (let b = 0; b < 30; b++) { const id = 'b' + n + '_' + b; ids.push(id); ops.push(put('blocks', { id, docId: 'd' + n, kind: 'text', status: 'live', body: { text: 'line ' + b } })); }
    ops.push(put('documents', { id: 'd' + n, title: 'Note ' + n, blockIds: ids, projectId: n === 0 ? 'rm-p-q' : null }));
  }
  await hub.push({ dev: 'web', name: 'Online', ops });

  await test('the first look reads the whole notebook once (no cursor yet), and files the note under its project', async () => {
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: false }));
    assert.strictEqual(out.up.read, 'all', JSON.stringify(out.up));
    assert.ok(n >= 300, 'read ' + n);
    assert.ok((await db.doc('scientiaNotes/' + C.noteIndexId(U, 'd0')).get()).exists, 'the notes index has the note in the RM project');
    assert.strictEqual(out.library.total, 3);
  });

  await test('the look after it settles: the syncs’ own writes are read from the log (a few ops), not the notebook', async () => {
    await age(U);
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: true }));
    assert.strictEqual(out.up.read, 'changes', JSON.stringify(out.up)); assert.ok(n < 40, 'read ' + n);
  });

  await test('nobody at it, nothing changed: a pull from an old tab starts nothing that reads the notebook', async () => {
    await age(U);
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: true }));
    assert.deepStrictEqual(Object.keys(out), ['shares'], JSON.stringify(out));
    assert.ok(n <= 6, 'read ' + n);
  });

  await test('someone at it, nothing changed: what comes from RM runs; the library is one count; no notebook scan', async () => {
    await age(U); await db.doc('userData/' + U + '/scientia/hub').set({ mirrorAt: ago(60e3) }, { merge: true });
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: false }));
    assert.deepStrictEqual(Object.keys(out).sort(), ['library', 'projects', 'shares', 'tasks', 'week', 'when'], JSON.stringify(out));
    assert.strictEqual(out.library.checked, true);
    assert.ok(n <= 40, 'read ' + n);
  });

  await test('nothing due: a call reads the hub doc and stops', async () => {
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: false }));
    assert.deepStrictEqual(out, {}); assert.ok(n <= 2, 'read ' + n);
  });

  await test('a task component added offline: it reaches RM, and the run reads what changed, not the notebook', async () => {
    const d = (await hub.allRows()).find(r => r.store === 'documents' && r.id === 'd3').rec;
    await hub.push({ dev: 'desk', name: 'Desktop', ops: [put('blocks', { id: 'tq1', docId: 'd3', kind: 'task', status: 'live', body: { text: 'Order beads' }, task: { due: null } }), put('documents', Object.assign({}, d, { blockIds: d.blockIds.concat('tq1') }))] });
    await age(U);
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: true }));
    assert.deepStrictEqual([out.up.read, out.up.tasks], ['changes', 1], JSON.stringify(out.up));
    const pairs = (await hubDoc(U)).rmTasks || {}, taskId = Object.keys(pairs).find(k => pairs[k] === 'tq1');
    assert.ok(taskId && (await db.doc('userData/' + U + '/tasks/' + taskId).get()).exists, 'the RM task exists');
    assert.ok(n < 60, 'read ' + n);
    assert.strictEqual((await hubDoc(U)).upSeq >= (await hubDoc(U)).seq - 1, true, 'the cursor moved on');
  });

  await test('…and the next look, after its own write-back, settles and then stops', async () => {
    await age(U); const a = await hub.quietSyncs(who, { quiet: true });
    assert.ok(a.up && a.up.tasks === 0, JSON.stringify(a.up));
    await age(U); const b = await hub.quietSyncs(who, { quiet: true });
    assert.ok(!b.up, 'nothing changed since: syncUp does not run ' + JSON.stringify(b));
  });

  await test('a ✓ on a My Week step from a component reaches the step, reading only what changed', async () => {
    const today = C.todayIn(C.LAB_TZ, Date.now());
    await db.doc('userData/' + U + '/dayPlans/sq1').set({ title: 'Run ELISA', date: today, status: 'planned' });
    await hub.push({ dev: 'web', name: 'Online', ops: [put('blocks', { id: 'b1_1', docId: 'd1', kind: 'text', status: 'live', body: { text: 'Beads washed' }, myweek: [{ stepId: 'sq1', title: 'Run ELISA', date: today, pending: true }] })] });
    await age(U);
    const { out, n } = await reads(() => hub.quietSyncs(who, { quiet: true }));
    assert.deepStrictEqual([out.ticks.sent, out.ticks.failed], [1, 0], JSON.stringify(out.ticks));
    assert.notStrictEqual((await db.doc('userData/' + U + '/dayPlans/sq1').get()).data().status, 'planned', 'the step moved');
    assert.ok(n < 80, 'read ' + n);
  });

  await test('a note moved into the RM project is filed; a component edit elsewhere reads no projects', async () => {
    const d = (await hub.allRows()).find(r => r.store === 'documents' && r.id === 'd5').rec;
    await hub.push({ dev: 'web', name: 'Online', ops: [put('documents', Object.assign({}, d, { projectId: 'rm-p-q' }))] });
    await age(U); await hub.quietSyncs(who, { quiet: true });
    assert.ok((await db.doc('scientiaNotes/' + C.noteIndexId(U, 'd5')).get()).exists);
    const blk = (await hub.allRows()).find(r => r.store === 'blocks' && r.id === 'b7_3').rec;
    await hub.push({ dev: 'web', name: 'Online', ops: [put('blocks', Object.assign({}, blk, { body: { text: 'edited' } }))] });
    await age(U);
    const { out } = await reads(() => hub.quietSyncs(who, { quiet: true, only: ['notes'] }));
    assert.deepStrictEqual(out.notes && [out.notes.full, out.notes.written], [false, 0], JSON.stringify(out.notes));
  });

  await test('the library: a paper added in RM arrives at the next check (a count); a whole mirror only every half hour', async () => {
    await db.doc('items/qlib4' + U).set({ type: 'paper', title: 'Paper 4', meta: { library: { is_library_entry: true, doi: '10.1/q4', year: '2025', authors: [{ family: 'Kim', given: 'B' }] } } });
    await age(U); await db.doc('userData/' + U + '/scientia/hub').set({ mirrorAt: ago(60e3) }, { merge: true });
    const { out } = await reads(() => hub.quietSyncs(who, { quiet: false, only: ['library'] }));
    assert.strictEqual(out.library.total, 4, JSON.stringify(out.library));
    assert.ok((await hub.allRows()).some(r => r.store === 'library' && r.id === 'qlib4' + U), 'its row is in the notebook');
  });

  await test('two calls at once start each job once', async () => {
    await age(U);
    const [a, b] = await Promise.all([hub.quietSyncs(who, { quiet: false }), hub.quietSyncs(who, { quiet: false })]);
    for (const k of ['library', 'week', 'projects']) assert.strictEqual(!!a[k] + !!b[k], 1, k + ': ' + JSON.stringify([Object.keys(a), Object.keys(b)]));
  });

  await test('labConfig/scientiaHub { backgroundSyncs: false } stops them; a forced sync still runs', async () => {
    await db.doc('labConfig/scientiaHub').set({ backgroundSyncs: false }); _syncsOffReset();
    await age(U);
    assert.deepStrictEqual(await hub.quietSyncs(who, { quiet: false }), { off: true });
    const f = await hub.quietSyncs(who, { force: true, only: ['projects'] });
    assert.ok(f.projects && f.projects.ok, JSON.stringify(f));
    await db.doc('labConfig/scientiaHub').delete(); _syncsOffReset();
    assert.ok(Object.keys(await hub.quietSyncs(who, { quiet: false })).length > 0, 'back on');
  });

  await test('the route: a pull that says active=0 is a quiet call', async () => {
    await age(U);
    const st = await hub.loadState();
    const r = await C.route({ method: 'GET', path: '/api/sync/pull', query: { conn: 'x', since: String(st.seq), sid: st.sid, active: '0' } }, { hub, who });
    assert.strictEqual(r.status, 200);
    const d = await hubDoc(U);
    assert.ok(Date.now() - d.projSyncAt.toMillis() > 3600e3, 'nothing from RM ran for a quiet pull');
  });

  /* ---- the share safety pass ---- */
  const A = 'quietA' + Date.now().toString(36), B = 'quietB' + Date.now().toString(36);
  await db.doc('users/' + A).set({ role: 'member', name: 'Alex' }); await db.doc('users/' + B).set({ role: 'member', name: 'Bea' });
  const ha = new FirestoreHub(A);
  const row = async (uid, store, id) => { const s = await db.doc('userData/' + uid + '/scientia/hub/rows/' + store + '__' + encodeURIComponent(id)).get(); if (!s.exists) return null; const d = s.data(); return d.deleted ? null : JSON.parse(d.recJson); };
  await ha.push({ dev: 'web', name: 'Online', ops: [put('documents', { id: 'sd1', type: 'literature', review: { topic: 'q', projectIds: [] }, title: 'Shared note', blockIds: ['sb1'] }), put('blocks', { id: 'sb1', docId: 'sd1', body: { text: 'one' } }),
    put('documents', { id: 'pd1', title: 'Private', blockIds: ['pb1'] }), put('blocks', { id: 'pb1', docId: 'pd1', body: { text: 'mine' } })] });
  await ha.push({ dev: 'web', name: 'Online', ops: [put('documents', Object.assign(await (async () => { const s = await db.doc('userData/' + A + '/scientia/hub/rows/documents__sd1').get(); return JSON.parse(s.data().recJson); })(), { shareWith: { [B]: 'read' } }))] });
  await SH.relayPush(shareEnv(), A, ha.lastCommits);   // sharing goes through the relay, as the function does after a push
  const sid = SH.shareIdOf(A, 'review', 'sd1');
  const setIx = async f => db.doc('scientiaShares/' + sid).set(f, { merge: true });

  await test('the first pass of a share records the hubs it started from', async () => {
    await setIx({ passAt: Date.now() - 2 * 3600e3 });
    const r = await SH.syncShares(shareEnv(), A);
    assert.strictEqual(r.passes, 1, JSON.stringify(r));
    const ix = (await db.doc('scientiaShares/' + sid).get()).data();
    assert.ok(ix.passSeqs && ix.passSeqs[A] > 0 && B in ix.passSeqs, JSON.stringify(ix.passSeqs));
    assert.ok(await row(B, 'documents', 'sd1'), 'Bea has the copy');
  });
  await test('an hour on, nothing in the share changed (an edit to a private note): the check reads a few documents, no pass', async () => {
    await ha.push({ dev: 'web', name: 'Online', ops: [put('blocks', { id: 'pb1', docId: 'pd1', body: { text: 'mine, edited' } })] });
    await setIx({ passAt: Date.now() - 2 * 3600e3, checkAt: 0 });
    const { out, n } = await reads(() => SH.syncShares(shareEnv(), A));
    assert.deepStrictEqual([out.passes, out.quiet], [0, 1], JSON.stringify(out));
    assert.ok(n <= 12, 'read ' + n);
  });
  await test('…a change to the shared note that the relay missed: the pass runs and Bea’s copy follows', async () => {
    await ha.push({ dev: 'web', name: 'Online', ops: [put('blocks', { id: 'sb1', docId: 'sd1', body: { text: 'two' } })] });   // straight to the hub: no relay
    await setIx({ passAt: Date.now() - 2 * 3600e3, checkAt: 0 });
    const r = await SH.syncShares(shareEnv(), A);
    assert.strictEqual(r.passes, 1, JSON.stringify(r));
    assert.strictEqual((await row(B, 'blocks', 'sb1')).body.text, 'two');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
