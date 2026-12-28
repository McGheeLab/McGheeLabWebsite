/* ==========================================================================
   13zc · Sync between devices. The computer that runs serve.py holds the
   record; this browser (and every paired phone or tablet) sends its changes
   record by record and receives everyone else's — a long poll, so they show
   up within a second or two. Changes made while the computer can't be
   reached wait in an outbox (kept in this browser) and go through later.
   When two devices changed the same thing before seeing each other's change,
   what can merge merges; the rest is a conflict you decide (header dot → ⚠).
   Journal (undo history), browser blobs and data-folder handles stay local.
   V4.117 (Gabe, 2 Dec 2026: "Add a progress bar sync for the user to know
   when the app is syncing instead of just assuming it is freezing or not
   syncing properly. If the syncing is failing, the sync dot should be red…
   orange, when you cannot sync to cloud, but will go back to normal. It
   should go red for any error. Green is when it knows it is on par to cloud
   data."): SYNC.view() says how it stands — green in step (the last answer
   said nothing more waits, and nothing of ours waits), sync with how far
   (the hub's `head`, the outbox, a whole-notebook load by its bytes), orange
   when no answer comes (it goes on trying; red after UNREACH_MS with a
   connection), red for any answer that says it failed. An answer is read
   only when it is one (SYNC.answer): a 500 used to be taken as data, and
   its missing `seq` became this device's. The dot and its bar: 13zzj.
   ========================================================================== */
const SYNC = {
  on: false, local: /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname), sid: null, seq: 0, conn: uid('k'),
  outbox: new Map(), shadow: new Map(), deferred: new Map(), acked: new Map(), applying: false, loading: false, online: null, conflicts: 0, lastOk: null, error: null, device: null,
  // V4.117: how it stands — the hub's newest op, whether this device knows it is in step, what failed (by channel), how far it has come
  head: null, more: false, caught: false, faults: {}, gone: null, prog: { pull0: null, pushed: 0, load: null, recv: null }, busySince: null, UNREACH_MS: 5 * 60000,
  SKIP: new Set(['journal', 'blobs', 'datasets']),
  K: (store, id) => store + '\u0001' + id,
  dev() { let d = _ls.get('syncDev', null); if (!d) { d = uid('dv'); _ls.set('syncDev', d); } return d; },
  name() { return SYNC.device || (SYNC.local ? 'This computer' : 'This device'); },
  meta() { return _ls.get('sync', {}) || {}; },
  setMeta() { _ls.set('sync', { sid: SYNC.sid, seq: SYNC.seq }); },

  /* ---------- the outbox, kept in its own small database so it survives a closed tab ---------- */
  _kv: null,
  async kv() { if (SYNC._kv) return SYNC._kv; SYNC._kv = await new Promise((res) => { try { const r = indexedDB.open('scientia-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch { res(null); } }); return SYNC._kv; },
  async kvGet(k) { const db = await SYNC.kv(); if (!db) return null; return new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); },
  async kvSet(k, v) { const db = await SYNC.kv(); if (!db) return; return new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); },
  async loadOutbox() { const rows = (await SYNC.kvGet('outbox')) || []; SYNC.outbox = new Map(rows.map(e => [SYNC.K(e.store, e.id), e])); },
  saveOutbox: debounce(() => SYNC.kvSet('outbox', [...SYNC.outbox.values()]), 300),

  /** A change made here: queued (one entry per record; the first `prev` and `base` are kept). */
  record(store, id, rec, del) {
    const k = SYNC.K(store, id); let e = SYNC.outbox.get(k);
    // V4.172: another device's change to it that was held back while it was typed in has not been seen here: `base` stands before
    // that change, so the hub merges the two (and answers with the result) instead of taking this one over it
    if (!e) { const sh = SYNC.shadow.get(k), held = SYNC.deferred.get(k); e = { store, id, base: held ? held.base : SYNC.seq, prev: sh ? JSON.parse(sh) : null, v: 0 }; SYNC.outbox.set(k, e); SYNC.deferred.delete(k); }
    e.v++; e.del = !!del; e.rec = del ? null : JSON.parse(JSON.stringify(rec));
    SYNC.saveOutbox(); SYNC.kick(); SYNC.paintDot();
  },
  buildShadow() { SYNC.shadow = new Map(); for (const n of AUTHORED) { if (SYNC.SKIP.has(n)) continue; for (const [id, r] of S[n]) SYNC.shadow.set(SYNC.K(n, id), JSON.stringify(r)); } },

  /* ---------- answers and failures (V4.117) ---------- */
  /** An answer's JSON (`on(fraction|null, bytes)` while it arrives), or an error saying what failed: `status` is the HTTP
   *  status, none when no answer came (no connection, the hub out of reach, the line cut half way). */
  async answer(r, on) {
    let j;
    try { j = await SYNC.readJson(r, on); }
    catch (e) { if (e instanceof SyntaxError || !r.ok) throw Object.assign(new Error(r.ok ? 'an answer that was not the notebook’s' : 'HTTP ' + r.status), { status: r.status || 500 }); throw e; }
    if (!r.ok || !j || j.ok === false) throw Object.assign(new Error((j && j.error) || 'HTTP ' + r.status), { status: r.status || 500 });
    return j;
  },
  async readJson(r, on) {
    if (!on || !r.body || !r.body.getReader) return r.json();
    const n = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; try { on(n ? Math.min(.99, got / n) : null, got); } catch (e) { } }
    const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    return JSON.parse(new TextDecoder().decode(all));
  },
  /** A failure on one channel ('pull', 'push', 'load'): 'offline' when no answer came (or the hub said it is busy — it comes
   *  back on its own), 'error' for an answer that says it failed. */
  fail(where, e) {
    const st = e && e.status, f = SYNC.faults[where], now = Date.now(), kind = !st || [408, 429, 502, 503, 504].includes(st) ? 'offline' : 'error';
    SYNC.faults[where] = { kind, where, status: st || null, msg: String((e && e.message) || e || ''), since: f ? f.since : now, at: now, n: (f ? f.n : 0) + 1 };
    SYNC.online = !Object.values(SYNC.faults).some(x => x.kind === 'offline'); SYNC.error = SYNC.faults[where].msg;
  },
  good(where) { delete SYNC.faults[where]; SYNC.online = !Object.values(SYNC.faults).some(x => x.kind === 'offline'); const f = SYNC.fault(); SYNC.error = f ? f.msg : null; },
  /** The failure to show: an error before no answer; the latest of each. */
  fault() { const L = Object.values(SYNC.faults); if (!L.length) return null; const e = L.filter(x => x.kind === 'error'); const pick = (e.length ? e : L).sort((a, b) => b.at - a.at)[0]; return e.length ? pick : Object.assign({}, pick, { since: Math.min(...L.map(x => x.since)) }); },
  place: () => window.__sisCloud ? 'the lab cloud' : SYNC.local ? 'the app on this computer' : 'your computer',
  /** A failure in a few plain words. */
  say(f) {
    const P = SYNC.place(), s = f.status, m = f.msg || '', what = { pull: 'receiving', push: 'sending', load: 'loading the notebook' }[f.where] || 'syncing';
    if (f.kind === 'offline') return navigator.onLine === false ? 'no internet connection' : s ? P + ' is busy (' + s + ')' : 'no answer from ' + P;
    if (s && s !== 200) return P + ' answered ' + what + ' with an error (' + s + (m && !/^HTTP \d+$/.test(m) ? ': ' + snippet(m, 70) : '') + ')';
    return P + ' refused ' + what + (m ? ' (' + snippet(m, 70) + ')' : '');
  },
  /** Asked to try again now (the dot's menu, /sync now). */
  retry() { SYNC._backoff = 2000; SYNC.kick(); if (SYNC._wake) SYNC._wake(); },

  /* ---------- sending ---------- */
  _pushT: null, _pushing: false, _backoff: 2000,
  kick() { clearTimeout(SYNC._pushT); SYNC._pushT = setTimeout(() => SYNC.push(), 400); },
  async push(anySid) {
    if (!SYNC.on || SYNC._pushing || !SYNC.outbox.size) return true; SYNC._pushing = true;
    const batch = [...SYNC.outbox.values()].slice(0, 400), sent = batch.map(e => [e, e.v]), batchRec = new Map(batch.map(e => [e, e.rec]));
    try {
      const r = await fetch('api/sync/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sid: SYNC.sid, anySid: !!anySid, dev: SYNC.dev(), conn: SYNC.conn, name: SYNC.name(), ops: batch.map(e => ({ store: e.store, id: e.id, rec: e.rec, del: e.del, prev: e.prev, base: e.base })) }) });
      if (r.status === 401) { SYNC._pushing = false; SYNC.unpaired(); return false; }
      const j = await SYNC.answer(r); if (j.reset) { SYNC._pushing = false; return SYNC.reset(); }
      ED.flush(); const echo = new Map((j.echo || []).map(o => [SYNC.K(o.store, o.id), o]));
      let n = 0; for (const [e, v] of sent) { const k = SYNC.K(e.store, e.id); if (typeof j.seq === 'number') SYNC.acked.set(k, j.seq);
        if (SYNC.outbox.get(k) === e && e.v !== v) { SYNC.rebase(e, batchRec.get(e), echo.get(k), j.seq); continue; }   // V4.172: changed again while it was being sent
        if (SYNC.outbox.get(k) === e && e.v === v) { SYNC.outbox.delete(k); n++; if (e.del) SYNC.shadow.delete(k); else SYNC.shadow.set(k, JSON.stringify(e.rec)); } }
      SYNC.prog.pushed = SYNC.outbox.size ? SYNC.prog.pushed + n : 0;
      SYNC.saveOutbox(); SYNC.good('push'); SYNC.lastOk = new Date(); SYNC._backoff = 2000;
      if (echo.size) SYNC.apply(j.echo, null, null, true);   // V4.172: the hub's merge of ours with another device's goes in at once, also into the card being typed in (its caret stays at its words: DocView.update)
      SYNC.setConflicts(j.conflicts);
      SYNC._pushing = false; SYNC.paintDot(); if (SYNC.outbox.size) SYNC.kick(); return true;
    } catch (e) {
      SYNC._pushing = false; SYNC.fail('push', e); SYNC.paintDot();
      clearTimeout(SYNC._pushT); SYNC._pushT = setTimeout(() => SYNC.push(), SYNC._backoff); SYNC._backoff = Math.min(30000, SYNC._backoff * 2); return false;
    }
  },

  /* ---------- receiving ---------- */
  _pulling: false,
  async pullLoop() {
    if (SYNC._pulling) return; SYNC._pulling = true; let wait = 2000;
    while (SYNC.on) {
      try {
        const since = SYNC.seq;
        const r = await fetch(`api/sync/pull?conn=${SYNC.conn}&since=${SYNC.seq}&sid=${encodeURIComponent(SYNC.sid || '')}&wait=${document.hidden ? 20 : 25}&c=${SYNC.conflicts}&active=${typeof QUIET !== 'undefined' && QUIET.is() ? 0 : 1}`, { cache: 'no-store' });
        if (r.status === 401) { SYNC.unpaired(); break; }
        // a large answer shows as it arrives (its bytes), even before this device knows how far behind it is
        const j = await SYNC.answer(r, (frac, got) => { if (got > 262144 || SYNC.behind()) { SYNC.prog.recv = { frac, got }; SYNC.paintBar(); } });
        if (j.reset) { await SYNC.reset(); break; }
        if ((j.ops || []).length) SYNC.apply(j.ops, j.seq, since);
        if (typeof j.seq === 'number') SYNC.seq = j.seq; SYNC.setMeta(); SYNC.setConflicts(j.conflicts);
        SYNC.seen(j, since);
        const was = SYNC.online; SYNC.good('pull'); if (was === false && SYNC.online) SYNC.kick();
        SYNC.lastOk = new Date(); wait = 2000; SYNC.paintDot();
      } catch (e) {
        SYNC.prog.recv = null; SYNC.fail('pull', e); SYNC.paintDot();
        await new Promise(res => { SYNC._wake = res; setTimeout(res, wait); }); SYNC._wake = null; wait = Math.min(30000, wait * 2);
      }
    }
    SYNC._pulling = false;
  },
  /** What an answer says about where the hub stands: `head` (V4.117 hubs; otherwise the answer's seq when nothing more
   *  waits), so a device catching up knows how far it has come, and when it is in step. */
  seen(j, since) {
    const head = j.head != null ? +j.head : j.more ? null : +j.seq;
    if (head != null) SYNC.head = Math.max(head, SYNC.seq); else if (SYNC.head != null && SYNC.head < SYNC.seq) SYNC.head = SYNC.seq;
    SYNC.more = !!j.more; SYNC.prog.recv = null;
    if (SYNC.behind()) { if (SYNC.prog.pull0 == null) SYNC.prog.pull0 = since; SYNC.caught = false; }
    else { SYNC.prog.pull0 = null; SYNC.caught = true; }
  },
  behind: () => SYNC.more || (SYNC.head != null && SYNC.seq < SYNC.head),
  /** Someone else's changes. A record with a change of ours still waiting is left alone (the computer merges it); a component being typed in waits until you leave it. */
  apply(ops, at, since, leaving) {
    ED.flush();   // V4.172: what was just typed is written (and so waits in the outbox) before anything can go over it
    let n = 0, docs = false, profiles = false;
    const typing = () => { const a = document.activeElement, box = a && a.closest && a.closest('.box[data-id]'); return box && a.isContentEditable ? box.dataset.id : null; };
    const here = typing(), busy = leaving ? null : here, was = here && M.block(here) && M.block(here).body.text;
    SYNC.applying = true; const rp = DB._replaying; DB._replaying = true;
    try {
      for (const o of ops) {
        if (!STORES[o.store] || SYNC.SKIP.has(o.store)) continue; const k = SYNC.K(o.store, o.id);
        if (SYNC.outbox.has(k)) continue;
        // V4.172: an answer older than this device's own last change to the record: the hub has merged it into that one already
        if (at != null && SYNC.acked.has(k)) { if (at < SYNC.acked.get(k)) continue; SYNC.acked.delete(k); }
        if (SYNC.sameRec(DB.get(o.store, o.id), o.del ? undefined : o.rec)) { SYNC.deferred.delete(k); if (!o.del) SYNC.shadow.set(k, JSON.stringify(o.rec)); continue; }   // nothing differs: nothing to write or redraw
        if (busy && o.store === 'blocks' && o.id === busy) { const h = SYNC.deferred.get(k); SYNC.deferred.set(k, Object.assign({}, o, { base: h ? h.base : o.base != null ? o.base : since != null ? since : SYNC.seq })); continue; }
        SYNC.deferred.delete(k);
        if (o.del) { if (DB.get(o.store, o.id)) DB.del(o.store, o.id); SYNC.shadow.delete(k); }
        else { SYNC.take(o.store, o.id, o.rec); SYNC.shadow.set(k, JSON.stringify(o.rec)); }
        n++; if (o.store === 'documents') docs = true; if (o.store === 'profiles') profiles = true;
      }
    } finally { SYNC.applying = false; DB._replaying = rp; }
    if (!n) return;
    if (docs && typeof REGION !== 'undefined') REGION._idx = null;
    if (profiles && typeof loadProfiles === 'function') loadProfiles();
    // the card being typed in got another device's words: its text is drawn now, the caret where it stood among them (the next letter is read with them)
    const cb = here && M.block(here), el = document.activeElement;
    if (cb && el && el._write && was != null && cb.body.text !== was) { const s = ED.selection(el); ED.render(el, cb); if (s) ED.setCaret(el, ED.movedPos(was, cb.body.text, s.from)); }
    SYNC.redraw();
  },
  /** The same record, whatever the order of its fields. */
  same(a, b) {
    if (a === b) return true; if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const ks = o => Object.keys(o).filter(k => o[k] !== undefined), A = ks(a), B = ks(b); return A.length === B.length && A.every(k => SYNC.same(a[k], b[k]));
  },
  /** …apart from this page's own marks on it (`_scanned`). */
  sameRec(a, b) { if (!a || !b) return a === b; const bare = r => Object.fromEntries(Object.entries(r).filter(([k]) => k[0] !== '_')); return SYNC.same(bare(a), bare(b)); },
  /** Into the record object the page already holds, so a card drawn before it came never writes its older copy back. */
  take(store, id, rec) { const cur = DB.get(store, id); if (!cur) return DB.put(store, rec); for (const k of Object.keys(cur)) if (!(k in rec) && k[0] !== '_') delete cur[k]; return DB.put(store, Object.assign(cur, JSON.parse(JSON.stringify(rec)))); },
  /** A record changed here again while its last change was being sent: it stands on what the hub made of that one, with the
   *  fields another device changed and this one has not touched since. */
  rebase(e, sent, echo, seq) {
    const got = echo ? echo.rec : sent; if (typeof seq === 'number') e.base = seq; e.prev = got ? JSON.parse(JSON.stringify(got)) : null;
    if (!echo || !echo.rec || !sent || !e.rec) return;
    const rec = Object.assign({}, e.rec); let n = 0;
    for (const k of new Set([...Object.keys(sent), ...Object.keys(echo.rec)])) if (!SYNC.same(echo.rec[k], sent[k]) && SYNC.same(e.rec[k], sent[k])) { if (k in echo.rec) rec[k] = echo.rec[k]; else delete rec[k]; n++; }
    if (!n) return; e.rec = rec; e.v++;
    const rp = DB._replaying; SYNC.applying = true; DB._replaying = true; try { SYNC.take(e.store, e.id, rec); } finally { SYNC.applying = false; DB._replaying = rp; } SYNC.redraw();
  },
  /** V4.172: another device's changes are drawn at a pause in the typing, never between two letters. */
  _lastKey: 0, _drawT: null, TYPING_MS: 1200,
  redraw() {
    clearTimeout(SYNC._drawT); const a = document.activeElement, field = a && /^(INPUT|TEXTAREA)$/.test(a.tagName), on = a && (a.isContentEditable || field);
    // a card's own fields (its label, a table cell) and the note's title are written when they are left: the drawing waits for that
    const wait = !on ? 0 : a.id === 'ttl' || (field && a.closest('.box[data-id]')) ? 600 : SYNC.TYPING_MS - (Date.now() - SYNC._lastKey) + 20;
    if (wait > 0) { SYNC._drawT = setTimeout(SYNC.redraw, wait); return; }
    changed(); if (typeof MOBILE !== 'undefined' && MOBILE.on) MOBILE.refresh();
  },
  flushDeferred(leaving) { if (!SYNC.deferred.size) return; const ops = [...SYNC.deferred.values()]; SYNC.deferred.clear(); SYNC.apply(ops, null, null, leaving === true); },

  /* ---------- whole-record moves ---------- */
  /** The computer's record replaced what this device had seen (another notebook, a restore): send what's waiting, then load it. */
  async reset() {
    if (SYNC.loading) return;
    // V3.964: everything waiting goes first, batch after batch (one push sends 400); a push that fails keeps this device as it is
    for (let n = 0; SYNC.outbox.size && n < 50; n++) { const before = SYNC.outbox.size; if (!(await SYNC.push(true)) || SYNC.outbox.size >= before) return false; }
    await SYNC.fullLoad(); return false;
  },
  async fullLoad() {
    SYNC.loading = true; SYNC.on = false; SYNC.prog.load = { frac: null, got: 0 }; SYNC.paintDot();   // V4.117: the bar follows its bytes
    try {
      const r = await fetch('api/sync/state' + (SYNC.local ? '' : '?journal=0'), { cache: 'no-store' });
      const data = await SYNC.answer(r, (frac, got) => { SYNC.prog.load = { frac, got }; SYNC.paintBar(); }); SYNC.good('load');
      if (!data.stores) throw Object.assign(new Error('could not read the record'), { status: 200 });
      // V3.964: an empty record never replaces a device's notes on its own — a notebook the computer could not read looks empty
      const mine = DB.all('documents').filter(d => !d.deleted).length, theirs = (data.stores.documents || []).filter(d => !d.deleted).length;
      if (mine && !theirs) { SYNC.held = `The computer's notebook is empty while this device holds ${plural(mine, 'note')} — nothing was replaced. Check the computer (Settings → Notebook folder, The lab), then reload.`; SYNC.on = false; SYNC.loading = false; SYNC.prog.load = null; SYNC.online = false; SYNC.error = SYNC.held; SYNC.paintDot(); toast(SYNC.held, 10000); return false; }
      if (SYNC.local && !DISK.isEmpty()) await DISK.keep('browser-before-load');
      // what belongs to this device stays: browser-kept files, data-folder handles
      if (DB.mode === 'idb') { const blobs = await DB._getAll('blobs'), ds = await DB._getAll('datasets'), byId = new Map((data.stores.datasets || []).map(x => [x.id, x])); ds.forEach(x => byId.set(x.id, x)); data.stores.blobs = blobs; data.stores.datasets = [...byId.values()]; }
      if (!SYNC.local) delete data.stores.journal;
      DISK.paused = true; await DB.importAll(data);
      SYNC.sid = data.sid; SYNC.seq = data.syncSeq || 0; SYNC.setMeta(); _ls.set('nbSavedAt', data.savedAt || null);
      SYNC.outbox.clear(); await SYNC.kvSet('outbox', []);
      setTimeout(() => location.reload(), 150); return true;
    } catch (e) { SYNC.loading = false; SYNC.prog.load = null; SYNC.fail('load', e); SYNC.paintDot(); toast('Sync: ' + SYNC.say(SYNC.faults.load)); return false; }
  },
  /** This computer's data becomes the record every device follows (an empty notebook, an import, starting empty). */
  async replaceWithMine(reason = 'device') {
    if (!SYNC.local) { toast('Only the computer that runs the app can replace the whole record'); return false; }
    const data = await DISK.exportRecord(reason);
    const r = await fetch('api/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); const j = await r.json();
    if (!j.ok) { toast('Could not save into the notebook: ' + (j.error || '?')); return false; }
    SYNC.sid = j.meta.sid; SYNC.seq = j.meta.syncSeq; SYNC.setMeta(); _ls.set('nbSavedAt', j.meta.savedAt || null);
    SYNC.outbox.clear(); SYNC.saveOutbox(); SYNC.buildShadow(); return true;
  },
  adopt(sid, seq) { SYNC.sid = sid; SYNC.seq = seq || 0; SYNC.setMeta(); },

  /* ---------- launch ---------- */
  async hello() { try { const r = await fetch('api/sync/hello', { cache: 'no-store' }); if (r.status === 423) { const j = await r.json().catch(() => ({})); return { sealed: true, error: j.error || '' }; } return r.ok ? await r.json() : null; } catch { return null; } },   // V4.115: 423 — a notebook folder sealed by the private app
  /** 'none' (no server or no notebook: as before), 'loading', 'pair', 'unreachable', 'offline' or 'ok'. */
  async boot() {
    const hi = await SYNC.hello();
    if (hi && hi.sealed) return 'sealed';   // V4.115: DEVICES.screen('sealed') says why and offers a folder of this app's own
    if (!hi) {
      // whether this is the computer is remembered from the last contact (a device on a local address stays a device)
      if (_ls.get('syncLocal', SYNC.local)) return 'none'; SYNC.local = false;
      const m = SYNC.meta(); if (!m.sid) return 'unreachable';
      SYNC.sid = m.sid; SYNC.seq = m.seq || 0; SYNC.on = true; SYNC.online = false; await SYNC.loadOutbox(); SYNC.start(); return 'offline';
    }
    if (!hi.auth) return 'pair';
    SYNC.device = hi.device; SYNC.local = !!hi.local; _ls.set('syncLocal', SYNC.local);
    if (hi.seq != null) SYNC.head = +hi.seq;   // V4.117: where the hub stands — start() compares it with this device's seq
    if (!hi.notebook) return SYNC.local ? 'none' : 'nonotebook';
    if (SYNC.local) await DISK.info();
    await SYNC.loadOutbox();
    const m = SYNC.meta(); SYNC.on = true; SYNC.online = true;
    if (m.sid && m.sid === hi.sid) { SYNC.adopt(m.sid, m.seq); SYNC.start(); return 'ok'; }
    if (SYNC.outbox.size) { SYNC.sid = hi.sid; await SYNC.push(true); }
    if (SYNC.local && !DISK.isEmpty()) {
      const mine = _ls.get('nbSavedAt', null);
      const current = (DB.get('settings', 'main') || {}).dataEpoch === DATA_EPOCH;
      if (current && (!hi.records || (mine && hi.savedAt && mine > hi.savedAt))) { await SYNC.replaceWithMine('launch'); SYNC.start(); return 'ok'; }
      if (mine && hi.savedAt && mine === hi.savedAt) { SYNC.adopt(hi.sid, hi.seq); SYNC.start(); return 'ok'; }
    }
    if (!hi.records) { SYNC.adopt(hi.sid, hi.seq); SYNC.start(); return 'ok'; }
    return (await SYNC.fullLoad()) ? 'loading' : 'ok';
  },
  start() {
    // V4.117: in step from the start when the hub holds nothing newer than this device (hello said where it stands); else catching up
    if (SYNC.head != null && SYNC.seq >= SYNC.head) { SYNC.head = SYNC.seq; SYNC.caught = true; } else if (SYNC.head != null) SYNC.prog.pull0 = SYNC.seq;
    SYNC.buildShadow(); SYNC.on = true; SYNC.pullLoop(); if (SYNC.outbox.size) SYNC.kick();
    document.addEventListener('focusout', () => setTimeout(SYNC.flushDeferred, 600), true);
    window.addEventListener('pagehide', () => { ED.flush(); SYNC.flushDeferred(true); if (SYNC.outbox.size) SYNC.kvSet('outbox', [...SYNC.outbox.values()]); });   // V4.172
    document.addEventListener('input', () => { SYNC._lastKey = Date.now(); }, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) SYNC.kick(); });
    window.addEventListener('online', () => SYNC.kick());
    SYNC.paintDot();
  },
  unpaired() { SYNC.on = false; SYNC.online = false; SYNC.error = window.__sisCloud ? 'Signed out of the lab' : 'This device was removed on the computer';
    SYNC.gone = window.__sisCloud ? 'Signed out of the lab — sign in again on the lab site to sync' : 'This device is no longer paired — pair it again in Settings → Devices';   // V4.117: red, in words
    SYNC.paintDot(); toast(SYNC.gone, 6000); },

  /* ---------- conflicts ---------- */
  setConflicts(n) { if (n == null || n === SYNC.conflicts) return; const more = n > SYNC.conflicts; SYNC.conflicts = n; SYNC.paintDot(); if (more) toast('Two devices changed the same thing — click ⚠ in the header to decide', 5000); },
  label(store, rec) {
    if (!rec) return store;
    if (store === 'blocks') return M.blockName(rec) + ' · ' + ((M.doc(rec.docId) || {}).title || '');
    return rec.title || rec.name || rec.label || rec.text && snippet(rec.text, 50) || store + ' ' + (rec.id || '');
  },
  fname: f => ({ body: 'text', label: 'label', title: 'title', x: 'position', y: 'position', w: 'width', synthesis: 'synthesis', header: 'header fields', regions: 'regions', blockIds: 'order of components', marks: 'marks', stamp: 'time stamp' })[f] || f,
  show(v) { if (v === undefined) return h('i.muted', '—'); if (v && typeof v === 'object' && 'text' in v && 'marks' in v) return h('div.serif.sy-txt', v.text || h('i.muted', 'empty'));
    if (typeof v === 'string') return h('div.serif.sy-txt', v || h('i.muted', 'empty')); return h('code.sy-js', snippet(JSON.stringify(v), 400)); },
  async conflictsDialog() {
    let list = []; try { list = (await (await fetch('api/sync/conflicts', { cache: 'no-store' })).json()).conflicts || []; } catch { return toast('Can’t reach your computer'); }
    if (!list.length) { SYNC.setConflicts(0); return toast('Nothing to decide'); }
    const decide = async (c, pick) => { await fetch('api/sync/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cid: c.cid, pick, dev: SYNC.dev(), name: SYNC.name() }) }); m.close(); SYNC.conflictsDialog(); };
    const card = c => { const rec = c.theirs || c.mine, fields = c.type === 'fields' ? c.fields : [];
      const head = c.type === 'delete' ? `${c.mineName} deleted it; ${c.theirsName} changed it` : c.type === 'deleted' ? `${c.theirsName} deleted it; ${c.mineName} changed it` : `Both changed the ${[...new Set(fields.map(SYNC.fname))].join(', ')}`;
      return h('div.sy-c', h('div.sy-h', h('b', SYNC.label(c.store, rec)), h('span.muted.tiny', ' · ' + head + ' · ' + fmtWhen(c.ts))),
        h('div.sy-cols', h('div.sy-col', h('div.sy-who', c.theirsName), c.type === 'deleted' ? h('i.muted', 'deleted') : fields.length ? fields.map(f => h('div', h('div.sy-f', SYNC.fname(f)), SYNC.show((c.theirs || {})[f]))) : h('i.muted', 'kept as it is'),
          h('button.btn.sm', { on: { click: () => decide(c, 'theirs') } }, 'Keep this')),
          h('div.sy-col', h('div.sy-who', c.mineName), c.type === 'delete' ? h('i.muted', 'deleted') : fields.length ? fields.map(f => h('div', h('div.sy-f', SYNC.fname(f)), SYNC.show((c.mine || {})[f]))) : h('i.muted', 'restore it'),
          h('button.btn.sm.pri', { on: { click: () => decide(c, 'mine') } }, 'Keep this')))); };
    const m = modal({ title: plural(list.length, 'thing') + ' to decide', wide: true, body: h('div', h('p.serif', { style: { marginTop: 0 } }, 'These were changed on two devices before either saw the other’s change. Everything else merged on its own.'), list.map(card)), actions: [{ label: 'Later' }] });
  },

  /* ---------- how it stands (V4.117) ---------- */
  busy: () => !!(SYNC.loading || SYNC.prog.load || SYNC.prog.recv || SYNC.outbox.size || SYNC.behind()),
  /** How far: `frac` 0…1 over what is being received (by the hub's seq) and sent (by records), or null when not known. */
  progress() {
    const P = SYNC.prog; if (P.load) return { frac: P.load.frac };
    let done = 0, total = 0, known = true;
    if (SYNC.behind()) { if (SYNC.head != null && P.pull0 != null && SYNC.head > P.pull0) { done += SYNC.seq - P.pull0; total += SYNC.head - P.pull0; } else known = false; }
    else if (P.recv) { if (P.recv.frac == null) known = false; else if (!SYNC.outbox.size) return { frac: P.recv.frac }; }   // one large answer, by its bytes
    if (SYNC.outbox.size) { done += P.pushed; total += P.pushed + SYNC.outbox.size; }
    return { frac: known && total ? Math.max(0, Math.min(1, done / total)) : null };
  },
  progLabel() {
    const P = SYNC.prog, pl = SYNC.place(), N = n => Number(n).toLocaleString();
    if (P.load) return 'Loading the whole notebook from ' + pl + (P.load.got ? ' — ' + (P.load.got / 1048576).toFixed(1) + ' MB' : '') + (P.load.frac != null ? ' (' + Math.round(P.load.frac * 100) + ' %)' : '') + '…';
    const parts = [];
    if (SYNC.behind()) parts.push(SYNC.head != null && P.pull0 != null && SYNC.head > P.pull0 ? 'Receiving changes — ' + N(SYNC.seq - P.pull0) + ' of ' + N(SYNC.head - P.pull0) : 'Receiving changes…');
    else if (P.recv) parts.push('Receiving changes — ' + (P.recv.got / 1048576).toFixed(1) + ' MB');
    if (SYNC.outbox.size) parts.push((SYNC.local ? 'Saving ' : 'Sending ') + plural(SYNC.outbox.size, 'change'));
    const f = SYNC.progress().frac; return (parts.join(' · ') || 'Syncing…') + (f != null && parts.length ? ' (' + Math.round(f * 100) + ' %)' : '');
  },
  /** green · sync · orange · red · conf (⚠) · none — with the sentence the dot shows, and `prog` while syncing. */
  view() {
    const P = SYNC.place(), n = SYNC.outbox.size, f = SYNC.fault(), waiting = n ? ' · ' + plural(n, 'change') + ' waiting here' : '';
    if (SYNC.held) return { tone: 'red', text: SYNC.held };
    if (SYNC.gone) return { tone: 'red', text: SYNC.gone };
    if (!SYNC.on && !f && !SYNC.loading) return { tone: 'none', text: '' };
    if (f && f.kind === 'error') return { tone: 'red', text: 'Sync failed — ' + SYNC.say(f) + '. Trying again' + waiting, detail: f.n > 1 ? plural(f.n, 'attempt') + ' since ' + fmtWhen(f.since) : '' };
    if (f) { const off = navigator.onLine === false, mins = Math.round((Date.now() - f.since) / 60000);
      if (!off && Date.now() - f.since > SYNC.UNREACH_MS) return { tone: 'red', text: P.charAt(0).toUpperCase() + P.slice(1) + ' has not answered for ' + plural(mins, 'minute') + ' — still trying' + waiting };
      return { tone: 'orange', text: (off ? 'Offline' : 'Can’t reach ' + P + (f.status ? ' (busy, ' + f.status + ')' : '')) + ' — it goes on trying and catches up on its own' + waiting }; }
    if (SYNC.conflicts) return { tone: 'conf', text: plural(SYNC.conflicts, 'thing') + ' to decide — two devices changed the same thing' };
    if (SYNC.busy()) return { tone: 'sync', text: SYNC.progLabel(), prog: SYNC.progress() };
    if (SYNC.caught) return { tone: 'green', text: SYNC.local ? 'Saved in the notebook folder on this computer' : 'In step with ' + P + (SYNC.lastOk ? ' · checked ' + fmtWhen(SYNC.lastOk) : '') };
    return { tone: 'sync', text: 'Checking with ' + P + '…', prog: { frac: null } };
  },

  /* ---------- the header dot (13zzj draws the one beside Search, with its bar; this one shows where that one is not) ---------- */
  paintDot() {
    const busy = SYNC.busy(); if (busy && !SYNC.busySince) { SYNC.busySince = Date.now(); clearTimeout(SYNC._busyT); SYNC._busyT = setTimeout(() => SYNC.paintDot(), 750); } else if (!busy) SYNC.busySince = null;
    const v = SYNC.view(), other = typeof POLISH !== 'undefined' && POLISH.dot;
    let b = $('#syncdot'); if (!b && !other) { const tt = $('#themetoggle'); if (tt) { b = h('button.ib#syncdot', { on: { click: e => SYNC.menu(e) } }); tt.before(b); } }
    if (b) {
      if (other || v.tone === 'none') b.style.display = 'none';
      else { const n = SYNC.outbox.size; b.style.display = ''; b.className = 'ib sy-' + v.tone; b.title = v.text;
        b.replaceChildren(v.tone === 'conf' ? '⚠' : h('i.sy-dot'), v.tone === 'sync' && v.prog && v.prog.frac != null ? h('span.sy-n', Math.round(v.prog.frac * 100) + '%') : n && v.tone !== 'conf' ? h('span.sy-n', n) : null); }
    }
    if (typeof POLISH !== 'undefined' && POLISH.paint) { if (!POLISH.dot && v.tone !== 'none') POLISH.mountDot(); POLISH.paint(); }   // a first load shows from its first byte
  },
  /** While an answer arrives: the bar only, once a frame. */
  paintBar() { if (SYNC._barF) return; SYNC._barF = requestAnimationFrame(() => { SYNC._barF = 0; SYNC.paintDot(); }); },
  menu(e) {
    const v = SYNC.view();
    ctxMenu(e.clientX - 200, e.clientY + 12, [{ head: 'Sync · ' + v.text }, v.detail ? { head: v.detail } : null,
      { label: SYNC.lastOk ? 'Last contact ' + fmtWhen(SYNC.lastOk) : 'Connecting…', disabled: true, run: () => { } },
      SYNC.conflicts ? { label: `Decide ${plural(SYNC.conflicts, 'conflict')}…`, run: () => SYNC.conflictsDialog() } : null,
      { label: 'Try now', run: () => SYNC.retry() },
      { label: 'Devices…', sub: 'Settings → Devices', run: () => App.go('#/settings') }].filter(Boolean));
  },
};

/* ---------- capture every change made here ---------- */
{
  const put = DB.put; DB.put = function (store, rec, op) { const r = put.call(this, store, rec, op); if (SYNC.on && !SYNC.applying && !SYNC.SKIP.has(store)) SYNC.record(store, rec[STORES[store].key], rec, false); return r; };
  const del = DB.del; DB.del = function (store, id) { const had = S[store] && S[store].has(id), r = del.call(this, store, id); if (had && SYNC.on && !SYNC.applying && !SYNC.SKIP.has(store)) SYNC.record(store, id, null, true); return r; };
  // whole-record operations on this computer become the record every device follows
  const refuse = () => { toast('Do this on the computer that runs the app — it holds the record every device follows', 5000); throw new Error('only on the computer'); };
  const imp = DB.importAll.bind(DB); DB.importAll = async function (data) { if (SYNC.on && !SYNC.loading && !SYNC.local) refuse(); const r = await imp(data); if (SYNC.on && !SYNC.loading) await SYNC.replaceWithMine('import'); return r; };
  const wipe = DB.wipe.bind(DB); DB.wipe = async function () { if (SYNC.on && !SYNC.loading && !SYNC.local) refuse(); const r = await wipe(); if (SYNC.on && !SYNC.loading) await SYNC.replaceWithMine('start-empty'); return r; };
  // switching notebooks on this computer: an empty notebook takes this browser's record; loading one goes through sync
  const load = DISK.load; DISK.load = function () { return SYNC.on ? SYNC.fullLoad() : load.call(DISK); };
  // the computer writes the record now; this browser only sends changes (and, on the computer, keeps the Markdown mirror)
  const snap = DISK.snapshot; DISK.snapshot = async function (reason) { if (SYNC.on) { if (reason === 'connect') return SYNC.replaceWithMine('connect'); DISK.last = new Date(); return true; } return snap.call(DISK, reason); };
  const touch = DISK.touch; DISK.touch = function () { if (SYNC.on && !SYNC.local) return; return touch.call(DISK); };
  const sync = VAULT.sync; VAULT.sync = function (...a) { if (!SYNC.local) return Promise.resolve(); return sync.apply(VAULT, a); };
  const boot = DISK.boot; DISK.boot = async function () { const r = await SYNC.boot(); SYNC.registerSW(); if (r !== 'none') { if (r === 'ok' || r === 'offline') DISK.on = SYNC.local && !!DISK.nb; return r; } return boot.call(DISK); };
  // the app opens without a connection on a phone or tablet (secure addresses only)
  // (registered once SYNC.boot knows whether this is the computer — SYNC.local is only known then)
  SYNC.registerSW = () => { if ('serviceWorker' in navigator && window.isSecureContext && SYNC.local === false) navigator.serviceWorker.register('sw.js').catch(() => { }); };
}
