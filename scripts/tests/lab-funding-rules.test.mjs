/* lab-funding-rules.test.mjs — V4.149: the rules Lab Management phase 5 (Funding) relies on. No rule changed in V4.149;
 * this pins that the existing ones say what CodeLog/ClaudesPlan/V4.149_lab_funding.md assumes.
 *
 * Run from scripts/tests/ (its firebase.json pins the emulator to port 8199):
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-funding "node lab-funding-rules.test.mjs"
 *
 *   - labPlan/fundingCatalog and its parts (fundingCatalog-2, …): the admin writes and deletes them; a lab member
 *     reads them and cannot write; a guest and a stranger can do neither;
 *   - a concept card's funding_matches: the admin writes them; a lab member cannot; a lab member reads the card;
 *   - a grant card made from a match (grant_meta.funding_catalog_id, links.concept_ids): the admin creates it.
 * Output marks: ok / HOLE (allowed but shouldn't be) / BREAK (denied but a legitimate user needs it).
 */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const RULES = new URL('../../firestore.rules', import.meta.url).pathname;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-funding',
  firestore: { rules: readFileSync(RULES, 'utf8'), host: '127.0.0.1', port: 8199 },
});
let ok = 0, holes = 0, breaks = 0;
async function mustAllow(name, fn) { try { await fn(); console.log('  ok    ' + name); ok++; } catch (e) { console.log('  BREAK ' + name + '  — ' + (e.code || e.message)); breaks++; } }
async function mustDeny(name, fn) { try { await fn(); console.log('  HOLE  ' + name); holes++; } catch (e) { console.log('  ok    ' + name); ok++; } }

const admin = env.authenticatedContext('admin').firestore();
const stu = env.authenticatedContext('stu').firestore();
const guest = env.authenticatedContext('guest').firestore();
const stranger = env.authenticatedContext('stranger').firestore();   // signed in, no users doc
const anon = env.unauthenticatedContext().firestore();

const entry = { id: 'nih/r01.md', name: 'R01', agency: 'NIH', mechanism: 'R01', award_type: 'Research', career_stage: 'pi', url: '', last_updated: '',
  purpose: '', eligibility: '', budget: '', deadline_pattern: '', fit_notes: '', next_deadlines: [] };
await env.withSecurityRulesDisabled(async (ctx) => {
  const d = ctx.firestore();
  await setDoc(doc(d, 'users/admin'), { role: 'admin', name: 'PI' });
  await setDoc(doc(d, 'users/stu'), { role: 'editor', name: 'Student', category: 'grad' });
  await setDoc(doc(d, 'users/guest'), { role: 'guest', name: 'Guest' });
  await setDoc(doc(d, 'researchFoci/k1'), { id: 'k1', level: 'concept', title: 'Mechanobiology', created_by: 'admin', links: {} });
  await setDoc(doc(d, 'labPlan/fundingCatalog-3'), { part: 3, entries: [entry] });
});

console.log('\nthe catalog — labPlan/fundingCatalog and its parts');
await mustAllow('the admin writes the head', () => setDoc(doc(admin, 'labPlan/fundingCatalog'),
  { kind: 'rm-funding-catalog', version: 1, count: 1, parts: 2, entries: [entry], imported_at: '2026-12-04T17:00:00Z', imported_by: 'admin' }));
await mustAllow('the admin writes a part', () => setDoc(doc(admin, 'labPlan/fundingCatalog-2'), { part: 2, entries: [entry] }));
await mustAllow('the admin deletes a part it no longer needs', () => deleteDoc(doc(admin, 'labPlan/fundingCatalog-3')));
await mustAllow('a lab member reads the head', () => getDoc(doc(stu, 'labPlan/fundingCatalog')));
await mustAllow('a lab member reads a part', () => getDoc(doc(stu, 'labPlan/fundingCatalog-2')));
await mustDeny('a lab member writes the head', () => setDoc(doc(stu, 'labPlan/fundingCatalog'), { entries: [] }));
await mustDeny('a lab member deletes a part', () => deleteDoc(doc(stu, 'labPlan/fundingCatalog-2')));
for (const [who, db] of [['a guest', guest], ['a signed-in stranger', stranger], ['no one signed in', anon]]) {
  await mustDeny(who + ' reads the catalog', () => getDoc(doc(db, 'labPlan/fundingCatalog')));
  await mustDeny(who + ' writes it', () => setDoc(doc(db, 'labPlan/fundingCatalog'), { entries: [] }));
}

console.log('\na concept\'s matches — researchFoci/{concept}.funding_matches');
const rows = [{ rank: 1, kind: 'catalog', catalog_id: 'nih/r01.md', program: '', name: 'R01', agency: 'NIH', mechanism: 'R01', url: '',
  next_deadline: '2027-02-05', fit_note: 'fits', composite: 0.9, matched_at: '2026-12-01' }];
await mustAllow('the admin puts matches on a concept', () => updateDoc(doc(admin, 'researchFoci/k1'), { funding_matches: rows, updated_by: 'admin', updated_at: '2026-12-04' }));
await mustDeny('a lab member does', () => updateDoc(doc(stu, 'researchFoci/k1'), { funding_matches: [] }));
await mustDeny('a guest does', () => updateDoc(doc(guest, 'researchFoci/k1'), { funding_matches: [] }));
await mustAllow('a lab member reads the concept, matches and all', () => getDoc(doc(stu, 'researchFoci/k1')));
await mustDeny('a guest reads it', () => getDoc(doc(guest, 'researchFoci/k1')));

console.log('\nStart a grant — a grant card made from a match');
await mustAllow('the admin creates it', () => setDoc(doc(admin, 'researchFoci/r01-mechanobiology'), { id: 'r01-mechanobiology', level: 'grant', title: 'R01 — Mechanobiology',
  status: 'in_preparation', created_by: 'admin', links: { concept_ids: ['k1'] },
  grant_meta: { agency: 'NIH', mechanism: 'R01', submit_to: 'R01', submission_url: '', funding_catalog_id: 'nih/r01.md', target_deadline: 'TBD' } }));

console.log('\n' + ok + ' ok, ' + holes + ' holes, ' + breaks + ' breaks');
await env.cleanup();
process.exit(holes || breaks ? 1 : 0);
