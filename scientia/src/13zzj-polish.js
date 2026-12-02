/* ==========================================================================
   13zzj · The polish (V3.953, Gabe's SiS Shaping, Phase H — the list of
   mine Gabe accepted):
   • A sync dot in the header: green in step with the lab, amber while it
     works or waits, grey when this computer is not connected, red with one
     plain sentence when it failed; click it for the details and Sync now.
   • The hint line at the bottom of a note has a ×: once closed it stays
     closed (settings().hintOff); ⋯ → Shortcuts… shows the same.
   • A large note (over 100 components) lets the browser skip the boxes far
     off screen (content-visibility), so it pans smoothly. V3.980: only when
     zoomed in (from 60 %, off again under 50 %) — zoomed out nearly every
     box is on screen, and boxes at the rim switching between skipped and
     drawn flickered (a PDF or a page drawn again each time); and "boxes
     never overlap" measures them whole (12 settle).
   • The reader's side panel gets chips: Mine · RM · Notes, to show or hide
     the note's own highlights, the lab's, and the notes under them.
   • + Insert lists the rows made for this note's type first, then the ones
     you used last (settings().insertRecent), then the rest.
   (Back and forward, the crumb and the ← button came with the navigation
   bar in V3.947.)
   ========================================================================== */
/* V4.117 (Gabe, 2 Dec 2026: "Add a progress bar sync for the user to know when the app is syncing instead of just assuming
   it is freezing or not syncing properly. If the syncing is failing, the sync dot should be red, which it isn't showing
   properly. The sync button should be orange, when you cannot sync to cloud, but will go back to normal. It should go red
   for any error. Green is when it knows it is on par to cloud data."). The dot showed green on the website whenever the
   person was signed in (it never asked the sync), red when offline, and on the lab app amber while its bridge, failing,
   tried again ("aligning"). Now it reads how sync stands: SYNC.view() (13zc) on the website and a paired device, the
   bridge's report (labsync.py: state, fails, progress) on the lab app — green in step · teal syncing, with a ring round the
   dot and a bar under the header showing how far · orange no answer, it goes on trying · red any error, or no answer for
   SYNC.UNREACH_MS with a connection · ⚠ things to decide · grey not connected. Short saves (under 0.7 s) leave it as it was. */
const POLISH = {
  dot: null, bar: null, status: null, timer: null, lab: null, tone: null,
  /** V3.980: a big note skips its far boxes only when zoomed in (on from 60 %, off under 50 %). */
  cv(pane) { const host = pane && pane.host, P = pane && pane.paper; if (!host || !P) return; const on = host.classList.contains('big'), z = P.view.z, want = !!pane._many && (on ? z >= .5 : z >= .6); if (want !== on) host.classList.toggle('big', want); },
  /** The header's dot. */
  mountDot() {
    if (POLISH.dot || !$('#hd') || document.body.classList.contains('mobile')) return; const anchor = $('#search');
    POLISH.dot = h('button.ib.syncdot', { type: 'button', title: 'Sync', 'aria-label': 'Sync', on: { click: e => { e.stopPropagation(); POLISH.details(e); } } }, h('i'));
    POLISH.bar = h('div.syncbar', { 'aria-hidden': 'true' }, h('span'));   // V4.117: how far a sync has come, along the header's foot
    anchor ? anchor.before(POLISH.dot) : $('#hd').append(POLISH.dot); $('#hd').append(POLISH.bar); POLISH.poll();
    addEventListener('online', () => POLISH.poll()); addEventListener('offline', () => POLISH.poll());
  },
  /** The lab app on a computer: its bridge to the lab cloud (labsync.py's report) and this window's own saves, as one tone. */
  labView(j, now) {
    const L = typeof SYNC !== 'undefined' ? SYNC : null, lv = L && (L.on || L.fault()) ? L.view() : null;
    if (lv && (lv.tone === 'red' || lv.tone === 'orange')) return lv;   // this window cannot reach the app on this computer: that first
    if (!j || !j.ok) return { tone: 'red', text: 'The app on this computer did not answer' + (j && j.down ? ' (' + snippet(j.down, 60) + ')' : '') };
    const s = String(j.state || ''), msg = j.message || '', fails = +j.fails || 0, since = j.failSince ? Date.parse(j.failSince) : now, pr = j.progress || {};
    const acct = typeof j.account === 'string' ? ' · ' + j.account : j.account && j.account.email ? ' · ' + j.account.email : '';
    const plain = m => String(m || '').replace(/^[A-Za-z]+(Error|Exception): /, '').replace(/\bthe cloud\b/g, 'the lab cloud').replace(/pull failed \((?:HTTP )?(\d+)\)/, 'answered receiving with an error ($1)').replace(/push failed \((?:HTTP )?(\d+)\)/, 'answered sending with an error ($1)');
    if (!j.connected || s === 'not-connected') return { tone: 'grey', text: 'Not connected to the lab (Settings → The lab)' };
    if (s === 'sealed' || s === 'key-refused') return { tone: 'red', text: msg || 'The lab no longer accepts this computer' };
    if (s === 'needs-choice') return { tone: 'conf', text: 'A decision is waiting: which notebook to keep (Settings → The lab)' };
    if (s === 'error' || (fails && j.errorKind === 'error')) return { tone: 'red', text: 'Sync with the lab failed — ' + snippet(plain(j.lastError || msg), 110) + '. Trying again', detail: fails > 1 ? plural(fails, 'attempt') + ' since ' + fmtWhen(since) : '' };
    if (s === 'offline' || (fails && j.errorKind === 'offline')) {
      if (now - since > (L ? L.UNREACH_MS : 300000) && navigator.onLine !== false) return { tone: 'red', text: 'The lab cloud has not answered for ' + plural(Math.round((now - since) / 60000), 'minute') + ' — still trying; your changes are kept here' };
      return { tone: 'orange', text: 'Can’t reach the lab cloud — it goes on trying and catches up on its own; your changes are kept here' }; }
    const pull = Array.isArray(pr.pull) && pr.pull[1] > 0 ? pr.pull : null;
    if (/^(starting|aligning|realigning)$/.test(s) || pull || pr.pushing) {
      const parts = []; if (pull) parts.push('Receiving changes — ' + Number(pull[0]).toLocaleString() + ' of ' + Number(pull[1]).toLocaleString()); if (pr.pushing) parts.push('Sending ' + plural(pr.pushing, 'change'));
      const frac = pull ? Math.max(0, Math.min(1, pull[0] / pull[1])) : null;
      return { tone: 'sync', text: (parts.join(' · ') || (s === 'realigning' ? 'Catching up after a long time apart…' : 'Connecting to the lab cloud…')) + (frac != null ? ' (' + Math.round(frac * 100) + ' %)' : ''), prog: { frac } }; }
    if (lv && lv.tone === 'sync') return lv;   // this window's saves to this computer
    return { tone: 'green', text: 'In step with the lab cloud' + acct + (j.lastSync ? ' · checked ' + fmtWhen(j.lastSync) : '') };
  },
  view() {
    if (window.SIS_DESKTOP) return POLISH.labView(POLISH.lab, Date.now());
    if (typeof SYNC !== 'undefined') { const v = SYNC.view(); if (v.tone !== 'none') return v; }
    if (window.__sisCloud && !window.__sisCloud.user) return { tone: 'grey', text: 'Not signed in — sign in on the lab site to sync' };
    return navigator.onLine === false ? { tone: 'orange', text: 'Offline — this notebook is on this device and works as before' } : { tone: 'green', text: 'This notebook is kept on this device' };
  },
  /** The lab app asks its server how the bridge stands: often while it works or fails, else every 10 s. Elsewhere SYNC paints. */
  async poll() {
    clearTimeout(POLISH.timer);
    if (window.SIS_DESKTOP) { try { const r = await fetch('api/lab/status', { cache: 'no-store' }); POLISH.lab = await r.json(); } catch (e) { POLISH.lab = { ok: false, down: String(e.message || e) }; } }
    POLISH.paint();
    const t = POLISH.status && POLISH.status.tone, quick = t === 'sync' || t === 'red' || t === 'orange';
    POLISH.timer = setTimeout(() => POLISH.poll(), window.SIS_DESKTOP ? (quick ? 1500 : 10000) : 30000);
  },
  paint() {
    const v = POLISH.view(), now = Date.now(), d = POLISH.dot, bar = POLISH.bar;
    const S = typeof SYNC !== 'undefined' ? SYNC : null, longish = window.SIS_DESKTOP || !S || !S.busySince || now - S.busySince > 700 || S.behind() || S.prog.load;
    let tone = v.tone; if (tone === 'sync' && !longish && POLISH.tone === 'green') tone = 'green';   // a save of a moment: the dot stays green
    POLISH.status = v; POLISH.tone = tone;
    const frac = v.prog && v.prog.frac != null ? v.prog.frac : null;
    if (d) { d.dataset.tone = tone; d.title = 'Sync · ' + v.text; d.setAttribute('aria-label', 'Sync · ' + v.text); d.classList.toggle('known', tone === 'sync' && frac != null); d.style.setProperty('--sp', Math.round((frac || 0) * 360) + 'deg'); }
    if (bar) { const show = tone === 'sync' && (typeof FEAT === 'undefined' || FEAT.tune('syncdot', 'bar') !== false);
      bar.classList.toggle('on', show); bar.classList.toggle('ind', show && frac == null); bar.firstChild.style.width = frac != null ? (frac * 100).toFixed(1) + '%' : ''; bar.title = show ? v.text : ''; }
    if (S && typeof MOBILE !== 'undefined' && MOBILE.paintSync) MOBILE.paintSync(v);
  },
  details(e) {
    const st = POLISH.status || POLISH.view(), D = window.SIS_DESKTOP, S = typeof SYNC !== 'undefined' && SYNC.on ? SYNC : null;
    ctxMenu(e.clientX - 200, e.clientY + 10, [{ head: 'Sync · ' + st.text }, st.detail ? { head: st.detail } : null,
      D ? { label: 'Sync now', run: () => CMD.run('sync', ['now']) } : S ? { label: 'Try now', run: () => { SYNC.retry(); setTimeout(() => POLISH.paint(), 50); } } : null,
      !D && S && SYNC.conflicts ? { label: `Decide ${plural(SYNC.conflicts, 'conflict')}…`, run: () => SYNC.conflictsDialog() } : null,
      { label: 'How it stands', run: () => CMD.run('sync', ['status']) }, D ? { label: 'Settings → The lab', run: () => CMD.run('settings', ['The lab']) } : null, { label: 'Check again', run: () => POLISH.poll() }].filter(Boolean));
  },
  /** The hint line: a × that closes it for good. */
  hint(pane) { const el = pane && pane.hint; if (!el) return; if (typeof FEAT !== 'undefined' && FEAT.by.hints ? !FEAT.on('hints') : settings().hintOff) { el.hidden = true; return; }   // V3.995: Settings → Features → Help lines
    const put = () => { if (settings().hintOff || $('.hint-x', el) || !el.childNodes.length) return; el.append(h('button.hint-x', { type: 'button', title: 'Close this line for good (⋯ → Shortcuts… shows it)', on: { click: ev => { ev.stopPropagation(); saveSettings({ hintOff: true }); el.hidden = true; toast('The hint line is gone — ⋯ → Shortcuts… lists the keys'); } } }, '×')); };
    put(); if (!el._hintX) { el._hintX = true; new MutationObserver(put).observe(el, { childList: true }); } },   // the line is repainted on every change: the × comes back each time
  shortcuts() { modal({ title: 'Shortcuts', actions: [{ label: 'Close' }], body: h('div.list', [['Ctrl+Enter', 'what a phrase is: a claim, a barrier, a question…'], ['Ctrl+W (Focus) · Alt+W', 'mark a term'], ['Ctrl+I · /cite', 'cite a paper'], ['/', 'commands in the text; on the canvas, the navigation bar'], ['@', 'name a lab member'], ['drag ●', 'connect two components; the last relation comes first'], ['Ctrl+click · lasso', 'select several; their bar does more'], ['P', 'pan; the ✎ pill for the pen'], ['Ctrl+K · Ctrl+Shift+K', 'the Atlas · the quick list'], ['Alt+← · Alt+→', 'the previous · next note'], ['Ctrl+0', 'fit'], ['Ctrl+Z · Ctrl+Shift+Z', 'undo · redo'], ['Esc', 'the bar, a popover, then what is open']].map(([k, w]) => h('div.li', h('kbd', k), h('span.t', w)))) }); },
  /** The reader's panel: chips for Mine · RM · Notes. */
  chips(ov) { const side = $('.mx-side', ov); if (!side || $('.rd-chips', side)) return; const st = ov._chips || (ov._chips = { mine: true, rm: true, notes: true });
    const apply = () => { side.classList.toggle('no-mine', !st.mine); side.classList.toggle('no-rm', !st.rm); side.classList.toggle('no-notes', !st.notes); [...chips.children].forEach(c => c.classList.toggle('on', !!st[c.dataset.k])); };
    const chips = h('div.rd-chips', [['mine', 'Mine'], ['rm', 'RM'], ['notes', 'Notes']].map(([k, l]) => h('button.at-chip.act' + (st[k] ? '.on' : ''), { 'data-k': k, type: 'button', on: { click: () => { st[k] = !st[k]; apply(); } } }, l)));
    side.prepend(chips); apply(); new MutationObserver(() => { if (!side.contains(chips)) side.prepend(chips); apply(); }).observe(side, { childList: true }); },
  recent: () => settings().insertRecent || [],
  remember(id) { const R = POLISH.recent().filter(x => x !== id); R.unshift(id); saveSettings({ insertRecent: R.slice(0, 8) }); },
};
{
  if (document.readyState === 'complete') setTimeout(() => POLISH.mountDot(), 800); else addEventListener('load', () => setTimeout(() => POLISH.mountDot(), 800));
  // the hint's ×, and ⋯ → Shortcuts…; big notes
  const rr = DocView.render; DocView.render = function (docId) { const host = rr.apply(this, arguments); try { POLISH.hint(this); this._many = M.liveBlocks(docId).length > 100; POLISH.cv(this); } catch (e) { } return host; };
  const fl = DocView.fill; DocView.fill = function (d) { const r = fl.apply(this, arguments); try { this._many = M.liveBlocks(d.id).length > 100; POLISH.cv(this); } catch (e) { } return r; };
  const pa = Paper.prototype.apply; Paper.prototype.apply = function () { const r = pa.apply(this, arguments); try { const host = this.el && this.el.closest && this.el.closest('.canvas-host'); if (host && host._dv) POLISH.cv(host._dv); } catch (e) { } return r; };
  const dm = DocView.docMenu; if (dm) DocView.docMenu = function (d, e) { const cm = ctxMenu; let done = false; window.ctxMenu = function (x, y, items) { if (!done) { done = true; const i = items.findIndex(it => it && it.label === 'View as it stood on…'); items.splice(i >= 0 ? i : items.length, 0, { label: 'Shortcuts…', sub: 'The keys, and the hint line’s words', run: () => POLISH.shortcuts() }); } return cm.apply(this, arguments); }; try { return dm.apply(this, arguments); } finally { window.ctxMenu = cm; } };
  // the reader's chips
  setTimeout(() => { if (typeof MXHL === 'undefined') return; const mo = MXHL.open; MXHL.open = function (ov, srcId) { const r = mo.apply(this, arguments); try { POLISH.chips(ov); } catch (e) { } return r; }; }, 0);
  // + Insert: this note's rows first, then the recent ones, then the rest; what you insert is remembered
  setTimeout(() => { if (typeof INSERT === 'undefined') return; const im = INSERT.menu; INSERT.menu = function (pane, anchor, at) { const d = M.doc(pane.docId), R = POLISH.recent(), rank = x => (x.when ? 0 : 1) * 100 + (R.includes(x.id) ? R.indexOf(x.id) : 50), before = INSERTS.slice();
    INSERTS.forEach(x => { if (!x._rememb) { const run = x.run; x.run = function () { try { POLISH.remember(x.id); } catch (e) { } return run.apply(this, arguments); }; x._rememb = true; } });
    const sorted = before.slice().sort((a, b) => rank(a) - rank(b)); INSERTS.splice(0, INSERTS.length, ...sorted); try { return im.apply(this, arguments); } finally { INSERTS.splice(0, INSERTS.length, ...before); } }; }, 0);
}
