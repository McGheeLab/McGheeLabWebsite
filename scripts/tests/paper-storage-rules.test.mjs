/* Storage rules for a manuscript's files: compiled PDFs (paperExports/) and figures (paper-figures/).
 *
 * The rules read Firestore (users/{uid}.role, papers/{id}.authorUids and mentorUids), so this runs the Storage and
 * Firestore emulators together.
 *
 * Run:
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore,storage --project demo-mcgheelab-paper \
 *     "node paper-storage-rules.test.mjs"
 *
 * Marks: ok / HOLE (allowed, should deny) / BREAK (denied, a real user needs it)
 */
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, setLogLevel } from 'firebase/firestore';
import { ref, uploadString, getDownloadURL, getBytes, deleteObject, listAll } from 'firebase/storage';

setLogLevel('silent');
const root = new URL('../../', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-paper',
  firestore: { rules: readFileSync(root + 'firestore.rules', 'utf8'), host: '127.0.0.1', port: 8199 },
  storage: { rules: readFileSync(root + 'storage.rules', 'utf8'), host: '127.0.0.1', port: 9199 },
});

let pass = 0, holes = 0, breaks = 0;
async function mustAllow(what, fn) {
  try { await assertSucceeds(fn()); pass++; console.log('  ok    ' + what); }
  catch (e) { breaks++; console.log('  BREAK ' + what + ' — ' + (e && e.message || e).toString().slice(0, 160)); }
}
async function mustDeny(what, fn) {
  try { await assertFails(fn()); pass++; console.log('  ok    ' + what); }
  catch (e) { holes++; console.log('  HOLE  ' + what); }
}

/* People: an admin, the lead author, a guest co-author, a mentor, a lab member on no paper, a guest on no paper,
 * and an account with no profile yet. */
const P = 'ms1', LIB = 'libitem1';
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const users = { admin: 'admin', lead: 'member', gco: 'guest', mentor: 'member', member: 'member', guest: 'guest' };
  for (const [uid, role] of Object.entries(users)) await setDoc(doc(db, 'users/' + uid), { role, name: uid });
  await setDoc(doc(db, 'papers/' + P), { title: 'A manuscript', authorUids: ['lead', 'gco'], mentorUids: ['mentor'] });
  const st = ctx.storage();
  await uploadString(ref(st, `paperExports/${P}/compiles/c1.pdf`), 'pdf', 'raw', { contentType: 'application/pdf' });
  await uploadString(ref(st, `paperExports/${P}/compiles/c2.pdf`), 'pdf', 'raw', { contentType: 'application/pdf' });
  await uploadString(ref(st, `paperExports/${P}/compiles/c3.pdf`), 'pdf', 'raw', { contentType: 'application/pdf' });
  await uploadString(ref(st, `paper-figures/${P}/abc.png`), 'png', 'raw', { contentType: 'image/png' });
  await uploadString(ref(st, `paper-figures/${LIB}/def.png`), 'png', 'raw', { contentType: 'image/png' });
});
const as = (uid) => env.authenticatedContext(uid).storage();
const anon = env.unauthenticatedContext().storage();
const pdf = (st, n = 'c1') => ref(st, `paperExports/${P}/compiles/${n}.pdf`);
const fig = (st, id = P, f = 'abc.png') => ref(st, `paper-figures/${id}/${f}`);

console.log('\n── a compiled PDF ──');
await mustAllow('the lead author opens it', () => getDownloadURL(pdf(as('lead'))));
await mustAllow('a guest co-author opens it', () => getDownloadURL(pdf(as('gco'))));
await mustAllow('a mentor opens it', () => getDownloadURL(pdf(as('mentor'))));
await mustAllow('an admin opens it', () => getDownloadURL(pdf(as('admin'))));
await mustDeny('a lab member on no paper opens it', () => getDownloadURL(pdf(as('member'))));
await mustDeny('a guest on no paper opens it', () => getDownloadURL(pdf(as('guest'))));
await mustDeny('an account with no profile opens it', () => getDownloadURL(pdf(as('nobody'))));
await mustDeny('someone signed out opens it', () => getDownloadURL(pdf(anon)));
await mustDeny('a lab member on no paper lists the compiles', () => listAll(ref(as('member'), `paperExports/${P}/compiles`)));
await mustAllow('the lead author lists the compiles', () => listAll(ref(as('lead'), `paperExports/${P}/compiles`)));
await mustDeny('a mentor deletes it', () => deleteObject(pdf(as('mentor'))));
await mustDeny('a lab member on no paper deletes it', () => deleteObject(pdf(as('member'))));
await mustDeny('a guest on no paper deletes it', () => deleteObject(pdf(as('guest'))));
await mustAllow('the lead author deletes one (Compile history → Delete)', () => deleteObject(pdf(as('lead'), 'c1')));
await mustAllow('a guest co-author deletes one', () => deleteObject(pdf(as('gco'), 'c2')));
await mustAllow('an admin deletes one', () => deleteObject(pdf(as('admin'), 'c3')));
await mustDeny('nobody writes one from a browser (the compile service does)', () => uploadString(ref(as('lead'), `paperExports/${P}/compiles/c9.pdf`), 'x', 'raw', { contentType: 'application/pdf' }));
await mustDeny('a compile of a manuscript that does not exist: a lab member', () => getDownloadURL(ref(as('member'), 'paperExports/nosuch/compiles/c.pdf')));

console.log('\n── a figure ──');
await mustAllow('the lead author sees a figure', () => getBytes(fig(as('lead'))));
await mustAllow('a guest co-author sees a figure of their manuscript', () => getDownloadURL(fig(as('gco'))));
await mustAllow('a mentor sees it', () => getDownloadURL(fig(as('mentor'))));
await mustAllow('a lab member sees it', () => getDownloadURL(fig(as('member'))));
await mustAllow('an admin sees it', () => getDownloadURL(fig(as('admin'))));
await mustDeny('a guest on no paper sees it', () => getDownloadURL(fig(as('guest'))));
await mustDeny('a guest on no paper lists a manuscript\'s figures', () => listAll(ref(as('guest'), `paper-figures/${P}`)));
await mustDeny('someone signed out sees it', () => getDownloadURL(fig(anon)));
await mustAllow('a lab member sees a library item\'s captured figure', () => getDownloadURL(fig(as('member'), LIB, 'def.png')));
await mustDeny('a guest sees a library item\'s captured figure', () => getDownloadURL(fig(as('guest'), LIB, 'def.png')));
await mustAllow('the lead author adds a figure (unchanged)', () => uploadString(fig(as('lead'), P, 'new.png'), 'png', 'raw', { contentType: 'image/png' }));
await mustAllow('a guest co-author adds a figure (unchanged)', () => uploadString(fig(as('gco'), P, 'new2.png'), 'png', 'raw', { contentType: 'image/png' }));
await mustDeny('nobody replaces a figure (unchanged)', () => uploadString(fig(as('lead')), 'png2', 'raw', { contentType: 'image/png' }));
await mustDeny('nobody deletes a figure (unchanged)', () => deleteObject(fig(as('admin'))));

await env.cleanup();
console.log(`\n${pass} ok, ${holes} holes, ${breaks} breaks`);
process.exit(holes || breaks ? 1 : 0);
