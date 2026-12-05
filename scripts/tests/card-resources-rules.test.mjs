/* card-resources-rules.test.mjs — V4.148: the rules Lab Management phase 4 relies on. No rule changed in V4.148; this
 * pins that the existing ones say what CodeLog/ClaudesPlan/V4.148_lab_card_resources.md assumes.
 *
 * Run from scripts/tests/ (its firebase.json pins the emulator to port 8199):
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-cardres "node card-resources-rules.test.mjs"
 *
 *   - a specialty's links (protocol_ids, equipment_ids, inventory_ids): the admin writes them; a member cannot;
 *   - a tool's research_card_ids: the admin (and, under the items rule, any lab member) writes it on a tool, not on a
 *     paper item; a guest cannot;
 *   - the reads the section and its editor make: protocols, equipment, the two inventory queries, the items queries
 *     (lab members yes, guests no);
 *   - the Calendar's query (researchFoci where level in [grant, concept]): lab members yes, guests no;
 *   - Facilities group_by: any lab member; the CV: its owner writes, nobody else;
 *   - the CV pull's papers query (authorUids array-contains me) passes; another person's does not.
 * Output marks: ok / HOLE (allowed but shouldn't be) / BREAK (denied but a legitimate user needs it).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, getDocs, updateDoc, collection, query, where, arrayUnion } from 'firebase/firestore';

const RULES = new URL('../../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-cardres',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: '127.0.0.1', port: 8199 },
});
let ok = 0, holes = 0, breaks = 0;
async function mustAllow(name, fn) { try { await fn(); console.log('  ok    ' + name); ok++; } catch (e) { console.log('  BREAK ' + name + '  — ' + (e.code || e.message)); breaks++; } }
async function mustDeny(name, fn) { try { await fn(); console.log('  HOLE  ' + name); holes++; } catch (e) { console.log('  ok    ' + name); ok++; } }

const admin = env.authenticatedContext('admin').firestore();
const stu = env.authenticatedContext('stu').firestore();
const guest = env.authenticatedContext('guest').firestore();

await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'users/admin'), { role: 'admin', name: 'PI' });
  await setDoc(doc(d, 'users/stu'), { role: 'editor', name: 'Student', category: 'grad' });
  await setDoc(doc(d, 'users/guest'), { role: 'guest', name: 'Guest' });
  await setDoc(doc(d, 'researchFoci/sp1'), { id: 'sp1', level: 'specialty', title: 'Bioprinting', created_by: 'admin', links: {} });
  await setDoc(doc(d, 'researchFoci/g1'), { id: 'g1', level: 'grant', title: 'R01', status: 'awarded', created_by: 'admin', member_uids: ['stu'], links: {} });
  await setDoc(doc(d, 'protocols/p1'), { title: 'Gel casting', status: 'published', ownerUid: 'admin' });
  await setDoc(doc(d, 'equipment/e1'), { name: 'Bioprinter' });
  await setDoc(doc(d, 'inventory/i1'), { kind: 'item', name: 'Rheometer', category: 'equipment', unit_price: 40000 });
  await setDoc(doc(d, 'items/t1'), { type: 'lab_tool', title: 'Gel analyzer', category: 'research' });
  await setDoc(doc(d, 'items/pp'), { type: 'paper', title: 'A paper', category: 'research', first_author_uids: ['admin'] });
  await setDoc(doc(d, 'facilitiesDocs/f1'), { label: 'Facilities', createdBy: 'admin', sections: {} });
  await setDoc(doc(d, 'cvData/stu'), { grants: [] });
  await setDoc(doc(d, 'papers/pa'), { title: 'Soft gels', status: 'published', authorUids: ['stu', 'admin'] });
  await setDoc(doc(d, 'papers/pb'), { title: 'Not hers', status: 'published', authorUids: ['admin'] });
});

console.log('\na specialty\'s links — researchFoci/{specialty}');
await mustAllow('the admin links protocols, instruments and inventory', () => updateDoc(doc(admin, 'researchFoci/sp1'),
  { 'links.protocol_ids': ['p1'], 'links.equipment_ids': ['e1'], 'links.inventory_ids': ['i1'], updated_by: 'admin', updated_at: '2026-12-05' }));
await mustDeny('a student links them', () => updateDoc(doc(stu, 'researchFoci/sp1'), { 'links.protocol_ids': ['p1'] }));
await mustAllow('a lab member reads the card', () => getDoc(doc(stu, 'researchFoci/sp1')));

console.log('\na tool\'s link — items/{id}.research_card_ids');
await mustAllow('the admin adds the card to a tool', () => updateDoc(doc(admin, 'items/t1'), { research_card_ids: arrayUnion('sp1') }));
await mustAllow('(the items rule) a lab member may edit a tool too', () => updateDoc(doc(stu, 'items/t1'), { research_card_ids: arrayUnion('sp1') }));
await mustDeny('a lab member cannot tag a paper item', () => updateDoc(doc(stu, 'items/pp'), { research_card_ids: arrayUnion('sp1') }));
await mustDeny('a guest cannot tag a tool', () => updateDoc(doc(guest, 'items/t1'), { research_card_ids: arrayUnion('sp1') }));

console.log('\nthe reads');
for (const [who, db, allow] of [['a lab member', stu, true], ['a guest', guest, false]]) {
  const f = allow ? mustAllow : mustDeny;
  await f(who + ' gets a protocol', () => getDoc(doc(db, 'protocols/p1')));
  await f(who + ' gets an instrument', () => getDoc(doc(db, 'equipment/e1')));
  await f(who + ' lists the instruments', () => getDocs(collection(db, 'equipment')));
  await f(who + ' queries inventory by category', () => getDocs(query(collection(db, 'inventory'), where('category', '==', 'equipment'))));
  await f(who + ' queries inventory by price', () => getDocs(query(collection(db, 'inventory'), where('unit_price', '>=', 5000))));
  await f(who + ' queries the tools naming a card', () => getDocs(query(collection(db, 'items'), where('research_card_ids', 'array-contains', 'sp1'))));
  await f(who + ' queries the tool types', () => getDocs(query(collection(db, 'items'), where('type', 'in', ['research_project', 'lab_tool', 'utility_tool']))));
  await f(who + ' runs the Calendar\'s query (grants and concepts)', () => getDocs(query(collection(db, 'researchFoci'), where('level', 'in', ['grant', 'concept']))));
}

console.log('\nFacilities and the CV');
await mustAllow('a lab member sets group_by on a Facilities doc', () => updateDoc(doc(stu, 'facilitiesDocs/f1'), { group_by: 'specialty' }));
await mustDeny('a guest sets it', () => updateDoc(doc(guest, 'facilitiesDocs/f1'), { group_by: 'category' }));
await mustAllow('the owner adds a grant to her CV', () => setDoc(doc(stu, 'cvData/stu'), { grants: [{ _id: 'a', title: 'R01' }] }, { merge: true }));
await mustDeny('the admin writes her CV', () => setDoc(doc(admin, 'cvData/stu'), { grants: [] }, { merge: true }));
await mustAllow('the CV pull: her own papers query', () => getDocs(query(collection(stu, 'papers'), where('authorUids', 'array-contains', 'stu'))));
await mustDeny('the CV pull: someone else\'s papers', () => getDocs(query(collection(stu, 'papers'), where('authorUids', 'array-contains', 'admin'))));

console.log(`\ncard-resources rules — ${ok} ok, ${holes} HOLE, ${breaks} BREAK`);
await env.cleanup();
process.exit(holes + breaks ? 1 : 0);
