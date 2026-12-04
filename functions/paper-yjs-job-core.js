/* ================================================================
   paper-yjs-job-core.js — V4.120 — fold a paper's edits into its
   saved state (the logic; the two functions are in paper-yjs-job.js)
   ================================================================
   Plan: CodeLog/ClaudesPlan/V4.120_paper_yjs_job.md. Replaces
   yjs-compactor.js.

   A paper is one Yjs document kept as
     papers/{id}/yjs_snapshot/state   the saved state (one document)
     papers/{id}/yjs_updates/{seq}    the edits not yet folded into it
   The page (rm/js/paper-yjs.js) reads the saved state, then the whole
   log, and appends an edit for every 200 ms of typing. This job folds
   the log into the saved state so that an open stays one document plus
   a short log.

   What it promises, and how:

   1. EVERY EDIT IN THE LOG IS FOLDED. The log is read whole, by the
      server's commit time (`ts`), oldest first. The compactor read
      "above a mark" by `seq`, each writer's own clock, so an edit that
      committed late was never read again.

   2. AN EDIT IS DELETED ONLY WHEN THE SAVED STATE THAT EXISTS NOW IS
      KNOWN TO HOLD IT, AND HAS HELD IT FOR `graceMs`.
      - Known to hold it: this job is not the only writer of the saved
        state. The compactor it replaces (while still deployed) and an
        admin's Restore both overwrite it blind, and either can replace
        a state this job wrote with one that lacks an edit this job
        folded. So every state the job writes carries a `chain` id, kept
        from the state it was folded onto and minted new when that state
        had none; each record of folded ids names the chain it went
        into; and a record is acted on only while the saved state still
        carries that chain. A blind overwrite drops the field, the
        record is forgotten, and its edits, still in the log, are folded
        again. (`graceMs` must stay longer than any other writer may
        take between reading the saved state and writing it: the
        compactor's limit was 9 minutes.)
      - For graceMs: every loader reads the saved state first and the
        log second; trimming the log between the two leaves a loader
        with neither. A loader that reads the saved state from the
        server and the log within 15 minutes of it has everything —
        code from before V4.119 included.
      - And only once MORE THAN `trimAt` folded edits have gathered.
        The page from before V4.119 (old tabs, the phone app until its
        build) has no way to learn of a new saved state after it has
        loaded, and rebuilds from the log alone when its read of the
        saved state fails. The compactor trimmed a log only above 200
        edits; this keeps to that, so no paper is trimmed that would
        not have been. Set trimAt to 0 when no such page is left.

   3. THE SAVED STATE IS REPLACED ONLY IF IT IS THE ONE THAT WAS READ
      (`lastUpdateTime` / create-if-absent), in one transaction with the
      record of what was folded, and only while this run still holds
      the lock, the paper still exists and the folded edits are still
      in the log (an admin's Reset deletes them first). Before that, a
      second document rebuilt from the bytes about to be saved must be
      shown to hold the old state and every folded edit; and the bytes
      must fit (`maxStateChars`).

   4. ONE RUN AT A TIME PER PAPER (a lock taken in a transaction; every
      later write to the job's record checks it is still held), and a
      failure costs less the next time: the count and the wait are
      stamped before the work, the wait doubles, and after `maxFails`
      the paper is marked stuck and automatic runs stop.

   The saved state it writes carries `seq: '0'` (OPEN_MARK), which
   sorts below every real `seq`: the loader from before V4.119 then
   reads every edit left in the log and, with an empty log, listens to
   everything; V4.119's holds nothing back. It also carries `chain`
   (promise 2) and `through`, the commit time of the newest edit in it.

   State: papers/{id}/yjs_control/job (server only), all times in ms:
     { v, lockAt, lockBy, notBefore, folds: [{ at, chain, ids[] }],
       fails, stuck, lastError, lastRunAt, lastFoldAt, lastReason,
       stateChars, logRead, bad, heldTotal }
   Flags on papers/{id}: yjsDirty (the job has something to do here:
   set by onPaperAuthorSync on an editor's activity touch, and by this
   job after a fold and while it owes a delete), yjsStuck.

   Firebase cost — one run, one paper
     reads:   the job's record (once for the lock, once more per write
              to it: 2 to 4), 1 saved state, the log (the edits not yet
              folded, 4,000 a run at most, plus up to trimAt already
              folded and kept; pages of 500; 20,000 read at most), and
              3 more when it folds (the paper, two of the edits)
     writes:  2 to 4 job record, up to 2 papers/{id}, 1 saved state when
              something was folded; 1 delete per folded edit, later
     runs:    on a change only (see paper-yjs-job.js), plus one more
              look after each fold; after a fold the next automatic run
              for that paper waits 15 minutes
     idle:    0
     failure: waits 15 min doubling to 24 h; stuck after 5
   No firebase-functions import here: scripts/tests/paper-yjs-job.test.mjs
   runs this file against the Firestore emulator.
   ================================================================ */
'use strict';

/* Sorts below every `seq` a client writes ('0000001765…-1234-abc123'). */
const OPEN_MARK = '0';

const DEFAULTS = {
  graceMs: 15 * 60 * 1000,          // a folded edit stays in the log at least this long (see promise 2)
  trimAt: 200,                      // …and until MORE than this many folded edits have gathered (the compactor's threshold); 0 = no threshold
  idleWaitMs: 2 * 60 * 1000,        // after a run with nothing folded and nothing owed
  moreWaitMs: 60 * 1000,            // after a run that hit a cap: come back soon
  lockTtlMs: 10 * 60 * 1000,        // longer than either function may run
  capEdits: 4000,                   // new edits folded in one run
  readCap: 20000,                   // log documents read in one run
  byteCap: 48 * 1024 * 1024,        // base64 characters of edits held in memory
  page: 500,
  maxStateChars: 950000,            // base64; the document limit is 1,048,576 bytes
  strayWindowMs: 10 * 60 * 1000,    // the same window rm/js/paper-yjs.js applies (TIMING.strayWindow)
  backoffBaseMs: 15 * 60 * 1000,
  backoffMaxMs: 24 * 60 * 60 * 1000,
  maxFails: 5,
  pendingCap: 12000,                // ids waiting to be deleted (they live in the job's record)
  writeBatch: 400,
  commitChars: 2 * 1024 * 1024,     // base64 characters of edits copied in one commit (a request may carry 10 MiB)
  sweepLimit: 25,
  sweepBudgetMs: 7 * 60 * 1000,
  versionDeadlineMs: 60 * 1000,     // V4.121 — the version step may take this long; then the run ends without it
};

function millis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return 0;
}
function backoff(cfg, fails) {
  return Math.min(cfg.backoffMaxMs, cfg.backoffBaseMs * Math.pow(2, Math.max(0, fails - 1)));
}
function b64ToBytes(s) { return new Uint8Array(Buffer.from(String(s), 'base64')); }
function bytesToB64(u8) { return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64'); }
function newId() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
/* NOT_FOUND 5, ALREADY_EXISTS 6, FAILED_PRECONDITION 9: someone else wrote (or removed) the saved state first. */
function isLostRace(err) { return !!err && (err.code === 5 || err.code === 6 || err.code === 9); }
function isNotFound(err) { return !!err && err.code === 5; }
/* A promise that is given up on after `ms` (the work itself is not stopped; the run just stops waiting for it). */
function withDeadline(promise, ms, what) {
  let timer = null;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what + ' did not finish in ' + Math.round(ms / 1000) + ' s')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
function cleanFolds(v) { return Array.isArray(v) ? v.filter((f) => f && Array.isArray(f.ids)) : []; }
function countIds(folds) { return folds.reduce((n, f) => n + f.ids.length, 0); }

/* The loader in rm/js/paper-yjs.js leaves an edit unapplied when the saved
 * state carries a compactor's mark, the edit sorts at or below it, and it was
 * not committed within `strayWindowMs` of the saved state. This is that rule,
 * to the letter: what the page does not show, the job does not fold. With
 * OPEN_MARK (or no mark) nothing is ever stranded. */
function isStranded(cfg, mark, savedAtMs, seq, tsMs) {
  if (!mark) return false;
  if (seq > mark) return false;
  return !(savedAtMs && tsMs && tsMs > savedAtMs - cfg.strayWindowMs);
}

/* A second document, built from the bytes about to be saved. The old state
 * and each folded edit are applied to it again: if any of them adds a struct
 * or a deletion, the new state does not hold it, and the run must not go on to
 * record those edits for deletion. (Structs still waiting for a missing
 * predecessor are carried inside the bytes by Yjs and wait in the copy too.) */
function selfCheck(Y, newBytes, oldStateB64, applied) {
  const check = new Y.Doc();
  try {
    Y.applyUpdate(check, newBytes, 'check');
    const before = Y.snapshot(check);
    if (oldStateB64) Y.applyUpdate(check, b64ToBytes(oldStateB64), 'check');
    for (let i = 0; i < applied.length; i++) Y.applyUpdate(check, b64ToBytes(applied[i].b64), 'check');
    const after = Y.snapshot(check);
    if (!Y.equalSnapshots(before, after)) {
      throw new Error('self-check: the new saved state does not hold everything folded into it');
    }
  } finally {
    check.destroy();
  }
}

async function deleteIds(db, logRef, ids, size) {
  for (let i = 0; i < ids.length; i += size) {
    const batch = db.batch();
    ids.slice(i, i + size).forEach((id) => batch.delete(logRef.doc(id)));
    await batch.commit();
  }
}

/* Move stranded edits out of the log, whole, each in the same commit as its
 * removal. Two operations an edit, and a commit is kept well under the size a
 * request may carry (an edit can be a pasted page). */
async function moveAside(db, heldRef, held, extra, cfg) {
  const per = Math.max(1, Math.floor(cfg.writeBatch / 2));
  let i = 0;
  while (i < held.length) {
    const batch = db.batch();
    let n = 0, chars = 0;
    while (i < held.length && n < per && (n === 0 || chars + held[i].b64.length <= cfg.commitChars)) {
      batch.set(heldRef.doc(held[i].id), Object.assign({}, held[i].data, extra));
      batch.delete(held[i].ref);
      chars += held[i].b64.length; n++; i++;
    }
    await batch.commit();
  }
}

/** One run for one paper.
 *  env:  { db, Y, FieldValue, now?, log?, cfg?, hooks?, versions? }   (hooks: awaited at two points, for the tests;
 *         versions: paper-version-write.js — with it, a run that changed the content writes a version)
 *  opts: { reason: 'sweep' | 'open' | 'leave' | 'now', dirty?: boolean, version?: { kind, label, note, by, byName } }
 *        `version`: an author asks for one (V4.121). A 'named' one is written even if nothing changed; a
 *        'compiled', 'before' or 'restored' one (V4.122) only if the content is new, and otherwise the answer
 *        names the version that already holds it.
 *        `now` is a person asking: it skips the wait and a stuck mark, never the lock.
 *        `dirty: false` says the caller has just read papers/{id} and the flag is already clear.
 *  Resolves to a summary; never rejects (a failure is recorded where it can be and returned as `error`). */
async function runJob(env, paperId, opts) {
  opts = opts || {};
  const cfg = Object.assign({}, DEFAULTS, env.cfg || {});
  cfg.trimAt = Math.max(0, Math.min(cfg.trimAt, Math.floor(cfg.pendingCap / 2)));   // a threshold at the cap would stop both folding and deleting
  const db = env.db, Y = env.Y, FV = env.FieldValue;
  const now = env.now || Date.now;
  const log = env.log || console;
  const reason = opts.reason || 'sweep';
  const forced = reason === 'now';
  const runId = newId();

  const paperRef = db.collection('papers').doc(paperId);
  const jobRef = paperRef.collection('yjs_control').doc('job');
  const stateRef = paperRef.collection('yjs_snapshot').doc('state');
  const logRef = paperRef.collection('yjs_updates');
  const heldRef = paperRef.collection('yjs_held');

  /* 1. The lock, and the count and the wait, stamped before any work. */
  let job = {};
  let skip = null;
  try {
    skip = await db.runTransaction(async (tx) => {
      const d = await tx.get(jobRef);
      const j = d.exists ? (d.data() || {}) : {};
      const t = now();
      if (j.lockBy === runId) {
        // This transaction already committed and is being run again (its acknowledgement was lost): the lock is ours.
        job = Object.assign({}, j, { fails: Math.max(0, (j.fails || 1) - 1) });
        return null;
      }
      const fails = j.fails || 0;
      if (j.lockAt && t - j.lockAt < cfg.lockTtlMs) return { skipped: 'locked' };
      if (!forced) {
        // `fails` alone can reach the limit: a run that is killed (memory, time) never gets to write `stuck`.
        if (j.stuck || fails >= cfg.maxFails) return { skipped: 'stuck', stuck: j.stuck || 'failed' };
        if (j.notBefore && t < j.notBefore) return { skipped: 'waiting', notBefore: j.notBefore };
      }
      // As if this run fails: the count and the wait are written first, and a success resets both.
      tx.set(jobRef, {
        v: 1, lockAt: t, lockBy: runId, lastReason: reason, lastStartAt: t,
        fails: fails + 1, notBefore: t + backoff(cfg, fails + 1),
      }, { merge: true });
      job = j;
      return null;
    });
  } catch (err) {
    const message = String((err && err.message) || err).slice(0, 300);
    log.error('[paper-yjs-job]', paperId, 'the lock could not be taken:', message);
    return { paperId, reason, error: 'lock: ' + message };
  }
  if (skip) {
    // A flagged paper that is stuck would be visited by every sweep: clear the flag.
    if (skip.skipped === 'stuck' && opts.dirty === true) {
      await paperRef.update({ yjsDirty: false, yjsStuck: skip.stuck }).catch(() => {});
    }
    return Object.assign({ paperId, reason }, skip);
  }

  const out = { paperId, reason, deleted: 0, folded: 0, held: 0, bad: 0, read: 0 };
  let folds = cleanFolds(job.folds);
  let flagCleared = false;

  /* Every later write to the job's record: made only while this run still
   * holds the lock (a run that outlived its lock must not release another's,
   * nor put back a list of ids the other has since changed). Resolves false
   * when the lock is no longer this run's. */
  function writeJob(patch, finishing) {
    return db.runTransaction(async (tx) => {
      const d = await tx.get(jobRef);
      const cur = d.exists ? (d.data() || {}) : null;
      if (!cur || cur.lockBy !== runId) {
        // The release itself, run again after its acknowledgement was lost, finds the lock gone and its own mark.
        return !!(finishing && cur && cur.doneBy === runId);
      }
      tx.set(jobRef, patch, { merge: true });
      return true;
    });
  }
  function finish(patch) {
    const base = { lockAt: 0, lockBy: '', doneBy: runId, lastRunAt: now(), logRead: out.read, bad: out.bad };
    if (out.held) base.heldTotal = FV.increment(out.held);
    if (out.stateChars) base.stateChars = out.stateChars;
    return writeJob(Object.assign(base, patch), true);
  }

  try {
    /* 2. The saved state as it is now. */
    const stateSnap = await stateRef.get();
    const state = stateSnap.exists ? (stateSnap.data() || {}) : null;
    const oldB64 = state && typeof state.stateBase64 === 'string' && state.stateBase64 ? state.stateBase64 : '';
    const mark = state && typeof state.seq === 'string' ? state.seq : '';
    const savedAtMs = state ? millis(state.savedAt) : 0;
    const chainNow = state && typeof state.chain === 'string' ? state.chain : '';

    /* 3. What earlier runs folded.
     * A record whose chain is not the saved state's is FORGOTTEN, not acted
     * on: someone else has written the saved state since, and it may not hold
     * those edits. They are still in the log and are folded again below.
     * The rest are deleted from the log once they have been in the saved
     * state for graceMs and more than trimAt of them have gathered. */
    const t0 = now();
    const mine = folds.filter((f) => f.chain && f.chain === chainNow);
    let changed = mine.length !== folds.length;
    out.forgotten = countIds(folds) - countIds(mine);
    folds = mine;
    if (countIds(folds) > cfg.trimAt) {
      const due = folds.filter((f) => t0 - (f.at || 0) >= cfg.graceMs);
      for (let i = 0; i < due.length; i++) {
        await deleteIds(db, logRef, due[i].ids, cfg.writeBatch);
        out.deleted += due[i].ids.length;
        folds = folds.filter((f) => f !== due[i]);
        changed = true;
      }
    }
    if (changed && !(await writeJob({ folds: folds }))) return Object.assign(out, { skipped: 'lock-lost' });

    /* 4. Clear the flag BEFORE reading the log, so a touch that arrives during the run sets it again. */
    if (opts.dirty !== false) {
      try {
        await paperRef.update({ yjsDirty: false });
        flagCleared = true;
      } catch (err) {
        if (!isNotFound(err)) throw err;
        // The paper was deleted. Leave nothing of ours under it.
        await jobRef.delete().catch(() => {});
        return Object.assign(out, { skipped: 'no-paper' });
      }
    }

    /* 5. The log, by the server's commit time. */
    const pending = new Set();
    folds.forEach((f) => f.ids.forEach((id) => pending.add(id)));
    const cap = Math.min(cfg.capEdits, cfg.pendingCap - pending.size);
    const fresh = [];
    const held = [];
    let more = false;
    let chars = 0;
    if (cap <= 0) {
      more = true;              // too many ids already wait for their delete; fold nothing until they are gone
    } else {
      let cursor = null;
      reading:
      for (;;) {
        let q = logRef.orderBy('ts').limit(cfg.page);
        if (cursor) q = q.startAfter(cursor);
        const page = await q.get();
        out.read += page.size;
        for (let i = 0; i < page.docs.length; i++) {
          const d = page.docs[i];
          if (pending.has(d.id)) continue;             // already in the saved state, waiting for its delete
          const x = d.data() || {};
          if (typeof x.bytes !== 'string' || !x.bytes) { out.bad++; continue; }
          const item = { id: d.id, ref: d.ref, b64: x.bytes, data: x, ts: millis(x.ts) };
          if (isStranded(cfg, mark, savedAtMs, x.seq || d.id, millis(x.ts))) held.push(item);
          else fresh.push(item);
          chars += x.bytes.length;
          if (fresh.length + held.length >= cap || chars >= cfg.byteCap) { more = true; break reading; }
        }
        if (page.size < cfg.page) break;
        if (out.read >= cfg.readCap) { more = true; break; }
        cursor = page.docs[page.docs.length - 1];
      }
    }

    if (env.hooks && env.hooks.afterRead) await env.hooks.afterRead();   // a seam for the tests

    /* 6. Fold: the saved state, then the edits in order. The document is
     * kept until the end of the run: a version (V4.121) is read from it. */
    let newB64 = '';
    const applied = [];
    const versions = env.versions || null;                       // paper-version-write.js; absent = no versions
    const asked = (versions && opts.version) ? opts.version : null;   // an author asked for a version
    let doc = null;
    let watching = null;
    let touches = null;                                          // where each author's edits landed, this run
    let credits = null;                                          // …together with what earlier folds left (`carry`)
    /* V4.121 — every fold counts up `foldSeq`; a version, or the credits a fold left behind (`carry`), accounts for
     * the folds up to a count. A fold that neither accounts for was cut short (the run was killed between the saved
     * state and the version): its authors are not on record, and the next version says so. */
    const foldSeq = job.foldSeq || 0;
    const gap = foldSeq > Math.max(job.versionedSeq || 0, job.carrySeq || 0);
    try {
    if (fresh.length || asked) {
      doc = new Y.Doc();
      if (oldB64) Y.applyUpdate(doc, b64ToBytes(oldB64), 'job');      // unreadable: the run fails, nothing is touched
      if (versions) watching = versions.watch(Y, doc);                // notes where each author's edits land
      for (let i = 0; i < fresh.length; i++) {
        try {
          if (watching) watching.author(fresh[i].data.authorUid);
          Y.applyUpdate(doc, b64ToBytes(fresh[i].b64), 'job');
          applied.push(fresh[i]);
        } catch (err) {
          out.bad++;                                                    // left in the log, where every loader also skips it
          log.warn('[paper-yjs-job]', paperId, 'edit', fresh[i].id, 'could not be applied:', err.message);
        }
      }
      if (watching) { touches = watching.done(); watching = null; }
      if (applied.length) {
        const bytes = Y.encodeStateAsUpdate(doc);
        newB64 = bytesToB64(bytes);
        out.stateChars = newB64.length;
        /* 7. Check before writing. */
        if (newB64.length > cfg.maxStateChars) {
          log.error('[paper-yjs-job]', paperId, 'saved state would be', newB64.length,
            'characters (limit ' + cfg.maxStateChars + '): not written, automatic runs stop');
          await finish({ stuck: 'too-big', stuckAt: now(), fails: 0, lastError: 'saved state too large: ' + newB64.length + ' characters' });
          await paperRef.update({ yjsDirty: false, yjsStuck: 'too-big' }).catch(() => {});
          return Object.assign(out, { stuck: 'too-big' });
        }
        selfCheck(Y, bytes, oldB64, applied);
      }
    }

    /* 8. Stranded by an older compaction: out of the log before the mark goes. */
    if (held.length) {
      await moveAside(db, heldRef, held, { heldAt: now(), heldMark: mark, heldMarkSavedAt: savedAtMs }, cfg);
      out.held = held.length;
    }

    /* 9. The saved state and the record of what went into it, in one
     * transaction, and only if: this run still holds the lock; the paper
     * still exists; the edits are still in the log (an admin's Reset deletes
     * the log first, and a state written after that would undo the reset;
     * the lowest and the highest id stand for the rest: a Reset deletes in id
     * order, and what it did not read was committed after it, with a later
     * id); and the saved state is still the one that was read. */
    if (applied.length) {
      if (env.hooks && env.hooks.beforeStateWrite) await env.hooks.beforeStateWrite();   // a seam for the tests
      const chain = chainNow || newId();
      const ids = applied.map((e) => e.id);
      const lowest = applied.reduce((a, e) => (e.id < a.id ? e : a), applied[0]);
      const highest = applied.reduce((a, e) => (e.id > a.id ? e : a), applied[0]);
      const payload = {
        stateBase64: newB64,
        seq: OPEN_MARK,
        savedAt: FV.serverTimestamp(),
        savedBy: 'paper-yjs-job',
        chain: chain,
        folded: applied.length,
        // The commit time (ms) of the newest edit folded in. The page counts the edits after it to decide
        // whether to ask for a run: folded edits are kept in the log for a while, so its length says little.
        through: applied.reduce((m, e) => Math.max(m, e.ts || 0), (state && typeof state.through === 'number') ? state.through : 0),
      };
      let wrote = '';
      try {
        wrote = await db.runTransaction(async (tx) => {
          const got = await Promise.all([tx.get(jobRef), tx.get(paperRef), tx.get(lowest.ref), tx.get(highest.ref)]);
          if (!got[0].exists || (got[0].data() || {}).lockBy !== runId) return 'lock-lost';
          if (!got[1].exists) return 'no-paper';
          if (!got[2].exists || !got[3].exists) return 'log-gone';
          if (stateSnap.exists) {
            tx.update(stateRef, Object.assign({ compactedFrom: FV.delete(), fromSnapshot: FV.delete() }, payload),
              { lastUpdateTime: stateSnap.updateTime });
          } else {
            tx.create(stateRef, payload);
          }
          const cur = cleanFolds((got[0].data() || {}).folds);
          cur.push({ at: now(), chain: chain, ids: ids });
          tx.set(jobRef, { folds: cur, lastFoldAt: now(), foldSeq: foldSeq + 1 }, { merge: true });
          return 'ok';
        });
      } catch (err) {
        // ABORTED (10) is contention on these same documents, after the SDK's own retries: also "not this time".
        if (!isLostRace(err) && !(err && err.code === 10)) throw err;
        wrote = 'state-changed';    // someone else wrote the saved state (a restore, the compactor): start again from theirs
      }
      if (wrote === 'ok') {
        folds = folds.concat([{ at: now(), chain: chain, ids: ids }]);
        out.folded = applied.length;
      } else if (wrote === 'lock-lost') {
        return Object.assign(out, { skipped: 'lock-lost' });
      } else if (wrote === 'no-paper') {
        await jobRef.delete().catch(() => {});
        return Object.assign(out, { skipped: 'no-paper' });
      } else {
        out.lostRace = wrote;
        more = true;
      }
    }

    /* 9b. V4.121 — a version of what the paper now says. Only from a complete
     * run (no cap hit, the saved state written or nothing to write), and it
     * can never fail the fold: whatever goes wrong here is noted and the run
     * ends as it would have. The next version then covers the gap. */
    credits = (versions && job.carry) ? versions.merge(versions.unpack(job.carry), touches) : touches;
    if (versions && doc && !more && !out.lostRace && (out.folded > 0 || asked)) {
      try {
        out.version = await withDeadline(versions.write({
          db: db, FieldValue: FV, now: now, paperRef: paperRef, Y: Y, doc: doc,
          touches: credits, request: asked, gap: gap,
        }), cfg.versionDeadlineMs, 'the version');
      } catch (err) {
        out.versionError = String((err && err.message) || err).slice(0, 300);
        log.error('[paper-yjs-job]', paperId, 'the version was not written:', out.versionError);
      }
    }
    } finally {
      if (watching) { try { watching.done(); } catch (e) { /* the document is going */ } }
      if (doc) doc.destroy();
    }


    /* 10. The wait, the flag, the lock. */
    const t1 = now();
    const waiting = countIds(folds);
    let wait = out.folded ? cfg.graceMs : cfg.idleWaitMs;
    if (waiting > cfg.trimAt) {
      const firstDue = Math.min.apply(null, folds.map((f) => (f.at || 0) + cfg.graceMs));
      wait = Math.max(wait, firstDue - t1);
    }
    if (more && cap > 0) wait = cfg.moreWaitMs;
    /* Come back when: a cap was hit; something was folded (one more look
     * picks up an edit that committed during this run and was followed by no
     * further touch); or folded edits are waiting for their delete. */
    const owes = more || out.folded > 0 || waiting > cfg.trimAt;
    const patch = { notBefore: t1 + wait, fails: 0, stuck: FV.delete(), stuckAt: FV.delete(), lastError: FV.delete() };
    if (out.version && out.version.n && !out.version.skipped) { patch.lastVersion = out.version.n; patch.versionError = FV.delete(); }
    if (out.versionError) patch.versionError = out.versionError;
    if (versions) {
      const seqNow = foldSeq + (out.folded > 0 ? 1 : 0);
      if (out.version) { patch.versionedSeq = seqNow; patch.carry = FV.delete(); patch.carrySeq = FV.delete(); }   // the paper as it stands is accounted for
      else if (out.folded > 0 && credits) { patch.carry = versions.pack(credits); patch.carrySeq = seqNow; }      // no version this time: keep the credits for the next
    }
    if (!(await finish(patch))) return Object.assign(out, { skipped: 'lock-lost' });
    if (owes && (flagCleared || opts.dirty === false)) {
      await paperRef.update({ yjsDirty: true }).catch(() => {});
    }
    if (job.stuck || (job.fails || 0) >= cfg.maxFails) await paperRef.update({ yjsStuck: FV.delete() }).catch(() => {});
    out.more = more;
    out.owes = waiting;
    return out;
  } catch (err) {
    const fails = (job.fails || 0) + 1;
    const stuck = fails >= cfg.maxFails;
    const message = String((err && err.message) || err).slice(0, 300);
    log.error('[paper-yjs-job]', paperId, 'run failed (' + fails + '):', message);
    try {
      const held = await finish({
        notBefore: now() + backoff(cfg, fails), fails: fails, lastError: message,
        stuck: stuck ? 'failed' : FV.delete(), stuckAt: stuck ? now() : FV.delete(),
      });
      // Flag it again so the sweep returns after the wait; a stuck paper is left alone.
      if (held) await paperRef.update(stuck ? { yjsDirty: false, yjsStuck: 'failed' } : { yjsDirty: true }).catch(() => {});
    } catch (e2) {
      log.error('[paper-yjs-job]', paperId, 'could not record the failure:', e2 && e2.message);
    }
    return Object.assign(out, { error: message, fails: fails, stuck: stuck ? 'failed' : undefined });
  }
}

/** The hourly sweep: papers the flag names, and no others.
 *  Firebase cost: one query (1 read when nothing is flagged, 1 per flagged paper), then runJob for each. */
async function sweep(env) {
  const cfg = Object.assign({}, DEFAULTS, env.cfg || {});
  const now = env.now || Date.now;
  const started = now();
  const snap = await env.db.collection('papers').where('yjsDirty', '==', true).limit(cfg.sweepLimit).get();
  const results = [];
  for (let i = 0; i < snap.docs.length; i++) {
    if (now() - started > cfg.sweepBudgetMs) break;
    try {
      results.push(await runJob(env, snap.docs[i].id, { reason: 'sweep', dirty: true }));
    } catch (err) {
      results.push({ paperId: snap.docs[i].id, reason: 'sweep', error: String((err && err.message) || err).slice(0, 300) });   // one paper must not stop the rest
    }
  }
  return { flagged: snap.size, ran: results.length, results: results };
}

/** The HTTPS entry, without Express: { method, authorization, body } → { status, json }.
 *  env adds verifyIdToken(token) → { uid }.
 *  Firebase cost: 1 read (papers/{id}); 1 more (users/{uid}) only for someone who is neither author nor mentor. */
async function handleRequest(env, req) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return { status: 204, json: null };
  if (method === 'GET') return { status: 200, json: { ok: true, service: 'paperYjsJob', v: 1 } };
  if (method !== 'POST') return { status: 405, json: { error: 'POST only' } };

  const m = /^Bearer\s+(.+)$/i.exec(String(req.authorization || ''));
  if (!m) return { status: 401, json: { error: 'missing bearer token' } };
  let uid = '';
  try {
    uid = (await env.verifyIdToken(m[1])).uid;
  } catch (err) {
    return { status: 401, json: { error: 'invalid ID token' } };
  }
  if (!uid) return { status: 401, json: { error: 'invalid ID token' } };

  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const paperId = body.paperId;
  if (typeof paperId !== 'string' || !paperId || paperId.length > 200 || paperId.indexOf('/') >= 0) {
    return { status: 400, json: { error: 'paperId required (string)' } };
  }
  const reason = ['open', 'leave', 'now'].indexOf(body.reason) >= 0 ? body.reason : 'open';

  const db = env.db;
  const paper = await db.collection('papers').doc(paperId).get();
  const p = paper.exists ? (paper.data() || {}) : null;
  // papers/{id} also holds the library's rows; only a builder paper (mirrored by onPaperAuthorSync) has Yjs state.
  if (!p || p.is_library_entry !== false) return { status: 404, json: { error: 'no such paper' } };
  const isAuthor = Array.isArray(p.authorUids) && p.authorUids.indexOf(uid) >= 0;
  const isMentor = Array.isArray(p.mentorUids) && p.mentorUids.indexOf(uid) >= 0;
  let allowed = isAuthor || (isMentor && reason !== 'now');
  if (!allowed) {
    const u = await db.collection('users').doc(uid).get();
    allowed = u.exists && (u.data() || {}).role === 'admin';
  }
  if (!allowed) return { status: 403, json: { error: 'not an author of this paper' } };

  /* V4.121 — an author asks for a version (named, or the one taken as a compile starts), or attaches the finished
   * compile to it. Not for a mentor: a version is a statement about the paper by someone who writes it.
   * V4.122 — also the copy kept before a restore or an import replaces part of the paper, and the version taken
   * just after a restore. */
  const ask = (body.version && typeof body.version === 'object') ? body.version : null;
  if (ask) {
    let writer = isAuthor;
    if (!writer) {
      const u2 = await db.collection('users').doc(uid).get();
      writer = u2.exists && (u2.data() || {}).role === 'admin';
    }
    if (!writer) return { status: 403, json: { error: 'only an author may save a version' } };
    if (!env.versions) return { status: 200, json: { ok: true, paperId: paperId, versions: false } };
    if (typeof ask.attach === 'number') {
      const r = await env.versions.attachCompile({ paperRef: db.collection('papers').doc(paperId), n: ask.attach, compile: String(ask.compile || ''), FieldValue: env.FieldValue });
      return { status: r.error ? 404 : 200, json: Object.assign({ ok: !r.error, paperId: paperId }, r) };
    }
    // V4.122 — 'before' (the copy kept before a restore or an import replaces part of the paper) and 'restored'
    // (the paper just after a restore). Anything else an author sends is a version they are naming.
    const request = { kind: ['compiled', 'before', 'restored'].indexOf(ask.kind) >= 0 ? ask.kind : 'named', label: String(ask.label || ''), note: String(ask.note || ''), by: uid };
    let res = await runJob(env, paperId, { reason: 'now', dirty: p.yjsDirty === true, version: request });
    // more edits than one run takes: go on until the paper is whole, then the version is of all of it
    for (let i = 0; i < 4 && res.more && !res.version && !res.error && !res.skipped; i++) {
      res = await runJob(env, paperId, { reason: 'now', dirty: false, version: request });
    }
    return { status: 200, json: Object.assign({ ok: !res.error && !!res.version }, res) };
  }

  const result = await runJob(env, paperId, { reason: reason, dirty: p.yjsDirty === true });
  return { status: 200, json: Object.assign({ ok: !result.error }, result) };
}

module.exports = { runJob, sweep, handleRequest, isStranded, selfCheck, backoff, DEFAULTS, OPEN_MARK };
