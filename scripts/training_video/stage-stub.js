/* stage-stub.js — the lab site's sign-in and database, answered in the page (scripts/training_video/stage.mjs).
 *
 * The stage serves the real RM pages with this file in place of the Firebase SDK and firebase-bridge.js, so a page
 * runs as a made-up lab member ("Sam Rivera") on an empty, in-memory database. Nothing is read from or written to
 * the lab's project, and no real account is involved: it is for recording training videos and for trying a page
 * by hand. Calls to the lab's Cloud Functions are answered here with { ok: true }.
 *
 * Same shape as the stub in scripts/tests/v3864-notebook-scientia-harness.html, plus what nav.js asks firebridge.
 */
(function () {
  'use strict';
  var store = new Map(), listeners = [];
  function copy(v) { return JSON.parse(JSON.stringify(v)); }
  function parentOf(path) { return path.slice(0, path.lastIndexOf('/')); }
  function snapOf(path) { return { id: path.split('/').pop(), exists: store.has(path), data: function () { return store.has(path) ? copy(store.get(path)) : undefined; }, ref: docRef(path), metadata: { fromCache: false } }; }
  function docsIn(path) { var out = []; store.forEach(function (v, k) { if (parentOf(k) === path) out.push(snapOf(k)); }); return out; }
  function querySnap(docs, changes) { return { docs: docs, size: docs.length, empty: !docs.length, forEach: function (f) { docs.forEach(f); }, docChanges: function () { return changes; } }; }
  function fire(path, type) {
    var parent = parentOf(path);
    listeners.slice().forEach(function (l) {
      if (l.kind === 'doc' && l.path === path) l.cb(snapOf(path));
      if (l.kind === 'col' && l.path === parent) l.cb(querySnap(docsIn(parent), [{ type: type, doc: snapOf(path) }]));
    });
  }
  function listen(l) { listeners.push(l); return function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; }
  function docRef(path) {
    return {
      path: path, id: path.split('/').pop(),
      collection: function (n) { return colRef(path + '/' + n); },
      get: function () { return Promise.resolve(snapOf(path)); },
      set: function (d, o) { var had = store.has(path); store.set(path, o && o.merge ? Object.assign({}, store.get(path) || {}, copy(d)) : copy(d)); fire(path, had ? 'modified' : 'added'); return Promise.resolve(); },
      update: function (d) { store.set(path, Object.assign({}, store.get(path) || {}, copy(d))); fire(path, 'modified'); return Promise.resolve(); },
      delete: function () { store.delete(path); fire(path, 'removed'); return Promise.resolve(); },
      onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b; setTimeout(function () { cb(snapOf(path)); }, 0); return listen({ path: path, kind: 'doc', cb: cb }); }
    };
  }
  function colRef(path) {
    var q = {
      path: path,
      doc: function (id) { return docRef(path + '/' + (id || 'auto' + Math.random().toString(36).slice(2, 10))); },
      where: function () { return q; }, orderBy: function () { return q; }, limit: function () { return q; }, startAfter: function () { return q; },
      get: function () { return Promise.resolve(querySnap(docsIn(path), [])); },
      add: function (d) { var r = q.doc(); return r.set(d).then(function () { return r; }); },
      onSnapshot: function (a, b) { var cb = typeof a === 'function' ? a : b, d = docsIn(path); setTimeout(function () { cb(querySnap(d, d.map(function (s) { return { type: 'added', doc: s }; }))); }, 0); return listen({ path: path, kind: 'col', cb: cb }); }
    };
    return q;
  }
  var db = {
    collection: function (n) { return colRef(n); }, doc: function (p) { return docRef(p); },
    batch: function () { var ops = []; return { set: function (r, d, o) { ops.push(function () { return r.set(d, o); }); }, update: function (r, d) { ops.push(function () { return r.update(d); }); }, delete: function (r) { ops.push(function () { return r.delete(); }); }, commit: function () { return ops.reduce(function (p, f) { return p.then(f); }, Promise.resolve()); } }; },
    runTransaction: function (fn) { return Promise.resolve(fn({ get: function (r) { return r.get(); }, set: function (r, d, o) { r.set(d, o); }, update: function (r, d) { r.update(d); }, delete: function (r) { r.delete(); } })); }
  };
  var USER = { uid: 'stage-student', email: 'sam.rivera@example.edu', displayName: 'Sam Rivera' };
  var auth = { currentUser: Object.assign({ getIdToken: function () { return Promise.resolve('stage'); } }, USER), onAuthStateChanged: function (cb) { setTimeout(function () { cb(auth.currentUser); }, 0); return function () {}; } };
  window.firebase = {
    apps: [{}], initializeApp: function () {},
    firestore: Object.assign(function () { return db; }, { FieldValue: { serverTimestamp: function () { return new Date().toISOString(); }, delete: function () { return null; }, arrayUnion: function (x) { return [x]; }, arrayRemove: function () { return []; }, increment: function (n) { return n; } } }),
    storage: function () { return { ref: function () { return { child: function () { return { put: function () { return Promise.resolve(); }, getDownloadURL: function () { return Promise.resolve(''); }, delete: function () { return Promise.resolve(); } }; } }; } }; },
    auth: function () { return auth; }
  };
  window.__stageBridge = {
    requireSignIn: function () { return Promise.resolve({ allowed: true }); },
    isLabMember: function () { return true; }, isAdmin: function () { return false; },
    getUser: function () { return USER; }, getProfile: function () { return { role: 'member', name: USER.displayName }; }, db: function () { return db; },
    onAuth: function (cb) { setTimeout(function () { cb(USER, { role: 'member' }); }, 0); return function () {}; },
    whenAuthResolved: function () { return Promise.resolve(USER); },
    canAccessPage: function () { return true; }, canonicalPageId: function (id) { return id; }, hasAnyCapabilityFor: function () { return true; },
    hasExplicitPageGrant: function () { return false; }, loadAccessGrant: function () { return Promise.resolve(null); }
  };
  window.api = { load: function () { return Promise.resolve(null); }, save: function () { return Promise.resolve(); }, subscribe: function () { return function () {}; }, getRoute: function () { return null; }, registerRoute: function () {} };
  window.NOTEBOOK_FIGURES = { uploadImage: function () { return Promise.resolve({ download_url: '', storage_path: '', hash: '', mime: 'image/webp', size_bytes: 0, uploaded_at: '', uploaded_by: USER.uid }); } };
  /* the lab's Cloud Functions are never called from the stage */
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var u = typeof input === 'string' ? input : (input && input.url) || '';
    if (u.indexOf('cloudfunctions.net/') < 0) return realFetch(input, init);
    return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };
  window.__stage = { store: store, db: db, user: USER };
})();
