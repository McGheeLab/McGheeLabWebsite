/* V4.119 — rules for the seed claim and for resolving a comment; V4.120 — the server job's record;
 * V4.121 — versions; V4.122 — the restore claim, and the saved state and the edit log closed to every browser;
 * V4.123 — suggestions, and replies on comments.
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

const RULES = process.env.PAPER_RULES || new URL('../../firestore.rules', import.meta.url).pathname;   // PAPER_RULES=<file>: another rules file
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
await mustDeny ('an admin deletes it from a browser (V4.122: Reset & re-import no longer deletes anything)', () => deleteDoc(seedDoc(admin)));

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
await mustDeny ('an admin deletes it from a browser (V4.122)',    () => deleteDoc(jobDoc(admin)));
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

/* V4.122 — putting part of a paper back as a version had it is an ordinary edit, made by one author at a time:
 * the claim. And nothing a browser can do rewinds a paper any more: no browser writes the saved state, or changes
 * or deletes an edit, an admin's included. */
console.log('\n── the restore claim ──');
const restoreDoc = (db) => doc(db, `papers/${PAPER}/yjs_control/restore`);
const hold = (uid, name) => ({ by: uid, name: name || uid, at: serverTimestamp(), what: 'the section “Results” from version 9', done: false });
await mustDeny ('a mentor takes it',                              () => setDoc(restoreDoc(mentor), hold('mentor')));
await mustDeny ('a lab member not on the paper takes it',         () => setDoc(restoreDoc(other), hold('other')));
await mustDeny ('signed out',                                     () => setDoc(restoreDoc(anon), hold('x')));
await mustDeny ('an author takes it in someone else\'s name',     () => setDoc(restoreDoc(coau), hold('lead')));
await mustDeny ('an author takes it with a time of their own',    () => setDoc(restoreDoc(coau), { by: 'coau', name: 'c', at: Timestamp.fromMillis(Date.now() + 3600000), what: '' }));
await mustAllow('an author takes it',                             () => setDoc(restoreDoc(lead), hold('lead')));
await mustAllow('a co-author reads who holds it',                 () => getDoc(restoreDoc(coau)));
await mustDeny ('a co-author takes it while it is fresh',         () => setDoc(restoreDoc(coau), hold('coau')));
await mustDeny ('an admin who is not the holder takes it while it is fresh', () => setDoc(restoreDoc(admin), hold('admin')));
await mustDeny ('a co-author changes what it says',               () => updateDoc(restoreDoc(coau), { what: 'something else' }));
await mustAllow('the holder stamps it again',                     () => setDoc(restoreDoc(lead), hold('lead')));
await mustDeny ('the holder keeps an old time on it',             () => updateDoc(restoreDoc(lead), { what: 'the whole paper' }));
await mustDeny ('the holder hands it to someone else',            () => setDoc(restoreDoc(lead), hold('coau')));
await mustDeny ('the holder deletes it',                          () => deleteDoc(restoreDoc(lead)));
await mustDeny ('the holder puts a long text in it',              () => setDoc(restoreDoc(lead), Object.assign(hold('lead'), { what: 'x'.repeat(201) })));
await mustDeny ('…or a long name',                                () => setDoc(restoreDoc(lead), Object.assign(hold('lead'), { name: 'x'.repeat(121) })));
await mustDeny ('…or a field of their own',                       () => setDoc(restoreDoc(lead), Object.assign(hold('lead'), { extra: 'anything' })));
await mustDeny ('…or a "done" that is not yes or no',             () => setDoc(restoreDoc(lead), Object.assign(hold('lead'), { done: 'yes' })));
// it is the holder's until the holder says their edit is saved; a clock alone frees it only after five minutes
await raw(async (d) => { await setDoc(restoreDoc(d), { by: 'lead', name: 'L', at: Timestamp.fromMillis(Date.now() - 40000), what: '', done: false }); });
await mustDeny ('a co-author takes it 40 seconds after it was stamped, while it is not done', () => setDoc(restoreDoc(coau), hold('coau')));
await raw(async (d) => { await setDoc(restoreDoc(d), { by: 'lead', name: 'L', at: Timestamp.fromMillis(Date.now() - 4 * 60000), what: '', done: false }); });
await mustDeny ('…or four minutes after',                        () => setDoc(restoreDoc(coau), hold('coau')));
await mustAllow('the holder marks it done',                       () => setDoc(restoreDoc(lead), Object.assign(hold('lead'), { done: true })));
await mustDeny ('a mentor takes a finished claim',                () => setDoc(restoreDoc(mentor), hold('mentor')));
await mustDeny ('a co-author takes a finished claim in the old holder\'s name', () => setDoc(restoreDoc(coau), hold('lead')));
await mustAllow('a co-author takes a finished claim at once',     () => setDoc(restoreDoc(coau), hold('coau')));
await mustDeny ('…and the first holder cannot take it back while that one is not done', () => setDoc(restoreDoc(lead), hold('lead')));
await raw(async (d) => { await setDoc(restoreDoc(d), { by: 'lead', name: 'L', at: Timestamp.fromMillis(Date.now() - 6 * 60000), what: '', done: false }); });
await mustDeny ('a mentor takes a claim abandoned six minutes ago', () => setDoc(restoreDoc(mentor), hold('mentor')));
await mustAllow('a co-author takes a claim abandoned six minutes ago', () => setDoc(restoreDoc(coau), hold('coau')));
await mustDeny ('an author makes some other control document',    () => setDoc(doc(lead, `papers/${PAPER}/yjs_control/anything`), hold('lead')));

console.log('\n── the saved state and the edit log: no browser rewinds a paper ──');
const stateDoc = (db) => doc(db, `papers/${PAPER}/yjs_snapshot/state`);
const editDoc = (db, id) => doc(db, `papers/${PAPER}/yjs_updates/${id}`);
const edit = (uid) => ({ bytes: 'AAA=', seq: '0000001700000000-aaaa-bbbbbb', originId: 'aaaa-bbbbbb', authorUid: uid, ts: serverTimestamp() });
await raw(async (d) => {
  await setDoc(stateDoc(d), { stateBase64: 'AAA=', seq: '0', savedAt: Timestamp.now(), savedBy: 'job', chain: 'c1' });
  await setDoc(editDoc(d, 'e-old'), { bytes: 'AAA=', seq: 'e-old', originId: 'x', authorUid: 'lead', ts: Timestamp.now() });
});
await mustAllow('an author writes an edit',                       () => setDoc(editDoc(lead, 'e-new'), edit('lead')));
await mustDeny ('an author writes an edit in someone else\'s name', () => setDoc(editDoc(lead, 'e-forged'), edit('coau')));
await mustDeny ('a mentor writes an edit',                        () => setDoc(editDoc(mentor, 'e-m'), edit('mentor')));
await mustDeny ('an author changes an edit',                      () => updateDoc(editDoc(lead, 'e-old'), { bytes: 'BBB=' }));
await mustDeny ('an author deletes an edit',                      () => deleteDoc(editDoc(lead, 'e-old')));
await mustDeny ('an ADMIN changes an edit from a browser',        () => updateDoc(editDoc(admin, 'e-old'), { bytes: 'BBB=' }));
await mustDeny ('an ADMIN deletes an edit from a browser (the first step of the old Restore and of the old Reset)', () => deleteDoc(editDoc(admin, 'e-old')));
await mustAllow('an author reads the saved state',                () => getDoc(stateDoc(lead)));
await mustAllow('a mentor reads the saved state',                 () => getDoc(stateDoc(mentor)));
await mustDeny ('a lab member not on the paper reads it',         () => getDoc(stateDoc(other)));
await mustDeny ('an author overwrites the saved state',           () => setDoc(stateDoc(lead), { stateBase64: 'BBB=', seq: '' }));
await mustDeny ('an ADMIN overwrites the saved state from a browser (the old Restore\'s second step)', () => setDoc(stateDoc(admin), { stateBase64: 'BBB=', seq: '', savedAt: serverTimestamp(), savedBy: 'admin' }));
await mustDeny ('an ADMIN deletes the saved state from a browser (the old Reset)', () => deleteDoc(stateDoc(admin)));

console.log('\n── the whole-state snapshot kept when the job cannot keep a version ──');
const snapDoc = (db, id) => doc(db, `papers/${PAPER}/snapshots/${id}`);
const snapOf = (uid) => ({ name: 'Before putting the section “Results” back from version 9', message: '', stateBase64: 'AAA=', takenBy: uid, takenAt: serverTimestamp(), bytes: 2, before: true });
await mustAllow('an author keeps one, signed',                    () => setDoc(snapDoc(coau, 's1'), snapOf('coau')));
await mustDeny ('an author keeps one in someone else\'s name',    () => setDoc(snapDoc(coau, 's2'), snapOf('lead')));
await mustDeny ('a mentor keeps one',                             () => setDoc(snapDoc(mentor, 's3'), snapOf('mentor')));
await mustAllow('a mentor reads one',                             () => getDoc(snapDoc(mentor, 's1')));
await mustDeny ('its author changes it afterwards',               () => updateDoc(snapDoc(coau, 's1'), { stateBase64: 'BBB=' }));
await mustDeny ('its author deletes it',                          () => deleteDoc(snapDoc(coau, 's1')));

console.log('\n── V4.123: suggestions ──');
const sug = (db, id) => doc(db, `papers/${PAPER}/suggestions/${id}`);
const propose = (uid, extra) => Object.assign({ blockId: 'p-1', sectionId: 's-1', base: 'Gels reached 30 kPa.', text: 'Gels reached 32 kPa.',
  note: 'The figure says 32.', by: uid, byName: 'Someone', at: serverTimestamp(), status: 'open' }, extra || {});
await mustAllow('a mentor proposes one, signed',                  () => setDoc(sug(mentor, 'm1'), propose('mentor')));
await mustAllow('an author proposes one, signed',                 () => setDoc(sug(coau, 'c1'), propose('coau')));
await mustAllow('a mentor reads them',                            () => getDoc(sug(mentor, 'c1')));
await mustDeny ('a lab member not on the paper reads one',        () => getDoc(sug(other, 'm1')));
await mustDeny ('a lab member not on the paper proposes one',     () => setDoc(sug(other, 'o1'), propose('other')));
await mustDeny ('one is proposed in someone else\'s name',        () => setDoc(sug(mentor, 'm2'), propose('lead')));
await mustDeny ('one is proposed already accepted',               () => setDoc(sug(mentor, 'm3'), propose('mentor', { status: 'accepted' })));
await mustDeny ('one is proposed with a time of its own',         () => setDoc(sug(mentor, 'm4'), propose('mentor', { at: Timestamp.fromMillis(Date.now() - 86400000) })));
await mustDeny ('one carries a field the rules do not know',      () => setDoc(sug(mentor, 'm5'), propose('mentor', { decidedBy: 'mentor' })));
await mustDeny ('one proposes more than 60,000 characters',        () => setDoc(sug(mentor, 'm6'), propose('mentor', { text: 'x'.repeat(60001) })));
await mustDeny ('one has no paragraph',                           () => setDoc(sug(mentor, 'm7'), propose('mentor', { blockId: '' })));
await mustAllow('its writer revises it',                          () => updateDoc(sug(mentor, 'm1'), { text: 'Gels reached 33 kPa.', note: 'Or 33.', revisedAt: serverTimestamp() }));
await mustDeny ('its writer changes what it was written against', () => updateDoc(sug(mentor, 'm1'), { base: 'Something else.', revisedAt: serverTimestamp() }));
await mustDeny ('its writer accepts it',                          () => updateDoc(sug(mentor, 'm1'), { status: 'accepted', decidedBy: 'mentor', decidedAt: serverTimestamp(), took: 1, of: 1 }));
await mustDeny ('a co-author revises someone else\'s',             () => updateDoc(sug(coau, 'm1'), { text: 'Mine now.', revisedAt: serverTimestamp() }));
await mustDeny ('a mentor decides one (mentors cannot edit the paper)', () => updateDoc(sug(mentor, 'c1'), { status: 'rejected', decidedBy: 'mentor', decidedAt: serverTimestamp(), took: 0, of: 1 }));
await mustDeny ('an author decides one in someone else\'s name',   () => updateDoc(sug(lead, 'm1'), { status: 'accepted', decidedBy: 'coau', decidedAt: serverTimestamp(), took: 1, of: 1 }));
await mustDeny ('an author decides one and changes its text too', () => updateDoc(sug(lead, 'm1'), { status: 'accepted', text: 'Rewritten', decidedBy: 'lead', decidedAt: serverTimestamp(), took: 1, of: 1 }));
await mustDeny ('an author marks one "withdrawn" that is not theirs', () => updateDoc(sug(lead, 'm1'), { status: 'withdrawn', decidedBy: 'lead', decidedAt: serverTimestamp() }));
await mustAllow('an author accepts one, signed',                  () => updateDoc(sug(lead, 'm1'), { status: 'accepted', decidedBy: 'lead', decidedByName: 'Lead', decidedAt: serverTimestamp(), took: 1, of: 1 }));
await mustDeny ('a decided one is decided again',                 () => updateDoc(sug(lead, 'm1'), { status: 'rejected', decidedBy: 'lead', decidedAt: serverTimestamp(), took: 0, of: 1 }));
await mustDeny ('its writer revises it once decided',             () => updateDoc(sug(mentor, 'm1'), { text: 'Too late.', revisedAt: serverTimestamp() }));
await mustAllow('its writer withdraws an open one',               () => updateDoc(sug(coau, 'c1'), { status: 'withdrawn', revisedAt: serverTimestamp() }));
await mustDeny ('an author deletes one',                          () => deleteDoc(sug(lead, 'c1')));
await mustAllow('an admin deletes one (cleanup)',                 () => deleteDoc(sug(admin, 'c1')));
await raw(async (d) => { await setDoc(doc(d, `papers/${PAPER}`), { checkedOutByUid: 'coau' }, { merge: true }); });
await mustAllow('while the paper is checked out, a mentor still proposes one', () => setDoc(sug(mentor, 'm8'), propose('mentor')));
await mustAllow('…and an author still rejects one',              () => updateDoc(sug(lead, 'm8'), { status: 'rejected', decidedBy: 'lead', decidedByName: 'Lead', decidedAt: serverTimestamp(), took: 0, of: 1 }));
await raw(async (d) => { await setDoc(doc(d, `papers/${PAPER}`), { checkedOutByUid: null }, { merge: true }); });

console.log('\n── V4.123: replies and anchors on comments (no rule change) ──');
await raw(async (d) => { await setDoc(comment(d, 'top'), { blockId: 'p-1', body: 'Is this 30?', authorUid: 'lead', authorName: 'Lead', resolved: false, createdAt: Timestamp.now() }); });
await mustAllow('a mentor replies to a comment, signed',          () => setDoc(comment(mentor, 'r1'), { blockId: 'p-1', parentId: 'top', body: 'Yes.', authorUid: 'mentor', authorName: 'M', resolved: false, createdAt: serverTimestamp(), modifiedAt: serverTimestamp() }));
await mustAllow('an author comments with the quote and the words either side', () => setDoc(comment(coau, 'a1'), { blockId: 'p-1', body: 'Check.', authorUid: 'coau', authorName: 'C', resolved: false,
  anchorStart: 5, anchorEnd: 12, anchorText: 'reached', anchorQuote: 'reached', anchorPrefix: 'Gels ', anchorSuffix: ' 30 kPa.', createdAt: serverTimestamp(), modifiedAt: serverTimestamp() }));
await mustDeny ('a mentor resolves an author\'s comment',          () => updateDoc(comment(mentor, 'top'), { resolved: true, resolvedBy: 'mentor', resolvedAt: serverTimestamp(), modifiedAt: serverTimestamp() }));
await mustAllow('a mentor resolves their own reply',              () => updateDoc(comment(mentor, 'r1'), { resolved: true, resolvedBy: 'mentor', resolvedAt: serverTimestamp(), modifiedAt: serverTimestamp() }));

console.log(`\n${ok} ok, ${holes} holes, ${breaks} breaks`);
await env.cleanup();
process.exit(holes || breaks ? 1 : 0);
