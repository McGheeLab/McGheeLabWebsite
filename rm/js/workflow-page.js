/* workflow-page.js — V4.151: a workflow is a page with tabs.
 * ============================================================================
 * rm/pages/workflow.html?wf=<id>[&kind=custom][&tab=<key>[&sub=<key>]][&who=<uid>][&page=<pageId>]
 *
 * Alex, 2026-12-05: "What i am describing is already our workflow concept,
 * but baked into a page with tabs instead of replacing the quicklinks on the
 * top … keep pages independent as well for flexibility."
 * Plan: CodeLog/ClaudesPlan/V4.151_workflow_pages.md.
 *
 * TABS. The workflow's pages, laid out by NAV_WF.layout (nav.js): a page is
 * a tab; rows that share a `group` are one tab with sub-tabs (Student
 * research: Week › My Week · Weekly focus · Tasks). A row may carry a
 * label and params (Lab vision = Lab Management with ?part=vision).
 * Your own changes are the same as before V4.151 (the V3.812 overlay,
 * userData/{uid}/workflowPrefs/{id}): × on a tab removes its page, + adds
 * one; Workflows ▾ has Reset and Save as. nav.js keeps that state in
 * sessionStorage on this page and fires rm:wf:state-change when it moves.
 *
 * A TAB shows its page in a frame, in embed mode, under frame-host.js's
 * rules (Lab Management's): created on first show, dropped 60 s after it is
 * hidden, "Open it on its own" after 15 s. Frames are named
 * 'rm-embed-wf-<key>': nav.js hides their bar, lm-routes.js their title.
 * A link inside a tab to another tab of this workflow switches in place; a
 * link anywhere else opens in the window — the pages stay pages.
 *
 * THE PERSON PICKER (admin: every lab member; a mentor: their mentees).
 * A tab that can show another person shows them: Team Focus (?uid), PMR
 * (?uid), Outcomes (?who); My Week becomes their week, read-only, through
 * Outcomes (?view=week). A tab that shows only your own says so. Reads are
 * the existing rules (owner, mentor, admin).
 *
 * Globals: window.WORKFLOW_PAGE
 * ============================================================================ */
(function () {
  'use strict';

  var FH = window.FRAME_HOST;
  var R = window.LM_ROUTES || null;
  if (!FH) { console.warn('[workflow-page] frame-host.js not loaded'); return; }
  if (typeof NAV_WF === 'undefined') { console.warn('[workflow-page] nav.js not loaded'); return; }

  var ROSTER_KEY = 'rm.wf.roster.v1';
  var ROSTER_TTL_MS = 10 * 60 * 1000;

  /* Pages that can show another person, and how. */
  var PERSON = {
    'team-focus': { param: 'uid' },
    'pmr':        { param: 'uid' },
    'outcomes':   { param: 'who' },
    // My Week is a planner for yourself; another person's week is shown
    // read-only by the Outcomes page's week view.
    'my-week':    { param: 'who', src: '/rm/pages/outcomes.html?view=week', note: 'their week, read-only' },
  };
  /* Pages that show only your own work, whoever is picked. */
  var OWN_ONLY = ['tasks', 'tasks__tab__market', 'actions', 'activity-overview', 'activity-overview__tab__tracker',
                  'activity-overview__tab__email', 'activity-overview__tab__timeline', 'notebook', 'paper-builder',
                  'cv-editor', 'profile', 'settings', 'chat'];

  var state = {
    wfId: '',
    kind: 'default',
    wf: null,             // the workflow record
    layout: [],           // NAV_WF.layout
    ids: [],              // the page ids shown, in order
    tab: null,            // top-level tab key
    sub: {},              // group key → sub-tab key
    who: '',              // '' = me
    me: '',
    people: [],           // [{uid, name}] for the picker
    ready: false,
    override: {},         // slot key → a URL a link asked that tab to show
  };
  var els = {};
  var hosts = {};         // slot key → { wrap, host, note }
  var pageMap = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name) { return (window.ICON && ICON.render) ? ICON.render(name || 'document-text') : ''; }
  function fb() { return (typeof firebridge !== 'undefined') ? firebridge : null; }
  function isAdmin() { var f = fb(); return !!(f && f.isAdmin && f.isAdmin()); }

  /* ── the tabs ────────────────────────────────────────────────── */

  function pageOf(t) { return pageMap.get(t.id) || { id: t.id, label: t.id, href: '/rm/pages/' + t.id + '.html' }; }
  function labelOf(t) { return t.label || (t.kind === 'group' ? t.label : pageOf(t).label); }
  function iconOf(t) {
    if (t.icon) return t.icon;
    if (t.kind === 'group') return (t.subs[0] && iconOf(t.subs[0])) || 'rectangle-stack';
    return pageOf(t).icon || 'document-text';
  }
  function topOf(key) {
    for (var i = 0; i < state.layout.length; i++) {
      var t = state.layout[i];
      if (t.key === key) return t;
      if (t.kind === 'group' && t.subs.some(function (s) { return s.key === key; })) return t;
    }
    return null;
  }
  /* The page tab (a slot) a top tab shows now. */
  function slotOf(top) {
    if (!top) return null;
    if (top.kind !== 'group') return top;
    var want = state.sub[top.key];
    return top.subs.find(function (s) { return s.key === want; }) || top.subs[0] || null;
  }
  function allSlots() {
    var out = [];
    state.layout.forEach(function (t) { if (t.kind === 'group') out = out.concat(t.subs); else out.push(t); });
    return out;
  }
  function slotForPage(pageId) {
    pageId = _navCanonId(pageId);
    return allSlots().find(function (s) { return s.id === pageId; }) || null;
  }

  /* ── URLs ────────────────────────────────────────────────────── */

  function pageUrl(params) {
    var q = new URLSearchParams();
    q.set('wf', state.wfId);
    if (state.kind === 'custom') q.set('kind', 'custom');
    if (params.tab) q.set('tab', params.tab);
    if (params.sub) q.set('sub', params.sub);
    if (state.who) q.set('who', state.who);
    return NAV_WF.PAGE + '?' + q.toString();
  }
  function writeUrl(how) {
    var top = topOf(state.tab);
    var href = pageUrl({ tab: top && top.key, sub: top && top.kind === 'group' ? (slotOf(top) || {}).key : null });
    if (href === location.pathname + location.search) return;
    try { history[how === 'push' ? 'pushState' : 'replaceState']({ wf: 1 }, '', href); } catch (e) { /* sandbox */ }
  }

  /* What a slot's frame shows: its page, with the row's params, the person
   * (when the page can show one) and embed=1. */
  function personFor(slot) {
    return (state.who && state.who !== state.me) ? PERSON[slot.id] || null : null;
  }
  function slotHref(slot) {
    if (state.override[slot.key]) return state.override[slot.key];
    var p = pageOf(slot);
    var pr = personFor(slot);
    var u = new URL((pr && pr.src) || p.href, location.origin);
    Object.keys(slot.params || {}).forEach(function (k) { u.searchParams.set(k, slot.params[k]); });
    if (pr) u.searchParams.set(pr.param, state.who);
    return u.pathname + u.search;
  }
  function frameSrc(slot) {
    var u = new URL(slotHref(slot), location.origin);
    u.searchParams.set('embed', '1');
    return u.pathname + u.search;
  }

  /* Is `href` still the page this slot shows? The same path, and for
   * Lab Management the same tab of it, for anything else the same ?tab. */
  function belongsTo(slot, href) {
    var a, b;
    try { a = new URL(slotHref(slot), location.origin); b = new URL(href, location.origin); } catch (e) { return false; }
    if (b.origin !== location.origin || a.pathname !== b.pathname) return false;
    if (R && a.pathname === R.PAGE) {
      var ta = R.tabFor(a.href), tb = R.tabFor(b.href);
      return !!(ta && tb && ta.tab === tb.tab);
    }
    return (a.searchParams.get('tab') || '') === (b.searchParams.get('tab') || '');
  }

  /* The page id a URL names (path + ?tab), as the page map keys it. */
  function pageIdOf(href) {
    var u;
    try { u = new URL(href, location.origin); } catch (e) { return null; }
    if (u.origin !== location.origin) return null;
    if (R && u.pathname === R.PAGE) {
      // Lab Management: its first tab is the page id 'research'; the map (a
      // card) has no page id of its own, so it never matches a tab here.
      var t = R.tabFor(u.href);
      if (!t || t.tab === R.DEFAULT_TAB) return 'research';
      return 'research__tab__' + t.tab;
    }
    var m = u.pathname.match(/^\/rm\/pages\/([a-z0-9-]+)\.html$/);
    if (!m) return null;
    var tab = u.searchParams.get('tab');
    return tab ? m[1] + '__tab__' + tab : m[1];
  }

  /* A link left a tab: another tab of this workflow shows it in place;
   * anything else opens in the window. */
  function leave(fromSlot, href) {
    var id = pageIdOf(href);
    var target = id ? (allSlots().find(function (s) { return s.id === id && s !== fromSlot; }) || slotForPage(id)) : null;
    if (target && target !== fromSlot) {
      // The tab opens on what the link named (another paper, another week),
      // until its tab button is clicked again.
      state.override[target.key] = null;
      var clean = FH.stripEmbed(href);
      if (clean !== slotHref(target)) state.override[target.key] = clean;
      select(target.key, { history: 'push' });
      return;
    }
    location.assign((R && R.map(href)) || href);
  }

  /* ── drawing ─────────────────────────────────────────────────── */

  function removable() { return state.ready && !!(fb() && fb().getUser && fb().getUser()); }

  function tabHtml(t, cls, dataAttr, active) {
    var x = (t.kind === 'page' && removable())
      ? '<button type="button" class="wfp-x" data-wfp-remove="' + esc(t.id) + '" title="Remove ' + esc(pageOf(t).label) +
        ' from this workflow" aria-label="Remove ' + esc(pageOf(t).label) + '">' + icon('x-mark') + '</button>'
      : '';
    var href = t.kind === 'group' ? pageUrl({ tab: t.key }) : pageUrl({ tab: (topOf(t.key) || t).key, sub: topOf(t.key) && topOf(t.key).kind === 'group' ? t.key : null });
    var count = t.kind === 'group' ? '<span class="wfp-count">' + t.subs.length + '</span>' : '';
    return '<a class="' + cls + (active ? ' active' : '') + '"' + (active ? ' aria-current="page"' : '') +
      ' ' + dataAttr + '="' + esc(t.key) + '" href="' + esc(href) + '">' +
      icon(iconOf(t)) + '<span>' + esc(labelOf(t)) + '</span>' + count + x + '</a>';
  }

  function renderTabs() {
    var adder = removable()
      ? '<button type="button" class="wfp-add" id="wfp-add" title="Add a page to this workflow as a tab" aria-label="Add a page">' + icon('plus') + '</button>'
      : '';
    els.tabs.innerHTML = state.layout.map(function (t) {
      return tabHtml(t, 'tab-btn lm-tab wfp-tab' + (t.kind === 'group' ? ' wfp-tab--group' : ''), 'data-wfp-tab', t.key === state.tab);
    }).join('') + adder;
  }

  function renderSubs(top) {
    if (!top || top.kind !== 'group') { els.subs.hidden = true; els.subs.innerHTML = ''; return; }
    var cur = slotOf(top);
    els.subs.hidden = false;
    els.subs.innerHTML = top.subs.map(function (s) {
      return tabHtml(s, 'lm-subtab wfp-subtab', 'data-wfp-sub', cur && s.key === cur.key);
    }).join('');
  }

  function ensurePanels() {
    var keep = {};
    allSlots().forEach(function (s) {
      keep[s.key] = true;
      if (hosts[s.key]) return;
      var wrap = document.createElement('section');
      wrap.className = 'wfp-slot';
      wrap.setAttribute('data-wfp-slot', s.key);
      wrap.hidden = true;
      var note = document.createElement('div');
      note.className = 'wfp-note';
      note.hidden = true;
      var host = document.createElement('div');
      host.className = 'lm-frame-host wfp-frame-host';
      wrap.appendChild(note);
      wrap.appendChild(host);
      els.panels.appendChild(wrap);
      hosts[s.key] = { wrap: wrap, host: host, note: note };
    });
    // A tab that left the workflow (removed) loses its panel and frame.
    Object.keys(hosts).forEach(function (k) {
      if (keep[k]) return;
      FH.drop(hosts[k].host);
      hosts[k].wrap.remove();
      delete hosts[k];
    });
  }

  function personName(uid) {
    var p = state.people.find(function (x) { return x.uid === uid; });
    return p ? p.name : 'this person';
  }

  function paintNote(slot, h) {
    var other = state.who && state.who !== state.me;
    var pr = personFor(slot);
    var text = '';
    if (other && pr && pr.note) text = 'Showing ' + esc(personName(state.who)) + '’s week, read-only. <a href="' +
      esc(pageOf(slot).href) + '">Open your own My Week</a>';
    else if (other && !pr && OWN_ONLY.indexOf(slot.id) >= 0) text = esc(labelOf(slot)) + ' shows your own, not ' + esc(personName(state.who)) + '’s.';
    h.note.hidden = !text;
    h.note.innerHTML = text ? icon('information-circle') + '<span>' + text + '</span>' : '';
  }

  function paint() {
    var top = topOf(state.tab) || state.layout[0] || null;
    if (top) state.tab = top.key;
    renderTabs();
    renderSubs(top);
    var slot = slotOf(top);
    if (top && top.kind === 'group' && slot) state.sub[top.key] = slot.key;

    Object.keys(hosts).forEach(function (k) {
      var h = hosts[k];
      var on = !!slot && k === slot.key;
      h.wrap.hidden = !on;
      if (!on) { FH.scheduleDrop(h.host); return; }
      paintNote(slot, h);
      if (!state.ready) return;
      FH.ensure(h.host, {
        src: frameSrc(slot),
        name: 'rm-embed-wf-' + slot.key.replace(/[^a-zA-Z0-9_-]/g, '-'),
        title: labelOf(slot),
        className: 'lm-frame',
        failClass: 'lm-frame-fail',
        belongs: function (href) { return belongsTo(slot, href); },
        leave: function (href) { leave(slot, href); },
      });
      FH.size(h.host);
    });

    revealActive(els.tabs);
    revealActive(els.subs);
    var wfLabel = state.wf ? (state.wf.label || state.wf.id) : 'Workflow';
    document.title = (slot ? labelOf(slot) + ' · ' : '') + wfLabel + ' — McGhee Lab';
  }

  function revealActive(bar) {
    if (!bar || bar.hidden || bar.scrollWidth <= bar.clientWidth) return;
    var a = bar.querySelector('.active');
    if (!a) return;
    var r = a.getBoundingClientRect(), b = bar.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right) bar.scrollLeft += (r.left - b.left) - (b.width - r.width) / 2;
  }

  /* Show a tab (a top tab, a group, or a sub-tab, by key). */
  function select(key, opts) {
    opts = opts || {};
    var top = topOf(key);
    if (!top) return;
    state.tab = top.key;
    if (top.kind === 'group' && key !== top.key) state.sub[top.key] = key;
    paint();
    if (opts.history === 'push' || opts.history === 'replace') writeUrl(opts.history);
    var slot = slotOf(top);
    if (opts.history === 'push' && slot && typeof NavRecents !== 'undefined') {
      try { NavRecents.record(slot.id); } catch (e) { /* garnish */ }
    }
    if (opts.history === 'push') window.scrollTo(0, 0);
  }

  /* ── the workflow ────────────────────────────────────────────── */

  async function loadWorkflow() {
    if (state.kind === 'custom') return _wfFetchWorkflow({ id: state.wfId, kind: 'custom' });
    var all = await _navLoadDefaultWorkflows();
    return all.find(function (w) { return w.id === state.wfId; }) || null;
  }

  /* The page ids shown: the workflow's, with your additions and removals
   * (nav.js's session state), that you may open. */
  function computeIds() {
    var s = _wfReadState() || { addedPageIds: [], removedPageIds: [], orderOverride: null };
    var ids = _wfEffectivePageIds(NAV_WF.flatIds(state.wf), s);
    var canAccess = _navCanAccessFn();
    var f = fb();
    var admin = isAdmin();
    var member = !!(f && f.isLabMember && f.isLabMember());
    return ids.filter(function (id) {
      var p = pageMap.get(id);
      return p && canAccess(id) && _splitPageAllowed(p, admin, member);
    });
  }

  function relayout() {
    state.ids = computeIds();
    state.layout = NAV_WF.layout(state.wf, state.ids);
    ensurePanels();
    if (!state.layout.length) {
      els.tabs.innerHTML = removable() ? '<button type="button" class="wfp-add" id="wfp-add" title="Add a page">' + icon('plus') + '</button>' : '';
      els.subs.hidden = true;
      showMessage('No pages of this workflow are open to you.' + (removable() ? ' Add one with +.' : ''));
      return false;
    }
    var msg = els.panels.querySelector('.wfp-message');
    if (msg) msg.remove();
    return true;
  }

  function showMessage(html) {
    var m = els.panels.querySelector('.wfp-message');
    if (!m) { m = document.createElement('div'); m.className = 'wfp-message'; els.panels.insertBefore(m, els.panels.firstChild); }
    m.innerHTML = html;
    var l = els.panels.querySelector('.wfp-loading');
    if (l) l.remove();
  }

  function paintHeader() {
    var w = state.wf;
    els.title.textContent = w ? (w.label || w.id) : 'Workflow';
    els.icon.innerHTML = w ? icon(w.icon || (state.kind === 'custom' ? 'star' : 'rectangle-stack')) : '';
    els.desc.textContent = (w && w.description) || '';
    els.desc.hidden = !(w && w.description);
  }

  /* ── the person picker ───────────────────────────────────────── */

  async function loadPeople() {
    var f = fb();
    var u = f && f.getUser && f.getUser();
    if (!u || !f.db) return [];
    try {
      var cached = JSON.parse(sessionStorage.getItem(ROSTER_KEY) || 'null');
      if (cached && cached.uid === u.uid && Date.now() - cached.t < ROSTER_TTL_MS && Array.isArray(cached.people)) return cached.people;
    } catch (e) { /* none */ }
    var rows = [];
    try {
      if (isAdmin()) {
        var all = await f.db().collection('users').get();
        rows = all.docs.map(function (d) { return Object.assign({ uid: d.id }, d.data()); })
          .filter(function (x) { return x.role && x.role !== 'guest'; });
      } else {
        var snap = await f.db().collection('users').where('mentor_uids', 'array-contains', u.uid).get();
        rows = snap.docs.map(function (d) { return Object.assign({ uid: d.id }, d.data()); });
      }
    } catch (err) {
      console.warn('[workflow-page] roster read failed:', err && err.message);
      return [];
    }
    var people = rows
      .filter(function (x) { return x.uid !== u.uid && x.category !== 'alumni' && x.category !== 'guest'; })
      .map(function (x) { return { uid: x.uid, name: x.name || x.email || x.uid }; })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
    try { sessionStorage.setItem(ROSTER_KEY, JSON.stringify({ uid: u.uid, t: Date.now(), people: people })); } catch (e) { /* private mode */ }
    return people;
  }

  /* The picker shows only when this workflow has a tab that can show
   * another person. */
  async function setupPicker() {
    var personal = allSlots().some(function (s) { return !!PERSON[s.id]; });
    if (!personal) { els.person.hidden = true; return; }
    state.people = await loadPeople();
    if (!state.people.length) { els.person.hidden = true; if (state.who) { state.who = ''; paint(); writeUrl('replace'); } return; }
    if (state.who && !state.people.some(function (p) { return p.uid === state.who; })) state.who = '';
    els.who.innerHTML = '<option value="">Me</option>' + state.people.map(function (p) {
      return '<option value="' + esc(p.uid) + '"' + (p.uid === state.who ? ' selected' : '') + '>' + esc(p.name) + '</option>';
    }).join('');
    els.person.hidden = false;
    if (state.who) paint();        // the notes name the person now
  }

  function onWho() {
    state.who = els.who.value || '';
    state.override = {};
    paint();
    writeUrl('replace');
  }

  /* ── events ──────────────────────────────────────────────────── */

  function plainClick(ev) {
    return !(ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey);
  }

  function onTabsClick(ev) {
    var rm = ev.target.closest('[data-wfp-remove]');
    if (rm) { ev.preventDefault(); ev.stopPropagation(); removePage(rm.getAttribute('data-wfp-remove')); return; }
    if (ev.target.closest('#wfp-add')) { ev.preventDefault(); addPage(); return; }
    if (!plainClick(ev)) return;
    var a = ev.target.closest('[data-wfp-tab], [data-wfp-sub]');
    if (!a) return;
    ev.preventDefault();
    var key = a.getAttribute('data-wfp-tab') || a.getAttribute('data-wfp-sub');
    var top = topOf(key);
    if (!top) return;
    var slot = top.kind !== 'group' ? top
      : (key === top.key ? slotOf(top) : top.subs.find(function (x) { return x.key === key; }));
    // A tab's button brings it back to its own page (not where a link took it).
    var moved = !!(slot && state.override[slot.key]);
    if (slot) state.override[slot.key] = null;
    var current = slotOf(topOf(state.tab));
    if (slot && current && slot.key === current.key) { if (moved) paint(); return; }
    select(key, { history: 'push' });
  }

  function removePage(pageId) {
    if (typeof _wfRemovePage !== 'function') return;
    _wfRemovePage(pageId);          // nav.js: the session state + your saved overlay (400 ms)
    if (window.toast && toast.info) {
      var p = pageMap.get(pageId);
      toast.info('Removed ' + (p ? p.label : pageId) + ' from this workflow — Workflows ▾ › Reset brings it back.');
    }
  }
  function addPage() {
    if (typeof _navAddPageToWorkflow !== 'function') return;
    _navAddPageToWorkflow(_wfReadState(), state.wf);
  }

  var _relayoutQueued = false;
  function onStateChange() {
    if (!state.wf || _relayoutQueued) return;
    _relayoutQueued = true;
    Promise.resolve().then(function () {
      _relayoutQueued = false;
      if (!relayout()) return;
      if (!topOf(state.tab)) state.tab = state.layout[0].key;
      paint();
      writeUrl('replace');
    });
  }
  function onSelectPage(ev) {
    var id = ev && ev.detail && ev.detail.pageId;
    if (!id || !state.wf) return;
    // A page just added arrives through rm:wf:state-change first.
    setTimeout(function () {
      var s = slotForPage(id);
      if (s) select(s.key, { history: 'push' });
    }, 0);
  }

  function readUrl() {
    var q = new URLSearchParams(location.search);
    return { tab: q.get('tab') || '', sub: q.get('sub') || '', who: q.get('who') || '', page: q.get('page') || '' };
  }
  function onPopState() {
    var u = readUrl();
    state.override = {};
    if (u.who !== state.who) { state.who = u.who; if (els.who) els.who.value = u.who; }
    var top = topOf(u.tab);
    if (top && top.kind === 'group' && u.sub) state.sub[top.key] = u.sub;
    select(top ? (u.sub && top.kind === 'group' ? u.sub : top.key) : (state.layout[0] && state.layout[0].key), { history: 'none' });
  }

  /* ── boot ────────────────────────────────────────────────────── */

  function initialKey(u) {
    var top = topOf(u.tab);
    if (top) {
      if (top.kind === 'group' && u.sub && top.subs.some(function (s) { return s.key === u.sub; })) return u.sub;
      return top.key;
    }
    if (u.page) { var s = slotForPage(u.page); if (s) return s.key; }
    var landing = state.wf && state.wf.landingPageId ? slotForPage(state.wf.landingPageId) : null;
    if (landing) return landing.key;
    return state.layout[0] ? state.layout[0].key : null;
  }

  async function init() {
    els.tabs = document.getElementById('wfp-tabs');
    els.subs = document.getElementById('wfp-subtabs');
    els.panels = document.getElementById('wfp-panels');
    els.title = document.getElementById('wfp-title');
    els.icon = document.getElementById('wfp-icon');
    els.desc = document.getElementById('wfp-desc');
    els.person = document.getElementById('wfp-person');
    els.who = document.getElementById('wfp-who');
    if (!els.tabs || !els.panels) return;

    var q = new URLSearchParams(location.search);
    state.wfId = q.get('wf') || '';
    state.kind = q.get('kind') === 'custom' ? 'custom' : 'default';
    var u0 = readUrl();
    state.who = u0.who;
    pageMap = _wfBuildPageMap();

    if (!state.wfId) {
      showMessage('Pick a workflow from <strong>Workflows ▾</strong> in the bar, or from <a href="/rm/index.html#workflows">Home</a>.');
      return;
    }

    var f = fb();
    if (f) {
      try { if (f.requireSignIn) await f.requireSignIn('Workflows are for lab members.'); } catch (e) { /* the overlay covers it */ }
      try { if (f.whenAuthResolved) await f.whenAuthResolved(); } catch (e) { /* ignore */ }
      if (f.loadAccessGrant) { try { await f.loadAccessGrant(); } catch (e) { /* ignore */ } }
      var user = f.getUser && f.getUser();
      state.me = user ? user.uid : '';
    }
    if (state.who === state.me) state.who = '';

    state.wf = await loadWorkflow();
    if (!state.wf) {
      showMessage('This workflow was not found. It may have been deleted or renamed — see <a href="/rm/index.html#workflows">all workflows</a>.');
      return;
    }
    if (state.wf.home) { location.replace(state.wf.home); return; }
    if (NAV_WF.isRetired(state.wf)) {
      showMessage('<strong>' + esc(state.wf.label || state.wf.id) + '</strong> was retired: its pages are in ' +
        '<a href="' + esc(NAV_WF.PAGE) + '?wf=student-research">Student research</a> and, for the admin, ' +
        '<a href="' + esc(NAV_WF.PAGE) + '?wf=inbox-archive">Inbox &amp; archive</a>.');
      return;
    }
    if (state.wf.gate === 'admin' && !isAdmin()) {
      showMessage('This workflow is for the lab admin.');
      return;
    }
    paintHeader();

    // Your saved version of a lab workflow (V3.812), before the first draw.
    var s = _wfReadState();
    if (s && s.kind === 'default' && typeof _navHydrateWorkflowPrefs === 'function') {
      try { await _navHydrateWorkflowPrefs(s); } catch (e) { /* the lab default */ }
    }

    state.ready = true;
    var l = els.panels.querySelector('.wfp-loading');
    if (l) l.remove();
    if (!relayout()) return;
    var key = initialKey(u0);
    var top = topOf(key);
    if (top && top.kind === 'group' && key !== top.key) state.sub[top.key] = key;
    state.tab = top ? top.key : null;
    paint();
    writeUrl('replace');
    var first = slotOf(topOf(state.tab));
    if (first && typeof NavRecents !== 'undefined') { try { NavRecents.record(first.id); } catch (e) { /* garnish */ } }

    els.tabs.addEventListener('click', onTabsClick);
    els.subs.addEventListener('click', onTabsClick);
    els.who.addEventListener('change', onWho);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('rm:wf:state-change', onStateChange);
    window.addEventListener('rm:wf:select', onSelectPage);
    window.addEventListener('resize', function () {
      Object.keys(hosts).forEach(function (k) { FH.size(hosts[k].host); });
    });

    setupPicker();
  }

  window.WORKFLOW_PAGE = {
    state: state,
    _hosts: hosts,
    select: function (key) { select(key, { history: 'push' }); },
    pageIds: function () { return state.ids.slice(); },
    hasPage: function (id) { return !!slotForPage(id); },
    // The tab you are on, as a page of its own (Workflows ▾ › Leave).
    currentHref: function () { var s = slotOf(topOf(state.tab)); return s ? slotHref(s) : null; },
    _setTimings: function (drop, fail) { FH.setTimings(drop, fail); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
