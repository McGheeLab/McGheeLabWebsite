/* lab-funding.js — V4.149: Lab Management › Grant writing › Funding, and a concept card's funding matches
 * (Lab Management phase 5).
 * ============================================================================
 * Plan: CodeLog/ClaudesPlan/V4.149_lab_funding.md.
 *
 * Grant Explorer (Writing/tools/Grant Explorer) is where the lab's funding catalog and the per-concept matching
 * live; its `grantx export:rm` writes funding_rm.json (kind rm-funding, version 1). This module:
 *   - validates that file strictly (every key present, no others, the exporter's limits), so nothing else is stored;
 *   - stores the catalog in labPlan/fundingCatalog (lab members read, admins write; the existing rule), split into
 *     labPlan/fundingCatalog-2… when one document would pass ~600 KB;
 *   - puts each concept's matches on its card as funding_matches[] (one update per concept; the card rule: admin);
 *   - draws the Funding sub-tab (#lm-grants-funding-root): every opportunity, by the date its call closes, filtered
 *     by career stage, agency, text and concept (?concept=<id>);
 *   - gives the concept card a "Funding matches" section (from the card: no read) and Start a grant, which opens
 *     the composer pre-filled and makes the draft (LAB_GRANTS.newGrant);
 *   - "Copy concepts for matching": rm_concepts.json, the --concepts file grantx needs.
 * Grant Explorer's own rule holds here too: Pivot-RP text never leaves it, so nothing here came from Pivot.
 *
 * window.LAB_FUNDING = { validate, toStore, matchRows, conceptSectionHtml, startGrant, conceptsFile, state }
 * (validate, toStore and matchRows are pure and load in node: scripts/tests/lab-funding.test.mjs).
 * ============================================================================ */
(function () {
  'use strict';

  /* ── the contract (pure) ─────────────────────────────────────── */

  var LIMITS = { purpose: 600, eligibility: 400, budget: 300, deadline_pattern: 300, fit_notes: 400, topic: 600, why: 400 };
  var KEYS = {
    top: ['kind', 'version', 'generated_at', 'catalog', 'matches'],
    entry: ['id', 'name', 'agency', 'mechanism', 'award_type', 'career_stage', 'url', 'last_updated', 'purpose',
      'eligibility', 'budget', 'deadline_pattern', 'fit_notes', 'next_deadlines'],
    match: ['concept_id', 'slug', 'topic', 'matched_at', 'ranked'],
    row: ['rank', 'kind', 'catalog_id', 'program', 'mechanism', 'composite', 'why'],
  };
  var STAGES = ['pi', 'phd', 'postdoc', 'both'];
  var ISO = /^\d{4}-\d{2}-\d{2}$/;
  // A catalog id is Grant Explorer's file path under funding_catalog/ ("nih/r01.md"; some carry ' or &); a program
  // key is "foundation/AACR". Any text of 1–200 characters without control characters: it is escaped wherever shown.
  var ID = /^[^\u0000-\u001f\u007f]{1,200}$/;
  var MAX = { catalog: 2000, matches: 500, ranked: 50, short: 300 };

  function exactKeys(o, keys, where, errs) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) { errs.push(where + ' is not an object'); return false; }
    var have = Object.keys(o);
    var extra = have.filter(function (k) { return keys.indexOf(k) === -1; });
    var missing = keys.filter(function (k) { return have.indexOf(k) === -1; });
    if (extra.length) errs.push(where + ' has keys it should not: ' + extra.join(', '));
    if (missing.length) errs.push(where + ' is missing: ' + missing.join(', '));
    return !extra.length && !missing.length;
  }
  function str(v, max, where, errs) {
    if (typeof v !== 'string') { errs.push(where + ' is not text'); return false; }
    if (v.length > max) { errs.push(where + ' is longer than ' + max + ' characters'); return false; }
    return true;
  }

  /* → { ok, errors[], data } where data is a clean copy holding only the contract's keys. */
  function validate(obj) {
    var errs = [];
    if (!exactKeys(obj, KEYS.top, 'The file', errs)) return { ok: false, errors: errs };
    if (obj.kind !== 'rm-funding' || obj.version !== 1) {
      errs.push('This is not a Grant Explorer export (kind rm-funding, version 1): run `npx grantx export:rm`.');
      return { ok: false, errors: errs };
    }
    str(obj.generated_at, 40, 'generated_at', errs);
    if (!Array.isArray(obj.catalog) || obj.catalog.length > MAX.catalog) errs.push('catalog is not a list of at most ' + MAX.catalog);
    if (!Array.isArray(obj.matches) || obj.matches.length > MAX.matches) errs.push('matches is not a list of at most ' + MAX.matches);
    if (errs.length) return { ok: false, errors: errs };
    var seen = {};
    var catalog = obj.catalog.map(function (e, i) {
      var w = 'catalog[' + i + ']';
      if (!exactKeys(e, KEYS.entry, w, errs)) return null;
      if (typeof e.id !== 'string' || !ID.test(e.id)) errs.push(w + '.id is not an id');
      else if (seen[e.id]) errs.push(w + '.id ' + e.id + ' appears twice');
      else seen[e.id] = 1;
      ['name', 'agency', 'mechanism', 'award_type'].forEach(function (k) { str(e[k], MAX.short, w + '.' + k, errs); });
      ['purpose', 'eligibility', 'budget', 'deadline_pattern', 'fit_notes'].forEach(function (k) { str(e[k], LIMITS[k], w + '.' + k, errs); });
      if (STAGES.indexOf(e.career_stage) === -1) errs.push(w + '.career_stage is not one of ' + STAGES.join(', '));
      if (typeof e.url !== 'string' || !(e.url === '' || /^https?:\/\/[^\s<>"]{1,600}$/.test(e.url))) errs.push(w + '.url is not a web address');
      if (typeof e.last_updated !== 'string' || !(e.last_updated === '' || ISO.test(e.last_updated))) errs.push(w + '.last_updated is not a date');
      if (!Array.isArray(e.next_deadlines) || e.next_deadlines.length > 3 || e.next_deadlines.some(function (d) { return typeof d !== 'string' || !ISO.test(d); }))
        errs.push(w + '.next_deadlines is not up to 3 dates');
      var c = {}; KEYS.entry.forEach(function (k) { c[k] = Array.isArray(e[k]) ? e[k].slice() : e[k]; });
      return c;
    });
    var matches = obj.matches.map(function (m, i) {
      var w = 'matches[' + i + ']';
      if (!exactKeys(m, KEYS.match, w, errs)) return null;
      if (typeof m.concept_id !== 'string' || !ID.test(m.concept_id)) errs.push(w + '.concept_id is not an id');
      str(m.slug, 200, w + '.slug', errs);
      str(m.topic, LIMITS.topic, w + '.topic', errs);
      if (typeof m.matched_at !== 'string' || !ISO.test(m.matched_at)) errs.push(w + '.matched_at is not a date');
      if (!Array.isArray(m.ranked) || m.ranked.length > MAX.ranked) { errs.push(w + '.ranked is not a list of at most ' + MAX.ranked); return null; }
      var ranked = m.ranked.map(function (r, j) {
        var wr = w + '.ranked[' + j + ']';
        if (!exactKeys(r, KEYS.row, wr, errs)) return null;
        if (!(Number.isInteger(r.rank) && r.rank > 0)) errs.push(wr + '.rank is not a whole number');
        if (r.kind !== 'catalog' && r.kind !== 'profile') errs.push(wr + '.kind is not catalog or profile');
        if (r.kind === 'catalog' && !seen[r.catalog_id]) errs.push(wr + '.catalog_id ' + r.catalog_id + ' is not in the catalog');
        if (r.kind === 'profile' && (typeof r.program !== 'string' || !ID.test(r.program))) errs.push(wr + '.program is not a program key');
        str(r.catalog_id, 200, wr + '.catalog_id', errs);
        str(r.program, 200, wr + '.program', errs);
        str(r.mechanism, MAX.short, wr + '.mechanism', errs);
        str(r.why, LIMITS.why, wr + '.why', errs);
        if (typeof r.composite !== 'number' || !isFinite(r.composite)) errs.push(wr + '.composite is not a number');
        var c = {}; KEYS.row.forEach(function (k) { c[k] = r[k]; });
        return c;
      });
      return { concept_id: m.concept_id, slug: m.slug, topic: m.topic, matched_at: m.matched_at, ranked: ranked };
    });
    if (errs.length) return { ok: false, errors: errs.slice(0, 12).concat(errs.length > 12 ? ['…and ' + (errs.length - 12) + ' more'] : []) };
    return { ok: true, errors: [], data: { kind: 'rm-funding', version: 1, generated_at: obj.generated_at, catalog: catalog, matches: matches } };
  }

  /* The catalog as stored: the head document and its parts, each under ~600 KB of UTF-8 JSON (a document's limit is
   * 1 MiB). */
  var PART_BYTES = 600000;
  function bytes(str) { return (typeof TextEncoder !== 'undefined') ? new TextEncoder().encode(str).length : str.length * 3; }
  function toStore(data, meta) {
    var parts = [[]], size = 0;
    data.catalog.slice().sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }).forEach(function (e) {
      var n = bytes(JSON.stringify(e)) + 1;
      if (size + n > PART_BYTES && parts[parts.length - 1].length) { parts.push([]); size = 0; }
      parts[parts.length - 1].push(e); size += n;
    });
    var head = Object.assign({ kind: 'rm-funding-catalog', version: 1, generated_at: data.generated_at, count: data.catalog.length,
      parts: parts.length, entries: parts[0] }, meta || {});
    return { head: head, rest: parts.slice(1).map(function (p, i) { return { part: i + 2, entries: p }; }) };
  }

  /* One concept's match, as it sits on the card: enough to draw it and start a grant with no catalog read.
   * A program-profile row ("foundation/AACR") is a funder's program as a whole, with no catalog entry behind it.
   * asOf ('YYYY-MM-DD', optional): the call-close date kept is the first on or after it. */
  function agencyOf(program) {
    var a = String(program || '').split('/')[0];
    if (!a) return '';
    return /^(nih|nsf|dod|nasa|abor|doe|ahrq|cdc|va)$/i.test(a) ? a.toUpperCase() : a.charAt(0).toUpperCase() + a.slice(1);
  }
  function matchRows(match, byId, asOf) {
    return match.ranked.map(function (r) {
      var e = r.kind === 'catalog' ? byId[r.catalog_id] : null;
      var tail = String(r.program || '').split('/').pop();
      var next = e ? e.next_deadlines.filter(function (d) { return !asOf || d >= asOf; })[0] || '' : '';
      return {
        rank: r.rank, kind: r.kind, catalog_id: r.catalog_id || '', program: r.program || '',
        name: e ? e.name : (tail ? tail + ' programs' : r.mechanism), agency: e ? e.agency : agencyOf(r.program),
        mechanism: r.mechanism || (e ? e.mechanism : ''), url: e ? e.url : '',
        next_deadline: next,
        fit_note: r.why, composite: r.composite, matched_at: match.matched_at,
      };
    });
  }

  /* An RM card id, found from an export's concept id: exactly, else ignoring case and - versus _ (grantx match
   * lowercases its --slug and turns - into _), when that names one card only. */
  function findConcept(id, concepts) {
    var exact = concepts.filter(function (c) { return c.id === id; });
    if (exact.length) return exact[0];
    var n = function (s) { return String(s).toLowerCase().replace(/-/g, '_'); };
    var loose = concepts.filter(function (c) { return n(c.id) === n(id); });
    return loose.length === 1 ? loose[0] : null;
  }

  var PURE = { validate: validate, toStore: toStore, matchRows: matchRows, findConcept: findConcept, KEYS: KEYS, LIMITS: LIMITS };
  if (typeof window === 'undefined') { if (typeof module !== 'undefined') module.exports = PURE; return; }

  /* ── the page ────────────────────────────────────────────────── */

  var state = {
    started: false, me: null, isAdmin: false, member: true, map: null, shown: false,
    catalog: null, head: null, loading: null, error: '',
    filter: { q: '', stage: null, agency: '', concept: '' }, busy: false, note: '',
  };
  var HEAD = 'labPlan/fundingCatalog';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(n) { return (window.ICON && ICON.svg) ? ICON.svg(n) : ''; }
  function db() { return firebridge.db(); }
  function root() { return document.getElementById('lm-grants-funding-root'); }
  function today() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function fmtDate(iso) {
    if (!ISO.test(iso || '')) return '';
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fmtStamp(iso) {   // an import's time, as the reader's own date
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function concepts() {
    var m = state.map || window.RESEARCH_MAP;
    var RD = window.RESEARCH_DATA;
    return ((m && m.all) || []).filter(function (c) { return c.level === 'concept' && (!RD || RD.isApproved(c)); });
  }

  function defaultStage() {
    if (state.isAdmin) return 'pi';
    var p = (firebridge.getProfile && firebridge.getProfile()) || {};
    var cat = String(p.category || '').toLowerCase();   // pi | postdoc | grad | undergrad | …
    if (cat === 'pi') return 'pi';
    if (/postdoc/.test(cat)) return 'postdoc';
    if (/grad|undergrad|phd|student|master/.test(cat)) return 'phd';
    return '';
  }

  async function loadCatalog(force) {
    if (state.catalog && !force) return state.catalog;
    if (state.loading && !force) return state.loading;
    state.loading = (async function () {
      try {
        var h = await db().doc(HEAD).get();
        if (!h.exists) { state.head = null; state.catalog = []; return state.catalog; }
        var head = h.data() || {};
        var entries = (head.entries || []).slice();
        var n = Number(head.parts) || 1;
        if (n > 1) {
          var more = await Promise.all(Array.from({ length: n - 1 }, function (_, i) { return db().doc(HEAD + '-' + (i + 2)).get(); }));
          more.forEach(function (s) { if (s.exists) entries = entries.concat((s.data() || {}).entries || []); });
        }
        state.head = head; state.catalog = entries; state.error = '';
        return entries;
      } catch (e) {
        state.error = (e && e.code === 'permission-denied') ? 'The funding catalog is for lab members.' : 'The funding catalog could not be read.';
        state.catalog = []; return [];
      } finally { state.loading = null; }
    })();
    return state.loading;
  }

  /* ── the Funding sub-tab ── */

  function stageOk(e, st) {
    if (!st) return true;
    if (st === 'pi') return e.career_stage === 'pi';
    return e.career_stage === st || e.career_stage === 'both';
  }
  function nextDate(e) { var t = today(); return (e.next_deadlines || []).filter(function (d) { return d >= t; })[0] || ''; }

  function visible() {
    var f = state.filter, q = f.q.trim().toLowerCase();
    var list = (state.catalog || []).filter(function (e) {
      if (!f.concept && !stageOk(e, f.stage)) return false;   // a concept's matches show whoever they are for
      if (f.agency && e.agency !== f.agency) return false;
      if (q && (e.name + ' ' + e.agency + ' ' + e.mechanism + ' ' + e.purpose + ' ' + e.fit_notes).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if (f.concept) {
      var c = concepts().filter(function (x) { return x.id === f.concept; })[0];
      var rank = {};
      ((c && c.funding_matches) || []).forEach(function (m) { if (m.catalog_id) rank[m.catalog_id] = m.rank; });
      return list.filter(function (e) { return rank[e.id]; }).sort(function (a, b) { return rank[a.id] - rank[b.id]; });
    }
    return list.sort(function (a, b) {
      var da = nextDate(a), dbb = nextDate(b);
      if (da && dbb && da !== dbb) return da < dbb ? -1 : 1;
      if (!!da !== !!dbb) return da ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  function matchedBy(entryId) {
    var out = [];
    concepts().forEach(function (c) {
      (c.funding_matches || []).forEach(function (m) { if (m.catalog_id === entryId) out.push({ c: c, rank: m.rank, why: m.fit_note }); });
    });
    return out;
  }

  var STAGE_LABEL = { pi: 'Faculty', phd: 'PhD students', postdoc: 'Postdocs', both: 'PhD & postdoc' };

  function rowHtml(e) {
    var nd = nextDate(e);
    var by = matchedBy(e.id);
    var why = state.filter.concept ? (by.filter(function (b) { return b.c.id === state.filter.concept; })[0] || {}).why : '';
    return '<details class="lf-row" data-lf-entry="' + esc(e.id) + '">' +
      '<summary class="lf-sum">' +
        '<span class="lf-main"><span class="lf-name">' + esc(e.name) + '</span>' +
          '<span class="lf-meta">' + esc([e.agency, e.mechanism, e.award_type].filter(Boolean).join(' · ')) + '</span></span>' +
        '<span class="lf-when">' + (nd ? '<span class="lf-label">Call closes</span>' + esc(fmtDate(nd))
          : '<span class="lf-label">When</span><span class="lf-pattern">' + esc(e.deadline_pattern || 'See the funder') + '</span>') + '</span>' +
        '<span class="lf-chips"><span class="lf-chip">' + esc(STAGE_LABEL[e.career_stage] || e.career_stage) + '</span>' +
          by.map(function (b) { return '<span class="lf-chip lf-chip-match" title="Matched to this concept, rank ' + b.rank + '">' + icon('light-bulb') + ' ' + esc(b.c.title) + ' #' + b.rank + '</span>'; }).join('') +
        '</span>' +
      '</summary>' +
      '<div class="lf-body">' +
        (why ? '<p class="lf-why"><strong>Why it fits:</strong> ' + esc(why) + '</p>' : '') +
        (e.purpose ? '<p><strong>Purpose.</strong> ' + esc(e.purpose) + '</p>' : '') +
        (e.eligibility ? '<p><strong>Eligibility.</strong> ' + esc(e.eligibility) + '</p>' : '') +
        (e.budget ? '<p><strong>Budget.</strong> ' + esc(e.budget) + '</p>' : '') +
        (e.deadline_pattern ? '<p><strong>Deadlines.</strong> ' + esc(e.deadline_pattern) + '</p>' : '') +
        (e.fit_notes ? '<p><strong>Fit for the lab.</strong> ' + esc(e.fit_notes) + '</p>' : '') +
        '<p class="lf-actions">' +
          (e.url ? '<a class="rf-btn rf-btn-sm" href="' + esc(e.url) + '" target="_blank" rel="noopener">' + icon('arrow-top-right-on-square') + ' The funder’s page</a>' : '') +
          (state.isAdmin ? ' <button type="button" class="rf-btn rf-btn-sm rf-btn-primary" data-lf-act="start" data-lf-id="' + esc(e.id) + '">' + icon('plus') + ' Start a grant</button>' : '') +
          (e.last_updated ? ' <span class="lf-muted">Checked ' + esc(fmtDate(e.last_updated)) + '</span>' : '') +
        '</p>' +
      '</div>' +
    '</details>';
  }

  function render() {
    var host = root();
    if (!host) return;
    if (!state.member) { host.innerHTML = '<div class="rf-band-empty">Funding is for lab members.</div>'; return; }
    if (state.catalog === null) { host.innerHTML = '<p class="rf-loading">Loading the funding catalog…</p>'; return; }
    var f = state.filter;
    if (f.stage === null) f.stage = defaultStage();
    var all = state.catalog;
    var agencies = {}; all.forEach(function (e) { if (e.agency) agencies[e.agency] = (agencies[e.agency] || 0) + 1; });
    var withMatches = concepts().filter(function (c) { return (c.funding_matches || []).length || c.id === f.concept; });
    var chosen = f.concept ? withMatches.filter(function (c) { return c.id === f.concept; })[0] : null;
    var programs = chosen ? (chosen.funding_matches || []).filter(function (m) { return m.kind === 'profile'; }) : [];
    var list = visible();
    var head = '<header class="lg-head"><div><h2 class="lg-h">' + icon('light-bulb') + ' Funding' +
        (all.length ? ' <span class="rf-band-count">' + all.length + '</span>' : '') + '</h2>' +
        '<p class="lg-sub">Opportunities from the lab’s Grant Explorer catalog, by the date each call closes. ' +
          (state.head && state.head.imported_at ? 'Imported ' + esc(fmtStamp(state.head.imported_at)) + '. ' : '') +
          'A concept on the map lists the ones matched to it.</p></div>' +
        (state.isAdmin ? '<span class="lg-actions">' +
          '<button type="button" class="rf-btn rf-btn-sm" data-lf-act="concepts">' + icon('arrow-down-tray') + ' Copy concepts for matching</button>' +
          '<label class="rf-btn rf-btn-sm rf-btn-primary lf-upload">' + icon('arrow-up-tray') + ' Import from Grant Explorer' +
            '<input type="file" accept=".json,application/json" data-lf-file hidden></label></span>' : '') +
      '</header>';
    var note = state.note ? '<div class="lf-note" role="status">' + state.note + '</div>' : '';
    if (state.error) { host.innerHTML = '<div class="lg lf">' + head + note + '<div class="rf-band-empty">' + esc(state.error) + '</div></div>'; return; }
    if (!all.length) {
      host.innerHTML = '<div class="lg lf">' + head + note + '<div class="rf-band-empty">' + (state.isAdmin
        ? 'No catalog yet. In Grant Explorer run <code>npx grantx export:rm</code>, then Import from Grant Explorer here.'
        : 'No funding catalog yet: the lab admin imports it from Grant Explorer.') + '</div></div>';
      return;
    }
    var bar = '<div class="lf-bar">' +
      '<input type="search" class="lf-q" data-lf-q placeholder="Search name, purpose, fit" value="' + esc(f.q) + '" aria-label="Search">' +
      '<label>Who <select data-lf-stage' + (f.concept ? ' disabled title="A concept\'s matches show for every career stage"' : '') + '>' + [['', 'Everyone'], ['pi', 'Faculty'], ['phd', 'PhD students'], ['postdoc', 'Postdocs']].map(function (o) {
        return '<option value="' + o[0] + '"' + (f.stage === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></label>' +
      '<label>Funder <select data-lf-agency><option value="">All</option>' + Object.keys(agencies).sort().map(function (a) {
        return '<option value="' + esc(a) + '"' + (f.agency === a ? ' selected' : '') + '>' + esc(a) + ' (' + agencies[a] + ')</option>';
      }).join('') + '</select></label>' +
      '<label>Concept <select data-lf-concept><option value="">Any</option>' + withMatches.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (f.concept === c.id ? ' selected' : '') + '>' + esc(c.title) + ' (' + (c.funding_matches || []).length + ')</option>';
      }).join('') + '</select></label>' +
      '<span class="lf-count">' + list.length + ' shown</span>' +
    '</div>';
    var progNote = programs.length ? '<p class="lf-muted lf-programs">Also matched, as whole programs: ' + programs.map(function (m) {
      return esc(m.name) + (m.agency ? ' (' + esc(m.agency) + ')' : '');
    }).join(', ') + '.</p>' : '';
    host.innerHTML = '<div class="lg lf">' + head + note + bar + progNote +
      (list.length ? '<div class="lf-list">' + list.map(rowHtml).join('') + '</div>'
        : '<div class="rf-band-empty">Nothing matches these filters.</div>') + '</div>';
  }

  /* ── import (admin) ── */

  async function importFile(file) {
    if (!state.isAdmin || state.busy) return;
    state.busy = true; state.note = '';
    try {
      var text = await file.text();
      var obj;
      try { obj = JSON.parse(text); } catch (e) { throw new Error('That file is not JSON.'); }
      var v = validate(obj);
      if (!v.ok) { state.note = '<strong>Not imported.</strong> ' + v.errors.map(esc).join('<br>'); return; }
      var data = v.data;
      var prev = await db().doc(HEAD).get();
      var prevParts = prev.exists ? (Number((prev.data() || {}).parts) || 1) : 0;
      var st = toStore(data, { imported_at: new Date().toISOString(), imported_by: state.me.uid });
      await db().doc(HEAD).set(st.head);
      for (var i = 0; i < st.rest.length; i++) await db().doc(HEAD + '-' + st.rest[i].part).set(st.rest[i]);
      for (var p = st.head.parts + 1; p <= prevParts; p++) { try { await db().doc(HEAD + '-' + p).delete(); } catch (e) { /* gone */ } }
      // The matches, onto their concept cards.
      var byId = {}; data.catalog.forEach(function (e) { byId[e.id] = e; });
      var cs = concepts(), put = [], missing = [];
      for (var m = 0; m < data.matches.length; m++) {
        var match = data.matches[m];
        var c = findConcept(match.concept_id, cs);
        if (!c) { missing.push(match.concept_id); continue; }
        await RESEARCH_DATA.update(c.id, { funding_matches: matchRows(match, byId, today()) });
        put.push(c.title || c.id);
      }
      state.catalog = data.catalog.slice(); state.head = st.head;
      state.note = '<strong>Imported.</strong> ' + data.catalog.length + ' opportunities' +
        (put.length ? '; matches on ' + put.length + ' concept' + (put.length === 1 ? '' : 's') + ' (' + put.map(esc).join(', ') + ')' : '') + '.' +
        (missing.length ? ' Not on the map, so skipped: ' + missing.map(esc).join(', ') + '.' : '');
      if (put.length && state.map && state.map.reload) await state.map.reload();
    } catch (e) {
      state.note = '<strong>Not imported.</strong> ' + esc((e && e.message) || 'The import failed.');
    } finally {
      state.busy = false;
      render();
    }
  }

  /* The file grantx's --concepts takes: every approved concept on the map, with its one-liner. */
  function conceptsFile() {
    var spec = {};
    var m = state.map || window.RESEARCH_MAP;
    ((m && m.all) || []).forEach(function (c) { if (c.level === 'specialty') spec[c.id] = c.title; });
    return { kind: 'rm-concepts', version: 1, concepts: concepts().map(function (c) {
      return { id: c.id, title: c.title || '', one_liner: c.one_liner || '',
        specialty: ((c.links && c.links.specialty_ids) || []).map(function (s) { return spec[s]; }).filter(Boolean).join(', ') };
    }) };
  }
  function downloadConcepts() {
    var f = conceptsFile();
    var blob = new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'rm_concepts.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    state.note = '<strong>rm_concepts.json</strong> saved (' + f.concepts.length + ' concepts). In Grant Explorer, match each concept ' +
      '(<code>npx grantx match --idea "&lt;one-liner&gt;" --slug concept_&lt;id&gt;</code>, finished in Claude Code), then ' +
      '<code>npx grantx export:rm --concepts rm_concepts.json</code>, and import <code>data/exports/funding_rm.json</code> here.';
    render();
  }

  /* ── Start a grant (admin): the composer, pre-filled; LAB_GRANTS.newGrant makes the draft too. ── */

  function seedFor(o, concept) {
    var gm = { agency: o.agency || '', mechanism: o.mechanism || '' };
    if (o.name) gm.submit_to = o.name;
    if (o.url) gm.submission_url = o.url;
    if (o.catalog_id || o.id) gm.funding_catalog_id = o.catalog_id || o.id;
    var seed = { grant_meta: gm };
    if (concept) { seed.links = { concept_ids: [concept.id] }; seed.title = (o.mechanism || o.name || 'Grant') + ' — ' + (concept.title || ''); }
    else seed.title = o.name || o.mechanism || '';
    return seed;
  }
  function startWith(seed, onDone) {
    if (window.LAB_GRANTS && LAB_GRANTS.newGrant) return LAB_GRANTS.newGrant(seed, onDone);
    if (window.RESEARCH_COMPOSER) RESEARCH_COMPOSER.openCreate('grant', onDone || null, seed, (window.RESEARCH_MAP || {}).all || []);
  }
  function startGrant(concept, idx, onDone) {
    var m = (concept && concept.funding_matches || [])[idx];
    if (!m) return;
    startWith(seedFor(m, concept), onDone);
  }

  /* ── a concept card's section (research.js renderDetail) — from the card, no read ── */

  function conceptSectionHtml(f, isAdmin) {
    if (!f || f.level !== 'concept') return '';
    var list = (f.funding_matches || []).slice().sort(function (a, b) { return a.rank - b.rank; });
    if (!list.length && !isAdmin) return '';
    var t = today();
    return '<section class="rf-sec lf-sec" data-lf-sec>' +
      '<div class="rf-sec-head"><h2>Funding matches</h2>' +
        '<a class="rf-btn rf-btn-sm" href="/rm/pages/research.html?tab=grants&sub=funding' + (list.length ? '&concept=' + encodeURIComponent(f.id) : '') + '">' +
          (list.length ? 'All →' : 'Funding →') + '</a></div>' +
      (list.length ? '<ol class="lf-matches">' + list.slice(0, 8).map(function (m) {
        var i = (f.funding_matches || []).indexOf(m);
        var when = m.next_deadline && m.next_deadline >= t ? ' <span class="lf-muted">closes ' + esc(fmtDate(m.next_deadline)) + '</span>' : '';
        return '<li class="lf-match">' +
          '<span class="lf-match-name">' + (m.url ? '<a href="' + esc(m.url) + '" target="_blank" rel="noopener">' + esc(m.name) + '</a>' : esc(m.name)) + '</span>' +
          '<span class="lf-muted">' + esc([m.agency, m.mechanism].filter(Boolean).join(' · ')) + '</span>' + when +
          (m.fit_note ? '<span class="lf-match-why">' + esc(m.fit_note) + '</span>' : '') +
          (isAdmin ? '<button type="button" class="rf-btn rf-btn-xs" data-act="funding-start" data-lf-i="' + i + '">' + icon('plus') + ' Start a grant</button>' : '') +
        '</li>';
      }).join('') + '</ol>' + (list.length > 8 ? '<p class="lf-muted">and ' + (list.length - 8) + ' more on the Funding tab</p>' : '') +
        '<p class="lf-muted lf-matched-at">Matched ' + esc(fmtDate(list[0].matched_at)) + ' in Grant Explorer.</p>'
        : '<p class="rf-empty-sm">No matches yet: copy the concepts from Grant writing › Funding, match this one in Grant Explorer, and import.</p>') +
    '</section>';
  }

  /* ── wiring ── */

  function onClick(e) {
    var b = e.target.closest('[data-lf-act]');
    if (!b || !state.isAdmin) return;
    var act = b.getAttribute('data-lf-act');
    if (act === 'concepts') downloadConcepts();
    if (act === 'start') {
      var id = b.getAttribute('data-lf-id');
      var entry = (state.catalog || []).filter(function (x) { return x.id === id; })[0];
      if (!entry) return;
      var c = state.filter.concept ? concepts().filter(function (x) { return x.id === state.filter.concept; })[0] : null;
      startWith(seedFor(entry, c));
    }
  }
  function onInput(e) {
    if (e.target.matches('[data-lf-q]')) {
      state.filter.q = e.target.value;
      clearTimeout(onInput._t);
      onInput._t = setTimeout(function () {
        var pos = e.target.selectionStart;
        render();
        var q = root() && root().querySelector('[data-lf-q]');
        if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (x) { /* none */ } }
      }, 150);
    }
  }
  function onChange(e) {
    var t = e.target;
    if (t.matches('[data-lf-file]') && t.files && t.files[0]) { importFile(t.files[0]); t.value = ''; return; }
    if (t.matches('[data-lf-stage]')) { state.filter.stage = t.value; render(); }
    if (t.matches('[data-lf-agency]')) { state.filter.agency = t.value; render(); }
    if (t.matches('[data-lf-concept]')) {
      state.filter.concept = t.value;
      if (window.LAB_MANAGEMENT && LAB_MANAGEMENT.setParams) LAB_MANAGEMENT.setParams({ concept: t.value || null });
      render();
    }
  }

  function start() {
    if (state.started) return;
    if (typeof firebridge === 'undefined' || !firebridge.getUser || !firebridge.getUser()) return;
    state.started = true;
    state.me = firebridge.getUser();
    state.isAdmin = !!(firebridge.isAdmin && firebridge.isAdmin());
    state.member = !(firebridge.isLabMember && !firebridge.isLabMember());
    if (window.RESEARCH_MAP && !state.map) state.map = window.RESEARCH_MAP;
    var h = root();
    if (h && !h._lfWired) {
      h._lfWired = true;
      h.addEventListener('click', onClick);
      h.addEventListener('input', onInput);
      h.addEventListener('change', onChange);
    }
  }

  document.addEventListener('lm:show', function (e) {
    var d = e.detail || {};
    if (d.tab !== 'grants' || d.sub !== 'funding' || !d.ready) return;
    start();
    if (!state.started) return;
    state.filter.concept = (d.params && d.params.concept) || '';
    state.shown = true;
    render();
    if (state.member) loadCatalog().then(render);
  });
  document.addEventListener('rf:map-loaded', function (e) {
    state.map = e.detail || window.RESEARCH_MAP;
    if (state.shown) render();
  });

  window.LAB_FUNDING = Object.assign({ state: state, conceptSectionHtml: conceptSectionHtml, startGrant: startGrant,
    conceptsFile: conceptsFile, _import: importFile }, PURE);
})();
