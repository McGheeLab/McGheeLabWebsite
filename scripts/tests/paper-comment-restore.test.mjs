/* ============================================================================
 * paper-comment-restore.test.mjs — V4.123
 *
 * functions/restore-paper-comments.js (restorePaperComments) recreates a
 * bundle's comments in a newly imported paper with the Admin SDK. Comments get
 * new ids there; since V4.123 a reply names the comment it answers
 * (`parentId`) and a comment carries its quote and the words either side
 * (`anchorQuote/Prefix/Suffix`). This test runs the function's own handler,
 * as the Cloud Functions host calls it, against the Firestore and Auth
 * emulators and checks that:
 *   1. a reply still hangs under its comment after the ids change,
 *   2. the quote and its context come through,
 *   3. a reply whose comment is not in the bundle becomes a comment,
 *   4. a reply to a suggestion is not restored (a bundle has no suggestions),
 *   5. the gate still refuses a caller who is not an author.
 *
 * Run (emulators only; this file never leaves them):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore,auth --project demo-mcgheelab-paper \
 *     "node paper-comment-restore.test.mjs"
 * ============================================================================ */

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8199';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.GCLOUD_PROJECT = 'demo-mcgheelab-paper';

import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const ROOT = new URL('../../', import.meta.url).pathname;
const PID = 'demo-mcgheelab-paper';
const admin = require(ROOT + 'functions/node_modules/firebase-admin');
admin.initializeApp({ projectId: PID });
const db = admin.firestore();
const { restorePaperComments } = require(ROOT + 'functions/restore-paper-comments.js');

let pass = 0, fail = 0;
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + detail : '')); fail++; }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }

async function signUp(email) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'secret-pass-1', returnSecureToken: true }),
  });
  const j = await r.json();
  return { uid: j.localId, token: j.idToken };
}

/* the handler as the host calls it: an Express-like request and response */
function call(token, body) {
  return new Promise((resolve, reject) => {
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json', origin: 'http://localhost' };
    const req = {
      method: 'POST', body, headers, url: '/', originalUrl: '/',
      get(h) { return headers[String(h).toLowerCase()]; }, header(h) { return headers[String(h).toLowerCase()]; },
    };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200, _h: {},
      status(c) { this.statusCode = c; return this; },
      setHeader(k, v) { this._h[k] = v; }, getHeader(k) { return this._h[k]; }, set(k, v) { this._h[k] = v; return this; },
      done(b) { resolve({ status: this.statusCode, body: b }); this.emit('finish'); },
      end() { this.done(null); }, send(b) { this.done(b); }, json(b) { this.done(b); },
    });
    Promise.resolve(restorePaperComments(req, res)).catch(reject);
  });
}

const author = await signUp('restore-author@example.test');
const outsider = await signUp('restore-outsider@example.test');
await db.collection('users').doc(author.uid).set({ role: 'student', name: 'Author' });
await db.collection('users').doc(outsider.uid).set({ role: 'student', name: 'Outsider' });
const PAPER = 'p-restore-' + Date.now().toString(36);
await db.collection('papers').doc(PAPER).set({ authorUids: [author.uid], title: 'Restore test' });

const bundle = [
  { id: 'old-c1', blockId: 'blk-1', body: 'Is this the right figure?', authorUid: 'mentor-uid', authorName: 'Mentor',
    resolved: false, createdAt: 1700000000000, modifiedAt: 1700000000000,
    anchorQuote: 'Fig. 2a', anchorPrefix: 'after 10 min of exposure (', anchorSuffix: ') [1].' },
  { id: 'old-r1', blockId: 'blk-1', body: 'Yes, 2a.', authorUid: author.uid, authorName: 'Author',
    resolved: false, createdAt: 1700000100000, modifiedAt: 1700000100000, parentId: 'old-c1' },
  { id: 'old-r2', blockId: 'blk-2', body: 'Answer to a comment that was deleted', authorUid: author.uid,
    resolved: false, createdAt: 1700000200000, modifiedAt: 1700000200000, parentId: 'gone-c9' },
  { id: 'old-s1', blockId: 'blk-1', body: 'About the suggested rewrite', authorUid: author.uid,
    resolved: false, createdAt: 1700000300000, modifiedAt: 1700000300000, suggestionId: 'sug-1' },
  { id: 'old-c2', blockId: 'blk-3', body: 'A comment from before V4.123', authorUid: author.uid,
    resolved: true, createdAt: 1690000000000, modifiedAt: 1690000000000, anchorStart: 4, anchorEnd: 9, anchorText: 'gels' },
];

console.log('\n── 1–4. a bundle with a thread, an orphan reply and a suggestion reply ──');
const r = await call(author.token, { paperId: PAPER, comments: bundle });
eq('the restore answers 200', r.status, 200);
eq('four restored, one skipped (the reply to a suggestion)', r.body, { restored: 4, skipped: 1 });
const snap = await db.collection('papers').doc(PAPER).collection('comments').get();
const docs = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
const byBody = (b) => docs.find((d) => d.body === b);
const c1 = byBody('Is this the right figure?'), r1 = byBody('Yes, 2a.');
const r2 = byBody('Answer to a comment that was deleted'), c2 = byBody('A comment from before V4.123');
truthy('the comment is there with a new id', c1 && c1.id !== 'old-c1');
truthy('the reply is there', !!r1);
eq('the reply names its comment by the comment\'s new id', r1 && r1.parentId, c1 && c1.id);
eq('the quote and its context come through',
  c1 && [c1.anchorQuote, c1.anchorPrefix, c1.anchorSuffix], ['Fig. 2a', 'after 10 min of exposure (', ') [1].']);
eq('the original writer is kept', c1 && c1.authorUid, 'mentor-uid');
truthy('a reply whose comment is not in the bundle becomes a comment', r2 && !('parentId' in r2));
truthy('a reply to a suggestion is not restored', !byBody('About the suggested rewrite'));
eq('an older comment keeps its offsets and has no quote',
  c2 && [c2.anchorStart, c2.anchorEnd, c2.anchorText, 'anchorQuote' in c2, c2.resolved], [4, 9, 'gels', false, true]);
eq('nothing carries a suggestion id', docs.filter((d) => 'suggestionId' in d).length, 0);

console.log('\n── 5. the gate ──');
const r3 = await call(outsider.token, { paperId: PAPER, comments: bundle.slice(0, 1) });
eq('a lab member who is not an author is refused', r3.status, 403);
const after = await db.collection('papers').doc(PAPER).collection('comments').get();
eq('and nothing was written', after.size, 4);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
