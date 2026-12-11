/* ==========================================================================
   13x · Image panels. A figure component holds images in a grid you choose
   (1×1, 1×2, 2×2, 1×4…). Images in a row share one height and take the
   width their shape needs, so every cell is flush with its image; rows
   differ, but the grid you set is kept. Click an image to crop it (any
   shape — the row reflows); drag one onto another to swap them. Each image
   can carry a letter (A, B…), a caption and its own structure label
   (evidence, observation…); the whole panel can be one too, and its
   caption below is a normal text with terms, links and structures.
   An empty image can be the lab's whiteboard instead, drawn on in the whole
   window (13zzd); the pen also writes on the images themselves (13zzc).
   V4.158: an image can be dragged onto another panel's cell (FIG.take, at
   the end of this file), with its caption; the caption for the whole panel
   it leaves is asked about.
   V4.167: the letters are white or black, as Settings → Figures & decks →
   Panel letters says (FIG.lk).
   V4.168: every image panel shows its letters — a clip, a snip, a photo,
   one pasted image too — unless Hide panel letters (its layout button or
   its ⋯ menu) hid them: fig.noLetters (FIG.ltr). The old fig.letters = false
   those panels were made with no longer hides anything; fig.letters follows
   noLetters on each save, for what reads it (the manuscript in RM).
   ========================================================================== */
const FIG = {
  GAP: 4, PRESETS: [[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2], [2, 3], [3, 2], [3, 3], [4, 1]],
  cells(b) { const F = b.fig; const n = F.rows * F.cols; F.cells = F.cells || []; while (F.cells.length < n) F.cells.push({ id: uid('fc') }); return F.cells.slice(0, n); },
  letter: i => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : ''),
  /** V4.167: the letters' colour from Settings: '.k' makes them black (with a white edge), '' white (with a dark one). */
  lk: () => (FEAT.tune('figures', 'letters') === 'black' ? '.k' : ''),
  /** V4.168: does the panel show its letters? Yes, unless its own menu hid them. */
  ltr: F => !(F && F.noLetters),
  toggleLetters(b) { if (FIG.ltr(b.fig)) b.fig.noLetters = true; else delete b.fig.noLetters; FIG.save(b); changed(); },
  aspect(c) { if (c.board && !c.media) { const e = BOARD.crop(c.board); return e ? clamp(e.w / e.h, .25, 4) : (c.board.w || 4) / (c.board.h || 3); } const m = c.media && MEDIA.get(c.media); if (!m || !m.w || !m.h) return 4 / 3; const k = c.crop || { x: 0, y: 0, w: 1, h: 1 }; return (k.w * m.w) / (k.h * m.h); },
  /** Sizes for every cell: a row's images share a height and fill the width exactly. */
  layout(b, W) {
    const F = b.fig, cells = FIG.cells(b), out = [];
    for (let r = 0; r < F.rows; r++) { const row = cells.slice(r * F.cols, (r + 1) * F.cols), as = row.map(FIG.aspect), sum = as.reduce((s, a) => s + a, 0), H = (W - FIG.GAP * (row.length - 1)) / sum;
      row.forEach((c, i) => out.push({ c, w: as[i] * H, h: H, r, i: r * F.cols + i })); }
    return out;
  },
  save(b) { b.modified = isoLocal(new Date()); b.fig.letters = FIG.ltr(b.fig); FIG.syncText(b); DB.put('blocks', b); const d = M.doc(b.docId); d && M.touchDoc(d); },
  /** The searchable text: letters, captions and file names (the caption editor keeps its own text). */
  syncText(b) { b.fig.index = FIG.cells(b).map((c, i) => { const m = c.media && MEDIA.get(c.media); return m ? `${FIG.letter(i)}: ${c.caption || ''} ${m.name || ''}`.trim() : c.board ? `${FIG.letter(i)}: ${c.caption || ''} whiteboard`.trim() : ''; }).filter(Boolean).join(' · '); },
  create(d, p, rows, cols, files) {
    const b = M.addBlock(d.id, null, { kind: 'figure', label: 'Figure', x: Math.round(p.x / 14) * 14, y: Math.round(p.y / 14) * 14, w: 560, fig: { rows, cols, letters: true, cells: [] } });
    b.body = { text: '', marks: [] }; FIG.cells(b); DB.put('blocks', b); changed();
    if (files && files.length) FIG.addFiles(b, files); return b;
  },
  async addFiles(b, files, at = 0) {
    const cells = FIG.cells(b); let k = at;
    for (const f of files) { while (k < cells.length && (cells[k].media || cells[k].board)) k++; if (k >= cells.length) { toast('The grid is full — change its layout to add more'); break; }
      const rec = await MEDIA.add(f); if (!['image', 'gif', 'video'].includes(rec.kind)) { toast(rec.name + ' is not an image'); continue; } cells[k].media = rec.id; cells[k].crop = null; k++; }
    const cur = M.block(b.id); cur.fig = b.fig; if (cells.some(c => c.media)) delete cur.ph;   // V4.68: a template's placeholder becomes a real panel with its first image
    FIG.save(cur); changed();
  },
  pick(b, at) { PLATE.pickFiles(fs => FIG.addFiles(M.block(b.id), fs, at), true, 'image/*,video/mp4,video/webm,.gif'); },
  /** A structure on one image: its text is the caption (or "Panel A"). */
  labelCell(b, c, i, kind) {
    const text = c.caption || 'Panel ' + FIG.letter(i) + (b.label ? ' · ' + b.label : '');
    if (c.itemId && M.item(c.itemId)) M.setItem(M.item(c.itemId), { kind, text }); else { const it = M.createItem(kind, text, b, { figCell: c.id }); c.itemId = it.id; }
    FIG.save(b); IX.rebuild(); changed(); toast(KIND[kind].label + ' — ' + snippet(text, 40));
  },
  labelPanel(b, kind) {
    const text = (b.body.text || '').trim() || b.label || 'Figure';
    if (b.fig.itemId && M.item(b.fig.itemId)) M.setItem(M.item(b.fig.itemId), { kind, text }); else { const it = M.createItem(kind, text, b, { figPanel: true }); b.fig.itemId = it.id; }
    FIG.save(b); IX.rebuild(); changed();
  },
  kindMenu(e, title, onPick, current, onRemove) {
    ctxMenu(e.clientX, e.clientY + 8, [{ head: title }, ...KINDS.map(k => ({ label: (k.id === current ? '✓ ' : '') + k.label, run: () => onPick(k.id) })), onRemove ? 'sep' : null, onRemove ? { label: 'Remove label', danger: true, sub: 'The record is kept, unlinked', run: onRemove } : null].filter(Boolean));
  },

  /* ---------------- V4.68 — a placeholder panel, made by a template ---------------- */
  /** The height a panel of this shape will have at width w (bar, rows of 4:3 cells, caption) — a placeholder takes the room its panel will. */
  phHeight(w, rows, cols) { const cw = (w - 28 - FIG.GAP * (cols - 1)) / cols; return Math.round(34 + rows * cw * .75 + FIG.GAP * (rows - 1) + 46); },
  /** `b.ph` is 'image' (waits for images) or 'board' (waits for a click to start a whiteboard); the first image, or the board, makes it a real panel. */
  phBody(b, d, ro) {
    const F = b.fig, board = b.ph === 'board', hh = FIG.phHeight(b.w || 560, F.rows, F.cols);
    const el = h('div.fgbox.fg-ph' + (ro ? '.ro' : ''), { style: { minHeight: hh + 'px' }, tabindex: ro ? -1 : 0, role: ro ? null : 'button', title: ro ? '' : board ? 'Click to start a whiteboard here' : 'Click to add images — or drop them here' },
      FIG.shapeWidget(F.rows, F.cols, true, 220, Math.max(60, Math.min(150, hh - 90))), h('b.fg-ph-t', board ? 'Whiteboard' : 'Image panel · ' + F.rows + ' × ' + F.cols),
      h('span.tiny.muted', ro ? 'waiting for ' + (board ? 'a whiteboard' : 'images') : board ? 'click to draw here' : 'click to add images'));
    if (ro) return el;
    const go = () => FIG.fillPh(M.block(b.id));
    el.addEventListener('click', e => { e.stopPropagation(); go(); });
    el.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    el.addEventListener('dragover', e => { if (b.ph !== 'board' && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); el.classList.add('over'); } });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', e => { el.classList.remove('over'); if (b.ph === 'board' || !(e.dataTransfer.files && e.dataTransfer.files.length)) return; e.preventDefault(); e.stopPropagation(); FIG.addFiles(M.block(b.id), [...e.dataTransfer.files], 0); });
    return el;
  },
  fillPh(b) { if (!b || !b.ph) return; if (b.ph === 'board') { delete b.ph; FIG.save(b); changed(); BOARD.make(M.block(b.id), 0); } else FIG.pick(b, 0); },

  /* ---------------- the box ---------------- */
  body(b, d, pane, ro) {
    if (b.ph) return FIG.phBody(b, d, ro);
    const F = b.fig, cells = FIG.cells(b), grid = h('div.fg-grid'), panelIt = F.itemId && M.item(F.itemId);
    const draw = () => {
      const W = Math.max(120, grid.clientWidth || (b.w || 560) - 28), L = FIG.layout(b, W); grid.replaceChildren();
      for (let r = 0; r < F.rows; r++) {
        const row = h('div.fg-row', { style: { gap: FIG.GAP + 'px' } });
        L.filter(x => x.r === r).forEach(({ c, w, h: hh, i }) => {
          const m = c.media && MEDIA.get(c.media), wb = !m && c.board, it = c.itemId && M.item(c.itemId);   // wb: a whiteboard in place of an image (13zzd)
          const frame = h('div.fg-cell' + (m || wb ? '' : '.empty') + (wb ? '.wb' : '') + (it ? '.lab' : ''), { style: { width: w + 'px', height: hh + 'px', '--kc': it ? `var(--k-${it.kind})` : null }, draggable: !ro && !!(m || wb), 'data-i': i,
            title: ro ? '' : m ? 'Click to crop · drag onto another image to swap' : wb ? 'Click to draw on the whiteboard — it fills the window' : 'Add an image' });
          if (m) { const k = c.crop || { x: 0, y: 0, w: 1, h: 1 }, iw = w / k.w, ih = hh / k.h; frame.append(MEDIA.el(m, { style: { position: 'absolute', width: iw + 'px', height: ih + 'px', left: -k.x * iw + 'px', top: -k.y * ih + 'px', maxWidth: 'none', pointerEvents: 'none' } })); }
          else if (wb) frame.append(BOARD.preview(c.board));
          else frame.append(h('div.fg-empty', h('span.fg-add', '+ image'), ro ? null : h('button.fg-wb', { title: 'A whiteboard instead of an image (the lab’s board) — it fills the window to draw on', on: { click: e => { e.stopPropagation(); BOARD.make(M.block(b.id), i); } } }, '✎ Whiteboard')));
          if (FIG.ltr(F) && (m || wb)) frame.append(h('span.fg-letter' + FIG.lk(), FIG.letter(i)));
          // V3.942 — a whiteboard crops to its drawing, like an image (a click still opens all of it); or shows the whole page
          if (wb && !ro && !wb.lab) { const on = wb.crop !== false; frame.append(h('button.fg-wbcrop', { title: on ? 'Cropped to the drawing — show the whole page instead' : 'Crop to the drawing, like an image (the board stays whole: a click opens it)',
            on: { click: e => { e.stopPropagation(); const cur = M.block(b.id), cc = FIG.cells(cur)[i]; if (!cc || !cc.board) return; if (on) cc.board.crop = false; else delete cc.board.crop; FIG.save(cur); changed(); } } }, on ? 'Whole page' : 'Crop to the drawing')); }
          if (it) frame.append(h('button.fg-kind' + (w < 96 ? '.dot' : ''), { title: 'Change or remove the label', on: { click: e => { e.stopPropagation(); if (ro) return; FIG.kindMenu(e, 'Image ' + FIG.letter(i), k => FIG.labelCell(M.block(b.id), FIG.cells(M.block(b.id))[i], i, k), it.kind, () => { const cur = M.block(b.id), cc = FIG.cells(cur)[i]; cc.itemId = null; FIG.save(cur); IX.rebuild(); changed(); }); } } }, kchip(it.kind)));
          else if ((m || wb) && !ro) frame.append(h('button.fg-kind.add', { title: 'Label this image as a structure', on: { click: e => { e.stopPropagation(); FIG.kindMenu(e, 'Image ' + FIG.letter(i) + ' is…', k => FIG.labelCell(M.block(b.id), FIG.cells(M.block(b.id))[i], i, k)); } } }, '+ label'));
          if (!ro) {
            frame.addEventListener('click', e => { if (e.target.closest('button')) return; e.stopPropagation(); m ? FIG.cropDialog(M.block(b.id), i) : wb ? BOARD.open(M.block(b.id), i) : FIG.pick(b, i); });
            frame.addEventListener('dragstart', e => { e.dataTransfer.setData('text/fig', b.id + ':' + i); e.dataTransfer.effectAllowed = 'move'; });
            frame.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('text/fig') || [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); frame.classList.add('over'); } });
            frame.addEventListener('dragleave', () => frame.classList.remove('over'));
            frame.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); frame.classList.remove('over');
              if (e.dataTransfer.files && e.dataTransfer.files.length) { const cur = M.block(b.id); FIG.cells(cur)[i].media = null; delete FIG.cells(cur)[i].board; return FIG.addFiles(cur, [...e.dataTransfer.files], i); }
              const [bid, j] = (e.dataTransfer.getData('text/fig') || '').split(':'); if (!bid) return; if (bid !== b.id) return FIG.take(bid, +j, b.id, i);   // V4.158: from another panel
              if (+j === i) return; const cur = M.block(b.id), cs = FIG.cells(cur), t = cs[+j]; cur.fig.cells[+j] = cs[i]; cur.fig.cells[i] = t; FIG.save(cur); changed(); });
          }
          const cap = ro ? (c.caption ? h('div.fg-cap', c.caption) : null) : m || wb ? h('input.fg-cap', { value: c.caption || '', title: c.caption || '', placeholder: FIG.letter(i) + ' caption', on: { pointerdown: e => e.stopPropagation(), keydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); },
            change: e => { const cur = M.block(b.id), cc = FIG.cells(cur)[i]; cc.caption = e.target.value.trim(); if (cc.itemId && M.item(cc.itemId)) M.setItem(M.item(cc.itemId), { text: cc.caption || 'Panel ' + FIG.letter(i) }); FIG.save(cur); } } }) : null;
          row.append(h('div.fg-col', { style: { width: w + 'px' } }, frame, cap));
        });
        grid.append(row);
      }
    };
    requestAnimationFrame(draw);
    try { const ro2 = new ResizeObserver(() => { if (grid.isConnected && Math.abs((grid._w || 0) - grid.clientWidth) > 2) { grid._w = grid.clientWidth; draw(); } }); ro2.observe(grid); } catch { }
    const ed = h('div.ed.fg-capt', { 'data-ph': 'Caption for the whole panel…' }); if (ro) { ED.render(ed, b, d); ed.contentEditable = 'false'; } else ED.attach(ed, b);
    const bar = h('div.fg-bar', panelIt ? h('button.fg-pk', { title: 'The whole panel is labelled — click to change', on: { click: e => { if (ro) return; FIG.kindMenu(e, 'The whole panel', k => FIG.labelPanel(M.block(b.id), k), panelIt.kind, () => { const cur = M.block(b.id); cur.fig.itemId = null; FIG.save(cur); IX.rebuild(); changed(); }); } } }, kchip(panelIt.kind), ' whole panel') : null,
      h('span.spacer'), ro ? null : h('button.btn.xs', { on: { click: e => FIG.layoutMenu(M.block(b.id), e) } }, F.rows + '×' + F.cols + ' ▾'),
      ro ? null : h('button.btn.xs', { on: { click: () => FIG.pick(b, 0) } }, '+ images'), pane && pane.maxView ? null : h('button.btn.xs', { title: 'Maximise', on: { click: () => FIG.max(M.block(b.id)) } }, '⤢'));
    const el = h('div.fgbox', bar, grid, ed);
    el.addEventListener('mouseenter', () => MEDIA.playIn(el, true)); el.addEventListener('mouseleave', () => MEDIA.playIn(el, false));
    return el;
  },
  /** The whole panel filling the screen (images as large as fit); click an image to crop it, arrows inside. */
  max(b) {
    const d = M.doc(b.docId); if (!d) return; let ov;
    const close = () => { ov.remove(); document.removeEventListener('keydown', key, true); }, key = e => { if (e.key === 'Escape' && !$('.ovl')) { e.stopPropagation(); close(); } };
    const fitW = () => { const availH = innerHeight - 150, availW = innerWidth - 80; let W = availW; for (let t = 0; t < 6; t++) { const L = FIG.layout(b, W), rows = [...new Set(L.map(x => x.r))], H = rows.reduce((s, r) => s + Math.max(...L.filter(x => x.r === r).map(x => x.h)) + 30, 0); if (H <= availH) break; W = Math.max(240, W * availH / H); } return Math.floor(W); };
    const draw = () => { const cur = M.block(b.id); const body = FIG.body(cur, d, { maxView: true }, false); body.style.width = fitW() + 'px'; return h('div.fg-max-wrap', body); };
    let content = draw();
    ov = h('div.embed-max.fg-max', h('div.em-bar', h('b', b.label || 'Image panel'), h('span.tiny.muted', b.fig.rows + '×' + b.fig.cols + ' · ' + (d.title || '')), h('span.spacer'), h('button.btn.sm', { on: { click: close } }, 'Close ✕')), content);
    document.body.append(ov); document.addEventListener('keydown', key, true);
    const re = () => { if (!ov.isConnected) return window.removeEventListener('resize', re); const n = draw(); content.replaceWith(n); content = n; }; window.addEventListener('resize', re);
    let sig = JSON.stringify(b.fig); const t = setInterval(() => { if (!ov.isConnected) return clearInterval(t); const cur = M.block(b.id), s = cur && JSON.stringify(cur.fig); if (s && s !== sig && !$('.ovl')) { sig = s; re(); } }, 600);
  },
  layoutMenu(b, e) {
    const set = (r, c) => { const n = r * c, have = FIG.cells(b).filter(x => x.media || x.board); if (have.length > n && !confirm(`${have.length} images won't fit in ${r}×${c}; the last ${have.length - n} will be taken out of the panel (their files stay). Continue?`)) return;
      const keep = [...have, ...FIG.cells(b).filter(x => !x.media && !x.board)]; b.fig.rows = r; b.fig.cols = c; b.fig.cells = keep.slice(0, n); FIG.cells(b); FIG.save(b); changed(); };
    ctxMenu(e.clientX, e.clientY + 8, [{ head: 'Panel layout (rows × columns)' }, ...FIG.PRESETS.map(([r, c]) => ({ label: (r === b.fig.rows && c === b.fig.cols ? '✓ ' : '') + r + ' × ' + c, run: () => set(r, c) })),
      { label: 'Custom…', run: async () => { const v = await askText('Rows × columns', 'e.g. 2x3', b.fig.rows + 'x' + b.fig.cols); const m = /^(\d+)\s*[x×*]\s*(\d+)$/.exec(v || ''); if (m && +m[1] > 0 && +m[2] > 0 && +m[1] * +m[2] <= 36) set(+m[1], +m[2]); else if (v) toast('Use rows×columns, up to 36 cells'); } },
      'sep', { label: (FIG.ltr(b.fig) ? 'Hide' : 'Show') + ' panel letters', run: () => FIG.toggleLetters(M.block(b.id)) }]);
  },

  /* ---------------- crop: any rectangle on the full image ---------------- */
  cropDialog(b, i) {
    const c = FIG.cells(b)[i], m = MEDIA.get(c.media); if (!m) return;
    let k = Object.assign({ x: 0, y: 0, w: 1, h: 1 }, c.crop || {}), ratio = null;
    const MW = Math.min(820, innerWidth - 140), MH = Math.min(520, innerHeight - 280), s = Math.min(MW / (m.w || 1), MH / (m.h || 1)), W = (m.w || 1) * s, H = (m.h || 1) * s;
    const stage = h('div.fgc-stage', { style: { width: W + 'px', height: H + 'px' } }, MEDIA.el(m, { style: { width: W + 'px', height: H + 'px', display: 'block' }, live: true }));
    const shade = h('div.fgc-shade'), box = h('div.fgc-box', ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(p => h('i.fgc-h.' + p, { 'data-h': p }))), info = h('span.mono.tiny');
    stage.append(shade, box);
    const paint = () => { Object.assign(box.style, { left: k.x * W + 'px', top: k.y * H + 'px', width: k.w * W + 'px', height: k.h * H + 'px' });
      shade.style.clipPath = `polygon(0 0,100% 0,100% 100%,0 100%,0 0,${k.x * 100}% ${k.y * 100}%,${k.x * 100}% ${(k.y + k.h) * 100}%,${(k.x + k.w) * 100}% ${(k.y + k.h) * 100}%,${(k.x + k.w) * 100}% ${k.y * 100}%,${k.x * 100}% ${k.y * 100}%)`;
      info.textContent = `${Math.round(k.w * m.w)} × ${Math.round(k.h * m.h)} px · ${(k.w * m.w / (k.h * m.h)).toFixed(2)}:1`; };
    const fix = () => { const minW = 12 / W, minH = 12 / H; k.w = clamp(k.w, minW, 1); k.h = clamp(k.h, minH, 1); k.x = clamp(k.x, 0, 1 - k.w); k.y = clamp(k.y, 0, 1 - k.h); };
    const applyRatio = () => { if (!ratio) return; const want = ratio * (m.h / m.w); // in fraction units w/h
      if (k.w / k.h > want) { const nw = k.h * want; k.x += (k.w - nw) / 2; k.w = nw; } else { const nh = k.w / want; k.y += (k.h - nh) / 2; k.h = nh; } fix(); };
    stage.addEventListener('pointerdown', e => {
      e.preventDefault(); const hd = e.target.dataset && e.target.dataset.h, r0 = stage.getBoundingClientRect(), p0 = { x: (e.clientX - r0.left) / W, y: (e.clientY - r0.top) / H }, k0 = Object.assign({}, k);
      const full = k.w > .98 && k.h > .98, mode = hd || (e.target === box && !full ? 'move' : 'new');
      const mv = ev => { const px = clamp((ev.clientX - r0.left) / W, 0, 1), py = clamp((ev.clientY - r0.top) / H, 0, 1), dx = px - p0.x, dy = py - p0.y;
        if (mode === 'move') { k.x = k0.x + dx; k.y = k0.y + dy; }
        else if (mode === 'new') { k = { x: Math.min(p0.x, px), y: Math.min(p0.y, py), w: Math.abs(px - p0.x), h: Math.abs(py - p0.y) }; if (ratio) { const want = ratio * (m.h / m.w); k.h = k.w / want; if (py < p0.y) k.y = p0.y - k.h; } }
        else { let { x, y, w, h: hh } = k0; if (mode.includes('e')) w = k0.w + dx; if (mode.includes('s')) hh = k0.h + dy; if (mode.includes('w')) { x = k0.x + dx; w = k0.w - dx; } if (mode.includes('n')) { y = k0.y + dy; hh = k0.h - dy; }
          if (ratio) { const want = ratio * (m.h / m.w); if (mode === 'n' || mode === 's') w = hh * want; else hh = w / want; if (mode.includes('n')) y = k0.y + k0.h - hh; if (mode.includes('w')) x = k0.x + k0.w - w; }
          k = { x, y, w, h: hh }; if (k.w < 0) { k.x += k.w; k.w = -k.w; } if (k.h < 0) { k.y += k.h; k.h = -k.h; } }
        fix(); paint(); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    const ratios = h('div.seg.sm', [['Free', null], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]].map(([l, v]) => h('button' + (v === ratio ? '.on' : ''), { on: { click: e => { ratio = v; $$('button', ratios).forEach(x => x.classList.toggle('on', x === e.currentTarget)); applyRatio(); paint(); } } }, l)));
    paint();
    // move between the panel's images like between wells: arrows, or the little map; the crop so far is kept
    const commit = () => { const cur = M.block(b.id), cc = FIG.cells(cur)[i]; const nk = k.w > .999 && k.h > .999 ? null : { x: +k.x.toFixed(4), y: +k.y.toFixed(4), w: +k.w.toFixed(4), h: +k.h.toFixed(4) }; if (JSON.stringify(nk) !== JSON.stringify(cc.crop || null)) { cc.crop = nk; FIG.save(cur); changed(); } };
    const R = b.fig.rows, C = b.fig.cols, go = j => { if (j === i || j < 0 || j >= R * C) return; const cs = FIG.cells(M.block(b.id)); if (!cs[j] || !cs[j].media) return; commit(); mm.close(); FIG.cropDialog(M.block(b.id), j); };
    const step = (dr, dc) => { const cs = FIG.cells(M.block(b.id)); let r = Math.floor(i / C), c0 = i % C; for (let n = 0; n < R * C; n++) { r += dr; c0 += dc; if (dc) { if (c0 >= C) { c0 = 0; r++; } if (c0 < 0) { c0 = C - 1; r--; } } if (r < 0 || r >= R) return; const j = r * C + c0; if (cs[j] && cs[j].media) return go(j); } };
    const map = h('div.fgc-map', { style: { gridTemplateColumns: `repeat(${C},14px)` } }, FIG.cells(b).map((cc, j) => h('button.fgc-m' + (j === i ? '.on' : '') + (cc.media ? '' : '.empty'), { title: FIG.letter(j), disabled: !cc.media, on: { click: () => go(j) } }, FIG.letter(j))));
    const keyNav = e => { if ($('.pop')) return; const d = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key]; if (!d || e.target.closest('input,textarea')) return; e.preventDefault(); e.stopPropagation(); step(...d); };
    document.addEventListener('keydown', keyNav, true);
    const mm = modal({ onClose: () => document.removeEventListener('keydown', keyNav, true), title: 'Crop image ' + FIG.letter(i) + ' · ' + (m.name || ''), wide: true, body: h('div.fgc', h('div.row', { style: { gap: '8px', marginBottom: '10px' } }, R * C > 1 ? map : null, R * C > 1 ? h('span.tiny.muted', '← ↑ → ↓ other images') : null, h('span.tiny.muted', 'Shape'), ratios, h('span.spacer'), info), h('div.fgc-wrap', stage),
      h('p.tiny.muted', { style: { marginTop: '8px' } }, 'Drag across the image to draw the crop; then drag inside it to move it, or its edges and corners to resize (or drag outside it to draw again). The panel reflows to the new shape.')),
      actions: [{ label: 'Remove image', danger: true, run: () => { const cur = M.block(b.id), cc = FIG.cells(cur)[i]; cc.media = null; cc.crop = null; FIG.save(cur); changed(); } }, { label: 'Reset', keep: true, run: () => { k = { x: 0, y: 0, w: 1, h: 1 }; ratio = null; paint(); } }, { label: 'Cancel' },
        { label: 'Crop', pri: true, run: () => { const cur = M.block(b.id), cc = FIG.cells(cur)[i]; cc.crop = k.w > .999 && k.h > .999 ? null : { x: +k.x.toFixed(4), y: +k.y.toFixed(4), w: +k.w.toFixed(4), h: +k.h.toFixed(4) }; FIG.save(cur); changed(); } }] });
  },

  /* ---- V4.67 — the panel's shape as a small widget: the dialog's preview, the template canvas, Settings ---- */
  /** "2x3", "2×3", "2 3", "2,3" → [rows, columns]; null when it is not a shape (up to 12 each, 36 cells in all). */
  parseShape(v) { const m = /^\s*(\d+)\s*[x×*,\s]\s*(\d+)\s*$/i.exec(v || ''); if (!m) return null; const r = +m[1], c = +m[2]; return r >= 1 && c >= 1 && r <= 12 && c <= 12 && r * c <= 36 ? [r, c] : null; },
  /** The widget: rows × columns of 4:3 cells, filling a box of at most W × H; an empty panel shows a + in each cell. */
  shapeWidget(r, c, empty, W = 168, H = 112) {
    const el = h('span.fg-shape'); FIG.shapeSet(el, r, c, empty, W, H); return el;
  },
  shapeSet(el, r, c, empty, W = 168, H = 112) {
    const asp = (c * 4) / (r * 3); let w = W, hh = W / asp; if (hh > H) { hh = H; w = H * asp; }
    el.className = 'fg-shape' + (empty ? ' e' : ''); Object.assign(el.style, { width: Math.round(w) + 'px', height: Math.round(hh) + 'px', gridTemplateColumns: `repeat(${c},1fr)`, gridTemplateRows: `repeat(${r},1fr)` });
    el.replaceChildren(...Array.from({ length: r * c }, () => h('i'))); el.title = r + ' × ' + c;
  },
  /** Add an image panel: the usual shapes, or any rows × columns typed in one box with the shape drawn as you type. */
  insert(d, p) {
    let empty = FEAT.tune('figures', 'start') === 'empty', shape = [2, 3];
    const make = (r, c) => { m.close(); if (empty) { FIG.create(d, p, r, c); toast('An empty ' + r + ' × ' + c + ' panel — click a cell to add an image'); } else PLATE.pickFiles(fs => FIG.create(d, p, r, c, fs), true, 'image/*,video/mp4,video/webm,.gif'); };
    const tiles = [], tile = (r, c) => { const mini = h('span.fg-mini' + (empty ? '.e' : ''), { style: { gridTemplateColumns: `repeat(${c},1fr)`, gridTemplateRows: `repeat(${r},1fr)` } }, Array.from({ length: r * c }, () => h('i')));
      tiles.push(mini); return h('button.fg-preset', { title: r + ' × ' + c, on: { click: () => make(r, c) } }, mini, h('b', r + ' × ' + c)); };
    const sw = h('div.seg.sm'), paintSw = () => { sw.replaceChildren(...[[false, 'Choose images now'], [true, 'Start empty']].map(([v, l]) => h('button' + (v === empty ? '.on' : ''), { title: v ? 'An empty panel — each cell waits for a click to add an image' : 'Pick the images first; they fill the cells in order', on: { click: () => { empty = v; paintSw(); paintAll(); } } }, l))); };
    const mn = h('input.inp.mono.fg-mn', { value: '2×3', placeholder: 'm×n', spellcheck: false, 'aria-label': 'Rows × columns', title: 'Rows × columns, e.g. 2×3 or 3x4', style: { width: '84px', textAlign: 'center' } }), prev = FIG.shapeWidget(2, 3, empty), go = h('button.btn.sm.pri'), hint = h('span.tiny.muted');
    const paintAll = () => { const s = FIG.parseShape(mn.value); if (s) shape = s; mn.classList.toggle('bad', !s); go.disabled = !s; FIG.shapeSet(prev, shape[0], shape[1], empty); prev.classList.toggle('dim', !s);
      go.textContent = empty ? 'Start empty' : 'Choose images…'; hint.textContent = s ? shape[0] + ' rows × ' + shape[1] + ' columns · ' + shape[0] * shape[1] + ' cells' : 'Rows × columns, up to 12 each and 36 cells';
      tiles.forEach(t => t.classList.toggle('e', empty)); };
    mn.addEventListener('input', paintAll); mn.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && FIG.parseShape(mn.value)) { e.preventDefault(); make(...shape); } });
    go.addEventListener('click', () => { if (FIG.parseShape(mn.value)) make(...shape); });
    const m = modal({ title: 'Image panel', wide: true, body: h('div', h('div.row', { style: { gap: '10px', marginBottom: '10px' } }, h('p.tiny.muted', { style: { margin: 0, flex: 1 } }, 'Pick a shape. Images in a row share a height, so each cell is flush with its image. Start empty makes the panel with its cells waiting: click one to add an image.'), sw),
      h('div.fg-presets', FIG.PRESETS.map(([r, c]) => tile(r, c))),
      h('div.fg-custom', h('div.fg-prevbox', prev), h('div.fg-cfield', h('span.tiny', 'Any shape — rows × columns'), mn, hint), h('span.spacer'), go)), actions: [{ label: 'Cancel' }] });
    paintSw(); paintAll(); setTimeout(() => { try { mn.focus(); mn.select(); } catch (e) { } }, 30);
  },
};
WIDGETS.figure = { label: 'image panel', w: 560, body: FIG.body, menu: b => [
  { label: 'Maximise', run: () => FIG.max(b) },
  { label: 'Layout…', run: () => { const box = $(`.box[data-id="${b.id}"] .fg-bar .btn`); box && box.click(); } },
  { label: b.fig && b.fig.itemId && M.item(b.fig.itemId) ? 'Whole panel: ' + KIND[M.item(b.fig.itemId).kind].label : 'Label the whole panel as…', run: ev => FIG.kindMenu(ev || { clientX: innerWidth / 2, clientY: 200 }, 'The whole panel is…', k => FIG.labelPanel(M.block(b.id), k), b.fig && b.fig.itemId && (M.item(b.fig.itemId) || {}).kind) },
  { label: (FIG.ltr(b.fig) ? 'Hide' : 'Show') + ' panel letters', run: () => FIG.toggleLetters(M.block(b.id)) },
  { label: 'Add images…', run: () => FIG.pick(b, 0) }] };
INSERTS.push({ id: 'figure', group: 'Widgets', icon: '▦', label: 'Image panel…', sub: '1×1, 1×2, 2×2… or any m×n; start empty; flush to each image; crop, letters, captions, labels', run: (d, p) => FIG.insert(d, p) });

/* the figure's own structures count as the component's */
{ const rebuild = IX.rebuild.bind(IX); IX.rebuild = (...a) => { const r = rebuild(...a);
  DB.where('blocks', b => b.kind === 'figure' && b.fig && b.status !== 'removed').forEach(b => { const ids = [b.fig.itemId, ...(b.fig.cells || []).map(c => c.itemId)].filter(id => id && M.item(id)); if (!ids.length) return; const cur = IX.blockItems.get(b.id) || []; IX.blockItems.set(b.id, [...new Set([...cur, ...ids])]); });
  return r; }; }

/* ==========================================================================
   V4.158 · An image dragged from one panel onto another (Gabe: "Dragging an
   image to a panel adds it to that panel along with the captions, etc...
   For example, two images snipped out of an HTML report with written
   captions for the individual images and for the whole panel. You modify
   the image panel of one to be a 1x2, and drag the other image to that
   empty image slot. The image gets added and moves the caption with it, but
   the overall caption for the image panel doesn't automatically, with a
   prompt to the user for which one he wants to keep, wants to delete the
   other, or wants to convert it to a text component.")
   • Onto an empty cell it moves there; onto an image the two change panels
     (take). It takes what is its own: its caption, crop, structure label
     (which now comes from its new panel), whiteboard, and the connections
     drawn to that image (rehome). One Ctrl+Z.
   • A panel left without an image still has its caption for the whole
     panel (its own text, with its terms and structures). That one does not
     move by itself: a dialog shows both captions — which one the panel
     keeps, and whether the other becomes a text component (under the panel)
     or is deleted; "Leave them" changes nothing (captionAsk). Settings →
     Features → Figures & decks → "When an image leaves its panel empty" can
     skip the dialog: this panel keeps its caption (or takes the other when
     it has none) and the other becomes a text component.
   • The empty panel then goes, its connections to the whole panel moving to
     the panel the image went to — unless ink is glued to it, the whole
     panel is labelled, or it is bridged into another note (keeps). The
     caption's choice and the removal are one Ctrl+Z; the move another.
   ========================================================================== */
Object.assign(FIG, {
  hasImage: b => FIG.cells(b).some(c => c.media || c.board),
  /** The caption for the whole panel: its own text. */
  capText: b => (((b && b.body && b.body.text) || '').replace(/￼/g, ' ')).trim(),
  /** An image's own things follow it from one panel to the other: its structure label, the connections drawn to it (keyed by its media). */
  rehome(c, from, to) {
    if (c.itemId) { const it = M.item(c.itemId), d = M.doc(to.docId); if (it && it.originBlockId === from.id) { Object.assign(it, { originBlockId: to.id, originDocId: to.docId, projectId: d ? d.projectId : it.projectId, modified: isoLocal(new Date()) }); DB.put('items', it); } }
    if (!c.media) return;
    DB.where('wires', w => (w.from === from.id && w.fromCell === c.media) || (w.to === from.id && w.toCell === c.media)).forEach(w => {
      const x = Object.assign({}, w); if (x.from === from.id && x.fromCell === c.media) x.from = to.id; if (x.to === from.id && x.toCell === c.media) x.to = to.id;
      if (x.from === x.to && (x.fromCell || '') === (x.toCell || '')) DB.del('wires', w.id); else DB.put('wires', x); });
  },
  /** One undo step for fn, whatever it calls on the way (changed() starts a new step each time, M.addBlock calls it). */
  oneStep(label, fn) { const bg = DB.beginGroup; DB.beginGroup(label); DB.beginGroup = () => { }; try { return fn(); } finally { DB.beginGroup = bg; DB.beginGroup(); } },
  /** Image j of panel fromId dropped on cell i of panel toId. */
  take(fromId, j, toId, i) {
    const A = M.block(toId), B = M.block(fromId); if (!A || !B || A.id === B.id || A.kind !== 'figure' || B.kind !== 'figure' || A.status === 'removed' || B.status === 'removed') return;
    const src = FIG.cells(B)[j], dst = FIG.cells(A)[i]; if (!src || !dst || !(src.media || src.board)) return;
    const swap = !!(dst.media || dst.board);
    FIG.oneStep('move-image', () => {
      A.fig.cells[i] = src; B.fig.cells[j] = swap ? dst : { id: uid('fc') };
      FIG.rehome(src, B, A); if (swap) FIG.rehome(dst, A, B);
      if (A.ph) delete A.ph;   // a template's placeholder becomes a real panel (V4.68)
      FIG.save(A); FIG.save(B); });
    IX.rebuild(); changed();
    const what = src.caption ? '“' + snippet(src.caption, 30) + '”' : 'The image', to = '“' + snippet(A.label || 'Image panel', 30) + '”';
    if (swap) return toast(what + ' and the image it was dropped on changed panels, each with its caption · Ctrl+Z puts them back', 4200);
    if (FIG.hasImage(B)) return toast(what + ' moved to ' + to + ', with its caption · Ctrl+Z puts it back', 4200);
    setTimeout(() => FIG.emptied(A.id, B.id), 60);
  },
  /** What keeps an empty panel on the paper ('' when nothing does). */
  keeps(B) {
    const why = [];
    if (B.fig && B.fig.itemId && M.item(B.fig.itemId)) why.push('the whole panel is labelled');
    if (typeof INK !== 'undefined' && INK.blocks(B.docId).some(x => x.glue && x.glue.to === B.id && x.status !== 'removed')) why.push('ink is glued to it');
    if (DB.where('blocks', x => x.kind === 'ref' && x.refBlockId === B.id && x.status !== 'removed').length) why.push('it is bridged into another note');
    return why.join(' and ');
  },
  /** Panel B has no image left: its caption is asked about (or settled as the setting says), then B goes when nothing keeps it. */
  emptied(aId, bId) {
    const A = M.block(aId), B = M.block(bId); if (!A || !B || B.status === 'removed') return;
    if (!FIG.capText(B)) return FIG.settle(A, B, null);
    if (FEAT.tune('figures', 'captions') === 'text') return FIG.settle(A, B, FIG.capText(A) ? { keep: 'a', other: 'text' } : { keep: 'b' });
    FIG.captionAsk(A, B);
  },
  /** The dialog: both captions; which one the panel keeps; the other a text component or deleted. */
  captionAsk(A, B) {
    const at = FIG.capText(A), bt = FIG.capText(B), name = x => '“' + snippet(x.label || 'Image panel', 40) + '”', why = FIG.keeps(B), body = h('div.fgc');
    const st = at ? { keep: 'a', other: 'text' } : { one: 'move' };
    const opt = (on, pick, label, text) => h('button.fgc-opt' + (on ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(on), on: { click: () => { pick(); draw(); } } }, h('span.fgc-r'), h('span.fgc-t', h('b', label), text ? h('span', snippet(text, 240)) : null));
    const draw = () => body.replaceChildren(
      h('p.fgc-lead', name(B) + ' has no image left, but it has a caption for the whole panel. ' + (at ? 'The panel keeps one of the two captions:' : 'This panel has none yet:')),
      at ? h('div.fgc-opts', { role: 'radiogroup', 'aria-label': 'The caption the panel keeps' }, opt(st.keep === 'a', () => { st.keep = 'a'; }, 'This panel’s caption', at), opt(st.keep === 'b', () => { st.keep = 'b'; }, 'The caption from ' + name(B), bt))
        : h('div.fgc-one', snippet(bt, 300)),
      h('div.fgc-q', at ? 'The other caption…' : 'This caption…'),
      h('div.fgc-opts.fgc-row', { role: 'radiogroup', 'aria-label': at ? 'The other caption' : 'This caption' }, at
        ? [opt(st.other === 'text', () => { st.other = 'text'; }, 'Becomes a text component', 'Under the panel, with its terms and structures'), opt(st.other === 'drop', () => { st.other = 'drop'; }, 'Is deleted', null)]
        : [opt(st.one === 'move', () => { st.one = 'move'; }, 'Becomes this panel’s caption', null), opt(st.one === 'text', () => { st.one = 'text'; }, 'Becomes a text component', 'Under the panel'), opt(st.one === 'drop', () => { st.one = 'drop'; }, 'Is deleted', null)]),
      h('p.tiny.muted.fgc-note', (why ? name(B) + ' stays, empty: ' + why + '.' : name(B) + ' is empty and goes.') + ' Ctrl+Z undoes this choice, and again the move.'));
    draw(); let done = false;
    modal({ title: at ? 'Two captions for one panel' : 'The caption of the panel it came from', body,
      actions: [{ label: 'Leave them as they are' }, { label: 'Done', pri: true, run: () => { done = true; FIG.settle(A, B, at ? { keep: st.keep, other: st.other } : st.one === 'move' ? { keep: 'b' } : { keep: 'a', other: st.one }); } }],
      onClose: () => { if (!done) toast(name(B) + ' stays as it was, with its caption', 3200); } });
  },
  /** ch: { keep: 'a' | 'b' (whose caption the panel ends with), other: 'text' | 'drop' (the caption not kept) }, or null (B had none). */
  settle(A, B, ch) {
    A = M.block(A.id); B = M.block(B.id); if (!A || !B) return;
    const nameB = '“' + snippet(B.label || 'Image panel', 30) + '”', say = []; let made = null;
    FIG.oneStep('panel-caption', () => {
      if (ch) {
        const other = ch.keep === 'b' ? A : B;
        if (FIG.capText(other)) { if (ch.other === 'text') { made = FIG.toText(other, A); say.push('the other caption is a text component under it'); } else if (ch.other === 'drop') { FIG.dropText(other); say.push('the other caption is deleted'); } }
        if (ch.keep === 'b') { FIG.moveText(B, A); say.unshift('the panel has the caption from ' + nameB); }
      }
      const why = FIG.keeps(M.block(B.id));
      if (!why && !FIG.hasImage(M.block(B.id))) { FIG.relink(M.block(B.id), M.block(A.id)); EDIT.purge(EDIT.footprint([B.id])); say.push(nameB + ', empty, is gone'); }
      else if (why) say.push(nameB + ' stays, empty: ' + why);
    });
    IX.rebuild(); changed();
    if (made) { const pane = App.panes().find(p => p.docId === made.docId && p.paper); if (pane && pane.reveal) setTimeout(() => pane.reveal(made.id), 150); }
    if (say.length) toast(say.join('; ').replace(/^./, s => s.toUpperCase()) + ' · Ctrl+Z undoes it', 5200);
  },
  /** A panel's caption (text, terms, links, structures) into another component; its structures now come from there. */
  moveText(src, dst) {
    const s = M.block(src.id), t = M.block(dst.id), d = M.doc(t.docId), body = JSON.parse(JSON.stringify(s.body || { text: '', marks: [] }));
    (body.marks || []).forEach(m => { if (m.type !== 'struct') return; const it = M.item(m.ref); if (it && it.originBlockId === s.id) { Object.assign(it, { originBlockId: t.id, originDocId: t.docId, projectId: d ? d.projectId : it.projectId, modified: isoLocal(new Date()) }); DB.put('items', it); } });
    t.body = body; s.body = { text: '', marks: [] };
    [t, s].forEach(x => { if (x.kind === 'figure') FIG.save(x); else { x.modified = isoLocal(new Date()); DB.put('blocks', x); } });
  },
  /** A panel's caption as a new text component under the panel `near`. */
  toText(src, near) {
    const el = $(`.box[data-id="${near.id}"]`), hgt = el ? el.offsetHeight : 320;
    const c = M.addBlock(near.docId, null, { kind: 'component', x: near.x || 0, y: Math.round(((near.y || 0) + hgt + 28) / 14) * 14, w: Math.min(near.w || 560, 480), label: src.id === near.id ? 'Caption' : 'Caption · ' + (src.label || 'Image panel') });
    FIG.moveText(src, c); return M.block(c.id);
  },
  /** A panel's caption deleted, with the structures marked in it (as deleting text does when its component goes). */
  dropText(b) {
    const cur = M.block(b.id), refs = new Set(((cur.body || {}).marks || []).filter(m => m.type === 'struct').map(m => m.ref));
    const items = DB.where('items', it => refs.has(it.id) && it.originBlockId === cur.id), itemIds = new Set(items.map(it => it.id));
    cur.body = { text: '', marks: [] }; FIG.save(cur);
    if (items.length) EDIT.purge({ set: new Set(), items, itemIds, wires: [], refs: DB.where('blocks', x => x.kind === 'ref' && itemIds.has(x.refItemId)), lineage: [] });
  },
  /** Before an emptied panel goes: its connections to the whole panel go to the panel its image went to (none twice, none to itself). */
  relink(B, A) {
    DB.where('wires', w => w.from === B.id || w.to === B.id).forEach(w => {
      const x = Object.assign({}, w); if (x.from === B.id) x.from = A.id; if (x.to === B.id) x.to = A.id;
      const twin = DB.where('wires', y => y.id !== w.id && y.from === x.from && y.to === x.to && y.rel === x.rel && (y.fromCell || '') === (x.fromCell || '') && (y.toCell || '') === (x.toCell || '')).length;
      if ((x.from === x.to && (x.fromCell || '') === (x.toCell || '')) || twin) DB.del('wires', w.id); else DB.put('wires', x); });
  },
  /** Settings → Features → Figures & decks: when an image leaves its panel empty — the dialog, or what happens without it. */
  pvCaptions() {
    const ask = FEAT.tune('figures', 'captions') !== 'text', cell = (t, img) => h('span.pv-fgc-cell' + (img ? '.img' : ''), t);
    if (ask) return h('div.pv-fgc', h('div.pv-fgc-dlg', h('b', 'Two captions for one panel'),
      h('div.pv-fgc-o.on', h('i'), h('span', h('b', 'This panel’s caption'), ' Traction maps of the 8 kPa gels.')), h('div.pv-fgc-o', h('i'), h('span', h('b', 'The caption from “Clip 2”'), ' Forces fall at the edge.')),
      h('div.pv-fgc-q', 'The other caption…'), h('div.pv-fgc-row', h('span.on', 'Becomes a text component'), h('span', 'Is deleted'))),
      h('div.fpv-cap', 'Drag an image onto another panel: it comes with its caption. When the panel it leaves is empty, you choose which caption for the whole panel stays, and what happens to the other.'));
    return h('div.pv-fgc', h('div.pv-fgc-res', h('div.pv-fgc-panel', h('div.pv-fgc-cells', cell('A', true), cell('B', true)), h('div.pv-fgc-cap', 'Traction maps of the 8 kPa gels.')),
      h('div.pv-fgc-txt', h('b', 'Caption · Clip 2'), h('span', 'Forces fall at the edge.'))),
      h('div.fpv-cap', 'Without asking: this panel keeps its caption (or takes the other’s when it has none), and the other becomes a text component under it.'));
  },
  /** V4.167 — Settings → Features → Figures & decks: the letters' colour, on a light image (a plot) and a dark one (cells). */
  pvLetters() {
    const k = FIG.lk(), svg = inner => '<svg viewBox="0 0 150 100" width="100%" height="100%" preserveAspectRatio="none">' + inner + '</svg>';
    const plot = svg('<rect width="150" height="100" fill="#fff"/><path d="M24 12 V86 H142" fill="none" stroke="#333" stroke-width="1.5"/><rect x="40" y="58" width="20" height="28" fill="#c0392b"/><rect x="74" y="40" width="20" height="46" fill="#c0392b"/><rect x="108" y="22" width="20" height="64" fill="#c0392b"/>');
    const dots = svg('<rect width="150" height="100" fill="#0b0b10"/>' + Array.from({ length: 26 }, (_, i) => '<circle cx="' + ((i + 1) * 0.7548777 % 1 * 150).toFixed(1) + '" cy="' + ((i + 1) * 0.5698403 % 1 * 100).toFixed(1) + '" r="' + (2 + i % 4) + '" fill="#5dff8a" opacity="' + (0.35 + (i % 5) / 8).toFixed(2) + '"/>').join(''));
    const cell = (inner, L) => { const c = h('span.pv-fgl-c'); c.innerHTML = inner; c.append(h('span.fg-letter' + k, L)); return c; };
    return h('div.pv-fgl', h('div.pv-fgl-row', cell(plot, 'A'), cell(dots, 'B')),
      h('div.fpv-cap', k ? 'Black letters, with a thin white edge: they stand out on light images, such as plots and figures snipped from a page.' : 'White letters, with a thin dark edge: they stand out on dark images, such as micrographs.'));
  },
});
