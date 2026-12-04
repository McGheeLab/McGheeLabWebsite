/* paper-yjs.js — Yjs CRDT provider for the paper builder.
 *
 * Persistence model in Firestore:
 *   papers/{paperId}/yjs_snapshot/state          — { stateBase64, seq, savedAt, savedBy }
 *   papers/{paperId}/yjs_updates/{seq}           — { bytes (b64), seq, originId, authorUid, ts }
 *   papers/{paperId}/yjs_control/seed            — { by, at, kind, done }   (V4.119)
 *   papers/{paperId}/yjs_control/restore         — { by, name, at, what }   (V4.122; written by paper-restore.js)
 *   papers/{paperId}/presence/{uid}              — { name, color, lastSeen, focusBlockId }
 *
 * The saved state is written by the server job (functions/paper-yjs-job.js,
 * V4.120; before it, yjs-compactor.js), which folds the log into it and, at
 * least 15 minutes later, deletes the edits it folded. Edits are append-only
 * for authors.
 *
 * V4.119 — safe sync (plan: CodeLog/ClaudesPlan/V4.119_paper_safe_sync.md).
 * Tabs running the code from before V4.119, and the phone app until its next
 * build, read and write the same documents, so nothing here changes a field
 * they depend on.
 *
 *   OPENING. The saved state is read through a listener; the first answer from
 *   the server is the load, however long it takes; a cached answer is used
 *   only after the server has been silent for 12 s. If the saved state cannot
 *   be read, or neither the server nor the cache has the paper, connect()
 *   REJECTS and nothing is written (the old code went on with an empty
 *   document, and the editor then seeded a template over the real paper). The whole edit log is then
 *   read, and an edit is applied when its `seq` is above the saved state's, OR
 *   it was committed after the saved state was written (less ten minutes, the
 *   longest a compaction can run). The second clause is new: `seq` is each
 *   writer's own clock, so an edit can commit after a compaction and still sort
 *   below its mark, and the old loader never read it again. An edit below the
 *   mark that is older than that was stranded by an earlier compaction; it is
 *   counted (`heldCount`) and left alone, because applying it now would bring
 *   back text its author has long since retyped. Recovery is a deliberate step.
 *
 *   LISTENING. New edits are listened for by the server's commit time (`ts`),
 *   starting a minute before the newest thing read. A late commit always gets a
 *   later `ts`, so it is always delivered; applying an edit twice is harmless.
 *   The saved-state listener stays attached, and each new saved state is
 *   applied too, which heals anything a page missed.
 *
 *   WRITING. Local edits are throttled (200 ms), merged, and written as one
 *   document. `seq` is the larger of this clock and one past the highest `seq`
 *   seen, so an old tab listening on `seq >` still receives it. A write the
 *   server refuses is KEPT and retried, and the page is told (onSaveState); the
 *   old code logged it and dropped it. Pending edits are handed to Firestore
 *   when the tab hides, and disconnect() resolves when they are written.
 *
 *   STRUCTURE. The `paper` map's top-level keys are created by
 *   ensureStructure(), each through a throwaway document with a fixed client
 *   id, so every client that creates a key produces the identical struct:
 *   two openers converge on one array and both keep what they put in it, and
 *   against a key that already exists the fixed (low) id always loses. Seeding
 *   a brand-new paper is claimed once, in a transaction (claimSeed).
 *
 *   PRESENCE. A heartbeat every 20 s, only while the tab is visible and the
 *   person has touched it in the last five minutes; the record is deleted when
 *   the tab hides. It was every 10 s, hidden or not.
 *
 * V4.120 — the server job (plan: CodeLog/ClaudesPlan/V4.120_paper_yjs_job.md).
 *
 *   OPENING, once more. After the log is read the saved state is read from the
 *   server a second time. Whoever folds the log writes the saved state first
 *   and trims the log after, so a log that came up short is always matched by
 *   a newer saved state by then. (The job waits 15 minutes before it trims;
 *   the compactor it replaces did not wait at all.)
 *
 *   ASKING FOR THE JOB. The page asks the job to run when an open read 150 or
 *   more edits that are not yet folded, and when a tab that wrote is hidden, left or disconnected (at
 *   most once in five minutes). The request is one HTTPS call and no Firestore
 *   read. If it fails (the function is not deployed, the network is down),
 *   asking is off for 30 minutes on this device. Nothing waits for the answer:
 *   the paper is whole with or without the job.
 *
 *   YJS is loaded from this site (rm/vendor/yjs/yjs.mjs), not from a CDN.
 *
 * V4.122 — two things asked for by code that replaces part of a paper (a
 * restore, an import over an existing paper):
 *   conn.catchUp(ms)          one query, from the server, for the edits
 *                             committed since the newest one this page has
 *                             seen: true when the server answered
 *   conn.keepBefore(label)    a copy of the paper as it is now: a version from
 *                             the job, or a whole snapshot if the job cannot.
 *                             Rejects if no copy could be kept.
 */

(function () {
  /* ── Yjs loader ── */

  /* V4.120 — Yjs 13.6.33 from this site: one file, built from the npm package
   * by scripts/vendor_yjs.mjs (see rm/vendor/yjs/README.md). It was loaded
   * from jsDelivr, so the editor could not open a paper with the CDN out of
   * reach. protocol-yjs.js and lab-notebook.js import the same address, so a
   * page that loads two of them still gets ONE Yjs (two copies do not share
   * documents). functions/package.json pins the same version;
   * scripts/tests/paper-structure.test.mjs fails if they differ. */
  var YJS_URL = '/rm/vendor/yjs/yjs.mjs';
  /* V4.120 — the server job (functions/paper-yjs-job.js). connect(…, { jobUrl })
   * overrides it; '' turns asking off. */
  var JOB_URL = 'https://us-central1-mcgheelab-f56cc.cloudfunctions.net/paperYjsJob';
  var JOB_OFF_KEY = 'rm-paper-yjs-job-off-until';
  var _jobOffUntil = 0;
  /* A failed request turns asking off for a while, for every paper on this
   * device (localStorage), so a function that is not there costs one request. */
  function jobIsOff() {
    var until = _jobOffUntil;
    try {
      var stored = window.localStorage && window.localStorage.getItem(JOB_OFF_KEY);
      if (stored) until = Math.max(until, parseInt(stored, 10) || 0);
    } catch (e) {}
    return Date.now() < until;
  }
  function jobTurnOff(ms) {
    _jobOffUntil = Date.now() + ms;
    try { if (window.localStorage) window.localStorage.setItem(JOB_OFF_KEY, String(_jobOffUntil)); } catch (e) {}
  }
  var _Y = null;
  var _yjsPromise = null;

  function ensureYjs() {
    if (_Y) return Promise.resolve(_Y);
    if (_yjsPromise) return _yjsPromise;
    _yjsPromise = import(YJS_URL).then(function (mod) {
      _Y = mod;
      return mod;
    });
    return _yjsPromise;
  }
  /* A host that already holds Yjs (the tests; later, another document that
   * must not load a second copy) hands it over before connect(). */
  function useYjs(Y) {
    _Y = Y;
    _yjsPromise = Promise.resolve(Y);
  }

  /* ── helpers ── */

  function bytesToB64(uint8) {
    var s = '';
    var chunk = 0x8000;
    for (var i = 0; i < uint8.length; i += chunk) {
      s += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
  function shortNonce() {
    var alphabet = '0123456789abcdefghjkmnpqrstvwxyz';
    var s = '';
    for (var i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
    return s;
  }
  /* The milliseconds a `seq` starts with (16 digits), or 0. */
  function seqMillis(seq) {
    var m = /^(\d{16})/.exec(String(seq || ''));
    return m ? parseInt(m[1], 10) : 0;
  }
  /* A Firestore Timestamp, a Date or a number, as milliseconds; 0 when absent. */
  function tsMillis(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (v instanceof Date) return v.getTime();
    return typeof v === 'number' ? v : 0;
  }
  function loadError(what, cause, code) {
    var e = new Error('Could not load the manuscript: ' + what + '. Check the connection and reload.');
    e.code = code || 'paper-yjs/load-failed';
    if (cause) e.cause = cause;
    return e;
  }

  /* Pick a stable color per uid (cheap hash → hue). V3.222 — switched
   * from CSS Color 4 space-separated HSL (`hsl(120 70% 45%)`) to the
   * universally-supported comma form (`hsl(120, 70%, 45%)`) because the
   * space-separated form silently became an invalid color value in some
   * browser engines we still need to support, which made
   * `--pe-lock-color: hsl(120 70% 45%)` resolve to the fallback gray
   * and the V3.219 lock-color outline look "broken." */
  function colorForUid(uid) {
    var s = String(uid || 'anon');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    var hue = Math.abs(h) % 360;
    return 'hsl(' + hue + ', 70%, 45%)';
  }

  /* ── The paper map's top-level keys (V4.119) ──
   *
   * Two documents that each run `paperMap.set('sections', new Y.Array())` hold
   * two different arrays; when they meet, Yjs keeps the one from the higher
   * client id and deletes the other with everything in it. That is how an
   * opener who had loaded nothing could replace a whole paper.
   *
   * Here each key is made in a throwaway document whose client id is FIXED, by
   * a fixed sequence of operations, and the resulting update is applied to the
   * real document. Every client therefore makes the same struct (same id, same
   * content): applying it twice is a no-op, two openers share one array, and
   * against a key some real session already created (a random 32-bit id) the
   * fixed low id loses, so an existing paper is never the one deleted.
   * NEVER change a client id or the operations of a key below: two clients
   * would then disagree about what one struct id contains. */
  var STRUCTURE = [
    { key: 'meta', client: 1 },               // Y.Map { title: Y.Text }
    { key: 'sections', client: 2 },
    { key: 'equation_library', client: 3 },   // V3.109
    { key: 'figure_unplaced', client: 4 },    // V3.132
    { key: 'table_unplaced', client: 5 },     // V3.132
    { key: 'value_library', client: 6 },      // V3.645
  ];
  function structureUpdate(Y, spec) {
    var tmp = new Y.Doc();
    tmp.clientID = spec.client;
    var map = tmp.getMap('paper');
    tmp.transact(function () {
      if (spec.key === 'meta') {
        var m = new Y.Map();
        map.set('meta', m);
        m.set('title', new Y.Text());
      } else {
        map.set(spec.key, new Y.Array());
      }
    });
    var u = Y.encodeStateAsUpdate(tmp);
    tmp.destroy();
    return u;
  }
  /* The keys a document lacks. Takes a connection or a bare Y.Doc. */
  function missingStructure(connOrDoc) {
    var yDoc = connOrDoc && connOrDoc.yDoc ? connOrDoc.yDoc : connOrDoc;
    var pm = yDoc.getMap('paper');
    return STRUCTURE.filter(function (s) { return !pm.has(s.key); }).map(function (s) { return s.key; });
  }
  /* Create the keys that are missing. `persist: false` makes them in this
   * document only (a read-only viewer, an open the server has not confirmed):
   * they are the same structs anyone else would make, so nothing diverges.
   * Returns the keys it created. */
  function ensureStructureIn(Y, yDoc, persist) {
    var pm = yDoc.getMap('paper');
    var made = [];
    STRUCTURE.forEach(function (s) {
      if (pm.has(s.key)) return;
      Y.applyUpdate(yDoc, structureUpdate(Y, s), persist === false ? 'remote' : 'structure');
      made.push(s.key);
    });
    return made;
  }
  function ensureStructure(conn, opts) {
    return ensureStructureIn(conn.Y, conn.yDoc, !(opts && opts.persist === false));
  }

  /* ── Provider ── */

  var COMPACT_THRESHOLD = 200;
  /* V3.740 — how often a session may bump projects/{id}.updatedAt while
   * editing. The papers list sorts on that field, and until now nothing that
   * edited manuscript CONTENT ever touched it (Yjs updates live under
   * papers/{id}/…), so "most recently worked on" was really "most recently
   * had its metadata row saved". One single-doc merge per 5 minutes per
   * editing session is enough to make the order truthful and cheap. */
  var ACTIVITY_TOUCH_MS = 5 * 60 * 1000;

  /* Every interval in one place. connect(…, { timing }) overrides any of them
   * (the tests shorten them). */
  var TIMING = {
    throttle: 200,                 // local edits are merged and written this often
    catchupPage: 500,              // edit-log documents per read while opening
    snapshotWait: 12000,           // how long to wait for the server's saved state before using a cached one
    strayWindow: 10 * 60 * 1000,   // an edit committed this long before the saved state was written is still applied
    listenOverlap: 60 * 1000,      // the live listener starts this long before the newest thing read
    heartbeat: 20000,              // presence, while visible and active (old tabs treat 30 s of silence as gone)
    presenceStale: 45000,          // this code treats a record this old as gone
    presenceIdle: 5 * 60 * 1000,   // no key or pointer for this long: presence stops
    retryBase: 1000,               // a failed write is retried after 1 s, 2 s, 4 s…
    retryMaxTries: 5,
    refusedRetry: 30000,           // a refused write is tried again after this, doubling
    refusedRetryMax: 10 * 60 * 1000,
    disconnectWait: 8000,          // disconnect() resolves by this time at the latest
    seedClaimStale: 2 * 60 * 1000, // a seed claim this old and not done may be taken over
    jobOpenAt: 150,                // an open that read this many edits NOT yet folded asks the server job to fold them
    jobOpenDelay: 4000,            // …this long after the open, out of the way of the first paint
    jobLeaveEvery: 5 * 60 * 1000,  // a tab that wrote asks on hide/leave at most this often
    jobOffAfterFail: 30 * 60 * 1000, // a failed request: no more asking on this device for this long
    jobTokenFresh: 5 * 60 * 1000,  // while writing, the sign-in token kept for a leaving page is re-fetched this often
    keepJobWait: 45000,            // V4.122 — keepBefore waits this long for the job's version, then keeps a snapshot
    keepBusyWait: 2500,            // …a job busy with this paper is asked again after this long,
    keepBusyTries: 3,              //   this many times
    keepSnapshotWait: 20000,       // …and this long for the snapshot to be written
  };

  /** Connect a Yjs document to Firestore for the given paper.
   *
   * Rejects (code 'paper-yjs/load-failed' or 'paper-yjs/offline-not-loaded')
   * when the paper cannot be read. Nothing has been written when it rejects.
   *
   * Resolves to {
   *   Y, yDoc, yClientId, originId, ready,
   *   serverConfirmed: both the saved state and the edit log were answered by
   *                    the server (not by this browser's cache)
   *   hadHistory:      a saved state or at least one edit existed at open
   *   heldCount:       edits stranded by an earlier compaction, left unapplied
   *   getPresence(), onPresence(cb), setFocusBlock(blockId)
   *   setLocked(bool), isLocked()     V3.741 — the outgoing kill-switch
   *   flush(ms?):      write what is pending; resolves with the save state when
   *                    nothing is in flight (or after ms)
   *   onSaveState(cb): cb({ state: 'saved' | 'saving' | 'error', message? });
   *                    returns an unsubscribe. getSaveState() reads it.
   *   claimSeed(kind): Promise<boolean> — true for the ONE client that may
   *                    seed a brand-new paper. seedDone() closes the claim.
   *                    (If the claim's rule is not deployed it resolves true
   *                    without a claim; seedClaimMissing() then says so.)
   *   requestJob(reason, extra?): V4.120 — ask the server job to run ('open',
   *                    'leave', or 'now' for an author who wants it at once).
   *                    Promise of { ok, status, json } or null when not sent.
   *                    V4.121 — extra { version: { label, note } } asks it
   *                    for a named version; json.version is { n, kind }.
   *   disconnect():    Promise — closes listeners, removes presence, resolves
   *                    when the last edit is written
   * }.
   *
   * opts.locked (V3.741): when true, local Y updates are dropped instead of
   *   written — the paper is checked out as a .paperbundle.zip and the server
   *   rule would refuse them anyway.
   * opts.touchActivity (default true): bump projects/{id}.updatedAt on the
   *   first successful write and then at most every ACTIVITY_TOUCH_MS.
   * opts.timing: overrides for TIMING.
   * opts.jobUrl (V4.120): where the server job is asked for; default JOB_URL,
   *   '' never asks.
   * opts.bridge (V4.133): { getUser(), getProfile(), db() } in place of the RM
   *   page's firebridge, for a page that signs in on its own (the lab notebook's
   *   Scientia frame). The global `firebase` compat namespace is still used for
   *   server timestamps and field paths.
   */
  async function connect(paperId, opts) {
    opts = opts || {};
    var T = {};
    Object.keys(TIMING).forEach(function (k) { T[k] = TIMING[k]; });
    Object.keys(opts.timing || {}).forEach(function (k) { T[k] = opts.timing[k]; });
    var locked = !!opts.locked;
    var touchActivity = opts.touchActivity !== false;
    var jobUrl = opts.jobUrl === undefined ? JOB_URL : (opts.jobUrl || '');
    var Y = await ensureYjs();
    var bridge = opts.bridge || (typeof firebridge !== 'undefined' ? firebridge : null);
    if (!bridge || !bridge.getUser()) {
      throw new Error('paper-yjs: firebridge user required');
    }

    var user = bridge.getUser();
    var profile = bridge.getProfile();
    var displayName = (profile && profile.name) || (user && (user.displayName || user.email)) || user.uid;
    var doc = (typeof document !== 'undefined' && document) ? document : null;

    var yDoc = new Y.Doc();
    var clientId4 = pad((Math.random() * 0xffff) | 0, 4).slice(-4);
    var originId = clientId4 + '-' + shortNonce();

    var db = bridge.db();
    var paperRef    = db.collection('papers').doc(paperId);
    var snapshotRef = paperRef.collection('yjs_snapshot').doc('state');
    var updatesRef  = paperRef.collection('yjs_updates');
    var seedRef     = paperRef.collection('yjs_control').doc('seed');

    var closed = false;
    var highSeqMs = 0;       // the highest `seq` seen anywhere, as milliseconds
    var maxTsMs = 0;         // the newest commit time read
    var heldCount = 0;
    var snapGen = '';        // which saved state is applied
    var unsubSnapshot = null;
    var unsubUpdates = null;

    function noteSeq(seq) { var ms = seqMillis(seq); if (ms > highSeqMs) highSeqMs = ms; }
    function nextSeq() {
      // Date.now is 13 digits as of 2026; pad to 16 for headroom past year ~5000.
      var ms = Math.max(Date.now(), highSeqMs + 1);
      highSeqMs = ms;
      return pad(ms, 16) + '-' + clientId4 + '-' + shortNonce();
    }
    function genOf(d) {
      return d ? (tsMillis(d.savedAt) + '|' + (d.seq || '') + '|' + (d.stateBase64 ? d.stateBase64.length : 0)) : '';
    }
    /* A saved state written after this page opened: apply it. It holds
     * everything the compactor folded in, so this also delivers any edit the
     * live listener missed. Applying state a document already has is a no-op. */
    function onSavedState(snap) {
      if (closed || !snap.exists) return;
      if (snap.metadata && snap.metadata.hasPendingWrites) return;
      var d = snap.data();
      if (!d || !d.stateBase64) return;
      var g = genOf(d);
      if (g === snapGen) return;
      snapGen = g;
      try {
        Y.applyUpdate(yDoc, b64ToBytes(d.stateBase64), 'remote');
        noteSeq(d.seq || '');
      } catch (err) {
        console.warn('[paper-yjs] a new saved state could not be applied:', err.message);
      }
    }
    function stopEarly() {
      closed = true;
      try { if (unsubSnapshot) unsubSnapshot(); } catch (e) {}
      try { if (unsubUpdates) unsubUpdates(); } catch (e) {}
    }

    /* 1. The saved state. One listener serves the open and everything after:
     * the first answer from the server is the load (a cached answer is used
     * only when the server stays silent for T.snapshotWait). */
    var firstSaved = new Promise(function (resolve, reject) {
      var settled = false;
      var cached = null;
      var waited = false;
      /* The server's answer is the load, however long it takes (a large paper
       * on a slow connection). A cached answer is taken only once the server
       * has been silent for T.snapshotWait: at that mark if one is in hand,
       * otherwise as soon as one arrives (Firestore gives a "not in the cache"
       * answer once it decides it is offline). Waiting never rejects. */
      var timer = setTimeout(function () {
        waited = true;
        if (!settled && cached) { settled = true; resolve(cached); }
      }, T.snapshotWait);
      try {
        unsubSnapshot = snapshotRef.onSnapshot({ includeMetadataChanges: true }, function (snap) {
          if (settled) { onSavedState(snap); return; }
          if (snap.metadata && snap.metadata.fromCache) {
            cached = snap;
            if (waited) { settled = true; resolve(snap); }
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(snap);
        }, function (err) {
          if (settled) { console.warn('[paper-yjs] saved-state listener error:', err && err.message); return; }
          settled = true;
          clearTimeout(timer);
          reject(loadError(err && err.code === 'permission-denied'
            ? 'the lab cloud says this account may not read it (if you were just added as an author, wait a minute)'
            : 'its saved state could not be read', err));
        });
      } catch (err) {
        settled = true;
        clearTimeout(timer);
        reject(loadError('its saved state could not be read', err));
      }
    });

    var snap0;
    try {
      snap0 = await firstSaved;
    } catch (err) {
      stopEarly();
      throw err;
    }
    var snapData = snap0.exists ? snap0.data() : null;
    var snapFromCache = !!(snap0.metadata && snap0.metadata.fromCache);
    var baseSeq = '';
    var savedAtMs = 0;
    var marks = [];          // every saved state this open has applied: { seq, savedAtMs }
    if (snapData && snapData.stateBase64) {
      try {
        Y.applyUpdate(yDoc, b64ToBytes(snapData.stateBase64), 'remote');
      } catch (err) {
        stopEarly();
        throw loadError('its saved state could not be applied', err);
      }
      baseSeq = snapData.seq || '';
      savedAtMs = tsMillis(snapData.savedAt);
      noteSeq(baseSeq);
      marks.push({ seq: baseSeq, savedAtMs: savedAtMs });
    }
    snapGen = genOf(snapData);

    /* 2. The edit log, all of it, in pages. What is left in the log is what no
     * compaction has folded in yet, plus anything a compaction skipped. */
    var logDocs = [];
    var logFromCache = false;
    var cursor = null;
    for (;;) {
      var pageQuery = updatesRef.orderBy(firebase.firestore.FieldPath.documentId()).limit(T.catchupPage);
      if (cursor) pageQuery = pageQuery.startAfter(cursor);
      var page;
      try {
        page = await pageQuery.get();
      } catch (err) {
        stopEarly();
        // Surface a more actionable error for the common "rules not deployed"
        // case. Rules live in McGheeLabWebsite/firestore.rules.
        if (err && err.code === 'permission-denied') {
          var e = new Error('Firestore rules block reads on papers/' + paperId +
            '/yjs_updates. Edit firestore.rules in McGheeLabWebsite and run ' +
            '`firebase deploy --only firestore:rules` (see docs/firestore-rules.txt).');
          e.cause = err;
          throw e;
        }
        throw loadError('its edits could not be read', err);
      }
      if (page.metadata && page.metadata.fromCache) logFromCache = true;
      for (var pi = 0; pi < page.docs.length; pi++) logDocs.push(page.docs[pi]);
      if (page.docs.length < T.catchupPage) break;
      cursor = page.docs[page.docs.length - 1];
    }

    var serverConfirmed = !snapFromCache && !logFromCache;

    /* 2b. V4.120 — the saved state once more, now that the log is read. The
     * job (and the compactor before it) writes the saved state and THEN trims
     * the log. If that happened between the two reads above, the log just read
     * is short and the saved state in hand is the old one; the one on the
     * server now holds what was trimmed. An edit already read from the log is
     * then held back if EITHER saved state's mark strands it: what the newer
     * state's writer folded is in that state, and what the older state's mark
     * stranded stays stranded (the job, taking a paper over from the
     * compactor, moves exactly those edits aside as it writes its own mark). */
    if (serverConfirmed) {
      try {
        var snap1 = await snapshotRef.get({ source: 'server' });
        var again = snap1.exists ? snap1.data() : null;
        if (again && again.stateBase64) {
          if (genOf(again) !== snapGen) {       // (the listener above may have applied it already)
            Y.applyUpdate(yDoc, b64ToBytes(again.stateBase64), 'remote');
            snapGen = genOf(again);
          }
          snapData = again;
          baseSeq = again.seq || '';
          savedAtMs = tsMillis(again.savedAt);
          noteSeq(baseSeq);
          if (!marks.length || marks[marks.length - 1].seq !== baseSeq || marks[marks.length - 1].savedAtMs !== savedAtMs) {
            marks.push({ seq: baseSeq, savedAtMs: savedAtMs });
          }
        }
      } catch (err) {
        // The server answered a moment ago and does not now: this open is not confirmed.
        serverConfirmed = false;
        console.warn('[paper-yjs] the saved state could not be read a second time:', err && err.message);
      }
    }
    var hadHistory = !!(snapData && snapData.stateBase64) || logDocs.length > 0;
    if (!serverConfirmed && !hadHistory) {
      // Nothing from the server and nothing in this browser's cache. An empty
      // document here says nothing about the paper, so it must not be opened.
      stopEarly();
      throw loadError('the lab cloud cannot be reached, and this manuscript has not been opened on this device before',
        null, 'paper-yjs/offline-not-loaded');
    }

    /* How many of the edits read are not in the saved state yet. The job
     * keeps up to 200 folded edits in the log (for pages on older code), so
     * the length of the log says little. A saved state the job wrote says
     * which commit time it reaches (`through`); for any other, an edit
     * committed after it was written (less the same ten minutes) is new. */
    var logNew = 0;
    var newAfter = (snapData && typeof snapData.through === 'number' && snapData.through > 0)
      ? snapData.through : (savedAtMs ? savedAtMs - T.strayWindow : 0);
    logDocs.forEach(function (d) {
      var data = d.data();
      if (!data || !data.bytes) return;
      var seq = data.seq || d.id;
      var tms = tsMillis(data.ts);
      noteSeq(seq);
      if (tms > maxTsMs) maxTsMs = tms;
      if (!newAfter || (tms && tms > newAfter)) logNew++;
      var stranded = marks.some(function (m) {
        var above = !m.seq || seq > m.seq;
        var recent = !!(m.savedAtMs && tms && tms > m.savedAtMs - T.strayWindow);
        return !(above || recent);
      });
      if (stranded) { heldCount++; return; }
      try {
        Y.applyUpdate(yDoc, b64ToBytes(data.bytes), 'remote');
      } catch (err) {
        console.warn('[paper-yjs] failed to apply update', d.id, err.message);
      }
    });
    if (logDocs.length > COMPACT_THRESHOLD) {
      console.info('[paper-yjs] ' + logDocs.length + ' edits read on open; the server job is asked to fold them in.');
    }
    if (heldCount) {
      console.info('[paper-yjs] ' + heldCount + ' edit(s) stranded by an earlier compaction were left unapplied (papers/' +
        paperId + '/yjs_updates, seq at or below ' + baseSeq + ').');
    }

    /* 3. New edits, by the server's commit time. Everything at or after the
     * newest thing read is delivered, whatever `seq` its writer gave it. */
    var lowerMs = Math.max(maxTsMs, savedAtMs);
    var seenTsMs = lowerMs;      // V4.122 — the newest commit time this page has read (catchUp asks from here)
    var liveQuery = lowerMs
      ? updatesRef.where('ts', '>', new Date(lowerMs - T.listenOverlap)).orderBy('ts')
      : updatesRef.orderBy('ts');
    unsubUpdates = liveQuery.onSnapshot({
      next: function (snap) {
        snap.docChanges().forEach(function (change) {
          if (change.type !== 'added') return;
          var data = change.doc.data();
          if (!data) return;
          noteSeq(data.seq || change.doc.id);
          var tms = tsMillis(data.ts);
          if (tms > seenTsMs) seenTsMs = tms;
          if (data.originId === originId) return; // skip own writes
          if (!data.bytes) return;
          try {
            Y.applyUpdate(yDoc, b64ToBytes(data.bytes), 'remote');
          } catch (err) {
            console.warn('[paper-yjs] failed to apply remote update', change.doc.id, err.message);
          }
        });
      },
      error: function (err) {
        console.warn('[paper-yjs] update subscription error:', err.message);
      },
    });

    /* 3b. V4.122 — "does this page have every edit the server has?", asked
     * outright. The listener above delivers edits as they are committed, but
     * a page cannot tell a quiet paper from a listener that has fallen
     * behind. Something that works out a change from the paper as it stands
     * (a restore) asks first: one query for the edits committed since the
     * newest one seen (less the same overlap the listener uses), from the
     * server and not the cache. Applying an edit twice is harmless.
     * Resolves true when the server answered, false when it did not.
     * Cost: the edits of the last minute or so, at least one read. */
    function catchUp(ms) {
      return new Promise(function (resolve) {
        var done = false;
        function fin(v) { if (done) return; done = true; clearTimeout(timer); resolve(v); }
        var timer = setTimeout(function () { fin(false); }, ms || 10000);
        if (closed) { fin(false); return; }
        var q = seenTsMs ? updatesRef.where('ts', '>', new Date(seenTsMs - T.listenOverlap)).orderBy('ts') : updatesRef.orderBy('ts');
        var p;
        try { p = q.get({ source: 'server' }); } catch (err) { fin(false); return; }
        p.then(function (snap) {
          if (done) return;
          snap.forEach(function (d) {
            var data = d.data();
            if (!data) return;
            noteSeq(data.seq || d.id);
            var tms = tsMillis(data.ts);
            if (tms > seenTsMs) seenTsMs = tms;
            if (data.originId === originId || !data.bytes) return;
            try { Y.applyUpdate(yDoc, b64ToBytes(data.bytes), 'remote'); }
            catch (err) { console.warn('[paper-yjs] failed to apply an edit while catching up', d.id, err.message); }
          });
          fin(true);
        }, function (err) {
          console.warn('[paper-yjs] could not ask the server for new edits:', err && err.message);
          fin(false);
        });
      });
    }

    /* 4. Outgoing: throttle local updates, merge, write as one doc. Each batch
     * is handed to Firestore at once (so its own offline queue holds it); a
     * batch the server refuses comes back here and is kept. */
    var pendingUpdates = [];
    var flushTimer = null;
    var inflight = 0;          // writes handed to Firestore, not yet answered
    var retrying = 0;          // failed writes waiting for their next try
    var refused = [];          // batches the server refused; kept until one goes through
    var refusedTimer = null;
    var refusedDelay = T.refusedRetry;
    var saveListeners = [];
    var idleWaiters = [];
    var lastSaveKey = '';
    var lastActivityTouch = 0;

    function refusedMessage() {
      var code = refused.length ? refused[refused.length - 1].code : '';
      if (code === 'permission-denied') {
        return 'the lab cloud refused the last changes (the manuscript may be checked out, or your access changed). They are kept on this page and will be tried again.';
      }
      if (code === 'invalid-argument') {
        return 'the last change is too large to save in one piece. It is kept on this page; tell Alex.';
      }
      return 'the last changes have not reached the lab cloud. They are kept on this page and will be tried again.';
    }
    function getSaveState() {
      if (refused.length) return { state: 'error', message: refusedMessage(), code: refused[refused.length - 1].code || '' };
      if (pendingUpdates.length || flushTimer || inflight || retrying) return { state: 'saving' };
      return { state: 'saved' };
    }
    function emitState() {
      var s = getSaveState();
      var key = s.state + '|' + (s.message || '');
      if (key !== lastSaveKey) {
        lastSaveKey = key;
        saveListeners.slice().forEach(function (cb) { try { cb(s); } catch (e) { console.error(e); } });
      }
      if (!pendingUpdates.length && !flushTimer && !inflight && !retrying && idleWaiters.length) {
        var w = idleWaiters;
        idleWaiters = [];
        w.forEach(function (fin) { fin(s); });
      }
    }
    function whenIdle(ms) {
      return new Promise(function (resolve) {
        var done = false;
        function fin(s) { if (done) return; done = true; resolve(s || getSaveState()); }
        idleWaiters.push(fin);
        if (ms) setTimeout(function () { fin(getSaveState()); }, ms);
        emitState();
      });
    }

    function touchActivityRow() {
      if (!touchActivity) return;
      var now = Date.now();
      if (now - lastActivityTouch < ACTIVITY_TOUCH_MS) return;
      lastActivityTouch = now;
      // Single-doc merge on the paper's own row — never the whole-collection
      // api.save, which re-stamps every row and is admin-only in practice
      // (V3.729). Lead author / admin pass the projects update rule outright;
      // coauthors pass the V3.741 activity+checkout carve-out.
      db.collection('projects').doc(paperId).set(
        { updatedAt: firebase.firestore.FieldValue.serverTimestamp() },
        { merge: true }
      ).then(function () {
        if (typeof api !== 'undefined' && api.invalidate) {
          return api.invalidate('projects/papers.json').catch(function () {});
        }
      }).catch(function (err) {
        // Not fatal — the list just won't reorder for this edit.
        console.warn('[paper-yjs] activity touch skipped:', err.message);
      });
    }

    function armRefusedRetry() {
      if (refusedTimer) return;
      refusedTimer = setTimeout(function () {
        refusedTimer = null;
        retryRefused();
      }, refusedDelay);
      refusedDelay = Math.min(refusedDelay * 2, T.refusedRetryMax);
    }
    function retryRefused() {
      if (!refused.length) return;
      if (locked) { armRefusedRetry(); return; }
      // One document for everything that was refused, not one each.
      var bytes = refused.length === 1 ? refused[0].bytes
        : Y.mergeUpdates(refused.map(function (it) { return it.bytes; }));
      refused = [];
      writeBatch({ bytes: bytes, tries: T.retryMaxTries, wasRefused: true });
    }
    function writeBatch(item) {
      inflight++;
      emitState();
      var seq = nextSeq();   // a new document each try: authors may create an edit, never overwrite one
      updatesRef.doc(seq).set({
        bytes: bytesToB64(item.bytes),
        seq: seq,
        originId: originId,
        authorUid: user.uid,
        ts: firebase.firestore.FieldValue.serverTimestamp(),
      }).then(function () {
        inflight--;
        if (item.wasRefused) refusedDelay = T.refusedRetry;
        touchActivityRow();
        wroteSinceAsk = true;
        if (jobUrl && Date.now() - tokenCache.at > T.jobTokenFresh) freshToken();   // one in hand for a leaving page
        if (!closed && !isVisible()) askOnLeave();   // the tab was hidden while this write was on its way
        emitState();
      }, function (err) {
        inflight--;
        item.tries = (item.tries || 0) + 1;
        item.code = (err && err.code) || '';
        console.warn('[paper-yjs] an edit was not written (' + item.code + '): ' + (err && err.message) + ' — kept, will retry');
        var final = item.code === 'permission-denied' || item.code === 'invalid-argument' || item.tries > T.retryMaxTries;
        if (final) {
          refused.push(item);
          armRefusedRetry();
        } else {
          retrying++;
          setTimeout(function () { retrying--; writeBatch(item); }, T.retryBase * Math.pow(2, item.tries - 1));
        }
        emitState();
      });
    }
    function flushPending() {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (!pendingUpdates.length) { emitState(); return; }
      var merged = Y.mergeUpdates(pendingUpdates);
      pendingUpdates = [];
      writeBatch({ bytes: merged, tries: 0 });
    }
    function onLocalUpdate(update, origin) {
      if (origin === 'remote') return;
      if (locked) return;   // V3.741 — checked out: drop, don't queue
      pendingUpdates.push(update);
      if (!flushTimer) flushTimer = setTimeout(flushPending, T.throttle);
      emitState();
    }
    yDoc.on('update', onLocalUpdate);

    /* 4b. V4.120 — asking the server job to fold the log. One HTTPS call with
     * the person's sign-in token; nothing here waits for it. */
    var wroteSinceAsk = false;
    var lastAsk = 0;
    var tokenCache = { t: '', at: 0, exp: 0 };
    var openAskTimer = null;
    /* When a sign-in token says it expires (ms), or 0 if it does not say. */
    function tokenExpiry(t) {
      try {
        var part = String(t).split('.')[1] || '';
        var json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
        return json && json.exp ? json.exp * 1000 : 0;
      } catch (e) { return 0; }
    }
    function freshToken() {
      if (!user || typeof user.getIdToken !== 'function') return Promise.resolve('');
      var p;
      try { p = user.getIdToken(); } catch (e) { return Promise.resolve(''); }
      return Promise.resolve(p).then(function (t) {
        tokenCache = { t: t || '', at: Date.now(), exp: tokenExpiry(t) };
        return tokenCache.t;
      }, function () { return ''; });
    }
    /* The token kept from the last write, if it will still be good when it
     * arrives. Judged by its own expiry: the sign-in library renews its copy
     * on its own schedule, and the one kept here may be the older. */
    function tokenInHand() {
      if (!tokenCache.t) return '';
      var now = Date.now();
      if (tokenCache.exp) return tokenCache.exp - now > 60000 ? tokenCache.t : '';
      return now - tokenCache.at < T.jobTokenFresh ? tokenCache.t : '';
    }
    function sendJob(token, reason, leaving, extra) {
      var f = (window.fetch && window.fetch.bind) ? window.fetch.bind(window) : (typeof fetch === 'function' ? fetch : null);
      if (!f || !token || !jobUrl) return Promise.resolve(null);
      var p;
      try {
        p = f(jobUrl, {
          method: 'POST',
          keepalive: !!leaving,     // lets the request outlive a page that is closing
          headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({ paperId: paperId, reason: reason }, extra || {})),
        });
      } catch (e) {
        jobTurnOff(T.jobOffAfterFail);
        return Promise.resolve(null);
      }
      return Promise.resolve(p).then(function (res) {
        // 403 / 404 are answers about THIS paper (a reader, a paper whose row is not copied yet), not a fault.
        // 401 is about the token sent: drop it, so the next ask fetches a new one.
        if (!res || res.status >= 500) jobTurnOff(T.jobOffAfterFail);
        if (res && res.status === 401) tokenCache = { t: '', at: 0, exp: 0 };
        if (!res) return null;
        return Promise.resolve(res.json ? res.json() : null).then(function (j) {
          return { ok: !!res.ok, status: res.status, json: j };
        }, function () { return { ok: !!res.ok, status: res.status, json: null }; });
      }, function () {
        jobTurnOff(T.jobOffAfterFail);   // not deployed, or no network
        return null;
      });
    }
    function requestJob(reason, leaving, extra) {
      if (!jobUrl || jobIsOff()) return Promise.resolve(null);
      lastAsk = Date.now();
      if (reason === 'leave') wroteSinceAsk = false;
      var inHand = leaving ? tokenInHand() : '';
      if (inHand) return sendJob(inHand, reason, true, extra);   // no await: the page may be gone in a moment
      return freshToken().then(function (t) { return sendJob(t, reason, leaving, extra); });
    }
    function askOnLeave() {
      if (!wroteSinceAsk) return;
      if (Date.now() - lastAsk < T.jobLeaveEvery) return;
      requestJob('leave', true);
    }
    /* V4.122 — a copy of the paper as it is now, kept BEFORE something
     * replaces part of it (a restore, an import over an existing paper, Reset
     * & re-import). Whoever calls this must not go on if it rejects.
     *   1. everything typed on this page is written first, or the copy would
     *      lack it: a page that is not "saved" gets no copy;
     *   2. the server job is asked for a version (kind 'before': it folds
     *      what is new and writes one, or names the version that already
     *      holds this content);
     *   3. if the job cannot (not reachable, still busy with this paper
     *      after three more tries, the version step failed), a whole copy of the state goes to
     *      papers/{id}/snapshots, as "Save version" did before V4.121.
     * → { n } (a version) | { snapshot: id }.
     * Cost: one call to the job, or one write of up to 1 MB. */
    function keepBefore(label, note) {
      label = String(label || 'Before a change').slice(0, 120);
      note = String(note || '').slice(0, 1000);
      function bounded(p, ms, what) {
        return new Promise(function (resolve, reject) {
          var done = false;
          var timer = setTimeout(function () { if (!done) { done = true; reject(new Error(what + ' did not answer')); } }, ms);
          Promise.resolve(p).then(function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
            function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
        });
      }
      /* The job answers "locked" while another run has the paper (someone has just left it, and their edits are
       * being folded: a second or two). That is worth waiting out before settling for a whole snapshot. */
      function askJob(triesLeft) {
        return bounded(requestJob('now', false, { version: { kind: 'before', label: label, note: note } }), T.keepJobWait, 'the lab cloud')
          .then(function (r) {
            if (triesLeft > 0 && r && r.json && r.json.skipped === 'locked') {
              return new Promise(function (resolve) { setTimeout(resolve, T.keepBusyWait); }).then(function () { return askJob(triesLeft - 1); });
            }
            return r;
          }, function () { return null; });
      }
      flushPending();
      return whenIdle(T.disconnectWait).then(function (st) {
        if (!st || st.state !== 'saved') throw new Error('what was typed on this page has not all reached the lab cloud');
        return askJob(T.keepBusyTries);
      }).then(function (r) {
        var v = r && r.json && r.json.version;
        if (v && v.n) return { n: v.n };
        if (r && r.status === 403) throw new Error('only an author of this manuscript can keep a copy of it');
        var bytes = Y.encodeStateAsUpdate(yDoc);
        return bounded(paperRef.collection('snapshots').add({
          name: label,
          message: note,
          stateBase64: bytesToB64(bytes),
          takenBy: user.uid,
          takenAt: firebase.firestore.FieldValue.serverTimestamp(),
          bytes: bytes.length,
          before: true,
        }), T.keepSnapshotWait, 'the lab cloud').then(function (ref) { return { snapshot: ref.id }; });
      });
    }
    if (jobUrl && serverConfirmed && logNew >= T.jobOpenAt) {
      openAskTimer = setTimeout(function () { openAskTimer = null; if (!closed) requestJob('open', false); }, T.jobOpenDelay);
    }

    /* 5. Presence — heartbeat + listener.
     *
     * Phase F dedup: when the same user opens the same paper in two tabs of
     * the same browser, the Web Locks API elects ONE tab as leader per
     * (paperId, uid). Only the leader writes the heartbeat. V4.119: a tab
     * holds (or waits for) the lead only while it is VISIBLE; hiding it gives
     * the lead up, deletes the record, and lets a visible sibling take over.
     * The leader beats only while the person has touched the page in the last
     * T.presenceIdle. So a hidden or abandoned tab writes nothing.
     *
     * Falls back to "every visible tab heartbeats" on browsers without
     * navigator.locks (pre-Safari 15.4).
     */
    var presenceRef = paperRef.collection('presence').doc(user.uid);
    var presenceState = { focusBlockId: null };
    var presenceListeners = [];
    var presenceCache = [];
    var isPresenceLeader = false;
    var presenceTimer = null;
    var presenceLockReleaser = null;
    var presenceWritten = false;
    var leaderGen = 0;
    var wantLeader = false;
    var lastUserActivity = Date.now();
    var presenceUnsub = null;

    function isVisible() { return !doc || doc.visibilityState !== 'hidden'; }
    function isActive() { return Date.now() - lastUserActivity < T.presenceIdle; }

    function clearPresenceDoc() {
      if (!presenceWritten) return Promise.resolve();
      presenceWritten = false;
      return presenceRef.delete().catch(function () {});
    }
    async function writePresence() {
      // Only the leader tab writes — followers rely on the leader's heartbeat
      // appearing in the presence subcollection (which they observe via
      // their own onSnapshot listener regardless of leadership).
      if (!isPresenceLeader || closed) return;
      if (!isVisible() || !isActive()) { await clearPresenceDoc(); return; }
      try {
        presenceWritten = true;
        await presenceRef.set({
          uid: user.uid,
          name: displayName,
          color: colorForUid(user.uid),
          lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
          focusBlockId: presenceState.focusBlockId || null,
        });
      } catch (err) {
        // Permission denied or transient — log and continue.
        if (presenceState._loggedError !== err.message) {
          console.warn('[paper-yjs] presence write failed:', err.message);
          presenceState._loggedError = err.message;
        }
      }
    }
    function startHeartbeatLoop() {
      isPresenceLeader = true;
      writePresence();
      if (!presenceTimer) presenceTimer = setInterval(writePresence, T.heartbeat);
    }
    var lockName = 'rm-paper-presence-' + paperId + '-' + user.uid;
    function requestLeadership() {
      if (wantLeader || closed) return;
      wantLeader = true;
      var gen = ++leaderGen;
      if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
        // Acquire-and-hold — the lock callback is held by a Promise that we
        // resolve when this tab hides or disconnects. While held, this tab is
        // leader; when it lets go, a visible sibling's pending request wins.
        navigator.locks.request(lockName, function () {
          return new Promise(function (resolve) {
            if (gen !== leaderGen || !wantLeader || closed) { resolve(); return; }
            presenceLockReleaser = resolve;
            startHeartbeatLoop();
          });
        }).catch(function (err) {
          // Lock request itself failed — fall back to unilateral leadership.
          console.warn('[paper-yjs] presence lock failed; running heartbeat unilaterally:', err.message);
          if (gen === leaderGen && wantLeader && !closed) startHeartbeatLoop();
        });
      } else {
        // Older browser without Web Locks — every visible tab heartbeats.
        startHeartbeatLoop();
      }
    }
    /* Give the lead up: stop the heartbeat, delete the record, THEN release
     * the lock, so a sibling that takes over writes after the delete. */
    function releaseLeadership() {
      wantLeader = false;
      leaderGen++;
      if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
      var wasLeader = isPresenceLeader;
      isPresenceLeader = false;
      var p = wasLeader ? clearPresenceDoc() : Promise.resolve();
      return p.then(function () {
        if (presenceLockReleaser) { try { presenceLockReleaser(); } catch (e) {} presenceLockReleaser = null; }
      });
    }

    function attachPresenceListener() {
      if (presenceUnsub || closed) return;
      presenceUnsub = paperRef.collection('presence').onSnapshot({
        next: function (snap) {
          var now = Date.now();
          var arr = [];
          var selfSeen = false;
          snap.docs.forEach(function (d) {
            var data = d.data();
            if (!data) return;
            var ts = data.lastSeen && data.lastSeen.toDate ? data.lastSeen.toDate().getTime() : 0;
            if (ts && (now - ts) > T.presenceStale) return; // stale
            var rowUid = data.uid || d.id;
            var isSelf = rowUid === user.uid;
            /* V3.222 — for self, override `focusBlockId` with the local
             * `presenceState.focusBlockId`. Reasons:
             * 1. In follower tabs, the leader's heartbeat writes the
             *    leader's `focusBlockId` under our uid (single doc per
             *    user), so without this override the snapshot would
             *    clobber our local focus value.
             * 2. The local value is always the freshest one for this
             *    tab — Firestore lags by 100–300ms. */
            var focusBlockId = isSelf
              ? (presenceState.focusBlockId != null ? presenceState.focusBlockId : (data.focusBlockId || null))
              : (data.focusBlockId || null);
            if (isSelf) selfSeen = true;
            arr.push({
              uid: rowUid,
              name: data.name || '',
              color: data.color || colorForUid(rowUid),
              lastSeen: ts,
              focusBlockId: focusBlockId,
              isSelf: isSelf,
            });
          });
          /* V3.222 — if Firestore hasn't reflected our own presence doc
           * yet (first focus race), synthesize a local self entry so the
           * lock UI doesn't depend on the round-trip. */
          if (!selfSeen && presenceState.focusBlockId) {
            arr.push({
              uid: user.uid,
              name: displayName,
              color: colorForUid(user.uid),
              lastSeen: now,
              focusBlockId: presenceState.focusBlockId,
              isSelf: true,
            });
          }
          presenceCache = arr;
          presenceListeners.forEach(function (cb) { try { cb(arr); } catch (e) { console.error(e); } });
        },
        error: function (err) {
          console.warn('[paper-yjs] presence subscribe error:', err.message);
        },
      });
    }
    function detachPresenceListener() {
      if (!presenceUnsub) return;
      try { presenceUnsub(); } catch (e) {}
      presenceUnsub = null;
    }

    /* The tab shows or hides. Hidden: hand pending edits to Firestore, stop
     * presence, stop listening to other people's heartbeats. */
    function onVisibility() {
      if (closed) return;
      if (isVisible()) {
        lastUserActivity = Date.now();
        attachPresenceListener();
        requestLeadership();
      } else {
        flushPending();
        askOnLeave();
        releaseLeadership();
        detachPresenceListener();
      }
    }
    function onUserActivity() {
      var wasIdle = !isActive();
      lastUserActivity = Date.now();
      if ((wasIdle || !presenceWritten) && isPresenceLeader && isVisible()) writePresence();
    }
    if (doc && doc.addEventListener) {
      doc.addEventListener('visibilitychange', onVisibility);
      doc.addEventListener('keydown', onUserActivity, true);
      doc.addEventListener('pointerdown', onUserActivity, true);
    }
    if (isVisible()) {
      attachPresenceListener();
      requestLeadership();
    }

    function setFocusBlock(blockId) {
      if (presenceState.focusBlockId === blockId) return;
      presenceState.focusBlockId = blockId || null;
      lastUserActivity = Date.now();
      writePresence(); // immediate flush for snappy UI
      /* V3.222 — optimistic local cache update so the self-lock outline
       * paints immediately, without waiting for the Firestore round-trip
       * to bounce back through the onSnapshot listener. Done for ALL
       * tabs (not just the leader): follower tabs still benefit from a
       * local lock indicator even though the leader is the one writing
       * to Firestore. The presence listener overrides self's
       * `focusBlockId` with `presenceState.focusBlockId` on every real
       * snapshot, so follower-tab edits stay locally locked even after
       * a snapshot replaces presenceCache. */
      var selfIdx = -1;
      for (var i = 0; i < presenceCache.length; i++) {
        if (presenceCache[i].uid === user.uid) { selfIdx = i; break; }
      }
      var patched = {
        uid: user.uid,
        name: displayName,
        color: colorForUid(user.uid),
        lastSeen: Date.now(),
        focusBlockId: blockId || null,
        isSelf: true,
      };
      if (selfIdx >= 0) presenceCache[selfIdx] = patched;
      else presenceCache = presenceCache.concat([patched]);
      presenceListeners.forEach(function (cb) {
        try { cb(presenceCache); } catch (e) { console.error(e); }
      });
    }

    function onPresence(cb) {
      presenceListeners.push(cb);
      // Fire immediately with current state so subscribers don't wait.
      try { cb(presenceCache); } catch (e) { console.error(e); }
      return function () {
        presenceListeners = presenceListeners.filter(function (x) { return x !== cb; });
      };
    }

    function getPresence() { return presenceCache.slice(); }

    /* 6. Seeding a brand-new paper is claimed once (V4.119). The claim is a
     * document created in a transaction, so of two openers exactly one gets
     * `true`; the rules let no one else write it while it is fresh. A claim
     * left unfinished for T.seedClaimStale (its tab died) may be taken over.
     * Needs the server: offline it resolves false and nobody seeds. */
    var seedUnruled = false;
    function claimSeed(kind) {
      var readOk = false;
      var stamp = function () {
        return { by: user.uid, origin: originId, at: firebase.firestore.FieldValue.serverTimestamp(), kind: kind || 'template', done: false };
      };
      return db.runTransaction(function (tx) {
        return tx.get(seedRef).then(function (d) {
          readOk = true;
          if (!d.exists) { tx.set(seedRef, stamp()); return true; }
          var x = d.data() || {};
          if (x.done === true) return false;
          if (x.by === user.uid && x.origin === originId) { tx.set(seedRef, stamp()); return true; }   // this connection's own, unfinished: go on with it
          var at = tsMillis(x.at);
          if (at && Date.now() - at > T.seedClaimStale) { tx.set(seedRef, stamp()); return true; }
          return false;
        });
      }).catch(function (err) {
        /* An author is refused even the READ of the claim only when the
         * yjs_control rule is not live in this project (the page reached the
         * site before `firebase deploy --only firestore:rules`). A new paper
         * must still get its template, so seed as the code before V4.119 did,
         * without the claim. What stays true either way: this is only reached
         * on an open the server confirmed, of a paper with no history. */
        if (!readOk && err && err.code === 'permission-denied') {
          seedUnruled = true;
          console.warn('[paper-yjs] the seed-claim rule is not deployed (firebase deploy --only firestore:rules); seeding without a claim.');
          return true;
        }
        console.warn('[paper-yjs] seed claim not taken:', err && err.message);
        return false;
      });
    }
    function seedDone() {
      if (seedUnruled) return Promise.resolve();
      return seedRef.set({ done: true, doneAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true })
        .catch(function (err) { console.warn('[paper-yjs] seed claim not closed:', err && err.message); });
    }

    /* 7. Disconnect */
    function removeListeners() {
      if (doc && doc.removeEventListener) {
        doc.removeEventListener('visibilitychange', onVisibility);
        doc.removeEventListener('keydown', onUserActivity, true);
        doc.removeEventListener('pointerdown', onUserActivity, true);
      }
      window.removeEventListener('beforeunload', onPageLeave);
      window.removeEventListener('pagehide', onPageLeave);
    }
    function disconnect() {
      if (closed) return whenIdle(T.disconnectWait);
      yDoc.off('update', onLocalUpdate);
      flushPending();            // hands the last edits to Firestore before anything closes
      if (openAskTimer) { clearTimeout(openAskTimer); openAskTimer = null; }
      closed = true;
      try { if (unsubUpdates) unsubUpdates(); } catch (e) {}
      try { if (unsubSnapshot) unsubSnapshot(); } catch (e) {}
      detachPresenceListener();
      if (refusedTimer) { clearTimeout(refusedTimer); refusedTimer = null; }
      // Only the leader deletes the presence doc — a follower tab closing
      // while a sibling leader is still alive would erase the leader's
      // freshly-stamped doc. Releasing the lock promotes a sibling.
      releaseLeadership();
      removeListeners();
      return whenIdle(T.disconnectWait).then(function (st) {
        // The last edit is written (or the wait ran out): now the job can fold it.
        askOnLeave();
        return st;
      });
    }

    // Best-effort flush + presence cleanup when the page goes away. `pagehide`
    // fires where `beforeunload` does not (phones, the back/forward cache).
    function onPageLeave() {
      if (closed) return;
      flushPending();
      askOnLeave();
      if (isPresenceLeader && presenceWritten) {
        // Cannot reliably await the delete on unload, so fire-and-forget.
        presenceWritten = false;
        try { presenceRef.delete(); } catch (e) {}
      }
      if (presenceLockReleaser) { try { presenceLockReleaser(); } catch (e) {} presenceLockReleaser = null; }
    }
    window.addEventListener('beforeunload', onPageLeave);
    window.addEventListener('pagehide', onPageLeave);

    return {
      Y: Y,
      yDoc: yDoc,
      yClientId: clientId4,
      originId: originId,
      ready: Promise.resolve(),
      serverConfirmed: serverConfirmed,
      hadHistory: hadHistory,
      heldCount: heldCount,
      getPresence: getPresence,
      onPresence: onPresence,
      setFocusBlock: setFocusBlock,
      setLocked: function (v) {
        locked = !!v;
        if (locked) { pendingUpdates = []; if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } emitState(); }
      },
      isLocked: function () { return locked; },
      flush: function (ms) { flushPending(); return whenIdle(ms); },
      onSaveState: function (cb) {
        saveListeners.push(cb);
        return function () { saveListeners = saveListeners.filter(function (x) { return x !== cb; }); };
      },
      getSaveState: getSaveState,
      claimSeed: claimSeed,
      seedDone: seedDone,
      seedClaimMissing: function () { return seedUnruled; },   // true when the claim's rule is not deployed
      /* V4.121 — `extra` rides in the request: { version: { label, note } } asks for a named version of the
       * paper as it is now (what this page has typed is written first). */
      requestJob: function (reason, extra) {
        if (!extra) return requestJob(reason || 'now', false);
        flushPending();
        return whenIdle(T.disconnectWait).then(function () { return requestJob(reason || 'now', false, extra); });
      },
      catchUp: catchUp,                                         // V4.122 — every edit the server has, now
      keepBefore: keepBefore,                                   // V4.122 — a copy of the paper before part of it is replaced
      logRead: logDocs.length,                                  // edits read from the log at open
      logNew: logNew,                                           // …of which not yet in the saved state
      disconnect: disconnect,
    };
  }

  /* ── Public surface ── */
  window.PaperYjs = {
    ensureYjs: ensureYjs,
    useYjs: useYjs,
    connect: connect,
    colorForUid: colorForUid,
    /* V4.119 — the paper map's top-level keys */
    STRUCTURE: STRUCTURE,
    structureUpdate: structureUpdate,
    missingStructure: missingStructure,
    ensureStructure: ensureStructure,
    ensureStructureIn: ensureStructureIn,
    YJS_URL: YJS_URL,
    JOB_URL: JOB_URL,
    TIMING: TIMING,
    /* Exposed for tests / Phase D snapshot UI */
    bytesToB64: bytesToB64,
    b64ToBytes: b64ToBytes,
  };
})();
