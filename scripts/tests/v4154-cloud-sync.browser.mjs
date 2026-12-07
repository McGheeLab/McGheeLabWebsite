/* V4.154 — rm/scientia/cloud-sync.js answers an idle pull itself, and calls the hub when it must.
 * V4.156 — and calls it while a change waits for a sync on the hub (a cursor on the hub doc behind seq), backing off.
 *
 * Everything is served by page.route on made-up hosts: the page, cloud-sync.js (read from disk), a stand-in for the
 * Firebase SDK whose hub listener the test drives, and the hub function (counted, never the real one). No server, no
 * request leaves the machine.
 *
 * Run:
 *   node <browser-automation skill>/browser.mjs about:blank --script scripts/tests/v4154-cloud-sync.browser.mjs
 *   CS_FILE=/path/to/other/cloud-sync.js …   (another version of the file, e.g. the one before V4.154)
 * The result's `failed` list is empty when every check passed.
 */
import fs from 'node:fs';
const CS = fs.readFileSync(process.env.CS_FILE || new URL('../../rm/scientia/cloud-sync.js', import.meta.url), 'utf8');
const SITE = 'https://lab.example.test', FN = 'https://us-central1-mcgheelab-f56cc.cloudfunctions.net';
/* The hub doc as the listener sees it: every sync's cursor at seq unless `x` says otherwise. */
const H = (seq, x) => Object.assign({ sid: 's1', seq, minSeq: 0, conflictsN: 0, upSeq: seq, tickSeq: seq, taskSeq: seq, whenSeq: seq, actCursor: seq, noteCursor: seq }, x || {});
const SDK = `window.firebase = {
  apps: [], initializeApp() { this.apps.push(1); },
  auth() { const u = { uid: 'u1', getIdToken: async () => 'tok' }; return { currentUser: u, onAuthStateChanged(cb) { setTimeout(() => cb(u)); return () => {}; } }; },
  firestore() { return { doc() { return { onSnapshot(opts, next) { if (typeof opts === 'function') next = opts; window.__emit = (d, fromCache) => next({ data: () => d, metadata: { fromCache: !!fromCache } }); window.__emit(${JSON.stringify(H(10))}, false); return () => {}; } }; } }; },
};`;

export default async function run(page) {
  // the page's own world (patchright evaluates in an isolated one by default, where cloud-sync's fetch is not seen)
  const ev = (fn, arg) => page.evaluate(fn, arg, undefined, false).catch(e => { if (/Too many arguments/.test(e.message)) return page.evaluate(fn, arg); throw e; });
  let calls = 0;
  await page.route(SITE + '/**', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/rm/scientia/t.html') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><script src="cloud-sync.js"></script></head><body></body></html>' });
    if (u.pathname === '/rm/scientia/cloud-sync.js') return route.fulfill({ contentType: 'text/javascript', body: CS });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route('https://www.gstatic.com/**', route => route.fulfill({ contentType: 'text/javascript', body: /firebase-app-compat/.test(route.request().url()) ? SDK : '' }));
  await page.route(FN + '/**', route => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
    if (/\/api\/sync\/pull/.test(route.request().url())) calls++;
    return route.fulfill({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, cors), body: JSON.stringify({ ok: true, sid: 's1', seq: 10, head: 10, more: false, conflicts: 0, ops: [], from: 'hub' }) });
  });

  const results = [], failed = [];
  const check = (name, ok, detail) => { results.push((ok ? 'ok    ' : 'FAIL  ') + name + (detail ? '  — ' + detail : '')); if (!ok) failed.push(name); };
  const fresh = async () => { await page.goto(SITE + '/rm/scientia/t.html'); await page.waitForFunction(() => window.__sisCloud && (window.__sisCloud.fresh || window.__sisCloud.seq >= 0)); };
  /** one pull as Scientia makes it; returns { from: 'here' | 'hub', calls made by it } */
  const pull = async (q, during) => {
    const before = calls;
    const j = await ev(async ({ q, during }) => {
      const p = fetch('api/sync/pull?conn=c1&since=10&sid=s1&wait=1&c=0&' + q).then(r => r.json());
      if (during) setTimeout(() => window.__emit(during.d, during.cache), 100);
      return p;
    }, { q, during });
    return { from: j.from === 'hub' ? 'hub' : 'here', calls: calls - before, j };
  };

  await fresh();
  let r = await pull('active=0');
  check('nobody at it, nothing new: answered here, the hub not called', r.from === 'here' && r.calls === 0, JSON.stringify(r));
  check('…the answer says nothing new, at the seq the app asked from', r.j.ok && r.j.seq === 10 && r.j.head === 10 && r.j.more === false && r.j.ops.length === 0 && r.j.sid === 's1' && r.j.conflicts === 0, JSON.stringify(r.j));
  r = await pull('active=1');
  check('someone at it, first pull: the hub is called (its RM syncs run)', r.from === 'hub' && r.calls === 1);
  r = await pull('active=1');
  check('…the next pull within two minutes: answered here', r.from === 'here' && r.calls === 0);
  await ev(() => { window.__sisCloud.callAt = Date.now() - 2 * 60 * 1000 - 1; });
  r = await pull('active=1');
  check('…two minutes on: the hub is called again (a heartbeat)', r.from === 'hub' && r.calls === 1);
  r = await pull('active=0', { d: H(11) });
  check('a change arrives during the wait: the hub is called, even with nobody at it', r.from === 'hub' && r.calls === 1);

  await fresh(); await ev((d) => window.__emit(d, true), H(10));
  r = await pull('active=0');
  check('the listener speaks from its cache (offline, not yet heard): the hub is called', r.from === 'hub' && r.calls === 1);
  await fresh(); await ev((d) => window.__emit(d, false), H(10, { sid: 's2' }));
  r = await pull('active=0');
  check('another sid (the record was replaced): the hub is called, so the app is told to reset', r.from === 'hub' && r.calls === 1);
  await fresh(); await ev((d) => window.__emit(d, false), H(10, { minSeq: 11 }));
  r = await pull('active=0');
  check('the log was trimmed past where the app is: the hub is called', r.from === 'hub' && r.calls === 1);
  await fresh(); await ev((d) => window.__emit(d, false), H(10, { conflictsN: 2 }));
  r = await pull('active=0');
  check('the conflicts changed: the hub is called', r.from === 'hub' && r.calls === 1);
  await fresh(); await ev(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
  r = await pull('active=0');
  check('the browser says it is offline: the hub is called (and the app shows it cannot reach it)', r.from === 'hub' && r.calls === 1);

  // an hour of a tab nobody is at: 40 pulls (the waits shortened), each woken by a write to the hub doc that is not a change (a sync's stamp)
  await fresh();
  const before = calls;
  for (let i = 0; i < 40; i++) await pull('active=0', { d: H(10, { stampedAt: i }) });
  check('40 pulls of a tab nobody is at, each woken by a stamp on the hub doc: no call to the hub', calls - before === 0, (calls - before) + ' calls');

  // V4.156 — the tab's own edit: seq moves to 11 with no call (the app pulls from 11), and the syncs have not looked yet
  const pull11 = async (q) => {
    const b = calls;
    const j = await ev(async (q) => fetch('api/sync/pull?conn=c1&since=11&sid=s1&wait=1&c=0&' + q).then(r => r.json()), q);
    return { from: j.from === 'hub' ? 'hub' : 'here', calls: calls - b };
  };
  const back = (ms) => ev((ms) => { window.__sisCloud.callAt = Date.now() - ms; }, ms);
  await fresh(); await ev((d) => window.__emit(d, false), H(11, { upSeq: 10, tickSeq: 10 })); await back(0);
  r = await pull11('active=0');
  check('own edit, its syncs not yet run, the hub called a moment ago: answered here', r.from === 'here' && r.calls === 0);
  await back(60 * 1000 + 1);
  r = await pull11('active=0');
  check('…a minute on, nobody at it: the hub is called, so the edit reaches RM', r.from === 'hub' && r.calls === 1);
  r = await pull11('active=0');
  check('…the pull after it: answered here', r.from === 'here' && r.calls === 0);
  await ev((d) => window.__emit(d, false), H(11, { upSeq: 11, tickSeq: 10, stampedAt: 1 }));   // syncUp ran; ticks waits for its interval
  await back(60 * 1000 + 1);
  r = await pull11('active=0');
  check('…a sync still behind and nothing moved: called again a minute on, and the wait doubles', r.from === 'hub' && r.calls === 1 && (await ev(() => window.__sisCloud.lagMs)) === 2 * 60 * 1000);
  await back(60 * 1000 + 1);
  r = await pull11('active=0');
  check('…a minute later: answered here (two minutes now)', r.from === 'here' && r.calls === 0);
  await ev((d) => window.__emit(d, false), H(11, { stampedAt: 2 }));   // every sync has looked
  await back(60 * 60 * 1000);
  r = await pull11('active=0');
  check('every sync has looked: an hour on, nobody at it, answered here', r.from === 'here' && r.calls === 0);
  await ev((d) => window.__emit(d, false), { sid: 's1', seq: 11, minSeq: 0, conflictsN: 0 });   // a hub no sync has looked at since V4.154
  await back(60 * 1000 + 1);
  r = await pull11('active=0');
  check('a hub with no cursors yet: the hub is called', r.from === 'hub' && r.calls === 1);
  await ev((d) => window.__emit(d, false), H(11, { tickSeq: 10 }));
  let n = 0; for (const ms of [2, 4, 8, 16, 30, 30]) { await back(ms * 60 * 1000 + 1); n += (await pull11('active=0')).calls; }
  check('a sync that never catches up (switched off): the calls thin out to one every half hour', n === 6 && (await ev(() => window.__sisCloud.lagMs)) === 30 * 60 * 1000, n + ' calls, wait ' + (await ev(() => window.__sisCloud.lagMs)));

  return { failed, results };
}
