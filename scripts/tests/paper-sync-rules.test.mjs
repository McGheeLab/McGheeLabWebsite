/* V4.119 — rules for the seed claim and for resolving a comment; V4.120 — the server job's record.
 *
 *   papers/{id}/yjs_control/seed   the ONE client that may seed a brand-new
 *                                  paper; taken in a transaction by an author
 *   papers/{id}/comments/{c}       any AUTHOR of the paper may resolve or
 *                                  reopen; the body stays its writer's
 *
 * Setup + run (same harness as paper-checkout-rules.test.mjs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node paper-sync-rules.test.mjs"
 *
 * Output marks: ok / HOLE (allowed, should deny) / BREAK (denied, should allow).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, updateDoc, deleteDoc, getDoc, serverTimestamp, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');

const RULES = new URL('../../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-paper',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: '127.0.0.1', port: 8199 }
});

let ok = 0, holes = 0, breaks = 0;
async function mustAllow(name, fn) {
  try { await fn(); console.log('  ok    ' + name); ok++; }
  catch (e) { console.log('  BREAK ' + name + '  — ' + (e.code || e.message)); breaks++; }
}
async function mustDeny(name, fn) {
  try { await fn(); console.log('  HOLE  ' + name); holes++; }
  catch (e) { console.log('  ok    ' + name); ok++; }
}

const lead   = env.authenticatedContext('lead').firestore();
const coau   = env.authenticatedContext('coau').firestore();
const mentor = env.authenticatedContext('mentor').firestore();
const admin  = env.authenticatedContext('admin').firestore();
const other  = env.authenticatedContext('other').firestore();   // lab member, not on the paper
const anon   = env.unauthenticatedContext().firestore();

const PAPER = 'granule-coating';
const seedDoc = (db) => doc(db, `papers/${PAPER}/yjs_control/seed`);
const comment = (db, id) => doc(db, `papers/${PAPER}/comments/${id}`);
async function raw(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }

await raw(async (d) => {
  for (const u of ['lead', 'coau', 'mentor', 'other']) await setDoc(doc(d, 'users/' + u), { role: 'editor' });
  await setDoc(doc(d, 'users/admin'), { role: 'admin' });
  await setDoc(doc(d, `papers/${PAPER}`), { authorUids: ['lead', 'coau'], mentorUids: ['mentor'], title: 'Granule coating', status: 'drafting', checkedOutByUid: null });
});
const claim = (uid) => ({ by: uid, at: serverTimestamp(), kind: 'template', done: false });

console.log('\n── the seed claim: who may take it ──');
await mustDeny ('a mentor takes it',                         () => setDoc(seedDoc(mentor), claim('mentor')));
await mustDeny ('a lab member not on the paper takes it',    () => setDoc(seedDoc(other), claim('other')));
await mustDeny ('signed out',                                () => setDoc(seedDoc(anon), claim('x')));
await mustDeny ('an author takes it in someone else\'s name', () => setDoc(seedDoc(coau), claim('lead')));
await mustDeny ('an author takes it with a time of their own', () => setDoc(seedDoc(coau), { by: 'coau', at: Timestamp.fromMillis(Date.now() - 3600000), kind: 'template', done: false }));
await mustAllow('an author takes it',                        () => setDoc(seedDoc(lead), claim('lead')));
await mustAllow('a mentor reads it',                         () => getDoc(seedDoc(mentor)));
await mustDeny ('a lab member not on the paper reads it',    () => getDoc(seedDoc(other)));

console.log('\n── while it is fresh, only its holder writes it ──');
await mustDeny ('a co-author takes a fresh claim over',      () => setDoc(seedDoc(coau), claim('coau')));
await mustDeny ('a co-author marks it done',                 () => updateDoc(seedDoc(coau), { done: true }));
await mustDeny ('the holder hands it to someone else',       () => updateDoc(seedDoc(lead), { by: 'coau' }));
await mustAllow('the holder marks it done',                  () => setDoc(seedDoc(lead), { done: true, doneAt: serverTimestamp() }, { merge: true }));
await mustDeny ('an author deletes it',                      () => deleteDoc(seedDoc(lead)));

console.log('\n── a finished claim is final; an abandoned one may be taken over ──');
await raw(async (d) => { await setDoc(seedDoc(d), { by: 'lead', at: Timestamp.fromMillis(Date.now() - 10 * 60000), kind: 'template', done: true }); });
await mustDeny ('a co-author takes over a FINISHED claim, however old', () => setDoc(seedDoc(coau), claim('coau')));
await raw(async (d) => { await setDoc(seedDoc(d), { by: 'lead', at: Timestamp.fromMillis(Date.now() - 60000), kind: 'template', done: false }); });
await mustDeny ('a co-author takes over an unfinished claim one minute old', () => setDoc(seedDoc(coau), claim('coau')));
await raw(async (d) => { await setDoc(seedDoc(d), { by: 'lead', at: Timestamp.fromMillis(Date.now() - 3 * 60000), kind: 'template', done: false }); });
await mustDeny ('a mentor takes over an abandoned claim',    () => setDoc(seedDoc(mentor), claim('mentor')));
await mustDeny ('a co-author takes it over in the old holder\'s name', () => setDoc(seedDoc(coau), claim('lead')));
await mustAllow('a co-author takes over an unfinished claim three minutes old', () => setDoc(seedDoc(coau), claim('coau')));
await mustAllow('an admin deletes it (Reset & re-import)',   () => deleteDoc(seedDoc(admin)));

console.log('\n── comments: any author resolves; the body stays its writer\'s ──');
await raw(async (d) => {
  await setDoc(comment(d, 'c-mentor'), { blockId: 'b1', body: 'Tighten this.', authorUid: 'mentor', authorName: 'M', resolved: false, createdAt: Timestamp.now(), modifiedAt: Timestamp.now() });
  await setDoc(comment(d, 'c-lead'),   { blockId: 'b1', body: 'Cite here.',    authorUid: 'lead',   authorName: 'L', resolved: false, createdAt: Timestamp.now(), modifiedAt: Timestamp.now() });
});
await mustAllow('a co-author resolves the mentor\'s comment (as V4.119 writes it)', () => updateDoc(comment(coau, 'c-mentor'), { resolved: true, resolvedBy: 'coau', resolvedAt: serverTimestamp(), modifiedAt: serverTimestamp() }));
await mustAllow('a co-author reopens it (as a page from before V4.119 writes it)',   () => updateDoc(comment(coau, 'c-mentor'), { resolved: false, modifiedAt: serverTimestamp() }));
await mustDeny ('a co-author rewrites the mentor\'s words',     () => updateDoc(comment(coau, 'c-mentor'), { body: 'Looks fine.' }));
await mustDeny ('a co-author resolves AND rewrites in one write', () => updateDoc(comment(coau, 'c-mentor'), { resolved: true, body: 'Looks fine.' }));
await mustDeny ('a co-author takes the comment as their own',   () => updateDoc(comment(coau, 'c-mentor'), { authorUid: 'coau' }));
await mustDeny ('a co-author deletes the mentor\'s comment',    () => deleteDoc(comment(coau, 'c-mentor')));
await mustDeny ('a mentor resolves an author\'s comment',       () => updateDoc(comment(mentor, 'c-lead'), { resolved: true, modifiedAt: serverTimestamp() }));
await mustAllow('a mentor resolves their own',                  () => updateDoc(comment(mentor, 'c-mentor'), { resolved: true, modifiedAt: serverTimestamp() }));
await mustAllow('a mentor edits their own words',               () => updateDoc(comment(mentor, 'c-mentor'), { body: 'Tighten this, please.' }));
await mustDeny ('a lab member not on the paper resolves',       () => updateDoc(comment(other, 'c-lead'), { resolved: true, modifiedAt: serverTimestamp() }));
await mustAllow('an admin edits any comment',                   () => updateDoc(comment(admin, 'c-lead'), { body: 'Cite here (see Fig. 2).' }));
await mustAllow('its writer deletes their own',                 () => deleteDoc(comment(lead, 'c-lead')));

/* V4.120 — the server job's record and the edits it holds aside are the Admin SDK's. A browser may read the job's
 * record (it says whether the job has given up on the paper) and may not write it; it sees nothing of yjs_held. */
console.log('\n── the server job\'s record, and the edits it holds aside ──');
const jobDoc = (db) => doc(db, `papers/${PAPER}/yjs_control/job`);
const heldDoc = (db, id) => doc(db, `papers/${PAPER}/yjs_held/${id}`);
await mustDeny ('an author creates the job\'s record (shaped like a seed claim)', () => setDoc(jobDoc(lead), claim('lead')));
await mustDeny ('an admin creates it from a browser',           () => setDoc(jobDoc(admin), claim('admin')));
await raw(async (d) => {
  await setDoc(jobDoc(d), { v: 1, lockAt: 0, notBefore: 0, fails: 0, folds: [{ at: 1, ids: ['a'] }] });
  await setDoc(heldDoc(d, 'e1'), { bytes: 'AAA=', seq: '0000000000000001-aa-aaaaaa', authorUid: 'lead' });
});
await mustDeny ('an author changes it (releasing its lock, emptying what it owes)', () => updateDoc(jobDoc(lead), { lockAt: 0, folds: [] }));
await mustDeny ('an author changes it in the shape of a claim',  () => setDoc(jobDoc(lead), { by: 'lead', at: serverTimestamp(), done: false }));
await mustDeny ('an author deletes it',                          () => deleteDoc(jobDoc(lead)));
await mustAllow('an author reads it',                            () => getDoc(jobDoc(lead)));
await mustAllow('a mentor reads it',                             () => getDoc(jobDoc(mentor)));
await mustDeny ('a lab member not on the paper reads it',        () => getDoc(jobDoc(other)));
await mustAllow('an admin deletes it (Reset & re-import)',       () => deleteDoc(jobDoc(admin)));
await mustDeny ('an author reads a held edit',                   () => getDoc(heldDoc(lead, 'e1')));
await mustDeny ('an author writes a held edit',                  () => setDoc(heldDoc(lead, 'e2'), { bytes: 'AAA=' }));
await mustDeny ('an admin reads a held edit from a browser',     () => getDoc(heldDoc(admin, 'e1')));
await mustDeny ('an author deletes a held edit',                 () => deleteDoc(heldDoc(lead, 'e1')));

/* V4.121 — versions are the server job's. Everyone who reads the paper reads them; an author may rename one. */
console.log('\n── versions ──');
const { getDocs, collection, query, orderBy, limit } = await import('firebase/firestore');
const ver = (db, n) => doc(db, `papers/${PAPER}/versions/${n}`);
const blob = (db, h) => doc(db, `papers/${PAPER}/versionBlobs/${h}`);
await raw(async (d) => {
  await setDoc(ver(d, '000001'), { n: 1, kind: 'auto', label: '', note: '', title: 'Granule coating', words: 10, sections: [], libs: {}, changes: { first: true }, contentHash: 'abc' });
  await setDoc(blob(d, 'abc'), { kind: 'section', json: '{}', chars: 2 });
});
const listOf = (db) => getDocs(query(collection(db, `papers/${PAPER}/versions`), orderBy('n', 'desc'), limit(30)));
await mustAllow('an author lists the versions',                   () => listOf(lead));
await mustAllow('a mentor lists them',                            () => listOf(mentor));
await mustDeny ('a lab member not on the paper lists them',       () => listOf(other));
await mustAllow('an author reads a section\'s content',           () => getDoc(blob(coau, 'abc')));
await mustAllow('a mentor reads it',                              () => getDoc(blob(mentor, 'abc')));
await mustDeny ('a lab member not on the paper reads it',         () => getDoc(blob(other, 'abc')));
await mustDeny ('an author writes a version',                     () => setDoc(ver(lead, '000002'), { n: 2, kind: 'named', label: 'mine' }));
await mustDeny ('an author writes a section\'s content',          () => setDoc(blob(lead, 'def'), { kind: 'section', json: '{}' }));
await mustDeny ('an author overwrites stored content',            () => updateDoc(blob(lead, 'abc'), { json: '{"x":1}' }));
await mustAllow('an author names a version, and signs it',        () => updateDoc(ver(coau, '000001'), { label: 'Sent to Maria', note: 'Before the rewrite.', labelBy: 'coau', labelAt: serverTimestamp() }));
await mustDeny ('…in someone else\'s name',                       () => updateDoc(ver(coau, '000001'), { label: 'x', note: '', labelBy: 'lead', labelAt: serverTimestamp() }));
await mustDeny ('…with a time of their own choosing',             () => updateDoc(ver(coau, '000001'), { label: 'x', note: '', labelBy: 'coau', labelAt: Timestamp.fromMillis(1000000000000) }));
await mustDeny ('…or with something that is not a time at all',   () => updateDoc(ver(coau, '000001'), { label: 'x', note: '', labelBy: 'coau', labelAt: 'x'.repeat(5000) }));
await mustDeny ('…or with no time',                               () => updateDoc(ver(lead, '000001'), { label: 'y', note: '', labelBy: 'lead' }));
await mustDeny ('an author changes what a version says changed',  () => updateDoc(ver(coau, '000001'), { label: 'x', note: '', labelBy: 'coau', labelAt: serverTimestamp(), changes: { first: false } }));
await mustDeny ('an author changes its content hash or its kind', () => updateDoc(ver(coau, '000001'), { label: 'x', note: '', labelBy: 'coau', labelAt: serverTimestamp(), contentHash: 'zzz', kind: 'named' }));
await mustDeny ('a label longer than 120 characters',             () => updateDoc(ver(coau, '000001'), { label: 'x'.repeat(121), note: '', labelBy: 'coau', labelAt: serverTimestamp() }));
await mustDeny ('a mentor names a version',                       () => updateDoc(ver(mentor, '000001'), { label: 'x', note: '', labelBy: 'mentor', labelAt: serverTimestamp() }));
await mustDeny ('an author deletes a version',                    () => deleteDoc(ver(lead, '000001')));
await mustDeny ('an admin writes one from a browser',             () => setDoc(ver(admin, '000003'), { n: 3 }));

console.log(`\n${ok} ok, ${holes} holes, ${breaks} breaks`);
await env.cleanup();
process.exit(holes || breaks ? 1 : 0);
