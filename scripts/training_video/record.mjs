// Records a training video of the lab site: the real pages on the stage (stage.mjs: a made-up lab member, nothing
// reaching the lab's project), driven with a real pointer and keyboard in headless Chrome, the screen recorded
// with a caption band under it.
//
//   node scripts/training_video/record.mjs <script> [--shots] [--keep] [--only <scene id>[,<scene id>…]] [--no-write]
//
// Reads   scripts/training_video/<script>.mjs   default export { title, out, page, view, scenes: [{ id, title, run(R) }] }
// Writes  <out>.mp4    the video (H.264, no sound; the captions are in the picture)
//         <out>.jpg    its still
//         <out>.json   { title, duration, chapters: [{ id, n, title, t0, t1 }], captions: [[seconds, text]…] } — the lab
//                      site reads the chapters (the Lab Notebook's help, the training page)
//   --shots     a PNG at the end of every caption, in out/ (git-ignored), to read a take before keeping it. On its own
//               it still writes <out>.*: add --no-write for a take that is only to be looked at
//   --keep      keep the frames (out/<script>-frames/)
//   --only      record only these scenes (to work on one); implies --no-write
//   --no-write  leave <out>.* alone; the take goes to out/<script>.mp4
//
// The browser can ask only the stage (and Google's font files) for anything: every other host fails to resolve
// (--host-resolver-rules), in every frame and worker. Whatever a page tried to reach outside is listed after the take,
// and a take that tried to reach the lab's own services is not kept.
//
// Needs Node 22+, ffmpeg (TV_FFMPEG, or on the PATH) and Chrome (TV_CHROME; otherwise the one installed). The
// recorder follows scientia/demokit/record.mjs (the app's feature demonstrations): frames timed by when Chrome
// captured them, a pointer and key presses drawn into the page. What differs: the page is the lab site in a frame
// (so the pointer is forwarded from every frame), there is a caption band, chapters and title cards.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startStage, ROOT } from './stage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2), flag = f => argv.includes('--' + f), opt = f => { const i = argv.indexOf('--' + f); return i >= 0 ? argv[i + 1] : null; };
const name = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--only');
if (!name) { console.log('node scripts/training_video/record.mjs <script> [--shots] [--keep] [--only <scene>] [--no-write]'); process.exit(2); }
const scriptFile = path.join(HERE, name + '.mjs');
if (!existsSync(scriptFile)) { console.log('no script: ' + scriptFile); process.exit(2); }
const D = (await import(pathToFileURL(scriptFile).href)).default;
if (!D || !D.out || !Array.isArray(D.scenes) || !D.scenes.length) { console.log(name + '.mjs must export default { title, out, scenes }'); process.exit(2); }
const only = opt('only') ? opt('only').split(',') : null;
const scenes = only ? D.scenes.filter(s => only.includes(s.id) || s.always) : D.scenes;
if (!scenes.length) { console.log('no such scene: ' + opt('only')); process.exit(2); }
const write = !only && !flag('no-write');
const [VW, VH] = D.view || [1280, 720], BAND = D.band || 80, DPR = D.dpr || 1.5, FPS = D.fps || 20;
const FFMPEG = process.env.TV_FFMPEG || 'ffmpeg';
const CHROME = [process.env.TV_CHROME, process.env.SIS_CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
  path.join(homedir(), 'Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')].find(p => p && existsSync(p));
if (!CHROME) { console.log('no Chrome found: set TV_CHROME to its program'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms)), J = JSON.stringify;
const OUT = path.join(HERE, 'out'); mkdirSync(OUT, { recursive: true });
const frames = path.join(OUT, name + '-frames'); rmSync(frames, { recursive: true, force: true }); mkdirSync(frames, { recursive: true });

const stage = await startStage({ quiet: true });
const port = String(9300 + Math.floor(Math.random() * 600)), profile = await mkdtemp(path.join(tmpdir(), 'tv-rec-'));
// the only hosts the recording browser can resolve: the stage, and the fonts the pages are set in
const ALLOW = ['127.0.0.1', 'localhost', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const LAB = /cloudfunctions\.net|firebase|googleapis\.com|gstatic\.com\/firebasejs|mcgheelab/i;   // the lab's project and site: a take that asked for these is thrown away
const chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--host-resolver-rules=MAP * ~NOTFOUND , ' + ALLOW.map(h => 'EXCLUDE ' + h).join(' , '), '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings', '--force-color-profile=srgb', '--autoplay-policy=no-user-gesture-required',
  '--disable-features=IsolateSandboxedIframes,Translate', '--force-device-scale-factor=' + DPR, '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--window-size=' + VW + ',' + (VH + BAND), 'about:blank'], { stdio: 'ignore' });
let code = 1, ws = null;
const done = async () => { try { ws && ws.close(); } catch { } try { chrome.kill(); } catch { } await stage.close().catch(() => { }); await sleep(400); await rm(profile, { recursive: true, force: true }).catch(() => { }); if (!flag('keep')) rmSync(frames, { recursive: true, force: true }); process.exit(code); };
const watchdog = setTimeout(() => { console.log('record: no end after 15 minutes — stopped'); done(); }, 900000);

try {
  let targets = [];
  for (let i = 0; i < 200 && !targets.length; i++) { try { targets = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).filter(t => t.type === 'page'); } catch { } if (!targets.length) await sleep(200); }
  if (!targets.length) throw new Error('Chrome did not open its debugging port (' + CHROME + ')');
  ws = new WebSocket(targets[0].webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  let seq = 0; const pend = new Map(), errs = [], shots = [], outside = new Map();
  let casting = false, nFrame = 0, cutMs = 0, resumeAt = 0, chooser = null; const clock = () => Date.now() - cutMs;
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); return; }
    if (d.method === 'Runtime.exceptionThrown') errs.push((d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text || '').slice(0, 400));
    if (d.method === 'Network.requestWillBeSent') { const u = d.params.request && d.params.request.url || ''; if (/^(https?|wss?):/i.test(u)) { let h = ''; try { h = new URL(u).hostname; } catch { } if (!ALLOW.includes(h)) outside.set(u.split('?')[0].slice(0, 160), (outside.get(u.split('?')[0].slice(0, 160)) || 0) + 1); } }
    if (d.method === 'Page.fileChooserOpened' && chooser) { const c = chooser; chooser = null; send('DOM.setFileInputFiles', { files: c.files, backendNodeId: d.params.backendNodeId }).then(() => c.done(true)); }
    if (d.method === 'Page.screencastFrame') {
      send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
      if (!casting) return;
      const ts = d.params.metadata && d.params.metadata.timestamp, cap = ts > 1e9 ? ts * 1000 : Date.now();
      if (cap < resumeAt) return;
      const file = path.join(frames, 'f' + String(++nFrame).padStart(6, '0') + '.jpg'); writeFileSync(file, Buffer.from(d.params.data, 'base64')); shots.push({ t: cap - cutMs, file });
    }
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++seq; pend.set(i, r); ws.send(J({ id: i, method, params })); });
  const ev = async expr => { const r = await send('Runtime.evaluate', { expression: '(async()=>{' + expr + '})()', awaitPromise: true, returnByValue: true, userGesture: true }); const ex = r.result?.exceptionDetails; if (ex) throw new Error('in the page: ' + (ex.exception?.description || ex.text)); return r.result?.result?.value; };
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Network.enable');
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  await send('Browser.grantPermissions', { origin: stage.base, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }).catch(() => { });
  await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH + BAND, deviceScaleFactor: DPR, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  // every frame under the theater tells it where the pointer is and which keys go down, so the recording shows them
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { if (window === top) return;
    const off = () => { let x = 0, y = 0, w = window; try { while (w !== top) { const r = w.frameElement.getBoundingClientRect(); x += r.left; y += r.top; w = w.parent; } } catch (e) { } return [x, y]; };
    ['mousemove', 'mousedown', 'mouseup'].forEach(t => addEventListener(t, e => { try { const o = off(); top.__tv && top.__tv.ptr(t, e.clientX + o[0], e.clientY + o[1], e.button); } catch (x) { } }, true));
    addEventListener('keydown', e => { try { top.__tv && top.__tv.key(e); } catch (x) { } }, true); })()` });
  await send('Page.navigate', { url: `${stage.base}/__theater?w=${VW}&h=${VH}&band=${BAND}&page=${encodeURIComponent(D.page || '/rm/pages/notebook.html')}` });

  /* ---------- what a script drives the site with ---------- */
  const KEYS = { Enter: [13, 'Enter', '\r'], Escape: [27, 'Escape'], Tab: [9, 'Tab'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'], ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
    Control: [17, 'ControlLeft'], Alt: [18, 'AltLeft'], Shift: [16, 'ShiftLeft'], ' ': [32, 'Space', ' '] };
  const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
  let mx = VW / 2, my = VH / 2, held = 0, t0 = 0, capAt = 0, capLen = 0, chapN = 0;
  const captions = [], chapters = [];
  const WIN = { top: 'window', nb: '__tv.nb()', app: '__tv.app()' };
  const inWin = (where, expr) => ev(`const w = ${WIN[where] || WIN.top}; if (!w) return null; return await w.eval(${J('(async () => { ' + expr + ' })()')})`);
  const strip = html => html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const R = {
    sleep, wait: sleep, view: [VW, VH], base: stage.base, assets: path.join(HERE, 'assets'),
    /** Run in the theater (top), the notebook page (nb) or the app inside it (app). The text is a function body: use `return`. */
    top: expr => ev(expr), nb: expr => inWin('nb', expr), app: expr => inWin('app', expr),
    async until(where, expr, ms = 15000) { const t = Date.now(); for (;;) { const v = await inWin(where, 'return ' + expr).catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error('never true in ' + where + ': ' + expr); await sleep(120); } },
    /** Where something is, in the window: [x, y], or { in: 'top' | 'nb' | 'app', sel | text | js, dx, dy } — dx / dy from its top-left corner (a fraction below 1 is a share of its size; default the middle). */
    async rect(target) {
      const o = typeof target === 'string' ? { in: 'app', sel: target } : target, where = o.in || 'app';
      const pick = o.js ? '(' + o.js + ')' : o.text != null ? '[...document.querySelectorAll(' + J(o.sel || 'button, a, [role=button], .op, li, span, div') + ')].filter(e => e.getClientRects().length && e.textContent.includes(' + J(o.text) + ')).sort((a, b) => a.textContent.length - b.textContent.length)[0]' : 'document.querySelector(' + J(o.sel) + ')';
      const r = await inWin(where, `const e = ${pick}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
      if (!r) throw new Error('not on the page (' + where + '): ' + (o.text != null ? '“' + o.text + '”' : o.sel || o.js));
      const g = where === 'top' ? { x: 0, y: 0 } : await ev(`return __tv.origin(${J(where)})`);
      if (!g) throw new Error('the ' + where + ' frame is not there');
      return { x: r.x + g.x, y: r.y + g.y, w: r.w, h: r.h };
    },
    async point(target) {
      if (Array.isArray(target)) return { x: target[0], y: target[1] };
      const r = await R.rect(target), f = (v, size) => v == null ? size / 2 : Math.abs(v) < 1 ? v * size : v;
      return { x: r.x + f(target.dx, r.w), y: r.y + f(target.dy, r.h) };
    },
    /** The pointer travels there (eased), as a hand would. */
    async move(target, ms) {
      const p = await R.point(target), dist = Math.hypot(p.x - mx, p.y - my); ms = ms == null ? Math.min(1100, 320 + dist * 1.25) : ms;
      const n = Math.max(2, Math.round(ms / 16)), x0 = mx, y0 = my;
      for (let i = 1; i <= n; i++) { const k = i / n, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; mx = x0 + (p.x - x0) * e; my = y0 + (p.y - y0) * e;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my, button: held ? 'left' : 'none', buttons: held }); await sleep(16); }
      return p;
    },
    async down(button = 'left') { held = button === 'right' ? 2 : 1; await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx, y: my, button, buttons: held, clickCount: 1 }); },
    async up(button = 'left') { held = 0; await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx, y: my, button, buttons: 0, clickCount: 1 }); },
    /** Go there, rest a moment, click. { spot: true } rings the target first, so the viewer sees what is about to be pressed. */
    async click(target, o = {}) {
      if (target) { if (o.spot) await R.spot(target, o.spotMs); await R.move(target, o.ms); }
      await sleep(o.rest == null ? 260 : o.rest); await R.down(o.button); await sleep(80); await R.up(o.button); if (o.spot) await ev('__tv.spot(null); return 1'); await sleep(o.after == null ? 500 : o.after);
    },
    async dblclick(target) { await R.move(target); await sleep(200); for (const n of [1, 2]) { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx, y: my, button: 'left', buttons: 1, clickCount: n }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx, y: my, button: 'left', buttons: 0, clickCount: n }); await sleep(60); } await sleep(450); },
    rclick: (target, o = {}) => R.click(target, Object.assign({ button: 'right' }, o)),
    async drag(from, to, o = {}) { await R.move(from); await sleep(260); await R.down(); await sleep(200); for (const v of o.via || []) await R.move(v, o.viaMs || 500); await R.move(to, o.ms || 1300); await sleep(o.hold == null ? 300 : o.hold); await R.up(); await sleep(o.after == null ? 600 : o.after); },
    /** A ring round something for the viewer's eye: R.spot(target, ms) shows it for ms (default 1100) and leaves it on; R.spot(null) takes it away. */
    async spot(target, ms) { if (!target) { await ev('__tv.spot(null); return 1'); return; } const r = await R.rect(target); await ev(`__tv.spot(${J(Object.assign({ round: !!target.round, pad: target.pad }, r))}); return 1`); await sleep(ms == null ? 1100 : ms); },
    async wheel(dy, target) { if (target) await R.move(target); await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mx, y: my, deltaX: 0, deltaY: dy }); await sleep(350); },
    async key(key, o = {}) {
      const m = (o.ctrl ? MOD.ctrl : 0) | (o.alt ? MOD.alt : 0) | (o.shift ? MOD.shift : 0), k = KEYS[key], one = key.length === 1;
      const p = { key, modifiers: m, windowsVirtualKeyCode: k ? k[0] : one ? key.toUpperCase().charCodeAt(0) : 0, code: k ? k[1] : one && /[a-z]/i.test(key) ? 'Key' + key.toUpperCase() : '' };
      const text = k ? k[2] : one && !(m & (MOD.ctrl | MOD.alt)) ? key : undefined;
      const cmd = (m & MOD.ctrl) && !(m & MOD.alt) && one ? ({ c: 'copy', x: 'cut', v: 'paste', a: 'selectAll', z: m & MOD.shift ? 'redo' : 'undo', y: 'redo' })[key.toLowerCase()] : null;
      await send('Input.dispatchKeyEvent', Object.assign({ type: text ? 'keyDown' : 'rawKeyDown' }, p, text ? { text, unmodifiedText: text } : {}, cmd ? { commands: [cmd] } : {})); await sleep(50);
      await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, p)); await sleep(o.after == null ? 350 : o.after);
    },
    /** Typed a letter at a time, at a person's pace. */
    async type(text, ms = 55) { for (const ch of text) { if (ch === '\n') { await R.key('Enter', { after: ms }); continue; }
      const vk = /[a-z0-9 ]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : 0;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: vk }); await sleep(ms + Math.random() * 35); } await sleep(350); },
    /** Answer the site's file window: await R.files(['scratch_0h.jpg'], () => R.click(…)). Names are files in assets/. */
    async files(names, action) {
      const files = names.map(f => path.resolve(HERE, 'assets', f)); for (const f of files) if (!existsSync(f)) throw new Error('no such file: ' + f);
      const got = new Promise(res => { chooser = { files, done: res }; setTimeout(() => { if (chooser) { chooser = null; res(false); } }, 10000); });
      await action(); if (!await got) throw new Error('the site did not ask for a file'); await sleep(700);
    },
    /** A wait the viewer should not sit through: what happens inside is not recorded and its time is cut from the take. */
    async cut(fn) { await sleep(250); casting = false; const a = Date.now(); try { await fn(); } finally { cutMs += Date.now() - a; resumeAt = Date.now(); casting = true; } await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx + 1, y: my, button: 'none' }); await sleep(450); },
    /** The caption under the picture. The one before it stays long enough to be read (about 15 characters a second, 2.4 s at least) before this one takes its place. */
    async say(html) {
      await R.read();
      if (flag('shots') && captions.length) await R.shot(String(captions.length).padStart(2, '0'));
      await ev(`__tv.say(${J(html || '')}); return 1`); await sleep(260);
      capAt = Date.now(); capLen = strip(html || '').length;
      if (html) { captions.push([Math.max(0, Math.round((clock() - t0) / 100) / 10), strip(html)]); console.log('  ' + String(captions[captions.length - 1][0]).padStart(6) + ' s  ' + strip(html)); }
    },
    /** Wait until the caption on screen has had its reading time. */
    async read(extra = 0) { const need = capLen ? Math.max(2400, capLen * 62) + extra : 0, left = capAt + need - Date.now(); if (left > 0) await sleep(left); },
    /** A card over the whole picture: R.card('<div class="kick">…</div><h1>…</h1><p>…</p>', ms). */
    async card(html, ms = 4000) { await ev(`__tv.cursor(false); __tv.card(${J(html)}); return 1`); await sleep(ms); },
    async uncard() { await ev('__tv.card(null); __tv.cursor(true); return 1'); await sleep(650); },
    async shot(tag) { const sh = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path.join(OUT, name + '-' + tag + '.png'), Buffer.from(sh.result.data, 'base64')); },
  };

  await R.until('top', `!!(window.__tv && __tv.nb() && __tv.nb().document.readyState === 'complete')`, 40000);
  if (D.before) await D.before(R);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my, button: 'none' }); await sleep(400);
  await send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: Math.round(VW * DPR), maxHeight: Math.round((VH + BAND) * DPR) }); casting = true; t0 = clock();
  for (let k = 1; k <= 4; k++) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx + (k % 2), y: my, button: 'none' }); await sleep(40); }
  for (const s of scenes) {
    const at = Math.max(0, Math.round((clock() - t0) / 100) / 10);
    if (s.title) { chapN++; chapters.push({ id: s.id, n: chapN, title: s.title, t0: at }); console.log('\n' + String(at).padStart(8) + ' s  — ' + chapN + ' · ' + s.title); }
    await ev(`__tv.chapter(${s.title ? chapN : 0}, ${J(s.title || '')}); return 1`);
    try { await s.run(R); await R.read(); } catch (e) { await R.shot('fail').catch(() => { }); throw new Error('scene “' + s.id + '”: ' + (e.message || e) + ' — see out/' + name + '-fail.png'); }
    if (flag('shots')) await R.shot(String(captions.length).padStart(2, '0') + '-end-' + s.id);
  }
  await sleep(600);
  casting = false; const tEnd = clock(); await send('Page.stopScreencast');
  if (errs.length) console.log('  (the page threw while it was recorded:\n    ' + [...new Set(errs)].slice(0, 6).join('\n    ') + ')');
  if (shots.length < 5) throw new Error('only ' + shots.length + ' frames came from Chrome');
  if (outside.size) {
    const asked = [...outside.keys()], lab = asked.filter(u => LAB.test(u) && !ALLOW.some(h => u.includes('//' + h + '/')));
    console.log('  (asked for outside the stage, and refused: ' + asked.length + '\n    ' + asked.slice(0, 12).join('\n    ') + ')');
    if (lab.length) throw new Error('a page tried to reach the lab\u2019s own services (' + lab[0] + '). The request was refused, and this take is not kept: stage that call (stage.mjs, stage-stub.js, stage-app.js) and record again');
  }

  /* ---------- frames → video (each frame stays until the next one came) ---------- */
  shots.sort((a, b) => a.t - b.t);
  { const gap = 1000 / FPS - 1, keep = []; for (const s of shots) { if (!keep.length || s.t - keep[keep.length - 1].t >= gap) keep.push(s); else keep[keep.length - 1] = Object.assign(s, { t: keep[keep.length - 1].t }); } shots.length = 0; shots.push(...keep); }
  const list = shots.map((s, i) => `file '${s.file.split(path.sep).join('/')}'\nduration ${Math.max(.004, ((shots[i + 1] ? shots[i + 1].t : Math.max(tEnd, s.t + 40)) - s.t) / 1000).toFixed(3)}`).join('\n') + `\nfile '${shots[shots.length - 1].file.split(path.sep).join('/')}'\n`;
  const lead = (shots[0].t - t0) / 1000;
  writeFileSync(path.join(frames, 'list.txt'), list);
  const outBase = write ? path.resolve(ROOT, D.out) : path.join(OUT, name); mkdirSync(path.dirname(outBase), { recursive: true });
  const mp4 = outBase + '.mp4', jpg = outBase + '.jpg';
  const ff = args => { const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' }); if (r.error) throw new Error('ffmpeg did not run (' + FFMPEG + '): ' + r.error.message); if (r.status) throw new Error('ffmpeg: ' + (r.stderr || '').slice(-600)); };
  console.log('\n  encoding ' + shots.length + ' frames…');
  ff(['-f', 'concat', '-safe', '0', '-i', path.join(frames, 'list.txt'), '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(D.crf || 25), '-tune', 'animation',
    '-g', String(FPS * 4), '-movflags', '+faststart', '-an', '-t', ((tEnd - shots[0].t) / 1000).toFixed(2), mp4]);   // a keyframe every 4 s: the site seeks to chapters
  const dur = Math.round((tEnd - shots[0].t) / 100) / 10, fix = t => Math.max(0, Math.round((t - lead) * 10) / 10);
  ff(['-ss', String(D.poster == null ? 1.5 : D.poster), '-i', mp4, '-frames:v', '1', '-vf', 'scale=1280:-2:flags=lanczos', '-q:v', '4', jpg]);
  chapters.forEach((c, i) => { c.t0 = fix(c.t0); c.t1 = chapters[i + 1] ? fix(chapters[i + 1].t0) : dur; });
  const bytes = statSync(mp4).size, v = createHash('sha256').update(readFileSync(mp4)).digest('hex').slice(0, 8);
  const meta = { title: D.title || name, video: path.basename(mp4), poster: path.basename(jpg), v, made: new Date().toISOString().slice(0, 10), duration: dur, width: Math.round(VW * DPR), height: Math.round((VH + BAND) * DPR), bytes,
    chapters, captions: captions.map(([t, say]) => [fix(t), say]) };
  writeFileSync(outBase + '.json', JSON.stringify(meta, null, 1) + '\n');
  console.log(`recorded ${name}: ${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, '0')}, ${shots.length} frames, ${(bytes / 1048576).toFixed(1)} MB → ${path.relative(ROOT, mp4)} · ${chapters.length} chapters, ${captions.length} captions`);
  code = 0;
} catch (e) { console.log('record: ' + (e.message || e)); }
clearTimeout(watchdog);
await done();
