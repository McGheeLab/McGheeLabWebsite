/* lab-deadlines.js — V4.148: the lab's dates for the Calendar and My Week (Lab Management phase 4).
 * ============================================================================
 * Plan: CodeLog/ClaudesPlan/V4.148_lab_card_resources.md.
 *
 * The dates, from the research map's grant cards and the semesters an admin configured:
 *   grant-due     an in-preparation (or submitted) grant's grant_meta.target_deadline ('TBD' is no date)
 *   award-end     an awarded grant's grant_meta.period_end
 *   semester-start / semester-end   labConfig/semesters (settings/semesters.json); never a made-up ("computed") term
 *   funding-due   (V4.149) the date the call closes for a funding opportunity matched to a concept card — the
 *                 funder's announcement close date from Grant Explorer, not a submission date the lab chose
 * The admin sees every approved grant; anyone else sees the grants they are on (member_uids, member_effort, or the
 * card's creator). A proposal (approval.status proposed / declined) is nobody's date yet.
 *
 * window.LAB_DEADLINES = {
 *   fromCards(cards, semesters, who, range) → [{ date, kind, label, title, url, card_id }]   pure; sorted
 *       cards: researchFoci docs (or FOCUS_AREAS picker rows, which carry the same fields since V4.148)
 *       who: { uid, isAdmin }   range: { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } (both inclusive; either optional)
 *   load(range)   the Calendar's source: one researchFoci query (level in grant, concept: a concept carries its funding matches) and the
 *                 cached semesters route, kept 10 minutes per tab in sessionStorage. A denied or failed read → [].
 *   KINDS         kind → { label, icon }
 * }
 * ============================================================================ */
(function () {
  'use strict';

  var ISO = /^\d{4}-\d{2}-\d{2}$/;
  var KINDS = {
    'grant-due':      { label: 'Grant due', icon: 'flag' },
    'award-end':      { label: 'Award ends', icon: 'banknotes' },
    'semester-start': { label: 'Semester starts', icon: 'academic-cap' },
    'semester-end':   { label: 'Semester ends', icon: 'academic-cap' },
    'funding-due':    { label: 'Call closes', icon: 'light-bulb' },
  };
  var CACHE_MS = 10 * 60 * 1000;
  var LEVELS = ['grant', 'concept'];

  function approved(c) {
    var st = c.approval_status || (c.approval && c.approval.status) || '';
    return !st || st === 'approved';
  }
  function onIt(c, uid) {
    if (!uid) return false;
    if ((c.member_uids || []).indexOf(uid) !== -1) return true;
    if (c.created_by === uid) return true;
    var eff = c.effort_uids || Object.keys(c.member_effort || {});
    return eff.indexOf(uid) !== -1;
  }
  function inRange(d, r) { return ISO.test(d || '') && (!r || ((!r.from || d >= r.from) && (!r.to || d <= r.to))); }
  function cardUrl(id) { return '/rm/pages/research.html?id=' + encodeURIComponent(id); }

  function fromCards(cards, semesters, who, range) {
    who = who || {};
    var out = [];
    function push(date, kind, title, url, cardId, extra) {
      if (!inRange(date, range)) return;
      out.push(Object.assign({ date: date, kind: kind, label: KINDS[kind].label, title: title || '', url: url || '', card_id: cardId || '' }, extra || {}));
    }
    (cards || []).forEach(function (c) {
      if (!c || !approved(c) || c.status === 'archived') return;
      var id = c.id || c.key;
      if (c.level === 'grant') {
        if (!who.isAdmin && !onIt(c, who.uid)) return;
        var gm = c.grant_meta || {};
        var st = c.status || 'in_preparation';
        if (st === 'in_preparation' || st === 'submitted') push(gm.target_deadline, 'grant-due', c.title || id, cardUrl(id), id, { status: st });
        if (st === 'awarded') push(gm.period_end, 'award-end', c.title || id, cardUrl(id), id);
      }
      if (c.level === 'concept' && Array.isArray(c.funding_matches)) {
        // V4.149 — a concept's funding matches: the admin's planning, so the admin's calendar only.
        if (!who.isAdmin) return;
        c.funding_matches.forEach(function (m) {
          if (!m || !m.next_deadline) return;
          push(m.next_deadline, 'funding-due', (m.name || m.mechanism || 'Funding') + ' — ' + (c.title || id),
            '/rm/pages/research.html?tab=grants&sub=funding&concept=' + encodeURIComponent(id), id);
        });
      }
    });
    (semesters || []).forEach(function (s) {
      if (!s || s.computed) return;
      var url = '/rm/pages/research.html';   // Lab Management opens on Vision & semester
      push(s.start, 'semester-start', s.label || s.id, url, '');
      push(s.end, 'semester-end', s.label || s.id, url, '');
    });
    var order = Object.keys(KINDS);
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : order.indexOf(a.kind) - order.indexOf(b.kind) || a.title.localeCompare(b.title); });
    return out;
  }

  /* The fields fromCards needs, so the session cache stays small and holds nothing else of a card. */
  function slim(id, x) {
    var o = { id: id, level: x.level, title: x.title || '', status: x.status || '', created_by: x.created_by || '',
      member_uids: Array.isArray(x.member_uids) ? x.member_uids : [], effort_uids: Object.keys(x.member_effort || {}),
      approval_status: (x.approval && x.approval.status) || '' };
    if (x.grant_meta) o.grant_meta = { target_deadline: x.grant_meta.target_deadline || '', period_end: x.grant_meta.period_end || '' };
    if (Array.isArray(x.funding_matches)) {
      o.funding_matches = x.funding_matches.map(function (m) {
        return { name: (m && m.name) || '', mechanism: (m && m.mechanism) || '', next_deadline: (m && m.next_deadline) || '' };
      }).filter(function (m) { return m.next_deadline; });
    }
    return o;
  }

  async function load(range) {
    if (typeof firebridge === 'undefined' || !firebridge.getUser) return [];
    if (firebridge.whenAuthResolved) { try { await firebridge.whenAuthResolved(); } catch (e) { /* none */ } }
    var u = firebridge.getUser();
    if (!u) return [];
    var who = { uid: u.uid, isAdmin: !!(firebridge.isAdmin && firebridge.isAdmin()) };
    var key = 'lab-deadlines:v1:' + u.uid, got = null;
    try { got = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { got = null; }
    if (!got || !(Date.now() - got.at < CACHE_MS)) {
      var cards = [], sems = [];
      try {
        var snap = await firebridge.db().collection('researchFoci').where('level', 'in', LEVELS).get();
        cards = snap.docs.map(function (d) { return slim(d.id, d.data() || {}); });
      } catch (e) { cards = []; }   // a guest, or offline: no lab dates
      try {
        var s = (typeof api !== 'undefined' && api.load) ? await api.load('settings/semesters.json') : null;
        sems = ((s && s.semesters) || []).map(function (x) { return { id: x.id, label: x.label, start: x.start, end: x.end }; });
      } catch (e) { sems = []; }
      got = { at: Date.now(), cards: cards, semesters: sems };
      try { sessionStorage.setItem(key, JSON.stringify(got)); } catch (e) { /* full: fine */ }
    }
    return fromCards(got.cards, got.semesters, who, range);
  }

  var API = { fromCards: fromCards, load: load, KINDS: KINDS, _slim: slim };
  if (typeof window !== 'undefined') window.LAB_DEADLINES = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();
