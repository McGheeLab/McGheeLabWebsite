/* paper-version-core.js — V4.121 — what a version of a paper is, and how two are compared.
 *
 * Pure functions: no DOM, no Firestore, no Yjs. The browser loads this file
 * (window.PaperVersionCore); the Cloud Functions load a byte-equal copy
 * (functions/shared/paper-version-core.js, kept in step by
 * scripts/sync_functions_shared.mjs and checked by
 * scripts/tests/paper-version-core.test.mjs).
 * Plan: CodeLog/ClaudesPlan/V4.121_paper_versions.md.
 *
 * A paper's CONTENT is what PaperExportBundle.serialize returns:
 *   { title, sections: [{ id, label, kind, status, …, children: [block] }],
 *     equation_library, value_library, figure_unplaced, table_unplaced }
 *   block = { id, kind, status, skeleton, skeleton_items, body, attrs }
 *
 * A version stores an INDEX of that content (index()): for each section its
 * hash and, in order, each block's id and hash. Two indexes are enough to say
 * what changed and where (changeList()); the content itself is fetched only
 * for the sections whose hashes differ, and compare() turns two contents
 * into something a person can read: paragraph by paragraph, word by word.
 *
 *   canonical(v)            JSON with sorted keys: the same value, the same string
 *   countWords(s)
 *   index(content, hash)    hash: (string) → hex string, supplied by the caller
 *   contentKey(index)       a string that is equal for equal content
 *   changeList(prev, next)  from two indexes: blocks changed/added/removed/moved, sections, libraries
 *   tokens(text)            words, spaces, punctuation; a citation, reference, value, footnote or $…$ is ONE token
 *   diffTokens(a, b)        [{ t: 'eq' | 'del' | 'ins', s }]
 *   compare(old, now)       the readable comparison (see the function)
 *   fromVersion(v, blobs)   content from a version document and its blobs; a section whose blob is absent is "light"
 *   light(section)          a section known only by its index (ids and hashes)
 */
(function (root) {
  'use strict';

  var LIBS = ['equation_library', 'value_library', 'figure_unplaced', 'table_unplaced'];

  function canonical(v) {
    if (v === undefined) return 'null';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    var keys = Object.keys(v).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      if (v[keys[i]] === undefined) continue;
      parts.push(JSON.stringify(keys[i]) + ':' + canonical(v[keys[i]]));
    }
    return '{' + parts.join(',') + '}';
  }

  function countWords(s) {
    var m = String(s == null ? '' : s).match(/\S+/g);
    return m ? m.length : 0;
  }

  /* ── the index a version stores ── */

  function index(content, hash) {
    content = content || {};
    var words = 0;
    var sections = (content.sections || []).map(function (s) {
      var sw = 0;
      var blocks = (s.children || []).map(function (b) {
        sw += countWords(b.body);
        return [String(b.id || ''), hash(canonical(b)).slice(0, 16), String(b.kind || '')];
      });
      words += sw;
      return { id: String(s.id || ''), label: String(s.label || ''), kind: String(s.kind || ''), status: String(s.status || 'draft'),
        words: sw, hash: hash(canonical(s)), blocks: blocks };
    });
    var libs = {};
    LIBS.forEach(function (k) { libs[k] = hash(canonical(content[k] || [])); });
    return { title: String(content.title || ''), words: words, sections: sections, libs: libs };
  }
  function contentKey(idx) {
    return canonical({ t: idx.title, s: (idx.sections || []).map(function (s) { return s.hash; }), l: idx.libs || {} });
  }

  /* A block in an index: [id, hash, kind] as index() makes it, or { i, h, k } as a stored version holds it
   * (Firestore keeps no array inside an array). */
  function triple(b) { return Array.isArray(b) ? b : [String(b.i || ''), String(b.h || ''), String(b.k || '')]; }

  /* Every block of an index, each with a key that is unique even when an id
   * occurs twice (two people moving one paragraph at once can leave that). */
  function keyedIndex(idx) {
    var seen = Object.create(null), out = [];
    (idx.sections || []).forEach(function (s, si) {
      (s.blocks || []).forEach(function (raw, bi) {
        var b = triple(raw), id = b[0];
        seen[id] = (seen[id] || 0) + 1;
        out.push({ key: seen[id] > 1 ? id + '#' + seen[id] : id, id: id, h: b[1], kind: b[2] || '', sec: s.id, si: si, bi: bi });
      });
    });
    return out;
  }

  /* The members of the longest common subsequence of two lists of unique keys, as a set. */
  function lcsKeep(a, b) {
    var n = a.length, m = b.length, keep = Object.create(null);
    if (!n || !m) return keep;
    if (n * m > 4000000) { a.forEach(function (k) { keep[k] = true; }); return keep; }   // too large to say what moved: say nothing did
    var w = m + 1, L = new Uint16Array((n + 1) * w), i, j;
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { keep[a[i]] = true; i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
      else j++;
    }
    return keep;
  }

  /* What changed between two indexes. No content is needed: ids and hashes say it. */
  function changeList(prev, next) {
    var A = keyedIndex(prev), B = keyedIndex(next), a = Object.create(null), b = Object.create(null);
    A.forEach(function (x) { a[x.key] = x; });
    B.forEach(function (x) { b[x.key] = x; });
    var movedWithin = Object.create(null);
    (next.sections || []).forEach(function (s) {
      var oldSeq = A.filter(function (x) { return x.sec === s.id && b[x.key] && b[x.key].sec === s.id; }).map(function (x) { return x.key; });
      var newSeq = B.filter(function (x) { return x.sec === s.id && a[x.key] && a[x.key].sec === s.id; }).map(function (x) { return x.key; });
      var keep = lcsKeep(oldSeq, newSeq);
      newSeq.forEach(function (k) { if (!keep[k]) movedWithin[k] = true; });
    });
    var list = [];
    B.forEach(function (x) {
      var o = a[x.key];
      var e = null;
      if (!o) e = { b: x.id, s: x.sec, t: 'added' };
      else if (o.h !== x.h) { e = { b: x.id, s: x.sec, t: 'changed' }; if (o.sec !== x.sec) e.from = o.sec; }
      else if (o.sec !== x.sec) e = { b: x.id, s: x.sec, t: 'moved', from: o.sec };
      else if (movedWithin[x.key]) e = { b: x.id, s: x.sec, t: 'moved' };
      if (e) list.push(e);
    });
    A.forEach(function (x) { if (!b[x.key]) list.push({ b: x.id, s: x.sec, t: 'removed' }); });

    var sa = Object.create(null), sb = Object.create(null), secs = [];
    (prev.sections || []).forEach(function (s) { sa[s.id] = s; });
    (next.sections || []).forEach(function (s) { sb[s.id] = s; });
    var keepSec = lcsKeep((prev.sections || []).filter(function (s) { return sb[s.id]; }).map(function (s) { return s.id; }),
      (next.sections || []).filter(function (s) { return sa[s.id]; }).map(function (s) { return s.id; }));
    (next.sections || []).forEach(function (s) {
      var o = sa[s.id];
      if (!o) { secs.push({ s: s.id, t: 'added', label: s.label }); return; }
      if (o.label !== s.label) secs.push({ s: s.id, t: 'renamed', was: o.label, label: s.label });
      if (o.status !== s.status) secs.push({ s: s.id, t: 'status', was: o.status, now: s.status, label: s.label });
      if (!keepSec[s.id]) secs.push({ s: s.id, t: 'moved', label: s.label });
    });
    (prev.sections || []).forEach(function (s) { if (!sb[s.id]) secs.push({ s: s.id, t: 'removed', label: s.label }); });

    var libs = LIBS.filter(function (k) { return ((prev.libs || {})[k] || '') !== ((next.libs || {})[k] || ''); });
    var count = { changed: 0, added: 0, removed: 0, moved: 0 };
    list.forEach(function (e) { count[e.t]++; });
    return { list: list, secs: secs, libs: libs, title: (prev.title || '') !== (next.title || ''),
      words: (next.words || 0) - (prev.words || 0), count: count };
  }

  /* ── words ── */

  var WORD = /[A-Za-z0-9_'’À-￿-]/;
  var MAX_TOKEN = 2000;    // a citation group or a formula longer than this is not looked for: an unclosed `[@` or
                           // `$` would otherwise make every later one scan to the end of the paragraph
  function tokens(text) {
    var s = String(text == null ? '' : text), out = [], i = 0, n = s.length, j, depth, end;
    while (i < n) {
      var ch = s[i];
      if (ch === '$' && (i === 0 || s[i - 1] !== '\\')) {             // $…$ is one token
        j = i + 1; end = Math.min(n, i + MAX_TOKEN);
        while (j < end && !(s[j] === '$' && s[j - 1] !== '\\')) j++;
        if (j < end) { out.push(s.slice(i, j + 1)); i = j + 1; continue; }
      }
      if (ch === '[' && (s[i + 1] === '@' || s[i + 1] === '!' || s[i + 1] === '^')) {   // [@key] [!fig:x] [^note]
        depth = 0; end = Math.min(n, i + MAX_TOKEN);
        for (j = i; j < end; j++) {
          if (s[j] === '[') depth++;
          else if (s[j] === ']') { depth--; if (depth === 0) break; }
        }
        if (j < end) { out.push(s.slice(i, j + 1)); i = j + 1; continue; }
      }
      if (/\s/.test(ch)) { j = i; while (i < n && /\s/.test(s[i])) i++; out.push(s.slice(j, i)); continue; }
      if (WORD.test(ch)) { j = i; while (i < n && WORD.test(s[i])) i++; out.push(s.slice(j, i)); continue; }
      out.push(ch); i++;
    }
    return out;
  }

  /* Myers' O(ND) diff over two arrays of strings, after trimming what they
   * share at each end. Past `maxD` differences it stops looking for the
   * shortest script and reports "all of the old, then all of the new". */
  function diffArrays(a, b, maxD) {
    var pre = 0, n = a.length, m = b.length;
    while (pre < n && pre < m && a[pre] === b[pre]) pre++;
    var suf = 0;
    while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
    var A = a.slice(pre, n - suf), B = b.slice(pre, m - suf), ops = [], k;
    for (k = 0; k < pre; k++) ops.push(['eq', a[k]]);
    var mid = myers(A, B, maxD || 1500);
    for (k = 0; k < mid.length; k++) ops.push(mid[k]);
    for (k = n - suf; k < n; k++) ops.push(['eq', a[k]]);
    return ops;
  }
  function myers(a, b, maxD) {
    var N = a.length, M = b.length, ops = [], i;
    if (!N) { for (i = 0; i < M; i++) ops.push(['ins', b[i]]); return ops; }
    if (!M) { for (i = 0; i < N; i++) ops.push(['del', a[i]]); return ops; }
    var MAX = Math.min(N + M, maxD), off = MAX + 1, V = new Int32Array(2 * MAX + 3), trace = [], d, k, x, y, found = false;
    for (d = 0; d <= MAX && !found; d++) {
      trace.push(V.slice(off - d - 1, off + d + 2));
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) ? V[off + k + 1] : V[off + k - 1] + 1;
        y = x - k;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        V[off + k] = x;
        if (x >= N && y >= M) { found = true; break; }
      }
    }
    if (!found) {
      for (i = 0; i < N; i++) ops.push(['del', a[i]]);
      for (i = 0; i < M; i++) ops.push(['ins', b[i]]);
      return ops;
    }
    x = N; y = M;
    var rev = [];
    for (d = trace.length - 1; d > 0; d--) {
      var Vd = trace[d], o = d + 1;                  // Vd[o + k] is V[k] as it stood before step d
      k = x - y;
      var down = (k === -d || (k !== d && Vd[o + k - 1] < Vd[o + k + 1]));
      var pk = down ? k + 1 : k - 1, px = Vd[o + pk], py = px - pk;
      while (x > px && y > py && x > 0 && y > 0) { rev.push(['eq', a[x - 1]]); x--; y--; }
      if (down) { rev.push(['ins', b[y - 1]]); y--; } else { rev.push(['del', a[x - 1]]); x--; }
    }
    while (x > 0 && y > 0) { rev.push(['eq', a[x - 1]]); x--; y--; }
    for (i = rev.length - 1; i >= 0; i--) ops.push(rev[i]);
    return ops;
  }

  /* Two texts → runs of { t: 'eq' | 'del' | 'ins', s }. A space left standing
   * alone between two changes joins them, so a rewritten phrase reads as one
   * deletion and one insertion and not as confetti. */
  function diffTokens(oldText, newText) {
    var ops = diffArrays(tokens(oldText), tokens(newText));
    var runs = [], i;
    function push(t, s) {
      if (runs.length && runs[runs.length - 1].t === t) runs[runs.length - 1].s += s;
      else runs.push({ t: t, s: s });
    }
    // within a stretch of changes, deletions first, then insertions
    var del = '', ins = '';
    function flush() { if (del) push('del', del); if (ins) push('ins', ins); del = ''; ins = ''; }
    for (i = 0; i < ops.length; i++) {
      var t = ops[i][0], s = ops[i][1];
      if (t === 'del') del += s;
      else if (t === 'ins') ins += s;
      else {
        var lone = /^\s+$/.test(s) && (del || ins) && i + 1 < ops.length && ops[i + 1][0] !== 'eq';
        if (lone) { del += s; ins += s; }
        else { flush(); push('eq', s); }
      }
    }
    flush();
    return runs;
  }
  function changedWords(runs) {
    var add = 0, rem = 0;
    runs.forEach(function (r) { if (r.t === 'ins') add += countWords(r.s); else if (r.t === 'del') rem += countWords(r.s); });
    return { added: add, removed: rem };
  }

  /* ── two contents, compared for a reader ── */

  function plain(v) {
    if (v == null) return '';
    if (typeof v === 'object' && v.__ytype === 'text') return String(v.value || '');
    if (typeof v === 'object') return canonical(v);
    return String(v);
  }
  function sig(b) { return b && b.__h ? 'h:' + b.__h : canonical(b); }
  function squash(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function outline(b) {
    return (b.skeleton_items || []).map(function (it) { return new Array((it.depth || 0) + 1).join('  ') + '- ' + (it.text || ''); }).join('\n');
  }

  /* The parts of one block that differ: [{ field, label, runs } | { field, label, was, now }]. */
  function blockParts(o, n) {
    var parts = [];
    if ((o.body || '') !== (n.body || '')) parts.push({ field: 'body', label: '', runs: diffTokens(o.body, n.body) });
    var oo = outline(o), no = outline(n);
    if (oo !== no) parts.push({ field: 'outline', label: 'Outline', runs: diffTokens(oo, no) });
    if ((o.status || 'draft') !== (n.status || 'draft')) parts.push({ field: 'status', label: 'Status', was: o.status || 'draft', now: n.status || 'draft' });
    if ((o.kind || '') !== (n.kind || '')) parts.push({ field: 'kind', label: 'Kind', was: o.kind || '', now: n.kind || '' });
    var oa = o.attrs || {}, na = n.attrs || {}, keys = Object.create(null);
    Object.keys(oa).forEach(function (k) { keys[k] = 1; });
    Object.keys(na).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).sort().forEach(function (k) {
      var ov = oa[k], nv = na[k];
      if (canonical(ov) === canonical(nv)) return;
      var isText = function (v) { return v == null || typeof v === 'string' || (typeof v === 'object' && v.__ytype === 'text'); };
      var isMap = function (v) { return v && typeof v === 'object' && v.__ytype === 'map'; };
      if (isText(ov) && isText(nv) && (plain(ov).length > 40 || plain(nv).length > 40 || /caption|title|body|text|note/i.test(k))) {
        parts.push({ field: 'attr:' + k, label: nice(k), runs: diffTokens(plain(ov), plain(nv)) });
      } else if ((isMap(ov) || ov == null) && (isMap(nv) || nv == null)) {   // a table's cells, a figure's panels: entry by entry
        var oe = (ov && ov.entries) || {}, ne = (nv && nv.entries) || {}, ek = Object.create(null);
        Object.keys(oe).forEach(function (x) { ek[x] = 1; });
        Object.keys(ne).forEach(function (x) { ek[x] = 1; });
        Object.keys(ek).sort(natural).forEach(function (x) {
          if (canonical(oe[x]) === canonical(ne[x])) return;
          parts.push({ field: 'attr:' + k + ':' + x, label: nice(k) + ' ' + cellName(k, x), was: clip(plain(oe[x])), now: clip(plain(ne[x])) });
        });
      } else {
        parts.push({ field: 'attr:' + k, label: nice(k), was: clip(plain(ov)), now: clip(plain(nv)) });
      }
    });
    return parts;
  }
  function nice(k) { var s = String(k).replace(/_json$/, '').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); }
  function clip(s) { s = String(s == null ? '' : s); return s.length > 240 ? s.slice(0, 237) + '…' : s; }
  function natural(a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); }
  function cellName(k, x) {
    var m = /^(\d+)-(\d+)$/.exec(x);
    return (k === 'cells' && m) ? 'row ' + (parseInt(m[1], 10) + 1) + ', column ' + (parseInt(m[2], 10) + 1) : x;
  }

  /* Blocks of a content, keyed as keyedIndex keys them. */
  function keyedContent(content) {
    var seen = Object.create(null), map = Object.create(null), order = [];
    (content.sections || []).forEach(function (s, si) {
      (s.children || []).forEach(function (b, bi) {
        var id = String(b.id || '');
        seen[id] = (seen[id] || 0) + 1;
        var key = seen[id] > 1 ? id + '#' + seen[id] : id;
        map[key] = { key: key, b: b, sec: s, si: si, bi: bi };
        order.push(key);
      });
    });
    return { map: map, order: order };
  }
  function sectionKeys(k, sec) { return k.order.filter(function (key) { return k.map[key].sec === sec; }); }

  /** compare(oldContent, nowContent) →
   *  { title: null | { was, now },
   *    sections: [{ id, label, state: 'same' | 'changed' | 'added' | 'removed', notes: [text], light: bool,
   *                 blocks: [{ key, id, kind, state: 'same' | 'changed' | 'added' | 'removed' | 'moved' | 'moved-away' | 'split' | 'merged',
   *                            note, old, now, parts }] }],
   *    libs: [{ key, label, entries: [{ id, name, state, was, now }] }],
   *    count: { changed, added, removed, moved, wordsAdded, wordsRemoved } }
   *  A section given "light" on both sides (same hash, content not fetched) comes back with state 'same' and no blocks. */
  function compare(oldC, nowC) {
    oldC = oldC || {}; nowC = nowC || {};
    var KO = keyedContent(oldC), KN = keyedContent(nowC);
    var count = { changed: 0, added: 0, removed: 0, moved: 0, wordsAdded: 0, wordsRemoved: 0 };
    var oldSecs = Object.create(null), nowSecs = Object.create(null);
    (oldC.sections || []).forEach(function (s) { oldSecs[s.id] = s; });
    (nowC.sections || []).forEach(function (s) { nowSecs[s.id] = s; });
    var secOrderKeep = lcsKeep((oldC.sections || []).filter(function (s) { return nowSecs[s.id]; }).map(function (s) { return String(s.id); }),
      (nowC.sections || []).filter(function (s) { return oldSecs[s.id]; }).map(function (s) { return String(s.id); }));
    var label = function (s) { return s ? String(s.label || s.kind || 'Section') : ''; };

    function entry(key, state, o, n, note) {
      var e = { key: key, id: (n || o).b.id, kind: (n || o).b.kind || '', state: state, note: note || '', old: o ? o.b : null, now: n ? n.b : null, parts: [] };
      if (o && n && sig(o.b) !== sig(n.b)) {
        e.parts = blockParts(o.b, n.b);
        e.parts.forEach(function (p) { if (p.runs) { var w = changedWords(p.runs); count.wordsAdded += w.added; count.wordsRemoved += w.removed; } });
      }
      return e;
    }

    function oneSection(os, ns) {
      var out = { id: (ns || os).id, label: label(ns || os), state: 'same', notes: [], light: !!((ns && ns.__light) || (os && os.__light)), blocks: [] };
      if (!os) { out.state = 'added'; out.notes.push('New section'); }
      else if (!ns) { out.state = 'removed'; out.notes.push('Section removed'); }
      else {
        if (label(os) !== label(ns)) out.notes.push('Renamed from “' + label(os) + '”');
        if ((os.status || 'draft') !== (ns.status || 'draft')) out.notes.push('Status: ' + (os.status || 'draft') + ', now ' + (ns.status || 'draft'));
        if (!secOrderKeep[String(ns.id)]) out.notes.push('Moved');
      }
      if (out.light && os && ns) return out;            // same hash on both sides: nothing inside changed
      var a = os ? sectionKeys(KO, os) : [], b = ns ? sectionKeys(KN, ns) : [];
      var ops = diffArrays(a, b, 400);
      ops.forEach(function (op) {
        var key = op[1], o = KO.map[key], n = KN.map[key];
        if (op[0] === 'eq') {
          var same = sig(o.b) === sig(n.b);
          if (!same) count.changed++;
          out.blocks.push(entry(key, same ? 'same' : 'changed', o, n));
        } else if (op[0] === 'ins') {
          if (!o) { count.added++; count.wordsAdded += countWords(n.b.body); out.blocks.push(entry(key, 'added', null, n)); }
          else {
            count.moved++;
            // named as the section is called NOW, if it still exists: that is the name the reader sees on the page
            var from = o.sec.id !== n.sec.id ? 'Moved from ' + label(nowSecs[o.sec.id] || o.sec) : 'Moved within this section';
            var e = entry(key, 'moved', o, n, from);
            if (e.parts.length) count.changed++;
            out.blocks.push(e);
          }
        } else {
          if (!n) { count.removed++; count.wordsRemoved += countWords(o.b.body); out.blocks.push(entry(key, 'removed', o, null)); }
          else out.blocks.push(entry(key, 'moved-away', o, null, n.sec.id !== o.sec.id ? 'Moved to ' + label(n.sec) : 'Moved'));
        }
      });
      // a paragraph split in two, or two joined: the texts add up
      for (var i = 0; i + 1 < out.blocks.length; i++) {
        var x = out.blocks[i], y = out.blocks[i + 1];
        if (x.state === 'changed' && y.state === 'added' && squash(x.old.body) && squash(x.old.body) === squash(x.now.body + ' ' + y.now.body)) {
          count.changed--; count.added--; undoWords(x, y.now.body, 'ins');
          x.state = 'same'; x.parts = []; y.state = 'split'; y.note = 'Split from the paragraph above';
        } else if (x.state === 'changed' && y.state === 'removed' && squash(x.now.body) && squash(x.now.body) === squash(x.old.body + ' ' + y.old.body)) {
          count.changed--; count.removed--; undoWords(x, y.old.body, 'del');
          x.state = 'same'; x.parts = []; x.note = 'Joined with the paragraph that followed'; y.state = 'merged'; y.note = 'Joined to the paragraph above';
        }
      }
      if (out.state === 'same' && (out.notes.length || out.blocks.some(function (bk) { return bk.state !== 'same'; }))) out.state = 'changed';
      return out;
    }
    function undoWords(x, otherBody, kind) {
      x.parts.forEach(function (p) { if (p.runs) { var w = changedWords(p.runs); count.wordsAdded -= w.added; count.wordsRemoved -= w.removed; } });
      if (kind === 'ins') count.wordsAdded -= countWords(otherBody); else count.wordsRemoved -= countWords(otherBody);
    }

    var sections = [];
    (nowC.sections || []).forEach(function (ns) { sections.push(oneSection(oldSecs[ns.id] || null, ns)); });
    (oldC.sections || []).forEach(function (os, i) {
      if (nowSecs[os.id]) return;
      var r = oneSection(os, null), at = sections.length;
      // put a removed section after the section that used to precede it
      for (var p = i - 1; p >= 0; p--) {
        var before = (oldC.sections || [])[p];
        var idx = sections.findIndex(function (s) { return s.id === before.id; });
        if (idx >= 0) { at = idx + 1; break; }
      }
      if (i === 0) at = 0;
      sections.splice(at, 0, r);
    });

    var libs = [];
    LIBS.forEach(function (k) {
      if (oldC[k] === undefined && nowC[k] === undefined) return;
      var oa = oldC[k] || [], na = nowC[k] || [];
      if (canonical(oa) === canonical(na)) return;
      var om = Object.create(null), nm = Object.create(null), entries = [];
      oa.forEach(function (e) { om[e.id || e.key || canonical(e)] = e; });
      na.forEach(function (e) { nm[e.id || e.key || canonical(e)] = e; });
      var nameOf = function (e) { return String(e.name || e.key || (e.attrs && plain(e.attrs.caption)) || e.id || ''); };
      var show = function (e) {
        if (k === 'value_library') return squash((e.value || '') + ' ' + (e.unit || ''));
        if (k === 'equation_library') return String(e.latex || '');
        return clip(squash(String(e.body || '') + ' ' + plain(e.attrs && e.attrs.caption)));
      };
      Object.keys(nm).forEach(function (id) {
        if (!om[id]) entries.push({ id: id, name: nameOf(nm[id]), state: 'added', was: '', now: show(nm[id]) });
        else if (canonical(om[id]) !== canonical(nm[id])) entries.push({ id: id, name: nameOf(nm[id]), state: 'changed', was: show(om[id]), now: show(nm[id]) });
      });
      Object.keys(om).forEach(function (id) { if (!nm[id]) entries.push({ id: id, name: nameOf(om[id]), state: 'removed', was: show(om[id]), now: '' }); });
      libs.push({ key: k, label: LIB_LABEL[k], entries: entries });
    });

    return {
      title: (oldC.title || '') !== (nowC.title || '') ? { was: oldC.title || '', now: nowC.title || '' } : null,
      sections: sections, libs: libs, count: count,
    };
  }
  var LIB_LABEL = { equation_library: 'Equations', value_library: 'Values', figure_unplaced: 'Figures not yet placed', table_unplaced: 'Tables not yet placed' };

  /* A section known only by what a version's index says of it. */
  function light(s) {
    return { id: s.id, label: s.label, kind: s.kind, status: s.status, __light: true,
      children: (s.blocks || []).map(function (raw) { var b = triple(raw); return { id: b[0], kind: b[2] || '', __h: b[1] }; }) };
  }
  /* Content from a version document. `blobs`: { hash: parsed content }. A section or library whose blob is absent
   * comes back light (a section) or undefined (a library), which compare() reads as "the same on both sides". */
  function fromVersion(v, blobs) {
    blobs = blobs || {};
    var c = { title: v.title || '', sections: (v.sections || []).map(function (s) { return blobs[s.hash] !== undefined ? blobs[s.hash] : light(s); }) };
    LIBS.forEach(function (k) { var h = (v.libs || {})[k]; if (h && blobs[h] !== undefined) c[k] = blobs[h]; });
    return c;
  }

  var api = {
    LIBS: LIBS, LIB_LABEL: LIB_LABEL,
    canonical: canonical, countWords: countWords,
    index: index, contentKey: contentKey, changeList: changeList, lcsKeep: lcsKeep,
    tokens: tokens, diffArrays: diffArrays, diffTokens: diffTokens, changedWords: changedWords,
    compare: compare, fromVersion: fromVersion, light: light, plain: plain,
  };
  root.PaperVersionCore = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
