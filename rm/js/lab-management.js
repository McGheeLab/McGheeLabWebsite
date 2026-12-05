/* lab-management.js — V4.145: the Lab Management page's tabs.
 *
 * rm/pages/research.html is Lab Management: Vision & semester (V4.146, the
 * default tab), the research map (research.js), and the tabs that replaced
 * eleven pages — Grant writing, Topics, Tools, Finances (the tab table is
 * LM_ROUTES.TABS, lm-routes.js).
 * Plans: CodeLog/ClaudesPlan/V4.145_lab_management.md, V4.146_lab_vision_semester.md.
 *
 * Two kinds of tab content:
 *   - native: Vision & semester (#lm-vision-root, lab-vision.js), the
 *     research map (#research-root, research.js), and Grant writing ›
 *     Grants (#lm-grants-root) and › Current & pending
 *     (#lm-grants-support-root), lab-grants.js (V4.147), and › Funding
 *     (#lm-grants-funding-root), lab-funding.js (V4.149). Each paint
 *     dispatches `lm:show` { tab, sub, params } on document, so a native
 *     tab loads when it is first shown, not when the page opens.
 *   - framed: an old page in a same-origin frame in embed mode. Tools and
 *     the four finance pages are global-scope scripts that each own
 *     #content, so they cannot share this document; Topics, Biosketches
 *     and Facilities are framed too until each is ported. A frame's
 *     window.name starts 'rm-embed-lm-', which tells nav.js to hide the bar
 *     and lm-routes.js not to redirect and to hide the page's own title.
 *
 * Frame rules:
 *   - created the first time its tab is opened;
 *   - sized to the window below the tab bar; it scrolls inside;
 *   - DROPPED 60 s after its tab is hidden. The old pages keep live Firestore
 *     listeners (live-sync-helper.js) that do not stop when hidden; a quick
 *     flip back costs nothing, a long-hidden tab costs nothing;
 *   - a link clicked inside it that belongs to another tab, or to another
 *     page, opens there — never a page inside the frame. A framed page that
 *     navigates itself away (location = …) is followed the same way;
 *   - still loading after 15 s → a link to open the page on its own.
 *
 * Tabs switch in place (history.pushState), so the map's state survives a
 * look at Tools. A tab link anywhere on the page (the map's topic link, an
 * old URL) switches in place too. Globals: window.LAB_MANAGEMENT.
 */
(function () {
  'use strict';

  var R = window.LM_ROUTES;
  if (!R) { console.warn('[lab-management] lm-routes.js not loaded'); return; }

  var DROP_AFTER_MS = 60000;
  var FAIL_AFTER_MS = 15000;
  var BASE_TITLE = 'Lab Management — McGhee Lab';

  var state = {
    tab: R.DEFAULT_TAB,
    sub: {},          // tab key → chosen sub key
    params: {},       // id, outputs, item, theme, sem, concept
    last: {},         // tab key → the params it last showed (the tab bar returns to them)
    mapId: '',        // the card research.js drew (?id at load; it reads it once)
    ready: false,     // auth resolved: admin known, frames may load
    isAdmin: false,
  };
  var els = {};
  var hosts = {};     // slot key ('topics', 'grants/biosketches') → frame host element

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name) { return (window.ICON && ICON.svg) ? ICON.svg(name) : ''; }
  function slotKey(tab, sub) { return sub ? tab + '/' + sub : tab; }

  /* The params a tab's URL carries (its `pass` list): a card id only on the
   * map, a topic only on Topics, an item only on Tools, a semester only on
   * Vision. */
  function paramsFor(tab, params) {
    var keep = (R.tab(tab) && R.tab(tab).pass) || [];
    var out = {};
    keep.forEach(function (k) { if (params && params[k]) out[k] = params[k]; });
    return out;
  }

  function visibleSubs(t) {
    return (t.subs || []).filter(function (s) { return !s.admin || state.isAdmin; });
  }
  /* The sub-tab to show: the one asked for if this person may see it, else
   * the first they may (Finances: Grant accounts for an admin, Receipts for
   * everyone else). */
  function currentSub(t) {
    var vis = visibleSubs(t);
    var want = state.sub[t.key];
    if (want && vis.some(function (s) { return s.key === want; })) return want;
    return vis.length ? vis[0].key : null;
  }

  /* ── building the page ───────────────────────────────────────── */

  function build() {
    els.tabs = document.getElementById('lm-tabs');
    els.subs = document.getElementById('lm-subtabs');
    els.panels = document.getElementById('lm-panels');
    els.outputs = document.getElementById('lm-outputs');
    if (!els.tabs || !els.panels) return false;

    els.tabs.innerHTML = R.TABS.map(function (t) {
      return '<a class="tab-btn lm-tab" data-lm-tab="' + esc(t.key) + '" href="' + esc(R.build(t.key)) + '">' +
               icon(t.icon) + '<span>' + esc(t.label) + '</span></a>';
    }).join('');

    R.TABS.forEach(function (t) {
      if (t.key === 'map') return;   // static in research.html: research.js mounts at DOMContentLoaded
      var panel = document.createElement('section');
      panel.className = 'lm-panel';
      panel.setAttribute('data-lm-panel', t.key);
      panel.hidden = true;
      if (t.native && !t.subs) {
        // A native tab's own script fills #lm-<key>-root (Vision: lab-vision.js).
        panel.innerHTML = '<div id="lm-' + t.key + '-root" class="lm-native-root"></div>';
      } else if (t.subs) {
        t.subs.forEach(function (s) {
          var div = document.createElement('div');
          div.className = 'lm-sub' + (s.src ? ' lm-frame-host' : '');
          div.setAttribute('data-lm-sub', s.key);
          div.hidden = true;
          // A native sub-tab's script fills #lm-<tab>-root (the tab's first
          // sub, named like its tab) or #lm-<tab>-<sub>-root: Grant writing ›
          // Grants and › Current & pending are lab-grants.js's (V4.147).
          if (s.native) {
            div.innerHTML = '<div id="lm-' + t.key + (s.key === t.key ? '' : '-' + s.key) + '-root" class="lm-native-root">' +
              '<p class="rf-loading">Loading…</p></div>';
          }
          if (s.src) hosts[slotKey(t.key, s.key)] = div;
          panel.appendChild(div);
        });
      } else if (t.src) {
        panel.classList.add('lm-frame-host');
        hosts[t.key] = panel;
      }
      els.panels.appendChild(panel);
    });
    return true;
  }

  /* ── showing a tab ───────────────────────────────────────────── */

  function select(tab, sub, params, opts) {
    opts = opts || {};
    var t = R.tab(tab) || R.tab(R.DEFAULT_TAB);
    state.tab = t.key;
    if (t.subs && sub) state.sub[t.key] = sub;
    if (params) state.params = paramsFor(t.key, params);
    state.last[t.key] = state.params;
    paint();
    if (opts.history === 'push' || opts.history === 'replace') writeUrl(opts.history);
  }

  function writeUrl(how) {
    var t = R.tab(state.tab);
    var sub = (t.subs && state.ready) ? currentSub(t) : (state.sub[t.key] || null);
    var href = R.build(t.key, sub, paramsFor(t.key, state.params)) + (t.key === 'map' ? location.hash : '');
    if (href === location.pathname + location.search + location.hash) return;
    try { history[how === 'push' ? 'pushState' : 'replaceState']({ lm: 1 }, '', href); } catch (e) { /* file:// or sandbox */ }
    // The bar's recent-pages list counts the tab as the page visited.
    if (how === 'push' && typeof _navRecordVisit === 'function') { try { _navRecordVisit(); } catch (e) { /* garnish */ } }
  }

  function paint() {
    var t = R.tab(state.tab);

    Array.prototype.forEach.call(els.tabs.querySelectorAll('[data-lm-tab]'), function (a) {
      var on = a.getAttribute('data-lm-tab') === t.key;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    Array.prototype.forEach.call(els.panels.querySelectorAll('[data-lm-panel]'), function (p) {
      p.hidden = p.getAttribute('data-lm-panel') !== t.key;
    });
    // "All outputs" belongs to the map's hub, not to a single card's page.
    if (els.outputs) els.outputs.hidden = !!state.mapId;

    var visibleSlot = null;
    if (t.subs) {
      var panel = els.panels.querySelector('[data-lm-panel="' + t.key + '"]');
      if (!state.ready) {
        els.subs.hidden = false;
        els.subs.innerHTML = '<span class="lm-subtabs-wait">Loading…</span>';
        Array.prototype.forEach.call(panel.querySelectorAll('[data-lm-sub]'), function (d) { d.hidden = true; });
      } else {
        var sub = currentSub(t);
        state.sub[t.key] = sub;
        els.subs.hidden = false;
        els.subs.innerHTML = visibleSubs(t).map(function (s) {
          return '<a class="lm-subtab' + (s.key === sub ? ' active' : '') + '"' + (s.key === sub ? ' aria-current="page"' : '') +
                   ' data-lm-subtab="' + esc(s.key) + '" href="' + esc(R.build(t.key, s.key)) + '">' +
                   icon(s.icon) + '<span>' + esc(s.label) + '</span></a>';
        }).join('');
        Array.prototype.forEach.call(panel.querySelectorAll('[data-lm-sub]'), function (d) {
          d.hidden = d.getAttribute('data-lm-sub') !== sub;
        });
        var se = R.sub(t.key, sub);
        if (se && se.src) visibleSlot = slotKey(t.key, sub);
      }
    } else {
      els.subs.hidden = true;
      els.subs.innerHTML = '';
      if (t.src) visibleSlot = t.key;
    }

    // Frames: the visible one loads (once auth is known), the rest start
    // their 60 s clock.
    Object.keys(hosts).forEach(function (k) {
      if (k === visibleSlot) { if (state.ready) ensureFrame(k); }
      else scheduleDrop(hosts[k]);
    });
    if (visibleSlot) sizeHost(hosts[visibleSlot]);

    // At phone width the bars scroll sideways: keep the chosen one in view.
    revealActive(els.tabs);
    revealActive(els.subs);

    var subLabel = '';
    if (t.subs && state.ready) { var s2 = R.sub(t.key, currentSub(t)); subLabel = s2 ? s2.label + ' · ' : ''; }
    document.title = t.key === R.DEFAULT_TAB ? BASE_TITLE : subLabel + t.label + ' — ' + BASE_TITLE;

    // A native tab's script loads what it shows on its first lm:show.
    try {
      document.dispatchEvent(new CustomEvent('lm:show', { detail: {
        tab: t.key, sub: t.subs ? (state.ready ? currentSub(t) : null) : null,
        params: Object.assign({}, state.params), ready: state.ready,
      } }));
    } catch (e) { /* an old browser without CustomEvent: the tab still shows */ }
  }

  function revealActive(bar) {
    if (!bar || bar.hidden || bar.scrollWidth <= bar.clientWidth) return;
    var a = bar.querySelector('.active');
    if (!a) return;
    var r = a.getBoundingClientRect(), b = bar.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right) bar.scrollLeft += (r.left - b.left) - (b.width - r.width) / 2;
  }

  /* ── frames ──────────────────────────────────────────────────── */

  function slotEntry(k) {
    var parts = k.split('/');
    var tab = R.tab(parts[0]);
    return { tab: tab, sub: parts[1] ? R.sub(parts[0], parts[1]) : null };
  }

  function frameSrc(k) {
    var e = slotEntry(k);
    var page = (e.sub || e.tab).src;
    var u = new URL(page, location.origin);
    u.searchParams.set('embed', '1');
    (e.tab.pass || []).forEach(function (p) { if (state.params[p]) u.searchParams.set(p, state.params[p]); });
    return u.pathname + u.search;
  }

  function ensureFrame(k) {
    var host = hosts[k];
    clearDrop(host);
    var src = frameSrc(k);
    if (host._frame && host._frame.isConnected) {
      if (host._src !== src) {       // same tab, new topic / item
        host._src = src;
        host._loaded = false;
        host._frame.src = src;
        armFail(host, k);
      }
      return;
    }
    host.innerHTML = '';
    var e = slotEntry(k);
    var f = document.createElement('iframe');
    f.name = 'rm-embed-lm-' + k.replace('/', '-');   // before src: it names the browsing context
    f.className = 'lm-frame';
    f.title = (e.sub || e.tab).label;
    f.addEventListener('load', function () { onFrameLoad(k, f); });
    f.src = src;
    host.appendChild(f);
    host._frame = f;
    host._src = src;
    host._loaded = false;
    armFail(host, k);
    sizeHost(host);
  }

  function dropFrame(host) {
    clearDrop(host);
    clearFail(host);
    if (host._frame) { try { host._frame.remove(); } catch (e) { /* gone */ } }
    host._frame = null;
    host._src = null;
    host._loaded = false;
    host.innerHTML = '';
  }
  function scheduleDrop(host) {
    if (!host || !host._frame || host._dropTimer) return;
    host._dropTimer = setTimeout(function () { host._dropTimer = null; dropFrame(host); }, DROP_AFTER_MS);
  }
  function clearDrop(host) {
    if (host && host._dropTimer) { clearTimeout(host._dropTimer); host._dropTimer = null; }
  }

  function armFail(host, k) {
    clearFail(host);
    host._failTimer = setTimeout(function () {
      host._failTimer = null;
      if (host._loaded || !host._frame) return;
      var e = slotEntry(k);
      var solo = (host._src || '').replace(/([?&])embed=1/, '$1solo=1');
      var n = document.createElement('div');
      n.className = 'lm-frame-fail';
      n.innerHTML = icon('exclamation-triangle') + '<span>' + esc((e.sub || e.tab).label) +
        ' is taking a while to load.</span> <a href="' + esc(solo) + '">Open it on its own</a>';
      host.insertBefore(n, host.firstChild);
      host._failEl = n;
    }, FAIL_AFTER_MS);
  }
  function clearFail(host) {
    if (host._failTimer) { clearTimeout(host._failTimer); host._failTimer = null; }
    if (host._failEl) { host._failEl.remove(); host._failEl = null; }
  }

  function sizeHost(host) {
    if (!host || host.hidden) return;
    var top = host.getBoundingClientRect().top + window.scrollY;
    host.style.height = Math.max(480, Math.round(window.innerHeight - top - 12)) + 'px';
  }

  function stripEmbed(href) {
    try {
      var u = new URL(href, location.origin);
      u.searchParams.delete('embed');
      return u.pathname + u.search + u.hash;
    } catch (e) { return href; }
  }

  /* A frame finished loading a document. If that document is no longer the
   * page this tab shows (the framed page set location itself, or a sign-in
   * bounce), follow it out; otherwise route its links. */
  function onFrameLoad(k, f) {
    var host = hosts[k];
    if (!host || host._frame !== f) return;
    var w, href;
    try { w = f.contentWindow; href = w.location.href; } catch (e) { host._loaded = true; clearFail(host); return; }
    if (!href || href === 'about:blank') return;
    var e = slotEntry(k);
    var t = R.tabFor(href);
    if (!t || t.tab !== e.tab.key || (e.sub && t.sub !== e.sub.key)) {
      var dest = R.map(href) || stripEmbed(href);
      dropFrame(host);
      go(dest);
      return;
    }
    host._loaded = true;
    clearFail(host);
    routeFrameLinks(w, k);
  }

  /* Bubble phase on the frame's window: the page's own handlers (which
   * preventDefault on the anchors they own) have run by then. */
  function routeFrameLinks(w, k) {
    var e = slotEntry(k);
    w.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var target = (a.getAttribute('target') || '').toLowerCase();
      if ((target && target !== '_self') || a.hasAttribute('download')) return;
      var url;
      try { url = new URL(a.getAttribute('href'), w.location.href); } catch (err) { return; }
      if (url.origin !== location.origin) return;
      if (url.pathname === w.location.pathname && url.search === w.location.search) return;   // a #hash in the page
      var t = R.tabFor(url.href);
      if (t && t.tab === e.tab.key && (!e.sub || t.sub === e.sub.key)) return;              // stays in this tab (another topic, another item)
      ev.preventDefault();
      go(R.map(url.href) || stripEmbed(url.href));
    });
  }

  /* Open a URL from this page: a tab switches in place; a card on the map
   * that is not the one drawn, or any other page, navigates. */
  function go(href) {
    var t = R.tabFor(href);
    if (t && t.tab !== 'map') { select(t.tab, t.sub, t.params, { history: 'push' }); window.scrollTo(0, 0); return; }
    if (t && t.tab === 'map' && (t.params.id || '') === state.mapId) {
      select('map', null, t.params, { history: 'push' });
      if (t.params.outputs) openOutputs(true);
      return;
    }
    location.assign(href);
  }

  /* ── All outputs (the old Outputs page), under the map ─────────── */

  var _outputsLoaded = false;
  function openOutputs(scroll) {
    if (!els.outputs) return;
    els.outputs.open = true;
    loadOutputs();
    if (scroll) {
      // The map renders above it asynchronously; scroll once it has.
      var done = false;
      var jump = function () { if (done) return; done = true; els.outputs.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      var rr = document.getElementById('research-root');
      if (rr && rr.querySelector('.rf-hub, .rf-detail')) { jump(); return; }
      if (rr && window.MutationObserver) {
        var mo = new MutationObserver(function () { if (rr.querySelector('.rf-hub, .rf-detail')) { mo.disconnect(); jump(); } });
        mo.observe(rr, { childList: true });
        setTimeout(function () { mo.disconnect(); jump(); }, 8000);
      } else jump();
    }
  }
  function loadOutputs() {
    if (_outputsLoaded) return;
    _outputsLoaded = true;
    var s = document.createElement('script');
    s.src = '/rm/js/outputs-manager.js';
    document.body.appendChild(s);
  }

  /* ── events ──────────────────────────────────────────────────── */

  function onTabsClick(ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var a = ev.target.closest('[data-lm-tab]');
    if (!a) return;
    ev.preventDefault();
    var key = a.getAttribute('data-lm-tab');
    if (key === 'map') {
      // Back to the map as it was drawn (the hub, or the card open on it).
      // From a card's page, the map tab again goes up to the hub: research.js
      // reads ?id once, so that is a navigation.
      if (state.tab !== 'map') select('map', null, state.mapId ? { id: state.mapId } : {}, { history: 'push' });
      else if (state.mapId) location.assign(R.build('map'));
      return;
    }
    if (key === state.tab) return;
    // As it was left: the same topic or item, so its frame (if still
    // there) is not reloaded.
    select(key, null, state.last[key] || {}, { history: 'push' });
  }
  function onSubsClick(ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var a = ev.target.closest('[data-lm-subtab]');
    if (!a) return;
    ev.preventDefault();
    select(state.tab, a.getAttribute('data-lm-subtab'), state.params, { history: 'push' });
  }
  /* A link anywhere on this page (the map's topic link, an old URL still
   * written somewhere) that names a tab switches in place. Bubble phase on
   * window: research.js's own handlers have run and claimed theirs. */
  function onPageClick(ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a || a.closest('#lm-tabs, #lm-subtabs')) return;
    var target = (a.getAttribute('target') || '').toLowerCase();
    if ((target && target !== '_self') || a.hasAttribute('download')) return;
    var t = R.tabFor(a.href);
    if (!t) return;
    if (t.tab === 'map' && (t.params.id || '') !== state.mapId) return;              // another card: navigate
    if (t.tab === 'map' && !t.params.outputs && state.tab === 'map') return;         // the hub's own links
    ev.preventDefault();
    go(R.build(t.tab, t.sub, t.params));
  }
  function onPopState() {
    var t = R.tabFor(location.href) || { tab: R.DEFAULT_TAB, sub: null, params: {} };
    if (t.tab === 'map' && (t.params.id || '') !== state.mapId) { location.reload(); return; }
    select(t.tab, t.sub, t.params, { history: 'none' });
  }

  /* ── boot ────────────────────────────────────────────────────── */

  function init() {
    if (!build()) return;
    var t = R.tabFor(location.href) || { tab: R.DEFAULT_TAB, sub: null, params: {} };
    state.params = t.params || {};
    state.mapId = new URLSearchParams(location.search).get('id') || '';
    if (t.sub) state.sub[t.tab] = t.sub;
    select(t.tab, t.sub, t.params, { history: 'none' });

    els.tabs.addEventListener('click', onTabsClick);
    els.subs.addEventListener('click', onSubsClick);
    window.addEventListener('click', onPageClick);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('resize', function () {
      Object.keys(hosts).forEach(function (k) { sizeHost(hosts[k]); });
    });
    if (els.outputs) {
      els.outputs.addEventListener('toggle', function () { if (els.outputs.open) loadOutputs(); });
      if (state.params.outputs) openOutputs(true);
    }

    var resolved = (typeof firebridge !== 'undefined' && firebridge.whenAuthResolved)
      ? firebridge.whenAuthResolved() : Promise.resolve();
    resolved.then(function () {
      state.isAdmin = !!(typeof firebridge !== 'undefined' && firebridge.isAdmin && firebridge.isAdmin());
      state.ready = true;
      paint();
      writeUrl('replace');   // a sub-tab the person cannot see is corrected in the address bar
    });
  }

  window.LAB_MANAGEMENT = {
    select: function (tab, sub, params) { select(tab, sub, params || {}, { history: 'push' }); },
    // V4.149 — a native tab changes its own URL params (Funding's concept filter) without a repaint.
    setParams: function (params) {
      state.params = paramsFor(state.tab, Object.assign({}, state.params, params || {}));
      state.last[state.tab] = state.params;
      writeUrl('replace');
    },
    go: go,
    state: state,
    _hosts: hosts,                         // the self-test reads frame state
    _setTimings: function (drop, fail) {   // the self-test shortens the clocks
      if (drop != null) DROP_AFTER_MS = drop;
      if (fail != null) FAIL_AFTER_MS = fail;
    },
  };

  init();
})();
