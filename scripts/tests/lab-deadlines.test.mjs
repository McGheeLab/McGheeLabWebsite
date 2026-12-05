/* lab-deadlines.test.mjs — V4.148: LAB_DEADLINES.fromCards (rm/js/lab-deadlines.js), the lab's dates for the Calendar
 * and My Week; plus V4.148's Facilities "group equipment by specialty" (grant-facilities.js autoEquipmentSection)
 * and the CV pull's mapping (cv-lab-pull.js). Pure functions; no browser, no Firebase.
 * Run: node scripts/tests/lab-deadlines.test.mjs */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const LD = require(ROOT + 'rm/js/lab-deadlines.js');
const CV = require(ROOT + 'rm/js/cv-lab-pull.js')._pure;

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '   → ' + JSON.stringify(detail) : '')); } };

const grant = (id, d) => Object.assign({ id, level: 'grant', title: id, status: 'in_preparation', created_by: 'admin', member_uids: [] }, d);
const CARDS = [
  grant('due', { grant_meta: { target_deadline: '2027-02-05' }, member_uids: ['stuA'] }),
  grant('tbd', { grant_meta: { target_deadline: 'TBD' }, member_uids: ['stuA'] }),
  grant('sub', { status: 'submitted', grant_meta: { target_deadline: '2027-01-10' } }),
  grant('aw', { status: 'awarded', grant_meta: { target_deadline: '2025-01-01', period_end: '2027-03-31' }, member_effort: { stuB: { pm: [3] } } }),
  grant('done', { status: 'completed', grant_meta: { period_end: '2027-01-15' }, member_uids: ['stuA'] }),
  grant('prop', { grant_meta: { target_deadline: '2027-01-20' }, approval: { status: 'proposed', proposed_by: 'stuA' }, created_by: 'stuA' }),
  grant('mine', { grant_meta: { target_deadline: '2027-01-25' }, created_by: 'stuC' }),
  { id: 'k1', level: 'concept', title: 'Mechanics', funding_matches: [{ name: 'NSF CAREER', mechanism: 'CAREER', next_deadline: '2027-07-22' }, { name: 'No date' }] },
  { id: 'sp', level: 'specialty', title: 'Bioprinting' },
];
const SEMS = [{ id: 'sem-2027-spring', label: 'Spring 2027', start: '2027-01-11', end: '2027-05-07' },
  { id: 'made-up', label: 'Fall 2026', start: '2026-08-20', end: '2026-12-10', computed: true }];

const all = LD.fromCards(CARDS, SEMS, { uid: 'admin', isAdmin: true });
const sig = (l) => l.map((x) => x.kind + ':' + (x.card_id || x.title) + '@' + x.date);
ok('the admin: every approved grant, the award end, the concept\'s funding deadline, the configured semester; sorted by date',
  JSON.stringify(sig(all)) === JSON.stringify(['grant-due:sub@2027-01-10', 'semester-start:Spring 2027@2027-01-11', 'grant-due:mine@2027-01-25',
    'grant-due:due@2027-02-05', 'award-end:aw@2027-03-31', 'semester-end:Spring 2027@2027-05-07', 'funding-due:k1@2027-07-22']), sig(all));
ok('TBD, a proposal, a completed grant and a made-up semester give no date', !all.some((x) => ['tbd', 'prop', 'done'].includes(x.card_id) || x.title === 'Fall 2026'));
ok('a grant date links to its card; a funding date to Grant writing › Funding for the concept',
  all.find((x) => x.card_id === 'due').url === '/rm/pages/research.html?id=due' &&
  all.find((x) => x.kind === 'funding-due').url === '/rm/pages/research.html?tab=grants&sub=funding&concept=k1');
ok('labels', all.find((x) => x.card_id === 'aw').label === 'Award ends' && all.find((x) => x.card_id === 'due').label === 'Grant due' &&
  all.find((x) => x.kind === 'funding-due').label === 'Call closes');   // V4.149: the funder's close date, not the lab's
ok('a submitted grant keeps its status', all.find((x) => x.card_id === 'sub').status === 'submitted');

const a = LD.fromCards(CARDS, SEMS, { uid: 'stuA', isAdmin: false });
ok('a student sees the grants they are on, and the semester; not the funding plan',
  JSON.stringify(sig(a)) === JSON.stringify(['semester-start:Spring 2027@2027-01-11', 'grant-due:due@2027-02-05', 'semester-end:Spring 2027@2027-05-07']), sig(a));
ok('on a grant through member_effort', sig(LD.fromCards(CARDS, [], { uid: 'stuB' })).join() === 'award-end:aw@2027-03-31');
ok('on a grant as its creator', sig(LD.fromCards(CARDS, [], { uid: 'stuC' })).join() === 'grant-due:mine@2027-01-25');
ok('nobody signed in sees only the semesters', LD.fromCards(CARDS, SEMS, {}).every((x) => x.kind.startsWith('semester')));
const r = LD.fromCards(CARDS, SEMS, { uid: 'admin', isAdmin: true }, { from: '2027-01-11', to: '2027-02-05' });
ok('the range is inclusive at both ends', JSON.stringify(sig(r)) === JSON.stringify(['semester-start:Spring 2027@2027-01-11', 'grant-due:mine@2027-01-25', 'grant-due:due@2027-02-05']), sig(r));
ok('a picker row (approval_status, effort_uids) reads the same as a card',
  sig(LD.fromCards([{ key: 'x', id: 'x', level: 'grant', title: 'x', status: 'in_preparation', approval_status: 'proposed', grant_meta: { target_deadline: '2027-01-02' } },
    { key: 'y', id: 'y', level: 'grant', title: 'y', status: 'awarded', effort_uids: ['stuD'], grant_meta: { period_end: '2027-01-03' } }], [], { uid: 'stuD' })).join() === 'award-end:y@2027-01-03');
const sl = LD._slim('g', { level: 'grant', title: 'T', status: 'awarded', grant_meta: { period_end: '2027-01-01', amount_total: 5, account_numbers: ['1'], major_goals: 'secret' },
  member_effort: { u: { pm: [1], overlap: 'x' } }, description_html: '<p>long</p>' });
ok('the session cache keeps only the dates and who is on it — no amounts, accounts, goals or text',
  JSON.stringify(sl) === JSON.stringify({ id: 'g', level: 'grant', title: 'T', status: 'awarded', created_by: '', member_uids: [], effort_uids: ['u'], approval_status: '', grant_meta: { target_deadline: '', period_end: '2027-01-01' } }), sl);

/* ── Facilities: group equipment by specialty ── */
const ctx = { window: {}, document: { addEventListener() {} }, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(ROOT + 'rm/js/grant-facilities.js', 'utf8'), ctx);
const GF = ctx.window.GRANT_FACILITIES;
const EQ = [{ id: 'e1', name: 'Confocal', location: 'Rm 1' }, { id: 'e2', name: 'Bioprinter', location: 'Rm 2' }, { id: 'e3', name: 'Plate reader' }];
const INV = [{ id: 'i1', name: 'Rheometer', category: 'equipment', subcategory: 'mechanical' }, { id: 'i2', name: 'Pipettes', category: 'consumable', unit_price: 9 },
  { id: 'i3', name: 'Incubator', category: 'other', unit_price: 8000 }];
const SPEC = [{ id: 's1', title: 'Imaging', links: { equipment_ids: ['e1'], inventory_ids: [] } },
  { id: 's2', title: 'Bioprinting', links: { equipment_ids: ['e2', 'e1'], inventory_ids: ['i1', 'gone'] } }];
const before = GF.autoEquipment(INV, EQ);
ok('without the option, the section is the old one (shared instruments, then by subcategory)',
  /<h3>Shared instruments<\/h3>/.test(before) && /<h3>Mechanical<\/h3>/.test(before) && !/Imaging/.test(before));
ok('the type grouping is the same whether opts is absent or category', GF.autoEquipment(INV, EQ, { groupBy: 'category', specialties: SPEC }) === before);
const by = GF.autoEquipment(INV, EQ, { groupBy: 'specialty', specialties: SPEC });
const heads = [...by.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
ok('by specialty: each specialty in map order, then Other equipment laid out as before',
  JSON.stringify(heads) === JSON.stringify(['Imaging', 'Bioprinting', 'Other equipment', 'Shared instruments', 'Other']), heads);
ok('an instrument two specialties use is listed once, under the first, naming the other',
  (by.match(/Confocal/g) || []).length === 1 && /Confocal<\/strong> — Location: Rm 1 <em>\(also used for Bioprinting\)<\/em>/.test(by), by);
ok('linked inventory sits under its specialty; unlinked items and minor ones stay out of it',
  /<h3>Bioprinting<\/h3><ul>.*Bioprinter.*Rheometer.*<\/ul><h3>Other equipment/.test(by) && !/Pipettes/.test(by) && /Incubator/.test(by));
ok('a specialty that links nothing that exists gets no heading', !GF.autoEquipment(INV, EQ, { groupBy: 'specialty', specialties: [{ id: 'x', title: 'Empty', links: { equipment_ids: ['nope'] } }] }).includes('Empty'));
ok('the specialties loader is exported', typeof GF.loadSpecialties === 'function');

/* ── the CV pull's mapping ── */
const g = { id: 'g1', level: 'grant', title: 'R01 tissue mechanics', status: 'awarded', created_by: 'admin', member_uids: ['stuA'],
  member_roles: { stuA: 'co-i' }, one_liner: 'Mapping it', grant_meta: { agency: 'NIH', mechanism: 'R01', award_number: 'R01GM1', amount_total: 1500000, period_start: '2026-04-01', period_end: '2031-03-31' } };
ok('wanted: awarded or completed, approved, and you are on it',
  CV.wantedGrant(g, 'stuA') && CV.wantedGrant(g, 'admin') && !CV.wantedGrant(g, 'stuB') &&
  !CV.wantedGrant(Object.assign({}, g, { status: 'submitted' }), 'admin') && !CV.wantedGrant(Object.assign({}, g, { approval: { status: 'proposed' } }), 'admin') &&
  CV.wantedGrant(Object.assign({}, g, { status: 'completed', member_uids: [], member_effort: { stuB: {} } }), 'stuB'));
ok('role: a CV role from member_roles, else PI for the creator, else Collaborator',
  CV.roleFor(g, 'stuA') === 'Co-I' && CV.roleFor(g, 'admin') === 'PI' && CV.roleFor(Object.assign({}, g, { member_roles: { stuA: 'lead' } }), 'stuA') === 'Collaborator');
const ge = CV.grantEntry(g, 'admin', () => 'id1');
ok('the grant entry, in the CV\'s fields', JSON.stringify(ge) === JSON.stringify({ title: 'R01 tissue mechanics', agency: 'NIH R01', role: 'PI', status: 'Active',
  grant_id: 'R01GM1', description: 'Mapping it', amount: 1500000, start_date: '2026-04-01', end_date: '2031-03-31', _id: 'id1' }), ge);
ok('a completed grant is Completed; no amount or bad dates are left out',
  (() => { const e = CV.grantEntry(Object.assign({}, g, { status: 'completed', grant_meta: { agency: 'ONR', period_start: 'soon' } }), 'admin'); return e.status === 'Completed' && !('amount' in e) && !('start_date' in e) && e.agency === 'ONR'; })());
ok('already on the CV: the same award number, or the same title',
  CV.grantOnCv(ge, { grants: [{ title: 'Something else', grant_id: 'r01-gm-1' }] }) && CV.grantOnCv(ge, { grants: [{ title: 'R01: Tissue mechanics' }] }) &&
  !CV.grantOnCv(ge, { grants: [{ title: 'Other', grant_id: 'X' }] }) && !CV.grantOnCv(ge, {}));
ok('names in the CV style', CV.cvName('Ana María Ruiz') === 'Ruiz AM' && CV.cvName('Pat') === 'Pat' && CV.cvName('') === '');
const pe = CV.paperEntry({ id: 'p1', title: 'Soft gels', authorUids: ['stuA', 'admin', 'ext'] }, { lead_author_uid: 'stuA', coauthor_uids: ['stuB', 'admin'], target_journal: 'Biomaterials' },
  { stuA: 'Ana Ruiz', stuB: 'Ben Lo', admin: 'Pat Q PI' });
ok('the paper entry: the lab authors in order, the target journal, Published, no year', JSON.stringify(pe) ===
  JSON.stringify({ title: 'Soft gels', authors: 'Ruiz A, Lo B, PI PQ', journal: 'Biomaterials', year: '', doi: '', status: 'Published' }), pe);
ok('what is left to fill in', CV.missing(pe, 'paper').join() === 'year' && CV.missing({ agency: '' }, 'grant').join() === 'agency' && CV.missing(ge, 'grant').length === 0);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
