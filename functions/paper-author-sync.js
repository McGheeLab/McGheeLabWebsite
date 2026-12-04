/* ================================================================
   paper-author-sync.js — mirror a paper's author roster onto
   papers/{id}.authorUids
   ================================================================
   The paper-builder stores a paper's editorial metadata (title,
   status, lead_author_uid, co_first_author_uid, coauthor_uids[]) in
   the `projects` collection (type == 'paper'). The paper's live Yjs
   content lives under a SEPARATE top-level doc papers/{paperId}
   (same id) with subcollections yjs_snapshot / yjs_updates /
   presence / blocks / comments / snapshots.

   Historically that parent papers/{paperId} doc was never created —
   only its subcollections existed — so firestore.rules' coauthor
   read gate (which keys on papers/{paperId}.authorUids) always
   failed for non-admins, and PMR's paper-writing query
   (papers.where('authorUids','array-contains', uid)) returned
   nothing for everyone.

   This trigger materializes the parent doc and keeps authorUids in
   sync with the projects roster, in a trusted Admin-SDK context so a
   non-admin can never spoof membership. authorUids is the deduped
   union of lead_author_uid + co_first_author_uid + coauthor_uids
   (equivalent to member_uids, but computed here so legacy rows that
   never got member_uids stamped still work).

   V3.611 (figure-board program R3) — ALSO materializes mentorUids:
   the deduped union of every author's users/{uid}.mentor_uids.
   firestore.rules grants mentors READ on the paper (+ its yjs/blocks/
   comments subcollections) and WRITE on the Figure board, so an
   advisor can review a mentee's paper without being listed as a
   coauthor. Firestore rules can't chain gets over an array, hence the
   server-side fan-out here (exactly the authorUids trust model).
   onMentorRosterSync keeps the mirror fresh when an admin edits a
   user's mentor_uids AFTER their papers were created.

   V4.120 — the copy is made only when something it copies has changed,
   or once a day while the paper is being edited (see REFRESH_MS).
   An open editor touches projects/{id}.updatedAt every five minutes
   (rm/js/paper-yjs.js, so the papers list sorts by real activity), and
   every touch used to read each author's profile and rewrite
   papers/{id}. A touch now reads papers/{id} once, and writes once, the
   first time, to set `yjsDirty`: the flag that tells the hourly sweep
   in paper-yjs-job.js that this paper has edits to fold. That flag is
   why the sweep reads flagged papers and no others.

   Firebase cost — onPaperAuthorSync
     reads per run:  an activity touch: 1 (papers/{id}).
                     a change to the roster, title, status or checkout,
                     and the first touch after a day: 1 per author (their
                     mentors), as before.
     writes per run: a touch: 1 the first time after the job cleared the
                     flag, then 0. A real change or the daily copy: 1.
     runs:           one per write to a projects/{id} document
     idle:           0

   Deploy:
     firebase deploy --only functions:onPaperAuthorSync,functions:onMentorRosterSync
   ================================================================ */

const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

function _authorUidsOf(paper) {
  const raw = [paper.lead_author_uid, paper.co_first_author_uid]
    .concat(Array.isArray(paper.coauthor_uids) ? paper.coauthor_uids : []);
  const seen = {};
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const u = (raw[i] || '').trim();
    if (u && !seen[u]) { seen[u] = true; out.push(u); }
  }
  return out;
}

/* V3.611 — deduped union of every author's users/{uid}.mentor_uids.
 * A missing users doc (external coauthor placeholder) contributes []. */
async function _mentorUidsOf(db, authorUids) {
  const snaps = await Promise.all(authorUids.map(
    (u) => db.collection('users').doc(u).get().catch(() => null)
  ));
  const seen = {};
  const out = [];
  snaps.forEach((s) => {
    const arr = (s && s.exists && Array.isArray(s.data().mentor_uids))
      ? s.data().mentor_uids : [];
    arr.forEach((m) => {
      const t = (m || '').trim();
      if (t && !seen[t]) { seen[t] = true; out.push(t); }
    });
  });
  return out;
}

/* V4.120 — how long the copy on papers/{id} is trusted without being made
 * again. Until V4.120 every activity touch remade it, which is also what
 * repaired `mentorUids` when onMentorRosterSync failed or lost a race with a
 * copy in flight (a mentor removed from an author kept read access until
 * then). A full copy on the first touch after this long keeps that repair, at
 * one copy a day per paper being edited instead of one every five minutes. */
const REFRESH_MS = 24 * 60 * 60 * 1000;

/* V4.120 — a timestamp in any of the shapes a projects row has carried, as
 * something that compares with ===. */
function _stamp(v) {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return v;
}

/* Everything this trigger copies from a projects row, as one string: two
 * versions of a row with the same key need no copy. */
function _mirrorKey(p) {
  if (!p) return '';
  return JSON.stringify([
    p.type || '', _authorUidsOf(p), p.title || '', p.status || 'drafting',
    p.checked_out_by_uid || null, _stamp(p.checked_out_at),
  ]);
}

/* Does papers/{id} already say what the row says? (A copy that failed
 * earlier, or was never made, must not be skipped for good.) */
function _mirrorMatches(mirror, p) {
  return !!mirror
    && mirror.is_library_entry === false
    && Array.isArray(mirror.mentorUids)
    && JSON.stringify(mirror.authorUids || null) === JSON.stringify(_authorUidsOf(p))
    && (mirror.title || '') === (p.title || '')
    && (mirror.status || 'drafting') === (p.status || 'drafting')
    && (mirror.checkedOutByUid || null) === (p.checked_out_by_uid || null);
}

async function _onProjectWrite(db, projectId, before, after) {
  const paperRef = db.collection('papers').doc(projectId);

  // `projects` is a mixed, discriminated collection (papers, courses, tools,
  // infrastructure, general projects). Only act on papers — never mint a
  // papers/{id} doc for a non-paper project. Clear the mirror ONLY when this
  // doc WAS a paper (type changed away, or deleted), so a removed coauthor
  // loses read access without polluting `papers` for every course/tool save.
  if (!after || after.type !== 'paper') {
    if (before && before.type === 'paper') {
      await paperRef.set({ authorUids: [], mentorUids: [] }, { merge: true }).catch(() => {});
      return 'cleared';
    }
    return 'ignored';
  }

  // V4.120 — an editor's activity touch (and any other write that moves
  // updatedAt) means the paper may hold edits the job has not folded.
  const touched = !before || _stamp(before.updatedAt) !== _stamp(after.updatedAt);

  // V4.120 — nothing this trigger copies has changed: one read, and one
  // write only to raise the flag.
  if (before && before.type === 'paper' && _mirrorKey(before) === _mirrorKey(after)) {
    const cur = await paperRef.get();
    const mirror = cur.exists ? (cur.data() || {}) : null;
    // `copiedAt` is written by the full copy below and by nothing else: the flag write moves `updatedAt`, and
    // judging by that would restart the day on every flag and never make the copy on a paper edited daily.
    const copiedAt = mirror ? _stamp(mirror.copiedAt) : 0;
    const recent = typeof copiedAt === 'number' && copiedAt > 0 && Date.now() - copiedAt < REFRESH_MS;
    if (_mirrorMatches(mirror, after) && recent) {
      if (touched && mirror.yjsDirty !== true && !mirror.yjsStuck) {
        // `updatedAt` too: the papers lists that read this copy sort on it, and it used to move with every touch.
        await paperRef.update({ yjsDirty: true, yjsDirtyAt: FieldValue.serverTimestamp(), updatedAt: new Date() });
        return 'flagged';
      }
      return 'unchanged';
    }
  }

  const authorUids = _authorUidsOf(after);
  const mentorUids = await _mentorUidsOf(db, authorUids);
  const copy = {
    authorUids: authorUids,
    // V3.611 — advisors of the paper's authors (read + figure-board access;
    // see the papers/** rules). Admin-SDK-only, like authorUids.
    mentorUids: mentorUids,
    // Denormalized so PMR's paper-writing block (which reads these off
    // papers/{id}) works without a second lookup into projects.
    title: after.title || '',
    status: after.status || 'drafting',
    is_library_entry: false,
    // V3.741 — checkout lock mirror. The papers list writes checked_out_*
    // onto projects/{id} (lead author / coauthor / admin can); rules read
    // papers/{id}.checkedOutByUid from the SAME doc isPaperAuthor already
    // fetches, so gating yjs_updates on it is free. null = unlocked.
    checkedOutByUid: after.checked_out_by_uid || null,
    checkedOutAt: after.checked_out_at || null,
    updatedAt: new Date(),
    copiedAt: new Date(),          // V4.120 — when this full copy was made (see REFRESH_MS)
  };
  if (touched) { copy.yjsDirty = true; copy.yjsDirtyAt = FieldValue.serverTimestamp(); }
  await paperRef.set(copy, { merge: true });
  return 'copied';
}

const onPaperAuthorSync = onDocumentWritten('projects/{projectId}', async (event) => {
  const before = event.data && event.data.before && event.data.before.data();
  const after = event.data && event.data.after && event.data.after.data();
  await _onProjectWrite(getFirestore(), event.params.projectId, before, after);
});

/* V3.611 — when a user's mentor roster changes (admin-permissions or
 * team-focus edits users/{uid}.mentor_uids), refresh mentorUids on every
 * paper that user authors. Without this, mentor access would only update
 * the next time someone touched the paper's projects doc. */
const onMentorRosterSync = onDocumentWritten('users/{uid}', async (event) => {
  const before = event.data && event.data.before && event.data.before.data();
  const after = event.data && event.data.after && event.data.after.data();
  const beforeM = (before && Array.isArray(before.mentor_uids)) ? before.mentor_uids : [];
  const afterM = (after && Array.isArray(after.mentor_uids)) ? after.mentor_uids : [];
  if (beforeM.length === afterM.length &&
      beforeM.every((u, i) => u === afterM[i])) {
    return;   // mentor roster unchanged — users docs churn often (presence etc.)
  }
  const uid = event.params.uid;
  const db = getFirestore();
  const papers = await db.collection('papers')
    .where('authorUids', 'array-contains', uid).get();
  if (papers.empty) return;
  await Promise.all(papers.docs.map(async (doc) => {
    const authorUids = Array.isArray(doc.data().authorUids) ? doc.data().authorUids : [];
    const mentorUids = await _mentorUidsOf(db, authorUids);
    await doc.ref.set({ mentorUids: mentorUids }, { merge: true });
  }));
});

module.exports = { onPaperAuthorSync, onMentorRosterSync };
/* For scripts/tests/paper-yjs-job.test.mjs. */
module.exports._onProjectWrite = _onProjectWrite;
module.exports._mirrorKey = _mirrorKey;
