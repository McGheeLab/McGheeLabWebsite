/* paper-restore.test.mjs — V4.122 (putting part of a paper back as a version had it)
 *
 *   node scripts/tests/paper-restore.test.mjs            (SEEDS=40 by default; SEEDS=400 for a long run)
 *
 * rm/js/paper-restore.js changes a live Yjs document so that a paragraph, a
 * section, a library or the whole paper reads as an earlier version did. This
 * file checks, against the Yjs the site ships:
 *
 *   - what it builds is the exact inverse of what the serializer reads, field by field
 *   - for papers changed at random the way the editor changes them (text typed, paragraphs added, removed
 *     and moved within and between sections, tables, figures, outlines, sections, libraries, figures placed
 *     and unplaced): the whole paper, each section, each block and each library can be put back, the part
 *     reads exactly as before, and NOTHING ELSE in the paper is lost or duplicated
 *   - a restore merges with what a co-author types at the same moment, and changes only the words that differ
 *   - a restore that cannot run changes nothing at all
 *   - the procedure a person starts (the claim, the copy kept first, the refusals) runs in the right order
 *
 * Pure node: the browser files are run against a stub window. Nothing here touches Firestore.
 */

import fs from 'fs';
import crypto from 'crypto';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Y = require('../../functions/node_modules/yjs');

/* The browser files run here in THIS realm (new Function, as functions/shared/load.js runs them), not in a vm
 * context: a plain object made inside a vm context has another realm's Object as its constructor, and Yjs refuses
 * to store it. In a page there is one realm. */
const win = {};
win.PaperSchemas = {
  shortId: (p) => p + Math.random().toString(36).slice(2, 10),
  newValueEntry: (v) => Object.assign({
    id: '', key: '', kind: 'text', note: '', value: '', num: null, unit: '', sigfigs: null,
    inv_id: '', inv_kind: 'item', snapshot: { name: '', vendor: '', catalogue_number: '' },
    format: '', refreshed_at: null,
  }, v || {}),
};
/* RESTORE_JS=<file> runs these checks against another copy of the module (used to confirm that a broken one fails). */
for (const f of ['rm/js/paper-version-core.js', 'rm/js/paper-export-bundle.js', 'rm/js/paper-tree-build.js', process.env.RESTORE_JS || 'rm/js/paper-restore.js']) {
  new Function('window', fs.readFileSync(f, 'utf8') + '\n//# sourceURL=' + f).call(win, win);
}
const ctx = { window: win };
const Core = ctx.window.PaperVersionCore, Bundle = ctx.window.PaperExportBundle, Build = ctx.window.PaperTreeBuild, Restore = ctx.window.PaperRestore;

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++; failures.push(name);
  console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 1500) : ''));
}
function section(name) { console.log(name); }
const canon = (v) => Core.canonical(v);
const eq = (a, b) => canon(a) === canon(b);
const clone = (v) => JSON.parse(JSON.stringify(v));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const conn = (doc) => ({ Y, yDoc: doc });
const ser = (doc) => clone(Bundle.serialize(conn(doc)));
const LIBS = ['equation_library', 'value_library', 'figure_unplaced', 'table_unplaced'];
const UNPLACED = ['figure_unplaced', 'table_unplaced'];

function emptyDoc() {
  const doc = new Y.Doc();
  const p = doc.getMap('paper');
  doc.transact(() => {
    p.set('meta', new Y.Map());
    p.get('meta').set('title', new Y.Text(''));
    p.set('sections', new Y.Array());
    LIBS.forEach((k) => p.set(k, new Y.Array()));
  });
  return doc;
}
function copyDoc(doc) { const d = new Y.Doc(); Y.applyUpdate(d, Y.encodeStateAsUpdate(doc)); return d; }
function stateOf(doc) { return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'); }
/* A paper built by the IMPORT's builder (not the code under test). */
function docFromBundle(content) {
  const doc = new Y.Doc();
  doc.transact(() => Build.buildInto(doc.getMap('paper'), {
    tree: { meta: { title: content.title }, sections: content.sections },
    equation_library: content.equation_library, value_library: content.value_library,
    figure_unplaced: content.figure_unplaced, table_unplaced: content.table_unplaced,
  }, Y, {}));
  return doc;
}
/* The target a panel hands over for one section or block: that container in full, every other section "light". */
function lightExcept(content, keepSecIds) {
  const idx = Core.index(content, sha);
  const out = { title: content.title, sections: content.sections.map((s, i) => keepSecIds.indexOf(s.id) >= 0 ? s : Core.light(idx.sections[i])) };
  UNPLACED.forEach((k) => { out[k] = content[k]; });
  return out;
}
function allBlocks(content) {
  const out = [];
  (content.sections || []).forEach((s) => (s.children || []).forEach((b, i) => out.push({ id: b.id, b, where: 'sec:' + s.id, at: i })));
  UNPLACED.forEach((k) => (content[k] || []).forEach((b, i) => out.push({ id: b.id, b, where: 'lib:' + k, at: i })));
  return out;
}
function byId(list) { const m = new Map(); list.forEach((x) => { if (!m.has(x.id)) m.set(x.id, x); }); return m; }
function idsUnique(content) { const l = allBlocks(content).map((x) => x.id); return new Set(l).size === l.length; }

/* ── a seeded source of papers, and of the changes an editor makes ── */

function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.int = (n) => Math.floor(f() * n);
  f.pick = (arr) => arr[f.int(arr.length)];
  f.chance = (p) => f() < p;
  return f;
}
const WORDS = ('gels reached stiffness after exposure cells spread within hours the of and to in we measured modulus granule coating layer ' +
  'collagen matrix imaging confocal figure shows mean error bars n three independent runs temperature pressure flow rate bead').split(' ');
const TOKENS = ['[@smith2020]', '[@doe2019; @lee2021]', '[!fig:one]', '[!tab:two]', '[!val:Tg]', '$E = mc^2$', '[^a note]', '30 ± 2 kPa', '(Fig. 2a)', 'café', '😀'];
let idSeq = 0;
const nid = (p) => p + (++idSeq).toString(36);
function words(r, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(r.chance(0.12) ? r.pick(TOKENS) : r.pick(WORDS));
  return out.join(' ') + (r.chance(0.5) ? '.' : '');
}
function genOutline(r) {
  const n = r.int(4), out = [];
  for (let i = 0; i < n; i++) out.push({ id: nid('sk-'), depth: r.int(3), text: words(r, 2 + r.int(5)), claim_id: r.chance(0.3) ? nid('cl-') : null });
  return out;
}
function genBlock(r, kind) {
  kind = kind || r.pick(['paragraph', 'paragraph', 'paragraph', 'paragraph', 'subheading', 'list', 'table', 'figure', 'equation']);
  const b = { id: nid('p-'), kind, status: r.pick(['draft', 'draft', 'complete', 'needs-review']), skeleton: r.chance(0.2) ? words(r, 4) : '', skeleton_items: [], body: '', attrs: {} };
  if (kind === 'paragraph') { b.body = words(r, 5 + r.int(60)); b.skeleton_items = genOutline(r); }
  else if (kind === 'subheading') { b.body = words(r, 3); b.attrs = { level: r.pick([2, 3]) }; }
  else if (kind === 'list') { b.body = [words(r, 4), words(r, 5), words(r, 3)].join('\n'); b.attrs = { list_type: r.pick(['bullet', 'number']) }; }
  else if (kind === 'equation') { b.body = 'x_{' + r.int(9) + '} = ' + r.int(99); b.attrs = { display: true, numbered: r.chance(0.5), label: 'eq:' + nid(''), span: 'column' }; }
  else if (kind === 'table') {
    const rows = 1 + r.int(3), cols = 1 + r.int(3), entries = {};
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) entries[i + '-' + j] = { __ytype: 'text', value: words(r, 1 + r.int(3)) };
    b.attrs = { rows, cols, cells: { __ytype: 'map', entries }, caption: { __ytype: 'text', value: words(r, 6) }, numbered: true, label: 'tab:' + nid(''),
      booktabs: true, header_row: true, align: 'l'.repeat(cols), anchor: 'flow', span: 'auto', lock: false };
  } else {
    const subs = [];
    for (let i = 0; i < r.int(3); i++) subs.push({ __ytype: 'map', entries: { label: String.fromCharCode(65 + i), storage_path: 'paper-figures/x/' + nid('h') + '.png' } });
    b.body = words(r, 8);
    b.attrs = { storage_path: 'paper-figures/x/' + nid('h') + '.png', download_url: '', hash: nid('h'), mime: 'image/png', width: '\\linewidth', placement: 'H',
      centering: true, label: 'fig:' + nid(''), alt: '', numbered: true, subfigures: { __ytype: 'array', items: subs }, anchor: 'flow', span: 'column', lock: false, size_key: 'single' };
    if (r.chance(0.3)) b.attrs.panels_json = JSON.stringify([{ storage_path: 'paper-figures/x/' + nid('h') + '.png', x: 0, y: 0 }]);
  }
  return b;
}
function genSection(r, order) {
  const s = { id: nid('sec-'), kind: r.pick(['introduction', 'methods', 'results', 'discussion', 'custom']), label: words(r, 1 + r.int(2)), order, status: 'draft',
    style_overrides: r.chance(0.2) ? { font: 'serif', columns: 1 + r.int(2) } : {}, completed_at: null, completed_by: null, revision_by: null, revision_at: null,
    special: null, special_render: null, appendix: r.chance(0.1), ref_label: r.chance(0.2) ? 'sec:' + nid('') : null, uploaded_file: null, children: [] };
  if (r.chance(0.15)) { s.status = 'complete'; s.completed_at = '2026-09-01T00:00:00.000Z'; s.completed_by = 'Alex'; }
  if (r.chance(0.1)) { s.status = 'needs-review'; s.revision_by = 'Maria'; s.revision_at = '2026-10-01T00:00:00.000Z'; }
  if (r.chance(0.08)) s.uploaded_file = { storage_path: 'paper-figures/x/doc.pdf', filename: 'doc.pdf', size_bytes: 1234 };
  if (r.chance(0.08)) { s.special = 'abstract'; s.special_render = 'boxed'; }
  const n = r.int(7);
  for (let i = 0; i < n; i++) s.children.push(genBlock(r));
  return s;
}
function genEquation(r) { return { id: nid('eq-'), name: words(r, 1), latex: '\\sigma_{' + r.int(9) + '} = F/A', type: r.pick(['inline', 'main']) }; }
function genValue(r) {
  return r.chance(0.5)
    ? { id: nid('v-'), key: 'K' + nid(''), kind: 'number', note: words(r, 2), value: '', num: r.int(1000) / 10, unit: r.pick(['kPa', '°C', '']), sigfigs: r.chance(0.5) ? 3 : null,
      inv_id: '', inv_kind: 'item', snapshot: { name: '', vendor: '', catalogue_number: '' }, format: '', refreshed_at: null }
    : { id: nid('v-'), key: 'I' + nid(''), kind: 'inventory', note: '', value: words(r, 2), num: null, unit: '', sigfigs: null,
      inv_id: nid('inv-'), inv_kind: 'item', snapshot: { name: words(r, 2), vendor: 'Dow', catalogue_number: String(r.int(999)) }, format: 'name', refreshed_at: '2026-08-01' };
}
function genPaper(r) {
  const c = { title: words(r, 4), sections: [], equation_library: [], value_library: [], figure_unplaced: [], table_unplaced: [] };
  const n = 1 + r.int(5);
  for (let i = 0; i < n; i++) c.sections.push(genSection(r, i));
  for (let i = 0; i < r.int(4); i++) c.equation_library.push(genEquation(r));
  for (let i = 0; i < r.int(4); i++) c.value_library.push(genValue(r));
  for (let i = 0; i < r.int(3); i++) c.figure_unplaced.push(genBlock(r, 'figure'));
  for (let i = 0; i < r.int(2); i++) c.table_unplaced.push(genBlock(r, 'table'));
  return c;
}

/* The editor's own way of putting a block somewhere: snapshot, delete, rebuild (paper-editor.js moveBlock…,
 * placeUnplacedAt, unplaceBlock). Built with the import's builder, not with the code under test. */
function insertBlockAt(arr, idx, snap) { Build.appendBlock({ push: (items) => arr.insert(idx, items) }, snap, Y); }
function insertSectionAt(arr, idx, snap) { Build.appendSection({ push: (items) => arr.insert(idx, items) }, snap, Y); }
function spliceText(r, yt) {
  const len = yt.length;
  if (len && r.chance(0.6)) { const at = r.int(len), n = Math.min(len - at, 1 + r.int(12)); yt.delete(at, n); }
  if (r.chance(0.8)) { const s = yt.toString(); let at = r.int(s.length + 1); if (at > 0 && at < s.length && /[\ud800-\udbff]/.test(s[at - 1])) at--; yt.insert(at, ' ' + words(r, 1 + r.int(4))); }
}
/* One random change. Returns nothing; may do nothing. */
function mutateOnce(r, doc) {
  const p = doc.getMap('paper'), secs = p.get('sections');
  const sec = secs.length ? secs.get(r.int(secs.length)) : null;
  const kids = sec ? sec.get('children') : null;
  const blk = kids && kids.length ? kids.get(r.int(kids.length)) : null;
  const op = r.int(30);
  doc.transact(() => {
    if (op < 6 && blk) spliceText(r, blk.get('body'));
    else if (op === 6 && blk) blk.set('status', r.pick(['draft', 'complete', 'needs-review']));
    else if (op === 7 && kids) insertBlockAt(kids, r.int(kids.length + 1), genBlock(r));
    else if (op === 8 && blk) kids.delete(r.int(kids.length), 1);
    else if (op === 9 && kids && kids.length > 1) {                       // move within the section
      const from = r.int(kids.length), snap = clone(Bundle.snapBlock(kids.get(from), Y));
      kids.delete(from, 1); insertBlockAt(kids, r.int(kids.length + 1), snap);
    } else if (op === 10 && kids && kids.length && secs.length > 1) {      // move to another section
      const from = r.int(kids.length), snap = clone(Bundle.snapBlock(kids.get(from), Y));
      const other = secs.get(r.int(secs.length)).get('children');
      if (other !== kids) { kids.delete(from, 1); insertBlockAt(other, r.int(other.length + 1), snap); }
    } else if (op === 11 && blk && blk.get('kind') === 'table') {
      const a = blk.get('attrs'), cells = a.get('cells'), keys = Array.from(cells.keys());
      if (keys.length && r.chance(0.6)) spliceText(r, cells.get(r.pick(keys)));
      else if (r.chance(0.5)) { const row = a.get('rows'); for (let j = 0; j < a.get('cols'); j++) cells.set(row + '-' + j, new Y.Text(words(r, 2))); a.set('rows', row + 1); }
      else if (keys.length > 1) cells.delete(r.pick(keys));
      if (r.chance(0.4)) spliceText(r, a.get('caption'));
    } else if (op === 12 && blk && blk.get('kind') === 'figure') {
      const a = blk.get('attrs'), subs = a.get('subfigures');
      if (r.chance(0.3)) a.set('width', r.pick(['0.5\\linewidth', 0.8, '\\linewidth']));
      if (r.chance(0.3)) a.delete('alt');
      if (r.chance(0.3)) a.set('note', words(r, 3));
      if (r.chance(0.4)) { const m = new Y.Map(); subs.insert(r.int(subs.length + 1), [m]); m.set('label', 'Z'); m.set('storage_path', 'paper-figures/x/' + nid('h') + '.png'); }
      else if (subs.length && r.chance(0.5)) subs.delete(r.int(subs.length), 1);
      else if (subs.length) subs.get(r.int(subs.length)).set('label', r.pick(['a', 'b', 'c']));
    } else if (op === 13 && blk && blk.get('kind') === 'paragraph') {
      let sk = blk.get('skeleton_items');
      if (!sk) { sk = new Y.Array(); blk.set('skeleton_items', sk); sk = blk.get('skeleton_items'); }
      const which = r.int(4);
      if (which === 0 || !sk.length) { const im = new Y.Map(); sk.insert(r.int(sk.length + 1), [im]); im.set('id', nid('sk-')); im.set('depth', r.int(3)); im.set('text', new Y.Text(words(r, 3))); im.set('claim_id', null); }
      else if (which === 1) sk.delete(r.int(sk.length), 1);
      else if (which === 2) spliceText(r, sk.get(r.int(sk.length)).get('text'));
      else { const it = sk.get(r.int(sk.length)); it.set('depth', r.int(3)); it.set('claim_id', r.chance(0.5) ? nid('cl-') : null); }
    } else if (op === 14 && sec) spliceText(r, sec.get('label'));
    else if (op === 15 && sec) {
      const st = r.pick(['draft', 'complete', 'needs-review']);
      sec.set('status', st);
      if (st === 'complete') { sec.set('completed_at', '2026-11-0' + (1 + r.int(8)) + 'T00:00:00.000Z'); sec.set('completed_by', 'Maria'); } else { sec.set('completed_at', null); sec.set('completed_by', null); }
      if (st === 'needs-review') { sec.set('revision_by', 'Alex'); sec.set('revision_at', '2026-11-11T00:00:00.000Z'); } else { sec.delete('revision_by'); sec.delete('revision_at'); }
    } else if (op === 16 && sec) {
      if (r.chance(0.5)) sec.set('appendix', !sec.get('appendix'));
      else if (r.chance(0.5)) sec.set('style_overrides', r.chance(0.5) ? { columns: 1 + r.int(3) } : {});
      else sec.set('ref_label', r.chance(0.5) ? 'sec:' + nid('') : null);
    } else if (op === 17) insertSectionAt(secs, r.int(secs.length + 1), genSection(r, secs.length));
    else if (op === 18 && secs.length > 1) secs.delete(r.int(secs.length), 1);
    else if (op === 19 && secs.length > 1) {                               // move a section
      const from = r.int(secs.length), snap = clone(Bundle.snapSection(secs.get(from), Y));
      secs.delete(from, 1); insertSectionAt(secs, r.int(secs.length + 1), snap);
    } else if (op === 20) {
      const lib = p.get('equation_library');
      if (r.chance(0.4) || !lib.length) { const m = new Y.Map(); lib.insert(r.int(lib.length + 1), [m]); const e = genEquation(r); m.set('id', e.id); m.set('name', new Y.Text(e.name)); m.set('latex', new Y.Text(e.latex)); m.set('type', e.type); }
      else if (r.chance(0.5)) lib.delete(r.int(lib.length), 1);
      else { const e = lib.get(r.int(lib.length)); spliceText(r, e.get('latex')); e.set('type', r.pick(['inline', 'main'])); }
    } else if (op === 21) {
      const lib = p.get('value_library');
      if (r.chance(0.4) || !lib.length) Build.appendValueEntry({ push: (items) => lib.insert(r.int(lib.length + 1), items) }, genValue(r), Y);
      else if (r.chance(0.5)) lib.delete(r.int(lib.length), 1);
      else { const v = lib.get(r.int(lib.length)); v.set('num', r.int(500) / 10); v.set('unit', r.pick(['kPa', 'mm', ''])); v.get('snapshot').set('name', words(r, 2)); if (r.chance(0.3)) v.set('refreshed_at', '2026-12-01'); }
    } else if (op === 22 && blk && (blk.get('kind') === 'figure' || blk.get('kind') === 'table')) {   // unplace
      const at = kids.toArray().indexOf(blk), snap = clone(Bundle.snapBlock(blk, Y)), lib = p.get(blk.get('kind') === 'figure' ? 'figure_unplaced' : 'table_unplaced');
      kids.delete(at, 1); insertBlockAt(lib, lib.length, snap);
    } else if (op === 23 && kids) {                                        // place
      const k = r.pick(UNPLACED), lib = p.get(k);
      if (lib.length) { const from = r.int(lib.length), snap = clone(Bundle.snapBlock(lib.get(from), Y)); lib.delete(from, 1); insertBlockAt(kids, r.int(kids.length + 1), snap); }
    } else if (op === 24) spliceText(r, p.get('meta').get('title'));
    else if (op === 25) { const k = r.pick(UNPLACED), lib = p.get(k); if (r.chance(0.5) || !lib.length) insertBlockAt(lib, lib.length, genBlock(r, k === 'figure_unplaced' ? 'figure' : 'table')); else lib.delete(r.int(lib.length), 1); }
    else if (op === 26 && blk && blk.get('kind') === 'paragraph') blk.set('kind', r.pick(['paragraph', 'list', 'subheading']));
    else if (op >= 27 && blk) spliceText(r, blk.get('skeleton'));
  });
}

/* ── 1. the builder is the inverse of the serializer ── */
section('1. what is built reads back as what was asked for');
{
  const secDoc = docFromBundle(genPaper(rng(1)));
  const p = secDoc.getMap('paper');
  secDoc.transact(() => {
    const s = p.get('sections').get(0), kids = s.get('children');
    insertBlockAt(kids, 0, Object.assign(genBlock(rng(2), 'paragraph'), { skeleton_items: [{ id: 'sk-a', depth: 0, text: 'x', claim_id: null }] }));
  });
  const one = Bundle.snapSection(p.get('sections').get(0), Y);
  ok('the serializer reads the section fields this file restores', eq(Object.keys(one).sort(), Restore.FIELDS.section.slice().sort()), Object.keys(one));
  ok('…the block fields', eq(Object.keys(one.children[0]).sort(), Restore.FIELDS.block.slice().sort()), Object.keys(one.children[0]));
  ok('…the outline item fields', eq(Object.keys(one.children[0].skeleton_items[0]).sort(), Restore.FIELDS.outline.slice().sort()));
  const whole = Bundle.serialize(conn(docFromBundle(Object.assign(genPaper(rng(3)), { equation_library: [genEquation(rng(4))], value_library: [genValue(rng(5))] }))));
  ok('…the paper’s top-level fields', eq(Object.keys(whole).sort(), Restore.FIELDS.paper.slice().sort()), Object.keys(whole));
  ok('…the equation fields', eq(Object.keys(whole.equation_library[0]).sort(), Restore.FIELDS.equation.slice().sort()));
  ok('…the value fields', eq(Object.keys(whole.value_library[0]).sort(), Restore.FIELDS.value.slice().sort()));
  ok('…the value snapshot fields', eq(Object.keys(whole.value_library[0].snapshot).sort(), Restore.FIELDS.valueSnapshot.slice().sort()));

  let exact = 0, agree = 0, n = 0;
  for (let seed = 100; seed < 130; seed++) {
    const want = genPaper(rng(seed));
    const d = emptyDoc();
    const rep = Restore.apply(conn(d), want, { kind: 'paper' });
    n++;
    if (rep.equal && eq(ser(d), want)) exact++;
    if (eq(ser(docFromBundle(want)), ser(d))) agree++;        // and it agrees with the import's builder
  }
  ok('30 generated papers built into an empty document read back exactly', exact === n, exact + ' of ' + n);
  ok('…and read the same as the import’s own builder makes them', agree === n, agree + ' of ' + n);

  /* shapes the import's builder does not keep, which a restore must */
  const odd = genPaper(rng(7));
  odd.sections[0].children.unshift({
    id: 'p-odd', kind: 'figure', status: 'draft', skeleton: '', skeleton_items: [{ id: '', depth: 0, text: 'no id', claim_id: null }], body: 'odd',
    attrs: {
      plain_list: [1, 'two', { three: 3 }, [4]], plain_obj: { a: { b: [1, 2] } }, nothing: null, zero: 0, no: false, empty: '',
      arr: { __ytype: 'array', items: [null, 1, 'x', { __ytype: 'text', value: 't' }, { __ytype: 'array', items: [1, { __ytype: 'map', entries: { k: 'v' } }] }, { __ytype: 'map', entries: { deep: { __ytype: 'array', items: [] } } }, { plain: true }] },
      map: { __ytype: 'map', entries: { t: { __ytype: 'text', value: '' }, n: null, m: { __ytype: 'map', entries: {} } } },
    },
  });
  odd.sections[0].uploaded_file = { storage_path: 'a/b.pdf', filename: 'b.pdf' };
  odd.sections[0].style_overrides = { nested: { x: [1, 2] } };
  const od = emptyDoc();
  const orep = Restore.apply(conn(od), odd, { kind: 'paper' });
  ok('plain arrays and objects, nulls, nested arrays and maps, an outline item without an id: all read back exactly', orep.equal && eq(ser(od), odd), canon(ser(od).sections[0].children[0]));
  // and each of those shapes can be patched to a different one, in place
  const odd2 = clone(odd);
  const a2 = odd2.sections[0].children[0].attrs;
  a2.plain_list = [1]; a2.plain_obj = 'now a string'; a2.nothing = { __ytype: 'text', value: 'now text' }; delete a2.zero;
  a2.arr.items.splice(1, 2); a2.arr.items.push(null); a2.map.entries.m = { __ytype: 'map', entries: { added: 1 } }; a2.map.entries.t.value = 'filled';
  odd2.sections[0].children[0].skeleton_items = [];
  const prep = Restore.apply(conn(od), odd2, { kind: 'block', id: 'p-odd' });
  ok('…and are patched in place to other shapes', prep.equal && eq(ser(od), odd2), canon(ser(od).sections[0].children[0].attrs));
  ok('…with the block reported as patched, not rebuilt', eq(prep.blocks, { patched: ['p-odd'], inserted: [], removed: [], moved: [] }), canon(prep.blocks));
  // the document keeps its own copy of every plain value: the version's content, which the panel caches, is not shared with it
  const keepWant = clone(odd2), frozen = canon(odd2);
  const od2 = emptyDoc();
  Restore.apply(conn(od2), odd2, { kind: 'paper' });
  od2.transact(() => {
    const sec0 = od2.getMap('paper').get('sections').get(0);
    sec0.get('style_overrides').nested.x.push(99); sec0.get('uploaded_file').filename = 'changed.pdf';
    sec0.get('children').get(0).get('attrs').get('plain_list').push('changed');
  });
  ok('changing a plain value in the document afterwards does not change the version\'s content it was built from', canon(odd2) === frozen && eq(odd2, keepWant));
}

/* ── 2. random editing, then every kind of restore ── */
const SEEDS = parseInt(process.env.SEEDS || '40', 10);
section('2. ' + SEEDS + ' papers changed at random, then put back (whole, by section, by block, by library)');
{
  const tally = { paper: 0, back: 0, idem: 0, section: 0, block: 0, lib: 0, gone: 0, kept: 0, moved: 0 };
  const bad = [];
  const note = (seed, what, detail) => { if (bad.length < 6) bad.push('seed ' + seed + ': ' + what + (detail ? ' — ' + String(detail).slice(0, 600) : '')); };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed * 7919);
    const A0 = genPaper(r);
    const docA = docFromBundle(A0);
    const A = ser(docA);
    const docB = copyDoc(docA);
    const steps = 3 + r.int(40);
    for (let i = 0; i < steps; i++) mutateOnce(r, docB);
    const B = ser(docB);
    if (!idsUnique(A) || !idsUnique(B)) { note(seed, 'the generator made a duplicate id'); continue; }

    /* the whole paper, both ways, and again */
    let d = copyDoc(docB);
    let rep = Restore.apply(conn(d), A, { kind: 'paper' });
    if (rep.equal && eq(ser(d), A) && rep.changed === !eq(A, B)) tally.paper++; else note(seed, 'paper B→A', canon(rep));
    let updates = 0;
    d.on('update', () => { updates++; });
    const again = Restore.apply(conn(d), A, { kind: 'paper' });
    if (!again.changed && again.equal && updates === 0 && !again.touched.length && !again.touchedSections.length) tally.idem++; else note(seed, 'a second restore changed something', canon(again));
    d = copyDoc(docA);
    rep = Restore.apply(conn(d), B, { kind: 'paper' });
    if (rep.equal && eq(ser(d), B)) tally.back++; else note(seed, 'paper A→B', canon(rep));

    const inA = byId(allBlocks(A)), inB = byId(allBlocks(B));
    const liveKeys = new Set(B.sections.map((s) => 'sec:' + s.id).concat(UNPLACED.map((k) => 'lib:' + k)));

    /* each section of A */
    A.sections.forEach((sA) => {
      const dd = copyDoc(docB);
      let rp;
      try { rp = Restore.apply(conn(dd), lightExcept(A, [sA.id]), { kind: 'section', id: sA.id }); }
      catch (e) { note(seed, 'section ' + sA.id + ' threw', e.stack); return; }
      const R = ser(dd), inR = byId(allBlocks(R));
      const sR = R.sections.find((s) => s.id === sA.id);
      let good = rp.equal && !!sR && idsUnique(R);
      const want = new Set(sA.children.map((b) => b.id));
      const keptSet = new Set(rp.kept);
      if (good) good = eq(Object.assign({}, sR, { children: sR.children.filter((b) => !keptSet.has(b.id)) }), sA);
      if (good) {
        for (const x of inB.values()) {
          const now = inR.get(x.id);
          if (want.has(x.id)) continue;                                   // (checked above: it is in the section, as A had it)
          if (x.where === 'sec:' + sA.id) {
            const home = inA.get(x.id);
            if (!home) { if (now) { good = false; note(seed, 'a paragraph added since stayed in the restored section', x.id); } continue; }
            // it had been moved in from elsewhere: it must still exist, as it is NOW, at home or (home gone) kept here
            if (!now || !eq(now.b, x.b)) { good = false; note(seed, 'a paragraph moved in from elsewhere was lost or altered', x.id); continue; }
            if (liveKeys.has(home.where) ? now.where !== home.where : !(now.where === 'sec:' + sA.id && keptSet.has(x.id))) { good = false; note(seed, 'a stray went to the wrong place', x.id + ' → ' + now.where); }
            if (keptSet.has(x.id)) tally.kept++; else tally.moved++;
          } else if (!now || now.where !== x.where || !eq(now.b, x.b)) { good = false; note(seed, 'a block outside the restored section changed', x.id); }
        }
        // the other sections: same order, same fields
        const strip = (s) => Object.assign({}, s, { children: null });
        const others = (C) => C.sections.filter((s) => s.id !== sA.id).map(strip);
        if (!eq(others(R), others(B))) { good = false; note(seed, 'another section’s own fields or the order of sections changed'); }
        if (!eq([R.title, R.equation_library, R.value_library], [B.title, B.equation_library, B.value_library])) { good = false; note(seed, 'the title or a library changed in a section restore'); }
      } else note(seed, 'section ' + sA.id, canon(rp));
      if (good) tally.section++;
    });

    /* each block of A (at most 12 a paper) */
    allBlocks(A).slice(0, 12).forEach((x) => {
      const dd = copyDoc(docB), before = stateOf(dd);
      const homeSec = x.where.indexOf('sec:') === 0 ? [x.where.slice(4)] : [];
      let rp = null, err = null;
      try { rp = Restore.apply(conn(dd), lightExcept(A, homeSec), { kind: 'block', id: x.id }); } catch (e) { err = e; }
      const here = inB.get(x.id);
      if (!here && !liveKeys.has(x.where)) {
        if (err && err.code === 'section-gone' && stateOf(dd) === before) { tally.gone++; tally.block++; } else note(seed, 'a block whose section is gone', err ? err.stack : canon(rp));
        return;
      }
      if (err) { note(seed, 'block ' + x.id + ' threw', err.stack); return; }
      const R = ser(dd);
      // everything but that block is exactly as it was
      const drop = (C) => { const c = clone(C); c.sections.forEach((s) => { s.children = s.children.filter((b) => b.id !== x.id); }); UNPLACED.forEach((k) => { c[k] = c[k].filter((b) => b.id !== x.id); }); return c; };
      const now = byId(allBlocks(R)).get(x.id);
      let good = rp.equal && !!now && eq(now.b, x.b) && eq(drop(R), drop(B)) && idsUnique(R);
      if (good && here) good = now.where === here.where && now.at === here.at;     // patched where it stands
      if (good && !here) good = now.where === x.where;                             // put back in its own section
      if (good) tally.block++; else note(seed, 'block ' + x.id, canon(rp));
    });

    /* each library */
    LIBS.forEach((k) => {
      const dd = copyDoc(docB);
      let rp;
      try { rp = Restore.apply(conn(dd), A, { kind: 'lib', key: k }); } catch (e) { note(seed, 'library ' + k + ' threw', e.stack); return; }
      const R = ser(dd), keptSet = new Set(rp.kept);
      const got = UNPLACED.indexOf(k) >= 0 ? R[k].filter((b) => !keptSet.has(b.id)) : R[k];
      if (rp.equal && eq(got, A[k]) && idsUnique(R)) tally.lib++; else note(seed, 'library ' + k, canon(rp));
    });
  }
  bad.forEach((b) => console.log('  ' + b));
  ok('whole paper put back, every seed', tally.paper === SEEDS, tally.paper + ' of ' + SEEDS);
  ok('…and forward again (the changed paper restored over the original)', tally.back === SEEDS, tally.back + ' of ' + SEEDS);
  ok('a second restore of the same thing changes nothing and writes nothing', tally.idem === SEEDS, tally.idem + ' of ' + SEEDS);
  ok('no restore failed a check (sections, blocks, libraries)', bad.length === 0, bad.length + ' failure(s) noted above');
  ok('every library put back', tally.lib === SEEDS * 4, tally.lib + ' of ' + SEEDS * 4);
  console.log('  (' + tally.section + ' section restores, ' + tally.block + ' block restores of which ' + tally.gone + ' refused because the section is gone; ' +
    tally.moved + ' strays sent home, ' + tally.kept + ' kept at the end)');
  ok('the random papers exercised strays, kept blocks and gone sections', tally.section > SEEDS && tally.block > SEEDS * 3 && tally.moved > 0 && (SEEDS < 40 || (tally.kept > 0 && tally.gone > 0)),
    canon(tally));
}

/* ── 3. with a co-author typing ── */
section('3. a restore beside a co-author');
{
  const base = { title: 'T', sections: [{ id: 's1', kind: 'results', label: 'Results', order: 0, status: 'draft', style_overrides: {}, completed_at: null, completed_by: null,
    revision_by: null, revision_at: null, special: null, special_render: null, appendix: false, ref_label: null, uploaded_file: null, children: [
      { id: 'p1', kind: 'paragraph', status: 'draft', skeleton: '', skeleton_items: [], body: 'Gels reached 30 kPa after ten minutes of exposure [@smith2020] and held.', attrs: {} },
      { id: 'p2', kind: 'paragraph', status: 'draft', skeleton: '', skeleton_items: [], body: 'Cells spread within four hours.', attrs: {} },
    ] }], equation_library: [], value_library: [], figure_unplaced: [], table_unplaced: [] };
  const origin = docFromBundle(base);
  const mine = copyDoc(origin), theirs = copyDoc(origin);
  // since the version: the end of p1 was rewritten (on both pages already)
  const rewrite = (d) => { const t = d.getMap('paper').get('sections').get(0).get('children').get(0).get('body'); const s = t.toString(), at = s.indexOf('and held'); t.delete(at, s.length - at); t.insert(at, 'but then softened.'); };
  rewrite(mine);
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
  // now, at the same moment: I restore p1; they type at the start of p1 and in p2
  const sent = [];
  mine.on('update', (u) => sent.push(u));
  const rep = Restore.apply(conn(mine), base, { kind: 'block', id: 'p1' });
  const mineSent = sent.length;
  const tk = theirs.getMap('paper').get('sections').get(0).get('children');
  tk.get(0).get('body').insert(0, 'Stiff ');
  tk.get(1).get('body').insert(tk.get(1).get('body').length, ' They stayed spread.');
  Y.applyUpdate(theirs, Y.mergeUpdates(sent.slice(0, mineSent)));
  Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
  const m = ser(mine), t = ser(theirs);
  ok('both pages end with the same paper', eq(m, t));
  ok('the restored paragraph has the old ending AND the co-author’s words', m.sections[0].children[0].body === 'Stiff Gels reached 30 kPa after ten minutes of exposure [@smith2020] and held.', m.sections[0].children[0].body);
  ok('the co-author’s other paragraph is untouched by the restore', m.sections[0].children[1].body === 'Cells spread within four hours. They stayed spread.');
  ok('the restore was one transaction', mineSent === 1 && rep.changed && rep.equal, canon({ sent: mineSent, rep }));

  // only the words that differ travel
  const long = clone(base);
  long.sections[0].children[0].body = new Array(400).fill('gels reached stiffness after exposure [@smith2020]').join(' ') + ' END';
  const ld = docFromBundle(long), want = clone(long);
  want.sections[0].children[0].body = long.sections[0].children[0].body.replace(/END$/, 'FIN');
  let bytes = 0;
  ld.on('update', (u) => { bytes += u.length; });
  const lrep = Restore.apply(conn(ld), want, { kind: 'block', id: 'p1' });
  ok('one changed word in a 2,400-word paragraph is an edit of a few bytes, not the paragraph again', lrep.equal && bytes > 0 && bytes < 120, bytes + ' bytes');

  // a long paragraph rewritten from end to end, put back: quick, and two operations
  const rewritten = clone(long);
  rewritten.sections[0].children[0].body = new Array(30000).fill('quite other words').join(' ');
  const rd = docFromBundle(rewritten);
  const t0 = Date.now();
  const rrep = Restore.apply(conn(rd), long, { kind: 'block', id: 'p1' });
  ok('a 90,000-word paragraph that shares nothing with the version is put back in well under a second or two', rrep.equal && Date.now() - t0 < 4000, (Date.now() - t0) + ' ms');

  // two people restoring the same text at once is what the claim prevents: here is why
  const a = copyDoc(origin), b = copyDoc(origin);
  rewrite(a); Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Restore.apply(conn(a), base, { kind: 'block', id: 'p1' });
  Restore.apply(conn(b), base, { kind: 'block', id: 'p1' });
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b)); Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const doubled = ser(a).sections[0].children[0].body;
  ok('(two restores of one text at the same moment leave it in the paper twice: the reason for the claim)', doubled !== base.sections[0].children[0].body && doubled.length > base.sections[0].children[0].body.length && eq(ser(a), ser(b)), doubled);
}

/* ── 3b. what a co-author types at the same moment, across random papers ── */
section('3b. ' + SEEDS + ' random restores, each beside a co-author typing at the same moment');
{
  let converged = 0, kept = 0, lostInPatched = 0, lostInRebuilt = 0, typedInRebuilt = 0, typed = 0;
  const notes = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(seed * 104729);
    const docA = docFromBundle(genPaper(r));
    const A = ser(docA);
    const docB = copyDoc(docA);
    for (let i = 0, n = 3 + r.int(30); i < n; i++) mutateOnce(r, docB);
    const mine = copyDoc(docB), theirs = copyDoc(docB);
    // the co-author types a marked word into some paragraphs' bodies (all before they have seen the restore)
    const marks = [];
    const tsecs = theirs.getMap('paper').get('sections');
    for (let i = 0; i < 6 && tsecs.length; i++) {
      const kids = tsecs.get(r.int(tsecs.length)).get('children');
      if (!kids.length) continue;
      const b = kids.get(r.int(kids.length)), body = b.get('body'), word = ' CO' + seed + 'x' + i + ' ';
      if (marks.some((m) => m.id === b.get('id'))) continue;       // one word a paragraph: a second could land inside the first
      const s0 = body.toString(); let at = r.int(s0.length + 1); if (at > 0 && at < s0.length && /[\ud800-\udbff]/.test(s0[at - 1])) at--;
      body.insert(at, word);
      marks.push({ id: b.get('id'), word: word.trim() });
    }
    const scopeKind = r.pick(['paper', 'paper', 'section']);
    const scope = scopeKind === 'paper' || !A.sections.length ? { kind: 'paper' } : { kind: 'section', id: r.pick(A.sections).id };
    let rep;
    try { rep = Restore.apply(conn(mine), scope.kind === 'paper' ? A : lightExcept(A, [scope.id]), scope); }
    catch (e) { if (notes.length < 4) notes.push('seed ' + seed + ' threw ' + e.stack); continue; }
    Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
    Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
    const M = ser(mine), T = ser(theirs);
    if (eq(M, T)) converged++; else if (notes.length < 4) notes.push('seed ' + seed + ': the two pages differ after exchanging edits');
    const rebuilt = new Set(rep.blocks.removed.concat(rep.blocks.moved));
    const text = canon(M);
    marks.forEach((m) => {
      typed++;
      const there = text.indexOf(m.word) >= 0;
      if (rebuilt.has(m.id)) { typedInRebuilt++; if (!there) lostInRebuilt++; }
      else if (there) kept++;
      else { lostInPatched++; if (notes.length < 4) notes.push('seed ' + seed + ': a word typed in ' + m.id + ', which the restore did not remove or rebuild, is gone'); }
    });
  }
  notes.forEach((n) => console.log('  ' + n));
  ok('the two pages always end with the same paper', converged === SEEDS, converged + ' of ' + SEEDS);
  ok('every word a co-author typed in a paragraph the restore left standing, or patched, is still there', lostInPatched === 0 && kept > SEEDS, kept + ' kept, ' + lostInPatched + ' lost');
  console.log('  (of ' + typed + ' words typed, ' + typedInRebuilt + ' went into a paragraph the restore removed or rebuilt at that same moment, and ' + lostInRebuilt +
    ' of those were lost: the case the restore refuses when it can see the co-author there)');
  ok('…and the only words lost were in paragraphs the restore removed or rebuilt', lostInRebuilt <= typedInRebuilt);
}

/* ── 4. the hard corners, by hand ── */
section('4. corners');
{
  const mk = (id, body) => ({ id, kind: 'paragraph', status: 'draft', skeleton: '', skeleton_items: [], body, attrs: {} });
  const fig = (id) => ({ id, kind: 'figure', status: 'draft', skeleton: '', skeleton_items: [], body: 'cap ' + id, attrs: { subfigures: { __ytype: 'array', items: [] } } });
  const sec = (id, kids, extra) => Object.assign({ id, kind: 'custom', label: id.toUpperCase(), order: 0, status: 'draft', style_overrides: {}, completed_at: null, completed_by: null,
    revision_by: null, revision_at: null, special: null, special_render: null, appendix: false, ref_label: null, uploaded_file: null, children: kids }, extra || {});
  const paper = (sections, libs) => Object.assign({ title: 'T', sections, equation_library: [], value_library: [], figure_unplaced: [], table_unplaced: [] }, libs || {});

  const V = paper([sec('a', [mk('a1', 'one'), mk('a2', 'two'), fig('f1')]), sec('b', [mk('b1', 'three'), mk('b2', 'four')]), sec('c', [mk('c1', 'five')])], { figure_unplaced: [fig('u1')] });
  // since V: a2 moved to b; b1 moved to a; f1 unplaced; u1 placed in a; n1 added to a; section c deleted and c1 moved to a first
  const NOW = paper([sec('a', [mk('a1', 'one changed'), mk('b1', 'three edited'), fig('u1'), mk('n1', 'new'), mk('c1', 'five')]), sec('b', [mk('b2', 'four'), mk('a2', 'two')])], { figure_unplaced: [fig('f1')] });
  let d = docFromBundle(NOW);
  let rep = Restore.apply(conn(d), lightExcept(V, ['a']), { kind: 'section', id: 'a' });
  let R = ser(d);
  ok('section a: its paragraphs come back from the section and the library they had gone to', eq(R.sections[0].children.map((b) => b.id), ['a1', 'a2', 'f1', 'c1']) && rep.equal, canon(R.sections[0].children.map((b) => b.id)));
  ok('…a2 and f1 are no longer where they had been moved to', eq(R.sections[1].children.map((b) => b.id), ['b1', 'b2']) && eq(R.figure_unplaced.map((b) => b.id), ['u1']), canon([R.sections[1].children.map((b) => b.id), R.figure_unplaced.map((b) => b.id)]));
  ok('…b1, moved in since, is back in b in its old place, with the text it has NOW', R.sections[1].children[0].body === 'three edited');
  ok('…u1, placed since, is back among the unplaced figures', R.figure_unplaced.length === 1 && R.figure_unplaced[0].id === 'u1');
  ok('…n1, added since, is gone; c1, whose section is gone, is kept at the end and reported', !byId(allBlocks(R)).has('n1') && eq(rep.kept, ['c1']) && R.sections[0].children[3].id === 'c1');
  ok('…the report says what happened', eq(rep.blocks.removed, ['n1']) && rep.blocks.patched.indexOf('a1') >= 0 && ['a2', 'f1', 'b1', 'u1', 'c1'].every((id) => rep.blocks.moved.indexOf(id) >= 0)
    && eq(rep.touchedSections.slice().sort(), ['a', 'b']), canon(rep));

  // a removed section comes back where it was, and takes its paragraph with it
  d = docFromBundle(NOW);
  rep = Restore.apply(conn(d), lightExcept(V, ['c']), { kind: 'section', id: 'c' });
  R = ser(d);
  ok('a removed section is put back after the section that preceded it, with its paragraph', eq(R.sections.map((s) => s.id), ['a', 'b', 'c']) && eq(R.sections[2], V.sections[2]) && !R.sections[0].children.some((b) => b.id === 'c1') && rep.equal
    && eq(rep.sections.inserted, ['c']) && eq(rep.blocks.moved, ['c1']), canon(rep));

  // a removed block goes back between its old neighbours
  const V2 = paper([sec('a', [mk('x1', '1'), mk('x2', '2'), mk('x3', '3'), mk('x4', '4')])]);
  const N2 = paper([sec('a', [mk('n0', 'new'), mk('x1', '1'), mk('x4', '4'), mk('n9', 'new')])]);
  d = docFromBundle(N2);
  Restore.apply(conn(d), V2, { kind: 'block', id: 'x3' });
  Restore.apply(conn(d), V2, { kind: 'block', id: 'x2' });
  ok('removed paragraphs go back between the neighbours they had', eq(ser(d).sections[0].children.map((b) => b.id), ['n0', 'x1', 'x2', 'x3', 'x4', 'n9']), canon(ser(d).sections[0].children.map((b) => b.id)));
  const N3 = paper([sec('a', [mk('n0', 'new'), mk('x4', '4')])]);
  d = docFromBundle(N3);
  Restore.apply(conn(d), V2, { kind: 'block', id: 'x2' });
  ok('…or before the one that followed, when none that preceded is left', eq(ser(d).sections[0].children.map((b) => b.id), ['n0', 'x2', 'x4']));

  // an id that is in the paper twice (two people moved one paragraph at the same moment)
  const dup = paper([sec('a', [mk('k', 'copy one'), mk('m', 'mid'), mk('k', 'copy two')]), sec('b', [mk('k', 'copy three')])]);
  const Vd = paper([sec('a', [mk('k', 'the one'), mk('m', 'mid')]), sec('b', [])]);
  d = docFromBundle(dup);
  rep = Restore.apply(conn(d), Vd, { kind: 'paper' });
  ok('a paragraph that is in the paper three times under one id is one again after a paper restore', rep.equal && eq(ser(d), Vd));
  d = docFromBundle(dup);
  rep = Restore.apply(conn(d), lightExcept(Vd, ['a']), { kind: 'section', id: 'a' });
  ok('…and after a section restore', rep.equal && eq(ser(d).sections[0], Vd.sections[0]) && eq(ser(d).sections[1].children, []), canon(ser(d).sections));
  d = docFromBundle(Vd);
  rep = Restore.apply(conn(d), dup, { kind: 'paper' });
  ok('a version that itself holds an id twice is put back as it was', rep.equal && eq(ser(d), dup));

  // a stray whose home already holds a block of that id (the id was in the paper twice): the home's copy stands
  const Vs = paper([sec('a', [mk('a1', 'one')]), sec('b', [mk('k', 'the home copy, as the version had it')])]);
  const Ns = paper([sec('a', [mk('a1', 'one'), mk('k', 'the copy that strayed into a')]), sec('b', [mk('k', 'the home copy, edited since')])]);
  d = docFromBundle(Ns);
  rep = Restore.apply(conn(d), lightExcept(Vs, ['a']), { kind: 'section', id: 'a' });
  R = ser(d);
  ok('a stray whose home already holds that id is dropped; the home’s own copy is not touched or doubled', rep.equal && eq(R.sections[0].children.map((b) => b.id), ['a1'])
    && eq(R.sections[1].children.map((b) => b.body), ['the home copy, edited since']), canon(R.sections[1].children));

  // blocks with no id (no builder writes one; an old or hand-made document might hold one) are never taken from where they are
  const Vn = paper([sec('a', [mk('a1', 'one'), mk('', 'nameless in a, then')]), sec('b', [mk('', 'nameless in b')])]);
  const Nn = paper([sec('a', [mk('a1', 'one changed'), mk('', 'nameless in a, now')]), sec('b', [mk('', 'nameless in b'), mk('', 'another nameless in b')])]);
  d = emptyDoc();
  Restore.apply(conn(d), Nn, { kind: 'paper' });
  rep = Restore.apply(conn(d), lightExcept(Vn, ['a']), { kind: 'section', id: 'a' });
  R = ser(d);
  ok('restoring one section leaves another section’s blocks that have no id where they are', eq(R.sections[1].children.map((b) => b.body), ['nameless in b', 'another nameless in b'])
    && eq(R.sections[0].children.map((b) => b.body), ['one', 'nameless in a, then']), canon(R.sections.map((sx) => sx.children.map((b) => b.body))));

  // a section in the paper that has lost its list of paragraphs is still that section
  d = docFromBundle(NOW);
  d.transact(() => d.getMap('paper').get('sections').get(1).delete('children'));
  rep = Restore.apply(conn(d), lightExcept(V, ['b']), { kind: 'section', id: 'b' });
  ok('a section whose list of paragraphs is missing is filled, not built a second time', rep.equal && eq(ser(d).sections.map((sx) => sx.id), ['a', 'b']) && eq(ser(d).sections[1], V.sections[1]), canon(ser(d).sections.map((sx) => sx.id)));

  // nothing changes when it cannot be done
  const badList = clone(V); badList.sections[0].children.splice(1, 0, null);
  const badAttrs = clone(V); badAttrs.sections[0].children[0].attrs = 'not a map';
  const badLib = clone(V); badLib.value_library = [null];
  const cases = [
    ['a version with a hole in a section’s list', badList, { kind: 'section', id: 'a' }, 'bad-target'],
    ['…the same, for the whole paper', badList, { kind: 'paper' }, 'bad-target'],
    ['a version whose block has no readable attributes', badAttrs, { kind: 'paper' }, 'bad-target'],
    ['a version with a hole in a library', badLib, { kind: 'lib', key: 'value_library' }, 'bad-target'],
    ['a block named by nothing', V, { kind: 'block', id: '' }, 'bad-scope'],
    ['a block the version does not have', lightExcept(V, ['a']), { kind: 'block', id: 'nope' }, 'not-in-version'],
    ['a block whose content was not supplied', lightExcept(V, []), { kind: 'block', id: 'a1' }, 'incomplete'],
    ['a section the version does not have', V, { kind: 'section', id: 'zzz' }, 'not-in-version'],
    ['a section whose content was not supplied', lightExcept(V, ['b']), { kind: 'section', id: 'a' }, 'incomplete'],
    ['a block whose section is gone', lightExcept(V, ['c']), { kind: 'block', id: 'c9' }, 'not-in-version'],
    ['the whole paper from a partial version', lightExcept(V, ['a']), { kind: 'paper' }, 'incomplete'],
    ['a library that was not supplied', { title: 'x', sections: [] }, { kind: 'lib', key: 'value_library' }, 'incomplete'],
    ['an unknown library', V, { kind: 'lib', key: 'nope' }, 'bad-scope'],
    ['no scope', V, {}, 'bad-scope'],
  ];
  const Vgone = paper([sec('a', [mk('a1', 'one')]), sec('c', [mk('c1', 'five'), mk('c2', 'six')])]);
  cases.push(['a block that is gone, from a section that is gone', Vgone, { kind: 'block', id: 'c2' }, 'section-gone']);
  let allGood = true;
  cases.forEach(([name, target, scope, code]) => {
    const dd = docFromBundle(NOW), before = stateOf(dd);
    let n = 0, got = '';
    dd.on('update', () => { n++; });
    try { Restore.apply(conn(dd), target, scope); got = '(no error)'; } catch (e) { got = e.code; }
    if (got !== code || n !== 0 || stateOf(dd) !== before) { allGood = false; console.log('  ' + name + ': got ' + got + ', ' + n + ' update(s)'); }
  });
  ok('a restore that cannot run throws a named reason and changes nothing (' + cases.length + ' cases)', allGood);
  const dd = docFromBundle(NOW), before = stateOf(dd);
  const pv = Restore.preview(conn(dd), lightExcept(V, ['a']), { kind: 'section', id: 'a' });
  ok('preview works it out on a copy: the paper itself is untouched', pv.changed && pv.equal && stateOf(dd) === before && eq(pv.kept, ['c1']));

  // old documents: a body or a label kept as a plain string, a block with no attrs map
  const old = docFromBundle(paper([sec('a', [mk('a1', 'x')])]));
  old.transact(() => { const s = old.getMap('paper').get('sections').get(0); s.set('label', 'Plain label'); const b = s.get('children').get(0); b.set('body', 'plain body'); b.delete('attrs'); old.getMap('paper').get('meta').set('title', 'Plain title'); });
  const wantOld = paper([sec('a', [Object.assign(mk('a1', 'new body'), { attrs: { k: 1 } })], { label: 'New label' })]);
  wantOld.title = 'New title';
  rep = Restore.apply(conn(old), wantOld, { kind: 'paper' });
  ok('a document from before text fields were shared types is restored into', rep.equal && eq(ser(old), wantOld), canon(ser(old)));
}

/* ── 5. the reasons to refuse, and the procedure ── */
section('5. the procedure a person starts');
{
  const mk = (id, body) => ({ id, kind: 'paragraph', status: 'draft', skeleton: '', skeleton_items: [], body, attrs: {} });
  const sec = (id, kids, extra) => Object.assign({ id, kind: 'custom', label: id.toUpperCase(), order: 0, status: 'draft', style_overrides: {}, completed_at: null, completed_by: null,
    revision_by: null, revision_at: null, special: null, special_render: null, appendix: false, ref_label: null, uploaded_file: null, children: kids }, extra || {});
  const V = { title: 'T', sections: [sec('a', [mk('a1', 'one'), mk('a2', 'two')]), sec('b', [mk('b1', 'three')])], equation_library: [], value_library: [], figure_unplaced: [], table_unplaced: [] };
  const NOW = clone(V);
  NOW.sections[0].children[0].body = 'one, changed';
  NOW.sections[1].children[0].body = 'three, changed';
  NOW.sections[1].status = 'complete'; NOW.sections[1].completed_at = '2026-11-01T00:00:00.000Z'; NOW.sections[1].completed_by = 'Alex';

  /* A session over a real Yjs document and a pretend lab cloud that records what is asked of it. */
  function fake(over) {
    const doc = docFromBundle(NOW), log = [];
    const o = Object.assign({ presence: [], saved: 'saved', claimHeldBy: null, ruled: true, keep: { n: 14 }, catchUp: true }, over || {});
    const claimDoc = { exists: !!o.claimHeldBy, data: () => ({ by: o.claimHeldBy, name: 'Maria', done: !!o.claimDone }) };
    const saveListeners = [];
    const ref = {
      set: (v) => { log.push(v.done ? 'claim-done' : 'claim'); if (o.claimHeldBy || !o.ruled) return Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })); if (o.claimHangs) return new Promise(() => {}); claimDoc.last = v; return Promise.resolve(); },
      get: () => { log.push('claim-read'); return Promise.resolve(claimDoc); },
    };
    const db = { collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ref }) }) }) };
    const c = { Y, yDoc: doc,
      getPresence: () => o.presence, isLocked: () => !!o.locked,
      flush: () => { log.push('flush'); return Promise.resolve({ state: typeof o.saved === 'function' ? o.saved() : o.saved }); },
      catchUp: () => { log.push('catchUp'); if (o.arrives) o.arrives(doc); return Promise.resolve(o.catchUp); },
      keepBefore: (label) => { log.push('keep:' + label); if (o.duringKeep) o.duringKeep(doc, o); return o.keep instanceof Error ? Promise.reject(o.keep) : Promise.resolve(o.keep); },
      requestJob: (reason, extra) => { log.push('job:' + (extra && extra.version ? extra.version.kind + ':' + extra.version.label : reason)); return Promise.resolve(null); },
      onSaveState: (cb) => { saveListeners.push(cb); return () => { const i = saveListeners.indexOf(cb); if (i >= 0) saveListeners.splice(i, 1); }; },
    };
    const session = { paperId: 'p', conn: c, db, uid: 'me', name: 'Alex', canEdit: o.canEdit !== false, serverTimestamp: () => 'NOW', afterRestore: () => log.push('after') };
    return { doc, log, session, before: stateOf(doc), o, saveListeners, claimDoc };
  }
  const ask = { target: V, scope: { kind: 'block', id: 'a1' }, what: 'a paragraph of “A”', source: 'version 9' };
  const run = (f, a) => Restore.run(f.session, Object.assign({}, a || ask));

  let f = fake();
  let res = await run(f);
  ok('it runs: saved, claim, catch-up, copy kept, claim again, catch-up again, change, saved, claim let go, version asked', res.ok && res.code === 'done' && eq(f.log, ['flush', 'claim', 'catchUp',
    'keep:Before putting a paragraph of “A” back from version 9', 'claim', 'catchUp', 'after', 'flush', 'claim-done', 'job:restored:Put a paragraph of “A” back from version 9']), canon(f.log));
  ok('…the claim it lets go names the holder and says it is done', f.claimDoc.last && f.claimDoc.last.by === 'me' && f.claimDoc.last.done === true && f.claimDoc.last.name === 'Alex');
  ok('…the paragraph reads as the version had it, and the message names the copy', ser(f.doc).sections[0].children[0].body === 'one' && /kept as version 14/.test(res.message) && res.before.n === 14, res.message);

  f = fake({ keep: { snapshot: 'abc' } });
  res = await run(f);
  ok('a copy kept as a snapshot is said to be one', res.ok && /kept as a snapshot/.test(res.message));

  const stops = [
    ['a reader', { canEdit: false }, 'read-only', []],
    ['a checked-out paper', { locked: true }, 'locked', []],
    ['typing that has not been saved', { saved: 'saving' }, 'unsaved', ['flush']],
    ['a write the server refused', { saved: 'error' }, 'unsaved', ['flush']],
    ['someone else holding the claim', { claimHeldBy: 'maria' }, 'held', ['flush', 'claim', 'claim-read']],
    ['no answer from the server about what is new', { catchUp: false }, 'offline', ['flush', 'claim', 'catchUp', 'claim-done']],
    ['a co-author in the paragraph', { presence: [{ uid: 'x', name: 'Maria', focusBlockId: 'a1' }] }, 'others', ['flush', 'claim', 'catchUp', 'claim-done']],
    ['no copy kept', { keep: new Error('the version could not be written') }, 'no-copy', null],
  ];
  let stopsGood = true;
  for (const [name, over, code, log] of stops) {
    const g = fake(over);
    const out = await run(g);
    const untouched = stateOf(g.doc) === g.before && g.log.indexOf('after') < 0;
    if (out.ok || out.code !== code || !untouched || !out.message || (log && !eq(g.log, log))) { stopsGood = false; console.log('  ' + name + ': ' + canon({ ok: out.ok, code: out.code, log: g.log, untouched })); }
  }
  ok('it stops, saying why, and changes nothing: ' + stops.map((s) => s[0]).join('; '), stopsGood);

  f = fake({ presence: [{ uid: 'x', name: 'Maria', focusBlockId: 'a2' }, { uid: 'me', name: 'Alex', focusBlockId: 'a1', isSelf: true }] });
  res = await run(f);
  ok('a co-author in ANOTHER paragraph, and my own cursor, do not stop it', res.ok);

  f = fake();
  res = await run(f, { target: V, scope: { kind: 'section', id: 'b' }, what: 'the section “B”', source: 'version 9' });
  ok('a section marked complete is not changed, and the message names it', !res.ok && res.code === 'complete' && /“B” is marked complete/.test(res.message) && stateOf(f.doc) === f.before, res.message);
  f = fake();
  res = await run(f, { target: V, scope: { kind: 'paper' }, what: 'the whole paper', source: 'version 9' });
  ok('…nor by a whole-paper restore that would change it', !res.ok && res.code === 'complete' && stateOf(f.doc) === f.before);

  f = fake();
  res = await run(f, { target: NOW, scope: { kind: 'paper' }, what: 'the whole paper', source: 'version 9' });
  ok('nothing to put back: said so, no copy made, the claim let go', !res.ok && res.code === 'nothing' && f.log.every((l) => l.indexOf('keep') !== 0) && f.log[f.log.length - 1] === 'claim-done', canon(f.log));

  // more than one edit can hold: refused before anything changes, and before a copy is made
  const HUGE = clone(V);
  HUGE.sections[0].children[0].body = new Array(90000).fill('gel-word').join(' ');           // about 800 KB
  f = fake();
  res = await run(f, { target: HUGE, scope: { kind: 'block', id: 'a1' }, what: 'a paragraph', source: 'version 9' });
  ok('a restore too large to be written as one edit is not started', !res.ok && res.code === 'too-large' && /a section at a time/.test(res.message) && stateOf(f.doc) === f.before && f.log.every((l) => l.indexOf('keep') !== 0), canon({ code: res.code, log: f.log }));
  const small = Restore.preview({ Y, yDoc: fake().doc }, V, { kind: 'block', id: 'a1' });
  ok('preview says how large the edit would be', small.bytes > 0 && small.bytes < 200, small.bytes);

  f = fake({ ruled: false });
  res = await run(f);
  ok('where the claim’s rule is not deployed yet, the restore runs without it (asked once, not twice)', res.ok && eq(f.log.filter((l) => l.indexOf('claim') === 0), ['claim', 'claim-read']), canon(f.log));

  // the edit has not reached the server when the restore reports: the claim is NOT let go until it has
  let flushes = 0;
  f = fake({ saved: () => (++flushes >= 2 ? 'saving' : 'saved') });
  res = await run(f);
  ok('a restore whose edit is not yet saved says so, and keeps the claim', res.ok && res.code === 'done-unsaved' && /has not reached the lab cloud yet/.test(res.message) && f.log.indexOf('claim-done') < 0 && f.log.every((l) => l.indexOf('job:') !== 0), canon({ code: res.code, log: f.log }));
  f.saveListeners.slice().forEach((cb) => cb({ state: 'saving' }));
  const stillHeld = f.log.indexOf('claim-done') < 0;
  f.saveListeners.slice().forEach((cb) => cb({ state: 'saved' }));
  ok('…and lets it go when the page says the edit is saved, once', stillHeld && f.log.filter((l) => l === 'claim-done').length === 1 && f.saveListeners.length === 0, canon(f.log));
  f = fake({ claimHeldBy: 'maria', claimDone: true });
  res = await run(f);
  ok('(a claim someone else finished does not hold anyone: only the rules not being deployed refuses it then, and the restore runs)', res.ok);

  /* who and what it will not touch: the paragraphs it would REMOVE or REBUILD count, not only the ones it patches */
  const SW = clone(V);
  SW.sections[0].children = [mk('a2', 'two'), mk('a1', 'one'), mk('a9', 'added since')];      // a1 and a2 swapped since the version; a9 is new
  const swapped = (over) => { const g = fake(over); g.doc.transact(() => { const p = g.doc.getMap('paper'); p.get('sections').delete(0, 1); insertSectionAt(p.get('sections'), 0, SW.sections[0]); }); g.before = stateOf(g.doc); return g; };
  const secA = { target: V, scope: { kind: 'section', id: 'a' }, what: 'the section “A”', source: 'version 9' };
  const pv = Restore.preview({ Y, yDoc: swapped().doc }, V, secA.scope);
  const rebuiltId = pv.blocks.moved[0];
  ok('(putting that section back moves one paragraph, which is removed and built again, and removes the new one)', pv.blocks.moved.length === 1 && eq(pv.blocks.removed, ['a9']) && pv.blocks.patched.length === 0, canon(pv.blocks));
  f = swapped({ presence: [{ uid: 'x', name: 'Maria', focusBlockId: rebuiltId }] });
  res = await run(f, secA);
  ok('a co-author in a paragraph the restore would MOVE (remove and build again) stops it', !res.ok && res.code === 'others' && stateOf(f.doc) === f.before, canon({ code: res.code }));
  f = swapped({ presence: [{ uid: 'x', name: 'Maria', focusBlockId: 'a9' }] });
  res = await run(f, secA);
  ok('a co-author in a paragraph the restore would REMOVE stops it', !res.ok && res.code === 'others' && stateOf(f.doc) === f.before, canon({ code: res.code }));
  // section b is complete. Restoring a must not take a paragraph out of it…
  const TAKE = clone(V);                              // the version had b1 in section a
  TAKE.sections[0].children.push(TAKE.sections[1].children.pop());
  f = fake();
  res = await run(f, { target: TAKE, scope: { kind: 'section', id: 'a' }, what: 'the section “A”', source: 'version 9' });
  ok('a section marked complete does not lose a paragraph to the restore of another section', !res.ok && res.code === 'complete' && /“B”/.test(res.message) && stateOf(f.doc) === f.before, canon({ code: res.code, m: res.message }));
  // …nor may a whole-paper restore remove it, or put a paragraph into it without changing any
  const NOB = clone(NOW); NOB.sections.pop();
  f = fake();
  res = await run(f, { target: NOB, scope: { kind: 'paper' }, what: 'the whole paper', source: 'version 9' });
  ok('…is not removed by a whole-paper restore', !res.ok && res.code === 'complete' && stateOf(f.doc) === f.before, canon({ code: res.code }));
  const ADD = clone(NOW); ADD.sections[1].children.push(mk('b2', 'one more'));
  f = fake();
  res = await run(f, { target: ADD, scope: { kind: 'paper' }, what: 'the whole paper', source: 'version 9' });
  ok('…and gets no paragraph added by one', !res.ok && res.code === 'complete' && stateOf(f.doc) === f.before, canon({ code: res.code }));
  const LESS = clone(NOW); LESS.sections[1].children = [];
  f = fake();
  res = await run(f, { target: LESS, scope: { kind: 'section', id: 'b' }, what: 'the section “B”', source: 'version 9' });
  ok('…and loses none to its own restore, when removing one is all the restore would do', !res.ok && res.code === 'complete' && stateOf(f.doc) === f.before, canon({ code: res.code }));

  f = fake({ claimHangs: true });
  const t0 = Date.now();
  // (the 10 s wait is the real one; shortened here by racing it)
  res = await Promise.race([run(f), new Promise((r) => setTimeout(() => r({ pending: true }), 300))]);
  ok('a claim the server never answers leaves the paper untouched while it waits', res.pending === true && stateOf(f.doc) === f.before && Date.now() - t0 < 2000);

  // a co-author's edit to ANOTHER paragraph that arrives while the copy is being kept: the restore does not touch it
  f = fake({ duringKeep: (doc) => { const b = doc.getMap('paper').get('sections').get(0).get('children').get(1).get('body'); b.insert(b.length, ' and more'); } });
  res = await run(f);
  const after = ser(f.doc);
  ok('an edit to another paragraph that arrives while the copy is kept is left alone, and the copy is kept once', res.ok && after.sections[0].children[0].body === 'one' && after.sections[0].children[1].body === 'two and more'
    && f.log.filter((l) => l.indexOf('keep') === 0).length === 1, canon(f.log));
  // …to the paragraph BEING PUT BACK: the copy just made does not hold it, and the restore is about to take it away.
  // The copy is kept again, so that it does.
  let arrivals = 0;
  f = fake({ duringKeep: (doc) => { if (arrivals++ === 0) { const b = doc.getMap('paper').get('sections').get(0).get('children').get(0).get('body'); b.insert(b.length, ' A sentence that arrived just then.'); } } });
  res = await run(f);
  ok('a sentence that arrives IN the paragraph being put back while the copy is kept: the copy is kept again before it is taken away',
    res.ok && f.log.filter((l) => l.indexOf('keep') === 0).length === 2 && ser(f.doc).sections[0].children[0].body === 'one', canon(f.log));
  // …and if it keeps changing, the restore gives up with the paper untouched by it
  f = fake({ duringKeep: (doc) => { const b = doc.getMap('paper').get('sections').get(0).get('children').get(0).get('body'); b.insert(b.length, ' more'); } });
  res = await run(f);
  ok('…if that paragraph changes every time a copy is kept, the restore stops after three copies and takes nothing away', !res.ok && res.code === 'changed' && f.log.filter((l) => l.indexOf('keep') === 0).length === 3
    && ser(f.doc).sections[0].children[0].body === 'one, changed more more more' && f.log[f.log.length - 1] === 'claim-done' && f.log.indexOf('after') < 0, canon({ code: res.code, body: ser(f.doc).sections[0].children[0].body, log: f.log }));
  // a paragraph ADDED to the section being put back while the copy is kept would be removed: same rule
  let added = 0;
  f = fake({ duringKeep: (doc) => { if (added++ === 0) doc.transact(() => insertBlockAt(doc.getMap('paper').get('sections').get(0).get('children'), 2, mk('a-new', 'written just then'))); } });
  res = await run(f, { target: V, scope: { kind: 'section', id: 'a' }, what: 'the section “A”', source: 'version 9' });
  ok('a paragraph added to the section while the copy is kept: the copy is kept again before the paragraph is removed', res.ok && f.log.filter((l) => l.indexOf('keep') === 0).length === 2 && eq(ser(f.doc).sections[0].children.map((b) => b.id), ['a1', 'a2']), canon(f.log));
  // …and a co-author who steps into the paragraph in that time stops it, with the copy already made
  f = fake({ duringKeep: (doc, o) => { o.presence.push({ uid: 'x', name: 'Maria', focusBlockId: 'a1' }); } });
  res = await run(f);
  ok('a co-author who starts typing in it while the copy is kept stops the restore', !res.ok && res.code === 'others' && stateOf(f.doc) === f.before && res.before && res.before.n === 14);
  // …and the part having been put back by someone else in that time means there is nothing left to do
  f = fake({ duringKeep: (doc) => { Restore.apply({ Y, yDoc: doc }, V, { kind: 'block', id: 'a1' }, { origin: 'remote' }); } });
  res = await run(f);
  ok('if it reads as the version by the time the copy is kept, nothing is inserted a second time', !res.ok && res.code === 'nothing' && ser(f.doc).sections[0].children[0].body === 'one');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
