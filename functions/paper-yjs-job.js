/* ================================================================
   paper-yjs-job.js — V4.120 — the two functions that fold a paper's
   edits into its saved state. The logic, and what it promises, is in
   paper-yjs-job-core.js. Plan: CodeLog/ClaudesPlan/V4.120_paper_yjs_job.md.
   Replaces yjs-compactor.js (compactYjsUpdates, compactYjsNow).

   paperYjsJob     HTTPS, called by the page with the person's sign-in
                   token: POST { paperId, reason: 'open' | 'leave' | 'now' }
                     open   an open that read 150 or more edits
                     leave  a tab that wrote was hidden or closed
                     now    an author or an admin asks; skips the wait
                   V4.121: with version: { label, note } (or { kind:
                   'compiled' }) an author asks for a version of the paper
                   as it is now; { attach: n, compile: id } names the
                   compile a 'compiled' version was taken for.
                   Answers an author, a mentor or an admin of that paper.
                   GET is a health probe.

   paperYjsSweep   hourly. Runs the job for papers with yjsDirty == true
                   and for no others.

   Firebase cost
     paperYjsJob:    1 read (papers/{id}), 1 more for someone who is
                     neither author nor mentor, then one run (see the
                     core). A paper that is waiting or locked costs 2.
     paperYjsSweep:  reads per run: 1 when nothing is flagged, else 1
                     per flagged paper (25 at most) plus one run each;
                     runs per day: 24; idle: 24 reads a day in all.
                     (The compactor it replaces read every document in
                     `papers`, about 500, four times a day, and wrote
                     and deleted a lock for each.)
     on failure:     per paper: 15 min doubling to 24 h, stuck after 5.

   Deploy (the compactor goes first, so that it never runs beside the job):
     firebase functions:delete compactYjsUpdates compactYjsNow
     firebase deploy --only functions:paperYjsJob,functions:paperYjsSweep

   By hand, as an admin:
     curl -X POST -H "Authorization: Bearer <ID token>" -H "Content-Type: application/json" \
       -d '{"paperId":"<id>","reason":"now"}' \
       https://us-central1-mcgheelab-f56cc.cloudfunctions.net/paperYjsJob
   ================================================================ */

const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const Y = require('yjs');
const core = require('./paper-yjs-job-core');
const versions = require('./paper-version-write');   // V4.121 — a run that changed the content writes a version

function env() {
  return {
    db: getFirestore(),
    Y: Y,
    FieldValue: FieldValue,
    now: Date.now,
    log: console,
    versions: versions,
    verifyIdToken: (token) => getAuth().verifyIdToken(token),
  };
}

/* cors: true — the caller is identified by its bearer token, not by a cookie,
 * so any origin may ask (the site, a local server, the phone app's shell). */
const paperYjsJob = onRequest(
  { cors: true, timeoutSeconds: 300, memory: '512MiB', maxInstances: 5 },
  async (req, res) => {
    try {
      const r = await core.handleRequest(env(), {
        method: req.method,
        authorization: req.headers.authorization || '',
        body: req.body,
      });
      if (r.json == null) res.status(r.status).end();
      else res.status(r.status).json(r.json);
    } catch (err) {
      console.error('[paper-yjs-job] request failed:', err);
      res.status(500).json({ error: (err && err.message) || String(err) });
    }
  }
);

const paperYjsSweep = onSchedule(
  { schedule: 'every 60 minutes', timeZone: 'America/Phoenix', timeoutSeconds: 540, memory: '512MiB', maxInstances: 1 },
  async () => {
    const r = await core.sweep(env());
    const did = r.results.filter((x) => x.folded || x.deleted || x.held || x.error || x.stuck);
    if (did.length) console.log('[paper-yjs-job] sweep:', JSON.stringify(did));
    console.log('[paper-yjs-job] sweep: ' + r.flagged + ' flagged, ' + r.ran + ' run');
  }
);

module.exports = { paperYjsJob, paperYjsSweep };
