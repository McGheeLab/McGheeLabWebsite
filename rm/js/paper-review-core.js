/* paper-review-core.js — V4.123 — what a suggestion changes, how it is taken
 * into a paragraph that has moved on, and where a comment's text is now.
 *
 * Plan: CodeLog/ClaudesPlan/V4.123_paper_review.md.
 *
 * Pure functions over strings, run in the browser (window.PaperReviewCore)
 * and under Node in the tests. Needs window.PaperVersionCore (tokens,
 * diffArrays): a change never splits a citation, a formula or a footnote.
 *
 *   changes(base, text)            → [{ id, from, to, del, ins }]
 *        what turns `base` into `text`, in character offsets of `base`.
 *        apply(base, changes(base, text)) === text, always.
 *   apply(base, list)              → text
 *   merge(base, current, suggested, take)
 *        → { text, taken: [id], already: [id], conflicts: [{ id, base, current, suggested }], left: [id], changes }
 *        The suggestion was written against `base`; the paragraph now reads
 *        `current`. Each change of the suggestion named in `take` (all when
 *        `take` is null) is applied unless the paragraph has changed at the
 *        same place since; such a change is a conflict and is not applied.
 *        What others wrote elsewhere in the paragraph stays.
 *   locate(source, anchor)         → { start, end, how } | null
 *        Where a comment's quoted text is in the paragraph now.
 *        anchor: { quote, prefix, suffix, start }   (V4.123 comments)
 *             or { text, start, end }               (comments from before:
 *                                                    the drawn text, and
 *                                                    offsets into the source)
 *        how: 'exact' (the quote, best matched by the text either side),
 *             'between' (the quote was edited; what now stands between
 *             the text that was either side of it), 'offsets' (an older
 *             comment whose quote cannot be found: where it was).
 *   anchorFor(source, start, end)  → { quote, prefix, suffix, start }
 *   patchText(yText, want)         → bool: the fewest edits that make the
 *        Y.Text read `want` (inside the caller's transaction).
 */
(function (root) {
  'use strict';

  var CONTEXT = 32;          // characters kept either side of a comment's quote
  var MAX_SCAN = 1000;       // occurrences of a quote looked at

  function core() {
    var c = root.PaperVersionCore;
    if (!c) throw new Error('PaperVersionCore is not loaded');
    return c;
  }
  function str(v) { return v == null ? '' : String(v); }

  /* ── what a suggestion changes ── */

  /* A run of insertions (or of deletions) that could stand one token later
   * says the same thing there: "hours" + [". Added"] + "." is "hours." +
   * [" Added."]. Move each such run as late as it will go, so an added
   * sentence is drawn after the full stop it follows, and two people who
   * both added something after it are seen to have added at one place. */
  function slide(ops) {
    ops = ops.slice();
    var n = ops.length, i = 0;
    while (i < n) {
      var t = ops[i][0];
      if (t === 'eq') { i++; continue; }
      var j = i;
      while (j < n && ops[j][0] === t) j++;
      /* only a run with equal text on both sides: a deletion next to an insertion is one replacement and stays one */
      if ((i === 0 || ops[i - 1][0] === 'eq') && (j === n || ops[j][0] === 'eq')) {
        while (j < n && ops[j][0] === 'eq' && ops[j][1] === ops[i][1]) {
          ops[j] = [t, ops[i][1]];   // the equal token after the run joins its end…
          ops[i] = ['eq', ops[i][1]]; // …and the run's first token, the same text, becomes equal
          i++; j++;
        }
      }
      i = j;
    }
    return ops;
  }

  function changes(base, text) {
    base = str(base); text = str(text);
    if (base === text) return [];
    var C = core();
    var ops = slide(C.diffArrays(C.tokens(base), C.tokens(text)));
    var out = [], pos = 0, cur = null, i;
    function open() { if (!cur) cur = { from: pos, to: pos, del: '', ins: '' }; }
    function close() { if (cur) { cur.id = 'c' + out.length; out.push(cur); cur = null; } }
    for (i = 0; i < ops.length; i++) {
      var t = ops[i][0], s = ops[i][1];
      if (t === 'del') { open(); cur.del += s; pos += s.length; cur.to = pos; }
      else if (t === 'ins') { open(); cur.ins += s; }
      else if (cur && /^\s+$/.test(s) && i + 1 < ops.length && ops[i + 1][0] !== 'eq') {
        /* a lone space between two changes joins them: a rewritten phrase is one change, not one per word */
        cur.del += s; cur.ins += s; pos += s.length; cur.to = pos;
      } else { close(); pos += s.length; }
    }
    close();
    return out;
  }

  /* Changes that do not overlap, applied to `base`. An insertion at the point
   * where a replacement begins goes before it. */
  function apply(base, list) {
    base = str(base);
    var sorted = list.slice().sort(function (a, b) {
      return a.from - b.from || (a.to - a.from) - (b.to - b.from);
    });
    var out = '', pos = 0;
    for (var i = 0; i < sorted.length; i++) {
      var c = sorted[i];
      if (c.from < pos) throw new Error('changes overlap');
      out += base.slice(pos, c.from) + c.ins;
      pos = c.to;
    }
    return out + base.slice(pos);
  }

  /* Do two changes to the same base touch the same text? Overlapping
   * stretches do; an insertion strictly inside a replaced stretch does; two
   * insertions at one point do (their order would be a guess). So do two
   * changes with nothing but spaces between them (V4.123, from the review):
   * the same edit can be lined up differently in two diffs ("that cells" →
   * "that the cells" in one, "that cells" → "the cells" in another), and two
   * such changes side by side would each be applied, doubling a word. Given
   * `base`, that is checked; without it, only the overlaps are. */
  function clash(a, b, base, words) {
    var ae = a.from === a.to, be = b.from === b.to;
    if (ae && be && a.from === b.from) return true;
    if (ae && !be && b.from < a.from && a.from < b.to) return true;
    if (be && !ae && a.from < b.from && b.from < a.to) return true;
    if (!ae && !be && a.from < b.to && b.from < a.to) return true;
    if (base == null) return false;
    var gap = a.to <= b.from ? base.slice(a.to, b.from) : b.to <= a.from ? base.slice(b.to, a.from) : null;
    if (gap == null) return false;
    var g = gap.trim();
    return (g ? g.split(/\s+/).length : 0) <= (words || 0);
  }

  /* Words written twice in a row ("the the", "of the of the") that are in `text` but in neither of the others. */
  var REPEAT = /(^|[^\w'-])((?:[\w'-]+\s+){0,3}[\w'-]+)\s+\2(?![\w'-])/gi;
  function newRepeat(text, a, b) {
    var m;
    REPEAT.lastIndex = 0;
    while ((m = REPEAT.exec(text))) {
      var said = m[2] + ' ' + m[2];
      if (a.indexOf(said) < 0 && b.indexOf(said) < 0) return true;
      REPEAT.lastIndex = m.index + 1;
    }
    return false;
  }
  function same(a, b) { return a.from === b.from && a.to === b.to && a.ins === b.ins; }

  /* The merge, first with the narrow rule (changes clash when they overlap or only spaces stand between them).
   * When that puts words in twice in a row that neither text has, the paragraph and the suggestion share a
   * repeated phrase that the two diffs lined up differently, and the merge is done again treating changes within
   * four words of each other as clashing: an ambiguous change is shown, not guessed. */
  function merge(base, current, suggested, take) {
    var m = mergeWith(base, current, suggested, take, 0);
    if (!m.conflicts.length && newRepeat(m.text, str(current), str(suggested))) m = mergeWith(base, current, suggested, take, 4);
    return m;
  }

  function mergeWith(base, current, suggested, take, words) {
    base = str(base); current = str(current); suggested = str(suggested);
    var S = changes(base, suggested);
    var want = take ? S.filter(function (s) { return take.indexOf(s.id) >= 0; }) : S;
    var left = S.filter(function (s) { return want.indexOf(s) < 0; }).map(function (s) { return s.id; });
    if (current === base) {
      return { text: apply(base, want), taken: want.map(function (s) { return s.id; }), already: [], conflicts: [], left: left, changes: S };
    }
    var A = changes(base, current);
    var use = A.slice(), taken = [], already = [], conflicts = [];
    want.forEach(function (s) {
      if (A.some(function (a) { return same(a, s); })) { already.push(s.id); return; }
      var hit = A.filter(function (a) { return clash(a, s, base, words); });
      /* (two changes of one diff never clash with each other: equal text stands between them) */
      if (!hit.length) { use.push(s); taken.push(s.id); return; }
      var lo = Math.min.apply(null, [s.from].concat(hit.map(function (a) { return a.from; })));
      var hi = Math.max.apply(null, [s.to].concat(hit.map(function (a) { return a.to; })));
      var shift = function (c) { return { from: c.from - lo, to: c.to - lo, ins: c.ins }; };
      var stretch = base.slice(lo, hi);
      var c = { id: s.id, base: stretch, current: apply(stretch, hit.map(shift)), suggested: apply(stretch, [shift(s)]) };
      /* the paragraph already reads there as the suggestion would make it: it is in, lined up another way */
      if (c.current === c.suggested) { already.push(s.id); return; }
      conflicts.push(c);
    });
    return { text: apply(base, use), taken: taken, already: already, conflicts: conflicts, left: left, changes: S };
  }

  /* ── where a comment's text is now ── */

  function commonTail(a, b) {           // characters a and b share at their ends
    var n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  }
  function commonHead(a, b) {
    var n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  }
  function occurrences(source, s) {
    var at = [], i = source.indexOf(s);
    while (i >= 0 && at.length < MAX_SCAN) { at.push(i); i = source.indexOf(s, i + 1); }
    return at;
  }
  function nearest(list, to, key) {
    var best = null;
    list.forEach(function (x) {
      if (!best || key(x) > key(best) || (key(x) === key(best) && Math.abs(x.start - to) < Math.abs(best.start - to))) best = x;
    });
    return best;
  }

  function anchorFor(source, start, end) {
    source = str(source);
    start = Math.max(0, Math.min(start, source.length));
    end = Math.max(start, Math.min(end, source.length));
    return {
      quote: source.slice(start, end),
      prefix: source.slice(Math.max(0, start - CONTEXT), start),
      suffix: source.slice(end, end + CONTEXT),
      start: start,
    };
  }

  function locate(source, anchor) {
    source = str(source);
    if (!anchor) return null;
    var start = typeof anchor.start === 'number' ? anchor.start : 0;
    if (anchor.quote) {
      var q = String(anchor.quote), pre = str(anchor.prefix), suf = str(anchor.suffix);
      var found = occurrences(source, q).map(function (i) {
        return { start: i, end: i + q.length,
          score: commonTail(pre, source.slice(Math.max(0, i - pre.length), i)) +
                 commonHead(suf, source.slice(i + q.length, i + q.length + suf.length)) };
      });
      /* An occurrence of the quote is taken when enough of the text either side still matches. Otherwise the quote
       * may have been edited and another copy of the same words found elsewhere (V4.123, from the review: a
       * comment on the second "the gel" of a paragraph must not jump to the first when the second becomes "the
       * soft gel"): what stands between its old neighbours is tried first. */
      var need = Math.min(8, pre.length + suf.length);
      var b = found.length ? nearest(found, start, function (x) { return x.score; }) : null;
      if (b && b.score >= need) return { start: b.start, end: b.end, how: 'exact' };
      /* the quote itself was edited: what now stands between the words that
       * were either side of it, if both are still there and close together */
      var p = pre.slice(-16), s2 = suf.slice(0, 16);
      if (p.trim().length >= 6 && s2.trim().length >= 6) {
        var room = q.length * 3 + 80, spans = [];
        occurrences(source, p).forEach(function (i) {
          var from = i + p.length, j = source.indexOf(s2, from);
          if (j >= 0 && j - from <= room && j > from) spans.push({ start: from, end: j });
        });
        if (spans.length) {
          var n = nearest(spans, start, function () { return 0; });
          return { start: n.start, end: n.end, how: 'between' };
        }
      }
      /* a long quote found once is its own context */
      if (b && found.length === 1 && q.trim().length >= 20) return { start: b.start, end: b.end, how: 'exact' };
      return null;
    }
    /* a comment from before V4.123: `text` is the text as it was drawn (a
     * citation's label, not its key) and the offsets count source characters */
    var t = str(anchor.text), s0 = anchor.start, e0 = anchor.end;
    if (typeof s0 !== 'number' || typeof e0 !== 'number' || e0 <= s0) return null;
    if (t && source.slice(s0, e0) === t) return { start: s0, end: e0, how: 'exact' };
    if (t) {
      var at = occurrences(source, t).map(function (i) { return { start: i, end: i + t.length }; });
      if (at.length) { var m = nearest(at, s0, function () { return 0; }); return { start: m.start, end: m.end, how: 'exact' }; }
    }
    if (e0 <= source.length) return { start: s0, end: e0, how: 'offsets' };
    return null;
  }

  /* ── into a Y.Text ── */

  function patchText(yt, want) {
    var C = core();
    var have = yt.toString();
    want = str(want);
    if (have === want) return false;
    var ops = C.diffArrays(C.tokens(have), C.tokens(want)), pos = 0, del = 0, ins = '';
    function flush() {
      if (del) yt.delete(pos, del);
      if (ins) { yt.insert(pos, ins); pos += ins.length; }
      del = 0; ins = '';
    }
    for (var i = 0; i < ops.length; i++) {
      var t = ops[i][0], s = ops[i][1];
      if (t === 'del') del += s.length;
      else if (t === 'ins') ins += s;
      else { flush(); pos += s.length; }
    }
    flush();
    return true;
  }

  root.PaperReviewCore = {
    CONTEXT: CONTEXT,
    changes: changes, apply: apply, merge: merge, clash: clash, slide: slide,
    anchorFor: anchorFor, locate: locate, patchText: patchText,
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
