/* ==========================================================================
   17l · A paper's note canvas (V4.175). Gabe, 28 Dec 2026: "Each paper should
   not have an entire note next to them, but rather a third button next to
   highlighter, which is the note button. It pulls up a small canvas next to
   the paper … you can create components just as in a real note with all pills
   pulling up as expanded below the canvas. … That mini canvas is then imported
   into notes as a region that refreshes as more is made from the reader
   interface. The paper regions need to show up as a new look, with the PDF
   component showing up in it/next to it, and with the region name defined by
   the paper name."

   • The canvas is a pane (13's makePane) over the note the PDF or page is in,
     showing only that paper's region (`only`): what is made in it is in the
     note already. Its pills are laid out below it, every one expanded
     (lab-mode's paintPills hands their items to `tray`).
   • The paper's region: a region (13v) with `paper` = the PDF's or page's
     component. Made with the first component (opening the canvas changes
     nothing); the paper, its highlights and their notes are in it. Its name is
     the paper's until you rename it.
   • Drag a component's circle, or the component itself, onto a highlight: it is
     wired to that quote, which comes under it in the canvas.
   • In other notes: the region's copy (`paperOf` = the region) holds live
     bridges; what is made later is added to it (`map`: source → copy; what you
     take out of a copy stays out), by the device it was made on.
   • A paper opened to read has the window to itself (body.rd-solo: the reader
     over the note, which stays laid out under it); ◧ brings the whole note back
     beside it. Going anywhere else in the notebook does too.
   ========================================================================== */
const PNOTE = {
  ICON: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M15 3v5h5M8 12.5h8M8 16.5h5"/></svg>',
  BESIDE: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M11 4v16M14.5 9h3M14.5 12.5h3M14.5 16h3" stroke-linecap="round"/></svg>',
  COLOR: '#3b5bdb', list: [], dirty: new Set(),
  on: () => typeof FEAT === 'undefined' || FEAT.on('papernote'),
  tn(k, d) { try { const v = FEAT.tune('papernote', k); return v === undefined || v === null || v === '' ? d : v; } catch (e) { return d; } },
  live: () => PNOTE.list.filter(p => p.host && p.host.isConnected),
  /** Its width: as you dragged it, or as Settings says; never more than leaves the paper some room. */
  width: ov => Math.round(Math.min(clamp(+_ls.get('ncWidth', 0) || +PNOTE.tn('width', 440) || 440, 320, 900), Math.max(280, ((ov && ov.clientWidth) || 1200) * .62))),

  /* ---------- the paper's region ---------- */
  /** The region of a paper (a PDF's or page's component): { r, d } or null. */
  of(srcId) { const b = M.block(srcId), d = b && M.doc(b.docId), r = d && REGION.list(d).find(x => x.paper === srcId && !x.paperOf); return r ? { r, d } : null; },
  title(b) { const l = b && RDX.libOf(b), rec = b && MEDIA.get(b.media); return (l && l.title) || (b && b.label) || (rec && String(rec.name || '').replace(/\.(pdf|html?)$/i, '')) || 'Paper'; },
  sub(b) { const l = b && RDX.libOf(b); return l && l.kind !== 'link' && (l.authors || []).length ? LIB.shortRef(l) : ''; },
  notesOn: q => DB.where('wires', w => w.to === q.id && w.rel === 'comments').map(w => M.block(w.from)).filter(x => x && x.status === 'live' && x.docId === q.docId),
  /** Make the region: the paper, its highlights and their notes (those you have put in regions of your own stay there). */
  ensure(srcId) {
    const has = PNOTE.of(srcId); if (has) return has; const src = M.block(srcId), d = src && M.doc(src.docId); if (!d) return null;
    const par = REGION.list(d).find(r => r.members.includes(srcId)) || null, free = id => { const p = REGION.list(d).find(r => r.members.includes(id)); return !p || p === par; };
    const qs = QUOTE.of(srcId).filter(q => q.docId === d.id), ids = [...new Set([srcId, ...qs.map(q => q.id), ...qs.flatMap(PNOTE.notesOn).map(b => b.id)])].filter(free), name = snippet(PNOTE.title(src), 120);
    const r = { id: uid('rg'), name, autoName: name, color: PNOTE.COLOR, paper: srcId, members: ids, created: isoLocal(new Date()) };
    d.regions = [...REGION.list(d).map(x => Object.assign({}, x, { members: x.members.filter(id => !ids.includes(id)).concat(x === par ? [r.id] : []) })), r];
    REGION.tidy(d); REGION.save(d); return { r: REGION.list(d).find(x => x.id === r.id), d };
  },
  put(x, id) { if (!REGION.blocksOf(x.r, x.d).includes(id)) REGION.join(x.d, x.r, id); PNOTE.dirty.add(x.r.id); },
  /** The canvas something is being made in: the last pane touched, when it is one. */
  active(docId) { const p = App.pane; return p && p.mini && p.host && p.host.isConnected && p.docId === docId ? p : null; },
  /** A component was just made (M._newBlock): from the canvas, or a highlight of a paper that has a region. */
  born(d, b) {
    if (b.quote && b.quote.src) { const x = PNOTE.of(b.quote.src); if (x && x.d.id === d.id) PNOTE.put(x, b.id); return; }
    const old = (b.supersedes || []).map(id => REGION.of(id)).find(x => x && x.r.paper), p = PNOTE.active(d.id);
    if (old && old.d.id === d.id) return PNOTE.put(old, b.id);
    if (p) { const x = PNOTE.ensure(p.src); if (x) PNOTE.put(x, b.id); }
  },
  linked: q => IX.wiresOf(q.id).some(w => !(w.rel === QUOTE.REL && w.to === q.quote.src)),
  /** What the canvas shows of the region: all but the paper itself, and the highlights nothing is linked to yet (Settings: every one). */
  shown(srcId) {
    const x = PNOTE.of(srcId); if (!x) return new Set(); const all = PNOTE.tn('quotes', 'linked') === 'all', s = new Set(REGION.blocksOf(x.r, x.d)); s.delete(srcId);
    if (!all) [...s].forEach(id => { const q = M.block(id); if (q && q.quote && q.quote.src === srcId && !PNOTE.linked(q)) s.delete(id); });
    return s;
  },
  count: srcId => { let n = 0; PNOTE.shown(srcId).forEach(id => { const b = M.block(id); if (b && b.status === 'live') n++; }); return n; },
  /** Where the canvas starts in the note: beside the highlights' column, or left of or under the paper where other components are in the way. */
  origin(src) {
    const d = M.doc(src.docId), X = src.x || 0, Y = src.y || 0, W = src.w || 616, H = (src.h || 560) + 60, Z = [480, 640];
    const x = PNOTE.of(src.id), own = new Set(x ? REGION.blocksOf(x.r, x.d) : []);
    const other = M.liveBlocks(d.id).filter(b => b.id !== src.id && !own.has(b.id) && b.x != null && !(b.quote && b.quote.src === src.id)).map(b => ({ x: b.x, y: b.y || 0, w: b.w || 392, h: DocView.docId === d.id && DocView.paper && (DocView.rectOf(b.id) || {}).h || 160 }));
    const spots = [{ x: X + W + 56 + 336 + 70, y: Y }, { x: X - 70 - Z[0], y: Y }, { x: X, y: Y + H + 84 }];
    const clear = s => { const x0 = Math.min(X, s.x), y0 = Math.min(Y, s.y) - 60, x1 = Math.max(X + W, s.x + Z[0]), y1 = Math.max(Y + H, s.y + Z[1]); return !other.some(o => o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0); };
    const s = spots.find(clear) || spots[0]; return { x: Math.round(s.x / 14) * 14, y: Math.round(s.y / 14) * 14 };
  },

  /* ---------- the canvas ---------- */
  /** A paper's region folded in its note is open in the canvas (the fold itself is left as it is). */
  unfolded(p, fn) { const x = PNOTE.of(p.src), c = x && x.r.collapsed; if (c) x.r.collapsed = false; try { return fn(); } finally { if (c) x.r.collapsed = true; } },
  pane(src, col) {
    const p = makePane(true); Object.assign(p, { mini: true, src: src.id, viewKey: 'nc:' + src.id });
    p.only = bs => { const s = PNOTE.shown(p.src); return bs.filter(b => s.has(b.id)); };
    for (const k of ['fill', 'drawWires', 'settle']) p[k] = function () { const a = arguments; return PNOTE.unfolded(p, () => DocView[k].apply(p, a)); };
    p.pointer = function (e) { PNOTE.carry(p, e); return DocView.pointer.call(p, e); };
    p.tray = (pills, repaint) => PNOTE.tray(p, pills, repaint);
    p.frame = anim => { const bb = p.bbox(); if (bb) return p.paper.fit(bb, !!anim); const o = PNOTE.origin(M.block(p.src) || src), r = p.paper.rect(), z = clamp((r.width - 44) / 392, .55, 1); Object.assign(p.paper.view, { z, x: 22 - o.x * z, y: 26 - o.y * z }); p.paper.apply(); };
    return p;
  },
  /** The button and the column, in a reader's row (a pane of the reader, or a maximised PDF or page). */
  mount(ov, srcId) {
    const row = $(':scope > .mx-row', ov), main = row && $(':scope > .mx-main', row), src = M.block(srcId);
    if (!main || !src || !PNOTE.on() || RDOCK.phone() || ov.classList.contains('rp-ov') || ov.closest('.rp-pop') || !RDOCK.KINDS[src.kind]) return;
    const cap = h('button.nc-cap', { type: 'button', 'aria-label': 'Note', title: 'Note: a small canvas beside the paper', html: PNOTE.ICON, on: { click: e => { e.stopPropagation(); PNOTE.toggle(ov, true); } } }, h('span.nc-k'));
    row.append(cap); ov._nc = { src: srcId, row, cap, pane: null, col: null };
    const place = () => PNOTE.place(ov); try { const ro = new ResizeObserver(place); ro.observe(main); ro.observe(row); new MutationObserver(() => { place(); const rail = $(':scope > .lk-rail', row); if (rail && !rail._nc) { rail._nc = 1; ro.observe(rail); } }).observe(row, { childList: true, attributes: true, attributeFilter: ['class'] }); } catch (e) { }
    PNOTE.badge(ov); requestAnimationFrame(place); setTimeout(place, 400);
    if (_ls.get('ncOpen', false)) requestAnimationFrame(() => { if (ov.isConnected) PNOTE.toggle(ov, true, true); });
  },
  /** The button sits under the highlighter's, or at the page's edge while that panel is open. */
  place(ov) {
    const N = ov._nc; if (!N || !N.cap.isConnected) return; const row = N.row.getBoundingClientRect(), main = $(':scope > .mx-main', N.row).getBoundingClientRect();
    const hl = [$(':scope > .lk-rail', N.row), $(':scope > .sf-col', N.row)].find(x => { if (!x || !x.offsetWidth) return false; const r = x.getBoundingClientRect(); return r.width > 8 && r.width < 90; });
    if (hl) { const r = hl.getBoundingClientRect(); N.cap.style.top = Math.round(Math.min(row.height - 54, r.bottom - row.top + 10)) + 'px'; N.cap.style.right = Math.round(row.right - r.right + (r.width - 44) / 2) + 'px'; }
    else { N.cap.style.top = Math.round(row.height / 2 - 22) + 'px'; N.cap.style.right = Math.round(row.right - main.right + 14) + 'px'; }
  },
  badge(ov) { const N = ov._nc; if (!N) return; const n = PNOTE.count(N.src); $('.nc-k', N.cap).textContent = n || ''; N.cap.title = 'Note: a small canvas beside the paper' + (n ? ' · ' + plural(n, 'component') : ''); },
  toggle(ov, open, quiet) {
    const N = ov._nc; if (!N) return; if (!quiet) _ls.set('ncOpen', !!open);
    if (open === !!N.col) return;
    if (!open) { const p = N.pane; ED.flush(); N.col.remove(); N.col = N.pane = null; N.row.classList.remove('nc-on'); PNOTE.list = PNOTE.list.filter(x => x !== p); if (App.pane === p) App.pane = App.panes()[0] || DocView; PNOTE.badge(ov); return PNOTE.redraw(ov); }
    const src = M.block(N.src); if (!src) return; const p = N.pane = PNOTE.pane(src), b = (cls, title, html, fn) => h('button.' + cls, { type: 'button', title, 'aria-label': title, html, on: { click: e => { e.stopPropagation(); fn(e); } } });
    p.ov = ov; PNOTE.list = [...PNOTE.live(), p]; const mount = h('div.nc-host', h('div.nc-empty', 'Double-click to write, or pick from below')), tray = p.trayEl = h('div.nc-tray');
    const grip = h('div.nc-grip', { title: 'Drag: wider or narrower' });
    N.col = h('div.nc-col', grip, h('div.nc-top', h('span.nc-ic', { html: PNOTE.ICON }), h('span.nc-tt', { title: PNOTE.title(src) }, PNOTE.title(src)),
      b('nc-b', 'Put this canvas in another note: a region there, which takes in what you add here later', '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5M4 12h11m-4-4 4 4-4 4"/></svg>', () => PNOTE.into(N.src)),
      b('nc-b', 'Show it in its note', PNOTE.BESIDE, () => PNOTE.inNote(N.src)),
      b('nc-b.nc-x', 'Close the canvas', SIDEFOLD.CHEV, () => PNOTE.toggle(ov, false))), mount, tray);
    N.row.style.setProperty('--ncw', PNOTE.width(ov) + 'px'); N.row.classList.add('nc-on'); N.row.append(N.col);
    N.col.addEventListener('wheel', e => e.stopPropagation()); // Ctrl+scroll zooms this canvas, not the paper
    N.col.addEventListener('pointerdown', () => { App.pane = p; }, true);
    grip.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); const x0 = e.clientX, w0 = N.col.offsetWidth, max = Math.max(320, ov.clientWidth - 320); let w = w0;
      const mv = ev => { w = clamp(w0 + x0 - ev.clientX, 320, Math.min(900, max)); N.row.style.setProperty('--ncw', w + 'px'); }, up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); _ls.set('ncWidth', Math.round(w)); p.paper.apply(); PNOTE.redraw(ov); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); });
    PNOTE.unfolded(p, () => mount.append(p.render(src.docId))); PNOTE.empty(p);
    // dragged out over the paper: the canvas stays where it is (near its own edges it still moves along)
    { const P = p.paper, ep = P.edgePan, stop = P.stopEdgePan; let v0 = null; P.stopEdgePan = function () { v0 = null; return stop.call(P); };
      P.edgePan = function (e) { const r = P.rect(); if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { v0 = v0 || Object.assign({}, P.view); return ep.apply(P, arguments); }
        stop.call(P); if (v0) { Object.assign(P.view, v0); P.apply(); } }; }
    if (!_ls.get('view:' + p.viewKey, null)) requestAnimationFrame(() => { if (p.host.isConnected) { p.settle(); p.frame(); } });
    PNOTE.redraw(ov);
  },
  /** The paper drawn again at the width it has now. */
  redraw(ov) { clearTimeout(ov._ncT); ov._ncT = setTimeout(() => { if (!ov.isConnected) return; const p = RDOCK.panes.find(x => x && x.ov === ov); if (p) { if (p.kind === 'pdf') RDOCK.draw(p); } else if (DOCS._max && DOCS._max.id === ov._nc.src && DOCS._max.draw) DOCS._max.draw(); PNOTE.place(ov); }, 60); },
  /** The pills, every one expanded, in rows under the canvas. */
  tray(p, pills, repaint) {
    const el = p.trayEl; if (!el) return;
    el.replaceChildren(...pills.map(L => h('div.nc-row', { role: 'toolbar', 'aria-label': L.label, 'data-pill': L.name }, L.items.map(it => {
      const x = h('button.nc-ti' + (it.sel ? '.sel' : '') + (it.sub ? '.sub' : ''), { type: 'button', title: it.label, 'aria-label': it.label, on: { click: e => { e.stopPropagation(); App.pane = p; try { it.run(x); } catch (err) { console.warn('[note canvas]', err); } repaint(); } } });
      if (it.dot) x.append(h('span.nc-dot', { style: { background: it.dot } })); else if (it.bar) x.append(h('span.nc-bar', { style: { height: it.bar + 'px' } })); else x.innerHTML = it.icon || '•'; return x; }))));
  },
  empty(p) { const e = p.host && p.host.parentNode && $(':scope > .nc-empty', p.host.parentNode); if (e) e.hidden = !!PNOTE.count(p.src); },
  /** After every redraw of the app: the canvases follow the note, their badges and the copies in other notes too. */
  refresh() {
    PNOTE.list = PNOTE.live(); PNOTE.list.forEach(p => { if (!M.block(p.src)) return PNOTE.toggle(p.ov, false, true); p.update(p.docId); p.focusPending(); PNOTE.empty(p); });
    $$('.embed-max.mx-hl').forEach(ov => { if (ov._nc) PNOTE.badge(ov); }); clearTimeout(PNOTE._sp); PNOTE._sp = setTimeout(PNOTE.spread, 350);
  },
  /** A component just made that waits for the caret goes to the canvas it was made in, not to the note under it. */
  handOver() { const p = App.pane; if (!p || !p.mini || !p.host || !p.host.isConnected) return; const s = PNOTE.shown(p.src);
    App.panes().forEach(m => { const f = m.pendingFocus, id = f && (f.focus || f.reveal || f.id); if (id && m.docId === p.docId && s.has(id)) { m.pendingFocus = null; if (!p.pendingFocus) p.pendingFocus = f; } }); },

  /* ---------- a component onto a highlight ---------- */
  /** What of a paper is under the pointer: { ov, q (a highlight's id), frame } or null. */
  at(x, y) {
    const el = document.elementsFromPoint(x, y)[0], ov = el && !el.closest('.canvas-host,.nc-col') && el.closest('.embed-max[data-src]'); if (!ov) return null;
    // while something is dragged a page's frame lets the pointer through (body.wiring, .nc-carry), or it would keep the drag to itself
    const fr = $$('iframe', ov).find(f => { if (f.closest('.nc-col')) return false; const r = f.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }) || null, m = $$('.q-hl', ov).find(k => { const r = k.getBoundingClientRect(); return x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 4 && y <= r.bottom + 4; });
    return { ov, q: m ? m.dataset.q : null, frame: fr };
  },
  _svg: null,
  /** While a connection (or a component) is dragged: the highlight under it lit, the line drawn over the paper. */
  over(pane, id, ev) {
    const t = PNOTE.at(ev.clientX, ev.clientY); $$('.q-hl.nc-target').forEach(k => { if (!t || k.dataset.q !== t.q) k.classList.remove('nc-target'); });
    if (!t || !pane.host) return PNOTE.unline(); if (t.q) $$(`.q-hl[data-q="${t.q}"]`, t.ov).forEach(k => k.classList.add('nc-target'));
    const box = $(`.box[data-id="${id}"]`, pane.paper.world), r = box && box.getBoundingClientRect(), H = pane.host.getBoundingClientRect(); if (!r) return PNOTE.unline();
    if (!PNOTE._svg) { PNOTE._svg = SV('svg', { class: 'nc-line' }); document.body.append(PNOTE._svg); }
    const left = ev.clientX < r.left + r.width / 2, x0 = clamp(left ? r.left : r.right, H.left, H.right), y0 = clamp(r.top + Math.min(30, r.height / 2), H.top, H.bottom), dx = (ev.clientX - x0) * .45;
    PNOTE._svg.innerHTML = `<path d="M${x0},${y0} C${x0 + dx},${y0} ${ev.clientX - dx},${ev.clientY} ${ev.clientX},${ev.clientY}"/><circle cx="${ev.clientX}" cy="${ev.clientY}" r="${t.q ? 6 : 3.5}"/>`;
  },
  unline() { if (PNOTE._svg) { PNOTE._svg.remove(); PNOTE._svg = null; } },
  /** The connection let go over a paper: on a highlight, linked to it. True: it was over a paper. */
  dropped(pane, fromId, part, ev) {
    const t = PNOTE.at(ev.clientX, ev.clientY); PNOTE.unline(); $$('.q-hl.nc-target').forEach(k => k.classList.remove('nc-target')); if (!t) return false;
    const go = q => { if (!q || !M.block(q)) return toast('Drop it on a highlight to link it to that passage', 2600);
      if (pane.mini && PNOTE.tn('ask', false) !== true) return PNOTE.link(pane, fromId, q, part); LINKS.connect(pane, fromId, q, ev.clientX, ev.clientY + 12, part); };
    if (t.q || !t.frame) go(t.q); else PNOTE.ask(t.frame, ev.clientX, ev.clientY).then(go); return true;
  },
  /** A page's highlights are drawn inside its frame: ask it which one is there. */
  ask(fr, x, y) { return new Promise(res => { const r = fr.getBoundingClientRect(), k = r.width / (fr.clientWidth || r.width || 1), done = v => { removeEventListener('message', on); clearTimeout(t); res(v); }, on = e => { if (e.source === fr.contentWindow && e.data && e.data.sis === 'markat') done(e.data.id || null); }, t = setTimeout(() => done(null), 600);
    addEventListener('message', on); fr.contentWindow.postMessage({ sis: 'markat', x: (x - r.left) / k, y: (y - r.top) / k }, '*'); }); },
  link(pane, fromId, qid, part) {
    const b = M.block(fromId), q = M.block(qid), x = PNOTE.of(pane.src); if (!q || fromId === qid) return;
    if (IX.wiresOf(fromId).some(w => w.from === qid || w.to === qid)) return toast('Already linked to that highlight');
    // the quote comes under the component it is linked to (its first link; a quote you have placed yourself stays)
    if (b && x && b.docId === q.docId && !PNOTE.linked(q) && !q.placed) { const R = pane.rectOf(fromId); q.x = b.x || 0; q.y = Math.ceil(((b.y || 0) + (R ? R.h : 130) + 28) / 14) * 14; q.placed = true; DB.put('blocks', q); }
    if (x && q.docId === x.d.id) PNOTE.put(x, qid);
    LINKS.part = part ? Object.assign({ t: Date.now() }, part) : null; M.wire(fromId, qid, 'related', false); toast('Linked to “' + snippet(q.body.text, 50) + '”');
  },
  /** The component itself dragged out over the paper: let go on a highlight it is linked, and it goes back to its place. */
  carry(p, e) {
    if (e.button !== 0 || p.travel || p.paper.space || (e.target.closest('.port,.rz,.fg-port,.stport,.ed,input,textarea,select,button,a,label,.chips,.ghosts,.refs,.tags,.ptext.edit,.obsn,.itdot,.wplate,.wlegend,.fg-cell'))) return;
    const box = e.target.closest('.box.cmp'), b = box && M.block(box.dataset.id); if (!b) return; const x0 = b.x, y0 = b.y, v0 = Object.assign({}, p.paper.view); let out = false; document.body.classList.add('nc-carry');
    const mv = ev => { const t = PNOTE.at(ev.clientX, ev.clientY); out = !!t; PNOTE.over(p, b.id, ev); };
    const up = ev => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); document.body.classList.remove('nc-carry'); if (!out || !PNOTE.at(ev.clientX, ev.clientY)) return PNOTE.unline();
      b.x = x0; b.y = y0; Object.assign(p.paper.view, v0); p.paper.apply(); const at = { clientX: ev.clientX, clientY: ev.clientY }; setTimeout(() => PNOTE.dropped(p, b.id, null, at), 0); };
    addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  },

  /* ---------- the paper on its own ---------- */
  _own: 0, _hash: null, _beside: false,
  alone: () => PNOTE.on() && !RDOCK.phone() && PNOTE.tn('open', 'alone') !== 'beside',
  solo: () => document.body.classList.contains('rd-solo'),
  setSolo(v) { v = !!v && PNOTE.on(); _ls.set('rdSolo', v); if (PNOTE.solo() === v) return; document.body.classList.toggle('rd-solo', v); if (RDOCK.wrap) { RDOCK.tabsRow(); RDOCK.layout(); RDOCK.panes.forEach(p => { if (p && p.kind === 'pdf') RDOCK.draw(p); }); } },
  /** The reader itself moves the note under it (a tab clicked): the paper stays on its own. */
  own(fn) { PNOTE._own = Date.now(); return fn(); },
  isOwn: () => Date.now() - PNOTE._own < 1500,
  inNote(srcId) { const x = PNOTE.of(srcId); PNOTE._own = 0; PNOTE.setSolo(false); RDOCK.panes.forEach(p => { if (p && p.full) RDOCK.full(p); }); setTimeout(() => App.openComponent(x ? x.r.id : srcId), 60); },

  /* ---------- in other notes ---------- */
  async into(srcId) {
    const x = PNOTE.of(srcId); if (!x) return toast('Nothing in this canvas yet');
    const t = await MPANEL.note({ title: 'Put “' + snippet(x.r.name, 40) + '” in a note', exclude: [x.d.id] }); if (t) PNOTE.copy(x.d, x.r, t.id);
  },
  /** The region in another note: live bridges to the paper and what the canvas shows, laid out alike. */
  copy(d, r, destId, pos) {
    const t = M.doc(destId); if (!t || !d) return null; const had = REGION.list(t).find(c => c.paperOf === r.id);
    if (had) { toast('It is in “' + snippet(t.title, 40) + '” already, and follows this canvas'); return had.id; }
    const src = M.block(r.paper), ids = [r.paper, ...PNOTE.shown(r.paper)].map(M.block).filter(b => b && b.status === 'live' && b.x != null), at = pos || MOVE.spot(t); if (!src || !ids.length) return toast('Nothing in this region to put there');
    const off = { x: Math.round((at.x + REGION.PAD - Math.min(...ids.map(b => b.x))) / 14) * 14, y: Math.round((at.y + REGION.top(r) - Math.min(...ids.map(b => b.y || 0))) / 14) * 14 };
    const c = { id: uid('rg'), name: r.name, autoName: r.name, color: r.color, paperOf: r.id, map: {}, off, members: [], created: isoLocal(new Date()) };
    _suppress++; try { t.regions = [...REGION.list(t), c]; PNOTE.sync(t, c, d, r, true); } finally { _suppress--; }
    IX.rebuild(); changed(); toast('“' + snippet(r.name, 40) + '” is in “' + snippet(t.title, 40) + '”; what you add to the canvas goes there too', 4500); return c.id;
  },
  /** One copy brought up to its canvas: what is new (when made on this device), what is gone, the name, the connections. */
  sync(t, c, d, r, fresh) {
    const want = [r.paper, ...PNOTE.shown(r.paper)].filter(id => (M.block(id) || {}).status === 'live'), map = Object.assign({}, c.map); let n = 0;
    if (fresh) want.filter(id => !(id in map)).forEach(id => { const b = M.block(id), nb = M.pullInto(t.id, null, { blockId: b.kind === 'ref' && b.refBlockId ? b.refBlockId : id, x: (b.x || 0) + c.off.x, y: (b.y || 0) + c.off.y }); if (!nb) return; nb.w = b.w || nb.w; DB.put('blocks', nb); map[id] = nb.id; if (id === r.paper) c.paper = nb.id; c.members = [...c.members, nb.id]; n++; });
    Object.keys(map).forEach(id => { const nb = M.block(map[id]); if (nb && nb.status === 'live' && (M.block(id) || {}).status !== 'live') { M.removeRef(nb); n++; } });
    if (c.name === c.autoName && c.name !== r.name) { c.name = c.autoName = r.name; n++; }
    const mine = DB.where('wires', w => w.paperWire && w.paperOf === c.id), src = DB.where('wires', w => w.from in map && w.to in map && (M.block(map[w.from]) || {}).status === 'live' && (M.block(map[w.to]) || {}).status === 'live');
    mine.filter(w => !DB.get('wires', w.paperWire)).forEach(w => { DB.del('wires', w.id); n++; });
    if (fresh) src.filter(w => !mine.some(m => m.paperWire === w.id)).forEach(w => { DB.put('wires', Object.assign({}, w, { id: uid('w'), from: map[w.from], to: map[w.to], paperWire: w.id, paperOf: c.id })); n++; });
    if (n) { c.map = map; REGION.tidy(t); REGION.save(t); } return n;
  },
  spread() {
    const fresh = new Set(PNOTE.dirty); PNOTE.dirty.clear(); let n = 0;
    const copies = DB.all('documents').flatMap(t => t.deleted ? [] : REGION.list(t).filter(c => c.paperOf).map(c => ({ t, c }))); if (!copies.length) return;
    DB.follow(() => { _suppress++; try { copies.forEach(({ t, c }) => { const x = REGION.find(c.paperOf); if (x) n += PNOTE.sync(t, c, x.d, x.r, fresh.has(x.r.id)); }); } finally { _suppress--; } if (n) { IX.rebuild(); changed(); } });
  },

  /* ---------- the region's look ---------- */
  dress(pane) {
    const d = M.doc(pane.docId), w = pane.paper && pane.paper.world; if (!d || !w) return;
    REGION.list(d).filter(r => r.paper).forEach(r => { const el = $(`:scope > .region[data-rg="${r.id}"]`, w), tab = el && $(':scope > .rg-tab', el); if (!tab) return; el.classList.add('rg-paper'); if (r.paperOf) el.classList.add('rg-copy');
      let b = M.block(r.paper); if (b && b.kind === 'ref') b = M.block(b.refBlockId) || b; const sub = PNOTE.sub(b), name = $('.rg-name', tab); if (name) { name.before(h('span.rg-pic', { html: RDOCK.BOOK })); if (sub) name.after(h('span.rg-psub', sub)); }
      if (b && RDOCK.KINDS[b.kind] && !pane.travel) $('.rg-n', tab)?.after(h('button.rg-read', { type: 'button', title: 'Read it, with its note canvas', on: { click: e => { e.stopPropagation(); _ls.set('ncOpen', true); RDOCK.open(M.block(b.id)); } } }, 'Read')); });
  },
};
{
  const quiet = (what, f) => { try { return f(); } catch (e) { console.warn('[note canvas] ' + what, e); } };
  const nb = M._newBlock; M._newBlock = function (d) { const b = nb.apply(this, arguments); if (d && b) quiet('new component', () => PNOTE.born(d, b)); return b; };
  const qn = QUOTE.note; QUOTE.note = function (q) { const b = qn.apply(this, arguments), x = b && q && q.quote && PNOTE.of(q.quote.src); if (x && x.d.id === b.docId) quiet('note on a highlight', () => { PNOTE.put(x, b.id); changed(); }); return b; };
  const wr = M.wire; M.wire = function (from, to) { const w = wr.apply(this, arguments), a = REGION.of(from), z = REGION.of(to); [a, z].forEach(x => { if (x) [x.r, ...REGION.ancestors(x.d, x.r.id)].forEach(r => { if (r.paper) PNOTE.dirty.add(r.id); }); }); return w; };
  const mo = MXHL.open; MXHL.open = function (ov, srcId) { const r = mo.apply(this, arguments); quiet('button', () => PNOTE.mount(ov, srcId)); return r; };
  const rr = REGION.render; REGION.render = function (pane) { const r = rr.apply(this, arguments); quiet('region', () => PNOTE.dress(pane)); if (pane.mini) REGION.layout(pane); return r; };
  // the title starts clear of the note's head and Synthesis when they lie over its strip
  const ly = REGION.layout; REGION.layout = function (pane) { const r = ly.apply(this, arguments), w = pane.paper && pane.paper.world; if (w && !pane.mini) quiet('title', () => $$(':scope > .region.rg-paper:not(.folded)', w).forEach(el => {
    const tab = $(':scope > .rg-tab', el), x = el.offsetLeft, y = el.offsetTop; let left = 0; if (!tab || !el.offsetWidth) return;
    $$(':scope > .box.head,:scope > .box.synth', w).forEach(b => { const e = b.offsetLeft + b.offsetWidth; if (b.offsetTop < y + 44 && b.offsetTop + b.offsetHeight > y && b.offsetLeft < x + 300 && e > x) left = Math.max(left, e - x); });
    tab.style.left = (left < el.offsetWidth - 220 ? left : 0) + 'px'; })); return r; };
  const cp = REGION.copyTo; REGION.copyTo = function (d, r, destId, pos) { return r && r.paper && !r.paperOf && PNOTE.on() ? PNOTE.copy(d, r, destId, pos) : cp.apply(this, arguments); };
  const rf = App.refresh; App.refresh = function () {
    const at = location.hash; if (PNOTE._hash != null && PNOTE._hash !== at && PNOTE.solo() && !PNOTE.isOwn()) PNOTE.setSolo(false); PNOTE._hash = at;
    quiet('focus', PNOTE.handOver); const r = rf.apply(this, arguments); quiet('refresh', PNOTE.refresh); return r; };
  // going to a component of the note under a paper on its own: the note comes back beside it
  const oc = App.openComponent; App.openComponent = function (id) { if (PNOTE.solo() && !PNOTE.isOwn() && App.panes().length) PNOTE.setSolo(false); return oc.apply(this, arguments); };
  const op = RDOCK.open; RDOCK.open = function (b, o = {}) { if (!RDOCK.wrap && !o.restore && !(PNOTE.isOwn() && PNOTE.solo())) PNOTE.setSolo(PNOTE.alone() && !PNOTE._beside); return op.call(this, b, o); };
  const gt = RDX.goTab; RDX.goTab = function () { if (!RDOCK.wrap) PNOTE.setSolo(PNOTE.alone()); return PNOTE.own(() => gt.apply(this, arguments)); };
  const sw = RDOCK.switchTo; RDOCK.switchTo = function () { return PNOTE.own(() => sw.apply(this, arguments)); };
  const tn = RDOCK.toNote; RDOCK.toNote = function () { PNOTE._own = 0; PNOTE.setSolo(false); return tn.apply(this, arguments); };
  const ct = RDX.openCite; RDX.openCite = function () { PNOTE._beside = true; try { return ct.apply(this, arguments); } finally { PNOTE._beside = false; } };   // from the note being written: beside it
  // ◧ on the tab row (on the bar, without tabs)
  const btn = cls => h('button.' + cls + '.nc-beside', { type: 'button', title: PNOTE.solo() ? 'Show the whole note beside the paper' : 'The paper on its own (its note canvas stays)', 'aria-pressed': String(!PNOTE.solo()), html: PNOTE.BESIDE, on: { click: e => { e.stopPropagation(); PNOTE.setSolo(!PNOTE.solo()); } } });
  const tr = RDOCK.tabsRow; RDOCK.tabsRow = function () { const r = tr.apply(this, arguments), x = RDOCK.wrap && $('.rd-tabs > .rd-tclose', RDOCK.wrap); if (x && PNOTE.on()) x.before(btn('rd-tbtn')); return r; };
  RDOCK.extras.push(() => PNOTE.on() && !RDOCK.tabsOn() ? btn('btn.xs') : null);
  // the Library's reader: the same canvas, with the paper in its own reader
  const rv = ReaderView.render; ReaderView.render = function (libId) { const host = rv.apply(this, arguments), lib = M.lib(libId), bar = host && $(':scope > .rd-bar', host);
    if (bar && lib && PNOTE.on() && !RDOCK.phone() && lib.pdf && MEDIA.get(lib.pdf)) { const b = h('button.btn.sm.nc-lib', { type: 'button', title: 'Write on it: the paper with its note canvas beside it', on: { click: () => { const e = RDX.embedFor(lib); if (!e) return; _ls.set('ncOpen', true); RDX.goTab(e.id); } } }, h('span', { html: PNOTE.ICON }), 'Note'), x = $('.rcx-beside', bar); x ? x.before(b) : bar.append(b); }
    return host; };
  // a page's frame says which highlight is at a point
  QUOTE.SCRIPT = QUOTE.SCRIPT.replace("if(d.sis==='clear')", () => "if(d.sis==='markat'){var mm=document.elementFromPoint(d.x,d.y);mm=mm&&mm.closest&&mm.closest('mark.sis-q');P.postMessage({sis:'markat',id:mm?mm.dataset.q:null},'*');}if(d.sis==='clear')");
  if (_ls.get('rdSolo', false) && PNOTE.on()) document.body.classList.add('rd-solo');
  RDOCK.KINDS && FEAT.def({ id: 'papernote', group: 'reading', label: 'Note canvas beside a paper', isNew: true, presets: { simple: true, standard: true },
    desc: 'A paper or page you read has the window to itself, with a note button under the highlighter’s: it opens a small canvas beside the paper, its pills expanded below it. What you make there is in the paper’s note as a region named after the paper, with the paper in it. Drag a component, or its circle, onto a highlight to link it to that passage. The region can go into other notes, where it takes in what you add later. Off: the paper opens beside its whole note, as before; what you made stays.',
    changed: () => { if (!PNOTE.on()) { PNOTE.live().forEach(p => PNOTE.toggle(p.ov, false, true)); $$('.nc-cap').forEach(x => x.remove()); PNOTE.setSolo(false); } if (RDOCK.wrap) RDOCK.tabsRow(); },
    tune: [{ key: 'open', label: 'A paper opens', type: 'seg', isNew: true, def: 'alone', opts: [['alone', 'On its own'], ['beside', 'Beside its note']], d: 'The square on the tab row changes it for the paper you are reading' },
      { key: 'width', label: 'The canvas is', type: 'range', min: 340, max: 720, step: 20, unit: ' px', def: 440, isNew: true, d: 'Wide; its left edge drags too', changed: () => { _ls.set('ncWidth', 0); PNOTE.live().forEach(p => { p.ov._nc.row.style.setProperty('--ncw', PNOTE.width(p.ov) + 'px'); PNOTE.redraw(p.ov); }); } },
      { key: 'quotes', label: 'Highlights in the canvas', type: 'seg', isNew: true, def: 'linked', opts: [['linked', 'Those you link'], ['all', 'Every one']], d: 'All of them are in the panel beside', changed: () => { try { changed(); } catch (e) { } } },
      { key: 'ask', label: 'Ask what the connection is', type: 'switch', isNew: true, def: false, d: 'When a component is dropped on a highlight; off, it is linked at once' }],
    preview: () => { const on = PNOTE.on(), alone = PNOTE.tn('open', 'alone') !== 'beside', all = PNOTE.tn('quotes', 'linked') === 'all', w = +PNOTE.tn('width', 440);
      const page = h('div.pv-nc-page', h('i'), h('i.hl'), h('i'), h('i.hl.two'), h('i'), h('i.s')), card = (t, cls) => h('div.pv-nc-card' + (cls || ''), t);
      return [h('div.pv-nc' + (on ? '' : '.off'), page, on ? h('div.pv-nc-col', { style: { width: Math.round(w / 440 * 30) + '%' } }, card('My thought'), h('i.pv-nc-wire'), card('“the edge held”', '.q'), all ? card('“softer gels did not”', '.q') : null, h('div.pv-nc-tray', h('i'), h('i'), h('i'), h('i'), h('i'))) : null, !on || !alone ? h('div.pv-nc-note', h('i'), h('i.s'), h('i')) : null),
        PV.cap(!on ? 'The paper beside its whole note.' : (alone ? 'The paper on its own' : 'The paper beside its note') + ', its canvas ' + w + ' px wide' + (PNOTE.tn('ask', false) === true ? '; a link asks what it is.' : '.'))]; } });
}
