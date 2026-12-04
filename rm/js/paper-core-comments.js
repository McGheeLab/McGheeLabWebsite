/* paper-core-comments.js — V4.130 — a paper's comments: the open ones, the pane they are read and written in, and
 * the highlights on the text they are about.
 *
 * Plan: CodeLog/ClaudesPlan/V4.130_paper_core_comments.md (phase 5 of the paper program, slice 7).
 *
 *   var C = PaperCoreComments.create(session, bind, render, host);
 *   C.start()                 listen to the paper's open comments (300 at most), and watch the page for a selection
 *                             in a paragraph (the floating Comment and Suggest buttons) and for a hover on a highlight
 *   C.stop()                  stop listening; every listener on the document and window is taken off
 *   C.mountPane(refs)         wire a pane: { pane, list, input, close, submit, context, filter?, anchorPreview? }
 *                             → unmountPane()
 *   C.countFor(blockId), C.open(blockId, label, anchor), C.refocus(blockId), C.openInView(), C.close()
 *   C.list(), C.repliesTo(id), C.repliesToSuggestion(id), C.isReply(c), C.reply(to, body), C.resolve(c, on),
 *   C.canResolve(c), C.locate(c), C.textGone(c), C.showResolved(on), C.applyHighlights(el, blockId), C.state
 *
 * host:
 *   db()                      Firestore (compat): papers/{paperId}/comments
 *   serverTime()              the server's timestamp sentinel
 *   user() → { uid, email }, profile() → { name }, isAdmin(), isAuthor()   who is writing, and what they may do
 *   icon(el, name, text), iconSvg(name)
 *   error(title, { detail })  a write that failed
 *   confirm(msg) → bool       before a delete (the RM page asks with the browser's dialog until slice 8)
 *   saveStatus(text, cls, why)   optional: the page's save state, for a refused resolve
 *   suggest(blockId), canSuggest()   optional: the Suggest button beside Comment (paper-review.js on the RM page)
 *   onCounts(total)           optional: the number of open comments changed (the RM page's phone badge)
 *   onClose()                 optional: the pane closed (the RM page retracts its phone drawer)
 *   root() → element          where this paper's blocks are drawn (the document on the RM page)
 *
 * Events sent: paper-comment-counts-changed (the blocks repaint their count and highlights).
 *
 * Moved from rm/js/paper-editor.js (V3.204 to V4.123: the listener, the pane, threads and replies, resolve, the
 * floating button, anchored highlights) without rewriting; what came from the page comes through the host.
 */
(function (root) {
  'use strict';

  function create(session, bind, render, host) {
    host = host || {};
    var state = session.state;
    var _findBlockMapById = session._findBlockMapById;
    var escapeHtmlForCE = render.escapeHtmlForCE;
    function icon(el, name, text) { if (host.icon) return host.icon(el, name, text); el.textContent = (text || '').trim(); }
    function iconSvg(name) { return host.iconSvg ? host.iconSvg(name) : ''; }
    function root() { return (host.root && host.root()) || document; }
    /* listeners on the document and the window, kept so stop() can take them off */
    var _listening = [];
    function _listen(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      _listening.push(function () { target.removeEventListener(type, fn, opts); });
    }

    /* ── Phase D: Comments ──────────────────────────────────────────────────
     *
     * Each comment is a doc at `papers/{paperId}/comments/{commentId}` with:
     *   { blockId, parentId, body, authorUid, authorName, createdAt, modifiedAt, resolved }
     *
     * Stored at the paper level (not nested under a block) so the side-pane
     * subscription is one query per paper. We index counts per block in
     * memory for the chip badge on each block toolbar.
     */
    var commentsState = {
      docs: [],                         // the comments shown: open ones, and resolved ones once asked for (V4.123)
      open: [],                         // V4.123 — from the listener (open only, COMMENTS_OPEN_MAX at most)
      resolved: [],                     // V4.123 — read once when "Show resolved" is ticked
      showResolved: false,
      countsByBlock: Object.create(null),
      activeBlockId: null,              // block whose thread is open in the panel
      unsub: null,
      /* V3.204 — filter mode: 'block' shows comments for activeBlockId
       * only (legacy behavior); 'view' shows comments for every paragraph
       * currently visible in the viewport (computed on-demand from the
       * DOM). Persisted to localStorage `rm_paper_comments_filter`. */
      filter: 'block',
      /* V3.204 — when the floating "💬 Comment" button is clicked on a
       * text selection, the (anchorStart, anchorEnd, anchorText) for
       * that selection is staged here. submitComment includes it in the
       * Firestore doc as the comment's text-range anchor. Cleared after
       * submit OR after the user types in the composer without a staged
       * anchor (a regular block-level comment). */
      pendingAnchor: null,
      /* V3.216 — when the reader clicks an anchored-text highlight in the
       * body, the comment pane scopes to that exact set of comment IDs
       * (the union of all comments whose range overlapped the click).
       * Cleared when the user changes filter, opens a different block via
       * the toolbar button, or closes the pane. */
      anchorFilterIds: null,
    };

    var commentsPaneEl   = null;

    var commentsListEl   = null;

    var commentsInputEl  = null;

    var commentsCloseEl  = null;

    var commentsSubmitEl = null;

    var commentsCtxEl    = null;

    var commentsFilterEl = null;

    var commentsAnchorPreviewEl = null;

    var commentsFloatingBtnEl = null;

    var _commentScrollRefreshTimer = null;

    function subscribeComments() {
      if (commentsState.unsub) return;
      /* V4.123 — open comments only, 300 at most (it was every comment the
       * paper ever had). Resolved ones are read once, when asked for
       * (showResolvedComments). No index needed: one equality and a limit;
       * the order is put right here. */
      var ref = host.db().collection('papers').doc(state.paperId)
                  .collection('comments').where('resolved', '==', false).limit(COMMENTS_OPEN_MAX);
      commentsState.unsub = ref.onSnapshot({
        next: function (snap) {
          commentsState.open = snap.docs.map(function (d) {
            return Object.assign({ id: d.id }, d.data());
          });
          /* at the limit, some open comments are not here: say so rather than let them vanish */
          commentsState.atCap = snap.size >= COMMENTS_OPEN_MAX;
          _mergeCommentDocs();
          recomputeCommentCounts();
          /* V3.204 — refresh whenever any filter has an active scope.
           * Block mode needs activeBlockId; view mode shows whatever
           * paragraphs are on-screen regardless. */
          if (commentsState.activeBlockId || commentsState.filter === 'view') {
            renderCommentsList();
          }
          // Notify each rendered block toolbar to refresh its chip.
          session.emit('paper-comment-counts-changed');
        },
        error: function (err) {
          console.warn('[paper-editor] comments subscription error:', err.message);
        },
      });
      /* V3.204 — in-view filter needs to refresh as the user scrolls.
       * Debounced to avoid thrashing on every scroll event. */
      _listen(window, 'scroll', function () {
        if (commentsState.filter !== 'view') return;
        if (commentsPaneEl && commentsPaneEl.hidden) return;
        if (_commentScrollRefreshTimer) return;
        _commentScrollRefreshTimer = setTimeout(function () {
          _commentScrollRefreshTimer = null;
          renderCommentsList();
        }, 120);
      }, { passive: true });
      /* V3.204 — selection-driven floating "💬 Comment" button. */
      _installCommentSelectionWatcher();
      _installCommentHoverLink();
    }

    /* V4.129 — the pane a page shows the comments in: the page hands its elements in (the RM page's are in
     * paper-builder.html; another page builds its own), and mountPane wires them. Returns unmount. */
    function mountPane(refs) {
      refs = refs || {};
      commentsPaneEl = refs.pane || null;
      commentsListEl = refs.list || null;
      commentsInputEl = refs.input || null;
      commentsCloseEl = refs.close || null;
      commentsSubmitEl = refs.submit || null;
      commentsCtxEl = refs.context || null;
      commentsFilterEl = refs.filter || null;
      commentsAnchorPreviewEl = refs.anchorPreview || null;
      if (!commentsPaneEl || !commentsListEl || !commentsInputEl || !commentsCloseEl || !commentsSubmitEl || !commentsCtxEl) {
        throw new Error('PaperCoreComments.mountPane: pane, list, input, close, submit and context are required');
      }
      var paneOff = [];
      var _wire = function (el, type, fn) { el.addEventListener(type, fn); paneOff.push(function () { el.removeEventListener(type, fn); }); };
      _wire(commentsCloseEl, 'click', function () { closeComments(); });
      _wire(commentsSubmitEl, 'click', submitComment);
      _wire(commentsInputEl, 'keydown', function (e) {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submitComment();
      });
      /* V3.204 — filter dropdown + persisted setting. */
      try {
        var saved = localStorage.getItem('rm_paper_comments_filter');
        if (saved === 'view' || saved === 'block') commentsState.filter = saved;
      } catch (e) {}
      if (commentsFilterEl) {
        commentsFilterEl.value = commentsState.filter;
        _wire(commentsFilterEl, 'change', function () {
          commentsState.filter = commentsFilterEl.value;
          try { localStorage.setItem('rm_paper_comments_filter', commentsState.filter); } catch (e) {}
          /* V3.216 — switching filter mode clears any anchor-id scope so
           * the dropdown is the source of truth again. */
          commentsState.anchorFilterIds = null;
          _refreshCommentsComposerState();
          renderCommentsList();
        });
      }
      /* V4.123 — resolved comments are no longer read with the open ones;
       * this reads them (200 at most) when ticked. */
      var filterBar = commentsFilterEl && commentsFilterEl.parentNode;
      if (filterBar && !filterBar.querySelector('.pe-comments-resolved-toggle')) {
        var resLabel = document.createElement('label');
        resLabel.className = 'pe-comments-resolved-toggle';
        var resBox = document.createElement('input');
        resBox.type = 'checkbox';
        resLabel.appendChild(resBox);
        resLabel.appendChild(document.createTextNode(' Show resolved'));
        _wire(resBox, 'change', function () { showResolvedComments(resBox.checked); });
        filterBar.appendChild(resLabel);
      }
      return function unmountPane() {
        paneOff.forEach(function (off) { off(); });
        commentsPaneEl = commentsListEl = commentsInputEl = commentsCloseEl = commentsSubmitEl = commentsCtxEl = null;
        commentsFilterEl = commentsAnchorPreviewEl = null;
      };
    }

    /* V4.123 — the open comments from the listener, and the resolved ones once
     * asked for, as one list in the order they were written (a comment still
     * being sent has no server time yet and goes last). */
    var COMMENTS_OPEN_MAX = 300;

    var COMMENTS_RESOLVED_MAX = 200;

    function _commentMs(c) {
      var t = c && c.createdAt;
      return t && t.toMillis ? t.toMillis() : (typeof t === 'number' ? t : Infinity);
    }

    function _mergeCommentDocs() {
      var byId = Object.create(null), out = [];
      (commentsState.open || []).concat(commentsState.resolved || []).forEach(function (c) {
        if (byId[c.id]) return;
        byId[c.id] = true; out.push(c);
      });
      out.sort(function (a, b) { return _commentMs(a) - _commentMs(b); });
      commentsState.docs = out;
    }

    function showResolvedComments(on) {
      commentsState.showResolved = !!on;
      if (!on) {
        commentsState.resolved = [];
        _mergeCommentDocs(); recomputeCommentCounts(); renderCommentsList();
        session.emit('paper-comment-counts-changed');
        return Promise.resolve();
      }
      return host.db().collection('papers').doc(state.paperId).collection('comments')
        .where('resolved', '==', true).limit(COMMENTS_RESOLVED_MAX).get()
        .then(function (snap) {
          if (!commentsState.showResolved) return;
          commentsState.resolved = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
          _mergeCommentDocs(); recomputeCommentCounts(); renderCommentsList();
          session.emit('paper-comment-counts-changed');
        }, function (err) {
          console.warn('[paper-editor] resolved comments could not be read:', err && err.message);
        });
    }

    /* A reply answers a comment (parentId) or a suggestion (suggestionId);
     * the first comment of a thread is the one counted and anchored. */
    function _isReply(c) { return !!(c && (c.parentId || c.suggestionId)); }

    function _repliesTo(id) {
      return commentsState.docs.filter(function (d) { return d.parentId === id; });
    }

    /* Who sees Resolve: an author of the paper (the rules let any author), the
     * comment's writer, an admin. A mentor resolves only their own. */
    function _isPaperAuthor() {
      return !!(host.isAuthor && host.isAuthor());
    }

    function _canResolveComment(c) {
      var me = host.user();
      if (!me) return false;
      return host.isAdmin() || _isPaperAuthor() || c.authorUid === me.uid;
    }

    /* Where an anchored comment's text is in its paragraph now
     * (PaperReviewCore.locate): null when the comment has no anchor, or its
     * text is gone. */
    function _bodySourceOf(blockId) {
      var blk = _findBlockMapById && _findBlockMapById(blockId);
      var t = blk && blk.get && blk.get('body');
      return t && typeof t.toString === 'function' ? t.toString() : null;
    }

    function _anchorOf(c) {
      if (c.anchorQuote) return { quote: c.anchorQuote, prefix: c.anchorPrefix || '', suffix: c.anchorSuffix || '', start: c.anchorStart };
      if (typeof c.anchorStart === 'number' && typeof c.anchorEnd === 'number') return { text: c.anchorText || '', start: c.anchorStart, end: c.anchorEnd };
      return null;
    }

    function locateComment(c) {
      var an = _anchorOf(c);
      if (!an || !window.PaperReviewCore) return null;
      var src = _bodySourceOf(c.blockId);
      if (src == null) return null;
      return window.PaperReviewCore.locate(src, an);
    }

    function _commentTextGone(c) {
      return !!_anchorOf(c) && _bodySourceOf(c.blockId) != null && !locateComment(c);
    }

    function recomputeCommentCounts() {
      var c = Object.create(null);
      commentsState.docs.forEach(function (d) {
        if (d.resolved || _isReply(d)) return;
        c[d.blockId] = (c[d.blockId] || 0) + 1;
      });
      commentsState.countsByBlock = c;
      _updateMobileRightBadge();
    }

    /* V3.235 — Mobile right-drawer badge shows total open comments so a
     * phone user sees the count without sliding the drawer in. */
    function _updateMobileRightBadge() {
      if (!host.onCounts) return;
      var total = commentsState.docs.reduce(function (n, d) {
        return n + (d.resolved || _isReply(d) ? 0 : 1);
      }, 0);
      host.onCounts(total);
    }

    function openCommentsForBlock(blockId, blockLabel, anchor) {
      if (!commentsPaneEl) return;   // V4.129 — no pane mounted (mountPane)
      commentsState.activeBlockId = blockId;
      /* V3.216 — toolbar button entry-points clear any active anchor-id
       * scope from a prior highlight click so the pane returns to
       * block-mode behavior. */
      commentsState.anchorFilterIds = null;
      commentsCtxEl.textContent = blockLabel || ('Block ' + (blockId || '').slice(0, 8));
      /* V3.204 — stage an optional text-range anchor; submitComment
       * adds the anchor fields to the Firestore doc. */
      commentsState.pendingAnchor = anchor || null;
      _refreshAnchorPreview();
      commentsPaneEl.hidden = false;
      _refreshCommentsComposerState();
      renderCommentsList();
      commentsInputEl.value = '';
      commentsInputEl.focus();
    }

    /* V3.216 — entry-point used when a reader clicks an in-body highlight.
     * Opens the pane scoped to the union of comment IDs whose anchor
     * overlapped the clicked span. Filter mode forces to 'block' so the
     * scope is unambiguous; the visible list is further narrowed by
     * `anchorFilterIds`. */
    function openCommentsForBlockWithAnchorIds(blockId, blockLabel, commentIds) {
      if (!commentsPaneEl) return;   // V4.129 — no pane mounted (mountPane)
      commentsState.activeBlockId = blockId;
      commentsState.anchorFilterIds = (commentIds || []).slice();
      commentsState.pendingAnchor = null;
      if (commentsState.filter !== 'block') {
        commentsState.filter = 'block';
        if (commentsFilterEl) commentsFilterEl.value = 'block';
        try { localStorage.setItem('rm_paper_comments_filter', 'block'); } catch (e) {}
      }
      commentsCtxEl.textContent = blockLabel || ('Block ' + (blockId || '').slice(0, 8));
      _refreshAnchorPreview();
      commentsPaneEl.hidden = false;
      _refreshCommentsComposerState();
      renderCommentsList();
      if (commentsInputEl) commentsInputEl.value = '';
    }

    /* V3.219 — when the user focuses a paragraph, retarget the open pane
     * to that paragraph so its comments show by default. No-op if the
     * pane is closed, the filter is in 'view' mode (handles itself), or
     * we're already on the same block. Clears any leftover anchor scope
     * from the prior block. */
    function _maybeRefocusCommentsPane(blockId) {
      if (!blockId) return;
      if (!commentsPaneEl || commentsPaneEl.hidden) return;
      if (commentsState.filter !== 'block') return;
      if (commentsState.activeBlockId === blockId) return;
      commentsState.activeBlockId = blockId;
      commentsState.pendingAnchor = null;
      commentsState.anchorFilterIds = null;
      if (commentsCtxEl) commentsCtxEl.textContent = _blockShortLabel(blockId);
      _refreshAnchorPreview();
      _refreshCommentsComposerState();
      renderCommentsList();
    }

    function closeComments() {
      commentsState.activeBlockId = null;
      commentsState.pendingAnchor = null;
      commentsState.anchorFilterIds = null;
      if (commentsPaneEl) commentsPaneEl.hidden = true;
      _hideCommentFloatingBtn();
      /* V3.235 — also retract the mobile right drawer if it was open;
       * otherwise data-drawer stays "right" with [hidden] hiding the
       * pane content and the backdrop sticks around with nothing behind it. */
      if (host.onClose) host.onClose();
    }

    /* V3.204 — composer state depends on filter mode. In 'view' mode
     * (no single active block), the composer needs either an active
     * block from a recent click OR a staged text-anchor. When neither
     * is set, the textarea + Post button are disabled with a tooltip
     * hinting at "click a paragraph or highlight text first". */
    function _refreshCommentsComposerState() {
      if (!commentsInputEl) return;
      var canPost = !!commentsState.activeBlockId;
      commentsInputEl.disabled = !canPost;
      commentsSubmitEl.disabled = !canPost;
      commentsInputEl.placeholder = canPost
        ? 'Write a comment…'
        : 'Click a paragraph or highlight text to start a comment…';
    }

    function _refreshAnchorPreview() {
      if (!commentsAnchorPreviewEl) return;
      var a = commentsState.pendingAnchor;
      if (!a || !a.anchorText) {
        commentsAnchorPreviewEl.hidden = true;
        commentsAnchorPreviewEl.innerHTML = '';
        return;
      }
      commentsAnchorPreviewEl.hidden = false;
      commentsAnchorPreviewEl.innerHTML = '';
      var lbl = document.createElement('span');
      lbl.className = 'pe-comments-anchor-label';
      lbl.textContent = 'Commenting on: ';
      var snip = document.createElement('span');
      snip.className = 'pe-comments-anchor-snippet';
      var text = String(a.anchorText || '');
      snip.textContent = '“' + text.slice(0, 120) + (text.length > 120 ? '…' : '') + '”';
      var clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'pe-comments-anchor-clear';
      clearBtn.title = 'Detach this highlight — comment will apply to the whole block';
      icon(clearBtn, 'x-mark');
      clearBtn.addEventListener('click', function () {
        commentsState.pendingAnchor = null;
        _refreshAnchorPreview();
      });
      commentsAnchorPreviewEl.appendChild(lbl);
      commentsAnchorPreviewEl.appendChild(snip);
      commentsAnchorPreviewEl.appendChild(clearBtn);
    }

    /* V3.204 — compute the set of paragraph block IDs whose DOM rect
     * currently intersects the viewport. Used by the 'view' filter. */
    function _visibleBlockIds() {
      var blocks = root().querySelectorAll('.pe-block[data-block-id]');
      var vh = window.innerHeight;
      var set = Object.create(null);
      var order = [];
      Array.prototype.forEach.call(blocks, function (b) {
        var rect = b.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < vh) {
          var id = b.dataset.blockId;
          if (!set[id]) {
            set[id] = true;
            order.push(id);
          }
        }
      });
      return { set: set, order: order };
    }

    function renderCommentsList() {
      if (!commentsListEl) return;
      var filter = commentsState.filter || 'block';
      var rawList;
      var labelHtml = '';
      /* V3.216 — when an anchor-id scope is active (set by a highlight
       * click), narrow whatever the active filter produced down to just
       * those comment IDs. Renders a clearable scope chip above the
       * results so the reader knows the view is anchor-scoped. */
      var anchorIdSet = null;
      if (commentsState.anchorFilterIds && commentsState.anchorFilterIds.length) {
        anchorIdSet = Object.create(null);
        commentsState.anchorFilterIds.forEach(function (id) { anchorIdSet[id] = true; });
      }
      var capHtml = '';
      if (commentsState.atCap) {
        capHtml = '<div class="pe-comments-cap">This manuscript has more than ' + COMMENTS_OPEN_MAX + ' open comments and replies; only ' +
          COMMENTS_OPEN_MAX + ' are shown. Resolving the ones that are dealt with brings the rest back.</div>';
      }
      if (filter === 'view') {
        var vis = _visibleBlockIds();
        rawList = commentsState.docs.filter(function (c) {
          return c.blockId && vis.set[c.blockId] && !_isReply(c);
        });
        labelHtml = '<div class="pe-comments-scope-label">Paragraphs currently in view — ' +
                    vis.order.length + ' block' + (vis.order.length === 1 ? '' : 's') +
                    ', ' + rawList.length + ' comment' + (rawList.length === 1 ? '' : 's') + '</div>';
      } else {
        if (!commentsState.activeBlockId) {
          commentsListEl.innerHTML = '<div class="pe-comments-empty">Click a paragraph to see its comments — or switch the filter above to "Paragraphs in view".</div>';
          return;
        }
        rawList = commentsState.docs.filter(function (c) {
          return c.blockId === commentsState.activeBlockId && !_isReply(c);
        });
      }
      if (anchorIdSet) {
        rawList = rawList.filter(function (c) { return anchorIdSet[c.id]; });
        labelHtml = '<div class="pe-comments-scope-label pe-comments-anchor-scope">Anchored to highlighted text — ' +
                    rawList.length + ' comment' + (rawList.length === 1 ? '' : 's') +
                    ' <button type="button" class="pe-comments-scope-clear" title="Clear anchor filter">' + iconSvg('x-mark') + '</button></div>';
      }
      /* V3.204 — when in view mode, group comments by block so the
       * reader can see which paragraph each comment is on. */
      commentsListEl.innerHTML = capHtml + labelHtml;
      /* V3.216 — wire the anchor-scope clear-`×` button. Hoisted above
       * the empty-list early-return so the affordance is still
       * functional when an anchor filter narrows the list to zero. */
      var scopeClearEarly = commentsListEl.querySelector('.pe-comments-scope-clear');
      if (scopeClearEarly) {
        scopeClearEarly.addEventListener('click', function () {
          commentsState.anchorFilterIds = null;
          renderCommentsList();
        });
      }
      if (!rawList.length) {
        commentsListEl.innerHTML += '<div class="pe-comments-empty">No comments here yet.</div>';
        /* The empty-state innerHTML += wiped our scope-clear listener;
         * re-attach. */
        var scopeClearAfterEmpty = commentsListEl.querySelector('.pe-comments-scope-clear');
        if (scopeClearAfterEmpty) {
          scopeClearAfterEmpty.addEventListener('click', function () {
            commentsState.anchorFilterIds = null;
            renderCommentsList();
          });
        }
        return;
      }
      var lastBlockId = null;
      rawList.forEach(function (c) {
        if (filter === 'view' && c.blockId !== lastBlockId) {
          lastBlockId = c.blockId;
          var sep = document.createElement('div');
          sep.className = 'pe-comments-block-header';
          sep.textContent = _blockShortLabel(c.blockId);
          sep.title = 'Jump to this block';
          sep.addEventListener('click', function () {
            var blk = root().querySelector('.pe-block[data-block-id="' + c.blockId + '"]');
            if (blk) {
              blk.scrollIntoView({ behavior: 'smooth', block: 'center' });
              blk.classList.add('pe-block-flash');
              setTimeout(function () { blk.classList.remove('pe-block-flash'); }, 1200);
            }
          });
          commentsListEl.appendChild(sep);
        }
        commentsListEl.appendChild(_renderCommentCard(c));
      });
      commentsListEl.scrollTop = commentsListEl.scrollHeight;
    }

    function _blockShortLabel(blockId) {
      if (!blockId || !state.paperMap) return 'Block ' + (blockId || '').slice(0, 6);
      var blk = _findBlockMapById && _findBlockMapById(blockId);
      if (!blk) return 'Block ' + blockId.slice(0, 6);
      var kind = blk.get('kind') || 'block';
      return kind.charAt(0).toUpperCase() + kind.slice(1) + ' • ' + blockId.slice(0, 6);
    }

    function _renderCommentCard(c) {
      var div = document.createElement('div');
      div.className = 'pe-comment' + (c.resolved ? ' pe-comment-resolved' : '');
      /* V3.218 — two-way hover link. Stamp the comment id on the card so
       * the delegated body-highlight hover handler can find it; on
       * mouseenter/leave glow every matching anchor span in the body. */
      div.dataset.commentId = c.id;
      var when = '';
      if (c.createdAt && c.createdAt.toDate) {
        when = c.createdAt.toDate().toISOString().slice(0, 16).replace('T', ' ');
      }
      /* V3.204 — render the text-range anchor snippet ahead of the
       * comment body when the comment was tied to a specific selection
       * via the floating "💬 Comment" button. */
      var snippetHtml = '';
      if (c.anchorText) {
        var t = String(c.anchorText);
        snippetHtml = '<div class="pe-comment-anchor-snippet" title="Highlighted text the commenter targeted">' +
                      '“' + escapeHtmlForCE(t.length > 200 ? t.slice(0, 200) + '…' : t) + '”' +
                      '</div>';
      }
      /* V4.123 — the comment finds its text again after the paragraph
       * changes (PaperReviewCore.locate); when the text is gone it says so
       * and keeps the quote, rather than marking whatever now stands there. */
      var goneHtml = _commentTextGone(c)
        ? '<div class="pe-comment-gone">The text this comment was on is no longer in the paragraph.</div>' : '';
      div.innerHTML =
        snippetHtml + goneHtml +
        '<div class="pe-comment-meta">' +
          '<span class="pe-comment-author">' + escapeHtmlForCE(c.authorName || c.authorUid || 'Unknown') + '</span>' +
          '<span class="pe-comment-when">' + escapeHtmlForCE(when) + '</span>' +
        '</div>' +
        '<div class="pe-comment-body">' + escapeHtmlForCE(c.body || '') + '</div>';
      /* V4.123 — the replies, oldest first. */
      var replies = _repliesTo(c.id);
      if (replies.length) {
        var thread = document.createElement('div');
        thread.className = 'pe-comment-replies';
        replies.forEach(function (r) { thread.appendChild(_renderReply(r)); });
        div.appendChild(thread);
      }
      var actions = document.createElement('div');
      actions.className = 'pe-comment-actions';
      if (!c.resolved) {
        var replyBtn = document.createElement('button');
        replyBtn.type = 'button';
        replyBtn.className = 'pe-comment-action';
        replyBtn.textContent = 'Reply';
        replyBtn.addEventListener('click', function () { _openReplyBox(div, c); });
        actions.appendChild(replyBtn);
      }
      var resolveBtn = document.createElement('button');
      resolveBtn.type = 'button';
      resolveBtn.className = 'pe-comment-action';
      resolveBtn.textContent = c.resolved ? 'Reopen' : 'Resolve';
      resolveBtn.addEventListener('click', function () {
        /* V4.119 — any author of the paper may resolve or reopen (the rule was
         * the comment's writer or an admin only, and a refusal showed nothing). */
        var me = host.user();
        var patch = { resolved: !c.resolved, modifiedAt: host.serverTime() };
        if (!c.resolved) {
          patch.resolvedBy = (me && me.uid) || '';
          patch.resolvedAt = host.serverTime();
        }
        resolveBtn.disabled = true;
        host.db().collection('papers').doc(state.paperId)
          .collection('comments').doc(c.id)
          .update(patch)
          .catch(function (err) {
            resolveBtn.disabled = false;
            var why = (err && err.code === 'permission-denied')
              ? 'only an author of the manuscript, the comment\'s writer or an admin can do that'
              : ((err && err.message) || 'unknown error');
            if (host.saveStatus) host.saveStatus('Comment not ' + (c.resolved ? 'reopened' : 'resolved'), 'err', why);
            host.error('Could not ' + (c.resolved ? 'reopen' : 'resolve') + ' the comment', { detail: why });
          });
      });
      /* V4.123 — shown only where the rules allow it (a mentor resolves only
       * their own comment). */
      if (_canResolveComment(c)) actions.appendChild(resolveBtn);
      var user = host.user();
      var othersReplied = replies.some(function (r) { return !user || r.authorUid !== user.uid; });
      if (user && (host.isAdmin() || (user.uid === c.authorUid && !othersReplied))) {
        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pe-comment-action pe-comment-action-danger';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', function () {
          if (!host.confirm(replies.length ? 'Delete this comment and its replies?' : 'Delete this comment?')) return;
          var col = host.db().collection('papers').doc(state.paperId).collection('comments');
          /* the replies first: a reply whose comment is gone is never shown */
          Promise.all(replies.map(function (r) { return col.doc(r.id).delete(); }))
            .then(function () { return col.doc(c.id).delete(); })
            .catch(function (err) {
              host.error('Could not delete the comment', { detail: (err && err.message) || String(err) });
            });
        });
        actions.appendChild(delBtn);
      }
      div.appendChild(actions);
      /* V3.218 — hover the card → glow every body highlight whose
       * `data-comment-ids` includes this id. V3.220 — removal is deferred
       * by `HOVER_DECAY_MS` so the glow doesn't blink as the cursor
       * passes briefly over a card or highlight; re-entering during the
       * decay cancels the pending removal. */
      div.addEventListener('mouseenter', function () {
        _setBodyHighlightHover(c.id, true);
      });
      div.addEventListener('mouseleave', function () {
        _setBodyHighlightHover(c.id, false);
      });
      return div;
    }

    /* V4.123 — one reply under its comment. */
    function _renderReply(r) {
      var d = document.createElement('div');
      d.className = 'pe-comment-reply';
      var when = '';
      if (r.createdAt && r.createdAt.toDate) when = r.createdAt.toDate().toISOString().slice(0, 16).replace('T', ' ');
      d.innerHTML =
        '<div class="pe-comment-meta">' +
          '<span class="pe-comment-author">' + escapeHtmlForCE(r.authorName || r.authorUid || 'Unknown') + '</span>' +
          '<span class="pe-comment-when">' + escapeHtmlForCE(when) + '</span>' +
        '</div>' +
        '<div class="pe-comment-body">' + escapeHtmlForCE(r.body || '') + '</div>';
      var me = host.user();
      if (me && (me.uid === r.authorUid || host.isAdmin())) {
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'pe-comment-action pe-comment-action-danger';
        del.textContent = 'Delete';
        del.addEventListener('click', function () {
          if (!host.confirm('Delete this reply?')) return;
          host.db().collection('papers').doc(state.paperId).collection('comments').doc(r.id).delete();
        });
        d.appendChild(del);
      }
      return d;
    }

    /* V4.123 — a reply box in the card; Post writes a comment with parentId. */
    function _openReplyBox(card, c) {
      if (card.querySelector('.pe-comment-replybox')) { card.querySelector('.pe-comment-replybox textarea').focus(); return; }
      var box = document.createElement('div');
      box.className = 'pe-comment-replybox';
      var ta = document.createElement('textarea');
      ta.rows = 2;
      ta.placeholder = 'Reply…';
      var row = document.createElement('div');
      row.className = 'pe-comment-replyrow';
      var post = document.createElement('button');
      post.type = 'button'; post.className = 'btn btn-sm btn-primary'; post.textContent = 'Reply';
      var cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'btn btn-sm'; cancel.textContent = 'Cancel';
      row.appendChild(post); row.appendChild(cancel);
      box.appendChild(ta); box.appendChild(row);
      var actions = card.querySelector('.pe-comment-actions');
      card.insertBefore(box, actions);
      ta.focus();
      cancel.addEventListener('click', function () { box.remove(); });
      function send() {
        var body = (ta.value || '').trim();
        if (!body) return;
        post.disabled = true;
        replyToComment({ parentId: c.id, blockId: c.blockId }, body).then(function () { box.remove(); }, function (err) {
          post.disabled = false;
          host.error('Could not post the reply', { detail: (err && err.message) || String(err) });
        });
      }
      post.addEventListener('click', send);
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); });
    }

    /* V4.123 — a reply to a comment ({ parentId, blockId }) or to a suggestion
     * ({ suggestionId, blockId }). Pages from before V4.123 show it as a
     * comment of its own on the same paragraph. */
    function replyToComment(to, body) {
      var user = host.user();
      var profile = host.profile();
      var doc = {
        blockId: to.blockId || '',
        body: String(body || '').slice(0, 5000),
        authorUid: user.uid,
        authorName: (profile && profile.name) || user.email || user.uid,
        createdAt: host.serverTime(),
        modifiedAt: host.serverTime(),
        resolved: false,
      };
      if (to.parentId) doc.parentId = to.parentId;
      if (to.suggestionId) doc.suggestionId = to.suggestionId;
      return host.db().collection('papers').doc(state.paperId).collection('comments').add(doc);
    }

    /* V4.123 — resolve or reopen a comment (its thread follows it: a reply is
     * shown only under its comment). */
    function resolveComment(c, on) {
      var me = host.user();
      var col = host.db().collection('papers').doc(state.paperId).collection('comments');
      function patchFor() {
        var patch = { resolved: !!on, modifiedAt: host.serverTime() };
        if (on) {
          patch.resolvedBy = (me && me.uid) || '';
          patch.resolvedAt = host.serverTime();
        }
        return patch;
      }
      return col.doc(c.id).update(patchFor()).then(function () {
        /* V4.123 — its replies go with it, so the open-comments listener (COMMENTS_OPEN_MAX) is not filled with
         * replies nobody sees. Each on its own: a reply this person may not resolve is left as it is. */
        _repliesTo(c.id).forEach(function (r) {
          if (!!r.resolved === !!on || !_canResolveComment(r)) return;
          col.doc(r.id).update(patchFor()).catch(function () {});
        });
      });
    }

    /* V3.220 — hover-glow decay. Each commentId carries a per-id removal
     * timer; mouseenter cancels it and applies the glow class; mouseleave
     * schedules removal after `HOVER_DECAY_MS`. The same map is used for
     * both glow directions (body span and panel card) because the
     * commentId is the natural key on either side. */
    var HOVER_DECAY_MS = 300;

    var _hoverDecayTimers = Object.create(null);

    function _setBodyHighlightHover(commentId, on) {
      if (!commentId) return;
      if (_hoverDecayTimers[commentId]) {
        clearTimeout(_hoverDecayTimers[commentId]);
        delete _hoverDecayTimers[commentId];
      }
      if (on) {
        _paintHoverForCommentId(commentId, true);
      } else {
        _hoverDecayTimers[commentId] = setTimeout(function () {
          delete _hoverDecayTimers[commentId];
          _paintHoverForCommentId(commentId, false);
        }, HOVER_DECAY_MS);
      }
    }

    /* Apply (or remove) both the body-span and panel-card glow classes
     * for every node tied to `commentId`. */
    function _paintHoverForCommentId(commentId, on) {
      var spans = root().querySelectorAll('.pe-comment-highlight, .pe-comment-highlight-resolved');
      for (var i = 0; i < spans.length; i++) {
        var sp = spans[i];
        var ids = (sp.dataset.commentIds || '').split(';');
        if (ids.indexOf(commentId) < 0) continue;
        sp.classList.toggle('pe-comment-highlight-hover', !!on);
      }
      if (commentsListEl) {
        var card = commentsListEl.querySelector('.pe-comment[data-comment-id="' + commentId + '"]');
        if (card) card.classList.toggle('pe-comment-anchor-hover', !!on);
      }
    }

    /* V3.218 — reverse direction: hovering a body highlight glows every
     * matching card. V3.220 — the same per-commentId decay timer is
     * reused so on/off transitions are smoothed in both directions. */
    var _commentHoverLinkInstalled = false;

    function _installCommentHoverLink() {
      if (_commentHoverLinkInstalled) return;
      _commentHoverLinkInstalled = true;
      _listen(document, 'mouseover', function (e) {
        var hl = e.target && e.target.closest && e.target.closest('.pe-comment-highlight, .pe-comment-highlight-resolved');
        if (!hl) return;
        var ids = (hl.dataset.commentIds || '').split(';').filter(Boolean);
        for (var i = 0; i < ids.length; i++) _setBodyHighlightHover(ids[i], true);
      });
      _listen(document, 'mouseout', function (e) {
        var hl = e.target && e.target.closest && e.target.closest('.pe-comment-highlight, .pe-comment-highlight-resolved');
        if (!hl) return;
        if (e.relatedTarget && hl.contains(e.relatedTarget)) return;
        var ids = (hl.dataset.commentIds || '').split(';').filter(Boolean);
        for (var i = 0; i < ids.length; i++) _setBodyHighlightHover(ids[i], false);
      });
    }

    async function submitComment() {
      if (!commentsState.activeBlockId) return;
      var body = (commentsInputEl.value || '').trim();
      if (!body) return;
      var user = host.user();
      var profile = host.profile();
      /* V3.204 — fold in the staged anchor if there is one. */
      var anchor = commentsState.pendingAnchor;
      var doc = {
        blockId: commentsState.activeBlockId,
        body: body,
        authorUid: user.uid,
        authorName: (profile && profile.name) || user.email || user.uid,
        createdAt: host.serverTime(),
        modifiedAt: host.serverTime(),
        resolved: false,
      };
      if (anchor && typeof anchor.anchorStart === 'number' && typeof anchor.anchorEnd === 'number') {
        doc.anchorStart = anchor.anchorStart;
        doc.anchorEnd = anchor.anchorEnd;
        doc.anchorText = String(anchor.anchorText || '').slice(0, 500);
        /* V4.123 — the source text quoted and the words either side: how the
         * comment finds its text after the paragraph changes. (anchorText is
         * the text as drawn, kept for pages from before V4.123.) */
        if (anchor.anchorQuote) {
          doc.anchorQuote = String(anchor.anchorQuote).slice(0, 2000);
          doc.anchorPrefix = String(anchor.anchorPrefix || '');
          doc.anchorSuffix = String(anchor.anchorSuffix || '');
        }
      }
      try {
        await host.db().collection('papers').doc(state.paperId)
          .collection('comments').add(doc);
        commentsInputEl.value = '';
        commentsState.pendingAnchor = null;
        _refreshAnchorPreview();
      } catch (err) {
        host.error('Failed to post the comment', { detail: err && err.message });
      }
    }

    /* V3.204 — floating "💬 Comment" button that follows the user's
     * text selection inside paragraph contenteditables. When clicked,
     * stages (anchorStart, anchorEnd, anchorText) and opens the
     * comments panel for that block with the snippet pre-filled in
     * the anchor preview. */
    function _ensureCommentFloatingBtn() {
      if (commentsFloatingBtnEl) return commentsFloatingBtnEl;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pe-comment-floating-btn';
      btn.innerHTML = iconSvg('chat-bubble-left-right') + ' Comment';
      btn.hidden = true;
      /* Use mousedown so the selection isn't cleared before our
       * handler reads it. */
      btn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        _startCommentOnSelection();
      });
      document.body.appendChild(btn);
      commentsFloatingBtnEl = btn;
      /* V4.123 — beside it, Suggest: a rewrite of the paragraph the selection
       * is in (rm/js/paper-review.js). The way in for a section marked
       * complete too, whose paragraphs show no toolbar. */
      if (host.suggest && (!host.canSuggest || host.canSuggest())) {
        var sbtn = document.createElement('button');
        sbtn.type = 'button';
        sbtn.className = 'pe-comment-floating-btn pe-suggest-floating-btn';
        sbtn.innerHTML = iconSvg('pencil-square') + ' Suggest';
        sbtn.hidden = true;
        sbtn.addEventListener('mousedown', function (e) {
          e.preventDefault();
          var staged = btn._stagedAnchor;
          _hideCommentFloatingBtn();
          if (staged && staged.blockId) host.suggest(staged.blockId);
        });
        document.body.appendChild(sbtn);
        btn._suggestBtn = sbtn;
      }
      return btn;
    }

    function _hideCommentFloatingBtn() {
      if (commentsFloatingBtnEl) {
        commentsFloatingBtnEl.hidden = true;
        if (commentsFloatingBtnEl._suggestBtn) commentsFloatingBtnEl._suggestBtn.hidden = true;
      }
    }

    function _installCommentSelectionWatcher() {
      _listen(document, 'selectionchange', function () {
        var sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
          _hideCommentFloatingBtn();
          return;
        }
        var range = sel.getRangeAt(0);
        var common = range.commonAncestorContainer;
        var paragraph = (common.nodeType === Node.TEXT_NODE ? common.parentElement : common);
        if (!paragraph) { _hideCommentFloatingBtn(); return; }
        paragraph = paragraph.closest && paragraph.closest('.pe-block-content[contenteditable]');
        if (!paragraph) { _hideCommentFloatingBtn(); return; }
        /* Skeleton bullets are also contenteditable but we don't want
         * to attach range comments to them — block comments are the
         * right granularity for bullets. */
        if (paragraph.classList.contains('pe-skeleton-bullet')) { _hideCommentFloatingBtn(); return; }
        /* Only on paragraph blocks (the body), not on figure captions /
         * table cells / etc. Use the contenteditable's V3.107 class. */
        var blockEl = paragraph.closest('.pe-block[data-block-id]');
        if (!blockEl) { _hideCommentFloatingBtn(); return; }
        /* Source-space offsets via the V3.191 chip-aware walker. */
        var startOff = _charOffsetFromContainer(paragraph, range.startContainer, range.startOffset);
        var endOff = _charOffsetFromContainer(paragraph, range.endContainer, range.endOffset);
        var staged = {
          paragraphEl: paragraph,
          blockId: blockEl.dataset.blockId,
          anchorStart: Math.min(startOff, endOff),
          anchorEnd: Math.max(startOff, endOff),
          anchorText: sel.toString(),
        };
        /* V4.123 — the source text under the selection, and the words either
         * side of it, taken now (the paragraph may change before Post). */
        var srcNow = _bodySourceOf(staged.blockId);
        if (srcNow != null && window.PaperReviewCore) {
          var an = window.PaperReviewCore.anchorFor(srcNow, staged.anchorStart, staged.anchorEnd);
          staged.anchorQuote = an.quote;
          staged.anchorPrefix = an.prefix;
          staged.anchorSuffix = an.suffix;
        }
        /* V3.211 — when the comments pane is already open, skip the
         * floating button entirely and auto-stage the anchor in the
         * pane's "new comment" section above the composer. The user
         * just highlights → keeps typing in the textbox → the comment
         * is linked. If the highlight is in a different paragraph than
         * the active block, switch the active block to match. */
        var paneOpen = commentsPaneEl && !commentsPaneEl.hidden;
        if (paneOpen) {
          _hideCommentFloatingBtn();
          if (commentsState.activeBlockId !== staged.blockId) {
            commentsState.activeBlockId = staged.blockId;
            if (commentsCtxEl) {
              commentsCtxEl.textContent = _blockShortLabel(staged.blockId);
            }
            /* In view-mode the list keeps rendering all in-view comments;
             * in block-mode rerun the filter so the list shows the new
             * active block's thread. */
            if (commentsState.filter === 'block') renderCommentsList();
            _refreshCommentsComposerState();
          }
          commentsState.pendingAnchor = {
            anchorStart: staged.anchorStart,
            anchorEnd: staged.anchorEnd,
            anchorText: staged.anchorText,
            anchorQuote: staged.anchorQuote,
            anchorPrefix: staged.anchorPrefix,
            anchorSuffix: staged.anchorSuffix,
          };
          _refreshAnchorPreview();
          return;
        }
        /* Pane closed — surface the floating "💬 Comment" button as the
         * entry point. Clicking it opens the pane + stages the anchor. */
        var btn = _ensureCommentFloatingBtn();
        btn.hidden = false;
        var rect = range.getBoundingClientRect();
        var left = Math.max(8, Math.min(window.innerWidth - 130, rect.left));
        var top = rect.bottom + window.scrollY + 6;
        btn.style.left = left + window.scrollX + 'px';
        btn.style.top = top + 'px';
        btn._stagedAnchor = staged;
        if (btn._suggestBtn) {
          var isPara = blockEl.dataset.kind === 'paragraph';
          btn._suggestBtn.hidden = !isPara;
          btn._suggestBtn.style.left = (left + window.scrollX + btn.offsetWidth + 6) + 'px';
          btn._suggestBtn.style.top = top + 'px';
        }
      });
    }

    /* V3.191 chip-aware offset reader without dependency on a live
     * Selection. Counts text-node `nodeValue` chars and atomic chip
     * `data-src.length` bytes; uses parent-relative positions when
     * the target container is an element. */
    function _charOffsetFromContainer(rootEl, container, offset) {
      var count = 0;
      var done = false;
      function visit(parent) {
        for (var i = 0; i < parent.childNodes.length; i++) {
          if (done) return;
          var node = parent.childNodes[i];
          if (node === container && container.nodeType === Node.TEXT_NODE) {
            count += offset;
            done = true;
            return;
          }
          if (parent === container && i === offset) {
            done = true;
            return;
          }
          if (node.nodeType === Node.TEXT_NODE) {
            count += node.length;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.dataset && node.dataset.src) {
              count += node.dataset.src.length;
            } else if (node.tagName === 'BR') {
              count += 1;
            } else {
              visit(node);
            }
          }
        }
        if (parent === container && offset === parent.childNodes.length) {
          done = true;
        }
      }
      visit(rootEl);
      return count;
    }

    function _startCommentOnSelection() {
      var btn = commentsFloatingBtnEl;
      if (!btn || !btn._stagedAnchor) return;
      var staged = btn._stagedAnchor;
      btn._stagedAnchor = null;
      _hideCommentFloatingBtn();
      var blockLabel = _blockShortLabel(staged.blockId);
      /* If the current filter is "view", switch back to "block" so the
       * pane is scoped to the comment's paragraph — gives a clear focused
       * context for the new comment. */
      if (commentsState.filter !== 'block') {
        commentsState.filter = 'block';
        if (commentsFilterEl) commentsFilterEl.value = 'block';
        try { localStorage.setItem('rm_paper_comments_filter', 'block'); } catch (e) {}
      }
      openCommentsForBlock(staged.blockId, blockLabel, {
        anchorStart: staged.anchorStart,
        anchorEnd: staged.anchorEnd,
        anchorText: staged.anchorText,
        anchorQuote: staged.anchorQuote,
        anchorPrefix: staged.anchorPrefix,
        anchorSuffix: staged.anchorSuffix,
      });
    }

    /* Build a flat list of non-overlapping (start, end, ids, hasOpen) ranges
     * by merging the anchored comments for this block. Inputs whose
     * (start, end) pair are not numbers, or whose blockId doesn't match,
     * are silently dropped. */
    function _mergedAnchorRangesForBlock(blockId) {
      var anchors = [];
      var docs = commentsState.docs || [];
      for (var i = 0; i < docs.length; i++) {
        var d = docs[i];
        if (d.blockId !== blockId || _isReply(d)) continue;
        /* V4.123 — where the quoted text is NOW, not where it was: the offsets
         * drifted as soon as anything above them changed. */
        var at = locateComment(d);
        if (!at || at.end <= at.start) continue;
        anchors.push({ start: at.start, end: at.end, id: d.id, resolved: !!d.resolved });
      }
      if (!anchors.length) return [];
      anchors.sort(function (a, b) { return a.start - b.start; });
      var merged = [];
      for (var j = 0; j < anchors.length; j++) {
        var a = anchors[j];
        var last = merged.length ? merged[merged.length - 1] : null;
        if (last && a.start < last.end) {
          last.end = Math.max(last.end, a.end);
          last.ids.push(a.id);
          if (!a.resolved) last.hasOpen = true;
        } else {
          merged.push({ start: a.start, end: a.end, ids: [a.id], hasOpen: !a.resolved });
        }
      }
      return merged;
    }

    /* Apply (or re-apply) anchor highlights to a rendered `.pe-block-content`
     * element. Idempotent: existing `.pe-comment-highlight` wrappers from a
     * previous run are unwrapped first, then the merged ranges are walked
     * once and matching text-node segments are wrapped. */
    function applyCommentHighlightsToBlock(rootEl, blockId) {
      if (!rootEl) return;
      /* Tear down previous highlights — unwrap in place so the underlying
       * text/chip structure is restored. Adjacent text nodes are not
       * coalesced (the offset walk doesn't care). */
      var existing = rootEl.querySelectorAll('.pe-comment-highlight, .pe-comment-highlight-resolved');
      for (var k = 0; k < existing.length; k++) {
        var span = existing[k];
        var parent = span.parentNode;
        if (!parent) continue;
        while (span.firstChild) parent.insertBefore(span.firstChild, span);
        parent.removeChild(span);
      }
      /* V3.218 — keep highlights painted while the paragraph is focused
       * too. Chip-mode DOM is text-nodes + atomic `data-src` chips; our
       * highlight wrappers carry no `data-src` so `serializeChipDom`
       * recurses through them and reads their text losslessly on every
       * `input` event. We only repaint on focus / blur / comments-changed
       * (not per-keystroke), so the caret is never disturbed mid-edit. */
      var ranges = _mergedAnchorRangesForBlock(blockId);
      if (!ranges.length) return;
      var rangeIdx = 0;
      var charPos = 0;
      function nextRange() {
        while (rangeIdx < ranges.length && ranges[rangeIdx].end <= charPos) rangeIdx++;
        return rangeIdx < ranges.length ? ranges[rangeIdx] : null;
      }
      function walk(parent) {
        var i = 0;
        while (i < parent.childNodes.length) {
          var node = parent.childNodes[i];
          if (node.nodeType === Node.TEXT_NODE) {
            var len = node.length;
            var nodeStart = charPos;
            var nodeEnd = charPos + len;
            var range = nextRange();
            if (range && range.start < nodeEnd && range.end > nodeStart) {
              var relStart = Math.max(range.start - nodeStart, 0);
              var relEnd = Math.min(range.end - nodeStart, len);
              var text = node.nodeValue || '';
              var before = text.slice(0, relStart);
              var middle = text.slice(relStart, relEnd);
              var after = text.slice(relEnd);
              var wrap = document.createElement('span');
              wrap.className = range.hasOpen ? 'pe-comment-highlight' : 'pe-comment-highlight-resolved';
              wrap.dataset.commentIds = range.ids.join(';');
              wrap.dataset.blockId = blockId;
              wrap.title = range.ids.length + ' comment' + (range.ids.length === 1 ? '' : 's');
              wrap.textContent = middle;
              var frag = document.createDocumentFragment();
              if (before) frag.appendChild(document.createTextNode(before));
              frag.appendChild(wrap);
              if (after) frag.appendChild(document.createTextNode(after));
              parent.replaceChild(frag, node);
              /* Advance past the inserted nodes; the next iteration
               * picks up after the trailing text (if any). */
              var added = (before ? 1 : 0) + 1 + (after ? 1 : 0);
              i += added;
              charPos = nodeStart + relEnd;
              /* If this range extends past the current text node, leave
               * rangeIdx alone — next text/chip will resume it. */
              continue;
            }
            charPos = nodeEnd;
            i++;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.dataset && node.dataset.src) {
              charPos += node.dataset.src.length;
              i++;
            } else if (node.tagName === 'BR') {
              charPos += 1;
              i++;
            } else {
              walk(node);
              i++;
            }
          } else {
            i++;
          }
        }
      }
      walk(rootEl);
    }

    function stop() {
      if (commentsState.unsub) { try { commentsState.unsub(); } catch (e) { /* already gone */ } }
      commentsState.unsub = null;
      _listening.forEach(function (off) { off(); });
      _listening = [];
      _commentHoverLinkInstalled = false;
      if (_commentScrollRefreshTimer) { clearTimeout(_commentScrollRefreshTimer); _commentScrollRefreshTimer = null; }
      Object.keys(_hoverDecayTimers).forEach(function (id) { clearTimeout(_hoverDecayTimers[id]); delete _hoverDecayTimers[id]; });
      if (commentsFloatingBtnEl) {
        if (commentsFloatingBtnEl._suggestBtn) commentsFloatingBtnEl._suggestBtn.remove();
        commentsFloatingBtnEl.remove();
        commentsFloatingBtnEl = null;
      }
    }

    /* The phone drawer opening on the comments: show the pane, on the paragraphs in view if none is chosen. */
    function openInView() {
      if (!commentsPaneEl) return;
      if (commentsPaneEl.hidden) {
        if (!commentsState.activeBlockId) commentsState.filter = 'view';
        if (commentsFilterEl) commentsFilterEl.value = commentsState.filter;
        commentsPaneEl.hidden = false;
        try { renderCommentsList(); } catch (e) { console.error(e); }
      }
    }

    return {
      state: commentsState,
      start: subscribeComments,
      stop: stop,
      mountPane: mountPane,
      countFor: function (blockId) { return commentsState.countsByBlock[blockId] || 0; },
      open: openCommentsForBlock,
      openWithIds: openCommentsForBlockWithAnchorIds,
      refocus: _maybeRefocusCommentsPane,
      openInView: openInView,
      /* V4.123 — for the Review panel (rm/js/paper-review.js): the comments
       * shown, the replies to one, a reply, resolve, where one's text is. */
      list: function () { return commentsState.docs.slice(); },
      repliesTo: _repliesTo,
      repliesToSuggestion: function (sid) { return commentsState.docs.filter(function (d) { return d.suggestionId === sid; }); },
      isReply: _isReply,
      reply: replyToComment,
      resolve: resolveComment,
      canResolve: _canResolveComment,
      locate: locateComment,
      textGone: _commentTextGone,
      showResolved: showResolvedComments,
      close: closeComments,
      /* V3.216 — the blocks call this from their onRendered hook and on
       * `paper-comment-counts-changed` so highlights stay in sync. */
      applyHighlights: applyCommentHighlightsToBlock,
    };
  }

  root.PaperCoreComments = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
