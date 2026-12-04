/* v4123-review.run.mjs — V4.123: suggestions, the Review panel and comments that
 * stay on their text, on the REAL paper editor page in a real browser, against
 * the local Firestore and Auth emulators.
 * ============================================================================
 * The same harness as v4119-editor-boot.run.mjs (the site served from the
 * working tree, a shim in front of firebase-bridge.js that points the SDK at
 * the emulators and signs in ?__as=). One paper, three people on three
 * devices: the lead author, a co-author and a mentor, all with the paper open
 * the whole time.
 *
 * What it pins:
 *   M. a mentor (who cannot edit) suggests a rewrite of a paragraph in the
 *      Review drawer's copy; the paper does not change; the lead's page counts
 *      it on the paragraph without a reload;
 *   N. the co-author changes the same paragraph at the place the mentor did
 *      and stays in it: the lead's Accept is refused, naming them; once they
 *      leave, the lead accepts — the mentor's other change goes in, the clash
 *      does not, and the co-author's words stay; on every page, and in the
 *      paper; the suggestion is marked accepted, 1 of 2;
 *   O. a suggestion is rejected (the paragraph stays) and one in a section
 *      marked complete cannot be accepted; its writer withdraws it;
 *   P. a comment on selected text stays on that text after words are typed in
 *      front of it; a comment from before V4.123 (offsets and drawn text only)
 *      follows its text too; a mentor replies, and is shown no Resolve on an
 *      author's comment; the lead resolves it and it leaves the open list;
 *      "Show resolved" reads it back.
 *
 * Run (needs network for the Firebase SDK and KaTeX from their CDNs):
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore,auth --project demo-mcgheelab-paper \
 *     "node v4123-review.run.mjs"
 *   BROWSER_MJS=<path to the browser-automation driver>; PAPER_RULES=<rules file> to run on other rules;
 *   V4123_SHOTS=<dir> for screenshots.
 * ============================================================================ */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { doc, setDoc, getDoc, getDocs, collection, Timestamp, setLogLevel } from 'firebase/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const Y = require('../../functions/node_modules/yjs');
const ROOT = new URL('../../', import.meta.url).pathname;
const HERE = new URL('./', import.meta.url).pathname;
const PID = 'demo-mcgheelab-paper';
const PORT = 8781;
const BROWSER_MJS = process.env.BROWSER_MJS || path.join(os.homedir(), '.claude/skills/browser-automation/browser.mjs');

let pass = 0, fail = 0; const failures = [];
function ok(name) { console.log('  ok    ' + name); pass++; }
function bad(name, detail) { console.log('  FAIL  ' + name + (detail ? '   → ' + String(detail).slice(0, 600) : '')); failures.push(name); fail++; }
function truthy(name, v, detail) { v ? ok(name) : bad(name, detail); }
function eq(name, got, want) { JSON.stringify(got) === JSON.stringify(want) ? ok(name) : bad(name, 'got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
function section(t) { console.log('\n── ' + t + ' ──'); }

const SHIM = `/* test shim (v4123-review.run.mjs): emulators, demo project, signed in as ?__as= */
(function () {
  var P = new URLSearchParams(location.search);
  var init = firebase.initializeApp;
  firebase.initializeApp = function (cfg, name) { return init.call(firebase, Object.assign({}, cfg, { projectId: '${PID}' }), name); };
  var fs0 = firebase.firestore, au0 = firebase.auth, fDone = false, aDone = false;
  firebase.firestore = new Proxy(fs0, { apply: function (t, th, args) { var i = Reflect.apply(t, firebase, args); if (!fDone) { fDone = true; i.useEmulator('127.0.0.1', 8199); } return i; } });
  firebase.auth = new Proxy(au0, { apply: function (t, th, args) {
    var i = Reflect.apply(t, firebase, args);
    if (!aDone) { aDone = true; i.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
      var as = P.get('__as') || sessionStorage.getItem('__as');
      if (as) { sessionStorage.setItem('__as', as); i.signInWithEmailAndPassword(as, 'password123').catch(function (e) { console.error('[shim] sign-in failed: ' + e.message); }); } }
    return i; } });
  if (firebase.firestore === fs0 || firebase.auth === au0) throw new Error('[shim] could not wrap the Firebase SDK; refusing to run against anything but the emulators');
})();
`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
let readPaper = null;
function serve(port) {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/__read') {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      Promise.resolve(readPaper ? readPaper(id) : null).then((v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); },
        (e) => { res.writeHead(500); res.end(String(e)); });
      return;
    }
    if (u === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>blank</title>'); return; }
    if (/\/sw\.js$/.test(u)) { res.writeHead(404); res.end(); return; }
    const file = path.join(ROOT, u);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    let body = fs.readFileSync(file);
    if (u === '/rm/js/firebase-bridge.js') body = Buffer.concat([Buffer.from(SHIM), body]);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

/* ── emulators: rules, three accounts, one paper ── */
const RULES = fs.readFileSync(process.env.PAPER_RULES || (ROOT + 'firestore.rules'), 'utf8');
const UNSUGGESTED = !/\/suggestions\/\{suggestionId\}/.test(RULES);   // rules from before V4.123
if (UNSUGGESTED) console.log('(rules without suggestions: ' + process.env.PAPER_RULES + ')');
const env = await initializeTestEnvironment({ projectId: PID, firestore: { rules: RULES, host: '127.0.0.1', port: 8199 } });
async function account(email, name) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123', returnSecureToken: true }) });
  const j = await r.json(); if (!j.localId) throw new Error('auth emulator: ' + JSON.stringify(j));
  return { uid: j.localId, email, name };
}
const lead = await account('lead@test.lab', 'Lead Student');
const coau = await account('coau@test.lab', 'Co Author');
const mentor = await account('mentor@test.lab', 'Mentor Person');
async function raw(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }

const win = {};
win.PaperSchemas = { shortId: (p) => p + Math.random().toString(36).slice(2, 10), newValueEntry: (v) => Object.assign({}, v || {}) };
new Function('window', fs.readFileSync(ROOT + 'rm/js/paper-tree-build.js', 'utf8')).call(win, win);
const P1 = 'Gels reached 30 kPa after 10 min of exposure, and cells spread within four hours.';
const P2 = 'Migration was faster on soft substrates than on stiff ones.';
const P3 = 'Stiffness drives the response we measured.';
const P4 = 'A second paragraph, so that the first has neighbours.';
function paperState() {
  const d = new Y.Doc();
  d.transact(() => { win.PaperTreeBuild.buildInto(d.getMap('paper'), { tree: { meta: { title: 'Review paper' },
    sections: [
      { id: 'sec-res', kind: 'results', label: 'Results', children: [
        { id: 'blk-1', kind: 'paragraph', body: P1 }, { id: 'blk-2', kind: 'paragraph', body: P2 }, { id: 'blk-4', kind: 'paragraph', body: P4 }] },
      { id: 'sec-dis', kind: 'discussion', label: 'Discussion', completed_at: '2026-12-01T00:00:00Z', children: [{ id: 'blk-3', kind: 'paragraph', body: P3 }] },
    ] } }, Y); });
  return Buffer.from(Y.encodeStateAsUpdate(d)).toString('base64');
}
await raw(async (d) => {
  for (const a of [lead, coau, mentor]) await setDoc(doc(d, 'users/' + a.uid), { role: 'editor', name: a.name, email: a.email });
  await setDoc(doc(d, 'projects/p-rev'), { id: 'p-rev', type: 'paper', title: 'Review paper', status: 'drafting', lead_author: lead.name, lead_author_uid: lead.uid, lead_author_email: lead.email,
    coauthor_uids: [coau.uid], coauthor_emails: [coau.email], template_id: 'mebp-journal', paper_type: 'journal', target_journal: '', notes: '', updatedAt: Timestamp.now() });
  await setDoc(doc(d, 'papers/p-rev'), { authorUids: [lead.uid, coau.uid], mentorUids: [mentor.uid], title: 'Review paper', status: 'drafting', is_library_entry: false, checkedOutByUid: null });
  await setDoc(doc(d, 'papers/p-rev/yjs_snapshot/state'), { stateBase64: paperState(), seq: '0', savedAt: Timestamp.fromMillis(Date.now() - 3600000), savedBy: 'paper-yjs-job' });
  /* a comment from before V4.123: offsets and the text as drawn, nothing else */
  const at = P2.indexOf('soft substrates');
  await setDoc(doc(d, 'papers/p-rev/comments/old-1'), { blockId: 'blk-2', body: 'Which stiffness counts as soft?', authorUid: coau.uid, authorName: 'Co Author',
    createdAt: Timestamp.fromMillis(Date.now() - 86400000), modifiedAt: Timestamp.fromMillis(Date.now() - 86400000), resolved: false,
    anchorStart: at, anchorEnd: at + 'soft substrates'.length, anchorText: 'soft substrates' });
});

async function read(id) {
  const out = { paras: {}, suggestions: [], comments: [] };
  await raw(async (d) => {
    const y = new Y.Doc();
    const s = await getDoc(doc(d, `papers/${id}/yjs_snapshot/state`));
    if (s.exists()) Y.applyUpdate(y, Buffer.from(s.data().stateBase64, 'base64'));
    (await getDocs(collection(d, `papers/${id}/yjs_updates`))).docs.forEach((u) => { try { Y.applyUpdate(y, Buffer.from(u.data().bytes, 'base64')); } catch (e) {} });
    const secs = y.getMap('paper').get('sections');
    if (secs) secs.toArray().forEach((sec) => (sec.get('children') || { toArray: () => [] }).toArray().forEach((b) => { out.paras[b.get('id')] = String(b.get('body') || ''); }));
    out.suggestions = (await getDocs(collection(d, `papers/${id}/suggestions`))).docs.map((x) => Object.assign({ id: x.id }, x.data(), { at: null, decidedAt: null, revisedAt: null }));
    out.comments = (await getDocs(collection(d, `papers/${id}/comments`))).docs.map((x) => { const c = x.data(); return { id: x.id, blockId: c.blockId, body: c.body, parentId: c.parentId || '', resolved: !!c.resolved, authorUid: c.authorUid, anchorQuote: c.anchorQuote || '', anchorPrefix: c.anchorPrefix || '', anchorText: c.anchorText || '' }; });
  });
  return out;
}
readPaper = read;

const srv = await serve(PORT);
if (!fs.existsSync(BROWSER_MJS)) { console.log('\nNO BROWSER DRIVER at ' + BROWSER_MJS + ' — set BROWSER_MJS. Nothing was checked.'); process.exit(2); }
const OUT = path.join(os.tmpdir(), 'v4123-review-' + process.pid + '.json');
console.log('\ndriving the browser (three people on one paper; about a minute)…');
const run = spawn('node', [BROWSER_MJS, `http://127.0.0.1:${PORT}/__blank`, '--script', HERE + 'v4123-review.browser.mjs', '--timeout', '60000'],
  { env: Object.assign({}, process.env, { V4123_OUT: OUT, V4123_BASE: `http://localhost:${PORT}`, V4123_REFUSED: UNSUGGESTED ? '1' : '' }), stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; run.stdout.on('data', (b) => { log += b; }); run.stderr.on('data', (b) => { log += b; });
await new Promise((r) => run.on('close', r));
let R = null; try { R = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
if (!R) { console.log(log.split('\n').slice(0, 40).join('\n')); bad('the browser run produced a result', 'no result file'); }

if (R) {
  if (R.error) bad('the browser script ran to the end', R.error);
  const errs = R.pageErrors || [];
  const end = await read('p-rev');

  if (UNSUGGESTED) {
    section('M. with the rules from before V4.123 (suggestions not deployed)');
    truthy('the pencil is on every paragraph', R.m0 && R.m0.pencils >= 4, JSON.stringify(R.m0));
    truthy('suggesting says it is not switched on yet, and nothing is written', /not switched on yet/.test((R.mRefused || {}).notice || '') && end.suggestions.length === 0, JSON.stringify({ r: R.mRefused, s: end.suggestions }));
  } else {
    section('M. a mentor suggests a rewrite');
    truthy('the mentor sees a pencil on every paragraph', R.m0 && R.m0.pencils >= 4, JSON.stringify(R.m0));
    truthy('the copy opens in the drawer with the paragraph\'s text', R.m1 && R.m1.edit === P1, JSON.stringify(R.m1));
    truthy('while writing, the drawer shows exactly the two changes', R.m2 && R.m2.ins.map((x) => x.trim()).join('|') === 'Indeed,|Added by the mentor.' && R.m2.del.length === 0 && /\(2 changes\)/.test(R.m2.propose || ''), JSON.stringify(R.m2));
    const sM = end.suggestions.find((s) => s.by === mentor.uid && s.blockId === 'blk-1');
    truthy('it is stored, signed by the mentor, against the paragraph as it was', sM && sM.base === P1 && sM.text === 'Indeed, ' + P1 + ' Added by the mentor.' && sM.note === 'Two small things.' && sM.byName === 'Mentor Person', JSON.stringify(sM));
    truthy('the drawer then shows it, proposed', R.m3 && /Proposed/.test(R.m3.notice || '') && /Mentor Person/.test(R.m3.who || ''), JSON.stringify(R.m3));
    truthy('the paper did not change when it was proposed', R.mPaper && R.mPaper.paras['blk-1'] === P1, R.mPaper && R.mPaper.paras['blk-1']);
    truthy('the lead\'s page, open all along, counts it on the paragraph', R.m4 && R.m4.count === '1' && /Review [1-9]/.test(R.m4.review || ''), JSON.stringify(R.m4));

    section('N. the lead accepts it while a co-author has changed the same place');
    truthy('the co-author\'s words reach the lead\'s page', R.n0 && /Coauthor wrote this\./.test(R.n0.p1 || ''), JSON.stringify(R.n0));
    truthy('the lead is told the paragraph changed since, and which change cannot be applied', R.n1 && /has changed since/.test(R.n1.state || '') && R.n1.conflicts === 1 && R.n1.clash === 1, JSON.stringify(R.n1));
    truthy('Accept is refused while the co-author is in the paragraph, naming them', R.n1 && R.n1.acceptDisabled && /^(Co Author|coau@test\.lab) is writing in this paragraph/.test(R.n1.why || ''), JSON.stringify(R.n1));
    truthy('once they leave it, Accept is offered for the one change that can go in', R.n2 && !R.n2.acceptDisabled && /Accept 1 of 2/.test(R.n2.accept || ''), JSON.stringify(R.n2));
    truthy('accepting says what went in and what did not', R.n3 && /^Accepted: 1 of 2 changes put into the paragraph\. 1 change was not applied/.test(R.n3.notice || ''), JSON.stringify(R.n3));
    const want1 = 'Indeed, ' + P1 + ' Coauthor wrote this.';
    eq('the paper holds the mentor\'s change and the co-author\'s words, and not the clash', (R.nPaper || { paras: {} }).paras['blk-1'], want1);
    truthy('…on the lead\'s page', R.n4 && R.n4.lead === want1, JSON.stringify(R.n4));
    truthy('…and on the co-author\'s, without a reload', R.n4 && R.n4.coau === want1, JSON.stringify(R.n4));
    const sM2 = end.suggestions.find((s) => s.id === (sM && sM.id));
    truthy('the suggestion is marked accepted by the lead, 1 of 2', sM2 && sM2.status === 'accepted' && sM2.decidedBy === lead.uid && sM2.took === 1 && sM2.of === 2, JSON.stringify(sM2));
    truthy('the count on the paragraph goes', R.n4 && R.n4.count === '', JSON.stringify(R.n4));

    section('O. rejected, refused in a finished section, withdrawn');
    const sC = end.suggestions.find((s) => s.by === coau.uid && s.blockId === 'blk-2');
    truthy('a co-author\'s suggestion is rejected and the paragraph stays as it was', sC && sC.status === 'rejected' && sC.took === 0 && (R.oPaper || { paras: {} }).paras['blk-2'] === P2, JSON.stringify({ sC, p2: (R.oPaper || { paras: {} }).paras['blk-2'] }));
    truthy('a suggestion in a section marked complete cannot be accepted, and says why', R.o1 && R.o1.acceptDisabled && /^Discussion is marked complete/.test(R.o1.why || ''), JSON.stringify(R.o1));
    const sD = end.suggestions.find((s) => s.blockId === 'blk-3');
    truthy('its writer withdraws it', sD && sD.status === 'withdrawn' && (R.oPaper || { paras: {} }).paras['blk-3'] === P3, JSON.stringify(sD));
    truthy('a mentor is offered no Accept and no Reject', R.o2 && !R.o2.hasAccept && !R.o2.hasReject && /An author of the manuscript accepts or rejects it/.test(R.o2.why || ''), JSON.stringify(R.o2));
  }

  section('P. comments that stay on their text, replies, resolve');
  if (process.env.V4123_PROBE) console.log('  probe ' + JSON.stringify({ sel: R.pSel, probe: R.pProbe }));
  const cNew = end.comments.find((c) => c.body === 'Is four hours right?');
  truthy('a comment on selected text keeps the quote and the words either side', cNew && cNew.anchorQuote === 'spread within four hours' && /cells $/.test(cNew.anchorPrefix), JSON.stringify(cNew));
  truthy('after words are typed in front of it, its highlight is still on the same words', R.p1 && R.p1.marks.indexOf('spread within four hours') >= 0, JSON.stringify(R.p1));
  truthy('a comment from before V4.123 follows its text too', R.p1 && R.p1.marks.indexOf('soft substrates') >= 0, JSON.stringify(R.p1));
  truthy('the mentor sees no Resolve on the lead\'s comment, and can reply', R.p2 && !R.p2.resolve && R.p2.reply, JSON.stringify(R.p2));
  const rep = end.comments.find((c) => c.parentId && cNew && c.parentId === cNew.id);
  truthy('the reply is stored under the comment, signed by the mentor', rep && rep.authorUid === mentor.uid && rep.body === 'Yes, from the time-lapse.', JSON.stringify(rep));
  truthy('the lead sees the reply in the thread', R.p3 && R.p3.replies.indexOf('Yes, from the time-lapse.') >= 0, JSON.stringify(R.p3));
  truthy('the lead resolves it from Review, and it leaves the open list', cNew && end.comments.find((c) => c.id === cNew.id).resolved && R.p4 && R.p4.open === false, JSON.stringify(R.p4));
  truthy('opening Review closed the comments pane (the paper is not squeezed between the two)', R.p4 && R.p4.paneClosed === true, JSON.stringify(R.p4));
  truthy('"Show resolved" reads it back', R.p5 && R.p5.shown, JSON.stringify(R.p5));
  truthy('…and the mentor\'s reply under it is resolved with it', cNew && end.comments.filter((c) => c.parentId === cNew.id).every((c) => c.resolved) && end.comments.some((c) => c.parentId === cNew.id), JSON.stringify(end.comments.filter((c) => cNew && c.parentId === cNew.id)));
  if (!UNSUGGESTED) truthy('Reject and Withdraw ask in the drawer, and no browser dialog opened', /Reject this suggestion/.test(R.askText || '') && !R.dialogs, JSON.stringify({ ask: R.askText, dialogs: R.dialogs }));
  else truthy('no browser dialog opened', !R.dialogs, JSON.stringify({ dialogs: R.dialogs }));
  eq('no page reported an error', errs, []);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('failed: ' + failures.join(' · ')); console.log('\n--- browser log (head) ---\n' + log.split('\n').slice(0, 60).join('\n')); }
try { fs.unlinkSync(OUT); } catch (e) {}
srv.close();
await env.cleanup().catch(() => {});
process.exit(fail ? 1 : 0);
