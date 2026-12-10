/* ==========================================================================
   14fh · Take a photo into the note (V4.93 — Gabe, 20 Nov: "Include a
   capture image in quick cast that routes to the device's camera to take a
   picture, and logs it into the note you were in as a 1x1 image panel.")
   - The ＋ Quick cast's Photo (lab-mode §11 and its cut, vendor/lab-pills.js)
     and /photo open the camera: what it sees, live; Take; then Retake or
     Use it. Used, the picture goes into the note you were in as a 1×1 image
     panel, "Photo · 16:20", in the middle of what you see.
   - Where the browser cannot reach a camera (no permission, none attached,
     an insecure page) the device's own camera or file chooser opens instead.
   - The picture is kept as a JPEG at most the size set in Settings; nothing
     leaves the device but the notebook's own sync.
   V4.161 (Gabe, 10 Dec: "For the capture feature, have the option to add the
   capture as a float. Also, you should have the option to flip the camera (if
   available) with the front one as the default, and zoom in by pinching the
   screen or clicking preset zooms."):
   - As a float, beside Use it: the panel goes into the note with the cloud
     (b.afloat, 14h), waiting for the note it belongs in. One Ctrl+Z.
   - The front camera first (Settings: or the back), every time it opens.
     With two cameras, a named button switches ("⇄ Back camera"). A computer
     often ignores which side is asked for, so the camera is taken by its
     name when the browser gives the other one (Surface: "Microsoft Camera
     Front" / "Rear"; a face sign-in IR camera is left out).
   - Zoom: preset buttons over the picture (1× 2× 3×), a pinch (a trackpad's too), or Ctrl+wheel.
     A phone's camera zooms itself (track zoom); elsewhere the picture is
     enlarged round the pinch and the photo is the part shown (drag to move
     it). Take keeps what you see.
   Settings → Pen & touch → Photo from the camera (camera, 20a).
   CAMERA: on() · take(d, pane) · log(d, file, pane, { float }) · fallback(d, pane)
     · sideOf(track, label) · cams() · presets(hw)
   ========================================================================== */
const CAMERA = {
  ICON: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.83 6.18A2.31 2.31 0 0 1 5.19 7.23c-.38.05-.76.11-1.13.18C3 7.58 2.25 8.5 2.25 9.57V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.57c0-1.07-.75-1.99-1.8-2.17-.38-.06-.76-.12-1.14-.17a2.31 2.31 0 0 1-1.64-1.06l-.82-1.31a2.19 2.19 0 0 0-1.74-1.04 48.8 48.8 0 0 0-5.23 0 2.19 2.19 0 0 0-1.74 1.04l-.82 1.31Z"/><path d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z"/></svg>',
  on: () => typeof FEAT === 'undefined' || FEAT.on('camera'),
  tn(k, d) { try { const v = FEAT.tune('camera', k); return v == null ? d : v; } catch (e) { return d; } },
  stream: null, facing: null, list: [],
  ZMAX: 4,
  hwZoom: true,   // the camera's own zoom where it has one (a phone's, a tablet's); false: always the picture enlarged
  stop() { try { if (CAMERA.stream) CAMERA.stream.getTracks().forEach(t => t.stop()); } catch (e) { } CAMERA.stream = null; },
  paneOf(d, pane) { return (pane && pane.paper && pane.docId === d.id) ? pane : (App.panes ? App.panes() : []).find(p => p && p.paper && p.docId === d.id) || null; },
  floats: () => typeof FLOATS !== 'undefined' && FLOATS.on(),
  /** Which way a camera faces: what the browser says, else its name. null when neither tells. */
  sideOf(track, label) {
    let f = ''; try { f = (track && track.getSettings && track.getSettings().facingMode) || ''; } catch (e) { }
    if (f === 'user' || f === 'environment') return f;
    const L = String(label || (track && track.label) || '');
    return /front|user|face|selfie/i.test(L) ? 'user' : /back|rear|environment|world/i.test(L) ? 'environment' : null;
  },
  /** The cameras that take pictures (a face sign-in infrared camera left out). */
  async cams() { try { return (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'videoinput' && !/\bIR\b|infrared/i.test(x.label || '')); } catch (e) { return []; } },
  /** The zoom buttons: the camera's own range where it zooms itself (hw), else the picture enlarged up to ZMAX. */
  presets(hw) { if (!hw) return [1, 2, 3]; return [hw.min < 1 ? hw.min : 0, 1, 2, 3, 5, 10].filter(v => v && v >= hw.min - 1e-6 && v <= hw.max + 1e-6).slice(0, 5); },
  zlabel: z => (Math.round(z * 10) / 10) + '×',
  sideName: s => s === 'user' ? 'Front camera' : s === 'environment' ? 'Back camera' : 'Other camera',
  /** The camera: live, Take, then Retake / As a float / Use it. */
  async take(d, pane) {
    d = d || M.doc((pane || DocView).docId); if (!d) return toast('Open a note first — the photo goes into it');
    if (!CAMERA.on()) return toast('Photos from the camera are off — Settings → Pen & touch → Photo from the camera');
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return CAMERA.fallback(d, pane);
    CAMERA.facing = CAMERA.tn('facing', 'user');
    const video = h('video.cam-v', { autoplay: true, playsinline: true, muted: true }), clip = h('div.cam-clip', video),
      shot = h('img.cam-shot', { alt: 'The photo taken', hidden: true }), msg = h('p.cam-msg', 'Asking for the camera…'),
      zbar = h('div.cam-zoom', { role: 'group', 'aria-label': 'Zoom', hidden: true });
    let blob = null, track = null, devId = '', closed = false;
    const Z = { hw: null, z: 1, u0: 0, v0: 0, busy: false, again: false };
    const fileOf = () => new File([blob], 'Photo ' + localDate(new Date()) + ' ' + fmtTime(new Date()).replace(':', '') + '.jpg', { type: 'image/jpeg' });
    const held = on => { shot.hidden = !on; clip.hidden = on; zbar.hidden = on || !track; go.hidden = on; again.hidden = use.hidden = !on; afl.hidden = !on || !CAMERA.floats(); };
    const go = h('button.btn.pri.cam-take', { type: 'button', disabled: true, on: { click: () => snap() } }, 'Take'),
      again = h('button.btn.cam-again', { type: 'button', hidden: true, on: { click: () => { blob = null; held(false); } } }, 'Retake'),
      use = h('button.btn.pri.cam-use', { type: 'button', hidden: true, title: 'Into this note as a 1×1 image panel', on: { click: () => { const f = fileOf(); m.close(); CAMERA.log(d, f, pane); } } }, 'Use it'),
      afl = h('button.btn.cam-float', { type: 'button', hidden: true, title: 'Into this note as a float: it waits, with a cloud, for the note it belongs in — /float there brings it', on: { click: () => { const f = fileOf(); m.close(); CAMERA.log(d, f, pane, { float: true }); } } }, typeof FLOATS !== 'undefined' ? FLOATS.cloud() : '', ' As a float'),
      flip = h('button.btn.ghost.cam-flip', { type: 'button', hidden: true, on: { click: () => { const o = other(); if (o) start(o.deviceId); } } }, '⇄');
    /* ---- zoom ---- */
    const fit = () => { const w = video.videoWidth, hh = video.videoHeight; if (w && hh) clip.style.setProperty('--ar', w / hh); };
    const drawZoom = () => {
      const z = Z.z, dig = !Z.hw && z > 1.001;
      video.style.transform = dig ? 'translate(' + (-Z.u0 * z * 100) + '%,' + (-Z.v0 * z * 100) + '%) scale(' + z + ')' : '';
      clip.classList.toggle('zoomed', dig);
      const P = CAMERA.presets(Z.hw), key = P.join();
      if (zbar.dataset.k !== key) { zbar.dataset.k = key; zbar.replaceChildren(...P.map(v => h('button.cam-z', { type: 'button', 'data-z': String(v), on: { click: e => { e.stopPropagation(); setZoom(v); } } }))); }
      let lit = 0; P.forEach((v, i) => { if (z >= v - 0.05) lit = i; });
      [...zbar.children].forEach((b, i) => { const v = P[i], on = i === lit; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.title = 'Zoom ' + CAMERA.zlabel(v); b.textContent = on && Math.abs(z - v) > 0.05 ? CAMERA.zlabel(z) : CAMERA.zlabel(v); });
      clip.dataset.zoom = (Math.round(z * 100) / 100) + (Z.hw ? ' camera' : '');
    };
    const hwApply = () => {
      if (Z.busy) { Z.again = true; return; } Z.busy = true;
      Promise.resolve().then(() => track && track.applyConstraints({ advanced: [{ zoom: Z.z }] })).catch(() => { }).then(() => { Z.busy = false; if (Z.again) { Z.again = false; hwApply(); } });
    };
    const lim = (v, a, b) => Math.min(b, Math.max(a, v));
    /** Zoom to z, keeping the point (mx, my) of the picture (0–1 across what is shown) where it is. */
    const setZoom = (z, mx = .5, my = .5) => {
      if (Z.hw) { Z.z = lim(z, Z.hw.min, Z.hw.max); drawZoom(); hwApply(); return; }
      z = lim(z, 1, CAMERA.ZMAX); const u = Z.u0 + mx / Z.z, v = Z.v0 + my / Z.z;
      Z.z = z; Z.u0 = lim(u - mx / z, 0, 1 - 1 / z); Z.v0 = lim(v - my / z, 0, 1 - 1 / z); drawZoom();
    };
    const pan = (dx, dy) => { if (Z.hw || Z.z <= 1.001) return; const r = clip.getBoundingClientRect(); Z.u0 = lim(Z.u0 - dx / (r.width * Z.z), 0, 1 - 1 / Z.z); Z.v0 = lim(Z.v0 - dy / (r.height * Z.z), 0, 1 - 1 / Z.z); drawZoom(); };
    const pts = new Map(); let pinch = null;
    const rel = (x, y) => { const r = clip.getBoundingClientRect(); return [(x - r.left) / (r.width || 1), (y - r.top) / (r.height || 1)]; };
    clip.addEventListener('pointerdown', e => {
      if (e.button > 0) return; if (e.isPrimary) pts.clear();   // a new gesture: a finger whose lift was never heard is forgotten
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = null; try { clip.setPointerCapture(e.pointerId); } catch (_) { } e.preventDefault();
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: Z.z }; }   // the second finger down: the pinch measures from here
    });
    clip.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size >= 2) {
        p.x = e.clientX; p.y = e.clientY; const [a, b] = [...pts.values()], dd = Math.hypot(a.x - b.x, a.y - b.y) || 1, [mx, my] = rel((a.x + b.x) / 2, (a.y + b.y) / 2);
        if (!pinch) pinch = { d: dd, z: Z.z }; else setZoom(pinch.z * dd / pinch.d, mx, my); return;
      }
      pan(e.clientX - p.x, e.clientY - p.y); p.x = e.clientX; p.y = e.clientY;
    });
    const lift = e => { pts.delete(e.pointerId); pinch = null; };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => clip.addEventListener(t, lift));
    // a trackpad's pinch (the browser sends it as Ctrl+wheel) or Ctrl+wheel zooms; a plain wheel scrolls the window as before
    clip.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const [mx, my] = rel(e.clientX, e.clientY); setZoom(Z.z * Math.exp(-e.deltaY * .01), mx, my); }, { passive: false });
    video.addEventListener('loadedmetadata', fit); video.addEventListener('resize', fit);
    /* ---- which camera ---- */
    const other = () => {
      const L = CAMERA.list || [], want = CAMERA.facing === 'user' ? 'environment' : 'user'; if (L.length < 2) return null;
      return L.find(c => c.deviceId !== devId && CAMERA.sideOf(null, c.label) === want) || L[(L.findIndex(c => c.deviceId === devId) + 1) % L.length] || null;
    };
    const flipLabel = () => { const o = other(); const s = o ? CAMERA.sideOf(null, o.label) : null; flip.textContent = '⇄ ' + CAMERA.sideName(s); flip.title = 'Switch to the ' + CAMERA.sideName(s).toLowerCase(); flip.hidden = !o; };
    const start = async pick => {
      CAMERA.stop(); track = null; go.disabled = true; zbar.hidden = true; msg.hidden = false; msg.textContent = 'Asking for the camera…';
      Z.hw = null; Z.z = 1; Z.u0 = Z.v0 = 0; drawZoom();
      const want = CAMERA.facing, was = CAMERA.facing;
      let sup = {}; try { sup = navigator.mediaDevices.getSupportedConstraints() || {}; } catch (e) { }
      // zoom: true asks for the camera's own zoom, which a phone's browser shows only when asked; a camera without one opens as before
      const ask = v => navigator.mediaDevices.getUserMedia({ video: Object.assign({ width: { ideal: 1920 }, height: { ideal: 1080 } }, CAMERA.hwZoom && sup.zoom ? { zoom: true } : {}, v), audio: false });
      try {
        CAMERA.stream = await ask(pick ? { deviceId: { exact: pick } } : { facingMode: { ideal: want } });
        if (closed) return CAMERA.stop();
        track = CAMERA.stream.getVideoTracks()[0]; CAMERA.list = await CAMERA.cams();
        let side = CAMERA.sideOf(track);
        // the other camera came (a computer often ignores which side is asked): take the one asked for by its name
        if (!pick && side && side !== want) {
          const alt = CAMERA.list.find(c => CAMERA.sideOf(null, c.label) === want);
          if (alt) { CAMERA.stop(); try { CAMERA.stream = await ask({ deviceId: { exact: alt.deviceId } }); } catch (e2) { CAMERA.stream = await ask({ facingMode: { ideal: want } }); }
            if (closed) return CAMERA.stop(); track = CAMERA.stream.getVideoTracks()[0]; side = CAMERA.sideOf(track); }
        }
        CAMERA.facing = side || (pick ? (was === 'user' ? 'environment' : 'user') : want);
        try { devId = (track.getSettings && track.getSettings().deviceId) || ''; } catch (e) { devId = ''; }
        video.srcObject = CAMERA.stream; await video.play().catch(() => { }); if (closed) return CAMERA.stop();
        msg.hidden = true; go.disabled = false; fit(); flipLabel(); clip.dataset.side = CAMERA.facing || '';
        try { const c = CAMERA.hwZoom && track.getCapabilities && track.getCapabilities().zoom; if (c && c.max > c.min) { Z.hw = { min: c.min, max: c.max }; Z.z = lim((track.getSettings() || {}).zoom || 1, c.min, c.max); } } catch (e) { }
        zbar.hidden = !shot.hidden; drawZoom();
      } catch (e) { CAMERA.stop(); if (closed) return; m.close(); toast('The camera could not be reached (' + (e && e.name || 'no camera') + ') — choose a picture instead', 3200); CAMERA.fallback(d, pane); }
    };
    /** Take: what is shown — the whole picture, or the part a zoom of the picture shows. */
    const snap = () => {
      const W = video.videoWidth || 1280, H = video.videoHeight || 720, z = Z.hw ? 1 : Z.z;
      const sw = W / z, sh = H / z, sx = Z.hw ? 0 : Z.u0 * W, sy = Z.hw ? 0 : Z.v0 * H;
      const max = +CAMERA.tn('size', '2048') || 2048, k = Math.min(1, max / Math.max(sw, sh));
      const c = document.createElement('canvas'); c.width = Math.round(sw * k); c.height = Math.round(sh * k); c.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
      c.toBlob(b => { if (!b) return toast('The photo could not be taken'); blob = b; shot.src = URL.createObjectURL(b); held(true); }, 'image/jpeg', .9);
    };
    const m = modal({ title: 'Photo — into “' + (d.title || 'this note') + '”', wide: true, body: h('div.cam', h('div.cam-stage', clip, shot, msg, zbar), h('div.cam-bar', flip, h('span.spacer'), again, go, afl, use)), actions: [{ label: 'Cancel' }], onClose: () => { closed = true; CAMERA.stop(); } });
    start();
  },
  /** Where the browser cannot reach a camera: the device's own camera, or a file. */
  fallback(d, pane) { const i = h('input', { type: 'file', accept: 'image/*', capture: CAMERA.tn('facing', 'user') }); i.onchange = () => { const f = i.files && i.files[0]; if (f) CAMERA.log(d, f, pane); }; i.click(); },
  /** The picture into the note: a 1×1 image panel in the middle of what you see; { float } — with the cloud (14h).
      V4.161: the picture is kept first, then the panel is made with it in one step, so one Ctrl+Z takes it out (it took six:
      the panel, its name and its picture each started a step of their own). Returns a promise of the panel. */
  async log(d, file, pane, o) {
    const fl = !!(o && o.float) && CAMERA.floats();
    const P = CAMERA.paneOf(d, pane); let at = { x: 0, y: 200 };
    try { if (P) { const r = P.paper.rect(), c = P.paper.toWorld(r.left + r.width / 2, r.top + r.height / 2); at = { x: c.x - 210, y: c.y - 160 }; } else if (typeof MOVE !== 'undefined' && MOVE.spot) at = MOVE.spot(d); } catch (e) { }
    DB.beginGroup('Photo'); let rec = null; try { rec = await MEDIA.add(file); } catch (e) { }   // the picture's records in the photo's step too
    if (!rec || !['image', 'gif', 'video'].includes(rec.kind)) { toast('The photo could not be kept — try again'); return null; }
    // one step: the beginGroup calls inside (M.addBlock, changed()) are held, and the step is left open, so the push of the cards
    // it lands on (DocView.settle, a frame later) joins it: one Ctrl+Z takes both back. (As a step of its own, an undone push was
    // pushed again at the next drawing, and Ctrl+Z never got past it to the photo.)
    let cur = null; const bg = DB.beginGroup; DB.beginGroup = () => { };
    try {
      const b = FIG.create(d, at, 1, 1); cur = M.block(b.id); const cells = FIG.cells(cur); cells[0].media = rec.id; cells[0].crop = null; delete cur.ph;
      cur.label = 'Photo · ' + fmtTime(new Date()); cur.w = 420; cur.fig.letters = false;
      if (fl) cur.afloat = { at: isoLocal(new Date()), t: Date.now() };
      DB.put('blocks', cur); changed();
    } finally { DB.beginGroup = bg; }
    if (fl) { try { FLOATS.redraw(); } catch (e) { } }
    toast(fl ? 'Photo in “' + (d.title || 'the note') + '” as a float — /float in the note it belongs in brings it · Ctrl+Z takes it out' : 'Photo in “' + (d.title || 'the note') + '” — a 1×1 image panel · Ctrl+Z takes it out', 2600);
    if (!P || App.route.name !== 'doc') App.openComponent(cur.id); return cur;
  },
  preview() {
    const front = CAMERA.tn('facing', 'user') !== 'environment', fl = CAMERA.floats();
    return [h('div.pv-cam',
      h('div.pv-camv', h('span.pv-camsub'), h('span.pv-camflip', '⇄ ' + (front ? 'Back' : 'Front')), h('b', front ? 'Front camera' : 'Back camera'),
        h('span.pv-camz', h('em.on', '1×'), h('em', '2×'), h('em', '3×')), h('i', 'Take')),
      h('span.pv-camar', '→'),
      h('div.pv-camouts', h('div.pv-camp', h('span.pv-camh', 'Photo · 16:20'), h('span.pv-camimg')),
        fl ? h('div.pv-camp.pv-camfl', h('span.pv-camh', FLOATS.cloud(), ' Photo · 16:21'), h('span.pv-camimg')) : null)),
      PV.cap('The ＋ Quick cast’s Photo (and /photo) opens the camera — the ' + (front ? 'front' : 'back') + ' one first; ⇄ switches when there are two. Zoom with 1× 2× 3× or a pinch. Take, then Use it: the picture goes into the note you were in as a 1×1 image panel' + (fl ? ' — or As a float, with the cloud, waiting for its note' : '') + ', at most ' + CAMERA.tn('size', '2048') + ' px on its long side.')];
  },
};
{
  if (typeof CMD !== 'undefined' && CMD.add) CMD.add({ slash: 'photo', label: 'Photo — take a picture with this device’s camera into this note', args: [], alias: ['camera', 'snap'], group: 'Note', sub: 'A 1×1 image panel in the middle of what you see (or a float)',
    run: (A, ctx) => { const d = (ctx && ctx.doc) || M.doc(DocView.docId); if (!d) throw new Error('Open a note first'); CAMERA.take(d, ctx && ctx.pane); } });
}
