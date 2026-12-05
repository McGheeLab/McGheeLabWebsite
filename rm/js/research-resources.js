/* research-resources.js — V4.148: a specialty card's protocols, equipment and tools (Lab Management phase 4).
 * ============================================================================
 * Plan: CodeLog/ClaudesPlan/V4.148_lab_card_resources.md.
 *
 * A specialty is a capability of the lab, so its card lists what the capability runs on:
 *   - protocols        researchFoci/{id}.links.protocol_ids[]   → protocols/{id}
 *   - instruments      researchFoci/{id}.links.equipment_ids[]  → equipment/{id} (the bookable ones)
 *   - major equipment  researchFoci/{id}.links.inventory_ids[]  → inventory/{id} (kind item; category equipment or
 *                                                                   unit price ≥ $5,000, as the Facilities doc uses)
 *   - tools            items/{id}.research_card_ids[] contains the card id. The link lives on the ITEM because an
 *                      item's id is slugify(title) and changes when it is renamed; the card's id never does.
 *
 * window.RESEARCH_RESOURCES = {
 *   sectionHtml(card, canEdit)  the sidebar section, drawn synchronously (research.js renderDetail)
 *   hydrate(root, card)         fills it: one get per linked doc, one items query
 *   openEditor(card, onDone)    the admin's picker; one card update + one update per tool whose tick changed
 *   TOOL_TYPES()                the items types that count as tools
 * }
 * Reads go straight to Firestore (research-data.js does the same for cards); only the protocols list uses its api
 * route (cached). Nothing listens.
 * ============================================================================ */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function svg(n) { return (window.ICON && ICON.svg) ? ICON.svg(n) : ''; }
  function db() { return firebridge.db(); }
  function ids(a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string' && x; }) : []; }
  function byTitle(a, b) { return String(a.label || '').localeCompare(String(b.label || ''), undefined, { sensitivity: 'base' }); }

  /* The items types that are tools: the research category's types, less papers and grants (the Tools tab's own
   * filter, projects.js _typesForPage). util.js's ITEM_TYPES when the page has it. */
  function TOOL_TYPES() {
    if (typeof ITEM_TYPES !== 'undefined' && ITEM_TYPES) {
      var t = Object.keys(ITEM_TYPES).filter(function (k) {
        return ITEM_TYPES[k].category === 'research' && k !== 'paper' && k !== 'grant';
      });
      if (t.length) return t.slice(0, 10);   // Firestore's `in` takes at most 10 (30 today; 10 is safe)
    }
    return ['research_project', 'lab_tool', 'utility_tool'];
  }
  function typeLabel(t) {
    return (typeof ITEM_TYPES !== 'undefined' && ITEM_TYPES[t] && ITEM_TYPES[t].label) || String(t || '').replace(/_/g, ' ');
  }
  function isMajorInventory(x) {
    return x && (x.kind || 'item') === 'item' && (x.category === 'equipment' || Number(x.unit_price || 0) >= 5000);
  }

  /* ── reading ──────────────────────────────────────────────────── */

  async function getMany(coll, list) {
    return Promise.all(ids(list).map(function (id) {
      return db().collection(coll).doc(id).get().then(function (s) {
        return s.exists ? Object.assign({ id: id }, s.data()) : { id: id, _missing: true };
      }, function () { return { id: id, _denied: true }; });
    }));
  }
  async function toolsFor(cardId) {
    try {
      var snap = await db().collection('items').where('research_card_ids', 'array-contains', cardId).get();
      return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    } catch (e) { return null; }
  }

  /* ── the sidebar section ──────────────────────────────────────── */

  function sectionHtml(f, canEdit) {
    if (!f || f.level !== 'specialty') return '';
    return '<section class="rf-sec rr-sec" data-rr-sec="' + esc(f.id) + '">' +
      '<div class="rf-sec-head"><h2>Protocols, equipment &amp; tools</h2>' +
        (canEdit ? '<button class="rf-btn rf-btn-sm" data-act="edit-resources" title="Choose what this specialty runs on">' +
          svg('pencil') + '</button>' : '') +
      '</div>' +
      '<div data-rr-body><p class="rf-empty-sm">Loading…</p></div>' +
    '</section>';
  }

  function rowHtml(href, icon, label, note, warn) {
    return '<li class="rr-item">' + svg(icon) + ' ' +
      (href ? '<a href="' + esc(href) + '">' + esc(label) + '</a>' : '<span>' + esc(label) + '</span>') +
      (note ? ' <span class="rr-note' + (warn ? ' rr-warn' : '') + '">' + esc(note) + '</span>' : '') + '</li>';
  }
  function gone(x) { return x._denied ? 'not open to you' : 'deleted'; }

  function groupsHtml(protocols, equipment, inventory, tools) {
    var out = '';
    var p = protocols.map(function (x) {
      if (x._missing || x._denied) return rowHtml('', 'clipboard-document-list', x.id, gone(x), true);
      var st = x.status && x.status !== 'published' ? x.status : '';
      return rowHtml('/rm/pages/protocols.html?protocol=' + encodeURIComponent(x.id), 'clipboard-document-list', x.title || x.id, st, st === 'archived');
    });
    var e = equipment.map(function (x) {
      if (x._missing || x._denied) return rowHtml('', 'microscope', x.id, gone(x), true);
      var st = x.status && x.status !== 'available' ? x.status : '';
      return rowHtml('/rm/pages/equipment.html', 'microscope', x.name || x.id, [x.location, st].filter(Boolean).join(' · '), !!st);
    }).concat(inventory.map(function (x) {
      if (x._missing || x._denied) return rowHtml('', 'cube', x.id, gone(x), true);
      return rowHtml('/rm/pages/inventory.html?item=' + encodeURIComponent(x.id), 'cube', x.name || x.id, x.vendor || '');
    }));
    var t = tools === null ? ['<li class="rr-item rr-note">The tools could not be read.</li>'] : tools.map(function (x) {
      return rowHtml('/rm/pages/research.html?tab=tools&item=' + encodeURIComponent(x.id), 'wrench-screwdriver',
        x.title || x.name || x.id, typeLabel(x.type));
    });
    [['Protocols', p], ['Equipment', e], ['Tools', t]].forEach(function (g) {
      if (!g[1].length) return;
      out += '<div class="rr-group"><h4>' + g[0] + '</h4><ul class="rr-list">' + g[1].join('') + '</ul></div>';
    });
    return out;
  }

  async function hydrate(root, f) {
    var sec = root && root.querySelector('[data-rr-sec]');
    if (!sec || !f) return;
    var L = f.links || {};
    var got = await Promise.all([getMany('protocols', L.protocol_ids), getMany('equipment', L.equipment_ids),
      getMany('inventory', L.inventory_ids), toolsFor(f.id)]);
    if (!sec.isConnected) return;
    var html = groupsHtml(got[0], got[1], got[2], got[3]);
    var canEdit = !!sec.querySelector('[data-act="edit-resources"]');
    if (!html && !canEdit) { sec.remove(); return; }
    sec.querySelector('[data-rr-body]').innerHTML = html ||
      '<p class="rf-empty-sm">Nothing linked yet: the protocols, instruments and tools this specialty runs on.</p>';
  }

  /* ── the editor ───────────────────────────────────────────────── */

  async function loadChoices() {
    var safe = function (p, fb) { return p.then(function (x) { return x; }, function () { return fb; }); };
    var got = await Promise.all([
      safe(api.load('protocols/list.json').then(function (d) { return (d && d.protocols) || []; }), null),
      safe(db().collection('equipment').get().then(function (s) { return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); }), null),
      safe(db().collection('inventory').where('category', '==', 'equipment').get(), null),
      safe(db().collection('inventory').where('unit_price', '>=', 5000).get(), null),
      safe(db().collection('items').where('type', 'in', TOOL_TYPES()).get(), null),
    ]);
    var inv = null;
    if (got[2] || got[3]) {
      var seen = {}; inv = [];
      [got[2], got[3]].forEach(function (s) {
        (s ? s.docs : []).forEach(function (d) {
          if (seen[d.id]) return; seen[d.id] = 1;
          var x = Object.assign({ id: d.id }, d.data());
          if (isMajorInventory(x)) inv.push(x);
        });
      });
    }
    return {
      protocols: got[0], equipment: got[1], inventory: inv,
      tools: got[4] ? got[4].docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }) : null,
    };
  }

  /* The rows of one group: what can be ticked, the linked ones first. Retired / archived things are offered only
   * while they are still linked, so they can be unticked. */
  function choiceRows(kind, list, on, f) {
    if (list === null) return '<p class="rf-empty-sm">Could not be read.</p>';
    var rows = list.map(function (x) {
      var label = x.title || x.name || x.id, note = '', hide = false;
      if (kind === 'protocol') { note = x.status && x.status !== 'published' ? x.status : ''; hide = x.status === 'archived'; }
      if (kind === 'equipment') { note = [x.location, x.status && x.status !== 'available' ? x.status : ''].filter(Boolean).join(' · '); hide = x.status === 'retired'; }
      if (kind === 'inventory') { note = [x.vendor, x.unit_price ? '$' + Math.round(Number(x.unit_price)).toLocaleString('en-US') : ''].filter(Boolean).join(' · '); }
      if (kind === 'tool') { note = typeLabel(x.type); }
      var checked = on.indexOf(x.id) !== -1;
      return { id: x.id, label: label, note: note, checked: checked, hide: hide && !checked };
    }).filter(function (r) { return !r.hide; });
    // A linked id the list no longer has (deleted, or unreadable) stays tickable so it can be removed.
    on.forEach(function (id) {
      if (!rows.some(function (r) { return r.id === id; })) rows.push({ id: id, label: id, note: 'not found', checked: true });
    });
    rows.sort(function (a, b) { return (a.checked === b.checked) ? byTitle(a, b) : (a.checked ? -1 : 1); });
    if (!rows.length) return '<p class="rf-empty-sm">None in the lab yet.</p>';
    return rows.map(function (r) {
      return '<label class="rf-check" data-rr-row="' + esc((r.label + ' ' + r.note).toLowerCase()) + '">' +
        '<input type="checkbox" data-rr-kind="' + kind + '" value="' + esc(r.id) + '"' + (r.checked ? ' checked' : '') + '> ' +
        esc(r.label) + (r.note ? ' <span class="rr-note">' + esc(r.note) + '</span>' : '') + '</label>';
    }).join('');
  }

  async function openEditor(f, onDone) {
    var RD = window.RESEARCH_DATA;
    var m = RD.modal({ title: 'Protocols, equipment & tools — ' + (f.title || f.id), wide: true });
    m.body.innerHTML = '<p class="rf-empty-sm">Loading…</p>';
    var c = await loadChoices();
    var L = f.links || {};
    var toolsBefore = (c.tools || []).filter(function (x) { return ids(x.research_card_ids).indexOf(f.id) !== -1; })
      .map(function (x) { return x.id; });
    m.body.innerHTML =
      '<p class="rr-intro">Tick what this specialty runs on. Its card lists them for everyone in the lab, and the ' +
        'Facilities document can group equipment by specialty.</p>' +
      '<input type="search" class="rr-filter" data-rr-filter placeholder="Filter by name" aria-label="Filter">' +
      '<section class="rf-link-sec"><h3>' + svg('clipboard-document-list') + ' Protocols</h3><div class="rr-choices">' +
        choiceRows('protocol', c.protocols, ids(L.protocol_ids), f) + '</div></section>' +
      '<section class="rf-link-sec"><h3>' + svg('microscope') + ' Bookable instruments</h3><div class="rr-choices">' +
        choiceRows('equipment', c.equipment, ids(L.equipment_ids), f) + '</div></section>' +
      '<section class="rf-link-sec"><h3>' + svg('cube') + ' Major equipment (inventory)</h3><div class="rr-choices">' +
        choiceRows('inventory', c.inventory, ids(L.inventory_ids), f) + '</div></section>' +
      '<section class="rf-link-sec"><h3>' + svg('wrench-screwdriver') + ' Tools and projects</h3><div class="rr-choices">' +
        choiceRows('tool', c.tools, toolsBefore, f) + '</div></section>' +
      '<div class="rf-modal-actions"><span class="rf-modal-err" hidden></span>' +
        '<button type="button" class="rf-btn" data-act="cancel">Cancel</button>' +
        '<button type="button" class="rf-btn rf-btn-primary" data-act="save">Save</button>' +
      '</div>';

    m.body.querySelector('[data-rr-filter]').addEventListener('input', function (e) {
      var q = e.target.value.trim().toLowerCase();
      m.body.querySelectorAll('[data-rr-row]').forEach(function (r) {
        r.hidden = !!q && r.getAttribute('data-rr-row').indexOf(q) === -1;
      });
    });
    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.getAttribute('data-act') === 'cancel') m.close();
      if (b.getAttribute('data-act') === 'save') save(b);
    });

    function ticked(kind) {
      return Array.prototype.map.call(m.body.querySelectorAll('[data-rr-kind="' + kind + '"]:checked'), function (i) { return i.value; });
    }
    async function save(btn) {
      var err = m.body.querySelector('.rf-modal-err');
      btn.disabled = true; err.hidden = true;
      var patch = {};
      // A group that could not be read is not written: its old links stay as they were.
      if (c.protocols !== null) patch['links.protocol_ids'] = ticked('protocol');
      if (c.equipment !== null) patch['links.equipment_ids'] = ticked('equipment');
      if (c.inventory !== null) patch['links.inventory_ids'] = ticked('inventory');
      var toolsAfter = c.tools !== null ? ticked('tool') : toolsBefore;
      var add = toolsAfter.filter(function (id) { return toolsBefore.indexOf(id) === -1; });
      var drop = toolsBefore.filter(function (id) { return toolsAfter.indexOf(id) === -1; });
      try {
        if (Object.keys(patch).length) await RD.update(f.id, patch);
        var FV = firebase.firestore.FieldValue, failed = [];
        await Promise.all(add.map(function (id) { return [id, FV.arrayUnion(f.id)]; }).concat(drop.map(function (id) { return [id, FV.arrayRemove(f.id)]; }))
          .map(function (w) {
            return db().collection('items').doc(w[0]).update({ research_card_ids: w[1], updatedAt: FV.serverTimestamp() })
              .catch(function () { failed.push(w[0]); });
          }));
        // util.js's `api` is a lexical global, not a window property.
        if ((add.length || drop.length) && typeof api !== 'undefined' && api.invalidate) { try { api.invalidate('items.json'); } catch (e) { /* none */ } }
        if (failed.length) {
          err.textContent = 'Saved, except the tools ' + failed.join(', ') + ' (not changed).';
          err.hidden = false; btn.disabled = false;
          if (onDone) onDone();
          return;
        }
        m.close();
        if (typeof toast === 'function') toast('success', 'Saved.');
        if (onDone) onDone();
      } catch (e) {
        err.textContent = (e && e.message) || 'Could not save.'; err.hidden = false; btn.disabled = false;
      }
    }
  }

  window.RESEARCH_RESOURCES = {
    sectionHtml: sectionHtml, hydrate: hydrate, openEditor: openEditor,
    TOOL_TYPES: TOOL_TYPES, isMajorInventory: isMajorInventory,
  };
})();
