/* lab-grants-rules.test.mjs — V4.147: the rules Lab Management's Grants and Current & pending rely on. No rule
 * changed in V4.147; this pins that the existing ones say what the plan (CodeLog/ClaudesPlan/V4.147_lab_grants_money.md)
 * assumes.
 *
 * Run from scripts/tests/ (its firebase.json pins the emulator to port 8199):
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-labgrants \
 *     "node lab-grants-rules.test.mjs"
 *
 *   - userData/{uid}/financeSummary/current (the monthly summary): its owner reads and writes it; nobody else does,
 *     an admin or a mentor included.
 *   - the grant card's new fields (grant_meta.account_numbers, amount_total, major_goals, place_of_performance,
 *     links.compliance_ids, member_effort): the admin writes them on an approved card; a lab member reads them; a
 *     lab member cannot write them on an approved card, theirs or not.
 *   - the compliance protocols: lab members read them; guests do not.
 *
 * Output marks: ok / HOLE (allowed but shouldn't be) / BREAK (denied but a legitimate user needs it).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const RULES = new URL('../../firestore.rules', import.meta.url).pathname;

const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-labgrants',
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

const admin = env.authenticatedContext('admin').firestore();
const stu = env.authenticatedContext('stu').firestore();
const mentor = env.authenticatedContext('mentor').firestore();
const guest = env.authenticatedContext('guest').firestore();
const anon = env.unauthenticatedContext().firestore();

const SUMMARY = { kind: 'rm-finance-summary', version: 1, as_of_month: '2026-11', pots: [{ fund: 'onr', balance: 1 }] };

await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'users/admin'), { role: 'admin', name: 'PI' });
  await setDoc(doc(d, 'users/stu'), { role: 'editor', name: 'Student', category: 'grad', mentor_uids: ['mentor'] });
  await setDoc(doc(d, 'users/mentor'), { role: 'editor', name: 'Mentor', category: 'postdoc' });
  await setDoc(doc(d, 'users/guest'), { role: 'guest', name: 'Guest' });
  await setDoc(doc(d, 'researchFoci/g1'), { id: 'g1', level: 'grant', title: 'R01', status: 'awarded', created_by: 'admin',
    member_uids: ['stu'], links: { concept_ids: [] }, grant_meta: { agency: 'NIH', target_deadline: 'TBD' } });
  await setDoc(doc(d, 'userData/stu/financeSummary/current'), SUMMARY);
  await setDoc(doc(d, 'compliance/iac1'), { protocolType: 'iacuc', protocol_number: '2024-0101', expiration_date: '2027-01-01' });
});

console.log('\nthe monthly summary — userData/{uid}/financeSummary/current');
await mustAllow('its owner (the admin) saves it', () => setDoc(doc(admin, 'userData/admin/financeSummary/current'), SUMMARY, { merge: true }));
await mustAllow('its owner reads it', () => getDoc(doc(admin, 'userData/admin/financeSummary/current')));
await mustAllow('its owner removes it', () => deleteDoc(doc(admin, 'userData/admin/financeSummary/current')));
await setDoc(doc(admin, 'userData/admin/financeSummary/current'), SUMMARY);
await mustDeny('a student reads the admin\'s', () => getDoc(doc(stu, 'userData/admin/financeSummary/current')));
await mustDeny('a student writes the admin\'s', () => setDoc(doc(stu, 'userData/admin/financeSummary/current'), SUMMARY));
await mustDeny('a guest reads the admin\'s', () => getDoc(doc(guest, 'userData/admin/financeSummary/current')));
await mustDeny('a signed-out visitor reads the admin\'s', () => getDoc(doc(anon, 'userData/admin/financeSummary/current')));
await mustDeny('the admin reads a student\'s', () => getDoc(doc(admin, 'userData/stu/financeSummary/current')));
await mustDeny('a mentor reads their student\'s', () => getDoc(doc(mentor, 'userData/stu/financeSummary/current')));

console.log('\nthe grant card\'s new fields — researchFoci/{grant}');
await mustAllow('the admin links an account, protocols, the amount, objectives and place', () => updateDoc(doc(admin, 'researchFoci/g1'), {
  'grant_meta.account_numbers': ['3062920'], 'grant_meta.amount_total': 1500000, 'grant_meta.major_goals': 'Map it',
  'grant_meta.place_of_performance': 'Tucson, AZ, USA', 'links.compliance_ids': ['iac1'], updated_by: 'admin', updated_at: '2026-12-04' }));
await mustAllow('the admin writes person-months', () => updateDoc(doc(admin, 'researchFoci/g1'), { member_effort: { stu: { pm: [6, 6], overlap: '' } } }));
await mustAllow('a lab member reads them', async () => {
  const s = await getDoc(doc(stu, 'researchFoci/g1'));
  if (!s.exists() || s.data().grant_meta.account_numbers[0] !== '3062920') throw new Error('not as written');
});
await mustDeny('a student on the grant writes her own person-months', () => updateDoc(doc(stu, 'researchFoci/g1'), { member_effort: { stu: { pm: [1], overlap: '' } } }));
await mustDeny('a student links an account', () => updateDoc(doc(stu, 'researchFoci/g1'), { 'grant_meta.account_numbers': ['1'] }));
await mustDeny('a guest reads the card', () => getDoc(doc(guest, 'researchFoci/g1')));

console.log('\nthe protocols — compliance/{id}');
await mustAllow('a lab member reads a protocol', () => getDoc(doc(stu, 'compliance/iac1')));
await mustDeny('a lab member writes one', () => updateDoc(doc(stu, 'compliance/iac1'), { expiration_date: '2030-01-01' }));
await mustDeny('a guest reads one', () => getDoc(doc(guest, 'compliance/iac1')));

console.log(`\nlab-grants rules — ${ok} ok, ${holes} HOLE, ${breaks} BREAK`);
await env.cleanup();
process.exit(holes + breaks ? 1 : 0);
