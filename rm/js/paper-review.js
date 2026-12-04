/* paper-review.js — V4.123 — suggestions, and the Review panel of the paper builder.
 *
 * Plan: CodeLog/ClaudesPlan/V4.123_paper_review.md.
 *
 * A SUGGESTION is a proposed rewrite of one paragraph, kept beside the paper
 * (papers/{id}/suggestions/{id}): the text the paragraph had when it was
 * written (`base`), the text proposed, a note, who and when. The paper's own
 * text does not change until an author accepts, so exports, word counts and
 * versions need nothing new. Authors and mentors propose; the writer of a
 * suggestion may revise or withdraw it; an author accepts it (all of its
 * changes or the ones ticked) or rejects it.
 *
 * Accepting is an ordinary edit (origin 'suggestion'): PaperReviewCore.merge
 * takes each ticked change into the paragraph as it reads NOW. A change at a
 * place the paragraph has changed since is not applied and is shown with the
 * three readings; what co-authors wrote elsewhere in the paragraph stays.
 *
 * The REVIEW PANEL is a drawer at the right of the page. It steps through
 * every open suggestion and comment in the order of the paper (Accept,
 * Reject, Reply, Resolve, Next), lists them, and holds the editable copy in
 * which a suggestion is written: the editor's own binding on a Y.Text of its
 * own, so citations, formulas and the toolbar work there as in the paper.
 *
 * It takes a SESSION (PaperEditor.session(), see paper-versions.js) and,
 * from it: isAuthor, checkedOut, blocks(), paragraph(id), reveal(id),
 * bindText(yText, el), richTextKeydown, comments (window.PaperComments).
 *
 * Firebase cost
 *   one listener per open paper: the open suggestions, 200 at most
 *   proposing, revising, withdrawing, accepting, rejecting: 1 write each
 *   (accepting also writes the paragraph's edit, as typing does)
 *   the panel itself reads nothing more: comments come from the editor's
 *   listener (open comments, 300 at most)
 *
 * Public: window.PaperReview = { start(getSession), stop(), countFor(blockId),
 *   open(opts), suggest(blockId), close(), list() }
 */
(function () {
  'use strict';

  var MAX_OPEN = 200;
  var MAX_TEXT = 60000;
  var MAX_NOTE = 2000;

  var store = { getSession: null, unsub: null, list: [], byBlock: Object.create(null), refused: false, error: '', started: false };

  function core() { return window.PaperReviewCore; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(label, cls, onClick) {
    var b = el('button', 'btn btn-sm ' + (cls || ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function ms(v) { return !v ? 0 : (typeof v === 'number' ? v : (v.toMillis ? v.toMillis() : (v.toDate ? v.toDate().getTime() : 0))); }
  function when(v) {
    var t = ms(v);
    if (!t) return 'just now';
    try { return new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return new Date(t).toISOString().slice(0, 16).replace('T', ' '); }
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function session() { return store.getSession ? store.getSession() : null; }
  function changed() { if (store.events) store.events.emit('paper-review-changed'); }

  /* ── the open suggestions of the paper ── */

  function start(getSession) {
    if (store.started) return;
    var s = getSession && getSession();
    if (!s) return;
    store.started = true;
    store.getSession = getSession;
    store.events = s.events || null;   // V4.127 — the paper's events
    store.unsub = s.db.collection('papers').doc(s.paperId).collection('suggestions')
      .where('status', '==', 'open').limit(MAX_OPEN)
      .onSnapshot(function (snap) {
        store.list = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
        store.refused = false; store.error = '';
        var by = Object.create(null);
        store.list.forEach(function (sg) { by[sg.blockId] = (by[sg.blockId] || 0) + 1; });
        store.byBlock = by;
        changed();
      }, function (err) {
        if (err && err.code === 'permission-denied') store.refused = true;
        else store.error = (err && err.message) || String(err);
        changed();
      });
    if (store.events) {
      store.events.on('paper-review-changed', function () { if (D) D.draw(); });
      store.events.on('paper-comment-counts-changed', function () { if (D) D.draw(); });
      /* who is in which paragraph decides whether Accept is offered */
      store.events.on('paper-presence-changed', function () { if (D) D.draw(); });
    }
  }
  function stop() {
    if (store.unsub) { try { store.unsub(); } catch (e) {} }
    store.unsub = null; store.started = false; store.list = []; store.byBlock = Object.create(null);
  }
  function countFor(blockId) { return store.byBlock[blockId] || 0; }

  /* ── what an item is, and where ── */

  var KIND_WORD = { paragraph: 'paragraph', subheading: 'subheading', list: 'list', equation: 'equation', figure: 'figure', table: 'table' };
  function whereOf(info) {
    if (!info) return 'No longer in the manuscript';
    return (info.sectionLabel || 'Untitled section') + ' · ' + (KIND_WORD[info.kind] || 'block') + ' ' + info.n;
  }
  function items(sess, filter) {
    var order = sess.blocks(), pos = Object.create(null), out = [];
    order.forEach(function (b, i) { pos[b.blockId] = i; });
    var C = sess.comments;
    if (filter !== 'comments') {
      store.list.forEach(function (sg) { out.push({ type: 'suggestion', id: sg.id, blockId: sg.blockId, doc: sg, at: ms(sg.at) || Infinity }); });
    }
    if (filter !== 'suggestions' && C && C.list) {
      C.list().forEach(function (c) {
        if (c.resolved || C.isReply(c)) return;
        out.push({ type: 'comment', id: c.id, blockId: c.blockId, doc: c, at: ms(c.createdAt) || Infinity, gone: C.textGone(c) });
      });
    }
    out.forEach(function (it) {
      it.pos = pos[it.blockId] == null ? Infinity : pos[it.blockId];
      it.info = it.pos === Infinity ? null : order[it.pos];
    });
    out.sort(function (a, b) {
      var ga = a.pos === Infinity ? 2 : (a.gone ? 1 : 0), gb = b.pos === Infinity ? 2 : (b.gone ? 1 : 0);
      return ga - gb || a.pos - b.pos || a.at - b.at;
    });
    return out;
  }

  /* ── why a suggestion cannot be accepted here, or '' ── */

  function acceptBlock(sess, sg, para, ticked) {
    if (!sess.isAuthor && !sess.isAdmin) return 'An author of the manuscript decides suggestions.';
    if (sess.checkedOut) return 'The manuscript is checked out for editing elsewhere, so nothing in it can be changed here until it comes back.';
    if (!sess.canEdit) return 'You cannot edit this manuscript.';
    if (!para) return 'This paragraph is no longer in the manuscript.';
    if (para.complete) return (para.sectionLabel || 'This section') + ' is marked complete. Reopen the section to accept.';
    var other = (sess.conn.getPresence ? sess.conn.getPresence() : []).filter(function (p) {
      return p && !p.isSelf && p.uid !== sess.uid && p.focusBlockId === sg.blockId;
    })[0];
    if (other) return (other.name || 'A co-author') + ' is writing in this paragraph. Accept when they have left it.';
    if (ticked === 0) return 'Tick at least one change.';
    return '';
  }

  /* ── the drawer ── */

  var D = null;

  function open(opts) {
    opts = opts || {};
    var sess = session();
    if (!sess) return null;
    if (!D) D = makeDrawer(sess);
    D.go(opts);
    return D;
  }
  function suggest(blockId) {
    var sess = session();
    if (!sess) return;
    var mine = store.list.filter(function (sg) { return sg.blockId === blockId && sg.by === sess.uid; })[0];
    if (mine) return open({ suggestionId: mine.id, notice: 'You have a suggestion open on this paragraph already. Revise it, or withdraw it.' });
    return open({ compose: blockId });
  }
  function close() { if (D) D.close(); }

  function makeDrawer(sess0) {
    var S = {
      mode: 'list',              // 'list' | 'item' | 'compose'
      filter: 'all',             // 'all' | 'suggestions' | 'comments'
      cur: null,                 // { type, id } of the item shown
      lastIndex: 0,              // where it stood in the list, for when it goes
      notice: '', noticeKind: '',
      busy: false,
      take: Object.create(null), // suggestion id → { key, ids: { changeId: true } }
      compose: null,             // { blockId, base, ydoc, ytext, unbind, editing, el }
      watch: null,               // { text: Y.Text, fn } — the paragraph of the item shown
      replyDraft: Object.create(null),
    };
    var root = el('aside', 'prv-drawer');
    root.setAttribute('role', 'complementary');
    root.setAttribute('aria-label', 'Review');
    var head = el('div', 'prv-head');
    var titleBox = el('div', 'prv-headtext');
    var title = el('div', 'prv-title', 'Review');
    var sub = el('div', 'prv-sub', '');
    titleBox.appendChild(title); titleBox.appendChild(sub);
    var closeBtn = button('Close', 'prv-close', function () { self.close(); });
    head.appendChild(titleBox); head.appendChild(closeBtn);
    var tabs = el('div', 'prv-tabs');
    var nav = el('div', 'prv-nav');
    var noticeEl = el('div', 'prv-notice');
    var body = el('div', 'prv-body');
    root.appendChild(head); root.appendChild(tabs); root.appendChild(nav); root.appendChild(noticeEl); root.appendChild(body);
    document.body.appendChild(root);
    document.body.classList.add('prv-open');
    /* the comments are here too: the page's comments pane beside the drawer would squeeze the paper */
    if (sess0.comments && sess0.comments.close) { try { sess0.comments.close(); } catch (e) {} }

    function onKey(ev) {
      if (ev.key !== 'Escape' || !root.parentNode) return;
      if (root.contains(document.activeElement) || S.mode !== 'compose') { ev.stopPropagation(); self.close(); }
    }
    document.addEventListener('keydown', onKey, true);

    function say(text, kind) { S.ask = null; S.notice = text || ''; S.noticeKind = kind || ''; drawNotice(); }
    /* A question asked in the drawer, not in a browser dialog (the drawer is to work inside other hosts too, and a
     * dialog stops the page): the sentence, the button that goes ahead, and one that does not. */
    function ask(text, yes, onYes) {
      S.ask = { text: text, yes: yes, onYes: onYes };
      drawNotice();
      var b = noticeEl.querySelector('.prv-ask-yes');
      if (b) b.focus();
    }
    function drawNotice() {
      noticeEl.innerHTML = '';
      if (S.ask) {
        var q = S.ask;
        noticeEl.className = 'prv-notice prv-notice-on prv-notice-ask';
        noticeEl.appendChild(el('div', 'prv-ask-text', q.text));
        var row = el('div', 'prv-ask-row');
        row.appendChild(button(q.yes, 'btn-primary prv-ask-yes', function () { S.ask = null; drawNotice(); q.onYes(); }));
        row.appendChild(button('No', 'prv-ask-no', function () { S.ask = null; drawNotice(); }));
        noticeEl.appendChild(row);
        return;
      }
      noticeEl.textContent = S.notice;
      noticeEl.className = 'prv-notice' + (S.notice ? ' prv-notice-on' : '') + (S.noticeKind ? ' prv-notice-' + S.noticeKind : '');
    }

    function unwatch() {
      if (S.watch) {
        try { S.watch.text.unobserve(S.watch.fn); } catch (e) {}
        if (S.watch.timer) clearTimeout(S.watch.timer);
      }
      S.watch = null;
    }
    function watch(text) {
      if (S.watch && S.watch.text === text) return;
      unwatch();
      var w = { text: text, fn: null, timer: null };
      w.fn = function () {
        if (w.timer) return;
        w.timer = setTimeout(function () {
          w.timer = null;
          /* a drawer that has been closed draws nothing (and so watches nothing again) */
          if (!root.parentNode || S.watch !== w) return;
          if (S.mode === 'item') { if (typing()) S.stale = true; else drawBody(); }
        }, 250);
      };
      text.observe(w.fn);
      S.watch = w;
    }

    function current(sess) {
      if (!S.cur) return null;
      var list = items(sess, S.filter);
      for (var i = 0; i < list.length; i++) if (list[i].type === S.cur.type && list[i].id === S.cur.id) return { item: list[i], index: i, list: list };
      return { item: null, index: -1, list: list };
    }

    function markTarget(blockId) {
      Array.prototype.forEach.call(document.querySelectorAll('.pe-block.prv-target'), function (b) {
        if (b.dataset.blockId !== blockId) b.classList.remove('prv-target');
      });
      if (!blockId) return;
      var b = document.querySelector('.pe-block[data-block-id="' + blockId + '"]');
      if (b) b.classList.add('prv-target');
    }

    /* ── drawing ── */

    function draw() {
      var sess = session();
      if (!sess) return;
      var all = items(sess, 'all');
      var nS = all.filter(function (x) { return x.type === 'suggestion'; }).length;
      var nC = all.length - nS;
      sub.textContent = plural(nS, 'suggestion') + ' and ' + plural(nC, 'comment') + ' open';
      drawTabs(nS, nC);
      drawNav(sess);
      drawNotice();
      if (S.mode === 'compose') return;            // the copy being written is not redrawn under the writer
      if (typing()) { S.stale = true; return; }    // nor a reply being typed: it is drawn when the box is left
      drawBody();
    }
    function typing() {
      var a = document.activeElement;
      return !!(a && body.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.value);
    }
    body.addEventListener('focusout', function () {
      setTimeout(function () { if (S.stale && !typing() && S.mode !== 'compose') { S.stale = false; drawBody(); } }, 0);
    });
    function drawTabs(nS, nC) {
      tabs.innerHTML = '';
      [['all', 'All (' + (nS + nC) + ')'], ['suggestions', 'Suggestions (' + nS + ')'], ['comments', 'Comments (' + nC + ')']].forEach(function (t) {
        var b = el('button', 'prv-tab' + (S.filter === t[0] ? ' prv-tab-on' : ''), t[1]);
        b.type = 'button';
        b.disabled = S.mode === 'compose';
        b.addEventListener('click', function () { S.filter = t[0]; if (S.mode === 'item' && !current(session()).item) S.mode = 'list'; draw(); });
        tabs.appendChild(b);
      });
    }
    function drawNav(sess) {
      nav.innerHTML = '';
      if (S.mode === 'compose') return;
      var c = current(sess);
      var list = c ? c.list : items(sess, S.filter);
      var listBtn = button('List', 'prv-listbtn' + (S.mode === 'list' ? ' prv-on' : ''), function () { S.mode = 'list'; draw(); });
      nav.appendChild(listBtn);
      var idx = c && c.item ? c.index : -1;
      var prev = button('‹ Previous', 'prv-prev', function () { step(-1); });
      var next = button('Next ›', 'prv-next', function () { step(1); });
      prev.disabled = !list.length || idx === 0;
      next.disabled = !list.length || (idx >= 0 && idx >= list.length - 1);
      var pos = el('span', 'prv-pos', list.length ? (idx >= 0 ? (idx + 1) + ' of ' + list.length : list.length + ' open') : 'Nothing open');
      nav.appendChild(prev); nav.appendChild(pos); nav.appendChild(next);
    }
    function step(d) {
      var sess = session(), c = current(sess);
      var list = c ? c.list : items(sess, S.filter);
      if (!list.length) return;
      var i = c && c.item ? c.index + d : (d > 0 ? Math.min(S.lastIndex, list.length - 1) : Math.max(0, Math.min(S.lastIndex, list.length) - 1));
      i = Math.max(0, Math.min(list.length - 1, i));
      show(list[i], true);
    }
    function show(it, reveal) {
      S.cur = { type: it.type, id: it.id };
      S.mode = 'item';
      say('');
      var sess = session();
      var c = current(sess);
      if (c && c.index >= 0) S.lastIndex = c.index;
      if (reveal && it.info) sess.reveal(it.blockId);
      draw();
    }

    function drawBody() {
      var sess = session();
      body.innerHTML = '';
      if (S.mode === 'list') { unwatch(); markTarget(null); return drawList(sess); }
      var c = current(sess);
      if (!c || !c.item) {
        /* the item was decided, resolved or withdrawn: the one that took its place, or the list */
        unwatch();
        var list = c ? c.list : [];
        if (list.length) { var nx = list[Math.min(S.lastIndex, list.length - 1)]; S.cur = { type: nx.type, id: nx.id }; return drawBody(); }
        S.mode = 'list'; S.cur = null; drawNav(sess); return drawList(sess);
      }
      S.lastIndex = c.index;
      markTarget(c.item.blockId);
      if (c.item.type === 'suggestion') drawSuggestion(sess, c.item);
      else drawComment(sess, c.item);
      drawNav(sess);
    }

    function drawList(sess) {
      if (store.refused) body.appendChild(el('div', 'prv-off', 'Suggestions are not switched on yet: the database rules for them have not been deployed. Comments work.'));
      var list = items(sess, S.filter);
      if (!list.length) {
        body.appendChild(el('div', 'prv-empty', S.filter === 'comments' ? 'No open comments.' : S.filter === 'suggestions' ? 'No open suggestions.' : 'Nothing open: no suggestions and no comments.'));
        body.appendChild(el('div', 'prv-hint', 'To suggest a rewrite, press the pencil on a paragraph. To comment, select text in a paragraph, or press its speech bubble.'));
        return;
      }
      var lastGroup = null;
      list.forEach(function (it) {
        var group = it.pos === Infinity ? 'No longer in the manuscript' : (it.gone ? 'Text no longer found' : (it.info.sectionLabel || 'Untitled section'));
        if (group !== lastGroup) { body.appendChild(el('div', 'prv-group', group)); lastGroup = group; }
        var row = el('button', 'prv-row prv-row-' + it.type);
        row.type = 'button';
        var top = el('div', 'prv-row-top');
        top.appendChild(el('span', 'prv-row-kind', it.type === 'suggestion' ? 'Suggestion' : 'Comment'));
        top.appendChild(el('span', 'prv-row-where', it.info ? (KIND_WORD[it.info.kind] || 'block') + ' ' + it.info.n : ''));
        top.appendChild(el('span', 'prv-row-who', it.type === 'suggestion' ? (it.doc.byName || 'Someone') : (it.doc.authorName || 'Someone')));
        row.appendChild(top);
        var line = el('div', 'prv-row-line');
        if (it.type === 'suggestion') {
          var ch = core().changes(it.doc.base, it.doc.text);
          line.textContent = plural(ch.length, 'change') + (it.doc.note ? ' — ' + clip(it.doc.note, 90) : '');
        } else {
          var q = it.doc.anchorQuote || it.doc.anchorText;
          line.textContent = (q ? '“' + clip(q, 40) + '” ' : '') + clip(it.doc.body, 100);
        }
        row.appendChild(line);
        row.addEventListener('click', function () { show(it, true); });
        body.appendChild(row);
      });
    }

    /* a header for an item: where it is, and a way to it */
    function whereRow(sess, it) {
      var row = el('div', 'prv-where');
      row.appendChild(el('span', 'prv-where-text', whereOf(it.info)));
      if (it.info) row.appendChild(button('Show in manuscript', 'prv-show', function () { sess.reveal(it.blockId); }));
      if (it.info && it.info.kind === 'paragraph' && !store.refused) {
        row.appendChild(button('Suggest a rewrite', 'prv-suggest', function () { suggest(it.blockId); }));
      }
      return row;
    }

    /* ── a suggestion ── */

    function ticked(sg, all) {
      var key = sg.text.length + ':' + all.length + ':' + (ms(sg.revisedAt) || 0);
      var t = S.take[sg.id];
      if (!t || t.key !== key) {
        t = S.take[sg.id] = { key: key, ids: Object.create(null) };
        all.forEach(function (c) { t.ids[c.id] = true; });
      }
      return t;
    }

    function drawSuggestion(sess, it) {
      var sg = it.doc, R = core();
      var para = sess.paragraph(sg.blockId);
      if (para) watch(para.text); else unwatch();
      body.appendChild(whereRow(sess, it));
      var who = el('div', 'prv-who');
      who.appendChild(el('strong', null, sg.byName || 'Someone'));
      who.appendChild(document.createTextNode(' suggested · ' + when(sg.at) + (sg.revisedAt ? ' · revised ' + when(sg.revisedAt) : '')));
      body.appendChild(who);
      if (sg.note) body.appendChild(el('div', 'prv-note', sg.note));

      var all = R.changes(sg.base, sg.text);
      var t = ticked(sg, all);
      var takeIds = all.filter(function (c) { return t.ids[c.id]; }).map(function (c) { return c.id; });
      var cur = para ? para.text.toString() : null;
      var m = cur != null ? R.merge(sg.base, cur, sg.text, takeIds) : null;
      var mAll = cur != null ? R.merge(sg.base, cur, sg.text, null) : null;
      var isAuthor = sess.isAuthor || sess.isAdmin;
      var mine = sg.by === sess.uid;
      var clash = Object.create(null), already = Object.create(null);
      if (mAll) { mAll.conflicts.forEach(function (c) { clash[c.id] = true; }); mAll.already.forEach(function (id) { already[id] = true; }); }

      var allIn = mAll && mAll.already.length && mAll.already.length + mAll.conflicts.length === all.length && cur !== sg.text;
      if (cur != null && (cur === sg.text || allIn)) {
        var done = el('div', 'prv-state', cur === sg.text ? 'The paragraph already reads as suggested.'
          : 'Every change of this suggestion that can go in is already in the paragraph.');
        body.appendChild(done);
        if (isAuthor) {
          var mark = button('Mark accepted', 'btn-primary', function () { decide(sess, sg, 'accepted', cur === sg.text ? all.length : mAll.already.length, all.length); });
          mark.disabled = S.busy;
          body.appendChild(mark);
        }
      } else if (cur != null && cur !== sg.base) {
        body.appendChild(el('div', 'prv-state', 'The paragraph has changed since this was suggested.' +
          (mAll.conflicts.length ? ' ' + plural(mAll.conflicts.length, 'change touches', 'changes touch') + ' words changed since, and cannot be applied; ' + (mAll.conflicts.length === 1 ? 'it is' : 'they are') + ' shown below.' : ' Every change can still be applied.')));
      }

      /* the redline: the text as it was suggested against, with each change, and a tick for each */
      var red = el('div', 'prv-redline');
      var pos = 0, canTick = isAuthor && !!para && cur !== sg.text;
      all.forEach(function (c, i) {
        if (c.from > pos) red.appendChild(document.createTextNode(sg.base.slice(pos, c.from)));
        var chip = el('span', 'prv-chg' + (t.ids[c.id] ? ' prv-chg-on' : ' prv-chg-off') + (clash[c.id] ? ' prv-chg-clash' : '') + (already[c.id] ? ' prv-chg-already' : ''));
        if (c.del) chip.appendChild(el('del', 'prv-del', c.del));
        if (c.ins) chip.appendChild(el('ins', 'prv-ins', c.ins));
        if (canTick && !clash[c.id] && !already[c.id]) {     // a change that clashes, or is in already, has no choice to make
          var tick = el('button', 'prv-tick', t.ids[c.id] ? '✓' : '✗');
          tick.type = 'button';
          tick.title = (t.ids[c.id] ? 'This change will be applied. Press to leave it out.' : 'This change will be left out. Press to apply it.') +
            (clash[c.id] ? ' (The paragraph changed here since, so it cannot be applied.)' : '') + (already[c.id] ? ' (The paragraph already has it.)' : '');
          tick.setAttribute('aria-label', 'Change ' + (i + 1) + ': ' + (t.ids[c.id] ? 'applied' : 'left out'));
          tick.addEventListener('click', function () { t.ids[c.id] = !t.ids[c.id]; drawBody(); });
          chip.appendChild(tick);
        }
        red.appendChild(chip);
        pos = c.to;
      });
      if (pos < sg.base.length) red.appendChild(document.createTextNode(sg.base.slice(pos)));
      if (!all.length) red.appendChild(el('span', 'prv-muted', '(no change)'));
      body.appendChild(red);

      if (mAll && mAll.conflicts.length) {
        var cf = el('div', 'prv-conflicts');
        cf.appendChild(el('div', 'prv-subhead', 'Changed since'));
        mAll.conflicts.forEach(function (c) {
          var box = el('div', 'prv-conflict');
          [['Was', c.base], ['Now in the manuscript', c.current], ['Suggested', c.suggested]].forEach(function (r) {
            var line = el('div', 'prv-cline');
            line.appendChild(el('span', 'prv-clabel', r[0]));
            line.appendChild(el('span', 'prv-ctext', r[1] || '(nothing here)'));
            box.appendChild(line);
          });
          cf.appendChild(box);
        });
        body.appendChild(cf);
      }

      /* what can be done */
      var acts = el('div', 'prv-actions');
      if (isAuthor && cur !== sg.text) {
        var nTake = m ? m.taken.length : 0;
        var why = acceptBlock(sess, sg, para, takeIds.length);
        if (!why && m && !nTake && !m.already.length) why = 'None of the ticked changes can be applied: the paragraph has changed at each of those places.';
        var nIn = nTake + (m ? m.already.length : 0);       // in the paragraph after Accept
        var label = !all.length ? 'Accept' : takeIds.length === all.length && !(mAll && mAll.conflicts.length) ? 'Accept all' : 'Accept ' + nIn + ' of ' + all.length;
        if (!allIn) {                                        // (when all that can go in is in, Mark accepted is the action)
          var acc = button(label, 'btn-primary prv-accept', function () { accept(sess, sg, takeIds); });
          acc.disabled = !!why || S.busy;
          acts.appendChild(acc);
        }
        var rej = button('Reject', 'prv-reject', function () {
          ask('Reject this suggestion? The paragraph stays as it is.', 'Reject', function () { decide(sess, sg, 'rejected', 0, all.length); });
        });
        rej.disabled = S.busy;
        acts.appendChild(rej);
        if (why) body.appendChild(el('div', 'prv-why', why));
      } else if (!isAuthor) {
        body.appendChild(el('div', 'prv-why', 'An author of the manuscript accepts or rejects it.'));
      }
      if (mine) {
        acts.appendChild(button('Revise', 'prv-revise', function () { composeFor(sg.blockId, sg); }));
        acts.appendChild(button('Withdraw', 'prv-withdraw', function () {
          ask('Withdraw your suggestion?', 'Withdraw', function () {
            S.busy = true; drawBody();
            refOf(sess, sg.id).update({ status: 'withdrawn', revisedAt: sess.serverTimestamp() }).then(function () {
              S.busy = false; resolveRepliesOf(sess, sg.id); say('Withdrawn.', 'ok');
            }, function (err) { S.busy = false; say('It could not be withdrawn: ' + why403(err), 'err'); drawBody(); });
          });
        }));
      }
      body.appendChild(acts);

      drawThread(sess, it, sess.comments && sess.comments.repliesToSuggestion ? sess.comments.repliesToSuggestion(sg.id) : [], { suggestionId: sg.id, blockId: sg.blockId });
    }

    /* A thread under a suggestion that is no longer open is closed with it, so the open-comments listener (300 at
     * most) does not fill up with replies nobody can see. Each reply on its own: one this person may not resolve
     * is left as it is. */
    function resolveRepliesOf(sess, suggestionId) {
      var C = sess.comments;
      if (!C || !C.repliesToSuggestion || !C.resolve) return;
      C.repliesToSuggestion(suggestionId).forEach(function (r) {
        if (r.resolved || (C.canResolve && !C.canResolve(r))) return;
        Promise.resolve(C.resolve(r, true, { quiet: true })).catch(function () {});
      });
    }

    function refOf(sess, id) { return sess.db.collection('papers').doc(sess.paperId).collection('suggestions').doc(id); }
    function why403(err) {
      if (err && err.code === 'permission-denied') return 'the database refused it (the rules for suggestions may not be deployed yet, or this is not yours to change).';
      return (err && err.message) || String(err);
    }

    function accept(sess, sg, takeIds) {
      var why = acceptBlock(sess, sg, sess.paragraph(sg.blockId), takeIds.length);
      if (why) { say(why, 'err'); return; }
      S.busy = true; drawBody();
      /* Is it still open? The listener can be a moment behind another author who has just accepted it, and
       * accepting twice would put its insertions in twice. One read, from the server. */
      var fresh = refOf(sess, sg.id).get({ source: 'server' }).then(function (snap) {
        return snap.exists ? (snap.data() || {}).status : 'gone';
      }, function () { return 'open'; });         // no answer: the decision write below is refused if it was decided
      fresh.then(function (status) {
        if (status !== 'open') {
          S.busy = false;
          say(status === 'gone' ? 'This suggestion no longer exists.' : 'Someone has just ' + (status === 'withdrawn' ? 'withdrawn' : 'decided') + ' this suggestion (' + status + '). Nothing was changed.', 'err');
          drawBody();
          return;
        }
        /* read the paragraph, merge and change it in one turn: nothing lands in between */
        var para = sess.paragraph(sg.blockId);
        var why2 = acceptBlock(sess, sg, para, takeIds.length);
        if (why2) { S.busy = false; say(why2, 'err'); drawBody(); return; }
        var R = core();
        var m = R.merge(sg.base, para.text.toString(), sg.text, takeIds);
        if (!m.taken.length && !m.already.length) { S.busy = false; say('None of the ticked changes can be applied.', 'err'); drawBody(); return; }
        try {
          sess.conn.yDoc.transact(function () { R.patchText(para.text, m.text); }, 'suggestion');
        } catch (e) {
          S.busy = false; say('The paragraph could not be changed: ' + ((e && e.message) || e), 'err'); drawBody();
          return;
        }
        var took = m.taken.length + m.already.length, of = m.changes.length;
        var tail = m.conflicts.length ? ' ' + plural(m.conflicts.length, 'change was', 'changes were') + ' not applied: the paragraph had changed there.' : '';
        /* marked accepted only once the edit is saved: a decided suggestion is final, so marking it while the
         * edit sits unsaved on this page (the paper was checked out meanwhile; the connection dropped) would lose
         * the words if the page closed */
        var flushed = sess.conn.flush ? sess.conn.flush(15000) : Promise.resolve({ state: 'saved' });
        Promise.resolve(flushed).catch(function (e) { return { state: 'error', error: e }; }).then(function (st) {
          var state = st && st.state;
          if (state && state !== 'saved') {
            S.busy = false;
            say('The paragraph is changed on this page, but the lab cloud has not saved it yet (' +
              (state === 'error' ? 'it refused the edit: the manuscript may have been checked out, or your access changed' : 'still saving') +
              '). The suggestion stays open. When the page says Saved, open it again: its changes show as already in, and Accept marks it.', 'err');
            drawBody();
            return;
          }
          return decide(sess, sg, 'accepted', took, of, 'Accepted: ' + took + ' of ' + plural(of, 'change') + ' put into the paragraph.' + tail);
        });
      });
    }

    function decide(sess, sg, status, took, of, okText) {
      S.busy = true; drawBody();
      return refOf(sess, sg.id).update({
        status: status, decidedBy: sess.uid, decidedByName: String(sess.name || '').slice(0, 120),
        decidedAt: sess.serverTimestamp(), took: took, of: of,
      }).then(function () {
        S.busy = false;
        resolveRepliesOf(sess, sg.id);
        say(okText || (status === 'rejected' ? 'Rejected.' : 'Marked accepted.'), 'ok');
      }, function (err) {
        S.busy = false;
        say(status === 'accepted' && okText
          ? 'The changes are in the paragraph, but the suggestion could not be marked accepted (' + why403(err) + ') Open it again: its changes show as already in, and Accept or Mark accepted marks it.'
          : 'It could not be marked ' + status + ': ' + why403(err), 'err');
        drawBody();
      });
    }

    /* ── a comment ── */

    function drawComment(sess, it) {
      var c = it.doc, C = sess.comments;
      unwatch();
      body.appendChild(whereRow(sess, it));
      var q = c.anchorQuote || c.anchorText;
      if (q) body.appendChild(el('div', 'prv-quote', '“' + clip(q, 400) + '”'));
      if (it.gone) body.appendChild(el('div', 'prv-state', 'The text this comment was on is no longer in the paragraph.'));
      var who = el('div', 'prv-who');
      who.appendChild(el('strong', null, c.authorName || 'Someone'));
      who.appendChild(document.createTextNode(' · ' + when(c.createdAt)));
      body.appendChild(who);
      body.appendChild(el('div', 'prv-cbody', c.body || ''));
      var acts = el('div', 'prv-actions');
      if (C.canResolve(c)) {
        var res = button('Resolve', 'btn-primary prv-resolve', function () {
          res.disabled = true;
          C.resolve(c, true).then(function () { say('Resolved.', 'ok'); }, function (err) {
            res.disabled = false;
            say('It could not be resolved: ' + ((err && err.message) || err), 'err');
          });
        });
        acts.appendChild(res);
      }
      body.appendChild(acts);
      drawThread(sess, it, C.repliesTo(c.id), { parentId: c.id, blockId: c.blockId });
    }

    /* the replies to an item, and a box for one more */
    function drawThread(sess, it, replies, to) {
      var C = sess.comments;
      var box = el('div', 'prv-thread');
      if (replies.length) box.appendChild(el('div', 'prv-subhead', plural(replies.length, 'reply', 'replies')));
      replies.forEach(function (r) {
        var rr = el('div', 'prv-reply');
        var w = el('div', 'prv-who');
        w.appendChild(el('strong', null, r.authorName || 'Someone'));
        w.appendChild(document.createTextNode(' · ' + when(r.createdAt)));
        rr.appendChild(w);
        rr.appendChild(el('div', 'prv-cbody', r.body || ''));
        box.appendChild(rr);
      });
      if (C && C.reply) {
        var key = it.type + ':' + it.id;
        var ta = el('textarea', 'prv-replybox');
        ta.rows = 2;
        ta.placeholder = 'Reply…';
        ta.value = S.replyDraft[key] || '';
        ta.addEventListener('input', function () { S.replyDraft[key] = ta.value; });
        var send = button('Reply', 'prv-replybtn', function () {
          var text = (ta.value || '').trim();
          if (!text) return;
          send.disabled = true;
          C.reply(to, text).then(function () { S.replyDraft[key] = ''; ta.value = ''; send.disabled = false; },
            function (err) { send.disabled = false; say('The reply could not be posted: ' + ((err && err.message) || err), 'err'); });
        });
        ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send.click(); });
        box.appendChild(ta);
        box.appendChild(send);
      }
      body.appendChild(box);
    }

    /* ── writing a suggestion ── */

    function composeFor(blockId, editing) {
      var sess = session();
      var para = sess.paragraph(blockId);
      if (!para) { say('This paragraph is no longer in the manuscript.', 'err'); return; }
      if (store.refused) { say('Suggestions are not switched on yet: the database rules for them have not been deployed.', 'err'); return; }
      endCompose();
      unwatch();
      var Y = sess.conn.Y;
      var ydoc = new Y.Doc();
      var ytext = ydoc.getText('draft');
      var base = editing ? editing.base : para.text.toString();
      ytext.insert(0, editing ? editing.text : base);
      S.compose = { blockId: blockId, base: base, ydoc: ydoc, ytext: ytext, editing: editing || null, unbind: null };
      S.mode = 'compose';
      S.cur = editing ? { type: 'suggestion', id: editing.id } : S.cur;
      say('');
      markTarget(blockId);
      sess.reveal(blockId);
      drawCompose(sess, para);
      draw();
    }

    function drawCompose(sess, para) {
      var c = S.compose, R = core();
      body.innerHTML = '';
      var info = sess.blocks().filter(function (b) { return b.blockId === c.blockId; })[0];
      body.appendChild(el('div', 'prv-ctitle', (c.editing ? 'Revise your suggestion' : 'Suggest a rewrite') + ' · ' + whereOf(info)));
      /* the editor's citation picker and toolbar act only for someone who can edit the paper (a mentor cannot) */
      body.appendChild(el('div', 'prv-hint', 'Edit this copy of the paragraph. The manuscript does not change until an author accepts. ' +
        (sess.canEdit && !sess.checkedOut
          ? 'Citations, formulas and the toolbar work here as in the manuscript.'
          : 'Write a citation as [@key] and a formula between $ signs; they show as in the manuscript when you click away.')));
      var edit = el('div', 'prv-edit');
      edit.dataset.placeholder = 'The paragraph, as you would have it.';
      body.appendChild(edit);
      c.unbind = sess.bindText(c.ytext, edit, {});
      if (sess.richTextKeydown) edit.addEventListener('keydown', function (e) { sess.richTextKeydown(e); });
      /* the editor's paragraph handlers listen on the page; none of this is a paragraph of the paper */
      ['focusin', 'focusout'].forEach(function (t) { edit.addEventListener(t, function (e) { e.stopPropagation(); }); });
      var noteLabel = el('label', 'prv-label', 'Note for the authors (optional)');
      var note = el('textarea', 'prv-notebox');
      note.rows = 2;
      note.maxLength = MAX_NOTE;
      note.value = c.editing ? (c.editing.note || '') : '';
      noteLabel.appendChild(note);
      body.appendChild(noteLabel);
      body.appendChild(el('div', 'prv-subhead', 'What changes'));
      var cmp = el('div', 'prv-redline prv-cmp');
      body.appendChild(cmp);
      function drawCmp() {
        cmp.innerHTML = '';
        /* the same changes, drawn the same way, as the authors will see them */
        var list = R.changes(c.base, c.ytext.toString()), at = 0;
        list.forEach(function (ch) {
          if (ch.from > at) cmp.appendChild(document.createTextNode(c.base.slice(at, ch.from)));
          var chip = el('span', 'prv-chg');
          if (ch.del) chip.appendChild(el('del', 'prv-del', ch.del));
          if (ch.ins) chip.appendChild(el('ins', 'prv-ins', ch.ins));
          cmp.appendChild(chip);
          at = ch.to;
        });
        if (at < c.base.length) cmp.appendChild(document.createTextNode(c.base.slice(at)));
        if (!list.length) { cmp.innerHTML = ''; cmp.appendChild(el('span', 'prv-muted', 'Nothing changed yet.')); }
        var n = list.length;
        propose.textContent = (c.editing ? 'Save' : 'Propose') + (n ? ' (' + plural(n, 'change') + ')' : '');
        propose.disabled = !n || S.busy;
      }
      var acts = el('div', 'prv-actions');
      var propose = button('Propose', 'btn-primary prv-propose', function () { send(); });
      var cancel = button('Cancel', 'prv-cancel', function () {
        function leave() { endCompose(); S.mode = S.cur ? 'item' : 'list'; draw(); }
        if (dirty()) ask('Discard the suggestion you are writing?', 'Discard', leave); else leave();
      });
      acts.appendChild(propose); acts.appendChild(cancel);
      body.appendChild(acts);
      var timer = null;
      c.observer = function () { if (timer) return; timer = setTimeout(function () { timer = null; drawCmp(); }, 150); };
      c.ytext.observe(c.observer);
      c.note = note;
      drawCmp();
      setTimeout(function () { edit.focus(); }, 0);

      function send() {
        var text = c.ytext.toString();
        if (text === c.base) { say('Nothing has been changed yet.', 'err'); return; }
        if (text.length > MAX_TEXT) { say('The paragraph is too long to suggest on (over ' + MAX_TEXT + ' characters).', 'err'); return; }
        var p = sess.paragraph(c.blockId);
        if (!p && !c.editing) { say('This paragraph is no longer in the manuscript.', 'err'); return; }
        var col = sess.db.collection('papers').doc(sess.paperId).collection('suggestions');
        S.busy = true; drawCmp();
        var noteVal = String(note.value || '').slice(0, MAX_NOTE);
        var job = c.editing
          ? col.doc(c.editing.id).update({ text: text, note: noteVal, revisedAt: sess.serverTimestamp() }).then(function () { return c.editing.id; })
          : col.add({ blockId: c.blockId, sectionId: p.sectionId || '', base: c.base, text: text, note: noteVal,
                      by: sess.uid, byName: String(sess.name || '').slice(0, 120), at: sess.serverTimestamp(), status: 'open' })
              .then(function (ref) { return ref.id; });
        job.then(function (id) {
          S.busy = false;
          var was = !!c.editing;
          endCompose();
          S.cur = { type: 'suggestion', id: id };
          S.mode = 'item';
          say(was ? 'Saved.' : 'Proposed. The authors see it on the paragraph and in Review.', 'ok');
          draw();
        }, function (err) {
          S.busy = false; drawCmp();
          say('It could not be saved: ' + why403(err), 'err');
        });
      }
    }
    function dirty() {
      var c = S.compose;
      if (!c) return false;
      var start = c.editing ? c.editing.text : c.base;
      return c.ytext.toString() !== start || (c.note && c.note.value !== (c.editing ? (c.editing.note || '') : ''));
    }
    function endCompose() {
      var c = S.compose;
      if (!c) return;
      try { if (c.unbind) c.unbind(); } catch (e) {}
      try { if (c.observer) c.ytext.unobserve(c.observer); } catch (e) {}
      try { c.ydoc.destroy(); } catch (e) {}
      S.compose = null;
    }

    var self = {
      go: function (opts) {
        var sess = session();
        if (S.mode === 'compose' && S.compose) {
          /* already writing: the same paragraph again stays as it is; anything else asks first */
          if (opts.compose && opts.compose === S.compose.blockId && !S.compose.editing) { sess.reveal(opts.compose); return; }
          if (dirty()) {
            return ask('Discard the suggestion you are writing?', 'Discard', function () { endCompose(); S.mode = 'list'; self.go(opts); });
          }
        }
        if (opts.notice) say(opts.notice, ''); else say('');
        if (opts.compose) return composeFor(opts.compose);
        endCompose();
        if (opts.suggestionId) { S.filter = S.filter === 'comments' ? 'all' : S.filter; S.cur = { type: 'suggestion', id: opts.suggestionId }; S.mode = 'item'; }
        else if (opts.commentId) { S.filter = S.filter === 'suggestions' ? 'all' : S.filter; S.cur = { type: 'comment', id: opts.commentId }; S.mode = 'item'; }
        else if (opts.blockId) {
          /* from a paragraph's pencil: its suggestions first (opts.type), then the rest of what is open on it */
          var onIt = items(sess, 'all').filter(function (x) { return x.blockId === opts.blockId; });
          var first = onIt.filter(function (x) { return !opts.type || x.type === opts.type; })[0] || onIt[0];
          if (first) { S.filter = 'all'; S.cur = { type: first.type, id: first.id }; S.mode = 'item'; }
          else return composeFor(opts.blockId);
        } else { S.mode = 'list'; }
        draw();
        var c = current(sess);
        if (c && c.item && c.item.info) sess.reveal(c.item.blockId);
      },
      draw: draw,
      close: function (force) {
        if (!force && S.mode === 'compose' && dirty()) {
          return ask('Discard the suggestion you are writing?', 'Discard', function () { self.close(true); });
        }
        endCompose();
        unwatch();
        markTarget(null);
        document.removeEventListener('keydown', onKey, true);
        if (root.parentNode) root.parentNode.removeChild(root);
        document.body.classList.remove('prv-open');
        D = null;
      },
      state: S,
    };
    return self;
  }

  window.PaperReview = {
    start: start, stop: stop, countFor: countFor,
    open: open, suggest: suggest, close: close,
    list: function () { return store.list.slice(); },
    refused: function () { return store.refused; },
  };
})();
