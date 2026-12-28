/* ==========================================================================
   17k · Highlighting with a finger, on the phone (V4.174). Gabe, 28 Dec
   2026: "I want the phone version of my lab notebook to have a highlighter
   mode in while you're reading. Which is that when you first hold with your
   finger on a line, it's a quick highlight, which means you just drag up
   until the end point of the highlight. And it creates the highlight. And
   if you tap the highlight button, then you can highlight word by word or
   like every time you hit a word, it highlights the whole word. And when
   you're done highlighting a bunch of lines, you can exit the highlight
   mode and it saves all those highlights."
   • Hold a finger on a line of a PDF, then drag to where the highlight ends
     and lift: it is made, with the small bar for its colour or a note.
     A finger that moves before the hold scrolls, as always.
   • Highlight (the marker): every word the finger touches is taken whole; a
     tap takes one word, a tap on a new highlight takes it off again. Two
     fingers scroll. Done saves them all, as one step (Ctrl+Z); leaving the
     paper or the app saves them too.
   • Read opens the PDF on the whole screen.
   A highlight is a quote in the note, as everywhere (13zw), so it is there
   on the computer. The pen and the mouse are as they were (13zz).
   ========================================================================== */
const PHL = {
  on: false, src: null, pend: [], stroke: null, bar: null, still: false,
  ICON: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14.5 16.8 4.6a1.8 1.8 0 0 1 2.6-.2l.9.8a1.8 1.8 0 0 1 .2 2.5L12.4 17.3 8.4 18z"/><path d="M4 21h9"/></svg>',
  live: () => RDOCK.phone() && FEAT.on('phonehl'),
  tn(k, d) { const v = FEAT.tune('phonehl', k); return v === undefined ? d : v; },
  col: () => READER.COLORS[RD2.color()] || READER.COLORS.yellow,
  srcOf(slot) { const c = slot.closest('.embed-max[data-src], .m-card[data-id]'); return c ? c.dataset.src || c.dataset.id : null; },
  px(slot) { const tl = $(':scope > .textLayer', slot); if (!tl) return null; if (!slot._px || slot._px._tl !== tl) slot._px = { _tl: tl, getBoundingClientRect: () => tl.getBoundingClientRect() }; return slot._px; },
  scroller(el) { for (let n = el; n && n !== document.body; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n; return null; },
  /** The word under a finger: the one it is on, else the nearest on that line. */
  word(P, x, y) { let k = RD2.hit(P, x, y); if (k < 0) for (const dy of [-8, 8, -14]) { k = RD2.hit(P, x, y + dy); if (k >= 0) break; } return k; },
  sel(st) {
    const i = Math.min(st.a, st.z), j = Math.max(st.a, st.z), exact = RD2.words(st.P).slice(i, j + 1).map(w => w.t).join(' ').replace(/\s+/g, ' ').trim(); if (!exact) return null;
    const full = st.slot._text || '', at = full.indexOf(exact);
    return { src: st.src, page: +st.slot.dataset.p, i, j, exact, prefix: at > 0 ? full.slice(Math.max(0, at - 32), at) : '', suffix: at >= 0 ? full.slice(at + exact.length, at + exact.length + 32) : '', rects: RD2.rects(st.P, i, j), color: RD2.color() };
  },
  /* ---------- one stroke ---------- */
  begin(slot, x, y, quick) {
    const P = PHL.px(slot), src = PHL.srcOf(slot); if (!P || !src) return false; P._words = null; const k = PHL.word(P, x, y); if (k < 0) return false;
    PHL.stroke = { slot, P, src, a: k, z: k, x0: x, y0: y, x, y, quick, moved: false, box: h('div.q-marks.phl-now') };
    const mk = $(':scope > .q-marks', slot); if (mk) PHL.stroke.box.setAttribute('style', mk.getAttribute('style') || ''); slot.append(PHL.stroke.box);
    if (quick && navigator.vibrate) try { navigator.vibrate(12); } catch (e) { }
    PHL.draw(); PHL.edge(); return true;
  },
  move(x, y) { const s = PHL.stroke; s.x = x; s.y = y; if (Math.hypot(x - s.x0, y - s.y0) > 6) s.moved = true; const k = PHL.word(s.P, x, y); if (k >= 0 && k !== s.z) { s.z = k; PHL.draw(); } },
  draw() { const s = PHL.stroke; s.box.replaceChildren(...RD2.rects(s.P, Math.min(s.a, s.z), Math.max(s.a, s.z)).map(r => PHL.rect(r, PHL.col()))); },
  rect: (r, c, cls) => h('div.q-hl' + (cls || ''), { style: { '--hc': c, left: r[0] * 100 + '%', top: r[1] * 100 + '%', width: r[2] * 100 + '%', height: r[3] * 100 + '%' } }),
  /** Near the top or the bottom of the screen the paper moves under the finger. */
  edge() {
    const s = PHL.stroke; if (!s) return; const st = PHL.scroller(s.slot);
    if (st && s.moved) { const r = st.getBoundingClientRect(), up = r.top + 56 - s.y, dn = s.y - (Math.min(r.bottom, innerHeight) - (PHL.on ? 96 : 56)), v = up > 0 ? -Math.min(9, up / 6) : dn > 0 ? Math.min(9, dn / 6) : 0; if (v) { st.scrollTop += v; PHL.move(s.x, s.y); } }
    requestAnimationFrame(PHL.edge);
  },
  drop() { if (PHL.stroke) { PHL.stroke.box.remove(); PHL.stroke = null; } },
  end() {
    const s = PHL.stroke; if (!s) return; const q = PHL.sel(s); PHL.drop(); if (!q) return;
    if (s.quick) { PHL.still = !!s.slot.closest('.m-card'); const b = QUOTE.make(q); QUOTE.paintMarks(s.src); if (b) QUOTE.bar(b, Math.max(8, s.x - 160), Math.min(innerHeight - 90, s.y + 8)); return; }
    // a tap on a highlight of this round takes it off
    if (!s.moved) { const n = PHL.pend.findIndex(p => p.src === q.src && p.page === q.page && s.a >= p.i && s.a <= p.j); if (n >= 0) { PHL.pend.splice(n, 1); return PHL.paint(q.src); } }
    // strokes over one another are one highlight
    const over = PHL.pend.filter(p => p.src === q.src && p.page === q.page && p.color === q.color && p.i <= q.j + 1 && p.j >= q.i - 1);
    if (over.length) { PHL.pend = PHL.pend.filter(p => !over.includes(p)); const st = Object.assign({}, s, { a: Math.min(q.i, ...over.map(p => p.i)), z: Math.max(q.j, ...over.map(p => p.j)) }); PHL.pend.push(PHL.sel(st) || q); }
    else PHL.pend.push(q);
    PHL.paint(q.src);
  },
  /* ---------- the mode ---------- */
  paint(src) {
    $$('.phl-p').forEach(x => x.remove());
    PHL.pend.forEach(p => $$(`.embed-max[data-src="${p.src}"] .q-slot[data-p="${p.page}"] > .q-marks:not(.phl-now), .m-card[data-id="${p.src}"] .q-slot[data-p="${p.page}"] > .q-marks:not(.phl-now)`).forEach(mk => mk.append(...p.rects.map(r => PHL.rect(r, READER.COLORS[p.color] || READER.COLORS.yellow, '.phl-p')))));
    if (PHL.bar) { const n = PHL.pend.length; $('.phl-done', PHL.bar).textContent = n ? 'Done · ' + n : 'Done'; $('.phl-undo', PHL.bar).disabled = !n; }
  },
  start(src) {
    if (PHL.on) return PHL.finish(); PHL.on = true; PHL.src = src; PHL.pend = []; document.body.classList.add('phl-on'); $$('.rd-penbar').forEach(n => n.remove());
    const sw = Object.entries(READER.COLORS).map(([k, c]) => h('button.swatch' + (k === RD2.color() ? '.on' : ''), { type: 'button', title: 'Colour: ' + k, 'aria-label': 'Colour: ' + k, style: { '--c': c }, on: { click: () => { _ls.set('rdColor', k); sw.forEach(x => x.classList.toggle('on', x.title === 'Colour: ' + k)); } } }));
    PHL.bar = h('div.phl-bar', { role: 'toolbar', 'aria-label': 'Highlighting' }, h('div.phl-sw', sw), h('button.btn.sm.phl-undo', { type: 'button', disabled: true, title: 'Take the last one off', on: { click: () => { PHL.pend.pop(); PHL.paint(); } } }, '↶'),
      h('button.btn.sm.pri.phl-done', { type: 'button', title: 'Save them and leave highlighting', on: { click: () => PHL.finish() } }, 'Done'));
    document.body.append(PHL.bar); PHL.buttons();
    const at = $(`.embed-max[data-src="${src}"]`) ? `.embed-max[data-src="${src}"]` : `.m-card[data-id="${src}"]`;   // left where it was started: the whole screen closed, the note left
    PHL.obs = new MutationObserver(() => { if (PHL.on && !$(at)) PHL.finish(); }); PHL.obs.observe(document.body, { childList: true }); { const v = $('#view'); if (v) PHL.obs.observe(v, { childList: true }); }
  },
  /** Every highlight of this round into the note, as one step. */
  keep() {
    const L = PHL.pend; PHL.pend = []; if (!L.length) return 0; const order = L.slice().sort((a, b) => a.page - b.page || a.i - b.i), bg = DB.beginGroup; let n = 0;
    bg.call(DB, 'Highlights'); DB.beginGroup = () => { }; try { order.forEach(q => { if (QUOTE.make(q)) n++; }); } finally { DB.beginGroup = bg; } bg.call(DB);
    [...new Set(L.map(q => q.src))].forEach(s => QUOTE.paintMarks(s)); return n;
  },
  finish() {
    if (!PHL.on) return; PHL.drop(); PHL.still = !!$(`.m-card[data-id="${PHL.src}"]`) && !$('.embed-max'); const n = PHL.keep(); PHL.on = false; PHL.src = null; document.body.classList.remove('phl-on');
    if (PHL.bar) { PHL.bar.remove(); PHL.bar = null; } if (PHL.obs) { PHL.obs.disconnect(); PHL.obs = null; } PHL.buttons(); if (n) toast(plural(n, 'highlight') + ' saved');
  },
  buttons() { $$('.phl-btn').forEach(b => { b.classList.toggle('on', PHL.on); b.setAttribute('aria-pressed', String(PHL.on)); }); },
  button: src => h('button.btn.sm.phl-btn' + (PHL.on ? '.on' : ''), { type: 'button', 'aria-pressed': String(PHL.on), title: 'Highlight with your finger; Done saves them', on: { click: e => { e.stopPropagation(); PHL.start(src); } } }, h('span', { html: PHL.ICON }), 'Highlight'),
};
{
  let hold = null, two = null;
  const slotOf = t => { const s = t && t.closest && t.closest('.q-slot'); return s && s.closest('.embed-max, .m-card') ? s : null; }, clear = () => { if (hold) { clearTimeout(hold.t); hold = null; } };
  document.addEventListener('touchstart', e => {
    if (!PHL.live()) return; const slot = slotOf(e.target);
    if (e.touches.length > 1) { clear(); PHL.drop(); two = PHL.on && slot ? { y: (e.touches[0].clientY + e.touches[1].clientY) / 2, st: PHL.scroller(slot) } : null; return; }
    if (!slot) return; const t = e.touches[0]; PHL.still = false;
    if (PHL.on) { PHL.begin(slot, t.clientX, t.clientY, false); return; }
    clear(); hold = { x: t.clientX, y: t.clientY, t: setTimeout(() => { const o = hold; hold = null; if (o) PHL.begin(slot, o.x, o.y, true); }, +PHL.tn('hold', 350)) };
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', e => {
    if (two && e.touches.length > 1) { const y = (e.touches[0].clientY + e.touches[1].clientY) / 2; if (two.st) two.st.scrollTop -= y - two.y; two.y = y; return; }
    const t = e.touches[0]; if (hold && Math.hypot(t.clientX - hold.x, t.clientY - hold.y) > 9) clear();   // the finger scrolls
    if (PHL.stroke) { if (e.cancelable) e.preventDefault(); PHL.move(t.clientX, t.clientY); }
  }, { capture: true, passive: false });
  document.addEventListener('touchend', e => { clear(); if (!e.touches.length) two = null; if (PHL.stroke) { if (e.cancelable) e.preventDefault(); PHL.end(); } }, { capture: true, passive: false });
  document.addEventListener('touchcancel', () => { clear(); two = null; PHL.drop(); }, true);
  document.addEventListener('contextmenu', e => { if (PHL.live() && slotOf(e.target)) e.preventDefault(); }, true);   // Android's own long press
  document.addEventListener('click', e => {   // a tap on a highlight: its colour, a note, or off
    if (!PHL.live() || PHL.on) return; const slot = slotOf(e.target); if (!slot) return;
    const x = document.elementsFromPoint(e.clientX, e.clientY).find(n => n.classList && n.classList.contains('q-hl') && n.dataset.q), b = x && M.block(x.dataset.q); if (b) QUOTE.bar(b, Math.max(8, e.clientX - 160), Math.min(innerHeight - 90, e.clientY + 8)); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && PHL.on) { PHL.drop(); PHL.keep(); PHL.paint(); } });
  addEventListener('pagehide', () => { if (PHL.on) PHL.keep(); });

  const pm = QUOTE.paintMarks; QUOTE.paintMarks = function (src) {
    const r = pm.apply(this, arguments), b = M.block(src);
    if (b && b.kind === 'pdf') $$(`.m-card[data-id="${src}"] .q-slot`).forEach(sl => { const mk = $(':scope > .q-marks', sl); if (mk) mk.replaceChildren(...QUOTE.of(src).filter(q => q.quote.page === +sl.dataset.p && q.quote.rects).flatMap(q => q.quote.rects.map(r2 => { const el = PHL.rect(r2, QUOTE.col(q)); el.dataset.q = q.id; return el; }))); });
    if (PHL.pend.length) PHL.paint(src); return r; };
  const tl = QUOTE.textLayer; QUOTE.textLayer = async function (m, n, canvas) { const r = await tl.apply(this, arguments), c = canvas.parentNode && canvas.parentNode.closest && canvas.parentNode.closest('.m-card[data-id]'); if (c) QUOTE.paintMarks(c.dataset.id); return r; };
  // the card in a note, and the whole screen
  const full = PDFW.full; PDFW.full = function (b, d, pane, ro) { const el = full.apply(this, arguments);
    if (RDOCK.phone() && !ro && !(DOCS._max && DOCS._max.id === b.id)) { const bar = $(':scope > .pdf-bar', el); if (bar) { if (FEAT.on('phonehl')) bar.prepend(PHL.button(b.id)); bar.prepend(h('button.btn.sm.pri', { type: 'button', title: 'On the whole screen', on: { click: e => { e.stopPropagation(); DOCS.max(M.block(b.id)); } } }, 'Read')); } }
    return el; };
  const max = DOCS.max; DOCS.max = function (b) { const r = max.apply(this, arguments); if (b.kind === 'pdf' && PHL.live()) { const ov = [...$$('.embed-max.dk-max')].pop(), bar = ov && $(':scope > .em-bar', ov); if (bar) bar.lastElementChild.before(PHL.button(b.id)); } return r; };
  // a highlight made on the card does not draw the note again under the finger (the pages would load again): it is drawn when you leave it
  const rf = MOBILE.refresh; MOBILE.refresh = function () { if (MOBILE.on && PHL.still && $('.m-card .q-slot')) { MOBILE._dirty = true; return; } return rf.apply(this, arguments); };
  addEventListener('hashchange', () => { PHL.still = false; });
}
FEAT.def({ id: 'phonehl', group: 'reading', label: 'Highlight with a finger (phone)', isNew: true, presets: { simple: true, standard: true },
  desc: 'On the phone, in a PDF: hold a finger on a line, drag to where the highlight ends and lift — it is made. Or tap Highlight: every word you touch is taken whole, a tap takes one word (a tap on a new one takes it off), two fingers scroll, and Done saves them all at once. They are quotes in the note, as on the computer. Off: a finger only scrolls.',
  tune: [{ key: 'hold', label: 'Hold before it highlights', type: 'range', min: 200, max: 800, step: 50, unit: ' ms', def: 350, isNew: true, d: 'Shorter starts sooner; longer leaves more room to begin a scroll.' }],
  preview: () => { const on = FEAT.on('phonehl'), ms = +PHL.tn('hold', 350);
    return [h('div.pv-phl', h('span', 'The 30 kPa gels '), h(on ? 'mark' : 'span', { style: on ? { background: `color-mix(in srgb,${PHL.col()} 50%,transparent)` } : {} }, 'held their edge across every field'), h('span', ', and the softer ones did not.'), on ? h('i.pv-phl-f', { style: { animationDelay: ms + 'ms' } }) : null),
      PV.cap(on ? 'Hold for ' + (ms / 1000).toFixed(2).replace(/0$/, '') + ' s, drag, lift: highlighted.' : 'A finger only scrolls.')]; } });
