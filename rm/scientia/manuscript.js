/* ================================================================
   manuscript.js — V4.133 — a paper being written, open in the lab notebook
   ================================================================
   Phase 6 of the paper program (CodeLog/ClaudesPlan/V4.133_scientia_manuscript.md). One paper, two doors: the
   paper stays the live document RM's paper builder writes, and this opens that same paper inside Scientia.

   Loaded by lab-mode.js section 20 the first time a manuscript is opened, on the website only (the installed app
   shows a card's plain copy and a link). It loads the paper core (rm/js/paper-core-*.js, paper-blocks.js, the Yjs
   connection, rm/css/paper-core.css) into Scientia's own document, and keeps ONE session per paper however many
   surfaces show it: the section page, the same page beside a note. A session closes a minute after its last
   surface goes.

     window.SIS_MS = {
       page(el, paperId, sectionId, opts) → { unmount() }   a section drawn into el, kept live
                                                             opts.beside: the half-window pane (it swaps sections in
                                                             place); opts.onSection(id): the page moved to a section
       beside(paperId, sectionId), unbeside()                the page in half the window, the note live beside it
       open(paperId) → Promise<S>                            the paper's session (the cores, the connection)
       sessions()                                            the open papers, for the tests
       block(el, paperId, blockId, opts) → { unmount(), where() }   V4.134: one paragraph, for a card in a note
       where(paperId, blockId), putBack(paperId, sectionId, src, at), redecorate(paperId)   V4.134
       lastBy(paperId, blockId) → { names, at } | null       V4.135: who last changed a paragraph (the paper's last version)
       retune()                                              V4.135: a setting of the feature changed; the pages follow
       summaryNow(paperId), paragraphsNow(paperId, sectionId)   V4.138: the title, sections and a section's paragraphs,
                                                             when the paper is open here already (else null)
       paragraphs(paperId, sectionId) → Promise              V4.138: the same, opening the paper (the manuscript card)
       sock                                                  V4.164: what the lab notebook sends to a section (figures,
                                                             equations, tables, note links, values), below
     }
   hooks (V4.164): insertFromNotebook(S, kind, sectionId, idx) → bool — the page's Add → Equation / Figure / Table picks
   from the notebook; openNote(link, event) → bool — a note link or a block's "Lab notebook" tag opens the note here.
   page(…, opts.back) (V4.140): a function → { label, title, go(e) } | null, read whenever the page's head is drawn: the
   note the page was opened from, which the head offers as its way back (else the Portfolio).

   What the host gives the core here, in place of the RM page's: the frame's own Firebase (cloud-sync.js signs in),
   Scientia's toasts, a "press again" confirm instead of the browser's dialog, citations from the lab library (the
   keys a paper uses, looked up in RM's `items` in groups of thirty; a picked library paper read once for its key),
   KaTeX from the same CDN as the RM page. Not here yet: the citation style of the paper's journal (chips show
   Author Year), values, the tool pages, figure upload, suggestions; each says where to do it.
   ================================================================ */
(function () {
  'use strict';
  if (window.SIS_MS) return;
  var V = 'V4.164';
  var CORE_JS = ['/rm/js/icons.js', '/rm/js/paper-layout-rules.js', '/rm/js/paper-schemas.js', '/rm/js/paper-review-core.js',
    '/rm/js/paper-core-tokens.js', '/rm/js/paper-tree-build.js', '/rm/js/paper-core-session.js', '/rm/js/paper-core-render.js',
    '/rm/js/paper-core-bind.js', '/rm/js/paper-core-mount.js', '/rm/js/paper-core-comments.js', '/rm/js/paper-core-pickers.js',
    '/rm/js/paper-blocks.js', '/rm/js/paper-yjs.js'];
  var CORE_CSS = ['https://cdn.jsdelivr.net/npm/katex@0.16/dist/katex.min.css', '/rm/css/paper-core.css', '/rm/scientia/manuscript.css'];
  var KATEX = 'https://cdn.jsdelivr.net/npm/katex@0.16/+esm';
  var CLOSE_AFTER = 60 * 1000;
  var BUILDER = function (paperId, sectionId) { return '/rm/pages/paper-builder.html?paper=' + encodeURIComponent(paperId) + (sectionId ? '&focus=' + encodeURIComponent(sectionId) : ''); };
  var MS = { version: V, papers: {}, surfaces: [], loaded: false, BUILDER: BUILDER,
    hooks: {} };   // V4.134 — set by lab-mode §20: decorate(S, el, blockMap, ctx), links(paperId, blockIds)
  window.SIS_MS = MS;

  function lab() { return window.SIS_LAB || {}; }
  function say(msg, ms) { try { toast(msg, ms || 3200); } catch (e) { console.warn('[manuscript]', msg); } }
  function warn() { try { console.warn.apply(console, ['[manuscript]'].concat([].slice.call(arguments))); } catch (e) {} }
  function openRM(href) { if (lab().openRM) lab().openRM(href); else window.open(href, '_blank', 'noopener'); }
  function words(s) { var t = String(s || '').replace(/\[[@!^][^\]]*\]/g, ' x ').replace(/\$[^$]*\$/g, ' x ').trim(); return t ? t.split(/\s+/).length : 0; }
  function ytext(v) { return v && typeof v.toString === 'function' ? v.toString() : String(v || ''); }

  /* ── loading the core, once ── */
  var loading = null;
  function load() {
    if (loading) return loading;
    CORE_CSS.forEach(function (href) {
      if (document.querySelector('link[data-ms="' + href + '"]')) return;
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.setAttribute('data-ms', href); document.head.appendChild(l);
    });
    loading = new Promise(function (res, rej) {
      var left = CORE_JS.length, failed = false;
      CORE_JS.forEach(function (src) {   // downloaded together, run in order
        var s = document.createElement('script'); s.src = src; s.async = false;
        s.onload = function () { if (--left === 0 && !failed) res(true); };
        s.onerror = function () { if (!failed) { failed = true; rej(new Error('The Manuscript Builder did not load (' + src + ').')); } };
        document.head.appendChild(s);
      });
    }).then(function () {
      /* icons.js puts a base rule for its `.hi` class at the front of the page; Scientia uses `.hi` for the lit row of
       * its command bar and slash menu, which that rule would shrink. The icons are svg.hi, styled in manuscript.css. */
      var hb = document.getElementById('hi-base'); if (hb) hb.remove();
      MS.loaded = true; return true;
    });
    loading.catch(function () { loading = null; });
    return loading;
  }

  /* ── confirming without the browser's dialog: the same question twice within five seconds is a yes ── */
  var asked = { msg: '', at: 0 };
  function confirmTwice(msg) {
    var now = Date.now();
    if (asked.msg === msg && now - asked.at < 5000) { asked = { msg: '', at: 0 }; return true; }
    asked = { msg: msg, at: now };
    say(String(msg).replace(/\s+/g, ' ').slice(0, 180) + ' Do it again to go ahead.', 5000);
    return false;
  }

  /* ── citations: the keys a paper uses, from RM's library ── */
  function citeEntry(id, it) {
    var lib = (it.meta && it.meta.library) || {}, key = lib.citation_key; if (!key) return null;
    var first = (lib.authors || [])[0], firstAuthor = first ? (first.family || first.given || '') : '', year = lib.year || '';
    return { key: key, firstAuthor: firstAuthor, year: year,
      authors: (lib.authors || []).slice(0, 6).map(function (a) { return (a && (a.family || a.given)) || ''; }).filter(Boolean),
      authorCount: (lib.authors || []).length,
      authorsFull: (lib.authors || []).slice(0, 80).map(function (a) { return { family: (a && a.family) || '', given: (a && a.given) || '' }; }),
      volume: lib.volume || '', issue: lib.issue || '', pages: lib.pages || '', doi: lib.doi || '',
      hasPdf: !!(lib.pdf && (lib.pdf.storage_path || lib.pdf.download_url)), tags: Array.isArray(lib.tags) ? lib.tags.slice(0, 3) : [],
      shortLabel: firstAuthor && year ? firstAuthor + ' ' + year : key, title: it.title || lib.title || '', journal: lib.journal || '', itemId: id,
      linkedDrafts: [], citedInDrafts: [], searchHaystack: (key + ' ' + firstAuthor + ' ' + year + ' ' + (it.title || '') + ' ' + (lib.journal || '')).toLowerCase() };
  }
  function addCites(S, entries) {
    var st = S.st, byKey = st.citationByKey || {}, list = (st.citationList || []).slice(), n = 0;
    entries.forEach(function (e) { if (e && !byKey[e.key]) { byKey[e.key] = e; list.push(e); n++; } });
    if (!n) return;
    list.sort(function (a, b) { return a.key.localeCompare(b.key); });
    st.citationByKey = byKey; st.citationList = list; st.citationIndexLoadedAt = Date.now();
    S.session.emit('paper-citations-loaded');
  }
  function loadCites(S) {
    var keys = (S.session.getCitedKeysInPaper() || []).filter(function (k) { return !S.citeAsked[k]; });
    if (!keys.length) return Promise.resolve(0);
    keys.forEach(function (k) { S.citeAsked[k] = 1; });
    var groups = []; for (var i = 0; i < keys.length; i += 30) groups.push(keys.slice(i, i + 30));
    return Promise.all(groups.map(function (g) {
      return S.db.collection('items').where('meta.library.citation_key', 'in', g).get().then(function (snap) {
        return snap.docs.map(function (d) { return citeEntry(d.id, d.data() || {}); }).filter(Boolean);
      }, function (e) { warn('citations', e && e.message); return []; });
    })).then(function (all) { var flat = [].concat.apply([], all); addCites(S, flat); return flat.length; });
  }
  /* Cite: the lab's papers (the library rows mirrored from RM), the picked one read once for its key. */
  function cite(S, opts) {
    opts = opts || {};
    var rows = [];
    try { rows = DB.all('library').filter(function (r) { return r.rm && r.rmId; }).map(function (r) { return { r: r, label: r.title || r.url || 'Untitled', sub: (LIB.shortRef ? LIB.shortRef(r) : '') + (r.container ? ' · ' + r.container : '') }; }); } catch (e) {}
    var m = modal({ title: 'Cite a paper from the lab library', wide: true, actions: [{ label: 'Cancel' }],
      body: optionPicker({ placeholder: 'Search the lab library — author, year, title, journal…', sort: 'rm-paper',
        items: function (q) { q = String(q || '').toLowerCase(); return rows.filter(function (x) { return !q || (x.label + ' ' + x.sub + ' ' + (x.r.year || '')).toLowerCase().indexOf(q) >= 0; }); },
        render: function (x) { return h('div', h('b', x.label), h('span.s', ' ' + x.sub)); },
        emptyText: 'No lab papers here yet — the Library tab brings them from RM',
        onPick: function (x) {
          m.close();
          S.db.collection('items').doc(String(x.r.rmId)).get().then(function (d) {
            var e = d.exists ? citeEntry(d.id, d.data() || {}) : null;
            if (!e) { say('That paper has no citation key in RM yet. Give it one in RM’s Library, then cite it.', 6000); return; }
            addCites(S, [e]);
            var token = opts.narrative ? '[@*' + e.key + ']' : '[@' + e.key + ']';
            if (opts.onPickKeys) opts.onPickKeys([e.key], !!opts.narrative); else S.P.insertAtCaret(token);
          }, function (err) { say('The paper could not be read from RM: ' + (err && err.message || err), 6000); });
        } }) });
    return true;
  }

  /* ── a paper's session ── */
  function open(paperId) {
    var E = MS.papers[paperId];
    if (E && E.p) { clearTimeout(E.closeT); E.closeT = null; return E.p; }
    E = MS.papers[paperId] = { users: 0, closeT: null, S: null };
    E.p = connect(paperId).then(function (S) { E.S = S; return S; }, function (err) { delete MS.papers[paperId]; throw err; });
    return E.p;
  }
  function hold(paperId) { var E = MS.papers[paperId]; if (E) { E.users++; clearTimeout(E.closeT); E.closeT = null; } }
  function letGo(paperId) {
    var E = MS.papers[paperId]; if (!E) return;
    E.users = Math.max(0, E.users - 1); if (E.users) return;
    clearTimeout(E.closeT);
    E.closeT = setTimeout(function () { if (E.users) return; delete MS.papers[paperId]; if (E.S) close(E.S); }, MS.closeAfter || CLOSE_AFTER);
  }
  function close(S) {
    try { S.P.destroy(); } catch (e) { warn('pickers', e); }
    try { S.C.stop(); } catch (e) { warn('comments', e); }
    try { if (S.offSave) S.offSave(); } catch (e) {}
    try { S.conn.yDoc.off('update', S.onUpdate); } catch (e) {}
    clearTimeout(S.citeT);
    return Promise.resolve(S.conn && S.conn.disconnect && S.conn.disconnect()).catch(function (e) { warn('disconnect', e); });
  }

  async function connect(paperId) {
    await load();
    var cloud = window.__sisCloud, user = cloud && cloud.ready ? await cloud.ready : null;
    if (!user) throw new Error('Sign in on the lab site to open a manuscript.');
    var db = firebase.firestore();
    var got = await Promise.all([db.doc('users/' + user.uid).get(), db.doc('projects/' + paperId).get()]);
    var profile = got[0].exists ? (got[0].data() || {}) : {};
    if (!got[1].exists) throw new Error('This manuscript is not in RM any more.');
    var meta = Object.assign({ id: paperId }, got[1].data() || {});
    var isAdmin = profile.role === 'admin', author = meta.lead_author_uid === user.uid || (meta.coauthor_uids || []).indexOf(user.uid) >= 0;
    var out = !!meta.checked_out_by_uid;
    var S = { paperId: paperId, db: db, user: user, profile: profile, meta: meta, isAdmin: isAdmin, author: author, citeAsked: {}, save: { state: 'saved' }, presence: [] };
    S.why = out ? 'Checked out as a bundle: it is read-only for everyone until it comes back.' : (isAdmin || author) ? '' : 'You can read this manuscript and comment on it; its authors write it.';

    var session = S.session = window.PaperCoreSession.create({ paperId: paperId, host: {
      notice: function (msg) { say(msg, 5000); },
      confirm: confirmTwice,
      userName: function () { return profile.name || user.displayName || user.email || 'unknown'; },
    } });
    var st = S.st = session.state;
    st.meta = meta; st.editable = !S.why; st.viewFilter = tune('view', 'mixed');
    var icon = function (el, name, text) { return window.ICON ? ICON.label(el, name, text) : (el.textContent = (text || '').trim()); };
    var iconSvg = function (name) { return window.ICON ? ICON.svg(name) : ''; };
    S.R = window.PaperCoreRender.create(session, {
      loadMath: function () { return import(KATEX).then(function (mod) { return mod.default || mod; }); },
      citeStyle: function () { return null; },
    });
    S.B = window.PaperCoreBind.create(session, S.R, {
      openPicker: function (x, y, spec) { return S.P.openPicker(x, y, spec); },
      onCite: function () { S.P.saveCaret(); return cite(S, {}); },
      openCitationEditor: function () { say('Change the papers a citation names in the Manuscript Builder (Open in the Manuscript Builder, top right).', 5000); },
      onFocus: function () {},
    });
    S.P = window.PaperCorePickers.create(session, S.B, S.R, {
      notice: function (msg) { say(msg, 5000); }, icon: icon, iconSvg: iconSvg,
      openCitations: function (opts) { return cite(S, opts); },
      insertCitationKeys: function (keys, opts) {
        var k = (keys || []).filter(Boolean); if (!k.length) return;
        S.P.insertAtCaret(opts && opts.narrative && k.length === 1 ? '[@*' + k[0] + ']' : '[@' + k.join('; @') + ']');
      },
      openValuePicker: function () { say('Values are inserted in the Manuscript Builder for now.', 4000); },
    });
    S.C = window.PaperCoreComments.create(session, S.B, S.R, {
      db: function () { return db; }, serverTime: function () { return firebase.firestore.FieldValue.serverTimestamp(); },
      user: function () { return user; }, profile: function () { return profile; },
      isAdmin: function () { return isAdmin; }, isAuthor: function () { return author; },
      icon: icon, iconSvg: iconSvg,
      error: function (title, opts) { say(title + (opts && opts.detail ? ' — ' + opts.detail : ''), 6000); },
      confirm: confirmTwice,
      root: function () { return document; },
    });
    S.Mo = window.PaperCoreMount.create(session, S.B, S.R, {
      icon: icon,
      canSendBack: function () { return isAdmin || meta.lead_author_uid === user.uid; },
      comments: S.C, pickers: S.P,
      onFocusBlock: function (blockId) { S.C.refocus(blockId); },
      onSectionChanged: function () { MS.surfaces.forEach(function (x) { if (x.S === S && x.head) x.head(); }); },
      decorateBlock: function (el, blockMap, ctx) { if (MS.hooks.decorate) MS.hooks.decorate(S, el, blockMap, ctx || {}); },   // V4.134
      /* V4.164 — Add → Equation / Figure / Table: one of the notebook's, placed there and kept as it changes */
      insertFromPanel: function (kind, sectionId, idx) {
        if (kind === 'paragraph' || kind === 'subheading' || kind === 'list') return false;
        if ((kind === 'equation' || kind === 'figure' || kind === 'table') && MS.hooks.insertFromNotebook && MS.hooks.insertFromNotebook(S, kind, sectionId, idx)) return true;
        say('Equations, figures and tables come from the notebook here (an image panel, an equation, a table), or are made in the Manuscript Builder.', 5000); return true;
      },
      openNoteLink: function (link, e) { return !!(MS.hooks.openNote && MS.hooks.openNote(link, e)); },   // V4.164
    });

    var conn = S.conn = await window.PaperYjs.connect(paperId, { locked: out, bridge: {
      getUser: function () { return user; }, getProfile: function () { return profile; }, db: function () { return db; } } });
    st.conn = conn; st.Y = conn.Y;
    var paperMap = st.paperMap = conn.yDoc.getMap('paper');
    var missing = window.PaperYjs.missingStructure(conn);
    if (missing.length) {
      if (!conn.serverConfirmed && (missing.indexOf('meta') >= 0 || missing.indexOf('sections') >= 0)) {
        try { conn.disconnect(); } catch (e) {}
        throw new Error('The copy of this manuscript kept in this browser is incomplete and the lab cloud cannot be reached. Check the connection and try again.');
      }
      window.PaperYjs.ensureStructure(conn, { persist: st.editable && !out && conn.serverConfirmed });
    }
    st.titleY = paperMap.get('meta') && paperMap.get('meta').get('title');
    st.sectionsArr = paperMap.get('sections');
    conn.onPresence(function (arr) { st.presenceList = arr; S.presence = arr || []; session.emit('paper-presence-changed'); MS.surfaces.forEach(function (x) { if (x.S === S && x.who) x.who(); }); });
    if (conn.onSaveState) S.offSave = conn.onSaveState(function (s) { S.save = s || { state: 'saved' }; MS.surfaces.forEach(function (x) { if (x.S === S && x.saved) x.saved(); }); });
    S.C.start();
    S.onUpdate = function () { clearTimeout(S.citeT); S.citeT = setTimeout(function () { loadCites(S); }, 2500); };
    conn.yDoc.on('update', S.onUpdate);
    S.citesP = loadCites(S);
    return S;
  }

  /* ── what a section says about itself ── */
  function sectionsOf(S) {
    var out = [];
    (S.st.sectionsArr ? S.st.sectionsArr.toArray() : []).forEach(function (m) {
      var n = 0; var kids = m.get('children');
      if (kids && kids.forEach) kids.forEach(function (b) { if (b && b.get) n += words(ytext(b.get('body'))); });
      out.push({ id: m.get('id'), label: ytext(m.get('label')) || 'Untitled section', status: m.get('status') || 'draft', words: n, map: m });
    });
    return out;
  }
  /* A paragraph's source as a reader would read it: a citation as its label (Smith 2024), a figure as "Fig.", the
   * marks of bold and italic gone. For a card's plain copy and its first lines. */
  function plainOf(S, src) {
    var T = window.PaperCoreTokens; src = String(src || '');
    if (!T || !T.render) return src;
    var by = (S && S.st && S.st.citationByKey) || {}, same = function (x) { return x; }, word = function (w) { return function () { return w; }; };
    var cite = function (inner) {
      return '(' + String(inner).replace(/^\*/, '').split(/\s*;\s*/).map(function (k) { k = k.replace(/^@/, ''); return by[k] ? by[k].shortLabel : k; }).join('; ') + ')';
    };
    try {
      return T.render(src, 'prose', { text: same, math: same, tex: function () { return null; }, eqi: word('Eq.'), eqr: word('Eq.'), tab: word('Table'), fig: word('Fig.'),
        sec: word('Section'), val: same, item: same, cite: cite, footnote: word(''), code: same, bold: same, italic: same, sub: same, sup: same, tie: word(' ') });
    } catch (e) { return src; }
  }
  function firstLines(S, secMap, max) {
    var t = '', kids = secMap && secMap.get('children');
    if (kids && kids.forEach) kids.forEach(function (b) { if (t.length < (max || 240) && b && b.get && b.get('kind') === 'paragraph') t += (t ? ' ' : '') + plainOf(S, ytext(b.get('body'))); });
    return t.replace(/\s+/g, ' ').trim().slice(0, max || 240);
  }
  MS.sectionsOf = sectionsOf; MS.firstLines = firstLines; MS.plainOf = plainOf;

  /* ── the section page ── */
  function page(el, paperId, sectionId, opts) {
    opts = opts || {};
    var X = { el: el, paperId: paperId, sectionId: sectionId || '', S: null, gone: false, offs: [] };
    MS.surfaces.push(X);
    el.classList.add('ms-root'); if (opts.beside) el.classList.add('ms-in-beside');
    /* A key the paper took (Cmd+K cites, Cmd+B, Cmd+I) stops here: the notebook's own keys (Cmd+K is its Search) are
     * for everywhere else. */
    if (!el._msKeys) { el._msKeys = true; el.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.defaultPrevented && e.target && e.target.isContentEditable) e.stopPropagation(); }); }
    el.replaceChildren(h('div.ms-wait', 'Opening the manuscript…'));
    var opening = open(paperId); hold(paperId);   // open() makes the paper's entry; hold() counts this surface on it
    opening.then(function (S) { if (X.gone) return; X.S = S; draw(X, opts); },
      function (err) {
        X.failed = true; if (X.gone) return;
        el.replaceChildren(h('div.ms-fail', h('b', 'The manuscript did not open.'), h('div', String((err && err.message) || err)),
          h('div.row', h('button.btn.sm.pri', { on: { click: function () { X.gone = true; unmountX(X); page(el, paperId, sectionId, opts); } } }, 'Try again'),
            h('button.btn.sm', { on: { click: function () { openRM(BUILDER(paperId, sectionId)); } } }, 'Open in the Manuscript Builder'))));
      });
    return { unmount: function () { X.gone = true; unmountX(X); }, surface: X };
  }
  function unmountX(X) {
    var i = MS.surfaces.indexOf(X); if (i >= 0) MS.surfaces.splice(i, 1);
    X.offs.splice(0).forEach(function (f) { try { f(); } catch (e) { warn('unmount', e); } });
    if (X.one) { try { X.one.unmount(); } catch (e) { warn('section', e); } X.one = null; }
    if (!X.released) { X.released = true; letGo(X.paperId); }   // a paper that failed to open has no entry left: nothing to let go
  }
  function draw(X, opts) {
    var S = X.S, el = X.el, st = S.st, secs = sectionsOf(S);
    if (!secs.length) {
      el.replaceChildren(h('div.ms-fail', h('b', 'This manuscript has no sections yet.'), h('div', 'Start it in the Manuscript Builder; its sections then open here.'),
        h('div.row', h('button.btn.sm.pri', { on: { click: function () { openRM(BUILDER(X.paperId)); } } }, 'Open in the Manuscript Builder'))));
      return;
    }
    var sec = secs.filter(function (s) { return s.id === X.sectionId; })[0] || secs[0];
    X.sectionId = sec.id;
    if (opts.onSection) opts.onSection(sec.id, true);
    var title = h('div.ms-title'), crumbs = h('div.ms-crumb'), stat = h('span.ms-stat'), save = h('span.ms-save'), who = h('span.ms-who');
    var bar = h('div.ms-bar'), rail = h('nav.ms-rail', { 'aria-label': 'Sections' }), col = h('div.pe-page.ms-paper', h('div.pe-main.ms-main')), side = h('aside.ms-side'), foot = h('div.ms-foot');
    var why = S.why ? h('div.ms-why', S.why) : null;
    var viewSeg = h('div.ms-seg', { role: 'group', 'aria-label': 'Show each paragraph as' }, [['skeleton', 'Outline'], ['body', 'Prose'], ['mixed', 'Mixed']].map(function (o) {
      return h('button' + (st.viewFilter === o[0] ? '.on' : ''), { type: 'button', 'data-v': o[0], title: o[0] === 'mixed' ? 'Each paragraph as it was last shown' : 'Every paragraph as its ' + o[1].toLowerCase(),
        on: { click: function () { st.viewFilter = o[0]; Array.prototype.forEach.call(viewSeg.children, function (b) { b.classList.toggle('on', b === this); }, this); remount(); } } }, o[1]);
    }));
    var commentsBtn = h('button.btn.xs.ms-cbtn', { type: 'button', on: { click: function () { toggleComments(); } } }, 'Comments');
    var linksBtn = MS.hooks.links ? h('button.btn.xs.ms-lbtn', { type: 'button', title: 'The section’s paragraphs on notes, and what is wired to them', on: { click: function () { toggleLinks(); } } }, 'Links') : null;
    var head = h('div.ms-head', h('div.ms-hl', crumbs, title, h('div.ms-meta', stat, save, who)),
      h('div.ms-acts', commentsBtn, linksBtn,
        opts.beside ? h('button.btn.xs', { type: 'button', title: 'The page over the whole window', on: { click: function () { var sid = X.sectionId; MS.unbeside(); App.go('#/manuscript/' + encodeURIComponent(X.paperId) + '/' + encodeURIComponent(sid)); } } }, 'Full page')
          : h('button.btn.xs', { type: 'button', title: 'Half the window, beside the note you had open', on: { click: function () { MS.beside(X.paperId, X.sectionId, { back: true }); } } }, 'Beside a note'),
        opts.beside ? h('button.btn.xs', { type: 'button', title: 'Close the manuscript', on: { click: function () { MS.unbeside(); } } }, 'Close') : null,
        h('button.btn.xs', { type: 'button', title: 'Every tool, the figures, export and compile', on: { click: function () { openRM(BUILDER(X.paperId, X.sectionId)); } } }, 'Open in the Manuscript Builder')));
    el.replaceChildren(head, why, h('div.ms-tools', bar, viewSeg), h('div.ms-body', rail, h('div.ms-colwrap', col, foot), side));
    if (st.editable) { var unbar = S.P.mountToolbar(bar); X.offs.push(function () { try { unbar && unbar(); } catch (e) {} }); }   // a reader has no tools to use
    applyWidth(el);                                     // V4.135 — Settings → Features → Manuscripts from RM: the page's column
    slashOn(el, S);                                     // V4.135 — "/" in a paragraph
    if (tune('by', 'on') !== 'off') loadLastBy(S);      // V4.135 — who last changed each paragraph, on hover

    function cur() { return sectionsOf(S).filter(function (s) { return s.id === X.sectionId; })[0] || null; }
    X.head = function () {
      var c = cur(), all = sectionsOf(S);
      title.textContent = ytext(st.titleY) || S.meta.title || 'Untitled manuscript';
      /* V4.140 — opened from a note: back to that note (and the card the page was opened from); else the Portfolio */
      var back = !opts.beside && opts.back ? opts.back() : null;
      crumbs.replaceChildren(opts.beside ? h('span', 'Manuscript')
        : back ? h('button.btn.xs.ms-back', { type: 'button', title: back.title || 'Back to the note you were on', on: { click: function (e) { back.go(e); } } }, '‹ ' + back.label)
        : h('a', { href: '#/portfolio', title: 'Back to the Portfolio' }, '‹ Portfolio'), h('span.ms-sep', '›'),
        h('select.ms-secsel', { 'aria-label': 'Section', on: { change: function (e) { go(e.target.value); } } }, all.map(function (s) { return h('option', { value: s.id, selected: s.id === X.sectionId }, s.label); })));
      stat.textContent = c ? (c.status === 'complete' ? 'complete' : c.status === 'needs_revision' ? 'needs revision' : 'draft') + ' · ' + c.words + ' words' : 'not in the manuscript';
      rail.replaceChildren.apply(rail, all.map(function (s) {
        return h('a.ms-rs' + (s.id === X.sectionId ? '.on' : '') + (s.status === 'complete' ? '.done' : ''), { href: opts.beside ? null : '#/manuscript/' + encodeURIComponent(X.paperId) + '/' + encodeURIComponent(s.id), 'data-sec': s.id,
          on: { click: function (e) { if (opts.beside) { e.preventDefault(); go(s.id); } } } }, h('span.ms-rl', s.label), h('span.ms-rw', String(s.words)));
      }));
      var i = all.map(function (s) { return s.id; }).indexOf(X.sectionId), prev = all[i - 1], next = all[i + 1];
      foot.replaceChildren(prev ? h('button.btn.sm', { type: 'button', on: { click: function () { go(prev.id); } } }, '‹ ' + prev.label) : h('span'),
        next ? h('button.btn.sm', { type: 'button', on: { click: function () { go(next.id); } } }, next.label + ' ›') : h('span'));
      if (!opts.beside) try { App.setTitle(title.textContent, [h('span', c ? c.label : '')]); } catch (e) {}
    };
    X.saved = function () {
      var s = S.save || {}; save.className = 'ms-save ' + (s.state || 'saved');
      save.textContent = s.state === 'error' ? 'Not saved' : s.state === 'saving' ? 'Saving…' : st.editable ? 'Saved' : 'Read only';
      save.title = s.message || '';
    };
    X.who = function () {
      var others = (S.presence || []).filter(function (p) { return p && p.uid !== S.user.uid; });
      who.replaceChildren.apply(who, others.slice(0, 5).map(function (p) { return h('span.ms-dot', { title: (p.name || 'Someone') + (p.focusBlockId ? ' is writing' : ' has it open'), style: { background: p.color || '#888' } }, String(p.name || '?').trim().charAt(0).toUpperCase()); }));
    };
    X.counts = function () { var n = 0; try { n = (S.C.list() || []).filter(function (c) { return !c.resolved && !S.C.isReply(c); }).length; } catch (e) {} commentsBtn.textContent = n ? 'Comments ' + n : 'Comments'; };
    function go(id) {
      if (id === X.sectionId) return;
      if (!opts.beside) { App.go('#/manuscript/' + encodeURIComponent(X.paperId) + '/' + encodeURIComponent(id)); return; }
      X.sectionId = id; if (opts.onSection) opts.onSection(id); remount();
    }
    function remount() {
      if (X.one) { try { X.one.unmount(); } catch (e) { warn('section', e); } X.one = null; }
      var main = col.querySelector('.ms-main'), c = cur();
      if (!c) { main.replaceChildren(h('div.ms-fail', h('b', 'This section is no longer in the manuscript.'), h('div', 'Someone removed it, or moved it into another manuscript.'))); X.head(); return; }
      X.one = S.Mo.mountSection(c.map);
      main.replaceChildren(X.one.el);
      X.head();
    }
    var pane = null;
    function closePane() { if (!pane) return; try { pane.un(); } catch (e) {} pane = null; side.replaceChildren(); el.classList.remove('ms-side-on'); }
    /* V4.134 — Links: each paragraph of the section that is on a note as a card, and what is wired to that card */
    function toggleLinks() {
      var was = pane && pane.kind; closePane(); if (was === 'links') return;
      var list = h('div.ms-links-l'), box = h('div.ms-links', h('div.ms-links-h', h('b', 'Links'), h('button.pe-icon-btn', { type: 'button', 'aria-label': 'Close', on: { click: function () { closePane(); } } }, '×')), list);
      var fill = function () {
        var c = cur(), kids = c && c.map.get('children'), ids = [], n = 0, nums = {};
        if (kids) kids.forEach(function (b) { if (b && b.get && b.get('kind') === 'paragraph') { n++; nums[b.get('id')] = n; ids.push(b.get('id')); } });
        var got = (MS.hooks.links && MS.hooks.links(X.paperId, ids)) || [];
        list.replaceChildren.apply(list, got.length ? got.map(function (g) {
          return h('div.ms-link', h('div.ms-link-p', 'Paragraph ' + (nums[g.blockId] || '?')), g.cards.map(function (cd) {
            return h('div.ms-link-c', h('a', { href: '#/doc/' + encodeURIComponent(cd.docId), title: 'Open the note' }, 'On ' + (cd.docTitle || 'a note')),
              cd.wires.length ? h('ul', cd.wires.map(function (w) { return h('li', h('span.ms-rel', w.rel), ' ', w.out ? '→ ' : '← ', h('a', { href: '#/doc/' + encodeURIComponent(w.docId) }, w.label || w.kind || 'component')); }))
                : h('div.ms-none', 'Nothing wired to it yet'));
          }));
        }) : [h('div.ms-none', 'No paragraph of this section is on a note. Break out, on a paragraph, puts it on the note you had open, where it can be wired like any component.')]);
      };
      fill();
      side.replaceChildren(box); el.classList.add('ms-side-on');
      pane = { kind: 'links', un: function () {}, fill: fill };
    }
    X.links = function () { if (pane && pane.kind === 'links') pane.fill(); };
    function toggleComments() {
      if (pane && pane.kind !== 'comments') closePane();
      if (pane) { closePane(); return; }
      var r = { pane: h('div.pe-comments-pane.ms-comments'), list: h('div.pe-comments-list'), input: h('textarea', { rows: 3, placeholder: 'Write a comment…' }),
        close: h('button.pe-icon-btn', { type: 'button', 'aria-label': 'Close' }, '×'), submit: h('button.btn.sm.pri', { type: 'button' }, 'Post'),
        context: h('div.pe-comments-context'), filter: h('select', h('option', { value: 'block' }, 'This paragraph only'), h('option', { value: 'view' }, 'Paragraphs in view')),
        anchorPreview: h('div.pe-comments-anchor-preview', { hidden: true }) };
      r.pane.append(h('div.pe-comments-header', h('span.pe-comments-title', 'Comments'), r.close), h('div.pe-comments-filterbar', h('label', 'Show:'), r.filter), r.context, r.list,
        h('div.pe-comments-new', h('div.pe-comments-new-title', 'New comment'), r.anchorPreview, h('div.pe-comments-composer', r.input, r.submit)));
      side.replaceChildren(r.pane); el.classList.add('ms-side-on');
      MS.surfaces.forEach(function (o) { if (o !== X && o.S === S && o.closePane) o.closePane(); });   // one pane per paper
      var un = S.C.mountPane(r);
      r.close.addEventListener('click', function () { toggleComments(); });
      pane = { kind: 'comments', un: un };
      try { S.C.openInView(); } catch (e) {}
    }
    X.closePane = function () { if (pane && pane.kind === 'comments') closePane(); };
    X.offs.push(function () { if (pane) { try { pane.un(); } catch (e) {} pane = null; } });
    var onSecs = function () { X.head(); if (!cur()) remount(); };
    st.sectionsArr.observe(onSecs); X.offs.push(function () { st.sectionsArr.unobserve(onSecs); });
    var wT = null, onDeep = function () { clearTimeout(wT); wT = setTimeout(X.head, 500); };
    st.sectionsArr.observeDeep(onDeep); X.offs.push(function () { clearTimeout(wT); st.sectionsArr.unobserveDeep(onDeep); });
    var offCounts = S.session.on ? S.session.on('paper-comment-counts-changed', X.counts) : null; if (typeof offCounts === 'function') X.offs.push(offCounts);
    remount(); X.saved(); X.who(); X.counts();
  }

  /* ── V4.134: one paragraph, for a card in a note ── */
  function block(el, paperId, blockId, opts) {
    opts = opts || {};
    var X = { el: el, paperId: paperId, blockId: blockId, card: true, S: null, gone: false, offs: [] };
    MS.surfaces.push(X);
    var opening = open(paperId); hold(paperId);
    opening.then(function (S) {
      if (X.gone) return; X.S = S;
      X.one = S.Mo.mountBlock(blockId, { mode: opts.mode, onModeChange: opts.onModeChange,
        onGone: function () { if (opts.onGone) opts.onGone(); }, onPlace: function (f) { if (opts.onPlace) opts.onPlace(placeOf(S, f)); } });
      el.replaceChildren(X.one.el);
      slashOn(el, S);   // V4.135
      if (X.one.gone() && opts.onGone) opts.onGone();
      if (opts.onReady) opts.onReady(S);
    }, function (err) { X.failed = true; if (!X.gone && opts.onFail) opts.onFail(err); });
    return { surface: X, unmount: function () { X.gone = true; unmountX(X); },
      where: function () { return X.S && X.one ? placeOf(X.S, X.one.where()) : null; } };
  }
  function placeOf(S, f) {
    if (!f) return null;
    return { sectionId: f.secMap.get('id'), sectionLabel: ytext(f.secMap.get('label')) || 'Untitled section', paragraph: f.paragraph, index: f.index,
      src: ytext(f.blockMap.get('body')), plain: plainOf(S, ytext(f.blockMap.get('body'))) };
  }
  /** Where a paragraph is now and what it says (null when the paper is not open here, or it is gone). */
  MS.where = function (paperId, blockId) { var E = MS.papers[paperId]; return E && E.S ? placeOf(E.S, E.S.Mo.findBlock(blockId)) : null; };
  /** A paragraph that left the paper, put back: a new paragraph with its last text, in its section (else the paper's
   *  last), at its old place. → its id. */
  MS.putBack = function (paperId, sectionId, src, at) {
    var p = open(paperId); hold(paperId);
    return p.then(function (S) {
      letGo(paperId);
      if (!S.st.editable) throw new Error(S.why || 'You cannot write in this manuscript.');
      var secs = sectionsOf(S), sec = secs.filter(function (x) { return x.id === sectionId; })[0] || secs[secs.length - 1];
      if (!sec) throw new Error('The manuscript has no sections.');
      var n = sec.map.get('children') ? sec.map.get('children').length : 0;
      var id = S.session.insertBlockAt(sec.id, at == null ? n : Math.min(at, n), 'paragraph', { body: String(src || '') });
      if (!id) throw new Error('The paragraph could not be put back.');
      return id;
    }, function (e) { letGo(paperId); throw e; });
  };
  /** Draw again what the host adds to each paragraph of a paper's pages (a card was placed or removed). */
  MS.redecorate = function (paperId) {
    MS.surfaces.forEach(function (x) {
      if (x.card || x.paperId !== paperId || !x.S || !MS.hooks.decorate) return;
      Array.prototype.forEach.call(x.el.querySelectorAll('.ms-main .pe-block[data-block-id]'), function (bel) {
        var bm = x.S.session._findBlockMapById(bel.getAttribute('data-block-id'));
        if (bm) try { MS.hooks.decorate(x.S, bel, bm, {}); } catch (e) { warn('decorate', e); }
      });
      if (x.links) x.links();
    });
  };
  MS.block = block; MS.placeOf = placeOf;

  /* ── V4.135: "/" in a paragraph, who last changed one, the feature's settings ── */
  /* FEAT is the notebook's top-level const: a name in the page's scope, not a property of the window (V4.133 looked
   * for it on the window, so the side and view settings were never read) */
  function tune(key, def) { try { return (typeof FEAT !== 'undefined' && FEAT.tune && FEAT.tune('manuscript', key)) || def; } catch (e) { return def; } }
  function applyWidth(el) { var w = tune('width', 'normal'); el.classList.toggle('ms-w-narrow', w === 'narrow'); el.classList.toggle('ms-w-wide', w === 'wide'); }
  /** A setting of the feature changed: the open pages follow at once. */
  MS.retune = function () {
    MS.surfaces.forEach(function (x) { if (x.card || !x.S) return; applyWidth(x.el); if (tune('by', 'on') !== 'off') loadLastBy(x.S); });
    Object.keys(MS.papers).forEach(function (id) { MS.redecorate(id); });
  };
  /* "/" at the start of a word in a paragraph (the page's or a card's) offers the paper's inserts in the notebook's own
   * picker: a citation, a footnote, an inline equation, a reference. The "/" is taken out when one is picked; closing
   * the picker leaves it, as typed ("and/or" never opens it). */
  function slashOn(root, S) {
    root._msS = S;
    if (root._msSlash) return;
    root._msSlash = true;
    root.addEventListener('input', function (e) {
      var S = root._msS;
      if (!S || !S.st.editable || !S.P || !S.P.inserts || e.inputType !== 'insertText' || e.data !== '/') return;
      var ce = e.target && e.target.closest && e.target.closest('.pe-paragraph-body-wrap .pe-block-content');
      if (!ce || !ce.isContentEditable) return;
      var at = null; try { at = S.B.readRangeCharOffsets(ce); } catch (x) {}
      if (!at || at.start !== at.end) return;
      var src = S.B.serializeChipDom(ce), i = at.end;
      if (src.charAt(i - 1) !== '/' || (i > 1 && !/\s/.test(src.charAt(i - 2)))) return;
      var r = null; try { r = getSelection().getRangeAt(0).getBoundingClientRect(); } catch (x) {}
      var hasR = !!(r && (r.left || r.top));
      slashMenu(S, ce, i, hasR ? r.left : innerWidth / 2 - 160, hasR ? r.bottom + 4 : innerHeight / 3);
    });
  }
  function slashMenu(S, ce, at, x, y) {
    var picked = false;
    var items = S.P.inserts.filter(function (k) { return k.kind !== 'value'; });   // values are placed in the paper builder (V4.133)
    var m = modal({ title: 'Insert in the paragraph', actions: [{ label: 'Cancel' }],
      onClose: function () { if (picked || !ce.isConnected) return; try { ce.focus(); S.B.setRangeCharOffsets(ce, at, at); } catch (e) {} },
      body: optionPicker({ placeholder: 'Citation, footnote, equation, figure, table, section…',
        items: function (q) { q = String(q || '').toLowerCase(); return items.filter(function (k) { return !q || (k.label + ' ' + k.sub + ' ' + k.kind).toLowerCase().indexOf(q) >= 0; }); },
        render: function (k) { return h('div', h('b', k.label), h('span.s', ' ' + k.sub)); },
        onPick: function (k) {
          picked = true; m.close();
          if (!ce.isConnected) return;
          try { S.B.replaceParagraphRange(ce, at - 1, at, ''); } catch (e) { warn('slash', e); }
          S.P.saveCaret();
          if (k.kind === 'cite') cite(S, {}); else S.P.openInsert(k.kind, x, y);
        } }) });
    return m;
  }
  /* Who last changed each paragraph: the record the paper's job keeps with its versions
   * (papers/{id}/yjs_control/lastBy), read once a session when a page first shows the paper, and each name once. */
  function loadLastBy(S) {
    if (S.lastByP) return S.lastByP;
    S.names = S.names || {};
    S.lastByP = S.db.doc('papers/' + S.paperId + '/yjs_control/lastBy').get().then(function (d) {
      S.lastBy = (d.exists && (d.data() || {}).blocks) || {};
      var uids = [];
      Object.keys(S.lastBy).forEach(function (b) {
        ((S.lastBy[b] && S.lastBy[b].by) || []).forEach(function (u) { if (u !== S.user.uid && !(u in S.names) && uids.indexOf(u) < 0) uids.push(u); });
      });
      return Promise.all(uids.slice(0, 12).map(function (u) {
        return S.db.doc('users/' + u).get().then(function (x) { S.names[u] = (x.exists && (x.data() || {}).name) || ''; }, function () { S.names[u] = ''; });
      }));
    }).then(function () { MS.redecorate(S.paperId); }, function (e) { S.lastBy = {}; warn('lastBy', e); });
    return S.lastByP;
  }
  MS.lastBy = function (paperId, blockId) {
    var E = MS.papers[paperId], S = E && E.S, r = S && S.lastBy && S.lastBy[blockId];
    if (!r || !r.by || !r.by.length) return null;
    var at = r.at && r.at.toDate ? r.at.toDate() : (r.at ? new Date(r.at) : null);
    return { names: r.by.map(function (u) { return u === S.user.uid ? 'You' : (S.names[u] || 'a co-author'); }), at: at };
  };

  /* ── beside a note: the window in two, the note live in the other half (Freewrite's arrangement, the lab's classes) ── */
  var BES = null;
  MS.beside = function (paperId, sectionId, o) {
    MS.unbeside(true);
    var side = tune('side', 'right') === 'left' ? 'left' : 'right';
    var box = h('div.ms-beside', { role: 'complementary', 'aria-label': 'Manuscript' });
    document.body.append(box); document.body.classList.add('ms-besides', 'ms-' + side);
    var hd = document.getElementById('hd'); box.style.top = Math.round(hd ? hd.getBoundingClientRect().bottom : 0) + 'px';
    BES = { paperId: paperId, sectionId: sectionId, box: box, p: page(box, paperId, sectionId, { beside: true, onSection: function (id) { BES && (BES.sectionId = id); } }) };
    if (o && o.back) { try { var last = (lab().lastDoc && lab().lastDoc()) || null; App.go(last ? '#/doc/' + last : '#/portfolio'); } catch (e) {} }
    requestAnimationFrame(function () { dispatchEvent(new Event('resize')); });
    return BES;
  };
  MS.unbeside = function (quiet) {
    if (!BES) return; var b = BES; BES = null;
    b.p.unmount(); b.box.remove(); document.body.classList.remove('ms-besides', 'ms-left', 'ms-right');
    if (!quiet) requestAnimationFrame(function () { dispatchEvent(new Event('resize')); });
  };
  MS.besideOpen = function () { return BES ? { paperId: BES.paperId, sectionId: BES.sectionId } : null; };

  /** The paper's sections now (it is opened, and closed a minute later unless something else holds it). */
  MS.sections = function (paperId) {
    var p = open(paperId); hold(paperId);
    return p.then(function (S) { return S.citesP.then(function () { return S; }, function () { return S; }); }).then(function (S) {
      var out = sectionsOf(S).map(function (s) { return { id: s.id, label: s.label, status: s.status, words: s.words, lead: firstLines(S, s.map, 240) }; });
      letGo(paperId);
      return { title: ytext(S.st.titleY) || S.meta.title || '', sections: out };
    });
  };
  /* ── V4.138: a section's paragraphs, for the manuscript card in a note (Pop out puts one on the note) ── */
  function summaryOf(S) {
    return { title: ytext(S.st.titleY) || S.meta.title || '',
      sections: sectionsOf(S).map(function (s) { return { id: s.id, label: s.label, status: s.status, words: s.words }; }) };
  }
  /* each paragraph with its place (as placeOf gives it), and the subheadings that divide the section */
  function parasOf(S, sectionId) {
    var sec = sectionsOf(S).filter(function (x) { return x.id === sectionId; })[0]; if (!sec) return null;
    var out = [], n = 0, kids = sec.map.get('children');
    (kids && kids.toArray ? kids.toArray() : []).forEach(function (b, i) {
      if (!b || !b.get) return;
      var k = b.get('kind'), src = ytext(b.get('body'));
      if (k === 'paragraph') { n++; out.push({ blockId: b.get('id'), kind: k, paragraph: n, index: i, sectionId: sec.id, sectionLabel: sec.label, src: src, plain: plainOf(S, src) }); }
      else if (k === 'subheading' && src.trim()) out.push({ blockId: b.get('id'), kind: k, text: src.trim(), index: i });   // V4.164: its place
    });
    return out;
  }
  /** The paper's title and sections, when it is open here already (nothing is read); else null. */
  MS.summaryNow = function (paperId) { var E = MS.papers[paperId]; return E && E.S ? summaryOf(E.S) : null; };
  /** A section's paragraphs, when the paper is open here already; else null. */
  MS.paragraphsNow = function (paperId, sectionId) {
    var E = MS.papers[paperId]; if (!E || !E.S) return null;
    var p = parasOf(E.S, sectionId); if (!p) return null;
    var o = summaryOf(E.S); o.paras = p; return o;
  };
  /** A section's paragraphs (the paper is opened, and closed a minute later unless something else holds it). */
  MS.paragraphs = function (paperId, sectionId) {
    var p = open(paperId); hold(paperId);
    return p.then(function (S) { return S.citesP.then(function () { return S; }, function () { return S; }); }).then(function (S) {
      letGo(paperId);
      var o = summaryOf(S); o.paras = parasOf(S, sectionId);
      if (!o.paras) throw new Error('That section is not in the manuscript any more.');
      return o;
    }, function (e) { letGo(paperId); throw e; });
  };

  /* ── V4.164: sockets — what the lab notebook sends to a manuscript (CodeLog/ClaudesPlan/V4.164_manuscript_sockets.md) ──
   * Gabe, 10 Dec 2026: image panels (as figures), equations, notes, tables and values connected to a section; each a
   * widget that drags between the manuscript's parts; "If you add something to the manuscript via the notebook, it
   * mirrors to the RM side." A figure, an equation or a table is placed as RM's own Add places one (a block in the
   * section) and stamped with where it comes from (attrs.sis_*); a note is a link at its section (the paper's meta map);
   * a value joins the value library. lab-mode.js §20 builds what is sent (the figure's picture, the table's cells) and
   * keeps the notebook's side; this writes it into the paper through the session's own writers.
   *   MS.sock.place(paperId, item, where)   → { rid, sectionId }   where = { sectionId, after (a block id) | idx }
   *   MS.sock.update(paperId, item, link)   → { ok } | { gone } | { busy }
   *   MS.sock.remove(paperId, link)         → true
   *   MS.sock.move(paperId, link, where)    → { sectionId }
   *   MS.sock.now(paperId)                  → the paper's notebook parts as they are now, when it is open here (else null)
   *   MS.sock.value(paperId, v) / valueUpdate(paperId, link, v) / valueRemove(paperId, link)
   * item = { kind: 'figure' | 'equation' | 'table' | 'note', src, docId, sig, … what the kind sends (lab-mode.js) } */
  var SOCK = MS.sock = {};
  function withPaper(paperId, fn) {
    var p = open(paperId); hold(paperId);
    var done = function () { letGo(paperId); };
    return p.then(function (S) {
      if (!S.st.editable) throw new Error(S.why || 'You can read this manuscript; its authors write it.');
      return Promise.resolve().then(function () { return fn(S); }).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
    }, function (e) { done(); throw e; });
  }
  function stamp(S, item) {
    return { sis_src: String(item.src || ''), sis_doc: String(item.docId || ''), sis_kind: item.kind, sis_by: S.user.uid,
      sis_by_name: S.profile.name || S.user.displayName || '', sis_sig: String(item.sig || ''), sis_at: Date.now() };
  }
  function secOf(S, sectionId) {
    var secs = sectionsOf(S), s = secs.filter(function (x) { return x.id === sectionId; })[0];
    if (!s) throw new Error('That section is not in the manuscript any more.');
    return s;
  }
  /* where a new block goes: after the block named (else at the section's end) */
  function idxIn(S, sectionId, where) {
    var kids = secOf(S, sectionId).map.get('children'), n = kids ? kids.length : 0;
    if (where && where.after) { var i = S.session._findBlockIdx(kids, where.after); if (i >= 0) return i + 1; }
    if (where && typeof where.idx === 'number') return Math.max(0, Math.min(n, where.idx));
    return n;
  }
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
  /* RM's Storage upload (rm/js/paper-figures.js) and the Storage SDK, loaded the first time a figure is sent */
  var storing = null;
  function storage() {
    if (window.PAPER_FIGURES && window.firebase && firebase.storage) return Promise.resolve(window.PAPER_FIGURES);
    if (storing) return storing;
    var add = function (src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src)); }; document.head.appendChild(s); }); };
    storing = Promise.resolve()
      .then(function () { return window.firebase && firebase.storage ? null : add('https://www.gstatic.com/firebasejs/10.14.0/firebase-storage-compat.js'); })
      .then(function () { return window.PAPER_FIGURES ? null : add('/rm/js/paper-figures.js'); })
      .then(function () { if (!window.PAPER_FIGURES) throw new Error('The figure upload did not load.'); return window.PAPER_FIGURES; });
    storing.catch(function () { storing = null; });
    return storing;
  }
  function upload(S, item) {
    if (!item.blob) return Promise.resolve(null);
    return storage().then(function (PF) { return PF.uploadImage(S.paperId, item.blob); });
  }
  /* a figure's panel letters as RM's subfigures (A, B, …), written whole */
  function setSubfigures(S, rid, letters) {
    var blk = S.session._findBlockMapById(rid), attrs = blk && blk.get('attrs'), Y = S.st.Y;
    if (!attrs) return;
    var cur = attrs.get('subfigures'), now = [];
    if (cur && cur.forEach) cur.forEach(function (m) { now.push(m && m.get ? m.get('label') : ''); });
    if (now.join('|') === (letters || []).join('|')) return;
    S.conn.yDoc.transact(function () {
      var arr = new Y.Array(); attrs.set('subfigures', arr);
      (letters || []).slice(0, (window.PaperSchemas && PaperSchemas.MAX_SUBFIGURES) || 12).forEach(function (L) {
        var m = new Y.Map(); arr.push([m]); m.set('id', PaperSchemas.shortId('sf-')); m.set('label', L);
      });
    }, 'fig-subfigures');
  }
  function figureAttrs(up, item) {
    var a = { alt: String(item.alt || '').slice(0, 500) };
    if (up) { a.storage_path = up.storage_path; a.download_url = up.download_url; a.hash = up.hash; a.mime = up.mime; }
    return a;
  }
  function eqLabel(S, name) {
    var base = 'eq:' + (slug(name) || 'equation'), label = base, n = 2;
    while (S.session.getNumberedEquationByLabel && S.session.getNumberedEquationByLabel(label)) label = base + '-' + n++;
    return label;
  }
  function terms(item) { return JSON.stringify((item.terms || []).slice(0, 40)); }

  SOCK.place = function (paperId, item, where) {
    return withPaper(paperId, function (S) {
      var sess = S.session, sid = where && where.sectionId;
      secOf(S, sid);
      if (item.kind === 'note') {
        var key = PaperSchemas.shortId('n-');
        sess.setNoteLink(key, { docId: item.docId, title: item.title, sectionId: sid, by: S.user.uid, byName: S.profile.name || S.user.displayName || '', at: Date.now() });
        return { rid: 'note:' + key, sectionId: sid };
      }
      var pre = item.kind === 'figure' ? upload(S, item) : Promise.resolve(null);
      return pre.then(function (up) {
        var idx = idxIn(S, sid, where), rid = null;
        if (item.kind === 'figure') {
          rid = sess.insertBlockAt(sid, idx, 'figure', { body: item.caption || '' });
          if (rid) { sess.setBlockAttrs(rid, Object.assign(figureAttrs(up, item), { sis_img: item.imgSig || '' }, stamp(S, item))); setSubfigures(S, rid, item.letters); }
        } else if (item.kind === 'equation') {
          rid = sess.insertBlockAt(sid, idx, 'equation', { body: item.tex || '', display: true, numbered: true, label: eqLabel(S, item.name) });
          if (rid) {
            var lib = sess.addEquationEntry({ name: item.name || '', latex: item.tex || '', type: 'main' });
            sess.setBlockAttrs(rid, Object.assign({ sis_eqlib: lib || '', terms_json: terms(item) }, stamp(S, item)));
          }
        } else if (item.kind === 'table') {
          rid = sess.insertBlockAt(sid, idx, 'table');
          if (rid) { sess.writeTableGrid(rid, item.grid || [['']], { header_row: !!item.header, caption: item.caption || '' }); sess.setBlockAttrs(rid, stamp(S, item)); }
        } else throw new Error('A ' + item.kind + ' cannot be connected to a section.');
        if (!rid) throw new Error('The ' + item.kind + ' could not be placed in the manuscript.');
        return { rid: rid, sectionId: sid };
      });
    });
  };

  SOCK.update = function (paperId, item, link) {
    return withPaper(paperId, function (S) {
      var sess = S.session;
      if (item.kind === 'note') {
        var key = String(link.r || '').replace(/^note:/, ''), cur = sess.getNoteLinks().filter(function (x) { return x.key === key; })[0];
        if (!cur) return { gone: true };
        sess.setNoteLink(key, Object.assign({}, cur, { title: item.title, docId: item.docId }));
        return { ok: true, sectionId: cur.sectionId };
      }
      var loc = sess.locateBlock(link.r);
      if (!loc) return { gone: true };
      var attrs = loc.blockMap.get('attrs'), was = attrs && attrs.get('sis_img') || '';
      var pre = item.kind === 'figure' && item.imgSig !== was ? upload(S, item) : Promise.resolve(null);
      return pre.then(function (up) {
        var st = stamp(S, item);
        if (item.kind === 'figure') {
          if (up) { sess.setBlockAttrs(link.r, Object.assign(figureAttrs(up, item), { sis_img: item.imgSig || '' })); }
          else sess.setBlockAttrs(link.r, { alt: figureAttrs(null, item).alt });
          sess.setBlockText(link.r, 'body', item.caption || '');
          setSubfigures(S, link.r, item.letters);
        } else if (item.kind === 'equation') {
          sess.setBlockText(link.r, 'body', item.tex || '');
          var lib = attrs && attrs.get('sis_eqlib');
          if (lib) sess.updateEquationEntry(lib, { name: item.name || '', latex: item.tex || '' });
          st.terms_json = terms(item);
        } else if (item.kind === 'table') {
          var w = sess.writeTableGrid(link.r, item.grid || [['']], { header_row: !!item.header, caption: item.caption || '' });
          if (w === 'busy') return { busy: true };
        }
        delete st.sis_by; delete st.sis_by_name;   // who connected it stays
        sess.setBlockAttrs(link.r, st);
        return { ok: true, sectionId: loc.sectionId };
      });
    });
  };

  SOCK.remove = function (paperId, link) {
    return withPaper(paperId, function (S) {
      var sess = S.session;
      if (link.k === 'note') { sess.deleteNoteLink(String(link.r || '').replace(/^note:/, '')); return true; }
      var loc = sess.locateBlock(link.r);
      if (!loc) return true;
      var lib = loc.blockMap.get('attrs') && loc.blockMap.get('attrs').get('sis_eqlib');
      sess.deleteBlock(loc.sectionId, link.r);
      if (sess.locateBlock(link.r)) throw new Error('Someone is writing in it: it can be taken out once they have finished.');
      if (lib) sess.deleteEquationEntry(lib);
      return true;
    });
  };

  SOCK.move = function (paperId, link, where) {
    return withPaper(paperId, function (S) {
      var sess = S.session, sid = where && where.sectionId;
      secOf(S, sid);
      if (link.k === 'note') {
        var key = String(link.r || '').replace(/^note:/, ''), cur = sess.getNoteLinks().filter(function (x) { return x.key === key; })[0];
        if (!cur) throw new Error('That note is not linked in the manuscript any more.');
        sess.setNoteLink(key, Object.assign({}, cur, { sectionId: sid }));
        return { sectionId: sid };
      }
      var loc = sess.locateBlock(link.r);
      if (!loc) throw new Error('That ' + (link.k || 'part') + ' is not in the manuscript any more.');
      if (where.after === link.r) return { sectionId: loc.sectionId };
      sess.moveBlockToPosition(loc.sectionId, link.r, sid, idxIn(S, sid, where));
      var now = sess.locateBlock(link.r);
      if (!now) throw new Error('The move did not take: try again.');
      return { sectionId: now.sectionId };
    });
  };

  /** The paper's notebook parts as they are now (nothing read): blocks stamped by a notebook, note links, values. */
  SOCK.now = function (paperId) {
    var E = MS.papers[paperId], S = E && E.S;
    if (!S) return null;
    var out = { blocks: [], notes: [], values: [], editable: !!S.st.editable, uid: S.user.uid };
    var num = { figure: {}, table: {}, equation: {} };
    try { (S.session.getNumberedFigures() || []).forEach(function (f) { num.figure[f.blockId || f.id] = f.num; }); } catch (e) {}
    try { (S.session.getNumberedTables() || []).forEach(function (f) { num.table[f.blockId || f.id] = f.num; }); } catch (e) {}
    try { (S.session.getNumberedEquations() || []).forEach(function (f) { num.equation[f.blockId || f.id] = f.num; }); } catch (e) {}
    var eqName = {}; try { (S.session.getInlineEquationLibrary() || []).forEach(function (e) { eqName[e.id] = e.name; }); } catch (e) {}
    sectionsOf(S).forEach(function (s) {
      var kids = s.map.get('children');
      (kids && kids.toArray ? kids.toArray() : []).forEach(function (b, i) {
        var a = b && b.get && b.get('attrs'), src = a && a.get ? a.get('sis_src') : '';
        if (!src) return;
        var k = b.get('kind');
        var label = k === 'equation' ? (eqName[a.get('sis_eqlib')] || 'Equation') : k === 'table' ? ytext(a.get('caption')) : ytext(b.get('body')).slice(0, 60);
        out.blocks.push({ rid: b.get('id'), kind: k, src: src, doc: a.get('sis_doc') || '', by: a.get('sis_by') || '', sig: a.get('sis_sig') || '', sectionId: s.id, index: i, num: (num[k] || {})[b.get('id')] || null, label: label || '' });
      });
    });
    out.notes = S.session.getNoteLinks().map(function (L) { return { rid: 'note:' + L.key, kind: 'note', src: L.docId, doc: L.docId, by: L.by, sectionId: L.sectionId, title: L.title }; });
    var lib = S.session._valueLibArr(), stamps = {};
    if (lib && lib.forEach) lib.forEach(function (m) { if (m && m.get) stamps[m.get('id')] = { src: m.get('sis_src') || '', doc: m.get('sis_doc') || '', by: m.get('sis_by') || '', cell: m.get('sis_cell') || '', sig: m.get('sis_sig') || '' }; });
    out.values = S.session.getValueEntries().map(function (v) { return Object.assign({ rid: v.id, key: v.key, num: v.num, value: v.value, unit: v.unit, kind: v.kind }, stamps[v.id] || {}); });
    return out;
  };

  /* ── values: a value of the notebook registered in the manuscript's value library (Gabe: "Attaching a value anywhere
   * in the notebook just adds it to the RM") ── */
  function valueFields(v) {
    var n = typeof v.num === 'number' && isFinite(v.num);
    return { kind: n ? 'number' : 'text', num: n ? v.num : null, value: n ? '' : String(v.value || ''), unit: String(v.unit || ''), note: String(v.note || '') };
  }
  SOCK.keyFree = function (paperId, key) {
    var E = MS.papers[paperId], S = E && E.S;
    return S ? !S.session.getValueByKey(key) : null;
  };
  SOCK.value = function (paperId, v) {
    return withPaper(paperId, function (S) {
      var key = String(v.key || '');
      if (!PaperSchemas.isValidValueKey(key)) throw new Error('A value’s name is letters, digits, - and _ (it starts with a letter or digit).');
      if (S.session.getValueByKey(key)) throw new Error('The manuscript has a value named ' + key + ' already: give this one another name.');
      var e = S.session.addValueEntry(Object.assign({ key: key }, valueFields(v)));
      if (!e) throw new Error('The value could not be added.');
      S.session.updateValueEntry(e.id, { sis_src: String(v.src || ''), sis_doc: String(v.docId || ''), sis_by: S.user.uid, sis_cell: String(v.cell || ''), sis_sig: String(v.sig || '') });
      return { rid: e.id, key: key };
    });
  };
  SOCK.valueUpdate = function (paperId, link, v) {
    return withPaper(paperId, function (S) {
      var ok = S.session.updateValueEntry(link.r, Object.assign(valueFields(v), { sis_sig: String(v.sig || '') }));
      return ok ? { ok: true } : { gone: true };
    });
  };
  SOCK.valueRemove = function (paperId, link) {
    return withPaper(paperId, function (S) { S.session.deleteValueEntry(link.r); return true; });
  };

  MS.page = page; MS.open = open; MS.load = load; MS.cite = cite;
  MS.sessions = function () { return Object.keys(MS.papers).map(function (k) { var E = MS.papers[k]; return { paperId: k, users: E.users, open: !!E.S, closing: !!E.closeT }; }); };
})();
