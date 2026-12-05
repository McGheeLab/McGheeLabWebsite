/* lab-grants.js — V4.147: Lab Management › Grant writing, phase 3 of the program
 *
 * Plan: CodeLog/ClaudesPlan/V4.147_lab_grants_money.md (program: V4.145_lab_management.md).
 *
 * Two native sub-tabs of Grant writing, filled from the research map that
 * research.js has already read (window.RESEARCH_MAP, `rf:map-loaded`):
 *
 *   Grants (#lm-grants-root) — the pipeline. Every grant card by where it
 *     stands (Proposals, In preparation, Submitted, Awarded, Completed) and
 *     when it is due, with its Manuscript Builder draft, its people and its
 *     IACUC/IRB protocols (amber within 60 days of expiry, red once expired).
 *     For the admin only: the account(s) that pay for it and, from the
 *     monthly summary (finance-summary.js), the pot's balance, burn and
 *     months left — or, without a summary, the receipts filed to it.
 *     "+ New grant" makes the card and its draft in one step.
 *
 *   Current & pending (#lm-grants-support-root) — for one person, the fields
 *     SciENcv's Current and Pending (Other) Support Common Form asks, grant by
 *     grant, with a copy button each. SciENcv makes the form: NIH and NSF
 *     accept only its certified PDF, so this is what to type in, not a file.
 *
 *   The grant's review page (research-grant-review.js) gets the same
 *   protocols and money line through LAB_GRANTS.fillReview(section, grant).
 *
 *   V4.150 — feeder grants: a grant names the larger grants it is meant to
 *   carry (a pilot award and the R01 its data prepare). Its row and its
 *   review say "Feeds into …"; the larger grant's say "Feeder grant: …".
 *   The admin sets it under Details. RESEARCH_DATA.feedsInto / feedersOf.
 *
 * Data (admin-written, on the grant card; the existing researchFoci rule):
 *   grant_meta.account_numbers[]   the admin's Grant accounts rows, by number
 *   links.compliance_ids[]         compliance docs (IACUC / IRB)
 *   links.feeds_grant_ids[]        V4.150: the grants this one feeds
 *   grant_meta.amount_total        USD, the whole period, indirect included
 *   grant_meta.major_goals         overall objectives, ≤ 1500 characters
 *   grant_meta.place_of_performance
 *   member_effort { uid: { pm: [person-months per budget period], overlap } }
 *
 * Reads, none of them listening: the cards come with the map. Names: one
 * users/{uid} get per person shown, once per page. Protocols: the two
 * compliance routes, only when a grant names one or Details opens. The
 * admin's money: finance/projects.json and finance/summary.json, and
 * finance/receipts.json only when a linked account has no pot in the
 * summary. The admin's person picker: lab/users.json. All on the adapter's
 * cache.
 *
 * Globals: window.LAB_GRANTS.
 */
(function () {
  'use strict';

  var RD = window.RESEARCH_DATA;
  var S = window.FINANCE_SUMMARY;
  if (!RD) return;
  var esc = RD.esc;

  var DEFAULT_PLACE = 'Tucson, AZ, USA';
  var WARN_DAYS = 60;
  var OBJ_MAX = 1500;
  var GROUPS = [
    { key: 'proposed', label: 'Proposals', hint: 'Waiting for a decision. Not yet part of the map.' },
    { key: 'in_preparation', label: 'In preparation' },
    { key: 'submitted', label: 'Submitted' },
    { key: 'awarded', label: 'Awarded' },
    { key: 'completed', label: 'Completed' },
    { key: 'other', label: 'Other' },
  ];

  var state = {
    started: false, member: true, isAdmin: false, me: null,
    map: null,
    shown: {},              // sub key → true once shown
    names: {},              // uid → name
    compliance: null, complianceLoading: null,
    money: null, moneyLoading: null, receiptsLoading: null,   // admin: { projects, summary, receipts }
    roster: null, rosterLoading: null,    // admin: [{ uid, name }]
    person: null,           // Current & pending: whose
    include: {},            // in-preparation grant ids ticked "include as pending"
    copies: [],             // the strings behind the copy buttons of the last C&P render
    busy: false,
  };

  /* ── small helpers ──────────────────────────────────────────── */

  function icon(n) { return (window.ICON && ICON.svg) ? ICON.svg(n) : ''; }
  function toast(kind, msg) { if (window.TOAST && TOAST[kind]) TOAST[kind](msg); }
  function fociUrl(id) { return '/rm/pages/research.html?id=' + encodeURIComponent(id); }
  function grantsRoot() { return document.getElementById('lm-grants-root'); }
  function supportRoot() { return document.getElementById('lm-grants-support-root'); }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function isYmd(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function utc(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function daysFrom(today, s) { return Math.round((utc(s) - utc(today)) / 86400000); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(s) { if (!isYmd(s)) return ''; var p = s.split('-'); return MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0]; }
  function fmtMonth(s) { if (!isYmd(s)) return ''; var p = s.split('-'); return MONTHS[+p[1] - 1] + ' ' + p[0]; }
  function mmYYYY(s) { if (!isYmd(s)) return ''; var p = s.split('-'); return p[1] + '/' + p[0]; }
  function inDays(n) {
    if (n === 0) return 'today';
    if (n > 0) return 'in ' + n + ' day' + (n === 1 ? '' : 's');
    return (-n) + ' day' + (n === -1 ? '' : 's') + ' ago';
  }
  function monthsLeft(today, end) {
    var a = today.split('-').map(Number), b = end.split('-').map(Number);
    return (b[0] - a[0]) * 12 + (b[1] - a[1]) - (b[2] < a[2] ? 1 : 0);
  }
  function money(n) {
    if (S) return S.money(n);
    return typeof n === 'number' ? '$' + Math.round(n).toLocaleString() : '—';
  }
  function acctKey(a) { return S ? S.acctKey(a) : String(a || '').split('-')[0].trim(); }

  function gmOf(f) { return f.grant_meta || {}; }
  function deadlineOf(f) { var d = gmOf(f).target_deadline; return isYmd(d) ? d : null; }
  function titleOf(f) { return (state.map && state.map.titleOf) ? state.map.titleOf(f) : (f.title || '(untitled)'); }
  function iconOf(f) { return (state.map && state.map.iconHtml) ? state.map.iconHtml(f, '18px') : ''; }
  function statusPill(f) {
    if (state.map && state.map.statusPill) return state.map.statusPill(f);
    var m = RD.STATUS_META[f.status] || { label: f.status || '' };
    return '<span class="rf-status">' + esc(m.label) + '</span>';
  }
  function grants() { return ((state.map && state.map.foci) || []).filter(function (f) { return f.level === 'grant'; }); }
  function byId(id) { return state.map && state.map.byId ? state.map.byId(id) : null; }

  function groupOf(f) {
    if (!RD.isApproved(f)) return 'proposed';
    return RD.GRANT_STATUSES.indexOf(f.status) >= 0 ? f.status : 'other';
  }
  function sortGroup(key, list) {
    function by(get, desc) {
      return function (a, b) {
        var x = get(a), y = get(b);
        if (x !== y) { if (!x) return 1; if (!y) return -1; return desc ? y.localeCompare(x) : x.localeCompare(y); }
        return titleOf(a).localeCompare(titleOf(b));
      };
    }
    var end = function (f) { var e = gmOf(f).period_end; return isYmd(e) ? e : ''; };
    if (key === 'awarded') return list.sort(by(end, false));
    if (key === 'completed') return list.sort(by(end, true));
    return list.sort(by(function (f) { return deadlineOf(f) || ''; }, false));
  }

  /* ── names ──────────────────────────────────────────────────── */

  function nameOf(uid) {
    if (state.names[uid]) return state.names[uid];
    if (state.me && uid === state.me.uid && state.me.displayName) return state.me.displayName;
    return null;
  }
  function nameSpan(uid) {
    return '<span class="lg-person" data-lg-uname="' + esc(uid) + '">' + esc(nameOf(uid) || '…') + '</span>';
  }
  async function hydrateNames(host) {
    if (!host) return;
    var els = Array.prototype.slice.call(host.querySelectorAll('[data-lg-uname]'));
    var want = {};
    els.forEach(function (el) { var u = el.getAttribute('data-lg-uname'); if (u && !state.names[u]) want[u] = 1; });
    await Promise.all(Object.keys(want).map(async function (uid) {
      try {
        var d = await firebridge.db().collection('users').doc(uid).get();
        var x = d.exists ? d.data() : null;
        state.names[uid] = (x && (x.name || x.displayName || x.email)) || 'Someone not in the lab directory';
      } catch (e) { state.names[uid] = 'Not visible to you'; }
    }));
    els.forEach(function (el) { var n = state.names[el.getAttribute('data-lg-uname')]; if (n) el.textContent = n; });
  }

  /* ── data loads (each once per page; Refresh clears them) ───── */

  function loadCompliance() {
    if (state.compliance) return Promise.resolve(state.compliance);
    if (state.complianceLoading) return state.complianceLoading;
    function rows(route, type) {
      return api.load(route).then(function (d) {
        return ((d && d.protocols) || []).map(function (p) { return Object.assign({}, p, { protocolType: type }); });
      }).catch(function () { return []; });
    }
    state.complianceLoading = Promise.all([rows('compliance/iacuc.json', 'iacuc'), rows('compliance/irb.json', 'irb')])
      .then(function (r) { state.compliance = r[0].concat(r[1]); state.complianceLoading = null; return state.compliance; });
    return state.complianceLoading;
  }

  async function readSummary() {
    if (!S) return null;
    try {
      var d = await api.load('finance/summary.json');
      if (!d || !d.kind) return null;
      var copy = Object.assign({}, d); delete copy.id; delete copy.updatedAt;
      var v = S.validate(copy);
      return v.ok ? v.summary : null;
    } catch (e) { return null; }
  }
  /* True when a card in `cards` names an account that the summary puts in
   * no pot (or there is no summary) and the receipts are not read yet. */
  function needsReceipts(cards) {
    var m = state.money;
    if (!m || m.receipts) return false;
    return (cards || []).some(function (g) {
      return (gmOf(g).account_numbers || []).some(function (n) { return !(m.summary && S && S.potFor(m.summary, n)); });
    });
  }
  /* The admin's accounts and summary, once; then the receipts, only if a
   * card in `cards` needs them. */
  function loadMoney(cards) {
    if (!state.isAdmin) return Promise.resolve(null);
    var base = state.money ? Promise.resolve(state.money) : (state.moneyLoading || (state.moneyLoading = Promise.all([
      api.load('finance/projects.json').then(function (d) { return (d && d.projects) || []; }).catch(function () { return []; }),
      readSummary(),
    ]).then(function (r) {
      state.money = { projects: r[0], summary: r[1], receipts: null };
      state.moneyLoading = null;
      return state.money;
    })));
    return base.then(function (m) {
      if (!needsReceipts(cards)) return m;
      if (!state.receiptsLoading) {
        state.receiptsLoading = api.load('finance/receipts.json')
          .then(function (d) { return (d && d.receipts) || []; }).catch(function () { return []; })
          .then(function (rows) { m.receipts = rows; state.receiptsLoading = null; return m; });
      }
      return state.receiptsLoading;
    });
  }
  function loadRoster() {
    if (state.roster) return Promise.resolve(state.roster);
    if (state.rosterLoading) return state.rosterLoading;
    state.rosterLoading = api.load('lab/users.json').then(function (d) {
      var list = ((d && d.users) || []).filter(function (u) {
        return u.role && u.role !== 'guest' && u.category !== 'alumni' && u.category !== 'guest';
      }).map(function (u) {
        var uid = u.id || u.uid;
        var n = u.name || u.displayName || u.email || uid;
        state.names[uid] = state.names[uid] || n;
        return { uid: uid, name: n };
      }).filter(function (u) { return !!u.uid; });
      if (state.me && !list.some(function (u) { return u.uid === state.me.uid; })) {
        list.push({ uid: state.me.uid, name: state.me.displayName || 'Me' });
      }
      list.sort(function (a, b) { return a.name.localeCompare(b.name); });
      state.roster = list; state.rosterLoading = null;
      return list;
    }).catch(function () { state.rosterLoading = null; state.roster = []; return state.roster; });
    return state.rosterLoading;
  }

  /* ── pieces of a row ────────────────────────────────────────── */

  function whenHtml(f, today) {
    var g = groupOf(f), gm = gmOf(f);
    if (g === 'awarded' || g === 'completed') {
      var a = isYmd(gm.period_start) ? fmtMonth(gm.period_start) : '', b = isYmd(gm.period_end) ? fmtMonth(gm.period_end) : '';
      if (!a && !b) return '<span class="lg-muted">Period not set</span>';
      var line = '<span class="lg-period">' + esc(a || '?') + ' – ' + esc(b || '?') + '</span>';
      if (b) {
        var left = monthsLeft(today, gm.period_end);
        line += left >= 0
          ? ' <span class="lg-when-rel' + (left <= 6 ? ' lg-warn' : '') + '">ends in ' + (left < 1 ? 'under a month' : left + ' month' + (left === 1 ? '' : 's')) + '</span>'
          : ' <span class="lg-when-rel lg-muted">ended</span>';
      }
      return line;
    }
    var d = deadlineOf(f);
    if (!d) return '<span class="lg-muted">No deadline set</span>';
    var n = daysFrom(today, d);
    var cls = n < 0 ? ' lg-muted' : n <= 14 ? ' lg-danger' : n <= 45 ? ' lg-warn' : '';
    return '<span class="lg-due">' + icon('clock') + ' ' + esc(fmtDate(d)) + '</span> <span class="lg-when-rel' + cls + '">' +
      (n < 0 ? 'was due ' : '') + esc(inDays(n)) + '</span>';
  }

  function draftIdOf(f) {
    var gm = gmOf(f);
    if (f.source_draft_id) return f.source_draft_id;
    if (gm.promoted_draft_id) return gm.promoted_draft_id;
    var refs = ((f.links || {}).draft_refs || []).filter(function (r) { return r && r.id && (r.kind || 'grant') === 'grant'; });
    return refs.length ? refs[0].id : null;
  }
  function draftHtml(f) {
    var id = draftIdOf(f);
    if (!id) {
      var g = groupOf(f);
      if (g === 'awarded' || g === 'completed' || g === 'other') return '<span class="lg-muted">No draft linked</span>';
      if (state.isAdmin && RD.isApproved(f)) {
        return '<button type="button" class="rf-btn rf-btn-sm" data-lg-act="start-draft" data-id="' + esc(f.id) + '">' + icon('pencil-square') + ' Start the draft</button>';
      }
      return '<span class="lg-muted">No draft yet</span>';
    }
    var info = (window.LIBRARY_ASSOC && LIBRARY_ASSOC.resolve) ? LIBRARY_ASSOC.resolve(id) : { title: id, kind: 'unknown', status: '' };
    if (info.kind === 'unknown') return '<span class="lg-muted">Its draft was not found</span>';
    var st = info.status ? String(info.status).replace(/_/g, ' ') : '';
    return '<a class="lg-draft-link" href="/rm/pages/paper-builder.html?paper=' + encodeURIComponent(id) + '">' + icon('pencil-square') + ' ' +
      esc(info.title || id) + '</a>' + (st ? ' <span class="lg-draft-status">' + esc(st) + '</span>' : '');
  }

  function peopleHtml(f) {
    var uids = (f.member_uids || []).slice();
    if (!uids.length) return '<span class="lg-muted">No one assigned</span>';
    var shown = uids.slice(0, 4).map(nameSpan).join('');
    return shown + (uids.length > 4 ? '<span class="lg-more">+' + (uids.length - 4) + '</span>' : '');
  }

  /* V4.150 — the grants this one feeds, and the grants that feed it. Both
   * read the map's cards, so a grant that is not on the map is not named. */
  function feedsHtml(f) {
    var map = state.map || window.RESEARCH_MAP || null;
    var all = map ? (map.foci || map.all || []) : [];
    var into = RD.feedsInto(f, all), from = RD.feedersOf(f, all);
    if (!into.length && !from.length) return '';
    function link(g) { return '<a href="' + fociUrl(g.id) + '">' + esc(titleOf(g)) + '</a>'; }
    return '<div class="lg-feeds">' +
      (into.length ? '<span class="lg-feeds-into">' + icon('arrow-turn-right-up') + ' Feeds into ' + into.map(link).join(', ') + '</span>' : '') +
      (from.length ? '<span class="lg-feeds-from">' + icon('arrow-turn-down-right') + ' Feeder grant' + (from.length > 1 ? 's' : '') + ': ' +
        from.map(function (g) { return link(g) + ' ' + statusPill(g); }).join(', ') + '</span>' : '') +
    '</div>';
  }

  /* One chip per protocol on the grant. */
  function complianceHtml(f, today) {
    var ids = ((f.links || {}).compliance_ids || []);
    if (!ids.length) return '';
    if (!state.compliance) return '<span class="lg-chip lg-muted">Loading protocols…</span>';
    return ids.map(function (id) {
      var p = state.compliance.filter(function (x) { return x.id === id; })[0];
      if (!p) return '<span class="lg-chip lg-chip-warn">' + icon('exclamation-triangle') + ' A linked protocol was not found</span>';
      var type = p.protocolType === 'irb' ? 'IRB' : 'IACUC';
      var label = type + ' ' + (p.protocol_number || p.title || '');
      var exp = isYmd(p.expiration_date) ? p.expiration_date : null;
      if (!exp) return '<span class="lg-chip" title="' + esc(p.title || '') + '">' + icon('document-text') + ' ' + esc(label) + ' · no expiry date</span>';
      var n = daysFrom(today, exp);
      var cls = n < 0 ? ' lg-chip-bad' : n <= WARN_DAYS ? ' lg-chip-warn' : '';
      var text = n < 0 ? 'expired ' + fmtDate(exp) : 'expires ' + fmtDate(exp) + (n <= WARN_DAYS ? ' (' + inDays(n) + ')' : '');
      return '<span class="lg-chip' + cls + '" title="' + esc(p.title || '') + '">' + icon(n <= WARN_DAYS ? 'exclamation-triangle' : 'document-text') + ' ' +
        esc(label) + ' · ' + esc(text) + '</span>';
    }).join('');
  }

  /* The admin's line: the account(s), and the pot's standing from the summary. */
  function moneyHtml(f, today) {
    if (!state.isAdmin) return '';
    var nums = (gmOf(f).account_numbers || []).filter(Boolean);
    var g = groupOf(f);
    if (!nums.length) {
      return (g === 'awarded' || g === 'completed')
        ? '<div class="lg-money lg-money-none"><button type="button" class="rf-btn rf-btn-sm" data-lg-act="details" data-id="' + esc(f.id) + '">' +
            icon('link') + ' Link an account</button></div>'
        : '';
    }
    if (!state.money) return '<div class="lg-money lg-muted">Loading the accounts…</div>';
    var m = state.money, pots = [], seen = {}, loose = [];
    nums.forEach(function (n) {
      var pot = (m.summary && S) ? S.potFor(m.summary, n) : null;
      if (pot) { if (!seen[pot.fund]) { seen[pot.fund] = 1; pots.push(pot); } }
      else loose.push(n);
    });
    var acctBits = nums.map(function (n) {
      var row = m.projects.filter(function (p) { return acctKey(p.account_number) === acctKey(n); })[0];
      var bits = '<code>' + esc(n) + '</code>' + (row && row.name ? ' ' + esc(row.name) : '');
      if (row && row.total_budget) bits += ' · budget ' + money(Number(row.total_budget));
      if (row && isYmd(row.end_date)) {
        var left = monthsLeft(today, row.end_date);
        bits += ' · ' + (left >= 0 ? 'ends ' + esc(fmtDate(row.end_date)) : 'ended ' + esc(fmtDate(row.end_date)));
      }
      if (!row) bits += ' <span class="lg-muted">(not in Grant accounts)</span>';
      return '<span class="lg-acct">' + bits + '</span>';
    }).join('');
    var potLines = pots.map(function (p) {
      var neg = typeof p.balance === 'number' && p.balance < 0;
      return '<div class="lg-pot">' + icon('banknotes') + ' <b>' + esc(p.name) + '</b>: balance <b class="' + (neg ? 'lg-danger' : '') + '">' + money(p.balance) + '</b>' +
        ' · ' + money(p.burn_per_month) + ' a month' +
        (S.runway(p) ? ' · <span class="' + (p.runway_months !== null && p.runway_months < 6 ? 'lg-warn' : '') + '">' + esc(S.runway(p)) + '</span>' : '') +
        (p.runs_out ? ' · <span class="lg-danger">runs out ' + esc(S.month(p.runs_out)) + '</span>' : '') +
        (p.end_date ? ' · award ends ' + esc(fmtDate(p.end_date)) : '') +
        ' <span class="lg-muted">(summary of ' + esc(S.month(m.summary.as_of_month)) + ')</span></div>';
    }).join('');
    var looseLines = loose.map(function (n) {
      if (!m.receipts) return '<div class="lg-pot lg-muted">Loading the receipts filed to <code>' + esc(n) + '</code>…</div>';
      var sum = m.receipts.filter(function (r) { return acctKey(r.account_number) === acctKey(n); })
        .reduce(function (s, r) { return s + (Number(r.amount) || 0); }, 0);
      return '<div class="lg-pot lg-muted">Receipts filed to <code>' + esc(n) + '</code>: ' + money(sum) +
        (m.summary ? ' · this account is in no pot of the monthly summary' : ' · upload the monthly summary on Finances › Grant accounts for the balance') + '</div>';
    }).join('');
    return '<div class="lg-money">' + '<div class="lg-accts">' + acctBits + '</div>' + potLines + looseLines + '</div>';
  }

  function rowHtml(f, today) {
    var comp = complianceHtml(f, today), mon = moneyHtml(f, today);
    return '<article class="lg-row" data-lg-grant="' + esc(f.id) + '"' + (f.color ? ' style="--rf-accent:' + esc(f.color) + '"' : '') + '>' +
      '<div class="lg-row-main">' +
        '<a class="lg-title" href="' + fociUrl(f.id) + '"><span class="lg-icon">' + iconOf(f) + '</span><span>' + esc(titleOf(f)) + '</span></a> ' + statusPill(f) +
        '<div class="lg-agency">' + esc([gmOf(f).agency, gmOf(f).mechanism].filter(Boolean).join(' · ') || 'Agency not set') + '</div>' +
        feedsHtml(f) +
      '</div>' +
      '<div class="lg-cell lg-when"><span class="lg-label">When</span>' + whenHtml(f, today) + '</div>' +
      '<div class="lg-cell lg-draft"><span class="lg-label">Draft</span>' + draftHtml(f) + '</div>' +
      '<div class="lg-cell lg-people"><span class="lg-label">People</span>' + peopleHtml(f) + '</div>' +
      (state.isAdmin
        ? '<div class="lg-cell lg-tools"><button type="button" class="rf-btn rf-btn-sm" data-lg-act="details" data-id="' + esc(f.id) + '" aria-label="Details for ' + esc(titleOf(f)) + '">' +
            icon('pencil-square') + ' Details</button></div>'
        : '') +
      ((comp || mon) ? '<div class="lg-extra">' + (comp ? '<div class="lg-chips">' + comp + '</div>' : '') + mon + '</div>' : '') +
    '</article>';
  }

  /* ── the Grants sub-tab ─────────────────────────────────────── */

  function renderGrants() {
    var host = grantsRoot();
    if (!host) return;
    if (!state.member) { host.innerHTML = '<div class="rf-band-empty">Grants are for lab members.</div>'; return; }
    if (!state.map) { host.innerHTML = '<p class="rf-loading">Loading the lab’s grants…</p>'; return; }
    var today = todayStr();
    var all = grants();
    var groups = {};
    all.forEach(function (g) { var k = groupOf(g); (groups[k] = groups[k] || []).push(g); });
    var canPropose = !state.isAdmin && RD.canPropose && RD.canPropose();
    var head = '<header class="lg-head">' +
      '<div><h2 class="lg-h">Grants' + (all.length ? ' <span class="rf-band-count">' + all.length + '</span>' : '') + '</h2>' +
        '<p class="lg-sub">Every grant on the research map, by where it stands and when it is due. A grant opens its review: aims, outputs, drafts and the people working under it. The proposal itself is written in the <a href="/rm/pages/paper-builder.html">Manuscript Builder</a>.' +
        (state.isAdmin ? ' Only you see the accounts and balances.' : '') + '</p></div>' +
      '<span class="lg-actions">' +
        '<button type="button" class="rf-btn rf-btn-sm" data-lg-act="refresh">' + icon('arrow-path') + ' Refresh</button>' +
        (state.isAdmin ? '<button type="button" class="rf-btn rf-btn-primary" data-lg-act="new">' + icon('plus') + ' New grant</button>'
          : canPropose ? '<button type="button" class="rf-btn" data-lg-act="propose">' + icon('plus') + ' Propose a grant</button>' : '') +
      '</span></header>';
    if (!all.length) { host.innerHTML = '<div class="lg">' + head + '<div class="rf-band-empty">No grants on the map yet.</div></div>'; return; }
    var body = GROUPS.filter(function (g) { return groups[g.key] && groups[g.key].length; }).map(function (g) {
      var list = sortGroup(g.key, groups[g.key]);
      return '<section class="lg-group" data-lg-group="' + g.key + '">' +
        '<h3 class="lg-group-h">' + esc(g.label) + ' <span class="rf-band-count">' + list.length + '</span></h3>' +
        (g.hint ? '<p class="lg-muted lg-group-hint">' + esc(g.hint) + '</p>' : '') +
        list.map(function (f) { return rowHtml(f, today); }).join('') +
      '</section>';
    }).join('');
    host.innerHTML = '<div class="lg">' + head + body + '</div>';
    hydrateNames(host);
  }

  /* ── the Current & pending sub-tab ──────────────────────────── */

  function onGrant(f, uid) {
    if (!uid) return false;
    return (f.member_uids || []).indexOf(uid) !== -1 || !!(f.member_effort && f.member_effort[uid]) || f.created_by === uid;
  }
  function periodCount(gm) {
    if (!isYmd(gm.period_start) || !isYmd(gm.period_end)) return 0;
    var a = gm.period_start.split('-').map(Number), b = gm.period_end.split('-').map(Number);
    var months = (b[0] - a[0]) * 12 + (b[1] - a[1]) + (b[2] >= a[2] ? 1 : 0);
    return Math.max(1, Math.ceil(months / 12));
  }
  function effortOf(f, uid) {
    var e = (f.member_effort || {})[uid] || {};
    return { pm: Array.isArray(e.pm) ? e.pm.filter(function (x) { return typeof x === 'number' && isFinite(x); }) : [], overlap: e.overlap || '' };
  }
  function pmText(f, uid, sep) {
    var e = effortOf(f, uid), gm = gmOf(f);
    if (!e.pm.length) return '';
    var y0 = isYmd(gm.period_start) ? Number(gm.period_start.slice(0, 4)) : null;
    return e.pm.map(function (v, i) {
      return (y0 ? 'Year ' + (y0 + i) : 'Budget period ' + (i + 1)) + ': ' + v.toFixed(2);
    }).join(sep || '\n');
  }

  /* The Common Form's fields for one entry, in its order. `need` marks a
   * required field that is empty. */
  function cpFields(f, uid, status) {
    var gm = gmOf(f);
    var obj = (gm.major_goals || '').trim(), fromLiner = false;
    if (!obj && f.one_liner) { obj = f.one_liner; fromLiner = true; }
    var e = effortOf(f, uid);
    var amt = typeof gm.amount_total === 'number' && isFinite(gm.amount_total) ? gm.amount_total : null;
    return [
      { label: 'Title', value: titleOf(f), need: true },
      { label: 'Status of support', value: status, need: true },
      { label: 'Proposal/active project award number', value: gm.award_number || '', note: gm.award_number ? '' : 'none yet; this field is optional' },
      { label: 'Source of support', value: gm.agency || '', need: true },
      { label: 'Primary place of performance', value: gm.place_of_performance || DEFAULT_PLACE, note: gm.place_of_performance ? '' : 'the default' },
      { label: 'Start date', value: mmYYYY(gm.period_start), need: true },
      { label: 'End date', value: mmYYYY(gm.period_end), need: true },
      { label: 'Total anticipated amount', value: amt === null ? '' : String(Math.round(amt)), show: amt === null ? '' : money(amt), need: true,
        note: amt === null ? '' : 'the whole period, indirect costs included' },
      { label: 'Person-months per year', value: pmText(f, uid), need: true, multiline: true },
      { label: 'Overall objectives', value: obj, need: true, multiline: true,
        note: fromLiner ? 'from the card’s one-liner' : '', over: obj.length > OBJ_MAX ? obj.length : 0 },
      { label: 'Statement of potential overlap', value: e.overlap || 'None', note: e.overlap ? '' : 'the default', multiline: !!e.overlap },
    ];
  }

  function cpEntry(f, uid, status, n) {
    var fields = cpFields(f, uid, status);
    var missing = fields.filter(function (x) { return (x.need && !x.value) || x.over; }).length;
    return '<article class="lg-cp" data-lg-cp="' + esc(f.id) + '">' +
      '<header class="lg-cp-head"><span class="lg-cp-n">' + n + '</span>' +
        '<a class="lg-cp-title" href="' + fociUrl(f.id) + '">' + esc(titleOf(f)) + '</a>' +
        '<span class="lg-pill lg-pill-' + (status === 'Current' ? 'current' : 'pending') + '">' + esc(status) + '</span>' +
        (missing ? '<span class="lg-chip lg-chip-warn">' + missing + ' to fill</span>' : '<span class="lg-chip lg-chip-ok">' + icon('check') + ' complete</span>') +
        (state.isAdmin ? '<button type="button" class="rf-btn rf-btn-sm" data-lg-act="details" data-id="' + esc(f.id) + '">' + icon('pencil-square') + ' Details</button>' : '') +
      '</header>' +
      '<dl class="lg-cp-fields">' + fields.map(function (x) {
        var i = state.copies.push(x.value) - 1;
        var bad = (x.need && !x.value) || x.over;
        return '<div class="lg-cp-f' + (bad ? ' lg-missing' : '') + '">' +
          '<dt>' + esc(x.label) + '</dt>' +
          '<dd' + (x.multiline ? ' class="lg-pre"' : '') + '>' +
            (x.value ? esc(x.show || x.value) : x.need ? '<span class="lg-missing-text">Missing</span>' : '<span class="lg-muted">—</span>') +
            (x.note ? ' <span class="lg-muted">(' + esc(x.note) + ')</span>' : '') +
            (x.over ? ' <span class="lg-danger">' + x.over + ' characters; the form takes ' + OBJ_MAX + '</span>' : '') +
          '</dd>' +
          (x.value ? '<button type="button" class="lg-copy" data-lg-copy="' + i + '" aria-label="Copy ' + esc(x.label) + '">' + icon('clipboard-document-list') + '</button>' : '<span></span>') +
        '</div>';
      }).join('') + '</dl>' +
    '</article>';
  }

  function cpLists(uid) {
    var today = todayStr();
    var mine = grants().filter(function (f) { return RD.isApproved(f) && onGrant(f, uid); });
    var current = [], pending = [], writing = [];
    mine.forEach(function (f) {
      var end = gmOf(f).period_end;
      if (f.status === 'awarded' || (f.status === 'completed' && isYmd(end) && end >= today)) current.push(f);
      else if (f.status === 'submitted') pending.push(f);
      else if (f.status === 'in_preparation') writing.push(f);
    });
    var t = function (a, b) { return titleOf(a).localeCompare(titleOf(b)); };
    current.sort(t); pending.sort(t); writing.sort(t);
    var included = writing.filter(function (f) { return state.include[f.id]; });
    return { current: current, pending: pending.concat(included), writing: writing };
  }

  function personName(uid) { return nameOf(uid) || (state.me && uid === state.me.uid ? 'You' : '…'); }

  function cpText(uid) {
    var L = cpLists(uid), n = 0, out = [];
    out.push('Current and pending (other) support — ' + personName(uid) + ' — ' + fmtDate(todayStr()));
    [['Current', L.current], ['Pending', L.pending]].forEach(function (pair) {
      pair[1].forEach(function (f) {
        n++;
        out.push('');
        out.push(n + '. ' + titleOf(f));
        cpFields(f, uid, pair[0]).slice(1).forEach(function (x) {
          var v = x.value ? x.value : '[missing]';
          out.push(x.label + ': ' + (x.multiline && x.value.indexOf('\n') !== -1 ? '\n' + v : v));
        });
      });
    });
    if (!n) out.push('', 'Nothing on the map is current or pending for this person.');
    return out.join('\n');
  }

  function renderSupport() {
    var host = supportRoot();
    if (!host) return;
    if (!state.member) { host.innerHTML = '<div class="rf-band-empty">Current &amp; pending is for lab members.</div>'; return; }
    if (!state.map) { host.innerHTML = '<p class="rf-loading">Loading the lab’s grants…</p>'; return; }
    if (state.isAdmin && !state.roster) {
      host.innerHTML = '<p class="rf-loading">Loading the lab roster…</p>';
      loadRoster().then(renderSupport);
      return;
    }
    var uid = state.person || (state.me && state.me.uid);
    state.copies = [];
    var L = cpLists(uid);
    var picker = state.isAdmin
      ? '<label class="lg-picker">Whose? <select data-lg-person>' + state.roster.map(function (u) {
          return '<option value="' + esc(u.uid) + '"' + (u.uid === uid ? ' selected' : '') + '>' + esc(u.name) + '</option>';
        }).join('') + '</select></label>'
      : '';
    var n = 0;
    function section(label, list, status, empty) {
      return '<section class="lg-cp-sec"><h3 class="lg-group-h">' + esc(label) + ' <span class="rf-band-count">' + list.length + '</span></h3>' +
        (list.length ? list.map(function (f) { n++; return cpEntry(f, uid, status, n); }).join('') : '<p class="lg-muted">' + esc(empty) + '</p>') +
      '</section>';
    }
    var html = '<div class="lg lg-support">' +
      '<header class="lg-head"><div><h2 class="lg-h">Current &amp; pending support' + (state.isAdmin ? '' : ' — yours') + '</h2>' +
        '<p class="lg-sub">What SciENcv’s Current and Pending (Other) Support form asks, for every grant on the map ' +
        (state.isAdmin ? 'the person is on' : 'you are on') + ', in the form’s order. Copy each field into SciENcv: NIH and NSF accept only the PDF SciENcv makes.</p></div>' +
        '<span class="lg-actions">' + picker +
          '<button type="button" class="rf-btn rf-btn-sm" data-lg-act="copy-all">' + icon('clipboard-document-list') + ' Copy all</button></span>' +
      '</header>' +
      section('Current', L.current, 'Current', 'No awarded grant on the map has this person on it.') +
      section('Pending', L.pending, 'Pending', 'No submitted grant on the map has this person on it.');
    if (L.writing.length) {
      html += '<section class="lg-cp-sec lg-writing"><h3 class="lg-group-h">Being written <span class="rf-band-count">' + L.writing.length + '</span></h3>' +
        '<p class="lg-muted">The form counts the proposal you are submitting as pending. Tick it to list it above.</p>' +
        '<ul class="lg-include">' + L.writing.map(function (f) {
          return '<li><label><input type="checkbox" data-lg-include="' + esc(f.id) + '"' + (state.include[f.id] ? ' checked' : '') + '> ' +
            esc(titleOf(f)) + (deadlineOf(f) ? ' <span class="lg-muted">(due ' + esc(fmtDate(deadlineOf(f))) + ')</span>' : '') + '</label></li>';
        }).join('') + '</ul></section>';
    }
    html += '<p class="lg-note">' + icon('document-text') + ' Not listed here, because it is not on the map: support for this person on someone else’s grant, gifts and donations, and in-kind contributions worth $5,000 or more. Add those in SciENcv. SciENcv also fills the name, ORCID, position and organization from the profile.</p>';
    host.innerHTML = html + '</div>';
  }

  /* ── Details (admin) ────────────────────────────────────────── */

  async function openDetails(id) {
    var f = byId(id);
    if (!f || !state.isAdmin) return;
    var m = RD.modal({ title: 'Details — ' + titleOf(f), wide: true });
    m.body.innerHTML = '<p class="rf-empty-sm">Loading the accounts, protocols and roster…</p>';
    await Promise.all([loadMoney([]), loadCompliance(), loadRoster()]);
    if (!m.el.isConnected) return;
    var gm = gmOf(f);
    var links = f.links || {};
    var accts = gm.account_numbers || [];
    var comp = links.compliance_ids || [];
    var feeds = links.feeds_grant_ids || [];
    // V4.150 — what it may feed: every other grant on the map but the ones that already feed it.
    var feeders = RD.feedersOf(f, grants()).map(function (g) { return g.id; });
    var feedable = grants().filter(function (g) { return g.id !== f.id && feeders.indexOf(g.id) === -1; });
    var projects = (state.money && state.money.projects) || [];
    var people = [];
    function addP(u) { if (u && people.indexOf(u) === -1) people.push(u); }
    (f.member_uids || []).forEach(addP);
    Object.keys(f.member_effort || {}).forEach(addP);
    addP(f.created_by); addP(state.me && state.me.uid);
    var nPeriods = Math.max(periodCount(gm), 1);
    people.forEach(function (u) { nPeriods = Math.max(nPeriods, effortOf(f, u).pm.length); });

    var knownAccts = projects.map(function (p) { return acctKey(p.account_number); });
    var orphanAccts = accts.filter(function (n) { return knownAccts.indexOf(acctKey(n)) === -1; });

    function effortRows() {
      return people.map(function (u) {
        var e = effortOf(f, u);
        var cells = '';
        for (var i = 0; i < nPeriods; i++) {
          var v = e.pm[i];
          cells += '<td><input type="number" min="0" max="12" step="0.01" inputmode="decimal" data-lg-pm="' + esc(u) + '" data-i="' + i + '"' +
            ' value="' + (typeof v === 'number' ? esc(String(v)) : '') + '" aria-label="Person-months, period ' + (i + 1) + '"></td>';
        }
        return '<tr data-lg-eff="' + esc(u) + '"><th scope="row">' + nameSpan(u) + '</th>' + cells +
          '<td><input type="text" data-lg-ov="' + esc(u) + '" value="' + esc(e.overlap) + '" placeholder="None" aria-label="Statement of potential overlap"></td></tr>';
      }).join('');
    }
    function periodHeads() {
      var y0 = isYmd(gm.period_start) ? Number(gm.period_start.slice(0, 4)) : null;
      var h = '';
      for (var i = 0; i < nPeriods; i++) h += '<th scope="col">' + (y0 ? 'Year ' + (y0 + i) : 'Period ' + (i + 1)) + '</th>';
      return h;
    }
    /* The effort table and its tools: redrawn on + Period, − Last period and
     * Add a person, keeping what was typed. The rest of the form is drawn once. */
    function effortBoxHtml() {
      return '<div class="lg-effort-wrap"><table class="lg-effort"><caption>Person-months per budget period' +
          (periodCount(gm) ? '' : ' <span class="lg-muted">(set the period dates on the card to label the years)</span>') + '</caption>' +
          '<thead><tr><th scope="col">Person</th>' + periodHeads() + '<th scope="col">Statement of potential overlap</th></tr></thead>' +
          '<tbody>' + effortRows() + '</tbody></table></div>' +
        '<div class="lg-effort-tools">' +
          '<button type="button" class="rf-btn rf-btn-sm" data-lg-d="add-period">' + icon('plus') + ' Period</button>' +
          '<button type="button" class="rf-btn rf-btn-sm" data-lg-d="drop-period"' + (nPeriods <= 1 ? ' disabled' : '') + '>' + icon('x-mark') + ' Last period</button>' +
          '<label>Add a person <select data-lg-add-person><option value="">—</option>' +
            (state.roster || []).filter(function (u) { return people.indexOf(u.uid) === -1; }).map(function (u) {
              return '<option value="' + esc(u.uid) + '">' + esc(u.name) + '</option>';
            }).join('') + '</select></label>' +
        '</div>';
    }
    function drawEffort() {
      var typed = collectEffort();
      var box = m.body.querySelector('[data-lg-effort-box]');
      if (!box) return;
      box.innerHTML = effortBoxHtml();
      restoreEffort(typed);
      hydrateNames(box);
    }
    function draw() {
      m.body.innerHTML =
        '<form class="lg-details" data-lg-details novalidate>' +
          '<fieldset class="rf-template"><legend>Accounts that pay for it</legend>' +
            (projects.length || orphanAccts.length
              ? '<div class="lg-ticks">' + projects.map(function (p) {
                  var n = p.account_number || '';
                  return '<label class="rf-inline-check"><input type="checkbox" data-lg-acct value="' + esc(n) + '"' +
                    (accts.some(function (a) { return acctKey(a) === acctKey(n); }) ? ' checked' : '') + '> ' +
                    esc(p.name || n) + ' <code>' + esc(n) + '</code>' + (p.status ? ' <span class="lg-muted">' + esc(p.status) + '</span>' : '') + '</label>';
                }).concat(orphanAccts.map(function (n) {
                  return '<label class="rf-inline-check"><input type="checkbox" data-lg-acct value="' + esc(n) + '" checked> <code>' + esc(n) + '</code> <span class="lg-muted">(no longer in Grant accounts)</span></label>';
                })).join('') + '</div>'
              : '<p class="lg-muted">No accounts yet. Add them on Finances › Grant accounts.</p>') +
          '</fieldset>' +
          '<fieldset class="rf-template"><legend>Feeds into</legend>' +
            '<p class="lg-muted lg-feeds-hint">The larger grants this one is meant to carry, such as the R01 a pilot award prepares.</p>' +
            (feedable.length
              ? '<div class="lg-ticks">' + feedable.map(function (g) {
                  var meta = [gmOf(g).agency, gmOf(g).mechanism].filter(Boolean).join(' · ');
                  return '<label class="rf-inline-check"><input type="checkbox" data-lg-feeds value="' + esc(g.id) + '"' + (feeds.indexOf(g.id) !== -1 ? ' checked' : '') + '> ' +
                    esc(titleOf(g)) + (meta ? ' <span class="lg-muted">' + esc(meta) + '</span>' : '') + '</label>';
                }).join('') + '</div>'
              : '<p class="lg-muted">No other grant on the map.</p>') +
          '</fieldset>' +
          '<fieldset class="rf-template"><legend>IACUC and IRB protocols</legend>' +
            ((state.compliance || []).length
              ? '<div class="lg-ticks">' + state.compliance.map(function (p) {
                  return '<label class="rf-inline-check"><input type="checkbox" data-lg-comp value="' + esc(p.id) + '"' + (comp.indexOf(p.id) !== -1 ? ' checked' : '') + '> ' +
                    (p.protocolType === 'irb' ? 'IRB' : 'IACUC') + ' ' + esc(p.protocol_number || '') + ' — ' + esc(p.title || '') +
                    (isYmd(p.expiration_date) ? ' <span class="lg-muted">expires ' + esc(fmtDate(p.expiration_date)) + '</span>' : '') + '</label>';
                }).join('') + '</div>'
              : '<p class="lg-muted">No protocols on the Compliance page.</p>') +
          '</fieldset>' +
          '<fieldset class="rf-template"><legend>For Current &amp; pending</legend>' +
            '<div class="rf-field-row">' +
              '<div class="rf-field"><label for="lg-amt">Total amount (USD)</label><input id="lg-amt" type="number" min="0" step="1" data-lg-f="amount_total" value="' +
                (typeof gm.amount_total === 'number' ? esc(String(gm.amount_total)) : '') + '" placeholder="whole period, with indirect"></div>' +
              '<div class="rf-field rf-grow"><label for="lg-place">Primary place of performance</label><input id="lg-place" type="text" data-lg-f="place" value="' +
                esc(gm.place_of_performance || '') + '" placeholder="' + esc(DEFAULT_PLACE) + '"></div>' +
            '</div>' +
            '<div class="rf-field rf-grow"><label for="lg-obj">Overall objectives <span class="lg-muted" data-lg-count></span></label>' +
              '<textarea id="lg-obj" rows="4" data-lg-f="objectives" placeholder="' + esc(f.one_liner || 'The overall objectives, in at most 1500 characters') + '">' + esc(gm.major_goals || '') + '</textarea></div>' +
            '<div data-lg-effort-box>' + effortBoxHtml() + '</div>' +
          '</fieldset>' +
          '<div class="rf-modal-actions"><span class="rf-modal-err" hidden></span>' +
            '<button type="button" class="rf-btn" data-lg-d="cancel">Cancel</button>' +
            '<button type="submit" class="rf-btn rf-btn-primary" data-lg-d="save">Save</button>' +
          '</div>' +
        '</form>';
      count();
      hydrateNames(m.body);
    }
    function collectEffort() {
      var out = {};
      if (!m.body.querySelector('[data-lg-eff]')) return out;
      people.forEach(function (u) {
        var pm = [];
        m.body.querySelectorAll('[data-lg-pm="' + CSS.escape(u) + '"]').forEach(function (el) { pm[Number(el.getAttribute('data-i'))] = el.value; });
        var ov = m.body.querySelector('[data-lg-ov="' + CSS.escape(u) + '"]');
        out[u] = { pm: pm, overlap: ov ? ov.value : '' };
      });
      return out;
    }
    function restoreEffort(typed) {
      Object.keys(typed || {}).forEach(function (u) {
        (typed[u].pm || []).forEach(function (v, i) {
          var el = m.body.querySelector('[data-lg-pm="' + CSS.escape(u) + '"][data-i="' + i + '"]');
          if (el) el.value = v;
        });
        var ov = m.body.querySelector('[data-lg-ov="' + CSS.escape(u) + '"]');
        if (ov) ov.value = typed[u].overlap;
      });
    }
    function count() {
      var ta = m.body.querySelector('[data-lg-f="objectives"]'), c = m.body.querySelector('[data-lg-count]');
      if (ta && c) { c.textContent = ta.value.length + ' / ' + OBJ_MAX; c.classList.toggle('lg-danger', ta.value.length > OBJ_MAX); }
    }
    function showErr(msg) { var e = m.body.querySelector('.rf-modal-err'); if (e) { e.textContent = msg; e.hidden = !msg; } }

    async function save() {
      var amtEl = m.body.querySelector('[data-lg-f="amount_total"]');
      var amtRaw = amtEl.value.trim();
      var amt = amtRaw === '' ? null : Number(amtRaw);
      if (amt !== null && (!isFinite(amt) || amt < 0)) { showErr('The total amount must be a number of dollars.'); amtEl.focus(); return; }
      var obj = m.body.querySelector('[data-lg-f="objectives"]').value.trim();
      if (obj.length > OBJ_MAX) { showErr('Overall objectives: ' + obj.length + ' characters; the form takes ' + OBJ_MAX + '.'); return; }
      var place = m.body.querySelector('[data-lg-f="place"]').value.trim();
      var typed = collectEffort(), effort = {}, bad = null;
      Object.keys(typed).forEach(function (u) {
        var pm = [];
        for (var i = 0; i < nPeriods; i++) {
          var raw = (typed[u].pm[i] == null ? '' : String(typed[u].pm[i])).trim();
          var v = raw === '' ? 0 : Number(raw);
          if (!isFinite(v) || v < 0 || v > 12) bad = 'Person-months are between 0 and 12 for a period.';
          pm.push(Math.round(v * 100) / 100);
        }
        var ov = (typed[u].overlap || '').trim();
        var any = pm.some(function (v) { return v > 0; });
        if (any || ov) effort[u] = { pm: pm, overlap: ov };
      });
      if (bad) { showErr(bad); return; }
      var acctNums = Array.prototype.map.call(m.body.querySelectorAll('[data-lg-acct]:checked'), function (el) { return el.value; });
      var compIds = Array.prototype.map.call(m.body.querySelectorAll('[data-lg-comp]:checked'), function (el) { return el.value; });
      var feedIds = Array.prototype.map.call(m.body.querySelectorAll('[data-lg-feeds]:checked'), function (el) { return el.value; });
      var patch = { member_effort: effort };
      var gmNext = { account_numbers: acctNums, amount_total: amt, major_goals: obj, place_of_performance: place };
      if (f.grant_meta && typeof f.grant_meta === 'object') {
        Object.keys(gmNext).forEach(function (k) { patch['grant_meta.' + k] = gmNext[k]; });
      } else {
        patch.grant_meta = Object.assign({ target_deadline: 'TBD' }, gmNext);
      }
      if (f.links && typeof f.links === 'object') { patch['links.compliance_ids'] = compIds; patch['links.feeds_grant_ids'] = feedIds; }
      else patch.links = { compliance_ids: compIds, feeds_grant_ids: feedIds };
      var btn = m.body.querySelector('[data-lg-d="save"]');
      btn.disabled = true; showErr('');
      try {
        await RD.update(f.id, patch);
        m.close();
        toast('success', 'Saved.');
        await reloadMap();   // → rf:map-loaded → ensureData reads the receipts if a new account needs them
      } catch (e) {
        btn.disabled = false;
        showErr('Saving failed: ' + ((e && e.message) || e));
      }
    }

    draw();
    m.body.addEventListener('input', function (e) { if (e.target.matches('[data-lg-f="objectives"]')) count(); });
    m.body.addEventListener('change', function (e) {
      var sel = e.target.closest('[data-lg-add-person]');
      if (sel && sel.value) { people.push(sel.value); drawEffort(); }
    });
    m.body.addEventListener('submit', function (e) { e.preventDefault(); save(); });
    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-lg-d]');
      if (!b) return;
      var d = b.getAttribute('data-lg-d');
      if (d === 'cancel') m.close();
      else if (d === 'add-period') { nPeriods++; drawEffort(); }
      else if (d === 'drop-period' && nPeriods > 1) { nPeriods--; drawEffort(); }
    });
  }

  /* ── actions ────────────────────────────────────────────────── */

  async function reloadMap() {
    if (state.map && state.map.reload) { await state.map.reload(); }   // research.js re-shares → rf:map-loaded → render
    else renderAll();
  }

  /* seed (V4.149): the composer's pre-fill — Funding's Start a grant names the concept, funder and mechanism.
   * onDone(card) runs once the card (and, for the admin, its draft) is made. Callable before this tab was shown. */
  async function newGrant(seed, onDone) {
    start();
    if (!state.map && window.RESEARCH_MAP) state.map = window.RESEARCH_MAP;
    if (!window.RESEARCH_COMPOSER || !state.map) return;
    var before = {};
    (state.map.all || []).forEach(function (c) { before[c.id] = 1; });
    RESEARCH_COMPOSER.openCreate('grant', async function () {
      await reloadMap();
      if (!state.isAdmin) return;
      var made = (state.map.all || []).filter(function (c) {
        return c.level === 'grant' && !before[c.id] && (!c.created_by || c.created_by === state.me.uid);
      })[0];
      if (made && window.RESEARCH_CREATE) {
        var row = await RESEARCH_CREATE.promoteGrantIdea(made, null, { quiet: true });
        if (row) await reloadMap();
      }
      if (typeof onDone === 'function') onDone(made || null);
    }, seed || null, state.map.all);
  }

  async function startDraft(id) {
    var f = byId(id);
    if (!f || !window.RESEARCH_CREATE || state.busy) return;
    state.busy = true;
    try {
      var row = await RESEARCH_CREATE.promoteGrantIdea(f, null, { quiet: true });
      if (row) await reloadMap();
    } finally { state.busy = false; }
  }

  function copy(text, what) {
    function done() { toast('success', (what || 'Copied') + '.'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('error', 'Copy failed: select the text by hand.'); }
      ta.remove();
    }
  }

  function onClick(e) {
    var b = e.target.closest && e.target.closest('[data-lg-act], [data-lg-copy]');
    if (!b) return;
    if (b.hasAttribute('data-lg-copy')) {
      var v = state.copies[Number(b.getAttribute('data-lg-copy'))];
      if (v != null) copy(v, 'Copied');
      return;
    }
    var act = b.getAttribute('data-lg-act'), id = b.getAttribute('data-id');
    if (act === 'details') openDetails(id);
    else if (act === 'new') newGrant(null);
    else if (act === 'propose' && window.RESEARCH_COMPOSER && state.map) RESEARCH_COMPOSER.openCreate('grant', reloadMap, null, state.map.all);
    else if (act === 'start-draft') startDraft(id);
    else if (act === 'copy-all') copy(cpText(state.person || state.me.uid), 'Copied the whole list');
    else if (act === 'refresh') {
      state.compliance = null; state.money = null; state.receiptsLoading = null; state.roster = state.isAdmin ? null : state.roster;
      reloadMap().then(function () { ensureData(); });
    }
  }
  function onChange(e) {
    var sel = e.target.closest && e.target.closest('[data-lg-person]');
    if (sel) { state.person = sel.value; state.include = {}; renderSupport(); hydrateNames(supportRoot()); return; }
    var inc = e.target.closest && e.target.closest('[data-lg-include]');
    if (inc) { state.include[inc.getAttribute('data-lg-include')] = inc.checked; renderSupport(); }
  }

  /* ── the grant's review (research-grant-review.js) ──────────── */

  /* Fills `sec` with the grant's protocols (everyone) and, for the admin,
   * its accounts and Details; removes `sec` when there is nothing to show. */
  async function fillReview(sec, grant) {
    if (!sec || !grant) return;
    start();
    if (!state.member) { sec.remove(); return; }
    var hasComp = ((grant.links || {}).compliance_ids || []).length > 0;
    var feeds = feedsHtml(grant);   // V4.150 — shown to every lab member
    if (!hasComp && !feeds && !state.isAdmin) { sec.remove(); return; }
    sec.innerHTML = '<h2>Funding &amp; compliance</h2><p class="rf-empty-sm">Loading…</p>';
    await Promise.all([hasComp ? loadCompliance() : null, state.isAdmin ? loadMoney([grant]) : null]);
    if (!sec.isConnected) return;
    var today = todayStr();
    var comp = complianceHtml(grant, today), mon = moneyHtml(grant, today);
    sec.innerHTML = '<div class="rf-sec-head"><h2>' + icon('banknotes') + ' Funding &amp; compliance</h2>' +
      (state.isAdmin ? '<button type="button" class="rf-btn rf-btn-sm" data-lg-act="details" data-id="' + esc(grant.id) + '">' + icon('pencil-square') + ' Details</button>' : '') +
      '</div>' +
      '<div class="lg-extra lg-review">' + feeds + (comp ? '<div class="lg-chips">' + comp + '</div>' : '') +
        (mon || (state.isAdmin ? '<p class="lg-muted">No account linked. Use Details to link one, and to fill in what Current &amp; pending needs.</p>' : '')) +
      '</div>';
    if (!sec._lgWired) { sec._lgWired = true; sec.addEventListener('click', onClick); }
  }

  /* ── wiring ─────────────────────────────────────────────────── */

  /* What the shown sub-tabs need beyond the cards. Waits for the map: which
   * reads are needed depends on what the cards name. */
  function ensureData() {
    if (!state.map) return;
    var all = grants();
    var any = all.some(function (g) { return ((g.links || {}).compliance_ids || []).length; });
    var jobs = [];
    if (any && !state.compliance) jobs.push(loadCompliance());
    if (state.isAdmin && state.shown.grants && (!state.money || needsReceipts(all))) jobs.push(loadMoney(all));
    if (jobs.length) Promise.all(jobs).then(renderAll);
  }

  function renderAll() {
    if (state.shown.grants) renderGrants();
    if (state.shown.support) renderSupport();
  }

  function start() {
    if (state.started) return;
    if (typeof firebridge === 'undefined' || !firebridge.getUser || !firebridge.getUser()) return;
    state.started = true;
    state.me = firebridge.getUser();
    state.isAdmin = !!(firebridge.isAdmin && firebridge.isAdmin());
    state.member = !(firebridge.isLabMember && !firebridge.isLabMember());
    if (state.me && state.me.displayName) state.names[state.me.uid] = state.me.displayName;
    [grantsRoot(), supportRoot()].forEach(function (h) {
      if (!h || h._lgWired) return;
      h._lgWired = true;
      h.addEventListener('click', onClick);
      h.addEventListener('change', onChange);
    });
    if (window.RESEARCH_MAP && !state.map) state.map = window.RESEARCH_MAP;
  }

  document.addEventListener('lm:show', function (e) {
    var d = e.detail || {};
    if (d.tab !== 'grants' || !d.ready) return;
    start();
    if (!state.started) return;
    if (d.sub === 'grants' || d.sub === 'support') {
      var first = !state.shown[d.sub];
      state.shown[d.sub] = true;
      if (first) {
        if (d.sub === 'grants') renderGrants(); else renderSupport();
        ensureData();
      }
    }
  });
  document.addEventListener('rf:map-loaded', function (e) {
    state.map = e.detail || window.RESEARCH_MAP;
    if (!state.started) return;
    renderAll();
    if (state.shown.grants || state.shown.support) ensureData();   // V4.149: Funding and the map's Start a grant start this module too
  });

  window.LAB_GRANTS = {
    state: state,
    newGrant: newGrant,   // V4.149 — Funding's Start a grant
    fillReview: fillReview,
    openDetails: openDetails,
    cpText: cpText,
    _periodCount: periodCount,
  };
})();
