/* fake-firestore.test.mjs — V4.124: the test stand-in for Firestore behaves and bills as Firestore does.
 *
 *   node scripts/tests/fake-firestore.test.mjs                     the stand-in alone
 *   cd scripts/tests && JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper "node fake-firestore.test.mjs"
 *                                                                  and the same queries against the emulator, which
 *                                                                  must return the same documents in the same order
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FakeFirestore = require('./lib/fake-firestore.js');

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok    ' + name); pass++; }
  else { console.log('  FAIL  ' + name + '   → got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); fail++; }
}
const settle = () => new Promise((r) => setTimeout(r, 5));

const F = FakeFirestore.create({ now: () => 1700000000000 });
const db = F.db;
const col = db.collection('papers').doc('p1').collection('comments');

console.log('\n── reads and writes are counted as billed ──');
await col.doc('a').set({ n: 1, resolved: false, tag: 'x' });
await col.doc('b').set({ n: 2, resolved: true, tag: 'y' });
await col.doc('c').set({ n: 3, resolved: false, tags: ['x', 'z'] });
eq('three writes', F.counts.writes, 3);
F.resetCounts();
const s1 = await col.where('resolved', '==', false).get();
eq('a query returning two documents is two reads', [s1.size, F.counts.reads], [2, 2]);
F.resetCounts();
await col.where('resolved', '==', 'never').get();
eq('a query returning nothing is still one read', F.counts.reads, 1);
F.resetCounts();
await col.doc('missing').get();
eq('a document read is one read, found or not', F.counts.reads, 1);

console.log('\n── listeners ──');
F.resetCounts();
const seen = [];
const off = col.where('resolved', '==', false).limit(300).onSnapshot((snap) => seen.push(snap.docs.map((d) => d.id)));
eq('a listener is open at once', F.counts.listeners, 1);
await settle();
eq('its first answer is the result, billed per document', [seen, F.counts.reads], [[['a', 'c']], 2]);
await col.doc('a').update({ n: 10 });
await settle();
eq('a change to a document in the result is one read', [seen.length, F.counts.reads], [2, 3]);
await col.doc('b').update({ n: 20 });
await settle();
eq('a change outside the result is not delivered and not billed', [seen.length, F.counts.reads], [2, 3]);
await col.doc('a').update({ resolved: true });
await settle();
eq('a document leaving the result is delivered, free', [seen[seen.length - 1], F.counts.reads], [['c'], 3]);
off();
eq('unsubscribing closes it', [F.counts.listeners, F.counts.opened, F.counts.closed], [0, 1, 1]);
off();
eq('unsubscribing twice is harmless', F.counts.listeners, 0);
await col.doc('c').update({ n: 30 });
await settle();
eq('a closed listener hears nothing', seen.length, 3);

console.log('\n── values ──');
const { FieldValue, Timestamp } = F;
await col.doc('d').set({ at: FieldValue.serverTimestamp(), list: ['a'], count: 1, gone: 'x' });
await col.doc('d').update({ list: FieldValue.arrayUnion('b', 'a'), count: FieldValue.increment(2), gone: FieldValue.delete(), 'm.k': 5 });
const d = (await col.doc('d').get()).data();
eq('server time, union, increment, delete, a dotted path', [d.at instanceof Timestamp, d.at.toMillis(), d.list, d.count, 'gone' in d, d.m], [true, 1700000000000, ['a', 'b'], 3, false, { k: 5 }]);
await col.doc('d').set({ count: 9 }, { merge: true });
eq('set with merge keeps the rest', Object.keys((await col.doc('d').get()).data()).sort(), ['at', 'count', 'list', 'm']);
let upErr = null;
await col.doc('nope').update({ a: 1 }).catch((e) => { upErr = e.code; });
eq('updating a missing document fails', upErr, 'not-found');
const added = await col.add({ n: 4 });
eq('add makes an id', typeof added.id === 'string' && added.id.length > 6, true);

console.log('\n── refusals ──');
F.deny((op, path) => (path.indexOf('/suggestions') >= 0 ? 'permission-denied' : null));
let refused = null;
db.collection('papers').doc('p1').collection('suggestions').where('status', '==', 'open').onSnapshot(() => {}, (e) => { refused = e.code; });
await settle();
eq('a refused listener reports permission-denied and is not left open', [refused, F.counts.listeners], ['permission-denied', 0]);
let wr = null;
await db.collection('papers').doc('p1').collection('suggestions').add({ a: 1 }).catch((e) => { wr = e.code; });
eq('a refused write writes nothing', [wr, F.paths('papers/p1/suggestions').length], ['permission-denied', 0]);
F.deny(null);

console.log('\n── batches and transactions ──');
F.resetCounts();
const b = db.batch();
b.set(col.doc('e'), { n: 5 }); b.update(col.doc('e'), { n: 6 }); b.delete(col.doc('b'));
await b.commit();
eq('a batch bills each write and delete', [F.counts.writes, F.counts.deletes, F.read('papers/p1/comments/e').n, F.read('papers/p1/comments/b')], [2, 1, 6, undefined]);
const got = await db.runTransaction(async (tx) => { const s = await tx.get(col.doc('e')); tx.update(col.doc('e'), { n: s.data().n + 1 }); return 'done'; });
eq('a transaction reads, writes and returns', [got, F.read('papers/p1/comments/e').n], ['done', 7]);

/* ── the same queries on the emulator ── */
const QUERIES = [
  ['equality and limit', (c) => c.where('k', '==', 'a').limit(3)],
  ['order, descending', (c) => c.orderBy('n', 'desc')],
  ['two orders', (c) => c.orderBy('k').orderBy('n', 'desc')],
  ['range and order', (c) => c.where('n', '>=', 3).orderBy('n')],
  ['start after a value', (c) => c.orderBy('n').startAfter(4)],
  ['end before a value', (c) => c.orderBy('n').endBefore(4)],
  ['limit to last', (c) => c.orderBy('n').limitToLast(2)],
  ['in', (c) => c.where('k', 'in', ['b', 'c'])],
  ['array-contains', (c) => c.where('tags', 'array-contains', 't1')],
  ['an order leaves out documents without the field', (c) => c.orderBy('only')],
  ['not equal', (c) => c.where('k', '!=', 'a')],
];
const ROWS = [
  ['r1', { k: 'a', n: 5, tags: ['t1'] }], ['r2', { k: 'b', n: 1, tags: ['t2'] }], ['r3', { k: 'a', n: 3, only: 1 }],
  ['r4', { k: 'c', n: 4, tags: ['t1', 't2'] }], ['r5', { k: 'a', n: 2 }], ['r6', { k: 'b', n: 6, only: 0 }],
];
if (process.env.FIRESTORE_EMULATOR_HOST) {
  console.log('\n── the same queries against the emulator ──');
  process.env.GCLOUD_PROJECT = 'demo-mcgheelab-paper';
  const admin = require('../../functions/node_modules/firebase-admin');
  admin.initializeApp({ projectId: 'demo-mcgheelab-paper' });
  const real = admin.firestore().collection('fake-parity-' + Date.now().toString(36));
  const G = FakeFirestore.create();
  const fake = G.db.collection('parity');
  for (const [id, data] of ROWS) { await real.doc(id).set(data); await fake.doc(id).set(data); }
  for (const [name, q] of QUERIES) {
    const a = (await q(real).get()).docs.map((x) => x.id);
    const f = (await q(fake).get()).docs.map((x) => x.id);
    eq(name + ': ' + a.join(' '), f, a);
  }
} else {
  console.log('\n(the emulator comparison runs under firebase emulators:exec)');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
