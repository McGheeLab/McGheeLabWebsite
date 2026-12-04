/* paper-core-session.test.mjs — V4.126: a paper's session (rm/js/paper-core-session.js) under Node, on real Yjs.
 *
 *   node scripts/tests/paper-core-session.test.mjs
 *
 * The lookups and changes moved out of paper-editor.js unchanged; this runs them without a page: adding, moving,
 * placing and deleting blocks and sections keeps every block's content (a table's cells, a figure's panels, a
 * paragraph's outline), the refusals and questions go to the host, two sessions never share anything, and the
 * lookups number figures, tables and equations and find what is cited where.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Y = require('../../functions/node_modules/yjs');
const ROOT = new URL('../../', import.meta.url).pathname;

const win = {};
for (const f of ['rm/js/paper-schemas.js', 'rm/js/paper-version-core.js', 'rm/js/paper-export-bundle.js', 'rm/js/paper-tree-build.js', 'rm/js/paper-core-session.js']) {
  new Function('window', fs.readFileSync(ROOT + f, 'utf8') + '\n//# sourceURL=' + f).call(win, win);
}
/* the session file must not reach for anything the host does not hand it: run it where `window` is all there is */
const Bundle = win.PaperExportBundle, Core = win.PaperVersionCore;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok    ' + name); return; }
  fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '\n          ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : ''));
}
const canon = (v) => Core.canonical(v);

function open(opts) {
  const log = { notices: [], emits: [], asked: [] };
  let answer = true;
  const s = win.PaperCoreSession.create({ paperId: (opts && opts.paperId) || 'p1', host: {
    notice: (m) => log.notices.push(m),
    confirm: (m) => { log.asked.push(m); return answer; },
    userName: () => 'Ada Author',
  } });
  s.on('*', (n) => log.emits.push(n));   // V4.127: the session's own events
  const doc = new Y.Doc();
  const p = doc.getMap('paper');
  doc.transact(() => {
    p.set('meta', new Y.Map()); p.get('meta').set('title', new Y.Text('A paper'));
    p.set('sections', new Y.Array());
    ['equation_library', 'value_library', 'figure_unplaced', 'table_unplaced'].forEach((k) => p.set(k, new Y.Array()));
  });
  Object.assign(s.state, { Y, conn: { Y, yDoc: doc }, paperMap: p, titleY: p.get('meta').get('title'), sectionsArr: p.get('sections'), editable: true });
  return { s, doc, log, answer: (v) => { answer = v; } };
}
const ser = (doc) => JSON.parse(JSON.stringify(Bundle.serialize({ Y, yDoc: doc })));
const blocks = (s, secId) => s.findSection(secId).map.get('children').toArray();
const ids = (s, secId) => blocks(s, secId).map((b) => b.get('id'));
const blockById = (doc, id) => { for (const sec of ser(doc).sections) for (const b of sec.children) if (b.id === id) return b; return null; };

console.log('── the host is required ──');
let threw = false;
try { win.PaperCoreSession.create({ paperId: 'x', host: { notice() {} } }); } catch (e) { threw = /host\.confirm/.test(e.message); }
ok('a host without confirm or userName is refused at create', threw);

console.log('\n── sections ──');
const A = open();
const sIntro = A.s.addSection('introduction', 'Introduction');
const sMeth = A.s.addSection('methods', 'Methods');
const sRes = A.s.addSection('results', 'Results', { atIndex: 1 });
ok('addSection puts a section where it is asked', A.s.getSectionsSummary().map((x) => x.id).join() === [sIntro, sRes, sMeth].join(), A.s.getSectionsSummary());
ok('a new section starts with one paragraph', ids(A.s, sIntro).length === 1);
ok('the new section is the active one', A.s.state.activeSectionId === sRes);
ok('readSectionLabel reads the label', A.s.readSectionLabel(A.s.findSection(sMeth).map) === 'Methods');

console.log('\n── blocks keep their content when moved ──');
A.s.addTable(sMeth);
A.s.insertBlockAt(sMeth, 99, 'figure');   // V4.136: the inserter's figure (addFigure, which only this test called, is gone)
const eqId = A.s.addEquation(sMeth, { body: 'E = mc^2', numbered: true, label: 'eq:e' });
const [pId, tId, fId] = ids(A.s, sMeth);
const tMap = blocks(A.s, sMeth)[1], fMap = blocks(A.s, sMeth)[2];
A.doc.transact(() => {
  tMap.get('attrs').get('cells').get('0-0').insert(0, 'Stiffness');
  tMap.get('attrs').get('caption').insert(0, 'Gel stiffness');
  tMap.get('attrs').set('label', 'tab:stiff');
  fMap.get('attrs').set('label', 'fig:gels');
  const sub = new Y.Map(); fMap.get('attrs').get('subfigures').push([sub]); sub.set('label', 'a'); sub.set('caption', 'day 1');
  blocks(A.s, sMeth)[0].get('body').insert(0, 'Gels reached [@smith2020] stiffness [!val:Tg] (see [!fig:fig:gels]) [@item:24WP].');
});
const before = { t: blockById(A.doc, tId), f: blockById(A.doc, fId), p: blockById(A.doc, pId) };
ok('addTable seeds a 2 × 2 table with booktabs', before.t.kind === 'table' && before.t.attrs.rows === 2 && before.t.attrs.booktabs === true);
ok('addEquation returns its id and keeps its options', eqId === ids(A.s, sMeth)[3] && blockById(A.doc, eqId).attrs.numbered === true);
A.s.moveBlockWithinSection(sMeth, tId, 0);
ok('moveBlockWithinSection moves the table first', ids(A.s, sMeth)[0] === tId, ids(A.s, sMeth));
ok('… and its cells and caption come with it', canon(blockById(A.doc, tId)) === canon(before.t), [blockById(A.doc, tId), before.t]);
A.s.moveBlockDown(sMeth, tId); A.s.moveBlockUp(sMeth, fId);
A.s.moveBlockBefore(sMeth, eqId, pId);
ok('moveBlockUp, moveBlockDown, moveBlockBefore', ids(A.s, sMeth).join() === [eqId, pId, fId, tId].join(), ids(A.s, sMeth));
ok('… the figure keeps its panel', canon(blockById(A.doc, fId)) === canon(before.f));
A.s.moveBlockToPosition(sMeth, fId, sRes, 0);
ok('moveBlockToPosition carries a figure to another section', ids(A.s, sRes)[0] === fId && ids(A.s, sMeth).indexOf(fId) < 0);
ok('… whole', canon(blockById(A.doc, fId)) === canon(before.f));

console.log('\n── unplaced figures and tables ──');
A.s.unplaceBlock(sRes, fId);
ok('unplaceBlock takes the figure out of the text', ids(A.s, sRes).indexOf(fId) < 0 && A.s.getUnplacedFigures().some((x) => x.blockId === fId), A.s.getUnplacedFigures());
A.s.placeUnplacedAt('figure', fId, sIntro, 1);
ok('placeUnplacedAt puts it back, whole', ids(A.s, sIntro)[1] === fId && canon(blockById(A.doc, fId)) === canon(before.f), blockById(A.doc, fId));
const uf = A.s.createUnplacedFigure(), ut = A.s.createUnplacedTable();
ok('createUnplacedFigure and createUnplacedTable', A.s.getUnplacedFigures().length === 1 && A.s.getUnplacedTables().length === 1, [uf, ut]);
A.s.deleteUnplaced('table', A.s.getUnplacedTables()[0].blockId);
ok('deleteUnplaced', A.s.getUnplacedTables().length === 0);

console.log('\n── a whole section moves with everything in it ──');
const paper1 = ser(A.doc);
A.s.moveSection(sMeth, -2);
const paper2 = ser(A.doc);
ok('moveSection puts Methods first', paper2.sections[0].id === sMeth, paper2.sections.map((x) => x.id));
const byId = (p) => Object.fromEntries(p.sections.map((x) => [x.id, x]));
ok('… and every section is as it was', canon(byId(paper1)) === canon(byId(paper2)));
const tree = A.s.sectionMapToTree(A.s.findSection(sMeth).map);
ok('sectionMapToTree reads a section back as a tree', tree.id === sMeth && tree.children.length === 3, tree);

console.log('\n── deleting asks the host; the answer is kept ──');
A.answer(false);
A.s.deleteSection(sRes);
ok('no: the section stays', !!A.s.findSection(sRes) && A.log.asked.length === 1);
A.answer(true);
A.s.deleteSection(sRes);
ok('yes: it goes', !A.s.findSection(sRes));
A.s.deleteSection(sIntro, { skipConfirm: true });
ok('skipConfirm does not ask', !A.s.findSection(sIntro) && A.log.asked.length === 2);

console.log('\n── a co-author in a paragraph ──');
A.s.state.presenceList = [{ isSelf: false, name: 'Maria', focusBlockId: pId }];
A.s.deleteBlock(sMeth, pId);
ok('deleteBlock refuses and says who', ids(A.s, sMeth).indexOf(pId) >= 0 && /Maria is writing/.test(A.log.notices[0] || ''), A.log.notices);
A.s.state.presenceList = [];
A.s.deleteBlock(sMeth, pId);
ok('… and deletes once they have left', ids(A.s, sMeth).indexOf(pId) < 0);

console.log('\n── section status ──');
A.s._setSectionStatus(sMeth, 'complete');
const m = A.s.findSection(sMeth).map;
ok('complete: who and when, from the host', m.get('status') === 'complete' && m.get('completed_by') === 'Ada Author' && !!m.get('completed_at'));
ok('… and the page is told', A.log.emits.indexOf('paper-panel-changed') >= 0);
A.s._setSectionStatus(sMeth, 'needs-review');
ok('needs-review clears completion and records who', !m.get('completed_at') && m.get('revision_by') === 'Ada Author');
A.s.state.editable = false;
A.s._setSectionStatus(sMeth, 'draft');
ok('not editable: nothing changes', m.get('status') === 'needs-review');
A.s.state.editable = true;

console.log('\n── values ──');
A.log.emits.length = 0;
const vid = A.s.addValueEntry({ key: 'Tg', value: '37.5', unit: '°C' }).id;
ok('addValueEntry, getValueByKey', A.s.getValueByKey('Tg') && A.s.getValueByKey('Tg').value === '37.5', A.s.getValueEntries());
A.s.updateValueEntry(vid, { value: '38.1' });
ok('updateValueEntry', A.s.getValueByKey('Tg').value === '38.1');
ok('the page is told each time', A.log.emits.filter((e) => e === 'paper-values-changed').length >= 2, A.log.emits);
A.s.deleteValueEntry(vid);
ok('deleteValueEntry', !A.s.getValueByKey('Tg'));

console.log('\n── lookups ──');
const B = open();
const s1 = B.s.addSection('results', 'Results');
B.s.insertBlockAt(s1, 99, 'figure'); B.s.insertBlockAt(s1, 99, 'figure'); B.s.addTable(s1); B.s.addEquation(s1, { body: 'a=b', numbered: true, label: 'eq:one' });
const kids = blocks(B.s, s1);
B.doc.transact(() => {
  kids[1].get('attrs').set('label', 'fig:first'); kids[2].get('attrs').set('label', 'fig:second'); kids[3].get('attrs').set('label', 'tab:t');
  kids[0].get('body').insert(0, 'As [@a; @b] showed, and [@*c] said [@item:24WP] [@a].');
});
ok('getNumberedFigures numbers figures in order', B.s.getNumberedFigures().map((f) => f.label + ':' + f.num).join() === 'fig:first:1,fig:second:2', B.s.getNumberedFigures());
ok('getNumberedFigureByLabel', B.s.getNumberedFigureByLabel('fig:second').num === 2);
ok('getNumberedTables, getNumberedTableByLabel', B.s.getNumberedTables().length === 1 && B.s.getNumberedTableByLabel('tab:t').num === 1);
ok('getNumberedEquations, getNumberedEquationByLabel', B.s.getNumberedEquationByLabel('eq:one') && B.s.getNumberedEquationByLabel('eq:one').num === 1, B.s.getNumberedEquations());
const cited = B.s.getCitedKeysInPaper();
ok('getCitedKeysInPaper: the citations, not the lab item', ['a', 'b', 'c'].every((k) => cited.indexOf(k) >= 0) && cited.join().indexOf('item:') < 0, cited);
ok('isItemToken, itemKeyFromToken', B.s.isItemToken('item:24WP') && B.s.itemKeyFromToken('*item:24WP') === '24WP');

console.log('\n── the session\'s own events (V4.127) ──');
{
  const E = open();
  const got = [], all = [];
  const off = E.s.on('paper-focus-changed', (ev) => got.push(ev));
  E.s.on('*', (n, d) => all.push([n, d]));
  E.s.emit('paper-focus-changed', { blockId: 'b1' });
  ok('a listener gets { type, detail }, the shape of the window event it replaces', got.length === 1 && got[0].type === 'paper-focus-changed' && got[0].detail.blockId === 'b1', got);
  ok("on('*') hears every event with its name", all.some((x) => x[0] === 'paper-focus-changed' && x[1].blockId === 'b1'), all);
  const n = E.s.listenerCount();
  off();
  E.s.emit('paper-focus-changed', { blockId: 'b2' });
  ok('off() lets go, and the count falls by one', got.length === 1 && E.s.listenerCount() === n - 1);
  let after = 0;
  E.s.on('paper-values-changed', () => { throw new Error('a listener that fails'); });
  E.s.on('paper-values-changed', () => { after++; });
  const err = console.error; console.error = () => {};
  E.s.emit('paper-values-changed');
  console.error = err;
  ok('a failing listener does not stop the next one', after === 1);
  const F = open();
  let leaked = 0;
  F.s.on('paper-panel-changed', () => { leaked++; });
  E.s._setSectionStatus(E.s.addSection('results', 'Results'), 'complete');
  ok('another paper\'s session hears nothing of this one\'s events', leaked === 0);
}

console.log('\n── V4.129: who is in a block, and its lock ──');
{
  const G = open();
  const sent = [];
  G.s.state.conn = { setFocusBlock: (id) => sent.push(id) };
  G.s.state.presenceList = [
    { uid: 'u-zed', name: 'Zed', focusBlockId: 'b1', isSelf: false },
    { uid: 'u-amy', name: 'Amy', focusBlockId: 'b1', isSelf: true },
    { uid: 'u-bob', name: 'Bob', focusBlockId: 'b2', isSelf: false },
  ];
  ok('presenceFor: the others in a block, not this page', JSON.stringify(G.s.presenceFor('b1').map((p) => p.uid)) === '["u-zed"]');
  ok('lockHolder: the lowest uid in the block holds it, whoever came first', G.s.lockHolder('b1').uid === 'u-amy' && G.s.lockHolder('b1').isSelf === true);
  ok('… someone else\'s lock says so', G.s.lockHolder('b2').uid === 'u-bob' && !G.s.lockHolder('b2').isSelf);
  ok('… no one in a block, no lock', G.s.lockHolder('b3') === null && G.s.lockHolder(null) === null);
  ok('selfFocusBlockId: where this page is', G.s.selfFocusBlockId() === 'b1');
  G.s.focusBlock('b4'); G.s.releaseLock();
  ok('focusBlock and releaseLock go to the connection', JSON.stringify(sent) === '["b4",null]');
  G.s.state.conn = null;
  G.s.focusBlock('b5');
  ok('… and are quiet without one', sent.length === 2);
}

console.log('\n── two papers open at once ──');
ok('each session has its own state', A.s.state !== B.s.state && A.s.state.paperId === 'p1');
ok('… and its own paper', A.s.getNumberedFigures().length !== B.s.getNumberedFigures().length || A.s.getSectionsSummary().length !== B.s.getSectionsSummary().length);
B.s.addSection('discussion', 'Discussion');
ok('a change in one is not in the other', !A.s.getSectionsSummary().some((x) => x.label === 'Discussion'));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
