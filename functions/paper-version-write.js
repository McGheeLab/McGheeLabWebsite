/* ================================================================
   paper-version-write.js — V4.121 — a version of a paper, written by
   the job that folds its edits (paper-yjs-job-core.js)
   ================================================================
   Plan: CodeLog/ClaudesPlan/V4.121_paper_versions.md.

   A version is what the paper SAID, not how the editor held it:
     papers/{id}/versions/{000012}     the index (per section: its hash
                                       and each block's id and hash),
                                       what changed since the version
                                       before, and whose edits did it
     papers/{id}/versionBlobs/{hash}   one section's content (or one
                                       library's) as canonical JSON,
                                       named by its SHA-256; written once
     papers/{id}/yjs_control/lastBy    per paragraph: who last changed it

   The content comes from the page's own serializer and the index from
   the page's own comparison code (functions/shared/, byte-equal copies),
   so a hash made here means the same as one made in a browser.

   WHO CHANGED WHAT. The job replays the edits it has not folded yet,
   one at a time, in commit order. watch() listens to each transaction
   and notes where its changes landed (walking up from each changed Yjs
   type to the block, the section, or the top-level key that holds it;
   and, where a list changed, which blocks are new in it and which are
   gone from it) under the uid of that edit's author, which the rules
   force to be the writer. write() then compares the new index with the
   last version's: a block whose hash changed is credited to those whose
   edits touched it, a new one to whoever created it, a removed one to
   whoever took it out. A move is a delete and a re-insert in Yjs;
   because the comparison is by content, a move is reported as a move
   and nobody is credited with rewriting the paragraph.

   watch() runs DURING the fold (inside Yjs's apply) and therefore
   swallows its own errors. write() runs after the saved state is
   written; the caller catches what it throws and gives it a deadline,
   so neither can cost the fold. A fold whose version could not be
   written hands its credits to the next run (pack / unpack / merge).

   Firebase cost — one version
     reads:   1 (the last version) + 1 per person credited (their name)
     writes:  1 version + 1 per section or library whose content is new
              + 1 lastBy
     runs:    when a fold changed the content, or an author asked
     idle:    0
   ================================================================ */
'use strict';
const crypto = require('crypto');
const { Core, Bundle } = require('./shared/load');

const MAX_BLOB_CHARS = 900000;        // one section as JSON; the document limit is 1,048,576 bytes
const MAX_LIST = 400;                 // changes listed in one version
const TOP_KEYS = ['meta', 'sections', 'equation_library', 'figure_unplaced', 'table_unplaced', 'value_library'];

function sha(s) { return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex').slice(0, 32); }
function pad(n) { return String(n).padStart(6, '0'); }
function clean(s, max) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max); }

/** Listen to a document while edits are applied to it. Call author(uid) before each edit; done() returns where each
 *  person's edits landed: maps from a block id / section id / top-level key to a Set of uids.
 *    blocks  something inside that block changed, or the block was created (also by a move, which re-creates it)
 *    gone    that block left its section (deleted, or moved away)
 *    struct  that section's list of blocks changed
 *    secs    one of that section's own fields changed (label, status…), or the section was created
 *    top     that top-level key changed (the list of sections, the title, a library)
 *  Yjs does not report a type created in a transaction as "changed" in it, so content that arrives whole (a new
 *  section with its paragraphs, an import that rebuilds the paper) is found by looking at what is NEW in a list that
 *  changed; and what a change took away is found by remembering what each section held.
 *  Nothing here may throw: it runs inside Yjs's own apply, and a throw would be taken for an unreadable edit. */
function watch(Y, doc) {
  const paperMap = doc.getMap('paper');
  const T = { blocks: new Map(), gone: new Map(), struct: new Map(), secs: new Map(), top: new Map() };
  let uid = '';
  const add = (map, key) => {
    if (!uid || key == null || key === '') return;
    key = String(key);
    let set = map.get(key);
    if (!set) map.set(key, set = new Set());
    set.add(uid);
  };
  const isMap = (t) => !!t && typeof t.get === 'function' && typeof t.forEach === 'function';
  const blocksOf = (sec) => {
    const out = [];
    const kids = sec.get('children');
    if (kids && typeof kids.forEach === 'function') kids.forEach((b) => { if (isMap(b)) out.push(b); });
    return out;
  };
  const sectionsNow = () => {
    const out = [];
    const arr = paperMap.get('sections');
    if (arr && typeof arr.forEach === 'function') arr.forEach((sec) => { if (isMap(sec)) out.push(sec); });
    return out;
  };
  /* Was this type created by the transaction? (Its item's clock is at or past where that client stood before.) */
  const isNew = (type, tr) => {
    const it = type && type._item;
    if (!it || !it.id) return false;
    return (tr.beforeState.get(it.id.client) || 0) <= it.id.clock;
  };
  const known = new Map();                       // section id → Set of the block ids it held
  const idSet = (sec) => new Set(blocksOf(sec).map((b) => String(b.get('id'))));
  sectionsNow().forEach((sec) => known.set(String(sec.get('id')), idSet(sec)));

  /* A section's list of blocks changed: credit what is new in it, and what is gone from it. */
  function relist(sec, tr) {
    const secId = String(sec.get('id'));
    const before = known.get(secId) || new Set();
    const now = new Set();
    blocksOf(sec).forEach((b) => {
      const id = String(b.get('id'));
      now.add(id);
      if (isNew(b, tr)) add(T.blocks, id);
    });
    before.forEach((id) => { if (!now.has(id)) add(T.gone, id); });
    known.set(secId, now);
  }

  function onTransaction(tr) {
    if (!uid) return;
    try {
      tr.changed.forEach((keys, type) => {
        const chain = [];
        let t = type, guard = 0;
        while (t && t !== paperMap && guard++ < 64) { chain.push(t); t = t.parent; }
        if (t !== paperMap) return;                          // not under the paper map
        if (!chain.length) { keys.forEach((k) => add(T.top, k || '*')); return; }   // a top-level key was set
        const top = chain[chain.length - 1];
        let key = '';
        for (let i = 0; i < TOP_KEYS.length; i++) if (paperMap.get(TOP_KEYS[i]) === top) { key = TOP_KEYS[i]; break; }
        if (!key) return;
        if (key !== 'sections') {
          add(T.top, key);
          if ((key === 'figure_unplaced' || key === 'table_unplaced') && chain.length >= 2) {
            const b = chain[chain.length - 2];
            if (isMap(b)) add(T.blocks, b.get('id'));
          }
          return;
        }
        if (chain.length === 1) {                            // the list of sections: one added, removed or moved
          add(T.top, 'sections');
          const here = new Set();
          sectionsNow().forEach((sec) => {
            const secId = String(sec.get('id'));
            here.add(secId);
            if (isNew(sec, tr)) { add(T.secs, secId); add(T.struct, secId); relist(sec, tr); }
          });
          known.forEach((ids, secId) => {
            if (here.has(secId)) return;
            ids.forEach((id) => add(T.gone, id));            // a section removed takes its blocks with it
            known.delete(secId);
          });
          return;
        }
        const sec = chain[chain.length - 2];
        if (!isMap(sec)) return;
        const secId = sec.get('id');
        const below = chain.length >= 3 ? chain[chain.length - 3] : null;
        if (below && below === sec.get('children')) {
          if (chain.length === 3) { add(T.struct, secId); relist(sec, tr); }   // the list of blocks itself
          else {
            const b = chain[chain.length - 4];
            if (isMap(b)) add(T.blocks, b.get('id'));
          }
        } else {
          add(T.secs, secId);                                // the section's own fields
        }
      });
    } catch (err) {
      T.error = String((err && err.message) || err).slice(0, 200);
    }
  }
  doc.on('afterTransaction', onTransaction);
  return {
    author(u) { uid = typeof u === 'string' ? u : ''; },
    done() { doc.off('afterTransaction', onTransaction); uid = ''; return T; },
  };
}

/* Where people's edits landed, in a shape Firestore keeps (a block id may not be a field name: `__x__` is
 * reserved), so a fold whose version could not be written hands its credits to the next one. */
const TOUCH_KEYS = ['blocks', 'gone', 'struct', 'secs', 'top'];
function pack(T) {
  const out = {};
  let n = 0;
  TOUCH_KEYS.forEach((k) => {
    out[k] = [];
    (T && T[k] ? T[k] : new Map()).forEach((set, key) => { if (n++ < 3000) out[k].push({ k: String(key), v: Array.from(set).slice(0, 20) }); });
  });
  return out;
}
function unpack(o) {
  const T = {};
  TOUCH_KEYS.forEach((k) => {
    T[k] = new Map();
    (o && Array.isArray(o[k]) ? o[k] : []).forEach((e) => { if (e && typeof e.k === 'string' && Array.isArray(e.v)) T[k].set(e.k, new Set(e.v.filter((u) => typeof u === 'string'))); });
  });
  return T;
}
function merge(a, b) {
  const T = unpack(null);
  [a, b].forEach((x) => {
    if (!x) return;
    TOUCH_KEYS.forEach((k) => { (x[k] || new Map()).forEach((set, key) => { let s = T[k].get(key); if (!s) T[k].set(key, s = new Set()); set.forEach((u) => s.add(u)); }); });
  });
  return T;
}

function union() {
  const out = new Set();
  for (let i = 0; i < arguments.length; i++) if (arguments[i]) arguments[i].forEach((u) => out.add(u));
  return Array.from(out);
}
/* The first of these that names anyone. */
function firstOf() {
  for (let i = 0; i < arguments.length; i++) if (arguments[i] && arguments[i].size) return Array.from(arguments[i]);
  return [];
}

/** Write a version of `doc`, if there is one to write.
 *  a: { db, FieldValue, now, paperRef, Y, doc, touches, request, gap }
 *     request: null (automatic) | { kind: 'named' | 'compiled' | 'before' | 'restored', label, note, by, byName }
 *     gap: an earlier fold wrote no version and left no record of whose edits it held
 *  → { n, kind, count } | { skipped: 'unchanged', n } */
async function write(a) {
  const { db, paperRef, Y, doc, request } = a;
  const FV = a.FieldValue;
  const now = a.now || Date.now;
  const T = merge(a.touches || null, null);

  const content = Bundle.serialize({ Y: Y, yDoc: doc });
  const idx = Core.index(content, sha);
  const contentHash = sha(Core.contentKey(idx));
  const kind = request ? (['compiled', 'before', 'restored'].indexOf(request.kind) >= 0 ? request.kind : 'named') : 'auto';

  const versions = paperRef.collection('versions');
  const last = await versions.orderBy('n', 'desc').limit(1).get();
  const prev = last.empty ? null : (last.docs[0].data() || null);
  const prevN = prev ? (typeof prev.n === 'number' ? prev.n : (parseInt(last.docs[0].id, 10) || 0)) : 0;
  /* Nothing changed: an automatic version is not written, and neither is a compile's (the compile is attached to
   * the version that already holds this content), nor the copy asked for before a restore or an import (V4.122:
   * the version that already holds this content IS that copy, and the answer names it). Only an author naming
   * the present state gets a document. */
  if (kind !== 'named' && prev && prev.contentHash === contentHash) return { skipped: 'unchanged', n: prevN, kind: prev.kind || 'auto' };
  const n = prevN + 1;

  /* The content that is new: sections and libraries the last version did not hold. */
  const have = new Set();
  if (prev) {
    (prev.sections || []).forEach((s) => { if (s && s.hash) have.add(s.hash); });
    Object.keys(prev.libs || {}).forEach((k) => have.add(prev.libs[k]));
  }
  const blobs = new Map();
  idx.sections.forEach((s, i) => { if (!have.has(s.hash)) blobs.set(s.hash, { kind: 'section', json: Core.canonical(content.sections[i]) }); });
  Core.LIBS.forEach((k) => { const h = idx.libs[k]; if (!have.has(h)) blobs.set(h, { kind: 'library', json: Core.canonical(content[k] || []) }); });
  blobs.forEach((b) => {
    if (b.json.length > MAX_BLOB_CHARS) throw new Error('a section is too large to keep as a version (' + b.json.length + ' characters)');
  });

  /* What changed, and whose edits did it. */
  /* The first version has nothing to be compared with: it names everyone whose edits it holds. */
  const everyone = new Set();
  [T.blocks, T.struct, T.secs, T.top].forEach((m) => m.forEach((set) => set.forEach((u) => everyone.add(u))));
  let changes = { first: true, changed: 0, added: 0, removed: 0, moved: 0, words: idx.words, list: [], secs: [], libs: [], by: Array.from(everyone).slice(0, 30) };
  let credited = [];                 // every change with its credit, for lastBy; the version lists the first MAX_LIST
  if (prev) {
    const cl = Core.changeList(prev, idx);
    credited = cl.list.map((e) => {
      let by;
      if (e.t === 'changed') by = union(T.blocks.get(e.b));
      else if (e.t === 'added') by = firstOf(T.blocks.get(e.b), T.struct.get(e.s));
      else if (e.t === 'removed') by = firstOf(T.gone.get(e.b), T.struct.get(e.s));
      else by = firstOf(T.blocks.get(e.b), new Set(union(T.struct.get(e.s), e.from ? T.struct.get(e.from) : null)));
      return Object.assign({}, e, { by: by });
    });
    changes = {
      changed: cl.count.changed, added: cl.count.added, removed: cl.count.removed, moved: cl.count.moved, words: cl.words,
      list: credited.slice(0, MAX_LIST),
      secs: cl.secs.map((e) => Object.assign({}, e, { by: (e.t === 'renamed' || e.t === 'status') ? union(T.secs.get(e.s)) : firstOf(T.secs.get(e.s), T.top.get('sections')) })),
      libs: cl.libs.map((k) => ({ k: k, by: union(T.top.get(k)) })),
    };
    if (cl.list.length > MAX_LIST) changes.more = cl.list.length - MAX_LIST;
    if (cl.title) changes.title = { was: prev.title || '', by: union(T.top.get('meta')) };
    if (a.gap) changes.gap = true;     // some of this was folded by a run that left no record of whose edits it held
  }
  changes = JSON.parse(JSON.stringify(changes));   // nothing undefined reaches Firestore, whatever the last version held

  let flag = null;
  if (prev && (prev.words || 0) >= 50 && idx.words < (prev.words || 0) * 0.2) {
    const before = new Set((prev.sections || []).map((s) => s.hash));
    if (!idx.sections.some((s) => before.has(s.hash))) flag = 'shrunk';
  }

  /* Names for everyone credited, read once. */
  const uids = new Set();
  changes.list.forEach((e) => e.by.forEach((u) => uids.add(u)));
  changes.secs.forEach((e) => e.by.forEach((u) => uids.add(u)));
  changes.libs.forEach((e) => e.by.forEach((u) => uids.add(u)));
  if (changes.title) changes.title.by.forEach((u) => uids.add(u));
  (changes.by || []).forEach((u) => uids.add(u));
  if (request && request.by) uids.add(request.by);
  const names = {};
  const ids = Array.from(uids).slice(0, 30);
  if (ids.length) {
    const docs = await db.getAll.apply(db, ids.map((u) => db.collection('users').doc(u)));
    docs.forEach((d, i) => {
      const x = d.exists ? (d.data() || {}) : {};
      names[ids[i]] = clean(x.name || x.displayName || x.email || '', 80) || ids[i];
    });
  }
  if (request && request.by && request.byName && !names[request.by]) names[request.by] = clean(request.byName, 80);

  /* Content first, then the version that names it. A blob is named by its content, so writing one twice is harmless. */
  const all = Array.from(blobs.entries());
  let i = 0;
  while (i < all.length) {
    const batch = db.batch();
    let chars = 0, ops = 0;
    while (i < all.length && ops < 100 && (ops === 0 || chars + all[i][1].json.length <= 2 * 1024 * 1024)) {
      batch.set(paperRef.collection('versionBlobs').doc(all[i][0]), { kind: all[i][1].kind, json: all[i][1].json, chars: all[i][1].json.length });
      chars += all[i][1].json.length; ops++; i++;
    }
    await batch.commit();
  }

  const version = {
    n: n, kind: kind, at: FV.serverTimestamp(), atMs: now(),
    label: request ? clean(request.label, 120) : '', note: request ? clean(request.note, 1000) : '',
    askedBy: request && request.by ? request.by : null,
    title: idx.title, words: idx.words, sections: idx.sections.map((s) => Object.assign({}, s, { blocks: s.blocks.map((b) => ({ i: b[0], h: b[1], k: b[2] })) })),
    libs: idx.libs, contentHash: contentHash, prev: prev ? prev.n : null,
    changes: changes, names: names, flag: flag, v: 1,
  };
  try {
    await versions.doc(pad(n)).create(version);
  } catch (err) {
    // ALREADY_EXISTS after a lost acknowledgement: the document is there, and it is this one
    if (!(err && err.code === 6)) throw err;
    const there = await versions.doc(pad(n)).get();
    if (!there.exists || (there.data() || {}).contentHash !== contentHash || (there.data() || {}).atMs !== version.atMs) throw err;
  }

  /* Who last changed each paragraph: one small record, for one read. Its own step: the version stands without it. */
  const out = { n: n, kind: kind, count: { changed: changes.changed, added: changes.added, removed: changes.removed, moved: changes.moved }, flag: flag };
  try {
    const lastBy = {};
    let any = 0;
    credited.forEach((e) => {
      if (any >= 2000 || /^__.*__$/.test(e.b) || e.b === '') return;       // (a name Firestore reserves cannot be a key)
      if ((e.t === 'changed' || e.t === 'added') && e.by.length) { lastBy[e.b] = { by: e.by, at: now(), n: n }; any++; }
      else if (e.t === 'removed') { lastBy[e.b] = FV.delete(); any++; }
    });
    if (any) await paperRef.collection('yjs_control').doc('lastBy').set({ blocks: lastBy, n: n }, { merge: true });
  } catch (err) {
    out.lastByError = String((err && err.message) || err).slice(0, 200);
  }
  return out;
}

/** Note on a version that a PDF was compiled from the paper as it stood there. Any kind of version: a compile of
 *  content that had not changed since the last version is attached to that version, and no new one is written. */
async function attachCompile(a) {
  const ref = a.paperRef.collection('versions').doc(pad(a.n));
  const d = await ref.get();
  if (!d.exists) return { error: 'no such version' };
  const id = clean(a.compile, 80);
  const have = Array.isArray((d.data() || {}).compiles) ? d.data().compiles : [];
  if (!id || have.indexOf(id) >= 0 || have.length >= 20) return { n: a.n, unchanged: true };
  await ref.update({ compiles: a.FieldValue.arrayUnion(id) });
  return { n: a.n, attached: true };
}

module.exports = { watch, write, attachCompile, pack, unpack, merge, sha, MAX_BLOB_CHARS };
