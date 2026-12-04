/* firestore.rules — the two queries Scientia's manuscript list runs (V4.144, rm/scientia/lab-mode.js `mineMs`):
 * papers where authorUids array-contains me, and papers where mentorUids array-contains me. Each must be allowed for
 * anyone signed in, and must return only the manuscripts that person may open. The `papers` collection also holds
 * library papers, which carry neither field.
 *
 * Run:
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node paper-list-rules.test.mjs"
 *
 * Output marks: ok / HOLE (allowed, should deny) / BREAK (denied, should allow) / WRONG (allowed, wrong answer).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDocs, collection, query, where, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');
const RULES = process.env.PAPER_RULES || new URL('../../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-paper',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: '127.0.0.1', port: 8199 },
});

let ok = 0, holes = 0, breaks = 0, wrong = 0;
async function expectIds(name, fn, want) {
  let got;
  try { got = (await fn()).docs.map(d => d.id).sort(); }
  catch (e) { console.log('  BREAK ' + name + '  — ' + (e.code || e.message)); breaks++; return; }
  const w = want.slice().sort();
  if (JSON.stringify(got) === JSON.stringify(w)) { console.log('  ok    ' + name + '  [' + got.join(', ') + ']'); ok++; }
  else { console.log('  WRONG ' + name + '  got [' + got.join(', ') + '], want [' + w.join(', ') + ']'); wrong++; }
}
async function mustDeny(name, fn) {
  try { await fn(); console.log('  HOLE  ' + name); holes++; }
  catch (e) { console.log('  ok    ' + name); ok++; }
}

await env.clearFirestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  for (const [u, role] of [['lead', 'member'], ['pi', 'admin'], ['other', 'member'], ['student', 'guest'], ['gco', 'guest']]) await setDoc(doc(d, 'users/' + u), { role, name: u });
  await setDoc(doc(d, 'papers/ms-new'), { title: 'A new manuscript', authorUids: ['lead'], mentorUids: ['pi'] });
  await setDoc(doc(d, 'papers/ms-shared'), { title: 'A shared manuscript', authorUids: ['lead', 'other', 'gco'], mentorUids: ['pi', 'lead'] });
  await setDoc(doc(d, 'papers/ms-other'), { title: 'Another manuscript', authorUids: ['other'], mentorUids: ['pi'] });
  await setDoc(doc(d, 'papers/lib-123'), { title: 'A library paper', doi: '10.1/x' });   // the library shares the collection
});

const list = (uid, field) => () => getDocs(query(collection(env.authenticatedContext(uid).firestore(), 'papers'), where(field, 'array-contains', uid)));
const anonList = (field) => () => getDocs(query(collection(env.unauthenticatedContext().firestore(), 'papers'), where(field, 'array-contains', 'lead')));

console.log('\n── what you write ──');
await expectIds('a lead author: the manuscripts they write',     list('lead', 'authorUids'), ['ms-new', 'ms-shared']);
await expectIds('another member: theirs',                       list('other', 'authorUids'), ['ms-other', 'ms-shared']);
await expectIds('a guest co-author: the one they are on',       list('gco', 'authorUids'), ['ms-shared']);
await expectIds('a class student on none: nothing',             list('student', 'authorUids'), []);
await expectIds('the PI (admin), on none as an author: nothing', list('pi', 'authorUids'), []);

console.log('\n── what you mentor ──');
await expectIds('the PI: every manuscript they mentor',         list('pi', 'mentorUids'), ['ms-new', 'ms-other', 'ms-shared']);
await expectIds('the lead: the one they mentor',                list('lead', 'mentorUids'), ['ms-shared']);
await expectIds('a class student: nothing',                     list('student', 'mentorUids'), []);

console.log('\n── not allowed ──');
await mustDeny('signed out, by author',                          anonList('authorUids'));
await mustDeny('signed out, by mentor',                          anonList('mentorUids'));
await mustDeny('a member asking for someone else\'s list',       () => getDocs(query(collection(env.authenticatedContext('other').firestore(), 'papers'), where('authorUids', 'array-contains', 'lead'))));
await mustDeny('a member listing every paper',                   () => getDocs(collection(env.authenticatedContext('other').firestore(), 'papers')));

await env.cleanup();
console.log(`\n${ok} ok, ${holes} holes, ${breaks} breaks, ${wrong} wrong`);
process.exit(holes || breaks || wrong ? 1 : 0);
