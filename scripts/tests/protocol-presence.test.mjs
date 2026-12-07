/* protocol-presence.test.mjs — V4.154: the protocol editor's presence follows the tab.
 * ============================================================================
 * rm/js/protocol-yjs.js is loaded and run as the site ships it, against the
 * Firestore emulator with the real firestore.rules, as a signed-in member.
 * Only the browser shell (window, document, navigator) is a stand-in, and
 * two timers are shortened so the test runs in seconds: the heartbeat
 * (20 s → 250 ms) and the idle limit (5 min → 1.5 s).
 *
 * What it pins (plan: CodeLog/ClaudesPlan/V4.154_hub_quiet_syncs.md):
 *   1. present while the tab is visible;
 *   2. gone once the tab is hidden, and no heartbeat from a hidden tab;
 *   3. back when the tab is shown;
 *   4. no heartbeat once nobody has touched the page for the idle limit,
 *      and back at the next key or click;
 *   5. removed on disconnect;
 *   6. a second tab of the same person (navigator.locks) writes nothing
 *      while the first leads, and takes over when the first is hidden.
 *
 * Run:
 *   cd scripts/tests
 *   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH \
 *     firebase emulators:exec --only firestore --project demo-mcgheelab-paper \
 *     "node protocol-presence.test.mjs"
 *
 * PROTOCOL_YJS_SRC=/path/to/old/protocol-yjs.js runs it against another copy
 * (the one before V4.154 beats every 10 s, hidden or not: 5 of the 15 checks fail).
 * ============================================================================ */

import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { doc, setDoc, getDoc, collection, getDocs, setLogLevel } from 'firebase/firestore';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';

setLogLevel('silent');
const require = createRequire(import.meta.url);
const Y = require('../../functions/node_modules/yjs');
const ROOT = new URL('../../', import.meta.url).pathname;
const SOURCE = readFileSync(process.env.PROTOCOL_YJS_SRC || (ROOT + 'rm/js/protocol-yjs.js'), 'utf8');
const HEART = 250, IDLE = 1500;
const env = await initializeTestEnvironment({
  projectId: 'demo-mcgheelab-paper',
  firestore: { rules: readFileSync(ROOT + 'firestore.rules', 'utf8'), host: '127.0.0.1', port: 8199 },
});

let pass = 0, fail = 0;
const ok = (n) => { console.log('  ok    ' + n); pass++; };
const bad = (n, d) => { console.log('  FAIL  ' + n + (d ? '   → ' + d : '')); fail++; };
const truthy = (n, v, d) => (v ? ok(n) : bad(n, d));
const section = (t) => console.log('\n── ' + t + ' ──');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
  const t0 = Date.now();
  for (;;) { let v; try { v = await fn(); } catch (e) { v = null; } if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(40); }
}
console.warn = () => {};

function makeDocument() {
  const L = {};
  return {
    visibilityState: 'visible',
    addEventListener(t, f) { (L[t] = L[t] || []).push(f); },
    removeEventListener(t, f) { L[t] = (L[t] || []).filter((x) => x !== f); },
    fire(t) { (L[t] || []).slice().forEach((f) => { try { f({ type: t }); } catch (e) {} }); },
  };
}
/* navigator.locks for one browser: exclusive, queued, released when the holder's promise settles. */
function makeLocks() {
  const held = {}, queue = {};
  return {
    request(name, cb) {
      return new Promise((resolve, reject) => {
        const run = () => {
          held[name] = true;
          Promise.resolve().then(() => cb({ name })).then(
            (v) => { held[name] = false; const next = (queue[name] || []).shift(); if (next) next(); resolve(v); },
            (e) => { held[name] = false; const next = (queue[name] || []).shift(); if (next) next(); reject(e); });
        };
        if (held[name]) (queue[name] = queue[name] || []).push(run); else run();
      });
    },
  };
}

/* One tab: its own Firestore client and its own copy of the module; tabs of one browser share `locks`. */
function tab(uid, locks) {
  const db = env.authenticatedContext(uid).firestore();
  const document = makeDocument();
  const window = { addEventListener() {}, removeEventListener() {} };
  const firebridge = { db: () => db, getUser: () => ({ uid, email: uid + '@test.lab' }), getProfile: () => ({ name: uid }) };
  let src = SOURCE.replace('import(YJS_CDN)', 'Promise.resolve(window.__Y)')
    .replace(/var PRESENCE_HEARTBEAT_MS = \d+/, 'var PRESENCE_HEARTBEAT_MS = ' + HEART)
    .replace(/var PRESENCE_IDLE_MS = [^;]+/, 'var PRESENCE_IDLE_MS = ' + IDLE);
  window.__Y = Y;
  new Function('window', 'firebase', 'firebridge', 'api', 'document', 'navigator', src)
    .call(window, window, firebase, firebridge, {}, document, locks ? { locks } : {});
  return { document, connect: (id) => window.ProtocolYjs.connect(id), hide() { document.visibilityState = 'hidden'; document.fire('visibilitychange'); }, show() { document.visibilityState = 'visible'; document.fire('visibilitychange'); }, key() { document.fire('keydown'); } };
}

async function admin(fn) { await env.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); }); }
async function seed(P) {
  await admin(async (d) => {
    await setDoc(doc(d, 'users/lead'), { role: 'editor' });
    await setDoc(doc(d, 'protocols/' + P), { ownerUid: 'lead', title: 'A protocol' });
  });
}
async function record(P) { let r = null; await admin(async (d) => { const s = await getDoc(doc(d, `protocols/${P}/presence/lead`)); r = s.exists() ? s.data() : null; }); return r; }
const here = (P) => async () => !!(await record(P));
const gone = (P) => async () => !(await record(P));
/* How many heartbeats land in `ms`: the record's lastSeen changes on each. */
async function beats(P, ms) {
  const seen = new Set(); const t0 = Date.now();
  while (Date.now() - t0 < ms) { const r = await record(P); if (r && r.lastSeen) seen.add(String(r.lastSeen.toMillis ? r.lastSeen.toMillis() : JSON.stringify(r.lastSeen))); await sleep(50); }
  return seen.size;
}

section('1–3. presence follows the tab');
{
  const P = 'proto-vis'; await seed(P);
  const t = tab('lead');
  const conn = await t.connect(P);
  truthy('present while the tab is visible', await until(here(P), 3000));
  truthy('…and it beats (the record is rewritten)', (await beats(P, HEART * 5)) >= 2);
  t.hide();
  truthy('gone once the tab is hidden', await until(gone(P), 3000), 'the record is still there');
  await sleep(HEART * 4);
  truthy('and it stays gone: no heartbeat from a hidden tab', await gone(P)(), 'a heartbeat rewrote it');
  t.show();
  truthy('back when the tab is shown', await until(here(P), 3000));
  conn.disconnect();
  truthy('5. removed on disconnect', await until(gone(P), 3000));
  await sleep(HEART * 3);
  truthy('…and nothing writes it again', await gone(P)());
}

section('4. nobody at the page');
{
  const P = 'proto-idle'; await seed(P);
  const t = tab('lead');
  const conn = await t.connect(P);
  truthy('present at first', await until(here(P), 3000));
  truthy('gone once nobody has touched the page for the idle limit', await until(gone(P), IDLE + HEART * 6), 'still beating');
  await sleep(HEART * 4);
  truthy('…and no heartbeat brings it back', await gone(P)());
  t.key();
  truthy('back at the next key', await until(here(P), 2000));
  conn.disconnect();
  await until(gone(P), 3000);
}

section('6. two tabs of the same person');
{
  const P = 'proto-two'; await seed(P);
  const locks = makeLocks();
  const a = tab('lead', locks), b = tab('lead', locks);
  const ca = await a.connect(P);
  await until(here(P), 3000);
  const cb = await b.connect(P);
  const r0 = await record(P);
  truthy('one record for the person while both are open', !!r0);
  let n = 0; await admin(async (d) => { n = (await getDocs(collection(d, `protocols/${P}/presence`))).size; });
  truthy('…exactly one', n === 1, String(n));
  b.key(); a.hide();
  truthy('the second tab takes over when the first is hidden', (await until(async () => (await beats(P, HEART * 4)) >= 2, 4000)) || false);
  b.hide();
  truthy('both hidden: gone', await until(gone(P), 3000));
  ca.disconnect(); cb.disconnect();
}

await env.cleanup();
console.log(`\n${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
