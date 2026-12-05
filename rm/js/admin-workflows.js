/* admin-workflows.js — V3.811 the admin editor for the lab's default workflows.
 *
 * Page: rm/pages/admin-workflows.html (admin-gated via firebridge.gateAdmin).
 * Replaces the V3.63/V3.77 "Default Workflows × Pages" checkbox matrix on
 * admin-permissions.html, which put a workflow's name, icon, blurb, landing
 * select and delete button inside one table-row header next to 57 checkbox
 * columns. Alex: "I want a cleaner way to set the default workflows as the
 * admin, so what are the main workflows, and what pages should show up".
 *
 * Model — labConfig/defaultWorkflows:
 *   { workflows: [ { id, label, description, icon, landingPageId, pageIds[],
 *                   enabled, tabs?, …fields this editor does not edit }, ... ], updatedAt }
 *   - array order  = the order in Workflows ▾, on Home and in the palette
 *   - pageIds      = the flat list of the workflow's pages (access, counts)
 *   - enabled (V3.811, default true) — false keeps a workflow in the doc
 *     but hides it from everyone; lets the admin draft before launching
 *   - tabs (V4.153) — the layout of the workflow's page (workflow.html):
 *     rows { id, label?, icon?, params?, group?, groupIcon? }. Rows with the
 *     same `group` are one tab with sub-tabs. A page may appear in two rows
 *     that differ in params (Student research: Lab vision / Lab progress are
 *     both `research`). Written only when a row carries more than its id;
 *     `pageIds` is then the rows' ids, first appearance first.
 *   - home, gate, retired … (V4.151) are kept as they are on every save.
 *   Plan: CodeLog/ClaudesPlan/V4.151_workflow_pages.md.
 *
 * Built-in workflows (nav.js seeds) the doc does not hold are listed too,
 * marked "built in": the lab sees them (nav.js merges seeds and the doc).
 * A save writes one only once it has been edited, so an untouched built-in
 * keeps following the code. A built-in cannot be deleted (the seed would
 * come back); it can be hidden.
 *
 * Working copy vs saved copy: every edit mutates `wfs` in memory; the
 * header shows "N unsaved changes" by diffing against `saved`; one Save
 * writes the whole array (partial state can never reach Firestore);
 * Revert restores the saved copy. No browser prompt/confirm anywhere —
 * the delete confirm is an inline strip, the new-workflow name is an
 * inline field.
 *
 * Pages come from PAGE_REGISTRY (page-registry.js, loaded here), whose
 * entries carry the NAV_ITEMS icon + blurb (V3.809). The preview draws the
 * workflow page's tab bar.
 *
 * Exposes window.ADMIN_WORKFLOWS { working(), saved(), select(id), reload(),
 * payload(), rows: {…pure helpers} } for the self-test
 * (scripts/tests/v3811-admin-workflows-selftest.html, run by
 * scripts/tests/v4153-workflow-editors.run.mjs). */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  function docRef() { return firebridge.db().collection('labConfig').doc('defaultWorkflows'); }
  function pageMap() {
    if (window.PAGE_REGISTRY && window.PAGE_REGISTRY.byId) return window.PAGE_REGISTRY.byId;
    if (typeof _wfBuildPageMap === 'function') return _wfBuildPageMap();
    return new Map();
  }
  function pageList() {
    if (window.PAGE_REGISTRY && window.PAGE_REGISTRY.list) return window.PAGE_REGISTRY.list;
    return Array.from(pageMap().values());
  }
  function pageIcon(p) { return (p && p.icon) || 'document-text'; }
  // V4.145 — read pre-Lab-Management ids as today's ('projects' → the
  // Tools tab), so the editor shows them as known pages and a save writes
  // the current ids back.
  function canon(id) {
    return (typeof firebridge !== 'undefined' && firebridge.canonicalPageId) ? firebridge.canonicalPageId(id) : id;
  }

  /* ── state ── */
  let saved = [];        // working-shape objects, as last loaded/saved
  let wfs = [];          // working copy
  let docExists = false;
  let selId = null;
  let pickerQuery = '';
  let confirmDeleteId = null;
  let addingNew = false;
  let lastSavedAt = null;
  let seedJson = {};     // built-in id → its payload JSON (a seed left as it is is not written)

  /* ── V4.153 — tab rows ──
   * The working shape of a workflow is
   *   { id, label, description, icon, landingPageId, enabled,
   *     rows: [{ _k, id, label?, icon?, params?, group?, groupIcon? }],
   *     pageIds (derived from rows), extra: { fields this editor keeps as they are } }
   * `_k` keys a row in the list (a page may have two rows); it is never saved. */
  const EDITED = ['id', 'label', 'description', 'icon', 'landingPageId', 'pageIds', 'enabled', 'tabs', 'rows', 'extra'];
  let _rowSeq = 0;
  function newKey() { return 'r' + (++_rowSeq); }

  /* One tab row as it is saved: { id, label?, icon?, params?, group?, groupIcon? }; null when not a row. */
  function cleanRow(r) {
    if (typeof r === 'string') r = { id: r };
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id) return null;
    const out = { id: canon(r.id) };
    ['label', 'icon'].forEach(k => { if (typeof r[k] === 'string' && r[k].trim()) out[k] = r[k].trim(); });
    if (r.params && typeof r.params === 'object' && !Array.isArray(r.params)) {
      const p = {};
      Object.keys(r.params).forEach(k => {
        const v = r.params[k];
        if (v != null && v !== '' && typeof v !== 'object') p[k] = v;
      });
      if (Object.keys(p).length) out.params = p;
    }
    ['group', 'groupIcon'].forEach(k => { if (typeof r[k] === 'string' && r[k].trim()) out[k] = r[k].trim(); });
    return out;
  }
  function rowHasMeta(r) { return !!(r && (r.label || r.icon || r.params || r.group || r.groupIcon)); }
  function uniqueIds(rows) {
    const ids = [];
    rows.forEach(r => { if (r && ids.indexOf(r.id) < 0) ids.push(r.id); });
    return ids;
  }

  /* The rows a stored workflow describes. `pageIds` is the authority on
   * WHICH pages (the access baseline and the permissions matrix edit it
   * alone): a tab row whose page left pageIds is dropped, a page in
   * pageIds that no row names gets a row of its own at the end. */
  function docRows(w) {
    const ids = [];
    (Array.isArray(w.pageIds) ? w.pageIds : []).forEach(raw => {
      if (typeof raw !== 'string' || !raw) return;
      const id = canon(raw);
      if (ids.indexOf(id) < 0) ids.push(id);
    });
    if (!Array.isArray(w.tabs) || !w.tabs.length) return ids.map(id => ({ id }));
    let rows = w.tabs.map(cleanRow).filter(Boolean);
    if (ids.length) {
      rows = rows.filter(r => ids.indexOf(r.id) >= 0);
      const named = uniqueIds(rows);
      ids.forEach(id => { if (named.indexOf(id) < 0) rows.push({ id }); });
    }
    return rows;
  }

  /* Stored workflow → working shape. */
  function fromDoc(w) {
    w = w || {};
    const extra = {};
    Object.keys(w).forEach(k => {
      if (EDITED.indexOf(k) < 0 && k.charAt(0) !== '_' && w[k] !== undefined) extra[k] = w[k];
    });
    const rows = docRows(w).map(r => Object.assign({ _k: newKey() }, r));
    const ids = uniqueIds(rows);
    const wantLanding = w.landingPageId ? canon(w.landingPageId) : '';
    return {
      id: String(w.id || ''),
      label: String(w.label || ''),
      description: String(w.description || ''),
      icon: String(w.icon || ''),
      // keep ids the registry no longer knows (a renamed page) — the bar
      // skips them silently; the editor shows them as "unknown page" so
      // admin can remove them.
      landingPageId: (wantLanding && ids.indexOf(wantLanding) >= 0) ? wantLanding : '',
      pageIds: ids,
      enabled: w.enabled !== false,
      rows: rows,
      extra: extra,
    };
  }

  /* Working shape → the object written to the doc. */
  function toPayload(w) {
    const rows = (w.rows || []).map(cleanRow).filter(Boolean);
    const ids = uniqueIds(rows);
    const out = {
      id: String(w.id || ''),
      label: String(w.label || ''),
      description: String(w.description || ''),
      icon: String(w.icon || ''),
      landingPageId: (w.landingPageId && ids.indexOf(w.landingPageId) >= 0) ? w.landingPageId : '',
      pageIds: ids,
      enabled: w.enabled !== false,
    };
    if (rows.some(rowHasMeta)) out.tabs = rows;
    const extra = w.extra || {};
    Object.keys(extra).forEach(k => { if (!(k in out) && k !== 'tabs') out[k] = extra[k]; });
    return out;
  }

  /* The workflow page's tab bar for these rows: a page tab per ungrouped
   * row; one tab per group, where the group first appears, holding its rows. */
  function layoutRows(rows) {
    const tabs = [];
    const byGroup = {};
    (rows || []).forEach(r => {
      const g = (r.group || '').trim();
      if (!g) { tabs.push({ kind: 'page', row: r }); return; }
      if (!byGroup[g]) { byGroup[g] = { kind: 'group', label: g, icon: '', rows: [] }; tabs.push(byGroup[g]); }
      if (!byGroup[g].icon && r.groupIcon) byGroup[g].icon = r.groupIcon;
      byGroup[g].rows.push(r);
    });
    return tabs;
  }
  function groupNames(rows) {
    const out = [];
    (rows || []).forEach(r => { const g = (r.group || '').trim(); if (g && out.indexOf(g) < 0) out.push(g); });
    return out;
  }
  function syncIds(w) {
    w.pageIds = uniqueIds(w.rows);
    if (w.landingPageId && w.pageIds.indexOf(w.landingPageId) < 0) w.landingPageId = '';
  }
  function paramsText(params) {
    return Object.keys(params || {}).map(k => k + '=' + params[k]).join(' · ');
  }

  function clone(arr) { return JSON.parse(JSON.stringify(arr)); }
  function serialize(arr) { return JSON.stringify(arr.map(toPayload)); }
  function isDirty() { return serialize(wfs) !== serialize(saved); }
  function selected() { return wfs.find(w => w.id === selId) || null; }

  /* The built-in set: the registry's seeds (Heroicon names) plus any nav.js
   * seed the registry lacks. Retired ones are left out. */
  function builtInSet() {
    const out = [];
    const seen = new Set();
    const take = w => {
      if (!w || !w.id || seen.has(w.id) || isRetired(w)) return;
      out.push(fromDoc(w)); seen.add(w.id);
    };
    ((window.PAGE_REGISTRY && window.PAGE_REGISTRY.DEFAULT_WORKFLOWS) || []).forEach(take);
    if (typeof _WF_DEFAULT_SEEDS !== 'undefined') _WF_DEFAULT_SEEDS.forEach(take);
    return out;
  }
  function isRetired(w) {
    if (!w) return false;
    if (w.retired === true || (w.extra && w.extra.retired === true)) return true;
    const R = (window.NAV_WF && window.NAV_WF.RETIRED) || ['task-scheduling'];
    return Array.isArray(R) ? R.indexOf(w.id) >= 0 : !!(R && (R.has ? R.has(w.id) : R[w.id]));
  }
  function isBuiltIn(id) { return Object.prototype.hasOwnProperty.call(seedJson, id); }

  /* ── load / save ── */
  async function load() {
    docExists = false;
    let fromStore = [];
    try {
      const snap = await docRef().get();
      if (snap.exists) {
        const data = snap.data() || {};
        const arr = Array.isArray(data.workflows) ? data.workflows : [];
        if (arr.length) {
          fromStore = arr.filter(w => w && w.id).map(fromDoc);
          docExists = true;
        }
      }
    } catch (err) {
      console.warn('[admin-workflows] read failed:', err && err.message);
    }
    const seeds = builtInSet();
    seedJson = {};
    seeds.forEach(w => { seedJson[w.id] = JSON.stringify(toPayload(w)); });
    const have = new Set(fromStore.map(w => w.id));
    // V4.153 — the built-ins the doc lacks, after the doc's own, marked.
    saved = fromStore.concat(seeds.filter(w => !have.has(w.id)).map(w => Object.assign(w, { _seedOnly: true })));
    wfs = clone(saved);
    if (!selId || !wfs.some(w => w.id === selId)) selId = wfs.length ? wfs[0].id : null;
  }

  function validate() {
    const problems = [];
    const ids = new Set();
    wfs.forEach(w => {
      if (!w.label.trim()) problems.push('A workflow has no name.');
      if (!w.id) problems.push('"' + w.label + '" has no id.');
      if (ids.has(w.id)) problems.push('Two workflows share the id "' + w.id + '".');
      ids.add(w.id);
    });
    return problems;
  }

  /* What Save writes: every workflow in rail order, except a built-in the
   * doc does not hold yet and nobody has changed. */
  function writable(w) {
    if (!w._seedOnly) return true;
    return !isBuiltIn(w.id) || JSON.stringify(toPayload(w)) !== seedJson[w.id];
  }
  function payloadList() { return wfs.filter(writable).map(toPayload); }

  async function save() {
    if (!isDirty()) return;
    const problems = validate();
    if (problems.length) { setStatus(problems[0], 'err'); return; }
    const btn = document.getElementById('awf-save');
    btn.disabled = true;
    setStatus('Saving…');
    try {
      const written = wfs.filter(writable);
      const payload = {
        workflows: written.map(toPayload),
        updatedAt: new Date(),
      };
      if (!docExists) payload.seededAt = new Date();
      await docRef().set(payload, { merge: true });
      docExists = docExists || written.length > 0;
      written.forEach(w => { delete w._seedOnly; });
      saved = clone(wfs);
      wfs = clone(saved);
      lastSavedAt = Date.now();
      if (window.toast && toast.success) toast.success('Default workflows saved — everyone sees the change on their next page load.');
      render();
    } catch (err) {
      console.error('[admin-workflows] save failed:', err);
      setStatus('Save failed: ' + (err && err.message), 'err');
      btn.disabled = false;
    }
  }

  function revert() {
    wfs = clone(saved);
    confirmDeleteId = null;
    addingNew = false;
    if (!wfs.some(w => w.id === selId)) selId = wfs.length ? wfs[0].id : null;
    render();
  }

  /* ── status ── */
  function setStatus(msg, kind) {
    const el = document.getElementById('awf-status');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'awf-status' + (kind ? ' awf-status--' + kind : '');
  }
  function refreshStatus() {
    const dirty = isDirty();
    const saveBtn = document.getElementById('awf-save');
    const revBtn = document.getElementById('awf-revert');
    if (saveBtn) saveBtn.disabled = !dirty;
    if (revBtn) revBtn.disabled = !dirty;
    if (dirty) {
      const changed = countChanges();
      setStatus(changed + ' unsaved change' + (changed === 1 ? '' : 's'), 'dirty');
    } else if (!docExists) {
      setStatus('Showing the built-in workflows. A workflow you change and save is kept for the lab; the rest follow the built-in versions.', 'info');
    } else if (lastSavedAt) {
      setStatus('Saved', 'ok');
    } else {
      setStatus('');
    }
    document.body.classList.toggle('awf-dirty', dirty);
  }
  function countChanges() {
    const a = new Map(saved.map(w => [w.id, JSON.stringify(toPayload(w))]));
    const b = new Map(wfs.map(w => [w.id, JSON.stringify(toPayload(w))]));
    let n = 0;
    b.forEach((v, id) => { if (!a.has(id) || a.get(id) !== v) n++; });
    a.forEach((v, id) => { if (!b.has(id)) n++; });
    if (!n && saved.map(w => w.id).join() !== wfs.map(w => w.id).join()) n = 1;   // reorder only
    return n;
  }

  /* ── render ── */
  function render() {
    renderRail();
    renderEditor();
    refreshStatus();
  }

  function renderRail() {
    const ol = document.getElementById('awf-rail');
    if (!ol) return;
    ol.innerHTML = '';
    wfs.forEach((w, i) => {
      const li = document.createElement('li');
      li.className = 'awf-item' + (w.id === selId ? ' is-selected' : '') + (w.enabled ? '' : ' is-disabled');
      li.dataset.id = w.id;
      li.draggable = true;
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.innerHTML =
        '<span class="awf-grip" title="Drag to reorder" aria-hidden="true">⋮⋮</span>' +
        '<span class="awf-item-icon">' + ICON.render(w.icon || 'rectangle-stack') + '</span>' +
        '<span class="awf-item-main">' +
        '  <span class="awf-item-label">' + esc(w.label || '(unnamed)') + (w.enabled ? '' : ' <span class="awf-badge">hidden</span>') +
        (isRetired(w) ? ' <span class="awf-badge awf-badge--warn" title="Retired: nobody sees it any more">retired</span>' : '') +
        (w._seedOnly ? ' <span class="awf-badge awf-badge--new" title="Built in and not in the lab\'s saved list: it follows the built-in version until you change it and save">built in</span>' : '') + '</span>' +
        '  <span class="awf-item-meta">' + railMeta(w) + '</span>' +
        '</span>' +
        '<span class="awf-item-move">' +
        '  <button type="button" class="awf-mini" data-move="-1" title="Move up" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>' + ICON.svg('chevron-up') + '</button>' +
        '  <button type="button" class="awf-mini" data-move="1" title="Move down" aria-label="Move down"' + (i === wfs.length - 1 ? ' disabled' : '') + '>' + ICON.svg('chevron-down') + '</button>' +
        '</span>';
      li.addEventListener('click', (e) => {
        const mv = e.target.closest('[data-move]');
        if (mv) { e.stopPropagation(); moveWorkflow(w.id, Number(mv.dataset.move)); return; }
        selectWorkflow(w.id);
      });
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectWorkflow(w.id); } });
      wireDrag(li, ol, 'awf-item', (fromId, toId, before) => reorder(wfs, fromId, toId, before, w0 => w0.id) && render());
      ol.appendChild(li);
    });
    if (!wfs.length) {
      ol.innerHTML = '<li class="awf-empty">No workflows yet.</li>';
    }
    renderRailAdd();
  }

  function railMeta(w) {
    const n = w.pageIds.length;
    let t = n + ' page' + (n === 1 ? '' : 's');
    if (groupNames(w.rows).length) {
      const tabs = layoutRows(w.rows).length;
      t += ' · ' + tabs + ' tab' + (tabs === 1 ? '' : 's');
    }
    return t;
  }

  function renderRailAdd() {
    const box = document.getElementById('awf-rail-add');
    if (!box) return;
    if (!addingNew) {
      box.innerHTML = '<button type="button" class="awf-add-btn" id="awf-add">' + ICON.svg('plus') + ' New workflow</button>';
      box.querySelector('#awf-add').addEventListener('click', () => { addingNew = true; renderRailAdd(); });
      return;
    }
    box.innerHTML =
      '<form class="awf-add-form" id="awf-add-form">' +
      '  <input type="text" id="awf-add-name" class="awf-input" placeholder="Workflow name" maxlength="60" autocomplete="off">' +
      '  <div class="awf-add-row"><button type="submit" class="btn btn-primary btn-sm">Create</button>' +
      '  <button type="button" class="btn btn-sm" id="awf-add-cancel">Cancel</button></div>' +
      '  <div class="awf-add-err" id="awf-add-err" hidden></div>' +
      '</form>';
    const form = box.querySelector('#awf-add-form');
    const input = box.querySelector('#awf-add-name');
    const err = box.querySelector('#awf-add-err');
    box.querySelector('#awf-add-cancel').addEventListener('click', () => { addingNew = false; renderRailAdd(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { err.textContent = 'Give it a name.'; err.hidden = false; input.focus(); return; }
      let id = slugify(name);
      if (!id) { err.textContent = 'The name needs letters or numbers.'; err.hidden = false; return; }
      let n = 2;
      while (wfs.some(w => w.id === id)) id = slugify(name) + '-' + (n++);
      wfs.push({ id, label: name, description: '', icon: 'rectangle-stack', landingPageId: '', pageIds: [], enabled: true, rows: [], extra: {} });
      addingNew = false;
      selId = id;
      render();
      const nameField = document.querySelector('#awf-editor [data-field="label"]');
      if (nameField) nameField.focus();
    });
    input.focus();
  }

  function selectWorkflow(id) {
    if (selId === id) return;
    selId = id;
    confirmDeleteId = null;
    pickerQuery = '';
    render();
  }

  function moveWorkflow(id, delta) {
    const i = wfs.findIndex(w => w.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= wfs.length) return;
    const [w] = wfs.splice(i, 1);
    wfs.splice(j, 0, w);
    render();
  }

  /* Generic reorder: move `fromId` before/after `toId` in `arr` keyed by keyFn. */
  function reorder(arr, fromId, toId, before, keyFn) {
    const from = arr.findIndex(x => keyFn(x) === fromId);
    let to = arr.findIndex(x => keyFn(x) === toId);
    if (from < 0 || to < 0 || from === to) return false;
    const [item] = arr.splice(from, 1);
    if (to > from) to -= 1;
    if (!before) to += 1;
    arr.splice(to, 0, item);
    return true;
  }

  /* HTML5 drag between siblings with the given class; vertical lists. An
   * element is known by data-key when it has one (a page row: a page may
   * have two rows), else by data-id (a workflow in the rail). */
  function dragKey(el) { return el.dataset.key || el.dataset.id; }
  let _dragId = null;
  function wireDrag(el, container, itemClass, onDrop) {
    el.addEventListener('dragstart', (e) => {
      _dragId = dragKey(el);
      el.classList.add('is-dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', _dragId); } catch (err) {} }
    });
    el.addEventListener('dragend', () => {
      _dragId = null;
      el.classList.remove('is-dragging');
      container.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
    });
    el.addEventListener('dragover', (e) => {
      if (!_dragId || _dragId === dragKey(el)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const before = (e.clientY - r.top) < r.height / 2;
      el.classList.toggle('drop-before', before);
      el.classList.toggle('drop-after', !before);
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
    el.addEventListener('drop', (e) => {
      if (!_dragId || _dragId === dragKey(el)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const before = (e.clientY - r.top) < r.height / 2;
      const from = _dragId;
      _dragId = null;
      onDrop(from, dragKey(el), before);
    });
  }

  /* ── editor ── */
  function renderEditor() {
    const root = document.getElementById('awf-editor');
    if (!root) return;
    const w = selected();
    if (!w) {
      root.innerHTML = '<div class="awf-blank">' + ICON.svg('rectangle-stack', { size: 'xl' }) + '<p>Pick a workflow on the left, or create one.</p></div>';
      return;
    }
    const pm = pageMap();
    root.innerHTML =
      '<div class="awf-ed-head">' +
      '  <button type="button" class="awf-icon-btn" id="awf-icon-btn" title="Change icon" aria-label="Change icon">' + ICON.render(w.icon || 'rectangle-stack') + '</button>' +
      '  <div class="awf-ed-fields">' +
      '    <input type="text" class="awf-input awf-input--title" data-field="label" value="' + esc(w.label) + '" placeholder="Workflow name" maxlength="60" aria-label="Name">' +
      '    <input type="text" class="awf-input" data-field="description" value="' + esc(w.description) + '" placeholder="One line on what this workflow is for (shown on Home and in the palette)" maxlength="200" aria-label="Description">' +
      '  </div>' +
      '  <label class="awf-switch" title="Hidden workflows stay saved but nobody sees them — draft here, enable when ready">' +
      '    <input type="checkbox" data-field="enabled"' + (w.enabled ? ' checked' : '') + '><span class="awf-switch-track"></span><span class="awf-switch-label">' + (w.enabled ? 'Visible to the lab' : 'Hidden') + '</span>' +
      '  </label>' +
      '</div>' +
      '<div class="awf-ed-id">' + edIdHtml(w, pm) + '</div>' +
      '<div id="awf-icon-pop" class="awf-icon-pop" hidden></div>' +

      '<h2 class="awf-h2">Preview <span class="awf-h2-sub">the tabs of this workflow\'s page</span></h2>' +
      '<div class="awf-preview" id="awf-preview"></div>' +

      '<div class="awf-cols">' +
      '  <section class="awf-col">' +
      '    <h2 class="awf-h2">Tabs in this workflow <span class="awf-h2-sub">drag or ▲▼ to set the order · pages with the same tab group share one tab · ★ marks the tab it opens on</span></h2>' +
      '    <ol class="awf-pages" id="awf-pages"></ol>' +
      '    <datalist id="awf-groups-dl"></datalist>' +
      '  </section>' +
      '  <section class="awf-col">' +
      '    <h2 class="awf-h2">Add pages</h2>' +
      '    <input type="search" class="awf-input" id="awf-picker-q" placeholder="Filter pages…" value="' + esc(pickerQuery) + '" aria-label="Filter pages">' +
      '    <div class="awf-picker" id="awf-picker"></div>' +
      '  </section>' +
      '</div>' +

      '<div class="awf-danger" id="awf-danger"></div>';

    root.querySelectorAll('[data-field]').forEach(inp => {
      inp.addEventListener('input', onField);
      inp.addEventListener('change', onField);
    });
    root.querySelector('#awf-icon-btn').addEventListener('click', toggleIconPop);
    const q = root.querySelector('#awf-picker-q');
    q.addEventListener('input', () => { pickerQuery = q.value; renderPicker(); });
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = document.querySelector('#awf-picker .awf-pick:not([hidden])');
        if (first) { e.preventDefault(); first.click(); }
      }
    });
    renderPreview();
    renderPages();
    renderPicker();
    renderDanger();
  }

  /* The id line under the name: id, pages, landing, and what the editor
   * keeps but does not edit (V4.151: a workflow whose page is another page,
   * an admin-only one). */
  function edIdHtml(w, pm) {
    const ex = w.extra || {};
    return 'id <code>' + esc(w.id) + '</code> · pages: <strong>' + w.pageIds.length + '</strong> · landing: <strong>' + esc(landingLabel(w, pm)) + '</strong>' +
      (ex.home ? ' · opens <code>' + esc(ex.home) + '</code>' : '') +
      (ex.gate === 'admin' ? ' · admins only' : (ex.gate ? ' · ' + esc(ex.gate) : ''));
  }

  function landingLabel(w, pm) {
    if (w.landingPageId && pm.get(w.landingPageId)) return pm.get(w.landingPageId).label;
    const first = w.pageIds.map(id => pm.get(id)).find(Boolean);
    return first ? first.label + ' (first page)' : '—';
  }

  function onField(e) {
    const w = selected(); if (!w) return;
    const f = e.target.dataset.field;
    if (f === 'enabled') {
      w.enabled = !!e.target.checked;
      const lab = e.target.parentElement.querySelector('.awf-switch-label');
      if (lab) lab.textContent = w.enabled ? 'Visible to the lab' : 'Hidden';
    } else {
      w[f] = e.target.value;
    }
    // Light refresh: rail labels, preview + status, without rebuilding the inputs.
    renderRail();
    renderPreview();
    refreshStatus();
  }

  /* Icon chooser: the 100 Heroicons as a grid with a filter, plus a free
   * field for an emoji. */
  function toggleIconPop() {
    const pop = document.getElementById('awf-icon-pop');
    if (!pop) return;
    if (!pop.hidden) { pop.hidden = true; return; }
    const w = selected(); if (!w) return;
    const names = (window.ICON && ICON.names) ? ICON.names() : [];
    pop.innerHTML =
      '<div class="awf-icon-pop-head">' +
      '  <input type="search" class="awf-input" id="awf-icon-q" placeholder="Filter icons…" aria-label="Filter icons">' +
      '  <input type="text" class="awf-input awf-icon-raw" id="awf-icon-raw" value="' + esc(w.icon) + '" placeholder="or type an icon name" aria-label="Icon value">' +
      '  <button type="button" class="btn btn-sm" id="awf-icon-close">Done</button>' +
      '</div>' +
      '<div class="awf-icon-grid" id="awf-icon-grid">' +
      names.map(n => '<button type="button" class="awf-icon-cell' + (n === w.icon ? ' is-on' : '') + '" data-icon="' + esc(n) + '" title="' + esc(n) + '">' + ICON.svg(n) + '</button>').join('') +
      '</div>';
    pop.hidden = false;
    const grid = pop.querySelector('#awf-icon-grid');
    grid.addEventListener('click', (e) => {
      const cell = e.target.closest('.awf-icon-cell');     // not [data-icon]: the svg inside carries it too
      if (!cell) return;
      setIcon(cell.dataset.icon);
      pop.querySelector('#awf-icon-raw').value = cell.dataset.icon;
      grid.querySelectorAll('.is-on').forEach(c => c.classList.remove('is-on'));
      cell.classList.add('is-on');
    });
    pop.querySelector('#awf-icon-q').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      grid.querySelectorAll('.awf-icon-cell').forEach(c => { c.hidden = !!q && c.dataset.icon.indexOf(q) < 0; });
    });
    pop.querySelector('#awf-icon-raw').addEventListener('input', (e) => setIcon(e.target.value.trim()));
    pop.querySelector('#awf-icon-close').addEventListener('click', () => { pop.hidden = true; });
    pop.querySelector('#awf-icon-q').focus();
  }
  function setIcon(v) {
    const w = selected(); if (!w) return;
    w.icon = v;
    const btn = document.getElementById('awf-icon-btn');
    if (btn) btn.innerHTML = ICON.render(w.icon || 'rectangle-stack');
    renderRail(); renderPreview(); refreshStatus();
  }

  /* The row the workflow opens on: the first row of the landing page,
   * else the first row. */
  function landingRowKey(w) {
    const r = (w.landingPageId && w.rows.find(x => x.id === w.landingPageId)) || w.rows[0];
    return r ? r._k : null;
  }
  function rowName(r, p) { return (r.label && r.label.trim()) || (p ? p.label : r.id); }

  /* V4.153 — the workflow page's tab bar: one tab per ungrouped row, one
   * per group (▾ and its count), the tab it opens on marked; each group's
   * sub-tabs on a line under the bar. */
  function renderPreview() {
    const el = document.getElementById('awf-preview');
    const w = selected();
    if (!el || !w) return;
    const pm = pageMap();
    const landK = landingRowKey(w);
    const tabs = layoutRows(w.rows);
    const tabHtml = tabs.map(t => {
      if (t.kind === 'page') {
        const p = pm.get(t.row.id);
        if (!p) return '<span class="awf-ptab awf-ptab--ghost" title="This page id is no longer in the nav">' + esc(t.row.id) + '</span>';
        return '<span class="awf-ptab' + (t.row._k === landK ? ' active' : '') + '">' + ICON.svg(t.row.icon || pageIcon(p)) +
          '<span class="awf-ptab-label">' + esc(rowName(t.row, p)) + '</span></span>';
      }
      const on = t.rows.some(r => r._k === landK);
      return '<span class="awf-ptab awf-ptab--group' + (on ? ' active' : '') + '">' + ICON.svg(t.icon || 'rectangle-stack') +
        '<span class="awf-ptab-label">' + esc(t.label) + '</span><span class="awf-ptab-n">▾ ' + t.rows.length + '</span></span>';
    }).join('');
    const subsHtml = tabs.filter(t => t.kind === 'group').map(t =>
      '<div class="awf-psubs"><span class="awf-psubs-label">' + esc(t.label) + '</span>' +
      t.rows.map(r => {
        const p = pm.get(r.id);
        return '<span class="awf-psub' + (r._k === landK ? ' active' : '') + (p ? '' : ' awf-ptab--ghost') + '">' +
          (p ? ICON.svg(r.icon || pageIcon(p)) : '') + '<span class="awf-ptab-label">' + esc(rowName(r, p)) + '</span></span>';
      }).join('') + '</div>').join('');
    el.innerHTML =
      '<div class="awf-tabs-preview" aria-hidden="true">' +
      '  <div class="awf-ptitle">' + ICON.render(w.icon || 'rectangle-stack') + '<span>' + esc(w.label || 'Workflow') + '</span></div>' +
      '  <div class="awf-ptabs">' + (tabHtml || '<span class="awf-ptab awf-ptab--ghost">No pages yet — add some on the right</span>') + '</div>' +
      subsHtml +
      '</div>' +
      (w.enabled ? '' : '<div class="awf-preview-note">' + ICON.svg('eye') + ' Hidden: nobody sees this workflow until you switch it on.</div>');
  }

  function renderGroupList(w) {
    const dl = document.getElementById('awf-groups-dl');
    if (dl) dl.innerHTML = groupNames(w.rows).map(g => '<option value="' + esc(g) + '"></option>').join('');
  }

  /* One row per tab row: the page, its own label when it has one (with the
   * page's name under it) and its params, a Tab group field, the landing
   * star, ▲▼ and ×. */
  function renderPages() {
    const ol = document.getElementById('awf-pages');
    const w = selected();
    if (!ol || !w) return;
    const pm = pageMap();
    ol.innerHTML = '';
    renderGroupList(w);
    if (!w.rows.length) {
      ol.innerHTML = '<li class="awf-empty">No pages yet. Add them from the list on the right — the first one you add becomes the landing page.</li>';
      return;
    }
    const landK = landingRowKey(w);
    w.rows.forEach((r, i) => {
      const p = pm.get(r.id);
      const li = document.createElement('li');
      li.className = 'awf-page' + (p ? '' : ' is-unknown') + (r.group ? ' is-grouped' : '');
      li.dataset.id = r.id;
      li.dataset.key = r._k;
      li.draggable = true;
      const isLanding = r._k === landK;
      const name = rowName(r, p);
      const sub = [];
      if (r.label && p && r.label !== p.label) sub.push(esc(p.label));
      if (p) sub.push(esc(p.group || '') + (p.gate ? ' · ' + esc(p.gate === 'admin' ? 'admins only' : 'lab members') : ''));
      li.innerHTML =
        '<span class="awf-grip" aria-hidden="true">⋮⋮</span>' +
        '<span class="awf-page-icon">' + ICON.svg(r.icon || pageIcon(p)) + '</span>' +
        '<span class="awf-page-main">' +
        '  <span class="awf-page-label">' + esc(name) + (p ? '' : ' <span class="awf-badge awf-badge--warn">not in the nav any more</span>') +
        (r.params ? ' <span class="awf-param" title="Opens the page with these settings">' + esc(paramsText(r.params)) + '</span>' : '') + '</span>' +
        '  <span class="awf-page-group">' + sub.join(' · ') + '</span>' +
        '</span>' +
        '<input type="text" class="awf-input awf-group-in" data-group-for="' + esc(r._k) + '" list="awf-groups-dl" value="' + esc(r.group || '') + '"' +
        ' placeholder="Tab group" maxlength="40" aria-label="Tab group for ' + esc(name) + '" title="Pages with the same tab group share one tab, with a sub-tab each">' +
        '<label class="awf-landing' + (isLanding ? ' is-on' : '') + '" title="Open this tab first when the workflow starts">' +
        '  <input type="radio" name="awf-landing" value="' + esc(r._k) + '"' + (isLanding ? ' checked' : '') + '>' + ICON.svg('star', { variant: isLanding ? 'solid' : 'outline' }) + '<span>landing</span>' +
        '</label>' +
        '<span class="awf-item-move">' +
        '  <button type="button" class="awf-mini" data-move="-1" title="Move up" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>' + ICON.svg('chevron-up') + '</button>' +
        '  <button type="button" class="awf-mini" data-move="1" title="Move down" aria-label="Move down"' + (i === w.rows.length - 1 ? ' disabled' : '') + '>' + ICON.svg('chevron-down') + '</button>' +
        '</span>' +
        '<button type="button" class="awf-mini awf-remove" data-remove="1" title="Remove from this workflow" aria-label="Remove ' + esc(name) + '">' + ICON.svg('x-mark') + '</button>';
      li.addEventListener('click', (e) => {
        const mv = e.target.closest('[data-move]');
        if (mv) { movePage(r._k, Number(mv.dataset.move)); return; }
        if (e.target.closest('[data-remove]')) { removePage(r._k); return; }
      });
      // A row drags by its body, not from the group field (text selection) or its buttons.
      li.addEventListener('mousedown', (e) => { li.draggable = !e.target.closest('input, button, label'); });
      li.querySelector('input[type="radio"]').addEventListener('change', () => { w.landingPageId = r.id; afterPagesChange(); });
      const gi = li.querySelector('.awf-group-in');
      gi.addEventListener('input', () => {
        r.group = gi.value;
        li.classList.toggle('is-grouped', !!gi.value.trim());
        renderPreview(); renderRail(); refreshStatus();
      });
      // On leaving the field: trim, and offer the name to the other rows (no re-render: focus may be moving to one).
      gi.addEventListener('change', () => { r.group = gi.value.trim(); gi.value = r.group; renderGroupList(w); });
      wireDrag(li, ol, 'awf-page', (fromK, toK, before) => reorder(w.rows, fromK, toK, before, x => x._k) && afterPagesChange());
      ol.appendChild(li);
    });
  }
  function movePage(k, delta) {
    const w = selected(); if (!w) return;
    const i = w.rows.findIndex(r => r._k === k), j = i + delta;
    if (i < 0 || j < 0 || j >= w.rows.length) return;
    const [r] = w.rows.splice(i, 1);
    w.rows.splice(j, 0, r);
    afterPagesChange();
  }
  /* Remove one row; the page leaves pageIds (and the landing) when no other row names it. */
  function removePage(k) {
    const w = selected(); if (!w) return;
    w.rows = w.rows.filter(r => r._k !== k);
    syncIds(w);
    afterPagesChange();
  }
  function addPage(id) {
    const w = selected(); if (!w) return;
    if (w.pageIds.indexOf(id) >= 0) return;
    w.rows.push({ _k: newKey(), id: id });
    syncIds(w);
    afterPagesChange();
    const q = document.getElementById('awf-picker-q');
    if (q) q.focus();
  }
  function afterPagesChange() {
    const w = selected();
    if (w) syncIds(w);
    renderPages(); renderPicker(); renderPreview(); renderRail(); refreshStatus();
    const idEl = document.querySelector('.awf-ed-id');
    if (idEl && w) idEl.innerHTML = edIdHtml(w, pageMap());
  }

  function renderPicker() {
    const box = document.getElementById('awf-picker');
    const w = selected();
    if (!box || !w) return;
    const inWf = new Set(w.pageIds);
    const q = pickerQuery.trim().toLowerCase();
    const groups = [];
    const byGroup = new Map();
    // Precise typing wins: when any page NAME (or group) contains the query,
    // show only those; otherwise fall back to pages whose blurb mentions it
    // ("receipts" finds Travel). Enter adds the first row, so this ordering
    // is what makes Enter predictable.
    const candidates = pageList().filter(p => p.id !== 'dashboard' && p.id !== 'split-view' && !inWf.has(p.id));
    let shown = candidates;
    if (q) {
      const byName = candidates.filter(p => (p.label + ' ' + (p.group || '')).toLowerCase().indexOf(q) >= 0);
      shown = byName.length ? byName : candidates.filter(p => (p.desc || '').toLowerCase().indexOf(q) >= 0);
    }
    shown.forEach(p => {
      const g = p.group || 'Other';
      if (!byGroup.has(g)) { byGroup.set(g, []); groups.push(g); }
      byGroup.get(g).push(p);
    });
    if (!groups.length) {
      box.innerHTML = '<div class="awf-empty">' + (q ? 'No page matches “' + esc(q) + '”.' : 'Every page is already in this workflow.') + '</div>';
      return;
    }
    box.innerHTML = groups.map(g =>
      '<div class="awf-pick-group">' + esc(g) + '</div>' +
      byGroup.get(g).map(p =>
        '<button type="button" class="awf-pick" data-id="' + esc(p.id) + '" title="' + esc(p.desc || '') + '">' +
        '<span class="awf-page-icon">' + ICON.svg(pageIcon(p)) + '</span>' +
        '<span class="awf-pick-label">' + esc(p.label) + (p.gate === 'admin' ? ' <span class="awf-badge">admin</span>' : '') + '</span>' +
        '<span class="awf-pick-add">' + ICON.svg('plus') + '</span>' +
        '</button>').join('')
    ).join('');
    box.querySelectorAll('.awf-pick').forEach(b => b.addEventListener('click', () => addPage(b.dataset.id)));
  }

  function renderDanger() {
    const box = document.getElementById('awf-danger');
    const w = selected();
    if (!box || !w) return;
    if (confirmDeleteId === w.id) {
      box.innerHTML =
        '<div class="awf-confirm">' +
        '  <span>' + ICON.svg('exclamation-triangle') + ' Delete <strong>' + esc(w.label || w.id) + '</strong> for everyone? It disappears from the Workflows menu and Home when you save. Members\' own saved workflows are not affected.</span>' +
        '  <button type="button" class="btn btn-danger btn-sm" id="awf-del-yes">Delete</button>' +
        '  <button type="button" class="btn btn-sm" id="awf-del-no">Keep it</button>' +
        '</div>';
      box.querySelector('#awf-del-yes').addEventListener('click', () => {
        wfs = wfs.filter(x => x.id !== w.id);
        confirmDeleteId = null;
        selId = wfs.length ? wfs[0].id : null;
        render();
      });
      box.querySelector('#awf-del-no').addEventListener('click', () => { confirmDeleteId = null; renderDanger(); });
      return;
    }
    // V4.153 — a built-in comes back from the code when it leaves the doc
    // (nav.js merges the seeds), so it is hidden, not deleted. A retired
    // one is out of every list already: deleting it just tidies the doc.
    if (isBuiltIn(w.id) && !isRetired(w)) {
      box.innerHTML = '<p class="awf-builtin-note">' + ICON.svg('information-circle') + ' A built-in workflow can’t be deleted — it would come back. Switch it to <strong>Hidden</strong> above to take it away from the lab.</p>';
      return;
    }
    box.innerHTML = '<button type="button" class="awf-del-link" id="awf-del">' + ICON.svg('trash') + ' Delete this workflow…</button>';
    box.querySelector('#awf-del').addEventListener('click', () => { confirmDeleteId = w.id; renderDanger(); });
  }

  /* ── boot ── */
  async function boot() {
    if (typeof firebridge === 'undefined') return;
    const gate = await firebridge.gateAdmin('edit the default workflows');
    if (!gate || !gate.allowed) return;
    const gateEl = document.getElementById('awf-gate');
    const root = document.getElementById('awf-root');
    await load();
    if (gateEl) gateEl.hidden = true;
    if (root) root.hidden = false;
    render();
    document.getElementById('awf-save').addEventListener('click', save);
    document.getElementById('awf-revert').addEventListener('click', revert);
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); }
    });
    window.addEventListener('beforeunload', (e) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  window.ADMIN_WORKFLOWS = {
    working: () => wfs,
    saved: () => saved,
    select: (id) => { selectWorkflow(id); },
    reload: async () => { await load(); render(); },
    isDirty: isDirty,
    payload: payloadList,                 // V4.153 — what Save would write
    rows: { cleanRow: cleanRow, docRows: docRows, fromDoc: fromDoc, toPayload: toPayload, layoutRows: layoutRows },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
