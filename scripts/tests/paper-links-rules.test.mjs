/* firestore.rules — papers/{id}/canvasLinks/{uid}__{cardId}: what is wired to a paragraph card on a note, shown in
 * the manuscript when the card's writer turns on "Show in the paper".
 *
 * Run:
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node paper-links-rules.test.mjs"
 *
 * Output marks: ok / HOLE (allowed, should deny) / BREAK (denied, should allow).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, collection, serverTimestamp, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');
const RULES = process.env.PAPER_RULES || new URL('../../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-paper',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: '127.0.0.1', port: 8199 },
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

const db = (uid) => env.authenticatedContext(uid).firestore();
const lead = db('lead'), coau = db('coau'), mentor = db('mentor'), admin = db('admin'), other = db('other');
const anon = env.unauthenticatedContext().firestore();
const PAPER = 'granule-coating';
const link = (d, id) => doc(d, `papers/${PAPER}/canvasLinks/${id}`);
const body = (uid, over) => Object.assign({
  uid, name: uid, blockId: 'p-abc', noteTitle: 'Gel notes', at: serverTimestamp(),
  links: [{ rel: 'supports', out: false, label: 'Stiffness data', kind: 'data' }],
}, over || {});
await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  for (const u of ['lead', 'coau', 'mentor', 'other']) await setDoc(doc(d, 'users/' + u), { role: 'editor' });
  await setDoc(doc(d, 'users/admin'), { role: 'admin' });
  await setDoc(doc(d, `papers/${PAPER}`), { authorUids: ['lead', 'coau'], mentorUids: ['mentor'], title: 'Granule coating' });
});

console.log('\n── writing one ──');
await mustAllow('an author writes their card\'s links',                () => setDoc(link(lead, 'lead__c1'), body('lead')));
await mustAllow('…and writes them again when the wires change',         () => setDoc(link(lead, 'lead__c1'), body('lead', { links: [] })));
await mustDeny ('an author writes under another author\'s id',          () => setDoc(link(coau, 'lead__c2'), body('coau')));
await mustDeny ('an author writes in another author\'s name',           () => setDoc(link(coau, 'coau__c2'), body('lead')));
await mustDeny ('an author overwrites another author\'s card',          () => setDoc(link(coau, 'lead__c1'), body('coau')));
await mustDeny ('a mentor writes one',                                  () => setDoc(link(mentor, 'mentor__c1'), body('mentor')));
await mustDeny ('a lab member not on the manuscript writes one',        () => setDoc(link(other, 'other__c1'), body('other')));
await mustDeny ('signed out',                                           () => setDoc(link(anon, 'x__c1'), body('x')));
await mustDeny ('with a time of their own',                             () => setDoc(link(coau, 'coau__c3'), body('coau', { at: Timestamp.fromMillis(Date.now() - 864e5) })));
await mustDeny ('with a field the rules do not know (the note\'s text)', () => setDoc(link(coau, 'coau__c3'), body('coau', { text: 'the whole note' })));
await mustDeny ('with no paragraph',                                    () => setDoc(link(coau, 'coau__c3'), body('coau', { blockId: '' })));
await mustDeny ('with more than 40 links',                              () => setDoc(link(coau, 'coau__c3'), body('coau', { links: Array.from({ length: 41 }, () => ({ rel: 'x' })) })));
await mustAllow('a co-author writes theirs',                            () => setDoc(link(coau, 'coau__c3'), body('coau')));

console.log('\n── reading ──');
await mustAllow('an author reads every card of the manuscript',         () => getDocs(collection(coau, `papers/${PAPER}/canvasLinks`)));
await mustAllow('a mentor reads them',                                  () => getDocs(collection(mentor, `papers/${PAPER}/canvasLinks`)));
await mustAllow('an admin reads them',                                  () => getDocs(collection(admin, `papers/${PAPER}/canvasLinks`)));
await mustDeny ('a lab member not on the manuscript reads them',        () => getDocs(collection(other, `papers/${PAPER}/canvasLinks`)));
await mustDeny ('signed out',                                           () => getDoc(link(anon, 'lead__c1')));

console.log('\n── taking one away ──');
await mustDeny ('an author deletes another author\'s card',             () => deleteDoc(link(coau, 'lead__c1')));
await mustDeny ('a mentor deletes one',                                 () => deleteDoc(link(mentor, 'lead__c1')));
await mustAllow('its writer deletes it ("Show in the paper" off)',      () => deleteDoc(link(lead, 'lead__c1')));
await env.withSecurityRulesDisabled(async (ctx) => {
  await updateDoc(doc(ctx.firestore(), `papers/${PAPER}`), { authorUids: ['lead'] });   // the co-author leaves
});
await mustDeny ('a writer who has left the manuscript updates theirs',  () => setDoc(link(coau, 'coau__c3'), body('coau')));
await mustAllow('…and still deletes it',                                () => deleteDoc(link(coau, 'coau__c3')));
await mustAllow('an admin deletes any',                                 async () => { await setDoc(link(lead, 'lead__c9'), body('lead')); await deleteDoc(link(admin, 'lead__c9')); });

await env.cleanup();
console.log(`\n${ok} ok, ${holes} holes, ${breaks} breaks`);
process.exit(holes || breaks ? 1 : 0);
