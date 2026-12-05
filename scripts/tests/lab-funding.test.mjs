/* lab-funding.test.mjs — V4.149: the pure half of rm/js/lab-funding.js — the strict check of Grant Explorer's
 * funding_rm.json (validate), how the catalog is stored (toStore), a concept's matches as they sit on its card
 * (matchRows), and finding the card an export names (findConcept). No browser, no Firebase.
 * If Grant Explorer's own export sits beside this repo (../Writing/tools/Grant Explorer/data/exports/funding_rm.json,
 * or LF_EXPORT=path), it is checked too — pass or fail only; nothing from it is printed.
 * Run: node scripts/tests/lab-funding.test.mjs */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const LF = require(ROOT + 'rm/js/lab-funding.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '   → ' + JSON.stringify(detail) : '')); } };
const clone = (x) => JSON.parse(JSON.stringify(x));

const entry = (id, d) => Object.assign({ id, name: id + ' name', agency: 'NIH', mechanism: 'R01', award_type: 'Research', career_stage: 'pi',
  url: 'https://grants.nih.gov/x', last_updated: '2026-10-01', purpose: 'p', eligibility: 'e', budget: 'b', deadline_pattern: 'Feb 5 / Jun 5 / Oct 5',
  fit_notes: 'f', next_deadlines: [] }, d || {});
const row = (rank, d) => Object.assign({ rank, kind: 'catalog', catalog_id: 'nih/r01.md', program: '', mechanism: 'R01', composite: 0.8, why: 'w' }, d || {});
const GOOD = {
  kind: 'rm-funding', version: 1, generated_at: '2026-12-04T10:00:00-07:00',
  catalog: [entry('nih/r01.md', { next_deadlines: ['2026-01-05', '2027-02-05', '2027-06-05'] }),
    entry("foundation/l'oreal_women.md", { agency: 'Foundation', career_stage: 'postdoc', url: '' }),
    entry('nsf/grfp.md', { agency: 'NSF', career_stage: 'both', last_updated: '' })],
  matches: [{ concept_id: 'k1', slug: 'concept_k1', topic: 'Mechanics', matched_at: '2026-12-01',
    ranked: [row(1), row(2, { kind: 'profile', catalog_id: '', program: 'foundation/AACR', mechanism: '' }), row(3, { catalog_id: 'nsf/grfp.md', mechanism: 'GRFP' })] }],
};

/* ── validate ── */
console.log('validate');
const v = LF.validate(clone(GOOD));
ok('the contract\'s own example passes', v.ok, v.errors);
ok('the clean copy holds exactly the contract\'s keys', v.ok && JSON.stringify(Object.keys(v.data)) === JSON.stringify(LF.KEYS.top) &&
  JSON.stringify(Object.keys(v.data.catalog[0])) === JSON.stringify(LF.KEYS.entry) && JSON.stringify(Object.keys(v.data.matches[0].ranked[0])) === JSON.stringify(LF.KEYS.row));
ok('an id with \' or & (a real catalog file name) passes', v.ok && v.data.catalog[1].id === "foundation/l'oreal_women.md");

const bad = (name, mutate, want) => {
  const x = clone(GOOD); mutate(x);
  const r = LF.validate(x);
  ok(name, !r.ok && (!want || r.errors.some((e) => want.test(e))), r.errors);
};
bad('another file entirely is refused, with the command to run', (x) => { x.kind = 'rm-finance-summary'; }, /grantx export:rm/);
bad('version 2 is refused', (x) => { x.version = 2; }, /version 1/);
bad('a key it should not have (top)', (x) => { x.pivot = 1; }, /keys it should not: pivot/);
bad('a key it should not have (entry) — e.g. the Evidence section', (x) => { x.catalog[0].evidence = '…'; }, /catalog\[0\] has keys it should not: evidence/);
bad('a missing key', (x) => { delete x.catalog[2].budget; }, /catalog\[2\] is missing: budget/);
bad('a match row of kind opportunity (Pivot may lie behind it)', (x) => { x.matches[0].ranked[0].kind = 'opportunity'; }, /kind is not catalog or profile/);
bad('a catalog row naming an entry not in the catalog', (x) => { x.matches[0].ranked[0].catalog_id = 'nih/gone.md'; }, /not in the catalog/);
bad('purpose over 600', (x) => { x.catalog[0].purpose = 'x'.repeat(601); }, /purpose is longer than 600/);
bad('fit_notes over 400', (x) => { x.catalog[0].fit_notes = 'x'.repeat(401); }, /fit_notes is longer than 400/);
bad('why over 400', (x) => { x.matches[0].ranked[0].why = 'x'.repeat(401); }, /why is longer than 400/);
bad('four next deadlines', (x) => { x.catalog[0].next_deadlines = ['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01']; }, /up to 3 dates/);
bad('a deadline that is not a date', (x) => { x.catalog[0].next_deadlines = ['Feb 5']; }, /up to 3 dates/);
bad('a career stage outside the four', (x) => { x.catalog[0].career_stage = 'student'; }, /career_stage/);
bad('a javascript: url', (x) => { x.catalog[0].url = 'javascript:alert(1)'; }, /url is not a web address/);
bad('the same id twice', (x) => { x.catalog[2].id = 'nih/r01.md'; }, /appears twice/);
bad('a rank of 0', (x) => { x.matches[0].ranked[0].rank = 0; }, /rank/);
bad('composite not a number', (x) => { x.matches[0].ranked[0].composite = 'high'; }, /composite/);
bad('a control character in an id', (x) => { x.catalog[0].id = 'a\nb'; }, /id is not an id/);
bad('matched_at not a date', (x) => { x.matches[0].matched_at = 'yesterday'; }, /matched_at/);
const many = clone(GOOD); many.catalog[0].purpose = 'x'.repeat(700); many.catalog[1].purpose = 'x'.repeat(700);
for (let i = 0; i < 20; i++) many.catalog.push(entry('e' + i, { career_stage: 'nope' }));
const mr = LF.validate(many);
ok('many problems: the first twelve and a count', !mr.ok && mr.errors.length === 13 && /and \d+ more/.test(mr.errors[12]), mr.errors.length);
ok('not an object at all', !LF.validate(null).ok && !LF.validate([]).ok && !LF.validate('x').ok);

/* ── toStore ── */
console.log('toStore');
const one = LF.toStore(v.data, { imported_at: '2026-12-04T17:00:00Z', imported_by: 'admin' });
ok('a small catalog is one document, sorted by id, with its metadata', one.head.parts === 1 && one.rest.length === 0 && one.head.count === 3 &&
  one.head.kind === 'rm-funding-catalog' && one.head.imported_by === 'admin' && one.head.entries.map((e) => e.id).join() === "foundation/l'oreal_women.md,nih/r01.md,nsf/grfp.md");
const big = clone(GOOD); big.matches = [];
for (let i = 0; i < 900; i++) big.catalog.push(entry('bulk/' + String(i).padStart(4, '0') + '.md', { purpose: 'é'.repeat(600), eligibility: 'x'.repeat(400), fit_notes: 'y'.repeat(400) }));
const bv = LF.validate(big);
const st = LF.toStore(bv.data, {});
const sizes = [st.head.entries].concat(st.rest.map((r) => r.entries)).map((es) => Buffer.byteLength(JSON.stringify(es)));
ok('a large catalog splits into parts, each under 600 KB of UTF-8 (é counts two bytes)', st.head.parts === 1 + st.rest.length && st.rest.length >= 2 &&
  sizes.every((n) => n < 620000) && st.rest[0].part === 2, sizes);
ok('…and every entry is in exactly one part', [st.head.entries].concat(st.rest.map((r) => r.entries)).flat().length === 903);

/* ── matchRows ── */
console.log('matchRows');
const byId = {}; v.data.catalog.forEach((e) => { byId[e.id] = e; });
const rows = LF.matchRows(v.data.matches[0], byId, '2026-12-04');
ok('a catalog row carries the entry\'s name, agency, url and the first close date on or after today',
  rows[0].name === 'nih/r01.md name' && rows[0].agency === 'NIH' && rows[0].url === 'https://grants.nih.gov/x' && rows[0].next_deadline === '2027-02-05' &&
  rows[0].fit_note === 'w' && rows[0].matched_at === '2026-12-01' && rows[0].catalog_id === 'nih/r01.md', rows[0]);
ok('a program row: the program\'s name and funder from its key, no url, no date',
  rows[1].kind === 'profile' && rows[1].name === 'AACR programs' && rows[1].agency === 'Foundation' && rows[1].url === '' && rows[1].next_deadline === '', rows[1]);
ok('the row\'s own mechanism wins; an entry with no dates gives none', rows[2].mechanism === 'GRFP' && rows[2].next_deadline === '');
ok('every row has the same keys (what the card stores)', rows.every((r) => JSON.stringify(Object.keys(r)) === JSON.stringify(Object.keys(rows[0]))) &&
  JSON.stringify(Object.keys(rows[0])) === JSON.stringify(['rank', 'kind', 'catalog_id', 'program', 'name', 'agency', 'mechanism', 'url', 'next_deadline', 'fit_note', 'composite', 'matched_at']));
ok('with no date given, the first close date is kept', LF.matchRows(v.data.matches[0], byId)[0].next_deadline === '2026-01-05');

/* ── findConcept ── */
console.log('findConcept');
const C = [{ id: 'Mech-Bio' }, { id: 'k1' }, { id: 'a-b' }, { id: 'A_B' }];
ok('exact id', LF.findConcept('k1', C).id === 'k1');
ok('grantx\'s lowercased, _-for-- id finds the card', LF.findConcept('mech_bio', C).id === 'Mech-Bio');
ok('two cards that read the same: neither', LF.findConcept('a_b', C) === null);
ok('…unless one is exact', LF.findConcept('a-b', C).id === 'a-b');
ok('no such card', LF.findConcept('zzz', C) === null);

/* ── the real export, if it is here ── */
const REAL = process.env.LF_EXPORT || path.join(ROOT, '../Writing/tools/Grant Explorer/data/exports/funding_rm.json');
if (fs.existsSync(REAL)) {
  let r;
  try { r = LF.validate(JSON.parse(fs.readFileSync(REAL, 'utf8'))); } catch (e) { r = { ok: false, errors: ['not JSON'] }; }
  ok('Grant Explorer\'s own export passes (contents not printed)', r.ok, r.ok ? undefined : r.errors.length + ' problems');
  if (r.ok) {
    const s2 = LF.toStore(r.data, {});
    ok('…and stores in ' + s2.head.parts + ' document(s)', s2.head.parts >= 1 && s2.head.count === r.data.catalog.length);
  }
} else console.log('  note  no Grant Explorer export beside this repo; the real-file check was skipped');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
