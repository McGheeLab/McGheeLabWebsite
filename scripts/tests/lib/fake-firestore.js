/* fake-firestore.js — V4.124: a stand-in for the Firestore compat API in tests, counting what the real one bills.
 *
 * Plan: CodeLog/ClaudesPlan/V4.124_paper_core_gate.md (phase 5 of the paper program, slice 1).
 *
 * The paper core's tests mount sections, paragraphs and panels many times over and must show that nothing is left
 * listening and that a mount costs what the plan says. The emulator answers "is this allowed"; this answers "how
 * much did that cost, and is anything still open" in a millisecond, in Node or in a test page.
 *
 *   const F = FakeFirestore.create();
 *   const db = F.db;                       // collection, doc, batch, runTransaction
 *   db.collection('papers').doc('p1').collection('comments').where('resolved', '==', false).limit(300).onSnapshot(fn)
 *   F.counts        → { reads, writes, deletes, listeners (open now), opened, closed }
 *   F.seed(path, data), F.read(path), F.paths(prefix), F.reset()
 *   F.deny(fn)      → fn(op, path, data) returning an error code ('permission-denied') refuses that write or read
 *   F.FieldValue (serverTimestamp, delete, increment, arrayUnion, arrayRemove), F.Timestamp, F.FieldPath
 *
 * Billing, as Firestore counts it: reading a document is 1 read; a query is 1 read per document returned, at least
 * 1; a listener reads its result once, then 1 per document added or changed in it (a document leaving the result
 * is free); each set, update or add is 1 write; each delete is 1 delete. Listener callbacks are asynchronous, as
 * the real ones are.
 *
 * Supported: where with == != < <= > >= in not-in array-contains array-contains-any; orderBy (several, asc/desc);
 * limit; limitToLast; startAfter / startAt / endBefore with values or a snapshot; FieldPath.documentId() in where
 * and orderBy; set with { merge }; nested field paths ('a.b') in update. Not supported: collectionGroup,
 * offline persistence, metadata.
 */
(function (root) {
  'use strict';

  function Timestamp(ms) { this._ms = ms; }
  Timestamp.prototype.toMillis = function () { return this._ms; };
  Timestamp.prototype.toDate = function () { return new Date(this._ms); };
  Timestamp.prototype.isEqual = function (o) { return o instanceof Timestamp && o._ms === this._ms; };
  Timestamp.prototype.valueOf = function () { return this._ms; };
  Timestamp.fromMillis = function (ms) { return new Timestamp(ms); };
  Timestamp.fromDate = function (d) { return new Timestamp(d.getTime()); };
  Timestamp.now = function () { return new Timestamp(Date.now()); };

  var SENT = { server: { _fv: 'serverTimestamp' }, del: { _fv: 'delete' } };
  var FieldValue = {
    serverTimestamp: function () { return SENT.server; },
    delete: function () { return SENT.del; },
    increment: function (n) { return { _fv: 'increment', n: n }; },
    arrayUnion: function () { return { _fv: 'arrayUnion', v: Array.prototype.slice.call(arguments) }; },
    arrayRemove: function () { return { _fv: 'arrayRemove', v: Array.prototype.slice.call(arguments) }; },
  };
  var DOC_ID = { _fp: '__name__' };
  var FieldPath = { documentId: function () { return DOC_ID; } };

  function clone(v) {
    if (v === null || typeof v !== 'object') return v;
    if (v instanceof Timestamp) return v;
    if (Array.isArray(v)) return v.map(clone);
    if (v instanceof Uint8Array) return v.slice();
    var o = {};
    Object.keys(v).forEach(function (k) { o[k] = clone(v[k]); });
    return o;
  }
  function same(a, b) {
    if (a instanceof Timestamp || b instanceof Timestamp) return a instanceof Timestamp && b instanceof Timestamp && a._ms === b._ms;
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function cmp(a, b) {
    var ka = typeof a === 'object' && a instanceof Timestamp ? a._ms : a;
    var kb = typeof b === 'object' && b instanceof Timestamp ? b._ms : b;
    if (ka === kb) return 0;
    if (ka == null) return -1;
    if (kb == null) return 1;
    return ka < kb ? -1 : 1;
  }
  function getPath(obj, field) {
    var parts = field.split('.'), v = obj;
    for (var i = 0; i < parts.length; i++) { if (v == null || typeof v !== 'object') return undefined; v = v[parts[i]]; }
    return v;
  }

  function create(opts) {
    opts = opts || {};
    var store = new Map();              // full path → data
    var listeners = new Set();
    var clock = opts.now || function () { return Date.now(); };
    var denyFn = null;
    var autoId = 0;
    var F = {
      counts: { reads: 0, writes: 0, deletes: 0, listeners: 0, opened: 0, closed: 0 },
      FieldValue: FieldValue, Timestamp: Timestamp, FieldPath: FieldPath,
    };

    function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }
    function check(op, path, data) {
      if (!denyFn) return null;
      var code = denyFn(op, path, data);
      return code ? err(code, code + ': ' + op + ' ' + path) : null;
    }
    function resolveValue(old, v) {
      if (v === SENT.server) return new Timestamp(clock());
      if (v && v._fv === 'increment') return (typeof old === 'number' ? old : 0) + v.n;
      if (v && v._fv === 'arrayUnion') { var a = Array.isArray(old) ? old.slice() : []; v.v.forEach(function (x) { if (!a.some(function (y) { return same(x, y); })) a.push(clone(x)); }); return a; }
      if (v && v._fv === 'arrayRemove') { return (Array.isArray(old) ? old : []).filter(function (y) { return !v.v.some(function (x) { return same(x, y); }); }); }
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !(v instanceof Uint8Array) && !v._fv) {
        var o = {};
        Object.keys(v).forEach(function (k) { var r = resolveValue(undefined, v[k]); if (r !== SENT.del) o[k] = r; });
        return o;
      }
      return clone(v);
    }
    function applySet(path, data, merge) {
      var base = merge && store.has(path) ? clone(store.get(path)) : {};
      Object.keys(data).forEach(function (k) {
        var v = data[k];
        if (v === SENT.del) { delete base[k]; return; }
        if (merge && v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !v._fv && base[k] && typeof base[k] === 'object') {
          var inner = {}; inner[k] = v;
          var nested = clone(base[k]);
          Object.keys(v).forEach(function (kk) { var r = resolveValue(nested[kk], v[kk]); if (v[kk] === SENT.del) delete nested[kk]; else nested[kk] = r; });
          base[k] = nested;
          return;
        }
        base[k] = resolveValue(base[k], v);
      });
      store.set(path, base);
    }
    function applyUpdate(path, data) {
      var base = clone(store.get(path));
      Object.keys(data).forEach(function (field) {
        var parts = field.split('.'), o = base;
        for (var i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
        var last = parts[parts.length - 1];
        if (data[field] === SENT.del) delete o[last]; else o[last] = resolveValue(o[last], data[field]);
      });
      store.set(path, base);
    }

    /* ── writes, each followed by the listeners ── */
    function write(op, path, data, merge) {
      var e = check(op, path, data);
      if (e) return Promise.reject(e);
      if (op === 'update' && !store.has(path)) return Promise.reject(err('not-found', 'No document to update: ' + path));
      if (op === 'delete') { if (store.has(path)) store.delete(path); F.counts.deletes++; }
      else { if (op === 'update') applyUpdate(path, data); else applySet(path, data, merge); F.counts.writes++; }
      notify();
      return Promise.resolve();
    }

    /* ── snapshots ── */
    function DocSnap(path, data) {
      this.ref = docRef(path); this.id = this.ref.id; this.exists = data !== undefined; this._d = data;
    }
    DocSnap.prototype.data = function () { return this._d === undefined ? undefined : clone(this._d); };
    DocSnap.prototype.get = function (f) { return this._d === undefined ? undefined : clone(getPath(this._d, f)); };
    function QuerySnap(docs, changes) {
      this.docs = docs; this.size = docs.length; this.empty = !docs.length; this._changes = changes || [];
    }
    QuerySnap.prototype.forEach = function (fn) { this.docs.forEach(fn); };
    QuerySnap.prototype.docChanges = function () { return this._changes; };

    /* ── references ── */
    function docRef(path) {
      var segs = path.split('/');
      return {
        id: segs[segs.length - 1], path: path, _fake: true,
        parent: collRef(segs.slice(0, -1).join('/')),
        collection: function (name) { return collRef(path + '/' + name); },
        get: function () {
          var e = check('get', path); if (e) return Promise.reject(e);
          F.counts.reads++;
          return Promise.resolve(new DocSnap(path, store.has(path) ? clone(store.get(path)) : undefined));
        },
        set: function (data, o) { return write('set', path, data, !!(o && o.merge)); },
        update: function (data) { return write('update', path, data); },
        delete: function () { return write('delete', path); },
        onSnapshot: function (next, error) { return listen({ doc: path }, next, error); },
        isEqual: function (o) { return o && o.path === path; },
      };
    }
    function collRef(path) { return query(path, [], [], null, null, []); }
    function query(path, wheres, orders, lim, limLast, cursors) {
      var q = {
        id: path.split('/').pop(), path: path, _fake: true,
        doc: function (id) { return docRef(path + '/' + (id || newId())); },
        add: function (data) { var ref = docRef(path + '/' + newId()); return write('set', ref.path, data, false).then(function () { return ref; }); },
        where: function (f, op, v) { return query(path, wheres.concat([[f, op, v]]), orders, lim, limLast, cursors); },
        orderBy: function (f, dir) { return query(path, wheres, orders.concat([[f, dir === 'desc' ? -1 : 1]]), lim, limLast, cursors); },
        limit: function (n) { return query(path, wheres, orders, n, null, cursors); },
        limitToLast: function (n) { return query(path, wheres, orders, null, n, cursors); },
        startAfter: function () { return query(path, wheres, orders, lim, limLast, cursors.concat([['startAfter', Array.prototype.slice.call(arguments)]])); },
        startAt: function () { return query(path, wheres, orders, lim, limLast, cursors.concat([['startAt', Array.prototype.slice.call(arguments)]])); },
        endBefore: function () { return query(path, wheres, orders, lim, limLast, cursors.concat([['endBefore', Array.prototype.slice.call(arguments)]])); },
        get: function () {
          var e = check('query', path); if (e) return Promise.reject(e);
          var docs = run(q);
          F.counts.reads += Math.max(1, docs.length);
          return Promise.resolve(new QuerySnap(docs.map(function (p) { return new DocSnap(p, clone(store.get(p))); })));
        },
        onSnapshot: function (next, error) { return listen({ query: q }, next, error); },
        _spec: { wheres: wheres, orders: orders, lim: lim, limLast: limLast, cursors: cursors },
      };
      return q;
    }
    function newId() { autoId++; return 'fake' + String(autoId).padStart(6, '0') + Math.random().toString(36).slice(2, 8); }

    function fieldOf(p, f) {
      if (f === DOC_ID || f === '__name__') return p.split('/').pop();
      return getPath(store.get(p), f);
    }
    function matches(p, w) {
      var v = fieldOf(p, w[0]), op = w[1], x = w[2];
      if (x instanceof Timestamp) x = x;
      switch (op) {
        case '==': return v !== undefined && same(v, x);
        case '!=': return v !== undefined && !same(v, x);
        case '<': return v !== undefined && cmp(v, x) < 0;
        case '<=': return v !== undefined && cmp(v, x) <= 0;
        case '>': return v !== undefined && cmp(v, x) > 0;
        case '>=': return v !== undefined && cmp(v, x) >= 0;
        case 'in': return x.some(function (y) { return same(v, y); });
        case 'not-in': return v !== undefined && !x.some(function (y) { return same(v, y); });
        case 'array-contains': return Array.isArray(v) && v.some(function (y) { return same(y, x); });
        case 'array-contains-any': return Array.isArray(v) && v.some(function (y) { return x.some(function (z) { return same(y, z); }); });
      }
      throw new Error('fake-firestore: unsupported operator ' + op);
    }
    function run(q) {
      var spec = q._spec, prefix = q.path + '/';
      var docs = [];
      store.forEach(function (_, p) {
        if (p.indexOf(prefix) !== 0 || p.slice(prefix.length).indexOf('/') >= 0) return;
        if (spec.wheres.every(function (w) { return matches(p, w); })) docs.push(p);
      });
      var orders = spec.orders.slice();
      /* an inequality orders by its field first, before any order asked for, as Firestore does */
      spec.wheres.forEach(function (w) {
        if (['<', '<=', '>', '>=', '!=', 'not-in'].indexOf(w[1]) >= 0 && !orders.some(function (o) { return o[0] === w[0]; })) orders.unshift([w[0], 1]);
      });
      /* an inequality or an order on a field leaves out documents without it, as Firestore does */
      orders.forEach(function (o) { docs = docs.filter(function (p) { return fieldOf(p, o[0]) !== undefined; }); });
      if (!orders.some(function (o) { return o[0] === DOC_ID || o[0] === '__name__'; })) orders.push([DOC_ID, orders.length ? orders[orders.length - 1][1] : 1]);
      docs.sort(function (a, b) {
        for (var i = 0; i < orders.length; i++) { var c = cmp(fieldOf(a, orders[i][0]), fieldOf(b, orders[i][0])) * orders[i][1]; if (c) return c; }
        return 0;
      });
      spec.cursors.forEach(function (c) {
        var vals = c[1].length === 1 && c[1][0] && c[1][0].ref ? orders.map(function (o) { return o[0] === DOC_ID ? c[1][0].id : c[1][0].get(o[0]); }) : c[1];
        docs = docs.filter(function (p) {
          var r = 0;
          for (var i = 0; i < vals.length && i < orders.length; i++) { r = cmp(fieldOf(p, orders[i][0]), vals[i]) * orders[i][1]; if (r) break; }
          if (c[0] === 'startAfter') return r > 0;
          if (c[0] === 'startAt') return r >= 0;
          return r < 0;                     // endBefore
        });
      });
      if (spec.lim != null) docs = docs.slice(0, spec.lim);
      if (spec.limLast != null) docs = docs.slice(Math.max(0, docs.length - spec.limLast));
      return docs;
    }

    /* ── listeners ── */
    function listen(target, next, error) {
      if (typeof next === 'object' && next) { error = next.error; next = next.next; }
      var L = { target: target, next: next, error: error, seen: null, open: true };
      var e = check(target.doc ? 'get' : 'query', target.doc || target.query.path);
      F.counts.opened++;
      if (e) {
        F.counts.closed++;
        setTimeout(function () { if (error) error(e); }, 0);
        return function () {};
      }
      listeners.add(L); F.counts.listeners++;
      setTimeout(function () { if (L.open) deliver(L, true); }, 0);
      return function () {
        if (!L.open) return;
        L.open = false; listeners.delete(L); F.counts.listeners--; F.counts.closed++;
      };
    }
    function stateOf(L) {
      if (L.target.doc) { var p = L.target.doc; return [[p, store.has(p) ? JSON.stringify(store.get(p)) : null]]; }
      return run(L.target.query).map(function (p) { return [p, JSON.stringify(store.get(p))]; });
    }
    function deliver(L, first) {
      if (!first && L.seen === null) return;          // its first answer is still to come, and will carry this
      var now = stateOf(L), before = new Map(L.seen || []), changes = [], billed = 0;
      now.forEach(function (pair, i) {
        var was = before.get(pair[0]);
        if (was === undefined) { changes.push({ type: 'added', p: pair[0], newIndex: i }); billed++; }
        else if (was !== pair[1]) { changes.push({ type: 'modified', p: pair[0], newIndex: i }); billed++; }
        before.delete(pair[0]);
      });
      before.forEach(function (_, p) { changes.push({ type: 'removed', p: p, newIndex: -1 }); });
      if (!first && !changes.length) return;
      L.seen = now;
      if (L.target.doc) {
        F.counts.reads += 1;
        var p0 = L.target.doc;
        L.next(new DocSnap(p0, store.has(p0) ? clone(store.get(p0)) : undefined));
        return;
      }
      F.counts.reads += first ? Math.max(1, now.length) : billed;
      var docs = now.map(function (pair) { return new DocSnap(pair[0], clone(store.get(pair[0]))); });
      var ch = changes.map(function (c) {
        return { type: c.type, newIndex: c.newIndex, doc: new DocSnap(c.p, store.has(c.p) ? clone(store.get(c.p)) : undefined) };
      });
      L.next(new QuerySnap(docs, ch));
    }
    var pending = false;
    function notify() {
      if (pending) return;
      pending = true;
      setTimeout(function () {
        pending = false;
        listeners.forEach(function (L) { if (L.open) deliver(L, false); });
      }, 0);
    }

    /* ── batches and transactions ── */
    function batch() {
      var ops = [];
      return {
        set: function (ref, data, o) { ops.push(['set', ref.path, data, !!(o && o.merge)]); return this; },
        update: function (ref, data) { ops.push(['update', ref.path, data]); return this; },
        delete: function (ref) { ops.push(['delete', ref.path]); return this; },
        commit: function () {
          for (var i = 0; i < ops.length; i++) { var e = check(ops[i][0], ops[i][1], ops[i][2]); if (e) return Promise.reject(e); }
          /* an update needs its document to exist by then: before the batch, or made earlier in it */
          var exists = Object.create(null);
          for (var j = 0; j < ops.length; j++) {
            var o = ops[j], has = o[1] in exists ? exists[o[1]] : store.has(o[1]);
            if (o[0] === 'update' && !has) return Promise.reject(err('not-found', 'No document to update: ' + o[1]));
            exists[o[1]] = o[0] !== 'delete';
          }
          ops.forEach(function (o) {
            if (o[0] === 'delete') { store.delete(o[1]); F.counts.deletes++; }
            else { if (o[0] === 'update') applyUpdate(o[1], o[2]); else applySet(o[1], o[2], o[3]); F.counts.writes++; }
          });
          notify();
          return Promise.resolve();
        },
      };
    }
    function runTransaction(fn) {
      var b = batch();
      var tx = {
        get: function (ref) { return ref.get(); },
        set: function (ref, d, o) { b.set(ref, d, o); return tx; },
        update: function (ref, d) { b.update(ref, d); return tx; },
        delete: function (ref) { b.delete(ref); return tx; },
      };
      return Promise.resolve().then(function () { return fn(tx); }).then(function (v) { return b.commit().then(function () { return v; }); });
    }

    F.db = {
      collection: function (p) { return collRef(p); },
      doc: function (p) { return docRef(p); },
      batch: batch, runTransaction: runTransaction,
    };
    F.seed = function (path, data) { store.set(path, resolveValue(undefined, data)); notify(); return F; };
    F.read = function (path) { return store.has(path) ? clone(store.get(path)) : undefined; };
    F.paths = function (prefix) { var out = []; store.forEach(function (_, p) { if (!prefix || p.indexOf(prefix) === 0) out.push(p); }); return out.sort(); };
    F.deny = function (fn) { denyFn = fn || null; return F; };
    F.resetCounts = function () { F.counts.reads = 0; F.counts.writes = 0; F.counts.deletes = 0; F.counts.opened = 0; F.counts.closed = 0; return F; };
    F.reset = function () { store.clear(); F.resetCounts(); return F; };
    /* every listener callback that is due has run (they are timers, as the real ones are) */
    F.settle = function () { return new Promise(function (r) { setTimeout(function () { setTimeout(r, 0); }, 0); }); };
    /* the firebase.firestore stand-in a page reads FieldValue and Timestamp from */
    F.firestoreNamespace = function () {
      var ns = function () { return F.db; };
      ns.FieldValue = FieldValue; ns.Timestamp = Timestamp; ns.FieldPath = FieldPath;
      return ns;
    };
    return F;
  }

  var api = { create: create, Timestamp: Timestamp, FieldValue: FieldValue, FieldPath: FieldPath };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FakeFirestore = api;
})(typeof window !== 'undefined' ? window : globalThis);
