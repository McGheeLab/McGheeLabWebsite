/* outcomes.js — V4.152: Outcomes, a week's results logged.
 * ============================================================================
 * rm/pages/outcomes.html. The "Results" step of the Student research workflow
 * (CodeLog/ClaudesPlan/V4.151_workflow_pages.md): a person's My Week items for
 * one week, grouped by what came of them.
 *
 *   ?who=<uid>         whose week (default: you). The existing dayPlans rule
 *                      lets the owner, their mentors and an admin read it.
 *   ?week=<YYYY-MM-DD> any day of the week shown (default: today). Monday..Sunday.
 *   ?view=outcomes     (default) grouped: Result · Barrier · No result · No outcome yet
 *   ?view=week         the week by day, read-only. The workflow page shows this in
 *                      place of My Week when the person picker names someone else.
 *
 * Read-only. On your own week an item with no outcome links to My Week's day
 * view, where the outcome is recorded (my-week.js, V3.853).
 *
 * DATA. One query per week shown: userData/{who}/dayPlans where date in
 * [Monday, Sunday] (one field, no index; the same read as pmr-week-assemble.js).
 * The person's name: users/{who}, read once. Nothing listens.
 *
 * The pure parts (weekRange, group, sortItems, shiftWeek) are window.OUTCOMES,
 * and this file loads in node for scripts/tests/outcomes.test.mjs.
 * ============================================================================ */
(function (root) {
  'use strict';

  /* ── pure ─────────────────────────────────────────────────────── */

  var DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) ? d : null;
  }
  function today() { return fmt(new Date()); }
  function isDate(s) { return !!parse(s); }

  /** The Monday..Sunday week holding `dateStr` (YYYY-MM-DD, local).
   * { start, end, days: [7 × YYYY-MM-DD] }; an unreadable date means today. */
  function weekRange(dateStr) {
    var d = parse(dateStr) || parse(today());
    var dow = d.getDay();                      // 0 = Sunday
    var mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (dow === 0 ? -6 : 1 - dow));
    var days = [];
    for (var i = 0; i < 7; i++) days.push(fmt(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i)));
    return { start: days[0], end: days[6], days: days };
  }

  /** The Monday `n` weeks from the week holding `dateStr`. */
  function shiftWeek(dateStr, n) {
    var d = parse(weekRange(dateStr).start);
    return fmt(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * (n || 0)));
  }

  /** By date, then start time (untimed last within a day), then title. */
  function sortItems(items) {
    return (items || []).slice().sort(function (a, b) {
      var da = String(a.date || ''), db = String(b.date || '');
      if (da !== db) return da < db ? -1 : 1;
      var ta = a.startTime || '99:99', tb = b.startTime || '99:99';
      if (ta !== tb) return ta < tb ? -1 : 1;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
  }

  /* What came of an item. A recorded outcome is its kind; no outcome yet —
   * planned, done, or skipped without one — is "waiting" (My Week asks the
   * same items for an outcome). A cancelled item is not counted at all. */
  var KINDS = ['result', 'barrier', 'no_result', 'waiting'];
  function kindOf(it) {
    var k = it && it.outcome && it.outcome.kind;
    return (k === 'result' || k === 'barrier' || k === 'no_result') ? k : 'waiting';
  }
  function counts(it) { return !!it && it.id !== '_prefs' && it.status !== 'cancelled'; }

  /** { result: [], barrier: [], no_result: [], waiting: [], total } — each sorted. */
  function group(items) {
    var out = { result: [], barrier: [], no_result: [], waiting: [], total: 0 };
    sortItems((items || []).filter(counts)).forEach(function (it) {
      out[kindOf(it)].push(it);
      out.total++;
    });
    return out;
  }

  /** { 'YYYY-MM-DD': [items] } for each day of the week, sorted; cancelled dropped. */
  function byDay(items, range) {
    var out = {};
    range.days.forEach(function (d) { out[d] = []; });
    sortItems((items || []).filter(counts)).forEach(function (it) {
      if (out[it.date]) out[it.date].push(it);
    });
    return out;
  }

  /** A day's short label: "Mon 7". */
  function dayLabel(dateStr) {
    var d = parse(dateStr);
    if (!d) return String(dateStr || '');
    return DAY_NAMES[(d.getDay() + 6) % 7] + ' ' + d.getDate();
  }

  /** "Dec 7 – 13, 2026" / "Dec 28, 2026 – Jan 3, 2027". */
  function weekLabel(range) {
    var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var a = parse(range.start), b = parse(range.end);
    if (a.getFullYear() !== b.getFullYear()) {
      return M[a.getMonth()] + ' ' + a.getDate() + ', ' + a.getFullYear() + ' – ' + M[b.getMonth()] + ' ' + b.getDate() + ', ' + b.getFullYear();
    }
    if (a.getMonth() !== b.getMonth()) {
      return M[a.getMonth()] + ' ' + a.getDate() + ' – ' + M[b.getMonth()] + ' ' + b.getDate() + ', ' + b.getFullYear();
    }
    return M[a.getMonth()] + ' ' + a.getDate() + ' – ' + b.getDate() + ', ' + b.getFullYear();
  }

  /** The links an outcome carries: its cards (V3.853) then its notebook entries. */
  function linksOf(it) {
    var o = (it && it.outcome) || {};
    var out = [];
    (Array.isArray(o.links) ? o.links : []).forEach(function (l) {
      if (!l || !l.url) return;
      out.push({ url: l.url, title: l.title || l.boardTitle || (l.kind === 'notebook_item' ? 'Notebook card' : 'Figure board card'),
                 kind: l.kind === 'notebook_item' ? 'notebook' : (l.kind === 'figure_board_item' ? 'board' : 'link') });
    });
    (Array.isArray(o.notebook_entry_ids) ? o.notebook_entry_ids : []).forEach(function (id) {
      if (!id) return;
      out.push({ url: '/rm/pages/notebook.html?entry=' + encodeURIComponent(id), title: 'Notebook entry', kind: 'notebook' });
    });
    return out;
  }

  var api = {
    KINDS: KINDS, weekRange: weekRange, shiftWeek: shiftWeek, sortItems: sortItems,
    kindOf: kindOf, group: group, byDay: byDay, dayLabel: dayLabel, weekLabel: weekLabel,
    linksOf: linksOf, isDate: isDate,
  };
  root.OUTCOMES = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  /* ── the page ─────────────────────────────────────────────────── */
  if (typeof document === 'undefined') return;

  var TYPE_ICONS = { work: 'target', equipment: 'microscope', task: 'check-circle', meeting: 'users',
                     reading: 'book-open', order: 'shopping-cart', help: 'lifebuoy' };
  var KIND_META = {
    result:    { icon: 'check-circle', label: 'Result', plural: 'Results' },
    barrier:   { icon: 'construction', label: 'Barrier', plural: 'Barriers' },
    no_result: { icon: 'x-circle', label: 'No result', plural: 'No result' },
    waiting:   { icon: 'clock', label: 'No outcome yet', plural: 'No outcome yet' },
  };
  var STATUS_LABEL = { planned: 'Planned', done: 'Done', skipped: 'Skipped' };

  var state = { me: null, who: null, own: true, name: '', week: today(), view: 'outcomes',
                items: [], loading: true, error: '', seq: 0 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name) { return (root.ICON && ICON.svg) ? ICON.svg(name) : ''; }
  function rootEl() { return document.getElementById('outcomes-root'); }
  function safeUrl(u) {
    u = String(u || '');
    return (/^(https?:)?\/\//i.test(u) || u.charAt(0) === '/') ? u : '#';
  }

  function writeUrl() {
    var q = new URLSearchParams(location.search);
    if (state.own) q.delete('who'); else q.set('who', state.who);
    var thisWeek = weekRange(today()).start;
    var shown = weekRange(state.week).start;
    if (shown === thisWeek) q.delete('week'); else q.set('week', shown);
    if (state.view === 'outcomes') q.delete('view'); else q.set('view', state.view);
    var s = q.toString();
    try { history.replaceState(history.state, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) { /* sandbox */ }
  }

  async function load() {
    var seq = ++state.seq;
    var range = weekRange(state.week);
    state.loading = true;
    state.error = '';
    render();
    try {
      var snap = await firebridge.db().collection('userData').doc(state.who).collection('dayPlans')
        .where('date', '>=', range.start).where('date', '<=', range.end).get();
      if (seq !== state.seq) return;
      state.items = snap.docs.filter(function (d) { return d.id !== '_prefs'; })
        .map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    } catch (err) {
      if (seq !== state.seq) return;
      state.items = [];
      state.error = (err && err.code === 'permission-denied')
        ? 'You cannot see this person’s week. Their mentors and the lab admin can.'
        : 'Could not load this week: ' + ((err && err.message) || err);
    }
    state.loading = false;
    render();
  }

  function headerHtml(range) {
    var whose = state.own ? 'Your week' : (esc(state.name || 'This person') + '’s week');
    var thisWeek = weekRange(today()).start === range.start;
    return '<div class="oc-head">' +
      '<div class="oc-who">' + whose + '</div>' +
      '<div class="oc-weekbar" role="group" aria-label="Week">' +
        '<button type="button" class="oc-btn oc-icon" data-oc="prev" title="Previous week" aria-label="Previous week">' + icon('chevron-left') + '</button>' +
        '<span class="oc-week">' + esc(weekLabel(range)) + '</span>' +
        '<button type="button" class="oc-btn oc-icon" data-oc="next" title="Next week" aria-label="Next week">' + icon('chevron-right') + '</button>' +
        (thisWeek ? '' : '<button type="button" class="oc-btn" data-oc="today">This week</button>') +
      '</div>' +
      '<div class="oc-views" role="tablist">' +
        ['outcomes', 'week'].map(function (v) {
          var on = state.view === v;
          return '<button type="button" role="tab" class="oc-view' + (on ? ' active' : '') + '" aria-selected="' + on + '" data-oc-view="' + v + '">' +
            (v === 'outcomes' ? 'Outcomes' : 'Week') + '</button>';
        }).join('') +
      '</div>' +
    '</div>';
  }

  function itemRow(it, opts) {
    opts = opts || {};
    var k = kindOf(it);
    var o = it.outcome || {};
    var links = linksOf(it);
    var time = it.startTime ? esc(it.startTime) + (it.endTime ? '–' + esc(it.endTime) : '') : '';
    var meta = [];
    if (opts.showDay) meta.push(esc(dayLabel(it.date)));
    if (time) meta.push(time);
    if (STATUS_LABEL[it.status] && (opts.showStatus || k === 'waiting')) meta.push(STATUS_LABEL[it.status]);
    var summary = o.summary ? '<div class="oc-summary' + (k === 'barrier' ? ' oc-reason' : '') + '">' +
      (k === 'barrier' ? '<span class="oc-lead">Reason:</span> ' : '') + esc(o.summary) + '</div>' : '';
    var thumb = (o.image && o.image.download_url)
      ? '<a class="oc-thumb" href="' + esc(safeUrl(o.image.download_url)) + '" target="_blank" rel="noopener"><img src="' + esc(safeUrl(o.image.download_url)) + '" alt="Result image" loading="lazy"></a>' : '';
    var linkHtml = links.length ? '<div class="oc-links">' + links.map(function (l) {
      return '<a class="oc-link" href="' + esc(safeUrl(l.url)) + '">' + icon(l.kind === 'notebook' ? 'book-open' : (l.kind === 'board' ? 'squares-2x2' : 'link')) +
        '<span>' + esc(l.title) + '</span></a>';
    }).join('') + '</div>' : '';
    var record = (k === 'waiting' && state.own)
      ? '<a class="oc-record" href="/rm/pages/my-week.html?date=' + encodeURIComponent(it.date || '') + '&view=day">Record what came of it</a>' : '';
    var mark = opts.showStatus ? '<span class="oc-mark oc-mark-' + k + '" title="' + esc(KIND_META[k].label) + '">' + icon(KIND_META[k].icon) + '</span>' : '';
    return '<li class="oc-item oc-k-' + k + '">' +
      '<span class="oc-type">' + (TYPE_ICONS[it.type] ? icon(TYPE_ICONS[it.type]) : icon('document-text')) + '</span>' +
      '<div class="oc-body">' +
        '<div class="oc-title">' + mark + '<span>' + esc(it.title || '(untitled)') + '</span></div>' +
        (meta.length ? '<div class="oc-meta">' + meta.join(' · ') + '</div>' : '') +
        summary + linkHtml + record +
      '</div>' + thumb +
    '</li>';
  }

  function outcomesHtml() {
    var g = group(state.items);
    if (!g.total) return '<div class="oc-empty">Nothing planned in My Week this week.</div>';
    var tally = KINDS.map(function (k) {
      return '<span class="oc-tally oc-k-' + k + '">' + icon(KIND_META[k].icon) + '<b>' + g[k].length + '</b> ' + esc(KIND_META[k].plural) + '</span>';
    }).join('');
    return '<div class="oc-tallies">' + tally + '</div>' +
      KINDS.filter(function (k) { return g[k].length; }).map(function (k) {
        return '<section class="oc-group oc-k-' + k + '">' +
          '<h2 class="oc-group-title">' + icon(KIND_META[k].icon) + '<span>' + esc(KIND_META[k].plural) + '</span><span class="oc-count">' + g[k].length + '</span></h2>' +
          '<ul class="oc-list">' + g[k].map(function (it) { return itemRow(it, { showDay: true }); }).join('') + '</ul>' +
        '</section>';
      }).join('');
  }

  function weekHtml(range) {
    var days = byDay(state.items, range);
    var t = today();
    return '<div class="oc-days">' + range.days.map(function (d) {
      var list = days[d];
      return '<section class="oc-day' + (d === t ? ' oc-today' : '') + '">' +
        '<h2 class="oc-day-title">' + esc(dayLabel(d)) + (d === t ? ' <span class="oc-today-tag">Today</span>' : '') + '</h2>' +
        (list.length
          ? '<ul class="oc-list">' + list.map(function (it) { return itemRow(it, { showStatus: true }); }).join('') + '</ul>'
          : '<div class="oc-day-empty">Nothing planned</div>') +
      '</section>';
    }).join('') + '</div>';
  }

  function render() {
    var el = rootEl();
    if (!el || !state.who) return;
    var range = weekRange(state.week);
    var body;
    if (state.loading) body = '<div class="oc-loading">Loading the week…</div>';
    else if (state.error) body = '<div class="oc-error">' + icon('exclamation-triangle') + '<span>' + esc(state.error) + '</span></div>';
    else body = state.view === 'week' ? weekHtml(range) : outcomesHtml();
    el.innerHTML = headerHtml(range) + '<div class="oc-content">' + body + '</div>';
    document.title = (state.own ? 'Outcomes' : (state.name || 'Outcomes') + ' · Outcomes') + ' — McGhee Lab';
  }

  function onClick(ev) {
    var b = ev.target.closest('[data-oc], [data-oc-view]');
    if (!b) return;
    var act = b.getAttribute('data-oc');
    var v = b.getAttribute('data-oc-view');
    if (v) {
      if (v === state.view) return;
      state.view = v;
      writeUrl();
      render();
      return;
    }
    if (act === 'prev') state.week = shiftWeek(state.week, -1);
    else if (act === 'next') state.week = shiftWeek(state.week, 1);
    else if (act === 'today') state.week = today();
    else return;
    writeUrl();
    load();
  }

  async function loadName() {
    if (state.own) {
      var p = (firebridge.getProfile && firebridge.getProfile()) || {};
      state.name = p.name || (state.me && state.me.displayName) || '';
      return;
    }
    try {
      var snap = await firebridge.db().collection('users').doc(state.who).get();
      var d = snap.exists ? (snap.data() || {}) : {};
      state.name = d.name || d.email || '';
    } catch (e) { state.name = ''; }
    if (!state.loading) render();
  }

  async function init() {
    var el = rootEl();
    if (!el) return;
    if (typeof firebridge === 'undefined') { el.innerHTML = '<div class="oc-error">firebridge missing.</div>'; return; }
    el.innerHTML = '<div class="oc-loading">Loading…</div>';
    if (firebridge.requireSignIn) await firebridge.requireSignIn();
    state.me = firebridge.getUser && firebridge.getUser();
    if (!state.me) return;   // the sign-in overlay covers the page
    if (firebridge.isLabMember && !firebridge.isLabMember()) {
      el.innerHTML = '<div class="oc-empty">Outcomes is for lab members.</div>';
      return;
    }
    var q = new URLSearchParams(location.search);
    state.who = q.get('who') || state.me.uid;
    state.own = state.who === state.me.uid;
    state.week = isDate(q.get('week')) ? q.get('week') : today();
    state.view = q.get('view') === 'week' ? 'week' : 'outcomes';
    el.addEventListener('click', onClick);
    loadName();
    await load();
  }

  root.OUTCOMES._state = state;   // the smoke test reads it
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
