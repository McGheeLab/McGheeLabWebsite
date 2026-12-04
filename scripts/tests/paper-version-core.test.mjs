/* paper-version-core.test.mjs — V4.121: what a version is and how two are compared.
 *
 * Pure Node, no emulator. Loads rm/js/paper-version-core.js verbatim.
 *   node scripts/tests/paper-version-core.test.mjs
 *
 * What it pins:
 *   1. the copies the Cloud Functions run (functions/shared/) are byte for byte the page's files;
 *   2. canonical(): the same value gives the same string, whatever order its keys were written in;
 *   3. tokens(): a citation, a reference, a value, a footnote and $…$ are each ONE token;
 *   4. diffTokens(): the old text is exactly "what is kept plus what is deleted", the new text "what is kept plus
 *      what is inserted", for 400 random pairs; a rewrite reads as one deletion and one insertion;
 *   5. changeList(): from two indexes alone: changed, added, removed, moved (to another section, or within one),
 *      a move is not a change, a duplicated id does not confuse it;
 *   6. compare(): the readable form: word-level parts, a split and a join recognised, a table's cells and a
 *      figure's caption, the libraries, the title; sections known only by their index stay closed.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(ROOT + 'rm/js/paper-version-core.js', 'utf8'), ctx);
const C = ctx.window.PaperVersionCore;
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 32);

let pass = 0, fail = 0;
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); fail++; }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
const J = (v) => JSON.parse(JSON.stringify(v));

console.log('\n── the copies the Cloud Functions run ──');
{
  let out = '', code = 0;
  try { out = execFileSync('node', [ROOT + 'scripts/sync_functions_shared.mjs', '--check'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { code = e.status || 1; out = String(e.stderr || e.stdout || e); }
  truthy('functions/shared/ holds the page\'s files, byte for byte', code === 0, out.trim());
}

console.log('\n── canonical ──');
eq('key order does not matter', C.canonical({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } }), C.canonical({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
truthy('array order does', C.canonical([1, 2]) !== C.canonical([2, 1]));
eq('an undefined field is as if absent', C.canonical({ a: 1, b: undefined }), C.canonical({ a: 1 }));

console.log('\n── tokens ──');
{
  const t = C.tokens('Gels reached 30 kPa [@smith2020; @lee2021] (Fig. [!fig:f2a]) at $T_g = 37.5$ [!val:tg][^see the note [1] below].');
  for (const whole of ['[@smith2020; @lee2021]', '[!fig:f2a]', '$T_g = 37.5$', '[!val:tg]', '[^see the note [1] below]']) truthy('one token: ' + whole, t.indexOf(whole) >= 0, JSON.stringify(t));
  eq('nothing is lost or added', t.join(''), 'Gels reached 30 kPa [@smith2020; @lee2021] (Fig. [!fig:f2a]) at $T_g = 37.5$ [!val:tg][^see the note [1] below].');
  eq('an unclosed $ or [ is plain text', C.tokens('costs $5 and [@oops').join(''), 'costs $5 and [@oops');
  const t0 = Date.now(); const many = new Array(60001).join('[@ '); const tk = C.tokens(many);
  truthy('60,000 unclosed brackets do not stall it', tk.join('') === many && Date.now() - t0 < 4000, (Date.now() - t0) + ' ms');
}

console.log('\n── diffTokens ──');
{
  const words = ['gel', 'cells', 'spread', '30', 'kPa', '[@a2020]', '[!fig:f1]', '$x^2$', 'after', 'the', 'and', 'stiffness', '[^note]', 'within', '4', 'h', ',', '.'];
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const sentence = () => { const n = 3 + Math.floor(rnd() * 25); const w = []; for (let i = 0; i < n; i++) w.push(words[Math.floor(rnd() * words.length)]); return w.join(' '); };
  const mutate = (s) => { const w = s.split(' '); const k = 1 + Math.floor(rnd() * 5); for (let i = 0; i < k; i++) { const at = Math.floor(rnd() * (w.length + 1)); const r = rnd(); if (r < 0.4) w.splice(at, 0, words[Math.floor(rnd() * words.length)]); else if (r < 0.7 && w.length > 1) w.splice(Math.min(at, w.length - 1), 1); else w[Math.min(at, w.length - 1)] = words[Math.floor(rnd() * words.length)]; } return w.join(' '); };
  let wrong = 0, split = 0;
  for (let i = 0; i < 400; i++) {
    const a = sentence(), b = rnd() < 0.15 ? sentence() : mutate(a);
    const r = C.diffTokens(a, b);
    if (r.filter((x) => x.t !== 'ins').map((x) => x.s).join('') !== a || r.filter((x) => x.t !== 'del').map((x) => x.s).join('') !== b) wrong++;
    // a token is never cut: every special token of either text appears whole inside one run
    for (const tok of C.tokens(a).concat(C.tokens(b))) if (/^(\[[@!^]|\$)/.test(tok) && !r.some((x) => x.s.indexOf(tok) >= 0)) split++;
  }
  eq('400 random pairs: kept + deleted is the old text, kept + inserted is the new', wrong, 0);
  eq('…and no citation, reference or formula is ever cut', split, 0);
  eq('a changed number', J(C.diffTokens('reached 30 kPa', 'reached 32 kPa')), [{ t: 'eq', s: 'reached ' }, { t: 'del', s: '30' }, { t: 'ins', s: '32' }, { t: 'eq', s: ' kPa' }]);
  eq('a rewritten phrase is one deletion and one insertion', J(C.diffTokens('the old slow method works', 'the new fast way works')).map((x) => x.t).join(','), 'eq,del,ins,eq');
  eq('a citation added to a group replaces the group as a whole', J(C.diffTokens('as shown [@a2020].', 'as shown [@a2020; @b2021].')).filter((x) => x.t !== 'eq'), [{ t: 'del', s: '[@a2020]' }, { t: 'ins', s: '[@a2020; @b2021]' }]);
  eq('equal texts', J(C.diffTokens('same', 'same')), [{ t: 'eq', s: 'same' }]);
  const big = (n, w) => new Array(n).fill(w).join(' ');
  const r = C.diffTokens(big(2500, 'a'), big(2500, 'b'));
  truthy('two long texts with nothing in common: all deleted, all inserted, quickly', r.length === 2 && r[0].t === 'del' && r[1].t === 'ins');
}

const blk = (id, body, extra) => Object.assign({ id, kind: 'paragraph', status: 'draft', skeleton: '', skeleton_items: [], body, attrs: {} }, extra || {});
const sec = (id, label, children, extra) => Object.assign({ id, kind: 'section', label, order: 0, status: 'draft', children }, extra || {});
const paper = (sections, extra) => Object.assign({ title: 'Gels', sections, equation_library: [], value_library: [], figure_unplaced: [], table_unplaced: [] }, extra || {});

console.log('\n── changeList (from two indexes, no content) ──');
{
  const A = paper([sec('s1', 'Introduction', [blk('p1', 'Alpha beta.'), blk('p2', 'Second.'), blk('p5', 'Fifth.')]), sec('s2', 'Methods', [blk('p3', 'To remove.')])]);
  const B = paper([sec('s1', 'Background', [blk('p5', 'Fifth.'), blk('p1', 'Alpha beta gamma.')]), sec('s2', 'Methods', [blk('p2', 'Second.'), blk('p4', 'New one.')], { status: 'complete' })],
    { equation_library: [{ id: 'e1', name: 'Hooke', latex: 'F=kx', type: 'display' }], title: 'Gels, revised' });
  const ia = C.index(A, sha), ib = C.index(B, sha);
  const stored = J(Object.assign({}, ia, { sections: ia.sections.map((s) => Object.assign({}, s, { blocks: s.blocks.map((b) => ({ i: b[0], h: b[1], k: b[2] })) })) }));   // as a version document holds it
  const cl = C.changeList(stored, ib);
  const of = (id) => cl.list.filter((e) => e.b === id).map((e) => e.t + (e.from ? ' from ' + e.from : ''));
  eq('p1 changed', of('p1'), ['changed']);
  eq('p2 moved to another section, and is NOT counted as changed', of('p2'), ['moved from s1']);
  eq('p3 removed', of('p3'), ['removed']);
  eq('p4 added', of('p4'), ['added']);
  const W1 = paper([sec('s1', 'I', [blk('a', 'one'), blk('b', 'two'), blk('c', 'three')])]), W2 = paper([sec('s1', 'I', [blk('c', 'three'), blk('a', 'one'), blk('b', 'two')])]);
  eq('a paragraph moved within its section (nothing else changed) is the one reported', C.changeList(C.index(W1, sha), C.index(W2, sha)).list.map((e) => e.b + ':' + e.t), ['c:moved']);
  const X1 = paper([sec('s1', 'I', [blk('p1', 'x')])]), X2 = paper([sec('s1', 'I', [blk('p1', 'x'), blk('constructor', 'new'), blk('__proto__', 'new too')]), sec('toString', 'T', [])]);
  eq('ids that are also the names of built-in properties are ordinary ids', [C.changeList(C.index(X1, sha), C.index(X2, sha)).list.map((e) => e.b + ':' + e.t), C.changeList(C.index(X1, sha), C.index(X2, sha)).secs.map((e) => e.s + ':' + e.t), C.compare(X1, X2).count.added], [['constructor:added', '__proto__:added'], ['toString:added'], 2]);
  eq('the counts', [cl.count.changed, cl.count.added, cl.count.removed], [1, 1, 1]);
  eq('the sections: one renamed, one with a new status', cl.secs.map((e) => e.s + ' ' + e.t).sort(), ['s1 renamed', 's2 status']);
  eq('the equation library changed; the title changed', [cl.libs, cl.title], [['equation_library'], true]);
  eq('words, net', cl.words, C.index(B, sha).words - C.index(A, sha).words);
  eq('nothing changed: an empty list', (() => { const x = C.changeList(ia, C.index(J(A), sha)); return [x.list.length, x.secs.length, x.libs.length, x.title]; })(), [0, 0, 0, false]);
  eq('the content key is equal for equal content, different otherwise', [C.contentKey(ia) === C.contentKey(C.index(J(A), sha)), C.contentKey(ia) === C.contentKey(ib)], [true, false]);
  // an id that occurs twice (two people moved one paragraph at once)
  const D1 = paper([sec('s1', 'I', [blk('p1', 'one'), blk('p1', 'one')])]), D2 = paper([sec('s1', 'I', [blk('p1', 'one'), blk('p1', 'one, edited')])]);
  eq('a duplicated id: only the copy that changed is reported', C.changeList(C.index(D1, sha), C.index(D2, sha)).list.map((e) => e.t), ['changed']);
}

console.log('\n── compare (for a reader) ──');
{
  const A = paper([
    sec('s1', 'Introduction', [blk('p1', 'Gels reached 30 kPa after 10 min.'), blk('p2', 'Cells spread within 4 h. They then migrate.'), blk('p6', 'One half.'), blk('p7', 'Other half.')]),
    sec('s2', 'Methods', [blk('p3', 'To remove entirely.'), blk('t1', '', { kind: 'table', attrs: { caption: { __ytype: 'text', value: 'Stiffness by condition' }, cells: { __ytype: 'map', entries: { '0-0': { __ytype: 'text', value: 'A' }, '1-1': { __ytype: 'text', value: '30' } } }, rows: 2 } })]),
    sec('s3', 'Discussion', [blk('p9', 'Untouched.')]),
  ], { value_library: [{ id: 'v1', key: 'Tg', value: '37.5', unit: '°C' }] });
  const B = paper([
    sec('s1', 'Introduction', [blk('p1', 'Gels reached 32 kPa after 10 min.'), blk('p2', 'Cells spread within 4 h.'), blk('p2b', 'They then migrate.'), blk('p6', 'One half. Other half.')]),
    sec('s2', 'Methods', [blk('t1', '', { kind: 'table', attrs: { caption: { __ytype: 'text', value: 'Stiffness by condition and day' }, cells: { __ytype: 'map', entries: { '0-0': { __ytype: 'text', value: 'A' }, '1-1': { __ytype: 'text', value: '32' } } }, rows: 3 } }), blk('p8', 'A new paragraph of five words.')]),
    sec('s3', 'Discussion', [blk('p9', 'Untouched.')]),
  ], { value_library: [{ id: 'v1', key: 'Tg', value: '38.1', unit: '°C' }], title: 'Gels, revised' });
  const r = C.compare(A, B);
  const find = (id) => { for (const s of r.sections) for (const b of s.blocks) if (b.id === id) return b; return null; };
  eq('p1: changed, with the number marked', [find('p1').state, J(find('p1').parts[0].runs).filter((x) => x.t !== 'eq')], ['changed', [{ t: 'del', s: '30' }, { t: 'ins', s: '32' }]]);
  eq('p2 split in two is recognised: neither half reads as rewritten', [find('p2').state, find('p2b').state, find('p2b').note], ['same', 'split', 'Split from the paragraph above']);
  eq('p6 and p7 joined are recognised', [find('p6').state, find('p7').state], ['same', 'merged']);
  eq('p3 removed, p8 added', [find('p3').state, find('p8').state], ['removed', 'added']);
  const t1 = find('t1');
  eq('the table: its caption word by word', J(t1.parts.find((p) => p.field === 'attr:caption').runs).filter((x) => x.t !== 'eq'), [{ t: 'ins', s: ' and day' }]);
  eq('…its changed cell as was / now', (() => { const p = t1.parts.find((q) => q.field === 'attr:cells:1-1'); return [p.label, p.was, p.now]; })(), ['Cells row 2, column 2', '30', '32']);
  eq('…and a setting', (() => { const p = t1.parts.find((q) => q.field === 'attr:rows'); return [p.was, p.now]; })(), ['2', '3']);
  eq('the untouched section is "same"', r.sections.find((s) => s.id === 's3').state, 'same');
  eq('the value library: was, now', (() => { const e = r.libs[0].entries[0]; return [r.libs[0].label, e.name, e.state, e.was, e.now]; })(), ['Values', 'Tg', 'changed', '37.5 °C', '38.1 °C']);
  eq('the title', J(r.title), { was: 'Gels', now: 'Gels, revised' });
  eq('counts: 2 changed (p1 and the table), 1 added, 1 removed', [r.count.changed, r.count.added, r.count.removed], [2, 1, 1]);
  truthy('words added and removed are counted from the marks', r.count.wordsAdded >= 6 && r.count.wordsRemoved >= 3, JSON.stringify(r.count));

  // a paragraph moved to another section
  const M1 = paper([sec('s1', 'Introduction', [blk('p1', 'Stays.'), blk('p2', 'Travels.')]), sec('s2', 'Methods', [blk('p3', 'Here.')])]);
  const M2 = paper([sec('s1', 'Introduction', [blk('p1', 'Stays.')]), sec('s2', 'Methods', [blk('p3', 'Here.'), blk('p2', 'Travels.')])]);
  const m = C.compare(M1, M2);
  const inS1 = m.sections[0].blocks.find((b) => b.id === 'p2'), inS2 = m.sections[1].blocks.find((b) => b.id === 'p2');
  eq('a paragraph moved to another section: shown at its new place, a marker at the old, not as rewritten', [inS2.state, inS2.note, inS2.parts.length, inS1.state, inS1.note], ['moved', 'Moved from Introduction', 0, 'moved-away', 'Moved to Methods']);
  eq('…counted once, as a move', [m.count.moved, m.count.changed, m.count.added, m.count.removed], [1, 0, 0, 0]);

  // sections removed and added
  const S = C.compare(paper([sec('s1', 'Introduction', [blk('p1', 'x')]), sec('s2', 'Old part', [blk('p2', 'y z')])]), paper([sec('s1', 'Introduction', [blk('p1', 'x')]), sec('s9', 'New part', [blk('p3', 'a b c')])]));
  eq('a section removed and one added', S.sections.map((s) => s.label + ':' + s.state), ['Introduction:same', 'Old part:removed', 'New part:added']);

  // a version read back with only the sections that differ: the rest are known by their index alone
  const ia = C.index(A, sha), ib = C.index(B, sha);
  const asStored = (idx, content) => ({ title: content.title, sections: idx.sections.map((s) => Object.assign({}, s, { blocks: s.blocks.map((b) => ({ i: b[0], h: b[1], k: b[2] })) })), libs: idx.libs });
  const blobsA = {}, blobsB = {};
  ia.sections.forEach((s, i) => { if (s.hash !== ib.sections[i].hash) { blobsA[s.hash] = A.sections[i]; blobsB[ib.sections[i].hash] = B.sections[i]; } });
  blobsA[ia.libs.value_library] = A.value_library; blobsB[ib.libs.value_library] = B.value_library;
  const part = C.compare(C.fromVersion(asStored(ia, A), blobsA), C.fromVersion(asStored(ib, B), blobsB));
  eq('fetched in part, it compares the same', [part.count, part.sections.map((s) => s.state), part.libs.length], [r.count, r.sections.map((s) => s.state), 1].map(J));
  truthy('…and the section that was not fetched is closed, not empty', part.sections[2].light === true && part.sections[2].blocks.length === 0);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
