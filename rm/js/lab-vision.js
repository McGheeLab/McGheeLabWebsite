/* lab-vision.js — V4.146: Lab Management's first tab, Vision & semester.
 * ============================================================================
 * Two parts, in #lm-vision-root (lab-management.js makes the root):
 *
 *   Vision — the lab's statement and three horizons (5 years, this year, this
 *     semester), rich text the admin edits in place. Under This year and This
 *     semester, "From the lab": each student's PMR goal for that horizon.
 *     Beside 5 years, admin only, the tenure milestones not yet done.
 *
 *   Semester foci — the cards on the research map the admin picked for the
 *     semester, each with a one-line goal. Under each: the people whose
 *     semester focus (Team Focus) sits on the card or below it, with their
 *     weekly foci as outcome marks and their open tasks; the open PMR
 *     barriers tagged to it; the Scientia notes filed under it (on opening).
 *     What sits under no picked focus is listed under "Also in progress".
 *
 * DATA. `labPlan/vision` and `labPlan/semester-<semesterId>` (lab members
 * read, admins write), read and written directly — a read denied before the
 * rules deploy shows "not set up yet" rather than the adapter's notice. The
 * map is research.js's own load (window.RESEARCH_MAP / `rf:map-loaded`), not
 * a second read. People: focusAreas and PMRs, read per person under the
 * existing rules (owner, mentor, admin), so a student sees their own rows.
 *
 * Reads start on the first `lm:show` for this tab after sign-in is known.
 * Nothing listens; Refresh re-reads. See CodeLog/ClaudesPlan/V4.146_*.md.
 *
 * Globals: window.LAB_VISION
 * ============================================================================ */
(function () {
  'use strict';

  var ROOT_ID = 'lm-vision-root';
  var LEVEL_ORDER = ['specialty', 'concept', 'grant', 'aim', 'output'];
  var HORIZONS = [
    { key: 'five_year', label: '5 years' },
    { key: 'this_year', label: 'This year', pmr: 'this_year' },
    { key: 'semester_goal', label: 'This semester', pmr: 'short_term' },
  ];

  var state = {
    started: false,
    sem: null,                 // the semester shown
    current: null,             // the semester today falls in
    vision: null,              // labPlan/vision, or null when none yet
    visionLoading: true,
    plan: null,                // labPlan/semester-<id>, or null when none yet
    planDenied: false,         // the rules for labPlan are not deployed yet
    planError: '',
    planLoading: true,
    people: null,              // [{ uid, name, sf, weeks, pmr }] once read
    peopleLoading: false,
    tenure: null,              // admin: open milestones
    map: window.RESEARCH_MAP || null,
    editing: null,             // the field being edited, while it is
    dirty: false,              // something arrived during an edit
    saving: false,
    seq: 0,
  };

  /* ── small helpers ───────────────────────────────────────────── */

  function RD() { return window.RESEARCH_DATA; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clean(html) { return RD() && RD().sanitizeHtml ? RD().sanitizeHtml(html || '') : esc(html || ''); }
  function isBlank(html) {
    return !String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;| /g, ' ').trim();
  }
  function icon(name) { return window.ICON && ICON.svg ? ICON.svg(name) : ''; }
  function db() { return firebridge.db(); }
  function me() { var u = firebridge.getUser && firebridge.getUser(); return u ? u.uid : null; }
  function isAdmin() { return !!(firebridge.isAdmin && firebridge.isAdmin()); }
  function root() { return document.getElementById(ROOT_ID); }
  function cardUrl(id) { return '/rm/pages/research.html?id=' + encodeURIComponent(id); }
  function nowIso() { return new Date().toISOString(); }
  function isDenied(e) { return !!e && (e.code === 'permission-denied' || /permission/i.test(e.message || '')); }

  function visionRef() { return db().collection('labPlan').doc('vision'); }
  function planRef(sem) { return db().collection('labPlan').doc('semester-' + sem.id); }

  /* ── the map (research.js's load) ────────────────────────────── */

  function card(id) { return state.map && state.map.byId ? state.map.byId(id) : null; }
  function cardTitle(c, fallback) {
    if (!c) return fallback || '(not on the map)';
    return state.map.titleOf ? state.map.titleOf(c) : (c.title || '(untitled)');
  }
  function cardIcon(c) { return c && state.map.iconHtml ? state.map.iconHtml(c, '1em') : ''; }
  function levelLabel(level) { return RD() && RD().levelMeta ? RD().levelMeta(level).label : level; }
  function levelPlural(level) {
    if (!(RD() && RD().levelMeta)) return level;
    var m = RD().levelMeta(level);
    return m.plural || m.label;
  }

  /* Each picked focus owns its card and every card below it. Where two
   * picked cards both contain a card, the inner one owns it (a picked aim
   * beats the picked grant above it); otherwise the nearer; then the one
   * higher in the list. → { cardId: { i, depth } } */
  function owners(foci) {
    var all = (state.map && state.map.all) || [];
    var trees = foci.map(function (f) {
      var tree = {};
      var top = card(f.card_id);
      tree[f.card_id] = 0;
      if (!top) return tree;
      var frontier = [top], depth = 0;
      while (frontier.length) {
        var next = [];
        depth++;
        frontier.forEach(function (c) {
          RD().childrenOf(c, all).forEach(function (ch) {
            if (tree[ch.id] === undefined) { tree[ch.id] = depth; next.push(ch); }
          });
        });
        frontier = next;
      }
      return tree;
    });
    function inner(a, b) {   // is focus a inside focus b's tree, and not the other way round?
      return trees[b][foci[a].card_id] !== undefined && trees[a][foci[b].card_id] === undefined;
    }
    var out = {};
    trees.forEach(function (tree, i) {
      Object.keys(tree).forEach(function (id) {
        var o = out[id], d = tree[id];
        if (!o || inner(i, o.i) || (!inner(o.i, i) && (d < o.depth || (d === o.depth && i < o.i)))) out[id] = { i: i, depth: d };
      });
    });
    return out;
  }

  function pickedFoci() {
    var foci = (state.plan && Array.isArray(state.plan.foci)) ? state.plan.foci.slice() : [];
    return foci.filter(function (f) { return f && f.card_id; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }

  /* ── semesters ───────────────────────────────────────────────── */

  function semFromId(id) {
    if (!id || !window.SEMESTERS) return null;
    var hit = SEMESTERS.list().filter(function (s) { return s.id === id; })[0];
    if (hit) return hit;
    var m = /^sem-(\d{4})-(spring|summer|fall)$/.exec(id);
    if (!m) return null;
    return SEMESTERS.currentOrFallback(m[1] + { spring: '-03-01', summer: '-07-01', fall: '-10-01' }[m[2]]);
  }

  /* The PMR period a semester is: `<year>-<term>`. A configured semester's
   * term is the one its middle falls in (a summer that starts in May is
   * still summer). */
  function pmrBase(sem) {
    var m = /^sem-(\d{4})-(spring|summer|fall)$/.exec(sem.id || '');
    if (m) return m[1] + '-' + m[2];
    var a = Date.parse(sem.start), b = Date.parse(sem.end || sem.start);
    var mid = new Date(isNaN(b) ? a : (a + b) / 2);
    var mo = mid.getUTCMonth() + 1;
    return mid.getUTCFullYear() + '-' + (mo >= 8 ? 'fall' : mo >= 6 ? 'summer' : 'spring');
  }

  /* ── reads ───────────────────────────────────────────────────── */

  async function readVision() {
    try {
      var snap = await visionRef().get();
      state.vision = snap.exists ? snap.data() : null;
      state.planDenied = false;
      state.planError = '';
    } catch (e) {
      state.vision = null;
      if (isDenied(e)) state.planDenied = true; else state.planError = (e && e.message) || 'unknown error';
    }
    state.visionLoading = false;
  }

  async function readPlan(sem) {
    try {
      var snap = await planRef(sem).get();
      return { doc: snap.exists ? snap.data() : null };
    } catch (e) {
      return { doc: null, denied: isDenied(e), error: isDenied(e) ? '' : ((e && e.message) || 'unknown error') };
    }
  }

  /* Who to read: an admin, every lab member who is not a guest or alumnus
   * (Team Focus's roster, from the cached users list); anyone else,
   * themselves and their mentees. */
  async function roster() {
    var self = me();
    var rows = [];
    if (isAdmin()) {
      try {
        var d = await api.load('lab/users.json');
        rows = ((d && d.users) || []).map(function (u) {
          return { uid: u.uid || u.id, name: u.name || u.email || u.uid || u.id, role: u.role, category: u.category };
        }).filter(function (u) {
          return u.uid && u.role && u.role !== 'guest' && u.category !== 'alumni' && u.category !== 'guest';
        });
      } catch (e) { console.warn('[lab-vision] roster failed:', e && e.message); }
    } else if (window.FOCUS_AREAS && FOCUS_AREAS.listMentees) {
      try { rows = (await FOCUS_AREAS.listMentees()).slice(); } catch (e) { rows = []; }
    }
    if (self && !rows.some(function (u) { return u.uid === self; })) {
      var p = firebridge.getProfile && firebridge.getProfile();
      var u = firebridge.getUser && firebridge.getUser();
      rows.push({ uid: self, name: (p && p.name) || (u && (u.displayName || u.email)) || 'You' });
    }
    return rows.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }

  async function readPmr(uid, sem) {
    var col = db().collection('userData').doc(uid).collection('pmr');
    var base = pmrBase(sem);
    try {
      var snap = await col.doc(base).get();
      if (snap.exists) return Object.assign({ id: base }, snap.data());
      // A rotation's PMR carries a suffix: find this semester's in the index.
      var idx = await col.doc('_index').get();
      var periods = (idx.exists && idx.data().periods) || [];
      var hit = periods.filter(function (p) { return p && p.id && p.id.indexOf(base + '-') === 0 && !p.archived; })[0];
      if (!hit) return null;
      var s2 = await col.doc(hit.id).get();
      return s2.exists ? Object.assign({ id: hit.id }, s2.data()) : null;
    } catch (e) {
      return null;   // not visible to this reader
    }
  }

  async function readPerson(u, sem) {
    var FA = window.FOCUS_AREAS;
    var range = SEMESTERS.weekRange(sem);
    var res = await Promise.all([
      FA ? FA.listSemesterFoci(u.uid, sem.id) : [],
      FA ? FA.listForRange(u.uid, range.fromWeekId, range.toWeekId) : [],
      readPmr(u.uid, sem),
    ]);
    return { uid: u.uid, name: u.name, sf: res[0] || [], weeks: res[1] || [], pmr: res[2] };
  }

  async function readTenure() {
    if (!isAdmin()) { state.tenure = null; return; }
    try {
      var d = await api.load('career/tenure_dossier.json');
      state.tenure = ((d && d.milestones) || []).filter(function (m) { return m && m.status !== 'completed'; })
        .sort(function (a, b) { return String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')); });
    } catch (e) { state.tenure = []; }
  }

  /* One semester's plan and people. `seq` drops an answer that arrives after
   * the person has moved to another semester. */
  async function loadSemester(sem) {
    var seq = ++state.seq;
    // Back or Forward while editing: the edit belonged to the semester left.
    if (state.editing) state.editing = null;
    state.sem = sem;
    state.plan = null; state.planLoading = true; state.planError = '';
    state.people = null; state.peopleLoading = true;
    render();

    var planP = readPlan(sem).then(function (r) {
      if (seq !== state.seq) return;
      state.plan = r.doc; state.planLoading = false;
      if (r.denied) state.planDenied = true;
      if (r.error) state.planError = r.error;
      render();
    });
    var peopleP = roster().then(function (rows) {
      return Promise.all(rows.map(function (u) { return readPerson(u, sem); }));
    }).then(function (people) {
      if (seq !== state.seq) return;
      state.people = people; state.peopleLoading = false;
      render();
    }, function (e) {
      if (seq !== state.seq) return;
      console.warn('[lab-vision] people failed:', e && e.message);
      state.people = []; state.peopleLoading = false;
      render();
    });
    await Promise.all([planP, peopleP]);
  }

  async function start(semId) {
    state.started = true;
    var el = root();
    if (!el) return;
    if (!(firebridge.isLabMember && firebridge.isLabMember())) {
      state.blocked = true;
      el.innerHTML = '<p class="lv-muted">The lab’s vision and semester plan are for lab members.</p>';
      return;
    }
    el.innerHTML = '<p class="lv-muted">Loading the lab’s plan…</p>';
    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    el.addEventListener('toggle', onToggle, true);
    if (window.SEMESTERS) await SEMESTERS.load();
    state.current = SEMESTERS.currentOrFallback();
    var sem = semFromId(semId) || state.current;
    await Promise.all([readVision(), readTenure(), loadSemester(sem)]);
    render();
  }

  async function refresh() {
    if (state.editing) return;
    if (typeof api !== 'undefined' && api.invalidate) { try { await api.invalidate('career/tenure_dossier.json'); } catch (e) { /* cache only */ } }
    await Promise.all([readVision(), readTenure(), loadSemester(state.sem)]);
    render();
  }

  /* ── the roll-up ─────────────────────────────────────────────── */

  function isOpenBarrier(b) { return b && b.status !== 'resolved' && !b.discussed_at; }

  /* People and barriers under each picked focus, and the rest. */
  function rollUp() {
    var foci = pickedFoci();
    var own = owners(foci);
    var buckets = foci.map(function (f) { return { focus: f, people: [], byUid: {}, barriers: [] }; });
    var also = { sf: [], barriers: [] };

    function slot(b, person) {
      if (!b.byUid[person.uid]) {
        b.byUid[person.uid] = { person: person, items: [], loose: [] };
        b.people.push(b.byUid[person.uid]);
      }
      return b.byUid[person.uid];
    }

    (state.people || []).forEach(function (person) {
      var entries = {};
      person.sf.forEach(function (sf) {
        var entry = { sf: sf, weeks: [] };
        entries[sf.id] = entry;
        var o = sf.focus_ref && own[sf.focus_ref.id];
        if (o) slot(buckets[o.i], person).items.push(entry);
        else also.sf.push({ person: person, entry: entry });
      });
      person.weeks.forEach(function (w) {
        if (w.semester_focus_id && entries[w.semester_focus_id]) { entries[w.semester_focus_id].weeks.push(w); return; }
        var o = w.focus_ref && own[w.focus_ref.id];
        if (o) slot(buckets[o.i], person).loose.push(w);
      });
      ((person.pmr && person.pmr.barriers) || []).filter(isOpenBarrier).forEach(function (b) {
        var o = b.focus_ref && b.focus_ref.id && own[b.focus_ref.id];
        if (o) buckets[o.i].barriers.push({ person: person, b: b });
        else if (b.focus_ref && b.focus_ref.id) also.barriers.push({ person: person, b: b });
      });
    });
    return { buckets: buckets, also: also };
  }

  /* ── render ──────────────────────────────────────────────────── */

  function render() {
    var el = root();
    if (!el || !state.started || state.blocked) return;
    if (state.editing) { state.dirty = true; return; }
    state.dirty = false;
    if (!el.querySelector('.lv')) {
      el.innerHTML = '<div class="lv"><section class="lv-section lv-vision" id="lv-vision"></section>' +
        '<section class="lv-section lv-semester" id="lv-semester"></section></div>';
    }
    document.getElementById('lv-vision').innerHTML = visionHtml();
    document.getElementById('lv-semester').innerHTML = semesterHtml();
  }

  function editButton(field, label) {
    if (!isAdmin() || state.planDenied) return '';
    return '<button type="button" class="lv-edit-btn" data-lv-act="edit" data-lv-field="' + esc(field) + '"' +
      ' aria-label="Edit ' + esc(label) + '" title="Edit">' + icon('pencil') + '</button>';
  }

  function richBlock(field, html, emptyText) {
    var body = isBlank(html)
      ? '<p class="lv-muted lv-empty">' + esc(emptyText) + '</p>'
      : clean(html);
    return '<div class="rf-richtext lv-rich" data-lv-slot="' + esc(field) + '">' + body + '</div>';
  }

  function emptyText() { return isAdmin() ? 'Not written yet. Edit to write it.' : 'Not written yet.'; }

  function semIsCurrent() { return state.sem && state.current && state.sem.id === state.current.id; }

  function visionHtml() {
    if (state.planDenied) {
      return '<div class="lv-head"><h2>' + icon('flag') + ' Vision</h2></div>' +
        '<p class="lv-notice">The lab’s plan is not set up yet.' +
        (isAdmin() ? ' It needs the Firestore rules deployed: <code>firebase deploy --only firestore:rules</code>.' : '') +
        '</p>';
    }
    if (state.planError && !state.vision) {
      return '<div class="lv-head"><h2>' + icon('flag') + ' Vision</h2></div>' +
        '<p class="lv-notice">The lab’s plan could not be read (' + esc(state.planError) + '). Refresh to try again.</p>';
    }
    if (state.visionLoading) {
      return '<div class="lv-head"><h2>' + icon('flag') + ' Vision</h2></div><p class="lv-muted">Loading…</p>';
    }
    var v = state.vision || {};
    var hz = v.horizons || {};
    var out = '<div class="lv-head"><h2>' + icon('flag') + ' Vision</h2>' + editButton('statement', 'the vision') + '</div>' +
      richBlock('statement', v.statement_html, emptyText()) +
      '<div class="lv-horizons">';
    HORIZONS.forEach(function (h) {
      var html, label = h.label;
      if (h.key === 'semester_goal') {
        html = state.plan && state.plan.goal_html;
        label = semIsCurrent() ? 'This semester · ' + state.sem.label : (state.sem ? state.sem.label : 'This semester');
      } else {
        html = hz[h.key] && hz[h.key].text_html;
      }
      out += '<article class="lv-horizon" data-lv-horizon="' + esc(h.key) + '">' +
        '<div class="lv-head lv-head-sm"><h3>' + esc(label) + '</h3>' + editButton(h.key, label) + '</div>' +
        (h.key === 'semester_goal' && state.planLoading ? '<p class="lv-muted">Loading…</p>' : richBlock(h.key, html, emptyText())) +
        (h.key === 'five_year' ? tenureHtml() : '') +
        (h.pmr ? fromLabHtml(h.pmr) : '') +
        '</article>';
    });
    return out + '</div>';
  }

  function tenureHtml() {
    if (!isAdmin() || !state.tenure || !state.tenure.length) return '';
    var rows = state.tenure.slice(0, 6).map(function (m) {
      return '<li><span class="lv-date">' + esc(m.due_date || 'no date') + '</span> ' + esc(m.title || '(untitled)') + '</li>';
    }).join('');
    return '<details class="lv-fold"><summary>' + icon('academic-cap') + ' Tenure milestones <span class="lv-count">' +
      state.tenure.length + '</span></summary><ul class="lv-list">' + rows + '</ul>' +
      '<a class="lv-link" href="/rm/pages/career.html">Open Career</a></details>';
  }

  function fromLabHtml(key) {
    if (state.peopleLoading || !state.people) return '';
    var rows = state.people.map(function (p) {
      var g = p.pmr && p.pmr.goals && p.pmr.goals[key];
      return g && !isBlank(g.text_html) ? { p: p, html: g.text_html } : null;
    }).filter(Boolean);
    if (!rows.length) return '';
    return '<details class="lv-fold"><summary>' + icon('users') + ' From the lab <span class="lv-count">' + rows.length +
      '</span></summary>' + rows.map(function (r) {
        return '<div class="lv-goal"><div class="lv-name">' + esc(r.p.name) + '</div><div class="rf-richtext">' + clean(r.html) + '</div></div>';
      }).join('') + '</details>';
  }

  function semesterHtml() {
    var sem = state.sem;
    if (!sem) return '<p class="lv-muted">Loading…</p>';
    var out = '<div class="lv-head"><h2>' + icon('compass') + ' Semester foci</h2>' +
      '<div class="lv-sem-nav">' +
        '<button type="button" class="lv-icon-btn" data-lv-act="sem-prev" aria-label="Previous semester" title="Previous semester">' + icon('chevron-left') + '</button>' +
        '<strong class="lv-sem-label">' + esc(sem.label) + '</strong>' +
        '<button type="button" class="lv-icon-btn" data-lv-act="sem-next" aria-label="Next semester" title="Next semester">' + icon('chevron-right') + '</button>' +
        (semIsCurrent() ? '' : '<button type="button" class="btn btn-sm" data-lv-act="sem-now">This semester</button>') +
      '</div>' +
      '<button type="button" class="btn btn-sm lv-refresh" data-lv-act="refresh">' + icon('arrow-path') + ' Refresh</button>' +
      '</div>';

    if (!state.map) return out + '<p class="lv-muted">Loading the research map…</p>';
    if (state.planLoading) return out + '<p class="lv-muted">Loading…</p>';

    if (isAdmin() && !state.planDenied) out += addFormHtml();
    if (!isAdmin()) out += '<p class="lv-muted lv-scope">You see the work you can see elsewhere in RM: your own, and your mentees’.</p>';

    var foci = pickedFoci();
    if (state.peopleLoading) {
      out += foci.length ? '<ol class="lv-foci">' + foci.map(function (f, i) { return focusHtml(f, i, foci.length, null); }).join('') + '</ol>' : '';
      return out + '<p class="lv-muted">Loading the lab’s foci…</p>';
    }
    var r = rollUp();
    if (!foci.length) {
      out += '<p class="lv-muted">' + (state.planDenied ? 'No foci: the lab’s plan is not set up yet.' :
        isAdmin() ? 'No foci picked for ' + esc(sem.label) + ' yet. Add one above.' : 'No foci picked for ' + esc(sem.label) + ' yet.') + '</p>';
    } else {
      out += '<ol class="lv-foci">' + r.buckets.map(function (b, i) { return focusHtml(b.focus, i, foci.length, b); }).join('') + '</ol>';
    }
    return out + alsoHtml(r.also, !foci.length);
  }

  function addFormHtml() {
    var picked = {};
    pickedFoci().forEach(function (f) { picked[f.card_id] = 1; });
    var cards = ((state.map && state.map.foci) || []).filter(function (c) { return !picked[c.id]; });
    var groups = {};
    cards.forEach(function (c) { (groups[c.level] = groups[c.level] || []).push(c); });
    var levels = LEVEL_ORDER.concat(Object.keys(groups).filter(function (l) { return LEVEL_ORDER.indexOf(l) === -1; }));
    var opts = levels.filter(function (l) { return groups[l]; }).map(function (l) {
      return '<optgroup label="' + esc(levelPlural(l)) + '">' + groups[l].slice().sort(function (a, b) {
        return cardTitle(a).localeCompare(cardTitle(b));
      }).map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(cardTitle(c)) + '</option>'; }).join('') + '</optgroup>';
    }).join('');
    return '<div class="lv-add" role="group" aria-label="Add a focus">' +
      '<select class="lv-add-card" aria-label="Card"><option value="">Add a focus: pick a card…</option>' + opts + '</select>' +
      '<input class="lv-add-goal" type="text" maxlength="200" aria-label="Goal" placeholder="Its goal this semester, in one line">' +
      '<button type="button" class="btn btn-sm btn-primary" data-lv-act="add">' + icon('plus') + ' Add</button>' +
      '</div>';
  }

  function focusHtml(f, i, n, b) {
    var c = card(f.card_id);
    var admin = isAdmin() && !state.planDenied;
    var editingGoal = state.editing === 'goal:' + f.card_id;
    var counts = '';
    if (b) {
      counts = '<span class="lv-chip">' + b.people.length + (b.people.length === 1 ? ' person' : ' people') + '</span>' +
        (b.barriers.length ? '<span class="lv-chip lv-chip-warn">' + b.barriers.length + (b.barriers.length === 1 ? ' barrier' : ' barriers') + '</span>' : '');
    }
    var tools = admin ? '<span class="lv-tools">' +
      '<button type="button" class="lv-icon-btn" data-lv-act="up" data-lv-card="' + esc(f.card_id) + '"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up" title="Move up">' + icon('arrow-up') + '</button>' +
      '<button type="button" class="lv-icon-btn" data-lv-act="down" data-lv-card="' + esc(f.card_id) + '"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Move down" title="Move down">' + icon('arrow-down') + '</button>' +
      '<button type="button" class="lv-icon-btn" data-lv-act="edit-goal" data-lv-card="' + esc(f.card_id) + '" aria-label="Edit the goal" title="Edit the goal">' + icon('pencil') + '</button>' +
      '<button type="button" class="lv-icon-btn lv-danger" data-lv-act="remove" data-lv-card="' + esc(f.card_id) + '" aria-label="Remove this focus" title="Remove">' + icon('x-mark') + '</button>' +
      '</span>' : '';
    var title = c
      ? '<a class="lv-focus-title" href="' + esc(cardUrl(c.id)) + '">' + cardIcon(c) + '<span>' + esc(cardTitle(c)) + '</span></a>' +
        '<span class="lv-level">' + esc(levelLabel(c.level)) + '</span>'
      : '<span class="lv-focus-title lv-gone">' + esc(f.card_id) + ' (not on the map)</span>';
    var goal = editingGoal
      ? '<div class="lv-goal-edit" data-lv-slot="goal:' + esc(f.card_id) + '"><input type="text" class="lv-goal-input" maxlength="200" value="' + esc(f.goal || '') + '" aria-label="Goal">' +
          '<button type="button" class="btn btn-sm btn-primary" data-lv-act="save">Save</button>' +
          '<button type="button" class="btn btn-sm" data-lv-act="cancel">Cancel</button></div>'
      : (f.goal ? '<p class="lv-focus-goal">' + esc(f.goal) + '</p>' : (admin ? '<p class="lv-muted lv-focus-goal">No goal yet.</p>' : ''));
    var body = b ? '<div class="lv-focus-body">' + peopleHtml(b, f.card_id) + barriersHtml(b.barriers, f.card_id) +
      '<details class="lv-fold lv-notes" data-lv-notes="' + esc(f.card_id) + '"><summary>' + icon('book-open') + ' Notebooks</summary>' +
      '<div class="lv-notes-host"></div></details></div>' : '';
    return '<li class="lv-focus" data-lv-focus="' + esc(f.card_id) + '">' +
      '<div class="lv-focus-head">' + title + counts + tools + '</div>' + goal + body + '</li>';
  }

  function statusPill(fa) {
    var FA = window.FOCUS_AREAS;
    if (fa.report && fa.report.outcome) {
      var om = (FA && FA.OUTCOME_META[fa.report.outcome]) || {};
      return '<span class="lv-pill lv-o-' + esc(fa.report.outcome) + '">' + esc(om.label || fa.report.outcome) + '</span>';
    }
    var m = (FA && FA.STATUS_META[fa.status]) || null;
    return '<span class="lv-pill lv-s-' + esc(fa.status || 'proposed') + '">' + esc(m ? m.label : (fa.status || '')) + '</span>';
  }

  function marks(weeks) {
    if (!weeks.length) return '';
    var FA = window.FOCUS_AREAS;
    return '<span class="lv-marks">' + weeks.slice().sort(function (a, b) {
      return String(a.weekId || '').localeCompare(String(b.weekId || ''));
    }).map(function (w) {
      var o = w.report && w.report.outcome;
      var word = o ? (((FA && FA.OUTCOME_META[o]) || {}).label || o)
        : (((FA && FA.STATUS_META[w.status]) || {}).label || w.status || '');
      var wk = String(w.weekId || '').replace(/^\d{4}-/, '');
      var label = wk + ' · ' + (w.title || '(untitled)') + ' · ' + word;
      return '<span class="lv-mark lv-m-' + esc(o || (w.status === 'confirmed' ? 'open' : 'planned')) + '" role="img" aria-label="' +
        esc(label) + '" title="' + esc(label) + '"></span>';
    }).join('') + '</span>';
  }

  function onCard(ref, focusCardId) {
    if (!ref || !ref.id || ref.id === focusCardId) return '';
    var c = card(ref.id);
    return '<span class="lv-on">on <a href="' + esc(cardUrl(ref.id)) + '">' + esc(cardTitle(c, ref.title || ref.id)) + '</a></span>';
  }

  function tasksHtml(sf) {
    var open = (sf.tasks || []).filter(function (t) { return t && !t.done && t.text; });
    if (!open.length) return '';
    var shown = open.slice(0, 3).map(function (t) { return '<li>' + esc(t.text) + '</li>'; }).join('');
    return '<ul class="lv-tasks">' + shown + (open.length > 3 ? '<li class="lv-muted">and ' + (open.length - 3) + ' more</li>' : '') + '</ul>';
  }

  function peopleHtml(b, focusCardId) {
    if (!b.people.length) {
      return '<p class="lv-muted lv-none">' + (isAdmin() ? 'No one’s semester focus is on this yet.' : 'None of the semester foci you can see is on this yet.') + '</p>';
    }
    var rows = b.people.slice().sort(function (x, y) { return String(x.person.name).localeCompare(String(y.person.name)); });
    return '<ul class="lv-people">' + rows.map(function (row) {
      var items = row.items.map(function (e) {
        return '<div class="lv-work"><div class="lv-work-line"><span class="lv-work-title">' + esc(e.sf.title || '(untitled)') + '</span>' +
          statusPill(e.sf) + onCard(e.sf.focus_ref, focusCardId) + marks(e.weeks) + '</div>' + tasksHtml(e.sf) + '</div>';
      }).join('');
      if (row.loose.length) {
        items += '<div class="lv-work lv-loose"><div class="lv-work-line"><span class="lv-work-title">Weekly foci</span>' + marks(row.loose) + '</div></div>';
      }
      return '<li class="lv-person"><div class="lv-name">' + esc(row.person.name) + '</div><div class="lv-person-work">' + items + '</div></li>';
    }).join('') + '</ul>';
  }

  function barrierLine(x, focusCardId) {
    var st = x.b.status === 'discussing' ? 'Discussing' : 'Open';
    return '<li><span class="lv-name">' + esc(x.person.name) + '</span> <span class="lv-b-title">' + esc(x.b.title || '(untitled)') + '</span>' +
      ' <span class="lv-pill lv-b-' + (x.b.status === 'discussing' ? 'discussing' : 'open') + '">' + st + '</span> ' +
      onCard(x.b.focus_ref, focusCardId) + '</li>';
  }

  function barriersHtml(list, focusCardId) {
    if (!list.length) return '';
    return '<div class="lv-sub"><h4>' + icon('exclamation-triangle') + ' Barriers</h4><ul class="lv-barriers">' +
      list.map(function (x) { return barrierLine(x, focusCardId); }).join('') + '</ul></div>';
  }

  function alsoHtml(also, nothingPicked) {
    if (!also.sf.length && !also.barriers.length) return '';
    var byPerson = {}, order = [];
    also.sf.forEach(function (x) {
      if (!byPerson[x.person.uid]) { byPerson[x.person.uid] = { person: x.person, items: [], loose: [] }; order.push(byPerson[x.person.uid]); }
      byPerson[x.person.uid].items.push(x.entry);
    });
    var html = '<section class="lv-also"><h3>' + (nothingPicked ? 'In progress this semester' : 'Also in progress') + '</h3>';
    if (order.length) {
      html += '<ul class="lv-people">' + order.sort(function (a, b) { return String(a.person.name).localeCompare(String(b.person.name)); }).map(function (row) {
        return '<li class="lv-person"><div class="lv-name">' + esc(row.person.name) + '</div><div class="lv-person-work">' +
          row.items.map(function (e) {
            var where = e.sf.focus_ref && e.sf.focus_ref.id ? onCard(e.sf.focus_ref, null) : '<span class="lv-on lv-muted">no card</span>';
            return '<div class="lv-work"><div class="lv-work-line"><span class="lv-work-title">' + esc(e.sf.title || '(untitled)') + '</span>' +
              statusPill(e.sf) + where + marks(e.weeks) + '</div></div>';
          }).join('') + '</div></li>';
      }).join('') + '</ul>';
    }
    if (also.barriers.length) {
      html += '<div class="lv-sub"><h4>' + icon('exclamation-triangle') + ' Barriers</h4><ul class="lv-barriers">' +
        also.barriers.map(function (x) { return barrierLine(x, null); }).join('') + '</ul></div>';
    }
    return html + '</section>';
  }

  /* ── editing (admin) ─────────────────────────────────────────── */

  function slotEl(field) {
    var el = root();
    return el ? el.querySelector('[data-lv-slot="' + (window.CSS && CSS.escape ? CSS.escape(field) : field) + '"]') : null;
  }

  function currentHtml(field) {
    if (field === 'semester_goal') return (state.plan && state.plan.goal_html) || '';
    if (field === 'statement') return (state.vision && state.vision.statement_html) || '';
    var hz = (state.vision && state.vision.horizons) || {};
    return (hz[field] && hz[field].text_html) || '';
  }

  function startEdit(field) {
    if (state.editing || !isAdmin()) return;
    if (field.indexOf('goal:') === 0) {
      state.editing = field;
      var r = document.getElementById('lv-semester');
      if (r) r.innerHTML = semesterHtml();
      var inp = root().querySelector('.lv-goal-input');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    var host = slotEl(field);
    if (!host) return;
    state.editing = field;
    var C = window.RESEARCH_COMPOSER;
    host.classList.add('lv-editing');
    host.innerHTML = (C && C.richToolbar ? C.richToolbar() : '') +
      '<div class="rf-richtext-edit lv-editor" contenteditable="true" role="textbox" aria-multiline="true">' + clean(currentHtml(field)) + '</div>' +
      '<div class="lv-edit-actions"><button type="button" class="btn btn-sm btn-primary" data-lv-act="save">Save</button>' +
      '<button type="button" class="btn btn-sm" data-lv-act="cancel">Cancel</button>' +
      '<span class="lv-muted lv-hint">Paste links; ⌘/Ctrl+Enter saves, Esc cancels.</span></div>';
    if (C && C.wireRich) C.wireRich(host);
    var ed = host.querySelector('.lv-editor');
    if (ed) ed.focus();
    var btn = root().querySelector('[data-lv-act="edit"][data-lv-field="' + field + '"]');
    if (btn) btn.hidden = true;
  }

  function endEdit() {
    state.editing = null;
    render();
  }

  async function saveEdit() {
    var field = state.editing;
    if (!field || state.saving) return;
    var uid = me(), now = nowIso();
    var buttons = root().querySelectorAll('[data-lv-act="save"], [data-lv-act="cancel"]');
    Array.prototype.forEach.call(buttons, function (b) { b.disabled = true; });
    state.saving = true;
    try {
      if (field.indexOf('goal:') === 0) {
        var id = field.slice(5);
        var inp = root().querySelector('.lv-goal-input');
        var goal = String(inp ? inp.value : '').trim().slice(0, 200);
        await saveFoci(pickedFoci().map(function (f) { return f.card_id === id ? Object.assign({}, f, { goal: goal }) : f; }));
      } else {
        var ed = slotEl(field) && slotEl(field).querySelector('.lv-editor');
        var html = clean(ed ? ed.innerHTML : '').trim();
        if (isBlank(html)) html = '';
        if (field === 'semester_goal') {
          var patch = { semesterId: state.sem.id, label: state.sem.label, goal_html: html, updated_at: now, updated_by: uid };
          await planRef(state.sem).set(patch, { merge: true });
          state.plan = Object.assign({}, state.plan || {}, patch);
        } else if (field === 'statement') {
          await visionRef().set({ statement_html: html, updated_at: now, updated_by: uid }, { merge: true });
          state.vision = Object.assign({}, state.vision || {}, { statement_html: html, updated_at: now, updated_by: uid });
        } else {
          var h = {}; h[field] = { text_html: html, updated_at: now };
          await visionRef().set({ horizons: h, updated_at: now, updated_by: uid }, { merge: true });
          var v = Object.assign({}, state.vision || {});
          v.horizons = Object.assign({}, v.horizons || {}, h);
          state.vision = v;
        }
      }
      state.saving = false;
      endEdit();
    } catch (e) {
      state.saving = false;
      Array.prototype.forEach.call(buttons, function (b) { b.disabled = false; });
      if (window.TOAST) TOAST.error('Could not save', { detail: (e && e.message) || String(e) });
    }
  }

  /* The semester's foci, written whole: [{ card_id, goal, order }]. */
  async function saveFoci(list) {
    var foci = list.map(function (f, i) { return { card_id: f.card_id, goal: String(f.goal || '').slice(0, 200), order: i }; });
    var patch = { semesterId: state.sem.id, label: state.sem.label, foci: foci, updated_at: nowIso(), updated_by: me() };
    await planRef(state.sem).set(patch, { merge: true });
    state.plan = Object.assign({}, state.plan || {}, patch);
  }

  async function changeFoci(fn) {
    if (state.saving) return;
    state.saving = true;
    try {
      await saveFoci(fn(pickedFoci()));
    } catch (e) {
      if (window.TOAST) TOAST.error('Could not save the semester’s foci', { detail: (e && e.message) || String(e) });
    }
    state.saving = false;
    render();
  }

  /* ── events ──────────────────────────────────────────────────── */

  function goSemester(sem) {
    if (!sem || state.editing) return;
    var params = (state.current && sem.id === state.current.id) ? {} : { sem: sem.id };
    if (window.LAB_MANAGEMENT && LAB_MANAGEMENT.select) LAB_MANAGEMENT.select('vision', null, params);
    else loadSemester(sem);
  }

  function onClick(e) {
    var b = e.target.closest('[data-lv-act]');
    if (!b || !root().contains(b) || b.disabled) return;
    var act = b.getAttribute('data-lv-act');
    var id = b.getAttribute('data-lv-card');
    if (act === 'edit') startEdit(b.getAttribute('data-lv-field'));
    else if (act === 'edit-goal') startEdit('goal:' + id);
    else if (act === 'save') saveEdit();
    else if (act === 'cancel') endEdit();
    else if (act === 'refresh') refresh();
    else if (act === 'sem-prev') goSemester(SEMESTERS.neighbor(state.sem, -1));
    else if (act === 'sem-next') goSemester(SEMESTERS.neighbor(state.sem, 1));
    else if (act === 'sem-now') goSemester(state.current);
    else if (act === 'add') {
      var sel = root().querySelector('.lv-add-card'), goal = root().querySelector('.lv-add-goal');
      if (!sel || !sel.value) { if (sel) sel.focus(); return; }
      var cid = sel.value, g = goal ? goal.value.trim() : '';
      changeFoci(function (list) { return list.concat([{ card_id: cid, goal: g }]); });
    } else if (act === 'up' || act === 'down') {
      changeFoci(function (list) {
        var i = list.findIndex(function (f) { return f.card_id === id; });
        var j = act === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= list.length) return list;
        var copy = list.slice(); var t = copy[i]; copy[i] = copy[j]; copy[j] = t;
        return copy;
      });
    } else if (act === 'remove') {
      var c = card(id);
      if (!window.confirm('Remove “' + cardTitle(c, id) + '” from ' + state.sem.label + '’s foci? The card itself stays on the map.')) return;
      changeFoci(function (list) { return list.filter(function (f) { return f.card_id !== id; }); });
    }
  }

  function onKey(e) {
    if (!state.editing) {
      if (e.key === 'Enter' && e.target.classList.contains('lv-add-goal')) { e.preventDefault(); onClick({ target: root().querySelector('[data-lv-act="add"]') }); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); endEdit(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target.classList.contains('lv-goal-input'))) { e.preventDefault(); saveEdit(); }
  }

  function onToggle(e) {
    var d = e.target;
    if (!d || !d.matches || !d.matches('details[data-lv-notes]') || !d.open) return;
    var host = d.querySelector('.lv-notes-host');
    if (!host || host.getAttribute('data-mounted')) return;
    host.setAttribute('data-mounted', '1');
    if (window.SCIENTIA_NOTES) SCIENTIA_NOTES.mount(host, { rmId: d.getAttribute('data-lv-notes'), empty: 'hint' });
    else host.innerHTML = '<p class="lv-muted">Notebooks are not available on this page.</p>';
  }

  document.addEventListener('lm:show', function (e) {
    var d = e.detail || {};
    if (d.tab !== 'vision' || !d.ready) return;
    var semId = (d.params && d.params.sem) || '';
    if (!state.started) { start(semId); return; }
    if (!state.sem || !window.SEMESTERS) return;
    var want = semFromId(semId) || state.current;
    if (want && want.id !== state.sem.id) loadSemester(want);
  });

  document.addEventListener('rf:map-loaded', function (e) {
    state.map = (e && e.detail) || window.RESEARCH_MAP || null;
    render();
  });

  window.LAB_VISION = {
    state: state,           // the self-test reads it
    refresh: refresh,
    _rollUp: rollUp,
    _pmrBase: pmrBase,
  };
})();
