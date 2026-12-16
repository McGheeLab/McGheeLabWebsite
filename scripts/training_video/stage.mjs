// The stage: the lab site served from this working tree to a made-up lab member, with nothing reaching the lab's
// project. For recording training videos (record.mjs) and for trying an RM page by hand before it ships.
//
//   node scripts/training_video/stage.mjs [port]      then open the address it prints
//
// What is changed in flight, and nothing else:
//   - every page loses the Firebase SDK and the scripts that need a real sign-in; an RM page (rm/pages/*.html) gets
//     stage-stub.js first: a signed-in lab member "Sam Rivera" on an empty in-memory database;
//   - the web Scientia gets stage-app.js in place of cloud-sync.js: its notebook stays in this browser, and it starts
//     with one made-up project assigned in RM and one of the student's own;
//   - the app's api/… calls and the service worker answer 404.
// The stage answers only what is asked of it. A page's own code can still name an outside address (a CDN, a Cloud
// Function), so the browser that opens the stage is what keeps those from leaving: record.mjs lets it resolve only
// this server and the font hosts, and the help's test refuses every request that is not to this server.
// /__theater?page=<path> is the recorder's page: the site in a 16:9 window with a caption band under it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.mp4': 'video/mp4',
  '.webmanifest': 'application/manifest+json', '.md': 'text/markdown; charset=utf-8', '.vtt': 'text/vtt' };
// what an RM page loads that needs the real project (the stub stands in for all of it)
const DROP = [/[ \t]*<script[^>]*gstatic\.com\/firebasejs[^>]*><\/script>\n?/g,
  /[ \t]*<script[^>]*\/rm\/js\/(firebase-bridge|chat-alert-watch|profile-bootstrap|local-cache|util|api-firestore-adapter|api-routes|sync-status|activity-signals|build-check)\.js[^>]*><\/script>[^\n]*\n?/g];
const STUB = '<script src="/__stage/stage-stub.js"></script>\n  <script>const firebridge = window.__stageBridge;</script>\n';

const THEATER = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Theater</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=Source+Serif+4:wght@400;600&display=swap" rel="stylesheet">
<style>
html,body{margin:0;height:100%;overflow:hidden;background:#15181b;font-family:Archivo,system-ui,sans-serif}
#stage{position:absolute;left:0;top:0;border:0;background:#fff}
#band{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:18px;padding:0 26px;box-sizing:border-box;background:#15181b;color:#f4f1ea;border-top:1px solid #2a2f35}
#chap{flex:none;max-width:250px;font:600 11.5px/1.35 Archivo,system-ui,sans-serif;letter-spacing:.09em;text-transform:uppercase;color:#8fd3c4}
#chap b{display:block;font-weight:600;color:#7d858d;letter-spacing:.09em}
#cap{flex:1;min-width:0;font:500 20px/1.32 Archivo,system-ui,sans-serif;letter-spacing:-.003em;transition:opacity .22s}
#cap.out{opacity:0}
#cap kbd,#key kbd{font:600 14px/1 Archivo,system-ui,sans-serif;border:1px solid rgba(255,255,255,.45);border-radius:5px;padding:3px 7px;background:rgba(255,255,255,.12);margin:0 1px}
#cap b{color:#8fd3c4;font-weight:600}
#key{flex:none;display:flex;gap:4px;align-items:center;opacity:0;transition:opacity .15s;color:#fff;font:600 14px/1 Archivo,system-ui,sans-serif}
#key.on{opacity:1}
#card{position:absolute;left:0;top:0;display:flex;flex-direction:column;justify-content:center;box-sizing:border-box;padding:0 110px;background:#f4f1ea;color:#1f1d1a;opacity:0;pointer-events:none;transition:opacity .45s;z-index:20}
#card.on{opacity:1}
#card .kick{font:600 15px/1 Archivo,system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#12695e;margin-bottom:18px}
#card h1{margin:0 0 16px;font:600 58px/1.06 'Source Serif 4',Georgia,serif;letter-spacing:-.015em}
#card p{margin:0 0 10px;max-width:880px;font:400 25px/1.4 'Source Serif 4',Georgia,serif;color:#4c4841}
#card .small{font:500 17.5px/1.45 Archivo,system-ui,sans-serif;color:#7a756c;margin-top:16px}
#card p b{color:#12695e;font-weight:600}
#card ul{margin:10px 0 0;padding-left:26px;font:400 23px/1.5 'Source Serif 4',Georgia,serif;color:#3a3732}
#card .cols{display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:8px}
#card .col{border:1px solid #d9d3c5;border-radius:14px;padding:22px 26px 20px;background:#fbf9f4}
#card .col h2{margin:0 0 4px;font:700 27px/1.15 Archivo,system-ui,sans-serif}
#card .col .sub{margin:0 0 10px;font:500 17px/1.35 Archivo,system-ui,sans-serif;color:#12695e}
#card .col ul{margin:0;padding-left:22px;font:400 19.5px/1.5 'Source Serif 4',Georgia,serif}
#cur{position:absolute;left:0;top:0;z-index:40;pointer-events:none;width:26px;height:26px;will-change:transform;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4));transition:opacity .2s}
#cur.dn{scale:.86}#cur.off{opacity:0}
#rip{position:absolute;z-index:39;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:2.5px solid rgba(18,105,94,.9);opacity:0}
#rip.go{animation:rip .5s ease-out}@keyframes rip{from{opacity:.95;transform:scale(.3)}to{opacity:0;transform:scale(1.3)}}
#chip{position:absolute;left:0;top:0;z-index:41;pointer-events:none;display:none;align-items:center;gap:8px;padding:7px 12px 7px 9px;border-radius:9px;background:#fff;color:#1f1d1a;border:1px solid #c9c2b3;box-shadow:0 6px 18px rgba(0,0,0,.28);font:600 13.5px/1 Archivo,system-ui,sans-serif;white-space:nowrap}
#chip.on{display:inline-flex}#chip i{display:inline-block;width:22px;height:16px;border-radius:3px;background:linear-gradient(135deg,#6f7b80,#b8c1c4)}
#spot{position:absolute;z-index:38;pointer-events:none;border:3px solid #e8590c;border-radius:12px;box-shadow:0 0 0 5px rgba(232,89,12,.22);opacity:0;transition:opacity .2s}
#spot.on{opacity:1;animation:spot 1s ease-in-out infinite}@keyframes spot{50%{box-shadow:0 0 0 11px rgba(232,89,12,.10)}}
</style></head><body>
<iframe id="stage" title="The lab site" allow="clipboard-read; clipboard-write; fullscreen"></iframe>
<div id="card"></div><div id="spot"></div><div id="rip"></div><div id="chip"></div>
<div id="band"><div id="chap"></div><div id="cap"></div><div id="key"></div></div>
<div id="cur"><svg viewBox="0 0 22 22" width="26" height="26"><path d="M3 2 L3 17.5 L7.3 13.6 L10 19.8 L12.6 18.7 L9.9 12.6 L15.6 12.3 Z" fill="#111" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></svg></div>
<script>
(function () {
  var q = new URLSearchParams(location.search), W = +q.get('w') || 1280, H = +q.get('h') || 720, B = +q.get('band') || 80;
  var $ = function (id) { return document.getElementById(id); }, st = $('stage'), card = $('card');
  st.style.width = card.style.width = W + 'px'; st.style.height = card.style.height = H + 'px'; $('band').style.height = B + 'px';
  st.src = q.get('page') || '/rm/pages/notebook.html';
  var kt = 0, NAMES = { Control: 'Ctrl', Meta: 'Cmd', ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };
  window.__tv = {
    ptr: function (type, x, y, button) {
      var cur = $('cur'), rip = $('rip');
      cur.style.transform = 'translate(' + (x - 3.5) + 'px,' + (y - 2.4) + 'px)'; $('chip').style.transform = 'translate(' + (x + 14) + 'px,' + (y + 18) + 'px)';
      if (type === 'mousedown') { cur.classList.add('dn'); rip.style.left = x + 'px'; rip.style.top = y + 'px'; rip.style.borderColor = button === 2 ? 'rgba(190,60,120,.9)' : ''; rip.classList.remove('go'); void rip.offsetWidth; rip.classList.add('go'); }
      if (type === 'mouseup') cur.classList.remove('dn');
    },
    key: function (e) {
      var mod = e.ctrlKey || e.altKey || e.metaKey, named = e.key.length > 1; if (!mod && !named) return; if (['Shift', 'Backspace', 'Control', 'Alt', 'Meta'].indexOf(e.key) >= 0) return;
      var parts = []; if (e.ctrlKey) parts.push('Ctrl'); if (e.metaKey) parts.push('Cmd'); if (e.altKey) parts.push('Alt'); if (e.shiftKey && (mod || named)) parts.push('Shift'); parts.push(NAMES[e.key] || (e.key.length === 1 ? e.key.toUpperCase() : e.key));
      var k = $('key'); k.innerHTML = parts.map(function (p) { return '<kbd>' + p + '</kbd>'; }).join('+'); k.classList.add('on'); clearTimeout(kt); kt = setTimeout(function () { k.classList.remove('on'); }, 1500);
    },
    say: function (html) { var c = $('cap'); c.classList.add('out'); setTimeout(function () { c.innerHTML = html || ''; c.classList.remove('out'); }, html ? 200 : 0); },
    chapter: function (n, title) { $('chap').innerHTML = title ? '<b>Part ' + n + '</b>' + title : ''; },
    card: function (html) { if (html == null) { card.classList.remove('on'); return; } card.innerHTML = html; card.classList.add('on'); },
    spot: function (r) { var s = $('spot'); if (!r) { s.classList.remove('on'); return; } var p = r.pad == null ? 7 : r.pad; s.style.left = (r.x - p) + 'px'; s.style.top = (r.y - p) + 'px'; s.style.width = (r.w + 2 * p - 6) + 'px'; s.style.height = (r.h + 2 * p - 6) + 'px'; s.style.borderRadius = (r.round ? 999 : 12) + 'px'; s.classList.add('on'); },
    /* a file carried by the pointer (dragged in from a folder): chip('name.mp4'), chip(null) */
    chip: function (name) { var c = $('chip'); if (!name) { c.classList.remove('on'); return; } c.innerHTML = '<i></i>' + String(name).replace(/</g, '&lt;'); c.classList.add('on'); },
    cursor: function (on) { $('cur').classList.toggle('off', !on); },
    nb: function () { return st.contentWindow; },
    app: function () { var f = st.contentDocument && st.contentDocument.getElementById('nbc-sis-frame'); return f ? f.contentWindow : null; },
    /* where a frame's own (0, 0) is in this window */
    origin: function (which) { var a = st.getBoundingClientRect(); if (which === 'nb') return { x: a.left, y: a.top }; var f = st.contentDocument && st.contentDocument.getElementById('nbc-sis-frame'); if (!f) return null; var b = f.getBoundingClientRect(); return { x: a.left + b.left, y: a.top + b.top }; }
  };
  ['mousemove', 'mousedown', 'mouseup'].forEach(function (t) { addEventListener(t, function (e) { window.__tv.ptr(t, e.clientX, e.clientY, e.button); }, true); });
  addEventListener('keydown', function (e) { window.__tv.key(e); }, true);
})();
</script></body></html>`;

/** Start the stage. → { base, port, close() } */
export function startStage({ port = 0, quiet = false } = {}) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (rel === '__theater') return send(200, TYPES['.html'], THEATER);
    if (rel.startsWith('__stage/')) { const f = path.join(HERE, path.basename(rel)); return fs.existsSync(f) ? send(200, TYPES['.js'], fs.readFileSync(f)) : send(404, 'text/plain', ''); }
    if (rel.startsWith('__assets/')) { const f = path.join(HERE, 'assets', path.basename(rel)); return fs.existsSync(f) ? send(200, TYPES[path.extname(f)] || 'application/octet-stream', fs.readFileSync(f)) : send(404, 'text/plain', ''); }
    if (rel === 'rm/scientia/cloud-sync.js') return send(200, TYPES['.js'], fs.readFileSync(path.join(HERE, 'stage-app.js')));
    if (rel.startsWith('rm/scientia/api/')) return send(404, 'application/json', '{}');
    if (rel === 'sw.js' || rel === 'firebase-messaging-sw.js') return send(404, 'text/plain', '');
    const file = path.resolve(ROOT, rel || 'index.html');
    if (!file.startsWith(ROOT + path.sep)) return send(403, 'text/plain', '');
    fs.readFile(file, (err, body) => {
      if (err) return send(404, 'text/plain', 'not found');
      if (/\.html?$/i.test(rel)) {   // every page loses the Firebase SDK; an RM page gets the stand-in for it
        let h = body.toString('utf8'); DROP.forEach(r => { h = h.replace(r, ''); });
        body = Buffer.from(/^rm\/pages\/[a-z0-9-]+\.html$/.test(rel) ? h.replace(/<head>\s*/, m => m + STUB) : h, 'utf8');
      }
      // a video is asked for in ranges; answer them, or Chrome will not seek in it
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range && body.length) {
        const a = range[1] ? +range[1] : 0, b = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
        res.writeHead(206, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Range': `bytes ${a}-${b}/${body.length}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, 'Cache-Control': 'no-store' });
        return res.end(body.subarray(a, b + 1));
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }); res.end(body);
    });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => {
    const p = server.address().port, base = 'http://127.0.0.1:' + p;
    if (!quiet) console.log('stage: ' + base + '/rm/pages/notebook.html   (a made-up lab member; nothing reaches the lab site)');
    resolve({ base, port: p, close: () => new Promise(r => { server.close(r); if (server.closeAllConnections) server.closeAllConnections(); }) });
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startStage({ port: +(process.argv[2] || 8790) });
