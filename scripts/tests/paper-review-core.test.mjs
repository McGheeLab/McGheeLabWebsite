/* paper-review-core.test.mjs — V4.123 (suggestions and comments that stay on their text)
 *
 *   node scripts/tests/paper-review-core.test.mjs          (SEEDS=3000 by default)
 *
 * rm/js/paper-review-core.js works out what a suggestion changes, takes the
 * chosen changes into a paragraph that may have moved on since, and finds
 * where a comment's quoted text is now. This file checks, against random
 * paragraphs edited the way people edit them:
 *
 *   - the changes of a suggestion rebuild it exactly, and never split a citation, formula or footnote
 *   - taken into the paragraph it was written against, a suggestion gives exactly the suggested text;
 *     some of its changes give exactly those
 *   - taken into a paragraph that others changed ELSEWHERE since, every word the others wrote stays and
 *     every change of the suggestion lands; where they changed the SAME words, the change is not applied
 *     and is reported with all three readings
 *   - the patch to a Y.Text makes it read the target and merges with typing at the same moment
 *   - a comment's quote is found again after the text around it changes, the right one of several
 *     identical quotes is chosen by the words either side, and an edited quote is found between them
 *
 * Pure node: nothing here touches Firestore. REVIEW_JS=<file> runs the checks against another copy.
 */

import fs from 'fs';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Y = require('../../functions/node_modules/yjs');

const win = {};
for (const f of ['rm/js/paper-version-core.js', process.env.REVIEW_JS || 'rm/js/paper-review-core.js']) {
  new Function('window', fs.readFileSync(f, 'utf8') + '\n//# sourceURL=' + f).call(win, win);
}
const Core = win.PaperVersionCore, R = win.PaperReviewCore;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++;
  console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 1200) : ''));
}
function section(name) { console.log(name); }

/* ── random paragraphs ── */
let seed = 1;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
const WORDS = ['gel', 'cells', 'the', 'stiffness', 'reached', 'kPa', 'after', '10', 'min', 'of', 'exposure', 'and', 'spread',
  'within', 'hours', 'we', 'found', 'that', 'migration', 'was', 'faster', 'on', 'soft', 'substrates', 'than', 'stiff', 'ones'];
const TOKENS = ['[@smith2024]', '[@lee2023; @kim2022]', '$E = 3G$', '[!fig:gel]', '[^measured twice]', '[!val:tg]', '[!eqr:hooke]'];
const PUNCT = [',', '.', ';', ' (', ')', ':'];
function phrase(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.1) out.push(pick(TOKENS));
    else if (r < 0.18) out.push(pick(WORDS) + pick(PUNCT));
    else out.push(pick(WORDS));
  }
  return out.join(' ');
}
/* Edit a paragraph inside [lo, hi) of its tokens only (so two people can be made to edit different places). */
function edit(text, lo, hi, nEdits) {
  const t = Core.tokens(text);
  hi = Math.min(hi, t.length);
  for (let k = 0; k < nEdits; k++) {
    if (hi <= lo) break;
    const i = lo + Math.floor(rnd() * (hi - lo));
    const r = rnd();
    if (r < 0.35) t[i] = pick(WORDS);
    else if (r < 0.6) { t.splice(i, 0, ' ' + phrase(1 + Math.floor(rnd() * 3)) + ' '); hi++; }
    else if (r < 0.8 && t.length > 2) { t.splice(i, 1); hi--; }
    else t[i] = pick(TOKENS);
  }
  return t.join('');
}
function splitsToken(text, list) {
  /* every change boundary must fall on a token boundary of the base */
  const bounds = new Set([0]);
  let p = 0;
  Core.tokens(text).forEach((s) => { p += s.length; bounds.add(p); });
  return list.some((c) => !bounds.has(c.from) || !bounds.has(c.to));
}

const SEEDS = parseInt(process.env.SEEDS || '3000', 10);

section('1. the changes of a suggestion rebuild it, on token boundaries');
{
  let bad = 0, split = 0, first = '';
  for (let s = 1; s <= SEEDS; s++) {
    seed = s;
    const base = phrase(5 + Math.floor(rnd() * 60));
    const sug = edit(base, 0, 9999, 1 + Math.floor(rnd() * 8));
    const ch = R.changes(base, sug);
    if (R.apply(base, ch) !== sug) { bad++; if (!first) first = JSON.stringify({ base, sug, ch }); }
    if (splitsToken(base, ch)) split++;
  }
  ok('apply(base, changes(base, s)) === s for ' + SEEDS + ' paragraphs', bad === 0, first);
  ok('no change starts or ends inside a citation, formula or footnote', split === 0, split + ' split');
  ok('nothing changed is no change', R.changes('same text', 'same text').length === 0);
  const ch = R.changes('Gels reached 30 kPa after 10 min.', 'Gels reached 32 kPa after 12 min.');
  ok('two separate edits are two changes', ch.length === 2, JSON.stringify(ch));
  const end = R.changes('cells spread within four hours.', 'cells spread within four hours. Then they stopped.');
  ok('a sentence added at the end comes after the full stop, as one change', end.length === 1 && end[0].from === 31 && end[0].ins === ' Then they stopped.', JSON.stringify(end));
  const dup = R.changes('a b. c', 'a b. b. c');
  ok('a repeated phrase is drawn where it was added last', dup.length === 1 && R.apply('a b. c', dup) === 'a b. b. c', JSON.stringify(dup));
  const ph = R.changes('cells spread very fast here', 'cells moved quite slowly here');
  ok('a rewritten phrase is one change, not one per word', ph.length === 1, JSON.stringify(ph));
}

section('2. into the paragraph it was written against');
{
  let bad = 0, badSub = 0, first = '';
  for (let s = 1; s <= SEEDS; s++) {
    seed = 10000 + s;
    const base = phrase(5 + Math.floor(rnd() * 50));
    const sug = edit(base, 0, 9999, 1 + Math.floor(rnd() * 6));
    const m = R.merge(base, base, sug, null);
    if (m.text !== sug || m.conflicts.length) { bad++; if (!first) first = JSON.stringify({ base, sug, m }); }
    const all = R.changes(base, sug);
    const take = all.filter(() => rnd() < 0.5).map((c) => c.id);
    const sub = R.merge(base, base, sug, take);
    const want = R.apply(base, all.filter((c) => take.includes(c.id)));
    if (sub.text !== want || sub.taken.length !== take.length || sub.left.length !== all.length - take.length) badSub++;
  }
  ok('all changes taken give exactly the suggested text', bad === 0, first);
  ok('some changes taken give exactly those', badSub === 0, badSub + ' wrong');
  const none = R.merge('a b c', 'a b c', 'a x c', []);
  ok('no changes taken leaves the paragraph as it is', none.text === 'a b c' && none.left.length === 1);
}

section('3. into a paragraph others changed since');
{
  let lost = 0, missing = 0, wrongC = 0, first = '', n = 0, conflicts = 0;
  for (let s = 1; s <= SEEDS; s++) {
    seed = 20000 + s;
    const base = phrase(20 + Math.floor(rnd() * 50));
    const t = Core.tokens(base).length;
    const cut = Math.floor(t / 2);
    /* the reviewer edits the first half, the authors the second, or the other way round */
    const flip = rnd() < 0.5;
    const sug = flip ? edit(base, cut + 2, t, 1 + Math.floor(rnd() * 4)) : edit(base, 0, cut - 2, 1 + Math.floor(rnd() * 4));
    const cur = flip ? edit(base, 0, cut - 2, 1 + Math.floor(rnd() * 4)) : edit(base, cut + 2, t, 1 + Math.floor(rnd() * 4));
    const m = R.merge(base, cur, sug, null);
    const A = R.changes(base, cur), S = R.changes(base, sug);
    n++;
    if (m.conflicts.length) { conflicts++; continue; }   // a diff may still line the two up at one point; checked below
    /* the result is base with both sets of changes, so: everything the authors wrote is there, and every
     * change of the suggestion */
    if (R.apply(base, A.concat(S)) !== m.text) { lost++; if (!first) first = JSON.stringify({ base, cur, sug, text: m.text }); }
    if (m.taken.length + m.already.length !== S.length) missing++;
  }
  console.log("   (" + (n - conflicts) + " of " + n + " merged cleanly)");
  ok('changes in different places: both kept', lost === 0, first);
  ok('changes in different places: every change of the suggestion taken', missing === 0, missing + ' short');
  ok('most edits in different halves do not clash', conflicts < n * 0.05, conflicts + ' of ' + n);

  /* the same words changed by both */
  const base = 'Gels reached 30 kPa after 10 min of exposure.';
  const cur = 'Gels reached 31 kPa after 10 min of exposure.';
  const sug = 'Gels reached 32 kPa after 12 min of exposure.';
  const m = R.merge(base, cur, sug, null);
  ok('a clash is not applied, and the rest is', m.text === 'Gels reached 31 kPa after 12 min of exposure.', m.text);
  ok('a clash is reported with all three readings', m.conflicts.length === 1 &&
     m.conflicts[0].base === '30' && m.conflicts[0].current === '31' && m.conflicts[0].suggested === '32', JSON.stringify(m.conflicts));
  const same = R.merge(base, sug, sug, null);
  ok('a change the paragraph already has counts as taken, not as a clash', same.text === sug && same.already.length === 2 && !same.conflicts.length, JSON.stringify(same));
  const tail = R.merge('Cells spread.', 'Cells spread. One more.', 'Cells spread. Another.', null);
  ok('two sentences added at the end of a paragraph clash (their order would be a guess)', tail.conflicts.length === 1 && tail.text === 'Cells spread. One more.', JSON.stringify(tail));
  const two = R.merge('a b', 'a X b', 'a Y b', null);
  ok('two insertions at one point clash', two.conflicts.length === 1 && two.text === 'a X b', JSON.stringify(two));
  const wrongC2 = [];
  for (let s = 1; s <= 500; s++) {
    seed = 40000 + s;
    const b = phrase(10 + Math.floor(rnd() * 30));
    const c = edit(b, 0, 9999, 3), g = edit(b, 0, 9999, 3);
    let mm;
    try { mm = R.merge(b, c, g, null); } catch (e) { wrongC2.push(String(e)); continue; }
    /* whatever clashes, the authors' text is never lost: undoing the taken changes gives `cur` back */
    const S = R.changes(b, g).filter((x) => mm.taken.includes(x.id));
    if (R.apply(b, R.changes(b, c).concat(S)) !== mm.text) wrongC2.push(JSON.stringify({ b, c, g }));
  }
  ok('edits anywhere (500): never throws, and the result is the paragraph now plus the changes taken', wrongC2.length === 0, wrongC2[0]);
  void wrongC;
}

section('4. into a Y.Text, while someone types');
{
  let bad = 0, merged = 0, first = '';
  for (let s = 1; s <= 400; s++) {
    seed = 50000 + s;
    const base = phrase(20 + Math.floor(rnd() * 30));
    const target = edit(base, 0, 9999, 3);
    const a = new Y.Doc(), b = new Y.Doc();
    a.getText('t').insert(0, base);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    a.transact(() => R.patchText(a.getText('t'), target), 'suggestion');
    if (a.getText('t').toString() !== target) { bad++; if (!first) first = JSON.stringify({ base, target, got: a.getText('t').toString() }); }
    /* a co-author types a marker at the very end at the same moment */
    b.getText('t').insert(b.getText('t').length, ' ZZQ');
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    if (a.getText('t').toString() === b.getText('t').toString() && a.getText('t').toString().includes('ZZQ')) merged++;
  }
  ok('the Y.Text reads the target', bad === 0, first);
  ok('typing at the same moment is kept (400 of 400)', merged === 400, merged);
  const d = new Y.Doc(); d.getText('t').insert(0, 'one two three four five');
  let ops = 0;
  d.on('update', () => ops++);
  d.transact(() => R.patchText(d.getText('t'), 'one two THREE four five'));
  ok('one word changed is one small edit', d.getText('t').toString() === 'one two THREE four five' && ops === 1);
  ok('nothing to change is no edit', R.patchText(d.getText('t'), 'one two THREE four five') === false);
}

section('5. a comment\'s text, found again');
{
  const src = 'Cells on soft gels spread slowly [@smith2024]. Cells on stiff gels spread fast. Cells on soft gels died.';
  const i = src.indexOf('spread fast');
  const an = R.anchorFor(src, i, i + 'spread fast'.length);
  ok('the anchor keeps the quote and the text either side', an.quote === 'spread fast' && an.prefix.endsWith('stiff gels ') && an.suffix.startsWith('.'));
  const edited = 'A new first sentence. ' + src.replace('[@smith2024]', '[@smith2024; @lee2023]');
  const at = R.locate(edited, an);
  ok('found after text above it changed', at && edited.slice(at.start, at.end) === 'spread fast' && at.how === 'exact', JSON.stringify(at));
  /* "soft gels" occurs twice: the second is meant */
  const j = src.lastIndexOf('soft gels');
  const an2 = R.anchorFor(src, j, j + 9);
  const moved = 'Intro. ' + src;
  const at2 = R.locate(moved, an2);
  ok('of two identical quotes, the one with the same words either side', at2 && at2.start === moved.lastIndexOf('soft gels'), JSON.stringify(at2));
  /* the quote itself rewritten */
  const rew = src.replace('spread fast', 'spread very quickly');
  const at3 = R.locate(rew, an);
  ok('an edited quote is found between the words either side of it', at3 && rew.slice(at3.start, at3.end) === 'spread very quickly' && at3.how === 'between', JSON.stringify(at3));
  const gone = 'Something else entirely, with nothing of the old sentence.';
  ok('a quote whose text is gone is not placed anywhere', R.locate(gone, an) === null);
  /* a comment from before V4.123: drawn text, source offsets */
  const old = { text: 'spread fast', start: i, end: i + 11 };
  const at4 = R.locate('Intro. ' + src, old);
  ok('an older comment is found by its drawn text', at4 && at4.start === i + 7, JSON.stringify(at4));
  const chip = { text: 'Smith 2024', start: src.indexOf('[@'), end: src.indexOf('[@') + 12 };
  const at5 = R.locate(src, chip);
  ok('an older comment over a citation keeps its offsets', at5 && at5.how === 'offsets' && at5.start === chip.start, JSON.stringify(at5));
  ok('an older comment past the end of a shortened paragraph is not placed', R.locate('short', chip) === null);
  /* many random paragraphs: a quote with nothing changed around it is always found where it was */
  let miss = 0;
  for (let s = 1; s <= SEEDS; s++) {
    seed = 60000 + s;
    const p = phrase(20 + Math.floor(rnd() * 40));
    const a = Math.floor(rnd() * (p.length - 10)), b = a + 1 + Math.floor(rnd() * 9);
    const anc = R.anchorFor(p, a, b);
    const r = R.locate(p, anc);
    if (!r || r.start !== a || r.end !== b) miss++;
  }
  ok('an unchanged paragraph: every quote found where it was (' + SEEDS + ')', miss === 0, miss + ' missed');
}

section('6. the same edit lined up two ways is not put in twice (V4.123 review)');
{
  /* Each: the paragraph as it was, the paragraph after one edit (by hand, or an accepted suggestion), and a
   * suggestion written against the first that holds the same edit lined up another way. The merge must not
   * double a word: it either knows the edit is in, or shows the clash. */
  const CASES = [
    ['We saw that cells spread on gel.', 'We saw that the cells spread on gel.', 'We saw the cells spread on gel.'],
    ['Cells on soft gel spread faster than cells on glass.', 'Cells on the soft gel spread faster than cells on glass.', 'Cells the soft gel spread faster than cells on glass.'],
    ['cells on the soft gel spread within hours.', 'all cells on the soft gel spread within hours.', 'all cells the soft gel spread within hours.'],
  ];
  CASES.forEach(([base, cur, sug]) => {
    const m = R.merge(base, cur, sug, null);
    const doubled = /\b(\w+) \1\b/.test(m.text) && !/\b(\w+) \1\b/.test(cur) && !/\b(\w+) \1\b/.test(sug);
    ok('no doubled word: ' + JSON.stringify(sug), !doubled && (m.conflicts.length > 0 || m.text === sug), JSON.stringify(m));
  });
  /* one change already in, lined up the same way: it is "already", the other goes in */
  const m2 = R.merge('Most cells migrated to the edge.', 'Most of the cells migrated to the edge.', 'Most of the cells moved to the edge.', null);
  ok('a change already in is counted as in, and the rest goes in', m2.text === 'Most of the cells moved to the edge.' && m2.already.length === 1 && !m2.conflicts.length, JSON.stringify(m2));

  /* random: the paragraph has edit X; the suggestion has edit Y one to four words away, alone (A) or together
   * with X (B). The truth is X and Y applied. A merge may report a clash; it may never be silently wrong, except
   * where the texts are themselves ambiguous (a word written twice in a row). */
  const SENT = [
    'Cells spread on the soft gel within two hours.', 'Migration was faster on the soft gel than on the stiff gel.',
    'We measured the stiffness of the gel after ten minutes of exposure.', 'The gel reached 30 kPa after 10 min [@smith2024].',
    'Of the cells that spread, most migrated toward the edge of the gel.', 'This is consistent with earlier work on the role of stiffness in migration.',
  ];
  const INS = ['the', 'of the', 'and the', 'soft', 'on the gel', 'in the', 'cells', 'that the', 'of', 'new', 'very'];
  let sd = 1;
  const rnd = () => { sd = (sd * 1103515245 + 12345) % 2147483648; return sd / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const para = () => { const n = 2 + Math.floor(rnd() * 2), o = [], s2 = SENT.slice(); for (let i = 0; i < n; i++) o.push(s2.splice(Math.floor(rnd() * s2.length), 1)[0]); return o.join(' '); };
  const mk = (i) => { const r = rnd(); return { i, kind: r < 0.5 ? 'ins' : r < 0.8 ? 'rep' : 'del', word: pick(INS) }; };
  const edit = (t0, eds) => { const t = t0.slice(); eds.slice().sort((x, y) => y.i - x.i).forEach((e) => { if (e.kind === 'ins') t.splice(e.i, 0, e.word + ' '); else if (e.kind === 'rep') t[e.i] = e.word; else t.splice(e.i, 2); }); return t.join(''); };
  const twice = (t) => /\b(\w+) \1\b/i.test(t);
  const N = Math.max(4000, SEEDS * 4);
  const tally = { A: [0, 0, 0], B: [0, 0, 0] };            // total, clashes reported, silently wrong
  const bad = [];
  for (let k = 1; k <= N; k++) {
    sd = k;
    const base = para(), t0 = Core.tokens(base);
    const w = []; t0.forEach((x, i) => { if (/^\w+$/.test(x) && i + 1 < t0.length && t0[i + 1] === ' ') w.push(i); });
    const a = w[Math.floor(rnd() * w.length)], b = w[Math.floor(rnd() * w.length)];
    if (Math.abs(a - b) < 4 || Math.abs(a - b) > 10) continue;
    const X = mk(a), Yd = mk(b);
    const cur = edit(t0, [X]), truth = edit(t0, [X, Yd]);
    for (const kind of ['A', 'B']) {
      const sug = kind === 'A' ? edit(t0, [Yd]) : truth;
      if (cur === base || sug === base) continue;
      const m = R.merge(base, cur, sug, null);
      tally[kind][0]++;
      if (m.conflicts.length) { tally[kind][1]++; continue; }
      if (m.text !== truth && !twice(cur) && !twice(sug) && !twice(base)) { tally[kind][2]++; if (bad.length < 3) bad.push({ base, cur, sug, got: m.text }); }
    }
  }
  ok('unrelated nearby edits: none silently wrong (' + tally.A[0] + ' merges, ' + tally.A[1] + ' clashes shown)', tally.A[2] === 0, JSON.stringify(bad));
  ok('a suggestion holding an edit made since: none silently wrong outside doubled words (' + tally.B[0] + ' merges, ' + tally.B[1] + ' clashes shown)', tally.B[2] === 0, JSON.stringify(bad));
  /* the cautious second pass shows a clash where the merged text would hold words written twice in a row
   * ("the the"); this corpus inserts "the" and "of the" next to each other on purpose, so it is far more often
   * here than in writing */
  ok('…and most still merge without a clash', tally.A[1] < tally.A[0] * 0.05, JSON.stringify(tally));
}

section('7. a comment does not jump to another copy of its words (V4.123 review)');
{
  const text = 'The cells on the gel spread. Migration on the gel was slow.';
  const at = text.lastIndexOf('the gel');
  const A = R.anchorFor(text, at, at + 7);
  const edited = text.replace('Migration on the gel', 'Migration on the soft gel');
  const L1 = R.locate(edited, A);
  ok('its words edited: found between its old neighbours, not at the first "the gel"', L1 && L1.how === 'between' && edited.slice(L1.start, L1.end) === 'the soft gel', JSON.stringify(L1));
  const gone = 'The cells on the gel spread.';
  ok('its sentence deleted: gone, not moved to the other "the gel"', R.locate(gone, A) === null, JSON.stringify(R.locate(gone, A)));
  const moved = 'Nothing new here. ' + text;
  const L3 = R.locate(moved, A);
  ok('text typed before it: still on its own words', L3 && L3.how === 'exact' && L3.start === at + 18, JSON.stringify(L3));
  const longQ = 'stiffness of the gel after ten minutes';
  const t2 = 'We measured the ' + longQ + ' of exposure.';
  const A2 = R.anchorFor(t2, t2.indexOf(longQ), t2.indexOf(longQ) + longQ.length);
  const t2b = 'Before anything, ' + longQ + ', we waited.';
  const L4 = R.locate(t2b, A2);
  ok('a long quote found once is found even when both sides changed', L4 && t2b.slice(L4.start, L4.end) === longQ, JSON.stringify(L4));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
