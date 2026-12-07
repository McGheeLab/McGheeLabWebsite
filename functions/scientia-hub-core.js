/* ================================================================
   scientia-hub-core.js — Gabe's Scientia sync hub, DOM-free (V3.857)
   ================================================================
   A faithful port of the merge/ops logic in Scientia In Situ's
   `sisync.py` (the Python hub that runs on Gabe's desktop), so the
   cloud hub (scientia-hub.js, Firestore) and the desktop hub converge
   on exactly the same rules:

     - every device pushes changed records `{store, id, rec, del, prev, base}`
       and pulls everyone else's ops (seq-numbered, tagged by `conn`);
     - a push whose `base` predates another device's change goes through
       merge3(prev, mine, cur): fields only one side touched merge, AUTO_MAX
       timestamps take the max, scalar lists union, the rest is a conflict
       the person decides (resolve);
     - journal / blobs / datasets never sync (NOSYNC);
     - a reset (sid changed, or since < minSeq) makes the device reload
       the whole record (state).

   Everything here is a pure function of (state, rows, request) and
   returns what to write. The adapters (Firestore in scientia-hub.js,
   MemoryHub below for the node fixtures and the local dev hub) do the
   I/O. Shared by: functions/scientia-hub.js, functions/test/
   scientia-hub.test.js, scripts/scientia_hub_dev.js.
   ================================================================ */
'use strict';

const crypto = require('crypto');
const MERGE = require('./scientia-merge');   // V3.932 — a card's text merged by line, in context

const NOSYNC = new Set(['journal', 'blobs', 'datasets']);
const KEYS = { profiles: 'type', journal: 'seq' };
const AUTO_MAX = new Set(['modified', 'heartbeat', 'touched', 'updated', 'lastSeen', 'lastOpened', 'savedAt']);
const COUNT_SKIP = new Set(['journal', 'settings', 'profiles']);
const MAX_OPS = 50000;
const PULL_MAX = 3000;
const PULL_BYTES = 8 * 1024 * 1024;   // V4.116: an answer's records, at most (JSON characters; Cloud Run refuses an answer over 32 MiB)
const PULL_PAGE = 250;                // V4.116: ops read from Firestore at a time, until PULL_BYTES or PULL_MAX
const MISSING = Symbol('missing');

const pad2 = n => String(n).padStart(2, '0');
/** Gabe's iso_local(): local wall-clock, no zone — 'YYYY-MM-DDTHH:MM:SS'. */
function isoLocal(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keyOf = (store, id) => store + '\u0001' + id;
const rowKey = (store, id) => KEYS[store] || 'id';
const token = n => crypto.randomBytes(n).toString('hex');

/** Python `==` on JSON values: order-insensitive for objects, exact for arrays. */
function eq(a, b) {
  if (a === b) return true;
  if (a === MISSING || b === MISSING) return false;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!eq(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === 'object') {
    if (Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!(k in b)) return false; if (!eq(a[k], b[k])) return false; }
    return true;
  }
  return false;
}
const scalar = x => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean';
const scalarList = v => Array.isArray(v) && v.every(scalar);
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));

/** Three-way merge of one record. Returns { merged, bad: [keys both sides changed differently] }. */
function merge3(prev, mine, cur) {
  if (!isObj(prev)) prev = {};
  const out = Object.assign({}, cur), bad = [];
  const keys = new Set([...Object.keys(mine), ...Object.keys(cur), ...Object.keys(prev)]);
  for (const k of keys) {
    const m = k in mine ? mine[k] : MISSING, c = k in cur ? cur[k] : MISSING, p = k in prev ? prev[k] : MISSING;
    if (eq(m, c) || eq(m, p)) continue;          // same, or only the other side changed it
    if (eq(c, p)) {                               // only this side changed it
      if (m === MISSING) delete out[k]; else out[k] = m;
      continue;
    }
    if (AUTO_MAX.has(k) && typeof m === 'string' && typeof c === 'string') { out[k] = m > c ? m : c; continue; }
    if (scalarList(m) && scalarList(c) && (p === MISSING || scalarList(p))) {
      const pl = p === MISSING ? [] : p;
      out[k] = [...c.filter(x => !(pl.includes(x) && !m.includes(x))), ...m.filter(x => !c.includes(x) && !pl.includes(x))];
      continue;
    }
    bad.push(k);
  }
  return { merged: out, bad };
}

/** A fresh hub state (no record yet). */
function emptyState() {
  return { sid: token(6), seq: 0, minSeq: 0, records: 0, savedAt: null, conflicts: [], meta: {} };
}

/**
 * Plan a push. `rows` is a Map(key → {rec|null, seq, dev, name}) holding ONLY the rows the
 * ops touch (null rec = tombstone, keeps the version). Returns the new state, the row
 * writes, the op docs to append, the merged echo and n (ops committed).
 */
/** V3.933 — the person behind a write, for colouring two people's versions of a line: a collaborator through the share
 *  relay ("Gabe (shared)" from share:<uid>, "Shared by Alex" on a member's copy), otherwise the hub's owner (any of their
 *  devices), or the device's name when the owner's name isn't known (one person, two devices). */
function personOf(dev, name, ownerName) {
  const d = String(dev || ''), n = String(name || '');
  if (d.startsWith('share:')) return n.replace(/ \(shared\).*$/, '') || 'A collaborator';
  if (d === 'share') return n.replace(/^Shared by /, '').replace(/ \(read only\)$/, '') || 'The owner';
  return ownerName || n.replace(/ \((shared|read only)\)$/, '') || null;
}
function planPush({ state, rows, dev, conn, name, ops, now, ownerName }) {
  const st = Object.assign({}, state, { conflicts: (state.conflicts || []).slice() });
  const ts = isoLocal(now);
  const writes = new Map(), commits = [], echo = [];
  let n = 0;
  const cur_ = key => { const r = rows.get(key); return r && isObj(r.rec) ? r.rec : undefined; };
  const commit = (store, id, rec, del) => {
    const key = keyOf(store, id), cur = cur_(key);
    st.seq += 1;
    const op = { seq: st.seq, sid: st.sid, store, id, rec: del ? null : rec, del: !!del, dev, conn: conn || null, name, ts };
    commits.push(op);
    rows.set(key, { rec: del ? null : rec, seq: st.seq, dev, name });
    writes.set(key, { store, id, rec: del ? null : rec, deleted: !!del, seq: st.seq, dev, name });
    if (!COUNT_SKIP.has(store)) { if (del) { if (cur !== undefined) st.records = Math.max(0, st.records - 1); } else if (cur === undefined) st.records += 1; }
  };
  const conflict = (type, store, id, fields, theirs, mine) => {
    const key = keyOf(store, id), last = rows.get(key);
    st.conflicts = st.conflicts.filter(c => !(c.store === store && c.id === id));
    st.conflicts.push({ cid: token(5), type, store, id, fields, theirs: theirs === undefined ? null : theirs, mine: mine === undefined ? null : mine,
      theirsName: (last && last.name) || 'another device', mineName: name, ts });
  };
  for (const o of ops || []) {
    const store = o && o.store, id = o && o.id;
    if (!store || id === undefined || id === null || NOSYNC.has(store)) continue;
    const key = keyOf(store, id), v = rows.get(key), cur = cur_(key), base = Number(o.base || 0);
    const prev = o.prev === undefined ? null : o.prev;
    const others = !!(v && v.seq > base && v.dev !== dev) || (base < st.minSeq && prev !== null && !eq(cur === undefined ? MISSING : cur, prev))
      || (base === 0 && prev === null && cur !== undefined && !o.del);   // V3.932: two notebooks meeting (no common version) — merge, never overwrite
    if (o.del) {
      if (cur === undefined) continue;
      if (others && !eq(cur, prev)) { conflict('delete', store, id, [], cur, null); continue; }
      commit(store, id, null, true); n++; continue;
    }
    const rec = o.rec;
    if (!isObj(rec) || (cur !== undefined && eq(rec, cur))) continue;
    if (!others) { commit(store, id, rec, false); n++; continue; }
    if (cur === undefined) { conflict('deleted', store, id, [], null, rec); continue; }
    let { merged, bad } = merge3(prev, rec, cur);
    if (bad.length) { const last = rows.get(key); ({ merged, bad } = MERGE.settle(store, prev, rec, cur, merged, bad, { mineName: personOf(dev, name, ownerName), curName: last ? personOf(last.dev, last.name, ownerName) : null })); }
    if (bad.length) conflict('fields', store, id, bad.sort(), cur, rec);
    if (!eq(merged, cur)) { commit(store, id, merged, false); n++; }
    if (!eq(merged, rec)) echo.push({ store, id, rec: merged, del: false });
  }
  if (st.seq - st.minSeq > MAX_OPS) st.minSeq = st.seq - MAX_OPS;
  return { state: st, writes: [...writes.values()], commits, echo, n, result: { ok: true, sid: st.sid, seq: st.seq, echo, conflicts: st.conflicts.length } };
}

/** An op's size in an answer: its record's JSON (the Firestore adapter knows it from recJson) and the fields around it. */
const opBytes = o => (o.bytes != null ? o.bytes : (o.rec == null ? 4 : JSON.stringify(o.rec).length)) + 120;

/** The pull reply. `ops` = ops with seq > since in ascending order; `partial`: the adapter stopped reading before the
 *  newest op (PULL_PAGE at a time, up to PULL_BYTES), so the answer ends at its last op whatever it holds.
 *  V4.116 (Gabe, 2 Dec 2026: "My work on the Surface Pro that I have done from the website itself won't sync to the other
 *  devices"): an answer carried up to PULL_MAX ops, each with its whole record, and a device that had been away while a lot
 *  was written asked for more than Cloud Run sends — "Response size was too large", a 500 every time, the device never
 *  moving on while its own pushes still went through. Now a record changed several times within the answer comes once, as
 *  it is at its last op (each op carries the whole record, so the earlier ones add nothing), and the answer stops at
 *  PULL_BYTES with `more` and `seq` at its last op: the devices already ask again from the seq they are given. */
function pullResult({ state, ops, since, sid, conn, partial }) {
  if (sid !== state.sid || since < state.minSeq) return { ok: true, reset: true, sid: state.sid, seq: state.seq };
  const all = ops || [], last = new Map();
  let used = 0, bytes = 0;
  for (const o of all) {
    if (used === PULL_MAX) break;
    const k = keyOf(o.store, o.id), was = last.get(k), b = opBytes(o), next = bytes - (was ? was.b : 0) + b;
    if (used && next > PULL_BYTES) break;   // the first op always goes (one Firestore document is at most 1 MiB)
    if (was) last.delete(k);                // in the order of each record's last op
    last.set(k, { o, b }); bytes = next; used++;
  }
  const more = used < all.length || used === PULL_MAX || (!!partial && used > 0);
  const head = more ? all[used - 1].seq : Math.max(state.seq, used ? all[used - 1].seq : 0);
  const news = [...last.values()].map(x => x.o).filter(o => (o.conn || null) !== (conn || null));
  // V4.117: `head` — the newest op the hub holds, so a device catching up can show how far it has come (a progress bar)
  return { ok: true, sid: state.sid, seq: head, head: Math.max(state.seq, head), more, conflicts: (state.conflicts || []).length,
    ops: news.map(o => ({ store: o.store, id: o.id, rec: o.rec === undefined ? null : o.rec, del: !!o.del, name: o.name || null })) };
}

/** Decide a conflict. `row` = the current row entry for it (or undefined). */
function planResolve({ state, row, cid, pick, dev, name, now }) {
  const st = Object.assign({}, state, { conflicts: (state.conflicts || []).slice() });
  const c = st.conflicts.find(x => x.cid === cid);
  if (!c) return { state: st, writes: [], commits: [], result: { ok: false, error: 'already decided' } };
  st.conflicts = st.conflicts.filter(x => x.cid !== cid);
  const ops = [];
  if (pick === 'mine') {
    const cur = row && isObj(row.rec) ? row.rec : undefined;
    if (c.type === 'delete') { if (cur !== undefined) ops.push({ store: c.store, id: c.id, del: true }); }
    else if (c.type === 'deleted') ops.push({ store: c.store, id: c.id, rec: c.mine });
    else if (cur !== undefined) {
      const rec = Object.assign({}, cur);
      for (const k of c.fields || []) { if (c.mine && k in c.mine) rec[k] = c.mine[k]; else delete rec[k]; }
      ops.push({ store: c.store, id: c.id, rec });
    }
  }
  // the decision is applied as this device's own commit, never merged again
  const rows = new Map(); if (row) rows.set(keyOf(c.store, c.id), row);
  const plan = planPush({ state: Object.assign({}, st, { minSeq: 0 }), rows, dev, conn: null, name, ops: ops.map(o => Object.assign({ base: Number.MAX_SAFE_INTEGER, prev: null }, o)), now });
  plan.state.minSeq = st.minSeq;
  return { state: plan.state, writes: plan.writes, commits: plan.commits, result: { ok: true, conflicts: plan.state.conflicts.length } };
}

/** A whole record from a device replaces everything (new sid; every device reloads). */
function planReplace({ state, obj, now }) {
  if (!obj || !isObj(obj.stores)) throw new Error('not a Scientia export');
  const rows = [], counts = {};
  let records = 0;
  for (const [store, list] of Object.entries(obj.stores)) {
    if (NOSYNC.has(store) || !Array.isArray(list)) continue;
    const k = rowKey(store);
    let c = 0;
    for (const rec of list) {
      if (!isObj(rec) || rec[k] === undefined || rec[k] === null) continue;
      rows.push({ store, id: String(rec[k]), rec, deleted: false, seq: 0, dev: null, name: null }); c++;
    }
    counts[store] = c;
    if (!COUNT_SKIP.has(store)) records += c;
  }
  const meta = {};
  for (const k of ['app', 'format', 'dbName', 'dbVersion', 'epoch', 'build']) if (obj[k] !== undefined) meta[k] = obj[k];
  const st = { sid: token(6), seq: (state ? state.seq : 0) + 1, minSeq: (state ? state.seq : 0) + 1, records, savedAt: new Date(now || Date.now()).toISOString(),
    conflicts: [], meta, counts };
  return { state: st, rows, result: { ok: true, meta: { savedAt: st.savedAt, epoch: meta.epoch, records, counts, build: meta.build, sid: st.sid, syncSeq: st.seq } } };
}

/** The export every device loads on reset. `rows` = every live row [{store, id, rec}]. */
function exportState({ state, rows, reason }) {
  const stores = {}, counts = {};
  for (const r of rows) { if (!r || r.deleted || !isObj(r.rec)) continue; (stores[r.store] = stores[r.store] || []).push(r.rec); }
  for (const [s, l] of Object.entries(stores)) counts[s] = l.length;
  return Object.assign({ app: 'Scientia In Situ', format: 2 }, state.meta || {}, { stores, counts, reason: reason || 'sync',
    savedAt: state.savedAt || new Date().toISOString(), syncSeq: state.seq, sid: state.sid, exportedAt: isoLocal() });
}

function helloResult({ state, who, notebook }) {
  return { ok: true, auth: !!who, local: false, device: who ? who.name : undefined, deviceId: who ? who.id : undefined,
    notebook: notebook !== false, sid: state.sid, seq: state.seq, records: state.records || 0, savedAt: state.savedAt || null, conflicts: (state.conflicts || []).length };
}

/* ---------------- an in-memory hub (fixtures + the local dev hub) ---------------- */
class MemoryHub {
  constructor() { this.st = emptyState(); this.rows = new Map(); this.ops = []; this.media = new Map(); this.keys = new Map(); this.kept = []; }
  async loadState() { return this.st; }
  async hello(who) { return helloResult({ state: this.st, who }); }
  async state(reason) { return exportState({ state: this.st, rows: [...this.rows.values()].map(r => ({ store: r.store, id: r.id, rec: r.rec, deleted: r.rec === null })), reason }); }
  async push({ dev, conn, name, ops }) {
    const touched = new Map();
    for (const o of ops || []) { if (o && o.store && o.id != null) { const k = keyOf(o.store, o.id); if (this.rows.has(k)) touched.set(k, Object.assign({}, this.rows.get(k))); } }
    const plan = planPush({ state: this.st, rows: touched, dev, conn, name, ops });
    this._apply(plan);
    return plan.result;
  }
  _apply(plan) {
    this.st = plan.state;
    for (const w of plan.writes) this.rows.set(keyOf(w.store, w.id), w);
    for (const op of plan.commits) this.ops.push(op);
    this.lastCommits = plan.commits;   // V3.899 — what the share relay looks at
    if (this.ops.length > MAX_OPS) this.ops = this.ops.slice(-MAX_OPS);
  }
  async pull({ conn, since, sid }) { return pullResult({ state: this.st, ops: this.ops.filter(o => o.seq > since), since, sid, conn }); }
  async conflicts() { return { ok: true, conflicts: this.st.conflicts }; }
  async resolve({ cid, pick, dev, name }) {
    const c = (this.st.conflicts || []).find(x => x.cid === cid);
    const row = c ? this.rows.get(keyOf(c.store, c.id)) : undefined;
    const plan = planResolve({ state: this.st, row: row && Object.assign({}, row), cid, pick, dev, name });
    if (plan.result.ok) this._apply(plan);
    return plan.result;
  }
  async replace(obj) {
    const plan = planReplace({ state: this.st, obj });
    this.st = plan.state; this.rows = new Map(); this.ops = [];
    for (const r of plan.rows) this.rows.set(keyOf(r.store, r.id), r);
    return plan.result;
  }
  async keep(name, raw) { this.kept.push({ name, bytes: raw.length }); return { ok: true, kept: 'memory' }; }
  async mediaPut(path, bytes, mime) { this.media.set(path, { bytes, mime }); const url = (this.fileBase || '') + '/files/' + path; return { ok: true, path, url, bytes: bytes.length }; }
  async mediaList() { const files = {}; for (const [p] of this.media) files[p] = (this.fileBase || '') + '/files/' + p; return { ok: true, files }; }
  /* V3.884 — a recording saved while it runs: parts in order, joined at the end (or after a crash) */
  async recPart(rid, n, ext, bytes) { if (!this.recparts) this.recparts = new Map(); this.recparts.set(recPartPath(rid, n, ext), { bytes, ext }); return { ok: true, rid, n, bytes: bytes.length }; }
  async recPartsOf(rid) { const pre = 'recparts/' + rid + '/'; return [...(this.recparts || new Map())].filter(([p]) => p.startsWith(pre)).sort((a, b) => a[0].localeCompare(b[0])).map(([p, v]) => ({ path: p, bytes: v.bytes.length })); }
  async recCompose(rid, path, mime) {
    const parts = await this.recPartsOf(rid); if (!parts.length) return { ok: false, error: 'no saved parts for this recording' };
    const bytes = Buffer.concat(parts.map(p => this.recparts.get(p.path).bytes)); parts.forEach(p => this.recparts.delete(p.path));
    const r = await this.mediaPut(path, bytes, mime); return Object.assign(r, { parts: parts.length });
  }
  async keyMake(name) { const secret = token(16), id = token(5); this.keys.set(id, { id, name, hash: sha(secret), created: isoLocal(), lastSeen: null }); return { ok: true, id, name, secret }; }
  async keyList() { return { ok: true, keys: [...this.keys.values()].map(k => ({ id: k.id, name: k.name, created: k.created, lastSeen: k.lastSeen })) }; }
  async keyRemove(id) { return { ok: this.keys.delete(id) }; }
  async keyFind(secret) { const h = sha(secret); for (const k of this.keys.values()) if (k.hash === h) return k; return null; }
}
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');


/* ---------------- the HTTP routes, adapter-agnostic ----------------
   req = { method, path, query, body (parsed JSON or undefined), rawBody (Buffer|null), headers (lowercase map) }
   ctx = { hub, who ({uid, id, name, kind:'browser'|'key'} | null) }
   → { status, body }   (always JSON) */
const MEDIA_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v', avif: 'image/avif', html: 'text/html', htm: 'text/html', pdf: 'application/pdf',
  m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg', aac: 'audio/aac' };
const MEDIA_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'mp4', 'webm', 'mov', 'm4v', 'avif', 'html', 'htm', 'pdf']);
const REC_EXTS = new Set(['webm', 'm4a', 'mp4', 'ogg', 'wav', 'mp3', 'aac']);
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
/* V3.884 — a recording's parts (one a minute while it runs) live beside the media, never in the media list */
const recPartPath = (rid, n, ext) => 'recparts/' + rid + '/part-' + String(n).padStart(4, '0') + '.' + ext;
const REC_RID = /^[A-Za-z0-9_-]{1,64}$/;
const ONLY_LOCAL = { ok: false, error: 'only on the computer that runs the app' };

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && (Object.keys(req.body).length || !(req.rawBody && req.rawBody.length))) return req.body;
  if (req.rawBody && req.rawBody.length) { try { return JSON.parse(req.rawBody.toString('utf8')); } catch (e) { return null; } }
  if (typeof req.body === 'string' && req.body) { try { return JSON.parse(req.body); } catch (e) { return null; } }
  return {};
}

/* ───────── the RM library mirror (V3.869, Phase 1 of V3.866) ─────────
   RM's library (`items` where type=paper and meta.library.is_library_entry) is mirrored into the hub's `library`
   rows in Scientia's own record shape, id = the RM item id, so cites, M.lib(id), the canvas and the vault keep
   working and every device (the web app, the desktop bridge) receives the lab's papers through ordinary sync.
   The mirror runs on hello/state (throttled) and on demand (api/rm/library/refresh); the device is 'rm'. Fields the
   mirror does not own (a desktop-attached pdf when RM has none, flags) survive a re-mirror. */
const MIRROR_MS = 5 * 60 * 1000;
const MIRROR_FIELDS = ['rm', 'rmId', 'kind', 'doi', 'cslType', 'title', 'authors', 'container', 'publisher', 'year', 'volume', 'issue', 'page', 'issn', 'url', 'isPreprint', 'csl', 'rmPdf', 'added', 'rmUpdated'];
function rmItemToLibraryRow(item) {
  const L = (item && isObj(item.meta) && isObj(item.meta.library)) ? item.meta.library : {};
  const id = String(item.id), year = parseInt(L.year, 10) || null;
  const authors = Array.isArray(L.authors) ? L.authors.map(a => typeof a === 'string' ? { family: a, given: '' } : { family: (a && (a.family || a.literal)) || '', given: (a && a.given) || '' }).filter(a => a.family || a.given) : [];
  const container = String(L.journal || ''), doi = String(L.doi || '').toLowerCase(), url = String(L.url || (doi ? 'https://doi.org/' + doi : ''));
  const hasPdf = !!(isObj(L.pdf) && L.pdf.storage_path);
  const type = container ? 'article-journal' : 'posted-content';
  const csl = { id, type, DOI: doi || undefined, title: String(item.title || ''), author: authors.map(a => ({ family: a.family, given: a.given })),
    'container-title': container || undefined, issued: year ? { 'date-parts': [[year]] } : undefined, volume: L.volume ? String(L.volume) : undefined,
    issue: L.issue ? String(L.issue) : undefined, page: L.pages ? String(L.pages) : undefined, ISSN: L.issn ? String(L.issn) : undefined,
    URL: url || undefined, abstract: L.abstract ? String(L.abstract) : undefined, _source: 'rm' };
  for (const k of Object.keys(csl)) if (csl[k] === undefined) delete csl[k];
  return { id, rm: true, rmId: id, kind: 'paper', doi, cslType: type, title: String(item.title || ''), authors, container, publisher: '', year,
    volume: L.volume ? String(L.volume) : '', issue: L.issue ? String(L.issue) : '', page: L.pages ? String(L.pages) : '', issn: L.issn ? String(L.issn) : '',
    url, isPreprint: !container, csl, rmPdf: hasPdf, added: String(L.date_added || item.created_at || ''), rmUpdated: String(item.updated_at || '') };
}
function mirrorSame(cur, row) { return MIRROR_FIELDS.every(k => eq(cur[k] === undefined ? null : cur[k], row[k] === undefined ? null : row[k])); }
/** rows: Map keyOf('library', id) → {rec} of the hub's current library rows. items: RM item docs (with id). */
function planMirror({ state, rows, items }) {
  const seen = new Set(), ops = [];
  for (const it of items || []) {
    if (!it || it.id === undefined || it.id === null) continue;
    const row = rmItemToLibraryRow(it), key = keyOf('library', row.id); seen.add(key);
    const ex = rows.get(key), cur = ex && isObj(ex.rec) ? ex.rec : null;
    if (cur && mirrorSame(cur, row)) continue;
    const rec = Object.assign({}, cur || {}, row);
    if (row.rmPdf) rec.pdf = 'rm:' + row.id; else if (typeof rec.pdf === 'string' && rec.pdf.startsWith('rm:')) rec.pdf = '';
    ops.push({ store: 'library', id: row.id, rec, del: false, prev: cur, base: state.seq });
  }
  for (const [key, ex] of rows) {
    const cur = ex && isObj(ex.rec) ? ex.rec : null;
    if (cur && cur.rm && !seen.has(key)) ops.push({ store: 'library', id: cur.id, rec: null, del: true, prev: cur, base: state.seq });
  }
  return { ops, total: (items || []).length, changed: ops.filter(o => !o.del).length, removed: ops.filter(o => o.del).length };
}
/* ───────── RM inventory for Scientia's materials (V3.870, Phase 1) ─────────
   The web app's Materials picker and page read the lab's inventory through the hub: a compact row per item
   (3,500 docs ≈ 1 MB in Firestore; the function keeps the compact list per instance for ten minutes and searches
   server-side, so a keystroke costs one small response). Nothing is written: usage is logged in RM itself. */
const INVENTORY_MS = 10 * 60 * 1000, INVENTORY_LIMIT = 40;
function rmInventoryRow(doc) {
  const d = doc || {}, id = String(d.id || '');
  const locs = Array.isArray(d.locations) ? d.locations.map(l => typeof l === 'string' ? l : (l && (l.name || l.location || l.label)) || '').filter(Boolean)
    : (d.locations && typeof d.locations === 'object') ? Object.keys(d.locations) : [];
  return { id, kind: d.kind === 'chemical' || d.is_chemical ? 'chemical' : 'item', name: String(d.name || d.description || id), description: String(d.description || '').slice(0, 160),
    category: String(d.category || ''), subcategory: String(d.subcategory || ''), vendor: String(d.vendor || ''), catalogue_number: String(d.catalogue_number || ''),
    quantity: typeof d.quantity === 'number' ? d.quantity : (parseFloat(d.quantity) || 0), stock_status: String(d.stock_status || ''), condition: String(d.condition || ''),
    use_mode: d.use_mode === 'per_use' || d.use_mode === 'package' ? d.use_mode : '', is_consumable: !!d.is_consumable, locations: locs.slice(0, 4), updatedAt: String(d.updatedAt || '') };
}
function searchInventory(items, q, limit) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean), n = Math.max(1, Math.min(200, parseInt(limit, 10) || INVENTORY_LIMIT));
  const hay = r => (r.name + ' ' + r.description + ' ' + r.vendor + ' ' + r.catalogue_number + ' ' + r.category + ' ' + r.subcategory).toLowerCase();
  let rows = items || [];
  if (words.length) rows = rows.filter(r => { const H = hay(r); return words.every(w => H.includes(w)); });
  rows = rows.slice().sort((a, b) => {
    if (words.length) { const an = a.name.toLowerCase().startsWith(words[0]) ? 0 : 1, bn = b.name.toLowerCase().startsWith(words[0]) ? 0 : 1; if (an !== bn) return an - bn; }
    return (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.name.localeCompare(b.name);
  });
  return { ok: true, total: rows.length, items: rows.slice(0, n) };
}
/* ───────── RM tasks for Scientia's task components (V3.872, Phase 1) ─────────
   A task component in a note (block kind 'task': body.text, task {due, allDay, prio, repeat, subs, done, log}) becomes
   a task in the person's RM list (userData/{uid}/tasks/{id}, the shape TASK_ASSIGN.writeTaskFor writes, bucket
   'assigned' so My Week offers it). The hub keeps the pairing in its doc (`rmTasks: {taskId: blockId}`) and, on
   hello/state (throttled) or on demand, reconciles DONE both ways — the side that changed later wins. Text, due and
   priority flow Scientia → RM through `api/rm/tasks/update` (the web app posts them as they change). */
const TASKSYNC_MS = 2 * 60 * 1000;
const isoAt = now => isoLocal(now instanceof Date ? now : new Date(now || Date.now()));
const PRIO_IMPORTANCE = { high: 2, normal: 0, low: -1 };
function dueDateOf(due) { const s = String(due || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : 'TBD'; }
function taskIdNew(now) { return 'task-' + (now || Date.now()).toString(36) + '-' + token(4).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 4); }
/** The RM task document for a Scientia task block. `b` is what the web app sends: {blockId, docId, text, due, allDay, prio, notes, docTitle, projectName}. */
function rmTaskFromBlock({ uid, name, b, now, id }) {
  const t = String((b && b.text) || '').split('\n')[0].trim() || 'Untitled task';
  const prio = b && PRIO_IMPORTANCE[b.prio] !== undefined ? b.prio : 'normal';
  return { id: id || taskIdNew(now), text: t, bucket: 'assigned', status: 'pending', done: false, done_at: null, due_date: dueDateOf(b && b.due),
    hours_estimate: null, self_importance: PRIO_IMPORTANCE[prio], priority: prio, notes: String((b && b.notes) || ''),
    assignedToUid: uid, assignedToName: String(name || ''), assigned_by_uid: uid, assigned_by_name: String(name || ''),
    created_at: isoAt(now), source: 'scientia', source_ref: { scientia: { docId: String((b && b.docId) || ''), blockId: String((b && b.blockId) || '') },
      docTitle: String((b && b.docTitle) || ''), projectName: String((b && b.projectName) || '') } };
}
/** What `api/rm/tasks/update` may change, from {text, due, allDay, prio, notes, done, doneAt}. */
function rmTaskPatch(u, now) {
  const p = {};
  if (u.text !== undefined) p.text = String(u.text).split('\n')[0].trim() || 'Untitled task';
  if (u.due !== undefined) p.due_date = dueDateOf(u.due);
  if (u.prio !== undefined && PRIO_IMPORTANCE[u.prio] !== undefined) { p.priority = u.prio; p.self_importance = PRIO_IMPORTANCE[u.prio]; }
  if (u.notes !== undefined) p.notes = String(u.notes);
  if (u.done !== undefined) { p.done = !!u.done; p.done_at = u.done ? String(u.doneAt || isoAt(now)) : null; }
  p.updated_at = isoAt(now);
  return p;
}
const timeOf = v => { if (!v) return 0; if (typeof v === 'object' && typeof v.toMillis === 'function') return v.toMillis(); const n = Date.parse(String(v)); return isNaN(n) ? 0 : n; };
/** Reconcile DONE between paired blocks and RM task docs. pairs: [{taskId, blockId, row (hub block row or undefined), task (RM doc or null)}].
    Returns block ops (for hub.push), RM patches, and pairings to drop. */
function planTaskSync({ state, pairs, now }) {
  const ops = [], patches = [], prune = [];
  for (const p of pairs || []) {
    const rec = p.row && isObj(p.row.rec) ? p.row.rec : null, task = p.task || null;
    if (!rec || rec.kind !== 'task' || rec.status !== 'live') {
      prune.push(p.taskId);
      if (task && !task.done && !task.dismissed_at) patches.push({ id: p.taskId, patch: { dismissed_at: isoAt(now), dismissed_reason: 'removed in the notebook', updated_at: isoAt(now) } });
      continue;
    }
    if (!task) { prune.push(p.taskId); continue; }
    const T = isObj(rec.task) ? rec.task : {}, bd = !!T.done, td = !!task.done;
    if (bd === td) continue;
    const bTime = timeOf(bd ? T.done : rec.modified), tTime = timeOf(td ? (task.done_at || task.updated_at || task.updatedAt) : (task.updated_at || task.updatedAt));
    if (bTime >= tTime) {
      patches.push({ id: p.taskId, patch: { done: bd, done_at: bd ? String(T.done) : null, updated_at: isoAt(now) } });
    } else {
      const nt = Object.assign({}, T, { done: td ? String(task.done_at || isoAt(now)) : null, rmDoneAt: td ? String(task.done_at || '') : null });
      if (td) nt.log = (Array.isArray(T.log) ? T.log : []).concat([{ at: nt.done, entryId: null, due: T.due || null, via: 'rm' }]).slice(-200);
      const next = Object.assign({}, rec, { task: nt, modified: isoAt(now) });
      ops.push({ store: 'blocks', id: rec.id, rec: next, del: false, prev: rec, base: state.seq });
    }
  }
  return { ops, patches, prune };
}
/* ───────── Offline Scientia: what the desktop did reaches RM when the notebook syncs (V3.927) ─────────
   The desktop never calls RM; it works offline and its notebook reaches this hub through the bridge. `syncUp` (in
   quietSyncs: on hello, and after a push) acts on what arrived:
   • TASKS — every live task component without an RM task gets one (createTask, the V3.872 pairing) and the block learns
     its rmTaskId; done then flows both ways through planTaskSync, as for a task made on the website.
   • PAPERS — a paper the person added to their library (no `rm`) whose metadata RM does not have is added to the lab
     library as an `items` doc with the ROW's id, so the V3.857 mirror lands on that same row (cites keep working) instead
     of adding a second one. A paper RM already has (same DOI, or same title and year) is not added; the row records the
     match (`rmSync.state: 'matched'`). Without a title and a DOI or authors, a paper stays on the desktop. */
const UPSYNC_MS = 60 * 1000, UPSYNC_MAX = 40;
function normTitle(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
/** the `b` createTask takes, built from a stored task block the way the web app's taskFields builds it */
function taskPayload(rec, docs, projects) {
  const d = docs.get(String(rec.docId)) || null, p = d && d.projectId ? projects.get(String(d.projectId)) : null, t = isObj(rec.task) ? rec.task : {};
  return { blockId: String(rec.id), docId: String(rec.docId || ''), text: String((isObj(rec.body) && rec.body.text) || '').split('\n')[0].trim(),
    due: t.due || null, allDay: !!t.allDay, prio: t.prio || 'normal', docTitle: String((d && d.title) || ''), projectName: String((p && p.name) || '') };
}
/** live task blocks that have no RM task yet (neither an rmTaskId on the block nor a pairing on the hub) */
function planTaskPairing({ blocks, docs, projects, paired, max }) {
  const out = [], have = paired instanceof Set ? paired : new Set(paired || []);
  for (const rec of blocks || []) {
    if (!isObj(rec) || rec.kind !== 'task' || rec.status !== 'live' || rec.deleted || rec.rmTaskId || have.has(String(rec.id))) continue;
    out.push(taskPayload(rec, docs || new Map(), projects || new Map()));
    if (out.length >= (max || UPSYNC_MAX)) break;
  }
  return out;
}
/** an op that writes `patch` onto a record the hub just read (prev = that record, so a concurrent edit merges) */
function patchOp({ state, store, rec, patch }) { return { store, id: rec.id, rec: Object.assign({}, rec, patch), del: false, prev: rec, base: state.seq }; }
function libAuthors(rec) {
  const a = Array.isArray(rec.authors) && rec.authors.length ? rec.authors : (isObj(rec.csl) && Array.isArray(rec.csl.author) ? rec.csl.author : []);
  return a.map(x => typeof x === 'string' ? { family: x, given: '' } : { family: String((x && (x.family || x.literal)) || ''), given: String((x && x.given) || '') })
    .filter(x => x.family || x.given);
}
/** the RM `items` doc for a desktop paper — the fields RM's own buildPaperItem writes (rm/js/library-metadata.js), and its inverse is rmItemToLibraryRow */
function paperItemFromRow({ rec, today, uid }) {
  const authors = libAuthors(rec), first = authors[0] || null, doi = String(rec.doi || '').toLowerCase().trim(), year = rec.year ? String(rec.year) : '';
  const container = String(rec.container || ''), title = String(rec.title || '').trim(), words = normTitle(title).split(' ').filter(Boolean);
  const key = String((first && first.family) || 'anon').toLowerCase().replace(/[^a-z]/g, '') + year + (words.find(w => w.length > 3) || words[0] || '');
  return { id: String(rec.id), type: 'paper', category: 'research', title, status: 'published', description: '', related_ids: [], repo_path: '', repo_org: '',
    repo_parsed: null, repo_parsed_at: '', personnel: [], funding_account_ids: [], tags: [], subtasks: [], notes: '', created_at: today, updated_at: today,
    meta: { target_journal: container, lead_author: first ? (first.given + ' ' + first.family).trim() : '', submission_target: '', projected_submission_date: '',
      library: { is_library_entry: true, is_lab_draft: false, citation_key: key, doi, pmid: '', arxiv_id: '', authors, year, journal: container, journal_iso: '',
        issn: String(rec.issn || ''), volume: String(rec.volume || ''), issue: String(rec.issue || ''), pages: String(rec.page || ''),
        abstract: String((isObj(rec.csl) && rec.csl.abstract) || ''), url: String(rec.url || (doi ? 'https://doi.org/' + doi : '')), source: 'scientia', pdf: null,
        folders: [], labels: [], tags: [], starred: false, date_added: today, annotation_count: 0, evidence_count: 0, cited_in_drafts: [],
        public: false, public_url: '', shared_at_iso: '', shared_by: '' } },
    source_ref: { scientia: { uid: String(uid || ''), rowId: String(rec.id) } } };
}
/** desktop papers worth a look: the person's own (no rm), not yet sent or matched, with enough metadata */
function libraryUpCandidates(rows) {
  const out = [];
  for (const row of (rows && rows.values ? rows.values() : rows || [])) {
    const rec = row && isObj(row.rec) ? row.rec : null;
    if (!rec || rec.rm || rec.rmId || rec.deleted || (rec.kind && rec.kind !== 'paper')) continue;
    if (isObj(rec.rmSync) && (rec.rmSync.state === 'done' || rec.rmSync.state === 'matched')) continue;
    if (!String(rec.title || '').trim() || !(String(rec.doi || '').trim() || libAuthors(rec).length)) continue;
    out.push(rec);
  }
  return out;
}
/** which candidates RM already has (→ an op recording the match) and which to add (→ items docs) */
function planLibraryUp({ state, rows, items, today, uid, now, max }) {
  const byDoi = new Map(), byTitle = new Map(), ids = new Set(), at = isoAt(now);
  for (const it of items || []) {
    if (!it || it.id == null) continue; ids.add(String(it.id));
    const L = isObj(it.meta) && isObj(it.meta.library) ? it.meta.library : {}, doi = String(L.doi || '').toLowerCase().trim(), nt = normTitle(it.title);
    if (doi) byDoi.set(doi, String(it.id));
    if (nt) byTitle.set(nt + '|' + String(L.year || ''), String(it.id));
  }
  const create = [], ops = [];
  for (const rec of libraryUpCandidates(rows)) {
    const doi = String(rec.doi || '').toLowerCase().trim(), match = (doi && byDoi.get(doi)) || byTitle.get(normTitle(rec.title) + '|' + String(rec.year || ''));
    if (match) { ops.push(patchOp({ state, store: 'library', rec, patch: { rmSync: { state: 'matched', rmId: match, at } } })); continue; }
    if (ids.has(String(rec.id)) || create.length >= (max || UPSYNC_MAX)) continue;   // an RM item with this id is the mirror's; the rest wait for the next run
    create.push({ rec, doc: paperItemFromRow({ rec, today, uid }) });
  }
  return { create, ops };
}

/* ───────── Shelves from RM, and a paper's PDF up to RM (V3.963, Gabe's request; Alex reviews) ─────────
   GROUPS — RM keeps no shelves: its Library's "Shelves" block holds flat groups of papers, a person's own in
   userSettings/{uid}.library.paper_groups and the lab's in librarySharedGroups. Scientia imports each one as a focus on a
   shelf named after where it came from (lab-mode §3). `rmGroupsPlan` turns what RM holds into that list: a manual group
   as it is, a draft group as the papers linked to its draft today (meta.library.linked_drafts, RM's own rule), a smart
   group (a saved search in RM's grammar) left in RM and counted.
   PDF UP — a paper pushed with its PDF: the file is already in this hub's media (images/<id>.pdf, put there by the web
   app or by the computer's sync), so nothing is uploaded twice. `pdfUpPlan` says whether RM takes it (a library entry
   with no PDF yet) and writes RM's own record of it; the hub copies the bytes to papers/<item>/<sha256[:16]>.pdf, the
   path RM's uploadPdf uses (rm/js/library-upload.js). */
function rmGroupsPlan({ mine, lab, items }) {
  const linked = new Map();
  for (const it of items || []) {
    const L = it && isObj(it.meta) && isObj(it.meta.library) ? it.meta.library : {};
    (Array.isArray(L.linked_drafts) ? L.linked_drafts : []).forEach(d => { const k = String(d || ''); if (k) (linked.get(k) || linked.set(k, []).get(k)).push(String(it.id)); });
  }
  let smart = 0;
  const one = from => g => {
    if (!isObj(g) || !g.id || !String(g.name || '').trim()) return null;
    const kind = String(g.kind || 'manual');
    if (kind === 'smart') { smart++; return null; }
    const ids = kind === 'draft' ? (linked.get(String(g.draft_id || '')) || []) : (Array.isArray(g.paper_ids) ? g.paper_ids : []);
    return { id: String(g.id), name: String(g.name).trim(), kind, from, paperIds: [...new Set(ids.map(String))] };
  };
  return { mine: (mine || []).map(one('mine')).filter(Boolean), lab: (lab || []).map(one('lab')).filter(Boolean), smart };
}
const PDF_UP_PATH = /^images\/[A-Za-z0-9_-]{1,64}\.pdf$/;
/** item: the RM items doc (with id) or null; bytes: the file (omit to check the item alone); by: who uploads */
function pdfUpPlan({ item, bytes, by, now }) {
  const L = item && isObj(item.meta) && isObj(item.meta.library) ? item.meta.library : null;
  if (!item) return { ok: false, error: 'RM does not have this paper yet — it goes up with the notebook’s next sync' };
  if (!L || !L.is_library_entry) return { ok: false, error: 'that is not a paper of the lab library' };
  if (isObj(L.pdf) && L.pdf.storage_path) return { ok: false, has: true, error: 'RM already has a PDF of this paper' };
  if (bytes === undefined) return { ok: true };
  if (!bytes || !bytes.length) return { ok: false, error: 'the PDF is empty' };
  if (bytes.length > MAX_MEDIA_BYTES) return { ok: false, error: 'over 30 MB — add it in RM’s Library' };
  if (bytes.slice(0, 1024).indexOf('%PDF') < 0) return { ok: false, error: 'that file is not a PDF' };
  const full = crypto.createHash('sha256').update(bytes).digest('hex'), hash = full.slice(0, 16), dest = 'papers/' + item.id + '/' + hash + '.pdf';
  const slug = String(item.id).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 80) || 'paper';
  return { ok: true, dest, pdf: { storage_path: dest, hash, full_hash: full, filename_safe: slug + '.pdf', size_bytes: bytes.length, uploaded_at: isoAt(now).slice(0, 10), uploaded_by: String(by || ''), source: 'scientia' } };
}

/* ───────── My Week from a component's ✓, offline too (V3.927) ─────────
   STEPS — the person's My Week steps in the window RM's report picker offers (4 weeks before this week's Monday to this
   Sunday, LAB_TZ; not cancelled) are mirrored into the record as read-only `mwsteps` rows, so the desktop's ✓ can offer
   the same picker without a connection. TICKS — a ✓ made in the app is a `block.myweek` entry with `pending: true`; the hub
   reports the component onto that step as RM's myweek-report `pick` → DAY_DISTRIBUTE.saveOutcome does (the outcome and its
   links, the step closed as done, confirmed_at, the "done" work event, and the step's task and tracker copies), then writes
   the entry back without `pending`. The website's own ✓ reports at once and writes no `pending`, so nothing goes twice.
   Not reproduced: a step's huddle, notebook, equipment and PMR copies (RM updates those when the step is edited there). */
const MWSTEPS_MS = 10 * 60 * 1000;
const mondayOf = day => addDays_(day, -((wdayOf(day) + 6) % 7));
function weekWindow(today) { const mon = mondayOf(today); return { from: addDays_(mon, -28), to: addDays_(mon, 6) }; }
/** a step as the app's picker needs it (rm/js/myweek-report.js shows title, date, time, whether it has an outcome) */
function mwStepRow(step) {
  const o = isObj(step.outcome) ? step.outcome : null;
  return { id: String(step.id), rm: true, date: String(step.date || ''), title: String(step.title || ''), notes: String(step.notes || '').slice(0, 200),
    type: String(step.type || ''), status: String(step.status || 'planned'), startTime: step.startTime || null, endTime: step.endTime || null,
    hasOutcome: !!o, linked: o && Array.isArray(o.links) ? o.links.map(l => l && l.itemId).filter(Boolean).map(String) : [] };
}
function planWeekSteps({ state, rows, steps }) {
  const ops = [], seen = new Set();
  for (const st of steps || []) {
    if (!st || !st.id || st.id === '_prefs' || st.status === 'cancelled') continue;
    const row = mwStepRow(st), key = keyOf('mwsteps', row.id), ex = rows.get(key), cur = ex && isObj(ex.rec) ? ex.rec : null; seen.add(key);
    if (cur && eq(cur, row)) continue;
    ops.push({ store: 'mwsteps', id: row.id, rec: row, del: false, prev: cur, base: state.seq });
  }
  for (const [key, ex] of rows) { const cur = ex && isObj(ex.rec) ? ex.rec : null; if (cur && !seen.has(key)) ops.push({ store: 'mwsteps', id: cur.id, rec: null, del: true, prev: cur, base: state.seq }); }
  return ops;
}
/** RM's day-distribute.js closedStatusFor (785-792) */
function closedStatusFor(status, kind, closeAs) {
  if (status === 'planned') { if (kind === 'result') return 'done'; return closeAs === 'done' ? 'done' : 'skipped'; }
  if (status === 'skipped' && kind === 'result') return 'done';
  return status;
}
/** RM's day-distribute.js cleanLink (798-810) */
function cleanLink(l) {
  const out = { kind: String(l.kind || 'link').slice(0, 40), id: String(l.id || l.itemId || '').slice(0, 200), title: String(l.title || '').slice(0, 200), url: String(l.url || '').slice(0, 600) };
  for (const k of ['boardId', 'itemId', 'paperId', 'entryId', 'boardTitle', 'item_kind']) if (l[k]) out[k] = String(l[k]).slice(0, 200);
  if (l.thumb) out.thumb = String(l.thumb).slice(0, 1000);
  return out;
}
/** the card the website's ✓ sends for a component (rm/scientia/lab-mode.js §8), built from the stored block */
function tickLink(rec) {
  const text = String((isObj(rec.body) && rec.body.text) || '').split('\n')[0].trim(), title = (String(rec.label || '').trim() || text || ('A ' + (rec.kind || 'component'))).slice(0, 140);
  return { kind: 'scientia_block', boardId: '', itemId: String(rec.id), paperId: rec.kind === 'rmpaper' ? String(rec.paperId || '') : '', entryId: String(rec.docId || ''), boardTitle: '',
    item_kind: 'scientia-' + (rec.kind || 'text'), title, url: '/rm/pages/notebook.html?notebook=scientia&note=' + encodeURIComponent(String(rec.docId || '')), thumb: '' };
}
/** what saveOutcome writes for that card on that step (myweek-report.js pick + day-distribute.js saveOutcome) */
function planTickReport({ step, link, uid, nowIso }) {
  const ex = isObj(step.outcome) ? step.outcome : null;
  const links = (ex && Array.isArray(ex.links) ? ex.links : []).filter(l => !(l && l.itemId === link.itemId && (l.boardId || '') === (link.boardId || ''))).concat([link]);
  const outcome = { kind: 'result', summary: ex ? String(ex.summary || '') : '',
    image: ex && isObj(ex.image) && ex.image.storage_path ? { storage_path: ex.image.storage_path, download_url: ex.image.download_url || '' } : null,
    notebook_entry_ids: ex && Array.isArray(ex.notebook_entry_ids) ? ex.notebook_entry_ids : [],
    links: links.filter(l => isObj(l) && (l.url || l.id)).map(cleanLink), follow_up_item_id: (ex && ex.follow_up_item_id) || null, recorded_at: nowIso, recorded_by: String(uid || '') };
  const patch = { outcome, updated_at: nowIso }, next = closedStatusFor(step.status, 'result', 'done');
  const becameDone = next === 'done' && step.status !== 'done', becameSkipped = next === 'skipped' && step.status !== 'skipped';
  if (becameDone) patch.confirmed_at = nowIso;
  if (becameDone || becameSkipped) patch.status = next;
  return { patch, becameDone, becameSkipped, status: next };
}
/** ActivitySignals.recordWork / recordSchedule for a step (rm/js/activity-signals.js): the tracker doc id and fields */
function stepTrackerEntry({ step, uid, scheduled }) {
  const sourceRef = { kind: 'dayplan', id: String(step.id), path: 'userData/' + uid + '/dayPlans/' + step.id };
  const base = 'auto-' + safeIdPart(sourceRef.kind) + '-' + safeIdPart(sourceRef.id), id = scheduled ? base : base + '-' + safeIdPart(step.date);
  return { id, data: { date: String(step.date), text: String(step.title || '').slice(0, 500), categoryPath: Array.isArray(step.categoryPath) ? step.categoryPath.slice() : [],
    kind: scheduled ? 'schedule' : 'work', source: 'my-day', source_ref: sourceRef, scheduled_for: scheduled ? String(step.date) : null } };
}
/** the task copy's update when the step is done (day-distribute.js task adapter 584-589) */
function stepTaskCopyPatch(step, nowIso, done) {
  const p = { text: String(step.title || ''), notes: String(step.notes || ''), due_date: String(step.date || '') };
  if (done) { p.done = true; p.done_at = nowIso; }
  return p;
}
/** ✓ entries the app made that still wait for the hub */
function pendingTicks(blocks) {
  const out = [];
  for (const rec of blocks || []) {
    if (!isObj(rec) || rec.deleted || !Array.isArray(rec.myweek)) continue;
    for (const en of rec.myweek) if (isObj(en) && en.pending && en.stepId) out.push({ rec, entry: en });
  }
  return out;
}
/** the block with its entries for these steps answered: sent (no longer pending) or failed (with why) */
function tickAnsweredOp({ state, rec, results }) {
  const myweek = rec.myweek.map(en => {
    const r = isObj(en) && en.pending ? results.get(String(en.stepId)) : null;
    if (!r) return en;
    const next = Object.assign({}, en); delete next.pending;
    if (r.ok) { next.sent = r.at; delete next.error; if (r.title) next.title = r.title; if (r.date) next.date = r.date; } else { next.error = r.error; next.pending = !r.final; }
    return next;
  });
  return patchOp({ state, store: 'blocks', rec, patch: { myweek } });
}

/* ───────── Reminders + chores → My Week; timer sessions + edits → RM's activity (V3.874, Phase 1 complete) ─────────
   WHEN: each upcoming occurrence of a Scientia chore (every N days after last done, or on weekdays) or reminder
   (deadline / meeting / reminder; one-off or daily / weekly / monthly) becomes a dated item in the person's RM list
   (userData/{uid}/tasks/sis-<ch|rm>-<id>-<date>, bucket 'assigned', source_ref.kind 'scientia-when' — My Week holds
   it back until its week, like a lab chore). DONE is reconciled three-way on a boolean: the RM doc keeps `sis_done`,
   the value both sides last agreed on; whichever side moved away from it wins (a tick in My Week adds the date to the
   chore's `done` / the reminder's `skip`, or closes a one-off; a tick in Scientia marks the RM item done).
   ACTIVITY: closed timer segments and note edits become one RM tracker event per note per day
   (trackerEntries/{uid}/entries/auto-scientia-note-<docId>-<date>, the ActivitySignals.recordWork shape; no hours —
   minutes ride along as `scientia_minutes` for whoever wants them). Dates are the lab's local days. */
const LAB_TZ = 'America/Phoenix';
const WHEN_MS = 2 * 60 * 1000, ACT_MS = 2 * 60 * 1000, WHEN_AHEAD = 13, WHEN_BEHIND = 7, ACT_DAYS = 3;
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dayN = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const dayS = n => new Date(Math.round(n) * 864e5).toISOString().slice(0, 10);
const addDays_ = (s, k) => dayS(dayN(s) + k);
const wdayOf = s => new Date(dayN(s) * 864e5).getUTCDay();
function todayIn(tz, now) { const t = new Date(now == null ? Date.now() : now); try { return t.toLocaleDateString('en-CA', { timeZone: tz || LAB_TZ }); } catch (e) { return t.toISOString().slice(0, 10); } }
function nowIn(tz, now) { const t = new Date(now == null ? Date.now() : now); try { return t.toLocaleString('sv-SE', { timeZone: tz || LAB_TZ }).replace(' ', 'T'); } catch (e) { return t.toISOString().slice(0, 19); } }
/** An RM time (ISO with Z, a naive local string, or a day) → the lab's local day. */
function localDayOf(v, tz) {
  if (!v) return null; const s = String(v);
  if (isDay(s) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return s.slice(0, 10);
  const n = Date.parse(s); return isNaN(n) ? null : todayIn(tz, n);
}
const safeIdPart = s => String(s == null ? '' : s).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);

function choreDone(c) { return (Array.isArray(c && c.done) ? c.done : []).filter(isDay).sort(); }
/** An interval chore's open occurrence: last done (or its start) + every N days. */
function choreNext(c) { const d = choreDone(c), base = d.length ? d[d.length - 1] : (isDay(c && c.start) ? c.start : null); return base ? addDays_(base, Math.max(1, Math.round(+c.every || 1))) : null; }
const isRepeat = r => !!(r && r.repeat && r.repeat !== 'none');
const remDay = r => (r && typeof r.at === 'string' && isDay(r.at.slice(0, 10))) ? r.at.slice(0, 10) : null;
function remOccursOn(r, day) {
  const s = remDay(r); if (!s || day < s) return false;
  if (!isRepeat(r)) return day === s;
  if (r.repeat === 'daily') return true;
  if (r.repeat === 'weekly') return (dayN(day) - dayN(s)) % 7 === 0;
  if (r.repeat === 'monthly') return day.slice(8, 10) === s.slice(8, 10);
  return false;
}
const isWhenReminder = r => !!(r && r.id && r.kind !== 'task' && !String(r.id).startsWith('rt_'));
/** Is this occurrence still one, and is it done in Scientia? */
function whenOcc(store, rec, day) {
  if (!rec) return { valid: false, done: false };
  if (store === 'chores') {
    if (rec.active === false) return { valid: false, done: false };
    const done = choreDone(rec);
    if (rec.mode === 'weekdays') return { valid: day >= (rec.start || '0000') && (rec.days || []).includes(wdayOf(day)), done: done.includes(day) };
    const d = done.some(x => x >= day); return { valid: d || day === choreNext(rec), done: d };
  }
  if (!isWhenReminder(rec)) return { valid: false, done: false };
  if (!remOccursOn(rec, day)) return { valid: false, done: false };
  return { valid: true, done: !!rec.done || (isRepeat(rec) && (rec.skip || []).includes(day)) };
}
const whenTaskId = (store, id, day) => 'sis-' + (store === 'chores' ? 'ch' : 'rm') + '-' + safeIdPart(id) + '-' + day;
function whenLabel(store, rec) { return store === 'chores' ? 'Chore' : ({ deadline: 'Deadline', meeting: 'Meeting' }[rec && rec.kind] || 'Reminder'); }
function whenText(store, rec) {
  if (store === 'chores') return String((rec && rec.title) || 'Chore').trim() || 'Chore';
  const m = !rec.allDay && typeof rec.at === 'string' ? rec.at.match(/T(\d{2}:\d{2})/) : null, t = String(rec.title || 'Reminder').trim() || 'Reminder';
  return (rec.kind === 'deadline' ? 'Deadline: ' : rec.kind === 'meeting' ? 'Meeting: ' : '') + t + (m ? ' · ' + m[1] : '');
}
/** The occurrences that should exist in RM now (before reconciling). */
function whenCandidates({ chores, reminders, today }) {
  const out = [], to = addDays_(today, WHEN_AHEAD), back = addDays_(today, -WHEN_BEHIND);
  for (const c of chores || []) {
    if (!c || !c.id || c.active === false) continue;
    if (c.mode === 'weekdays') { for (let d = today; d <= to; d = addDays_(d, 1)) { const o = whenOcc('chores', c, d); if (o.valid && !o.done) out.push({ store: 'chores', id: String(c.id), date: d }); } }
    else { const d = choreNext(c); if (d && d <= to) out.push({ store: 'chores', id: String(c.id), date: d }); }
  }
  for (const r of reminders || []) {
    if (!isWhenReminder(r) || r.done) continue;
    if (!isRepeat(r)) { const d = remDay(r); if (d && d >= back && d <= to) out.push({ store: 'reminders', id: String(r.id), date: d }); continue; }
    for (let d = today; d <= to; d = addDays_(d, 1)) { const o = whenOcc('reminders', r, d); if (o.valid && !o.done) out.push({ store: 'reminders', id: String(r.id), date: d }); }
  }
  return out.map(o => Object.assign(o, { taskId: whenTaskId(o.store, o.id, o.date) }));
}
function rmWhenTask({ uid, name, store, rec, date, done, now }) {
  return { id: whenTaskId(store, rec.id, date), text: whenText(store, rec), bucket: 'assigned', status: 'pending', done: !!done, done_at: done ? nowIn(LAB_TZ, now) : null,
    due_date: date, hours_estimate: null, self_importance: 0, priority: 'normal', notes: store === 'reminders' ? String(rec.notes || '') : '',
    assignedToUid: uid, assignedToName: String(name || ''), assigned_by_uid: uid, assigned_by_name: String(name || ''), created_at: nowIn(LAB_TZ, now), source: 'scientia',
    source_ref: { kind: 'scientia-when', label: whenLabel(store, rec), scientia: { store, id: String(rec.id), date } }, sis_done: !!done };
}
/** tracked: {taskId: {store, id, date}}; tasks: Map taskId → RM doc | null (tracked ∪ candidate ids). */
function planWhen({ state, chores, reminders, tracked, tasks, today, uid, name, now }) {
  const recs = { chores: new Map((chores || []).filter(Boolean).map(c => [String(c.id), c])), reminders: new Map((reminders || []).filter(Boolean).map(r => [String(r.id), r])) };
  const work = new Map(), creates = [], patches = [], track = {}, untrack = [], stale = addDays_(today, -WHEN_BEHIND), at = nowIn(LAB_TZ, now);
  const cur = (store, id) => { const k = store + '/' + id; return work.has(k) ? work.get(k).rec : (recs[store].get(String(id)) || null); };
  const edit = (store, id) => { const k = store + '/' + id; if (!work.has(k)) { const orig = recs[store].get(String(id)); work.set(k, { store, id: String(id), prev: orig, rec: JSON.parse(JSON.stringify(orig)) }); } return work.get(k).rec; };
  const applyDone = (ref, done, task) => {
    const r = edit(ref.store, ref.id);
    if (ref.store === 'chores') {
      const list = choreDone(r);
      if (r.mode === 'weekdays') r.done = done ? [...new Set(list.concat([ref.date]))].sort() : list.filter(x => x !== ref.date);
      else if (done) { const day = localDayOf(task.done_at, LAB_TZ) || today; r.done = [...new Set(list.concat([day > ref.date ? day : ref.date]))].sort(); }
      else { const hit = list.find(x => x >= ref.date); r.done = list.filter(x => x !== hit); }
    } else if (!isRepeat(r)) { if (done) r.done = String(task.done_at || at); else delete r.done; r.modified = at; }
    else { const sk = Array.isArray(r.skip) ? r.skip.slice() : []; r.skip = done ? [...new Set(sk.concat([ref.date]))].slice(-60) : sk.filter(x => x !== ref.date); r.modified = at; }
  };
  for (const [taskId, ref] of Object.entries(tracked || {})) {
    const task = tasks.get(taskId) || null;
    if (!task) { untrack.push(taskId); continue; }
    const occ = whenOcc(ref.store, cur(ref.store, ref.id), ref.date);
    if (!occ.valid) { if (!task.done && !task.dismissed_at) patches.push({ id: taskId, patch: { dismissed_at: at, dismissed_reason: 'gone from Scientia', updated_at: at } }); untrack.push(taskId); continue; }
    if (task.dismissed_at) { if (ref.date < stale) untrack.push(taskId); continue; }
    const s = !!occ.done, r = !!task.done, a = !!task.sis_done;
    if (s === r) { if (a !== s) patches.push({ id: taskId, patch: { sis_done: s } }); }
    else if (s !== a) patches.push({ id: taskId, patch: { done: s, done_at: s ? at : null, sis_done: s, updated_at: at } });
    else { applyDone(ref, r, task); patches.push({ id: taskId, patch: { sis_done: r } }); }
    if ((s || r) && ref.date < stale) untrack.push(taskId);
  }
  // occurrences to create — computed AFTER the edits above (a chore ticked in My Week moves its next occurrence)
  const after = { chores: [...recs.chores.keys()].map(id => cur('chores', id)), reminders: [...recs.reminders.keys()].map(id => cur('reminders', id)) };
  for (const c of whenCandidates({ chores: after.chores, reminders: after.reminders, today })) {
    if ((tracked || {})[c.taskId] || track[c.taskId]) continue;
    const ex = tasks.get(c.taskId);
    track[c.taskId] = { store: c.store, id: c.id, date: c.date };
    if (ex) continue;   // made earlier and lost from the map: tracked again, not rewritten
    creates.push(rmWhenTask({ uid, name, store: c.store, rec: cur(c.store, c.id), date: c.date, done: false, now }));
  }
  const ops = [...work.values()].map(w => ({ store: w.store, id: w.id, rec: w.rec, del: false, prev: w.prev, base: state.seq }));
  return { creates, patches, ops, track, untrack };
}

/** {day: seconds} from a session's CLOSED segments (a running one counts when it is paused or stopped). */
function sessionDaySeconds(s) {
  const out = {};
  for (const g of (s && Array.isArray(s.segments) ? s.segments : [])) {
    if (!g || !g.s || !g.e) continue; const a = Date.parse(g.s), b = Date.parse(g.e);
    if (isNaN(a) || isNaN(b) || b <= a) continue; const d = String(g.s).slice(0, 10); if (isDay(d)) out[d] = (out[d] || 0) + Math.round((b - a) / 1000);
  }
  return out;
}
const actEventId = (docId, day) => 'auto-scientia-note-' + safeIdPart(docId) + '-' + safeIdPart(day);
/** changes: [{store: 'sessions'|'documents', rec}] → Map eventId → {id, docId, date, sessions: {sid: secs}, edited}. */
function activityGroups({ changes, today, from }) {
  const out = new Map(), grp = (docId, date) => { const id = actEventId(docId, date); if (!out.has(id)) out.set(id, { id, docId: String(docId), date, sessions: {}, edited: false }); return out.get(id); };
  for (const ch of changes || []) {
    const rec = ch && ch.rec; if (!rec) continue;
    if (ch.store === 'sessions') { if (!rec.docId || !rec.id) continue; for (const [d, secs] of Object.entries(sessionDaySeconds(rec))) if (d >= from && d <= today) grp(rec.docId, d).sessions[rec.id] = secs; }
    else if (ch.store === 'documents') { const d = String(rec.modified || '').slice(0, 10); if (!rec.id || rec.archived || !isDay(d) || d < from || d > today) continue; grp(rec.id, d).edited = true; }
  }
  return out;
}
function fmtMinutes(secs) { const m = Math.round(secs / 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
/** groups (activityGroups), docs: Map docId → note record (titles), existing: Map eventId → event doc | null → [{id, data, isNew}]. */
function planActivity({ groups, docs, existing }) {
  const writes = [];
  for (const g of groups.values()) {
    const ex = existing.get(g.id) || null;
    if (ex && ex.status && ex.status !== 'pending') continue;           // an hours-era decision stays
    const sessions = Object.assign({}, (ex && ex.scientia_sessions) || {}, g.sessions), secs = Object.values(sessions).reduce((a, b) => a + (+b || 0), 0);
    const edited = !!(ex && ex.scientia_edited) || g.edited, doc = docs.get(g.docId) || {};
    const text = 'Scientia: ' + (doc.title || 'a note') + (secs >= 60 ? ' · ' + fmtMinutes(secs) + ' timed' : '');
    const data = { date: g.date, text: text.slice(0, 500), categoryPath: ['research', 'notebook'], kind: 'work', source: 'scientia',
      source_ref: { kind: 'scientia-note', id: g.docId, path: '/rm/pages/notebook.html?notebook=scientia&note=' + encodeURIComponent(g.docId) },
      scheduled_for: null, scientia_sessions: sessions, scientia_minutes: Math.round(secs / 60), scientia_edited: edited, scientia_type: String(doc.type || '') };
    if (ex && ex.text === data.text && ex.scientia_minutes === data.scientia_minutes && !!ex.scientia_edited === edited && eq(ex.scientia_sessions || {}, sessions)) continue;
    writes.push({ id: g.id, data, isNew: !ex });
  }
  return writes;
}

/* ───────── RM highlights for Scientia's paper card (V3.875, Phase 2) ─────────
   papers/{paperId}/annotations/{id}: what the Firestore rule lets the person read (visibility 'lab', or their own),
   as compact rows for the card — colour, page, the quoted text, the comment, mine or the lab's. Read-only. */
const tsText = v => (v && typeof v === 'object' && typeof v.toDate === 'function') ? v.toDate().toISOString() : (v ? String(v) : '');
function rmAnnotationRow(doc, uid) {
  const d = doc || {}, pages = d.target && Array.isArray(d.target.pages) ? d.target.pages : [], pg = pages[0] || {}, q = (pg.selectors && pg.selectors.textQuote) || {};
  const by = d.creator || {};
  return { id: String(d.id || ''), color: String(d.color_id || 'yellow'), type: String(d.annotation_type || 'note'), page: pg.page != null && !isNaN(+pg.page) ? +pg.page : null,
    exact: String(q.exact || '').slice(0, 400), comment: String(d.comment || '').slice(0, 400), mine: !!(by.uid && by.uid === uid),
    by: String(by.displayName || by.email || ''), at: tsText(d.created || d.created_at) };
}
function visibleAnnotations(docs, uid) {
  return (docs || []).filter(d => d && !d.deleted && (d.visibility === 'lab' || (d.creator && d.creator.uid === uid)))
    .map(d => rmAnnotationRow(d, uid)).sort((a, b) => (a.page == null ? 1e9 : a.page) - (b.page == null ? 1e9 : b.page) || a.at.localeCompare(b.at));
}

/* ───────── V3.993: equations captured in RM's paper reader → this person's registered equations (Gabe: "the register equation from the
   website in library should sync to the lab notebook") ─────────
   papers/{paperId}/annotations/{id} with kind 'equation' (rm/js/equation-capture.js: latex, name, comment, snip_data_uri), the ones the
   person may read (the lab's, or their own — as visibleAnnotations), as read-only `equations` rows (rm: true, device 'rm'): the name, the
   LaTeX, the note, the snip (when small), the paper and page. Gone or hidden in RM → the row goes. Rows the person made are never touched. */
const EQ_FIELDS = ['rm', 'rmId', 'rmPaper', 'name', 'tex', 'note', 'snip', 'page', 'by', 'mine'];
const EQ_SNIP_MAX = 160000;   // the reader's snip is a ≤600 px JPEG; anything bigger stays in RM
function rmEquationRow(d, uid) {
  const pages = d.target && Array.isArray(d.target.pages) ? d.target.pages : [], pg = pages[0] || {}, by = d.creator || {};
  const snip = typeof d.snip_data_uri === 'string' && /^data:image\//.test(d.snip_data_uri) && d.snip_data_uri.length <= EQ_SNIP_MAX ? d.snip_data_uri : '';
  return { id: 'rm-eq-' + safeIdPart(d.paperId) + '-' + safeIdPart(d.id), rm: true, rmId: String(d.id || ''), rmPaper: String(d.paperId || ''),
    name: String(d.name || '').trim() || 'Equation', tex: String(d.latex || '').trim(), note: String(d.comment || '').slice(0, 600), snip,
    page: pg.page != null && !isNaN(+pg.page) ? +pg.page : null, by: String(by.displayName || by.email || ''), mine: !!(by.uid && by.uid === uid), created: tsText(d.created || d.created_at) };
}
function visibleEquations(docs, uid) {
  return (docs || []).filter(d => d && !d.deleted && (d.kind === 'equation' || d.annotation_type === 'equation') && String(d.latex || '').trim() && d.paperId
    && (d.visibility === 'lab' || (d.creator && d.creator.uid === uid)));
}
/** rows: Map keyOf('equations', id) → {rec} of the hub's equations rows (the person's own included). anns: annotation docs with id and paperId. */
function planEquations({ state, rows, anns, uid, now }) {
  const seen = new Set(), ops = [], at = isoLocal(now ? new Date(now) : new Date());
  for (const d of visibleEquations(anns, uid)) {
    const row = rmEquationRow(d, uid), key = keyOf('equations', row.id); seen.add(key);
    const ex = rows.get(key), cur = ex && isObj(ex.rec) ? ex.rec : null;
    if (cur && EQ_FIELDS.every(k => eq(cur[k] === undefined ? null : cur[k], row[k] === undefined ? null : row[k]))) continue;
    const rec = Object.assign({}, cur || {}, row, { vars: cur && isObj(cur.vars) ? cur.vars : {}, uses: (cur && cur.uses) || 0, created: (cur && cur.created) || row.created || at, modified: at });
    ops.push({ store: 'equations', id: row.id, rec, del: false, prev: cur, base: state.seq });
  }
  for (const [key, ex] of rows) { const cur = ex && isObj(ex.rec) ? ex.rec : null; if (cur && cur.rm && !seen.has(key)) ops.push({ store: 'equations', id: cur.id, rec: null, del: true, prev: cur, base: state.seq }); }
  return { ops, total: seen.size, changed: ops.filter(o => !o.del).length, removed: ops.filter(o => o.del).length };
}

/* ───────── RM protocols and collections for Scientia (V3.878, Phase 2 part 2) — read-only ─────────
   PROTOCOLS: protocols/{id} {title, status, tree {sections [{label, children [{kind, body, attrs}]}]}, current_version,
   updated_at} — the editor flushes the Yjs tree back to `tree` 1.5 s after an edit, so it is current. Scientia runs a
   protocol as its own (a list of step texts): steps become steps, notes / safety / callouts become "Note: …" steps, the
   first step of each section carries the section's name, `[!var:x]` (a calculator value) becomes ‹x›, and what has no
   step form (formulas, calculators, tables, figures…) is counted so the run can say "open it in RM for those".
   COLLECTIONS: userData/{uid}/litReviews/{itemId} — the Lab Notebook's mirror of each 📑 collection (V3.859). */
const stripTags = s => String(s == null ? '' : s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
const varsToText = s => String(s || '').replace(/\[!var:([A-Za-z0-9_.-]+)\]/g, (m, n) => '‹' + n + '›');
const STEP_NOTE_KINDS = new Set(['note', 'safety', 'callout']);
function rmProtocolRow(doc) {
  const d = doc || {}, secs = d.tree && Array.isArray(d.tree.sections) ? d.tree.sections : [];
  const steps = secs.reduce((n, s) => n + (Array.isArray(s && s.children) ? s.children.filter(c => c && c.kind === 'step' && c.status !== 'removed' && stripTags(c.body).trim()).length : 0), 0);
  return { id: String(d.id || ''), title: String(d.title || (d.tree && d.tree.meta && d.tree.meta.title) || d.id || 'Protocol'), status: String(d.status || 'draft'),
    category: String(d.category || ''), version: d.current_version != null ? d.current_version : null, updated_at: String(d.updated_at || ''), steps, sections: secs.length };
}
function rmProtocolSteps(doc) {
  const d = doc || {}, row = rmProtocolRow(d), secs = d.tree && Array.isArray(d.tree.sections) ? d.tree.sections.slice().sort((a, b) => (+a.order || 0) - (+b.order || 0)) : [];
  const steps = [], skipped = {};
  for (const s of secs) {
    let first = true;
    for (const c of (Array.isArray(s && s.children) ? s.children : [])) {
      if (!c || c.status === 'removed') continue;
      const text = varsToText(stripTags(c.body)).replace(/[ \t]+\n/g, '\n').trim();
      if (c.kind === 'step' || (STEP_NOTE_KINDS.has(c.kind) && text)) {
        if (!text) continue;
        const label = String((s && s.label) || '').trim();
        steps.push({ id: String(c.id || ''), kind: c.kind, section: label, text: (first && label ? label + ': ' : '') + (c.kind === 'step' ? '' : 'Note: ') + text });
        first = false;
      } else if (c.kind && c.kind !== 'docHeader' && c.kind !== 'heading' && c.kind !== 'step' && !STEP_NOTE_KINDS.has(c.kind)) skipped[c.kind] = (skipped[c.kind] || 0) + 1;
    }
  }
  return Object.assign(row, { steps: steps.length, list: steps, skipped, url: '/rm/pages/protocols.html?protocol=' + encodeURIComponent(row.id) });
}
function searchProtocols(rows, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => r.status !== 'archived' && words.every(w => (r.title + ' ' + r.category + ' ' + r.id).toLowerCase().includes(w)))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '') || a.title.localeCompare(b.title));
}
function rmCollectionRow(doc) {
  const d = doc || {}, c = d.counts || {};
  return { id: String(d.itemId || d.id || ''), title: String(d.title || (d.claim ? 'Claim' : 'Collection')), entryId: String(d.entryId || ''), boardId: String(d.boardId || ''),
    papers: d.papers && typeof d.papers === 'object' ? Object.keys(d.papers).length : 0, entries: Array.isArray(d.entries) ? d.entries.length : 0,
    claim: !!d.claim, updated_at: String(d.updated_at || ''), counts: c };
}
function rmCollectionFull(doc) {
  const d = doc || {}, row = rmCollectionRow(d), P = d.papers && typeof d.papers === 'object' ? d.papers : {};
  return Object.assign(row, {
    query: String(d.query || ''), keyPoints: (Array.isArray(d.keyPoints) ? d.keyPoints : []).map(String).filter(Boolean).slice(0, 20),
    paperList: Object.keys(P).map(id => ({ paperId: id, title: String((P[id] && P[id].title) || ''), cite: String((P[id] && P[id].cite) || ''), why: String((P[id] && P[id].why) || '') })),
    entryList: (Array.isArray(d.entries) ? d.entries : []).slice(0, 60).map(e => ({ type: String(e.type || ''), rel: String(e.rel || ''), quote: String(e.quote || '').slice(0, 500), name: String(e.name || ''), cite: String(e.cite || ''), hex: String(e.hex || ''), paperId: String(e.paperId || '') })),
    claimText: d.claim ? String(d.claim.statement || '') : '', drafts: (Array.isArray(d.drafts) ? d.drafts : []).map(x => ({ id: String(x.id || ''), title: String(x.title || '') })) });
}

/* ───────── the person's assignments → the Portfolio (V3.880) ─────────
   What the PI assigns a person in RM — research-map cards (`researchFoci`) and projects (`projects`), both a
   `member_uids[]` the PI writes — becomes Scientia `projects` rows (id rm-f-<card> / rm-p-<project>), so a note can
   be filed under the lab's own work on every device. An aim under an assigned grant is a THEME of that grant's
   project (a line of attack inside it); an RM project an assigned card already stands for (its draft) folds into the
   card. The mirror owns PROJECT_FIELDS / THEME_FIELDS only. Taking a person off keeps the row (notes point at it):
   `rmAssigned: false`, and an aim theme is retired with UNASSIGNED_WHY (back to active if they are put back). */
const PROJECTS_MS = 5 * 60 * 1000;
const PROJECT_FIELDS = ['name', 'rm', 'rmSource', 'rmId', 'rmKind', 'rmStatus', 'rmRole', 'rmLine', 'rmParents', 'rmUrl', 'rmDraftId', 'rmAssigned'];
const THEME_FIELDS = ['projectId', 'name', 'rm', 'rmId', 'rmKind', 'rmStatus', 'rmAssigned'];
const UNASSIGNED_WHY = 'No longer assigned in RM';
const approvedCard = f => { const a = isObj(f && f.approval) ? f.approval : null; return !a || !a.status || a.status === 'approved'; };
const memberOf = (d, uid) => Array.isArray(d && d.member_uids) && d.member_uids.map(String).includes(String(uid));
const linkIds = (f, k) => (isObj(f && f.links) && Array.isArray(f.links[k])) ? f.links[k].map(String) : [];
const draftRefs = f => (isObj(f && f.links) && Array.isArray(f.links.draft_refs) ? f.links.draft_refs : []).map(r => String((r && r.id) || '')).filter(Boolean);
function rmAssigned({ foci, projects, uid }) {
  const all = (foci || []).filter(f => f && f.id != null), byId = new Map(all.map(f => [String(f.id), f]));
  const title = f => String(f.title || f.name || f.id);
  const mine = all.filter(f => approvedCard(f) && memberOf(f, uid)), grants = new Set(mine.filter(f => f.level === 'grant').map(f => String(f.id)));
  const folded = new Set(), out = { projects: [], themes: [] };
  for (const f of mine) {
    const id = String(f.id), level = String(f.level || 'concept'), refs = draftRefs(f);
    const promoted = isObj(f.grant_meta) && f.grant_meta.promoted_draft_id ? String(f.grant_meta.promoted_draft_id) : '';
    const draft = String(f.source_draft_id || '') || promoted || refs[0] || '';
    refs.concat([String(f.source_draft_id || ''), promoted]).filter(Boolean).forEach(x => folded.add(x));
    const grant = level === 'aim' ? linkIds(f, 'grant_ids').find(g => grants.has(g)) : null;
    if (grant) {
      out.themes.push({ id: 'rm-a-' + safeIdPart(id), projectId: 'rm-f-' + safeIdPart(grant), name: title(f), question: String(f.one_liner || '').slice(0, 240),
        rm: true, rmId: id, rmKind: 'aim', rmStatus: String(f.status || ''), rmAssigned: true });
      continue;
    }
    const parents = [...new Set(['specialty_ids', 'concept_ids', 'grant_ids', 'aim_ids'].flatMap(k => linkIds(f, k)))].map(x => byId.get(x)).filter(Boolean).map(title);
    out.projects.push({ id: 'rm-f-' + safeIdPart(id), name: title(f), rm: true, rmSource: 'focus', rmId: id, rmKind: level, rmStatus: String(f.status || ''),
      rmRole: isObj(f.member_roles) && f.member_roles[uid] ? String(f.member_roles[uid]) : 'member', rmLine: String(f.one_liner || '').slice(0, 240),
      rmParents: parents.slice(0, 4), rmUrl: '/rm/pages/research.html?id=' + encodeURIComponent(id), rmDraftId: draft, rmAssigned: true });
  }
  for (const p of projects || []) {
    if (!p || p.id == null || !memberOf(p, uid) || folded.has(String(p.id))) continue;
    const id = String(p.id), type = String(p.type || 'project');
    out.projects.push({ id: 'rm-p-' + safeIdPart(id), name: String(p.title || p.name || id), rm: true, rmSource: 'project', rmId: id, rmKind: type, rmStatus: String(p.status || ''),
      rmRole: String(p.lead_author_uid || '') === String(uid) ? 'lead' : 'member', rmLine: type === 'paper' && p.target_journal ? 'For ' + String(p.target_journal) : String(p.description || '').slice(0, 240),
      rmParents: [], rmUrl: type === 'paper' ? '/rm/pages/paper-builder.html?paper=' + encodeURIComponent(id) : '/rm/pages/projects.html?item=' + encodeURIComponent(id),
      rmDraftId: type === 'paper' ? id : '', rmAssigned: true });
  }
  return out;
}
const sameOn = (cur, row, fields) => fields.every(k => eq(cur[k] === undefined ? null : cur[k], row[k] === undefined ? null : row[k]));
const pickOn = (row, fields) => { const o = {}; for (const k of fields) if (row[k] !== undefined) o[k] = row[k]; return o; };
/** rows: Map keyOf(store, id) → {store, rec} for the hub's `projects` and `themes` rows; assigned: rmAssigned(). */
function planAssigned({ state, rows, assigned, now }) {
  const ops = [], seen = new Set(), at = isoAt(now);
  const put = (store, rec, cur) => ops.push({ store, id: rec.id, rec, del: false, prev: cur, base: state.seq });
  const curOf = key => { const ex = rows.get(key); return ex && isObj(ex.rec) ? ex.rec : null; };
  for (const row of assigned.projects) {
    const key = keyOf('projects', row.id), cur = curOf(key); seen.add(key);
    if (cur && sameOn(cur, row, PROJECT_FIELDS)) continue;
    put('projects', Object.assign({ id: row.id, status: 'active', created: at }, cur || {}, pickOn(row, PROJECT_FIELDS)), cur);
  }
  for (const row of assigned.themes) {
    const key = keyOf('themes', row.id), cur = curOf(key); seen.add(key);
    const back = !!(cur && cur.status === 'retired' && cur.retireReason === UNASSIGNED_WHY);
    if (cur && !back && sameOn(cur, row, THEME_FIELDS)) continue;
    const rec = Object.assign({ id: row.id, question: row.question, status: 'active', supersedes: [], supersededBy: [], created: at, reshapedAt: null }, cur || {}, pickOn(row, THEME_FIELDS));
    if (back) { rec.status = 'active'; rec.retireReason = ''; rec.retiredAt = null; }
    put('themes', rec, cur);
  }
  for (const [key, ex] of rows) {
    const cur = ex && isObj(ex.rec) ? ex.rec : null;
    if (!cur || !cur.rm || seen.has(key) || cur.rmAssigned === false || (ex.store !== 'projects' && ex.store !== 'themes')) continue;
    const rec = Object.assign({}, cur, { rmAssigned: false });
    if (ex.store === 'themes' && cur.status === 'active') { rec.status = 'retired'; rec.retiredAt = at; rec.retireReason = UNASSIGNED_WHY; }
    put(ex.store, rec, cur);
  }
  return { ops, projects: assigned.projects.length, themes: assigned.themes.length, removed: ops.filter(o => o.rec.rmAssigned === false).length };
}

/* ───────── notes filed under RM work → RM's research and project pages (V3.880) ─────────
   A note in a project the hub mirrored from RM (or in one of its aim themes) is listed on that card / project in RM,
   through one lab-readable index doc per note, `scientiaNotes/{uid}__{docId}`, written only by this function. The
   note's owner chooses who sees it (`doc.share === 'lab'` → every lab member, with a text preview; otherwise only
   the owner, and no text leaves the hub). rmIds = [the project's RM id] (+ the aim's, for a note in an aim theme). */
const NOTES_MS = 2 * 60 * 1000, PREVIEW_BLOCKS = 40, PREVIEW_CHARS = 600;
const noteIndexId = (uid, docId) => safeIdPart(uid) + '__' + safeIdPart(docId);
const cleanText = s => String(s == null ? '' : s).replace(/￼/g, '').replace(/[ \t]+\n/g, '\n').trim();
const liveBlock = b => !!b && b.status !== 'removed' && b.status !== 'superseded';
function notePreview(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (!liveBlock(b)) continue;
    const label = cleanText(b.label).slice(0, 120), text = cleanText(b.body && b.body.text).slice(0, PREVIEW_CHARS);
    if (!label && !text) continue;
    out.push({ label, text });
    if (out.length >= PREVIEW_BLOCKS) break;
  }
  return out;
}
/** V3.889 — a literature review (`doc.review { topic, projectIds }`, lab-mode §13) is filed under every project it is linked to. */
function isReviewDoc(doc) { return !!(doc && doc.review && typeof doc.review === 'object'); }
/** The RM projects a note is listed under: its own project, and for a review every project it links (projects: Map id → rec). */
function noteProjects(doc, projects) {
  if (!doc || doc.deleted) return [];
  const ids = [];
  if (doc.projectId) ids.push(String(doc.projectId));
  if (isReviewDoc(doc)) (Array.isArray(doc.review.projectIds) ? doc.review.projectIds : []).forEach(id => { if (id && !ids.includes(String(id))) ids.push(String(id)); });
  return ids.map(id => projects.get(id)).filter(p => p && p.rm && p.rmId);
}
/** blocks: the note's components in order — needed only for a note shared with the lab (its preview).
 *  project: its own project; projects (V3.889): every RM project it is listed under (a review's links). */
function noteLink({ uid, ownerName, doc, project, projects, theme, blocks }) {
  const ps = (projects || (project ? [project] : [])).filter(p => p && p.rm && p.rmId);
  if (!doc || doc.deleted || doc.sharedFrom || !ps.length) return null;   // V3.899: a shared copy is listed once, under its owner
  const review = isReviewDoc(doc), own = ps.find(p => String(doc.projectId) === String(p.id)) || null;
  if (!own && !review) return null;   // a plain note is listed only under its own project
  const main = own || ps[0], rmIds = [], add = v => { if (v && !rmIds.includes(String(v))) rmIds.push(String(v)); };
  const inTheme = !!(own && theme && doc.themeId && String(theme.id) === String(doc.themeId));
  add(main.rmId);
  if (inTheme && theme.rm && theme.rmId) add(theme.rmId);
  add(main.rmDraftId);   // the grant's draft on the Projects page
  ps.forEach(p => { if (p !== main) { add(p.rmId); add(p.rmDraftId); } });
  const lab = doc.share === 'lab', live = Array.isArray(blocks) ? blocks.filter(liveBlock) : null;
  const out = { ownerUid: String(uid), ownerName: String(ownerName || ''), docId: String(doc.id), title: String(doc.title || 'Untitled'), type: String(doc.type || 'note'),
    projectName: review ? ps.map(p => String(p.name || '')).filter(Boolean).join(', ') : String(main.name || ''), themeName: inTheme ? String(theme.name || '') : '', rmIds, rmKind: String(main.rmKind || ''),
    visibility: lab ? 'lab' : 'private', created: String(doc.created || ''), modified: String(doc.modified || ''),
    components: live ? live.length : (Array.isArray(doc.blockIds) ? doc.blockIds.length : 0), preview: lab && live ? notePreview(live) : [],
    url: '/rm/pages/notebook.html?notebook=scientia&note=' + encodeURIComponent(String(doc.id)) };
  if (review) { out.review = true; out.topic = String(doc.review.topic || '').slice(0, 300); }
  return out;
}
/** docs: Map docId → rec (null = gone); existing: Map indexId → the index doc now (or null); blocksOf(doc) → its components. */
function planNoteLinks({ uid, ownerName, docs, projects, themes, blocksOf, existing }) {
  const sets = [], dels = [];
  let linked = 0;
  for (const [docId, doc] of docs) {
    const id = noteIndexId(uid, docId), cur = existing.get(id) || null;
    const ps = noteProjects(doc, projects), theme = doc && doc.themeId ? themes.get(String(doc.themeId)) : null;
    const link = ps.length ? noteLink({ uid, ownerName, doc, projects: ps, theme, blocks: doc.share === 'lab' ? blocksOf(doc) : null }) : null;
    if (!link) { if (cur) dels.push(id); continue; }
    linked++;
    if (cur && sameOn(cur, link, Object.keys(link))) continue;
    sets.push({ id, data: link });
  }
  return { sets, dels, linked };
}

async function mirrorQuietly(hub, who, force, only, quiet) {
  if (!hub || !who) return null;
  if (typeof hub.quietSyncs === 'function') { try { return await hub.quietSyncs(who, { force: !!force, only: only || null, quiet: !!quiet }); } catch (e) { return { ok: false, error: String(e.message || e) }; } }
  if (typeof hub.mirrorLibrary === 'function') { try { await hub.mirrorLibrary({}); } catch (e) { /* the library mirror never breaks hello */ } }
  if (typeof hub.syncTasks === 'function') { try { await hub.syncTasks({}); } catch (e) { /* nor does the task sync */ } }
  return null;
}

/* ───────── Pairing a computer from the lab site (V3.928) ─────────
   The website's Scientia (signed in) asks for a one-time code; the person's computer redeems it without a sign-in — the
   code is the proof — and gets its OWN key (one per computer, so several computers and the website all work on the one
   account). Codes: 12 characters (~59 bits), 10 minutes, once; only their hash is kept. A key can remove itself (a
   computer disconnecting or uninstalling). `ctx.pairs` is the store (Firestore in scientia-hub.js); without one, the
   hub's memory (tests, the dev hub). */
const PAIR_MS = 10 * 60 * 1000, PAIR_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function pairCode() { let s = ''; for (const x of crypto.randomBytes(12)) s += PAIR_ABC[x % PAIR_ABC.length]; return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8); }
const normPairCode = c => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
/** what a claim says about a stored code: null when it may be used */
function pairRefusal(rec, now) {
  if (!rec) return 'That code is not valid — make a new one on the lab site';
  if (rec.used) return 'That code was already used — make a new one on the lab site';
  if (now > rec.exp) return 'That code has expired — make a new one on the lab site';
  return null;
}
function memPairs(hub) {
  if (!hub._pairs) hub._pairs = new Map();
  return {
    async make({ uid, who }) { const code = pairCode(), exp = Date.now() + PAIR_MS, account = { name: (who && who.name) || '', email: '' }; hub._pairs.set(sha(normPairCode(code)), { uid, account, exp, used: false }); return { ok: true, code, exp, account }; },
    async claim({ code, name }) {
      const rec = hub._pairs.get(sha(normPairCode(code))), why = pairRefusal(rec, Date.now()); if (why) return { ok: false, error: why };
      rec.used = true; const k = await hub.keyMake(String(name || 'My computer').slice(0, 40));
      return { ok: true, key: 'sck_' + rec.uid + '_' + k.secret, keyId: k.id, account: rec.account };
    }
  };
}

async function route(req, ctx) {
  const { hub, who } = ctx, q = req.query || {}, p = String(req.path || '/').replace(/\/+$/, '') || '/', post = req.method === 'POST';
  const J = (status, body) => ({ status, body });
  const g = (k, d) => (q[k] === undefined ? d : String(q[k]));
  if (p === '/api/sync/hello') { await mirrorQuietly(hub, who); return J(200, helloResult({ state: who && hub ? await hub.loadState() : emptyState(), who })); }
  if (p === '/api/cloud/pair/claim' && post) { const obj = parseBody(req) || {}; return J(200, await (ctx.pairs || memPairs(hub)).claim({ code: obj.code, name: obj.name })); }   // V3.928: no sign-in, the code is the proof
  if (!who) return J(401, { ok: false, error: 'not signed in' });
  if (p === '/api/cloud/key/self/remove' && post) return who.kind === 'key' ? J(200, await hub.keyRemove(who.id)) : J(403, { ok: false, error: 'only with the key of the computer that is leaving' });   // V3.928
  if (p === '/api/rm/library/refresh' && post) {
    if (typeof hub.mirrorLibrary !== 'function') return J(200, { ok: false, error: 'no RM library on this hub' });
    return J(200, await hub.mirrorLibrary({ force: true }));
  }
  if (p === '/api/rm/library/pdf') {
    if (typeof hub.rmPdfUrl !== 'function') return J(404, { ok: false, error: 'no RM library on this hub' });
    const r = await hub.rmPdfUrl(g('id', '')); return J(r.ok ? 200 : 404, r);
  }
  if (p === '/api/rm/library/groups') {   // V3.963 — your RM groups and the lab's, to import as foci
    if (typeof hub.rmGroups !== 'function') return J(200, { ok: false, error: 'no RM library on this hub' });
    return J(200, await hub.rmGroups());
  }
  if (p === '/api/rm/library/pdf-up' && post) {   // V3.963 — a paper's PDF, already in this hub's media, into RM's library
    if (typeof hub.rmPdfUp !== 'function') return J(200, { ok: false, error: 'no RM library on this hub' });
    const b = parseBody(req) || {}, id = String(b.id || '').trim(), media = String(b.media || '');
    if (!id || id.length > 200 || /[/]/.test(id)) return J(400, { ok: false, error: 'which paper?' });
    if (!PDF_UP_PATH.test(media)) return J(400, { ok: false, error: 'which file? (images/<id>.pdf)' });
    return J(200, await hub.rmPdfUp({ id, path: media, by: who.email || who.uid || '' }));
  }
  if (p.startsWith('/api/rm/tasks')) {
    if (typeof hub.createTask !== 'function') return J(200, { ok: false, error: 'no RM tasks on this hub' });
    if (p === '/api/rm/tasks' && post) { const b = parseBody(req) || {}; if (!b.blockId) return J(400, { ok: false, error: 'blockId required' }); return J(200, await hub.createTask({ who, b })); }
    if (p === '/api/rm/tasks/update' && post) { const b = parseBody(req) || {}; if (!b.id) return J(400, { ok: false, error: 'id required' }); return J(200, await hub.updateTask({ who, u: b })); }
    if (p === '/api/rm/tasks/sync' && post) return J(200, await hub.syncTasks({ force: true }));
    if (p === '/api/rm/tasks' && !post) return J(200, await hub.getTasks({ ids: g('ids', '') ? g('ids', '').split(',').map(s => s.trim()).filter(Boolean) : null }));
    return J(404, { ok: false });
  }
  if (p === '/api/rm/protocols') {
    if (typeof hub.protocols !== 'function') return J(200, { ok: false, error: 'no RM protocols on this hub', items: [] });
    return J(200, await hub.protocols({ q: g('q', ''), id: g('id', '') }));
  }
  if (p === '/api/rm/collections') {
    if (typeof hub.collections !== 'function') return J(200, { ok: false, error: 'no RM collections on this hub', items: [] });
    return J(200, await hub.collections({ id: g('id', '') }));
  }
  if (p === '/api/rm/annotations') {
    if (typeof hub.annotations !== 'function') return J(200, { ok: false, error: 'no RM highlights on this hub', items: [] });
    const paperId = g('paperId', '').trim(); if (!paperId) return J(400, { ok: false, error: 'paperId required' });
    return J(200, await hub.annotations({ paperId }));
  }
  if (p === '/api/rm/inventory') {
    if (typeof hub.inventory !== 'function') return J(200, { ok: false, error: 'no RM inventory on this hub', items: [], total: 0 });
    return J(200, await hub.inventory({ q: g('q', ''), limit: g('limit', ''), ids: g('ids', '') ? g('ids', '').split(',').map(s => s.trim()).filter(Boolean) : null }));
  }
  if (p === '/api/sync/state' || (p === '/api/snapshot' && !post)) {
    await mirrorQuietly(hub, who);
    const st = await hub.loadState();
    if (p === '/api/snapshot' && !st.seq && !st.records) return J(404, { ok: false });
    return J(200, await hub.state('state'));
  }
  if (p === '/api/sync/pull') {
    // V3.874: every connected device's long-poll keeps RM and the notebook reconciled (each sync is throttled)
    // V4.154: active=0 (nobody at the notebook) — only what the notebook itself changed is acted on (quietPlan)
    await mirrorQuietly(hub, who, false, null, g('active', '') === '0');
    return J(200, await hub.pull({ conn: g('conn', ''), since: parseInt(g('since', '0'), 10) || 0, sid: g('sid', '') }));
  }
  if (p === '/api/rm/shares/pending') return J(200, typeof hub.sharesPending === 'function' ? await hub.sharesPending() : { ok: true, decide: [], waiting: [] });   // V3.932
  if (p === '/api/rm/shares/decide' && post) { if (typeof hub.sharesDecide !== 'function') return J(200, { ok: false, error: 'no shares here' }); const b = parseBody(req) || {}; return J(200, await hub.sharesDecide(b)); }
  if (p === '/api/rm/members') return J(200, typeof hub.members === 'function' ? await hub.members() : { ok: true, members: [] });   // V3.899 — who a share can go to
  if (p === '/api/rm/sync' && post) {
    if (typeof hub.quietSyncs !== 'function') return J(200, { ok: false, error: 'no RM sync on this hub' });
    const only = g('only', '') ? g('only', '').split(',').map(s => s.trim()).filter(Boolean) : null;
    return J(200, Object.assign({ ok: true }, await mirrorQuietly(hub, who, true, only)));
  }
  if (p === '/api/sync/push' && post) {
    const obj = parseBody(req) || {}, st = await hub.loadState();
    if (obj.sid && obj.sid !== st.sid && !obj.anySid) return J(200, { ok: false, reset: true, sid: st.sid });
    const ops = Array.isArray(obj.ops) ? obj.ops : [];
    const res = await hub.push({ dev: String(obj.dev || who.id), conn: obj.conn || null, name: String(obj.name || who.name || 'a device'), ops });
    // V3.927 — an offline notebook's tasks and papers reach RM as soon as they arrive (syncUp is throttled to UPSYNC_MS)
    if (res && res.ok) {
      const only = [];
      if (ops.some(o => o && ((o.store === 'blocks' && isObj(o.rec) && o.rec.kind === 'task') || o.store === 'library'))) only.push('up', 'tasks');
      if (ops.some(o => o && o.store === 'blocks' && isObj(o.rec) && Array.isArray(o.rec.myweek) && o.rec.myweek.some(e => isObj(e) && e.pending))) only.push('ticks');
      if (only.length) await mirrorQuietly(hub, who, only.includes('ticks'), only);   // a waiting ✓ goes at once; the rest is throttled
    }
    return J(200, res);
  }
  if (p === '/api/sync/conflicts') return J(200, await hub.conflicts());
  if (p === '/api/sync/resolve' && post) { const obj = parseBody(req) || {}; return J(200, await hub.resolve({ cid: obj.cid, pick: obj.pick, dev: String(obj.dev || who.id), name: String(obj.name || who.name || 'a device') })); }
  if (p === '/api/snapshot' && post) {
    const keep = g('keep', ''), raw = req.rawBody || Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
    const obj = parseBody(req);
    if (!obj || !isObj(obj) || !isObj(obj.stores)) return J(400, { ok: false, error: 'not a Scientia export' });
    if (keep) return J(200, await hub.keep(keep.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'kept', raw));
    return J(200, await hub.replace(obj));
  }
  if (p === '/api/ping') return J(200, { ok: true, images: 'images', data: false, notebook: 'cloud' });
  if (p === '/api/notebook' && !post) { const st = await hub.loadState(); return J(200, { ok: true, path: 'cloud', record: st.records || st.seq ? { savedAt: st.savedAt, records: st.records, syncSeq: st.seq, sid: st.sid } : null, config: null, recent: [] }); }
  if (p === '/api/media' && post) {
    const id = g('id', ''), ext = g('ext', '').toLowerCase();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !MEDIA_EXTS.has(ext)) return J(400, { ok: false, error: 'bad name' });
    const bytes = req.rawBody; if (!bytes || !bytes.length) return J(400, { ok: false, error: 'bad size' });
    if (bytes.length > MAX_MEDIA_BYTES) return J(413, { ok: false, error: 'over 30 MB — keep this file on your computer' });
    return J(200, await hub.mediaPut('images/' + id + '.' + ext, bytes, MEDIA_MIME[ext] || 'application/octet-stream'));
  }
  if (p === '/api/media/list') return J(200, await hub.mediaList());
  const recFileName = async ext => {   // a free name under recordings/ (the desktop's own rule: "name (2).webm")
    const base = g('name', '').replace(/[^A-Za-z0-9 _.()-]+/g, '').replace(/^[ .]+|[ .]+$/g, '').slice(0, 90) || isoLocal().replace(/[:T]/g, '-');
    const have = (await hub.mediaList()).files || {}; let name = base + '.' + ext, k = 2;
    while (have['recordings/' + name]) { name = base + ' (' + k + ').' + ext; k++; }
    return name;
  };
  if (p === '/api/rec' && post) {
    const ext = g('ext', '').toLowerCase(); if (!REC_EXTS.has(ext)) return J(400, { ok: false, error: 'not an audio file' });
    const bytes = req.rawBody; if (!bytes || !bytes.length) return J(400, { ok: false, error: 'empty recording' });
    if (bytes.length > MAX_MEDIA_BYTES) return J(413, { ok: false, error: 'over 30 MB — keep this recording on your computer' });
    const name = await recFileName(ext);
    const r = await hub.mediaPut('recordings/' + name, bytes, MEDIA_MIME[ext] || 'application/octet-stream');
    return J(200, { ok: true, file: name, path: 'recordings/' + name, bytes: bytes.length, job: {}, folder: 'cloud', url: r.url });
  }
  // V3.884 — the one recorder: a minute of audio at a time while it runs (a closed tab loses at most a minute), joined at Stop
  if (p === '/api/rec/part' && post) {
    if (typeof hub.recPart !== 'function') return J(200, { ok: false, error: 'no saved parts on this hub' });
    const rid = g('rid', ''), n = parseInt(g('n', ''), 10), ext = g('ext', '').toLowerCase();
    if (!REC_RID.test(rid) || !(n >= 0 && n < 10000) || !REC_EXTS.has(ext)) return J(400, { ok: false, error: 'bad part' });
    const bytes = req.rawBody; if (!bytes || !bytes.length) return J(400, { ok: false, error: 'empty part' });
    if (bytes.length > MAX_MEDIA_BYTES) return J(413, { ok: false, error: 'part over 30 MB' });
    return J(200, await hub.recPart(rid, n, ext, bytes));
  }
  if (p === '/api/rec/parts') {
    if (typeof hub.recPartsOf !== 'function') return J(200, { ok: true, parts: 0, bytes: 0 });
    const rid = g('rid', ''); if (!REC_RID.test(rid)) return J(400, { ok: false, error: 'bad id' });
    const parts = await hub.recPartsOf(rid); return J(200, { ok: true, parts: parts.length, bytes: parts.reduce((a, x) => a + (x.bytes || 0), 0) });
  }
  if (p === '/api/rec/compose' && post) {
    if (typeof hub.recCompose !== 'function') return J(200, { ok: false, error: 'no saved parts on this hub' });
    const rid = g('rid', ''), ext = g('ext', '').toLowerCase();
    if (!REC_RID.test(rid) || !REC_EXTS.has(ext)) return J(400, { ok: false, error: 'bad recording' });
    const name = await recFileName(ext), r = await hub.recCompose(rid, 'recordings/' + name, MEDIA_MIME[ext] || 'application/octet-stream');
    if (!r.ok) return J(200, r);
    return J(200, { ok: true, file: name, path: 'recordings/' + name, bytes: r.bytes, parts: r.parts, job: {}, folder: 'cloud', url: r.url });
  }
  // V3.884 — saved in the cloud; the answer is final, so the app stops asking (it asked every 3 s while 'queued'). Cloud speech-to-text is R3, on a button.
  if (p === '/api/rec/status') return J(200, { ok: true, state: 'saved', where: 'cloud' });
  if (p === '/api/rec/transcribe') return J(200, { ok: false, error: 'transcription runs on your computer (the desktop app transcribes recordings in its folder)' });
  // desktop sync keys — from the signed-in browser only (never from a key)
  if (p.startsWith('/api/cloud/')) {
    if (who.kind !== 'browser') return J(403, { ok: false, error: 'manage keys from the lab site' });
    if (p === '/api/cloud/keys') return J(200, await hub.keyList());
    if (p === '/api/cloud/key' && post) { const obj = parseBody(req) || {}; const r = await hub.keyMake(String(obj.name || 'My computer').slice(0, 40)); return J(200, { ok: true, id: r.id, name: r.name, key: 'sck_' + who.uid + '_' + r.secret }); }
    if (p === '/api/cloud/key/remove' && post) { const obj = parseBody(req) || {}; return J(200, await hub.keyRemove(String(obj.id || ''))); }
    if (p === '/api/cloud/pair/new' && post) return J(200, await (ctx.pairs || memPairs(hub)).make({ uid: who.uid, who }));   // V3.928
    return J(404, { ok: false });
  }
  // the desktop-only endpoints answer like a computer that has none of it
  if (p === '/api/net') return J(200, { ok: true, port: 0, lan: [], tailscale: { installed: false } });
  if (p === '/api/pair/pending') return J(200, { ok: true, pending: [] });
  if (p === '/api/devices') return J(200, { ok: true, devices: [] });
  if (p === '/api/pair/status') return J(200, { ok: true, state: 'unknown' });
  if (p === '/api/hw/status') return J(200, { ok: false, installed: false, state: 'none' });
  if (p === '/api/stt/status') return J(200, { ok: false, installed: false, state: 'none' });
  if (p === '/api/slides/status') return J(200, { ok: false, available: false });
  if (p === '/api/vault' && !post) return J(200, { ok: true, files: [] });
  if (p === '/api/vault' && post) return J(200, { ok: true, wrote: 0, removed: 0 });
  if (post && ['/api/pair/new', '/api/pair/claim', '/api/pair/decide', '/api/devices/remove', '/api/devices/rename', '/api/tailscale/serve', '/api/hw/install', '/api/stt/install',
    '/api/ink/read', '/api/ink/lang', '/api/hw/read', '/api/slides', '/api/notebook', '/api/notebook/browse'].includes(p)) return J(200, ONLY_LOCAL);
  return J(404, { ok: false, error: 'no such route' });
}

/* V3.963 — the in-memory hub's RM groups (hub.rmPaperGroups, hub.rmSharedGroups) and PDF up (from hub.media into hub.rmPdfs) */
MemoryHub.prototype.rmGroups = async function () {
  return Object.assign({ ok: true }, rmGroupsPlan({ mine: this.rmPaperGroups || [], lab: this.rmSharedGroups || [], items: this.rmItems || [] }));
};
MemoryHub.prototype.rmPdfUp = async function ({ id, path, by }) {
  const item = (this.rmItems || []).find(it => String(it.id) === String(id)) || null, first = pdfUpPlan({ item });
  if (!first.ok) return first;
  const f = this.media.get(path); if (!f) return { ok: false, error: 'the PDF has not reached the lab cloud yet — it goes with this notebook’s next sync; try again in a minute' };
  const plan = pdfUpPlan({ item, bytes: Buffer.from(f.bytes), by, now: Date.now() }); if (!plan.ok) return plan;
  if (!this.rmPdfs) this.rmPdfs = new Map(); this.rmPdfs.set(plan.dest, f.bytes);
  item.meta.library.pdf = plan.pdf; item.updated_at = isoAt(Date.now()).slice(0, 10);
  await this.mirrorLibrary({ force: true });
  return { ok: true, id: String(id), path: plan.dest, bytes: f.bytes.length };
};

/* the in-memory hub mirrors whatever `hub.rmItems` holds (tests, the dev hub) */
MemoryHub.prototype.mirrorLibrary = async function ({ force } = {}) {
  const now = Date.now();
  if (!force && this.mirrorAt && now - this.mirrorAt < MIRROR_MS) return { ok: true, skipped: true, total: this.mirrorN || 0 };
  const rows = new Map();
  for (const [key, row] of this.libraryRows()) rows.set(key, row);
  const plan = planMirror({ state: this.st, rows, items: this.rmItems || [] });
  if (plan.ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM library', ops: plan.ops });
  await this.mirrorEquations();   // V3.993
  this.mirrorAt = now; this.mirrorN = plan.total; this.mirrorRuns = (this.mirrorRuns || 0) + 1;
  return { ok: true, total: plan.total, written: plan.ops.length, changed: plan.changed, removed: plan.removed };
};
/* the in-memory hub keeps RM task docs in `rmTaskDocs` (Map id → doc) and the pairing in `rmTasks` (Map taskId → blockId) */
MemoryHub.prototype._taskStore = function () { if (!this.rmTaskDocs) this.rmTaskDocs = new Map(); if (!this.rmTasks) this.rmTasks = new Map(); };
MemoryHub.prototype.createTask = async function ({ who, b }) {
  this._taskStore();
  const existing = [...this.rmTasks].find(([, blockId]) => blockId === String(b.blockId));
  if (existing && this.rmTaskDocs.has(existing[0])) return { ok: true, id: existing[0], task: this.rmTaskDocs.get(existing[0]), existed: true };
  const task = rmTaskFromBlock({ uid: who.id, name: who.name, b, now: Date.now() });
  this.rmTaskDocs.set(task.id, task); this.rmTasks.set(task.id, String(b.blockId));
  return { ok: true, id: task.id, task };
};
MemoryHub.prototype.updateTask = async function ({ u }) {
  this._taskStore();
  const id = String(u.id || ''); if (!this.rmTasks.has(id)) return { ok: false, error: 'not a task the notebook made' };
  const cur = this.rmTaskDocs.get(id); if (!cur) return { ok: false, error: 'the task is gone from RM' };
  const next = Object.assign({}, cur, rmTaskPatch(u, Date.now())); this.rmTaskDocs.set(id, next);
  return { ok: true, id, task: next };
};
MemoryHub.prototype.getTasks = async function ({ ids } = {}) {
  this._taskStore();
  const pick = ids && ids.length ? ids : [...this.rmTasks.keys()];
  return { ok: true, tasks: pick.map(id => this.rmTaskDocs.get(id)).filter(Boolean).map(t => ({ id: t.id, text: t.text, done: !!t.done, done_at: t.done_at || null, due_date: t.due_date, priority: t.priority, planned_item_id: t.planned_item_id || null, dismissed_at: t.dismissed_at || null })) };
};
MemoryHub.prototype.syncTasks = async function ({ force } = {}) {
  this._taskStore();
  const now = Date.now();
  if (!force && this.taskSyncAt && now - this.taskSyncAt < TASKSYNC_MS) return { ok: true, skipped: true };
  const pairs = [...this.rmTasks].map(([taskId, blockId]) => ({ taskId, blockId, row: this.rows.get(keyOf('blocks', blockId)), task: this.rmTaskDocs.get(taskId) || null }));
  const plan = planTaskSync({ state: this.st, pairs, now });
  if (plan.ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM tasks', ops: plan.ops });
  for (const { id, patch } of plan.patches) if (this.rmTaskDocs.has(id)) this.rmTaskDocs.set(id, Object.assign({}, this.rmTaskDocs.get(id), patch));
  for (const id of plan.prune) this.rmTasks.delete(id);
  this.taskSyncAt = now; this.taskSyncRuns = (this.taskSyncRuns || 0) + 1;
  return { ok: true, paired: this.rmTasks.size, blocksUpdated: plan.ops.length, tasksUpdated: plan.patches.length, dropped: plan.prune.length };
};
/* V3.874 — reminders + chores → RM list (rmTaskDocs, tracked in rmWhen), sessions + edits → `tracker` (Map id → event) */
MemoryHub.prototype.storeRecs = function (store) { const out = []; for (const row of this.rows.values()) if (row && row.store === store && !row.deleted && row.rec) out.push(row.rec); return out; };
MemoryHub.prototype.syncWhen = async function ({ force, who, now } = {}) {
  this._taskStore(); if (!this.rmWhen) this.rmWhen = {};
  const t = now == null ? Date.now() : now;
  if (!force && this.whenSyncAt && t - this.whenSyncAt < WHEN_MS) return { ok: true, skipped: true };
  const chores = this.storeRecs('chores'), reminders = this.storeRecs('reminders'), today = this.today || todayIn(LAB_TZ, t);
  const ids = [...new Set(Object.keys(this.rmWhen).concat(whenCandidates({ chores, reminders, today }).map(c => c.taskId)))];
  const tasks = new Map(ids.map(id => [id, this.rmTaskDocs.get(id) || null]));
  const plan = planWhen({ state: this.st, chores, reminders, tracked: this.rmWhen, tasks, today, uid: (who && who.id) || 'u', name: (who && who.name) || '', now: t });
  if (plan.ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM My Week', ops: plan.ops });
  for (const doc of plan.creates) if (!this.rmTaskDocs.has(doc.id)) this.rmTaskDocs.set(doc.id, doc);
  for (const { id, patch } of plan.patches) if (this.rmTaskDocs.has(id)) this.rmTaskDocs.set(id, Object.assign({}, this.rmTaskDocs.get(id), patch));
  Object.assign(this.rmWhen, plan.track); for (const id of plan.untrack) delete this.rmWhen[id];
  this.whenSyncAt = t; this.whenRuns = (this.whenRuns || 0) + 1;
  return { ok: true, created: plan.creates.length, tasksUpdated: plan.patches.length, notebookUpdated: plan.ops.length, tracked: Object.keys(this.rmWhen).length };
};
MemoryHub.prototype.syncActivity = async function ({ force, now } = {}) {
  if (!this.tracker) this.tracker = new Map();
  const t = now == null ? Date.now() : now;
  if (!force && this.actSyncAt && t - this.actSyncAt < ACT_MS) return { ok: true, skipped: true };
  const today = this.today || todayIn(LAB_TZ, t), from = addDays_(today, -ACT_DAYS), cursor = this.actCursor || 0;
  const latest = new Map();
  if (cursor && cursor >= (this.st.minSeq || 0)) { for (const o of this.ops) if (o.seq > cursor && (o.store === 'sessions' || o.store === 'documents')) latest.set(o.store + '/' + o.id, { store: o.store, rec: o.del ? null : o.rec }); }
  else for (const store of ['sessions', 'documents']) for (const rec of this.storeRecs(store)) latest.set(store + '/' + rec.id, { store, rec });
  const groups = activityGroups({ changes: [...latest.values()], today, from });
  const docs = new Map(this.storeRecs('documents').map(d => [String(d.id), d]));
  const existing = new Map([...groups.keys()].map(id => [id, this.tracker.get(id) || null]));
  const writes = planActivity({ groups, docs, existing });
  for (const w of writes) this.tracker.set(w.id, Object.assign({}, this.tracker.get(w.id) || {}, w.data));
  this.actCursor = this.st.seq; this.actSyncAt = t; this.actRuns = (this.actRuns || 0) + 1;
  return { ok: true, events: writes.length };
};
/* V3.927 — syncUp: task components → RM tasks, desktop papers → the lab library (rmItems); runs before the task reconcile */
MemoryHub.prototype.syncUp = async function ({ force, who, now } = {}) {
  this._taskStore();
  const t = now == null ? Date.now() : now;
  if (!force && this.upSyncAt && t - this.upSyncAt < UPSYNC_MS) return { ok: true, skipped: true };
  this.upSyncAt = t;
  const st = this.st, ops = [], out = { ok: true, tasks: 0, papers: 0, matched: 0, errors: [] }, recs = store => new Map(this.storeRecs(store).map(r => [String(r.id), r]));
  const blocks = this.storeRecs('blocks'), want = planTaskPairing({ blocks, docs: recs('documents'), projects: recs('projects'), paired: new Set(this.rmTasks.values()) });
  for (const b of want) {
    const r = await this.createTask({ who, b }), rec = blocks.find(x => String(x.id) === b.blockId);
    if (r && r.ok && rec) { ops.push(patchOp({ state: st, store: 'blocks', rec, patch: { rmTaskId: r.id } })); out.tasks++; } else out.errors.push('task ' + b.blockId);
  }
  if (libraryUpCandidates(this.libraryRows()).length) {
    if (!this.rmItems) this.rmItems = [];
    const plan = planLibraryUp({ state: st, rows: this.libraryRows(), items: this.rmItems, today: todayIn(LAB_TZ, t), uid: who && who.id, now: t });
    for (const { rec, doc } of plan.create) { this.rmItems.push(doc); ops.push(patchOp({ state: st, store: 'library', rec, patch: { rmSync: { state: 'done', rmId: doc.id, at: isoAt(t) } } })); out.papers++; }
    ops.push(...plan.ops); out.matched = plan.ops.length;
  }
  if (ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM sync', ops });
  return out;
};
/* V3.927 — My Week: steps in `dayPlans` (Map id → step), the tracker in `tracker`, the steps' task copies in rmTaskDocs */
MemoryHub.prototype.syncWeekSteps = async function ({ force, now } = {}) {
  const t = now == null ? Date.now() : now;
  if (!force && this.weekAt && t - this.weekAt < MWSTEPS_MS) return { ok: true, skipped: true };
  this.weekAt = t;
  const { from, to } = weekWindow(this.today || todayIn(LAB_TZ, t)), steps = [...(this.dayPlans || new Map()).values()].filter(s => s.date >= from && s.date <= to);
  const rows = new Map(); for (const [k, r] of this.rows) if (r && r.store === 'mwsteps' && r.rec) rows.set(k, r);
  const ops = planWeekSteps({ state: this.st, rows, steps });
  if (ops.length) await this.push({ dev: 'rm', conn: null, name: 'My Week', ops });
  return { ok: true, steps: steps.length, written: ops.length };
};
MemoryHub.prototype.syncTicks = async function ({ force, who, now } = {}) {
  this._taskStore(); if (!this.dayPlans) this.dayPlans = new Map(); if (!this.tracker) this.tracker = new Map();
  const t = now == null ? Date.now() : now, nowIso = new Date(t).toISOString(), uid = (who && who.id) || 'u';
  const pend = pendingTicks(this.storeRecs('blocks')); if (!pend.length) return { ok: true, sent: 0 };
  const byBlock = new Map(), out = { ok: true, sent: 0, failed: 0 };
  for (const { rec, entry } of pend) {
    const step = this.dayPlans.get(String(entry.stepId)), res = byBlock.get(rec.id) || new Map(); byBlock.set(rec.id, res);
    if (!step || step.status === 'cancelled') { res.set(String(entry.stepId), { ok: false, final: true, error: 'That step is no longer in your My Week' }); out.failed++; continue; }
    const plan = planTickReport({ step, link: tickLink(rec), uid, nowIso });
    Object.assign(step, plan.patch);
    if (plan.becameDone) { const w = stepTrackerEntry({ step, uid, scheduled: false }); const ex = this.tracker.get(w.id); if (!ex || !ex.status || ex.status === 'pending') this.tracker.set(w.id, Object.assign({}, ex || {}, w.data)); }
    if (plan.becameDone || plan.becameSkipped) {
      const d = step.distributions || {};
      if (d.task && d.task.status === 'created' && this.rmTaskDocs.has(d.task.docId)) this.rmTaskDocs.set(d.task.docId, Object.assign({}, this.rmTaskDocs.get(d.task.docId), stepTaskCopyPatch(step, nowIso, plan.status === 'done')));
      if (d.tracker && d.tracker.status === 'created' && !(d.tracker.meta && d.tracker.meta.native)) { const sch = stepTrackerEntry({ step, uid, scheduled: true }); this.tracker.set(sch.id, Object.assign({}, this.tracker.get(sch.id) || {}, sch.data)); }
    }
    res.set(String(entry.stepId), { ok: true, at: nowIso, title: step.title, date: step.date }); out.sent++;
  }
  const ops = []; for (const [id, results] of byBlock) { const rec = this.rows.get(keyOf('blocks', id)).rec; ops.push(tickAnsweredOp({ state: this.st, rec, results })); }
  if (ops.length) await this.push({ dev: 'rm', conn: null, name: 'My Week', ops });
  return out;
};
MemoryHub.prototype.quietSyncs = async function (who, { force, only } = {}) {
  const out = {}, want = n => !only || only.includes(n);
  if (want('week') && typeof this.syncWeekSteps === 'function') out.week = await this.syncWeekSteps({ force });
  if (want('ticks') && typeof this.syncTicks === 'function') out.ticks = await this.syncTicks({ force, who });
  if (want('up') && typeof this.syncUp === 'function') out.up = await this.syncUp({ force, who });
  if (want('library') && typeof this.mirrorLibrary === 'function') out.library = await this.mirrorLibrary({ force });
  if (want('tasks') && typeof this.syncTasks === 'function') out.tasks = await this.syncTasks({ force });
  if (want('when') && typeof this.syncWhen === 'function') out.when = await this.syncWhen({ force, who });
  if (want('activity') && typeof this.syncActivity === 'function') out.activity = await this.syncActivity({ force });
  if (want('projects') && typeof this.syncProjects === 'function') out.projects = await this.syncProjects({ force });
  if (want('notes') && typeof this.syncNotes === 'function') out.notes = await this.syncNotes({ force });
  return out;
};
/* V3.880 — the notes index lives in `noteIndex` (Map indexId → doc); `ownerName` names the person */
MemoryHub.prototype.syncNotes = async function ({ force, now } = {}) {
  const t = now == null ? Date.now() : now, uid = this.uid || 'u1';
  if (!force && this.noteSyncAt && t - this.noteSyncAt < NOTES_MS) return { ok: true, skipped: true };
  if (!this.noteIndex) this.noteIndex = new Map();
  const recs = store => new Map(this.storeRecs(store).map(r => [String(r.id), r]));
  const projects = recs('projects'), themes = recs('themes'), blocks = recs('blocks'), docs = recs('documents');
  for (const x of this.noteIndex.values()) if (x.ownerUid === uid && !docs.has(x.docId)) docs.set(x.docId, null);
  const existing = new Map([...docs.keys()].map(id => [noteIndexId(uid, id), this.noteIndex.get(noteIndexId(uid, id)) || null]));
  const plan = planNoteLinks({ uid, ownerName: this.ownerName || '', docs, projects, themes, existing, blocksOf: d => (d.blockIds || []).map(id => blocks.get(String(id))).filter(Boolean) });
  for (const w of plan.sets) this.noteIndex.set(w.id, w.data);
  for (const id of plan.dels) this.noteIndex.delete(id);
  this.noteSyncAt = t; this.noteRuns = (this.noteRuns || 0) + 1;
  return { ok: true, linked: plan.linked, written: plan.sets.length, removed: plan.dels.length };
};
/* V3.880 — `rmFoci` / `rmProjects` (arrays of RM docs with id); `uid` is the person the hub belongs to */
MemoryHub.prototype.syncProjects = async function ({ force, now } = {}) {
  const t = now == null ? Date.now() : now;
  if (!force && this.projSyncAt && t - this.projSyncAt < PROJECTS_MS) return { ok: true, skipped: true };
  const rows = new Map();
  for (const [key, row] of this.rows) if (row && (row.store === 'projects' || row.store === 'themes') && !row.deleted && row.rec) rows.set(key, row);
  const plan = planAssigned({ state: this.st, rows, assigned: rmAssigned({ foci: this.rmFoci || [], projects: this.rmProjects || [], uid: this.uid || 'u1' }), now: t });
  if (plan.ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM projects', ops: plan.ops });
  this.projSyncAt = t; this.projRuns = (this.projRuns || 0) + 1;
  return { ok: true, projects: plan.projects, themes: plan.themes, written: plan.ops.length, removed: plan.removed };
};
/* V3.875 — `rmAnnotations`: Map paperId → raw annotation docs (with id); `uid` is the person the hub belongs to */
MemoryHub.prototype.annotations = async function ({ paperId }) {
  const raw = (this.rmAnnotations && this.rmAnnotations.get(String(paperId))) || [];
  const items = visibleAnnotations(raw, this.uid || 'u1');
  return { ok: true, paperId: String(paperId), total: items.length, items: items.slice(0, 300) };
};
/* V3.878 — `rmProtocols` (array of protocol docs with id), `rmCollections` (array of litReviews docs) */
MemoryHub.prototype.protocols = async function ({ q, id } = {}) {
  const all = this.rmProtocols || [];
  if (id) { const d = all.find(x => String(x.id) === String(id)); return d ? { ok: true, protocol: rmProtocolSteps(d) } : { ok: false, error: 'no such protocol' }; }
  const items = searchProtocols(all.map(rmProtocolRow), q); return { ok: true, total: items.length, items: items.slice(0, 100) };
};
MemoryHub.prototype.collections = async function ({ id } = {}) {
  const all = this.rmCollections || [];
  if (id) { const d = all.find(x => String(x.itemId || x.id) === String(id)); return d ? { ok: true, collection: rmCollectionFull(d) } : { ok: false, error: 'no such collection' }; }
  const items = all.map(rmCollectionRow).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '')); return { ok: true, total: items.length, items };
};
MemoryHub.prototype.inventory = async function ({ q, limit, ids } = {}) {
  let rows = (this.rmInventory || []).map(rmInventoryRow);
  if (ids && ids.length) rows = rows.filter(r => ids.includes(r.id));
  return searchInventory(rows, q, limit);
};
MemoryHub.prototype.mirrorEquations = async function () {   // V3.993
  const rows = new Map(); for (const [key, row] of this.rows) if (row && row.store === 'equations' && !row.deleted && row.rec) rows.set(key, row);
  const plan = planEquations({ state: this.st, rows, anns: this.rmAnnotations || [], uid: this.uid || 'u-me' });
  if (plan.ops.length) await this.push({ dev: 'rm', conn: null, name: 'RM equations', ops: plan.ops });
  return { ok: true, total: plan.total, written: plan.ops.length };
};
MemoryHub.prototype.libraryRows = function () {
  const out = new Map();
  for (const [key, row] of this.rows) if (row && row.store === 'library' && !row.deleted && row.rec) out.set(key, row);
  return out;
};

/* ───────── V4.154 — background syncs that run when there is something to do ─────────
   Every pull, hello and state ran each sync below once its interval had passed, so a tab left open (hidden, or with
   nobody at it) re-read whole notebooks around the clock: about 390,000 documents an hour for one notebook in December
   2026 (CodeLog/Architecture/FIREBASE_COST.md §12). Now a sync also needs a reason:
   • 'changed' — it works from the notebook, so it runs only when the hub's seq has moved since it last looked (its
     `seen` field). syncUp and syncTicks then read only what changed, from the ops log (FirestoreHub.changesSince).
   • 'active' — it brings what RM holds INTO the notebook, and RM sends no signal, so it runs on its interval while
     someone is at the notebook: a caller that is not quiet (Scientia's pull says active=0 when nobody has touched it
     for three minutes or the tab is hidden; QUIET in the app).
   • 'either' — both directions: on a change, or while someone is at it (and for `when`, once on a new day).
   • 'always' — the share safety pass, which checks each share for a change itself (scientia-share-core.js).
   A job with `retry` also runs once that time has come (syncUp looks at the whole notebook again after an error).
   force (a person's "sync now", a waiting ✓) runs what `only` names regardless. The hub stamps every job it starts in
   one write before the work, so a second call meanwhile does not start it again. */
const MIRROR_FULL_MS = 30 * 60 * 1000;   // the library mirror reads all of RM's library at most this often; between, a count (1 read) every MIRROR_MS
const TICKS_MS = 5 * 60 * 1000, SHARES_CHECK_MS = 10 * 60 * 1000;
const CHANGES_MAX = 2000;                 // ops read by one changesSince; more and the next run goes on from there
const UP_RETRY_MS = 60 * 60 * 1000;       // after a syncUp that met an error, the whole notebook is looked at again this much later
const SWITCH_MS = 5 * 60 * 1000;          // how long an instance trusts labConfig/scientiaHub.backgroundSyncs
const QUIET_JOBS = [
  { name: 'library', at: 'mirrorCheckAt', ms: MIRROR_MS, when: 'active' },
  { name: 'up', at: 'upSyncAt', ms: UPSYNC_MS, when: 'changed', seen: 'upSeq', retry: 'upFullAfter' },
  { name: 'week', at: 'weekAt', ms: MWSTEPS_MS, when: 'active' },
  { name: 'ticks', at: 'tickAt', ms: TICKS_MS, when: 'changed', seen: 'tickSeq' },
  { name: 'tasks', at: 'taskSyncAt', ms: TASKSYNC_MS, when: 'either', seen: 'taskSeq' },
  { name: 'when', at: 'whenSyncAt', ms: WHEN_MS, when: 'either', seen: 'whenSeq', day: 'whenDay' },
  { name: 'activity', at: 'actSyncAt', ms: ACT_MS, when: 'changed', seen: 'actCursor' },
  { name: 'projects', at: 'projSyncAt', ms: PROJECTS_MS, when: 'active' },
  { name: 'notes', at: 'noteSyncAt', ms: NOTES_MS, when: 'changed', seen: 'noteCursor' },
  { name: 'shares', at: 'shareSyncAt', ms: SHARES_CHECK_MS, when: 'always' },
];
/** The jobs one call starts, in order. hub = the hub doc's fields; msOf(field) = a stamp as epoch ms (0 when absent). */
function quietPlan({ hub, msOf, now, quiet, force, only, today }) {
  const d = hub || {}, seq = Number(d.seq) || 0, out = [];
  for (const j of QUIET_JOBS) {
    if (only && !only.includes(j.name)) continue;
    if (force) { out.push(j.name); continue; }
    const at = msOf(j.at);
    if (at && now - at < j.ms) continue;
    const changed = (j.seen ? (d[j.seen] == null || Number(d[j.seen]) !== seq) : false) || (!!j.retry && d[j.retry] != null && now >= Number(d[j.retry]));
    const go = j.when === 'always' || (j.when === 'changed' && changed) || (j.when === 'active' && !quiet) ||
      (j.when === 'either' && (changed || !quiet || (j.day && d[j.day] !== today)));
    if (go) out.push(j.name);
  }
  return out;
}
/** The last op of each record among `ops` (oldest first), as { store, id, rec } (rec null when it was deleted), keyed
 *  by keyOf; only the stores named, when any are. */
function latestOps(ops, stores) {
  const out = new Map();
  for (const o of ops || []) {
    if (!o || !o.store || o.id == null || (stores && !stores.includes(o.store))) continue;
    const k = keyOf(o.store, o.id); out.delete(k);
    out.set(k, { store: o.store, id: String(o.id), rec: o.del || !isObj(o.rec) ? null : o.rec });
  }
  return out;
}

module.exports = { personOf, route, parseBody, MEDIA_MIME, MEDIA_EXTS, REC_EXTS, MAX_MEDIA_BYTES, NOSYNC, KEYS, AUTO_MAX, COUNT_SKIP, MAX_OPS, PULL_MAX, PULL_BYTES, PULL_PAGE, opBytes, MISSING, isoLocal, eq, merge3, emptyState, planPush, pullResult, planResolve, planReplace, exportState, helloResult, keyOf, rowKey, MemoryHub, sha, token,
  MIRROR_MS, MIRROR_FIELDS, rmItemToLibraryRow, planMirror, EQ_FIELDS, rmEquationRow, visibleEquations, planEquations, INVENTORY_MS, INVENTORY_LIMIT, rmInventoryRow, searchInventory,
  TASKSYNC_MS, PRIO_IMPORTANCE, dueDateOf, taskIdNew, rmTaskFromBlock, rmTaskPatch, planTaskSync,
  UPSYNC_MS, UPSYNC_MAX, normTitle, taskPayload, planTaskPairing, patchOp, libAuthors, paperItemFromRow, libraryUpCandidates, planLibraryUp,
  PAIR_MS, pairCode, normPairCode, pairRefusal, memPairs,
  MWSTEPS_MS, mondayOf, weekWindow, mwStepRow, planWeekSteps, closedStatusFor, cleanLink, tickLink, planTickReport, stepTrackerEntry, stepTaskCopyPatch, pendingTicks, tickAnsweredOp,
  LAB_TZ, WHEN_MS, ACT_MS, WHEN_AHEAD, WHEN_BEHIND, ACT_DAYS, todayIn, nowIn, localDayOf, addDays_, wdayOf, safeIdPart, choreNext, remOccursOn, whenOcc,
  whenTaskId, whenText, whenCandidates, rmWhenTask, planWhen, sessionDaySeconds, actEventId, activityGroups, planActivity, fmtMinutes,
  rmGroupsPlan, PDF_UP_PATH, pdfUpPlan, rmAnnotationRow, visibleAnnotations, stripTags, varsToText, rmProtocolRow, rmProtocolSteps, searchProtocols, rmCollectionRow, rmCollectionFull,
  recPartPath, REC_RID,
  PROJECTS_MS, PROJECT_FIELDS, THEME_FIELDS, UNASSIGNED_WHY, rmAssigned, planAssigned, NOTES_MS, PREVIEW_BLOCKS, PREVIEW_CHARS, noteIndexId, notePreview, noteLink, planNoteLinks, isReviewDoc, noteProjects,
  MIRROR_FULL_MS, TICKS_MS, SHARES_CHECK_MS, CHANGES_MAX, UP_RETRY_MS, SWITCH_MS, QUIET_JOBS, quietPlan, latestOps };
