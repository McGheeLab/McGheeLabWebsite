/* ================================================================
   lab-mode.js — V3.869 — the web Scientia is RM-native (Phase 1 of V3.866)
   ================================================================
   Loaded by the WEB build only (scripts/scientia_build.py appends it after
   Gabe's app and sets window.SIS_TARGET = 'web'). Nothing in scientia/src
   changes: this file reshapes the running app from outside —

     Library    the lab's library, mirrored from RM by the hub (`library` rows
                with rm:true, id = the RM item id, so cites and M.lib() keep
                working). Read / open → RM's reader. V3.963: papers are added here
                again (DOI, pasted citation) and pushed to RM with their PDFs; Pull
                brings an RM paper's PDF into the notebook; shelves and foci, and
                your RM groups imported as foci (section 3).
     Activity   gone — a pointer to RM's activity tracker (desktop keeps its own).
     Data       gone — desktop only (folder handles need the computer).
     Tasks page RM's Tasks + this notebook's task components and their RM state.
     Materials  from RM's inventory (V3.871, section 5); a task component is an RM task (V3.872, section 6).
     Reminders + chores  dated items in My Week, ticks both ways; the timer and edits go to RM activity (V3.874, section 7 + the hub).
     Portfolio  what the PI assigned you in RM first, as region cards you move and fold; Quick notes; your own projects (V3.880, section 10).
     Pills      the Lab Notebook's movable ✎ ＋ ✦ ⊕ pills on every note, driving Scientia's own ink, inserts and view (V3.882, section 11).
     Recorder   the one recorder (V3.884, section 12): audio to the cloud a minute at a time, recovery, marks with kinds and sections, timed ink.
     Lit reviews  a tab of review canvases linked to any number of projects (V3.889, section 13).
     PDFs       a PDF card draws only while on screen, as sharp as the zoom needs, and survives a canvas rebuild (V3.894, section 14).
     Simple     ?simple=1: the Lab Notebook's simple notebook — a canvas a week, writing, pictures, PDFs and pages only (V3.983, section 19).

   The app's globals (TABS, VIEWS, App, DB, M, LIB, h, …) are top-level consts
   of the classic script that precedes this one: same realm, same lexical
   scope. Everything is wrapped so a changed build degrades to Gabe's app.
   ================================================================ */
(function () {
  'use strict';
  if (window.SIS_TARGET !== 'web') return;
  var RM = {
    library: '/rm/pages/library.html',
    paper: function (id) { return '/rm/pages/library-paper.html?id=' + encodeURIComponent(id); },
    tasks: '/rm/pages/tasks.html',
    activity: '/rm/pages/activity-overview.html?tab=tracker',
    inventory: '/rm/pages/inventory.html'
  };
  var LAB = { version: 'V3.904', RM: RM, opened: [], openRM: openRM, refresh: refreshLibrary };
  window.SIS_LAB = LAB;
  /* V3.983 — loaded by the Lab Notebook's Simple notebook (rm/js/notebook-scientia.js): section 19 */
  LAB.simple = /[?&]simple=1(&|$)/.test(location.search);
  LAB.simpleIns = ['component', 'figure', 'pdf', 'html', 'website'];

  function openRM(href) {
    LAB.opened.push(href);
    try { if (window.parent && window.parent !== window) window.parent.postMessage({ sis: true, type: 'rm-open', href: href }, location.origin); } catch (e) {}
    try { window.open(href, '_blank', 'noopener'); } catch (e) {}
  }
  function warn() { try { console.warn.apply(console, ['[lab-mode]'].concat([].slice.call(arguments))); } catch (e) {} }
  function btn(cls, label, run, title) { return h('button.btn' + (cls ? '.' + cls.split(' ').join('.') : ''), { title: title || '', on: { click: function (e) { e.preventDefault(); run(); } } }, label); }

  /* ---- 1. the tab row: Activity and Data leave the web app ---- */
  try {
    var drop = { activity: 1, data: 1 };
    for (var i = TABS.length - 1; i >= 0; i--) if (drop[TABS[i][0]]) TABS.splice(i, 1);
  } catch (e) { warn('tabs', e); }

  /* ---- 2. pointer pages: what lives in RM now ---- */
  function pointer(title, eyebrow, text, href, label) {
    return {
      render: function () {
        App.setTitle(title, [h('span', href ? 'on the lab site' : 'desktop only')]);
        return h('div.page', h('div.eyebrow', eyebrow), h('h1.title', title), h('p.stand', text),
          h('div.card.flat', h('div.row', href ? btn('pri', label, function () { openRM(href); }) : h('span.muted', 'Open the desktop app for this.'))));
      }
    };
  }
  try {
    VIEWS.activity = pointer('Activity', 'The lab site', 'Your activity is RM’s: the daily tracker, the year view and the lab’s stats live on the lab site, where your mentor sees them too. Every note you work on here — edits and timer sessions, from this browser or your computer — is recorded there as one entry per note per day. The desktop app keeps its own Activity page.', RM.activity, 'Open Activity in RM');
    VIEWS.tasks = pointer('Tasks', 'The lab site', 'Tasks are RM’s: assigned, due, in My Week and on your phone. The task component in a note stays; the Tasks page is RM’s Tasks.', RM.tasks, 'Open Tasks in RM');
    VIEWS.data = pointer('Data', 'Desktop only', 'Data by reference needs the folder on your computer (the microscope’s export, your disk). Bind, rescan and preview datasets in the desktop app; their records sync here.', null, '');
  } catch (e) { warn('pointers', e); }

  /* ---- 3. the Library: the lab's papers, from RM, and your own ----
     V3.963 (Gabe's request; Alex reviews): the page adds papers again — by DOI or a pasted citation, the app's own cards
     (LibraryView.adders) — and they go up to RM's library: on their own with the next sync (the hub's V3.927 syncUp,
     details only), or now with Push, which sends the PDF too (api/rm/library/pdf-up: the file already in the hub's media
     is copied into RM's storage). Pull brings an RM paper's PDF into this notebook (a PDF media record with rmPaper, the
     one RMREAD reads), so it reads here — in this app's reader, with your own highlights — on the website and offline on
     the computer. The app's shelves and foci (17d, LGROUP) are the tree on the left for both lists; Import from RM makes
     each of your RM groups and the lab's a focus, on the shelves "My RM groups" and "Lab groups" (api/rm/library/groups;
     an import again updates them where you put them). */
  var Orig = null, OrigRead = null;
  try { Orig = VIEWS.library; OrigRead = VIEWS.read; } catch (e) { warn('views', e); }

  function isRm(r) { return !!(r && r.rm && r.rmId); }
  function hay(r) { return [r.title, r.container, r.year, (r.authors || []).map(function (a) { return a.family + ' ' + a.given; }).join(' '), r.doi].join(' ').toLowerCase(); }
  function matches(q, r) { if (!q) return true; var H = hay(r); return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (w) { return H.indexOf(w) >= 0; }); }
  function rmIdOf(r) { return String(r.rmId || (r.rmSync && r.rmSync.rmId) || ''); }
  /** The PDF of a paper kept in this notebook: its own file, or one pulled from RM. */
  function localPdf(r) {
    if (r.pdf && String(r.pdf).indexOf('rm:') !== 0 && MEDIA.get(r.pdf)) return MEDIA.get(r.pdf);
    var ids = [String(r.id), rmIdOf(r)].filter(Boolean);
    return DB.where('media', function (m) { return m.kind === 'pdf' && m.rmPaper && ids.indexOf(String(m.rmPaper)) >= 0; })[0] || null;
  }
  var busy = {};
  async function pullPaper(r) {
    var pid = String(r.rmId || r.id); if (busy[pid]) return; if (localPdf(r)) return toast('Already in your notebook');
    busy[pid] = true; toast('Fetching the PDF from RM…');
    try {
      var blob = null, err = '', res, j;
      if (window.SIS_DESKTOP) {   // this computer's server fetches it (V3.944; the site's storage takes no other origin)
        res = await fetch('api/rm-pdf?id=' + encodeURIComponent(pid), { cache: 'no-store' });
        if (res.ok && /pdf/.test(res.headers.get('Content-Type') || '')) blob = await res.blob(); else { j = await res.json().catch(function () { return null; }); err = (j && j.error) || 'HTTP ' + res.status; }
      } else {
        res = await fetch('api/rm/library/pdf?id=' + encodeURIComponent(pid), { cache: 'no-store' }); j = await res.json().catch(function () { return null; });
        if (j && j.ok && j.url) { var f = await fetch(j.url); if (f.ok) blob = await f.blob(); else err = 'HTTP ' + f.status; } else err = (j && j.error) || 'HTTP ' + res.status;
      }
      if (!blob) return toast('The PDF did not come from RM (' + err + ')', 5000);
      var name = String(r.title || 'Paper').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 80) + '.pdf';
      await MEDIA.add(new File([blob], name, { type: 'application/pdf' }), { extra: { rmPaper: pid } });
      toast('In your notebook — Read here opens it in this app, with your own highlights'); App.refresh();
    } catch (e) { toast('The PDF did not come from RM (' + (e.message || e) + ')', 5000); }
    finally { delete busy[pid]; }
  }
  function readHere(r) {   // V4.169: the PDF in this notebook (its own file, or pulled from RM) in this app's reader — never a window on RM
    var pid = String(r.rmId || r.id);
    if (typeof RMREAD !== 'undefined' && RMREAD.read) return RMREAD.read(pid, RM.paper(pid), { rec: localPdf(r), here: true }).catch(function (e) { warn('read here', e); });
    App.go('#/read/' + r.id);
  }
  /** Push: the paper to RM now (its details, by the hub's own syncUp), then its PDF when it has one and RM has none. */
  async function pushPaper(r) {
    if (busy[r.id]) return; busy[r.id] = true; sayText = 'Sending “' + (r.title || 'the paper') + '” to RM…'; if (status) status.textContent = sayText;
    try {
      var rid = rmIdOf(r);
      if (!isRm(r) && !(r.rmSync && (r.rmSync.state === 'done' || r.rmSync.state === 'matched'))) {
        var j = await (await fetch('api/rm/sync?only=up', { method: 'POST' })).json().catch(function () { return null; });
        if (!j || !j.ok) return say('RM did not answer (' + ((j && j.error) || 'no connection') + '). It goes up with the next sync.');
        for (var k = 0; k < 20 && !rid; k++) { await new Promise(function (ok) { setTimeout(ok, 500); }); var cur = M.lib(r.id) || r; rid = isRm(cur) ? cur.rmId : (cur.rmSync && (cur.rmSync.state === 'done' || cur.rmSync.state === 'matched')) ? (cur.rmSync.rmId || cur.id) : ''; }
        if (!rid) return say('Not in RM yet: it goes when this notebook next syncs, if it has a title and a DOI or authors. Push again then for its PDF.');
      }
      var rec = localPdf(M.lib(r.id) || r);
      if (rec) {
        var u = await (await fetch('api/rm/library/pdf-up', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: rid, media: 'images/' + rec.id + '.pdf' }) })).json().catch(function () { return null; });
        if (u && u.ok) { if (!rec.rmPaper) { rec.rmPaper = rid; DB.put('media', rec); } say('Sent to RM with its PDF.'); }
        else if (u && u.has) say('In RM — RM already had its PDF, so yours stays here.');
        else return say('In RM, but the PDF did not go: ' + ((u && u.error) || 'no answer'));
      } else say('Sent to RM (no PDF: attach one with + PDF, then Push again).');
      refreshLibrary();
    } catch (e) { say(String(e.message || e)); }
    finally { delete busy[r.id]; }
  }
  function say(t) { sayText = t; if (status) status.textContent = t; toast(t, 4000); }

  /* Import from RM: each group a focus (LGROUP: kind 'group' with rmGroup), on a shelf of its source (kind 'theme' with rmShelf) */
  async function importGroups() {
    say('Asking RM for your groups…');
    var j = await (await fetch('api/rm/library/groups', { cache: 'no-store' })).json().catch(function () { return null; });
    if (!j || !j.ok) return say('RM did not answer (' + ((j && j.error) || 'no connection') + ')');
    var made = 0, kept = 0, now = isoLocal(new Date()), shelf = {};
    DB.beginGroup('library');
    function shelfOf(from) {
      if (shelf[from]) return shelf[from];
      var t = DB.where('libsets', function (x) { return x.kind === 'theme' && x.rmShelf === from; })[0];
      if (!t) t = LGROUP.save({ id: uid('lt'), kind: 'theme', name: from === 'lab' ? 'Lab groups' : 'My RM groups', rmShelf: from, created: now });
      if (LGROUP.open) { LGROUP.open.add(t.id); _ls.set('libOpen', Array.from(LGROUP.open)); }   // unfolded, so what came is in sight
      return (shelf[from] = t);
    }
    (j.mine || []).concat(j.lab || []).forEach(function (g) {
      var have = DB.where('libsets', function (x) { return x.kind === 'group' && x.rmGroup && x.rmGroup.id === g.id && x.rmGroup.from === g.from; })[0];
      var info = { id: g.id, from: g.from, kind: g.kind, at: now };
      if (have) { kept++; LGROUP.save(Object.assign({}, have, { name: g.name, paperIds: Array.from(new Set((have.paperIds || []).concat(g.paperIds))), rmGroup: info })); }
      else { made++; LGROUP.save({ id: uid('lg'), kind: 'group', name: g.name, themeId: shelfOf(g.from).id, paperIds: g.paperIds.slice(), rmGroup: info, created: now }); }
    });
    say(!made && !kept ? 'No groups in RM to bring' : (made ? plural(made, 'focus', 'foci') + ' from RM' : '') + (made && kept ? ' · ' : '') + (kept ? plural(kept, 'focus', 'foci') + ' brought up to date' : '') + (j.smart ? ' · ' + plural(j.smart, 'smart group') + ' stay in RM (saved searches)' : ''));
  }

  function card(r) {
    var pdf = !!r.rmPdf, here = localPdf(r);
    return h('div.card.flat.lab-paper', { 'data-rm': r.rmId, draggable: 'true', style: { display: 'flex', gap: '10px', alignItems: 'flex-start' },
      on: { dragstart: function (e) { e.dataTransfer.setData('text/x-sis-paper', r.id); e.dataTransfer.effectAllowed = 'copy'; } } },
      LIB.sigil ? LIB.sigil(r, 36) : null,
      h('div', { style: { flex: '1 1 auto', minWidth: 0 } }, LGROUP.chips ? LGROUP.chips(r) : null, h('div', h('b', r.title || r.url || 'Untitled')), h('div.tiny.muted', LIB.apa(r))),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-end' } },
        h('span.pill', here ? 'pdf in your notebook' : pdf ? 'pdf in RM' : 'no pdf'),
        here ? btn('xs pri', 'Read here', function () { readHere(r); }, 'In this app’s reader, with your own highlights (and RM’s)') : null,
        pdf ? btn('xs' + (here ? '' : ' pri'), 'Read in RM', function () { readPaper(r); }, 'Read and highlight in RM’s reader') : null,
        pdf && !here ? btn('xs', 'Pull into my notebook', function () { pullPaper(r); }, 'Download its PDF into this notebook: it reads here, and offline on your computer') : null,
        !pdf && here ? btn('xs', 'Send the PDF to RM', function () { pushPaper(r); }, 'RM has no PDF of this paper: yours goes up') : null,
        btn('xs', 'Open in RM', function () { openRM(RM.paper(r.rmId)); }, 'The paper’s page on the lab site')));
  }
  /** One of your own papers: the app's card, and where it stands with RM. */
  function mineCard(r) {
    var c = Orig && Orig.card ? Orig.card(r) : card(r), st = r.rmSync && r.rmSync.state, col = c.lastElementChild;
    var tag = st === 'matched' ? h('span.pill', { title: 'RM already had it (same DOI, or same title and year)' }, 'in RM') : st === 'done' ? h('span.pill', 'sent to RM')
      : r.kind === 'link' ? null : btn('xs', 'Push to RM', function () { pushPaper(r); }, 'Add it to the lab’s library now, with its PDF when it has one');
    if (tag && col) col.insertBefore(tag, col.firstChild.nextSibling);
    if (st === 'matched' && localPdf(r) && col) col.append(btn('xs ghost', 'Send the PDF to RM', function () { pushPaper(r); }, 'When RM has no PDF of it yet'));
    return c;
  }

  var status = null, sayText = '';   // the line under RM's buttons; its words outlive a redraw of the page
  async function refreshLibrary() {
    if (!/Sent|In RM/.test(sayText)) { sayText = 'Asking RM…'; if (status) status.textContent = sayText; }
    try {
      var r = await fetch('api/rm/library/refresh', { method: 'POST' });
      var j = r.ok ? await r.json() : null;
      if (!/Sent|In RM/.test(sayText)) { sayText = j && j.ok ? ('RM library mirrored: ' + (j.total || 0) + ' papers, ' + (j.written || 0) + ' changed') : 'Could not reach the hub'; if (status) status.textContent = sayText; }
      setTimeout(function () { try { App.refresh(); } catch (e) {} }, 1500);
      return j;
    } catch (e) { sayText = String(e.message || e); if (status) status.textContent = sayText; return null; }
  }

  var LabLibrary = {
    q: '', title: true,   // title: true — the view sets its own title line; App.refresh() leaves the meta alone
    render: function () {
      var rows = DB.all('library'), rm = rows.filter(isRm), mine = rows.filter(function (r) { return !isRm(r); }), keep = function (r) { return !LGROUP.keep || LGROUP.keep(r); };
      var q = h('input.inp', { placeholder: 'Filter by author, year, journal, title…', value: LabLibrary.q, style: { width: '100%' },
        on: { input: debounce(function (e) { LabLibrary.q = e.target.value; draw(); }, 120) } });
      var list = h('div.list.lab-papers'), mineList = h('div.list.lab-mine');
      function draw() {
        var rs = rm.filter(function (r) { return keep(r) && matches(LabLibrary.q, r); });
        list.replaceChildren.apply(list, rs.length ? rs.map(card) : [h('div.empty', rm.length ? 'Nothing matches' : 'The lab library has not arrived yet — Refresh from RM')]);
        var ms = mine.filter(function (r) { return keep(r) && matches(LabLibrary.q, r); });
        mineList.replaceChildren.apply(mineList, ms.length ? ms.map(mineCard) : [h('div.empty', mine.length ? 'Nothing matches' : 'None yet — add one by DOI or a pasted citation above')]);
      }
      draw();
      App.setTitle('Library', [h('span', plural(rm.length, 'lab paper', 'lab papers') + ' · from RM' + (mine.length ? ' · ' + mine.length + ' of your own' : ''))]);
      status = h('div.tiny.mono.muted.lab-lib-status', { style: { minHeight: '18px', marginTop: '6px' } }, sayText);
      var sel = LGROUP.selLabel && LGROUP.selLabel();
      return h('div.page', h('div.eyebrow', 'The lab'), h('h1.title', 'Library'),
        h('p.stand', 'The lab’s library, from RM, and your own papers. Cite any of them from any note. Add a paper by DOI or a pasted citation: it goes up to RM’s library with the next sync, or now with Push, its PDF too. Pull brings an RM paper’s PDF into your notebook to read here, with your own highlights. Shelves hold foci, foci hold papers — yours, and your RM groups with Import from RM.'),
        Orig && Orig.adders ? Orig.adders() : null,
        h('div.card.flat', { style: { marginTop: '10px' } }, h('h3.lab', { style: { marginTop: 0 } }, 'RM'),
          h('div.row', btn('pri', 'Open RM’s Library', function () { openRM(RM.library); }), btn('', 'Refresh from RM', refreshLibrary, 'Ask the hub to mirror the lab library now'),
            btn('', 'Import from RM', importGroups, 'Your RM groups and the lab’s, as foci on the shelves “My RM groups” and “Lab groups”')), status),
        h('div.sec'),
        h('div.lib-wrap', LGROUP.side ? LGROUP.side() : null, h('div.lib-main',
          h('div.sec-h', h('h2', sel || 'Lab papers'), h('span.k', rm.filter(keep).length), sel ? btn('xs ghost', 'Show all', function () { LGROUP.select(null); }) : null), q, h('div', { style: { height: '10px' } }), list,
          h('div.sec'), h('div.sec-h', h('h2', 'In your notebook'), h('span.k', mine.filter(keep).length), h('span.r.tiny.muted', 'added here or on your computer · Push sends one to RM')), mineList)));
    }
  };
  /* V4.3 (Gabe, 15 Nov 2026: "yes" — the reshaped Library in the lab build too; Alex reviews): the app's Library page
     stays (its one search box with fields and facets, the shelf map, smart foci, the paper's sheet, reading states) and
     the lab's parts go into it through LibraryView.hook (17-library.js), instead of LabLibrary's page:
       the RM panel (Open RM's Library · Refresh from RM · Import from RM · the status line) under the adders, which open
       by themselves as before; the title line ("N lab papers · from RM · M of your own"); the list as "Lab papers" then
       "In your notebook" (.lab-papers / .lab-mine); on each RM paper, card and sheet: its PDF state, Read here, Read in
       RM, Pull into my notebook, Send the PDF to RM, Open in RM; on your own papers: in RM / sent to RM / Push to RM, Send
       the PDF to RM; is:lab and is:mine in the search and a Source facet; your RM highlights (api/rm/annotations, the
       paper card's call) on the sheet and in the search (hl:, and plain words with "inside"), fetched when you search or
       open a paper (Settings → RM highlights in the Library); a PDF pulled from RM and its paper cards in notes count as
       that paper's. LabLibrary stays for an app without the hook. */
  function labLibraryHook() {
    var RMHL = { cache: {}, pending: {}, ttl: 10 * 60 * 1000 };
    function hlOn() { return typeof FEAT === 'undefined' || FEAT.on('labhl'); }
    /** Reading it (Read here / Read in RM): an unopened paper becomes "reading" (Settings → Reading state). */
    function opened(r) { try { if (typeof LIBSTATE !== 'undefined' && FEAT.on('libread') && FEAT.tune('libread', 'auto') !== false && !r.readState) LIBSTATE.set(M.lib(r.id) || r, 'reading'); } catch (e) {} }
    function pdfPill(r) { var here = localPdf(r); return h('span.pill', here ? 'pdf in your notebook' : r.rmPdf ? 'pdf in RM' : 'no pdf'); }
    function rmActs(r, size) {   // LabLibrary's card buttons, as they were
      var pdf = !!r.rmPdf, here = localPdf(r), s = size || 'xs';
      return [here ? btn(s + ' pri', 'Read here', function () { opened(r); readHere(r); }, 'In this app’s reader, with your own highlights (and RM’s)') : null,
        pdf ? btn(s + (here ? '' : ' pri'), 'Read in RM', function () { opened(r); readPaper(r); }, 'Read and highlight in RM’s reader') : null,
        pdf && !here ? btn(s, 'Pull into my notebook', function () { pullPaper(r); }, 'Download its PDF into this notebook: it reads here, and offline on your computer') : null,
        !pdf && here ? btn(s, 'Send the PDF to RM', function () { pushPaper(r); }, 'RM has no PDF of this paper: yours goes up') : null,
        btn(s, 'Open in RM', function () { openRM(RM.paper(r.rmId)); }, 'The paper’s page on the lab site')].filter(Boolean);
    }
    function mineActs(r, size) {   // mineCard's, as they were
      var st = r.rmSync && r.rmSync.state, s = size || 'xs', out = [];
      if (st === 'matched') out.push(h('span.pill', { title: 'RM already had it (same DOI, or same title and year)' }, 'in RM'));
      else if (st === 'done') out.push(h('span.pill', 'sent to RM'));
      else if (r.kind !== 'link') out.push(btn(s, 'Push to RM', function () { pushPaper(r); }, 'Add it to the lab’s library now, with its PDF when it has one'));
      if (st === 'matched' && localPdf(r)) out.push(btn(s + ' ghost', 'Send the PDF to RM', function () { pushPaper(r); }, 'When RM has no PDF of it yet'));
      return out;
    }
    LSEARCH.addIs('lab', isRm, 'the lab’s papers, from RM');
    LSEARCH.addIs('mine', function (r) { return !isRm(r); }, 'your own papers');
    LSEARCH.addSource({
      pdfs: function (r, ctx) {   // a PDF pulled from RM (media.rmPaper) is that paper's
        if (!ctx.rmMedia) { ctx.rmMedia = {}; DB.where('media', function (m) { return m.kind === 'pdf' && m.rmPaper; }).forEach(function (m) { ctx.rmMedia[String(m.rmPaper)] = m.id; }); }
        var id = ctx.rmMedia[String(r.id)] || ctx.rmMedia[rmIdOf(r)]; return id ? [id] : [];
      },
      embeds: function (r, ctx) {   // its paper cards in notes (+ Insert → Paper from the library…)
        if (!ctx.rmCards) { ctx.rmCards = {}; DB.where('blocks', function (b) { return b.kind === 'rmpaper' && b.paperId && b.status === 'live'; }).forEach(function (b) { (ctx.rmCards[b.paperId] = ctx.rmCards[b.paperId] || []).push(b); }); }
        return ctx.rmCards[r.id] || [];
      },
      hl: function (r) {
        if (!isRm(r) || !hlOn()) return []; var c = RMHL.cache[rmIdOf(r)]; if (!c) return []; var only = FEAT.tune('labhl', 'whose') === 'mine';
        return c.items.filter(function (x) { return x.kind !== 'equation' && (!only || x.mine) && (x.exact || x.comment); }).map(function (x) {
          return { src: 'RM', page: x.page, text: x.exact || x.comment, hex: HL[x.color] || '', by: x.mine ? '' : (x.by || 'the lab'), open: function () { opened(r); readPaper(r, x.id); } };
        });
      },
      warm: function (rs, done) {   // fetch the RM highlights not here yet, three at a time; done() every few and at the end
        if (!hlOn()) return; var now = Date.now(), i = 0, live = 0;
        var ids = rs.filter(isRm).map(rmIdOf).filter(function (id) { var c = RMHL.cache[id]; return id && !RMHL.pending[id] && (!c || now - c.at > RMHL.ttl); }), left = ids.length;
        function one(id) {
          live++; RMHL.pending[id] = 1;
          highlights(id, false).then(function (res) { RMHL.cache[id] = { items: (res && res.ok && res.items) || [], at: Date.now() }; }, function () { RMHL.cache[id] = { items: [], at: Date.now() }; })
            .then(function () { live--; left--; delete RMHL.pending[id]; if (!left || left % 8 === 0) done(); next(); });
        }
        function next() { while (live < 3 && i < ids.length) one(ids[i++]); }
        next();
      }
    });
    if (FEAT && FEAT.def) FEAT.def({ id: 'labhl', group: 'reading', needs: 'library', label: 'RM highlights in the Library', isNew: true,
      desc: 'Your highlights from RM’s reader, and the lab’s, on each lab paper’s sheet and in the Library search (hl:, and plain words with “inside”), fetched from the hub when you search or open a paper. Off: they stay in RM and on the paper cards in notes.',
      tune: [{ key: 'whose', label: 'Whose highlights', type: 'seg', def: 'all', opts: [['all', 'Yours and the lab’s'], ['mine', 'Only yours']] }],
      preview: function () {
        var mine = FEAT.tune('labhl', 'whose') === 'mine';
        return [h('div.pv-lq', h('span', '⌕'), h('code', 'hl:packing')),
          h('div.pv-lres', h('i', 'Granular hydrogels for printed tissue'), h('div', 'Smith, A., & McGhee, A. — Soft Matter, 2024'), h('div.pv-lwhy', h('b', 'RM highlight · p. 3'), h('span', ['stiffness rises with ', h('mark', 'packing'), ' fraction']))),
          mine ? null : h('div.pv-lres', h('div.pv-lwhy', h('b', 'RM highlight · p. 5 · Mo'), h('span', 'unclear how granules were sized'))),
          h('div.fpv-cap', mine ? 'Only the highlights you made in RM.' : 'Yours and the lab’s, each with who made it.')];   // PV.cap's markup: this file's own PV (the Portfolio, below) hides the preview kit here
      } });
    Orig.hook({
      eyebrow: 'The lab', addersOpen: true,
      stand: 'The lab’s library, from RM, and your own papers, in one search. Cite any of them from any note. Add a paper by DOI or a pasted citation: it goes up to RM’s library with the next sync, or now with Push, its PDF too. Pull brings an RM paper’s PDF into your notebook to read here. is:lab and is:mine pick a side; hl: finds your RM highlights. Shelves hold foci, foci hold papers.',
      meta: function (all) { var rm = all.filter(isRm).length, mine = all.length - rm; return plural(rm, 'lab paper', 'lab papers') + ' · from RM' + (mine ? ' · ' + mine + ' of your own' : ''); },
      panel: function () {
        status = h('div.tiny.mono.muted.lab-lib-status', { style: { minHeight: '18px', marginTop: '6px' } }, sayText);
        return h('div.card.flat.lab-rm', { style: { marginTop: '10px' } }, h('h3.lab', { style: { marginTop: 0 } }, 'RM'),
          h('div.row', btn('pri', 'Open RM’s Library', function () { openRM(RM.library); }), btn('', 'Refresh from RM', refreshLibrary, 'Ask the hub to mirror the lab library now'),
            btn('', 'Import from RM', importGroups, 'Your RM groups and the lab’s, as foci on the shelves “My RM groups” and “Lab groups”')), status);
      },
      sections: function (R) {
        var all = DB.all('library'), rmAll = all.filter(isRm).length;
        return [{ title: 'Lab papers', cls: 'lab-papers', note: 'from RM', rows: R.filter(function (x) { return isRm(x.r); }), empty: rmAll ? 'Nothing matches' : 'The lab library has not arrived yet — Refresh from RM' },
          { title: 'In your notebook', cls: 'lab-mine', note: 'added here or on your computer · Push sends one to RM', rows: R.filter(function (x) { return !isRm(x.r); }), empty: all.length - rmAll ? 'Nothing matches' : 'None yet — add one by DOI or a pasted citation above' }];
      },
      facets: function (R) { var n = R.filter(function (x) { return isRm(x.r); }).length; return [{ title: 'Source', opts: [['is:lab', 'Lab papers (RM)', n], ['is:mine', 'In your notebook', R.length - n]] }]; },
      card: function (r) { return isRm(r) ? { cls: 'lab-paper', attrs: { 'data-rm': r.rmId }, side: [pdfPill(r)].concat(rmActs(r)) } : { extra: mineActs(r) }; },
      sheet: function (r) {
        if (isRm(r)) {
          var c = RMHL.cache[rmIdOf(r)], line = !hlOn() ? null : c ? plural(c.items.length, 'highlight') + ' in RM' : 'Loading its RM highlights…';
          return { acts: rmActs(r, 'sm'), secs: [h('div.ls-sec', h('h5', 'In RM'), h('div.row', pdfPill(r), line ? h('span.tiny.muted', line) : null,
            hlOn() ? btn('xs ghost', 'Refresh', function () { delete RMHL.cache[rmIdOf(r)]; LSEARCH.warm([r]); }, 'Fetch its RM highlights again') : null))] };
        }
        var m = mineActs(r, 'sm'); return m.length ? { secs: [h('div.ls-sec', h('h5', 'RM'), h('div.row', m))] } : {};
      }
    });
  }
  try { if (Orig && typeof Orig.hook === 'function' && typeof LSEARCH !== 'undefined' && LSEARCH.addSource) labLibraryHook(); else VIEWS.library = LabLibrary; }
  catch (e) { warn('library', e); try { VIEWS.library = LabLibrary; } catch (e2) {} }

  /* ---- 4. #/read/<rm paper>: RM's reader, not the in-app one ---- */
  try {
    if (OrigRead) {
      VIEWS.read = Object.assign({}, OrigRead, {
        render: function (id) {
          var r = M.lib(id);
          if (isRm(r)) {
            App.setTitle(r.title || 'Paper', [h('span', 'from RM')]);
            return h('div.page.lab-read', h('div.eyebrow', 'The lab'), h('h1.title', r.title || 'Paper'), h('p.stand', LIB.apa(r)),
              h('div.card.flat', h('div.row', localPdf(r) ? btn('pri', 'Read here', function () { readHere(r); }, 'In this app’s reader, with your own highlights') : null,
                r.rmPdf ? btn(localPdf(r) ? '' : 'pri', 'Read in RM', function () { readPaper(r); }) : localPdf(r) ? null : h('span.muted', 'No PDF in RM yet — attach one on the paper’s page.'),
                r.rmPdf && !localPdf(r) ? btn('', 'Pull into my notebook', function () { pullPaper(r); }, 'Download its PDF into this notebook') : null,
                btn('', 'Open in RM', function () { openRM(RM.paper(r.rmId)); }))));
          }
          return OrigRead.render.apply(this, arguments);
        },
        after: function (id) { if (isRm(M.lib(id))) return; return OrigRead.after ? OrigRead.after.apply(this, arguments) : undefined; },
        update: function (id) { if (isRm(M.lib(id))) { App._mounted = false; return App.refresh(); } return OrigRead.update ? OrigRead.update.apply(this, arguments) : undefined; }
      });
    }
  } catch (e) { warn('read', e); }

  /* ---- 5. Materials come from the lab inventory (V3.870) ----
     A resource note stays Gabe's unit (lot, passage, lineage, barriers); picking an item from RM's inventory finds or
     makes the resource note for it (`inventoryId`), on the note's "+ material" picker and on the Materials page.
     Usage is logged in RM (the item's page has the dial and the ledger); the note links there. */
  var INV = { cache: {}, at: {}, ttl: 2 * 60 * 1000 };
  LAB.inventory = inventory; LAB.useInventory = useInventory; LAB.kindFor = kindFor; LAB.resourceFor = resourceFor;
  async function inventory(q) {
    q = String(q || '').trim();
    var now = Date.now();
    if (INV.cache[q] && now - INV.at[q] < INV.ttl) return INV.cache[q];
    try {
      var r = await fetch('api/rm/inventory?q=' + encodeURIComponent(q) + '&limit=40');
      var j = r.ok ? await r.json() : null;
      var out = j && j.ok ? j : { ok: false, items: [], total: 0, error: (j && j.error) || 'could not reach the hub' };
      INV.cache[q] = out; INV.at[q] = now; return out;
    } catch (e) { return { ok: false, items: [], total: 0, error: String(e.message || e) }; }
  }
  function kindFor(item) {
    var s = ((item.category || '') + ' ' + (item.subcategory || '') + ' ' + (item.name || '')).toLowerCase();
    if (item.kind === 'chemical') return 'chemical';
    if (/antibod/.test(s)) return 'antibody';
    if (/cell line|cells\b|cell-line/.test(s)) return 'cell line';
    if (/plasmid|vector/.test(s)) return 'plasmid';
    if (/medium|media\b|dmem|serum|fbs/.test(s)) return 'medium';
    if (/instrument|equipment|microscope|pump|incubator/.test(s)) return 'instrument';
    if (/gel|hydrogel|matrigel|collagen|alginate/.test(s)) return 'gel batch';
    if (/reagent|enzyme|buffer|kit|dye|stain/.test(s)) return 'reagent';
    return 'other';
  }
  function resourceFor(item) {
    return DB.where('documents', function (x) { return x.type === 'resource' && x.inventoryId === item.id && !x.archived; })[0] || null;
  }
  function invLine(item) {
    var bits = [];
    if (item.vendor) bits.push(item.vendor);
    if (item.catalogue_number) bits.push('cat. ' + item.catalogue_number);
    if (item.quantity || item.quantity === 0) bits.push(item.quantity + (item.stock_status ? ' · ' + item.stock_status : ''));
    if (item.locations && item.locations.length) bits.push(item.locations.join(', '));
    return bits.join(' · ');
  }
  /** Find or make the resource note for an inventory item; link it on the note when one is given. */
  function useInventory(item, d) {
    var r = resourceFor(item);
    if (!r) {
      r = M.createDoc({ type: 'resource', projectId: d ? d.projectId : undefined, title: item.name,
        templateId: (M.enabledTemplates && (M.enabledTemplates('resource')[0] || {}).id) || undefined,
        header: { kind: kindFor(item), supplier: item.vendor || '', catalog: item.catalogue_number || '', location: (item.locations || [])[0] || '' } });
      r.inventoryId = item.id; r.rm = true; r.inventoryKind = item.kind; DB.put('documents', r);
    }
    if (d) { d.materials = Array.from(new Set((d.materials || []).concat([r.id]))); M.touchDoc(d); }
    changed();
    return r;
  }
  function invRow(item, onUse, useLabel) {
    var r = resourceFor(item);
    return h('div.opt.lab-inv', { 'data-inv': item.id },
      h('div', h('b', item.name), r ? h('span.pill', 'in your materials') : null, h('div.tiny.muted', invLine(item))),
      h('div.row', { style: { marginTop: '4px', gap: '6px' } },
        btn('xs pri', useLabel || 'Use in this note', function () { onUse(item); }),
        btn('xs', 'Open in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(item.id)); }, 'The item’s page on the lab site: stock, locations, log a use')));
  }
  /** The inventory search block: a search box and the rows it finds (used by the picker and the Materials page). */
  function invSearch(onUse, useLabel, opts) {
    opts = opts || {};
    var q = h('input.inp', { type: 'search', placeholder: 'Search the lab inventory — name, vendor, catalogue number…', style: { width: '100%' } });
    var list = h('div.opts.lab-inv-list'), note = h('div.tiny.muted.lab-inv-note', { style: { margin: '4px 0' } }, opts.hint || '');
    var run = debounce(async function () {
      var text = q.value.trim();
      if (!text && !opts.showEmpty) { list.replaceChildren(); note.textContent = opts.hint || ''; return; }
      note.textContent = 'Searching the lab inventory…';
      var res = await inventory(text);
      if (q.value.trim() !== text) return;
      note.textContent = res.ok ? (res.total ? plural(res.total, 'item') + (res.total > res.items.length ? ', first ' + res.items.length : '') : 'Nothing in the inventory matches') : res.error;
      list.replaceChildren.apply(list, res.items.map(function (it) { return invRow(it, onUse, useLabel); }));
    }, 160);
    q.addEventListener('input', run);
    var el = h('div.lab-inv-search', q, note, list);
    el._run = run; el._q = q;
    return el;
  }
  try {
    var origPick = MATS.pick;
    MATS.pick = function (d, cb) {
      var m = modal({ title: 'Materials used in this note', wide: true, actions: [
        { label: 'Done' },
        { label: '+ New material (note)', run: function () { App.newDoc({ type: 'resource', projectId: d.projectId }); } },
        { label: '+ Add to the lab inventory', run: function () { openRM(RM.inventory); return false; } }],
        body: h('div',
          h('h3.lab', { style: { marginTop: 0 } }, 'From the lab inventory'),
          invSearch(function (item) { useInventory(item, d); m.close(); toast('Linked · ' + item.name); cb && cb(); }, 'Use in this note', { hint: 'Type to search RM’s inventory — picking an item makes (or reuses) its material note here.' }),
          h('h3.lab', 'Your materials'),
          (function () {
            var mine = MATS.all().filter(function (r) { return !(d.materials || []).includes(r.id); });
            return mine.length ? h('div.opts', mine.map(function (r) { return h('div.opt', { on: { mousedown: function (e) { e.preventDefault(); d.materials = Array.from(new Set((d.materials || []).concat([r.id]))); M.touchDoc(d); changed(); m.close(); cb && cb(); } } },
              h('div', h('b', MATS.label(r)), h('div.tiny.muted', MATS.sub(r)))); })) : h('div.empty', 'No material notes yet — pick one from the inventory above.');
          })()) });
      return m;
    };
    MATS.pick._orig = origPick;
  } catch (e) { warn('materials picker', e); }
  try {
    var OrigMat = VIEWS.materials;
    VIEWS.materials = Object.assign({}, OrigMat, {
      render: function () {
        var page = OrigMat.render.apply(this, arguments);
        var card = h('div.card.flat.lab-inv-card', { style: { marginBottom: '12px' } },
          h('div.row', h('h3.lab', { style: { margin: 0 } }, 'The lab inventory'), h('span.tiny.muted', 'RM’s inventory: stock, locations, lots. A material note here is the lab-notebook side of an item there.')),
          invSearch(function (item) { var had = resourceFor(item), r = useInventory(item, null); toast((had ? 'Opened' : 'Made') + ' · ' + r.title); App.go('#/mat/' + r.id); }, 'Make a material note', { hint: 'Search, then make (or open) the material note for an item.' }),
          h('div.row', { style: { marginTop: '8px' } }, btn('', 'Open RM’s inventory', function () { openRM(RM.inventory); })));
        var stand = page.querySelector && page.querySelector('p.stand');
        if (stand && stand.parentNode === page) page.insertBefore(card, stand.nextSibling); else page.appendChild(card);
        return page;
      }
    });
  } catch (e) { warn('materials page', e); }
  try {
    var OrigMatSheet = VIEWS.mat;
    if (OrigMatSheet) VIEWS.mat = Object.assign({}, OrigMatSheet, {
      render: function (id) {
        var out = OrigMatSheet.render.apply(this, arguments), d = M.doc(id);
        if (out && d && d.inventoryId && out.appendChild) {
          var line = h('div.card.flat.lab-inv-link', h('div.row', h('span', h('b', 'In the lab inventory'), h('span.tiny.muted', ' · stock, locations and the use log live in RM')),
            btn('xs pri', 'Open in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(d.inventoryId)); }),
            btn('xs', 'Log a use in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(d.inventoryId)); })));
          var pw = out.querySelector && out.querySelector('.pagewrap, .page'); (pw || out).insertBefore(line, (pw || out).firstChild);
        }
        return out;
      }
    });
  } catch (e) { warn('material sheet', e); }
  /* ---- 6. A task component is an RM task (V3.872) ----
     Gabe's task block (kind 'task': body.text, task {due, allDay, prio, repeat, subs, done, log}) stays the unit in
     the note; on the web it is paired with a task in your RM list (userData/{uid}/tasks, bucket 'assigned', so My
     Week offers it). The hub reconciles DONE both ways on every hello (later change wins); text, due and priority go
     to RM from here as they change. */
  var TK = { shadow: {}, pending: {}, sent: [] };
  LAB.tasks = { send: sendTask, update: updateTask, state: TK, isPaired: isPaired };
  function isPaired(b) { return !!(b && b.rmTaskId); }
  function taskFields(b) {
    var t = TASK.t(b), d = M.doc(b.docId), p = d && d.projectId ? M.project(d.projectId) : null;
    return { text: TASK.text(b), due: t.due || null, allDay: !!t.allDay, prio: t.prio || 'normal', docTitle: (d && d.title) || '', projectName: (p && p.name) || '' };
  }
  function sig(f) { return [f.text, f.due || '', f.allDay ? 1 : 0, f.prio].join('|'); }
  async function sendTask(b) {
    b = M.block(b.id || b); if (!b || b.kind !== 'task' || b.status !== 'live') return null;
    if (b.rmTaskId) return b.rmTaskId;
    if (TK.pending[b.id]) return TK.pending[b.id];
    var f = taskFields(b);
    TK.pending[b.id] = (async function () {
      try {
        var r = await fetch('api/rm/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ blockId: b.id, docId: b.docId }, f)) });
        var j = r.ok ? await r.json() : null;
        if (!j || !j.ok || !j.id) { warn('send task', j && j.error); return null; }
        var cur = M.block(b.id); if (!cur) return j.id;
        cur.rmTaskId = j.id; cur.modified = isoLocal(new Date()); DB.put('blocks', cur); TK.shadow[cur.id] = sig(f); TK.sent.push(j.id); changed();
        try { TASK.repaint(cur); } catch (e) {}
        return j.id;
      } catch (e) { warn('send task', e); return null; }
      finally { delete TK.pending[b.id]; }
    })();
    return TK.pending[b.id];
  }
  var updateTimers = {};
  function updateTask(b, extra) {
    b = M.block(b.id || b); if (!b || !b.rmTaskId) return;
    var f = taskFields(b), s = sig(f), body = Object.assign({ id: b.rmTaskId }, extra || {});
    if (TK.shadow[b.id] !== s) { Object.assign(body, f); TK.shadow[b.id] = s; }
    if (Object.keys(body).length === 1) return;  // nothing changed
    clearTimeout(updateTimers[b.id]);
    updateTimers[b.id] = setTimeout(async function () {
      try { var r = await fetch('api/rm/tasks/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) warn('update task', r.status); TK.sent.push('update:' + b.rmTaskId); }
      catch (e) { warn('update task', e); }
    }, extra && extra.done !== undefined ? 0 : 800);
  }
  try {
    var oCreate = TASK.create, oSave = TASK.save, oDone = TASK.done, oUndo = TASK.undo, oBody = TASK.body;
    TASK.create = function () { var b = oCreate.apply(TASK, arguments); if (b) sendTask(b); return b; };
    TASK.save = function (b) { var r = oSave.apply(TASK, arguments); try { if (b && b.rmTaskId) updateTask(b); } catch (e) { warn('task save', e); } return r; };
    TASK.done = function (b) { var r = oDone.apply(TASK, arguments); try { var cur = M.block(b.id || b); if (cur && cur.rmTaskId) updateTask(cur, { done: true, doneAt: TASK.t(cur).done || isoLocal(new Date()) }); } catch (e) { warn('task done', e); } return r; };
    TASK.undo = function (b) { var r = oUndo.apply(TASK, arguments); try { var cur = M.block(b.id || b); if (cur && cur.rmTaskId) updateTask(cur, { done: false }); } catch (e) { warn('task undo', e); } return r; };
    TASK.body = function (b, d, pane, ro) {
      var el = oBody.apply(TASK, arguments);
      try {
        var meta = el && el.querySelector ? el.querySelector('.tk-meta') : null;
        if (meta) {
          var cur = M.block(b.id) || b;
          meta.appendChild(cur.rmTaskId
            ? h('button.tk-chip.lab-rm', { title: 'This task is in your RM list (My Week, the phone)', on: { click: function (e) { e.stopPropagation(); openRM(RM.tasks); } } }, '↗ RM')
            : h('button.tk-chip.lab-rm.none', { title: 'Put this task in your RM list', disabled: !!ro, on: { click: function (e) { e.stopPropagation(); sendTask(cur).then(function () { try { TASK.repaint(M.block(cur.id)); } catch (x) {} }); } } }, '+ RM'));
        }
      } catch (e) { warn('task body', e); }
      return el;
    };
    TASK.create._orig = oCreate;
    // the doc view renders task blocks through WIDGETS.task.body, a reference captured at load — point it at the wrapper
    try { if (typeof WIDGETS !== 'undefined' && WIDGETS.task && WIDGETS.task.body === oBody) WIDGETS.task.body = TASK.body; } catch (e) { warn('widgets.task', e); }
  } catch (e) { warn('tasks', e); }
  /* the #/tasks page: RM's Tasks, plus this notebook's task components and their RM state */
  try {
    var oTasksView = VIEWS.tasks;
    VIEWS.tasks = {
      title: true,
      render: function () {
        var list = TASK.all().slice().sort(function (a, b) { return (TASK.isOpen(a) ? 0 : 1) - (TASK.isOpen(b) ? 0 : 1) || (b.modified || '').localeCompare(a.modified || ''); });
        var open = list.filter(TASK.isOpen).length, unpaired = list.filter(function (b) { return !b.rmTaskId && TASK.isOpen(b); });
        App.setTitle('Tasks', [h('span', plural(open, 'open task') + ' in your notes · all in RM')]);
        return h('div.page.lab-tasks', h('div.eyebrow', 'The lab site'), h('h1.title', 'Tasks'),
          h('p.stand', 'Tasks are RM’s: a task component you write in a note goes to your RM list, shows in My Week and on your phone, and comes back done. Open the list in RM to plan, assign and finish.'),
          h('div.card.flat', h('div.row', btn('pri', 'Open Tasks in RM', function () { openRM(RM.tasks); }), btn('', 'Open My Week', function () { openRM('/rm/pages/my-week.html'); }),
            unpaired.length ? btn('', 'Send ' + plural(unpaired.length, 'open task') + ' to RM', function () { unpaired.forEach(function (b) { sendTask(b); }); setTimeout(function () { App._mounted = false; App.refresh(); }, 1500); }) : null)),
          h('div.sec'), h('div.sec-h', h('h2', 'Task components in your notes'), h('span.k', list.length)),
          list.length ? h('div.list', list.map(function (b) {
            var t = TASK.t(b), d = M.doc(b.docId);
            return h('div.card.flat.lab-task', { 'data-block': b.id, 'data-rm': b.rmTaskId || '' },
              h('div.row', h('b', { style: { textDecoration: t.done ? 'line-through' : 'none' } }, TASK.text(b)), h('span.pill', b.rmTaskId ? 'in RM' : 'not in RM'), t.done ? h('span.pill', 'done') : null),
              h('div.tiny.muted', [d ? d.title : '', t.due ? 'due ' + TASK.fmtDue(t) : '', t.prio !== 'normal' ? t.prio : ''].filter(Boolean).join(' · ')),
              h('div.row', { style: { marginTop: '4px', gap: '6px' } }, btn('xs', 'Open the note', function () { App.openBlock(b.id); }),
                b.rmTaskId ? btn('xs', 'Open in RM', function () { openRM(RM.tasks); }) : btn('xs pri', 'Send to RM', function () { sendTask(b).then(function () { App._mounted = false; App.refresh(); }); })));
          })) : h('div.empty', 'No task components yet — add one in a note with + Insert → Task.'));
      }
    };
    VIEWS.tasks._pointer = oTasksView;
  } catch (e) { warn('tasks page', e); }
  /* ---- 7. Reminders, chores and the timer reach RM (V3.874) ----
     The hub turns each chore / reminder occurrence into a dated item in My Week (and brings My Week's ticks back),
     and turns timer sessions and note edits into RM activity events — on every pull, at most every two minutes.
     After a change here, ask for those two at once, as soon as this device's change has reached the hub. */
  var KICK = { t: null, runs: 0, last: null, stores: { chores: 1, reminders: 1 }, kinds: {}, onlys: [] };
  LAB.kickRm = kickRm; LAB.kick = KICK;
  /* kinds: which hub syncs to ask for (default when + activity; V3.880 adds 'notes' — RM's list of filed notes) */
  function kickRm(kinds) {
    (kinds || ['when', 'activity']).forEach(function (k) { KICK.kinds[k] = 1; });
    clearTimeout(KICK.t);
    KICK.t = setTimeout(async function () {
      var t0 = Date.now();
      while (typeof SYNC !== 'undefined' && SYNC.outbox && SYNC.outbox.size && Date.now() - t0 < 15000) await new Promise(function (r) { setTimeout(r, 250); });
      var only = Object.keys(KICK.kinds).join(','); KICK.kinds = {}; KICK.onlys.push(only);
      try { var r = await fetch('api/rm/sync?only=' + only, { method: 'POST' }); KICK.last = r.ok ? await r.json() : { ok: false, status: r.status }; }
      catch (e) { KICK.last = { ok: false, error: String(e.message || e) }; }
      KICK.runs++;
    }, 1200);
  }
  try {
    var oPut = DB.put;
    DB.put = function (store) { var r = oPut.apply(this, arguments); try { if (KICK.stores[store] && !(typeof SYNC !== 'undefined' && (SYNC.applying || SYNC.loading))) kickRm(); } catch (e) {} return r; };
    var oStop = TIMER.stop; TIMER.stop = function () { var r = oStop.apply(TIMER, arguments); kickRm(); return r; };
    var oPause = TIMER.pause; TIMER.pause = function () { var r = oPause.apply(TIMER, arguments); kickRm(); return r; };
  } catch (e) { warn('kick', e); }
  /* ---- 8. RM cards inside notes (V3.876, Phase 2) ----
     Inside the Lab Notebook the app asks its host to run RM's own UI — the paper reader over the notebook, the My
     Week report picker (MYWEEK_REPORT → saveOutcome) — through the same postMessage bridge as V3.864. Each request
     carries a reqId and the host answers rm-ack; no answer within a moment means "not inside the notebook" and the
     app falls back (a new tab for reading; a hint for reporting). The cards' own data lives in Scientia's blocks, so
     it syncs; a block kind the desktop does not know shows there as its text. */
  var ORIGIN = (location.origin && location.origin !== 'null') ? location.origin : (window.origin || location.origin);
  var HOST = { n: 0, waits: {}, onReported: {}, sent: [] };
  LAB.host = HOST; LAB.readPaper = readPaper; LAB.reportBlock = reportBlock;
  function inHost() { try { return !!(window.parent && window.parent !== window); } catch (e) { return false; } }
  function hostRequest(type, payload, ms) {
    var id = 'q' + (++HOST.n) + '-' + Date.now().toString(36);
    var ack = new Promise(function (res) {
      if (!inHost()) return res(null);
      var t = setTimeout(function () { delete HOST.waits[id]; res(null); }, ms || 900);
      HOST.waits[id] = function (a) { clearTimeout(t); res(a); };
      try { window.parent.postMessage(Object.assign({ sis: true, type: type, reqId: id }, payload), ORIGIN); }
      catch (e) { clearTimeout(t); delete HOST.waits[id]; res(null); }
    });
    HOST.sent = HOST.sent.concat([{ id: id, type: type }]).slice(-30);
    return { id: id, ack: ack };
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || e.source !== window.parent || !e.data || !e.data.sisCmd) return;
    var m = e.data;
    if (m.sisCmd === 'rm-ack' && HOST.waits[m.reqId]) { var w = HOST.waits[m.reqId]; delete HOST.waits[m.reqId]; w(m); }
    else if (m.sisCmd === 'rm-reported' && HOST.onReported[m.reqId]) { var f = HOST.onReported[m.reqId]; delete HOST.onReported[m.reqId]; try { f(m); } catch (x) { warn('reported', x); } }
    else if (m.sisCmd === 'rm-reader-closed') refreshPaperCards(m.paperId);
  });

  /* reading: RM's reader over the notebook, else the paper's page in a new tab */
  async function readPaper(r, focus) {
    if (!r) return;
    var paper = { paperId: String(r.rmId || r.id), title: r.title || '', cite: LIB.shortRef ? LIB.shortRef(r) : '', journal: r.container || '', pdf: !!(r.rmPdf || r.pdf) };
    var q = hostRequest('rm-read', { paper: paper, focus: focus || null }), ack = await q.ack;
    if (!ack || !ack.ok) openRM(RM.paper(paper.paperId));
  }

  /* the paper card: a library paper (the lab's, from RM, or one only in this notebook) with your RM highlights */
  var HL = { yellow: '#facc15', green: '#4ade80', red: '#f87171', blue: '#60a5fa', purple: '#a78bfa', orange: '#fb923c', pink: '#f472b6' };
  var ANN = { cache: {}, at: {}, ttl: 60 * 1000 };
  async function highlights(paperId, force) {
    var now = Date.now();
    if (!force && ANN.cache[paperId] && now - ANN.at[paperId] < ANN.ttl) return ANN.cache[paperId];
    try {
      var r = await fetch('api/rm/annotations?paperId=' + encodeURIComponent(paperId)), j = r.ok ? await r.json() : null;
      var out = j && j.ok ? j : { ok: false, items: [], error: (j && j.error) || 'Could not load the highlights' };
      ANN.cache[paperId] = out; ANN.at[paperId] = now; return out;
    } catch (e) { return { ok: false, items: [], error: String(e.message || e) }; }
  }
  async function fillHl(list, r, force) {
    if (!r.rm) { list.replaceChildren(h('div.tiny.muted', 'Only in this notebook \u2014 highlights live in RM for the lab\u2019s papers.')); return; }
    var res = await highlights(String(r.rmId || r.id), force);
    if (!res.ok) { list.replaceChildren(h('div.tiny.muted', res.error)); return; }
    var items = res.items || [], mine = items.filter(function (x) { return x.mine; }).length, others = items.length - mine;
    var head = h('div.tiny.muted', items.length ? (plural(mine, 'highlight') + ' of yours' + (others ? ' \u00b7 ' + others + ' from the lab' : '')) : 'No highlights yet \u2014 Read it to highlight in RM\u2019s reader.');
    list.replaceChildren.apply(list, [head].concat(items.slice(0, 8).map(function (x) {
      return h('div.rmp-row', { 'data-ann': x.id, title: (x.by ? x.by + ' \u00b7 ' : '') + (x.page != null ? 'p. ' + x.page : '') + ' \u2014 open it in the reader',
        on: { click: function (e) { e.stopPropagation(); readPaper(r, x.id); } } },
        h('i', { style: { background: HL[x.color] || '#d4d4d8' } }), h('span', snippet(x.exact || x.comment || '(a figure or region)', 140)), x.page != null ? h('span.tiny.muted', 'p. ' + x.page) : null);
    }), items.length > 8 ? [h('div.tiny.muted', (items.length - 8) + ' more in the reader')] : []));
  }
  function refreshPaperCards(paperId) {
    delete ANN.cache[paperId];
    Array.prototype.forEach.call(document.querySelectorAll('.rmp[data-paper]'), function (el) {
      var r = M.lib(el.getAttribute('data-paper')); if (!r || String(r.rmId || r.id) !== String(paperId)) return;
      var list = el.querySelector('.rmp-hl'); if (list) fillHl(list, r, true);
    });
  }
  function paperBody(b, d, pane, ro) {
    var r = M.lib(b.paperId);
    if (!r) return h('div.rmp.gone', h('div.tiny.muted', 'This paper is no longer in the library.'));
    var list = h('div.rmp-hl', h('div.tiny.muted', 'Loading the highlights\u2026'));
    var el = h('div.rmp', { 'data-paper': r.id },
      h('div.rmp-h', LIB.sigil ? LIB.sigil(r, 30) : null, h('div.rmp-t', h('b', r.title || r.url || 'Untitled'), h('div.tiny.muted', LIB.apa(r)))),
      h('div.row.rmp-act', h('span.pill', r.rmPdf ? 'pdf in RM' : r.pdf ? 'pdf here' : 'no pdf'),
        r.rm ? btn('xs pri', 'Read', function () { readPaper(r); }, 'Read and highlight it in RM\u2019s reader') : null,
        r.rm ? btn('xs', 'Open in RM', function () { openRM(RM.paper(r.rmId)); }) : null,
        r.rm ? btn('xs', 'Refresh', function () { fillHl(list, r, true); }, 'Fetch the highlights again') : null),
      list);
    fillHl(list, r, false);
    return el;
  }
  function placePaper(d, p, r) {
    var b = M.addBlock(d.id, null, { kind: 'rmpaper', paperId: r.id, label: r.title || 'Paper', x: Math.round(p.x / 14) * 14, y: Math.round(p.y / 14) * 14, w: 420 });
    b.body = { text: 'Paper: ' + (r.title || r.url || 'Untitled') + '\n' + LIB.apa(r), marks: [] }; DB.put('blocks', b); changed();
    return b;
  }
  function pickPaper(d, p, onPick) {
    var rows = DB.all('library').map(function (r) { return { r: r, label: r.title || r.url || 'Untitled', sub: LIB.shortRef ? LIB.shortRef(r) : '', t: r.added || '' }; });
    var m = modal({ title: 'Place a paper in this note', wide: true, actions: [{ label: 'Cancel' }, { label: 'Add a paper in RM', run: function () { openRM(RM.library); return false; } }],
      body: optionPicker({ placeholder: 'Search the library \u2014 author, year, title, journal\u2026', sort: 'rm-paper', items: function (q) {
          q = String(q || '').toLowerCase();
          return rows.filter(function (x) { return !q || (x.label + ' ' + x.sub + ' ' + (x.r.container || '') + ' ' + (x.r.year || '')).toLowerCase().indexOf(q) >= 0; });
        }, section: function (x) { return x.r.rm ? 'The lab\u2019s library' : 'Only in this notebook'; },
        render: function (x) { return h('div', h('b', x.label), h('span.s', ' ' + x.sub + (x.r.container ? ' \u00b7 ' + x.r.container : ''))); },
        emptyText: 'No papers yet \u2014 add them in RM\u2019s Library',
        onPick: function (x) { m.close(); (onPick || function (r) { placePaper(d, p, r); })(x.r); } }) });
    return m;
  }
  LAB.placePaper = placePaper; LAB.pickPaper = pickPaper;
  try {
    WIDGETS.rmpaper = { label: 'paper', w: 420, icon: '\u25a4', body: paperBody, menu: function (b) {
      var r = M.lib(b.paperId);
      return [r && r.rm ? { label: 'Read', sub: 'RM\u2019s reader, with your highlights', run: function () { readPaper(r); } } : null,
        r && r.rm ? { label: 'Open in RM', run: function () { openRM(RM.paper(r.rmId)); } } : null,
        { label: 'Change the paper\u2026', run: function () { var d = M.doc(b.docId); pickPaper(d, { x: b.x || 0, y: b.y || 0 }, function (nr) { var cur = M.block(b.id); cur.paperId = nr.id; cur.label = nr.title || 'Paper'; cur.body = { text: 'Paper: ' + (nr.title || '') + '\n' + LIB.apa(nr), marks: [] }; cur.modified = isoLocal(new Date()); DB.put('blocks', cur); changed(); }); } }].filter(Boolean);
    } };
    INSERTS.push({ id: 'rmpaper', group: 'Reading', icon: '\u25a4', label: 'Paper from the library\u2026', sub: 'A paper with your highlights from RM \u2014 read it in RM\u2019s reader', run: function (d, p) { pickPaper(d, p); } });
  } catch (e) { warn('paper card', e); }

  /* ✓ Report to My Week on every component: RM's picker and writer run in the notebook; the step comes back */
  async function reportBlock(b, e) {
    b = M.block(b.id || b) || b; if (!b) return;
    var title = (M.blockName ? M.blockName(b) : '') || b.label || String((b.body && b.body.text) || '').split('\n')[0] || 'a component';
    var card = { kind: 'scientia_block', itemId: b.id, boardId: '', entryId: b.docId, paperId: b.kind === 'rmpaper' ? String(b.paperId || '') : '', item_kind: 'scientia-' + b.kind,
      title: String(title).slice(0, 140), url: '/rm/pages/notebook.html?notebook=scientia&note=' + encodeURIComponent(b.docId), thumb: '' };
    var q = hostRequest('rm-report', { card: card, point: e ? { x: e.clientX, y: e.clientY } : null });
    HOST.onReported[q.id] = function (msg) {
      var cur = M.block(b.id); if (!cur || !msg.step || !msg.step.id) return;
      var list = (cur.myweek || []).filter(function (x) { return x.stepId !== msg.step.id; });
      list.push({ stepId: msg.step.id, title: msg.step.title || '', date: msg.step.date || '', at: isoLocal(new Date()) });
      cur.myweek = list.slice(-20); cur.modified = isoLocal(new Date()); DB.put('blocks', cur); changed();
    };
    var ack = await q.ack;
    if (!ack || !ack.ok) { delete HOST.onReported[q.id]; toast('Open Scientia inside the Lab Notebook to report to My Week'); }
  }
  try {
    var oBox = DocView.box;
    DocView.box = function (b) {
      var el = oBox.apply(this, arguments);
      try {
        if (!this.travel && b && b.status === 'live' && b.kind !== 'ref') {
          var bh = el.querySelector(':scope > .bh'), more = bh && bh.querySelector(':scope > .bmore'), n = (b.myweek || []).length;
          if (bh) bh.insertBefore(h('button.ib.lab-mw' + (n ? '.on' : ''), { title: n ? 'Reported to My Week: ' + b.myweek.map(function (x) { return x.title; }).join(', ') + ' \u2014 report it again' : 'Report this as the result of a My Week step',
            on: { click: function (ev) { ev.stopPropagation(); reportBlock(b, ev); } } }, '\u2713'), more || null);
        }
      } catch (x) { warn('report button', x); }
      return el;
    };
  } catch (e) { warn('box', e); }

  /* the material card for an inventory item: Insert → Material… searches RM's inventory first */
  function materialFromInventory(d, p, mine) {
    var m = modal({ title: 'Insert a material', wide: true, actions: [{ label: 'Cancel' }, { label: 'Pick one of your materials\u2026', run: function () { setTimeout(mine, 30); } }],
      body: h('div', h('h3.lab', { style: { marginTop: 0 } }, 'From the lab inventory'),
        invSearch(function (item) { var r = useInventory(item, d); m.close(); MATS2.place(d, p, r); toast('Placed \u00b7 ' + item.name); }, 'Place its card here',
          { hint: 'Type to search RM\u2019s inventory \u2014 its material note is made (or reused) and its card placed here.' })) });
    return m;
  }
  LAB.materialFromInventory = materialFromInventory;
  try {
    var oCard = MATS2.cardBody;
    MATS2.cardBody = function (b) {
      var el = oCard.apply(this, arguments);
      try {
        var r = M.doc(b.matId);
        if (r && r.inventoryId && el && el.appendChild) el.appendChild(h('div.row.lab-inv-line', h('span.tiny.muted', 'In the lab inventory'),
          btn('xs', 'Open in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(r.inventoryId)); }),
          btn('xs', 'Log a use in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(r.inventoryId)); })));
      } catch (x) { warn('material card', x); }
      return el;
    };
    if (WIDGETS.matcard && WIDGETS.matcard.body === oCard) WIDGETS.matcard.body = MATS2.cardBody;   // a captured reference (the V3.872 lesson)
    var insMat = INSERTS.filter(function (x) { return x.id === 'material'; })[0];
    if (insMat) { var oMatRun = insMat.run; insMat.run = function (d, p) { materialFromInventory(d, p, function () { oMatRun(d, p); }); }; }
  } catch (e) { warn('material insert', e); }

  /* the few styles the lab cards need (Gabe's tokens where they exist) */
  try {
    var css = '.rmp-h{display:flex;gap:8px;align-items:flex-start}.rmp-t{min-width:0}.rmp-act{gap:6px;margin-top:6px;flex-wrap:wrap}' +
      '.rmp-hl{margin-top:6px;display:flex;flex-direction:column;gap:3px}.rmp-row{display:flex;gap:6px;align-items:baseline;cursor:pointer;font-size:12px;line-height:1.35}' +
      '.rmp-row i{flex:none;width:8px;height:12px;border-radius:2px;display:inline-block;transform:translateY(2px)}.rmp-row:hover>span:first-of-type{text-decoration:underline}' +
      '.ib.lab-mw{font-size:12px;opacity:.5}.ib.lab-mw:hover{opacity:.9}.ib.lab-mw.on{opacity:1;color:var(--ok,#1b7a43);font-weight:700}' +
      '.lab-inv-line{gap:6px;margin-top:6px;flex-wrap:wrap;align-items:center}' +
      /* V4.143: highlights on a paper's pages are pastel and the text stays black under them (Alex: "they need to be
         very pastel and light. I need to be able to read the text through the highlight"). Each highlight multiplies,
         but its layer (z-index) is a group of its own, so it blended with nothing and lay over the words as a 45-50%
         wash; the layer itself now multiplies with the page. Your highlights in a PDF (.q-hl), the older reader's
         (.rd-hl), and a lab paper's highlights from RM (.rm-hl, in .q-marks). */
      '.q-marks,.rd-marks{mix-blend-mode:multiply}' +
      '.q-hl{background:color-mix(in srgb,var(--hc,#F6D55C) 24%,transparent)}' +
      '.rd-hl{background:color-mix(in srgb,var(--hc) 24%,transparent)}.rd-hl:hover{background:color-mix(in srgb,var(--hc) 38%,transparent)}' +
      '.rm-hl{background:color-mix(in srgb,var(--hc,#facc15) 22%,transparent)}';
    document.head.appendChild(h('style', { id: 'lab-mode-css' }, css));
  } catch (e) { warn('css', e); }
  /* ---- 9. Protocols, Something I did, collections (V3.878, Phase 2 part 2) ----
     PROTOCOLS: the lab's protocol (RM) becomes Gabe's own protocol — its steps — so a run here is his run (check,
     time, observe). The def carries `rm {protocolId, updated_at, url, skipped}`; the same RM version is imported once
     and run again; a changed one is imported beside the old (past runs keep theirs). Calculators, tables and figures
     stay in RM (the def says so and links there). SOMETHING I DID: your recorded actions, listed and marked noted by
     RM's own code in the notebook (rm-actions / rm-action-noted). COLLECTIONS: a Lab Notebook collection, read-only. */
  var LISTS = { actions: {} };
  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || e.source !== window.parent || !e.data || e.data.sisCmd !== 'rm-actions-list') return;
    var f = LISTS.actions[e.data.reqId]; if (f) { delete LISTS.actions[e.data.reqId]; f(e.data); }
  });
  async function hubJson(path) {
    try { var r = await fetch(path), j = r.ok ? await r.json() : null; return j || { ok: false, error: 'HTTP ' + r.status }; }
    catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  function pickerModal(title, rows, opts) {
    var m = modal({ title: title, wide: true, actions: [{ label: 'Cancel' }].concat(opts.actions || []),
      body: optionPicker({ placeholder: opts.placeholder, sort: opts.sort, emptyText: opts.empty,
        items: function (q) { q = String(q || '').toLowerCase(); return rows.filter(function (x) { return !q || (x.label + ' ' + x.sub).toLowerCase().indexOf(q) >= 0; }); },
        section: opts.section, render: function (x) { return h('div', h('b', x.label), x.sub ? h('span.s', ' ' + x.sub) : null); },
        onPick: function (x) { m.close(); opts.onPick(x); } }) });
    return m;
  }
  var day16 = function (s) { return String(s || '').slice(0, 16).replace('T', ' '); };

  /* protocols */
  function rmDefFor(pid, updatedAt) {
    return DB.where('blocks', function (b) { return b.kind === 'protocol' && b.status !== 'removed' && b.rm && b.rm.protocolId === pid && (!updatedAt || b.rm.updated_at === updatedAt); })[0] || null;
  }
  async function runRmProtocol(d, p, row) {
    var res = await hubJson('api/rm/protocols?id=' + encodeURIComponent(row.id));
    if (!res.ok || !res.protocol) { toast(res.error || 'Could not read the protocol from RM'); return null; }
    var P = res.protocol, same = rmDefFor(P.id, P.updated_at);
    if (same) { var run = PROTO.newRun(same, d.id, p.x, p.y); toast('A run of “' + same.label + '”'); return run; }
    var older = rmDefFor(P.id, null), now = isoLocal(new Date());
    var b = PROTO.create(d.id, p.x, p.y);
    b.label = P.title + (older ? ' (RM, ' + String(P.updated_at || '').slice(0, 10) + ')' : '');
    b.steps = (P.list.length ? P.list : [{ id: '', text: 'Open this protocol in RM — it has no steps to follow here' }]).map(function (s) {
      return { id: uid('st'), text: s.text, created: now, status: 'live', supersedes: [], supersededBy: [], rmStepId: s.id || '' }; });
    b.rm = { protocolId: P.id, title: P.title, version: P.version, updated_at: P.updated_at, url: P.url, skipped: P.skipped || {} };
    PROTO.syncBody(b); DB.put('blocks', b); changed();
    if (d.projectId) PROTO.register(b, { name: b.label, projectId: d.projectId, themeId: d.themeId || null });
    else { b.localOnly = true; DB.put('blocks', b); changed(); }
    toast((older ? 'RM changed it since the last import — ' : '') + plural(b.steps.length, 'step') + ' from “' + P.title + '”');
    return b;
  }
  async function pickRmProtocol(d, p) {
    var res = await hubJson('api/rm/protocols');
    if (!res.ok) { toast(res.error || 'Could not reach RM’s protocols'); return null; }
    var rows = (res.items || []).map(function (r) { return { r: r, label: r.title, sub: [r.category, r.status, r.updated_at ? 'changed ' + r.updated_at.slice(0, 10) : ''].filter(Boolean).join(' · '), t: r.updated_at }; });
    return pickerModal('Run a lab protocol from RM', rows, { placeholder: 'Search the lab’s protocols…', sort: 'rm-protocol', empty: 'No protocols in RM yet',
      actions: [{ label: 'Open RM’s Protocols', run: function () { openRM('/rm/pages/protocols.html'); return false; } }],
      section: function (x) { return rmDefFor(x.r.id, null) ? 'Imported before' : 'The lab’s protocols'; },
      onPick: function (x) { runRmProtocol(d, p, x.r); } });
  }
  try {
    var oPBody = PROTO.body;
    PROTO.body = function (b) {
      var el = oPBody.apply(this, arguments);
      try {
        var def = PROTO.defOf(b);
        if (def && def.rm && el && el.insertBefore) {
          var sk = def.rm.skipped || {}, only = Object.keys(sk).map(function (k) { return sk[k] + ' ' + k; }).join(', ');
          el.insertBefore(h('div.row.lab-proto-line', h('span.tiny.muted', 'From RM · ' + def.rm.title + (only ? ' · in RM only: ' + only : '')),
            btn('xs', 'Open in RM', function () { openRM(def.rm.url); })), el.firstChild);
        }
      } catch (x) { warn('protocol line', x); }
      return el;
    };
    INSERTS.push({ id: 'rmprotocol', group: 'Protocols', icon: '▶', label: 'Run a lab protocol from RM…', sub: 'The lab’s protocol as steps to check, time and observe here', run: function (d, p) { pickRmProtocol(d, p); } });
  } catch (e) { warn('protocols', e); }

  /* something I did */
  function listActions() {
    return new Promise(function (res) {
      var q = hostRequest('rm-actions', {}), done = false, fin = function (v) { if (!done) { done = true; res(v); } };
      LISTS.actions[q.id] = fin;
      setTimeout(function () { delete LISTS.actions[q.id]; fin({ ok: false, error: 'Your actions did not arrive — try again' }); }, 8000);
      q.ack.then(function (a) { if (!a || !a.ok) { delete LISTS.actions[q.id]; fin(null); } });
    });
  }
  function actionRec(a) { return { id: a.id, kind: a.kind, text: a.text, at: a.at, note: a.note, itemId: a.itemId, equipmentId: a.equipmentId, labelCode: a.labelCode }; }
  function actionText(a) { return 'Did: ' + a.text + (a.at ? ' (' + day16(a.at) + ')' : '') + (a.note ? '\n' + a.note : ''); }
  function placeAction(d, p, a) {
    var b = M.addBlock(d.id, null, { kind: 'rmaction', action: actionRec(a), label: String(a.text || '').slice(0, 80), x: Math.round(p.x / 14) * 14, y: Math.round(p.y / 14) * 14, w: 392 });
    b.body = { text: actionText(a), marks: [] }; DB.put('blocks', b); changed();
    hostRequest('rm-action-noted', { actionId: a.id, entryId: d.id, cardId: b.id });
    return b;
  }
  async function pickAction(d, p, onPick) {
    var got = await listActions();
    if (!got) { toast('Open Scientia inside the Lab Notebook to add what you did'); return null; }
    if (!got.ok) { toast(got.error || 'Could not load your actions'); return null; }
    var rows = (got.rows || []).map(function (a) { return { a: a, label: a.text, sub: [day16(a.at), a.note].filter(Boolean).join(' · '), t: a.at }; });
    return pickerModal('Something I did', rows, { placeholder: 'Search what you did — items used, equipment booked…', sort: 'rm-action',
      empty: 'Nothing recorded yet — scan a label to use an item, or book equipment, and it appears here.',
      actions: [{ label: 'My actions in RM', run: function () { openRM('/rm/pages/actions.html'); return false; } }],
      section: function (x) { return x.a.kind === 'equipment_booking' ? 'Equipment' : 'Items used'; },
      onPick: function (x) { (onPick || function (a) { placeAction(d, p, a); })(x.a); } });
  }
  function actionBody(b) {
    var a = b.action || {};
    return h('div.rma', h('div', h('b', a.text || 'Something I did')),
      h('div.tiny.muted', [a.kind === 'equipment_booking' ? 'Equipment' : 'Item used', day16(a.at), a.note].filter(Boolean).join(' · ')),
      h('div.row.rmp-act', a.itemId ? btn('xs', 'The item in RM', function () { openRM(RM.inventory + '?item=' + encodeURIComponent(a.itemId)); }) : null,
        a.equipmentId ? btn('xs', 'Equipment in RM', function () { openRM('/rm/pages/equipment.html'); }) : null,
        btn('xs', 'My actions in RM', function () { openRM('/rm/pages/actions.html'); })));
  }
  try {
    WIDGETS.rmaction = { label: 'something I did', w: 392, icon: '•', body: actionBody, menu: function (b) {
      return [{ label: 'Pick a different action…', run: function () { pickAction(M.doc(b.docId), { x: b.x || 0, y: b.y || 0 }, function (a) {
        var cur = M.block(b.id); cur.action = actionRec(a); cur.label = String(a.text || '').slice(0, 80); cur.body = { text: actionText(a), marks: [] }; cur.modified = isoLocal(new Date());
        DB.put('blocks', cur); changed(); hostRequest('rm-action-noted', { actionId: a.id, entryId: cur.docId, cardId: cur.id }); }); } }];
    } };
    INSERTS.push({ id: 'rmaction', group: 'Lab', icon: '•', label: 'Something I did…', sub: 'An item you used or equipment you booked, recorded in RM — placed here', run: function (d, p) { pickAction(d, p); } });
  } catch (e) { warn('actions', e); }

  /* collections */
  var COL = { cache: {}, at: {}, ttl: 60 * 1000 };
  async function collectionFull(id, force) {
    var now = Date.now(); if (!force && COL.cache[id] && now - COL.at[id] < COL.ttl) return COL.cache[id];
    var res = await hubJson('api/rm/collections?id=' + encodeURIComponent(id)); COL.cache[id] = res; COL.at[id] = now; return res;
  }
  function placeCollection(d, p, r) {
    var b = M.addBlock(d.id, null, { kind: 'rmcollection', collectionId: r.id, entryId: r.entryId || '', label: r.title || 'Collection', x: Math.round(p.x / 14) * 14, y: Math.round(p.y / 14) * 14, w: 420 });
    b.body = { text: 'Collection: ' + (r.title || 'Collection'), marks: [] }; DB.put('blocks', b); changed();
    return b;
  }
  async function pickCollection(d, p, onPick) {
    var res = await hubJson('api/rm/collections');
    if (!res.ok) { toast(res.error || 'Could not reach RM'); return null; }
    var rows = (res.items || []).map(function (r) { return { r: r, label: r.title, sub: [plural(r.papers, 'paper'), r.entries ? plural(r.entries, 'entry', 'entries') : '', r.claim ? 'a claim' : '', r.updated_at ? 'changed ' + r.updated_at.slice(0, 10) : ''].filter(Boolean).join(' · '), t: r.updated_at }; });
    return pickerModal('Place a collection from the Lab Notebook', rows, { placeholder: 'Search your collections and claims…', sort: 'rm-collection',
      empty: 'No collections yet — make one on a canvas entry of the Lab Notebook.',
      section: function (x) { return x.r.claim ? 'Claims' : 'Collections'; },
      onPick: function (x) { (onPick || function (r) { placeCollection(d, p, r); })(x.r); } });
  }
  async function fillCollection(el, b, force) {
    var res = await collectionFull(b.collectionId, force);
    if (!res.ok || !res.collection) { el.replaceChildren(h('div.tiny.muted', res.error || 'Could not load the collection')); return; }
    var c = res.collection, rowFor = function (pid) { return M.lib(pid); };
    el.replaceChildren(
      h('div', h('b', c.title), c.claim ? h('span.pill', 'claim') : null, h('span.tiny.muted', ' ' + [plural(c.papers, 'paper'), c.entries ? plural(c.entries, 'entry', 'entries') : ''].filter(Boolean).join(' · '))),
      c.claimText ? h('div.rmc-claim', c.claimText) : null,
      c.keyPoints.length ? h('ul.rmc-kp', c.keyPoints.slice(0, 5).map(function (k) { return h('li', k); })) : null,
      h('div.rmp-hl', c.entryList.filter(function (e) { return e.quote; }).slice(0, 6).map(function (e) {
        return h('div.rmp-row', { title: (e.cite || '') + ' — open the paper', on: { click: function (ev) { ev.stopPropagation(); var r = rowFor(e.paperId); if (r) readPaper(r); else if (e.paperId) openRM(RM.paper(e.paperId)); } } },
          h('i', { style: { background: e.hex || '#d4d4d8' } }), h('span', snippet(e.quote, 140)), e.cite ? h('span.tiny.muted', e.cite) : null); }).concat(
        c.paperList.slice(0, 8).map(function (pp) {
          return h('div.rmp-row', { title: (pp.why || pp.cite || '') + ' — open the paper', on: { click: function (ev) { ev.stopPropagation(); var r = rowFor(pp.paperId); if (r) readPaper(r); else openRM(RM.paper(pp.paperId)); } } },
            h('i', { style: { background: 'transparent', border: '1px solid #a1a1aa' } }), h('span', pp.title || pp.cite || pp.paperId), pp.cite ? h('span.tiny.muted', pp.cite) : null); }))),
      h('div.row.rmp-act', c.entryId ? btn('xs', 'Open its entry', function () { openRM('/rm/pages/notebook.html?entry=' + encodeURIComponent(c.entryId)); }) : null,
        btn('xs', 'Refresh', function () { fillCollection(el, b, true); })));
  }
  function collectionBody(b) { var el = h('div.rmc', { 'data-col': b.collectionId }, h('div.tiny.muted', 'Loading the collection…')); fillCollection(el, b, false); return el; }
  try {
    WIDGETS.rmcollection = { label: 'collection', w: 420, icon: '≡', body: collectionBody, menu: function (b) {
      return [b.entryId ? { label: 'Open its entry in the Lab Notebook', run: function () { openRM('/rm/pages/notebook.html?entry=' + encodeURIComponent(b.entryId)); } } : null,
        { label: 'Change the collection…', run: function () { pickCollection(M.doc(b.docId), { x: b.x || 0, y: b.y || 0 }, function (r) {
          var cur = M.block(b.id); cur.collectionId = r.id; cur.entryId = r.entryId || ''; cur.label = r.title; cur.body = { text: 'Collection: ' + r.title, marks: [] }; cur.modified = isoLocal(new Date()); DB.put('blocks', cur); changed(); }); } }].filter(Boolean);
    } };
    INSERTS.push({ id: 'rmcollection', group: 'Reading', icon: '≡', label: 'Collection from the Lab Notebook…', sub: 'Quotes, key points and papers collected on a canvas entry — read-only here', run: function (d, p) { pickCollection(d, p); } });
  } catch (e) { warn('collections', e); }
  LAB.pickRmProtocol = pickRmProtocol; LAB.runRmProtocol = runRmProtocol; LAB.pickAction = pickAction; LAB.placeAction = placeAction; LAB.pickCollection = pickCollection; LAB.placeCollection = placeCollection;
  try { var st9 = document.getElementById('lab-mode-css'); if (st9) st9.textContent += '.rma{line-height:1.4}.rmc-kp{margin:4px 0 4px 18px;padding:0;font-size:12px}.rmc-claim{font-style:italic;margin:4px 0}.lab-proto-line{gap:6px;margin:0 0 6px;flex-wrap:wrap;align-items:center}'; } catch (e) {}

  /* ---- 10. The Portfolio: assigned work from RM, quick notes (V3.880; a list since V3.988) ----
     The hub mirrors what the PI assigned this person in RM (research-map cards and projects, `member_uids`) into
     Scientia projects (`rm: true`, `rmAssigned`); an aim under an assigned grant is one of its themes. V3.988 (Gabe
     chose design B, "If it is in the Lab Notebook, then give it the same change"): the app's Portfolio is two panes,
     the projects listed and the open one beside it (15-portfolio.js), and the lab gives it its groups — assigned to
     you in RM, Quick notes (Gabe's General notes, 15b), your own projects, those shared with you, earlier
     assignments — each row saying what it is in RM and your role; the open project's buttons (its notes' order,
     + Note, Open in RM, Share); and under the list + Project, + Quick note, Refresh from RM. The region canvas of
     V3.880 (dragged, folded, its own connections) is gone. A quick note is a General note that starts blank, with a
     bar offering the templates until something is written. */
  var PF = { status: null };
  LAB.portfolio = PF;
  var KIND = { grant: 'Grant', aim: 'Aim', output: 'Output', concept: 'Concept', specialty: 'Specialty', paper: 'Manuscript', course: 'Course', tool: 'Tool', infrastructure: 'Infrastructure' };
  var KIND_ORDER = ['grant', 'aim', 'output', 'concept', 'specialty', 'paper', 'course', 'tool', 'infrastructure'];
  var SHUT = { archived: 1, closed: 1, completed: 1 };
  function isAssigned(p) { return !!(p && p.rm && p.rmAssigned !== false); }
  function rank(p) { var i = KIND_ORDER.indexOf(p.rmKind); return i < 0 ? 99 : i; }
  function words(s) { return String(s || '').replace(/_/g, ' '); }
  function byModified(a, b) { return String(b.modified || '').localeCompare(String(a.modified || '')); }
  function generalDocs() {
    try { if (typeof GENERAL !== 'undefined' && GENERAL.docs) return GENERAL.docs(); } catch (e) {}
    return DB.where('documents', function (d) { return !d.projectId && !d.deleted && ['day', 'review'].indexOf(d.type) < 0 && !isReview(d); });
  }
  /** What a project is, above its name: shared by whom, or what it is in RM and your role. */
  function kickOf(p, group) {
    var from = sharedFrom(p);
    if (from) return 'Shared by ' + (from.name || 'a lab member') + (from.role === 'edit' ? ' · you work on it together' : ' · read only');
    if (!p.rm) return null;
    return [KIND[p.rmKind] || words(p.rmKind) || 'Project', p.rmStatus ? words(p.rmStatus) : null, group === 'earlier' ? 'no longer assigned' : 'assigned' + (p.rmRole && p.rmRole !== 'member' ? ' · ' + p.rmRole : '')].filter(Boolean).join(' · ');
  }
  /** Under an assigned project's title: its RM line and what it builds on. */
  function leadOf(p) {
    if (!p.rm || !(p.rmLine || (p.rmParents || []).length)) return null;
    return [p.rmLine ? h('span.serif', snippet(p.rmLine, 160)) : null, (p.rmParents || []).length ? h('span.tiny.muted', (p.rmLine ? ' · ' : '') + 'builds on ' + p.rmParents.join(', ')) : null];
  }
  function pfRow(p, group) { var from = sharedFrom(p); return { id: p.id, p: p, name: p.name, group: group, kick: kickOf(p, group), lead: leadOf(p), shut: group === 'earlier' || !!(p.rm && SHUT[p.rmStatus]), readOnly: !!from && from.role !== 'edit' }; }
  function listGroups() {
    var all = DB.all('projects'), ps = all.filter(function (p) { return !sharedFrom(p); });   /* V3.899 — a project someone shared with you has its own group */
    return [
      { key: 'assigned', head: 'Assigned to you in RM', sort: true, rows: ps.filter(isAssigned).sort(function (a, b) { return rank(a) - rank(b); }).map(function (p) { return pfRow(p, 'assigned'); }) },
      { key: 'quick', head: null, rows: [{ id: 'quick', general: true, name: 'Quick notes', kick: 'Outside projects' }] },
      { key: 'mine', head: 'Your projects', sort: true, rows: ps.filter(function (p) { return !p.rm; }).map(function (p) { return pfRow(p, 'mine'); }) },
      { key: 'shared', head: 'Shared with you', sort: true, rows: all.filter(function (p) { return !!sharedFrom(p); }).map(function (p) { return pfRow(p, 'shared'); }) },
      { key: 'earlier', head: 'Earlier assignments', sort: true, rows: ps.filter(function (p) { return p.rm && p.rmAssigned === false; }).map(function (p) { return pfRow(p, 'earlier'); }) }];
  }
  async function refreshAssigned() {
    if (PF.status) PF.status.textContent = 'Asking RM…';
    try {
      var r = await fetch('api/rm/sync?only=projects', { method: 'POST' }), j = r.ok ? await r.json() : null, P = j && j.projects;
      if (PF.status) PF.status.textContent = P && P.ok ? plural(P.projects || 0, 'assigned project') + (P.written ? ' · ' + P.written + ' updated' : ' · up to date') : 'Could not reach the hub';
      return j;
    } catch (e) { if (PF.status) PF.status.textContent = String(e.message || e); return null; }
  }
  try {
    var PV = VIEWS.portfolio;
    PV.groups = listGroups;
    PV.meta = function () { var G = listGroups(), n = function (k) { return (G.filter(function (g) { return g.key === k; })[0] || { rows: [] }).rows.length; };
      return plural(n('assigned'), 'assigned project') + ' · ' + plural(n('mine'), 'project') + ' of your own · ' + plural(generalDocs().length, 'quick note'); };
    PV.actions = function (r, redraw) {
      if (r.general) return [btn('xs pri', '+ Quick note', quickNote, 'A blank page — write, or start from a template')];
      var p = r.p, out = [PFKIT.sortBtn(p.id, redraw)];
      if (!r.readOnly) out.push(btn('xs', '+ Note', function () { App.newDoc({ projectId: p.id }); }, 'A new note in this project'));
      if (p.rm && p.rmUrl) out.push(btn('xs', 'Open in RM', function () { openRM(p.rmUrl); }, 'This ' + (KIND[p.rmKind] || 'project').toLowerCase() + ' on the lab site'));
      out.push(shareBtn('project', p));   /* V3.899 */
      return out;
    };
    PV.foot = function () {
      PF.status = h('span.tiny.mono.muted.lab-pf-st');
      return [btn('sm', '+ Project', async function () { var n = await askText('New project', 'Name'); if (n) M.createProject(n); }, 'A project of your own'),
        btn('sm', '+ Quick note', quickNote, 'A blank page outside any project'), btn('sm ghost', 'Refresh from RM', refreshAssigned, 'Ask RM for your assigned projects now'), PF.status];
    };
    PV.notePills = function (d) { return d.share === 'lab' ? h('span.pill.teal', { title: 'Lab members can read it in RM' }, 'lab') : null; };
    PV.themePill = function (t, H) { return H.stalled ? h('span.pill.warn', 'stalled ' + H.days + 'd') : H.aims.length ? h('span.pill.teal', plural(H.aims.length, 'aim')) : h('span.pill', t.rm ? 'aim in RM' : 'exploratory'); };
    var oRender = PV.render; PV.render = function () { DB.all('documents').forEach(seedSig); return oRender.apply(this, arguments); };
  } catch (e) { warn('portfolio', e); }
  LAB.refreshAssigned = refreshAssigned;

  /* a project the PI assigned: its RM line, and no Rename (the name is RM's) */
  try {
    var oProject = VIEWS.project.render;
    VIEWS.project.render = function (id) {
      var page = oProject.apply(this, arguments), p = M.project(id);
      try {
        if (p && p.rm && page && page.querySelectorAll) {
          [].forEach.call(page.querySelectorAll('button'), function (b) { if (b.textContent.trim() === 'Rename') b.remove(); });
          var stand = page.querySelector('p.stand');
          var info = h('div.callout.lab-rm-proj', h('b.h', (KIND[p.rmKind] || 'Project') + ' in RM' + (p.rmStatus ? ' · ' + words(p.rmStatus) : '') + (p.rmAssigned === false ? ' · no longer assigned to you' : ' · assigned to you')),
            p.rmLine ? h('div.serif', p.rmLine) : null, (p.rmParents || []).length ? h('div.tiny.muted', 'Builds on ' + p.rmParents.join(', ')) : null,
            h('div.row', { style: { marginTop: '6px', gap: '6px' } }, p.rmUrl ? btn('xs', 'Open in RM', function () { openRM(p.rmUrl); }) : null,
              p.rmDraftId && p.rmKind !== 'paper' ? btn('xs', 'Open the draft', function () { openRM('/rm/pages/paper-builder.html?paper=' + encodeURIComponent(p.rmDraftId)); }) : null));
          if (stand) stand.after(info); else page.prepend(info);
        }
        var revs = p ? reviewsOf(p.id) : [];   /* V3.889 — the literature reviews linked to it */
        if (revs.length && page && page.querySelector) {
          var sec = h('div.lab-pv-lr', h('div.sec-h', h('h2', 'Literature reviews'), h('span.k', plural(revs.length, 'review') + ' linked to this project')),
            h('div.lab-lr-grid', revs.map(reviewCard)));
          var anchor = page.querySelector('.lab-rm-proj') || page.querySelector('p.stand');
          if (anchor) anchor.after(sec); else page.append(sec);
        }
      } catch (x) { warn('project view', x); }
      return page;
    };
  } catch (e) { warn('project view', e); }

  /* who reads a note filed under RM work — only its owner (the default) or every lab member. The hub lists it on its
     card / project in RM accordingly (scientiaNotes, V3.880); a change here asks the hub for that list at once. */
  var NOTE_SIG = {};
  LAB.noteSig = NOTE_SIG;
  function rmLinked(d) { var p = d && d.projectId && M.project(d.projectId); return !!(p && p.rm) || reviewProjects(d).some(function (x) { return x.rm; }); }
  function noteSig(d) { return [d.projectId || '', d.themeId || '', d.share || '', d.title || '', d.deleted ? 1 : 0, isReview(d) ? 'R' + (d.review.projectIds || []).join(',') : ''].join('|'); }
  function seedSig(d) { if (d && d.id && NOTE_SIG[d.id] === undefined) NOTE_SIG[d.id] = noteSig(d); }
  try {
    var oPut10 = DB.put;
    DB.put = function (store, rec) {
      var r = oPut10.apply(this, arguments);
      try {
        if (store === 'documents' && rec && rec.id && !(typeof SYNC !== 'undefined' && (SYNC.applying || SYNC.loading))) {
          var sig = noteSig(rec), was = NOTE_SIG[rec.id]; NOTE_SIG[rec.id] = sig;
          var fresh = was === undefined && Date.now() - +new Date(rec.created || 0) < 120000;
          if ((fresh || (was !== undefined && was !== sig)) && (rmLinked(rec) || /(^|[|,R])rm-/.test(String(was || '')))) kickRm(['notes']);
        }
      } catch (e) {}
      return r;
    };
  } catch (e) { warn('notes kick', e); }
  function shareEl(docId) {
    var d = M.doc(docId), lab = !!(d && d.share === 'lab');
    return h('span.lab-share', { title: 'Who can read this note on its page in RM' }, h('span.tiny.muted', 'Seen by'),
      h('span.seg.lab-share-seg', h('button' + (lab ? '' : '.on'), { 'data-share': 'me', on: { click: function () { setShare(docId, false); } } }, 'Only me'),
        h('button' + (lab ? '.on' : ''), { 'data-share': 'lab', on: { click: function () { setShare(docId, true); } } }, 'Lab members')));
  }
  function setShare(docId, lab) {
    var d = M.doc(docId); if (!d || (d.share === 'lab') === lab) return;
    seedSig(d); d.share = lab ? 'lab' : 'me'; DB.put('documents', d);
    $$('.lab-share').forEach(function (x) { x.replaceWith(shareEl(docId)); });
    toast(lab ? 'Lab members can now read this note on its page in RM' : 'Only you can see this note now');
  }
  LAB.setShare = setShare;

  /* ---- V3.885 — a note's details live in its first block ----
     Alex: "when a user adds a note page never ask for this information up front, instead it is just in this initial
     block" — + Note, + Experiment, ＋ Quick note and Ctrl+Alt+N make the note at once; its head block (Gabe's, always
     there) holds Title · Type · Template · Project · Theme (and *Seen by* in an RM project), always editable. The items
     a template brings carry `tpl { id, label0, text0 }`: while none is edited, changing the template (or the type)
     swaps them freely; once one is edited the person chooses — keep the edited ones (the new template goes beside
     them) or replace everything. Items the person added themselves are never touched by a template change. */
  var QN = { made: 0 };
  function quickNote() { QN.made++; return App.newDoc({ type: 'note', projectId: null }); }
  function defaultTitle(d) { var labs = userProfiles().map(function (p) { return p.label; }).concat(['Quick note', 'Experiment']); return new RegExp('^(' + labs.map(function (l) { return l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ') · ').test(d.title || ''); }
  function tplItems(d) { return M.liveBlocks(d.id).filter(function (b) { return !!b.tpl; }); }
  function isEdited(b) {
    var t = b.tpl || {};
    return b.kind !== 'component' || String(b.label || '') !== String(t.label0 || '') || String((b.body && b.body.text) || '') !== String(t.text0 || '') || ((b.body && b.body.marks) || []).length > 0;
  }
  /** The items a new note starts with are its template's: mark them so a template change knows them. */
  function markTemplate(docId) {
    var d = M.doc(docId); if (!d) return;
    M.liveBlocks(d.id).forEach(function (b) { if (b.tpl || b.kind !== 'component') return; DB.put('blocks', Object.assign({}, b, { tpl: { id: d.templateId || null, label0: b.label || '', text0: (b.body && b.body.text) || '' } })); });
  }
  function loadTemplate(docId, t, at) {
    var d = M.doc(docId), rows = t && (t.blocks || []).length ? t.blocks : [{ label: '', body: '' }], after = null, made = [];
    rows.forEach(function (r, i) {
      var b = M._newBlock(d, { label: r.label || '', body: { text: r.body || '', marks: [] }, x: at ? at.x : (r.x != null ? r.x : null), y: at ? at.y + i * 168 : (r.y != null ? r.y : null),
        tpl: { id: t ? t.id : null, label0: r.label || '', text0: r.body || '' } }, after);
      after = b.id; made.push(b.id);
    });
    M.autoLayout(d); DB.put('documents', d); return made;
  }
  /** Swap the template's items: all of them, or (keepEdited) only the untouched ones — the new template goes beside the kept. */
  function swapTemplate(docId, tplId, keepEdited) {
    var d = M.doc(docId); if (!d) return;
    var t = tplId ? DB.get('templates', tplId) : null, items = tplItems(d), keep = keepEdited ? items.filter(isEdited) : [], drop = items.filter(function (b) { return keep.indexOf(b) < 0; }), at = null;
    keep.forEach(function (b) { var n = Object.assign({}, b); delete n.tpl; DB.put('blocks', n); });   // now the person's own items
    if (keep.length) { var x1 = -1e9, y0 = 1e9; keep.forEach(function (b) { x1 = Math.max(x1, (b.x || 0) + (b.w || 392)); y0 = Math.min(y0, b.y || 0); }); at = { x: Math.round((x1 + 56) / 14) * 14, y: Math.round(y0 / 14) * 14 }; }
    if (drop.length) EDIT.deleteBlocks(drop.map(function (b) { return b.id; }), { quiet: true });
    var cur = M.doc(docId);
    if (t) { var p = prof(t.type), def = defaultTitle(cur); cur.type = t.type; cur.scope = p.scope; if (p.scope !== 'theme') cur.themeId = null; if (def) cur.title = p.label + ' · ' + fmtDay(cur.created); }
    cur.templateId = t ? t.id : null; DB.put('documents', cur);
    loadTemplate(docId, t, at);
    var nd = M.doc(docId); M.touchDoc(nd); changed();
    LAB.lastSwap = { docId: docId, tplId: tplId, kept: keep.length, dropped: drop.length };
  }
  function changeTemplate(docId, tplId, sel) {
    var d = M.doc(docId); if (!d || (d.templateId || '') === (tplId || '')) return;
    var edited = tplItems(d).filter(isEdited), t = tplId ? DB.get('templates', tplId) : null, name = t ? (t.isStandard ? prof(t.type).label : t.name) : 'no template';
    if (!edited.length) { swapTemplate(docId, tplId, false); toast(t ? 'Template: ' + name : 'No template — a blank page'); return; }
    var restore = function () { if (sel && sel.isConnected) sel.value = (M.doc(docId) || {}).templateId || ''; };
    modal({ title: 'Change the template?', onClose: restore, body: h('div',
        h('p', 'You have edited ' + plural(edited.length, 'item') + ' that came with the current template. Changing to ', h('b', name), ' deletes the template’s items.'),
        h('p.tiny.muted', 'Keep the items I edited: those stay (and become your own), the untouched ones go, and the new template’s items are placed beside them. Replace everything: all of the template’s items go, your edits too. Items you added yourself always stay.')),
      actions: [{ label: 'Cancel', run: restore },
        { label: 'Keep the items I edited', pri: true, run: function () { swapTemplate(docId, tplId, true); toast('Template: ' + name + ' — your edited items kept'); } },
        { label: 'Replace everything', danger: true, run: function () { swapTemplate(docId, tplId, false); toast('Template: ' + name); } }] });
  }
  function changeType(docId, type) {
    var d = M.doc(docId); if (!d || d.type === type || !PROFILE[type]) return;
    var std = M.enabledTemplates(type)[0];
    if (!tplItems(d).filter(isEdited).length && std) { swapTemplate(docId, std.id, false); toast(prof(type).label + ' — with its template'); return; }   // untouched: the type's template comes with it
    var p = prof(type), def = defaultTitle(d); seedSig(d);
    d.type = type; d.scope = p.scope; if (p.scope !== 'theme') d.themeId = null; if (def) d.title = p.label + ' · ' + fmtDay(d.created);
    M.touchDoc(d); changed(); toast(p.label + ' — pick a template to load its items');
  }
  function setProject(docId, pid) {
    var d = M.doc(docId); if (!d || (d.projectId || '') === (pid || '')) return; seedSig(d);
    d.projectId = pid || null; var th = d.themeId && M.theme(d.themeId); if (!th || th.projectId !== d.projectId) d.themeId = null;
    M.touchDoc(d); changed(); var P = pid && M.project(pid); toast(P ? 'Stored in ' + P.name : 'Outside any project (a quick note)');
  }
  function setTheme(docId, tid) { var d = M.doc(docId); if (!d || (d.themeId || '') === (tid || '')) return; seedSig(d); d.themeId = tid || null; M.touchDoc(d); changed(); }
  function setTitle(docId, v) { var d = M.doc(docId); v = String(v || '').trim(); if (!d || !v || d.title === v) return; seedSig(d); d.title = v; if (d.chain === d.id && / — /.test(v)) d.chainName = v.replace(/\s+—\s+[^—]+$/, ''); M.touchDoc(d); changed(); }
  LAB.changeTemplate = changeTemplate; LAB.swapTemplate = swapTemplate; LAB.changeType = changeType; LAB.setProject = setProject; LAB.setTheme = setTheme; LAB.setTitle = setTitle; LAB.isEdited = isEdited; LAB.tplItems = tplItems;
  function headFields(d) {
    if (sharedFrom(d)) return copyFields(d);   /* V3.899 — someone else's note, shared with you */
    if (isReview(d)) return reviewFields(d);   /* V3.889 — a literature review's own first block */
    var byName = function (a, b) { return String(a.name || '').localeCompare(String(b.name || '')); };
    var ps = DB.all('projects').filter(function (p) { return !(p.rm && p.rmAssigned === false) || p.id === d.projectId; });
    var assigned = ps.filter(function (p) { return p.rm; }).sort(function (a, b) { return rank(a) - rank(b) || byName(a, b); }), own = ps.filter(function (p) { return !p.rm; }).sort(byName);
    var stop = function (e) { e.stopPropagation(); };
    var opt = function (p) { return h('option', { value: p.id, selected: p.id === d.projectId }, p.name); };
    var title = h('input.hin.lab-h-title', { value: d.title || '', placeholder: 'What this note is about', on: { pointerdown: stop, keydown: function (e) { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); }, change: function (e) { setTitle(d.id, e.target.value); } } });
    var type = h('select.hin.lab-h-type', { on: { pointerdown: stop, change: function (e) { changeType(d.id, e.target.value); } } }, userProfiles().map(function (p) { return h('option', { value: p.type, selected: p.type === d.type }, p.label); }));
    var tpl = h('select.hin.lab-h-tpl', { title: 'Change it freely until you edit an item it brought', on: { pointerdown: stop, change: function (e) { changeTemplate(d.id, e.target.value || null, e.target); } } },
      h('option', { value: '', selected: !d.templateId }, 'No template — a blank page'),
      userProfiles().map(function (p) { var ts = M.templatesFor(p.type).filter(function (t) { return t.enabled || !t.isStandard || t.id === d.templateId; });
        return ts.length ? h('optgroup', { label: p.label }, ts.map(function (t) { return h('option', { value: t.id, selected: t.id === d.templateId }, t.isStandard ? p.label + ' (standard)' : t.name); })) : null; }));
    var proj = h('select.hin.lab-h-proj', { on: { pointerdown: stop, change: function (e) { setProject(d.id, e.target.value); } } }, h('option', { value: '', selected: !d.projectId }, 'No project — a quick note'),
      assigned.length ? h('optgroup', { label: 'Assigned to you' }, assigned.map(opt)) : null, own.length ? h('optgroup', { label: 'Your projects' }, own.map(opt)) : null);
    var themes = d.projectId ? DB.where('themes', function (t) { return t.projectId === d.projectId && t.status === 'active'; }) : [], inTheme = prof(d.type).scope === 'theme';
    var theme = h('select.hin.lab-h-theme', { disabled: !d.projectId || !inTheme || !themes.length, on: { pointerdown: stop, change: function (e) { setTheme(d.id, e.target.value); } } },
      h('option', { value: '' }, !d.projectId ? 'Choose a project first' : !inTheme ? 'This type is project-wide' : themes.length ? '— none (project-wide) —' : 'No themes in this project'),
      themes.map(function (t) { return h('option', { value: t.id, selected: t.id === d.themeId }, t.name); }));
    return h('div.hgrid.lab-hmeta', { 'data-doc': d.id },
      h('label.hf', h('span', 'Title'), title), h('label.hf', h('span', 'Type'), type), h('label.hf', h('span', 'Template'), tpl),
      h('label.hf', h('span', 'Project'), proj), h('label.hf', h('span', 'Theme'), theme),
      rmLinked(d) ? h('div.hf.lab-h-share', h('span', 'Seen by'), shareEl(d.id)) : null);
  }
  try {
    var oHeadBox = DocView.headBox;
    DocView.headBox = function (d) {
      var el = oHeadBox.apply(this, arguments);
      try { if (!this.travel && el && el.querySelector) { var g = el.querySelector('.hgrid'); var f = headFields(M.doc(d.id) || d); if (g) g.before(f); else el.append(f); } } catch (x) { warn('note head', x); }
      return el;
    };
    var oNewDoc = App.newDoc;
    App.newDoc = function (pre) {
      pre = pre || {};
      if (pre.runDef) return oNewDoc.apply(App, arguments);   // running a registered protocol: his dialog picks the run
      var type = pre.type && PROFILE[pre.type] ? pre.type : 'note', d, first0 = CHAIN.firstType();
      if (type === 'experiment' && first0 !== 'experiment' && CHAIN.precedes(first0, 'experiment')) d = CHAIN.create({ projectId: pre.projectId || null, themeId: pre.themeId || null, name: pre.title || '', date: pre.date });
      else { var tp = M.enabledTemplates(type)[0] || null; d = M.createDoc({ type: type, projectId: pre.projectId || null, themeId: pre.themeId || null, title: pre.title || '', templateId: tp ? tp.id : null, date: pre.date }); }
      markTemplate(d.id); seedSig(M.doc(d.id));
      if (pre.onCreate) try { pre.onCreate(d); } catch (x) { warn('new note', x); }
      var f = M.doc(d.id).blockIds.map(M.block).filter(Boolean)[0]; DocView.pendingFocus = f ? { focus: f.id, pos: 0 } : null;
      App.go('#/doc/' + d.id);
      return d;
    };
    CHAIN.start = function (pre) { return App.newDoc(Object.assign({}, pre || {}, { type: 'experiment' })); };
    var oDocRender = DocView.render;
    DocView.render = function (docId) { var host = oDocRender.apply(this, arguments); try { seedSig(M.doc(docId)); } catch (x) {} return host; };
  } catch (e) { warn('note head', e); }
  LAB.quickNote = quickNote; LAB.markTemplate = markTemplate;
  /* V3.882 — the Lab Notebook's ＋ Quick note (notebook-scientia.js sisCmd 'quick'); a fresh frame may still be loading the record */
  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || e.source !== window.parent || !e.data || e.data.sisCmd !== 'quick') return;
    var t0 = Date.now();
    (function tryNow() {
      var ready = false; try { ready = !!(App._mounted && DB.all('settings').length); } catch (x) {}
      if (ready || Date.now() - t0 > 15000) { try { quickNote(); } catch (x) { warn('quick note', x); } }
      else setTimeout(tryNow, 200);
    })();
  });

  try {
    var st10 = document.getElementById('lab-mode-css');
    if (st10) st10.textContent += '.lab-pf-st{margin-left:2px}' +
      '.lab-hmeta{padding-bottom:7px;margin-bottom:4px;border-bottom:1px solid var(--rule)}.lab-hmeta select.hin,.lab-hmeta input.hin{width:100%;box-sizing:border-box}.lab-hmeta select.hin:disabled{color:var(--ink-4)}' +
      '.lab-h-share{grid-template-columns:86px 1fr}.lab-h-share .lab-share{margin-left:0}.lab-h-share .lab-share>.tiny{display:none}' +
      '.lab-share{display:inline-flex;align-items:center;gap:6px;margin-left:10px}.lab-share .seg button{height:20px;font-size:11px;padding:0 7px}.lab-file{flex:none}' +
      '.lab-rm-proj{margin:10px 0}';
  } catch (e) { warn('css 10', e); }

  /* ---- 11. The canvas pills in a note (V3.882) ----
     The Lab Notebook's four movable pills (whiteboard.js V3.837–V3.863) on every Scientia note, driving Scientia's own
     tools — nothing copied: ✎ the hand (zoom · move · pen · highlighter · lasso; the second arc is the mode's options),
     ＋ Insert (the most used of INSERTS; More… = Gabe's whole list), ✦ Tools (timer, calculator, equation, Gabe's ink
     bar, focus mode), ⊕ View (in · 100 % · out · fit, the zoom % under it). The hand IS Gabe's ink state — pen /
     highlighter / lasso / eraser = INK.tool with INK.mouse on; move = INK.mouse off (the paper pans, components drag);
     zoom = ours (a tap zooms ×1.5 at the point, Alt: out, Shift: fit the component or region under it, its edge lit
     while Shift is held; a drag up or down zooms smoothly) — read back on every
     paint, so his ink bar and the pill never disagree. A pill drags anywhere (fractions of the note's area, _ls
     lab:pills); the fan opens away from the nearest edges; a tap outside closes it; a double tap on ✎ = the last mode.
     V3.896 (Alex's wishlist, CodeLog/ClaudesPlan/V3.896_scientia_pills_quick_cast_docks.md) — each wheel has its place
     and a docked form: ＋ is the **Quick cast** (the inserts the person chose — a bolt toggle on every row of Gabe's
     + Insert list), centred just above the bottom bar; ⊕ zoom top left; ✦ tools top right; ✎ the hand bottom right.
     A Quick cast / tools / zoom fan LEFT OPEN for 10 s rolls into its docked form — a row above the bottom bar, a row
     at the top right, a column down the left — and stays (per device, _ls lab:docked) until its pill is tapped. Pen
     options left the tools wheel: the hand's fan has a cog that opens Gabe's ink bar (top left; his palettes with ⊕,
     widths, eraser, fill, pressure), which stays open until hidden. Positions moved to _ls lab:pills2.
     V3.897 (Alex): the Quick cast is built INTO the bottom bar — a slot in the middle of Gabe's dock (re-added after
     every renderDock) with the pill drawn over it (the dock scrolls sideways, so the fan cannot live inside it); left
     open it docks as a row above the bar. ✦ replaces Gabe's top-right row (Split, Timer + head start, Calculator,
     Equation — Pen is ✎'s cog), which is hidden; ✦ takes that corner.
     V3.941 (Gabe, CodeLog/ClaudesPlan/V3.941_scientia_one_pen_pills.md; reviewed by Alex): the Quick cast REPLACES the
     bottom bar — Gabe's dock is hidden in a note with pills (a read-only note keeps its "Back to now"), ＋ sits in its
     place at the bottom centre and drags anywhere; Pull in… and Flag are its first two entries. ✎ docks too, like the
     others (LP.dockMs — 3 s in Scientia, 99-boot). A docked row turns with its place: a pill dropped against the left or
     right edge docks as a column, against the top or bottom as a row (LP.orient; ＋ ✦ rows, ⊕ ✎ columns at first). The
     layout — places, docked, orientation, the Quick cast's list — is the person's own, kept in the notebook's settings
     (settings().labPills, synced): saved on every change, read on every paint, the same in every note, session and
     computer (the per-device keys before it are read once). The zoom hand's tap is not the palm's (13zf PALM). */
  var PILL_ICONS = {"magnifying-glass": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z\"/>", "hand": "<path d=\"M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2\" /><path d=\"M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2\" /><path d=\"M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8\" /><path d=\"M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15\" />", "pencil": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125\"/>", "highlighter": "<path d=\"m9 11-6 6v3h9l3-3\" /><path d=\"m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4\" />", "plus": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M12 4.5v15m7.5-7.5h-15\"/>", "minus": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M5 12h14\"/>", "home": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25\"/>", "arrow-uturn-left": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3\"/>", "arrow-uturn-right": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"m15 15 6-6m0 0-6-6m6 6H9a6 6 0 0 0 0 12h3\"/>", "x-mark": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M6 18 18 6M6 6l12 12\"/>", "calculator": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M15.75 15.75V18m-7.5-6.75h.008v.008H8.25v-.008Zm0 2.25h.008v.008H8.25V13.5Zm0 2.25h.008v.008H8.25v-.008Zm0 2.25h.008v.008H8.25V18Zm2.498-6.75h.007v.008h-.007v-.008Zm0 2.25h.007v.008h-.007V13.5Zm0 2.25h.007v.008h-.007v-.008Zm0 2.25h.007v.008h-.007V18Zm2.504-6.75h.008v.008h-.008v-.008Zm0 2.25h.008v.008h-.008V13.5Zm0 2.25h.008v.008h-.008v-.008Zm0 2.25h.008v.008h-.008V18Zm2.498-6.75h.008v.008h-.008v-.008Zm0 2.25h.008v.008h-.008V13.5ZM8.25 6h7.5v2.25h-7.5V6ZM12 2.25c-1.892 0-3.758.11-5.593.322C5.307 2.7 4.5 3.65 4.5 4.757V19.5a2.25 2.25 0 0 0 2.25 2.25h10.5a2.25 2.25 0 0 0 2.25-2.25V4.757c0-1.108-.806-2.057-1.907-2.185A48.507 48.507 0 0 0 12 2.25Z\"/>", "clock": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z\"/>", "arrows-pointing-out": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15\"/>", "squares-plus": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M13.5 16.875h3.375m0 0h3.375m-3.375 0V13.5m0 3.375v3.375M6 10.5h2.25a2.25 2.25 0 0 0 2.25-2.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v2.25A2.25 2.25 0 0 0 6 10.5Zm0 9.75h2.25A2.25 2.25 0 0 0 10.5 18v-2.25a2.25 2.25 0 0 0-2.25-2.25H6a2.25 2.25 0 0 0-2.25 2.25V18A2.25 2.25 0 0 0 6 20.25Zm9.75-9.75H18a2.25 2.25 0 0 0 2.25-2.25V6A2.25 2.25 0 0 0 18 3.75h-2.25A2.25 2.25 0 0 0 13.5 6v2.25a2.25 2.25 0 0 0 2.25 2.25Z\"/>", "sparkles": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z\"/>", "pause": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M15.75 5.25v13.5m-7.5-13.5v13.5\"/>", "play": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z\"/>", "eye": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z\"/><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z\"/>", "variable": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M4.745 3A23.933 23.933 0 0 0 3 12c0 3.183.62 6.22 1.745 9M19.5 3c.967 2.78 1.5 5.817 1.5 9s-.533 6.22-1.5 9M8.25 8.885l1.444-.89a.75.75 0 0 1 1.105.402l2.402 7.206a.75.75 0 0 0 1.104.401l1.445-.889m-8.25.75.213.09a1.687 1.687 0 0 0 2.062-.617l4.45-6.676a1.688 1.688 0 0 1 2.062-.618l.213.09\"/>", "bolt": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z\"/>", "cog": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z\"/><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z\"/>", "split": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M3.75 5.25h16.5v13.5H3.75zM12 5.25v13.5\"/>", "lasso": "<ellipse cx=\"12\" cy=\"10\" rx=\"8\" ry=\"5.5\" stroke-dasharray=\"2.6 2.4\"/><path stroke-linecap=\"round\" d=\"M9.5 15.2c-.6 1.8-.2 3.6 1.4 4.8\"/>"};
  /* V3.898 — every row of + Insert its own icon: Gabe's glyphs repeat (◍ ◍, ⤓ ⤓ ⤓, ∑ ∑, ▤ ▤ ▤, ▦ ▦, ▶ ▶). Used in his list,
     the Quick cast and the wire-drop menu; a row not named here keeps his glyph */
  Object.assign(PILL_ICONS, {"construction": "<path d=\"M3.75 7.5h16.5v5.25H3.75z\"/><path d=\"M6 12.75v7.5\"/><path d=\"M18 12.75v7.5\"/><path d=\"M8.25 7.5l-3 5.25\"/><path d=\"M13.5 7.5l-3 5.25\"/><path d=\"M18.75 7.5l-3 5.25\"/>", "books": "<path d=\"M3.75 20.25h16.5\"/><path d=\"M6.75 20.25V7.5a1.5 1.5 0 0 1 1.5-1.5h1.5a1.5 1.5 0 0 1 1.5 1.5v12.75\"/><path d=\"M6.75 9.75h4.5\"/><path d=\"M14.03 20.25 16.6 8.4a1.5 1.5 0 0 0-1.15-1.78l-1.1-.24\"/><path d=\"M13.2 10.2l3.6.78\"/>", "flask-conical": "<path d=\"M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2\"/><path d=\"M6.453 15h11.094\"/><path d=\"M8.5 2h7\"/>", "squares-2x2": "<path d=\"M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z\"/>", "square-2-stack": "<path d=\"M16.5 8.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v8.25A2.25 2.25 0 0 0 6 16.5h2.25m8.25-8.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-7.5A2.25 2.25 0 0 1 8.25 18v-1.5m8.25-8.25h-6a2.25 2.25 0 0 0-2.25 2.25v6\"/>", "clipboard-document-list": "<path d=\"M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25ZM6.75 12h.008v.008H6.75V12Zm0 3h.008v.008H6.75V15Zm0 3h.008v.008H6.75V18Z\"/>", "play-circle": "<path d=\"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z\"/><path d=\"M15.91 11.672a.375.375 0 0 1 0 .656l-5.603 3.113a.375.375 0 0 1-.557-.328V8.887c0-.286.307-.466.557-.327l5.603 3.112Z\"/>", "pencil-square": "<path d=\"m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10\"/>", "puzzle-piece": "<path d=\"M14.25 6.087c0-.355.186-.676.401-.959.221-.29.349-.634.349-1.003 0-1.036-1.007-1.875-2.25-1.875s-2.25.84-2.25 1.875c0 .369.128.713.349 1.003.215.283.401.604.401.959v0a.64.64 0 0 1-.657.643 48.39 48.39 0 0 1-4.163-.3c.186 1.613.293 3.25.315 4.907a.656.656 0 0 1-.658.663v0c-.355 0-.676-.186-.959-.401a1.647 1.647 0 0 0-1.003-.349c-1.036 0-1.875 1.007-1.875 2.25s.84 2.25 1.875 2.25c.369 0 .713-.128 1.003-.349.283-.215.604-.401.959-.401v0c.31 0 .555.26.532.57a48.039 48.039 0 0 1-.642 5.056c1.518.19 3.058.309 4.616.354a.64.64 0 0 0 .657-.643v0c0-.355-.186-.676-.401-.959a1.647 1.647 0 0 1-.349-1.003c0-1.035 1.008-1.875 2.25-1.875 1.243 0 2.25.84 2.25 1.875 0 .369-.128.713-.349 1.003-.215.283-.4.604-.4.959v0c0 .333.277.599.61.58a48.1 48.1 0 0 0 5.427-.63 48.05 48.05 0 0 0 .582-4.717.532.532 0 0 0-.533-.57v0c-.355 0-.676.186-.959.401-.29.221-.634.349-1.003.349-1.035 0-1.875-1.007-1.875-2.25s.84-2.25 1.875-2.25c.37 0 .713.128 1.003.349.283.215.604.401.96.401v0a.656.656 0 0 0 .658-.663 48.422 48.422 0 0 0-.37-5.36c-1.886.342-3.81.574-5.766.689a.578.578 0 0 1-.61-.58v0Z\"/>", "arrow-down-on-square": "<path d=\"M9 8.25H7.5a2.25 2.25 0 0 0-2.25 2.25v9a2.25 2.25 0 0 0 2.25 2.25h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25H15M9 12l3 3m0 0 3-3m-3 3V2.25\"/>", "book-open": "<path d=\"M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25\"/>", "code-bracket-square": "<path d=\"M14.25 9.75 16.5 12l-2.25 2.25m-4.5 0L7.5 12l2.25-2.25M6 20.25h12A2.25 2.25 0 0 0 20.25 18V6A2.25 2.25 0 0 0 18 3.75H6A2.25 2.25 0 0 0 3.75 6v12A2.25 2.25 0 0 0 6 20.25Z\"/>", "table-cells": "<path d=\"M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 0 1-1.125-1.125M3.375 19.5h7.5c.621 0 1.125-.504 1.125-1.125m-9.75 0V5.625m0 12.75v-1.5c0-.621.504-1.125 1.125-1.125m18.375 2.625V5.625m0 12.75c0 .621-.504 1.125-1.125 1.125m1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125m0 3.75h-7.5A1.125 1.125 0 0 1 12 18.375m9.75-12.75c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125m19.5 0v1.5c0 .621-.504 1.125-1.125 1.125M2.25 5.625v1.5c0 .621.504 1.125 1.125 1.125m0 0h17.25m-17.25 0h7.5c.621 0 1.125.504 1.125 1.125M3.375 8.25c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m17.25-3.75h-7.5c-.621 0-1.125.504-1.125 1.125m8.625-1.125c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125m-17.25 0h7.5m-7.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125M12 10.875v-1.5m0 1.5c0 .621-.504 1.125-1.125 1.125M12 10.875c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125M13.125 12h7.5m-7.5 0c-.621 0-1.125.504-1.125 1.125M20.625 12c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125m-17.25 0h7.5M12 14.625v-1.5m0 1.5c0 .621-.504 1.125-1.125 1.125M12 14.625c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125m0 1.5v-1.5m0 0c0-.621.504-1.125 1.125-1.125m0 0h7.5\"/>", "paper-airplane": "<path d=\"M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5\"/>", "bell": "<path d=\"M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0\"/>", "beaker": "<path d=\"M9.75 3.104v5.714a2.25 2.25 0 0 1-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 0 1 4.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0 1 12 15a9.065 9.065 0 0 0-6.23-.693L5 14.5m14.8.8 1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0 1 12 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5\"/>", "photo": "<path d=\"m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75A1.5 1.5 0 0 0 2.25 6v12a1.5 1.5 0 0 0 1.5 1.5Zm10.5-11.25h.008v.008h-.008V8.25Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z\"/>", "link": "<path d=\"M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244\"/>", "presentation-chart-bar": "<path d=\"M3.75 3v11.25A2.25 2.25 0 0 0 6 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0 1 18 16.5h-2.25m-7.5 0h7.5m-7.5 0-1 3m8.5-3 1 3m0 0 .5 1.5m-.5-1.5h-9.5m0 0-.5 1.5M9 11.25v1.5M12 9v3.75m3-6v6\"/>", "document-text": "<path d=\"M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z\"/>", "microphone": "<path d=\"M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z\"/>", "check-circle": "<path d=\"M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z\"/>", "clipboard-document-check": "<path d=\"M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0 1 18 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3 1.5 1.5 3-3.75\"/>", "cube": "<path d=\"m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9\"/>", "rectangle-stack": "<path d=\"M6 6.878V6a2.25 2.25 0 0 1 2.25-2.25h7.5A2.25 2.25 0 0 1 18 6v.878m-12 0c.235-.083.487-.128.75-.128h10.5c.263 0 .515.045.75.128m-12 0A2.25 2.25 0 0 0 4.5 9v.878m13.5-3A2.25 2.25 0 0 1 19.5 9v.878m0 0a2.246 2.246 0 0 0-.75-.128H5.25c-.263 0-.515.045-.75.128m15 0A2.25 2.25 0 0 1 21 12v6a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18v-6c0-.98.626-1.813 1.5-2.122\"/>", "ellipsis-horizontal": "<path d=\"M6.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM18.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z\"/>", "arrows-right-left": "<path d=\"M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5\"/>", "bars-3-bottom-left": "<path d=\"M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12\"/>"});
  /* V4.9 — the Quick cast's Label (Heroicons v2 tag) */
  PILL_ICONS.tag = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z\"/><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M6 6h.008v.008H6V6Z\"/>";
  /* V4.21 — ⊕'s Rotate (Lucide rotate-cw) */
  PILL_ICONS['rotate-cw'] = "<path d=\"M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/>";
  /* V3.941 — the Quick cast's Flag (the bottom bar's ⚐) */
  PILL_ICONS.map = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M9 6.75V15m6-6v8.25m.503 3.498 4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 0 0-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0Z\"/>";   // V3.963 — a term in this note (14c)
  /* V4.93 — the Quick cast's Photo (Heroicons v2 camera) */
  PILL_ICONS.camera = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z\"/><path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM18.75 10.5h.008v.008h-.008V10.5Z\"/>";
  /* V4.93 — the Quick cast's Float (Heroicons v2 cloud, the floats' own shape) */
  PILL_ICONS.cloud = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M2.25 15a4.5 4.5 0 0 0 4.5 4.5H18a3.75 3.75 0 0 0 1.332-7.257 3 3 0 0 0-3.758-3.848 5.25 5.25 0 0 0-10.233 2.33A4.502 4.502 0 0 0 2.25 15Z\"/>";
  PILL_ICONS.flag = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5\"/>";
  /* V3.926 — icons for the desktop's new + Insert rows: tables, plots of a table, saved ink (Heroicons v2 / Lucide, monochrome) */
  Object.assign(PILL_ICONS, {"chart-bar": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z\"/>", "table": "<path d=\"M12 3v18\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"M3 15h18\"/>", "table-2": "<path d=\"M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18\"/>", "star": "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.602a.562.562 0 0 1 .321-.988l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z\"/>"});
  /* V3.971 — + Insert → Website… (Heroicons v2 globe-alt, the same as rm/js/icons.js) */
  PILL_ICONS['globe-alt'] = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418\"/>";
  var INS_PICS = { plate: 'squares-2x2', 'plate-carry': 'square-2-stack', protocol: 'clipboard-document-list', run: 'play-circle', component: 'pencil-square',
    'pull-barrier': 'construction', 'pull-item': 'puzzle-piece', 'pull-comp': 'arrow-down-on-square', calc: 'calculator', equation: 'variable', 'equation-reg': 'book-open',
    html: 'code-bracket-square', website: 'globe-alt', noteterm: 'map', view: 'table-cells', 'canvas-add': 'paper-airplane', reminder: 'bell', material: 'beaker', 'material-new': 'flask-conical', figure: 'photo',
    noteref: 'link', deck: 'presentation-chart-bar', pdf: 'document-text', rec: 'microphone', task: 'check-circle',
    rmpaper: 'books', rmprotocol: 'clipboard-document-check', rmaction: 'cube', rmcollection: 'rectangle-stack', table: 'table', 'table-empty': 'table-2', plot: 'chart-bar', inklib: 'star',
    _text: 'bars-3-bottom-left', _other: 'arrows-right-left' };
  LAB.insertIcons = INS_PICS;
  function pic(name) { var p = PILL_ICONS[name]; return p ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + p + '</svg>' : ''; }
  function picEl(name) { var s = h('span.lab-pic'); s.innerHTML = pic(name); return s; }
  var QC_DEFAULT = ['component', 'rmpaper', 'material', 'rmprotocol', 'run', 'plate', 'task', 'rmaction', 'rmcollection'];
  var LP = { open: null, zoom: false, last: null, seen: null, pos: {}, tap: null, suppress: 0, docked: {}, orient: {}, dockT: null, dockMs: 10000, rolling: null, qc: QC_DEFAULT.slice(), saved: '', port: { pos: {}, orient: {} }, one: false, ro: null, was: null };
  LAB.pills = LP;
  /* V3.941 — the layout is the person's, everywhere: the notebook's settings (labPills), read on every paint (another
     computer's change arrives with the sync), saved on every change; the per-device keys of V3.882–V3.896 read once */
  function layoutLoad() {
    var s = null; try { s = settings().labPills; } catch (e) {}
    if (!s || typeof s !== 'object') s = { pos: _ls.get('lab:pills2', {}) || {}, docked: _ls.get('lab:docked', {}) || {}, orient: {}, qc: _ls.get('lab:quickcast', null) || QC_DEFAULT };
    var key = JSON.stringify(s); if (key === LP.saved) return; LP.saved = key;
    LP.pos = Object.assign({}, s.pos || {}); LP.docked = Object.assign({}, s.docked || {}); LP.orient = Object.assign({}, s.orient || {}); LP.qc = Array.isArray(s.qc) ? s.qc.slice() : QC_DEFAULT.slice();
    var pt = s.portrait && typeof s.portrait === 'object' ? s.portrait : {}; LP.port = { pos: Object.assign({}, pt.pos || {}), orient: Object.assign({}, pt.orient || {}) }; LP.one = !!s.one;   // V4.35
  }
  function layoutSave() {
    var o = { pos: LP.pos, docked: LP.docked, orient: LP.orient, qc: LP.qc };
    if (Object.keys(LP.port.pos).length || Object.keys(LP.port.orient).length) o.portrait = LP.port;   // V4.35 — portrait's own places
    if (LP.one) o.one = true;
    LP.saved = JSON.stringify(o);
    try { saveSettings({ labPills: JSON.parse(LP.saved) }); } catch (e) { warn('pills layout', e); }
  }
  /* V4.35 (Gabe: "Switching from horizontal to vertical layout on a tablet via rotation of the device (now with the rotate
     button) should allow pills to move dynamically with that system and go back to their original position"): a note taller
     than it is wide (a tablet held upright, the app turned a quarter by ⊕'s Rotate, a narrow pane) reads and writes the
     portrait layout (labPills.portrait {pos, orient}); a pill not placed there yet keeps its landscape place, as a share of
     the note, so it follows the turn; turning back finds the landscape places untouched. labPills.one: one layout for both
     (Settings → Pills). Where the note changes shape, the pills are painted again and glide to their places. */
  function portrait(host) { var w = host.clientWidth || 0, hh = host.clientHeight || 0; return !LP.one && w > 0 && hh > w * 1.05; }
  function lay(host) { return portrait(host) ? LP.port : LP; }
  layoutLoad();
  LAB.pillLayout = { load: layoutLoad, save: layoutSave, portrait: function (host) { return portrait(host); } };
  /* at: where a pill sits until it is moved (its centre in the host, w × h); orient: its docked form until it is dropped
     against an edge ('h' a row, 'v' a column) */
  var PILLS = { hand: { icon: '✎', label: 'Zoom · move · pen · highlighter · lasso · pen settings (double-tap: the last mode)', side: 'right', vert: 'up', dock: true, orient: 'v', at: function (w, h) { return [w - 36, h - 38]; } },
    insert: { icon: '＋', label: 'Quick cast — what you add most (choose them in + Insert), Pull in and Flag', side: 'center', vert: 'up', dock: true, orient: 'h', at: function (w, h) { return [w / 2, h - 38]; } },
    tools: { icon: '✦', label: 'Tools', side: 'right', vert: 'down', dock: true, orient: 'h', at: function (w) { return [w - 36, 36]; } },
    view: { icon: '⊕', label: 'Zoom', side: 'left', vert: 'down', dock: true, orient: 'v', at: function () { return [36, 36]; } } };
  var HAND_NAMES = { zoom: 'Zoom', move: 'Move', pen: 'Pen', hl: 'Highlighter', lasso: 'Lasso', eraser: 'Eraser' };
  LAB.pillDefs = PILLS;   // V4.35 — where each pill sits until it is moved (Settings → Pills draws its canvas from it)
  /* V4.93 — what a pill holds, for Settings' canvas to draw its extended look: its items' icons and words as on a note (the newest
     note's, else none), read only — nothing in them runs */
  LAB.pillPreview = function (name) {
    try { var docs = DB.where('documents', function (x) { return !x.deleted && !x.archived && x.type !== 'day'; }).sort(function (a, b) { return String(b.modified || '').localeCompare(String(a.modified || '')); });
      if (!docs.length) return []; var fake = { docId: docs[0].id, sel: null, paper: null, pullMenu: function () {} };
      return pillItems(name, fake).filter(function (x) { return !x.sub; }).map(function (x) { return { icon: x.icon, label: x.label, sel: !!x.sel }; }); } catch (e) { return []; }
  };
  var FAN_RINGS = [[5, 84], [7, 140], [9, 196]];
  function fanPos(i, n, side, vert) {
    var k = i, start = 0, ring = 0;
    while (ring < FAN_RINGS.length - 1 && k >= Math.min(FAN_RINGS[ring][0], n - start)) { var c = Math.min(FAN_RINGS[ring][0], n - start); k -= c; start += c; ring++; }
    var cnt = Math.max(1, Math.min(FAN_RINGS[ring][0], n - start)), r = FAN_RINGS[ring][1];
    var a0 = side === 'center' ? (vert === 'up' ? 22 : 202) : side === 'left' ? (vert === 'up' ? 4 : 274) : (vert === 'up' ? 94 : 184), a1 = a0 + (side === 'center' ? 136 : 82), a = cnt === 1 ? (a0 + a1) / 2 : a0 + (a1 - a0) * k / (cnt - 1), t = a * Math.PI / 180;
    return { x: Math.round(Math.cos(t) * r), y: Math.round(-Math.sin(t) * r) };
  }
  /* V3.896 — the docked form. V3.941 — it runs along the pill's orientation, away from the nearest edges: 'h' a row
     from the pill toward the open side (the Quick cast near the middle splits left and right), more rows away from the
     nearer of top and bottom; 'v' a column down from a pill in the upper part (up from one lower down), more columns
     away from the nearer side. (cx, cy): the pill's centre in the host, bw × bh the host */
  var DOCK_GAP = 46;
  function rowPos(name, i, n, side, vert, bw, bh, o, cx, cy) {
    var sy = vert === 'down' ? 1 : -1, sx = side === 'left' ? 1 : -1, per, r, k;
    if (o === 'v') {
      per = Math.max(2, Math.floor(((sy > 0 ? bh - cy : cy) - 34) / DOCK_GAP)); r = Math.floor(i / per); k = i % per;
      return { x: (side === 'center' ? 1 : sx) * r * DOCK_GAP, y: sy * ((k + 1) * DOCK_GAP + (name === 'view' && sy > 0 ? 14 : 0)) };   // below the % under ⊕
    }
    if (side === 'center') {
      per = Math.max(2, Math.floor((Math.min(cx, bw - cx) - 34) / DOCK_GAP)); r = Math.floor(i / (2 * per)); k = i % (2 * per);
      var inRow = Math.min(2 * per, n - r * 2 * per), L = Math.ceil(inRow / 2);
      return { x: k < L ? -(L - k) * DOCK_GAP : (k - L + 1) * DOCK_GAP, y: sy * r * DOCK_GAP };
    }
    per = Math.max(2, Math.floor(((sx > 0 ? bw - cx : cx) - 34) / DOCK_GAP)); r = Math.floor(i / per); k = i % per;
    return { x: sx * (k + 1) * DOCK_GAP, y: sy * r * DOCK_GAP };
  }
  function dockable(name) { return !!(PILLS[name] && PILLS[name].dock); }
  function dock(name) { LP.docked[name] = true; layoutSave(); LP.open = null; LP.rolling = name; paintAll(); }
  function undock(name, pill) {
    if (pill) pill.classList.add('unrolling');
    setTimeout(function () { LP.docked[name] = false; layoutSave(); paintAll(); }, pill ? 280 : 0);
  }
  LAB.dockPill = dock; LAB.undockPill = function (name) { undock(name, null); };
  // V4.9 — a label picked up or put down (the app's LABELS): the Quick cast's Label lights or goes dark
  document.addEventListener('sis-labels', function () { paintAll(); });
  /* the Quick cast: the inserts the person chose (LP.qc, ids of INSERTS — V3.941 in settings().labPills), in Gabe's order */
  function qcRows(d) {
    var on = {}; (LP.qc || []).forEach(function (id) { on[id] = 1; });
    return INSERTS.filter(function (x) { return on[x.id] && (!x.when || x.when(d)); });
  }
  function qcToggle(id) {
    var i = LP.qc.indexOf(id); if (i >= 0) LP.qc.splice(i, 1); else LP.qc.push(id);
    layoutSave(); paintAll(); return i < 0;
  }
  LAB.quickCast = { list: function () { return LP.qc.slice(); }, toggle: qcToggle };
  // V3.896 — colours added with the old pill (lab:inkColors) move once into Gabe's own pen palette (13zv, inkPalette)
  try { var oldC = (_ls.get('lab:inkColors', []) || []).filter(function (c) { return /^#[0-9a-f]{6}$/i.test(c) && INK.COLORS.indexOf(c) < 0; });
    if (oldC.length) { oldC.forEach(function (c) { INK.COLORS.push(c); }); _ls.set('inkPalette', INK.COLORS.slice()); } if (_ls.get('lab:inkColors', null)) _ls.set('lab:inkColors', null); } catch (e) {}
  function handNow() {
    if (LP.zoom) return 'zoom';
    if (!INK.mouse) return 'move';
    return INK.tool === 'hl' ? 'hl' : INK.tool === 'lasso' ? 'lasso' : INK.tool === 'eraser' ? 'eraser' : 'pen';
  }
  function handGroup() { var m = handNow(); return m === 'eraser' ? 'pen' : m; }
  function setHand(m) {
    var cur = handNow(); if (cur === m) return;
    LP.zoom = m === 'zoom';
    if (m === 'zoom' || m === 'move') { INK.mouse = false; if (INK.sel) INK.clearSel(); INK.paintBars(); }
    else { INK.mouse = true; INK.setTool(m); }
    paintAll();
  }
  function trackHand() { var m = handNow(); if (LP.seen && LP.seen !== m) LP.last = LP.seen; LP.seen = m; }
  function lastHand() { var cur = handNow(), t = LP.last; if (!t || t === cur) t = /^(move|zoom)$/.test(cur) ? 'pen' : 'move'; setHand(t); toast(HAND_NAMES[handNow()] + ' — double-tap ✎ to switch back', 1400); }
  function centerAt(pane) { var r = pane.paper.rect(), c = pane.paper.toWorld(r.left + r.width / 2, r.top + r.height / 2); return { x: Math.round((c.x - 200) / 14) * 14, y: Math.round((c.y - 140) / 14) * 14 }; }
  function zoomBy(pane, k) { var P = pane.paper; P.zoomAt(P.view.z * k); }
  function zoom100(pane) { var P = pane.paper; P.zoomAt(1); }
  function fitAll(pane) { try { var bb = pane.bbox && pane.bbox(); pane.paper.fit(bb || undefined); } catch (e) { warn('fit', e); } }
  function pillItems(name, pane) {
    var d = M.doc(pane.docId), items = []; if (!d) return items;
    if (name === 'hand') {
      var g = handGroup();
      [['zoom', 'magnifying-glass', 'Zoom — tap to zoom in, Alt-tap out, Shift-tap to fit a component or region, drag up or down'], ['move', 'hand', 'Move — drag the paper to pan, drag a component to move it, Shift-click to fit a component or region'], ['pen', 'pencil', 'Pen — draw with the mouse or the pen'],
        ['hl', 'highlighter', 'Highlighter — wide and see-through'], ['lasso', 'lasso', 'Lasso — circle strokes to move, recolour, delete or convert']].forEach(function (f) {
        items.push({ icon: pic(f[1]), label: f[2], sel: g === f[0], mode: true, keep: true, run: function () { setHand(f[0]); } }); });
      /* V3.896 — pen settings live in Gabe's ink bar (top left, stays open), behind one cog */
      items.push({ icon: pic('cog'), label: INK.shown ? 'Pen settings — hide the bar at the top left' : 'Pen settings — colours, widths, eraser, pressure (a bar at the top left; it stays open)', sel: INK.shown, keep: true,
        run: function () { INK.shown = !INK.shown; _ls.set('inkBar', INK.shown); INK.paintBars(); $$('.ctools .ct-ink').forEach(function (x) { x.classList.toggle('on', INK.shown); }); paintAll(); } });
    } else if (name === 'insert' && LAB.simple) {
      /* V3.983 — the simple notebook: text, an image panel, a PDF, an HTML page, a saved website; nothing else */
      INSERTS.filter(function (x) { return LAB.simpleIns.indexOf(x.id) >= 0 && (!x.when || x.when(d)); }).forEach(function (x) { var lab = typeof x.label === 'function' ? x.label(d) : x.label;
        items.push({ icon: INS_PICS[x.id] && PILL_ICONS[INS_PICS[x.id]] ? pic(INS_PICS[x.id]) : '<span class="lab-insic">' + esc(x.icon || '•') + '</span>', label: lab + (x.sub ? ' — ' + x.sub : ''), run: function () { x.run(d, centerAt(pane), pane); } }); });
    } else if (name === 'insert') {
      /* V3.941 — the Quick cast took the bottom bar's place: its Pull in and Flag come first */
      items.push({ icon: pic('arrow-down-on-square'), label: 'Pull in — an unresolved barrier, a structure or a component from another note', run: function () { pane.pullMenu(d); } });
      var flagged = M.flagFor('doc', d.id);
      items.push({ icon: pic('flag'), label: flagged ? 'Flagged for the weekly review — tap to clear it' : 'Flag this note for the weekly review', sel: !!flagged,
        run: function () { Promise.resolve(M.toggleFlag('doc', d.id)).then(paintAll, paintAll); } });
      /* V4.93 (Gabe: "Add float button in quick cast pill") — Float, after Pull in and Flag: the selected components (a click, the lasso,
         the bulk ticks) become floats — they wait for the note they belong to; with none selected, the floats waiting come up over
         this note to be dragged in (the app's FLOATS, 14h — Label's Float, by clicking components, stays behind Label) */
      if (typeof FLOATS !== 'undefined' && FLOATS.on()) {
        var flSel = FLOATS.selected(); if (!flSel.length && pane.sel && FLOATS.live(M.block(pane.sel)) && !FLOATS.isFloat(M.block(pane.sel))) flSel = [pane.sel];
        var flN = FLOATS.waiting().length;
        items.push({ icon: pic('cloud'), label: flSel.length ? 'Float — make ' + (flSel.length > 1 ? 'the ' + flSel.length + ' selected components floats' : 'the selected component a float') + ': it waits for the note it belongs to' : 'Floats — ' + (flN ? 'the ' + flN + ' waiting come up over this note; drag one in' : 'none waiting; select a component to make it one'), cls: 'lab-float',
          run: function () { if (flSel.length) FLOATS.mark(flSel); else FLOATS.open({ pane: pane }); } });
      }
      /* V4.93 (Gabe: "Include a capture image in quick cast that routes to the device's camera to take a picture, and logs it into the
         note you were in as a 1x1 image panel") — Photo, after Float: the app's camera (CAMERA, 14fh) */
      if (typeof CAMERA !== 'undefined' && CAMERA.on()) items.push({ icon: pic('camera'), label: 'Photo — take a picture with this device’s camera; it goes into this note as a 1×1 image panel', cls: 'lab-photo', run: function () { CAMERA.take(d, pane); } });
      /* V4.9 (Gabe) — Label: Float and Reference behind one button, third after Pull in and Flag. Docked as a row, its two
         open beside it, in the row; in the fan they open outwards from it. A label picked is in hand (the app's LABELS):
         the cursor is its symbol, a click on a component labels it (Ctrl keeps it); the button stays lit meanwhile */
      var LK = typeof LABELS !== 'undefined' && LABELS.kinds ? LABELS.kinds() : [];
      if (LK.length) {
        items.push({ icon: pic('tag'), label: LABELS.armed ? 'Label — ' + LABELS.name(LABELS.armed) + ' in hand: click a component (tap here or Esc to put it down)' : 'Label — a float or a reference, by clicking components', sel: !!(LP.lbl || LABELS.armed), keep: true, cls: 'lab-lbl',
          run: function () { if (LABELS.armed) { LABELS.disarm(); LP.lbl = false; } else LP.lbl = !LP.lbl; } });
        if (LP.lbl) LK.forEach(function (k, j) {
          items.push({ icon: k.icon, label: k.name + ' — the cursor becomes the ' + (k.id === 'float' ? 'cloud' : 'golden tag') + '; click a component to make it ' + (k.id === 'float' ? 'a float' : 'a reference') + (LABELS.opt('keep', true) !== false ? ' (hold Ctrl to label several)' : ''),
            sub: true, subIdx: j, subN: LK.length, cls: 'lab-lbl-' + k.id, sel: LABELS.armed === k.id, run: function () { LP.lbl = false; LABELS.arm(k.id); } }); });
      }
      /* V4.33 (Gabe) — Freewrite, after Label: a blank page over the whole app for typing and the voice, turned into
         components (the app's FREEW, 14j-freewrite.js; its icon is the app's) */
      if (typeof FREEW !== 'undefined' && FREEW.on()) items.push({ icon: FREEW.ICON, label: 'Freewrite — a blank page for typing and your voice; it becomes components', cls: 'lab-fw', run: function () { FREEW.open(d, { pane: pane }); } });
      qcRows(d).forEach(function (x) { var lab = typeof x.label === 'function' ? x.label(d) : x.label;
        items.push({ icon: INS_PICS[x.id] && PILL_ICONS[INS_PICS[x.id]] ? pic(INS_PICS[x.id]) : '<span class="lab-insic">' + esc(x.icon || '•') + '</span>', label: lab + (x.sub ? ' — ' + x.sub : ''), run: function () { x.run(d, centerAt(pane), pane); } }); });
      items.push({ icon: pic('ellipsis-horizontal'), label: 'Everything that can go in this note — the bolt on a row puts it in your Quick cast', run: function (el) { INSERT.menu(pane, el); } });
    } else if (name === 'tools') {
      var s = TIMER.activeFor(d.id);
      items.push({ icon: pic(!s ? 'clock' : s.state === 'running' ? 'pause' : 'play'), label: !s ? 'Start this note’s timer' : s.state === 'running' ? 'Pause the timer' : 'Resume the timer', sel: !!s, keep: true,
        run: function () { var cur = TIMER.activeFor(d.id); if (!cur) { if (typeof TCMP !== 'undefined' && TCMP.start) TCMP.start(d.id); else TIMER.start(d.id); } else if (cur.state === 'running') TIMER.pause(cur); else TIMER.resume(cur); paintAll(); } });
      if (typeof HEAD !== 'undefined') items.push({ icon: pic('bolt'), label: s ? 'Add a head start to the timer…' : 'Start the timer with a head start…', run: function () { var cur = TIMER.activeFor(d.id); if (cur) HEAD.add(cur); else HEAD.start(d.id); } });
      items.push({ icon: pic('calculator'), label: 'A calculator in this note', run: function () { CALC.open(pane); } });
      items.push({ icon: pic('variable'), label: 'An equation — new, or a registered one', run: function (el) { var r = el.getBoundingClientRect(); EQ.newMenu(pane, { clientX: r.left, clientY: r.top, currentTarget: el, target: el, preventDefault: function () {}, stopPropagation: function () {} }); } });
      if (typeof SPLITBTN !== 'undefined') items.push({ icon: pic('split'), label: 'Split — side by side, or a quadrant', run: function (el) { var r = el.getBoundingClientRect(); SPLITBTN.menu(pane, { clientX: r.left, clientY: r.bottom, currentTarget: el, target: el, preventDefault: function () {}, stopPropagation: function () {} }); } });
      items.push({ icon: pic('maximize-2'), label: document.fullscreenElement ? 'Leave full screen' : 'Full screen', run: function () { App.toggleFocus(); } });   // V3.992: the maximise sign of pages and PDFs (⤢), no Focus mode wording
      if (Object.keys(LP.pos).length || Object.keys(LP.orient).length || Object.keys(LP.port.pos).length || Object.keys(LP.docked).some(function (k) { return LP.docked[k]; })) items.push({ icon: pic('home'), label: 'Put the pills back in their places (and fold the docked rows)',
        run: function () { LP.pos = {}; LP.docked = {}; LP.orient = {}; LP.port = { pos: {}, orient: {} }; layoutSave(); paintAll(); } });
    } else if (name === 'view') {
      items.push({ icon: pic('plus'), label: 'Zoom in', keep: true, run: function () { zoomBy(pane, 1.25); } });
      items.push({ icon: '<b class="lab-100">1:1</b>', label: '100 %', keep: true, run: function () { zoom100(pane); } });
      items.push({ icon: pic('minus'), label: 'Zoom out', keep: true, run: function () { zoomBy(pane, 0.8); } });
      items.push({ icon: pic('arrows-pointing-out'), label: 'Fit everything on the screen', run: function () { fitAll(pane); } });
      /* V4.21 (Gabe: "Add a Rotate button to the Zoom pill, flipping the entire app by 90 degrees clockwise") — the app's ROTATE
         (13zzz): each tap turns the whole app 90° clockwise more, the fourth puts it upright; the wheel stays open for the next */
      if (typeof ROTATE !== 'undefined' && ROTATE.on()) items.push({ icon: pic('rotate-cw'), label: 'Rotate — turn the whole app 90° clockwise (' + ROTATE.name(ROTATE.stored()).toLowerCase() + ' now; Esc three times puts it upright)', keep: true,
        run: function () { ROTATE.turn(); paintAll(); } });
    }
    return items;
  }
  function insLabels(d) { var m = {}; INSERTS.forEach(function (x) { var l = typeof x.label === 'function' ? (d ? x.label(d) : '') : x.label; if (l) m[l] = x.id; }); return m; }
  function insIcon(el, id) { var n = INS_PICS[id]; if (el && n && PILL_ICONS[n] && !el.querySelector('svg')) el.innerHTML = pic(n); }
  function qcDecorate(pop, d) {
    var byLabel = insLabels(d);
    var stop = function (e) { e.stopPropagation(); };
    var pin = function (id) {
      var on = LP.qc.indexOf(id) >= 0, b = h('button.lab-qc-pin' + (on ? '.on' : ''), { type: 'button', 'data-qc': id, title: on ? 'In your Quick cast — tap to take it out' : 'Put it in your Quick cast',
        on: { pointerdown: stop, mousedown: stop, click: function (e) { e.stopPropagation(); e.preventDefault(); var now = qcToggle(id); b.classList.toggle('on', now); b.title = now ? 'In your Quick cast — tap to take it out' : 'Put it in your Quick cast'; } } });
      b.innerHTML = pic('bolt'); return b;
    };
    var paint = function () { $$('.insrow', pop).forEach(function (row) { var t = $('b', row), id = t && byLabel[t.textContent]; if (!id) return; insIcon($('.insic', row), id); if (!$('.lab-qc-pin', row)) row.append(pin(id)); }); };
    paint(); new MutationObserver(paint).observe(pop, { childList: true, subtree: true });
    var hd = $('h5', pop); if (hd && !$('.lab-qc-note', pop)) { var n = h('div.lab-qc-note'); n.innerHTML = pic('bolt') + '<span>puts a row in your Quick cast (＋)</span>'; hd.after(n); }
  }
  function pillEl(name, pane, host) {
    var def = PILLS[name], docked = dockable(name) && !!LP.docked[name], rolling = docked && LP.rolling === name, open = !docked && !!(LP.open && LP.open.name === name && LP.open.doc === pane.docId);
    var C = 22;
    if (name === 'insert' && !open && !docked) LP.lbl = false;   // V4.9: the Label's two fold away with the Quick cast
    var items = open || docked ? pillItems(name, pane) : [];
    var bw = host.clientWidth || 800, bh = host.clientHeight || 600, sz = 44, pp = (portrait(host) && LP.port.pos[name]) || LP.pos[name], side = def.side, vert = def.vert || 'up', style = null, at = def.at(bw, bh);   // V4.35
    if (pp && isFinite(+pp.fx) && isFinite(+pp.fy)) {
      var left = Math.round(Math.max(0, Math.min(bw - sz, pp.fx * bw - sz / 2))), top = Math.round(Math.max(0, Math.min(bh - sz, pp.fy * bh - sz / 2)));
      style = { left: left + 'px', top: top + 'px', right: 'auto', bottom: 'auto' }; at = [left + sz / 2, top + sz / 2];
      side = name === 'insert' && Math.abs(at[0] - bw / 2) < bw / 6 ? 'center' : at[0] > bw / 2 ? 'right' : 'left'; vert = at[1] < Math.min(bh / 2, 240) ? 'down' : 'up';
    }
    var orient = (portrait(host) && LP.port.orient[name]) || LP.orient[name] || def.orient;   // V3.941; V4.35 portrait's own
    var hm = handNow(), face;
    if (name === 'hand') face = pic(hm === 'zoom' ? 'magnifying-glass' : hm === 'move' ? 'hand' : hm === 'hl' ? 'highlighter' : hm === 'lasso' ? 'lasso' : 'pencil');
    else if (name === 'view') face = '<span class="lab-pill-glyph">' + def.icon + '</span>';
    else face = '<span class="lab-pill-glyph">' + def.icon + '</span>';
    var b = h('button.lab-pill-btn', { type: 'button', title: def.label + ' (drag to move)', 'aria-label': def.label, 'aria-expanded': String(!!open) });
    b.innerHTML = face + (name === 'hand' && /^(pen|hl|eraser)$/.test(hm) ? '<span class="lab-pill-dot' + (hm === 'hl' ? ' hl' : '') + (hm === 'eraser' ? ' er' : '') + '" style="background:' + (hm === 'eraser' ? '#fff' : INK.swatch(INK.COLORS[INK.color])) + '"></span>' : '')
      + (name === 'view' ? '<span class="lab-pill-pct">' + Math.round((pane.paper ? pane.paper.view.z : 1) * 100) + '%</span>' : '')
      + (name === 'tools' && TIMER.activeFor(pane.docId) ? '<span class="lab-pill-live"></span>' : '')
      + (name === 'insert' && typeof LABELS !== 'undefined' && LABELS.armed ? '<span class="lab-pill-lbl">' + LABELS.svg(LABELS.armed) + '</span>' : '');   // V4.9 — a label in hand
    var cap = h('span.lab-fan-cap');
    /* V4.9 — the Quick cast's Label opens its two (sub items) without moving the rest of the wheel: they are left out of the
       count, so every other item keeps its place. Docked (a row), they open LATERALLY: beside Label on its far side from
       the pill, and whatever lies beyond it on that line moves along by two to make room (where the strip has no room
       for that, they stand out from Label across the row). In the fan they open OUTWARDS: further along Label's ray,
       either side of it */
    var mainN = items.filter(function (it) { return !it.sub; }).length, ri = 0, fi = 0;
    var rows = items.map(function (it) { return it.sub ? null : rowPos(name, ri++, mainN, side, vert, bw, bh, orient, at[0], at[1]); });
    var fanP = items.map(function (it) { return it.sub ? null : fanPos(fi++, mainN, side, vert); });
    items.forEach(function (it, i) {
      if (!it.sub || it.subIdx) return; var j = i - 1; while (j >= 0 && items[j].sub) j--; var n = it.subN, s, q = rows[j];
      if (q) {
        var v = orient === 'v', dx = v ? 0 : (q.x < 0 ? -1 : 1), dy = v ? (q.y < 0 ? -1 : 1) : 0, G = DOCK_GAP, moved = rows.slice();
        rows.forEach(function (p, k) { if (p && k !== j && (v ? p.x === q.x && (p.y - q.y) * dy > 0 : p.y === q.y && (p.x - q.x) * dx > 0)) moved[k] = { x: p.x + dx * n * G, y: p.y + dy * n * G }; });
        for (s = 0; s < n; s++) moved[i + s] = { x: q.x + dx * (s + 1) * G, y: q.y + dy * (s + 1) * G };
        var fits = moved.every(function (p) { return !p || (v ? at[1] + p.y > 20 && at[1] + p.y < bh - 20 : at[0] + p.x > 20 && at[0] + p.x < bw - 20); });
        if (fits) rows = moved;
        else {   // no room along the line (a phone): the nearest free places round Label — its far side first, then away from the edge
          var ox = v ? (at[0] > bw / 2 ? -1 : 1) : dx, oy = v ? dy : (vert === 'down' ? 1 : -1), got = [], cand = [];
          var taken = rows.filter(function (p, k) { return p && !items[k].sub; }).concat([{ x: 0, y: 0 }]);
          for (var ca = -6; ca <= 6; ca++) for (var cb = -6; cb <= 6; cb++) if (ca || cb) cand.push({ x: q.x + ca * G, y: q.y + cb * G, d: Math.hypot(ca, cb * 1.05) - (ca * ox > 0 ? .02 : 0) - (cb * oy > 0 ? .01 : 0) });
          var free = cand.filter(function (c) { return at[0] + c.x > 20 && at[0] + c.x < bw - 20 && at[1] + c.y > 20 && at[1] + c.y < bh - 20
            && !taken.some(function (p) { return Math.abs(p.x - c.x) < 30 && Math.abs(p.y - c.y) < 30; }); });
          for (s = 0; s < n && free.length; s++) {   // the first nearest Label, each next one beside the one before (a pair, not scattered)
            var prev = got[s - 1], bi = 0;
            free.forEach(function (c, k) { var sc = prev ? Math.hypot(c.x - prev.x, c.y - prev.y) / G + c.d * .5 : c.d, sb = prev ? Math.hypot(free[bi].x - prev.x, free[bi].y - prev.y) / G + free[bi].d * .5 : free[bi].d; if (sc < sb) bi = k; });
            got.push({ x: free[bi].x, y: free[bi].y }); free.splice(bi, 1);
          }
          for (s = 0; s < n; s++) rows[i + s] = got[s] || { x: q.x, y: q.y + oy * (s + 1) * G };
        }
      }
      /* outwards along Label's ray, as near as the wheel's other rings allow: never on one of its items, never off the canvas
         (the two keep about one item's width between them at any distance) */
      var f = fanP[j] || { x: 0, y: -84 }, L = Math.hypot(f.x, f.y) || 1, a0 = Math.atan2(f.y, f.x), best = null, first = null;
      for (var R = L + 58; R <= L + 280 && !best; R += 14) [1, 0.8, 1.3].some(function (m) {
        var c = []; for (var t = 0; t < n; t++) { var a = a0 + (t - (n - 1) / 2) * 0.46 * m * (L + 58) / R; c.push({ x: Math.round(Math.cos(a) * R), y: Math.round(Math.sin(a) * R) }); }
        if (!first) first = c;
        var clear = c.every(function (p) { return at[0] + p.x > 22 && at[0] + p.x < bw - 22 && at[1] + p.y > 22 && at[1] + p.y < bh - 22
          && fanP.every(function (q, k) { return !q || items[k].sub || Math.hypot(q.x - p.x, q.y - p.y) >= 44; }); });
        if (clear) best = c; return clear;
      });
      for (s = 0; s < n; s++) fanP[i + s] = (best || first)[s];
    });
    /* V4.9 — a repaint of a wheel or row already showing does not pop it again: what moved glides from where it stood,
       and the Label's two grow out of Label (outwards in the fan, along the row docked) */
    var oldBox = $(':scope > .lab-pills', host), oldPill = oldBox && oldBox.querySelector('.lab-pill-' + name + '.fanned'), was = {};
    var still = !!(oldPill && (open || docked) && !rolling && oldPill.classList.contains('docked') === docked);
    if (still) [].forEach.call(oldPill.querySelectorAll('.lab-fan-item[data-k]'), function (el) { was[el.getAttribute('data-k')] = [el.style.getPropertyValue('--tx'), el.style.getPropertyValue('--ty')]; });
    var fan = h('div.lab-fan', items.map(function (it, i) {
      var p = (docked && !rolling ? rows[i] : fanP[i]) || { x: 0, y: 0 }, st = { '--tx': p.x + 'px', '--ty': p.y + 'px', '--d': (i * (rolling ? 34 : 14)) + 'ms' };
      var el = h('button.lab-fan-item' + (it.sel ? '.sel' : '') + (it.mode ? '.mode' : '') + (it.sub ? '.lab-sub' : '') + (it.cls ? '.' + it.cls : ''), { type: 'button', title: it.label, 'aria-label': it.label, 'data-k': it.cls || it.label, style: st,
        on: { pointerenter: function () { cap.textContent = it.label; }, pointerleave: function () { cap.textContent = ''; },
          click: function (e) { e.stopPropagation(); try { it.run(el); } catch (x) { warn('pill', x); } if (!it.keep && !docked) { LP.open = null; } paintAll(); } } });
      if (it.dot) el.innerHTML = '<span class="lab-fan-dot' + (it.hl ? ' hl' : '') + '" style="background:' + it.dot + '"></span>';
      else if (it.bar) el.innerHTML = '<span class="lab-fan-bar" style="height:' + it.bar + 'px"></span>';
      else if (it.eraser) el.innerHTML = '<span class="lab-fan-eraser"></span>';
      else el.innerHTML = it.icon;
      return el;
    }), open || docked ? cap : null);
    var rail = null;
    if (docked && items.length) {   // the strip behind a docked row
      var x0 = 0, x1 = 0, y0 = 0, y1 = 0;   // the pill's own spot too
      rows.forEach(function (q) { if (!q) return; x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); });
      rail = h('div.lab-dock-rail', { style: { left: (C + x0 - 25) + 'px', top: (C + y0 - 25) + 'px', width: (x1 - x0 + 50) + 'px', height: (y1 - y0 + 50) + 'px' } });
    }
    var pill = h('div.lab-pill.lab-pill-' + name + (open ? '.open' : '') + (open && items.some(function (it) { return it.sub; }) ? '.lbl-open' : '') + (docked ? '.docked.fanned' : '') + (rolling ? '.rolling' : '') + (name === 'hand' && /^(zoom|move|lasso|eraser)$/.test(hm) ? '.on' : ''),
      { 'data-pill': name, 'data-side': side, 'data-vert': vert, 'data-orient': orient, style: style || {}, title: docked ? '' : null }, rail, b, fan);
    if (docked) b.setAttribute('title', def.label + ' — docked as a ' + (orient === 'v' ? 'column' : 'row') + ' (against a side it stands, against the top or bottom it lies); tap to fold it back into the wheel (drag to move)');
    bindPill(pill, b, name, pane, host);
    if (still) {
      pill.classList.add('fanned'); var glide = [], els = fan.querySelectorAll('.lab-fan-item');
      [].forEach.call(els, function (el, i) {
        var o = was[el.getAttribute('data-k')], tx = el.style.getPropertyValue('--tx'), ty = el.style.getPropertyValue('--ty'), p0 = null;
        if (o) { if (o[0] !== tx || o[1] !== ty) p0 = o; }
        else if (items[i] && items[i].sub) { var j = i - 1; while (j >= 0 && items[j].sub) j--; if (j >= 0 && els[j]) { p0 = [els[j].style.getPropertyValue('--tx'), els[j].style.getPropertyValue('--ty')]; el.classList.add('lab-from'); } }
        if (p0) { glide.push([el, tx, ty]); el.style.setProperty('--tx', p0[0]); el.style.setProperty('--ty', p0[1]); el.classList.add('lab-glide'); }
      });
      if (glide.length) requestAnimationFrame(function () { requestAnimationFrame(function () { glide.forEach(function (g) { g[0].classList.remove('lab-from'); g[0].style.setProperty('--tx', g[1]); g[0].style.setProperty('--ty', g[2]); }); }); });
    } else if (open) requestAnimationFrame(function () { pill.classList.add('fanned'); });
    if (rolling) {   // the fan rolls into its row: the items travel from their fan places to the strip's
      LP.rolling = null;
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        [].forEach.call(fan.querySelectorAll('.lab-fan-item'), function (el, i) { if (rows[i]) { el.style.setProperty('--tx', rows[i].x + 'px'); el.style.setProperty('--ty', rows[i].y + 'px'); } });
        pill.classList.add('rolled'); setTimeout(function () { pill.classList.remove('rolling'); }, 900);
      }); });
    }
    return pill;
  }
  function bindPill(pill, b, name, pane, host) {
    b.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.stopPropagation();
      var r = host.getBoundingClientRect(), pr = pill.getBoundingClientRect(), ox = e.clientX - pr.left, oy = e.clientY - pr.top, sx = e.clientX, sy = e.clientY, dragging = false;
      try { b.setPointerCapture(e.pointerId); } catch (x) {}
      function mv(ev) {
        if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        dragging = true; pill.classList.add('dragging');
        pill.style.left = Math.max(0, Math.min(r.width - pr.width, ev.clientX - r.left - ox)) + 'px'; pill.style.top = Math.max(0, Math.min(r.height - pr.height, ev.clientY - r.top - oy)) + 'px'; pill.style.right = 'auto'; pill.style.bottom = 'auto';
      }
      function up() {
        b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); pill.classList.remove('dragging');
        if (!dragging) return;
        LP.suppress = Date.now();
        var L = parseFloat(pill.style.left) || 0, T = parseFloat(pill.style.top) || 0;
        var Y = lay(host);   // V4.35 — the portrait layout while the note is upright
        Y.pos[name] = { fx: Math.round((L + pr.width / 2) / r.width * 1000) / 1000, fy: Math.round((T + pr.height / 2) / r.height * 1000) / 1000 };
        // V3.941 — dropped against the left or right edge it docks as a column; the top or bottom, a row (a corner keeps it)
        var E = 6, side = L <= E || L + pr.width >= r.width - E, end = T <= E || T + pr.height >= r.height - E;
        if (side !== end) Y.orient[name] = side ? 'v' : 'h';
        layoutSave(); paintAll();
      }
      b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    });
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (Date.now() - LP.suppress < 400) return;
      var toggle = function () {   // keyed to the note: a re-render makes a new host
        if (dockable(name) && LP.docked[name]) { LP.open = null; return undock(name, pill); }   // V3.896 — a docked row folds back into its wheel
        LP.open = LP.open && LP.open.name === name && LP.open.doc === pane.docId ? null : { name: name, doc: pane.docId }; paintAll();
        clearTimeout(LP.dockT);   // V3.896 — a fan left open docks (LP.dockMs); V3.941 — ✎'s too
        if (LP.open && dockable(name)) { var mine = LP.open; LP.dockT = setTimeout(function () { if (LP.open === mine) dock(name); }, LP.dockMs); }
      };
      if (name !== 'hand') return toggle();
      if (LP.tap) { clearTimeout(LP.tap); LP.tap = null; LP.open = null; lastHand(); return; }   // a double tap: the last mode
      LP.tap = setTimeout(function () { LP.tap = null; toggle(); }, 230);
    });
  }
  function paintPills(pane) {
    var host = pane && pane.host; if (!host || !host.isConnected || !pane.paper || !M.doc(pane.docId)) return;
    /* V4.175 — a paper's note canvas (the app's PNOTE, 17l) shows every pill expanded in a tray below it: the same items, laid out there */
    if (pane.tray) {
      if (!host._lpTray) { host._lpTray = 1; bindZoomHand(pane, host); }
      trackHand(); host.classList.toggle('lab-hand-zoom', LP.zoom); host.classList.toggle('lab-hand-move', handNow() === 'move'); host.classList.add('lab-pilled');
      return pane.tray((LAB.simple ? ['insert', 'hand', 'view'] : ['insert', 'hand', 'tools', 'view']).map(function (n) { return { name: n, label: PILLS[n].label, items: pillItems(n, pane) }; }), paintAll);
    }
    layoutLoad();   // V3.941 — the layout another computer saved arrives with the sync
    var box = $(':scope > .lab-pills', host);
    if (!box) { box = h('div.lab-pills.nopan'); host.append(box); bindZoomHand(pane, host); }
    trackHand();
    host.classList.toggle('lab-hand-zoom', LP.zoom); host.classList.toggle('lab-hand-move', handNow() === 'move'); host.classList.add('lab-pilled');
    host.classList.toggle('lab-ro', !!pane.travel);   // V3.941 — a read-only note keeps Gabe's bar ("Back to now"); otherwise the Quick cast is it
    if (!fitHand() && ZF.el) zfitMark(null);
    box.classList.toggle('fan-open', !!(LP.open && LP.open.doc === pane.docId));
    var before = {}, shape = (host.clientWidth || 0) + 'x' + (host.clientHeight || 0), moved = host._lpShape && host._lpShape !== shape;   // V4.35
    if (moved) $$(':scope > .lab-pill', box).forEach(function (p) { before[p.dataset.pill] = [p.offsetLeft, p.offsetTop]; });   // the note's own frame (right under Rotate too)
    host._lpShape = shape;
    box.replaceChildren.apply(box, (pane.travel ? ['view'] : LAB.simple ? ['insert', 'hand', 'view'] : ['insert', 'tools', 'hand', 'view']).map(function (n) { var el = pillEl(n, pane, host); if (el && el.dataset) el.dataset.pill = n; return el; }));   // V3.983 — no ✦ in the simple notebook   // V3.899 — nothing to add to a read-only note
    if (moved && !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) $$(':scope > .lab-pill', box).forEach(function (p) {   // V4.35 — they glide to their places in the new shape
      var o = before[p.dataset.pill]; if (!o || !p.animate) return; var dx = o[0] - p.offsetLeft, dy = o[1] - p.offsetTop;
      if (Math.abs(dx) + Math.abs(dy) > 2) p.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    if (window.ResizeObserver) { if (!LP.ro) LP.ro = new ResizeObserver(debounce(paintAll, 90)); if (!host._lpRO) { host._lpRO = 1; LP.ro.observe(host); } }   // V4.35 — a turned tablet, Rotate, a narrower pane
  }
  function paintAll() { try { (App.allPanes || App.panes).call(App).forEach(paintPills); } catch (e) { warn('pills', e); } }
  LAB.paintPills = paintAll; LAB.setHand = setHand; LAB.handNow = handNow;
  /* the zoom hand: a tap zooms in ×1.5 at the point (Alt / right button: out, with the zoom-out cursor while Alt is
     held); a drag up or down zooms smoothly. Shift-tap fits the view to the component or region under the pointer
     (empty paper: the whole note); while Shift is held the edge of what it would fit lights up (.lab-zfit). The click
     that follows a zoom tap is swallowed, so a tap on a component only zooms.
     V3.904 — the move (pan) hand does the same on a Shift-click, except where Shift-click already means something: the
     text you are typing in or have selected (a PDF's words for a quote) extends its selection, a plate's wells select a
     range; a Shift-drag still pans or moves. */
  var ZOOM_SKIP = '.lab-pills,.dock,.ctools,.insp,.ink-bar,.ink-selbar,.pop,.hint,button,input,textarea,select,a';
  var MOVE_SKIP = ZOOM_SKIP + ',.wplate,math-field,.clip-layer';
  var ZF = { host: null, x: 0, y: 0, shift: false, el: null, swallow: 0 };
  function fitHand() { return LP.zoom || handNow() === 'move'; }
  function typing() { var a = document.activeElement; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT|MATH-FIELD)$/.test(a.tagName)); }
  // a Shift-click that extends a selection: inside what you are typing in, or in text that holds the selection
  function textBusy(t) {
    var a = document.activeElement; if (a && a !== document.body && (a.isContentEditable || /^(INPUT|TEXTAREA)$/.test(a.tagName)) && a.contains(t)) return true;
    var s = getSelection(), n = s && !s.isCollapsed && s.anchorNode; if (!n) return false; if (n.nodeType !== 1) n = n.parentNode;
    var z = n && n.closest && n.closest('.textLayer,[contenteditable="true"]'); return !!z && z.contains(t);
  }
  function moveBlocked(t) { return !t || !!t.closest(MOVE_SKIP) || textBusy(t); }
  // a region by its tab, else the component under the pointer, else the smallest region around the point
  function zfitTarget(host, x, y) {
    var P = host._dv && host._dv.paper; if (!P) return null;
    var hits = document.elementsFromPoint(x, y);
    if (!hits.length || !host.contains(hits[0]) || hits[0].closest(ZOOM_SKIP)) return null;
    for (var i = 0; i < hits.length; i++) {
      var rg = hits[i].closest('.region'), bx = hits[i].closest('.box');
      if (rg && rg.parentNode === P.world) return rg;
      if (bx && bx.parentNode === P.world) return bx;
    }
    var w = P.toWorld(x, y), best = null, area = Infinity;
    $$(':scope > .region', P.world).forEach(function (r) { var a = r.offsetWidth * r.offsetHeight;
      if (a && a < area && w.x >= r.offsetLeft && w.x <= r.offsetLeft + r.offsetWidth && w.y >= r.offsetTop && w.y <= r.offsetTop + r.offsetHeight) { best = r; area = a; } });
    return best;
  }
  function zfitWidth(el, z) { el.style.setProperty('--lab-zw', (2 / (z || 1)).toFixed(2) + 'px'); }   // 2 px on screen at any zoom
  function zfitMark(el) {
    if (ZF.el && ZF.el !== el) ZF.el.classList.remove('lab-zfit');
    ZF.el = el || null; if (!el) return;
    var P = ZF.host && ZF.host._dv && ZF.host._dv.paper; zfitWidth(el, P && P.view.z); el.classList.add('lab-zfit');
  }
  function zfitHover() {   // with the move hand, not while typing (a capital letter is a Shift too)
    var on = ZF.shift && ZF.host && ZF.host.isConnected && (LP.zoom || (handNow() === 'move' && !typing() && !moveBlocked(document.elementFromPoint(ZF.x, ZF.y))));
    zfitMark(on ? zfitTarget(ZF.host, ZF.x, ZF.y) : null);
  }
  /* Paper.fitTarget keeps a note's top on the screen (y ≥ pad: right for "fit everything", wrong for one thing further
     down), so a component or region is centred here instead, in the room the side pills, the tool row and the dock leave */
  var ZFIT_PAD = { side: 72, top: 64, bottom: 140, split: 100 };   // V3.896: bottom clears the Quick cast above the bar and its hint line
  LAB.zfitPad = ZFIT_PAD;
  function zfit(host, x, y) {
    var P = host._dv.paper, el = zfitTarget(host, x, y);
    if (!el) return fitAll(host._dv);
    var r = P.rect(), s = r.width < 640 ? 12 : ZFIT_PAD.side, t = host.closest('.split') ? ZFIT_PAD.split : ZFIT_PAD.top, b = ZFIT_PAD.bottom;
    var w = Math.max(1, el.offsetWidth), ht = Math.max(1, el.offsetHeight), z = clamp(Math.min((r.width - 2 * s) / w, (r.height - t - b) / ht), P.o.minZ, P.o.maxZ);
    P.animateView({ z: z, x: r.width / 2 - (el.offsetLeft + w / 2) * z, y: t + (r.height - t - b) / 2 - (el.offsetTop + ht / 2) * z });
  }
  function zfitKeys(e) {
    if (e.key !== 'Shift' && e.key !== 'Alt') return;
    ZF.shift = e.shiftKey && !e.altKey;
    $$('.canvas-host').forEach(function (x) { x.classList.toggle('lab-zoom-out', e.altKey); });
    zfitHover();
  }
  addEventListener('keydown', zfitKeys, true); addEventListener('keyup', zfitKeys, true);
  addEventListener('blur', function () { ZF.shift = false; zfitMark(null); $$('.canvas-host.lab-zoom-out').forEach(function (x) { x.classList.remove('lab-zoom-out'); }); });
  function bindZoomHand(pane, host) {
    host.addEventListener('pointerdown', function (e) {
      if (!LP.zoom) {   // the move hand: a Shift-click fits; the press still reaches the canvas, so a Shift-drag pans or moves as ever
        if (handNow() !== 'move' || !e.shiftKey || e.altKey || e.button > 0 || e.pointerType === 'pen' || moveBlocked(e.target) || !(host._dv && host._dv.paper)) return;
        e.preventDefault();   // decided before the browser puts a caret in the box or starts selecting
        var sx = e.clientX, sy = e.clientY, far = 0;
        var smv = function (ev) { far = Math.max(far, Math.abs(ev.clientX - sx), Math.abs(ev.clientY - sy)); };
        var sup = function (ev) { removeEventListener('pointermove', smv, true); removeEventListener('pointerup', sup, true); removeEventListener('pointercancel', sup, true);
          if (ev.type === 'pointerup' && far <= 4) { ZF.swallow = Date.now(); zfit(host, sx, sy); } };
        addEventListener('pointermove', smv, true); addEventListener('pointerup', sup, true); addEventListener('pointercancel', sup, true);
        return;
      }
      if (e.pointerType === 'pen' || e.target.closest(ZOOM_SKIP)) return;
      if (e.pointerType === 'touch' && typeof PALM !== 'undefined' && PALM.palm(e)) return;   // V3.941 — a palm is no zoom tap (13zf)
      var P = host._dv && host._dv.paper; if (!P) return;
      e.preventDefault(); e.stopPropagation();
      var y0 = e.clientY, x0 = e.clientX, z0 = P.view.z, moved = 0, out = e.altKey || e.button === 2, fit = e.shiftKey && !out;
      function mv(ev) { moved = Math.max(moved, Math.abs(ev.clientY - y0)); if (moved > 4) P.zoomAt(z0 * Math.exp(-(ev.clientY - y0) * 0.01), x0, y0); }
      function up() { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); ZF.swallow = Date.now();
        if (moved <= 4) { if (fit) zfit(host, x0, y0); else P.zoomAt(P.view.z * (out ? 1 / 1.5 : 1.5), x0, y0); } }
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    }, true);
    host.addEventListener('pointermove', function (e) {
      if (!fitHand() || e.pointerType === 'pen') return;
      ZF.host = host; ZF.x = e.clientX; ZF.y = e.clientY; ZF.shift = e.shiftKey && !e.altKey;
      if (LP.zoom) host.classList.toggle('lab-zoom-out', e.altKey); zfitHover();
    }, true);
    host.addEventListener('pointerleave', function () { if (ZF.host === host) { ZF.host = null; zfitMark(null); } });
    host.addEventListener('click', function (e) { if (fitHand() && Date.now() - ZF.swallow < 400 && !e.target.closest(ZOOM_SKIP)) { e.preventDefault(); e.stopPropagation(); } }, true);
    host.addEventListener('contextmenu', function (e) { if (LP.zoom && !e.target.closest('.lab-pills')) e.preventDefault(); }, true);
  }
  try {
    var oDocRender11 = DocView.render;
    DocView.render = function (docId) { var r = oDocRender11.apply(this, arguments), pane = this; requestAnimationFrame(function () { paintPills(pane); }); return r; };
    var oPaint = INK.paintBars; INK.paintBars = function () { var r = oPaint.apply(INK, arguments); paintAll(); return r; };
    /* V3.896 — the + Insert list: a bolt on each row puts it in (or takes it out of) the person's Quick cast */
    var oInsMenu = INSERT.menu;
    INSERT.menu = function (pane) {
      var r = oInsMenu.apply(this, arguments);
      try { var pops = $$('.pop'), pop = pops[pops.length - 1]; if (pop && pane) qcDecorate(pop, M.doc(pane.docId)); } catch (e) { warn('quick cast', e); }
      return r;
    };
    /* V3.898 — the wire-drop menu (drag a wire to empty paper) lists the same rows: the same icons */
    if (typeof CHAINDROP !== 'undefined') {
      var oCdOpen = CHAINDROP.open;
      CHAINDROP.open = function (pane) {
        var r = oCdOpen.apply(this, arguments);
        try {
          var list = $('.chaindrop .cd-items'), byLabel = insLabels(M.doc(pane.docId)); byLabel['Text component'] = '_text'; byLabel['A component in another note…'] = '_other';
          var paint = function () { $$('.cd-it', list).forEach(function (row) { var t = $('b', row), id = t && byLabel[t.textContent]; if (id) insIcon($('.cd-ic', row), id); }); };
          if (list) { paint(); new MutationObserver(paint).observe(list, { childList: true }); }
        } catch (e) { warn('wire-drop icons', e); }
        return r;
      };
    }
    // the zoom % under ⊕ follows every pan and zoom
    var oApply = Paper.prototype.apply;
    Paper.prototype.apply = function () { var r = oApply.apply(this, arguments); try { var host = this.el.parentNode, pct = host && host.querySelector && host.querySelector(':scope > .lab-pills .lab-pill-pct'); if (pct) pct.textContent = Math.round(this.view.z * 100) + '%'; if (ZF.el && ZF.el.parentNode === this.world) zfitWidth(ZF.el, this.view.z); } catch (e) {} return r; };
    document.addEventListener('pointerdown', function (e) { if (LP.open && !(e.target.closest && e.target.closest('.lab-pills'))) { LP.open = null; paintAll(); } }, true);
    var oTimerPaint = TIMERUI.paint; TIMERUI.paint = function () { var r = oTimerPaint.apply(TIMERUI, arguments); if (LP.open && LP.open.name === 'tools') paintAll(); return r; };
  } catch (e) { warn('pills', e); }
  try {
    var st11 = document.getElementById('lab-mode-css');
    if (st11) st11.textContent += '.lab-pills{position:absolute;inset:0;pointer-events:none;z-index:21}.lab-pill{position:absolute;width:44px;height:44px;pointer-events:auto}' +
      '.lab-pill-insert{left:calc(50% - 22px);bottom:16px}.lab-pill-tools{right:14px;top:14px}.canvas-host.lab-pilled > .ctools{display:none}' +
      '.canvas-host.lab-pilled:not(.lab-ro) > .dock{display:none}.lab-pill-insert:not(.open):not(.docked) .lab-pill-btn{background:var(--ink);color:var(--paper);border-color:var(--ink)}' +   // V3.941 — the Quick cast is the bar
      '.lab-pill-hand{right:14px;bottom:16px}.lab-pill-view{left:14px;top:14px}' +
      'body.mobile .lab-pill-insert{bottom:64px}.canvas-host.lab-pilled > .ink-bar{left:68px}' +
      '.lab-pills.fan-open .lab-pill:not(.open):not(.docked){opacity:.22;pointer-events:none}.lab-pill.open{z-index:3}' +
      '.canvas-host .insp.open ~ .lab-pills .lab-pill-tools:not([style*="left"]),.canvas-host .insp.open ~ .lab-pills .lab-pill-hand:not([style*="left"]){right:344px}' +
      '.lab-pill.docked .lab-fan-item{transform:translate(var(--tx),var(--ty)) scale(1);opacity:1;transition:none}' +
      '.lab-pill.docked.rolling .lab-fan-item{transition:transform .55s cubic-bezier(.3,.85,.25,1) var(--d,0ms),opacity .2s}' +
      '.lab-pill.docked.unrolling .lab-fan-item{transform:translate(0,0) scale(.4);opacity:0;transition:transform .26s ease-in,opacity .22s}' +
      '.lab-dock-rail{position:absolute;border-radius:26px;background:color-mix(in srgb,var(--surface) 88%,transparent);border:1px solid var(--rule-2);box-shadow:0 6px 20px -12px rgba(36,33,28,.45);pointer-events:none;opacity:1;transition:opacity .35s}' +
      '.lab-pill.docked.rolling:not(.rolled) .lab-dock-rail,.lab-pill.docked.unrolling .lab-dock-rail{opacity:0}.lab-pill.docked .lab-pill-btn{box-shadow:0 0 0 3px color-mix(in srgb,var(--teal) 26%,transparent)}' +
      '.lab-qc-pin{flex:none;margin-left:auto;width:26px;height:26px;border-radius:50%;border:1px solid transparent;background:none;color:var(--ink-4,#aaa);display:grid;place-items:center;cursor:pointer;padding:0}' +
      '.lab-qc-pin svg{width:15px;height:15px}.lab-qc-pin:hover{border-color:var(--rule-2);color:var(--ink-2)}.lab-qc-pin.on{color:var(--teal)}.lab-qc-pin.on svg{fill:currentColor}' +
      '.insic svg{width:16px;height:16px}.cd-ic svg{width:15px;height:15px;vertical-align:-3px}.opt > .insrow{flex:1 1 auto;min-width:0}.insrow > div{flex:1 1 auto;min-width:0}.insrow{display:flex;align-items:center}.lab-qc-note{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--ink-3);padding:0 10px 6px}.lab-qc-note svg{width:13px;height:13px;color:var(--teal);fill:currentColor}' +
      '.lab-pill-btn{position:relative;z-index:2;width:44px;height:44px;border-radius:50%;border:1px solid var(--rule-2);background:var(--surface);color:var(--ink);box-shadow:0 1px 2px rgba(36,33,28,.08),0 6px 18px -10px rgba(36,33,28,.45);cursor:pointer;display:grid;place-items:center;padding:0;touch-action:none;font:600 19px/1 var(--f-d,system-ui)}' +
      '.lab-pill-btn svg{width:20px;height:20px;pointer-events:none}.lab-pill-glyph{pointer-events:none}.lab-pill.open .lab-pill-btn{background:var(--ink);color:var(--paper);border-color:var(--ink)}' +
      '.lab-pill.on:not(.open) .lab-pill-btn{box-shadow:0 0 0 3px color-mix(in srgb,var(--teal) 30%,transparent)}.lab-pill.dragging .lab-pill-btn{transform:scale(1.06);box-shadow:0 10px 26px -8px rgba(36,33,28,.6)}' +
      '.lab-pill-dot{position:absolute;right:-2px;top:-2px;width:14px;height:14px;border-radius:50%;border:2px solid var(--surface);box-sizing:border-box}.lab-pill-dot.hl{opacity:.6}.lab-pill-dot.er{border-color:var(--ink-3)}' +
      '.lab-pill-pct{position:absolute;left:50%;bottom:-17px;transform:translateX(-50%);font:600 10px/16px var(--f-m,monospace);color:var(--ink-3);white-space:nowrap;pointer-events:none}' +
      '.lab-pill-live{position:absolute;right:0;top:0;width:10px;height:10px;border-radius:50%;background:var(--teal);border:2px solid var(--surface)}' +
      '.lab-fan{position:absolute;left:22px;top:22px;width:0;height:0}' +
      '.lab-fan-item{position:absolute;left:-18px;top:-18px;width:36px;height:36px;border-radius:50%;border:1px solid var(--rule-2);background:var(--surface);color:var(--ink);box-shadow:0 2px 8px -4px rgba(36,33,28,.5);display:grid;place-items:center;padding:0;cursor:pointer;font:500 15px/1 var(--f-d,system-ui);transform:translate(0,0) scale(.4);opacity:0;transition:transform .22s cubic-bezier(.2,.9,.3,1.2) var(--d,0ms),opacity .16s var(--d,0ms);touch-action:manipulation}' +
      '.lab-fan-item svg{width:17px;height:17px;pointer-events:none}.lab-pill.fanned .lab-fan-item{transform:translate(var(--tx),var(--ty)) scale(1);opacity:1}.lab-fan-item:hover{border-color:var(--ink-3)}' +
      '.lab-fan-item.sel{background:var(--ink);color:var(--paper);border-color:var(--ink)}.lab-fan-item.mode{width:38px;height:38px;left:-19px;top:-19px}' +
      /* V4.9 — the Quick cast's Label and its two (Float, Reference): the symbols in their own colours, lit while in hand */
      '.lab-fan-item.lab-sub{width:34px;height:34px;left:-17px;top:-17px;background:var(--paper);box-shadow:0 4px 12px -6px rgba(0,0,0,.35)}.lab-fan-item.lab-sub svg{width:19px;height:19px}' +
      '.lab-fan-item.lab-sub.sel{background:var(--surface);color:var(--ink);box-shadow:0 0 0 2px var(--ink)}' +
      '.lab-fan-item.lab-lbl-float{border-color:color-mix(in srgb,var(--float,#93B4F4) 60%,var(--rule-2))}.lab-fan-item.lab-lbl-reference{border-color:color-mix(in srgb,var(--gold,#C9A227) 60%,var(--rule-2))}' +
      'body[data-lbl] .lab-fan-item.lab-lbl.sel{box-shadow:0 0 0 3px color-mix(in srgb,var(--teal) 40%,transparent)}' +
      '.lab-pill.lbl-open .lab-fan-item:not(.lab-sub):not(.lab-lbl){opacity:.32;transition:opacity .2s}.lab-pill.lbl-open .lab-fan-item.lab-sub{z-index:2}' +
      '.lab-pill .lab-fan-item.lab-glide{transition:transform .28s cubic-bezier(.2,.9,.3,1.12),opacity .2s !important}.lab-pill .lab-fan-item.lab-from{transform:translate(var(--tx),var(--ty)) scale(.4) !important;opacity:0 !important}' +
      '.lab-pill-lbl{position:absolute;right:-5px;top:-5px;width:20px;height:20px;border-radius:50%;background:var(--surface);border:1px solid var(--rule-2);display:grid;place-items:center;box-shadow:0 2px 6px -3px rgba(0,0,0,.4)}.lab-pill-lbl svg{width:14px;height:14px}' +
      '.lab-fan-dot{width:18px;height:18px;border-radius:50%;display:block;border:1px solid rgba(0,0,0,.15)}.lab-fan-dot.hl{opacity:.55}.lab-fan-item.sel .lab-fan-dot{box-shadow:0 0 0 2px var(--paper)}' +
      '.lab-fan-bar{display:block;width:20px;border-radius:3px;background:currentColor}.lab-fan-eraser{display:block;width:16px;height:16px;border-radius:50%;border:1.5px solid currentColor}' +
      '.lab-insic{font-size:16px;line-height:1}.lab-100{font:700 10px/1 var(--f-m,monospace)}' +
      '.lab-pr{font:700 12px/1 var(--f-m,monospace)}' +
      '.lab-fan-cap{position:absolute;left:30px;top:-60px;white-space:nowrap;font:500 11px/18px var(--f-d,system-ui);color:var(--ink-2);background:var(--surface);border:1px solid var(--rule-2);border-radius:999px;padding:0 8px;pointer-events:none}' +
      '.lab-fan-cap:empty{display:none}.lab-pill[data-side="right"] .lab-fan-cap{left:auto;right:30px}.lab-pill[data-vert="down"] .lab-fan-cap{top:30px}' +
      '.canvas-host.lab-hand-zoom .paper{cursor:zoom-in}.canvas-host.lab-hand-zoom.lab-zoom-out .paper{cursor:zoom-out}' +
      '.box.lab-zfit,.region.lab-zfit{outline:var(--lab-zw,2px) solid var(--teal);outline-offset:var(--lab-zw,2px)}.region.lab-zfit{border-color:var(--rg)}' +
      '';
  } catch (e) { warn('css 11', e); }

  /* ---- 12. The one recorder in a note (V3.884, R1 of CodeLog/ClaudesPlan/V3.884_one_recorder_program.md) ----
     Gabe's Recording component (13zn) gains what RM's board recorder has, on the web: the audio goes to the lab's
     cloud a part a minute while it records (api/rec/part — a closed tab loses at most a minute, and a recording
     may run past the 30 MB single-file cap), joined at Stop (api/rec/compose); an interrupted one is recovered from
     its parts. Marks gain kinds (important · question · decision · to do, rm/js/recorder-core.js) and sections, in
     Gabe's own `marks` list (his ◆ bookmarks read as important). Ink drawn in the note while it records is stamped
     with its moment (stroke.rt = [recId, t0, t1], audio seconds) for the replay. His desktop keeps its own recorder
     and Whisper. V3.887 — speech to text each person's own way (rm/js/speech-to-text.js, chosen in RM Settings → Speech
     to text: free on the device, or their own OpenAI / Google key, never the lab's): a saved recording shows
     Transcribe with its likely cost, and the lines land in Gabe's transcript (REC.apply), as his desktop's do. */
  var LR = { cur: null, timer: null, penT0: null, sent: [], stamped: 0 };
  LAB.recorder = LR;
  function rcore() { return window.RECORDER_CORE || null; }
  try { if (!window.RECORDER_CORE) { var rcs = document.createElement('script'); rcs.src = '/rm/js/recorder-core.js?v=' + encodeURIComponent(LAB.version); document.head.appendChild(rcs); } } catch (e) { warn('recorder core', e); }
  try { if (!window.STT) { var sts = document.createElement('script'); sts.src = '/rm/js/speech-to-text.js?v=' + encodeURIComponent(LAB.version); sts.onload = function () { try { changed(); } catch (e) {} }; document.head.appendChild(sts); } } catch (e) { warn('speech to text', e); }
  function partsStart(a) {
    if (!a || (LR.cur && LR.cur.id === a.id)) return;
    LR.cur = { id: a.id, n: 0, sent: 0, ext: a.ext || 'webm', mime: a.mime || 'audio/webm', q: Promise.resolve(), a: a, failed: 0 };
    clearInterval(LR.timer); LR.timer = setInterval(function () { sendPart(); }, (rcore() && rcore().PART_MS) || 60000);
  }
  /** The audio recorded since the last part, as the next part (one at a time, in order). */
  function sendPart() {
    var P = LR.cur; if (!P) return Promise.resolve(false);
    P.q = P.q.then(async function () {
      var chunks = P.a.chunks || [], end = chunks.length; if (end <= P.sent) return true;
      var blob = new Blob(chunks.slice(P.sent, end), { type: P.mime });
      try {
        var r = await fetch('api/rec/part?rid=' + encodeURIComponent(P.id) + '&n=' + P.n + '&ext=' + encodeURIComponent(P.ext), { method: 'POST', body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
        var j = r.ok ? await r.json() : null; if (!j || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
        P.sent = end; P.n++; LR.sent.push({ id: P.id, n: P.n - 1, bytes: blob.size });
        REC.put(P.id, function (rr) { rr.parts = P.n; rr.partsExt = P.ext; });
        return true;
      } catch (e) { P.failed++; warn('recording part', e); return false; }
    });
    return P.q;
  }
  async function composeParts(id, name, ext) {
    try {
      var r = await fetch('api/rec/compose?rid=' + encodeURIComponent(id) + '&ext=' + encodeURIComponent(ext) + '&name=' + encodeURIComponent(name), { method: 'POST' });
      var j = r.ok ? await r.json() : null; return j && j.ok ? j : null;
    } catch (e) { warn('recording compose', e); return null; }
  }
  function savedFromParts(id, j) {
    REC.put(id, function (rr) { rr.state = 'queued'; rr.file = j.file; rr.path = j.path; rr.bytes = j.bytes; rr.local = false; rr.parts = 0; });
    try { DB.del('blobs', 'rec:' + id); } catch (e) {}
    toast('Recording saved · recordings/' + j.file, 3500); REC.watch(id);
  }
  try {
    var oRecStart = REC.start;
    REC.start = async function (b) { var r = await oRecStart.apply(REC, arguments); try { if (REC.active && b && REC.active.id === b.id) partsStart(REC.active); } catch (e) { warn('recording parts', e); } return r; };
    var oRecUpload = REC.upload;
    REC.upload = async function (id, blob) {
      var P = LR.cur;
      if (!P || P.id !== id) return oRecUpload.apply(REC, arguments);
      clearInterval(LR.timer); LR.timer = null;
      if (!P.n) { LR.cur = null; return oRecUpload.apply(REC, arguments); }      // under a minute: one file, as before
      await sendPart(); LR.cur = null;                                              // the last part
      var b = M.block(id), j = P.sent >= (P.a.chunks || []).length ? await composeParts(id, b ? REC.fileBase(b) : 'recording', P.ext) : null;
      if (!j) return oRecUpload.apply(REC, arguments);                              // the whole file, or kept on this device, as before
      savedFromParts(id, j); return true;
    };
  } catch (e) { warn('recording upload', e); }
  /** An interrupted recording (a closed tab, a crash): what reached the cloud becomes the recording. */
  async function recoverParts(id) {
    var b = M.block(id); if (!b) return null; var r = REC.r(b);
    var j = await composeParts(id, REC.fileBase(b), r.partsExt || r.ext || 'webm');
    if (!j) { toast('Nothing could be recovered for this recording'); return null; }
    REC.put(id, function (rr) { rr.paused = false; rr.dur = rr.dur || (rr.parts || 0) * 60; });
    savedFromParts(id, j); changed(); return j;
  }
  LAB.sendPart = sendPart; LAB.recoverParts = recoverParts;

  /* marks: Gabe's ◆ drops one (Alt+M), plain. V3.886 (Alex: "simple up front, then customize later") — what it is
     (a question, a decision, a to-do; how long it lasts) is changed on the bookmark once it is in: its glyph in the
     list opens the choices */
  function recNow(id) { var a = REC.active; if (a && a.id === id) return REC.elapsed(); if (REC.player && REC.player.id === id) return REC.player.audio.currentTime; return null; }
  function setMark(id, fn) { var C = rcore(); if (!C) return; REC.put(id, function (r) { r.marks = fn(C, r.marks || []); }); changed(); }
  function markMenu(id, mid, ev) {
    var C = rcore(), m = (REC.r(M.block(id)).marks || []).filter(function (x) { return x.id === mid; })[0]; if (!C || !m) return;
    var t = recNow(id), span = typeof m.end === 'number', at = ev && ev.clientX != null ? ev : { clientX: innerWidth / 2, clientY: innerHeight / 3 };
    return ctxMenu(at.clientX, at.clientY + 8, [{ head: 'This bookmark is…' }].concat(
      C.MARK_KINDS.map(function (k) { return { label: k.glyph + ' ' + k.label, sub: C.kindOf(m.kind) === k.id ? ' — now' : null, run: function () { setMark(id, function (C, ms) { return C.updateMark(ms, mid, { kind: k.id }); }); } }; }),
      ['sep', t != null && t > m.t + 1 ? { label: (span ? 'Until now' : 'Lasts until now') + ' (' + C.mmss(t) + ')', run: function () { setMark(id, function (C, ms) { return C.spanTo(ms, mid, t); }); } }
        : { label: 'Lasts until…', sub: ' — play to where it ends, then choose this', disabled: true },
      span ? { label: 'Just the moment', run: function () { setMark(id, function (C, ms) { return C.spanTo(ms, mid, null); }); } } : null]));
  }
  LAB.markMenu = markMenu;

  /* V3.887 — Transcribe, the person's own way, with its likely cost on the button */
  var STTRUN = {}, STTERR = {};
  LAB.stt = { running: STTRUN, errors: STTERR };
  async function recBlob(b) {
    var s = REC.src(b); if (!s) throw new Error('This recording isn’t on this device or in the lab’s cloud yet.');
    if (typeof s !== 'string') return s;
    var res = await fetch(s); if (!res.ok) throw new Error('Couldn’t load the recording (' + res.status + ').');
    var bl = await res.blob(); REC.blobs.set(b.id, bl); return bl;
  }
  function paintStt(id) {
    var b = M.block(id); if (!b) return;
    [].forEach.call(document.querySelectorAll('.box[data-id="' + id + '"] .lab-rc-stt'), function (el) { el.replaceWith(sttEl(b)); });
  }
  async function transcribeRec(id) {
    var b = M.block(id); if (!b || STTRUN[id] || !window.STT) return;
    var ctl = new AbortController(); delete STTERR[id];
    STTRUN[id] = { text: 'Getting the recording…', frac: 0, ctl: ctl }; paintStt(id);
    try {
      var blob = await recBlob(b);
      var out = await STT.transcribe(blob, { ext: REC.r(b).ext, signal: ctl.signal, onProgress: function (t, f) { if (STTRUN[id]) { STTRUN[id].text = t; STTRUN[id].frac = f; paintStt(id); } } });
      delete STTRUN[id];
      if (!out.segs.length) { STTERR[id] = 'No speech was found in this recording.'; paintStt(id); return out; }
      REC.put(id, function (r) { r.stt = { provider: out.provider, model: out.model, at: new Date().toISOString() }; });
      REC.apply(id, { segs: out.segs, lang: out.lang });
      return out;
    } catch (e) {
      delete STTRUN[id]; STTERR[id] = ctl.signal.aborted ? 'Stopped. Nothing was kept.' : (e && e.message) || String(e); paintStt(id); return null;
    }
  }
  LAB.transcribe = transcribeRec;
  function sttEl(b) {
    var r = REC.r(b), id = b.id, run = STTRUN[id], S = window.STT;
    var stop = function (e) { e.stopPropagation(); };
    if (run) return h('div.lab-rc-stt.nopan', h('span', run.text), h('div.rc-pbar', h('i', { style: { width: Math.max(2, Math.round(100 * (run.frac || 0))) + '%' } })),
      h('button.btn.xs', { on: { pointerdown: stop, click: function (e) { e.stopPropagation(); run.ctl.abort(); } } }, 'Stop'));
    if (!S) return h('div.lab-rc-stt');
    var st = S.ready(), err = STTERR[id];
    var setup = h('button.btn.xs', { title: 'Settings → Speech to text, on the lab site', on: { pointerdown: stop, click: function (e) { e.stopPropagation(); openRM('/rm/pages/settings.html?tab=speech'); } } }, 'Set up speech to text ↗');
    if (!st.ok) return h('div.lab-rc-stt.nopan', err ? h('span.lab-rc-err', err + ' ') : null, setup,
      h('span.tiny.muted', st.why === 'key' ? ' Add your ' + S.PROVIDERS[st.provider].name + ' key there.' : ' Free on your device, or your own OpenAI or Google key.'));
    var cost = S.estimate(r.dur || 0, st.provider), P = S.PROVIDERS[st.provider];
    var label = st.provider === 'device' ? 'Transcribe on this device — free' : 'Transcribe — ' + (/^under/.test(cost.text) ? '' : 'about ') + cost.text;
    return h('div.lab-rc-stt.nopan', err ? h('span.lab-rc-err', err + ' ') : null,
      h('button.btn.xs.pri', { title: P.name + (st.provider === 'device' ? '' : ', billed to ' + P.who), on: { pointerdown: stop, click: function (e) { e.stopPropagation(); transcribeRec(id); } } }, err ? 'Try again' : label),
      h('span.tiny.muted', ' ' + (st.provider === 'device' ? 'Whisper in this browser; it can take a while.' : (r.dur ? C_mmss(r.dur) + ' with ' + P.name + ', billed to ' + P.who + '.' : 'with ' + P.name + ', billed to ' + P.who + '.'))));
  }
  function C_mmss(t) { var C = rcore(); return C ? C.mmss(t) : Math.round(t) + ' s'; }
  function decorateRec(el, b, ro) {
    var C = rcore(), cur = M.block(b.id) || b, r = REC.r(cur), live = !!(REC.active && REC.active.id === b.id), dur = r.dur || 0, has = r.state !== 'new' && r.state !== 'recording';
    if (!el || !el.querySelector) return;
    // the marks list says what each one is (its glyph, a word for any but the plain ◆) and its span; the glyph
    // opens the choices
    if (C) {
      var ms = r.marks || [];
      [].forEach.call(el.querySelectorAll('.rc-mk'), function (mk, i) {
        var m = ms[i]; if (!m) return; var k = C.KIND[C.kindOf(m.kind)], tb = mk.querySelector('.rc-mt'), mid = m.id;
        mk.classList.add('lab-k-' + k.id);
        if (tb) tb.textContent = C.mmss(m.t) + (m.end === null ? ' → …' : typeof m.end === 'number' ? ' → ' + C.mmss(m.end) : '');
        var txt = k.glyph + (k.id === 'important' ? '' : ' ' + k.label);
        mk.insertBefore(ro ? h('span.lab-mk-k', { title: k.label }, txt)
          : h('button.lab-mk-k', { 'data-mark': mid, title: k.label + ' — tap to say what this bookmark is', on: { pointerdown: function (e) { e.stopPropagation(); }, click: function (e) { e.stopPropagation(); markMenu(b.id, mid, e); } } }, txt), mk.firstChild);
      });
      var prog = el.querySelector('.rc-prog');
      if (prog && dur && !live) ms.filter(function (m) { return typeof m.end === 'number'; }).forEach(function (m) {
        prog.append(h('b.lab-rc-band', { style: { left: (100 * m.t / dur) + '%', width: Math.max(0.5, 100 * (m.end - m.t) / dur) + '%' }, title: C.markLabel(m) + ' · ' + C.mmss(m.t) + '–' + C.mmss(m.end) })); });
    }
    var st = el.querySelector('.rc-status');
    if (st && r.state === 'saved') {
      st.className = 'rc-status lab-rc-saved'; st.replaceChildren(h('span', 'Saved in the lab’s cloud' + (r.bytes ? ' (' + REC.kb(r.bytes) + ')' : '') + '.'));
      if (!ro && !(r.segs || []).length) st.after(sttEl(cur));
    }
    if (st && !live && (r.state === 'recording' || r.state === 'saving') && (r.parts || 0) > 0) {
      st.after(h('div.callout.lab-rc-recover', h('b.h', 'This recording was interrupted'), 'About ' + plural(r.parts, 'minute') + ' reached the lab’s cloud before it stopped. ',
        ro ? null : h('button.btn.xs.pri', { on: { click: function (e) { e.stopPropagation(); e.currentTarget.disabled = true; recoverParts(b.id); } } }, 'Recover them')));
    }
    var n = 0;
    try { INK.blocks(cur.docId).forEach(function (ib) { ((ib.ink && ib.ink.strokes) || []).forEach(function (s) { if (Array.isArray(s.rt) && s.rt[0] === b.id) n++; }); }); } catch (e) {}
    if (n) el.append(h('div.lab-rc-ink.tiny.muted', '✎ ' + plural(n, 'stroke') + ' drawn while recording — each one is timed with the voice'));
  }
  try {
    var oRecBody = WIDGETS.rec.body;
    WIDGETS.rec.body = function (b, d, pane, ro) { var el = oRecBody.apply(this, arguments); try { decorateRec(el, b, ro); } catch (e) { warn('recording card', e); } return el; };
  } catch (e) { warn('recording card', e); }

  /* ink drawn in the note while it records carries its moment */
  try {
    var oPenDown = INK.penDown;
    INK.penDown = function () { if (REC.active) LR.penT0 = REC.elapsed(); return oPenDown.apply(INK, arguments); };
    var oAddStroke = INK.addStroke;
    INK.addStroke = function (pane, s) {
      var a = REC.active, C = rcore();
      if (a && C && LR.penT0 != null && s && pane && (M.block(a.id) || {}).docId === pane.docId) { s = C.stamp(s, a.id, LR.penT0, REC.elapsed()); LR.stamped++; }
      LR.penT0 = null;
      return oAddStroke.call(INK, pane, s);
    };
  } catch (e) { warn('ink moments', e); }
  try {
    var st12 = document.getElementById('lab-mode-css');
    if (st12) st12.textContent += '.lab-mk-k{border:0;background:none;padding:0 3px 0 0;font:inherit;font-weight:600;color:var(--teal);cursor:pointer}' +
      '.rc-mk.lab-k-question .lab-mk-k{color:#B5761B}.rc-mk.lab-k-decision .lab-mk-k{color:#4A5651}.rc-mk.lab-k-todo .lab-mk-k{color:#1E5E8C}' +
      '.rc-prog{position:relative}.lab-rc-band{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--teal) 28%,transparent);border-radius:2px;pointer-events:auto}' +
      '.lab-rc-stt{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:4px 0}.lab-rc-stt .rc-pbar{flex:1 1 120px;min-width:80px}.lab-rc-err{color:var(--red,#b42318);font-size:12px}.lab-rc-recover{margin:6px 0}.lab-rc-ink{margin-top:4px}';
  } catch (e) { warn('css 12', e); }

  /* ---- 13. Lit reviews (V3.889, CodeLog/ClaudesPlan/V3.889_scientia_lit_reviews_tab.md) ----
     Alex: "a tab specifically for researching various topics. these are a canvas of notes that can be linked to one
     or more projects". A review is one of Gabe's notes (type `literature`, outside any project) carrying
     `review { topic, projectIds }`: a canvas of papers, quotes and notes on one topic. It lives in its own tab, its
     first block holds its title, topic and the projects it serves (any number), and it shows in each linked
     project's region and page — and, through the hub's notes index, on those projects' cards in RM. His desktop
     sees an ordinary literature note. */
  function isReview(d) { return !!(d && !d.deleted && d.review && typeof d.review === 'object'); }
  function reviewProjects(d) { return isReview(d) ? (d.review.projectIds || []).map(function (id) { return M.project(id); }).filter(Boolean) : []; }
  function reviews() { return DB.where('documents', isReview).sort(byModified); }
  function reviewsOf(pid) { return reviews().filter(function (d) { return (d.review.projectIds || []).indexOf(pid) >= 0; }); }
  function reviewStats(d) {
    var o = { papers: 0, quotes: 0, notes: 0 };
    try { M.liveBlocks(d.id).forEach(function (b) { if (b.kind === 'pdf') o.papers++; else if (b.quote) o.quotes++; else o.notes++; }); } catch (e) {}
    return o;
  }
  function reviewLine(d) { var st = reviewStats(d); return [plural(st.papers, 'paper'), plural(st.quotes, 'quote'), plural(st.notes, 'note')].join(' · '); }
  function newReview(pre) {
    pre = pre || {};
    var d = M.createDoc({ type: 'literature', projectId: null, themeId: null, title: pre.title || 'Literature review · ' + fmtDay(new Date()), templateId: null });
    var cur = M.doc(d.id); cur.review = { topic: pre.topic || '', projectIds: (pre.projectIds || []).filter(function (id) { return !!M.project(id); }) };
    DB.put('documents', cur); seedSig(cur);
    var f = cur.blockIds.map(M.block).filter(Boolean)[0]; DocView.pendingFocus = f ? { focus: f.id, pos: 0 } : null;
    App.go('#/doc/' + d.id);
    return cur;
  }
  function setReview(docId, patch) {
    var d = M.doc(docId); if (!isReview(d)) return; seedSig(d);
    d.review = Object.assign({}, d.review, patch); M.touchDoc(d); changed();
  }
  function linkProject(docId, pid) {
    var d = M.doc(docId), p = M.project(pid); if (!isReview(d) || !p || (d.review.projectIds || []).indexOf(pid) >= 0) return;
    setReview(docId, { projectIds: (d.review.projectIds || []).concat([pid]) }); toast('Linked to ' + p.name);
  }
  function unlinkProject(docId, pid) {
    var d = M.doc(docId), p = M.project(pid); if (!isReview(d)) return;
    setReview(docId, { projectIds: (d.review.projectIds || []).filter(function (x) { return x !== pid; }) }); toast(p ? 'No longer linked to ' + p.name : 'Unlinked');
  }
  LAB.reviews = { list: reviews, of: reviewsOf, create: newReview, set: setReview, link: linkProject, unlink: unlinkProject, isReview: isReview };

  /* the review's first block: title, topic, the projects it serves (any number), and who reads it in RM */
  function reviewFields(d) {
    var stop = function (e) { e.stopPropagation(); }, rv = d.review || {}, linked = reviewProjects(d), ids = linked.map(function (p) { return p.id; });
    var byName = function (a, b) { return String(a.name || '').localeCompare(String(b.name || '')); };
    var ps = DB.all('projects').filter(function (p) { return ids.indexOf(p.id) < 0 && !(p.rm && p.rmAssigned === false); });
    var assigned = ps.filter(function (p) { return p.rm; }).sort(function (a, b) { return rank(a) - rank(b) || byName(a, b); }), own = ps.filter(function (p) { return !p.rm; }).sort(byName);
    var opt = function (p) { return h('option', { value: p.id }, p.name); };
    var title = h('input.hin.lab-h-title', { value: d.title || '', placeholder: 'What this review is about', on: { pointerdown: stop, keydown: function (e) { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); }, change: function (e) { setTitle(d.id, e.target.value); } } });
    var topic = h('textarea.hin.lab-h-topic', { rows: 2, placeholder: 'The question this review asks', on: { pointerdown: stop, keydown: stop, change: function (e) { setReview(d.id, { topic: e.target.value.trim() }); } } });
    topic.value = rv.topic || '';
    var chips = linked.map(function (p) {
      return h('span.pill.lab-lr-chip', { 'data-project': p.id }, h('a', { href: '#/project/' + p.id, title: 'Open the project' }, p.name),
        h('button.lab-lr-x', { title: 'Unlink this project', on: { pointerdown: stop, click: function (e) { e.stopPropagation(); unlinkProject(d.id, p.id); } } }, '×'));
    });
    var add = h('select.hin.lab-h-link', { on: { pointerdown: stop, change: function (e) { var v = e.target.value; e.target.value = ''; if (v) linkProject(d.id, v); } } },
      h('option', { value: '' }, linked.length ? '+ Link another project…' : '+ Link a project…'),
      assigned.length ? h('optgroup', { label: 'Assigned to you' }, assigned.map(opt)) : null, own.length ? h('optgroup', { label: 'Your projects' }, own.map(opt)) : null);
    return h('div.hgrid.lab-hmeta.lab-hrev', { 'data-doc': d.id },
      h('label.hf', h('span', 'Title'), title), h('label.hf', h('span', 'Topic'), topic),
      h('div.hf', h('span', 'Projects'), h('div.lab-lr-links', chips, add)),
      rmLinked(d) ? h('div.hf.lab-h-share', h('span', 'Seen by'), shareEl(d.id)) : null);
  }

  /* the tab */
  function reviewCard(d) {
    var st = reviewStats(d), linked = reviewProjects(d);
    return h('div.box.dcard.lab-lrcard.nopan', { 'data-doc': d.id, on: { click: function () { App.go('#/doc/' + d.id); } } },
      h('div.row', h('span.pill', 'Lit review'), fromChip(d), d.share === 'lab' ? h('span.pill.teal', { title: 'Lab members can read it in RM' }, 'lab') : null, h('span.spacer'), h('span.mono.tiny.muted', fmtDay(d.modified)), shareBtn('review', d)),
      h('div.dn', d.title),
      d.review.topic ? h('div.lab-q', snippet(d.review.topic, 200)) : null,
      h('div.ds', [plural(st.papers, 'paper'), plural(st.quotes, 'quote'), plural(st.notes, 'note')].join(' · ')),
      h('div.lab-lr-ps', linked.length ? linked.map(function (p) { return h('a.pill' + (p.rm ? '.teal' : ''), { href: '#/project/' + p.id, title: 'Open the project', on: { click: function (e) { e.stopPropagation(); } } }, p.name); })
        : h('span.tiny.muted', 'Not linked to a project yet')));
  }
  var LRV = { filter: '' };
  LAB.reviewsView = LRV;
  VIEWS.litreviews = {
    title: true,
    render: function () {
      var all = reviews(), used = {}, f = LRV.filter && M.project(LRV.filter) ? LRV.filter : '';
      all.forEach(function (d) { reviewProjects(d).forEach(function (p) { used[p.id] = p; }); });
      var list = f ? all.filter(function (d) { return (d.review.projectIds || []).indexOf(f) >= 0; }) : all, ups = Object.keys(used).map(function (k) { return used[k]; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      App.setTitle('Lit reviews', [h('span', plural(all.length, 'review'))]);
      var filt = ups.length ? h('select.inp.lab-lr-filter', { on: { change: function (e) { LRV.filter = e.target.value; App.refresh(); } } },
        h('option', { value: '' }, 'Every project'), ups.map(function (p) { return h('option', { value: p.id, selected: p.id === f }, p.name); })) : null;
      return h('div.page.lab-lr',
        h('div.eyebrow', 'Research'), h('h1.title', 'Literature reviews'),
        h('p.stand', 'A review is a canvas for researching one topic: the papers, the quotes that matter, and your notes on them. Link it to every project it serves; it shows there too.'),
        h('div.row.lab-lr-bar', btn('pri', '+ New review', function () { newReview({ projectIds: f ? [f] : [] }); }, 'A blank canvas; its title, topic and projects are in its first block'), filt),
        list.length ? reviewSections(list)
          : h('div.empty', all.length ? 'No review is linked to this project yet.' : 'No literature reviews yet. + New review opens a blank canvas; give it a topic and link it to your projects in its first block.'));
    }
  };
  try {
    var after = 0; TABS.forEach(function (t, i) { if (t[0] === 'portfolio') after = i + 1; });
    if (!TABS.some(function (t) { return t[0] === 'litreviews'; })) TABS.splice(after, 0, ['litreviews', 'Lit reviews']);
    TABOF.litreviews = 'litreviews';
    /* a review open on screen lights its own tab */
    var oTabs = App.renderTabs;
    App.renderTabs = function () {
      var r = App.route || {}, d = r.name === 'doc' ? M.doc((r.args || [])[0]) : null, was = TABOF.doc;
      if (isReview(d)) TABOF.doc = 'litreviews';
      try { return oTabs.apply(this, arguments); } finally { TABOF.doc = was; }
    };
    /* reviews are not quick notes */
    var oGenDocs = GENERAL.docs;
    GENERAL.docs = function () { return oGenDocs.apply(this, arguments).filter(function (d) { return !isReview(d); }); };
    /* the note's meta line: a review says what it is and where it is linked (instead of "General · not tied to a project") */
    var oDocRender13 = DocView.render;
    DocView.render = function (docId) {
      var host = oDocRender13.apply(this, arguments), d = M.doc(docId), pane = this;
      if (isReview(d) && pane === App.pane) setTimeout(function () {
        var meta = $('#meta'); if (!meta) return; $$('.gen-touch', meta).forEach(function (x) { x.remove(); });
        if ($('.lab-lr-meta', meta)) return; var ps = reviewProjects(M.doc(docId));
        meta.append(h('span.lab-lr-meta', h('span.pill', 'Lit review'), ps.length ? [' for ', ps.map(function (p, i) { return [i ? ', ' : '', h('a', { on: { click: function () { App.go('#/project/' + p.id); } } }, p.name)]; })] : ' · not linked to a project yet'));
      }, 40);
      return host;
    };
  } catch (e) { warn('lit reviews', e); }
  try {
    var st13 = document.getElementById('lab-mode-css');
    if (st13) st13.textContent += '.lab-lr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-top:14px}' +
      '.lab-lr .box,.lab-pv-lr .box{position:relative;left:auto;top:auto}.lab-lrcard{height:auto;min-height:120px;display:flex;flex-direction:column;gap:3px;padding:10px 12px}' +
      '.lab-lrcard .dn{white-space:normal;font-size:14px;line-height:1.3}.lab-lr-ps{display:flex;flex-wrap:wrap;gap:4px;margin-top:auto;padding-top:6px}.lab-lr-ps a.pill{text-decoration:none;cursor:pointer}' +
      '.lab-lr-bar{gap:8px;align-items:center}.lab-lr-filter{max-width:280px}.lab-pv-lr{margin:16px 0}' +
      '.lab-lr-links{display:flex;flex-wrap:wrap;gap:5px;align-items:center}.lab-lr-links .lab-h-link{flex:1 1 180px;width:auto}.lab-lr-chip{display:inline-flex;align-items:center;gap:4px}' +
      '.lab-lr-chip a{color:inherit;text-decoration:none}.lab-lr-x{border:0;background:none;padding:0 2px;cursor:pointer;color:var(--ink-3);font:inherit}.lab-lr-x:hover{color:var(--bad)}' +
      '.lab-hmeta textarea.hin{width:100%;box-sizing:border-box;resize:vertical;font:inherit}.lab-lr-meta{margin-left:8px}';
  } catch (e) { warn('css 13', e); }

  /* ---- 14. PDF cards draw on demand (V3.894, CodeLog/ClaudesPlan/V3.894_scientia_pdf_cards_on_demand.md) ----
     (class names pdf-ph / pdf-far are the ones the same change in Gabe's 13zk uses, so tests and CSS hold for either)
     Alex: "when there are too many pdf's on the canvas it seems to slow down and the site glitches". Gabe's PDF card
     (13zk PDFW.body) loads its file and draws the first pages of its own scroll area as soon as the note opens, on
     screen or not, and every changed() rebuilds every box — so each sync from another device redrew every PDF. The ERK
     review (28 PDFs) drew 57 pages (4 on screen, 383 MB at 2×) and redrew them all on a sync. Here a card keeps its
     viewer across a rebuild while it shows the same thing, draws only while on screen and only as sharp as the zoom
     needs, gives its pages back when it leaves, shows its title when zoomed far out, and fetches only the parts of the
     file it draws. The maximised view and the phone layout keep Gabe's drawing (they pass no paper). Stands down if his
     PDFW gains this itself (PDFW.onDemand). */
  try {
    if (typeof PDFW !== 'undefined' && !PDFW.onDemand) (function () {
      var oBody = PDFW.body, oWords = PDFW.words, noop = function () {};
      var PD = { live: new Map(), cards: new Set(), aspect: new Map(), used: new Map(), pin: {}, q: [], busy: 0, n: 0,
        minZ: 0.33, margin: '400px', idleMs: 4000, keepDocs: 6, maxJobs: 2 };
      LAB.pdf = PD;
      function zoomOf(C) { var p = C.pane && C.pane.paper; return (p && p.view && p.view.z) || 1; }
      function resOf(C) { var r = zoomOf(C) * (window.devicePixelRatio || 1); return Math.min(3, Math.max(0.5, Math.round(r * 4) / 4)); }
      function sigOf(b, ro) { return [b.media, b.view || 'scroll', b.view === 'page' ? (b.cur || 0) : '', b.pages || 0, b.w || 616, b.h || 560, ro ? 1 : 0].join('|'); }
      function widthOf(C) { return Math.max(200, (C.stage.clientWidth || ((C.b.w || 616) - 24)) - 16); }
      function blank(W, a) { var cv = h('canvas.pdf-page', { style: { width: W + 'px', height: Math.round(W * a) + 'px' } }); cv.width = 0; cv.height = 0; return cv; }

      /* only the parts of the file that get drawn (range requests); otherwise Gabe's load */
      PDFW.load = function (m) {
        READER.init(); if (!window.pdfjsLib) return Promise.reject(new Error('PDF support is missing'));
        if (!PDFW.docs.has(m.id)) PDFW.docs.set(m.id, pdfjsLib.getDocument({ url: MEDIA.url(m), isEvalSupported: false, disableAutoFetch: true, disableStream: true }).promise);
        PD.used.set(m.id, Date.now());
        return PDFW.docs.get(m.id);
      };
      /* reading a new PDF's words for Search keeps its document loaded until done */
      PDFW.words = function (b) {
        var id = b && b.media; PD.pin[id] = (PD.pin[id] || 0) + 1;
        return Promise.resolve(oWords.apply(this, arguments)).then(function (r) { PD.pin[id]--; return r; }, function (e) { PD.pin[id]--; throw e; });
      };

      PDFW.body = function (b, d, pane, ro) {
        if (!b || !pane || pane.maxView || !pane.paper || !MEDIA.get(b.media)) return oBody.apply(this, arguments);
        var key = (pane._pdk || (pane._pdk = ++PD.n)) + ':' + b.id, hit = PD.live.get(key), sig = sigOf(b, ro);
        if (hit && hit.b === b && hit.sig === sig && !hit.dead) {   // the same viewer, canvases intact
          if (hit.bar.parentNode !== hit.el) hit.el.insertBefore(hit.bar, hit.stage);   // Gabe's SLIM moved the bar into the old box's header; the new box docks it again
          want(hit); return hit.el;
        }
        if (hit) drop(hit);
        var C = card(b, pane, ro, sig); C.key = key; PD.live.set(key, C); return C.el;
      };
      if (typeof WIDGETS !== 'undefined' && WIDGETS.pdf && WIDGETS.pdf.body === oBody) WIDGETS.pdf.body = PDFW.body;   // the box and repaint call it through WIDGETS

      /* the card: Gabe's bar and stage (13zk PDFW.body), page slots sized but not drawn */
      function card(b, pane, ro, sig) {
        var m = MEDIA.get(b.media), n = b.pages || 0, page = b.view === 'page', cur = clamp(b.cur || 0, 0, Math.max(0, n - 1));
        var set = function (k, v) { var B = M.block(b.id); B[k] = v; DOCS.save(B); DOCS.repaint(B); };
        var count = h('span.dk-count.mono', n ? (page ? (cur + 1) + ' / ' + n : plural(n, 'page')) : '…');
        var bar = h('div.dk-bar.pdf-bar', DOCS.seg([['scroll', 'Pages'], ['page', 'One at a time']], b.view || 'scroll', function (v) { set('view', v); }), count,
          DOCS.btn('⤢', 'Maximise', function () { DOCS.max(M.block(b.id)); }),
          h('a.btn.xs', { href: MEDIA.url(m), target: '_blank', rel: 'noopener', title: 'Open in a new tab', on: { click: function (e) { e.stopPropagation(); } } }, '↗'),
          ro ? null : DOCS.btn('Replace', 'Replace the file', function () { PLATE.pickFiles(function (fs) { MEDIA.add(fs[0]).then(function (r) { if (r.kind !== 'pdf') return toast('That is not a PDF'); var B = M.block(b.id); B.media = r.id; B.pages = 0; B.cur = 0; DOCS.save(B); DOCS.repaint(B); PDFW.words(B); }); }, false, '.pdf'); }));
        var stage = h('div.pdf-stage.scrolly.nopan' + (page ? '.one' : ''), { style: { height: (b.h || 560) + 'px' } });
        var ph = h('div.pdf-ph', h('b', b.label || 'PDF'), h('span', n ? plural(n, 'page') : ''));
        var el = h('div.pdfw', bar, stage, ph);
        if (!ro) el.append(DOCS.grip(b, stage, pane));
        el.addEventListener('mouseenter', function () { DOCS.hover = b.id; }); el.addEventListener('mouseleave', function () { if (DOCS.hover === b.id) DOCS.hover = null; });
        var C = { b: b, m: m, pane: pane, el: el, bar: bar, stage: stage, ph: ph, count: count, sig: sig, page: page, cur: cur, n: n, slots: [], one: null, W: 0, vis: false, active: false, pdf: null, idleT: null, gone: 0 };
        el._pd = C; PD.cards.add(C); sweeping();
        if (page) {
          C.one = h('div.dk-stage.pdf-one', blank(200, 1.294),
            h('button.dk-nav.prev', { disabled: cur === 0, on: { click: function (e) { e.stopPropagation(); PDFW.go(M.block(b.id), cur - 1); } } }, '‹'),
            h('button.dk-nav.next', { disabled: !!n && cur >= n - 1, on: { click: function (e) { e.stopPropagation(); PDFW.go(M.block(b.id), cur + 1); } } }, '›'));
          stage.replaceChildren(C.one);
        } else {
          if (n) slotsFor(C, n);
          stage.addEventListener('scroll', debounce(function () {
            var top = stage.scrollTop, k = C.slots.findIndex(function (s) { return s.offsetTop + s.offsetHeight > top + 20; });
            if (k >= 0) { var B = M.block(b.id); if (B && B.cur !== k) { B.cur = k; DOCS.save(B); } }
          }, 300));
          if (cur) requestAnimationFrame(function () { var s = C.slots[cur]; if (s) stage.scrollTop = s.offsetTop - 4; });
        }
        cardIO().observe(el);
        return C;
      }
      function slotsFor(C, n) {
        var W = C.W = C.W || widthOf(C), a = PD.aspect.get(C.m.id) || 1.294;
        C.slots = []; for (var i = 1; i <= n; i++) C.slots.push(h('div.pdf-slot', { 'data-p': i }, blank(W, a), h('span.pdf-pn', i)));
        C.stage.replaceChildren.apply(C.stage, C.slots);
        C.pio = new IntersectionObserver(function (es) {
          es.forEach(function (en) { en.target._in = en.isIntersecting; if (!en.isIntersecting && en.target._res) releaseSlot(en.target); });
          want(C);
        }, { root: C.stage, rootMargin: '200px 0px' });
        C.slots.forEach(function (s) { C.pio.observe(s); });
      }
      function cardIO() {
        return PD.io || (PD.io = new IntersectionObserver(function (es) {
          es.forEach(function (en) { var C = en.target._pd; if (C) { C.vis = en.isIntersecting; want(C); } });
        }, { rootMargin: PD.margin }));
      }

      /* on screen (and zoomed in enough) → draw; away for a while → give the pages back */
      function want(C) { if (C.raf || C.dead) return; C.raf = requestAnimationFrame(function () { C.raf = 0; update(C); }); }
      function onScreen(C) { return C.vis && C.el.isConnected && zoomOf(C) >= PD.minZ; }
      function update(C) {
        if (C.dead) return;
        var far = zoomOf(C) < PD.minZ, st = C.stage;
        if (far) C.ph.style.cssText = 'top:' + st.offsetTop + 'px;left:' + st.offsetLeft + 'px;width:' + st.offsetWidth + 'px;height:' + st.offsetHeight + 'px';
        C.el.classList.toggle('pdf-far', far);
        if (onScreen(C)) { clearTimeout(C.idleT); C.idleT = null; if (C.active) plan(C); else activate(C); }
        else if (C.active && !C.idleT) C.idleT = setTimeout(function () { C.idleT = null; if (!onScreen(C)) release(C); }, zoomOf(C) < PD.minZ ? 600 : PD.idleMs);
      }
      function activate(C) {
        C.active = true;
        PDFW.load(C.m).then(function (pdf) {
          if (!C.active || C.dead) return;
          var B = M.block(C.b.id);
          if (B && (!B.pages || B.pages !== pdf.numPages)) { B.pages = pdf.numPages; DOCS.save(B); C.count.textContent = C.page ? (C.cur + 1) + ' / ' + pdf.numPages : plural(pdf.numPages, 'page'); if (!/Page 1\n/.test((B.body && B.body.text) || '')) PDFW.words(B); }
          var go = function () {
            if (!C.active || C.dead) return; C.pdf = pdf;
            if (!C.page) {
              var W = widthOf(C);
              if (!C.slots.length) { C.W = W; slotsFor(C, pdf.numPages); }
              else if (Math.abs(W - C.W) > 1) { C.W = W; C.slots.forEach(function (s) { releaseSlot(s); s.replaceChild(blank(W, PD.aspect.get(C.m.id) || 1.294), s.querySelector('canvas.pdf-page')); }); }
            } else C.W = widthOf(C);
            plan(C);
          };
          if (PD.aspect.has(C.m.id)) return go();
          pdf.getPage(1).then(function (pg) {
            var v = pg.getViewport({ scale: 1 }), a = v.height / v.width; PD.aspect.set(C.m.id, a);
            C.slots.forEach(function (s) { if (!s._res) { var cv = s.querySelector('canvas.pdf-page'); if (cv) cv.style.height = Math.round(parseFloat(cv.style.width) * a) + 'px'; } });
            go();
          }, go);
        }).catch(function (e) { if (!C.dead) C.stage.replaceChildren(h('div.embed-missing', 'Could not open the PDF: ' + (e.message || e))); });
      }
      function plan(C) {
        if (!C.active || !C.pdf) return;
        var res = resOf(C), off = function (s) { return !s._res || s._res < res * 0.8 || s._res > res * 2; };
        if (C.page) { if (off(C.one)) enqueue(C, C.one, res); }
        else C.slots.forEach(function (s) { if (s._in && off(s)) enqueue(C, s, res); });
        pump();
      }
      function enqueue(C, s, res) { if (s._job) { s._job.res = res; return; } s._job = { C: C, s: s, res: res }; PD.q.push(s._job); }
      function pump() {
        while (PD.busy < PD.maxJobs && PD.q.length) {
          var j = PD.q.shift(); j.s._job = null;
          if (!j.C.active || j.C.dead || !j.C.pdf || (!j.C.page && !j.s._in)) continue;
          PD.busy++;
          draw(j).catch(noop).then(function () { PD.busy--; pump(); });
        }
      }
      /* a page into a NEW canvas, swapped in when done (a redraw at another zoom never flashes white) */
      function draw(j) {
        var C = j.C, s = j.s, n = C.page ? clamp(C.cur, 0, C.pdf.numPages - 1) + 1 : +s.dataset.p;
        return C.pdf.getPage(n).then(function (pg) {
          var v0 = pg.getViewport({ scale: 1 }), W = C.W;
          if (C.page) W = Math.floor(Math.min(C.W, ((C.stage.clientHeight || 500) - 12) * v0.width / v0.height));
          var sc = W / v0.width, vp = pg.getViewport({ scale: sc * j.res }), cv = h('canvas.pdf-page');
          cv.width = Math.round(vp.width); cv.height = Math.round(vp.height); cv.style.width = W + 'px'; cv.style.height = Math.round(v0.height * sc) + 'px';
          return pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function () {
            try { pg.cleanup(); } catch (e) {}
            if (!C.active || C.dead || !s.isConnected) { cv.width = 0; cv.height = 0; return; }
            var old = s.querySelector('canvas.pdf-page'); if (old) { s.replaceChild(cv, old); old.width = 0; old.height = 0; } else s.prepend(cv);
            var first = !s._res; s._res = j.res;
            // what Gabe's PDFW.page wrapper (13zw) does after a draw: the text layer and the quotes highlighted on it
            if ((first || !s.querySelector('.textLayer')) && typeof QUOTE !== 'undefined' && QUOTE.textLayer) QUOTE.textLayer(C.m, n, cv, W).catch(noop);
          });
        });
      }
      function releaseSlot(s) {
        if (s._res) { var cv = s.querySelector('canvas.pdf-page'); if (cv) { cv.width = 0; cv.height = 0; } }
        s._res = 0; $$(':scope > .textLayer, :scope > .q-marks', s).forEach(function (x) { x.remove(); });
      }
      function release(C) {
        C.active = false; C.pdf = null;
        C.slots.forEach(releaseSlot); if (C.one) releaseSlot(C.one);
        trimDocs();
      }
      function drop(C) {
        if (C.dead) return; release(C); C.dead = true; clearTimeout(C.idleT);
        if (PD.io) PD.io.unobserve(C.el); if (C.pio) C.pio.disconnect();
        PD.cards.delete(C); if (PD.live.get(C.key) === C) PD.live.delete(C.key);
      }
      /* keep at most a few parsed PDFs that no card on screen is using */
      function trimDocs() {
        var inUse = {}; PD.cards.forEach(function (C) { if (C.active) inUse[C.m.id] = 1; });
        if (DOCS._max) { var mb = M.block(DOCS._max.id); if (mb) inUse[mb.media] = 1; }
        var idle = []; PDFW.docs.forEach(function (p, id) { if (!inUse[id] && !PD.pin[id]) idle.push(id); });
        idle.sort(function (a, b) { return (PD.used.get(a) || 0) - (PD.used.get(b) || 0); });
        while (idle.length > PD.keepDocs) { var id = idle.shift(), p = PDFW.docs.get(id); PDFW.docs.delete(id); PD.used.delete(id); p.then(function (doc) { doc.destroy(); }, noop); }
      }
      /* a card whose note was closed (or that was removed) lets go after ~10 s; a rebuild re-attaches it at once */
      function sweeping() {
        if (PD.sweep) return;
        PD.sweep = setInterval(function () {
          PD.cards.forEach(function (C) { if (C.el.isConnected) C.gone = 0; else if (++C.gone >= 2) drop(C); });
          if (!PD.cards.size) { clearInterval(PD.sweep); PD.sweep = null; trimDocs(); }
        }, 5000);
      }
      /* zoom: redraw what is on screen at the new sharpness (and show titles when far out) */
      if (typeof Paper !== 'undefined' && Paper.prototype.apply) {
        var oApply = Paper.prototype.apply;
        Paper.prototype.apply = function () {
          var r = oApply.apply(this, arguments);
          if (PD.cards.size) { clearTimeout(PD.zt); PD.zt = setTimeout(function () { PD.cards.forEach(function (C) { if (C.el.isConnected) want(C); }); }, 220); }
          return r;
        };
      }
      /* a quote's "from …" into a PDF while zoomed far out (titles showing): zoom in to read it — Gabe's reveal only
         zooms when the card is off screen */
      if (typeof QUOTE !== 'undefined' && QUOTE.goto) {
        var oGoto = QUOTE.goto;
        QUOTE.goto = function (q) {
          var r = oGoto.apply(this, arguments);
          try {
            var src = q && q.quote && M.block(q.quote.src), dv = src && src.kind === 'pdf' && DocView.docId === src.docId ? DocView : null, P = dv && dv.paper, rc;
            if (P && P.view.z < PD.minZ && (rc = dv.rectOf(src.id))) P.centerOn(rc.x + rc.w / 2, rc.y + Math.min(rc.h, 300) / 2, 0.8);
          } catch (e) {}
          return r;
        };
      }
      PD.stats = function () {
        var o = { cards: 0, active: 0, drawn: 0, mb: 0, docs: PDFW.docs.size, queued: PD.q.length };
        PD.cards.forEach(function (C) { if (C.el.isConnected) { o.cards++; if (C.active) o.active++; } });
        $$('.pdfw canvas.pdf-page').forEach(function (c) { if (c.width > 0 && c.height > 0) { o.drawn++; o.mb += c.width * c.height * 4; } });
        o.mb = Math.round(o.mb / 1048576); return o;
      };
      PDFW.stats = PD.stats; PDFW.labOnDemand = true;   // stats: the same call as Gabe's version (PDFW.onDemand) will offer
    })();
  } catch (e) { warn('pdf on demand', e); }
  try {
    var st14 = document.getElementById('lab-mode-css');
    if (st14) st14.textContent += '.pdfw .pdf-ph{display:none;position:absolute;box-sizing:border-box;flex-direction:column;align-items:center;justify-content:center;gap:12px;' +
      'text-align:center;padding:24px;border-radius:6px;background:var(--surface-2);color:var(--ink-2);font-size:44px;line-height:1.15;pointer-events:none;overflow:hidden}' +
      '.pdfw.pdf-far .pdf-ph{display:flex}.pdfw .pdf-ph span{font-size:30px;color:var(--ink-3)}';
  } catch (e) { warn('css 14', e); }

  /* ---- 14. The install banner at the top (V3.896) ----
     Alex: "the install scientia should show up at the top of the page" — Gabe's #insbanner (13zo) sits at the bottom
     centre, over the bottom bar and the Quick cast; on the web it goes to the top: under the header and below the
     canvas's top row (his ink bar on the left, his tool buttons on the right) — the header is measured, so a phone or
     focus mode with a shorter header still fits. */
  function placeInstall() {
    var b = document.getElementById('insbanner'); if (!b) return;
    var hd = document.getElementById('hd'), r = hd && hd.offsetParent !== null ? hd.getBoundingClientRect() : null;
    b.classList.add('lab-top'); b.style.top = Math.round((r && r.height ? r.bottom : 0) + 64) + 'px';   // the canvas's top row is 12 + 46 px
    // V3.901: over the note, not the window — a paper read beside the note (13zzb) takes the other half
    var v = document.getElementById('view'), vr = v && v.getBoundingClientRect();
    if (vr && vr.width) { b.style.left = Math.round(vr.left + vr.width / 2) + 'px'; b.style.width = 'min(560px, ' + Math.round(vr.width - 24) + 'px)'; }
  }
  try {
    if (typeof INSTALL !== 'undefined' && INSTALL.banner) { var oBanner = INSTALL.banner; INSTALL.banner = function () { var r = oBanner.apply(this, arguments); try { placeInstall(); } catch (e) {} return r; }; }
    addEventListener('resize', debounce(placeInstall, 150)); placeInstall();
    var st14 = document.getElementById('lab-mode-css');
    if (st14) st14.textContent += '#insbanner.lab-top{bottom:auto;top:calc(136px + env(safe-area-inset-top))}';
  } catch (e) { warn('install banner', e); }

  /* ---- 15. Share or collaborate (V3.899, CodeLog/ClaudesPlan/V3.899_scientia_share_collaborate.md) ----
     Alex: "share is a read only, collaborate means to be able to edit. this action should be accessable on the card at
     the top right. Also do the same for projects". The grant is `shareWith {uid: 'read' | 'edit'}` on the review note
     or the project (only the owner's copy counts); the hub function copies it into each person's own Scientia and
     carries edits both ways (functions/scientia-share-core.js). A copy carries `sharedFrom {uid, name, role, share}`:
     a read-only copy opens in Gabe's read-only view (his time-travel mode, showing now — every widget already
     respects it); a collaborator's copy edits like any note, its filing stays the owner's. */
  Object.assign(PILL_ICONS, {
    users: '<path d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z"/>',
    'lock-closed': '<path d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"/>'
  });
  var SHR = { members: null, loading: null, pop: null, q: '' };
  LAB.share = SHR;
  var ROLE_SAY = { read: 'can read it', edit: 'can edit it' }, CAT_SAY = { pi: 'PI', postdoc: 'Postdoc', grad: 'Graduate student', undergrad: 'Undergraduate', highschool: 'High school', teacher: 'Teacher' };
  function sharedFrom(rec) { return rec && rec.sharedFrom && typeof rec.sharedFrom === 'object' ? rec.sharedFrom : null; }
  function grantsOn(rec) { var g = rec && rec.shareWith && typeof rec.shareWith === 'object' ? rec.shareWith : {}, o = {}; Object.keys(g).forEach(function (u) { if (g[u] === 'read' || g[u] === 'edit') o[u] = g[u]; }); return o; }
  function readOnlyCopy(d) { var f = sharedFrom(d); return !!(f && f.role !== 'edit'); }
  function shareRec(kind, id) { return kind === 'project' ? M.project(id) : M.doc(id); }
  function firstName(n) { return String(n || 'a lab member').split(/\s+/)[0]; }
  function loadMembers() {
    if (SHR.members) return Promise.resolve(SHR.members);
    if (!SHR.loading) SHR.loading = fetch('api/rm/members').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.ok) { SHR.loading = null; SHR.failed = true; return []; } SHR.failed = false; SHR.members = j.members || []; return SHR.members;
    }, function () { SHR.loading = null; SHR.failed = true; return []; });
    return SHR.loading;
  }
  function memberName(uid) { var m = (SHR.members || []).filter(function (x) { return x.uid === uid; })[0]; return m ? m.name : null; }
  /** Give one person read or edit (null takes it away). Only on your own record — a copy can't be shared on. */
  function setGrant(kind, id, uid, role) {
    var rec = shareRec(kind, id); if (!rec || sharedFrom(rec) || !uid) return;
    var g = grantsOn(rec); if (role === 'read' || role === 'edit') g[uid] = role; else delete g[uid];
    if (Object.keys(g).length) rec.shareWith = g; else delete rec.shareWith;
    if (kind === 'project') DB.put('projects', rec); else M.touchDoc(rec);
    changed(); kickRm(['shares']);
  }
  LAB.setGrant = setGrant; LAB.loadMembers = loadMembers;
  function shareBtn(kind, rec) {
    var from = sharedFrom(rec), n = Object.keys(grantsOn(rec)).length;
    var tip = from ? 'Shared with you by ' + (from.name || 'a lab member') + ' — you ' + ROLE_SAY[from.role === 'edit' ? 'edit' : 'read']
      : n ? 'Shared with ' + (n === 1 ? '1 person' : n + ' people') + ' — change who can read or edit it' : 'Share it (they can read it) or collaborate (they can edit it) with lab members';
    var b = h('button.lab-sharebtn' + (n || from ? '.on' : ''), { type: 'button', title: tip, 'aria-label': tip, 'data-share-kind': kind, 'data-share-id': rec.id,
      on: { pointerdown: function (e) { e.stopPropagation(); }, click: function (e) { e.stopPropagation(); e.preventDefault(); openShare(b, kind, rec.id); } } });
    b.innerHTML = pic(from ? (from.role === 'edit' ? 'users' : 'lock-closed') : 'users') + (n ? '<span class="lab-sharen">' + n + '</span>' : '');
    return b;
  }
  function fromChip(rec) {
    var f = sharedFrom(rec); if (!f) return null;
    return h('span.pill.lab-from' + (f.role === 'edit' ? '.edit' : ''), { title: 'Shared with you by ' + (f.name || 'a lab member') + (f.role === 'edit' ? ' — you edit it together' : ' — read only') },
      (f.role === 'edit' ? 'With ' : 'From ') + firstName(f.name));
  }
  function reviewSections(list) {
    var mine = list.filter(function (d) { return !sharedFrom(d); }), theirs = list.filter(function (d) { return !!sharedFrom(d); });
    return [mine.length ? h('div.lab-lr-grid', mine.map(reviewCard)) : null,
      theirs.length ? h('h2.lab-lr-h', 'Shared with you') : null, theirs.length ? h('div.lab-lr-grid.lab-lr-shared', theirs.map(reviewCard)) : null];
  }
  /* a collaborator's first block: the title (and a review's topic) are theirs to edit; where it is filed stays the owner's */
  function copyFields(d) {
    var f = sharedFrom(d), edit = f.role === 'edit', stop = function (e) { e.stopPropagation(); }, rows = [];
    rows.push(h('label.hf', h('span', 'Title'), edit ? h('input.hin.lab-h-title', { value: d.title || '', on: { pointerdown: stop, keydown: function (e) { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); }, change: function (e) { setTitle(d.id, e.target.value); } } }) : h('div.lab-h-ro', d.title || '')));
    if (isReview(d)) { var tp = h('textarea.hin.lab-h-topic', { rows: 2, placeholder: 'The question this review asks', on: { pointerdown: stop, keydown: stop, change: function (e) { setReview(d.id, { topic: e.target.value.trim() }); } } }); tp.value = d.review.topic || ''; rows.push(h('label.hf', h('span', 'Topic'), tp)); }
    var others = Object.keys(grantsOn(d)).map(memberName).filter(Boolean);
    rows.push(h('div.hf', h('span', 'Shared'), h('span.lab-h-from', 'by ' + (f.name || 'a lab member') + ' · you edit it together' + (others.length ? ' · also with ' + others.join(', ') : ''))));
    if (!SHR.members) loadMembers();
    return h('div.hgrid.lab-hmeta.lab-hcopy', { 'data-doc': d.id }, rows);
  }

  function closeShare() {
    if (SHR.pop) { SHR.pop.remove(); SHR.pop = null; }
    if (SHR.off) document.removeEventListener('pointerdown', SHR.off, true);
    if (SHR.key) document.removeEventListener('keydown', SHR.key, true);
    SHR.off = SHR.key = null;
  }
  function openShare(anchor, kind, id) {
    closeShare();
    var pop = SHR.pop = h('div.lab-sharepop.nopan', { role: 'dialog', 'aria-label': 'Share', 'data-share-kind': kind, 'data-share-id': id });
    document.body.append(pop); SHR.q = '';
    var place = function () {
      if (!anchor.isConnected) { var a2 = $('.lab-sharebtn[data-share-kind="' + kind + '"][data-share-id="' + id + '"]'); if (a2) anchor = a2; }
      var r = anchor.getBoundingClientRect(), w = pop.offsetWidth || 340, H = pop.offsetHeight || 300, x = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)), y = r.bottom + 6;
      if (y + H > innerHeight - 8) y = Math.max(8, r.top - H - 6);
      pop.style.left = x + 'px'; pop.style.top = y + 'px';
    };
    var draw = function () { paintShare(pop, kind, id, draw); place(); };
    draw(); loadMembers().then(function () { if (SHR.pop === pop) draw(); });
    SHR.off = function (e) { if (!pop.contains(e.target) && !(anchor.contains && anchor.contains(e.target))) closeShare(); };
    SHR.key = function (e) { if (e.key === 'Escape') { e.stopPropagation(); closeShare(); } };
    setTimeout(function () { if (SHR.pop !== pop) return; document.addEventListener('pointerdown', SHR.off, true); document.addEventListener('keydown', SHR.key, true); }, 0);
    return pop;
  }
  LAB.openShare = openShare; LAB.closeShare = closeShare;
  function paintShare(pop, kind, id, redraw) {
    var rec = shareRec(kind, id); if (!rec) return closeShare();
    var from = sharedFrom(rec), g = grantsOn(rec), what = kind === 'project' ? 'project' : 'review', title = kind === 'project' ? rec.name : rec.title;
    var head = h('div.lab-sh-h', h('b', from ? 'Shared with you' : 'Share this ' + what), h('button.lab-sh-x', { type: 'button', title: 'Close', 'aria-label': 'Close', on: { click: closeShare } }, '×'));
    var sub = h('div.lab-sh-t', snippet(title || '', 90));
    if (from) {
      var others = Object.keys(g).map(function (u) { var n = memberName(u); return n ? n + (g[u] === 'edit' ? ' (edits)' : ' (reads)') : null; }).filter(Boolean);
      pop.replaceChildren(head, sub,
        h('p.lab-sh-p', h('b', from.name || 'A lab member'), from.role === 'edit' ? ' shared it with you to collaborate: you can edit it, and every change reaches everyone who has it.' : ' shared it with you to read. Changes they make reach you; it opens read only.'),
        others.length ? h('p.lab-sh-p.muted', 'Also with ' + others.join(', ') + '.') : null,
        h('p.lab-sh-p.tiny.muted', 'Only ' + firstName(from.name) + ' can change who has it.'));
      return;
    }
    var q = h('input.inp.lab-sh-q', { type: 'search', placeholder: 'Find a lab member…', value: SHR.q, 'aria-label': 'Find a lab member',
      on: { input: function (e) { SHR.q = e.target.value; paintRows(); }, keydown: function (e) { e.stopPropagation(); } } });
    var list = h('div.lab-sh-list');
    function paintRows() {
      var ms = (SHR.members || []).slice(), t = SHR.q.trim().toLowerCase();
      ms.sort(function (a, b) { return (g[b.uid] ? 1 : 0) - (g[a.uid] ? 1 : 0) || String(a.name).localeCompare(String(b.name)); });
      if (t) ms = ms.filter(function (m) { return String(m.name).toLowerCase().indexOf(t) >= 0; });
      list.replaceChildren.apply(list, !SHR.members ? [h('div.lab-sh-empty.tiny.muted', SHR.failed ? 'Could not reach the lab list — try again in a moment.' : 'Loading lab members…')]
        : !ms.length ? [h('div.lab-sh-empty.tiny.muted', t ? 'Nobody by that name.' : 'No other lab members yet.')]
        : ms.map(function (m) {
          var role = g[m.uid] || '';
          var seg = h('span.seg.lab-sh-seg', ['read', 'edit'].map(function (r) {
            return h('button' + (role === r ? '.on' : ''), { type: 'button', 'data-role': r, title: role === r ? 'Tap again to take it away' : (r === 'read' ? m.name + ' can read it' : m.name + ' can edit it'),
              on: { click: function (e) { e.stopPropagation(); setGrant(kind, id, m.uid, role === r ? null : r); toast(role === r ? m.name + ' no longer has it' : (r === 'read' ? 'Shared with ' : 'Collaborating with ') + m.name); redraw(); } } }, r === 'read' ? 'Share' : 'Collaborate');
          }));
          return h('div.lab-sh-row' + (role ? '.on' : ''), { 'data-uid': m.uid }, h('span.lab-sh-av', String(m.name || '?').charAt(0).toUpperCase()),
            h('span.lab-sh-who', h('span.lab-sh-n', m.name), CAT_SAY[m.category] ? h('span.tiny.muted', CAT_SAY[m.category]) : null), seg);
        }));
    }
    paintRows();
    var n = Object.keys(g).length;
    pop.replaceChildren(head, sub, h('p.lab-sh-p.tiny.muted', h('b', 'Share'), ' — they can read it. ', h('b', 'Collaborate'), ' — they can edit it too; everyone’s changes reach everyone.'),
      q, list, h('div.lab-sh-f.tiny.muted', n ? 'Has it: ' + Object.keys(g).map(function (u) { return (memberName(u) || 'a lab member') + (g[u] === 'edit' ? ' (edits)' : ' (reads)'); }).join(', ') + '. It reaches them within seconds.' : 'Only you have it.'));
  }

  /* a read-only copy: Gabe's read-only view, showing now, and its dock says whose it is */
  try {
    var oFill15 = DocView.fill;
    DocView.fill = function (d) {
      var was = !!(this.travel && this.travel.shared), pane = this;
      if (readOnlyCopy(d)) this.travel = { doc: d, blocks: M.docBlocks(d.id), at: new Date(), shared: sharedFrom(d) };
      else if (this.travel && this.travel.shared) this.travel = null;
      var r = oFill15.apply(this, arguments);
      if (was !== !!(this.travel && this.travel.shared)) requestAnimationFrame(function () { paintPills(pane); });   // read only ↔ editable: the wheels follow
      try {
        if (this.travel && this.travel.shared && !this.side) { var f = this.travel.shared; $$('#meta .pill.warn').forEach(function (x) { if (/^as it stood/.test(x.textContent)) { x.textContent = 'Shared by ' + (f.name || 'a lab member') + ' · read only'; x.classList.add('lab-ro-pill'); } }); }
      } catch (x) {}
      return r;
    };
    var oDock15 = DocView.renderDock;
    DocView.renderDock = function (d) {
      var t = this.travel;
      if (t && t.shared && this.dock) { var who = t.shared.name || 'a lab member'; this.dock.replaceChildren(h('span.dk-l.lab-ro', picEl('lock-closed'), 'Shared with you by ' + who + ' · read only — ask ' + firstName(who) + ' to collaborate if you want to edit it')); return; }
      return oDock15.apply(this, arguments);
    };
  } catch (e) { warn('share read only', e); }
  try {
    var st15 = document.getElementById('lab-mode-css');
    if (st15) st15.textContent += '.lab-sharebtn{flex:none;position:relative;display:inline-grid;place-items:center;width:28px;height:28px;margin:-4px -4px -4px 4px;border-radius:50%;border:1px solid transparent;background:none;color:var(--ink-3);cursor:pointer;padding:0}' +
      '.lab-sharebtn svg{width:17px;height:17px}.lab-sharebtn:hover{border-color:var(--rule-2);color:var(--ink)}.lab-sharebtn.on{color:var(--teal)}' +
      '.lab-sharen{position:absolute;right:-3px;top:-3px;min-width:15px;height:15px;padding:0 3px;box-sizing:border-box;border-radius:8px;background:var(--teal);color:var(--paper);font:600 9.5px/15px var(--f-m,monospace);text-align:center}' +
      '.pf-acts .lab-sharebtn{margin:0 0 0 2px}.lab-from{background:color-mix(in srgb,var(--teal) 10%,transparent);color:var(--teal);border-color:color-mix(in srgb,var(--teal) 35%,transparent)}.lab-from:not(.edit){color:var(--ink-2);background:var(--surface-2);border-color:var(--rule-2)}' +
      '.lab-lr-h{font-size:15px;margin:26px 0 0;color:var(--ink-2)}' +
      '.lab-sharepop{position:fixed;z-index:9000;width:340px;max-width:calc(100vw - 16px);max-height:min(520px,calc(100vh - 16px));display:flex;flex-direction:column;gap:8px;box-sizing:border-box;padding:12px 12px 10px;' +
      'background:var(--surface);color:var(--ink);border:1px solid var(--rule-2);border-radius:10px;box-shadow:0 18px 40px -18px rgba(36,33,28,.45)}' +
      '.lab-sh-h{display:flex;align-items:center;gap:8px}.lab-sh-h b{flex:1;font-size:13.5px}.lab-sh-x{border:0;background:none;font-size:18px;line-height:1;cursor:pointer;color:var(--ink-3);padding:2px 4px}.lab-sh-x:hover{color:var(--ink)}' +
      '.lab-sh-t{font-family:var(--f-s,Georgia,serif);font-size:14px;color:var(--ink-2);margin-top:-4px}.lab-sh-p{margin:0;font-size:12.5px;line-height:1.45}.lab-sh-q{width:100%;box-sizing:border-box}' +
      '.lab-sh-list{overflow:auto;min-height:60px;display:flex;flex-direction:column;gap:2px;margin:0 -4px;padding:0 4px}.lab-sh-row{display:flex;align-items:center;gap:8px;padding:5px 4px;border-radius:7px}.lab-sh-row.on{background:var(--surface-2)}' +
      '.lab-sh-av{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:var(--surface-2);color:var(--ink-2);font:600 12px/1 var(--f-d,system-ui)}.lab-sh-row.on .lab-sh-av{background:var(--teal);color:var(--paper)}' +
      '.lab-sh-who{flex:1;min-width:0;display:flex;flex-direction:column}.lab-sh-n{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.lab-sh-seg{flex:none;display:inline-flex;border:1px solid var(--rule-2);border-radius:7px;overflow:hidden}.lab-sh-seg button{border:0;background:none;padding:4px 8px;font:500 11.5px/1.2 var(--f-d,system-ui);color:var(--ink-2);cursor:pointer}' +
      '.lab-sh-seg button+button{border-left:1px solid var(--rule-2)}.lab-sh-seg button:hover{background:var(--surface-2)}.lab-sh-seg button.on{background:var(--ink);color:var(--paper)}.lab-sh-seg button[data-role="edit"].on{background:var(--teal)}' +
      '.lab-sh-empty{padding:10px 4px}.lab-sh-f{border-top:1px solid var(--rule);padding-top:7px}' +
      '.dock .lab-ro{display:inline-flex;align-items:center;gap:6px}.dock .lab-ro .lab-pic svg{width:15px;height:15px}.lab-h-ro{padding:3px 0;font-size:13px}.lab-h-from{font-size:12.5px;color:var(--ink-2)}' +
      'body.mobile .lab-sharepop{left:8px!important;right:8px;width:auto}';
  } catch (e) { warn('css 15', e); }
  /* ---- 16. Equations read from a PDF, the way RM's paper reader reads them (V3.901, CodeLog/ClaudesPlan/V3.901_scientia_clip_figures_read_beside.md) ----
     Gabe's clip tool (13zza) captures a display equation as RM's equation-capture.js does: the snip goes to the lab's equationOcr
     function (a vision model → LaTeX), you check it in the equation editor against the picture, and it becomes an equation
     component. The app asks through CLIP.read; this fills it in (the desktop has no lab sign-in, so there you type it). Probed
     once, on first use, exactly like the reader's ✨ Auto-read. */
  try {
    if (typeof CLIP !== 'undefined') (function () {
      var OCR = 'https://us-central1-mcgheelab-f56cc.cloudfunctions.net/equationOcr', ok = null;
      CLIP.read = function (img) {
        ok = ok || fetch(OCR, { method: 'GET' }).then(function (r) { return r.ok; }, function () { return false; });
        return ok.then(function (up) {
          if (!up) throw new Error('the reader is not available');
          var u = window.firebase && firebase.auth && firebase.auth().currentUser; if (!u) throw new Error('not signed in');
          return u.getIdToken();
        }).then(function (tok) {
          return fetch(OCR, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ image: img }) });
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok || !j.latex) throw new Error(j.error || ('status ' + r.status)); return String(j.latex).trim(); });
        });
      };
    })();
  } catch (e) { warn('equation read', e); }
  /* ---- 17. A deletion in a share waits for the other person (V3.932, CodeLog/ClaudesPlan/V3.932_scientia_contextual_merge.md) ----
     Alex: "if one user deleted something, the other has to approve it". The hub holds a note, card, theme, aim or
     structure someone removed from a shared project (functions/scientia-share-core.js holdDeletes): everyone else keeps
     it until someone else who edits it decides here. Each person sees what waits for them (Delete it / Keep it) and
     what of theirs waits for someone else. The same on the website and the installed app (api/rm/* reaches the hub).
     V3.990 (Gabe: "remove the approval awaiting popup, and instead, it should be shown in a new history button only on
     shared notes"): no chip at the top of the page any more. A shared note (shared itself, or in a shared project) has
     History beside its title, with what waits in that share: in this note first, then elsewhere in it. Its number is
     what waits for you. */
  PILL_ICONS['maximize-2'] = '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>';   // V3.992: Lucide "maximize-2", two arrows to opposite corners
  PILL_ICONS.history = '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>';   // Lucide "history"
  var DEL = { data: { decide: [], waiting: [] }, btn: null, pop: null, doc: null, busy: {}, timer: null };
  LAB.deletions = DEL;
  function delSay(p) { return 'the ' + ((p.root && p.root.what) || 'record') + (p.root && p.root.title ? ' “' + snippet(p.root.title, 60) + '”' : '') + (p.parts > 1 ? ' (with ' + (p.parts - 1) + ' part' + (p.parts > 2 ? 's' : '') + ')' : ''); }
  function delWhen(at) { var m = Math.round((Date.now() - (at || Date.now())) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; }
  async function delLoad() {
    try { var r = await fetch('api/rm/shares/pending', { cache: 'no-store' }); var j = r.ok ? await r.json() : null; if (j && j.ok) DEL.data = { decide: j.decide || [], waiting: j.waiting || [] }; }
    catch (e) { /* offline: keep what we had */ }
    delPaint();
  }
  LAB.loadDeletions = delLoad;
  /** Shared: the note itself, or its project (also used by §18's review). */
  function sharedNote(d) {
    if (!d) return false; if (d.sharedFrom || (d.shareWith && Object.keys(d.shareWith).length)) return true;
    var p = d.projectId && M.project(d.projectId); return !!(p && (p.sharedFrom || (p.shareWith && Object.keys(p.shareWith).length)));
  }
  LAB.sharedNote = sharedNote;
  function safePart(s) { return String(s == null ? '' : s).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80); }   // the hub's safeIdPart (functions/scientia-hub-core.js)
  /** The shares a note is in: a copy names its share; the owner's is <owner>__d__<note> or <owner>__p__<project> (scientia-share-core shareIdOf). */
  function sharesOf(d) {
    var out = [], p = d && d.projectId && M.project(d.projectId);
    [[d, 'd'], [p, 'p']].forEach(function (x) { var rec = x[0]; if (!rec) return; var f = sharedFrom(rec);
      if (f && f.share) out.push({ id: f.share }); else if (Object.keys(grantsOn(rec)).length) out.push({ tail: '__' + x[1] + '__' + safePart(rec.id) }); });
    return out;
  }
  function ofShare(list, d) { var ss = sharesOf(d); return list.filter(function (p) { var id = String(p.shareId || ''); return ss.some(function (s) { return s.id ? id === s.id : id.slice(-s.tail.length) === s.tail; }); }); }
  function inNote(p, d) { if (p.root && p.root.store === 'documents' && p.root.id === d.id) return true; return (p.recs || []).some(function (r) { var b = r.store === 'blocks' && M.block(r.id); return !!b && b.docId === d.id; }); }
  /** The note on screen (the first pane of a split). */
  function delDoc() { var r = App.route || {}; if (r.name !== 'doc' && r.name !== 'split') return null; var d = DocView.docId && M.doc(DocView.docId); return d && !d.deleted ? d : null; }
  function delPaint() {
    var d = delDoc(), mb = document.getElementById('ttlmore');
    if (!d || !sharedNote(d) || !mb) { if (DEL.btn) { DEL.btn.remove(); DEL.btn = null; } delClose(); DEL.doc = null; return; }
    if (DEL.doc !== d.id) delClose();
    DEL.doc = d.id;
    var n = ofShare(DEL.data.decide, d).length, w = ofShare(DEL.data.waiting, d).length;
    if (!DEL.btn) DEL.btn = h('button.lab-histbtn.nopan', { type: 'button', on: { pointerdown: function (e) { e.stopPropagation(); }, click: function (e) { e.stopPropagation(); DEL.pop ? delClose() : delOpen(); } } });
    if (DEL.btn.previousElementSibling !== mb) mb.after(DEL.btn);   // beside the title (and its ⋯)
    var say = 'History — ' + (n ? (n === 1 ? '1 deletion to approve' : n + ' deletions to approve') : w ? (w === 1 ? '1 deletion of yours' : w + ' deletions of yours') + ' waiting for approval' : 'nothing waiting for approval');
    DEL.btn.className = 'lab-histbtn nopan' + (n ? ' ask' : '');
    DEL.btn.title = say; DEL.btn.setAttribute('aria-label', say);
    DEL.btn.innerHTML = pic('history') + '<span>History</span>' + (n ? '<b>' + n + '</b>' : '');
    if (DEL.pop) delFill();
  }
  function delClose() { if (DEL.pop) { DEL.pop.remove(); DEL.pop = null; } if (DEL.off) document.removeEventListener('pointerdown', DEL.off, true); DEL.off = null; }
  function delOpen() {
    delClose();
    DEL.pop = h('div.lab-sharepop.lab-delpop.nopan', { role: 'dialog', 'aria-label': 'History of this shared note' });
    document.body.append(DEL.pop); delFill();
    DEL.off = function (e) { if (DEL.pop && !DEL.pop.contains(e.target) && !(DEL.btn && DEL.btn.contains(e.target))) delClose(); };
    setTimeout(function () { if (DEL.pop) document.addEventListener('pointerdown', DEL.off, true); }, 0);
  }
  async function delDecide(p, pick) {
    if (DEL.busy[p.pid]) return; DEL.busy[p.pid] = true; delFill();
    try {
      var r = await fetch('api/rm/shares/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ share: p.shareId, pid: p.pid, pick: pick }) });
      var j = r.ok ? await r.json() : { ok: false, error: 'status ' + r.status };
      if (!j.ok) toast('Could not decide: ' + (j.error || 'try again'), 4000);
      else toast(pick === 'delete' ? 'Deleted for everyone' : 'Kept — it is back for ' + firstName(p.byName), 3000);
    } catch (e) { toast('The lab cloud did not answer — try again in a moment', 4000); }
    delete DEL.busy[p.pid];
    await delLoad();
  }
  function delFill() {
    var pop = DEL.pop, d = DEL.doc && M.doc(DEL.doc); if (!pop || !d) return;
    var dd = ofShare(DEL.data.decide, d), ww = ofShare(DEL.data.waiting, d), rows = [];
    var share = (dd[0] || ww[0] || {}).shareTitle || '', where = share || 'this share';
    var head = h('div.lab-sh-h', h('b', 'History'), h('button.lab-sh-x', { type: 'button', title: 'Close', 'aria-label': 'Close', on: { click: delClose } }, '×'));
    function decideRow(p) {
      var busy = !!DEL.busy[p.pid];
      return h('div.lab-del-row', { 'data-pid': p.pid },
        h('div.lab-del-t', h('b', p.byName || 'A lab member'), ' deleted ' + delSay(p)),
        h('div.lab-del-f', h('span.tiny.muted', delWhen(p.at) + ' · waiting for you'), h('span.lab-del-b',
          h('button.btn.sm', { type: 'button', disabled: busy, on: { click: function () { delDecide(p, 'keep'); } } }, 'Keep it'),
          h('button.btn.sm.pri', { type: 'button', disabled: busy, on: { click: function () { delDecide(p, 'delete'); } } }, 'Delete it'))));
    }
    function waitRow(p) {
      var who = (p.approverNames || []).map(firstName).join(' or ') || 'the others';
      return h('div.lab-del-row.mine', h('div.lab-del-t', 'You deleted ' + delSay(p)), h('div.lab-del-f', h('span.tiny.muted', delWhen(p.at) + ' · ' + who + ' will decide')));
    }
    if (!dd.length && !ww.length) rows.push(h('p.lab-sh-p.tiny.muted', 'Nothing waiting. When someone deletes a card, a note, a theme or an aim from what you share, it waits here until another person who edits it approves; until then everyone else keeps it.'));
    else rows.push(h('p.lab-sh-p.tiny.muted', 'Deletions waiting for approval in ' + where + '. Everyone else keeps what was deleted until someone decides.'));
    [['In this note', true], ['Elsewhere in ' + where, false]].forEach(function (g) {
      var a = dd.filter(function (p) { return inNote(p, d) === g[1]; }), b = ww.filter(function (p) { return inNote(p, d) === g[1]; });
      if (!a.length && !b.length) return;
      rows.push(h('p.lab-del-gh', g[0]));
      a.forEach(function (p) { rows.push(decideRow(p)); }); b.forEach(function (p) { rows.push(waitRow(p)); });
    });
    pop.replaceChildren(head, h('div.lab-del-list', rows));
    var c = DEL.btn && DEL.btn.getBoundingClientRect(), W = pop.offsetWidth || 380;
    if (c) { pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, c.left)) + 'px'; pop.style.top = (c.bottom + 6) + 'px'; }
  }
  try {
    setTimeout(delLoad, 2500);
    DEL.timer = setInterval(function () { if (!document.hidden) delLoad(); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) delLoad(); });
    var oSetTitle = App.setTitle; App.setTitle = function () { var r = oSetTitle.apply(this, arguments); try { delPaint(); } catch (e) { warn('history', e); } return r; };   // every page: History on a shared note, nothing elsewhere
    var st17 = document.getElementById('lab-mode-css');
    if (st17) st17.textContent += '.lab-histbtn{flex:none;align-self:center;display:inline-flex;align-items:center;gap:5px;height:24px;margin-left:2px;padding:0 8px 0 6px;border:1px solid transparent;border-radius:12px;' +
      'background:transparent;color:var(--ink-3);font:500 11.5px/1 var(--f-d,system-ui);cursor:pointer;white-space:nowrap}' +
      '.lab-histbtn svg{width:15px;height:15px}.lab-histbtn:hover{border-color:var(--rule-2);background:var(--surface);color:var(--ink)}' +
      '.lab-histbtn.ask{color:var(--teal)}.lab-histbtn b{min-width:16px;height:16px;border-radius:8px;background:var(--teal);color:var(--surface);font:600 10px/16px var(--f-m,monospace);text-align:center;padding:0 4px}' +
      '.lab-delpop{width:380px}.lab-del-list{overflow:auto;display:flex;flex-direction:column;gap:8px}.lab-del-row{border:1px solid var(--rule);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:6px}' +
      '.lab-del-row.mine{background:var(--surface-2)}.lab-del-t{font-size:13px;line-height:1.4}.lab-del-f{display:flex;align-items:center;gap:8px}.lab-del-b{margin-left:auto;display:inline-flex;gap:6px}' +
      '.lab-del-gh{margin:6px 0 0;font:500 10px/1.3 var(--f-m,monospace);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-3)}' +
      'body.mobile .lab-histbtn span{display:none}';
  } catch (e) { warn('deletions', e); }
  /* ---- 18. Merged changes to review: each person's version in their colour, until you have looked (V3.933) ----
     Alex: "If you both change the same line differently, both versions stay there, one after the other. if this happens
     color the variations per user" — then: "the colors can go to normal. this color variation should be for quick review
     scans only not persistent for all time. after a user reviews the change it should not be colored any more. users can
     accept all changes, or run through a group of changes at a time (with a next button). changes need not be super
     granular, we can cluster them by area. and just bring the user to the next area of change to accept or comment on."
     The hub's merge (functions/scientia-merge.js) marks each version {type:'fmt', s:'by0'…'by5', who}; the editor draws it
     as span.fby<n>. An AREA is a card with such marks. Review: a chip ("3 merged changes to review") opens a bar that
     takes you to each area in turn — Accept (the colour goes), Comment (a comment card wired to it; reviewed too),
     Next, Accept all. In a note only you have, accepting removes the marks; in a shared one it is yours alone: the ids
     you reviewed are kept in your settings (reviewedMerges, synced to your devices) and hidden by a generated rule, so
     your collaborator still sees their colours until they review. */
  try {
    var BY_HUE = ['#0E6F66', '#2F6FB0', '#9E2A62', '#A8571A', '#1B7A43', '#6B4FA3'], css18 = '';
    BY_HUE.forEach(function (c, i) {
      css18 += '.fby' + i + '{color:color-mix(in srgb,' + c + ' 78%,var(--ink));background:color-mix(in srgb,' + c + ' 12%,transparent);' +
        'box-shadow:inset 2px 0 0 color-mix(in srgb,' + c + ' 70%,transparent);border-radius:2px;padding-left:3px}';
    });
    css18 += '.li-mk [class*="fby"]{box-shadow:none;background:none;padding-left:0}';   // a list line: the bullet takes the colour, the bar and tint go with the text
    css18 += '.lab-topchips{position:fixed;z-index:8990;top:calc(10px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;gap:8px;pointer-events:none}' +
      '.lab-topchips>*{pointer-events:auto}' +
      '.lab-rvchip{display:inline-flex;align-items:center;gap:6px;padding:5px 12px 5px 9px;border-radius:16px;border:1px solid color-mix(in srgb,#6B4FA3 45%,transparent);background:var(--surface);color:color-mix(in srgb,#6B4FA3 80%,var(--ink));font:500 12.5px/1.2 var(--f-d,system-ui);cursor:pointer;box-shadow:0 6px 18px -10px rgba(36,33,28,.45)}' +
      '.lab-rvchip svg{width:16px;height:16px}' +
      '.lab-rvbar{position:fixed;z-index:8991;top:calc(48px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(560px,calc(100vw - 16px));box-sizing:border-box;display:flex;flex-direction:column;gap:7px;padding:9px 12px;' +
      'background:var(--surface);color:var(--ink);border:1px solid var(--rule-2);border-radius:10px;box-shadow:0 18px 40px -18px rgba(36,33,28,.45);font-size:13px}' +
      '.lab-rv-top{display:flex;align-items:center;gap:8px}.lab-rv-top b{font-size:12.5px}.lab-rv-n{color:var(--ink-3);font:500 11.5px/1 var(--f-m,monospace)}.lab-rv-x{margin-left:auto;border:0;background:none;font-size:18px;line-height:1;cursor:pointer;color:var(--ink-3)}' +
      '.lab-rv-what{line-height:1.4}.lab-rv-who i{font-style:normal;padding:0 4px;border-radius:3px}.lab-rv-acts{display:flex;gap:6px;flex-wrap:wrap}.lab-rv-acts .sp{flex:1}' +
      '.lab-rv-c{width:100%;box-sizing:border-box;min-height:54px;font:inherit;resize:vertical}' +
      '.lab-rv-who i{box-shadow:none;padding:0 4px}' +
      '@media (max-width:1100px){.lab-topchips{top:calc(82px + env(safe-area-inset-top))}.lab-rvbar{top:calc(120px + env(safe-area-inset-top))}}' +   /* the header has no room in the middle: below the tabs */
      'body.mobile .lab-rvbar{top:calc(44px + env(safe-area-inset-top))}';
    var st18 = document.getElementById('lab-mode-css'); if (st18) st18.textContent += css18;
    PILL_ICONS['arrows-right-left'] = '<path stroke-linecap="round" stroke-linejoin="round" d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"/>';

    var RV = { areas: [], i: 0, bar: null, chip: null, style: null, commenting: false };
    LAB.review = RV;
    var BY = /^by\d$/;
    function topChips() { var c = document.querySelector('.lab-topchips'); if (!c) { c = h('div.lab-topchips.nopan'); document.body.append(c); } return c; }
    LAB.topChips = topChips;
    function reviewed() { var st = (typeof settings === 'function' ? settings() : {}) || {}; return new Set(Array.isArray(st.reviewedMerges) ? st.reviewedMerges : []); }
    function byMarks(b) { return ((b && b.body && b.body.marks) || []).filter(function (m) { return m && m.type === 'fmt' && BY.test(m.s); }); }
    var sharedNote = LAB.sharedNote;   // V3.990: one definition, in section 17
    /** The areas still to review, note by note, in each note's card order. */
    function scan() {
      var seen = reviewed(), out = [];
      (DB.all('blocks') || []).forEach(function (b) {
        if (b.status === 'removed') return;
        var ms = byMarks(b).filter(function (m) { return !seen.has(m.id); }); if (!ms.length) return;
        var d = M.doc(b.docId); if (!d) return;
        var who = [], hue = {}; ms.forEach(function (m) { if (m.who && who.indexOf(m.who) < 0) { who.push(m.who); hue[m.who] = m.s; } });
        out.push({ blockId: b.id, docId: d.id, ids: ms.map(function (m) { return m.id; }), who: who, hue: hue,
          title: d.title || 'Untitled note', name: (typeof M.blockName === 'function' ? M.blockName(b) : b.label) || 'a card', order: (d.blockIds || []).indexOf(b.id), modified: d.modified || '' });
      });
      out.sort(function (x, y) { return x.docId === y.docId ? x.order - y.order : String(y.modified).localeCompare(String(x.modified)); });
      return out;
    }
    /** Colours you have reviewed go, the area you are on is outlined: one generated rule, so re-renders keep it. */
    function paintStyle() {
      if (!RV.style) { RV.style = h('style', { id: 'lab-review-css' }); document.head.append(RV.style); }
      var ids = [...reviewed()], cur = RV.bar && RV.areas[RV.i];
      RV.style.textContent = (ids.length ? ids.map(function (id) { return '[data-m="' + String(id).replace(/"/g, '') + '"]'; }).join(',') + '{color:inherit!important;background:none!important;box-shadow:none!important;padding-left:0!important}' : '') +
        (cur ? '[data-id="' + cur.blockId + '"]{outline:2px solid color-mix(in srgb,#6B4FA3 60%,transparent);outline-offset:4px;border-radius:6px}' : '');
    }
    /** Reviewed: in a note only you have, the marks go from the card; in a shared one, you remember the ids (yours alone). */
    function markReviewed(areas) {
      var seen = reviewed(), shared = false;
      areas.forEach(function (a) {
        var b = M.block(a.blockId), d = M.doc(a.docId); if (!b) return;
        if (sharedNote(d)) { shared = true; a.ids.forEach(function (id) { seen.add(id); }); return; }
        var keep = (b.body.marks || []).filter(function (m) { return a.ids.indexOf(m.id) < 0; });
        M.saveBlockBody(b, Object.assign({}, b.body, { marks: keep }));
      });
      if (shared) {   // keep only ids that still exist somewhere, so the list doesn't grow without end
        var live = new Set(); (DB.all('blocks') || []).forEach(function (b) { byMarks(b).forEach(function (m) { live.add(m.id); }); });
        var st = Object.assign({}, DB.get('settings', 'main') || DEFAULT_SETTINGS, { reviewedMerges: [...seen].filter(function (id) { return live.has(id); }) });
        DB.put('settings', st);
      }
      if (typeof changed === 'function') changed();
    }
    function chipPaint() {
      var n = RV.bar ? RV.areas.length : scan().length;
      if (!n) { if (RV.chip) { RV.chip.remove(); RV.chip = null; } paintStyle(); return; }
      var say = n === 1 ? '1 merged change to review' : n + ' merged changes to review';
      if (!RV.chip) { RV.chip = h('button.lab-rvchip', { type: 'button', on: { pointerdown: function (e) { e.stopPropagation(); }, click: function (e) { e.stopPropagation(); RV.bar ? closeBar() : start(); } } }); topChips().prepend(RV.chip); }
      RV.chip.title = say + ' — two people changed the same lines; each version is in its writer’s colour until you have looked';
      RV.chip.innerHTML = pic('arrows-right-left') + '<span></span>'; RV.chip.lastChild.textContent = say;
      paintStyle();
    }
    LAB.reviewRefresh = chipPaint;
    function start() { RV.areas = scan(); RV.i = 0; RV.commenting = false; if (!RV.areas.length) return chipPaint(); go(); }
    function go() {
      if (!RV.areas.length) { closeBar(); toast('All merged changes reviewed'); return; }
      if (RV.i >= RV.areas.length) RV.i = 0;
      App.openBlock(RV.areas[RV.i].blockId); RV.commenting = false; barPaint();
    }
    function closeBar() { if (RV.bar) { RV.bar.remove(); RV.bar = null; } RV.areas = []; chipPaint(); }
    function done(list, said) { markReviewed(list); var gone = new Set(list.map(function (a) { return a.blockId; })); RV.areas = RV.areas.filter(function (a) { return !gone.has(a.blockId); }); if (said) toast(said); go(); }
    function barPaint() {
      var a = RV.areas[RV.i]; if (!a) return closeBar();
      if (!RV.bar) { RV.bar = h('div.lab-rvbar.nopan', { role: 'dialog', 'aria-label': 'Review merged changes', on: { pointerdown: function (e) { e.stopPropagation(); }, keydown: function (e) { e.stopPropagation(); } } }); document.body.append(RV.bar); }
      var who = a.who.map(function (w) { return h('i.f' + (a.hue[w] || 'by0'), w); });
      var whoLine = h('span.lab-rv-who'); who.forEach(function (x, k) { if (k) whoLine.append(k === who.length - 1 ? ' and ' : ', '); whoLine.append(x); });
      var rows = [h('div.lab-rv-top', h('b', 'Merged changes'), h('span.lab-rv-n', (RV.i + 1) + ' of ' + RV.areas.length), h('button.lab-rv-x', { type: 'button', title: 'Close (they stay to review)', 'aria-label': 'Close', on: { click: closeBar } }, '×')),
        h('div.lab-rv-what', '“' + snippet(a.name, 50) + '” in ' + snippet(a.title, 50) + ' — ', whoLine, a.who.length > 1 ? ' both changed the same lines; each version is in its writer’s colour.' : ' changed lines whose place was removed; they are at the end of the card.')];
      if (RV.commenting) {
        var ta = h('textarea.inp.lab-rv-c', { placeholder: 'Your comment on this change (it goes beside the card, wired to it)' });
        rows.push(ta, h('div.lab-rv-acts', h('span.sp'), h('button.btn.sm', { type: 'button', on: { click: function () { RV.commenting = false; barPaint(); } } }, 'Cancel'),
          h('button.btn.sm.pri', { type: 'button', on: { click: function () {
            var t = ta.value.trim(); if (!t) return ta.focus();
            var b = M.block(a.blockId); if (!b) return done([a]);
            var c = M.addBlock(a.docId, a.blockId, { label: 'Comment on the merge', body: { text: t, marks: [] } });
            if (c) { if (b.x != null) { c.x = b.x + (b.w || 392) + 60; c.y = b.y; DB.put('blocks', c); } M.wire(c.id, a.blockId, 'comments'); }
            done([a], 'Comment added');
          } } }, 'Add comment')));
        RV.bar.replaceChildren.apply(RV.bar, rows); setTimeout(function () { ta.focus(); }, 0);
      } else {
        rows.push(h('div.lab-rv-acts',
          h('button.btn.sm.pri', { type: 'button', title: 'Keep the card as it is now and take the colour off', on: { click: function () { done([a]); } } }, 'Accept'),
          h('button.btn.sm', { type: 'button', on: { click: function () { RV.commenting = true; barPaint(); } } }, 'Comment'),
          h('button.btn.sm', { type: 'button', disabled: RV.areas.length < 2, on: { click: function () { RV.i = (RV.i + 1) % RV.areas.length; go(); } } }, 'Next →'),
          h('span.sp'),
          h('button.btn.sm', { type: 'button', title: 'Take the colour off every merged change', on: { click: function () { done(RV.areas.slice(), 'All merged changes accepted'); } } }, 'Accept all (' + RV.areas.length + ')')));
        RV.bar.replaceChildren.apply(RV.bar, rows);
      }
      paintStyle();
    }
    setTimeout(chipPaint, 2000);
    setInterval(function () { if (!document.hidden && !RV.bar) chipPaint(); }, 20000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !RV.bar) chipPaint(); });
    document.addEventListener('pointerover', function (e) {
      var sp = e.target && e.target.closest && e.target.closest('[class*="fby"][data-m]'); if (!sp || sp.title) return;
      var host = sp.closest('[data-id]'), b = host && M.block(host.getAttribute('data-id'));
      var m = b && b.body && (b.body.marks || []).filter(function (x) { return x.id === sp.getAttribute('data-m'); })[0];
      if (m && m.who && !reviewed().has(m.id)) sp.title = m.who + '’s version — review merged changes from the chip at the top';
    }, true);
  } catch (e) { warn('merged changes', e); }
  /* ---- 20. Manuscripts: a paper you write in RM, written here too (V4.133, CodeLog/ClaudesPlan/V4.133_scientia_manuscript.md) ----
     Phase 6 of the paper program (Alex, 2026-12-03: "one paper, two doors"). A paper you write in RM's paper builder is
     already a project here (the hub's rmDraftId); its project gains Write, which opens a section as a page of its own
     (#/manuscript/<paper>/<section>, lit under the Portfolio tab), with the paper's tools, comments and who else is in
     it, and Beside a note, which puts that page in half the window with the note live in the other. The project's
     pane lists the manuscript's sections from its latest saved version (one read, kept a minute). A manuscript card
     (V4.138: + Insert → Manuscript…, or /manuscript) keeps the manuscript in a note with its sections; a section opens
     to its paragraphs, and Pop out puts one beside the card as its paragraph card, to which notes are connected. The editor itself is rm/scientia/manuscript.js with the paper core, loaded on first
     use, on the website only; the installed app links to the lab site. Feature `manuscript` (Settings → Features).
     Not in the simple notebook. */
  try { if (!LAB.simple) (function () {
    var DESK = !!window.SIS_DESKTOP, MS_V = '4.164';
    var MSF = { v: {}, at: {}, ttl: 60 * 1000, last: null, page: null, p: null };
    LAB.manuscripts = MSF;
    function msOn() { try { return !FEAT || !FEAT.on || FEAT.on('manuscript'); } catch (e) { return true; } }
    function route(paperId, sectionId) { return '#/manuscript/' + encodeURIComponent(paperId) + (sectionId ? '/' + encodeURIComponent(sectionId) : ''); }
    function siteLink(paperId, sectionId) { return '/rm/pages/notebook.html?notebook=scientia&ms=' + encodeURIComponent(paperId) + (sectionId ? '/' + encodeURIComponent(sectionId) : ''); }
    function stLabel(s) { return s === 'complete' ? 'complete' : s === 'needs_revision' ? 'needs revision' : 'draft'; }
    function loadMs() {
      if (window.SIS_MS) return Promise.resolve(window.SIS_MS);
      if (MSF.p) return MSF.p;
      MSF.p = new Promise(function (res, rej) {
        var s = document.createElement('script'); s.src = '/rm/scientia/manuscript.js?v=' + MS_V;
        s.onload = function () { if (window.SIS_MS) { hookMs(window.SIS_MS); res(window.SIS_MS); } else { MSF.p = null; rej(new Error('manuscript.js did not start')); } };
        s.onerror = function () { MSF.p = null; rej(new Error('The manuscript editor did not load. Check the connection and try again.')); };
        document.head.appendChild(s);
      });
      return MSF.p;
    }
    LAB.loadManuscript = loadMs;
    /** The paper's latest saved version (papers/{id}/versions, newest): its title, words and sections. One read, kept a minute. */
    function latest(paperId) {
      var now = Date.now();
      if (paperId in MSF.v && now - MSF.at[paperId] < MSF.ttl) return Promise.resolve(MSF.v[paperId]);
      if (DESK || !window.firebase || !firebase.firestore || !window.__sisCloud) return Promise.resolve(null);
      return Promise.resolve(__sisCloud.ready).then(function (u) {
        if (!u) return null;
        return firebase.firestore().collection('papers').doc(paperId).collection('versions').orderBy('n', 'desc').limit(1).get().then(function (q) {
          var d = q.docs[0] ? q.docs[0].data() : null;
          var v = d ? { n: d.n, atMs: d.atMs || 0, title: d.title || '', words: d.words || 0,
            sections: (d.sections || []).map(function (s) { return { id: s.id, label: s.label || 'Section', status: s.status || 'draft', words: s.words || 0 }; }) } : null;
          MSF.v[paperId] = v; MSF.at[paperId] = Date.now(); return v;
        }, function (e) { warn('manuscript versions', e && e.message); MSF.v[paperId] = null; MSF.at[paperId] = Date.now(); return null; });
      });
    }
    LAB.manuscriptLatest = latest;

    /* the page: a route of its own */
    function release() { MSF.tok = null; if (MSF.page) { try { MSF.page.unmount(); } catch (e) { warn('manuscript unmount', e); } MSF.page = null; } }
    VIEWS.manuscript = {
      title: true,
      render: function (paperId, sectionId) {
        release();
        if (!paperId) { App.setTitle('Manuscript', null); return h('div.page', h('div.eyebrow', 'Manuscript'), h('p.stand', 'Open a manuscript from its project in the Portfolio: Write.')); }
        if (DESK) {
          App.setTitle('Manuscript', [h('span', 'on the lab site')]);
          return h('div.page', h('div.eyebrow', 'The lab site'), h('h1.title', 'Manuscript'),
            h('p.stand', 'A manuscript you write in RM opens on the lab site, in the Lab Notebook. This app shows each manuscript card’s sections and each paragraph card’s text, read only.'),
            h('div.card.flat', h('div.row', btn('pri', 'Open on the lab site', function () { openRM(siteLink(paperId, sectionId)); }))));
        }
        if (!msOn()) { App.setTitle('Manuscript', null); return h('div.page', h('p.stand', 'Manuscripts are turned off in Settings → Features.')); }
        var el = h('div.ms-host'), tok = MSF.tok = {};
        App.setTitle('Manuscript', [h('span', 'opening…')]);
        loadMs().then(function (MS) {
          if (MSF.tok !== tok || App.route.name !== 'manuscript' || App.route.args[0] !== paperId) return;   // drawn again, or left, meanwhile
          MSF.page = MS.page(el, paperId, sectionId, { back: backTo, onSection: function (id) {
            if (id === sectionId) return;   // the first section, when the link named none: the address says which
            try { history.replaceState(null, '', route(paperId, id)); App.route = App.parse(); } catch (e) {}
          } });
        }, function (e) { el.replaceChildren(h('div.ms-fail', h('b', 'The manuscript did not open.'), h('div', String(e.message || e)))); });
        return el;
      },
      update: function () {}   // the same section: the page keeps itself up to date (a redraw would drop the caret)
    };
    TABOF.manuscript = 'portfolio';
    /* V4.140 (Alex: "if i open as a page i need a way to go back to the note i was just on") — the note the page was
       opened from, and the card on it if a card opened it. Recorded as the address changes, in the capture phase so
       that it is known before the app draws the page; moving between sections keeps it; arriving from anywhere but
       a note (the Portfolio, a link) clears it, and the page's head then offers the Portfolio as before. */
    MSF.from = null; MSF.fromCard = null;
    function routeOf(url) { var i = String(url || '').indexOf('#'), p = (i >= 0 ? String(url).slice(i) : '#/home').slice(2).split('/'); return { name: p[0] || 'home', args: p.slice(1).map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } }) }; }
    addEventListener('hashchange', function (e) {
      var to = routeOf(e.newURL), was = routeOf(e.oldURL), card = MSF.fromCard; MSF.fromCard = null;
      if (to.name !== 'manuscript') return;
      if (was.name === 'doc' && was.args[0]) MSF.from = { docId: was.args[0], cardId: card && card.docId === was.args[0] ? card.id : null };
      else if (was.name !== 'manuscript') MSF.from = null;
    }, true);
    function backTo() {
      var f = MSF.from, d = f && M.doc(f.docId); if (!d || d.deleted) return null;
      var c = f.cardId && M.block(f.cardId), onIt = c && c.status === 'live' && c.docId === d.id;
      return { label: snippet(d.title || 'Untitled', 40), title: 'Back to “' + (d.title || 'Untitled') + '”' + (onIt ? ', at the card you opened this from' : ''),
        go: function (e) { if (onIt) App.jump(c.id, e); else App.jump(d.id, e, true); } };
    }
    LAB.manuscriptBack = backTo;
    /** Open a manuscript as a page from a card on a note: the page then offers the way back to that card. */
    function openPage(b, paperId, sectionId) { if (b && b.id) MSF.fromCard = { id: b.id, docId: b.docId }; App.go(route(paperId, sectionId)); }
    addEventListener('hashchange', function () {
      var r = App.parse();
      if (r.name !== 'manuscript') release();
      if (r.name === 'doc' && r.args[0]) MSF.last = r.args[0];
    });
    try { var r0 = App.parse(); if (r0.name === 'doc') MSF.last = r0.args[0]; } catch (e) {}
    LAB.lastDoc = function () { return MSF.last && M.doc(MSF.last) ? MSF.last : null; };

    /* the Portfolio: Write on a project that has a manuscript, and its sections in the project's pane */
    var PVm = VIEWS.portfolio;
    var oActs = PVm.actions;
    PVm.actions = function (r) {
      var out = oActs.apply(this, arguments), p = r && r.p;
      if (p && p.rmDraftId && msOn() && !DESK) out.splice(1, 0, btn('xs pri', 'Write', function () { App.go(route(p.rmDraftId)); }, 'Its manuscript, here: a section as a page, beside a note too'));
      return out;
    };
    var oDetail = PVm.detail;
    PVm.detail = function (row) {
      var body = oDetail.apply(this, arguments), p = row && row.p;
      try {
        if (p && p.rmDraftId && msOn() && !DESK && body && body.querySelector) {
          var list = h('div.lab-ms-secs', h('div.tiny.muted', 'The manuscript’s sections…'));
          var acts = body.querySelector('.pf-acts'); if (acts) acts.after(list); else body.append(list);
          latest(p.rmDraftId).then(function (v) {
            if (!v || !v.sections.length) { list.replaceChildren(h('div.tiny.muted', 'Its sections are listed here once the manuscript keeps a version; Write opens it now.')); return; }
            list.replaceChildren(h('div.lab-ms-sh', h('span', 'Manuscript'), h('span.tiny.muted', plural(v.words, 'word') + ' · as kept ' + fmtDay(new Date(v.atMs || Date.now())))),
              v.sections.map(function (s) {
                return h('a.lab-ms-sr' + (s.status === 'complete' ? '.done' : ''), { href: route(p.rmDraftId, s.id), title: 'Open this section' },
                  h('span', s.label), h('span.tiny.muted', stLabel(s.status) + ' · ' + plural(s.words, 'word')));
              }));
          });
        }
      } catch (e) { warn('manuscript detail', e); }
      return body;
    };

    /* ---- the manuscript card (V4.138; Alex, 2026-12-04: "I dont want the option of the section instead, i want to just
       choose the paper … this loads a card with sections and from this card we can pop out a new connection card for a
       specific paragraph, we can associate notes to these connection cards") ----
       + Insert → Manuscript… (or /manuscript) asks only which manuscript. The card lists its sections; a section opens to
       its paragraphs, and Pop out on one puts its paragraph card (the connection card, below) beside this card. The
       card keeps a copy of the sections (search, the installed app); it shows them as the paper has them now when the
       paper is open here (nothing read), else as its latest saved version has them (one read, kept a minute). Opening
       a section opens the paper (once a minute at most, and only on that click); a redraw of the note never does. A
       card from V4.133 (one section) draws as a manuscript card with that section. */
    var MSOPEN = {}, MSPARA = {}, MSPARAP = {};   // a card's open section; a section's paragraphs as last read; reads under way
    function secsCopy(list) { return (list || []).map(function (s) { return { id: s.id, label: s.label || 'Section', status: s.status || 'draft', words: s.words || 0 }; }); }
    function msText(title, secs) { return 'Manuscript: ' + (title || '') + (secs && secs.length ? '\n' + secs.map(function (s) { return s.label; }).join(' · ') : ''); }
    function snap14(v) { return Math.round((v || 0) / 14) * 14; }
    function boxH(id, def) { var el = document.querySelector('.box[data-id="' + id + '"]'); return (el && el.offsetHeight) || def; }
    /* where a new card goes: a column to the right of `of`, below the cards already in that column */
    function besideOf(of, w, others) {
      var x = snap14((of.x || 0) + (of.w || 420) + 56), y = of.y || 0;
      others.forEach(function (c) { if ((c.x || 0) >= x - 20 && (c.x || 0) < x + (w || 460)) y = Math.max(y, (c.y || 0) + boxH(c.id, 200) + 28); });
      return { x: x, y: snap14(y) };
    }
    function paraKey(paperId, sectionId) { return paperId + '|' + sectionId; }
    function readParas(paperId, sectionId) {
      var k = paraKey(paperId, sectionId);
      if (MSPARAP[k]) return MSPARAP[k];
      MSPARAP[k] = loadMs().then(function (MS) { return MS.paragraphs(paperId, sectionId); }).then(function (got) {
        delete MSPARAP[k]; MSPARA[k] = { at: Date.now(), got: got }; return got;
      }, function (e) { delete MSPARAP[k]; throw e; });
      return MSPARAP[k];
    }
    /* the card's copy of the sections, rewritten when the paper (read on a click) says something else */
    function keepSecs(cardId, got) {
      var bb = M.block(cardId); if (!bb || !bb.ms || !got) return;
      var secs = secsCopy(got.sections), title = got.title || bb.ms.paper || '';
      if (JSON.stringify(secs) === JSON.stringify(bb.ms.sections || null) && title === bb.ms.paper) return;
      bb.ms.sections = secs; bb.ms.paper = title; bb.ms.at = Date.now(); if (title) bb.label = title;
      bb.body = { text: msText(title, secs), marks: [] };
      DB.put('blocks', bb); changed();
    }
    function popOut(cardId, x) {
      var card = M.block(cardId); if (!card || !card.ms) return null;
      var m = card.ms, have = cardsFor(m.paperId, x.blockId).filter(function (c) { return c.docId === card.docId; })[0];
      if (have) { App.jump(have.id); return have; }
      var at = besideOf(card, 460, cardsFor(m.paperId).filter(function (c) { return c.docId === card.docId; }));
      var nb = placePara(card.docId, m.paperId, m.paper || card.label || '', x, '', at);
      if (window.SIS_MS) SIS_MS.redecorate(m.paperId);
      toast(paraLabel(x) + ' is on this note: write in it, and connect notes to it (+ Note…).', 4500);
      return nb;
    }
    LAB.popOutParagraph = popOut;
    function msCard(b, d, pane, ro) {
      var m = b.ms || {}, dry = false; try { dry = !!DocView.dry; } catch (e) {}
      var secs = m.sections || (m.sectionId ? [{ id: m.sectionId, label: m.label || 'Section', status: m.status || 'draft', words: m.words || 0 }] : []);
      var now = !DESK && !dry && window.SIS_MS && SIS_MS.summaryNow ? SIS_MS.summaryNow(m.paperId) : null;
      if (now) secs = now.sections;
      var open = MSOPEN[b.id] || '', live = !DESK && !dry && !ro && msOn();
      /* V4.164 — the sockets: what this notebook connected to the manuscript, placed as the paper has it when it is open here */
      var sockLive = live && socksOn(), nowS = !DESK && !dry && socksOn() ? liveOf(m.paperId) : null;
      if (nowS) reconcile(m.paperId, nowS);
      var wl = socksOn() && m.paperId ? linksOf(m.paperId) : [], wix = {};
      if (nowS) nowS.blocks.forEach(function (x) { wix[x.rid] = x.index; });
      var sortW = function (ws) { return ws.slice().sort(function (a, c) { return ((wix[a.r] != null ? wix[a.r] : 1e9) - (wix[c.r] != null ? wix[c.r] : 1e9)) || ((a.at || 0) - (c.at || 0)); }); };
      var secW = function (sid) { return sortW(wl.filter(function (L) { return L.k !== 'value' && L.sec === sid; })); };
      var wrow = function (ws, cls) { return h('div.lab-ms-ws' + (cls || ''), ws.map(function (L) { return widget(L, nowS, sockLive); })); };
      var meta = h('div.lab-ms-m');
      var setMeta = function (list) { var w = 0; list.forEach(function (s) { w += s.words || 0; }); meta.textContent = plural(list.length, 'section') + ' · ' + plural(w, 'word'); };
      setMeta(secs);
      var list = h('div.lab-ms-list');
      var el = h('div.lab-ms.lab-ms-card', { 'data-paper': m.paperId || '' }, m.paper && m.paper !== b.label ? h('div.lab-ms-p', m.paper) : null, meta, list);
      var redraw = function () { var bb = M.block(b.id) || b, nu = msCard(bb, d, pane, ro); if (el.isConnected) el.replaceWith(nu); };
      el._redraw = redraw;   // V4.164: a connection made, moved or taken out draws the card again
      var drawRows = function (rows) {
        list.replaceChildren.apply(list, rows.length ? rows.map(function (s) {
          var isOpen = live && open === s.id;
          var row = h('div.lab-ms-sec' + (isOpen ? '.open' : '') + (s.status === 'complete' ? '.done' : ''), { 'data-sec': s.id },
            h('div.lab-ms-sh2',
              live ? h('button.lab-ms-sb', { type: 'button', title: isOpen ? 'Close this section' : 'Its paragraphs: pop one out to connect notes to it',
                on: { click: function (e) { e.stopPropagation(); MSOPEN[b.id] = isOpen ? '' : s.id; redraw(); } } },
                h('span.lab-ms-car', isOpen ? '▾' : '▸'), h('span.lab-ms-sl', s.label))
                : h('span.lab-ms-sb', h('span.lab-ms-sl', s.label)),
              h('span.lab-ms-sm', stLabel(s.status) + ' · ' + plural(s.words, 'word')),
              sockLive ? h('button.btn.xs.ghost.lab-ms-sock', { type: 'button', title: 'Connect an image panel, an equation, a table or a note to this section (or draw a wire from one onto it)', on: { click: function (e) { e.stopPropagation(); sockPick(b, s.id); } } }, '+') : null,
              live ? h('button.btn.xs.ghost.lab-ms-pg', { type: 'button', title: 'This section as a page', on: { click: function (e) { e.stopPropagation(); openPage(b, m.paperId, s.id); } } }, 'Page') : null));
          var ws = secW(s.id);
          if (!isOpen && ws.length) row.append(wrow(ws));   // V4.164: the section's widgets (between its paragraphs when it is open)
          if (isOpen) row.append(parasBox(s));
          return row;
        }) : [h('div.lab-ms-none', 'No sections yet: start the manuscript in the Manuscript Builder.')]);
      };
      function parasBox(s) {
        var box = h('div.lab-ms-paras'), k = paraKey(m.paperId, s.id);
        var got = (window.SIS_MS && SIS_MS.paragraphsNow && SIS_MS.paragraphsNow(m.paperId, s.id)) || (MSPARA[k] && MSPARA[k].got);
        if (got) { fillParas(box, s, got.paras || []); return box; }
        box.append(h('div.lab-ms-none', 'Opening the manuscript…'));
        readParas(m.paperId, s.id).then(function (g) {
          keepSecs(b.id, g);
          if (box.isConnected) fillParas(box, s, g.paras || []);
        }, function (e) { if (box.isConnected) box.replaceChildren(h('div.lab-ms-why', String((e && e.message) || e))); });
        return box;
      }
      function fillParas(box, s, paras) {
        var ws = secW(s.id), known = function (L) { return wix[L.r] != null; };
        if (!paras.some(function (x) { return x.kind === 'paragraph'; }) && !ws.length) { box.replaceChildren(h('div.lab-ms-none', 'No paragraphs in this section yet.')); return; }
        /* V4.164 — each widget where its block is (after the paragraph before it); a note link, or one whose place is not known, first */
        var rows = [], top = ws.filter(function (L) { return !known(L); }), first = paras.length && paras[0].index != null ? paras[0].index : 1e9;
        if (top.length) rows.push(wrow(top));
        var before = ws.filter(function (L) { return known(L) && wix[L.r] < first; });
        if (before.length) rows.push(wrow(before, '.in'));
        paras.forEach(function (x, j) {
          rows.push(paraRow(x));
          var lo = x.index, hi = j + 1 < paras.length && paras[j + 1].index != null ? paras[j + 1].index : 1e9;
          var here = lo == null ? [] : ws.filter(function (L) { return known(L) && wix[L.r] > lo && wix[L.r] < hi; });
          if (here.length) rows.push(wrow(here, '.in'));
        });
        box.replaceChildren.apply(box, rows);
      }
      function paraRow(x) {
          if (x.kind === 'subheading') return h('div.lab-ms-ph', { 'data-block': x.blockId }, x.text);
          var on = cardsFor(m.paperId, x.blockId).filter(function (c) { return c.docId === b.docId; })[0];
          var nn = on ? notesOf(on.id).length : 0;
          return h('div.lab-ms-pr' + (on ? '.on' : ''), { 'data-block': x.blockId },
            h('span.lab-ms-pn', '¶' + x.paragraph),
            h('span.lab-ms-pt', snippet(x.plain || '', 150) || '(empty)'),
            on ? h('button.btn.xs.ghost.lab-ms-go', { type: 'button', title: 'Its card on this note' + (nn ? ', with ' + plural(nn, 'note') + ' connected' : ''), on: { click: function (e) { e.stopPropagation(); App.jump(on.id, e); } } }, nn ? 'On this note · ' + plural(nn, 'note') : 'On this note')
              : h('button.btn.xs.lab-ms-out', { type: 'button', title: 'A connection card for this paragraph, beside this one: write in it, and connect notes to it', on: { click: function (e) { e.stopPropagation(); popOut(b.id, x); } } }, 'Pop out'));
      }
      drawRows(secs);
      /* V4.164 — the values registered from this notebook (a value is the manuscript's, not a section's), and a manuscript that could not be reached */
      var vl = wl.filter(function (L) { return L.k === 'value'; });
      if (vl.length) el.append(h('div.lab-ms-vals', h('span.lab-ms-vh', 'Values'), vl.map(function (L) { return widget(L, nowS, sockLive); })));
      var fl = MSK.fail[m.paperId];
      if (fl && sockLive) el.append(h('div.lab-ms-why.lab-ms-fail', 'The manuscript could not be reached (' + snippet(fl.why, 90) + '): what changed waits' + (fl.stopped ? '. ' : '; next try at ' + fmtTime(new Date(fl.next)) + '. '),
        h('button.btn.xs', { type: 'button', on: { click: function (e) { e.stopPropagation(); tryAgain(m.paperId); } } }, 'Try again')));
      if (dry) return el;
      var first = function () { return open || (secs[0] && secs[0].id) || ''; };
      var acts = DESK ? [btn('xs pri', 'Open on the lab site', function () { openRM(siteLink(m.paperId, first())); })]
        : [btn('xs pri', 'Open', function () { openPage(b, m.paperId, first()); }, 'The manuscript as a page, at this section'),
          btn('xs', 'Beside', function () { loadMs().then(function (MS) { MS.beside(m.paperId, first()); }, function (e) { toast(String(e.message || e), 5000); }); }, 'The manuscript in half the window, this note in the other')];
      el.append(h('div.row', acts));
      /* not open here: the latest saved version, if it is newer than the card's copy */
      if (!DESK && !now && m.paperId) latest(m.paperId).then(function (v) {
        if (!v || !v.sections.length || (m.at && v.atMs && v.atMs <= m.at) || !el.isConnected) return;
        setMeta(v.sections); drawRows(v.sections);
      });
      return el;
    }
    function placeManuscript(d, p, proj, got) {
      var title = (got && got.title) || proj.name || 'Manuscript', secs = secsCopy(got && got.sections);
      var b = M.addBlock(d.id, null, { kind: 'rmms', label: title, x: snap14(p.x), y: snap14(p.y), w: 420 });
      b.ms = { paperId: proj.rmDraftId, paper: title, sections: secs, at: Date.now() };
      b.body = { text: msText(title, secs), marks: [] };
      DB.put('blocks', b); changed();
      return b;
    }
    /* V4.144: the manuscripts this person can open, read where the rules read them: papers/{id}.authorUids (lead,
       co-first and co-authors, kept from the RM row by paper-author-sync) and .mentorUids. The list used to be the
       Portfolio's rows, the hub's mirror of RM, which finds a manuscript only by the RM row's member_uids (a new
       manuscript had none, so Gabe's "In situ ELISA" never showed), never lists one you mentor, lists a research
       card's draft to every member of the card under the card's name, and refreshes every five minutes at most.
       Two queries, a read per manuscript found; null when they cannot run (the caller falls back to the rows). */
    function mineMs() {
      if (DESK || !window.firebase || !firebase.firestore || !window.__sisCloud) return Promise.resolve(null);
      return Promise.resolve(__sisCloud.ready).then(function (u) {
        if (!u) return null;
        var col = firebase.firestore().collection('papers');
        return Promise.all([col.where('authorUids', 'array-contains', u.uid).get(), col.where('mentorUids', 'array-contains', u.uid).get()]).then(function (r) {
          var seen = {}, out = [];
          [[r[0], 'author'], [r[1], 'mentor']].forEach(function (x) {
            x[0].docs.forEach(function (doc) { if (seen[doc.id]) return; seen[doc.id] = 1; var v = doc.data() || {}; out.push({ id: doc.id, title: String(v.title || ''), role: x[1] }); });
          });
          return out;
        });
      }).catch(function (e) { warn('manuscripts', e); return null; });
    }
    LAB.manuscripts = mineMs;
    async function pickManuscript(d, p) {
      var list = await mineMs();
      if (!list) list = DB.all('projects').filter(function (x) { return x.rm && x.rmDraftId && x.rmAssigned !== false; })
        .map(function (x) { return { id: x.rmDraftId, title: x.name || '', role: '' }; });
      if (!list.length) { toast('No manuscript in RM that you write or mentor yet.', 5000); return null; }
      var ROLE = { author: 'you write it', mentor: 'you mentor it' };
      var m = modal({ title: 'Put a manuscript in this note', wide: true, actions: [{ label: 'Cancel' }],
        body: optionPicker({ placeholder: 'Which manuscript…', sort: 'rm-ms',
          items: function (q) { q = String(q || '').toLowerCase(); return list.filter(function (x) { return !q || x.title.toLowerCase().indexOf(q) >= 0; }).map(function (x) { return { p: x, label: x.title || 'Untitled' }; }); },
          render: function (x) { return h('div', h('b', x.label), x.p.role ? h('span.s', ' ' + ROLE[x.p.role]) : null); },
          onPick: function (x) {
            m.close(); toast('Opening the manuscript…');
            loadMs().then(function (MS) { return MS.sections(x.p.id); }).then(function (got) {
              placeManuscript(d, p, { rmDraftId: x.p.id, name: x.p.title }, got);
            }, function (e) { toast(String(e.message || e), 6000); });
          } }) });
      return m;
    }
    LAB.placeManuscript = placeManuscript;

    /* ---- the paragraph card (V4.134): a paragraph of the paper on a note's canvas, and the same paragraph ----
       Break out, on a paragraph of the section page, puts it on the note you had open (beside a note: the note in the
       other half). The card IS the paragraph: written in either place with the paper's tools and its lock, and a
       component like any other, so it takes wires; the page's Links lists them. It keeps a plain copy of the text
       (search, the Atlas, the installed app), rewritten when you leave the paragraph and only if it changed. Its node
       is kept across the note's redraws (DocView.heavy), so the caret stays. It draws from its copy and connects when
       you click into it, or at once when the paper is already open here. A paragraph that left the paper greys the
       card: Put it back, or Remove the card. */
    function paraLabel(p) { return (p.sectionLabel || 'Section') + (p.paragraph ? ', paragraph ' + p.paragraph : ''); }
    function cardsFor(paperId, blockId) {
      return DB.where('blocks', function (x) { return x.kind === 'rmpara' && x.status === 'live' && x.para && x.para.paperId === paperId && (!blockId || x.para.blockId === blockId); });
    }
    function placePara(docId, paperId, paperTitle, w, mode, at) {
      var init = { kind: 'rmpara', label: paraLabel(w), w: 460 };
      if (at) { init.x = at.x; init.y = at.y; }   // V4.138: Pop out puts it beside the manuscript card
      var b = M.addBlock(docId, null, init);
      b.para = { paperId: paperId, blockId: w.blockId, paper: paperTitle || '', sectionId: w.sectionId, sectionLabel: w.sectionLabel, paragraph: w.paragraph, index: w.index, src: w.src || '', mode: mode || '' };
      b.body = { text: w.plain || '', marks: [] };
      DB.put('blocks', b); changed();
      return b;
    }
    LAB.placeManuscriptParagraph = placePara;
    function breakOut(S, blockId) {
      var MS = window.SIS_MS, w = MS && MS.where(S.paperId, blockId);
      if (!w) { toast('That paragraph is not in the manuscript any more.', 4000); return null; }
      w.blockId = blockId;
      var r = App.parse(), docId = r.name === 'doc' && MS.besideOpen() ? r.args[0] : LAB.lastDoc();
      if (!docId) { toast('Open a note first: Break out puts the paragraph on the note you had open (Beside a note shows both).', 6000); return null; }
      var d = M.doc(docId), title = (S.st.titleY && S.st.titleY.toString()) || S.meta.title || '';
      var b = placePara(docId, S.paperId, title, w, '');
      MS.redecorate(S.paperId);
      toast(paraLabel(w) + ' is on ' + ((d && d.title) || 'the note') + ' now: write in it in either place.', 4000);
      return b;
    }
    LAB.breakOutParagraph = breakOut;
    /* on each paragraph of a page: the notes it is on, and Break out */
    function decorate(S, el, blockMap, ctx) {
      if (!blockMap || blockMap.get('kind') !== 'paragraph') return;
      var bar = el.querySelector('.pe-block-toolbar'); if (!bar) return;
      var old = bar.querySelector('.lab-para-deco'); if (old) old.remove();
      if (ctx && ctx.solo) return;   // drawn in its card: the card is its place on the note
      var id = blockMap.get('id'), cards = cardsFor(S.paperId, id);
      /* V4.135 — who last changed it, on hover (as of the paper's last version; Settings can hide it) */
      var MSx = window.SIS_MS, lb = MSx && MSx.lastBy && FEAT.tune('manuscript', 'by') !== 'off' ? MSx.lastBy(S.paperId, id) : null;
      var byWho = lb ? lb.names.slice(0, 2).join(', ') + (lb.names.length > 2 ? ' +' + (lb.names.length - 2) : '') : '';
      bar.appendChild(h('span.lab-para-deco',
        lb ? h('span.lab-para-by', { title: 'Last changed by ' + lb.names.join(', ') + (lb.at ? ', ' + fmtWhen(lb.at) : '') + ' (as the manuscript’s last saved version has it)' }, byWho + (lb.at ? ' · ' + fmtWhen(lb.at) : '')) : null,
        cards.slice(0, 2).map(function (c) { var d = M.doc(c.docId); return h('a.lab-para-on', { href: '#/doc/' + encodeURIComponent(c.docId), title: 'This paragraph is on this note, as a card' }, 'On ' + ((d && d.title) || 'a note')); }),
        cards.length > 2 ? h('span.lab-para-more', '+' + (cards.length - 2)) : null,
        S.st.editable ? h('button.btn.xs.lab-para-out', { type: 'button', title: 'Put this paragraph on the note you had open, as a card to write in and wire', on: { click: function (e) { e.preventDefault(); e.stopPropagation(); breakOut(S, id); } } }, 'Break out') : null));
    }
    /* for the page's Links: each paragraph's cards, and what is wired to each */
    function links(paperId, ids) {
      var out = [];
      ids.forEach(function (bid) {
        var cards = cardsFor(paperId, bid); if (!cards.length) return;
        out.push({ blockId: bid, cards: cards.map(function (c) {
          var d = M.doc(c.docId);
          var ws = DB.all('wires').filter(function (w) { return w.from === c.id || w.to === c.id; }).map(function (w) {
            var oid = w.from === c.id ? w.to : w.from, o = M.block(oid);
            if (o && o.kind === 'noteref' && o.refDocId) {   // V4.138: a note connected to the card is that note
              var nd = M.doc(o.refDocId);
              return { rel: w.rel || 'related', out: w.from === c.id, id: oid, kind: 'note', docId: o.refDocId, label: (nd && nd.title) || 'a note' };
            }
            return { rel: w.rel || 'related', out: w.from === c.id, id: oid, kind: o && o.kind, docId: o ? o.docId : c.docId,
              label: o ? (o.label || String((o.body && o.body.text) || '').slice(0, 60)) : 'a component' };
          });
          return { id: c.id, docId: c.docId, docTitle: d && d.title, wires: ws };
        }) });
      });
      return out;
    }
    function hookMs(MS) { MS.hooks.decorate = decorate; MS.hooks.links = links; MS.hooks.insertFromNotebook = insertFromNotebook; MS.hooks.openNote = openNoteHere; }   // V4.164: the page's Add, note links
    if (window.SIS_MS) hookMs(window.SIS_MS);

    /* ---- V4.138: notes connected to a paragraph card (the connection card). + Note… on the card picks a note; its
       note card (Scientia's own, + Insert → A note…) goes beside the paragraph card, wired to it as "supports" (click the
       wire to say how instead). So the note has a backlink, the Atlas an edge, and the page's Links names the note. A
       component of another note wired to the card counts too. The card lists them; the list is part of the card's
       shape, so a note connected or taken away draws the card again. ---- */
    function notesOf(cardId) {
      var card = M.block(cardId); if (!card) return [];
      var seen = {}, out = [];
      DB.all('wires').forEach(function (w) {
        if (w.from !== cardId && w.to !== cardId) return;
        var o = M.block(w.from === cardId ? w.to : w.from); if (!o || o.status !== 'live') return;
        var nid = o.kind === 'noteref' ? o.refDocId : (o.docId !== card.docId ? o.docId : null), n = nid && M.doc(nid);
        if (!n || n.deleted || seen[nid]) return;
        seen[nid] = 1; out.push({ id: nid, title: n.title || 'Untitled', rel: w.rel || 'related', out: w.from === cardId, via: o.id });
      });
      return out;
    }
    function pickANote(title, notId) {
      if (typeof MPANEL !== 'undefined' && MPANEL.note) return Promise.resolve(MPANEL.note({ title: title, exclude: [notId], refuse: 'That is the note this card is on: pick another note' }));
      return new Promise(function (res) {
        var done = false, m = modal({ title: title, wide: true, actions: [{ label: 'Cancel', run: function () { if (!done) { done = true; res(null); } } }],
          body: optionPicker({ placeholder: 'Search notes…', sort: 'nrnote',
            items: function (q) { q = String(q || '').toLowerCase(); return DB.where('documents', function (x) { return x.id !== notId && !x.deleted && (!q || String(x.title || '').toLowerCase().indexOf(q) >= 0); }); },
            render: function (x) { return h('div', x.title || 'Untitled'); },
            onPick: function (x) { done = true; m.close(); res(x); } }) });
      });
    }
    function connectNote(cardId, n) {
      var card = M.block(cardId); if (!card || !n) return null;
      if (n.id === card.docId) { toast('That is the note this card is on: pick another note.', 4000); return null; }
      if (notesOf(cardId).some(function (x) { return x.id === n.id; })) { toast('“' + snippet(n.title || 'Untitled', 40) + '” is connected to it already.', 3500); return null; }
      var mine = DB.all('wires').filter(function (w) { return w.from === cardId || w.to === cardId; }).map(function (w) { return M.block(w.from === cardId ? w.to : w.from); })
        .filter(function (o) { return o && o.kind === 'noteref' && o.docId === card.docId && o.status === 'live'; });
      var at = besideOf(card, 320, mine);
      var nr = M.addBlock(card.docId, null, { kind: 'noteref', label: '', refDocId: n.id, focusId: null, x: at.x, y: at.y, w: 320 });
      nr.body = { text: n.title || '', marks: [] }; DB.put('blocks', nr);
      M.wire(nr.id, cardId, 'supports');
      if (window.SIS_MS && card.para) SIS_MS.redecorate(card.para.paperId);
      toast('“' + snippet(n.title || 'Untitled', 40) + '” is connected to ' + (card.label || 'the paragraph') + ' (supports: click the wire to say how).', 4500);
      return nr;
    }
    function addNote(cardId) {
      var card = M.block(cardId); if (!card) return;
      pickANote('Connect a note to ' + (card.label || 'this paragraph'), card.docId).then(function (n) { if (n) connectNote(cardId, n); });
    }
    LAB.connectNoteToParagraph = connectNote;
    function notesLine(b) {
      var ns = notesOf(b.id); if (!ns.length) return null;
      return h('div.lab-para-notes', h('span.lab-para-nk', 'Notes'), ns.map(function (n) {
        var r = typeof REL !== 'undefined' && REL[n.rel], how = r ? (n.out ? 'This paragraph ' + r.verb + ' it' : 'It ' + r.verb + ' this paragraph') : '';
        return h('a.lab-para-note', { href: '#/doc/' + encodeURIComponent(n.id), title: (how ? how + ' · ' : '') + 'Open the note · Alt+click: beside',
          on: { click: function (e) { e.preventDefault(); e.stopPropagation(); App.jump(n.id, e, true); } } }, n.title);
      }));
    }
    function paraCard(b, d, pane, ro) {
      var p = b.para || {}, dry = false; try { dry = !!DocView.dry; } catch (e) {}
      var live = h('div.lab-para-live', { title: DESK || ro ? '' : 'Click to write in it' }, h('div.lab-para-copy', (b.body && b.body.text) || ''));
      var el = h('div.lab-para', { 'data-paper': p.paperId || '', 'data-block': p.blockId || '' }, h('div.lab-para-p', p.paper || 'Manuscript'), live, notesLine(b));
      if (dry) return el;   // the shape the note compares to keep the card (DocView.heavy): the record, not the live paragraph
      var acts = h('div.row.lab-para-acts'); el.append(acts);
      var noteBtn = function () { return btn('xs', '+ Note…', function () { addNote(b.id); }, 'Connect a note to this paragraph: its card beside this one, wired to it'); };
      if (DESK) { acts.append(btn('xs pri', 'Open on the lab site', function () { openRM(siteLink(p.paperId, p.sectionId)); }), ro ? '' : noteBtn()); return el; }
      if (ro || !msOn()) return el;
      var one = null, gone = false;
      var pageBtns = function () {
        acts.replaceChildren(noteBtn(), btn('xs', 'Page', function () { openPage(b, p.paperId, p.sectionId); }, 'Its section as a page'),
          btn('xs', 'Beside', function () { loadMs().then(function (MS) { MS.beside(p.paperId, p.sectionId); }); }, 'Its section in half the window, this note in the other'));
      };
      pageBtns();
      function goneUI() {
        gone = true; el.classList.add('gone');
        if (one) { one.unmount(); one = null; }
        live.replaceChildren(h('div.lab-para-copy', (b.body && b.body.text) || ''));
        acts.replaceChildren(h('span.lab-para-why', 'No longer in the manuscript.'),
          btn('xs pri', 'Put it back', function () {
            loadMs().then(function (MS) { return MS.putBack(p.paperId, p.sectionId, p.src || (b.body && b.body.text) || '', p.index); }).then(function (nid) {
              var bb = M.block(b.id); if (!bb || !bb.para) return;
              bb.para.blockId = nid; DB.put('blocks', bb); changed(); toast('Put back in ' + (p.sectionLabel || 'its section') + '.', 3000);
            }, function (e) { toast(String((e && e.message) || e), 5000); });
          }, 'A new paragraph with this text, in its section'),
          btn('xs', 'Remove the card', function () { EDIT.deleteBlocks([b.id]); }));
      }
      /* the plain copy, its place and the paragraph's source, written back when you leave it, and only if they changed */
      function keep() {
        var w = one && one.where(), bb = M.block(b.id); if (!w || !bb || !bb.para) return;
        var c = false;
        if (((bb.body && bb.body.text) || '') !== w.plain) { bb.body = { text: w.plain, marks: [] }; c = true; }
        if (bb.para.src !== w.src) { bb.para.src = w.src; c = true; }
        if (bb.para.sectionId !== w.sectionId || bb.para.sectionLabel !== w.sectionLabel || bb.para.paragraph !== w.paragraph) {
          bb.para.sectionId = w.sectionId; bb.para.sectionLabel = w.sectionLabel; bb.para.paragraph = w.paragraph; bb.para.index = w.index; bb.label = paraLabel(w); c = true;
        }
        if (c) { DB.put('blocks', bb); changed(); }
      }
      function connect(focus) {
        if (one || gone || !p.paperId || !p.blockId) return;
        loadMs().then(function (MS) {
          if (one || gone) return;
          one = MS.block(live, p.paperId, p.blockId, {
            mode: p.mode || '',
            onModeChange: function (m) { var bb = M.block(b.id); if (bb && bb.para) { bb.para.mode = m; DB.put('blocks', bb); } },
            onGone: goneUI,
            onPlace: function () { if (gone) return; el.classList.remove('gone'); },
            onReady: function () {
              if (!focus) return;
              var ce = live.querySelector('.pe-paragraph-body-wrap .pe-block-content[contenteditable="true"]') || live.querySelector('[contenteditable="true"]');
              if (ce) { ce.focus(); try { var r = document.createRange(); r.selectNodeContents(ce); r.collapse(false); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch (e) {} }
            },
            onFail: function (e) { one = null; toast(String((e && e.message) || e), 5000); },
          });
        }, function (e) { toast(String((e && e.message) || e), 5000); });
      }
      /* in the card, a press is the paragraph's (selecting words), not the canvas's (moving the card); a key the paper
       * took (Cmd+K cites) is not the notebook's */
      live.addEventListener('pointerdown', function (e) { if (one) e.stopPropagation(); else connect(true); });
      live.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.defaultPrevented && e.target && e.target.isContentEditable) e.stopPropagation(); });
      live.addEventListener('focusout', function (e) { if (!live.contains(e.relatedTarget)) setTimeout(keep, 0); });
      var E = window.SIS_MS && SIS_MS.papers[p.paperId];
      if (E && E.S) connect(false);   // the paper is open here already: the card is live at once, for nothing
      var alive = setInterval(function () {
        if (el.isConnected) return;
        clearInterval(alive); if (one) { one.unmount(); one = null; }
      }, 2000);
      return el;
    }
    WIDGETS.rmpara = { label: 'manuscript paragraph', w: 460, icon: '\u00b6', body: paraCard, menu: function (b) {
      var p = b.para || {};
      return DESK ? [{ label: 'Open on the lab site', run: function () { openRM(siteLink(p.paperId, p.sectionId)); } }]
        : [{ label: 'Its section as a page', run: function () { openPage(b, p.paperId, p.sectionId); } },
          { label: 'Beside', sub: 'Its section in half the window', run: function () { loadMs().then(function (MS) { MS.beside(p.paperId, p.sectionId); }); } },
          { label: 'Open in the Manuscript Builder', run: function () { openRM('/rm/pages/paper-builder.html?paper=' + encodeURIComponent(p.paperId) + '&focus=' + encodeURIComponent(p.blockId || '')); } }];
    } };
    var oHeavy = DocView.heavy;
    DocView.heavy = function (b) { return (!!b && b.kind === 'rmpara' && !DESK) || oHeavy.apply(this, arguments); };   // its node, and the caret in it, kept across redraws
    /* the note puts a kept card back in its place with moveBefore, which keeps the focus but not the selection: the
     * caret went to the paragraph's start. Its place is noted before the redraw and set again after (the card's own
     * nodes are the same ones). */
    var oFill20 = DocView.fill;
    DocView.fill = function () {
      var ae = document.activeElement, keepSel = null;
      if (ae && ae.isContentEditable && ae.closest && ae.closest('.lab-para-live')) {
        var s0 = getSelection();
        if (s0 && s0.rangeCount) { var r0 = s0.getRangeAt(0); keepSel = { el: ae, a: r0.startContainer, ao: r0.startOffset, z: r0.endContainer, zo: r0.endOffset }; }
      }
      var out = oFill20.apply(this, arguments);
      if (keepSel && keepSel.el.isConnected && keepSel.el.contains(keepSel.a) && keepSel.el.contains(keepSel.z)) {
        try {
          if (document.activeElement !== keepSel.el) keepSel.el.focus({ preventScroll: true });
          var r1 = document.createRange(); r1.setStart(keepSel.a, keepSel.ao); r1.setEnd(keepSel.z, keepSel.zo);
          var s1 = getSelection(); s1.removeAllRanges(); s1.addRange(r1);
        } catch (e) {}
      }
      return out;
    };
    /* ---- V4.164: sockets (Gabe, 10 Dec 2026: "Manuscript should have sockets that allow you to connect image panels (as
       figures), equations, notes, tables, values to a section. Each one of these added become a little widget in the
       manuscript that you can click & drag between skeleton parts in the manuscript. All of this syncs to the manuscript
       tab in RM." — then: like RM's Add button; notes only as links that open the notebook; "it should work just like the
       mirror"; a value is registered, not tied to a section; table data is sent). Plan: CodeLog/ClaudesPlan/V4.164_manuscript_sockets.md.
       - Each section of a manuscript card is a socket: its + picks an image panel, an equation, a table or a note, and a
         wire drawn from one of those onto the section (or onto a paragraph of an open section) connects it there.
       - In the manuscript it is RM's own block (a figure, an equation, a table, placed as Add places one) or a note link;
         on the card it is a widget under its section (between the paragraphs when the section is open). A widget drags
         to another section or paragraph (the block moves in the manuscript), × takes it out, a click goes to its source.
       - Mirrored: when the component changes, the manuscript follows (a few seconds later, in one session of the paper
         however many changed; on the website, signed in). A component deleted here stays in the manuscript, and its
         widget says so.
       - A value: the editing bar's Value (a number selected in any text) or a table's "A value for a manuscript…" (one
         cell, followed as it changes) registers it in the manuscript's value library.
       The notebook's side of each connection is a link record (`settings` mslinks: never an undo step, kept on every
       device); the manuscript's blocks carry where they come from, and links are rebuilt from them whenever the paper is
       open here (a link lost between two devices comes back). ---- */
    var MSK = LAB.msSockets = { q: {}, t: {}, fail: {}, live: {}, delay: 3000 };
    var SOCK_OF = { figure: 'figure', eq: 'equation', table: 'table', noteref: 'note' };
    var KTAG = { figure: 'Fig.', equation: 'Eq.', table: 'Table', note: 'Note', value: 'Value' };
    var FIG_W = 1800, MAXR = 200, MAXC = 30;
    function socksOn() { try { return msOn() && FEAT.tune('manuscript', 'socks') !== 'off'; } catch (e) { return true; } }
    function canPush() { return !DESK && msOn() && !!window.__sisCloud; }
    /* the link records */
    function linksAll() { var r = DB.get('settings', 'mslinks'); return (r && Array.isArray(r.links)) ? r.links : []; }
    function saveLinks(list) { DB.put('settings', { id: 'mslinks', links: list, modified: isoLocal(new Date()) }); }
    function linksOf(paperId) { return linksAll().filter(function (L) { return L.p === paperId; }); }
    function getLink(id) { return linksAll().filter(function (L) { return L.id === id; })[0] || null; }
    function putLink(L) { saveLinks(linksAll().filter(function (x) { return x.id !== L.id; }).concat([L])); }
    function dropLink(id) { saveLinks(linksAll().filter(function (x) { return x.id !== id; })); }
    function linkOf(paperId, src) { return linksOf(paperId).filter(function (L) { return L.src === src && L.k !== 'value'; })[0] || null; }
    LAB.msLinks = linksAll;

    /* ---- what each kind sends ---- */
    function hash(s) { var x = 5381; s = String(s); for (var i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36) + s.length.toString(36); }
    function figCells(b) { return FIG.cells(b).map(function (c) { return [c.media || '', c.crop || null, c.board ? 1 : 0]; }); }
    function imgSig(b) { var F = b.fig || {}; return hash(JSON.stringify([F.rows, F.cols, !!F.letters, figCells(b)])); }
    function tableCut(b) {
      var sh = TABLE.sheet(b), dm = TABLE.dims(sh), val = TABLE.values(sh), R = Math.min(dm.rows, MAXR), C = Math.min(dm.cols, MAXC), grid = [];
      for (var r = 0; r < R; r++) { var row = []; for (var c = 0; c < C; c++) row.push(TABLE.fmt(val(r, c))); grid.push(row); }
      return { grid: grid, cut: dm.rows > R || dm.cols > C };
    }
    function capOfTable(b) { return b.label && b.label !== 'Table' ? b.label : ''; }
    function figCaption(b) {
      var parts = [String((b.body && b.body.text) || '').trim()], F = b.fig || {};
      FIG.cells(b).forEach(function (c, i) { if (c.caption && String(c.caption).trim()) parts.push((F.letters ? '(' + FIG.letter(i) + ') ' : '') + String(c.caption).trim()); });
      return parts.filter(Boolean).join(' ');
    }
    /** What the source says now, as a short signature (null when the source is gone). */
    function sigOf(kind, src) {
      if (kind === 'note') { var d = M.doc(src); return d && !d.deleted ? hash('n|' + (d.title || '')) : null; }
      var b = M.block(src); if (!b || b.status !== 'live') return null;
      if (kind === 'figure') return hash(JSON.stringify([imgSig(b), figCaption(b)]));
      if (kind === 'equation') { var e = EQ.data(b); return hash(JSON.stringify([e.tex || '', EQ.label(b), e.vars || {}])); }
      if (kind === 'table') return hash(JSON.stringify([tableCut(b).grid, !!(b.table && b.table.header), capOfTable(b)]));
      return null;
    }
    function loadImg(rec) {
      var u = MEDIA.url(rec); if (!u) return Promise.resolve(null);
      return fetch(u).then(function (r) { return r.ok ? r.blob() : null; }).then(function (bl) { return bl ? createImageBitmap(bl) : null; }).catch(function () { return null; });
    }
    /** An image panel as one picture: its grid as the note draws it (a row's images share a height), each image cropped as
     *  it is, its letters; a whiteboard or a video stands as a grey cell. PNG, or JPEG when that is over 6 MB. */
    async function composeFigure(b) {
      var F = b.fig || {}, cells = FIG.layout(b, FIG_W), rowH = {}, y0 = {}, acc = 0, nR = F.rows || 1;
      cells.forEach(function (c) { rowH[c.r] = c.h; });
      for (var r = 0; r < nR; r++) { y0[r] = acc; acc += (rowH[r] || 0) + (r < nR - 1 ? FIG.GAP : 0); }
      var cv = document.createElement('canvas'); cv.width = FIG_W; cv.height = Math.max(1, Math.round(acc));
      var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
      var xs = {}, letters = [];
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i], x = xs[c.r] || 0, y = y0[c.r]; xs[c.r] = x + c.w + FIG.GAP;
        var m = c.c.media && MEDIA.get(c.c.media), done = false;
        if (m && (m.kind === 'image' || m.kind === 'gif')) {
          var img = await loadImg(m);
          if (img) { var k = c.c.crop || { x: 0, y: 0, w: 1, h: 1 }; g.drawImage(img, k.x * img.width, k.y * img.height, k.w * img.width, k.h * img.height, x, y, c.w, c.h); done = true; }
        }
        if (!done && (m || c.c.board)) { g.fillStyle = '#eef0f3'; g.fillRect(x, y, c.w, c.h); g.fillStyle = '#6b7280'; g.font = '30px sans-serif'; g.textAlign = 'center'; g.fillText(c.c.board ? 'whiteboard' : (m.kind === 'video' ? 'video' : (m.name || 'image')), x + c.w / 2, y + c.h / 2); g.textAlign = 'left'; }
        if (F.letters && (c.c.media || c.c.board)) {
          var L = FIG.letter(c.i); letters.push(L);
          g.font = 'bold 54px sans-serif'; g.lineJoin = 'round'; g.lineWidth = 9; g.strokeStyle = '#fff'; g.strokeText(L, x + 18, y + 64); g.fillStyle = '#111'; g.fillText(L, x + 18, y + 64);
        }
      }
      var blob = await new Promise(function (res) { cv.toBlob(res, 'image/png'); });
      if (blob && blob.size > 6e6) blob = await new Promise(function (res) { cv.toBlob(res, 'image/jpeg', 0.9); });
      return { blob: blob, letters: letters };
    }
    /** What is sent for a source: { kind, src, docId, sig, … } (a figure's picture is made here). */
    async function itemOf(kind, src) {
      var sig = sigOf(kind, src); if (sig == null) return null;
      if (kind === 'note') { var d = M.doc(src); return { kind: 'note', src: src, docId: src, title: d.title || 'Untitled', sig: sig }; }
      var b = M.block(src), it = { kind: kind, src: src, docId: b.docId, sig: sig };
      if (kind === 'figure') {
        var made = await composeFigure(b);
        if (!made.blob) throw new Error('The image panel could not be drawn as a picture.');
        it.blob = made.blob; it.letters = made.letters; it.imgSig = imgSig(b); it.caption = figCaption(b);
        it.alt = FIG.cells(b).map(function (c, i) { var m = c.media && MEDIA.get(c.media); return m ? FIG.letter(i) + ': ' + (c.caption || m.name || '') : ''; }).filter(Boolean).join('; ');
      } else if (kind === 'equation') {
        var e = EQ.data(b), vars = e.vars || {};
        it.tex = e.tex || ''; it.name = EQ.label(b);
        it.terms = EQ.terms(e.tex || '').map(function (v) { var V = vars[v.k] || {}; return { symbol: v.k, name: V.name || '', unit: V.unit || '' }; });
      } else if (kind === 'table') {
        var t = tableCut(b); it.grid = t.grid; it.cut = t.cut; it.header = !!(b.table && b.table.header); it.caption = capOfTable(b);
      }
      return it;
    }
    function srcLabel(kind, src) {
      if (kind === 'note') { var d = M.doc(src); return d ? (d.title || 'Untitled') : 'a note'; }
      var b = M.block(src); if (!b) return 'a component';
      if (kind === 'equation') return EQ.label(b);
      if (kind === 'figure') { var n = FIG.cells(b).filter(function (c) { return c.media || c.board; }).length; return (b.label && b.label !== 'Figure' ? b.label : 'Image panel') + (n ? ' · ' + plural(n, 'image') : ''); }
      if (kind === 'table') { var dm = TABLE.dims(TABLE.sheet(b)); return (b.label || 'Table') + ' · ' + dm.rows + '×' + dm.cols; }
      return b.label || kind;
    }

    /* ---- connecting, moving, taking out ---- */
    function secLabel(paperId, sectionId) {
      var now = window.SIS_MS && SIS_MS.summaryNow ? SIS_MS.summaryNow(paperId) : null, list = (now && now.sections) || [];
      if (!list.length) DB.where('blocks', function (x) { return x.kind === 'rmms' && x.ms && x.ms.paperId === paperId; }).forEach(function (x) { if (!list.length) list = x.ms.sections || []; });
      var s = list.filter(function (x) { return x.id === sectionId; })[0]; return s ? s.label : 'the section';
    }
    async function sockConnect(paperId, kind, src, where) {
      if (!canPush()) { toast('Manuscripts are written on the lab site, signed in.', 4000); return null; }
      var have = linkOf(paperId, src);
      if (have && !have.gone) return sockMove(have, where);
      try {
        var MS = await loadMs();
        toast('Putting ' + srcLabel(kind, src) + ' in ' + secLabel(paperId, where.sectionId) + '…', 2500);
        var item = await itemOf(kind, src);
        if (!item) throw new Error('It is not in the notebook any more.');
        var r = await MS.sock.place(paperId, item, where);
        if (have) dropLink(have.id);
        var L = { id: uid('ml'), p: paperId, k: kind, src: src, doc: item.docId, r: r.rid, sec: r.sectionId, sig: item.sig, label: srcLabel(kind, src), at: Date.now() };
        if (item.imgSig) L.img = item.imgSig;
        putLink(L); refreshCards(paperId);
        toast(srcLabel(kind, src) + ' is in ' + secLabel(paperId, r.sectionId) + ' of the manuscript' + (item.cut ? ' (its first ' + MAXR + ' rows and ' + MAXC + ' columns)' : '') + ': it follows the ' + (kind === 'note' ? 'note’s title' : 'component') + ' as it changes.', 5000);
        return L;
      } catch (e) { toast(String((e && e.message) || e), 6000); return null; }
    }
    LAB.sockConnect = sockConnect;
    async function sockMove(L, where) {
      try {
        var MS = await loadMs(), r = await MS.sock.move(L.p, L, where), cur = getLink(L.id);
        if (cur) { cur.sec = r.sectionId; delete cur.gone; putLink(cur); }
        refreshCards(L.p);
        toast(srcLabel(L.k, L.src) + ' → ' + secLabel(L.p, r.sectionId), 3000);
        return cur;
      } catch (e) { toast(String((e && e.message) || e), 5000); return null; }
    }
    LAB.sockMove = sockMove;
    function sockRemove(L, sure) {
      var what = L.k === 'value' ? 'the value ' + (L.key || '') : srcLabel(L.k, L.src);
      var go = async function () {
        try {
          if (!L.gone) { var MS = await loadMs(); if (L.k === 'value') await MS.sock.valueRemove(L.p, L); else await MS.sock.remove(L.p, L); }
          dropLink(L.id); refreshCards(L.p);
          toast(what.charAt(0).toUpperCase() + what.slice(1) + ' is out of the manuscript' + (L.k === 'value' ? '' : '; it stays in the notebook') + '.', 3500);
        } catch (e) { toast(String((e && e.message) || e), 5000); }
      };
      if (sure) return go();
      modal({ title: 'Take it out of the manuscript?', body: h('p', 'Take ' + what + ' out of the manuscript? ' + (L.k === 'value' ? 'A paragraph that quotes it shows its name instead.' : 'It stays in the notebook as it is.')),
        actions: [{ label: 'Cancel' }, { label: 'Take it out', pri: true, run: go }] });
    }
    LAB.sockRemove = sockRemove;
    function openSource(L, e) {
      if (L.k === 'note') { if (M.doc(L.src)) App.jump(L.src, e, true); return; }
      var b = M.block(L.src); if (b && b.status === 'live') App.jump(b.id, e); else toast('The component is not in the notebook any more; the manuscript keeps it as it was.', 4500);
    }

    /* ---- the mirror: a source that changed is sent again (a few seconds later, every change of a paper in one go) ---- */
    function cellRC(ref) { var m = /^\s*([A-Za-z]+)\s*([0-9]+)\s*$/.exec(ref || ''); return m ? { r: +m[2] - 1, c: TABLE.colIdx(m[1]) } : null; }
    function cellValue(b, ref) {
      var rc = cellRC(ref); if (!b || !b.table || !rc) return null;
      var sh = TABLE.sheet(b), v = TABLE.values(sh)(rc.r, rc.c), n = TABLE.num(v);
      return isFinite(n) ? { num: n, text: TABLE.fmt(v) } : { value: v == null ? '' : String(v), text: v == null ? '' : String(v) };
    }
    function valueNow(L) {
      if (!L.cell) return null;
      var b = M.block(L.src); if (!b || b.status !== 'live') return null;
      var v = cellValue(b, L.cell); if (!v) return null;
      return { num: v.num, value: v.value, unit: L.unit || '', note: L.note || '', sig: hash(v.text + '|' + (L.unit || '')) };
    }
    function scan() {
      if (!canPush()) return 0;
      var n = 0;
      linksAll().forEach(function (L) {
        if (L.gone) return;
        var s = L.k === 'value' ? (valueNow(L) || {}).sig : sigOf(L.k, L.src);
        if (s == null || s === L.sig) return;
        queue(L.p, L.id); n++;
      });
      return n;
    }
    MSK.scan = scan;
    function scanSoon() { clearTimeout(MSK.scanT); MSK.scanT = setTimeout(scan, 1200); }
    function queue(paperId, id) {
      (MSK.q[paperId] = MSK.q[paperId] || {})[id] = 1;
      if (!MSK.t[paperId]) MSK.t[paperId] = setTimeout(function () { flush(paperId); }, MSK.delay);
    }
    async function flush(paperId) {
      MSK.t[paperId] = null;
      var f = MSK.fail[paperId];
      if (f && f.stopped) return;   // it gave up: Try again on the card
      if (f && Date.now() < f.next) { MSK.t[paperId] = setTimeout(function () { flush(paperId); }, f.next - Date.now()); return; }
      var ids = Object.keys(MSK.q[paperId] || {}); MSK.q[paperId] = {};
      if (!ids.length) return;
      MSK.pushes = (MSK.pushes || 0) + 1;
      var MS; try { MS = await loadMs(); } catch (e) { failed(paperId, ids, e); return; }
      for (var i = 0; i < ids.length; i++) {
        var L = getLink(ids[i]); if (!L || L.gone) continue;
        try {
          var r, sig, img = null;
          if (L.k === 'value') { var v = valueNow(L); if (!v || v.sig === L.sig) continue; r = await MS.sock.valueUpdate(paperId, L, v); sig = v.sig; }
          else { var it = await itemOf(L.k, L.src); if (!it || it.sig === L.sig) continue; r = await MS.sock.update(paperId, it, L); sig = it.sig; img = it.imgSig || null; }
          if (r.busy) { setTimeout(function (id) { return function () { queue(paperId, id); }; }(ids[i]), 20000); continue; }
          var cur = getLink(ids[i]); if (!cur) continue;
          if (r.gone) cur.gone = true; else { cur.sig = sig; if (img) cur.img = img; if (r.sectionId) cur.sec = r.sectionId; if (cur.k !== 'value') cur.label = srcLabel(cur.k, cur.src); }
          putLink(cur);
          delete MSK.fail[paperId];
        } catch (e) { failed(paperId, ids.slice(i), e); return; }
      }
      refreshCards(paperId);
    }
    MSK.flush = flush;
    /* the paper could not be reached (or refused): what waits is tried again after 1, 2, 4, 8, 16 minutes, stamped first;
       after the sixth failure it waits for Try again on the card (or the next time the notebook opens) */
    MSK.GIVE_UP = 6;
    function failed(paperId, ids, e) {
      var f = MSK.fail[paperId] = MSK.fail[paperId] || { n: 0 };
      f.n++; f.why = String((e && e.message) || e); f.stopped = f.n >= MSK.GIVE_UP;
      f.next = f.stopped ? Infinity : Date.now() + Math.pow(2, f.n - 1) * 60000;
      ids.forEach(function (id) { (MSK.q[paperId] = MSK.q[paperId] || {})[id] = 1; });
      clearTimeout(MSK.t[paperId]); MSK.t[paperId] = f.stopped ? null : setTimeout(function () { flush(paperId); }, f.next - Date.now());
      warn('manuscript sockets', f.why); refreshCards(paperId);
    }
    function tryAgain(paperId) { delete MSK.fail[paperId]; clearTimeout(MSK.t[paperId]); MSK.t[paperId] = null; scan(); if (Object.keys(MSK.q[paperId] || {}).length) flush(paperId); refreshCards(paperId); }
    MSK.tryAgain = tryAgain;
    var oChanged20 = changed;
    changed = function () { var r = oChanged20.apply(this, arguments); try { scanSoon(); } catch (e) { } return r; };
    if (!DESK) setTimeout(function () { try { scan(); } catch (e) { warn('manuscript sockets', e); } }, 8000);   // changes made on another device

    /* ---- the paper as it is now (when it is open here): positions, numbers, links rebuilt from what it carries ---- */
    function liveOf(paperId) { var n = window.SIS_MS && SIS_MS.sock ? SIS_MS.sock.now(paperId) : null; MSK.live[paperId] = n; return n; }
    function reconcile(paperId, now) {
      if (!now) return false;
      var all = linksAll().slice(), mine = all.filter(function (L) { return L.p === paperId; }), ch = false, byR = {}, vals = {};
      now.blocks.concat(now.notes).forEach(function (x) { byR[x.rid] = x; });
      now.values.forEach(function (v) { vals[v.rid] = v; });
      mine.forEach(function (L) {
        var x = L.k === 'value' ? vals[L.r] : byR[L.r];
        if (!x) { if (!L.gone) { L.gone = true; ch = true; } return; }
        if (L.gone) { delete L.gone; ch = true; }
        if (x.sectionId && L.sec !== x.sectionId) { L.sec = x.sectionId; ch = true; }
      });
      now.values.forEach(function (v) {   // a value this person registered: back with its cell, which it follows again
        if (v.by !== now.uid || mine.some(function (L) { return L.r === v.rid; })) return;
        var shown = (v.kind === 'number' && v.num != null ? String(v.num) : (v.value || '')) + (v.unit ? ' ' + v.unit : '');
        all.push({ id: uid('ml'), p: paperId, k: 'value', src: v.src, doc: v.doc, r: v.rid, key: v.key, txt: shown, unit: v.unit || '', cell: v.cell || undefined, sig: v.sig || '', at: Date.now() }); ch = true;
      });
      now.blocks.concat(now.notes).forEach(function (x) {
        if (x.by !== now.uid || mine.some(function (L) { return L.r === x.rid; })) return;   // only what this person connected (a component deleted since comes back too: its widget can take it out)
        all.push({ id: uid('ml'), p: paperId, k: x.kind, src: x.src, doc: x.doc, r: x.rid, sec: x.sectionId, sig: x.sig || '', label: x.label || x.title || '', at: Date.now() }); ch = true;
      });
      if (ch) saveLinks(all);
      return ch;
    }
    function refreshCards(paperId) {
      Array.prototype.forEach.call(document.querySelectorAll('.lab-ms-card[data-paper="' + String(paperId).replace(/"/g, '') + '"]'), function (el) { if (el._redraw) el._redraw(); });
    }
    LAB.msRefreshCards = refreshCards;

    /* ---- the widgets on a card ---- */
    function tagOf(L, now) {
      var t = KTAG[L.k] || L.k, x = null;
      if (now && L.k !== 'value' && L.k !== 'note') now.blocks.forEach(function (b) { if (b.rid === L.r) x = b; });
      return t + (x && x.num ? ' ' + x.num : '');
    }
    function valueText(L, now) {
      var v = null; if (now) now.values.forEach(function (x) { if (x.rid === L.r) v = x; });
      var shown = v ? (v.kind === 'number' && v.num != null ? String(v.num) : (v.value || '')) + (v.unit ? ' ' + v.unit : '') : (L.txt || '');
      return (L.key || 'value') + (shown ? ' = ' + shown : '');
    }
    function widget(L, now, live) {
      var gone = !!L.gone, orphan = !gone && (L.k === 'value' ? (L.cell ? !M.block(L.src) : false) : sigOf(L.k, L.src) == null);
      var label = L.k === 'value' ? valueText(L, now) : orphan && L.label ? L.label : srcLabel(L.k, L.src);
      var why = gone ? 'Taken out of the manuscript in RM' : orphan ? 'Deleted from the notebook: the manuscript keeps it as it was' : '';
      var el = h('span.lab-ms-w.k-' + L.k + (gone ? '.gone' : '') + (orphan ? '.orphan' : ''), { 'data-link': L.id, tabindex: 0,
        title: (why ? why + ' · ' : '') + (L.k === 'value' ? 'Registered in the manuscript’s values' : 'Drag to another section or paragraph · click to go to it') },
        h('span.lab-ms-wk', tagOf(L, now)), h('span.lab-ms-wl', label),
        gone && live ? h('button.lab-ms-wb', { type: 'button', title: 'Put it in the manuscript again', on: { click: function (e) { e.stopPropagation(); sockConnect(L.p, L.k, L.src, { sectionId: L.sec }); } } }, 'Put back') : null,
        live ? h('button.lab-ms-wx', { type: 'button', 'aria-label': 'Take it out of the manuscript', title: gone ? 'Forget it' : 'Take it out of the manuscript', on: { click: function (e) { e.stopPropagation(); sockRemove(L); } } }, '×') : null);
      el.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) return; e.stopPropagation(); if (live && L.k !== 'value' && !gone) dragWidget(e, L, el); else el._down = true; });
      el.addEventListener('click', function (e) { e.stopPropagation(); if (el._down) { el._down = false; openSource(L, e); } });
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); openSource(L, e); } });
      return el;
    }
    /* where a widget or a wire may land: a paragraph or subheading of an open section (after it), or a section (its end) */
    function dropAt(x, y, paperId) {
      var t = document.elementFromPoint(x, y); t = t && t.closest ? t.closest('.lab-ms-pr[data-block], .lab-ms-ph[data-block], .lab-ms-sec[data-sec]') : null;
      if (!t) return null;
      var card = t.closest('.lab-ms-card'); if (!card || !card.dataset.paper || (paperId && card.dataset.paper !== paperId)) return null;
      var sec = t.closest('.lab-ms-sec'); if (!sec) return null;
      return { el: t, paperId: card.dataset.paper, where: t.matches('.lab-ms-sec') ? { sectionId: sec.dataset.sec } : { sectionId: sec.dataset.sec, after: t.dataset.block } };
    }
    LAB.msDropAt = dropAt;
    function dragWidget(e, L, el) {
      var x0 = e.clientX, y0 = e.clientY, moved = false, ghost = null, hot = null;
      try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch (x) { }
      var light = function (t) { if (hot === t || (hot && t && hot.el === t.el)) return; if (hot) hot.el.classList.remove('lab-ms-hot'); hot = t; if (hot) hot.el.classList.add('lab-ms-hot'); };
      var mv = function (ev) {
        if (!moved && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 6) return;
        if (!moved) { moved = true; ghost = el.cloneNode(true); ghost.classList.add('lab-ms-ghost'); document.body.append(ghost); el.classList.add('dragging'); }
        ghost.style.left = (ev.clientX + 10) + 'px'; ghost.style.top = (ev.clientY + 10) + 'px';
        light(dropAt(ev.clientX, ev.clientY, L.p));
      };
      var up = function (ev) {
        removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
        if (ghost) ghost.remove(); el.classList.remove('dragging'); light(null);
        if (!moved) { if (ev.type === 'pointerup') openSource(L, ev); return; }
        var t = ev.type === 'pointerup' ? dropAt(ev.clientX, ev.clientY, L.p) : null;
        if (t) sockMove(L, t.where);
      };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    }
    /* the socket's +: an image panel, an equation, a table or a note, this note's first */
    function sockPick(card, sectionId, where) {
      var docId = card.docId, rows = [];
      var put = function (b, here) {
        var k = SOCK_OF[b.kind]; if (!k) return;
        var src = b.kind === 'noteref' ? b.refDocId : b.id; if (!src || (k === 'note' && !M.doc(src))) return;
        var d = here ? null : M.doc(b.docId);
        rows.push({ k: k, src: src, label: KTAG[k] + ' ' + srcLabel(k, src), sub: here ? 'on this note' : 'on ' + ((d && d.title) || 'another note') });
      };
      M.liveBlocks(docId).forEach(function (b) { put(b, true); });
      DB.where('blocks', function (b) { return b.status === 'live' && b.docId !== docId && (b.kind === 'figure' || b.kind === 'eq' || b.kind === 'table'); })
        .sort(function (a, b) { return String(b.modified || '').localeCompare(String(a.modified || '')); }).slice(0, 300).forEach(function (b) { put(b, false); });
      rows.push({ k: 'pick-note', label: 'A note…', sub: 'link a note of this notebook to the section' });
      var paperId = card.ms && card.ms.paperId;
      var m = modal({ title: 'Connect to ' + secLabel(paperId, sectionId), wide: true, actions: [{ label: 'Cancel' }],
        body: optionPicker({ placeholder: 'An image panel, an equation, a table, a note…', sort: 'ms-sock',
          items: function (q) { q = String(q || '').toLowerCase(); return rows.filter(function (x) { return !q || (x.label + ' ' + x.sub).toLowerCase().indexOf(q) >= 0; }); },
          render: function (x) { return h('div', h('b', x.label), h('span.s', ' ' + x.sub)); },
          emptyText: 'No image panel, equation or table in the notebook yet',
          onPick: function (x) {
            m.close();
            if (x.k === 'pick-note') pickANote('Link a note to ' + secLabel(paperId, sectionId), '').then(function (n) { if (n) sockConnect(paperId, 'note', n.id, where || { sectionId: sectionId }); });
            else sockConnect(paperId, x.k, x.src, where || { sectionId: sectionId });
          } }) });
      return m;
    }
    LAB.sockPick = sockPick;
    /* the manuscript page's Add → Equation / Figure / Table: one of the notebook's, at that place */
    function insertFromNotebook(S, kind, sectionId, idx) {
      var want = { equation: 'eq', figure: 'figure', table: 'table' }[kind]; if (!want || DESK) return false;
      var rows = DB.where('blocks', function (b) { return b.status === 'live' && b.kind === want; }).sort(function (a, b) { return String(b.modified || '').localeCompare(String(a.modified || '')); }).slice(0, 300)
        .map(function (b) { var d = M.doc(b.docId); return { b: b, label: srcLabel(kind, b.id), sub: 'on ' + ((d && d.title) || 'a note') }; });
      var noun = { equation: 'equation', figure: 'image panel', table: 'table' }[kind];
      if (!rows.length) { toast('No ' + noun + ' in the notebook yet: make one in a note, then add it here (or make it in the Manuscript Builder).', 6000); return true; }
      var m = modal({ title: { equation: 'Add an equation from the notebook', figure: 'Add an image panel from the notebook', table: 'Add a table from the notebook' }[kind], wide: true, actions: [{ label: 'Cancel' }],
        body: optionPicker({ placeholder: 'Which ' + noun + '…', sort: 'ms-add-' + kind,
          items: function (q) { q = String(q || '').toLowerCase(); return rows.filter(function (x) { return !q || (x.label + ' ' + x.sub).toLowerCase().indexOf(q) >= 0; }); },
          render: function (x) { return h('div', h('b', x.label), h('span.s', ' ' + x.sub)); },
          onPick: function (x) { m.close(); sockConnect(S.paperId, kind, x.b.id, { sectionId: sectionId, idx: idx }); } }) });
      return true;
    }
    function openNoteHere(link, e) {
      var d = link && link.docId && M.doc(link.docId); if (!d || d.deleted) return false;
      var b = link.blockId && M.block(link.blockId);
      if (b && b.status === 'live') App.jump(b.id, e); else App.jump(d.id, e, true);
      return true;
    }

    /* ---- a wire drawn onto a section (or a paragraph) of a manuscript card connects there ---- */
    var oWire20 = DocView.wireDrag;
    DocView.wireDrag = function (fromId, e) {
      var out = oWire20.apply(this, arguments);
      if (DESK || !socksOn()) return out;
      var hot = null;
      var light = function (t) { if (hot && (!t || hot.el !== t.el)) hot.el.classList.remove('lab-ms-hot'); hot = t; if (hot) hot.el.classList.add('lab-ms-hot'); };
      var mv = function (ev) { light(dropAt(ev.clientX, ev.clientY, null)); };
      var up = function (ev) {
        removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); light(null);
        var t = dropAt(ev.clientX, ev.clientY, null); if (!t) return;
        MSK.swallow = true; setTimeout(function () { MSK.swallow = false; }, 0);   // not a wire between two components: the relation picker is not asked
        var b = M.block(fromId), k = b && SOCK_OF[b.kind];
        if (!k) { toast('Image panels, equations, tables and notes connect to a section of a manuscript.', 4500); return; }
        sockConnect(t.paperId, k, b.kind === 'noteref' ? b.refDocId : b.id, t.where);
      };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
      return out;
    };
    var oRelPop20 = DocView.relationPopover;
    DocView.relationPopover = function () { if (MSK.swallow) { MSK.swallow = false; return; } return oRelPop20.apply(this, arguments); };

    /* ---- values: a number from anywhere in the notebook, registered in a manuscript's value library ---- */
    function parseNumber(s) {
      var m = /([-+−]?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*(%|[^\s\d.,;:()\[\]]{1,12})?/.exec(String(s || ''));
      if (!m) return null;
      var num = parseFloat(m[1].replace(/,/g, '').replace('−', '-'));
      return isFinite(num) ? { num: num, unit: (m[2] || '').trim(), at: m.index, len: m[0].length } : null;
    }
    function keyFrom(text, fallback) {
      var w = String(text || '').replace(/[-+−]?\d[\d,.]*(?:[eE][-+]?\d+)?/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
        .filter(function (x) { return x && ['the', 'a', 'an', 'of', 'at', 'in', 'on', 'to', 'was', 'were', 'is', 'and', 'after', 'with', 'for'].indexOf(x) < 0; }).slice(0, 3).join('-');
      return (w || fallback || 'value').slice(0, 40);
    }
    async function valueDialog(o) {
      var list = await mineMs();
      if (!list) list = DB.all('projects').filter(function (x) { return x.rm && x.rmDraftId; }).map(function (x) { return { id: x.rmDraftId, title: x.name || '' }; });
      if (!list || !list.length) { toast('No manuscript in RM that you write yet.', 5000); return null; }
      var pick = h('select.inp.lab-ms-vp', list.map(function (x) { return h('option', { value: x.id, selected: x.id === MSK.lastPaper }, x.title || 'Untitled'); }));
      var key = h('input.inp.lab-ms-vk', { value: o.key || 'value', spellcheck: false }), val = h('input.inp.lab-ms-vv', { value: o.text != null ? o.text : (o.num != null ? String(o.num) : '') });
      var unit = h('input.inp.lab-ms-vu', { value: o.unit || '' }), cell = o.table ? h('input.inp.lab-ms-vc', { value: o.cell || 'A1', spellcheck: false }) : null;
      var err = h('div.tiny.lab-ms-err'), keyTouched = false;
      key.addEventListener('input', function () { keyTouched = true; });
      /* a table: the cell named gives the value (and the name, from its column's header) */
      var fromCell = function () {
        if (!cell) return;
        var b = M.block(o.table.id) || o.table, v = cellValue(b, cell.value);
        val.value = v ? v.text : ''; val.readOnly = true;
        var rc = cellRC(cell.value), head = rc && b.table && b.table.header ? TABLE.values(TABLE.sheet(b))(0, rc.c) : '';
        if (!keyTouched) key.value = keyFrom(String(head || ''), keyFrom(b.label || 'value'));
        var u = /\(([^)]+)\)/.exec(String(head || '')); if (u && !unit.value) unit.value = u[1];
        err.textContent = v ? '' : 'Cell ' + cell.value + ' is not in the table.';
      };
      if (cell) { cell.addEventListener('input', fromCell); fromCell(); }
      var row = function (l, el, sub) { return h('label.lab-ms-vrow', h('span', l), el, sub ? h('span.tiny.muted', sub) : null); };
      return new Promise(function (res) {
        var done = false, end = function (v) { if (!done) { done = true; res(v); } };
        var m = modal({ title: 'A value for a manuscript', onClose: function () { end(null); },
          body: h('div.lab-ms-vform', row('Manuscript', pick), row('Name', key, 'quoted in the text as [!val:name]'),
            cell ? row('Cell', cell, 'it follows the cell as the table changes') : null, row('Value', val), row('Unit', unit), err),
          actions: [{ label: 'Cancel', run: function () { end(null); } }, { label: 'Register it', pri: true, run: async function () {
            var k = key.value.trim(), p = pick.value, raw = val.value.trim(), u = unit.value.trim(), n = parseNumber(raw);
            var isNum = !!n && n.at === 0 && raw.slice(n.len).trim() === '';
            if (isNum && n.unit && !u) u = n.unit;
            if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(k) || k.length > 48) { err.textContent = 'A name is letters, digits, - and _ (it starts with a letter or digit).'; return false; }
            if (!raw) { err.textContent = 'There is no value to register.'; return false; }
            try {
              var MS = await loadMs(), ref = cell ? cell.value.trim().toUpperCase() : '';
              var L = { id: uid('ml'), p: p, k: 'value', src: o.src || '', doc: o.docId || '', key: k, txt: raw + (u && !n.unit ? ' ' + u : ''), unit: u, note: (o.note || '') + (ref ? ' ' + ref : ''), at: Date.now() };
              if (ref) { L.cell = ref; var vn = valueNow(L); L.sig = vn ? vn.sig : ''; }
              var got = await MS.sock.value(p, { key: k, num: isNum ? n.num : undefined, value: isNum ? '' : raw, unit: u, note: L.note, src: o.src || '', docId: o.docId || '', cell: ref, sig: L.sig || '' });
              L.r = got.rid; MSK.lastPaper = p; putLink(L); refreshCards(p);
              toast('Registered in the manuscript’s values: [!val:' + k + '] = ' + L.txt + (ref ? ' (it follows cell ' + ref + ')' : '') + '.', 5000);
              done = true; m.close(); res(L);
            } catch (e) { err.textContent = String((e && e.message) || e); }
            return false;
          } }] });
      });
    }
    LAB.valueDialog = valueDialog;
    function valueFromText() {
      var c = typeof EBAR !== 'undefined' ? EBAR.cur : null; if (!c) return;
      var b = M.block(c.b.id), sel = (typeof ED !== 'undefined' && ED.selection(c.el)) || c.sel, text = String((b && b.body && b.body.text) || '');
      var pick = sel && sel.to > sel.from ? text.slice(sel.from, sel.to) : '';
      var n = parseNumber(pick);
      if (!n) { toast('Select a number in the text first (30 kPa, 4 h, 12%).', 4000); return; }
      var d = M.doc(b.docId), before = text.slice(0, sel.from + n.at), s0 = Math.max(before.lastIndexOf('. '), before.lastIndexOf('\n'), before.lastIndexOf('; ')) + 1;
      /* its name: the words before the number in its sentence ("Gels reached 30 kPa" → gels-reached), else the component's label */
      valueDialog({ key: keyFrom(before.slice(s0), keyFrom(b.label || (d && d.title) || '', 'value')), num: n.num, unit: n.unit, note: 'From the lab notebook: ' + ((d && d.title) || 'a note'), src: b.id, docId: b.docId });
    }
    LAB.valueFromText = valueFromText;
    function valueFromTable(b) {
      var d = M.doc(b.docId);
      valueDialog({ table: b, cell: 'A1', note: 'From the lab notebook: ' + ((d && d.title) || 'a note') + ', ' + (b.label || 'a table'), src: b.id, docId: b.docId });
    }
    if (typeof EBAR !== 'undefined' && EBAR.items) {
      var oEbar20 = EBAR.items;
      EBAR.items = function () {
        var out = oEbar20.apply(this, arguments);
        try { if (!DESK && msOn()) out.splice(out.length - 1, 0, FBAR.btn(h('span.bV', 'Val'), 'Value for a manuscript — the number selected, registered in a manuscript’s values', function () { valueFromText(); }, { cls: 'eb-val' })); } catch (e) { warn('value button', e); }
        return out;
      };
    }
    if (WIDGETS.table && WIDGETS.table.menu) {
      var oTabMenu20 = WIDGETS.table.menu;
      WIDGETS.table.menu = function (b) {
        var out = oTabMenu20.apply(this, arguments) || [];
        if (!DESK && msOn()) out.push({ label: 'A value for a manuscript…', sub: 'One cell, registered in a manuscript’s values; it follows the cell', run: function () { valueFromTable(M.block(b.id) || b); } });
        return out;
      };
    }
    if (window.SIS_MS) { SIS_MS.hooks.insertFromNotebook = insertFromNotebook; SIS_MS.hooks.openNote = openNoteHere; }

    WIDGETS.rmms = { label: 'manuscript', w: 420, icon: '§', body: msCard, menu: function (b) {
      var m = b.ms || {}, sec = MSOPEN[b.id] || m.sectionId || ((m.sections || [])[0] || {}).id || '';
      return DESK ? [{ label: 'Open on the lab site', run: function () { openRM(siteLink(m.paperId, sec)); } }]
        : [{ label: 'Open', sub: 'The manuscript as a page', run: function () { openPage(b, m.paperId, sec); } },
          { label: 'Beside', sub: 'Half the window, this note in the other', run: function () { loadMs().then(function (MS) { MS.beside(m.paperId, sec); }); } },
          { label: 'Open in the Manuscript Builder', run: function () { openRM('/rm/pages/paper-builder.html?paper=' + encodeURIComponent(m.paperId) + (sec ? '&focus=' + encodeURIComponent(sec) : '')); } }];
    } };
    INSERTS.push({ id: 'manuscript', group: 'Writing', icon: '§', label: 'Manuscript…', sub: 'A manuscript you write or mentor in RM, as a card with its sections: pop a paragraph out of it and connect notes to it',
      when: function () { return !DESK && msOn(); }, run: function (d, p) { pickManuscript(d, p); } });
    PILL_ICONS.newspaper = "<path stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 0 1-2.25 2.25M16.5 7.5V18a2.25 2.25 0 0 0 2.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 0 0 2.25 2.25h13.5M6 7.5h3v3H6v-3Z\"/>";
    INS_PICS.manuscript = 'newspaper';

    function retuneMs() { if (window.SIS_MS && SIS_MS.retune) SIS_MS.retune(); }   // V4.135 — open pages follow a setting
    if (FEAT && FEAT.def) FEAT.def({ id: 'manuscript', group: 'structures', label: 'Manuscripts from RM', isNew: true, presets: { simple: false, standard: true },
      desc: 'A manuscript you write in RM’s Manuscript Builder, written here too. Write, on its project in the Portfolio, opens a section as a page: the manuscript’s toolbar, citations from the lab library, comments, and who else is writing; Beside a note puts the page in half the window. + Insert → Manuscript… (or /manuscript) puts the manuscript in a note as a card with its sections; open a section on the card and Pop out a paragraph: its card, beside the manuscript card, is the paragraph itself (write in it there) and the place to connect notes to it (+ Note… on the card puts the note’s card beside it, wired). Break out, on a paragraph of the page, does the same for the note you had open. Links, on the page, lists each paragraph’s cards and the notes and components connected to them. Typing / at the start of a word in a paragraph offers citations, footnotes, equations and references; hovering a paragraph says who last changed it. It is the same manuscript as RM’s: what you write here is there at once. V4.164 — each section of the card is a socket: its + (or a wire drawn onto it, or onto a paragraph of an open section) connects an image panel, an equation, a table or a note. In the manuscript it is a figure, an equation or a table of its own (as RM’s Add puts one there), or a link that opens the note; on the card it is a widget under its section, which drags to another section or paragraph. When the component changes, the manuscript follows. Value, on the editing bar, registers a number you select in any text in a manuscript’s values (a table’s menu does it for a cell, and follows the cell). The manuscript page’s Add → Equation, Figure or Table picks one of the notebook’s. On the website; the installed app shows a card’s text.',
      tune: [{ key: 'side', label: 'Beside a note, on the', type: 'seg', def: 'right', opts: [['right', 'Right'], ['left', 'Left']] },
        { key: 'view', label: 'Paragraphs open as', type: 'seg', def: 'mixed', opts: [['mixed', 'As last shown'], ['body', 'Prose'], ['skeleton', 'Outline']] },
        { key: 'width', label: 'The page’s column', type: 'seg', def: 'normal', opts: [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], changed: retuneMs },
        { key: 'by', label: 'Who last changed a paragraph', type: 'seg', def: 'on', opts: [['on', 'On hover'], ['off', 'Hidden']], changed: retuneMs },
        { key: 'socks', label: 'Sockets and widgets on the card', type: 'seg', isNew: true, def: 'on', opts: [['on', 'Shown'], ['off', 'Hidden']], d: 'Hidden: no + on a section and no widgets; what is connected still follows its component', changed: function () { try { Object.keys(MSK.live).concat(linksAll().map(function (L) { return L.p; })).forEach(refreshCards); } catch (e) { } } }],
      preview: function () {
        var row = function (l, m, open) { return h('div.lab-ms-sec' + (open ? '.open' : ''), h('div.lab-ms-sh2', h('span.lab-ms-sb', h('span.lab-ms-car', open ? '\u25be' : '\u25b8'), h('span.lab-ms-sl', l)), h('span.lab-ms-sm', m))); };
        var res = row('Results', 'draft · 412 words', true), socks = FEAT.tune('manuscript', 'socks') !== 'off';
        var w = function (k, l) { return h('span.lab-ms-w.k-' + k, h('span.lab-ms-wk', KTAG[k] + (k === 'figure' ? ' 2' : k === 'table' ? ' 1' : '')), h('span.lab-ms-wl', l)); };   // V4.164
        if (socks) res.querySelector('.lab-ms-sh2').append(h('span.btn.xs.ghost.lab-ms-sock', '+'));
        res.append(h('div.lab-ms-paras', h('div.lab-ms-pr', h('span.lab-ms-pn', '\u00b61'), h('span.lab-ms-pt', 'Gels reached 30 kPa after 10 min of exposure (Fig. 2a) (Smith 2024).'), h('span.btn.xs', 'Pop out')),
          socks ? h('div.lab-ms-ws.in', w('figure', 'Traction maps · 4 images')) : null,
          h('div.lab-ms-pr.on', h('span.lab-ms-pn', '\u00b62'), h('span.lab-ms-pt', 'Cells spread within 4 h on the stiffer gels.'), h('span.btn.xs.ghost', 'On this note · 2 notes')),
          socks ? h('div.lab-ms-ws.in', w('table', 'Gel stiffness · 6×3'), w('note', 'Day 3 · stiffness sweep')) : null));
        var meth = row('Methods', 'draft · 880 words');
        if (socks) { meth.querySelector('.lab-ms-sh2').append(h('span.btn.xs.ghost.lab-ms-sock', '+')); meth.append(h('div.lab-ms-ws', w('equation', 'Hooke’s law'))); }
        return [h('div.lab-ms.lab-ms-card.pv', h('div.lab-ms-k', 'Manuscript'), h('div.lab-ms-t', 'Granular hydrogels for printed tissue'), h('div.lab-ms-m', '4 sections · 2,310 words'),
          h('div.lab-ms-list', row('Introduction', 'complete · 640 words'), meth, res), socks ? h('div.lab-ms-vals', h('span.lab-ms-vh', 'Values'), w('value', 'stiffness = 30 kPa')) : null),
          h('div.fpv-cap', FEAT.tune('manuscript', 'side') === 'left' ? 'Beside a note, the page takes the left half.' : 'Beside a note, the page takes the right half.')];
      } });

    /* the keys of a manuscript paragraph, in the one list of keys (Settings → Keys & commands, the ? dialog) */
    if (typeof SHORT !== 'undefined' && SHORT.items && SHORT.GROUPS) {
      if (!SHORT.GROUPS.some(function (g) { return g[0] === 'ms'; })) SHORT.GROUPS.push(['ms', 'In a manuscript', 'writing in a manuscript from RM: its section page, or a paragraph card']);
      var oShort = SHORT.items;
      SHORT.items = function () {
        var out = oShort.apply(SHORT, arguments);
        [['Ctrl+K', 'Cite a paper from the lab library (elsewhere, Ctrl+K is Search)'], ['/', 'At the start of a word: a citation, footnote, inline equation or reference'], ['Ctrl+B', 'Bold'], ['Ctrl+I', 'Italic'], ['Ctrl+E', 'Code']].forEach(function (k) {
          out.push({ g: 'ms', keys: [k[0]], d: k[1], feat: 'manuscript', tags: 'paper manuscript writing' });
        });
        return out;
      };
    }

    var st20 = document.getElementById('lab-mode-css');
    if (st20) st20.textContent += '.lab-para{display:flex;flex-direction:column;gap:6px;padding:6px 12px 10px}.lab-para-p{font:12px/1.35 var(--f-d);color:var(--ink-3)}' +
      '.lab-para-copy{font:14px/1.55 var(--f-b);color:var(--ink);white-space:pre-wrap;cursor:text;min-height:1.5em}.lab-para.gone .lab-para-copy{color:var(--ink-3);opacity:.75}' +
      '.lab-para-live .pe-block{border:0;background:transparent;padding:0;margin:0;box-shadow:none}.lab-para-acts{gap:6px;flex-wrap:wrap;align-items:center}.lab-para-why{font:12px var(--f-d);color:var(--warn)}' +
      '.lab-para-deco{display:inline-flex;gap:4px;align-items:center;margin-left:6px}.lab-para-on{font:11px var(--f-m);color:var(--teal);background:var(--teal-soft);border-radius:4px;padding:1px 6px;text-decoration:none;white-space:nowrap}' +
      '.lab-para-more{font:11px var(--f-m);color:var(--ink-3)}' +
      '.lab-para-by{font:11px var(--f-m);color:var(--ink-3);white-space:nowrap;opacity:0;transition:opacity .15s}.pe-block:hover .lab-para-by,.pe-block:focus-within .lab-para-by{opacity:1}' +
      /* V4.164 — sockets and widgets */
      '.lab-ms-sock{min-width:22px;padding:0 6px;font-weight:600}.lab-ms-ws{display:flex;flex-wrap:wrap;gap:4px;margin:3px 0 2px 14px}.lab-ms-ws.in{margin:2px 0 2px 26px}' +
      '.lab-ms-w{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:1px 4px 1px 6px;border:1px solid var(--rule-2);border-radius:6px;background:var(--paper);font:12px/1.5 var(--f-d);color:var(--ink);cursor:grab;touch-action:none;user-select:none}' +
      '.lab-ms-w:hover{border-color:var(--teal)}.lab-ms-w:focus-visible{outline:2px solid var(--teal);outline-offset:1px}.lab-ms-w.dragging{opacity:.4}' +
      '.lab-ms-wk{font:600 10px var(--f-m);letter-spacing:.03em;color:var(--teal);white-space:nowrap}.lab-ms-wl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px}' +
      '.lab-ms-w.gone,.lab-ms-w.orphan{border-style:dashed;color:var(--ink-3)}.lab-ms-w.gone .lab-ms-wk,.lab-ms-w.orphan .lab-ms-wk{color:var(--ink-3)}' +
      '.lab-ms-wx,.lab-ms-wb{border:0;background:transparent;color:var(--ink-3);cursor:pointer;padding:0 3px;font:12px var(--f-d)}.lab-ms-wx:hover,.lab-ms-wb:hover{color:var(--ink)}' +
      '.lab-ms-ghost{position:fixed;z-index:9999;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.18);opacity:.95}' +
      '.lab-ms-hot{outline:2px dashed var(--teal);outline-offset:1px;border-radius:5px;background:var(--teal-soft)}body.wiring .lab-ms-card .lab-ms-sec{outline:1px dashed var(--rule-2);border-radius:5px}' +
      '.lab-ms-vals{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px;padding-top:4px;border-top:1px solid var(--rule-2)}.lab-ms-vh{font:600 10px var(--f-m);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);margin-right:2px}' +
      '.lab-ms-fail{margin-top:4px}.lab-ms-vform{display:flex;flex-direction:column;gap:8px;min-width:320px}.lab-ms-vrow{display:grid;grid-template-columns:96px 1fr;gap:2px 10px;align-items:center}' +
      '.lab-ms-vrow .tiny{grid-column:2}.lab-ms-err{color:var(--warn);min-height:1em}.ebar .bV{font:600 10px var(--f-m);letter-spacing:.02em}' +
      '.lab-ms{display:flex;flex-direction:column;gap:4px;padding:6px 12px 10px}.fpv .lab-ms,.lab-ms.pv{padding:2px 0}.lab-ms-k{font:600 10px var(--f-m);letter-spacing:.06em;text-transform:uppercase;color:var(--teal)}' +
      '.lab-ms-t{font:600 15px/1.25 var(--f-d);color:var(--ink)}.lab-ms-p{font:12px/1.35 var(--f-d);color:var(--ink-3)}' +
      '.lab-ms-l{font:13px/1.45 var(--f-b);color:var(--ink-2);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}.lab-ms-m{font:11px var(--f-m);color:var(--ink-3)}.lab-ms .row{gap:6px;margin-top:4px}' +
      '.lab-ms-secs{margin:10px 0 4px;display:flex;flex-direction:column;gap:2px}.lab-ms-sh{display:flex;gap:8px;align-items:baseline;font:600 12px var(--f-d);color:var(--ink-2);margin-bottom:2px}' +
      '.lab-ms-sr{display:flex;justify-content:space-between;gap:10px;padding:4px 8px;border-radius:6px;color:var(--ink);text-decoration:none;font:13px var(--f-d)}.lab-ms-sr:hover{background:var(--surface-2)}.lab-ms-sr.done span:first-child::after{content:" \\2713";color:var(--ok)}' +
      /* V4.138 — the manuscript card: its sections, a section's paragraphs, Pop out; the paragraph card's notes */
      '.lab-ms-list{display:flex;flex-direction:column;gap:1px;margin:6px 0 2px;border-top:1px solid var(--rule)}.lab-ms-sec{border-bottom:1px solid var(--rule)}' +
      '.lab-ms-sh2{display:flex;align-items:center;gap:8px;min-height:30px}.lab-ms-sb{flex:1;min-width:0;display:flex;align-items:center;gap:6px;background:none;border:0;padding:4px 0;font:500 13px var(--f-d);color:var(--ink);text-align:left;cursor:pointer}' +
      'span.lab-ms-sb{cursor:default}.lab-ms-car{width:12px;color:var(--ink-3);font-size:11px}.lab-ms-sl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-ms-sec.done .lab-ms-sl::after{content:" \\2713";color:var(--ok)}' +
      '.lab-ms-sm{font:11px var(--f-m);color:var(--ink-3);white-space:nowrap}.lab-ms-pg{padding:1px 6px}' +
      '.lab-ms-paras{display:flex;flex-direction:column;gap:2px;padding:2px 0 8px 18px}.lab-ms-ph{font:600 11px var(--f-d);color:var(--ink-2);margin:6px 0 1px}' +
      '.lab-ms-pr{display:flex;align-items:flex-start;gap:8px;padding:4px 6px;border-radius:6px}.lab-ms-pr:hover{background:var(--surface-2)}.lab-ms-pr.on{background:var(--teal-soft)}' +
      '.lab-ms-pn{font:11px/18px var(--f-m);color:var(--ink-3);flex:none;width:22px}.lab-ms-pt{flex:1;min-width:0;font:12.5px/1.4 var(--f-b);color:var(--ink-2);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}' +
      '.lab-ms-pr .btn{flex:none;white-space:nowrap}.lab-ms-none{font:12px var(--f-d);color:var(--ink-3);padding:4px 0}.lab-ms-why{font:12px var(--f-d);color:var(--warn);padding:4px 0}' +
      '.lab-para-notes{display:flex;flex-wrap:wrap;gap:4px;align-items:center}.lab-para-nk{font:600 10px var(--f-m);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);margin-right:2px}' +
      '.lab-para-note{font:12px var(--f-d);color:var(--teal);background:var(--teal-soft);border-radius:4px;padding:1px 7px;text-decoration:none;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-para-note:hover{text-decoration:underline}';
  })(); } catch (e) { warn('manuscripts', e); }

  /* ---- 19. The simple notebook (V3.983, CodeLog/ClaudesPlan/V3.983_lab_notebook_simple_or_scientia.md) ----
     Gabe: "Have the lab notebook in RM be two options: an empty note canvases that get created each week with minimal
     features: pills, image panels, PDFs, HTMLs, but no other tabs, terms, etc... The minimalist stable version are for people
     to pick up slowly or for minimal work." The Lab Notebook's Simple notebook loads this app with ?simple=1:
     • a canvas a week: the note `wk<YYYYMMDD>` of that week's Monday (`simpleWeek`), outside any project, made when the
       week is first opened here — the same id on every device, so a week is never made twice (and it is made only once
       this browser has caught up with the cloud). The full Scientia shows these as ordinary notes;
     • nothing but the canvas: no header, tabs, navigation bar, note head or Synthesis; any other place goes back to the week;
     • writing (text, pen, highlighter), image panels, PDFs, HTML pages, saved websites: ＋ lists those (section 11), ✦ is
       gone; right-click and ⋯ keep only what they need; no connections, structures (Ctrl+Enter), terms, slash commands or
       bridges (a pasted component is a copy);
     • the notebook page shows the weeks (`simple-weeks`) and moves between them (`simple-week`, a Monday or 'today'). */
  try { if (LAB.simple) (function () {
    var root = document.documentElement; root.classList.add('sis-simple');
    var css = document.createElement('style'); css.id = 'lab-simple-css';
    css.textContent = '.sis-simple #hd,.sis-simple #nav,.sis-simple .hint,.sis-simple .dock,.sis-simple .ctools,.sis-simple .box.head,.sis-simple .box.synth,.sis-simple .box .port,.sis-simple .ghostbar,.sis-simple .lab-sync-dot{display:none!important}' +
      '.sis-simple #app{grid-template-rows:minmax(0,1fr)}' +
      '.sis-simple .bulk-g button[title^="A region"],.sis-simple .bulk-g button[title^="Move them"],.sis-simple .bulk-g button[title^="Bridge them"],.sis-simple .bulk-g button[title^="One relation"],.sis-simple .bulk-g button[title^="Each one"]{display:none!important}' +   // the selection's bar: copy, cut, duplicate, tidy, fold, delete
      '.sis-simple:not(.sis-simple-on) #view{visibility:hidden}' +
      '.sis-simple .lab-simple-wait{position:fixed;inset:0;display:grid;place-items:center;font:500 13px/1.4 var(--f-d,system-ui);color:var(--ink-3,#766f63);pointer-events:none}' +
      '.sis-simple.sis-simple-on .lab-simple-wait{display:none}';
    document.head.appendChild(css);
    var wait = document.createElement('div'); wait.className = 'lab-simple-wait'; wait.textContent = 'Opening this week…'; document.body.appendChild(wait);
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function monday(dt) { var d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function idOf(wk) { return 'wk' + String(wk).replace(/-/g, ''); }
    function titleOf(wk) { var p = String(wk).split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2]); try { return 'Week of ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return 'Week of ' + wk; } }
    function weeks() { return DB.where('documents', function (d) { return !d.deleted && !!d.simpleWeek; }).sort(function (a, b) { return String(a.simpleWeek).localeCompare(String(b.simpleWeek)); }); }
    /** This week's canvas (or wk's): the one there is, or a new, empty one */
    function make(wk) {
      var id = idOf(wk), d = M.doc(id);
      if (d) { if (d.deleted) { d.deleted = false; d.modified = isoLocal(new Date()); DB.put('documents', d); } return d; }
      var p = prof('note'), now = new Date();
      d = { id: id, type: 'note', scope: p ? p.scope : 'note', projectId: null, themeId: null, title: titleOf(wk), templateId: null, header: { tags: [] }, blockIds: [], synthesis: { text: '', marks: [] },
        citeMode: settings().citeMode, layout: { head: { x: 0, y: 0 }, synth: null }, created: isoLocal(now), modified: isoLocal(now), backdate: null, simpleWeek: wk };
      DB.put('documents', d); try { changed(); } catch (e) {}
      return d;
    }
    function post(msg) { try { if (window.parent && window.parent !== window) window.parent.postMessage(Object.assign({ sis: true }, msg), location.origin); } catch (e) {} }
    var cur = null, sig = '';
    function report() {
      var W = weeks().map(function (d) { return { week: d.simpleWeek, id: d.id, title: d.title, n: M.liveBlocks(d.id).length }; }), k = JSON.stringify(W) + '|' + cur;
      if (k === sig) return; sig = k; post({ type: 'simple-weeks', weeks: W, week: cur, today: monday(new Date()) });
    }
    LAB.simpleReport = function () { sig = ''; report(); };
    function show(wk) {
      if (wk === 'today' || !/^\d{4}-\d{2}-\d{2}$/.test(String(wk || ''))) wk = monday(new Date());
      var d = wk === monday(new Date()) ? make(wk) : M.doc(idOf(wk)); if (!d || d.deleted) d = make(monday(new Date())), wk = d.simpleWeek;
      cur = wk; root.classList.add('sis-simple-on');
      var hash = '#/doc/' + encodeURIComponent(d.id); if (location.hash !== hash) location.hash = hash; else App.refresh();
      report();
    }
    LAB.simpleShow = show;
    // any other place in the app goes back to the week shown; another week's note becomes the week shown
    var oRefresh = App.refresh;
    App.refresh = function () {
      try { if (cur) { var r = App.parse(), w = r.name === 'doc' && M.doc(r.args[0]);
        if (!(w && w.simpleWeek && !w.deleted)) { location.replace('#/doc/' + encodeURIComponent(idOf(cur))); return; }
        if (w.simpleWeek !== cur) { cur = w.simpleWeek; setTimeout(report, 0); } } } catch (e) { warn('simple route', e); }
      return oRefresh.apply(this, arguments);
    };
    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin || e.source !== window.parent || !e.data || e.data.sisCmd !== 'simple-week') return;
      if (!cur) { want = String(e.data.week || 'today'); return; }   // not started yet: the week it opens on
      try { show(String(e.data.week || 'today')); } catch (err) { warn('simple week', err); }
    });
    // what stays: right-click and ⋯ keep what a canvas of text, pictures, PDFs and pages needs
    var KEEP = /^(Maximise|Layout|Add images|Replace|Crop|Rotate|Open|Download|Fit|Fold|Unfold)/i;
    DocView.boxMenu = function (b, e) {
      if (!b) return; this.select(b.id); var self = this, W = WIDGETS[b.kind], d = M.doc(b.docId), rows = [{ head: b.label || (W ? W.label : M.blockName(b)) }];
      ((W && W.menu ? W.menu(b) : []) || []).filter(function (x) { return x && x !== 'sep' && KEEP.test(String(x.label || '')); }).forEach(function (x) { rows.push(x); });
      rows.push({ label: b.collapsed ? 'Unfold' : 'Fold it up', sub: b.collapsed ? null : 'Only its title shows', run: function () { var cur = M.block(b.id); cur.collapsed = !cur.collapsed || undefined; DB.put('blocks', cur); changed(); } });
      rows.push('sep', { label: 'Delete', danger: true, sub: 'Ctrl+Z undoes it', run: function () { if (b.kind === 'ref') M.removeRef(b); else EDIT.confirmBlock(b); } });
      ctxMenu(e.clientX, e.clientY + 6, rows); void self; void d;
    };
    DocView.menu = function (e, p) {
      if (this.travel) return; var box = e.target.closest && e.target.closest('.box.cmp'); if (box) return this.boxMenu(M.block(box.dataset.id), e);
      if (e.target.closest && e.target.closest('.ed')) return;
      var self = this, d = M.doc(this.docId), at = { x: Math.round(p.x / 14) * 14, y: Math.round(p.y / 14) * 14 };
      ctxMenu(e.clientX, e.clientY + 6, [{ head: d ? d.title : 'This week' }].concat(INSERTS.filter(function (x) { return LAB.simpleIns.indexOf(x.id) >= 0 && (!x.when || x.when(d)); }).map(function (x) {
        return { label: typeof x.label === 'function' ? x.label(d) : x.label, sub: x.sub || '', run: function () { x.run(d, at, self); } }; }), ['sep', { label: 'Fit', key: 'Ctrl+0', run: function () { self.paper.fit(self.bbox()); } }]));
    };
    // no structures, terms, slash commands or connections; a pasted component is a copy (not a bridge)
    ED.openStrip = function () {}; ED.markTerm = function () {};
    if (typeof SLASH !== 'undefined') SLASH.open = function () {};
    if (typeof EBAR !== 'undefined' && EBAR.items) { var oItems = EBAR.items; EBAR.items = function () { return oItems.apply(this, arguments).filter(function (el) { var t = el && el.getAttribute ? el.getAttribute('title') || '' : ''; return !/^(Make it|Bridge to a note|Citation|Term —|Equation —|Existing structure)/.test(t); }); }; }
    if (typeof DocView.wireDrag === 'function') DocView.wireDrag = function () {};
    document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && (e.key || '').toLowerCase() === 'v' && typeof CLIPX !== 'undefined') CLIPX.shiftAt = Date.now(); }, true);
    // open the week once the app has started and caught up with the cloud (so a week made elsewhere is found, not made again)
    var t0 = Date.now(), want = new URLSearchParams(location.search).get('week') || 'today';
    (function start() {
      if (window.__ready !== true) return setTimeout(start, Date.now() - t0 < 20000 ? 120 : 1000);   // the app first (a week is never shown in an app that hasn't started)
      t0 = Date.now(); var seqWanted = null;
      Promise.resolve().then(function () { return fetch('api/sync/hello', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }).then(function (hi) {
        seqWanted = hi && hi.seq ? hi.seq : 0;
        (function caught() {
          var done = typeof SYNC === 'undefined' || !SYNC.on || SYNC.loading === false && (SYNC.seq || 0) >= seqWanted;
          if (!done && Date.now() - t0 < 25000) return setTimeout(caught, 150);
          try { show(want); } catch (e) { warn('simple start', e); root.classList.add('sis-simple-on'); }
          setInterval(function () { try { report(); } catch (e) {} }, 2000);
        })();
      });
    })();
  })(); } catch (e) { warn('simple notebook', e); }
})();
