/* lab-plan-rules.test.mjs — V4.146: the labPlan collection (Lab Management's
 * Vision & semester tab) and the PMR barrier tag it reads.
 *
 * Run from scripts/tests/ (its firebase.json pins the emulator to port 8199):
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-labplan \
 *     "node lab-plan-rules.test.mjs"
 *
 * labPlan/{docId}: lab members read, admins write. A guest (signed in, role
 * guest) and a signed-out visitor read nothing — the difference from
 * labConfig, which any signed-in account reads.
 *
 * Output marks: ok / HOLE (allowed but shouldn't be) / BREAK (denied but a
 * legitimate user needs it).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const RULES = new URL('../../firestore.rules', import.meta.url).pathname;

const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-labplan',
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

/* ── personas ── */
const admin  = env.authenticatedContext('admin').firestore();
const member = env.authenticatedContext('stu').firestore();      // a student
const guest  = env.authenticatedContext('guest').firestore();    // signed in, role guest
const nobody = env.authenticatedContext('nobody').firestore();   // signed in, no users doc
const anon   = env.unauthenticatedContext().firestore();

await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'users/admin'), { role: 'admin', name: 'PI' });
  await setDoc(doc(d, 'users/stu'), { role: 'editor', name: 'Student', category: 'grad' });
  await setDoc(doc(d, 'users/guest'), { role: 'guest', name: 'Guest' });
  await setDoc(doc(d, 'labPlan/vision'), { statement_html: '<p>Seed</p>', horizons: {} });
  await setDoc(doc(d, 'labPlan/semester-sem-2026-fall'), { semesterId: 'sem-2026-fall', foci: [] });
  await setDoc(doc(d, 'userData/stu/pmr/2026-fall'), { barriers: [{ id: 'b1', title: 'Leaky chip', status: 'open' }] });
});

console.log('\nlabPlan — read');
await mustAllow('a lab member reads the vision', () => getDoc(doc(member, 'labPlan/vision')));
await mustAllow('a lab member reads a semester plan', () => getDoc(doc(member, 'labPlan/semester-sem-2026-fall')));
await mustAllow('a lab member reads a semester plan not written yet', () => getDoc(doc(member, 'labPlan/semester-sem-2027-spring')));
await mustAllow('the admin reads the vision', () => getDoc(doc(admin, 'labPlan/vision')));
await mustDeny ('a guest reads the vision', () => getDoc(doc(guest, 'labPlan/vision')));
await mustDeny ('a signed-in account with no profile reads the vision', () => getDoc(doc(nobody, 'labPlan/vision')));
await mustDeny ('a signed-out visitor reads the vision', () => getDoc(doc(anon, 'labPlan/vision')));

console.log('\nlabPlan — write');
await mustAllow('the admin writes the statement',
  () => setDoc(doc(admin, 'labPlan/vision'), { statement_html: '<p>New</p>', updated_by: 'admin' }, { merge: true }));
await mustAllow('the admin writes a horizon',
  () => setDoc(doc(admin, 'labPlan/vision'), { horizons: { five_year: { text_html: '<p>5</p>' } } }, { merge: true }));
await mustAllow('the admin creates a semester plan',
  () => setDoc(doc(admin, 'labPlan/semester-sem-2027-spring'), { semesterId: 'sem-2027-spring', foci: [{ card_id: 'g1', goal: 'x', order: 0 }] }));
await mustAllow('the admin deletes a semester plan', () => deleteDoc(doc(admin, 'labPlan/semester-sem-2027-spring')));
await mustDeny ('a lab member writes the statement',
  () => setDoc(doc(member, 'labPlan/vision'), { statement_html: '<p>Mine</p>' }, { merge: true }));
await mustDeny ('a lab member adds a focus',
  () => updateDoc(doc(member, 'labPlan/semester-sem-2026-fall'), { foci: [{ card_id: 'g1', goal: 'x', order: 0 }] }));
await mustDeny ('a lab member deletes the vision', () => deleteDoc(doc(member, 'labPlan/vision')));
await mustDeny ('a guest writes a semester plan',
  () => setDoc(doc(guest, 'labPlan/semester-sem-2026-fall'), { foci: [] }));

console.log('\nPMR — the barrier focus tag');
await mustAllow('a student tags their own barrier to a card',
  () => updateDoc(doc(member, 'userData/stu/pmr/2026-fall'), {
    barriers: [{ id: 'b1', title: 'Leaky chip', status: 'open', focus_ref: { id: 'g1', title: 'Grant one', level: 'grant' } }] }));
await mustAllow('the admin reads the tagged barrier', () => getDoc(doc(admin, 'userData/stu/pmr/2026-fall')));
await mustDeny ('a guest reads the student\'s PMR', () => getDoc(doc(guest, 'userData/stu/pmr/2026-fall')));

console.log(`\nlabPlan rules — ${ok} ok, ${holes} HOLE, ${breaks} BREAK`);
await env.cleanup();
process.exit(holes + breaks ? 1 : 0);
