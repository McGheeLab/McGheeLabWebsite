/* paper-versions.js — V4.121 — the Versions panel of the paper builder.
 *
 * Plan: CodeLog/ClaudesPlan/V4.121_paper_versions.md.
 *
 * A version is written by the server job (functions/paper-version-write.js)
 * each time folding a paper's edits changed its content, and when an author
 * asks. This panel lists them, shows what changed between any two (or between
 * one and the draft on this page), names who changed which paragraph, and lets
 * an author name the present state. The snapshots made before V4.121 (whole
 * saved states, papers/{id}/snapshots) are listed under "Earlier snapshots"
 * and open in the same views.
 *
 * V4.122 — an author can put back a paragraph, a section, a library or the
 * whole paper as a version (or an earlier snapshot) had it: "Restore from
 * this…" compares the version with the current draft and offers a button
 * beside each thing that differs. The work is done by rm/js/paper-restore.js
 * (an ordinary edit, with a copy of the paper kept first); this file asks,
 * shows what would change, and reports. Plan: CodeLog/ClaudesPlan/V4.122_paper_restore.md.
 *
 * It takes a SESSION and touches nothing else of the page that opened it, so
 * the lab notebook can open the same panel later:
 *   { paperId, title, conn,                 the PaperYjs connection (conn.Y, conn.yDoc, conn.requestJob)
 *     db, serverTimestamp(),                Firestore (compat) and its timestamp sentinel
 *     uid, canEdit, isAdmin,
 *     name,                                 the person's name, shown to a co-author who tries to restore at the same moment
 *     legacy: { save(name, note) → Promise },   a whole-state snapshot, the way a version was saved before V4.121
 *     afterRestore()                        the page redraws what a restore changed
 *   }
 * Needs window.PaperVersionCore (comparison) and window.PaperExportBundle (serialize); window.PaperRestore to restore.
 *
 * Firebase cost
 *   opening:        1 query, 30 versions at most (not a listener); "Older" reads 30 more
 *   one comparison: 1 read per section (and library) whose hash differs between the two sides, each side;
 *                   kept in memory while the panel is open
 *   earlier snapshots: read only when asked for, 20 at most; each is a whole saved state (up to 1 MB)
 *   one restore:    the version's content for the part restored (1 read per section not already read; all of them
 *                   for the whole paper), then what paper-restore.js lists; the list of versions is read again after
 *   closed:         0
 *
 * Public: window.PaperVersions.open(session) → { close() }
 */
(function () {
  'use strict';

  var PAGE = 30;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(label, cls, onClick) {
    var b = el('button', 'btn btn-sm ' + (cls || ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function when(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); }
  }
  function millis(v) { return !v ? 0 : (typeof v === 'number' ? v : (v.toMillis ? v.toMillis() : (v.toDate ? v.toDate().getTime() : 0))); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function hex(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; }
  /* The same hash the server gives a section: SHA-256 of its canonical JSON, 32 hex characters. */
  function sha(str) {
    if (!(window.crypto && window.crypto.subtle && window.TextEncoder)) return Promise.resolve('');
    return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (d) { return hex(d).slice(0, 32); }, function () { return ''; });
  }

  function open(session) {
    var Core = window.PaperVersionCore, Bundle = window.PaperExportBundle;
    var paperRef = session.db.collection('papers').doc(session.paperId);
    var S = {
      versions: [],            // newest first
      loaded: false,           // the first read of the list has answered
      more: false,             // older ones may exist
      refused: false,          // reading versions is not allowed yet (the rules are not deployed)
      error: '',
      snapshots: null,         // earlier snapshots, once asked for
      blobs: {},               // hash → parsed content
      sel: { type: 'draft' },  // what is shown
      base: 'prev',            // what it is compared with: 'prev' | 'draft' | 'named' | 'seen' | number
      mode: 'changes',         // 'changes' | 'text'
      busy: '', notice: '', saving: false, renaming: false,
      restoring: false,        // "Restore from this…" is on: the selection is compared with the draft, with buttons
      work: false,             // a restore is being asked about or carried out
      scrollTo: 0,             // where the detail was scrolled to before it was redrawn after a restore
      seen: 0, token: 0,
    };
    var seenKey = 'rm-paper-versions-seen:' + session.paperId;
    try { S.seen = parseInt(window.localStorage.getItem(seenKey), 10) || 0; } catch (e) {}

    /* ── the frame ── */
    var overlay = el('div', 'pver-overlay');
    var panel = el('div', 'pver-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'Versions');
    var head = el('div', 'pver-head');
    var title = el('div', 'pver-title', 'Versions');
    var sub = el('div', 'pver-sub', session.title || '');
    var headText = el('div', 'pver-headtext'); headText.appendChild(title); headText.appendChild(sub);
    var headBtns = el('div', 'pver-headbtns');
    var saveBtn = button('Save version', 'btn-primary pver-save', function () { S.saving = !S.saving; S.notice = ''; drawForm(); drawNotice(); });
    var closeBtn = button('Close', 'pver-close', close);
    if (session.canEdit) headBtns.appendChild(saveBtn);
    headBtns.appendChild(closeBtn);
    head.appendChild(headText); head.appendChild(headBtns);
    var formHost = el('div', 'pver-formhost');
    var noticeEl = el('div', 'pver-notice');
    var formSlot = el('div', 'pver-formslot');
    formHost.appendChild(noticeEl); formHost.appendChild(formSlot);
    var body = el('div', 'pver-body');
    var listEl = el('div', 'pver-list');
    var detailEl = el('div', 'pver-detail');
    body.appendChild(listEl); body.appendChild(detailEl);
    panel.appendChild(head); panel.appendChild(formHost); panel.appendChild(body);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    overlay.addEventListener('mousedown', function (ev) { if (ev.target === overlay) close(); });
    function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } }
    document.addEventListener('keydown', onKey, true);
    var closed = false;
    function close() {
      if (closed) return;
      if (S.work === 'running') { S.notice = 'A restore is being carried out. This closes when it has finished.'; drawNotice(); return; }
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      if (S.versions.length) { try { window.localStorage.setItem(seenKey, String(S.versions[0].n)); } catch (e) {} }
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (session.onClose) { try { session.onClose(); } catch (e) {} }
    }

    /* ── reading ── */
    function loadVersions(after) {
      var q = paperRef.collection('versions').orderBy('n', 'desc').limit(PAGE);
      if (after) q = q.startAfter(after);
      return q.get().then(function (snap) {
        var rows = snap.docs.map(function (d) { return d.data(); });
        S.versions = after ? S.versions.concat(rows) : rows;
        S.more = rows.length === PAGE;
        S.refused = false;
      }, function (err) {
        if (err && err.code === 'permission-denied') S.refused = true;
        else S.error = 'The versions could not be read: ' + ((err && err.message) || err);
      });
    }
    function loadBlobs(hashes) {
      var need = hashes.filter(function (h, i) { return h && S.blobs[h] === undefined && hashes.indexOf(h) === i; });
      return Promise.all(need.map(function (h) {
        return paperRef.collection('versionBlobs').doc(h).get().then(function (d) {
          if (!d.exists) throw new Error('part of this version is missing (' + h.slice(0, 8) + ')');
          S.blobs[h] = JSON.parse(d.data().json);
        });
      }));
    }
    function loadSnapshots() {
      return paperRef.collection('snapshots').orderBy('takenAt', 'desc').limit(20).get().then(function (snap) {
        S.snapshots = snap.docs.map(function (d) { var x = d.data(); x.__id = d.id; return x; });
      }, function (err) { S.snapshots = []; S.error = 'The earlier snapshots could not be read: ' + ((err && err.message) || err); });
    }
    function byN(n) { for (var i = 0; i < S.versions.length; i++) if (S.versions[i].n === n) return S.versions[i]; return null; }

    /* A side of a comparison, as content. A version: only the sections asked for are fetched; the rest stay "light". */
    function draftContent() { return Bundle.serialize(session.conn); }
    function snapshotContent(snap) {
      var Y = session.conn.Y, d = new Y.Doc();
      try { Y.applyUpdate(d, window.PaperYjs.b64ToBytes(snap.stateBase64)); return Bundle.serialize({ Y: Y, yDoc: d }); }
      finally { d.destroy(); }
    }
    function sideOf(x) {
      if (x.type === 'version') return { v: x.v, full: null };
      if (x.type === 'snapshot') return { v: null, full: snapshotContent(x.snap) };
      return { v: null, full: draftContent() };
    }
    /* Two sides → two contents ready for Core.compare. */
    function pair(a, b) {
      var A = sideOf(a), B = sideOf(b);
      if (A.v && B.v) {
        var ha = Object.create(null), hb = Object.create(null);
        A.v.sections.forEach(function (s) { ha[s.hash] = 1; });
        B.v.sections.forEach(function (s) { hb[s.hash] = 1; });
        var want = A.v.sections.filter(function (s) { return !hb[s.hash]; }).map(function (s) { return s.hash; })
          .concat(B.v.sections.filter(function (s) { return !ha[s.hash]; }).map(function (s) { return s.hash; }));
        Core.LIBS.forEach(function (k) { if (A.v.libs[k] !== B.v.libs[k]) { want.push(A.v.libs[k]); want.push(B.v.libs[k]); } });
        return loadBlobs(want).then(function () { return [fromV(A.v, want), fromV(B.v, want)]; });
      }
      if (!A.v && !B.v) return Promise.resolve([A.full, B.full]);
      // one stored version, one full content (the draft, or an earlier snapshot): hash the full one's sections as the server would
      var V = A.v || B.v, F = A.v ? B.full : A.full;
      var secs = F.sections || [];
      return Promise.all(secs.map(function (s) { return sha(Core.canonical(s)); }).concat(Core.LIBS.map(function (k) { return sha(Core.canonical(F[k] || [])); }))).then(function (hs) {
        var want = [], same = Object.create(null), fc = { title: F.title, sections: [] };
        var vById = Object.create(null), twice = false;
        V.sections.forEach(function (s) { if (vById[s.id]) twice = true; vById[s.id] = s; });
        secs.forEach(function (s, i) {
          var vs = vById[s.id];
          // (a section id that occurs twice cannot be matched by id: then every section is fetched and compared in full)
          if (!twice && vs && hs[i] && vs.hash === hs[i]) { same[vs.hash] = 1; fc.sections.push(Core.light(vs)); }
          else fc.sections.push(s);
        });
        V.sections.forEach(function (s) { if (!same[s.hash]) want.push(s.hash); });
        Core.LIBS.forEach(function (k, i) {
          var h = hs[secs.length + i];
          if (h && V.libs[k] === h) return;       // the same on both sides: leave it out of both
          fc[k] = F[k] || [];
          want.push(V.libs[k]);
        });
        return loadBlobs(want).then(function () {
          var vc = fromV(V, want);
          return A.v ? [vc, fc] : [fc, vc];
        });
      });
    }
    function fromV(v, want) {
      var b = {};
      want.forEach(function (h) { if (S.blobs[h] !== undefined) b[h] = S.blobs[h]; });
      return Core.fromVersion(v, b);
    }
    function fullOf(x) {
      if (x.type !== 'version') return Promise.resolve(sideOf(x).full);
      var all = x.v.sections.map(function (s) { return s.hash; }).concat(Core.LIBS.map(function (k) { return x.v.libs[k]; }));
      return loadBlobs(all).then(function () { return fromV(x.v, all); });
    }

    /* ── what is compared with what ── */
    function newestN() { return S.versions.length ? S.versions[0].n : 0; }
    function baseFor(sel) {
      // → { x: side | null, label }   null: there is nothing earlier
      var n = sel.type === 'version' ? sel.v.n : (sel.type === 'draft' ? newestN() + 1 : 0);
      if (sel.type === 'snapshot' || (S.restoring && sel.type === 'version')) return { x: { type: 'draft' }, label: 'the current draft', forward: true };
      if (typeof S.base === 'number') { var p = byN(S.base); if (p) return { x: { type: 'version', v: p }, label: nameOf(p) }; }
      if (S.base === 'draft' && sel.type === 'version') return { x: { type: 'draft' }, label: 'the current draft', forward: true };
      if (S.base === 'named') { for (var i = 0; i < S.versions.length; i++) if (S.versions[i].n < n && S.versions[i].kind === 'named') return { x: { type: 'version', v: S.versions[i] }, label: nameOf(S.versions[i]) }; }
      if (S.base === 'seen' && S.seen && S.seen < n) { var sv = byN(S.seen); if (sv) return { x: { type: 'version', v: sv }, label: nameOf(sv) + ' (when you last looked)' }; }
      for (var j = 0; j < S.versions.length; j++) if (S.versions[j].n < n) return { x: { type: 'version', v: S.versions[j] }, label: nameOf(S.versions[j]) };
      return { x: null, label: '' };
    }
    function nameOf(v) { return 'version ' + v.n + (v.label ? ' “' + v.label + '”' : ''); }
    function whoOf(v) {
      var seen = Object.create(null), out = [];
      var take = function (list) { (list || []).forEach(function (e) { (e.by || []).forEach(function (u) { if (!seen[u]) { seen[u] = 1; out.push((v.names || {})[u] || 'someone'); } }); }); };
      var c = v.changes || {};
      take(c.list); take(c.secs); take(c.libs); if (c.title) take([c.title]);
      if (c.by) take([{ by: c.by }]);                 // the first version names everyone whose edits it holds
      return out;
    }
    /* For each block, the people credited with it by the versions in (from, to]. */
    function creditBetween(fromN, toN) {
      var by = Object.create(null);
      S.versions.forEach(function (v) {
        if (v.n <= fromN || v.n > toN) return;
        ((v.changes || {}).list || []).forEach(function (e) {
          (e.by || []).forEach(function (u) { var name = (v.names || {})[u] || 'someone'; (by[e.b] = by[e.b] || []); if (by[e.b].indexOf(name) < 0) by[e.b].push(name); });
        });
      });
      return by;
    }

    /* ── drawing ── */
    /* The list and the detail are redrawn whenever something is read. The two forms (Save version, Rename) are
     * NOT: a list that finishes loading while someone is typing a name must not hand them an empty field. */
    function draw() {
      drawNotice(); drawList();
      if (!S.renaming || !detailEl.querySelector('.pver-form-inline')) drawDetail();
    }
    function drawNotice() {
      noticeEl.textContent = S.notice || '';
      noticeEl.hidden = !S.notice;
      formHost.hidden = !(S.notice || S.saving);
    }
    function drawForm() {
      formSlot.innerHTML = '';
      saveBtn.textContent = S.saving ? 'Cancel' : 'Save version';
      if (!S.saving) return;
      var f = el('form', 'pver-form');
      var name = el('input', 'pver-input'); name.type = 'text'; name.maxLength = 120; name.placeholder = 'A name for this version, for example “Sent to Maria”'; name.required = true;
      var note = el('textarea', 'pver-input pver-note'); note.maxLength = 1000; note.rows = 2; note.placeholder = 'A note (optional)';
      var go = el('button', 'btn btn-sm btn-primary', 'Save'); go.type = 'submit';
      var hint = el('span', 'pver-hint', 'Saves the manuscript as it is now, with everything typed so far.');
      f.appendChild(name); f.appendChild(note); f.appendChild(go); f.appendChild(hint);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var label = name.value.trim();
        if (!label) { name.focus(); return; }
        go.disabled = true; go.textContent = 'Saving…';
        saveVersion(label, note.value.trim()).then(function (msg) { S.saving = false; S.notice = msg; drawForm(); draw(); });
      });
      formSlot.appendChild(f);
      setTimeout(function () { try { name.focus(); } catch (e) {} }, 0);
    }
    function saveVersion(label, note) {
      var conn = session.conn;
      var ask = (conn && typeof conn.requestJob === 'function') ? conn.requestJob('now', { version: { label: label, note: note } }) : Promise.resolve(null);
      return Promise.resolve(ask).then(function (r) {
        var j = r && r.json;
        if (j && j.version && j.version.n) {
          return loadVersions().then(function () {
            var v = byN(j.version.n);
            if (v) { S.sel = { type: 'version', v: v }; S.base = 'prev'; }
            return 'Saved as version ' + j.version.n + '.' + (S.refused ? ' It will be listed here once the lab cloud has been updated to show versions.' : '');
          });
        }
        if (j && (j.skipped === 'locked')) return 'The lab cloud is busy with this manuscript. Try again in a minute.';
        if (r && r.status === 403) return 'Only an author of this manuscript can save a version.';
        // The job is not there, or has not been updated to keep versions: save a snapshot the way it was done before.
        if (!session.legacy || !session.legacy.save) return 'The version could not be saved.';
        return Promise.resolve().then(function () { return session.legacy.save(label, note); }).then(function () {
          S.snapshots = null;
          return 'Saved as a snapshot. The lab cloud is not keeping versions for this manuscript yet, so it is listed under Earlier snapshots.';
        }, function (err) { return 'The version could not be saved: ' + ((err && err.message) || err); });
      }, function (err) { return 'The version could not be saved: ' + ((err && err.message) || err); });
    }

    function row(cls, selected, onClick) {
      var r = el('button', 'pver-row ' + cls + (selected ? ' pver-row-on' : ''));
      r.type = 'button';
      r.addEventListener('click', onClick);
      return r;
    }
    function drawList() {
      listEl.innerHTML = '';
      var d = row('pver-row-draft', S.sel.type === 'draft', function () { if (S.work) return; S.sel = { type: 'draft' }; S.base = 'prev'; S.renaming = false; S.restoring = false; draw(); });
      d.appendChild(el('div', 'pver-row-name', 'The current draft'));
      d.appendChild(el('div', 'pver-row-meta', 'What is on this page now'));
      listEl.appendChild(d);
      if (S.refused) listEl.appendChild(el('div', 'pver-listnote', 'Versions will appear here once the lab cloud has been updated to keep them. Earlier snapshots are below.'));
      else if (!S.loaded) listEl.appendChild(el('div', 'pver-listnote pver-loading', 'Reading the versions…'));
      else if (!S.versions.length && !S.error) listEl.appendChild(el('div', 'pver-listnote', 'No versions yet. One is kept automatically after you write and leave the page; Save version names one now.'));
      if (S.error) listEl.appendChild(el('div', 'pver-listnote pver-err', S.error));
      S.versions.forEach(function (v) {
        var r = row('pver-row-' + v.kind, S.sel.type === 'version' && S.sel.v.n === v.n, function () { if (S.work) return; S.sel = { type: 'version', v: v }; S.base = 'prev'; S.renaming = false; S.restoring = false; draw(); });
        var kind = v.kind === 'named' ? (v.label || 'Named') : (v.kind === 'compiled' ? 'Compiled' + (v.label ? ': ' + v.label : '') : (v.label || 'Automatic'));
        var nameEl = el('div', 'pver-row-name', kind);
        if (v.n > S.seen && S.seen) nameEl.appendChild(el('span', 'pver-new', 'new'));
        r.appendChild(nameEl);
        var who = v.kind === 'auto' ? whoOf(v) : (v.askedBy ? [(v.names || {})[v.askedBy] || 'someone'] : []);
        r.appendChild(el('div', 'pver-row-meta', 'Version ' + v.n + ' · ' + when(v.atMs || millis(v.at)) + (who.length ? ' · ' + who.join(', ') : '')));
        var c = v.changes || {};
        var bits = [];
        if (v.compiles && v.compiles.length) bits.push('PDF compiled');
        if (c.first) bits.push('first version, ' + plural(v.words || 0, 'word'));
        else {
          if (c.changed) bits.push(c.changed + ' changed');
          if (c.added) bits.push(c.added + ' added');
          if (c.removed) bits.push(c.removed + ' removed');
          if (c.moved) bits.push(c.moved + ' moved');
          if (c.words) bits.push((c.words > 0 ? '+' : '−') + Math.abs(c.words) + ' words');
          if (!bits.length || (bits.length === 1 && bits[0] === 'PDF compiled')) bits.push('nothing changed in the text');
        }
        r.appendChild(el('div', 'pver-row-sum', bits.join(', ')));
        if (v.flag === 'shrunk') r.appendChild(el('div', 'pver-row-flag', 'Much smaller than the version before'));
        listEl.appendChild(r);
      });
      if (S.more) listEl.appendChild(button('Older versions', 'pver-older', function () {
        loadVersions(S.versions[S.versions.length - 1].n).then(draw);
      }));
      var snapHead = el('div', 'pver-listhead', 'Earlier snapshots');
      listEl.appendChild(snapHead);
      if (S.snapshots === null) {
        listEl.appendChild(button('Show earlier snapshots', 'pver-older', function () { S.busy = 'snaps'; draw(); loadSnapshots().then(function () { S.busy = ''; draw(); }); }));
        listEl.appendChild(el('div', 'pver-listnote', S.busy === 'snaps' ? 'Reading…' : 'Saved by hand before versions were kept automatically. Each is a whole copy of the manuscript, so they are read only when asked for.'));
      } else if (!S.snapshots.length) {
        listEl.appendChild(el('div', 'pver-listnote', 'None.'));
      } else {
        S.snapshots.forEach(function (sn) {
          var r = row('pver-row-snap', S.sel.type === 'snapshot' && S.sel.snap.__id === sn.__id, function () { if (S.work) return; S.sel = { type: 'snapshot', snap: sn }; S.renaming = false; S.restoring = false; draw(); });
          r.appendChild(el('div', 'pver-row-name', sn.name || '(unnamed)'));
          r.appendChild(el('div', 'pver-row-meta', when(millis(sn.takenAt)) + (sn.message ? ' · ' + sn.message : '')));
          listEl.appendChild(r);
        });
      }
    }

    function drawDetail() {
      var my = ++S.token;
      detailEl.innerHTML = '';
      var sel = S.sel;
      var top = el('div', 'pver-dtop');
      var h = el('div', 'pver-dname', sel.type === 'draft' ? 'The current draft' : (sel.type === 'snapshot' ? (sel.snap.name || 'Snapshot') : 'Version ' + sel.v.n + (sel.v.label ? ' · ' + sel.v.label : '')));
      top.appendChild(h);
      if (sel.type === 'version') {
        var v = sel.v;
        var asker = (v.names || {})[v.askedBy] || 'an author';
        var how = v.kind === 'auto' ? 'kept automatically' : (v.kind === 'compiled' ? 'taken when a PDF was compiled'
          : (v.kind === 'before' ? 'kept before ' + asker + ' replaced part of the manuscript' : (v.kind === 'restored' ? 'kept after ' + asker + ' put part of the manuscript back' : 'saved by ' + asker)));
        var meta = when(v.atMs || millis(v.at)) + ' · ' + how + ' · ' + plural(v.words || 0, 'word');
        top.appendChild(el('div', 'pver-dmeta', meta));
        if (v.note) top.appendChild(el('div', 'pver-dnote', v.note));
        if (v.compiles && v.compiles.length) top.appendChild(el('div', 'pver-dmeta', 'A PDF was compiled from the manuscript as it stood here' + (v.compiles.length > 1 ? ' (' + v.compiles.length + ' times).' : '.')));
        if (v.changes && v.changes.gap) top.appendChild(el('div', 'pver-hint', 'Part of what changed here was saved by a run that was cut short, so some changes carry no name.'));
        if (v.flag === 'shrunk') {
          var warn = el('div', 'pver-warn', 'This version is much smaller than the one before it and shares none of its sections. If that was not intended, the version before it holds the manuscript as it was, and the manuscript can be put back from it. ');
          var before = typeof v.prev === 'number' ? byN(v.prev) : null;
          if (before) warn.appendChild(button('Open version ' + before.n, 'pver-openprev', function () { if (S.work) return; S.sel = { type: 'version', v: before }; S.base = 'prev'; S.renaming = false; S.restoring = false; draw(); }));
          top.appendChild(warn);
        }
      } else if (sel.type === 'snapshot') {
        top.appendChild(el('div', 'pver-dmeta', when(millis(sel.snap.takenAt)) + ' · a whole copy of the manuscript, saved by hand' + (sel.snap.message ? ' · ' + sel.snap.message : '')));
      }
      detailEl.appendChild(top);

      /* controls */
      var canRestore = sel.type !== 'draft' && session.canEdit && !!window.PaperRestore;
      if (!canRestore) S.restoring = false;
      if (S.restoring) S.mode = 'changes';        // restoring is done from the list of what differs
      var bar = el('div', 'pver-bar');
      var modes = el('div', 'pver-modes');
      [['changes', 'Changes'], ['text', 'Text']].forEach(function (m) {
        var b = button(m[1], 'pver-mode' + (S.mode === m[0] ? ' pver-mode-on' : ''), function () { S.mode = m[0]; draw(); });
        b.setAttribute('aria-pressed', S.mode === m[0] ? 'true' : 'false');
        modes.appendChild(b);
      });
      if (!S.restoring) bar.appendChild(modes);      // (restoring is done from the list of what differs: there is no Text view of it)
      if (S.mode === 'changes' && sel.type !== 'snapshot' && !S.restoring) {
        var lab = el('label', 'pver-with', 'Compared with ');
        var pick = el('select', 'pver-select');
        var add = function (val, text) { var o = el('option', '', text); o.value = String(val); if (String(S.base) === String(val)) o.selected = true; pick.appendChild(o); };
        add('prev', sel.type === 'draft' ? 'the newest version' : 'the version before');
        if (sel.type === 'version') add('draft', 'the current draft');
        add('named', 'the last named version');
        if (S.seen) add('seen', 'when I last looked (version ' + S.seen + ')');
        var selN = sel.type === 'version' ? sel.v.n : newestN() + 1;
        S.versions.forEach(function (x) { if (x.n < selN) add(x.n, nameOf(x) + ' · ' + when(x.atMs || millis(x.at))); });
        pick.addEventListener('change', function () { S.base = /^\d+$/.test(pick.value) ? parseInt(pick.value, 10) : pick.value; draw(); });
        lab.appendChild(pick);
        bar.appendChild(lab);
      }
      if (sel.type === 'version' && session.canEdit && !S.refused && !S.restoring) bar.appendChild(button(S.renaming ? 'Cancel' : 'Rename', 'pver-rename', function () { S.renaming = !S.renaming; drawNotice(); drawList(); drawDetail(); }));
      if (canRestore) {
        bar.appendChild(button(S.restoring ? 'Done restoring' : 'Restore from this…', 'pver-restore' + (S.restoring ? ' pver-mode-on' : ''), function () {
          if (S.work) return;
          S.restoring = !S.restoring; S.renaming = false; S.notice = '';
          draw();
        }));
      }
      detailEl.appendChild(bar);
      if (S.renaming && sel.type === 'version') detailEl.appendChild(renameForm(sel.v));
      var R = null;
      if (S.restoring) {
        R = restorer(sel);
        var rbox = el('div', 'pver-rbox');
        rbox.appendChild(el('div', 'pver-rbox-text', 'Below is everything that differs between ' + R.source + ' and the manuscript as it is now. ' +
          'Put back one paragraph, one section, or the whole manuscript. The manuscript as it is now is kept as a version first, so a restore can itself be undone.'));
        var whole = el('div', 'pver-rbox-row');
        whole.appendChild(R.button({ kind: 'paper' }, 'the whole manuscript', 'Put the whole manuscript back', whole));
        rbox.appendChild(whole);
        detailEl.appendChild(rbox);
      }

      var out = el('div', 'pver-out');
      out.appendChild(el('div', 'pver-wait', 'Reading…'));
      detailEl.appendChild(out);

      var job;
      if (S.mode === 'text') job = fullOf(sel).then(function (c) { return function () { drawText(out, c); }; });
      else {
        var b = baseFor(sel);
        if (!b.x && S.more && S.versions.length) {
          // the version before this one is on the next page of the list: read that page, then draw again
          loadVersions(S.versions[S.versions.length - 1].n).then(function () { if (my === S.token && !closed) draw(); });
          return;
        }
        if (!b.x) job = fullOf(sel).then(function (c) { return function () { out.appendChild(el('div', 'pver-sumline', 'There is no earlier version to compare with. This is the text.')); drawText(out, c, true); }; });
        else {
          // changes always read from the earlier one to the later one
          var older = b.forward ? sel : b.x, newer = b.forward ? b.x : sel;
          var fromN = older.type === 'version' ? older.v.n : 0, toN = newer.type === 'version' ? newer.v.n : (newer.type === 'draft' ? newestN() : 0);
          var lead = b.forward ? 'What has changed since this ' + (sel.type === 'snapshot' ? 'snapshot' : 'version') + ', in the current draft'
            : 'What changed from ' + b.label + ' to ' + (sel.type === 'draft' ? 'the current draft' : 'this version');
          job = pair(older, newer).then(function (cc) {
            var result = Core.compare(cc[0], cc[1]);
            return function () { drawChanges(out, result, lead, older.type === 'version' && newer.type !== 'snapshot' ? creditBetween(fromN, toN) : {}, newer.type === 'draft' && toN > 0, b.forward ? R : null); };
          });
        }
      }
      job.then(function (paint) {
        if (my !== S.token || closed) return;
        out.innerHTML = ''; paint();
        if (S.scrollTo) { detailEl.scrollTop = S.scrollTo; S.scrollTo = 0; }
      },
        function (err) { if (my !== S.token || closed) return; out.innerHTML = ''; out.appendChild(el('div', 'pver-err', 'This could not be shown: ' + ((err && err.message) || err))); });
    }

    function renameForm(v) {
      var f = el('form', 'pver-form pver-form-inline');
      var name = el('input', 'pver-input'); name.type = 'text'; name.maxLength = 120; name.value = v.label || ''; name.placeholder = 'Name';
      var note = el('textarea', 'pver-input pver-note'); note.maxLength = 1000; note.rows = 2; note.value = v.note || ''; note.placeholder = 'Note';
      var go = el('button', 'btn btn-sm btn-primary', 'Save name'); go.type = 'submit';
      var msg = el('span', 'pver-hint', '');
      f.appendChild(name); f.appendChild(note); f.appendChild(go); f.appendChild(msg);
      f.addEventListener('submit', function (ev) {
        ev.preventDefault();
        go.disabled = true;
        var patch = { label: name.value.trim().slice(0, 120), note: note.value.trim().slice(0, 1000), labelBy: session.uid, labelAt: session.serverTimestamp() };
        paperRef.collection('versions').doc(String(v.n).padStart(6, '0')).update(patch).then(function () {
          v.label = patch.label; v.note = patch.note; S.renaming = false; draw();   // (no form on the page now, so the detail is redrawn)
        }, function (err) { go.disabled = false; msg.textContent = 'Not saved: ' + ((err && err.message) || err); });
      });
      return f;
    }
    /* ── restoring (V4.122) ── */
    function clipName(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
    /* The version's content for what is being put back: that part in full, the rest by its index. */
    function targetFor(sel, scope) {
      if (sel.type === 'snapshot') return Promise.resolve(snapshotContent(sel.snap));
      var v = sel.v;
      if (scope.kind === 'paper') return fullOf(sel);
      var want = Core.LIBS.map(function (k) { return (v.libs || {})[k]; });       // (small, and usually one shared blob)
      if (scope.kind !== 'lib') {
        (v.sections || []).forEach(function (s) {
          var hit = scope.kind === 'section' ? s.id === scope.id
            : (s.blocks || []).some(function (b) { return String(Array.isArray(b) ? b[0] : b.i) === String(scope.id); });
          if (hit) want.push(s.hash);
        });
      }
      return loadBlobs(want).then(function () { return fromV(v, want); });
    }
    /* What a restore would do, in words, from paper-restore.js's report. */
    function inWords(rep, scope) {
      var bits = [], b = rep.blocks, sc = rep.sections;
      if (scope.kind === 'block') return b.inserted.length ? 'It goes back into its section, where it was.' : 'Its content goes back to how it was. Where it sits in the manuscript does not change.';
      if (sc.inserted.length) bits.push(sc.inserted.length === 1 ? 'a section comes back' : sc.inserted.length + ' sections come back');
      if (sc.removed.length) bits.push(sc.removed.length === 1 ? 'a section added since is removed' : sc.removed.length + ' sections added since are removed');
      if (b.patched.length) bits.push(plural(b.patched.length, 'paragraph') + (b.patched.length === 1 ? ' changes' : ' change'));
      if (b.inserted.length) bits.push(b.inserted.length + (b.inserted.length === 1 ? ' comes back' : ' come back'));
      if (b.removed.length) bits.push(b.removed.length + ' added since ' + (b.removed.length === 1 ? 'is' : 'are') + ' removed');
      if (b.moved.length) bits.push(b.moved.length + (b.moved.length === 1 ? ' goes' : ' go') + ' back to where ' + (b.moved.length === 1 ? 'it was' : 'they were'));
      if (sc.patched.length && scope.kind !== 'lib') bits.push(sc.patched.length === 1 ? 'a section’s name or status changes back' : sc.patched.length + ' sections’ names or statuses change back');
      if (rep.title) bits.push('the title changes back');
      rep.libs.forEach(function (k) { bits.push((Core.LIB_LABEL[k] || k).toLowerCase() + ' change back'); });
      if (!bits.length) return '';
      var text = bits.join(', ') + '.';
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
    /* The buttons of one selection, and what happens when one is pressed. */
    function restorer(sel) {
      var PR = window.PaperRestore;
      var source = sel.type === 'snapshot' ? 'the snapshot “' + clipName(sel.snap.name || 'unnamed', 40) + '”' : 'version ' + sel.v.n;
      var open = null;                    // the one question on the page
      function shut() { if (open && open.parentNode) open.parentNode.removeChild(open); open = null; }
      function ask(scope, what, host) {
        if (S.work) return;
        shut();
        S.work = 'asking';
        if (S.notice) { S.notice = ''; drawNotice(); }       // what the last restore said is not about this one
        var box = el('div', 'pver-confirm pver-ask');
        var text = el('div', 'pver-confirm-text', 'Reading ' + source + '…');
        box.appendChild(text);
        host.appendChild(box);
        open = box;
        var stopAsking = function (message) { S.work = false; text.textContent = message; box.appendChild(button('Close', '', shut)); };
        // (inside a promise: an earlier snapshot that cannot be read throws at once, and must end as a message here)
        Promise.resolve().then(function () { return targetFor(sel, scope); }).then(function (target) {
          if (closed || open !== box) { S.work = false; return; }
          var rep;
          try { rep = PR.preview(session.conn, target, scope); }
          catch (err) {
            stopAsking(err && err.code === 'section-gone' ? 'The section this was in is no longer in the manuscript. Put the section back instead.'
              : 'This cannot be put back from here (' + ((err && err.message) || err) + ').');
            return;
          }
          if (!rep.changed) { stopAsking('This already reads as it did in ' + source + ': there is nothing to put back.'); return; }
          if (!rep.equal) { stopAsking('This could not be put back exactly as it was, so it is not offered. Tell Alex which version and which part.'); return; }
          var no = PR.refusal(session, rep);
          if (no) { stopAsking(no.message); return; }
          S.work = false;
          /* A paragraph that is removed, or that changes place (it is taken out and built again), takes with it
           * whatever a co-author types into it before this reaches their page. Someone visibly in one stops the
           * restore; someone working offline cannot be seen, so it is said. */
          var rebuilt = rep.blocks.moved.length + rep.blocks.removed.length;
          text.textContent = 'Put ' + what + ' back as it was in ' + source + '? ' + inWords(rep, scope) +
            ' The manuscript as it is now is kept as a version first.' +
            (rebuilt ? ' If a co-author is working offline in ' + (rebuilt === 1 ? 'the paragraph that is removed or moved' : 'one of the paragraphs that are removed or moved') +
              ', what they type there will not be kept when they reconnect.' : '');
          var go = button('Put it back', 'btn-primary pver-go', function () {
            if (S.work) return;
            S.work = 'running';
            go.disabled = true; cancel.disabled = true;
            PR.run(session, { target: target, scope: scope, what: what, source: source, onStep: function (t) { text.textContent = t; } }).then(function (res) {
              S.work = false;
              S.notice = res.message;
              if (!res.ok) { text.textContent = res.message; go.remove(); cancel.textContent = 'Close'; cancel.disabled = false; drawNotice(); return; }
              open = null;
              S.scrollTo = detailEl.scrollTop;
              draw();
              // the copy kept first belongs in the list now; the version named for the restore, when the job has written it
              var again = function () { return loadVersions().then(function () { if (!closed) drawList(); }); };
              again().then(function () {
                if (res.after) Promise.race([res.after, new Promise(function (r) { setTimeout(r, 8000); })]).then(again);
              });
            });
          });
          var cancel = button('Cancel', 'pver-cancel', shut);
          box.appendChild(go); box.appendChild(cancel);
          try { go.focus(); } catch (e) {}
        }, function (err) {
          if (open !== box) { S.work = false; return; }
          stopAsking('The version could not be read: ' + ((err && err.message) || err));
        });
      }
      return {
        source: source,
        /* A small button that asks, with the question shown in `host` (the row the button is in). */
        button: function (scope, what, label, host) {
          return button(label, 'pver-rbtn', function (ev) { if (ev) ev.stopPropagation(); ask(scope, what, host); });
        },
      };
    }

    /* ── the text of one version ── */
    function blockLine(b) {
      var body = b.body || '';
      var cap = b.attrs && Core.plain(b.attrs.caption);
      if (b.kind === 'figure') return '[Figure] ' + (cap || body);
      if (b.kind === 'table') return '[Table] ' + (cap || body);
      if (b.kind === 'equation') return '[Equation] ' + (Core.plain(b.attrs && b.attrs.latex) || body);
      return body;
    }
    function drawText(out, c, quiet) {
      if (!quiet && c.title) out.appendChild(el('div', 'pver-ttitle', c.title));
      (c.sections || []).forEach(function (s) {
        var box = el('div', 'pver-sec');
        box.appendChild(el('div', 'pver-sec-name', s.label || s.kind || 'Section'));
        (s.children || []).forEach(function (b) {
          var p = el('div', 'pver-blk pver-kind-' + (b.kind || 'paragraph'), blockLine(b));
          if (!p.textContent) p.appendChild(el('span', 'pver-empty', '(empty)'));
          box.appendChild(p);
        });
        out.appendChild(box);
      });
      if (!(c.sections || []).length) out.appendChild(el('div', 'pver-sumline', 'This version has no sections.'));
    }

    /* ── the changes between two ── */
    function runsInto(host, runs) {
      runs.forEach(function (r) {
        if (r.t === 'eq') host.appendChild(document.createTextNode(r.s));
        else host.appendChild(el(r.t === 'ins' ? 'ins' : 'del', r.t === 'ins' ? 'pver-ins' : 'pver-del', r.s));
      });
    }
    var KIND_WORD = { paragraph: 'a paragraph', figure: 'a figure', table: 'a table', equation: 'an equation', subheading: 'a subheading', list: 'a list' };
    var LIB_WHAT = { equation_library: 'the equations', value_library: 'the values', figure_unplaced: 'the figures not yet placed', table_unplaced: 'the tables not yet placed' };
    function drawChanges(out, r, lead, credit, draftAhead, R) {
      var c = r.count, bits = [];
      if (c.changed) bits.push(plural(c.changed, 'paragraph') + ' changed');
      if (c.added) bits.push(c.added + ' added');
      if (c.removed) bits.push(c.removed + ' removed');
      if (c.moved) bits.push(c.moved + ' moved');
      var words = (c.wordsAdded || c.wordsRemoved) ? ' · ' + c.wordsAdded + ' words added, ' + c.wordsRemoved + ' removed' : '';
      var touched = r.sections.filter(function (s) { return s.state !== 'same'; });
      var nothing = !bits.length && !touched.length && !r.libs.length && !r.title;
      out.appendChild(el('div', 'pver-lead', lead));
      out.appendChild(el('div', 'pver-sumline', nothing ? 'Nothing changed.' : (bits.length ? bits.join(', ') : 'No paragraph changed') + words));
      if (draftAhead) out.appendChild(el('div', 'pver-hint', 'Names are shown for changes already kept in a version; what was typed since the newest version has no name on it yet.'));
      if (r.title) { var t = el('div', 'pver-part'); t.appendChild(el('span', 'pver-part-label', 'Title: ')); runsInto(t, Core.diffTokens(r.title.was, r.title.now)); out.appendChild(t); }
      r.sections.forEach(function (s) {
        if (s.state === 'same') return;
        var box = el('div', 'pver-sec pver-sec-' + s.state);
        var name = el('div', 'pver-sec-name', s.label);
        s.notes.forEach(function (n) { name.appendChild(el('span', 'pver-tag', n)); });
        box.appendChild(name);
        var secWhat = 'the section “' + clipName(s.label, 40) + '”';
        if (R && (s.state === 'changed' || s.state === 'removed')) {
          var srow = el('div', 'pver-rrow');
          srow.appendChild(R.button({ kind: 'section', id: s.id }, secWhat, s.state === 'removed' ? 'Put this section back' : 'Put this section back as it was', srow));
          box.appendChild(srow);
        }
        var quiet = 0;
        var flushQuiet = function () { if (quiet) box.appendChild(el('div', 'pver-quiet', plural(quiet, 'paragraph') + ' unchanged')); quiet = 0; };
        s.blocks.forEach(function (b) {
          if (b.state === 'same' && !b.note) { quiet++; return; }
          flushQuiet();
          var blk = el('div', 'pver-blk pver-state-' + b.state);
          var tagText = { changed: 'Changed', added: 'Added', removed: 'Removed', moved: b.note || 'Moved', 'moved-away': b.note || 'Moved', split: b.note, merged: b.note, same: b.note }[b.state] || '';
          var tags = el('div', 'pver-tags');
          if (tagText) tags.appendChild(el('span', 'pver-tag pver-tag-' + b.state, tagText));
          if (b.kind && b.kind !== 'paragraph') tags.appendChild(el('span', 'pver-tag pver-tag-kind', b.kind));
          (credit[b.id] || []).forEach(function (who) { tags.appendChild(el('span', 'pver-who', who)); });
          blk.appendChild(tags);
          // a paragraph that was changed, or removed, since the version can be put back on its own
          if (R && (b.state === 'changed' || b.state === 'removed' || (b.state === 'moved' && b.parts.length))) {
            var brow = el('div', 'pver-rrow');
            brow.appendChild(R.button({ kind: 'block', id: b.id }, (KIND_WORD[b.kind] || 'a paragraph') + ' of “' + clipName(s.label, 40) + '”',
              b.state === 'removed' ? 'Put it back' : 'Put this back as it was', brow));
            blk.appendChild(brow);
          }
          if (b.state === 'moved-away') { box.appendChild(blk); return; }
          var bodyPart = b.parts.filter(function (p) { return p.field === 'body'; })[0];
          var text = el('div', 'pver-text');
          if (bodyPart) runsInto(text, bodyPart.runs);
          else if (b.state === 'removed' || b.state === 'merged') text.appendChild(el('del', 'pver-del', blockLine(b.old)));
          else if (b.state === 'added') text.appendChild(el('ins', 'pver-ins', blockLine(b.now)));
          else text.textContent = blockLine(b.now || b.old);
          blk.appendChild(text);
          b.parts.forEach(function (p) {
            if (p.field === 'body') return;
            var line = el('div', 'pver-part');
            line.appendChild(el('span', 'pver-part-label', p.label + ': '));
            if (p.runs) runsInto(line, p.runs);
            else { line.appendChild(el('del', 'pver-del', p.was || '(empty)')); line.appendChild(document.createTextNode(' now ')); line.appendChild(el('ins', 'pver-ins', p.now || '(empty)')); }
            blk.appendChild(line);
          });
          box.appendChild(blk);
        });
        flushQuiet();
        out.appendChild(box);
      });
      r.libs.forEach(function (l) {
        var box = el('div', 'pver-sec pver-sec-changed');
        box.appendChild(el('div', 'pver-sec-name', l.label));
        if (R) {
          var lrow = el('div', 'pver-rrow');
          lrow.appendChild(R.button({ kind: 'lib', key: l.key }, LIB_WHAT[l.key] || 'a library', 'Put these back as they were', lrow));
          box.appendChild(lrow);
        }
        l.entries.forEach(function (e) {
          var line = el('div', 'pver-part');
          line.appendChild(el('span', 'pver-part-label', (e.name || e.id) + ': '));
          if (e.state === 'added') line.appendChild(el('ins', 'pver-ins', e.now || 'added'));
          else if (e.state === 'removed') line.appendChild(el('del', 'pver-del', e.was || 'removed'));
          else { line.appendChild(el('del', 'pver-del', e.was)); line.appendChild(document.createTextNode(' now ')); line.appendChild(el('ins', 'pver-ins', e.now)); }
          box.appendChild(line);
        });
        out.appendChild(box);
      });
      var same = r.sections.filter(function (s) { return s.state === 'same'; }).length;
      if (same && !nothing) out.appendChild(el('div', 'pver-quiet', plural(same, 'section') + ' unchanged'));
    }

    /* ── go ── */
    draw();
    loadVersions().then(function () {
      S.loaded = true;
      if (closed) return;
      if (S.seen && S.seen < newestN()) S.notice = plural(newestN() - S.seen, 'new version') + ' since you last looked.';
      draw();
    });
    try { closeBtn.focus(); } catch (e) {}
    return { close: close, state: S };
  }

  window.PaperVersions = { open: open };
})();
