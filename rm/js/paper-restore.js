/* paper-restore.js — V4.122 — putting a paragraph, a section or a whole paper back as a version had it.
 *
 * Plan: CodeLog/ClaudesPlan/V4.122_paper_restore.md.
 *
 * A restore is an ORDINARY EDIT. It reads the paper as it is on this page,
 * works out the smallest set of changes that makes the chosen part read as
 * the version did, and makes them in one Yjs transaction. So it merges with
 * what co-authors are typing elsewhere, tabs running older code receive it
 * like any other edit, nobody has to reload, and nothing is deleted from the
 * edit log. (The restore of before V4.122 deleted the whole log and
 * overwrote the saved state: everyone else's page was left writing edits that
 * no later reader could apply.)
 *
 *   apply(conn, target, scope)      make it so, on conn.yDoc → report
 *   preview(conn, target, scope)    the same on a copy: what would change, and whether the result is exact
 *   run(session, o)                 the whole procedure a person starts (see below) → Promise<result>
 *
 *   conn    { Y, yDoc }                       (a PaperYjs connection has both)
 *   target  a paper's content, as PaperExportBundle.serialize gives it and as a version stores it. Sections
 *           outside the scope may be "light" (ids only, PaperVersionCore.light): they say where each
 *           paragraph was, which is all that is asked of them.
 *   scope   { kind: 'paper' }
 *         | { kind: 'section', id }           that section as it was (its place among the sections is not changed)
 *         | { kind: 'block', id }             that paragraph, figure, table or equation: its content where it is
 *                                             now, or back in its section if it has been removed
 *         | { kind: 'lib', key }              equation_library | value_library | figure_unplaced | table_unplaced
 *
 * WHAT CHANGES, AND HOW LITTLE
 *   text       spliced word by word (a citation or a formula is one word), so a co-author's edit elsewhere in the
 *              same paragraph survives
 *   a block    patched where it stands: only the fields, cells, panels and outline items that differ
 *   a list     (the paragraphs of a section, the sections, a library) entries are matched by id; what is in both
 *              stays where it is and is patched, what the version did not have is removed, what is missing is
 *              built. Yjs has no "move", so an entry that changed place is removed and built again, as the
 *              editor's own move does.
 *   Sections and the two "not yet placed" libraries share one set of block ids (a figure keeps its id when it is
 *   placed), so restoring ONE of them also takes back, from the others, the blocks that belong to it, and sends
 *   home the blocks that were moved into it since. A block whose home is gone is left at the end, and reported.
 *
 * NOTHING IS BUILT BY GUESSWORK. Every node made here is the exact inverse of how the serializer reads it
 * (scripts/tests/paper-restore.test.mjs pins the two field by field), and after the change the part is read back
 * and compared with the version. run() does all of that on a COPY first and touches the paper only if the copy
 * came out exact.
 *
 * run(session, { target, scope, what, source, onStep }) — in order, stopping with a message at the first "no":
 *   1  everything typed on this page has reached the server
 *   2  the claim papers/{id}/yjs_control/restore is taken (the rules refuse a second person until its holder
 *      marks it done, which happens once the holder's edit is on the server; five minutes if they never do). Two
 *      people restoring the same text at the same moment would each insert it, and the paper would hold it twice.
 *   3  this page has every edit the server has (conn.catchUp)
 *   4  the change is worked out on a copy; refused if it is not exact, if a co-author is writing in a paragraph it
 *      would change, if it would change a section marked complete, or if it is too large to be written as one edit
 *   5  a copy of the paper as it is now is kept: a version from the server job, or a whole snapshot if the job
 *      cannot (conn.keepBefore). No copy, no restore.
 *   6  the claim is stamped again, the server is asked again for every edit, and the change is worked out afresh.
 *      If what it would take away is no longer what it was before the copy was asked for (a co-author's sentence
 *      arrived in that paragraph meanwhile), step 5 is done again, three times at most. Then the change is made.
 *   7  it is written, the claim is marked done, and the job is asked for a version named for the restore (not
 *      waited on for the result)
 *
 * WHAT IT CANNOT SAVE. A block that changed place is removed and built again. What a co-author types into the old
 * one before the restore reaches their page (seconds, or as long as they are offline) is lost when it does, as
 * with the editor's own move and delete. The restore refuses when it can see a co-author in such a block, and
 * the panel says so before a restore that moves or removes any.
 *
 * Firebase cost of one restore: 3 writes (the claim: taken, stamped again, marked done), 2 queries (catch-up: the
 * edits of the last minute, at least 1 read each), 1 or 2 calls to the job (each folds what is new and writes a
 * version), 1 write (the edit).
 * Nothing while no one restores.
 *
 * Needs window.PaperVersionCore and window.PaperExportBundle. No DOM, no page element, no browser dialog.
 */
(function (root) {
  'use strict';

  var UNPLACED = ['figure_unplaced', 'table_unplaced'];
  var LIBS = ['equation_library', 'value_library', 'figure_unplaced', 'table_unplaced'];
  /* What the serializer reads of each node. A field it reads that is not listed here would be lost by a restore:
   * the test compares these lists with what the serializer returns. */
  var FIELDS = {
    section: ['id', 'kind', 'label', 'order', 'status', 'style_overrides', 'completed_at', 'completed_by', 'revision_by',
      'revision_at', 'special', 'special_render', 'appendix', 'ref_label', 'uploaded_file', 'children'],
    block: ['id', 'kind', 'status', 'skeleton', 'skeleton_items', 'body', 'attrs'],
    outline: ['id', 'depth', 'text', 'claim_id'],
    equation: ['id', 'name', 'latex', 'type'],
    value: ['id', 'key', 'kind', 'note', 'value', 'num', 'unit', 'sigfigs', 'inv_id', 'inv_kind', 'snapshot', 'format', 'refreshed_at'],
    valueSnapshot: ['name', 'vendor', 'catalogue_number'],
    paper: ['title', 'sections'].concat(LIBS),
  };
  var SEC_NULLABLE = ['completed_at', 'completed_by', 'revision_by', 'revision_at', 'special', 'special_render', 'ref_label'];
  var VALUE_SCALARS = FIELDS.value.filter(function (k) { return k !== 'snapshot'; });
  var LIST_MAX_D = 400;          // past this many differences in one list, it is rebuilt entry by entry

  function dep(name) {
    var v = root[name];
    if (!v) throw fail('not-loaded', 'paper-restore: ' + name + ' is not loaded');
    return v;
  }
  function fail(code, message) { var e = new Error(message); e.code = code; return e; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function emptyObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0; }
  function str(v) { return v == null ? '' : String(v); }
  /* A plain JSON value is stored in the document by reference. The version's content is kept by whoever handed it
   * over (the panel caches it for the next comparison), so the document gets its own copy. */
  function own(v) { return (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v; }
  function idOf(m) { return (m && typeof m.get === 'function') ? str(m.get('id')) : ''; }
  function isMap(v) { return !!v && typeof v.get === 'function' && typeof v.set === 'function' && typeof v.forEach === 'function'; }
  function same(c, a, b) { return c.Core.canonical(a) === c.Core.canonical(b); }
  /* The serializer's reading of a text field (a Y.Text, or the plain string an old document may hold). */
  function textOf(v) { return v == null ? '' : ((v.toString && typeof v.forEach !== 'function') ? v.toString() : String(v || '')); }

  /* ── values: the inverse of the serializer's snapY ── */

  function build(c, snap) {
    var Y = c.Y;
    if (snap == null || typeof snap !== 'object') return snap;
    if (snap.__ytype === 'text') return new Y.Text(str(snap.value));
    if (snap.__ytype === 'array') {
      var a = new Y.Array();
      var items = (snap.items || []).map(function (x) { return build(c, x === undefined ? null : x); });
      if (items.length) a.insert(0, items);
      return a;
    }
    if (snap.__ytype === 'map') {
      var m = new Y.Map();
      Object.keys(snap.entries || {}).forEach(function (k) { m.set(k, build(c, snap.entries[k])); });
      return m;
    }
    return own(snap);            // a plain JSON value: stored as it is
  }

  /* Make a Y.Text read `want`, touching only the words that differ. */
  function patchText(c, yt, want) {
    var have = yt.toString();
    want = str(want);
    if (have === want) return false;
    var ops = c.Core.diffArrays(c.Core.tokens(have), c.Core.tokens(want)), pos = 0, del = 0, ins = '';
    /* Neighbouring deletions become one delete and neighbouring insertions one insert: a paragraph rewritten from
     * end to end is two operations, not one for each word (a Y.Text finds its place again for every operation). */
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
  function patchTextKey(c, map, key, want) {
    var cur = map.get(key);
    want = str(want);
    if (cur instanceof c.Y.Text) return patchText(c, cur, want);
    if (cur === undefined ? want === '' : textOf(cur) === want) return false;
    map.set(key, new c.Y.Text(want));
    return true;
  }

  function patchValue(c, map, key, want) {
    var Y = c.Y, cur = map.get(key);
    if (cur !== undefined) {
      if (same(c, c.Bundle.snapY(cur, Y), want)) return false;
      if (want && typeof want === 'object') {
        if (want.__ytype === 'text' && cur instanceof Y.Text) return patchText(c, cur, want.value);
        if (want.__ytype === 'map' && cur instanceof Y.Map) return patchEntries(c, cur, want.entries || {});
        if (want.__ytype === 'array' && cur instanceof Y.Array) return patchItems(c, cur, want.items || []);
      }
    }
    map.set(key, build(c, want));
    return true;
  }
  function patchEntries(c, map, entries) {
    var changed = false;
    Array.from(map.keys()).forEach(function (k) {
      if (has(entries, k)) return;
      if (map.get(k) !== undefined) changed = true;     // (a key holding `undefined` is not content: the serializer drops it)
      map.delete(k);
    });
    Object.keys(entries).forEach(function (k) { if (patchValue(c, map, k, entries[k])) changed = true; });
    return changed;
  }
  /* A Y.Array against a list of values with no ids: what the two share at each end stays; the middle is patched
   * entry by entry when both sides have as many, and replaced when they do not. */
  function patchItems(c, arr, items) {
    var Y = c.Y, live = arr.toArray(), n = live.length, m = items.length, i;
    var ls = live.map(function (v) { return c.Core.canonical(c.Bundle.snapY(v, Y)); });
    var ws = items.map(function (v) { return c.Core.canonical(v); });
    var pre = 0;
    while (pre < n && pre < m && ls[pre] === ws[pre]) pre++;
    var suf = 0;
    while (suf < n - pre && suf < m - pre && ls[n - 1 - suf] === ws[m - 1 - suf]) suf++;
    var dn = n - pre - suf, dm = m - pre - suf;
    if (!dn && !dm) return false;
    if (dn === dm) {
      for (i = 0; i < dn; i++) {
        var cur = live[pre + i], want = items[pre + i];
        if (want && want.__ytype === 'text' && cur instanceof Y.Text) patchText(c, cur, want.value);
        else if (want && want.__ytype === 'map' && cur instanceof Y.Map) patchEntries(c, cur, want.entries || {});
        else if (want && want.__ytype === 'array' && cur instanceof Y.Array) patchItems(c, cur, want.items || []);
        else { arr.delete(pre + i, 1); arr.insert(pre + i, [build(c, want === undefined ? null : want)]); }
      }
    } else {
      if (dn) arr.delete(pre, dn);
      if (dm) arr.insert(pre, items.slice(pre, pre + dm).map(function (x) { return build(c, x === undefined ? null : x); }));
    }
    return true;
  }

  /* ── a list of entries that have ids ── */

  /* Keys that stay unique when an id occurs twice (two people moving one paragraph at once can leave that). */
  function occKeys(ids) {
    var seen = Object.create(null);
    return ids.map(function (id, i) {
      if (id === null) return '\u0001' + i;             // not an entry the serializer reads: matches nothing
      seen[id] = (seen[id] || 0) + 1;
      return seen[id] > 1 ? id + '\u0000' + seen[id] : id;
    });
  }
  /* o: { liveId(node) → id | null, wantId(item) → id, patch(node, item) → changed, make(item) → node,
   *      gone(node), came(item) } */
  function syncList(c, arr, want, o) {
    var live = arr.toArray();
    var lk = occKeys(live.map(o.liveId)), wk = occKeys(want.map(o.wantId));
    var ops = c.Core.diffArrays(lk, wk, LIST_MAX_D), at = 0, li = 0, wi = 0, changed = false;
    for (var i = 0; i < ops.length; i++) {
      var t = ops[i][0];
      if (t === 'eq') { if (o.patch(live[li], want[wi])) changed = true; at++; li++; wi++; }
      else if (t === 'del') { if (o.gone) o.gone(live[li]); arr.delete(at, 1); li++; changed = true; }
      else { arr.insert(at, [o.make(want[wi])]); if (o.came) o.came(want[wi]); at++; wi++; changed = true; }
    }
    return changed;
  }
  function indexOfId(arr, id) {
    for (var i = 0; i < arr.length; i++) if (idOf(arr.get(i)) === id) return i;
    return -1;
  }
  /* Where an entry that is missing goes: after the nearest entry that preceded it in the version and is still
   * here; failing that, before the nearest that followed it; failing that, at the end. */
  function placeFor(arr, order, id) {
    var at = order.indexOf(id), j, k;
    if (at < 0) return arr.length;
    for (j = at - 1; j >= 0; j--) { k = indexOfId(arr, order[j]); if (k >= 0) return k + 1; }
    for (j = at + 1; j < order.length; j++) { k = indexOfId(arr, order[j]); if (k >= 0) return k; }
    return arr.length;
  }

  /* ── a block (paragraph, figure, table, equation, subheading, list) ── */

  function buildOutlineItem(c, it) {
    var im = new c.Y.Map();
    if (it.id) im.set('id', it.id);
    im.set('depth', it.depth || 0);
    im.set('text', new c.Y.Text(str(it.text)));
    im.set('claim_id', it.claim_id || null);
    return im;
  }
  function buildBlock(c, b) {
    var Y = c.Y, m = new Y.Map();
    if (b.id !== undefined) m.set('id', b.id);
    if (b.kind !== undefined) m.set('kind', b.kind);
    m.set('status', b.status || 'draft');
    m.set('skeleton', new Y.Text(str(b.skeleton)));
    m.set('body', new Y.Text(str(b.body)));
    var attrs = new Y.Map();
    Object.keys(b.attrs || {}).forEach(function (k) { attrs.set(k, build(c, b.attrs[k])); });
    m.set('attrs', attrs);
    var items = b.skeleton_items || [];
    if (items.length) {
      var sk = new Y.Array();
      sk.insert(0, items.map(function (it) { return buildOutlineItem(c, it || {}); }));
      m.set('skeleton_items', sk);
    }
    return m;
  }
  function patchOutline(c, m, items) {
    var Y = c.Y, sk = m.get('skeleton_items');
    if (!(sk instanceof Y.Array)) {
      if (!items.length) return false;
      var fresh = new Y.Array();
      fresh.insert(0, items.map(function (it) { return buildOutlineItem(c, it || {}); }));
      m.set('skeleton_items', fresh);
      return true;
    }
    return syncList(c, sk, items, {
      liveId: function (im) { return isMap(im) ? str(im.get('id')) : null; },
      wantId: function (it) { return str(it && it.id); },
      make: function (it) { return buildOutlineItem(c, it || {}); },
      patch: function (im, it) {
        var ch = false;
        if ((im.get('depth') || 0) !== (it.depth || 0)) { im.set('depth', it.depth || 0); ch = true; }
        if (patchTextKey(c, im, 'text', it.text)) ch = true;
        if ((im.get('claim_id') || null) !== (it.claim_id || null)) { im.set('claim_id', it.claim_id || null); ch = true; }
        return ch;
      },
    });
  }
  function patchBlock(c, m, b) {
    var Y = c.Y;
    if (same(c, c.Bundle.snapBlock(m, Y), b)) return false;
    if (b.kind !== undefined && m.get('kind') !== b.kind) m.set('kind', b.kind);
    if ((m.get('status') || 'draft') !== (b.status || 'draft')) m.set('status', b.status || 'draft');
    patchTextKey(c, m, 'skeleton', b.skeleton);
    patchTextKey(c, m, 'body', b.body);
    var attrs = m.get('attrs');
    if (attrs instanceof Y.Map) patchEntries(c, attrs, b.attrs || {});
    else {
      var fresh = new Y.Map();
      Object.keys(b.attrs || {}).forEach(function (k) { fresh.set(k, build(c, b.attrs[k])); });
      m.set('attrs', fresh);
    }
    patchOutline(c, m, b.skeleton_items || []);
    return true;
  }
  function touchSec(c, secId) { if (secId) c.rep._touchedSecs[secId] = true; }
  /* The callbacks for a list of blocks. `owner`: the live section's id, or '' for a "not yet placed" library. */
  function blockList(c, owner) {
    return {
      liveId: function (m) { return isMap(m) ? idOf(m) : null; },
      wantId: function (b) { return str(b && b.id); },
      make: function (b) { return buildBlock(c, b); },
      patch: function (m, b) {
        if (!patchBlock(c, m, b)) return false;
        c.rep._patched.push(idOf(m)); touchSec(c, owner);
        return true;
      },
      gone: function (m) { c.rep._gone.push(idOf(m)); touchSec(c, owner); },
      came: function (b) { c.rep._came.push(str(b.id)); touchSec(c, owner); },
    };
  }

  /* ── a section ── */

  function buildSection(c, s) {
    var Y = c.Y, m = new Y.Map();
    if (s.id !== undefined) m.set('id', s.id);
    if (s.kind !== undefined) m.set('kind', s.kind);
    m.set('label', new Y.Text(str(s.label)));
    m.set('order', s.order || 0);
    m.set('status', s.status || 'draft');
    if (s.style_overrides !== undefined && s.style_overrides !== null && !emptyObject(s.style_overrides)) m.set('style_overrides', own(s.style_overrides));
    SEC_NULLABLE.forEach(function (k) { if (s[k]) m.set(k, own(s[k])); });
    if (s.appendix) m.set('appendix', true);
    if (s.uploaded_file && typeof s.uploaded_file === 'object') m.set('uploaded_file', own(s.uploaded_file));
    var kids = new Y.Array();
    var blocks = (s.children || []).map(function (b) { return buildBlock(c, b); });
    if (blocks.length) kids.insert(0, blocks);
    m.set('children', kids);
    return m;
  }
  /* Everything of a section but its paragraphs. */
  function patchSectionFields(c, m, s) {
    var changed = false;
    function set(k, v) { m.set(k, own(v)); changed = true; }
    function drop(k) { m.delete(k); changed = true; }
    if (s.kind !== undefined && m.get('kind') !== s.kind) set('kind', s.kind);
    if (patchTextKey(c, m, 'label', s.label)) changed = true;
    if ((m.get('order') || 0) !== (s.order || 0)) set('order', s.order || 0);
    if ((m.get('status') || 'draft') !== (s.status || 'draft')) set('status', s.status || 'draft');
    var so = m.get('style_overrides') || {}, wantSo = (s.style_overrides === undefined || s.style_overrides === null) ? {} : s.style_overrides;
    if (!same(c, so, wantSo)) { if (emptyObject(wantSo)) drop('style_overrides'); else set('style_overrides', wantSo); }
    SEC_NULLABLE.forEach(function (k) {
      var cur = m.get(k) || null, want = s[k] || null;
      if (same(c, cur, want)) return;
      if (want === null) drop(k); else set(k, want);
    });
    if (!!m.get('appendix') !== !!s.appendix) { if (s.appendix) set('appendix', true); else drop('appendix'); }
    var uf = m.get('uploaded_file');
    uf = (uf && typeof uf === 'object') ? uf : null;
    var wantUf = (s.uploaded_file && typeof s.uploaded_file === 'object') ? s.uploaded_file : null;
    if (!same(c, uf, wantUf)) { if (wantUf) set('uploaded_file', wantUf); else drop('uploaded_file'); }
    if (changed) { c.rep._secPatched.push(idOf(m)); touchSec(c, idOf(m)); }
    return changed;
  }
  function childrenOf(c, m) {
    var kids = m.get('children');
    if (kids instanceof c.Y.Array) return kids;
    m.set('children', new c.Y.Array());
    return m.get('children');
  }
  function patchSection(c, m, s) {
    var a = patchSectionFields(c, m, s);
    var b = syncList(c, childrenOf(c, m), s.children || [], blockList(c, idOf(m)));
    return a || b;
  }

  /* ── the libraries that are not blocks ── */

  function buildEquation(c, e) {
    var m = new c.Y.Map();
    m.set('id', str(e.id));
    m.set('name', new c.Y.Text(str(e.name)));
    m.set('latex', new c.Y.Text(str(e.latex)));
    m.set('type', e.type || 'inline');
    return m;
  }
  function buildValue(c, v) {
    var m = new c.Y.Map();
    VALUE_SCALARS.forEach(function (k) { m.set(k, v[k] === undefined ? null : own(v[k])); });
    var sm = new c.Y.Map(), snap = v.snapshot || {};
    FIELDS.valueSnapshot.forEach(function (k) { sm.set(k, snap[k] || ''); });
    m.set('snapshot', sm);
    return m;
  }
  function syncEquations(c, arr, want) {
    return syncList(c, arr, want, {
      liveId: function (m) { return isMap(m) ? idOf(m) : null; },
      wantId: function (e) { return str(e && e.id); },
      make: function (e) { return buildEquation(c, e); },
      patch: function (m, e) {
        var ch = false;
        if (patchTextKey(c, m, 'name', e.name)) ch = true;
        if (patchTextKey(c, m, 'latex', e.latex)) ch = true;
        if ((m.get('type') || 'inline') !== (e.type || 'inline')) { m.set('type', e.type || 'inline'); ch = true; }
        return ch;
      },
    });
  }
  function syncValues(c, arr, want) {
    return syncList(c, arr, want, {
      liveId: function (m) { return isMap(m) ? idOf(m) : null; },
      wantId: function (v) { return str(v && v.id); },
      make: function (v) { return buildValue(c, v); },
      patch: function (m, v) {
        var cur = c.Bundle.snapValue(m), ch = false;
        VALUE_SCALARS.forEach(function (k) {
          var want = v[k] === undefined ? null : v[k];
          if (!same(c, cur[k], want)) { m.set(k, own(want)); ch = true; }
        });
        var snap = v.snapshot || {};
        if (!same(c, cur.snapshot, { name: snap.name || '', vendor: snap.vendor || '', catalogue_number: snap.catalogue_number || '' })) {
          var sm = m.get('snapshot');
          if (!(sm instanceof c.Y.Map)) { sm = new c.Y.Map(); m.set('snapshot', sm); sm = m.get('snapshot'); }
          FIELDS.valueSnapshot.forEach(function (k) { if ((sm.get(k) || '') !== (snap[k] || '')) sm.set(k, snap[k] || ''); });
          ch = true;
        }
        return ch;
      },
    });
  }

  /* ── where the blocks are: sections and the two "not yet placed" libraries ── */

  function liveContainers(c) {
    var out = [], secs = c.paper.get('sections');
    if (secs && typeof secs.forEach === 'function') {
      secs.forEach(function (s) {
        if (isMap(s) && s.get('children') instanceof c.Y.Array) out.push({ key: 'sec:' + idOf(s), sec: s, id: idOf(s), arr: s.get('children') });
      });
    }
    UNPLACED.forEach(function (k) { var a = c.paper.get(k); if (a instanceof c.Y.Array) out.push({ key: 'lib:' + k, lib: k, id: '', arr: a }); });
    return out;
  }
  function targetContainers(target) {
    var out = [];
    (target.sections || []).forEach(function (s) { out.push({ key: 'sec:' + str(s.id), sec: s, blocks: s.children || [], full: !s.__light }); });
    UNPLACED.forEach(function (k) { if (Array.isArray(target[k])) out.push({ key: 'lib:' + k, lib: k, blocks: target[k], full: true }); });
    return out;
  }
  /* A section in the paper whose list of paragraphs is missing (a damaged document) gets an empty one, so that it
   * is found as the section it is and not built a second time. Called only once nothing can stop the restore. */
  function ensureKids(c, secId) {
    var secs = c.paper.get('sections');
    if (!secs || typeof secs.forEach !== 'function') return;
    secs.forEach(function (s) { if (isMap(s) && idOf(s) === secId && !(s.get('children') instanceof c.Y.Array)) s.set('children', new c.Y.Array()); });
  }
  function firstByKey(list, key) { for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i]; return null; }
  function idsOf(blocks) { return blocks.map(function (b) { return str(b && b.id); }); }

  /* One container made to hold what the version's did. */
  function restoreContainer(c, target, key) {
    var T = targetContainers(target), tc = firstByKey(T, key);
    if (!tc) throw fail('not-in-version', 'that part is not in the version');
    if (!tc.full) throw fail('incomplete', 'the version’s content for that part was not supplied');
    if (tc.sec) ensureKids(c, str(tc.sec.id));
    var L = liveContainers(c), lc = firstByKey(L, key);
    var wantIds = Object.create(null);
    idsOf(tc.blocks).forEach(function (id) { wantIds[id] = true; });
    var where = Object.create(null);                 // block id → the container the version had it in
    T.forEach(function (t) { idsOf(t.blocks).forEach(function (id) { if (where[id] === undefined) where[id] = t.key; }); });

    /* the blocks that belong here leave wherever else they are now */
    function evict() {
      L.forEach(function (o) {
        if (o === lc) return;
        for (var i = o.arr.length - 1; i >= 0; i--) {
          var id = idOf(o.arr.get(i));
          // (a block with no id cannot be told from another with none: it is never taken from where it is)
          if (id && wantIds[id]) { c.rep._gone.push(id); touchSec(c, o.id); o.arr.delete(i, 1); }
        }
      });
    }

    if (!lc) {                                        // a section that has been removed: build it where it was
      var secs = c.paper.get('sections');
      if (!tc.sec || !(secs instanceof c.Y.Array)) throw fail('no-structure', 'this manuscript has no place to put that back');
      evict();
      secs.insert(placeFor(secs, (target.sections || []).map(function (s) { return str(s.id); }), str(tc.sec.id)), [buildSection(c, tc.sec)]);
      c.rep._secCame.push(str(tc.sec.id));
      idsOf(tc.blocks).forEach(function (id) { c.rep._came.push(id); });
      return;
    }

    if (lc.sec) patchSectionFields(c, lc.sec, tc.sec);
    evict();
    /* blocks here that the version had somewhere else: they go home, as they are now */
    var strays = [];
    lc.arr.forEach(function (b) {
      var id = idOf(b);
      if (id && !wantIds[id] && where[id] !== undefined && where[id] !== key) strays.push({ id: id, snap: c.Bundle.snapBlock(b, c.Y), home: where[id] });
    });
    syncList(c, lc.arr, tc.blocks, blockList(c, lc.id));
    strays.forEach(function (st) {
      var home = firstByKey(L, st.home);
      if (!home) {                                    // its section is gone: it stays, at the end
        lc.arr.insert(lc.arr.length, [buildBlock(c, st.snap)]);
        c.rep.kept.push(st.id);
        c.rep._came.push(st.id);
        return;
      }
      if (indexOfId(home.arr, st.id) >= 0) return;    // already there (the id was in the paper twice): this copy is dropped
      var order = idsOf(firstByKey(T, st.home).blocks);
      home.arr.insert(placeFor(home.arr, order, st.id), [buildBlock(c, st.snap)]);
      c.rep._came.push(st.id); touchSec(c, home.id);
    });
  }

  function restoreBlock(c, target, id) {
    if (!id) throw fail('bad-scope', 'which paragraph?');
    var T = targetContainers(target), tc = null, tb = null, light = false, i, j;
    for (i = 0; i < T.length && !tb; i++) {
      for (j = 0; j < T[i].blocks.length; j++) {
        if (str(T[i].blocks[j] && T[i].blocks[j].id) !== id) continue;
        if (!T[i].full) { light = true; break; }
        tc = T[i]; tb = T[i].blocks[j]; break;
      }
    }
    if (!tb) throw light ? fail('incomplete', 'the version’s content for that paragraph was not supplied') : fail('not-in-version', 'that paragraph is not in the version');
    var L = liveContainers(c);
    for (i = 0; i < L.length; i++) {
      var at = indexOfId(L[i].arr, id);
      if (at < 0) continue;
      if (patchBlock(c, L[i].arr.get(at), tb)) { c.rep._patched.push(id); touchSec(c, L[i].id); }
      return;
    }
    if (tc.sec) { ensureKids(c, str(tc.sec.id)); L = liveContainers(c); }
    var home = firstByKey(L, tc.key);
    if (!home) throw fail('section-gone', 'the section that paragraph was in is no longer in the manuscript');
    home.arr.insert(placeFor(home.arr, idsOf(tc.blocks), id), [buildBlock(c, tb)]);
    c.rep._came.push(id); touchSec(c, home.id);
  }

  function restoreLib(c, target, key) {
    if (LIBS.indexOf(key) < 0) throw fail('bad-scope', 'no such library: ' + key);
    if (!Array.isArray(target[key])) throw fail('incomplete', 'the version’s content for that library was not supplied');
    var before = c.rep._gone.length + c.rep._came.length + c.rep._patched.length, changed;
    if (UNPLACED.indexOf(key) >= 0) {
      restoreContainer(c, target, 'lib:' + key);
      changed = c.rep._gone.length + c.rep._came.length + c.rep._patched.length !== before;
    } else {
      var arr = c.paper.get(key);
      if (!(arr instanceof c.Y.Array)) throw fail('no-structure', 'this manuscript has no ' + key);
      changed = key === 'equation_library' ? syncEquations(c, arr, target[key]) : syncValues(c, arr, target[key]);
    }
    if (changed) c.rep.libs.push(key);
  }

  function restorePaper(c, target) {
    if ((target.sections || []).some(function (s) { return s && s.__light; })) throw fail('incomplete', 'the version’s content was not supplied in full');
    LIBS.forEach(function (k) { if (!Array.isArray(target[k])) throw fail('incomplete', 'the version’s content was not supplied in full'); });
    var secs = c.paper.get('sections'), meta = c.paper.get('meta');
    if (!(secs instanceof c.Y.Array) || !isMap(meta) || LIBS.some(function (k) { return !(c.paper.get(k) instanceof c.Y.Array); })) {
      throw fail('no-structure', 'this manuscript has not been opened far enough to restore into');
    }
    if (patchTextKey(c, meta, 'title', target.title)) c.rep.title = true;
    syncList(c, secs, target.sections || [], {
      liveId: function (m) { return isMap(m) ? idOf(m) : null; },
      wantId: function (s) { return str(s && s.id); },
      make: function (s) { return buildSection(c, s); },
      patch: function (m, s) { return patchSection(c, m, s); },
      gone: function (m) {
        c.rep._secGone.push(idOf(m)); touchSec(c, idOf(m));
        var kids = m.get('children');
        if (kids && typeof kids.forEach === 'function') kids.forEach(function (b) { c.rep._gone.push(idOf(b)); });
      },
      came: function (s) { c.rep._secCame.push(str(s.id)); idsOf(s.children || []).forEach(function (id) { c.rep._came.push(id); }); },
    });
    if (syncEquations(c, c.paper.get('equation_library'), target.equation_library)) c.rep.libs.push('equation_library');
    if (syncValues(c, c.paper.get('value_library'), target.value_library)) c.rep.libs.push('value_library');
    UNPLACED.forEach(function (k) { if (syncList(c, c.paper.get(k), target[k], blockList(c, ''))) c.rep.libs.push(k); });
  }

  /* ── reading the result back ── */

  function findBlock(content, id) {
    var i, j, s;
    for (i = 0; i < (content.sections || []).length; i++) {
      s = content.sections[i];
      for (j = 0; j < (s.children || []).length; j++) if (str(s.children[j].id) === id) return s.children[j];
    }
    for (i = 0; i < UNPLACED.length; i++) {
      var lib = content[UNPLACED[i]] || [];
      for (j = 0; j < lib.length; j++) if (str(lib[j].id) === id) return lib[j];
    }
    return null;
  }
  function findSection(content, id) {
    for (var i = 0; i < (content.sections || []).length; i++) if (str(content.sections[i].id) === id) return content.sections[i];
    return null;
  }
  function without(blocks, kept) {
    if (!kept.length) return blocks;
    return blocks.filter(function (b) { return kept.indexOf(str(b.id)) < 0; });
  }
  /* Does the part in scope now read exactly as the version has it? */
  function reads(c, now, target, scope, kept) {
    if (scope.kind === 'paper') {
      var pick = function (x) { var o = {}; FIELDS.paper.forEach(function (k) { o[k] = k === 'title' ? str(x.title) : (x[k] || []); }); return o; };
      return same(c, pick(now), pick(target));
    }
    if (scope.kind === 'section') {
      var ns = findSection(now, scope.id), ts = findSection(target, scope.id);
      if (!ns || !ts) return false;
      return same(c, Object.assign({}, ns, { children: without(ns.children || [], kept) }), ts);
    }
    if (scope.kind === 'block') {
      var nb = findBlock(now, scope.id), tb = findBlock(target, scope.id);
      return !!nb && !!tb && same(c, nb, tb);
    }
    if (scope.kind === 'lib') return same(c, UNPLACED.indexOf(scope.key) >= 0 ? without(now[scope.key] || [], kept) : (now[scope.key] || []), target[scope.key] || []);
    return false;
  }

  /* A target that is not the shape a version has would make the change stop half-way: it is looked over first. */
  function wellFormed(target) {
    var bad = function (what) { throw fail('bad-target', 'the version\u2019s content cannot be read (' + what + ')'); };
    var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
    var blocks = function (list, light, what) {
      if (!Array.isArray(list)) bad(what);
      list.forEach(function (b) {
        if (!isObj(b)) bad(what);
        if (light) return;
        if (b.attrs !== undefined && b.attrs !== null && !isObj(b.attrs)) bad(what + ': attrs');
        if (b.skeleton_items !== undefined && b.skeleton_items !== null && !Array.isArray(b.skeleton_items)) bad(what + ': outline');
      });
    };
    if (!isObj(target)) bad('nothing to read');
    if (target.sections !== undefined && !Array.isArray(target.sections)) bad('sections');
    (target.sections || []).forEach(function (s) {
      if (!isObj(s)) bad('a section');
      if (s.children !== undefined) blocks(s.children, !!s.__light, 'a section\u2019s paragraphs');
    });
    LIBS.forEach(function (k) {
      if (target[k] === undefined) return;
      if (UNPLACED.indexOf(k) >= 0) blocks(target[k], false, k);
      else if (!Array.isArray(target[k]) || target[k].some(function (e) { return !isObj(e); })) bad(k);
    });
  }
  /* Everything the change takes away or alters, as it stood: the blocks it changes, removes or rebuilds, the
   * sections it changes, the title and the libraries if it changes them. Two reports with the same `was` would
   * destroy the same content. */
  function wasOf(c, before, out) {
    var seen = Object.create(null), blocks = [], secs = [];
    out.touched.forEach(function (id) { seen[id] = true; });
    (before.sections || []).forEach(function (s) {
      if (out.touchedSections.indexOf(str(s.id)) >= 0) secs.push(Object.assign({}, s, { children: (s.children || []).map(function (b) { return str(b.id); }) }));
      (s.children || []).forEach(function (b) { if (seen[str(b.id)]) blocks.push(b); });
    });
    UNPLACED.forEach(function (k) { (before[k] || []).forEach(function (b) { if (seen[str(b.id)]) blocks.push(b); }); });
    return c.Core.canonical({ b: blocks, s: secs, t: out.title ? str(before.title) : null, l: out.libs.map(function (k) { return [k, before[k] || []]; }) });
  }

  function uniq(list) { var seen = Object.create(null), out = []; list.forEach(function (x) { if (!seen[x]) { seen[x] = true; out.push(x); } }); return out; }

  /** Make the part of conn.yDoc named by `scope` read as `target` has it. One transaction (origin 'restore', or
   *  opts.origin). Throws (code: not-in-version | incomplete | section-gone | bad-scope | bad-target |
   *  no-structure) BEFORE changing anything when it cannot. (A fault this file does not foresee would stop the
   *  transaction part-way: run() and the panel always do the change to a copy first, so they meet it there.)
   *  → { changed, equal, title, libs: [key], kept: [block id],
   *      blocks:   { patched, inserted, removed, moved },      ids
   *      sections: { patched, inserted, removed },             ids
   *      touched: [block ids that were in the paper and are changed, removed or rebuilt],
   *      touchedSections: [section ids that were in the paper and are changed or removed],
   *      was: a string that is equal for two changes that take away or alter the same content } */
  function apply(conn, target, scope, opts) {
    opts = opts || {};
    var c = { Y: conn.Y, doc: conn.yDoc, Core: dep('PaperVersionCore'), Bundle: dep('PaperExportBundle'), rep: null };
    c.paper = c.doc.getMap('paper');
    c.rep = { changed: false, equal: false, title: false, libs: [], kept: [],
      _gone: [], _came: [], _patched: [], _secGone: [], _secCame: [], _secPatched: [], _touchedSecs: Object.create(null) };
    target = target || {};
    scope = scope || {};
    if (['paper', 'section', 'block', 'lib'].indexOf(scope.kind) < 0) throw fail('bad-scope', 'restore what?');
    wellFormed(target);
    var before = c.Bundle.serialize({ Y: c.Y, yDoc: c.doc });
    var liveSecIds = Object.create(null);
    (before.sections || []).forEach(function (s) { liveSecIds[str(s.id)] = true; });
    c.doc.transact(function () {
      if (scope.kind === 'paper') restorePaper(c, target);
      else if (scope.kind === 'section') restoreContainer(c, target, 'sec:' + str(scope.id));
      else if (scope.kind === 'block') restoreBlock(c, target, str(scope.id));
      else restoreLib(c, target, scope.key);
    }, opts.origin || 'restore');
    var r = c.rep, now = c.Bundle.serialize({ Y: c.Y, yDoc: c.doc });
    var came = Object.create(null), gone = Object.create(null);
    r._came.forEach(function (id) { came[id] = true; });
    r._gone.forEach(function (id) { gone[id] = true; });
    var out = {
      changed: !same(c, before, now),
      equal: reads(c, now, target, scope, r.kept),
      title: r.title, libs: uniq(r.libs), kept: uniq(r.kept),
      blocks: {
        patched: uniq(r._patched),
        inserted: uniq(r._came.filter(function (id) { return !gone[id]; })),
        removed: uniq(r._gone.filter(function (id) { return !came[id]; })),
        moved: uniq(r._gone.filter(function (id) { return came[id]; })),
      },
      sections: { patched: uniq(r._secPatched), inserted: uniq(r._secCame), removed: uniq(r._secGone) },
      touched: uniq(r._patched.concat(r._gone)),
      touchedSections: Object.keys(r._touchedSecs).filter(function (id) { return liveSecIds[id]; }),
    };
    out.was = wasOf(c, before, out);
    return out;
  }

  /** What apply() would do, found by doing it to a copy. Throws what apply() would throw.
   *  The report also carries `bytes`: the size of the edit the change would be. */
  function preview(conn, target, scope) {
    var Y = conn.Y, copy = new Y.Doc(), bytes = 0;
    try {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(conn.yDoc));
      copy.on('update', function (u) { bytes += u.length; });
      var rep = apply({ Y: Y, yDoc: copy }, target, scope, { origin: 'preview' });
      rep.bytes = bytes;
      return rep;
    } finally { copy.destroy(); }
  }

  /* ── the procedure a person starts ── */

  /* How long a claim that was never finished (its page closed in the middle) keeps others out. The rules say the
   * same. A claim that WAS finished frees the paper at once. */
  var CLAIM_MS = 5 * 60 * 1000;
  /* An edit is one Firestore document (1 MiB, and the bytes are stored as base64: four characters for three
   * bytes). A restore that would be a larger edit than this could never be written, so it is not started. Only
   * a whole paper near the size the job itself refuses to save can reach it. */
  var MAX_EDIT_BYTES = 700000;
  function within(p, ms, code) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(fail(code || 'timeout', 'no answer in ' + Math.round(ms / 1000) + ' s')); } }, ms);
      Promise.resolve(p).then(function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
  }
  function names(list) {
    if (list.length < 2) return list.join('');
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }
  /* A reason this restore must not run now, or null. */
  function refusal(session, rep) {
    var conn = session.conn, who = [], done = [];
    if (rep.bytes > MAX_EDIT_BYTES) {
      return { code: 'too-large', message: 'This is more than can be put back in one step (' + Math.round(rep.bytes / 1024) + ' KB). Put it back a section at a time.' };
    }
    var presence = (conn && typeof conn.getPresence === 'function') ? conn.getPresence() : [];
    (presence || []).forEach(function (p) {
      if (!p || p.isSelf || !p.focusBlockId) return;
      var n = p.name || 'A co-author';
      if (rep.touched.indexOf(String(p.focusBlockId)) >= 0 && who.indexOf(n) < 0) who.push(n);
    });
    if (who.length) {
      return { code: 'others', message: names(who) + (who.length > 1 ? ' are' : ' is') + ' writing in a paragraph this would change. ' +
        'Put it back when they have finished: what is being typed there could be lost.' };
    }
    var secs = conn.yDoc.getMap('paper').get('sections');
    if (secs && typeof secs.forEach === 'function') {
      secs.forEach(function (s) {
        if (!isMap(s) || !s.get('completed_at')) return;
        if (rep.touchedSections.indexOf(idOf(s)) >= 0) done.push('“' + (textOf(s.get('label')) || s.get('kind') || 'Section') + '”');
      });
    }
    if (done.length) {
      return { code: 'complete', message: (done.length > 1 ? 'The sections ' + names(done) + ' are' : 'The section ' + done[0] + ' is') +
        ' marked complete, which locks ' + (done.length > 1 ? 'them' : 'it') + '. Set ' + (done.length > 1 ? 'them' : 'it') + ' back to draft in the editor, then restore again.' };
    }
    return null;
  }
  /* The claim: one document the rules give to one author until that author marks it done, or for CLAIM_MS if they
   * never do. It is marked done only once the holder's edit is on the server, so whoever takes it next can read
   * that edit (catchUp) before working out their own. `done` true: let go of it.
   * → { ok } | { ok, unruled } | { ok: false, code, message } */
  function claim(session, what, done) {
    var ref = session.db.collection('papers').doc(session.paperId).collection('yjs_control').doc('restore');
    var stamp = { by: session.uid, name: String(session.name || '').slice(0, 120), at: session.serverTimestamp(), what: String(what || '').slice(0, 200), done: !!done };
    var off = { ok: false, code: 'offline', message: 'The lab cloud could not be reached, so nothing was changed. Check the connection and try again.' };
    return within(ref.set(stamp), 10000).then(function () { return { ok: true }; }, function (err) {
      if (!err || err.code !== 'permission-denied') return off;
      return within(ref.get({ source: 'server' }), 10000).then(function (d) {
        var x = d.exists ? (d.data() || {}) : null;
        if (x && x.by && x.by !== session.uid && x.done !== true) {
          return { ok: false, code: 'held', message: (x.name || 'A co-author') + ' is putting part of this manuscript back, and it has not finished saving. ' +
            'Try again in a minute, so that two restores do not land on top of each other. (If their page closed in the middle of it, the manuscript is free again five minutes after they started.)' };
        }
        /* Refused, and nobody holds it: the rule for this claim is not deployed yet (the page reached the site
         * before `firebase deploy --only firestore:rules`). Go on without it. */
        return { ok: true, unruled: true };
      }, function () { return off; });
    });
  }

  /** run(session, o) → Promise<{ ok, code, message, report, before, kept }>
   *  session: { paperId, conn, db, uid, name, canEdit, serverTimestamp(), afterRestore?() }
   *  o: { target, scope, what: 'the section “Results”', source: 'version 12', onStep(text) }
   *  Never rejects: every way of stopping is a result with ok: false and a sentence to show. */
  async function run(session, o) {
    var conn = session.conn, step = (o && typeof o.onStep === 'function') ? o.onStep : function () {};
    var what = o.what || 'part of the manuscript', source = o.source || 'an earlier version';
    var before = null;
    var stop = function (code, message) { return { ok: false, code: code, message: message, before: before }; };
    var OFFLINE = 'The lab cloud could not be reached, so nothing was changed. Check the connection and try again.';
    if (!session.canEdit || !conn) return stop('read-only', 'Only an author who can edit this manuscript can restore.');
    if (typeof conn.isLocked === 'function' && conn.isLocked()) return stop('locked', 'This manuscript is checked out, so it cannot be changed here.');

    /* The change, worked out on a copy. → { no: a result to stop with } | { report } */
    function work() {
      var report;
      try { report = preview(conn, o.target, o.scope); }
      catch (err) {
        if (err && err.code === 'section-gone') return { no: stop('section-gone', 'The section that paragraph was in is no longer in the manuscript. Put the section back instead.') };
        return { no: stop((err && err.code) || 'error', 'This could not be worked out, so nothing was changed (' + ((err && err.message) || err) + ').') };
      }
      if (!report.changed) return { no: stop('nothing', 'This already reads as it did then: there is nothing to put back.') };
      if (!report.equal) return { no: stop('inexact', 'This could not be put back exactly as it was, so nothing was changed. Tell Alex which version and which part.') };
      var r = refusal(session, report);
      return r ? { no: stop(r.code, r.message) } : { report: report };
    }

    try {
      step('Checking…');
      var st = typeof conn.flush === 'function' ? await conn.flush(10000) : null;
      if (st && st.state && st.state !== 'saved') {
        return stop('unsaved', 'Some of what was typed on this page has not reached the lab cloud yet, so a copy of the manuscript as it is now cannot be kept. Wait until the page says Saved, then restore again.');
      }
      var claimed = what + ' from ' + source;
      var cl = await claim(session, claimed);
      if (!cl.ok) return stop(cl.code, cl.message);
      /* Let go of the claim (not waited for). Only ever called when nothing of this restore is still on its way to
       * the server. */
      var release = function () { if (!cl.unruled) { try { claim(session, claimed, true).catch(function () {}); } catch (e) {} } };
      if (typeof conn.catchUp === 'function' && (await conn.catchUp(10000)) === false) { release(); return stop('offline', OFFLINE); }
      var first = work();
      if (first.no) { release(); return first.no; }

      /* The copy, then the change. The copy is of what the SERVER held when it was made. Whatever the change takes
       * away must be in it: so if what the change would take away is not what it was before the copy was asked
       * for (a co-author's sentence arrived in the paragraph meanwhile), the copy is kept again. */
      var prev = first.report, done = null;
      for (var round = 0; ; round++) {
        step('Keeping a copy of the manuscript as it is now…');
        try {
          if (typeof conn.keepBefore !== 'function') throw new Error('this page cannot keep one');
          before = await conn.keepBefore(('Before putting ' + what + ' back from ' + source).slice(0, 120));
        } catch (err) {
          release();
          return stop('no-copy', 'A copy of the manuscript as it is now could not be kept (' + ((err && err.message) || err) + '), so nothing was changed.');
        }
        /* The claim again (keeping the copy may have taken a while), and everything the server has, again. */
        if (!cl.unruled) {
          var cl2 = await claim(session, claimed);
          if (!cl2.ok) return stop(cl2.code, cl2.message);
        }
        if (typeof conn.catchUp === 'function' && (await conn.catchUp(10000)) === false) { release(); return stop('offline', OFFLINE); }
        step('Putting it back…');
        var second = work();                   // afresh: co-authors' edits have kept arriving
        if (second.no) { release(); return second.no; }
        if (second.report.was === prev.was) break;
        if (round >= 2) {
          release();
          return stop('changed', 'What would be replaced kept changing while a copy of the manuscript was being kept, so nothing was changed. Someone is writing there: try again when they have finished.');
        }
        prev = second.report;
      }
      /* (nothing is awaited between the check above and the change below) */
      done = apply(conn, o.target, o.scope, { origin: 'restore' });
      if (typeof session.afterRestore === 'function') { try { session.afterRestore(done); } catch (e) {} }

      step('Saving…');
      var st2 = typeof conn.flush === 'function' ? await conn.flush(15000) : null;
      var saved = !st2 || !st2.state || st2.state === 'saved';
      /* The claim is let go once the edit is on the server, and not before: the next person to restore reads it
       * from there. If it is not saved yet, that waits for the page to say it is. */
      if (saved) release();
      else if (typeof conn.onSaveState === 'function' && !cl.unruled) {
        var off = conn.onSaveState(function (st3) { if (st3 && st3.state === 'saved') { try { if (typeof off === 'function') off(); } catch (e) {} release(); } });
      }
      /* A version named for the restore. Its number is not waited for: the list shows it when it is read again. */
      var after = null;
      if (saved && typeof conn.requestJob === 'function') {
        try { after = Promise.resolve(conn.requestJob('now', { version: { kind: 'restored', label: ('Put ' + what + ' back from ' + source).slice(0, 120) } })).catch(function () { return null; }); }
        catch (e) { after = null; }
      }
      var copy = before && before.n ? 'The manuscript as it was just before is kept as version ' + before.n + '.'
        : 'The manuscript as it was just before is kept as a snapshot, under Earlier snapshots.';
      var left = !done.kept.length ? '' : (done.kept.length === 1
        ? ' One paragraph that had been moved here from a section no longer in the manuscript was left at the end.'
        : ' ' + done.kept.length + ' paragraphs that had been moved here from a section no longer in the manuscript were left at the end.');
      return { ok: true, code: saved ? 'done' : 'done-unsaved', report: done, before: before, kept: done.kept, after: after,
        message: (done.equal ? 'Put back. ' : 'Put back, though not exactly as it was: compare again to see what differs. ') + copy + left +
          (saved ? '' : ' It has not reached the lab cloud yet: keep this page open until it says Saved.') };
    } catch (err) {
      if (typeof release === 'function' && !done) release();       // (not once the change is made: its edit may not be saved)
      return stop('error', 'The restore stopped (' + ((err && err.message) || err) + '). ' + (before ? 'A copy of the manuscript as it was is kept.' : 'Nothing was changed.'));
    }
  }

  root.PaperRestore = { apply: apply, preview: preview, run: run, refusal: refusal, FIELDS: FIELDS, CLAIM_MS: CLAIM_MS, MAX_EDIT_BYTES: MAX_EDIT_BYTES };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
