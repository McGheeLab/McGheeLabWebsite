/* lm-routes.js — V4.145 (Lab Management)
 *
 * Lab Management (rm/pages/research.html) is one page with tabs:
 *
 *   (no tab)        Vision & semester (V4.146) — &sem=<semesterId> picks a semester
 *   ?tab=map        Research map — the research foci hub. ?id=<card> opens a card and
 *                   ?outputs=1 the "All outputs" table under it, without naming the tab,
 *                   so every card link stored before V4.146 still opens the map
 *   ?tab=grants     Grant writing — &sub=grants (default) | support (Current & pending, V4.147)
 *                   | funding (V4.149; &concept=<card> shows that concept's matches) | biosketches | facilities
 *   ?tab=topics     Topics        — &theme=<id> passes through
 *   ?tab=tools      Tools         — &item=<id> passes through
 *   ?tab=finances   Finances      — &sub=accounts | budget | analytics | receipts
 *
 * Eleven pages became those tabs. Each of them loads THIS file first in its
 * <head>; on a page opened on its own it replaces itself with the tab that
 * holds it now. Opened inside a frame (Lab Management's own frames, Split
 * View, a workflow page's tabs — see isEmbedded) it does nothing, because
 * that is how the tab shows it.
 *
 * The same table answers lab-management.js's question "which tab is this
 * link for?" (tabFor), so a link clicked inside a framed page lands on the
 * right tab instead of opening a page inside the frame.
 *
 *   LM_ROUTES.map(href, base)     old URL → its tab's URL; null if href is not a folded page
 *   LM_ROUTES.tabFor(href, base)  {tab, sub, params} for an old URL OR a Lab Management URL; else null
 *   LM_ROUTES.build(tab, sub, params) → Lab Management URL
 *   LM_ROUTES.isEmbedded(win)     true inside an RM frame (window.name rm-embed… / rm-shell…, or ?embed=1)
 *   LM_ROUTES.TABS                the tab table (lab-management.js renders from it)
 *
 * firebase-bridge.js maps the old PAGE IDS ('projects' → 'research__tab__tools')
 * the same way; scripts/tests/lm-routes.test.mjs checks the two agree.
 *
 * Loads in node for that test: side effects run only with a document.
 */
(function (root) {
  'use strict';

  var PAGE = '/rm/pages/research.html';

  /* The tabs, in order. `src` is the page a frame shows (an embedded old
   * page); `pass` the query keys that page needs from the outer URL; `admin`
   * marks a sub-tab only admins see (the finance records are per-user, so
   * this is presentation, not a boundary). The first tab is the default:
   * the page with no ?tab= (CodeLog/ClaudesPlan/V4.146_lab_vision_semester.md). */
  var TABS = [
    { key: 'vision', label: 'Vision & semester', icon: 'flag', native: true, pass: ['sem'] },
    { key: 'map', label: 'Research map', icon: 'compass', native: true, pass: ['id', 'outputs'] },
    { key: 'grants', label: 'Grant writing', icon: 'banknotes', pass: ['concept'], subs: [
      { key: 'grants', label: 'Grants', icon: 'banknotes', native: true },
      { key: 'support', label: 'Current & pending', icon: 'clipboard-document-list', native: true },
      { key: 'funding', label: 'Funding', icon: 'light-bulb', native: true },   // V4.149, lab-funding.js
      { key: 'biosketches', label: 'Biosketches', icon: 'identification', src: '/rm/pages/grant-biosketch.html' },
      { key: 'facilities', label: 'Facilities', icon: 'building-office', src: '/rm/pages/grant-facilities.html' },
    ] },
    { key: 'topics', label: 'Topics', icon: 'tag', src: '/rm/pages/library.html?tab=themes', pass: ['theme'] },
    { key: 'tools', label: 'Tools', icon: 'wrench-screwdriver', src: '/rm/pages/projects.html?view=tools', pass: ['item'] },
    { key: 'finances', label: 'Finances', icon: 'currency-dollar', subs: [
      { key: 'accounts', label: 'Grant accounts', icon: 'banknotes', src: '/rm/pages/projects-grants.html', admin: true },
      { key: 'budget', label: 'Budget & burn rate', icon: 'table-cells', src: '/rm/pages/budget.html', admin: true },
      { key: 'analytics', label: 'Spending analytics', icon: 'arrow-trending-up', src: '/rm/pages/analytics.html', admin: true },
      { key: 'receipts', label: 'Receipts', icon: 'receipt-percent', src: '/rm/pages/receipts.html' },
    ] },
  ];
  var TAB_BY_KEY = {};
  TABS.forEach(function (t) { TAB_BY_KEY[t.key] = t; });

  /* Lab Management's own query keys, in the order build() writes them. */
  var PARAM_KEYS = ['id', 'outputs', 'item', 'theme', 'sem', 'concept'];
  var DEFAULT_TAB = TABS[0].key;

  /* A card (?id) or All outputs (?outputs=1) is on the map whatever the tab
   * param says is missing: those URLs predate the map being a named tab. */
  function impliesMap(get) { return !!(get('id') || get('outputs')); }

  /* Old page → where it lives now. `when` narrows a page that only partly
   * moved (the Library keeps Papers and Comments); `keep` lists the query
   * keys carried over; `to` may name a page that is not a tab at all. */
  var OLD = {
    '/rm/pages/outputs.html':          { tab: 'map', params: { outputs: '1' } },
    '/rm/pages/projects.html':         { tab: 'tools', keep: ['item'] },
    '/rm/pages/library.html':          { tab: 'topics', keep: ['theme'], when: function (q) { return q.get('tab') === 'themes'; } },
    // The legacy grant editor (?grant=<id>) stays where it is: PMR and old
    // links open drafts there. ?new=1 already went to the Manuscript Builder.
    '/rm/pages/grant-builder.html':    { tab: 'grants', sub: 'grants',
                                         when: function (q) { return !q.get('grant'); },
                                         to: function (q) { return q.get('new') ? '/rm/pages/paper-builder.html?new=1&type=grant' : null; } },
    '/rm/pages/grants.html':           { tab: 'grants', sub: 'grants' },
    '/rm/pages/funding.html':          { tab: 'grants', sub: 'funding' },   // V4.149: the funding list is back
    '/rm/pages/grant-biosketch.html':  { tab: 'grants', sub: 'biosketches' },
    '/rm/pages/grant-facilities.html': { tab: 'grants', sub: 'facilities' },
    '/rm/pages/projects-grants.html':  { tab: 'finances', sub: 'accounts' },
    '/rm/pages/budget.html':           { tab: 'finances', sub: 'budget' },
    '/rm/pages/analytics.html':        { tab: 'finances', sub: 'analytics' },
    '/rm/pages/receipts.html':         { tab: 'finances', sub: 'receipts' },
  };

  function defaultBase() {
    return (typeof location !== 'undefined' && location.href) ? location.href : 'https://mcgheelab.com/';
  }
  function parse(href, base) {
    try { return new URL(href, base || defaultBase()); } catch (e) { return null; }
  }
  function sameOrigin(u, base) {
    var b = parse(base || defaultBase());
    return !!(u && b && u.origin === b.origin);
  }

  function subOf(tab, sub) {
    var t = TAB_BY_KEY[tab];
    if (!t || !t.subs) return null;
    for (var i = 0; i < t.subs.length; i++) if (t.subs[i].key === sub) return t.subs[i];
    return null;
  }

  /** Lab Management URL for a tab. The default tab writes no tab param;
   * nor does the map when a card or All outputs names it, so a card link
   * stays research.html?id=…. */
  function build(tab, sub, params) {
    var q = new URLSearchParams();
    params = params || {};
    var named = tab && TAB_BY_KEY[tab] && tab !== DEFAULT_TAB &&
      !(tab === 'map' && impliesMap(function (k) { return params[k]; }));
    if (named) q.set('tab', tab);
    if (sub && subOf(tab, sub)) q.set('sub', sub);
    PARAM_KEYS.forEach(function (k) {
      if (params[k] != null && params[k] !== '') q.set(k, String(params[k]));
    });
    var s = q.toString();
    return PAGE + (s ? '?' + s : '');
  }

  /** {tab, sub, params} for an old page URL or a Lab Management URL. */
  function tabFor(href, base) {
    var u = parse(href, base);
    if (!u || !sameOrigin(u, base)) return null;
    var q = u.searchParams;
    var params = {};
    if (u.pathname === PAGE) {
      var tab = TAB_BY_KEY[q.get('tab')] ? q.get('tab')
        : (impliesMap(function (k) { return q.get(k); }) ? 'map' : DEFAULT_TAB);
      var sub = subOf(tab, q.get('sub')) ? q.get('sub') : null;
      PARAM_KEYS.forEach(function (k) { if (q.get(k)) params[k] = q.get(k); });
      return { tab: tab, sub: sub, params: params };
    }
    var o = OLD[u.pathname];
    if (!o || (o.when && !o.when(q))) return null;
    if (o.to && o.to(q)) return null;            // goes to a page that is not a tab
    Object.keys(o.params || {}).forEach(function (k) { params[k] = o.params[k]; });
    (o.keep || []).forEach(function (k) { if (q.get(k)) params[k] = q.get(k); });
    return { tab: o.tab, sub: o.sub || null, params: params };
  }

  /** Where an old page URL lives now; null when href is not a folded page
   * (or is one of the parts that stayed, like the legacy grant editor). */
  function map(href, base) {
    var u = parse(href, base);
    if (!u || !sameOrigin(u, base) || u.pathname === PAGE) return null;
    var o = OLD[u.pathname];
    if (!o || (o.when && !o.when(u.searchParams))) return null;
    var elsewhere = o.to && o.to(u.searchParams);
    if (elsewhere) return elsewhere;
    var t = tabFor(u.href);
    return t ? build(t.tab, t.sub, t.params) + (u.hash || '') : null;
  }

  /** Inside an RM frame: Lab Management's frames, Split View panes, the
   * workflow shell. The browsing-context name survives navigation inside the
   * frame (nav.js relies on the same thing), the query param covers a
   * first load. */
  function isEmbedded(win) {
    win = win || (typeof window !== 'undefined' ? window : null);
    if (!win) return false;
    try {
      if (typeof win.name === 'string' && /^rm-(embed|shell)/.test(win.name)) return true;
      return new URLSearchParams(win.location.search).get('embed') === '1';
    } catch (e) { return false; }
  }

  var api = {
    PAGE: PAGE,
    TABS: TABS,
    DEFAULT_TAB: DEFAULT_TAB,
    OLD_PATHS: Object.keys(OLD),
    tab: function (key) { return TAB_BY_KEY[key] || null; },
    sub: subOf,
    build: build,
    tabFor: tabFor,
    map: map,
    isEmbedded: isEmbedded,
    redirecting: false,
  };
  root.LM_ROUTES = api;

  /* ── in a browser: the redirect stub, and the framed-page look ── */
  if (typeof document === 'undefined' || typeof location === 'undefined') return;

  var q0 = new URLSearchParams(location.search);
  // ?solo=1 opens a folded page on its own (the frame's "open on its own"
  // fallback) without bouncing back to its tab.
  if (!isEmbedded() && q0.get('solo') !== '1') {
    var dest = map(location.href);
    if (dest) {
      api.redirecting = true;
      location.replace(dest);
      return;
    }
  }

  // A page shown in one of Lab Management's frames, or (V4.151) a workflow
  // page's: the tab already names it, so its own title (and a header holding
  // nothing else) is hidden, and the Library's tab bar with it.
  var inLm = typeof window.name === 'string' && window.name.indexOf('rm-embed-lm') === 0;
  var inWf = typeof window.name === 'string' && window.name.indexOf('rm-embed-wf') === 0;
  if (inLm || inWf) {
    var html = document.documentElement;
    html.setAttribute('data-lm-embed', '1');
    var css =
      'html[data-lm-embed] .page-header .page-title{display:none}' +
      'html[data-lm-embed] .page-header:not(:has(button,a,select,input,.btn)){display:none}' +
      'html[data-lm-embed] #lib-hub-tabs{display:none}' +
      // The frame is the column: the page fills it.
      'html[data-lm-embed] .page{max-width:none;padding:12px 14px 24px}';
    // V4.151 — Lab Management itself as a workflow tab (Lab vision, Lab
    // progress): the workflow's tab names it, so its own tab bars go, and
    // ?part= shows one half of Vision & semester — the vision and its
    // horizons (part=vision) or the semester foci with each person's
    // progress (part=progress). lab-vision.js draws both; CSS picks one.
    if (inWf && location.pathname === PAGE) {
      html.setAttribute('data-lm-wf', '1');
      var part = q0.get('part');
      if (part === 'vision' || part === 'progress') html.setAttribute('data-lm-part', part);
      css +=
        'html[data-lm-wf] #lm-tabs,html[data-lm-wf] #lm-subtabs,html[data-lm-wf] .lm-page>.page-header{display:none!important}' +
        'html[data-lm-part="vision"] #lv-semester{display:none!important}' +
        'html[data-lm-part="progress"] #lv-vision{display:none!important}';
    }
    var st = document.createElement('style');
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }
})(typeof window !== 'undefined' ? window : globalThis);
