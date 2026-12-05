/* seed-grant-card.test.mjs — V4.150: scripts/seed_grant_card.js against the Firestore emulator.
 *
 * Run from scripts/tests/ (its firebase.json pins the emulator to port 8199):
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-seed "node seed-grant-card.test.mjs"
 *
 * The script runs as a child process with FIRESTORE_EMULATOR_HOST set, so it reaches only the emulator; this test
 * refuses to start without it. The card file here is a made-up grant: a real one carries a proposal's text and stays
 * out of this public repository. What it pins:
 *   - a card file that is not the shape is refused and nothing is written;
 *   - the dry run writes nothing and says what it would do;
 *   - --commit makes the grant card (status, text, grant_meta, the feeds link, the draft link and bibliography source,
 *     the concepts of the grant it feeds), its aims, and sets the draft's status; the grant it feeds is not touched;
 *   - a second --commit changes nothing;
 *   - feeds_match rules in order; two matches → exit 2 with the grants listed; --feeds settles it or is refused;
 *   - no draft → exit 2 naming the import; --no-draft; --draft; two drafts with the title → exit 2;
 *   - a card that exists keeps its fields and gains only the feeds link and the draft link;
 *   - a card + New grant made with the draft (it links to the draft) is filled, not duplicated: only blanks are
 *     written, the status moves from in_preparation, a hand-written description stays, its own aims stop the card
 *     file's; two such cards → exit 2, --grant settles it; the card file's draft_id names the draft.
 * Then, if the UACC IPA's real card file is beside the repo (Writing/grants/UACC IPA Source-Sink/rm/grant_card.json),
 * it is run the same way and only pass or fail is printed.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.log('FIRESTORE_EMULATOR_HOST is not set: run this under `firebase emulators:exec` (see the header).'); process.exit(2); }
const PROJECT = 'demo-mcgheelab-seed';
const require = createRequire(import.meta.url);
const admin = require('../../node_modules/firebase-admin');
admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const SCRIPT = new URL('../seed_grant_card.js', import.meta.url).pathname;
const REAL = path.resolve(new URL('./', import.meta.url).pathname, '../../../Writing/grants/UACC IPA Source-Sink/rm/grant_card.json');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-card-'));

let ok = 0, bad = 0;
const check = (name, cond, detail) => {
  if (cond) { ok++; console.log('  ok    ' + name); }
  else { bad++; console.log('  FAIL  ' + name + (detail !== undefined ? '   → ' + JSON.stringify(detail).slice(0, 400) : '')); }
};
const seed = (...args) => {
  const r = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8',
    env: Object.assign({}, process.env, { FIRESTORE_EMULATOR_HOST: HOST, GCLOUD_PROJECT: PROJECT, GOOGLE_APPLICATION_CREDENTIALS: '' }) });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
async function clear() {
  const r = await fetch('http://' + HOST + '/emulator/v1/projects/' + PROJECT + '/databases/(default)/documents', { method: 'DELETE' });
  if (!r.ok) throw new Error('could not clear the emulator: ' + r.status);
}
const get = async (p) => { const s = await db.doc(p).get(); return s.exists ? s.data() : null; };
const count = async (c) => (await db.collection(c).get()).size;
const write = (name, obj) => { const p = path.join(TMP, name); fs.writeFileSync(p, JSON.stringify(obj)); return p; };

const TITLE = 'Pilot: tides in a dish';
const CARD = {
  kind: 'rm-grant-card', version: 1, id: 'pilot-tides', title: TITLE, abbr: 'Pilot', status: 'submitted',
  one_liner: 'Whether a dish has tides.',
  answers: { aims_sketch: 'Aim 1 measures the tide.\n\nAim 2 moves the moon.', significance: 'Nobody has "looked" <yet>.', innovation: 'A tiny moon.', agency_fit: 'The seed fund.' },
  grant_meta: { agency: 'Seed Fund', mechanism: 'Pilot', target_deadline: '2026-12-01', period_start: '2027-01-11', period_end: '2027-07-31',
    amount_total: 1234.5, major_goals: 'Measure the tide.', place_of_performance: 'Tucson, AZ, USA', submission_url: 'https://example.org/apply', account_numbers: [] },
  aims: [
    { id: 'pilot-tides-aim-1', title: 'Aim 1 — Measure the tide', abbr: 'Aim 1', one_liner: 'Measure it.', answers: { target_result: 'A tide.', how_we_know: 'A ruler.', feeds: 'Aim 2.', risks: 'No moon.' } },
    { id: 'pilot-tides-aim-2', title: 'Aim 2 — Move the moon', abbr: 'Aim 2', one_liner: 'Move it.', answers: { target_result: 'A bigger tide.' } },
  ],
  draft_title: TITLE, draft_status: 'submitted',
  feeds_match: [['source', 'sink'], ['\\bCRC\\b|colorectal', '\\bR01\\b']],
  concepts_from_feeds: true,
};
const cardPath = write('card.json', CARD);

async function lab({ r01Title = 'CRC R01 — source and sink', extra = [], draft = true } = {}) {
  await clear();
  await db.doc('users/pi').set({ role: 'admin', name: 'PI' });
  await db.doc('researchFoci/k-crc').set({ level: 'concept', title: 'Ligand fields', created_by: 'pi', links: {} });
  await db.doc('researchFoci/crc-r01').set({ level: 'grant', title: r01Title, abbr: 'CRC R01', status: 'in_preparation', created_by: 'pi',
    color: '#0a7', links: { concept_ids: ['k-crc'], theme_id: 'th1' }, grant_meta: { agency: 'NIH', mechanism: 'R01', target_deadline: 'TBD' } });
  await db.doc('researchFoci/career').set({ level: 'grant', title: 'CAREER: granular microgels', status: 'submitted', created_by: 'pi',
    links: { concept_ids: [] }, grant_meta: { agency: 'NSF', mechanism: 'CAREER' } });
  for (const [id, d] of extra) await db.doc('researchFoci/' + id).set(d);
  if (draft) await db.doc('projects/pilot-tides-draft').set({ id: 'pilot-tides-draft', type: 'paper', title: TITLE, paper_type: 'grant', status: 'drafting' });
  await db.doc('projects/other').set({ id: 'other', title: 'Something else', paper_type: 'journal', status: 'drafting' });
}

/* 0 — the card file */
await lab();
for (const [name, bad1] of [['the wrong kind', { kind: 'x' }], ['a status that is not a grant status', { status: 'funded' }],
  ['an unknown grant_meta field', { grant_meta: { salary: 1 } }], ['objectives over 1500', { grant_meta: { major_goals: 'x'.repeat(1501) } }],
  ['an aim with the grant\'s id', { aims: [{ id: 'pilot-tides', title: 'A' }] }], ['an answer that is not a prompt', { answers: { budget: 'x' } }],
  ['a bad regex', { feeds_match: [['(']] }]]) {
  const r = seed('--card=' + write('bad.json', Object.assign({}, CARD, bad1)), '--commit');
  check('refused: ' + name + ', nothing written', r.code === 2 && /refused, nothing written/.test(r.out) && (await count('researchFoci')) === 3, r.out);
}
check('no --card: exit 2', seed('--commit').code === 2);

/* 1 — the normal run */
let r = seed('--card=' + cardPath);
check('the dry run names the grant it feeds, the draft, what it would make', r.code === 0 && /DRY RUN/.test(r.out) && /emulator/.test(r.out) &&
  /Feeds\s+: crc-r01 .*matches source \+ sink/.test(r.out) && /Draft\s+: pilot-tides-draft/.test(r.out) && /Create\s+: pilot-tides /.test(r.out) &&
  /pilot-tides-aim-2/.test(r.out) && /status drafting → submitted/.test(r.out), r.out);
check('the dry run writes nothing', (await count('researchFoci')) === 3 && (await get('projects/pilot-tides-draft')).status === 'drafting');
const r01Before = JSON.stringify(await get('researchFoci/crc-r01'));
r = seed('--card=' + cardPath, '--commit');
check('--commit exits 0', r.code === 0, r.out);
const g = await get('researchFoci/pilot-tides');
check('the grant card, its status manual', g && g.level === 'grant' && g.status === 'submitted' && g.status_source === 'manual' && g.title === TITLE && g.abbr === 'Pilot', g);
check('it feeds the R01 and takes the R01\'s concepts, theme and colour', JSON.stringify(g.links.feeds_grant_ids) === '["crc-r01"]' &&
  JSON.stringify(g.links.concept_ids) === '["k-crc"]' && g.links.theme_id === 'th1' && g.color === '#0a7' && JSON.stringify(g.links.grant_ids) === '[]', g.links);
check('the draft: source_draft_id, promoted_draft_id, draft_refs, ref_source', g.source_draft_id === 'pilot-tides-draft' &&
  g.grant_meta.promoted_draft_id === 'pilot-tides-draft' && JSON.stringify(g.links.draft_refs) === JSON.stringify([{ id: 'pilot-tides-draft', title: TITLE, kind: 'grant' }]) &&
  g.ref_source && g.ref_source.kind === 'draft_citations' && g.ref_source.draft_id === 'pilot-tides-draft', g);
check('grant_meta from the card file, the defaults kept', g.grant_meta.agency === 'Seed Fund' && g.grant_meta.amount_total === 1234.5 &&
  g.grant_meta.target_deadline === '2026-12-01' && g.grant_meta.period_end === '2027-07-31' && g.grant_meta.award_number === '' && g.grant_meta.scope_html === '', g.grant_meta);
check('the answers and description_html (escaped, a paragraph each)', g.template_fields.answers.aims_sketch === CARD.answers.aims_sketch &&
  /<h3>Aims sketch<\/h3><p>Aim 1 measures the tide.<\/p><p>Aim 2 moves the moon.<\/p>/.test(g.description_html) &&
  /&quot;looked&quot; &lt;yet&gt;/.test(g.description_html) && /<h3>Fit<\/h3>/.test(g.description_html), g.description_html);
check('made by and led by the R01\'s creator', g.created_by === 'pi' && JSON.stringify(g.member_uids) === '["pi"]' && g.member_roles.pi === 'lead');
const a1 = await get('researchFoci/pilot-tides-aim-1'), a2 = await get('researchFoci/pilot-tides-aim-2');
check('the aims, under the grant, planning, in order', a1 && a2 && a1.level === 'aim' && JSON.stringify(a1.links.grant_ids) === '["pilot-tides"]' &&
  a1.status === 'planning' && a1.order === 10 && a2.order === 20 && /<h3>Risks<\/h3><p>No moon.<\/p>/.test(a1.description_html), [a1, a2]);
check('the draft\'s status is set', (await get('projects/pilot-tides-draft')).status === 'submitted');
check('the R01 and the other paper are untouched', JSON.stringify(await get('researchFoci/crc-r01')) === r01Before && (await get('projects/other')).status === 'drafting');
const after = JSON.stringify(await get('researchFoci/pilot-tides'));
r = seed('--card=' + cardPath, '--commit');
check('a second --commit changes nothing', r.code === 0 && /Exists\s+: pilot-tides /.test(r.out) && /skip\s+pilot-tides-aim-1/.test(r.out) &&
  JSON.stringify(JSON.parse(after).links) === JSON.stringify((await get('researchFoci/pilot-tides')).links) && (await count('researchFoci')) === 6, r.out);

/* 2 — the grant it feeds */
await lab({ r01Title: 'Spatiotemporal ERK dynamics in a 2D colorectal organoid model' });
r = seed('--card=' + cardPath);
check('no "source" + "sink": the next rule, the one colorectal R01', r.code === 0 && /Feeds\s+: crc-r01 .*colorectal/.test(r.out), r.out);
await lab({ extra: [['crc-old', { level: 'grant', title: 'Old CRC source/sink idea', status: 'in_preparation', created_by: 'pi', links: {} }]] });
r = seed('--card=' + cardPath, '--commit');
check('two grants match: exit 2, the grants listed, nothing written', r.code === 2 && /2 grants match source \+ sink/.test(r.out) &&
  /crc-old/.test(r.out) && /--feeds=/.test(r.out) && !(await get('researchFoci/pilot-tides')), r.out);
r = seed('--card=' + cardPath, '--commit', '--feeds=crc-r01');
check('--feeds settles it', r.code === 0 && /\(--feeds\)/.test(r.out) && JSON.stringify((await get('researchFoci/pilot-tides')).links.feeds_grant_ids) === '["crc-r01"]', r.out);
r = seed('--card=' + cardPath, '--feeds=nope');
check('--feeds naming no grant: exit 2', r.code === 2 && /No grant card has the id "nope"/.test(r.out), r.out);

/* 3 — the draft */
await lab({ draft: false });
r = seed('--card=' + cardPath, '--commit');
check('no draft: exit 2, says to import the bundle first, nothing written', r.code === 2 && /Import the paper bundle first/.test(r.out) && !(await get('researchFoci/pilot-tides')), r.out);
r = seed('--card=' + cardPath, '--commit', '--no-draft');
let g2 = await get('researchFoci/pilot-tides');
check('--no-draft: the card without a draft link', r.code === 0 && g2 && g2.source_draft_id === null && g2.grant_meta.promoted_draft_id === null &&
  JSON.stringify(g2.links.draft_refs) === '[]' && g2.ref_source === null, g2);
await db.doc('projects/imported-2').set({ id: 'imported-2', title: TITLE, paper_type: 'grant', status: 'drafting' });
r = seed('--card=' + cardPath, '--commit', '--draft=imported-2');
g2 = await get('researchFoci/pilot-tides');
check('then --draft on the existing card adds the draft link and the bibliography source', r.code === 0 && g2.source_draft_id === 'imported-2' &&
  g2.grant_meta.promoted_draft_id === 'imported-2' && JSON.stringify(g2.links.draft_refs.map((x) => x.id)) === '["imported-2"]' &&
  g2.ref_source && g2.ref_source.draft_id === 'imported-2' && (await get('projects/imported-2')).status === 'submitted', g2);
await db.doc('projects/imported-3').set({ id: 'imported-3', title: TITLE, paper_type: 'grant', status: 'drafting' });
r = seed('--card=' + cardPath);
check('two drafts with the title: exit 2, both named', r.code === 2 && /2 builder drafts are titled/.test(r.out) && /imported-2/.test(r.out) && /imported-3/.test(r.out), r.out);

/* 4 — a card that exists already */
await lab({ extra: [['pilot-tides', { level: 'grant', title: 'Pilot (by hand)', status: 'submitted', created_by: 'pi',
  links: { concept_ids: ['x'], feeds_grant_ids: ['career'] }, grant_meta: { agency: 'Seed' } }]] });
r = seed('--card=' + cardPath, '--commit');
const g3 = await get('researchFoci/pilot-tides');
check('an existing card keeps its own fields, gains the feeds link and the draft link', r.code === 0 && g3.title === 'Pilot (by hand)' &&
  JSON.stringify(g3.links.concept_ids) === '["x"]' && JSON.stringify(g3.links.feeds_grant_ids) === '["career","crc-r01"]' &&
  g3.source_draft_id === 'pilot-tides-draft' && g3.grant_meta.agency === 'Seed', g3);

/* 5 — a card made with the draft by + New grant: filled, not duplicated */
const MADE = { level: 'grant', title: TITLE, abbr: '', one_liner: '', status: 'in_preparation', status_source: 'manual', created_by: 'pi',
  color: '', template_fields: { template_version: 1, answers: { aims_sketch: 'My own sketch.', significance: '' } }, description_html: '',
  grant_meta: { agency: '', mechanism: 'Pilot (mine)', target_deadline: 'TBD', promoted_draft_id: 'made-grant' }, source_draft_id: 'made-grant',
  links: { concept_ids: [], draft_refs: [{ id: 'made-grant', title: TITLE, kind: 'grant' }] }, member_uids: ['pi'], member_roles: { pi: 'lead' } };
const withId = write('card-id.json', Object.assign({}, CARD, { draft_id: 'made-grant' }));
async function made(extra = []) {
  await lab({ draft: false, extra: [['made', MADE]].concat(extra) });
  await db.doc('projects/made-grant').set({ id: 'made-grant', title: TITLE, paper_type: 'grant', status: 'drafting' });
}
await made();
r = seed('--card=' + withId);
check('the dry run finds the draft by draft_id and the card it links to, and says what it fills', r.code === 0 &&
  /Draft\s+: made-grant/.test(r.out) && /Exists\s+: made .*the card its draft links to/.test(r.out) && /status in_preparation → submitted/.test(r.out) &&
  /answers: significance, innovation, agency_fit/.test(r.out) && /Create\s+: made-aim-1 {2}aim → made/.test(r.out) && !/Create\s+: pilot-tides /.test(r.out) &&
  (await count('researchFoci')) === 4, r.out);
r = seed('--card=' + withId, '--commit');
const m = await get('researchFoci/made');
check('--commit: no second card; its own answers, mechanism and lead kept', r.code === 0 && !(await get('researchFoci/pilot-tides')) &&
  m.title === TITLE && m.template_fields.answers.aims_sketch === 'My own sketch.' && m.grant_meta.mechanism === 'Pilot (mine)' &&
  JSON.stringify(m.member_uids) === '["pi"]', m);
check('its blanks filled: status, abbr, answers, description, grant_meta, links, colour', m.status === 'submitted' && m.abbr === 'Pilot' &&
  m.one_liner === CARD.one_liner && m.template_fields.answers.significance === CARD.answers.significance &&
  /<h3>Aims sketch<\/h3><p>My own sketch.<\/p><h3>Significance<\/h3>/.test(m.description_html) &&
  m.grant_meta.agency === 'Seed Fund' && m.grant_meta.target_deadline === '2026-12-01' && m.grant_meta.amount_total === 1234.5 &&
  m.grant_meta.promoted_draft_id === 'made-grant' && m.ref_source && m.ref_source.draft_id === 'made-grant' &&
  JSON.stringify(m.links.draft_refs.map((x) => x.id)) === '["made-grant"]' && JSON.stringify(m.links.feeds_grant_ids) === '["crc-r01"]' &&
  JSON.stringify(m.links.concept_ids) === '["k-crc"]' && m.links.theme_id === 'th1' && m.color === '#0a7', m);
const ma1 = await get('researchFoci/made-aim-1');
check('its aims follow it (made-aim-1, -2, under made); the draft is submitted', !!ma1 && JSON.stringify(ma1.links.grant_ids) === '["made"]' &&
  !!(await get('researchFoci/made-aim-2')) && !(await get('researchFoci/pilot-tides-aim-1')) && (await get('projects/made-grant')).status === 'submitted', ma1);
const mAfter = JSON.stringify(await get('researchFoci/made'));
r = seed('--card=' + withId, '--commit');
check('a second --commit fills nothing', r.code === 0 && /keep\s+made \(nothing blank to fill\)/.test(r.out) && /skip\s+made-aim-1/.test(r.out) &&
  JSON.stringify(await get('researchFoci/made')) === mAfter && (await count('researchFoci')) === 6, r.out);

await made([['made-aim-x', { level: 'aim', title: 'My aim', created_by: 'pi', links: { grant_ids: ['made'] } }]]);
await db.doc('researchFoci/made').update({ status: 'awarded', description_html: '<p>Written by hand.</p>' });
r = seed('--card=' + withId, '--commit');
const m2 = await get('researchFoci/made');
check('a status past in_preparation, a hand-written description and its own aims are kept', r.code === 0 && m2.status === 'awarded' &&
  m2.description_html === '<p>Written by hand.</p>' && m2.template_fields.answers.innovation === CARD.answers.innovation &&
  m2.grant_meta.target_deadline === '2026-12-01' && /1 aim of its own/.test(r.out) && !(await get('researchFoci/made-aim-1')), r.out);

await made([['made-too', Object.assign({}, MADE, { title: 'Another' })]]);
r = seed('--card=' + withId, '--commit');
check('two cards link to the draft: exit 2, both listed, nothing written', r.code === 2 && /2 grant cards could be this one/.test(r.out) &&
  /made-too/.test(r.out) && /--grant=/.test(r.out) && (await get('researchFoci/made')).status === 'in_preparation', r.out);
r = seed('--card=' + withId, '--commit', '--grant=made-too');
check('--grant settles it', r.code === 0 && (await get('researchFoci/made-too')).status === 'submitted' && (await get('researchFoci/made')).status === 'in_preparation', r.out);
r = seed('--card=' + write('card-gone.json', Object.assign({}, CARD, { draft_id: 'gone' })));
check('a draft_id naming no draft: exit 2', r.code === 2 && /No builder draft has the id "gone" \(the card file's draft_id\)/.test(r.out), r.out);
r = seed('--card=' + write('bad-id.json', Object.assign({}, CARD, { draft_id: 'a b' })));
check('a draft_id that is not an id: refused', r.code === 2 && /refused/.test(r.out) && /draft_id/.test(r.out), r.out);

/* 6 — the real card file, if it is here: pass or fail only (it holds a proposal's text) */
if (fs.existsSync(REAL)) {
  const real = JSON.parse(fs.readFileSync(REAL, 'utf8'));
  await lab({ draft: false });
  const realDraft = real.draft_id || 'real-draft';
  await db.doc('projects/' + realDraft).set({ id: realDraft, title: real.draft_title, paper_type: 'grant', status: 'drafting' });
  const dry = seed('--card=' + REAL);
  const com = seed('--card=' + REAL, '--commit');
  const rg = await get('researchFoci/' + real.id);
  const aimsMade = await Promise.all((real.aims || []).map((a) => get('researchFoci/' + a.id)));
  check('the UACC IPA card file: accepted, made as a submitted feeder of the CRC R01, its aims and draft linked',
    dry.code === 0 && com.code === 0 && !!rg && rg.status === 'submitted' && JSON.stringify(rg.links.feeds_grant_ids) === '["crc-r01"]' &&
    rg.source_draft_id === realDraft && aimsMade.length === 2 && aimsMade.every(Boolean) && (await get('projects/' + realDraft)).status === 'submitted' &&
    !/\[\d|\*\*/.test(JSON.stringify(rg.template_fields)), { dry: dry.code, commit: com.code });
} else {
  console.log('  note  the UACC IPA card file is not beside the repo; skipped');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n' + ok + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
