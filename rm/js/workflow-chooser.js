/* workflow-chooser.js — the "Workflows" section of RM Home (V3.64, V3.65
 * custom workflows + builder, reshaped V3.809).
 *
 * Renders into #home-workflows on rm/index.html:
 *   - Default workflows (from labConfig/defaultWorkflows or seed)
 *   - My workflows (from userData/{uid}/customWorkflows)
 *   - "+ New custom workflow" card (also opened by the #new-workflow hash,
 *     which the bar's Workflows ▾ menu links to)
 *
 * V4.153 — a workflow is a page with a tab per page (workflow.html,
 * CodeLog/ClaudesPlan/V4.151_workflow_pages.md): a card opens
 * /rm/pages/workflow.html?wf=<id> (&kind=custom for your own), or the
 * workflow's `home` page when it has one (Lab Management). The bar keeps
 * your own chips. Counts and the page list on a card read the flat
 * `pageIds`; a retired workflow is not shown. The builder can put pages
 * under one tab with a "Tab group" (saved as `tabs` rows { id, group }).
 */

(function () {
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var ROOT_ID = 'home-workflows';     // V3.809 — one section of the home page
  var _builderOpenedFromHash = false;

  async function boot() {
    if (typeof firebridge === 'undefined') return;
    if (!document.getElementById(ROOT_ID)) return;
    if (firebridge.requireSignIn) await firebridge.requireSignIn('Sign in to see your workflows.');
    else await firebridge.whenAuthResolved();
    if (!firebridge.getUser()) {
      var root = document.getElementById(ROOT_ID);
      if (root) root.innerHTML = '<div class="empty-state">Sign in to see your workflows.</div>';
      return;
    }
    await firebridge.loadAccessGrant();

    var defaults = await WorkflowState.loadDefaultWorkflows();
    var custom = [];
    try { custom = await WorkflowState.loadCustomWorkflows(); } catch (e) { /* ignore */ }

    render(defaults, custom);

    // V3.809 — the bar's Workflows ▾ → "New workflow…" lands here.
    if (location.hash === '#new-workflow' && !_builderOpenedFromHash) {
      _builderOpenedFromHash = true;
      openBuilder();
    }
  }

  /* V4.145 — a stored id may name a page that became a Lab Management tab. */
  function canonId(id) {
    return (firebridge && firebridge.canonicalPageId) ? firebridge.canonicalPageId(id) : id;
  }

  function pageChips(wf) {
    var REG = window.PAGE_REGISTRY || { byId: new Map() };
    var seen = {};
    var accessiblePages = [];
    (wf.pageIds || []).forEach(function (raw) {
      if (typeof raw !== 'string') return;
      var id = canonId(raw);
      if (seen[id]) return;
      seen[id] = true;
      var p = REG.byId.get(id);
      if (p && firebridge.canAccessPage(p.id)) accessiblePages.push(p);
    });
    return accessiblePages;
  }

  /* V4.153 — where a workflow opens: its own page (a `home` URL such as
   * Lab Management), else the workflow page. */
  function workflowHref(wf, kind) {
    if (typeof wf.home === 'string' && /^\/(?![\/\\])/.test(wf.home)) return wf.home;   // a path on this site only
    return '/rm/pages/workflow.html?wf=' + encodeURIComponent(wf.id) + (kind === 'custom' ? '&kind=custom' : '');
  }

  /* V4.151 — a retired workflow (Task Scheduling & Activity Reports) is out
   * of every list. WorkflowState filters it too; this is belt and braces. */
  function isRetired(wf) {
    if (!wf) return true;
    if (wf.retired === true) return true;
    var R = (window.NAV_WF && window.NAV_WF.RETIRED) || ['task-scheduling'];
    if (Array.isArray(R)) return R.indexOf(wf.id) >= 0;
    return !!(R && (typeof R.has === 'function' ? R.has(wf.id) : R[wf.id]));
  }

  function renderDefaultCard(wf) {
    var accessiblePages = pageChips(wf);
    if (!accessiblePages.length) return null;

    var card = document.createElement('a');
    card.className = 'wf-card';
    card.href = workflowHref(wf, 'default');
    card.dataset.id = wf.id;
    card.dataset.kind = 'default';
    var pageList = accessiblePages.slice(0, 6).map(function (p) {
      return '<span class="wf-chip">' + escHtml(p.label) + '</span>';
    }).join('');
    var more = accessiblePages.length > 6
      ? '<span class="wf-chip wf-chip-more">+' + (accessiblePages.length - 6) + ' more</span>'
      : '';
    card.innerHTML =
      '<div class="wf-card-head">' +
      '  <div class="wf-icon">' + ICON.render(wf.icon || 'rectangle-stack') + '</div>' +
      '  <div class="wf-titlebox">' +
      '    <div class="wf-label">' + escHtml(wf.label) + '</div>' +
      '    <div class="wf-pagecount">' + accessiblePages.length + ' page' +
              (accessiblePages.length === 1 ? '' : 's') + '</div>' +
      '  </div>' +
      '</div>' +
      (wf.description ? '<div class="wf-desc">' + escHtml(wf.description) + '</div>' : '') +
      '<div class="wf-pages">' + pageList + more + '</div>';

    // V4.153 — a real link to the workflow page (the page opens on the
    // workflow's landing tab itself); middle-click opens it in a new tab.
    return card;
  }

  function renderCustomCard(wf) {
    var accessiblePages = pageChips(wf);
    var card = document.createElement('div');
    card.className = 'wf-card wf-custom-card';
    card.dataset.id = wf.id;
    card.dataset.kind = 'custom';
    var pageList = accessiblePages.slice(0, 6).map(function (p) {
      return '<span class="wf-chip">' + escHtml(p.label) + '</span>';
    }).join('') || '<span class="wf-chip wf-chip-more">no accessible pages</span>';
    var more = accessiblePages.length > 6
      ? '<span class="wf-chip wf-chip-more">+' + (accessiblePages.length - 6) + ' more</span>'
      : '';
    card.innerHTML =
      '<div class="wf-card-head">' +
      '  <div class="wf-icon">' + ICON.render(wf.icon || 'star') + '</div>' +
      '  <div class="wf-titlebox">' +
      '    <div class="wf-label">' + escHtml(wf.label) + '</div>' +
      '    <div class="wf-pagecount">' + accessiblePages.length + ' page' +
              (accessiblePages.length === 1 ? '' : 's') + '</div>' +
      '  </div>' +
      '  <div class="wf-card-actions">' +
      '    <button class="btn btn-sm" data-action="rename">Rename</button>' +
      '    <button class="btn btn-sm" data-action="delete">Delete</button>' +
      '  </div>' +
      '</div>' +
      (wf.description ? '<div class="wf-desc">' + escHtml(wf.description) + '</div>' : '') +
      '<div class="wf-pages">' + pageList + more + '</div>';

    // Card body click → enter workflow. Rename / Delete buttons stop
    // propagation.
    card.addEventListener('click', function (e) {
      if (e.target.closest('[data-action]')) return;
      if (!accessiblePages.length) return;
      location.href = workflowHref(wf, 'custom');   // V4.153 — the workflow page
    });
    card.querySelector('[data-action="rename"]').addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      renameCustom(wf);
    });
    card.querySelector('[data-action="delete"]').addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      deleteCustom(wf);
    });
    return card;
  }

  function renderNewCustomCard() {
    var card = document.createElement('div');
    card.className = 'wf-card wf-new-card';
    card.innerHTML =
      '<div class="wf-card-head">' +
      '  <div class="wf-icon">+</div>' +
      '  <div class="wf-titlebox">' +
      '    <div class="wf-label">New custom workflow</div>' +
      '    <div class="wf-pagecount">Bundle pages around your task</div>' +
      '  </div>' +
      '</div>' +
      '<div class="wf-desc">Pick from the pages you have access to; they become the tabs of your own workflow page.</div>';
    card.addEventListener('click', function () { openBuilder(); });
    return card;
  }

  function render(defaults, custom) {
    var root = document.getElementById(ROOT_ID);
    if (!root) return;
    root.innerHTML = '';

    // Default workflows section.
    var defaultsSection = document.createElement('section');
    defaultsSection.className = 'wf-section';
    // V3.811 — admins get a link to the editor right where they look.
    var isAdmin = firebridge.isAdmin && firebridge.isAdmin();
    defaultsSection.innerHTML =
      '<h2 class="wf-section-title">Workflows' +
      (isAdmin ? ' <a class="wf-admin-link" href="/rm/pages/admin-workflows.html">Edit defaults →</a>' : '') +
      '</h2>' +
      '<p class="wf-section-sub">A workflow is one page with a tab for each page of one kind of work. Open one here or from Workflows ▾ in the top bar, and star it there to keep it on the bar. Every page still opens on its own.</p>';
    var grid = document.createElement('div');
    grid.className = 'wf-grid';
    var anyVisible = false;
    defaults.forEach(function (wf) {
      if (wf.enabled === false) return;          // V3.811 — hidden by the admin
      if (isRetired(wf)) return;                 // V4.151
      var card = renderDefaultCard(wf);
      if (card) { grid.appendChild(card); anyVisible = true; }
    });
    if (!anyVisible) {
      grid.innerHTML = '<div class="empty-state">No accessible workflows. Ask the admin to grant page access.</div>';
    }
    defaultsSection.appendChild(grid);
    root.appendChild(defaultsSection);

    // My workflows section.
    var customSection = document.createElement('section');
    customSection.className = 'wf-section';
    customSection.innerHTML =
      '<h2 class="wf-section-title">My workflows</h2>' +
      '<p class="wf-section-sub">Workflows you saved. Build one with the card below, or open a default workflow, add and remove its tabs, and choose <em>Save as my workflow</em> from the Workflows menu.</p>';
    var cgrid = document.createElement('div');
    cgrid.className = 'wf-grid';
    custom.forEach(function (wf) {
      var card = renderCustomCard(wf);
      if (card) cgrid.appendChild(card);
    });
    cgrid.appendChild(renderNewCustomCard());
    customSection.appendChild(cgrid);
    root.appendChild(customSection);
  }

  /* ── Builder modal: pick name + pages, save ── */

  function openBuilder() {
    var REG = window.PAGE_REGISTRY || { list: [] };
    var pages = REG.list.filter(function (p) { return firebridge.canAccessPage(p.id); });
    pages.sort(function (a, b) {
      return (a.group || '').localeCompare(b.group || '')
          || (a.label || '').localeCompare(b.label || '');
    });
    var picked = new Set();

    var back = document.createElement('div');
    back.className = 'ws-modal-back';
    back.addEventListener('click', function (e) { if (e.target === back) back.remove(); });
    var modal = document.createElement('div');
    modal.className = 'ws-modal';
    modal.innerHTML =
      '<h3>New custom workflow</h3>' +
      '<div class="ws-modal-sub">Pick the pages you want as tabs, in the order you want them. Give pages the same tab group to put them under one tab. You can add and remove tabs later on the workflow\'s page.</div>' +
      '<label style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#6b7280;margin-bottom:4px;">Name</label>' +
      '<input type="text" id="wf-build-name" class="ws-modal-search" placeholder="e.g. Onboarding tasks" style="margin-bottom:10px;">' +
      '<input type="text" id="wf-build-search" class="ws-modal-search" placeholder="Filter pages…">' +
      '<div class="ws-modal-list" id="wf-build-list"></div>' +
      '<div class="ws-modal-sub" style="margin-top:6px;font-size:11px;"><span id="wf-build-count">0</span> selected</div>' +
      // V4.153 — the picked pages in tab order, each with an optional tab group.
      '<div class="wf-build-tabs" id="wf-build-tabs" hidden>' +
      '  <label class="wf-build-cap">Tabs <span class="wf-build-cap-hint">(pages with the same tab group share one tab)</span></label>' +
      '  <ol class="wf-build-picked" id="wf-build-picked"></ol>' +
      '  <datalist id="wf-build-groups"></datalist>' +
      '</div>' +
      '<label style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#6b7280;margin:10px 0 4px 0;">Landing page <span style="text-transform:none;letter-spacing:0;font-weight:400;color:#9ca3af;">(opens when you click into the workflow)</span></label>' +
      '<select id="wf-build-landing" class="ws-modal-search"><option value="">First selected page</option></select>' +
      '<div class="ws-modal-actions">' +
      '  <button class="btn" id="wf-build-cancel">Cancel</button>' +
      '  <button class="btn btn-primary" id="wf-build-save">Create</button>' +
      '</div>';
    back.appendChild(modal);
    document.body.appendChild(back);

    var list = modal.querySelector('#wf-build-list');
    var landingSel = modal.querySelector('#wf-build-landing');
    var pickedBox = modal.querySelector('#wf-build-tabs');
    var pickedList = modal.querySelector('#wf-build-picked');
    var groupList = modal.querySelector('#wf-build-groups');
    var groups = {};          // page id → its tab group (kept when a page is unticked and ticked again)
    var pageById = {};
    pages.forEach(function (p) { pageById[p.id] = p; });
    function refreshGroupOptions() {
      var names = [];
      picked.forEach(function (id) { var g = (groups[id] || '').trim(); if (g && names.indexOf(g) < 0) names.push(g); });
      groupList.innerHTML = names.map(function (g) { return '<option value="' + escHtml(g) + '"></option>'; }).join('');
    }
    function refreshPicked() {
      pickedBox.hidden = !picked.size;
      pickedList.innerHTML = '';
      picked.forEach(function (id) {
        var p = pageById[id];
        if (!p) return;
        var li = document.createElement('li');
        li.className = 'wf-build-row';
        li.dataset.pageId = id;
        li.innerHTML = '<span class="wf-build-row-label">' + escHtml(p.label) + '</span>' +
          '<input type="text" class="ws-modal-search wf-build-group" list="wf-build-groups" maxlength="40" placeholder="Tab group (optional)"' +
          ' aria-label="Tab group for ' + escHtml(p.label) + '" value="' + escHtml(groups[id] || '') + '">';
        var gi = li.querySelector('input');
        gi.addEventListener('input', function () { groups[id] = gi.value; });
        gi.addEventListener('change', function () { groups[id] = gi.value.trim(); gi.value = groups[id]; refreshGroupOptions(); });
        pickedList.appendChild(li);
      });
      refreshGroupOptions();
    }
    function refreshLandingOptions() {
      var current = landingSel.value;
      // Empty option = "first selected"
      landingSel.innerHTML = '<option value="">First selected page</option>';
      var arr = Array.from(picked);
      arr.forEach(function (id) {
        var p = pageById[id];
        if (!p) return;
        var opt = document.createElement('option');
        opt.value = id;
        opt.textContent = p.group + ' · ' + p.label;
        landingSel.appendChild(opt);
      });
      // Preserve previous selection when possible.
      if (current && picked.has(current)) landingSel.value = current;
    }
    pages.forEach(function (p) {
      var row = document.createElement('label');
      row.className = 'ws-modal-row';
      row.style.cursor = 'pointer';
      row.innerHTML =
        '<div style="display:flex;align-items:center;gap:8px;grid-column:1;"><input type="checkbox" data-page-id="' + escHtml(p.id) + '" style="margin:0;"><span class="group">' + escHtml(p.group || '') + '</span></div>' +
        '<div class="label">' + escHtml(p.label) + '</div>';
      var cb = row.querySelector('input');
      cb.addEventListener('change', function () {
        if (cb.checked) picked.add(p.id); else picked.delete(p.id);
        modal.querySelector('#wf-build-count').textContent = String(picked.size);
        refreshLandingOptions();
        refreshPicked();
      });
      list.appendChild(row);
    });
    modal.querySelector('#wf-build-search').addEventListener('input', function (e) {
      var q = (e.target.value || '').trim().toLowerCase();
      list.querySelectorAll('.ws-modal-row').forEach(function (r) {
        var text = r.textContent.toLowerCase();
        r.style.display = (!q || text.indexOf(q) >= 0) ? '' : 'none';
      });
    });
    modal.querySelector('#wf-build-cancel').addEventListener('click', function () { back.remove(); });
    modal.querySelector('#wf-build-save').addEventListener('click', async function () {
      var name = (modal.querySelector('#wf-build-name').value || '').trim();
      if (!name) { modal.querySelector('#wf-build-name').focus(); return; }
      if (!picked.size) { alert('Pick at least one page.'); return; }
      var slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (!slug) { alert('Name must include letters or numbers.'); return; }
      var u = firebridge.getUser();
      if (!u) return;
      // Preserve picking order (set is insertion-ordered).
      var pageIds = Array.from(picked);
      var landingPageId = landingSel.value || '';  // '' falls back to first
      var doc = {
        id: slug, label: name, icon: 'star',
        description: '',
        pageIds: pageIds,
        landingPageId: landingPageId,
        createdAt: new Date(), updatedAt: new Date(),
      };
      var tabs = builderTabs(pageIds, groups);
      if (tabs) doc.tabs = tabs;                    // V4.153
      try {
        await firebridge.db()
          .collection('userData').doc(u.uid)
          .collection('customWorkflows').doc(slug)
          .set(doc);
        if (window.toast) toast.show('Created "' + name + '".', 'ok');
        back.remove();
        boot();   // re-render the chooser
      } catch (err) {
        alert('Create failed: ' + err.message);
      }
    });
    modal.querySelector('#wf-build-name').focus();
  }

  /* V4.153 — the builder's `tabs`: one row per page in order, { id, group }
   * when it has a group; null when no page has one (the plain list is the
   * layout then). */
  function builderTabs(pageIds, groups) {
    var any = false;
    var rows = (pageIds || []).map(function (id) {
      var g = String((groups && groups[id]) || '').trim();
      if (g) { any = true; return { id: id, group: g }; }
      return { id: id };
    });
    return any ? rows : null;
  }

  async function renameCustom(wf) {
    var newName = window.RM_DIALOG
      ? await RM_DIALOG.prompt({ title: 'Rename "' + wf.label + '"', value: wf.label, okText: 'Rename' })
      : prompt('Rename "' + wf.label + '" to:', wf.label);
    if (newName == null) return;
    newName = newName.trim();
    if (!newName || newName === wf.label) return;
    var u = firebridge.getUser();
    if (!u) return;
    firebridge.db()
      .collection('userData').doc(u.uid)
      .collection('customWorkflows').doc(wf.id)
      .set({ label: newName, updatedAt: new Date() }, { merge: true })
      .then(function () { if (window.toast) toast.show('Renamed.', 'ok'); boot(); })
      .catch(function (err) { alert('Rename failed: ' + err.message); });
  }

  function deleteCustom(wf) {
    if (!confirm('Delete "' + wf.label + '"? This cannot be undone.')) return;
    var u = firebridge.getUser();
    if (!u) return;
    firebridge.db()
      .collection('userData').doc(u.uid)
      .collection('customWorkflows').doc(wf.id)
      .delete()
      .then(function () { if (window.toast) toast.show('Deleted.', 'ok'); boot(); })
      .catch(function (err) { alert('Delete failed: ' + err.message); });
  }

  // V4.153 — the pure pieces, for scripts/tests/v4153-workflow-editors.run.mjs.
  window.WORKFLOW_CHOOSER = { workflowHref: workflowHref, isRetired: isRetired, builderTabs: builderTabs, openBuilder: openBuilder };

  document.addEventListener('DOMContentLoaded', boot);
})();
