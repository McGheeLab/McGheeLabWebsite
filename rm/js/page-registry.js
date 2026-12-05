/* page-registry.js — flat list of every workflow-eligible RM page.
 *
 * V3.63 — introduced for the workflow-driven UX redesign. Built by walking
 * `nav.js`'s NAV_ITEMS at startup, so adding a page to the nav automatically
 * makes it pickable in the admin permissions matrix and the workflow builder.
 *
 * Each page entry has:
 *   id     — stable slug derived from URL+tab. e.g.
 *              /rm/pages/library.html              → 'library'
 *              /rm/pages/library.html?tab=comments → 'library__tab__comments'
 *              /rm/pages/activity-overview.html?tab=tracker → 'activity-overview__tab__tracker'
 *   label  — human-readable, surfaced in matrices + workflow chips
 *   href   — full URL (path + ?tab if any), used as link target
 *   group  — top-level NAV_ITEMS section ("Activity", "Research", etc.)
 *   gate   — optional 'admin' or 'lab-member' carried over from NAV_ITEMS
 *   icon   — Heroicon name from the NAV_ITEMS entry (V3.809)
 *   desc   — one-line blurb from nav.js's NAV_PAGE_DESCRIPTIONS (V3.809)
 *
 * Two helpers are exported on `window.PAGE_REGISTRY`:
 *   PAGE_REGISTRY.list   — array of all pages
 *   PAGE_REGISTRY.byId   — Map<id, entry>
 *   PAGE_REGISTRY.byHref — Map<href, entry>  (used by canAccessPage at runtime)
 *
 * The default workflows are seeded here (DEFAULT_WORKFLOWS). The admin
 * permissions matrix lets admins edit each default workflow's pageIds in
 * Firestore (labConfig/defaultWorkflows); this file's defaults are the
 * one-time seed values + the fallback when Firestore is empty.
 *
 * Loaded after nav.js so NAV_ITEMS is available. Both nav.js and this file
 * declare const NAV_ITEMS and PAGE_REGISTRY at script scope; later loaders
 * (workflow-chooser, admin-permissions, future workflow-shell) read them. */

(function () {
  if (typeof NAV_ITEMS === 'undefined') {
    console.warn('[page-registry] NAV_ITEMS not in scope; load nav.js first.');
    return;
  }

  /* Stable id from URL: drops the /rm/pages/ prefix + .html, replaces
   * `?tab=<X>` with `__tab__<X>`. Idempotent — calling on an existing id
   * returns it unchanged. Special case `/rm/index.html` → 'dashboard'. */
  function pageIdFromHref(href) {
    if (!href) return '';
    if (href === '/rm/index.html' || href === '/rm/' || href === '/') return 'dashboard';
    var m = href.match(/^\/rm\/pages\/([a-z0-9-]+)\.html(\?(.*))?$/);
    if (!m) return href;  // unknown shape — pass through
    var slug = m[1];
    var query = m[3] || '';
    if (!query) return slug;
    // Parse only ?tab=<X> for now; other params get URL-encoded into the id.
    var qp = new URLSearchParams(query);
    var tab = qp.get('tab');
    if (tab) return slug + '__tab__' + tab;
    return slug + '__q__' + query.replace(/[^a-z0-9_-]/gi, '-');
  }

  function flattenNav() {
    var pages = [];
    var seen = new Set();
    // V3.809 — entries carry the Heroicon name declared on the NAV_ITEMS
    // entry and the blurb from NAV_PAGE_DESCRIPTIONS (both live in nav.js),
    // so the home tiles, the palette and the chips agree on one icon.
    var DESC = (typeof NAV_PAGE_DESCRIPTIONS !== 'undefined') ? NAV_PAGE_DESCRIPTIONS : {};
    // V4.145 — `tabOf` marks a tab of another page (Lab Management's Grant
    // writing, Topics, Tools): pickable in workflows, the palette and the
    // admin matrix, but not a tile of its own on the home grid.
    function add(label, href, group, gate, icon, tabOf) {
      if (!href) return;
      var id = pageIdFromHref(href);
      if (seen.has(id)) return;  // first occurrence wins
      seen.add(id);
      pages.push({ id: id, label: label, href: href, group: group, gate: gate || null,
                   icon: icon || 'document-text', desc: DESC[id] || '', tabOf: tabOf || null });
    }
    NAV_ITEMS.forEach(function (item) {
      // V3.542 — a top-level nav item may declare `pageGroup` so the
      // All Pages grid files it under an existing section instead of
      // minting a one-tile group (e.g. My Week → Activity).
      var groupLabel = item.pageGroup || item.label;
      if (item.children && item.children.length) {
        // Group entry — also add the group's own href if it points somewhere.
        if (item.href) add(item.label, item.href, groupLabel, item.gate, item.icon);
        item.children.forEach(function (child) {
          add(child.label, child.href, groupLabel, child.gate || item.gate, child.icon || item.icon, child.tabOf);
        });
      } else if (item.href) {
        // Top-level direct link (Home, Split View).
        add(item.label, item.href, groupLabel, item.gate, item.icon);
      }
    });
    return pages;
  }

  var list = flattenNav();
  var byId = new Map();
  var byHref = new Map();
  list.forEach(function (p) {
    byId.set(p.id, p);
    byHref.set(p.href, p);
  });

  /* The lab's default workflows. V4.151 — ONE list: nav.js's
   * _WF_DEFAULT_SEEDS (this file loads after nav.js). The two copies had
   * drifted (V4.145 found Grant Writing missing here). The admin's
   * Default Workflows editor overrides them in `labConfig/defaultWorkflows`
   * (Firestore wins on id); these are the values when Firestore is empty.
   *
   * `landingPageId` (V3.66) is the tab a workflow opens on. A workflow
   * marked `retired` (V4.151: Task Scheduling) is listed nowhere, but its
   * pages stay in the access baseline below, so nobody loses a page. */
  var DEFAULT_WORKFLOWS = (typeof _WF_DEFAULT_SEEDS !== 'undefined' && Array.isArray(_WF_DEFAULT_SEEDS))
    ? _WF_DEFAULT_SEEDS
    : [];
  if (!DEFAULT_WORKFLOWS.length) console.warn('[page-registry] nav.js seeds not in scope; no default workflows.');

  /* Every page id a workflow shows: pageIds, plus the ids of its `tabs`
   * rows (V4.151) — the same as NAV_WF.flatIds. */
  function flatIds(wf) {
    var out = [];
    ((wf && wf.pageIds) || []).forEach(function (id) { if (typeof id === 'string' && out.indexOf(id) < 0) out.push(id); });
    ((wf && Array.isArray(wf.tabs)) ? wf.tabs : []).forEach(function (r) {
      if (r && typeof r.id === 'string' && out.indexOf(r.id) < 0) out.push(r.id);
    });
    return out;
  }

  window.PAGE_REGISTRY = {
    list: list,
    byId: byId,
    byHref: byHref,
    pageIdFromHref: pageIdFromHref,
    // V4.145 — the id a stored (possibly pre-Lab-Management) page id means today.
    canonicalPageId: function (id) {
      return (typeof firebridge !== 'undefined' && firebridge.canonicalPageId) ? firebridge.canonicalPageId(id) : id;
    },
    DEFAULT_WORKFLOWS: DEFAULT_WORKFLOWS,
    flatIds: flatIds,   // V4.151
    // Union of all pageIds across the default workflows, retired ones
    // included. Used by firebridge.canAccessPage as the implicit baseline
    // when a user has no `allowedPageIds` document. Admin-only workflows
    // count too: the pages carry their own gates.
    defaultPageIdSet: (function () {
      var s = new Set();
      DEFAULT_WORKFLOWS.forEach(function (wf) {
        flatIds(wf).forEach(function (id) { s.add(id); });
      });
      return s;
    })(),
  };
})();
