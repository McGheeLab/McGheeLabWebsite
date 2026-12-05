/* cv-lab-pull.js — V4.148: "From Lab Management" in the CV editor (Lab Management phase 4, CV sync).
 * ============================================================================
 * Plan: CodeLog/ClaudesPlan/V4.148_lab_card_resources.md.
 *
 * Pull, never push: cvData/{uid} is its owner's alone (the rule), so this dialog only offers; the owner ticks and
 * adds, and the editor's own save path writes (ctx.save = cv-editor.js savePayload). It lists what Lab Management
 * knows and the CV does not:
 *   - Grants: approved grant cards (researchFoci, level grant) that are awarded or completed and that you are on
 *     (member_uids, member_effort, or the card's creator). Role: member_roles[you] when it is one of the CV's roles,
 *     else PI for the card's creator, else Collaborator. Already on the CV = same award number, or the same title.
 *   - Published manuscripts: papers/{id} with you in authorUids and status published (library entries skipped).
 *     The journal is the paper's target journal; the authors are the lab members on it, in its order. Papers carry
 *     no year or DOI, so a row says what is left to fill in. Already on the CV = CVImport.findDuplicates (title).
 * Reads, only when opened: one researchFoci query, one papers query, projects/papers.json and lab/users.json (both
 * on the adapter's cache).
 *
 * Usage (cv-editor.js):  CV_LAB_PULL.open({ getDoc, save, uid, onDone })
 * ============================================================================ */
var CV_LAB_PULL = (function () {
  'use strict';

  var CV_ROLES = ['PI', 'Co-PI', 'Co-I', 'Collaborator', 'Consultant'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }

  /* ── pure parts (tested in node: scripts/tests/cv-lab-pull.test.mjs) ── */

  function approved(c) { var st = c && c.approval && c.approval.status; return !st || st === 'approved'; }
  function isOn(c, uid) {
    return !!uid && ((c.member_uids || []).indexOf(uid) !== -1 || c.created_by === uid ||
      Object.prototype.hasOwnProperty.call(c.member_effort || {}, uid));
  }
  function wantedGrant(c, uid) {
    return c && c.level === 'grant' && approved(c) && (c.status === 'awarded' || c.status === 'completed') && isOn(c, uid);
  }
  function roleFor(c, uid) {
    var raw = (c.member_roles || {})[uid];
    if (raw) {
      var hit = CV_ROLES.filter(function (r) { return norm(r) === norm(raw); })[0];
      if (hit) return hit;
    }
    return c.created_by === uid ? 'PI' : 'Collaborator';
  }
  function grantEntry(c, uid, newId) {
    var gm = c.grant_meta || {};
    var e = {
      title: c.title || '',
      agency: [gm.agency, gm.mechanism].filter(Boolean).join(' '),
      role: roleFor(c, uid),
      status: c.status === 'completed' ? 'Completed' : 'Active',
      grant_id: gm.award_number || '',
      description: c.one_liner || '',
    };
    if (typeof gm.amount_total === 'number' && isFinite(gm.amount_total)) e.amount = gm.amount_total;
    if (/^\d{4}-\d{2}-\d{2}$/.test(gm.period_start || '')) e.start_date = gm.period_start;
    if (/^\d{4}-\d{2}-\d{2}$/.test(gm.period_end || '')) e.end_date = gm.period_end;
    if (newId) e._id = newId();
    return e;
  }
  function grantOnCv(entry, doc) {
    return ((doc && doc.grants) || []).some(function (g) {
      if (entry.grant_id && g.grant_id && norm(entry.grant_id) === norm(g.grant_id)) return true;
      return norm(entry.title).length >= 4 && norm(entry.title) === norm(g.title);
    });
  }
  /* "Ana María Ruiz" → "Ruiz AM" (the CV's author style). */
  function cvName(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '';
    var family = parts.pop();
    return family + (parts.length ? ' ' + parts.map(function (w) { return w[0].toUpperCase(); }).join('') : '');
  }
  function paperEntry(paper, project, names, newId) {
    var pr = project || {};
    var order = [pr.lead_author_uid, pr.co_first_author_uid].concat(pr.coauthor_uids || [], paper.authorUids || []);
    var seen = {}, authors = [];
    order.forEach(function (u) {
      if (!u || seen[u]) return; seen[u] = 1;
      if (names[u]) authors.push(cvName(names[u]));
    });
    var e = { title: paper.title || pr.title || '', authors: authors.join(', '), journal: pr.target_journal || '', year: '', doi: '', status: 'Published' };
    var y = String(pr.published_at || paper.published_at || '').slice(0, 4);
    if (/^\d{4}$/.test(y)) e.year = y;
    if (newId) e._id = newId();
    return e;
  }
  function missing(entry, kind) {
    var need = kind === 'grant' ? ['agency'] : ['journal', 'year'];
    return need.filter(function (k) { return !entry[k]; });
  }
  function paperOnCv(entry, doc) {
    if (typeof CVImport !== 'undefined' && CVImport.findDuplicates) return CVImport.findDuplicates({ title: entry.title }, doc).length > 0;
    return ((doc && doc.journals) || []).some(function (j) { return norm(j.title) === norm(entry.title); });
  }

  /* ── the dialog ── */

  async function load(uid) {
    var db = firebridge.db();
    var got = await Promise.all([
      db.collection('researchFoci').where('level', '==', 'grant').get().then(function (s) {
        return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      }, function () { return null; }),
      db.collection('papers').where('authorUids', 'array-contains', uid).get().then(function (s) {
        return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      }, function () { return null; }),
      api.load('projects/papers.json').then(function (d) { return (d && d.papers) || []; }, function () { return []; }),
      api.load('lab/users.json').then(function (d) { return (d && d.users) || []; }, function () { return []; }),
    ]);
    var projects = {}; got[2].forEach(function (p) { if (p && p.id) projects[p.id] = p; });
    var names = {}; got[3].forEach(function (u) { if (u && u.id) names[u.id] = u.name || u.displayName || ''; });
    return {
      grants: got[0] === null ? null : got[0].filter(function (c) { return wantedGrant(c, uid); }),
      papers: got[1] === null ? null : got[1].filter(function (p) { return p.is_library_entry !== true && p.status === 'published'; }),
      projects: projects, names: names,
    };
  }

  function open(ctx) {
    if (typeof firebridge === 'undefined' || !firebridge.getUser || !firebridge.getUser()) {
      if (typeof TOAST !== 'undefined') TOAST.warn('Not signed in', { detail: 'Sign in from Settings to use this.' });
      return;
    }
    var uid = ctx.uid || firebridge.getUser().uid;
    var newId = (typeof cvUid === 'function') ? cvUid : function () { return Math.random().toString(36).slice(2, 9); };
    var back = document.createElement('div');
    back.className = 'cvlm-back';
    back.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:200;display:flex;align-items:flex-start;justify-content:center;padding:30px 12px;overflow-y:auto';
    var panel = document.createElement('div');
    panel.className = 'cve-dialog-panel';
    panel.setAttribute('data-cvlm', '');
    panel.style.cssText = 'background:var(--surface,#fff);color:var(--text,#111);border-radius:10px;max-width:820px;width:100%;padding:18px 20px;box-shadow:0 20px 40px rgba(0,0,0,.25)';
    panel.innerHTML =
      '<h3 style="margin:0 0 8px;font-size:15px">' + ICON.svg('compass') + ' From Lab Management</h3>' +
      '<p style="margin:0 0 10px;font-size:13px;color:var(--text-muted,#374151)">Awarded grants and published manuscripts you are on in Lab Management that this CV does not list yet. Tick what to add; you can edit each entry afterwards.</p>' +
      '<div data-cvlm-status style="font-size:12px;color:var(--text-muted,#6b7280);margin-bottom:8px">Loading…</div>' +
      '<div data-cvlm-rows></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;padding-top:10px;border-top:1px solid var(--border,#f1f5f9);justify-content:flex-end">' +
        '<button class="btn" data-cvlm-close>Close</button>' +
        '<button class="btn btn-primary" data-cvlm-add disabled>Add selected</button>' +
      '</div>';
    back.appendChild(panel);
    document.body.appendChild(back);
    var close = function () { if (back.parentNode) back.parentNode.removeChild(back); };
    if (typeof safeCloseOnBackdrop === 'function') safeCloseOnBackdrop(back, panel, close);
    panel.querySelector('[data-cvlm-close]').addEventListener('click', close);
    var statusEl = panel.querySelector('[data-cvlm-status]');
    var rowsEl = panel.querySelector('[data-cvlm-rows]');
    var addBtn = panel.querySelector('[data-cvlm-add]');
    var rows = [];

    function rowHtml(r, i) {
      var miss = missing(r.entry, r.kind);
      var sub = r.kind === 'grant'
        ? [r.entry.agency, r.entry.role, r.entry.status, r.entry.grant_id].filter(Boolean).join(' · ')
        : [r.entry.authors, r.entry.journal, r.entry.year].filter(Boolean).join(' · ');
      return '<label data-cvlm-row="' + r.kind + '" style="display:flex;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border,#f1f5f9);align-items:flex-start;cursor:pointer">' +
        '<input type="checkbox" data-cvlm-i="' + i + '"' + (r.checked ? ' checked' : '') + ' style="margin-top:3px">' +
        '<span style="flex:1;min-width:0"><span style="font-size:13px">' + esc(r.entry.title || '(untitled)') +
          (r.onCv ? ' <span style="color:#dc2626;font-size:11px">[already on CV]</span>' : '') + '</span>' +
          '<span style="display:block;font-size:11px;color:var(--text-muted,#6b7280)">' + esc(sub) +
          (miss.length ? ' · <em>' + esc(miss.join(' and ')) + ' to fill in</em>' : '') + '</span></span></label>';
    }
    function render() {
      var g = rows.filter(function (r) { return r.kind === 'grant'; }), p = rows.filter(function (r) { return r.kind === 'paper'; });
      var block = function (title, list, none) {
        return '<h4 style="margin:10px 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.03em;color:var(--text-muted,#6b7280)">' + title + '</h4>' +
          (list.length ? '<div style="border:1px solid var(--border,#e5e7eb);border-radius:6px">' + list.map(function (r) { return rowHtml(r, rows.indexOf(r)); }).join('') + '</div>'
            : '<p style="margin:0;font-size:13px;color:var(--text-muted,#6b7280)">' + none + '</p>');
      };
      rowsEl.innerHTML = block('Grants', g, state.grantsErr ? 'The grants could not be read.' : 'No awarded or completed grant lists you.') +
        block('Published manuscripts', p, state.papersErr ? 'The manuscripts could not be read.' : 'No published manuscript lists you as an author.');
      addBtn.disabled = !rows.some(function (r) { return r.checked; });
    }
    var state = { grantsErr: false, papersErr: false };
    rowsEl.addEventListener('change', function (e) {
      var cb = e.target.closest('[data-cvlm-i]');
      if (!cb) return;
      rows[+cb.getAttribute('data-cvlm-i')].checked = cb.checked;
      addBtn.disabled = !rows.some(function (r) { return r.checked; });
    });

    addBtn.addEventListener('click', async function () {
      var picked = rows.filter(function (r) { return r.checked; });
      if (!picked.length) return;
      addBtn.disabled = true;
      statusEl.textContent = 'Adding ' + picked.length + '…';
      var doc = ctx.getDoc(), payload = {};
      var g = picked.filter(function (r) { return r.kind === 'grant'; }).map(function (r) { return Object.assign({ _id: newId() }, r.entry); });
      var p = picked.filter(function (r) { return r.kind === 'paper'; }).map(function (r) { return Object.assign({ _id: newId() }, r.entry); });
      if (g.length) payload.grants = (doc.grants || []).concat(g);
      if (p.length) payload.journals = (doc.journals || []).concat(p);
      try {
        await ctx.save(payload);
        if (payload.grants) doc.grants = payload.grants;
        if (payload.journals) doc.journals = payload.journals;
        if (typeof TOAST !== 'undefined') TOAST.success('Added ' + picked.length + ' from Lab Management');
        close();
        if (ctx.onDone) ctx.onDone();
      } catch (err) {
        addBtn.disabled = false;
        statusEl.textContent = 'Save failed: ' + ((err && err.message) || err);
      }
    });

    load(uid).then(function (got) {
      var doc = ctx.getDoc() || {};
      state.grantsErr = got.grants === null; state.papersErr = got.papers === null;
      (got.grants || []).forEach(function (c) {
        var e = grantEntry(c, uid);
        var on = grantOnCv(e, doc);
        rows.push({ kind: 'grant', entry: e, onCv: on, checked: !on });
      });
      (got.papers || []).forEach(function (pp) {
        var e = paperEntry(pp, got.projects[pp.id], got.names);
        var on = paperOnCv(e, doc);
        rows.push({ kind: 'paper', entry: e, onCv: on, checked: !on });
      });
      var fresh = rows.filter(function (r) { return !r.onCv; }).length;
      statusEl.textContent = rows.length ? (fresh + ' not on your CV yet · ' + (rows.length - fresh) + ' already there') : '';
      render();
    }).catch(function (err) {
      statusEl.textContent = 'Could not load: ' + ((err && err.message) || err);
    });
  }

  var API = { open: open, _pure: { wantedGrant: wantedGrant, roleFor: roleFor, grantEntry: grantEntry, grantOnCv: grantOnCv,
    cvName: cvName, paperEntry: paperEntry, missing: missing, CV_ROLES: CV_ROLES } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  return API;
})();
