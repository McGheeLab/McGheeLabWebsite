/* paper-blocks.js — per-block-kind renderers (Phase B: Yjs-backed).
 *
 * Each block lives in a Y.Map with keys: id, kind, status, skeleton (Y.Text),
 * body (Y.Text), attrs (Y.Map). renderYBlock(yBlock, ctx) returns a DOM node
 * with Y.Text bindings wired up; structural changes (status, kind) are
 * observed and update the block's toolbar without a full editor re-render.
 *
 * Phase A's renderBlock(plainJson, ctx) is removed; the editor only ever
 * passes Y.Map blocks now (Phase A migration converts on first load).
 */

(function () {
  /* V3.346 — auto-label a float the moment numbering turns on, so the
   * ref pickers never dead-end on "this figure has no label yet". Slug
   * from the caption's first words when available, else the block id. */
  function autoLabelOnNumber(attrs, yBlock, prefix, captionText) {
    if ((attrs.get('label') || '').trim()) return;
    var base = String(captionText || '').trim().toLowerCase()
      .replace(/[^a-z0-9\s_-]+/g, '')
      .trim().split(/\s+/).slice(0, 4).join('-');
    if (!base) base = String(yBlock.get('id') || '').replace(/^p-/, '');
    if (!base) return;
    attrs.set('label', prefix + base.slice(0, 40));
  }

  function renderYBlock(yBlock, ctx) {
    var kind = yBlock.get('kind');
    switch (kind) {
      case 'paragraph': return renderParagraph(yBlock, ctx);
      case 'subheading': return renderSubheading(yBlock, ctx);
      case 'list':      return renderList(yBlock, ctx);
      case 'equation':  return renderEquation(yBlock, ctx);
      case 'figure':    return renderFigure(yBlock, ctx);
      case 'table':     return renderTable(yBlock, ctx);
      default:          return renderUnsupported(yBlock, ctx, kind || 'unknown');
    }
  }

  /* Paragraph — toolbar + skeleton/body Y.Text contenteditable. */
  function renderParagraph(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');

    var wrap = document.createElement('div');
    wrap.className = 'pe-block';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'paragraph';

    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';

    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    /* V3.125 — drag-to-reorder + ↑/↓ buttons. */
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);

    /* Mode toggle (skeleton/body view per block; ephemeral, not stored in Yjs). */
    var blockMode = (yBlock.get('body') && yBlock.get('body').toString()) ? 'body' : 'skeleton';
    if (ctx.initialMode === 'skeleton' || ctx.initialMode === 'body') blockMode = ctx.initialMode;   // V4.134 — a card's own view
    var modeWrap = document.createElement('div');
    modeWrap.className = 'pe-mode-toggle';
    var skBtn = document.createElement('button');
    skBtn.type = 'button';
    skBtn.textContent = 'Outline';   // V4.133 — "Skeleton", renamed to match the lab notebook's words
    skBtn.title = 'The paragraph as its outline: bullets and claims';
    var bdBtn = document.createElement('button');
    bdBtn.type = 'button';
    bdBtn.textContent = 'Prose';     // V4.133 — "Write"
    bdBtn.title = 'The paragraph as prose';
    modeWrap.appendChild(skBtn);
    modeWrap.appendChild(bdBtn);
    bar.appendChild(modeWrap);

    /* Status pill (cycles draft → needs-review → complete). */
    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pe-status-pill';
    pill.dataset.status = yBlock.get('status') || 'draft';
    pill.textContent = labelForStatus(pill.dataset.status);
    pill.addEventListener('click', function () {
      if (!ctx.editable) return;
      var next = nextStatus(yBlock.get('status'));
      yBlock.doc.transact(function () { yBlock.set('status', next); }, 'local-status');
    });
    bar.appendChild(pill);

    /* Presence dots for any other users focused on this block. */
    var presenceWrap = document.createElement('div');
    presenceWrap.className = 'pe-block-presence';
    bar.appendChild(presenceWrap);
    refreshBlockPresence(presenceWrap, ctx, blockId);

    /* V3.217 — soft section lock badge. Visible to both the holder
     * ("You are editing") and everyone else ("Locked by Alex"). Click
     * the self-badge to manually release the lock. */
    var lockBadge = document.createElement('span');
    lockBadge.className = 'pe-block-lock-badge';
    lockBadge.hidden = true;
    bar.appendChild(lockBadge);

    /* Comment button + count chip (Phase D). */
    var commentBtn = document.createElement('button');
    commentBtn.type = 'button';
    commentBtn.className = 'pe-comment-btn';
    commentBtn.title = 'Open comments for this paragraph';
    function refreshCommentCount() {
      var n = (ctx.comments && ctx.comments.countFor(blockId)) || 0;   // V4.130 — the paper's own comments
      ICON.label(commentBtn, 'chat-bubble-left-right', n ? ' ' + n : '');
      commentBtn.classList.toggle('pe-comment-btn-active', n > 0);
    }
    refreshCommentCount();
    commentBtn.addEventListener('click', function () {
      if (ctx.comments) {
        var label = 'Paragraph (' + blockId.slice(0, 8) + ')';
        ctx.comments.open(blockId, label);
      }
    });
    bar.appendChild(commentBtn);
    /* V4.123 — suggest a rewrite (rm/js/paper-review.js): an editable copy
     * beside the paper, decided by an author. The count is the paragraph's
     * open suggestions; with any, the button opens them in Review. Shown
     * to mentors too: it is how a mentor, who cannot edit, proposes text. */
    var sugBtn = null;
    function refreshSuggestCount() {
      if (!sugBtn) return;
      var n = window.PaperReview.countFor(blockId);
      ICON.label(sugBtn, 'pencil-square', n ? ' ' + n : '');
      sugBtn.title = n ? n + ' open suggestion' + (n === 1 ? '' : 's') + ' on this paragraph: review, or suggest another'
                       : 'Suggest a rewrite of this paragraph';
      sugBtn.classList.toggle('pe-suggest-btn-active', n > 0);
      wrap.classList.toggle('pe-block-has-suggestion', n > 0);
    }
    if (window.PaperReview) {
      sugBtn = document.createElement('button');
      sugBtn.type = 'button';
      sugBtn.className = 'pe-comment-btn pe-suggest-btn';
      refreshSuggestCount();
      sugBtn.addEventListener('click', function () {
        if (window.PaperReview.countFor(blockId)) window.PaperReview.open({ blockId: blockId, type: 'suggestion' });
        else window.PaperReview.suggest(blockId);
      });
      bar.appendChild(sugBtn);
    }
    var offReview = ctx.on('paper-review-changed', refreshSuggestCount);
    var onCountsChanged = function () {
      refreshCommentCount();
      /* V3.216 — re-overlay anchored highlights so adds / resolves /
       * deletes propagate without needing a render cycle. Skipped while
       * the body is focused so the caret isn't disturbed mid-edit;
       * highlights painted on focus by `onRendered` keep the in-edit
       * view consistent until blur picks up the latest comment state. */
      if (ctx.comments && ctx.comments.applyHighlights &&
          document.activeElement !== bdEl) {
        ctx.comments.applyHighlights(bdEl, blockId);
      }
    };
    var offCounts = ctx.on('paper-comment-counts-changed', onCountsChanged);

    /* Block actions (delete). */
    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete paragraph';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);

    wrap.appendChild(bar);

    /* Two contenteditable areas — one for skeleton, one for body. We render
     * both in the DOM and toggle visibility based on the per-block mode and
     * the doc-level view filter. Keeping both bound avoids re-binding on
     * mode toggle (and avoids losing remote edits to the hidden field). */
    /* V3.104 — skeleton is now a Y.Array<Y.Map> outline, not a flat Y.Text.
     * Migrate legacy field on first render then mount the outline UI. */
    migrateSkeletonToItems(yBlock, Y);
    var skOutline = renderSkeletonOutline(yBlock, ctx);
    var skEl = skOutline.el;

    /* V3.120 — the V3.107 per-paragraph rich-text toolbar is retired in
     * favor of the single global toolbar at the top of the editor (see
     * paper-equations.js _installGlobalToolbar). The bdWrap container
     * stays so the skeleton/body view toggle has a single element to
     * show/hide; it just has no toolbar inside anymore. */
    var bdWrap = document.createElement('div');
    bdWrap.className = 'pe-paragraph-body-wrap';

    var bdEl = document.createElement('div');
    bdEl.className = 'pe-block-content';
    bdEl.dataset.placeholder = 'Write the full paragraph…';

    var bdUnbind = ctx.bind.bindYTextToContentEditable(yBlock.get('body'), bdEl, {
      readOnly: !ctx.editable,
      /* V3.649 — the body may contain bullet / numbered lists, so it goes
       * through the BODY renderer, not the inline one. Chip mode (while
       * focused) still shows the raw `- item` source, exactly like it
       * shows `**bold**` — you edit the markers directly. */
      renderHtml: ctx.render.renderParagraphBodyHtml,
      /* V3.649 — and the Write view lays those lists out while you edit. */
      renderChipsHtml: ctx.render.renderChipsOnlyBodyHtml,
      onLocalChange: function () { ctx.onFocusBlock && ctx.onFocusBlock(blockId); },
      /* V4.129 — a paragraph drawn while its prose was empty shows its outline. When a co-author writes the prose,
       * show it, unless this writer chose the view. (Until V4.129 the next redraw of the whole paper did this,
       * whenever it came; the paragraph is no longer drawn again.) */
      onRemoteChange: function () {
        if (!modeChosen && blockMode === 'skeleton' && yBlock.get('body').toString()) applyMode('body');
      },
      /* V4.119 — a second `renderHtml: renderParagraphHtml` stood here (left
       * from before V3.649). A later key wins in an object literal, so the
       * body renderer above was never used and a list in a paragraph only
       * laid out while it had focus. */
      /* V3.216 — overlay anchored comment highlights after every full
       * render. Skipped while the element is focused (chip-mode is on
       * and the user is editing). */
      onRendered: function (el) {
        if (ctx.comments && ctx.comments.applyHighlights) {
          ctx.comments.applyHighlights(el, blockId);
        }
      },
    });

    bdEl.addEventListener('focus', function () {
      if (ctx.onFocusBlock) ctx.onFocusBlock(blockId);
    });

    /* V3.217 — releasing the lock.
     *
     * On blur of any editable within this block: schedule a release
     * after 250ms. The delay covers normal intra-block interactions
     * (status-pill click, comment button, etc.) that briefly blur the
     * editable before focus returns. The skeleton-bullet binds (line
     * ~536) also live under `wrap`, so listening at wrap-level via
     * delegation gives one timer for the whole block.
     *
     * Idle release: any input event resets a 30s timer; when it fires
     * with no activity the lock auto-releases. Mirrors paper-yjs.js's
     * PRESENCE_STALE_MS so a forgotten browser tab eventually unsticks
     * — heartbeat keeps `lastSeen` fresh while the page is open, so
     * the per-block presence stale-check doesn't catch this case on
     * its own.
     */
    var _releaseTimer = null;
    var _idleTimer = null;
    var IDLE_RELEASE_MS = 30000;
    function _selfOwnsThisBlock() {
      /* Release only if my presence record still points at this block.
       * Guards against a stale closure: I may have moved focus to a
       * sibling block before this timer fired, and clearing the lock
       * now would wipe the sibling's claim. */
      var selfFocus = ctx.getSelfFocusBlockId ? ctx.getSelfFocusBlockId() : null;
      return selfFocus === blockId;
    }
    function _scheduleRelease() {
      if (_releaseTimer) clearTimeout(_releaseTimer);
      _releaseTimer = setTimeout(function () {
        _releaseTimer = null;
        if (_selfOwnsThisBlock() && ctx.releaseLock) ctx.releaseLock();
      }, 250);
    }
    function _cancelRelease() {
      if (_releaseTimer) { clearTimeout(_releaseTimer); _releaseTimer = null; }
    }
    function _bumpIdleTimer() {
      _cancelRelease();
      if (_idleTimer) clearTimeout(_idleTimer);
      _idleTimer = setTimeout(function () {
        _idleTimer = null;
        if (_selfOwnsThisBlock() && ctx.releaseLock) ctx.releaseLock();
      }, IDLE_RELEASE_MS);
    }
    /* Delegated at wrap-level so skeleton bullets (which mount later
     * inside `skEl`) share the same release / idle timers as `bdEl`. */
    wrap.addEventListener('focusin', function (e) {
      if (!e.target.matches || !e.target.matches('[contenteditable="true"]')) return;
      _bumpIdleTimer();
    });
    wrap.addEventListener('focusout', function (e) {
      if (!e.target.matches || !e.target.matches('[contenteditable]')) return;
      /* If focus is moving to another element inside the same block
       * (e.g. clicking the comment button to read replies), don't
       * release — the user is still actively working on this block. */
      if (e.relatedTarget && wrap.contains(e.relatedTarget)) return;
      _scheduleRelease();
    });
    wrap.addEventListener('input', function (e) {
      if (!e.target.closest || !e.target.closest('[contenteditable]')) return;
      /* If the idle timer fired and released the lock but the user
       * stayed focused in the editor, the next keystroke re-claims it.
       * Without this, the user would type into a released block with
       * no UI signal. */
      var holder = ctx.getLockHolderForBlock ? ctx.getLockHolderForBlock(blockId) : null;
      if (!holder && ctx.onFocusBlock) ctx.onFocusBlock(blockId);
      _bumpIdleTimer();
    });

    /* V3.107 — Cmd/Ctrl+B / I / E wrap the selection. Listener runs in
     * capture so the existing input handler still fires for the resulting
     * insertText. */
    if (ctx.editable && ctx.bind.richTextKeydownHandler) {
      bdEl.addEventListener('keydown', function (e) {
        ctx.bind.richTextKeydownHandler(e);
      });
    }

    /* V3.109 — right-click in the paragraph body opens a small custom
     * context menu with "Insert inline equation" / "Insert equation
     * reference" entries. The Equations module saves the caret position
     * on right-click and restores it before token insertion. */
    if (ctx.editable && (ctx.pickers || window.PaperEquations) && (ctx.pickers || window.PaperEquations).bindContextMenu) {
      (ctx.pickers || window.PaperEquations).bindContextMenu(bdEl);   // V4.131 — the paper's pickers core
    }

    bdWrap.appendChild(bdEl);

    wrap.appendChild(skEl);
    wrap.appendChild(bdWrap);

    function applyMode(m) {
      blockMode = m;
      skBtn.classList.toggle('active', m === 'skeleton');
      bdBtn.classList.toggle('active', m === 'body');
      // Visibility based on view filter override.
      var effective = ctx.viewFilter === 'skeleton' ? 'skeleton' :
                      ctx.viewFilter === 'body'     ? 'body'     : m;
      skEl.style.display = (effective === 'skeleton') ? '' : 'none';
      bdWrap.style.display = (effective === 'body')   ? '' : 'none';
    }
    var modeChosen = !!ctx.initialMode;   // V4.129 — the writer picked the view; a co-author's prose does not change it
    skBtn.addEventListener('click', function () { if (ctx.editable) { modeChosen = true; applyMode('skeleton'); if (ctx.onModeChange) ctx.onModeChange('skeleton'); } });
    bdBtn.addEventListener('click', function () { if (ctx.editable) { modeChosen = true; applyMode('body'); if (ctx.onModeChange) ctx.onModeChange('body'); } });
    applyMode(blockMode);

    /* Observe block-level changes (status flips from remote, kind changes). */
    var blockObserver = function (event, transaction) {
      // Skip our own status writes — they already updated the pill via the
      // click handler. Remote status writes need to update the UI.
      if (transaction.origin === 'local-status') {
        pill.dataset.status = yBlock.get('status') || 'draft';
        pill.textContent = labelForStatus(pill.dataset.status);
        return;
      }
      // Remote: refresh status and kind tag.
      pill.dataset.status = yBlock.get('status') || 'draft';
      pill.textContent = labelForStatus(pill.dataset.status);
    };
    yBlock.observe(blockObserver);

    /* Listen for presence-changed events fired by paper-editor.js when the
     * presence list updates. Cheaper than polling. */
    var onPresenceChanged = function () {
      refreshBlockPresence(presenceWrap, ctx, blockId);
      refreshBlockLock(wrap, bdEl, lockBadge, ctx, blockId);
    };
    var offPresence = ctx.on('paper-presence-changed', onPresenceChanged);
    /* Apply initial lock state at render time too (presence is already
     * cached when the block mounts mid-session). */
    refreshBlockLock(wrap, bdEl, lockBadge, ctx, blockId);

    /* Cleanup: register unbind + unobserve. */
    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        try { skOutline.unbind(); } catch (e) {}
        try { bdUnbind(); } catch (e) {}
        try { yBlock.unobserve(blockObserver); } catch (e) {}
        offPresence();
        offCounts();
        offReview();
        if (_releaseTimer) { clearTimeout(_releaseTimer); _releaseTimer = null; }
        if (_idleTimer) { clearTimeout(_idleTimer); _idleTimer = null; }
      });
    }

    return wrap;
  }

  function refreshBlockPresence(presenceWrap, ctx, blockId) {
    var arr = ctx.getPresenceForBlock ? ctx.getPresenceForBlock(blockId) : [];
    presenceWrap.innerHTML = '';
    arr.forEach(function (p) {
      var dot = document.createElement('span');
      dot.className = 'pe-presence-dot pe-presence-mini';
      dot.title = p.name + ' is editing this paragraph';
      dot.style.background = p.color;
      dot.textContent = (p.name || '?').slice(0, 1).toUpperCase();
      presenceWrap.appendChild(dot);
    });
  }

  /* V3.217 — render the soft-lock badge and gate contenteditable on
   * every contenteditable child of the block.
   *
   * Holder = the presence record whose `focusBlockId` matches; tie-break
   * by lowest uid. The badge is visible to both the holder ("You")
   * and everyone else ("Locked by Alex") so neither side wonders why
   * the other can't type. The `data-locked="other"` attribute on the
   * block wrapper is a hook for the CSS visual treatment (left-edge
   * accent bar, dimmed body) plus the click-to-toast handler. */
  function refreshBlockLock(blockWrap, bdEl, badgeEl, ctx, blockId) {
    var holder = ctx.getLockHolderForBlock ? ctx.getLockHolderForBlock(blockId) : null;
    if (!holder) {
      badgeEl.hidden = true;
      badgeEl.innerHTML = '';
      blockWrap.dataset.locked = '';
      blockWrap.style.removeProperty('--pe-lock-color');
      /* V3.222 — clear belt-and-suspenders inline styles too. */
      blockWrap.style.removeProperty('box-shadow');
      blockWrap.style.removeProperty('border-color');
      _setBlockEditablesLocked(blockWrap, ctx, false);
      return;
    }
    badgeEl.hidden = false;
    badgeEl.innerHTML = '';
    var dot = document.createElement('span');
    dot.className = 'pe-block-lock-dot';
    dot.style.background = holder.color;
    badgeEl.appendChild(dot);
    var name = document.createElement('span');
    name.className = 'pe-block-lock-name';
    name.textContent = holder.isSelf
      ? 'You'
      : (holder.name || holder.uid || 'Someone');
    badgeEl.appendChild(name);
    if (holder.isSelf) {
      badgeEl.classList.add('pe-block-lock-self');
      badgeEl.title = 'You are editing this paragraph — others see it as locked. Click to release.';
      badgeEl.style.cursor = 'pointer';
      blockWrap.dataset.locked = 'self';
      /* V3.219 — self-lock outline + badge use the holder's presence
       * color (the same hue rendered in the avatar dot) so each user
       * sees their own personal color around blocks they own.
       * V3.222 — also stamp `box-shadow` + `border-color` INLINE so the
       * visual change happens even if the CSS rule is somehow not in
       * effect (stale service worker cache, ancestor stacking context
       * clipping `outline`, etc.). The inline style wins over the CSS
       * rule unconditionally — no `!important` battle. */
      var color = holder.color || '#2563eb';
      blockWrap.style.setProperty('--pe-lock-color', color);
      blockWrap.style.boxShadow = '0 0 0 3px ' + color;
      blockWrap.style.borderColor = color;
      _setBlockEditablesLocked(blockWrap, ctx, false);
      /* Manual release: click the self-badge to drop the lock without
       * needing to blur the body. Useful when the holder wants the
       * coauthor to take over without sliding off the paragraph. */
      badgeEl.onclick = function () {
        if (ctx.releaseLock) ctx.releaseLock();
      };
    } else {
      badgeEl.classList.remove('pe-block-lock-self');
      badgeEl.title = 'Locked by ' + (holder.name || holder.uid || 'someone') + ' — wait until they move on.';
      badgeEl.style.cursor = 'default';
      badgeEl.onclick = null;
      blockWrap.dataset.locked = 'other';
      blockWrap.style.setProperty('--pe-lock-color', holder.color || '#9ca3af');
      /* V3.222 — clear the self-only inline styles so an "other holder"
       * state never bleeds the prior self ring. The CSS `data-locked="other"`
       * rule handles the visual for this case (left-edge accent + dim). */
      blockWrap.style.removeProperty('box-shadow');
      blockWrap.style.removeProperty('border-color');
      _setBlockEditablesLocked(blockWrap, ctx, true);
      /* Surface a transient toast on click attempts so the other user
       * understands why their cursor refuses to land. Installed once
       * per block via a flag on the wrapper. */
      if (!blockWrap._pe_lockClickInstalled) {
        blockWrap._pe_lockClickInstalled = true;
        blockWrap.addEventListener('click', function (ev) {
          if (blockWrap.dataset.locked !== 'other') return;
          /* Don't fire the toast for clicks on toolbar controls — only
           * for attempts on the editable surfaces. */
          var target = ev.target;
          if (target.closest('.pe-block-toolbar')) return;
          if (target.closest('.pe-block-actions')) return;
          var h = ctx.getLockHolderForBlock ? ctx.getLockHolderForBlock(blockId) : null;
          if (!h || h.isSelf) return;
          _showLockToast(ev.clientX, ev.clientY, h);
        });
      }
    }
  }

  /* V4.134 — unlocking puts back what locking changed, and nothing else. It used to set every [contenteditable] in the
   * block to 'true', the atomic chips (a citation, a value, a reference: contenteditable="false") included, and it
   * runs on your own lock too, the moment you focus a paragraph. Words typed against a chip at the end of a paragraph
   * then went inside the chip, and the serializer, which reads a chip as its source token, dropped them. */
  function _setBlockEditablesLocked(blockWrap, ctx, locked) {
    if (!ctx.editable) return; // global read-only — already non-editable everywhere
    var nodes = blockWrap.querySelectorAll(locked ? '[contenteditable]' : '[data-pe-lock-was]');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (locked) {
        if (!n.hasAttribute('data-pe-lock-was')) n.setAttribute('data-pe-lock-was', n.getAttribute('contenteditable') === 'false' ? 'false' : 'true');
        n.contentEditable = 'false';
      } else {
        n.contentEditable = n.getAttribute('data-pe-lock-was');
        n.removeAttribute('data-pe-lock-was');
      }
    }
  }

  var _lockToastEl = null;
  var _lockToastTimer = null;
  function _showLockToast(x, y, holder) {
    if (!_lockToastEl) {
      _lockToastEl = document.createElement('div');
      _lockToastEl.className = 'pe-lock-toast';
      document.body.appendChild(_lockToastEl);
    }
    ICON.label(_lockToastEl, 'lock-closed', ' Locked by ' + (holder.name || holder.uid || 'someone'));
    _lockToastEl.style.borderColor = holder.color || '#f59e0b';
    _lockToastEl.style.left = (x + 12 + window.scrollX) + 'px';
    _lockToastEl.style.top = (y + 12 + window.scrollY) + 'px';
    _lockToastEl.hidden = false;
    if (_lockToastTimer) clearTimeout(_lockToastTimer);
    _lockToastTimer = setTimeout(function () {
      if (_lockToastEl) _lockToastEl.hidden = true;
    }, 1800);
  }

  /* V3.104 — skeleton schema migration. Each paragraph block historically
   * held its skeleton as a flat Y.Text (line-broken plain text). V3.104
   * promotes it to a Y.Array<Y.Map> outline where each item is a bullet
   * with its own depth, Y.Text, and optional claim_id. This function is
   * idempotent: if skeleton_items already exists and is non-empty, it
   * no-ops. Otherwise it parses the legacy Y.Text (split on \n, leading
   * spaces ÷ 2 → depth, capped at MAX_SKELETON_DEPTH, strip leading "- "
   * prefix) and seeds skeleton_items in a single Yjs transaction. The
   * legacy `skeleton` Y.Text field is preserved (not deleted) so a
   * one-version rollback to V3.102 still has data to read. */
  function migrateSkeletonToItems(yBlock, Y) {
    var existing = yBlock.get('skeleton_items');
    if (existing && typeof existing.length === 'number' && existing.length > 0) return;

    var legacy = yBlock.get('skeleton');
    var legacyText = (legacy && typeof legacy.toString === 'function')
      ? legacy.toString()
      : (typeof legacy === 'string' ? legacy : '');

    var maxDepth = (window.PaperSchemas && window.PaperSchemas.MAX_SKELETON_DEPTH) || 3;
    var shortId = (window.PaperSchemas && window.PaperSchemas.shortId) || function () { return 'sk-' + Math.random().toString(36).slice(2, 9); };

    yBlock.doc.transact(function () {
      if (!(yBlock.get('skeleton_items') instanceof Y.Array)) {
        yBlock.set('skeleton_items', new Y.Array());
      }
      var items = yBlock.get('skeleton_items');
      if (items.length > 0) return;  // race: another client filled it

      function pushItem(text, depth) {
        var m = new Y.Map();
        items.push([m]);
        m.set('id', shortId('sk-'));
        m.set('depth', Math.max(0, Math.min(maxDepth, depth || 0)));
        m.set('text', new Y.Text(text || ''));
        m.set('claim_id', null);
      }

      if (!legacyText || !legacyText.trim()) {
        pushItem('', 0);
        return;
      }

      legacyText.split('\n').forEach(function (line) {
        var m2 = /^( *)(?:- )?(.*)$/.exec(line);
        var leading = m2[1].length;
        var content = m2[2];
        var depth = Math.floor(leading / 2);
        if (!content && items.length > 0) return;  // skip blank line continuations
        pushItem(content, depth);
      });

      if (items.length === 0) pushItem('', 0);
    }, 'skeleton-migrate-v3.103');
  }

  /* Render the skeleton outline UI for a paragraph block (V3.104). Mounts
   * a flat list of bullet `<div>`s (depth → padding-left) and binds each
   * bullet's text Y.Text via the existing bindYTextToContentEditable
   * pipeline. Returns `{el, unbind}`; the caller mounts `el` into the
   * paragraph wrap and is responsible for calling `unbind()` on teardown.
   *
   * Keyboard handling on a bullet:
   *   Tab        → indent (cap at MAX_SKELETON_DEPTH)
   *   Shift+Tab  → outdent (floor at 0)
   *   Enter      → split bullet at caret; new item inherits depth
   *   Backspace at start of empty bullet → delete the item, focus prior
   *   Backspace at start of non-empty bullet → merge into prior bullet
   *
   * Each bullet shows a hover-only `⚑` flag-as-claim button when no
   * claim is attached. Once flagged, a status pill appears at right and
   * the flag button is hidden. */
  function renderSkeletonOutline(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');
    var items = yBlock.get('skeleton_items');

    var container = document.createElement('div');
    container.className = 'pe-block-content skeleton pe-skeleton-outline';
    container.dataset.blockId = blockId;
    container.dataset.placeholder = 'Outline the argument…';

    var itemUnbinds = [];   // [{itemUnobserve, textUnbind, claimCleanup}]
    var pendingFocusId = null;

    function teardownItems() {
      itemUnbinds.forEach(function (u) {
        try { u.textUnbind && u.textUnbind(); } catch (e) {}
        try { u.itemUnobserve && u.itemUnobserve(); } catch (e) {}
        try { u.claimCleanup && u.claimCleanup(); } catch (e) {}
      });
      itemUnbinds = [];
    }

    function applyPendingFocus() {
      if (!pendingFocusId) return;
      var li = container.querySelector('[data-item-id="' + pendingFocusId + '"]');
      pendingFocusId = null;
      if (!li) return;
      var bullet = li.querySelector('.pe-skeleton-bullet');
      if (!bullet) return;
      bullet.focus();
      try {
        var range = document.createRange();
        range.selectNodeContents(bullet);
        range.collapse(false);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (e) { /* selection failed, focus is enough */ }
    }

    function readCaretOffset(el) {
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      var range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer)) return null;
      var pre = range.cloneRange();
      pre.selectNodeContents(el);
      pre.setEnd(range.startContainer, range.startOffset);
      return pre.toString().length;
    }

    function handleKeydown(e, bulletEl, itemMap, idx) {
      if (!ctx.editable) return;
      // Cmd/Ctrl+Shift+L → flag this bullet as a claim (or open detail
      // panel if it's already flagged). Wired here so the handler has
      // closure access to itemMap + yBlock without a global lookup.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey &&
          (e.key === 'L' || e.key === 'l' || e.code === 'KeyL')) {
        e.preventDefault();
        if (window.PaperBulletClaims && window.PaperBulletClaims.flagBullet) {
          window.PaperBulletClaims.flagBullet({
            yBlock: yBlock,
            itemMap: itemMap,
            paperId: ctx.paperId,
          });
        }
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        var d = itemMap.get('depth') || 0;
        var max = (window.PaperSchemas && window.PaperSchemas.MAX_SKELETON_DEPTH) || 3;
        var nd = e.shiftKey ? Math.max(0, d - 1) : Math.min(max, d + 1);
        if (nd === d) return;
        yBlock.doc.transact(function () { itemMap.set('depth', nd); }, 'skeleton-indent');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        var caret = readCaretOffset(bulletEl);
        var src = itemMap.get('text').toString();
        var leftText = src.slice(0, caret == null ? src.length : caret);
        var rightText = src.slice(caret == null ? src.length : caret);
        var d = itemMap.get('depth') || 0;
        var newId = (window.PaperSchemas && window.PaperSchemas.shortId)
          ? window.PaperSchemas.shortId('sk-')
          : 'sk-' + Math.random().toString(36).slice(2, 9);
        yBlock.doc.transact(function () {
          var t = itemMap.get('text');
          if (t.length) t.delete(0, t.length);
          if (leftText) t.insert(0, leftText);
          var m = new Y.Map();
          items.insert(idx + 1, [m]);
          m.set('id', newId);
          m.set('depth', d);
          m.set('text', new Y.Text(rightText));
          m.set('claim_id', null);
        }, 'skeleton-split');
        pendingFocusId = newId;
        return;
      }
      if (e.key === 'Backspace') {
        var caret2 = readCaretOffset(bulletEl);
        var src2 = itemMap.get('text').toString();
        if (src2 === '' && items.length > 1) {
          e.preventDefault();
          var prevIdx = Math.max(0, idx - 1);
          var prevItem = items.get(prevIdx);
          var prevId = prevItem && prevItem.get && prevItem.get('id');
          yBlock.doc.transact(function () { items.delete(idx, 1); }, 'skeleton-delete-empty');
          pendingFocusId = prevId;
          return;
        }
        if (caret2 === 0 && idx > 0) {
          e.preventDefault();
          var prevItem2 = items.get(idx - 1);
          var prevText = prevItem2.get('text');
          var prevLen = prevText.length;
          var prevId2 = prevItem2.get('id');
          yBlock.doc.transact(function () {
            if (src2) prevText.insert(prevLen, src2);
            items.delete(idx, 1);
          }, 'skeleton-merge-prev');
          pendingFocusId = prevId2;
          return;
        }
      }
    }

    function buildClaimPill(claimId, itemMap) {
      var pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'pe-claim-pill';
      pill.dataset.claimId = claimId;
      pill.dataset.status = 'loading';
      ICON.label(pill, 'flag', ' …');

      function refresh() {
        var bc = window.PaperBulletClaims;
        var c = bc && bc.getClaim ? bc.getClaim(claimId) : null;
        if (c) {
          pill.dataset.status = c.status || 'developing';
          var n = ((c.supporting_evidence_ids || []).length) + ((c.counter_evidence_ids || []).length);
          pill.textContent = '⚑ ' + (c.status || 'developing') + (n ? ' · ' + n : '');
          pill.title = (c.statement || '').slice(0, 200) + (n ? '\n(' + n + ' evidence linked)' : '');
        } else {
          pill.dataset.status = bc ? 'unknown' : 'loading';
          pill.textContent = bc ? '⚑ ?' : '⚑ …';
        }
      }
      refresh();

      var listener = function () { refresh(); };
      var offClaims = ctx.on('paper-claims-changed', listener);

      pill.addEventListener('click', function (e) {
        e.preventDefault();
        if (window.PaperBulletClaims && window.PaperBulletClaims.openClaimDetail) {
          window.PaperBulletClaims.openClaimDetail(claimId);
        }
      });

      return {
        el: pill,
        cleanup: function () { offClaims(); },
      };
    }

    function renderAll() {
      teardownItems();
      container.innerHTML = '';

      var itemArr = items.toArray();
      if (!itemArr.length) {
        if (ctx.editable) {
          // Always keep at least one bullet so the contenteditable shell is usable.
          yBlock.doc.transact(function () {
            var m = new Y.Map();
            items.push([m]);
            var mkId = (window.PaperSchemas && window.PaperSchemas.shortId)
              ? window.PaperSchemas.shortId('sk-')
              : 'sk-' + Math.random().toString(36).slice(2, 9);
            m.set('id', mkId);
            m.set('depth', 0);
            m.set('text', new Y.Text(''));
            m.set('claim_id', null);
          }, 'skeleton-seed-empty');
        }
        return;  // observer fires re-render after the seed
      }

      itemArr.forEach(function (itemMap, idx) {
        var itemId = itemMap.get('id');
        var depth = itemMap.get('depth') || 0;
        var claimId = itemMap.get('claim_id');
        var textY = itemMap.get('text');

        var li = document.createElement('div');
        li.className = 'pe-skeleton-item';
        li.dataset.itemId = itemId;
        li.dataset.depth = String(depth);
        li.style.paddingLeft = (depth * 22) + 'px';

        var marker = document.createElement('span');
        marker.className = 'pe-skeleton-marker';
        marker.textContent = '•';
        li.appendChild(marker);

        var bullet = document.createElement('div');
        bullet.className = 'pe-skeleton-bullet pe-block-content';
        bullet.dataset.placeholder = idx === 0 ? 'Outline the argument…' : 'Continue…';

        var textUnbind = ctx.bind.bindYTextToContentEditable(textY, bullet, {
          readOnly: !ctx.editable,
          onLocalChange: function () { ctx.onFocusBlock && ctx.onFocusBlock(blockId); },
          renderHtml: ctx.render.renderParagraphHtml,
        });
        bullet.addEventListener('keydown', function (e) {
          handleKeydown(e, bullet, itemMap, idx);
        });
        bullet.addEventListener('focus', function () {
          if (ctx.onFocusBlock) ctx.onFocusBlock(blockId);
        });
        li.appendChild(bullet);

        var claimCleanup = null;
        if (claimId) {
          var pill = buildClaimPill(claimId, itemMap);
          li.appendChild(pill.el);
          claimCleanup = pill.cleanup;
        } else if (ctx.editable && window.PaperBulletClaims) {
          var flagBtn = document.createElement('button');
          flagBtn.type = 'button';
          flagBtn.className = 'pe-skeleton-flag-btn';
          flagBtn.title = 'Flag this bullet as a claim that needs literature review';
          ICON.label(flagBtn, 'flag');
          flagBtn.addEventListener('mousedown', function (e) {
            // mousedown not click — preserves caret position in the bullet
            e.preventDefault();
          });
          flagBtn.addEventListener('click', function (e) {
            e.preventDefault();
            if (window.PaperBulletClaims && window.PaperBulletClaims.flagBullet) {
              window.PaperBulletClaims.flagBullet({
                yBlock: yBlock,
                itemMap: itemMap,
                paperId: ctx.paperId,
              });
            }
          });
          li.appendChild(flagBtn);
        }

        // Per-item observer: depth or claim_id changes trigger re-render.
        // (text Y.Text is handled by bindYTextToContentEditable.)
        var itemObs = function (event) {
          var changed = event.changes && event.changes.keys;
          if (!changed) return;
          if (changed.has && (changed.has('depth') || changed.has('claim_id'))) {
            renderAll();
          } else if (typeof changed === 'object' && (changed.depth || changed.claim_id)) {
            renderAll();
          }
        };
        itemMap.observe(itemObs);

        itemUnbinds.push({
          itemUnobserve: function () { itemMap.unobserve(itemObs); },
          textUnbind: textUnbind,
          claimCleanup: claimCleanup,
        });

        container.appendChild(li);
      });

      applyPendingFocus();
    }

    var arrObserver = function () { renderAll(); };
    items.observe(arrObserver);

    renderAll();

    return {
      el: container,
      unbind: function () {
        teardownItems();
        try { items.unobserve(arrObserver); } catch (e) {}
      },
    };
  }

  /* Equation block — KaTeX-rendered display or inline math. The block's
   * `body` Y.Text holds the LaTeX source. attrs.display toggles display vs
   * inline rendering. */
  function renderEquation(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');

    var wrap = document.createElement('div');
    wrap.className = 'pe-block pe-block-equation';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'equation';

    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';

    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    /* V3.125 — drag-to-reorder + ↑/↓ buttons. */
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);

    var kindTag = document.createElement('span');
    kindTag.className = 'pe-section-kind';
    kindTag.textContent = 'Equation';
    bar.appendChild(kindTag);

    /* Display vs inline toggle (writes attrs.display). */
    var attrs = yBlock.get('attrs');
    if (!attrs) {
      yBlock.doc.transact(function () { yBlock.set('attrs', new Y.Map()); }, 'init-eq-attrs');
      attrs = yBlock.get('attrs');
    }
    var modeWrap = document.createElement('div');
    modeWrap.className = 'pe-mode-toggle';
    var dispBtn = document.createElement('button');
    dispBtn.type = 'button';
    dispBtn.textContent = 'Display';
    var inlineBtn = document.createElement('button');
    inlineBtn.type = 'button';
    inlineBtn.textContent = 'Inline';
    function reflectMode() {
      var d = !!attrs.get('display');
      dispBtn.classList.toggle('active', d);
      inlineBtn.classList.toggle('active', !d);
      // Re-render the body since the mode changed.
      // The bound contenteditable will pick this up via the renderHtml callback.
      if (document.activeElement !== bodyEl) {
        var v = yBlock.get('body').toString();
        bodyEl.innerHTML = ctx.render.renderEquationHtml(v, d) || '';
        bodyEl.dataset.empty = v ? 'false' : 'true';
      }
    }
    dispBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('display', true); }, 'local-status');
    });
    inlineBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('display', false); }, 'local-status');
    });
    modeWrap.appendChild(dispBtn);
    modeWrap.appendChild(inlineBtn);
    bar.appendChild(modeWrap);

    /* V3.109 — Numbered toggle + label input. Numbering only applies
     * when display=true (inline equations have no number). The doc-order
     * walker in PaperEditor.getNumberedEquations assigns the actual
     * number; this block just renders the assigned number as a badge. */
    var numWrap = document.createElement('label');
    numWrap.className = 'pe-eq-num-toggle';
    numWrap.title = 'Number this equation so it can be referenced';
    var numCb = document.createElement('input');
    numCb.type = 'checkbox';
    numCb.checked = !!attrs.get('numbered');
    numCb.disabled = !ctx.editable;
    numCb.addEventListener('change', function () {
      yBlock.doc.transact(function () {
        attrs.set('numbered', !!numCb.checked);
        // Auto-flip to display when the user enables numbering — inline
        // equations can't be numbered.
        if (numCb.checked) attrs.set('display', true);
        if (numCb.checked) autoLabelOnNumber(attrs, yBlock, 'eq:', '');   // V3.346
      }, 'eq-numbered-toggle');
    });
    var numLbl = document.createElement('span');
    numLbl.textContent = '#';
    numWrap.appendChild(numCb);
    numWrap.appendChild(numLbl);
    bar.appendChild(numWrap);

    /* E2 — visual equation editing. The body contenteditable is bound
     * via bindYTextToContentEditable (chip-mode focus handler REPLACES
     * innerHTML; the serializer walks the DOM) — an inline <math-field>
     * would be destroyed on focus and misread on input. So visual
     * editing happens in an OVERLAY: seed from body.toString(), Apply =
     * one transact clobber; the binding's observer repaints KaTeX. */
    if (ctx.editable && window.ensureMathlive) {
      var vizBtn = document.createElement('button');
      vizBtn.type = 'button';
      vizBtn.className = 'pe-eq-visual-btn';
      vizBtn.textContent = '⧉ Visual';
      vizBtn.title = 'Edit this equation in the visual editor';
      vizBtn.addEventListener('click', function () {
        _openEqVisualOverlay(yBlock);
      });
      bar.appendChild(vizBtn);
    }

    var labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'pe-eq-label-input';
    labelInput.value = attrs.get('label') || '';
    labelInput.placeholder = 'eq:hookeslaw';
    labelInput.title = 'Label for cross-references — e.g. "eq:hookeslaw"';
    labelInput.disabled = !ctx.editable;
    var maxLen = (window.PaperSchemas && window.PaperSchemas.MAX_EQ_LABEL_LENGTH) || 64;
    labelInput.maxLength = maxLen;
    labelInput.addEventListener('change', function () {
      var v = (labelInput.value || '').trim();
      if (v && !/^eq:/.test(v)) {
        v = 'eq:' + v.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      }
      labelInput.value = v;
      yBlock.doc.transact(function () { attrs.set('label', v); }, 'eq-label');
    });
    bar.appendChild(labelInput);

    var numBadge = document.createElement('span');
    numBadge.className = 'pe-eq-num-badge';
    numBadge.hidden = true;
    bar.appendChild(numBadge);

    function reflectNumberBadge() {
      if (!attrs.get('numbered') || !attrs.get('display')) {
        numBadge.hidden = true;
        return;
      }
      var nums = (ctx.session.getNumberedEquations)
        ? ctx.session.getNumberedEquations()
        : [];
      var hit = null;
      for (var i = 0; i < nums.length; i++) {
        if (nums[i].blockId === blockId) { hit = nums[i]; break; }
      }
      if (hit) {
        numBadge.hidden = false;
        numBadge.textContent = 'Eq. ' + hit.num;
      } else {
        numBadge.hidden = true;
      }
    }

    /* Status pill (cycles draft → needs-review → complete). */
    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pe-status-pill';
    pill.dataset.status = yBlock.get('status') || 'draft';
    pill.textContent = labelForStatus(pill.dataset.status);
    pill.addEventListener('click', function () {
      if (!ctx.editable) return;
      var next = nextStatus(yBlock.get('status'));
      yBlock.doc.transact(function () { yBlock.set('status', next); }, 'local-status');
    });
    bar.appendChild(pill);

    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete equation';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);

    wrap.appendChild(bar);

    /* Body — LaTeX source contenteditable. Whole-source KaTeX render. */
    var bodyEl = document.createElement('div');
    bodyEl.className = 'pe-block-content pe-equation-body';
    bodyEl.dataset.placeholder = 'LaTeX source — e.g.  \\sigma = F / A';

    var bodyUnbind = ctx.bind.bindYTextToContentEditable(yBlock.get('body'), bodyEl, {
      readOnly: !ctx.editable,
      renderHtml: function (text) {
        return ctx.render.renderEquationHtml(text, !!attrs.get('display'));
      },
      onLocalChange: function () { ctx.onFocusBlock && ctx.onFocusBlock(blockId); },
    });
    bodyEl.addEventListener('focus', function () {
      if (ctx.onFocusBlock) ctx.onFocusBlock(blockId);
    });
    wrap.appendChild(bodyEl);

    /* Observers. */
    var blockObserver = function () {
      pill.dataset.status = yBlock.get('status') || 'draft';
      pill.textContent = labelForStatus(pill.dataset.status);
    };
    yBlock.observe(blockObserver);
    var attrsObserver = function () {
      reflectMode();
      // V3.109 — keep the numbered checkbox + label + badge in sync
      // with remote changes (and our own writes since we don't use the
      // 'local-status' origin trick on these mutations).
      if (document.activeElement !== numCb) numCb.checked = !!attrs.get('numbered');
      if (document.activeElement !== labelInput) labelInput.value = attrs.get('label') || '';
      reflectNumberBadge();
    };
    attrs.observe(attrsObserver);

    /* V3.109 — re-render the number badge when the document order
     * changes (an equation block was added/deleted/reordered elsewhere
     * in the paper, shifting our number). */
    var onEquationsChanged = function () { reflectNumberBadge(); };
    var offEquations = ctx.on('paper-equations-changed', onEquationsChanged);

    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        try { bodyUnbind(); } catch (e) {}
        try { yBlock.unobserve(blockObserver); } catch (e) {}
        try { attrs.unobserve(attrsObserver); } catch (e) {}
        offEquations();
      });
    }

    reflectMode();
    reflectNumberBadge();
    return wrap;
  }

  /* Figure block — image upload + caption + LaTeX render options (V3.102).
   *
   * Schema: yBlock has
   *   body: Y.Text      → caption (uses paragraph render contract: math + cite)
   *   attrs: Y.Map {
   *     storage_path,    // 'paper-figures/{paperId}/{shortHash}.{ext}'
   *     download_url,    // resolved Storage URL
   *     hash, mime,      // dedup metadata
   *     width,           // LaTeX width spec, e.g. '\\linewidth'
   *     placement,       // 'H' | 'h' | 't' | 'b' | 'p'
   *     centering,       // bool
   *     label,           // 'fig:foo'
   *     alt,             // accessibility text
   *     raw_tex,         // legacy: imported figures preserve their .tex
   *   }
   *
   * Upload uses window.PAPER_FIGURES.uploadImage which dedups by SHA-256 and
   * never re-bills bytes for the same content.
   */
  /* V3.127 — figure block is a thin doc-side preview. All editing
   * (upload, caption, layout, label, numbered toggle, subfigures)
   * lives in the panel's Figures tab. The Edit-in-panel ↗ link is the
   * only interactive entry point on this block (besides reorder + delete). */
  function renderFigure(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');
    var attrs = yBlock.get('attrs');
    if (!attrs) {
      yBlock.doc.transact(function () { yBlock.set('attrs', new Y.Map()); }, 'init-fig-attrs');
      attrs = yBlock.get('attrs');
    }

    var wrap = document.createElement('div');
    wrap.className = 'pe-block pe-block-figure pe-figure-preview-only';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'figure';

    /* Toolbar */
    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';

    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    /* V3.125 — drag-to-reorder + ↑/↓ buttons. */
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);

    var kindTag = document.createElement('span');
    kindTag.className = 'pe-section-kind';
    kindTag.textContent = 'Figure';
    bar.appendChild(kindTag);

    /* V3.115 — Numbered toggle + label input + Fig. # badge in the
     * toolbar so the writer can opt out of numbering and reference the
     * figure from prose. Mirrors the V3.109 equation toolbar shape. */
    var numWrap = document.createElement('label');
    numWrap.className = 'pe-eq-num-toggle';
    numWrap.title = 'Number this figure (gives it a Fig. N badge that can be cross-referenced)';
    var numCb = document.createElement('input');
    numCb.type = 'checkbox';
    numCb.checked = attrs.get('numbered') !== false;
    numCb.disabled = !ctx.editable;
    numCb.addEventListener('change', function () {
      yBlock.doc.transact(function () {
        attrs.set('numbered', !!numCb.checked);
        if (numCb.checked) {                                             // V3.346
          var capY = yBlock.get('body');
          autoLabelOnNumber(attrs, yBlock, 'fig:', capY && capY.toString ? capY.toString() : '');
        }
      }, 'fig-numbered-toggle');
    });
    var numLbl = document.createElement('span');
    numLbl.textContent = '#';
    numWrap.appendChild(numCb);
    numWrap.appendChild(numLbl);
    bar.appendChild(numWrap);

    var labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'pe-eq-label-input';
    labelInput.value = attrs.get('label') || '';
    labelInput.placeholder = 'fig:cellgrowth';
    labelInput.title = 'Label for cross-references — e.g. "fig:cellgrowth"';
    labelInput.disabled = !ctx.editable;
    labelInput.addEventListener('change', function () {
      var v = (labelInput.value || '').trim();
      if (v && !/^fig:/.test(v)) {
        v = 'fig:' + v.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      }
      labelInput.value = v;
      yBlock.doc.transact(function () { attrs.set('label', v); }, 'fig-label');
    });
    bar.appendChild(labelInput);

    var numBadge = document.createElement('span');
    numBadge.className = 'pe-fig-num-badge';
    numBadge.hidden = true;
    bar.appendChild(numBadge);

    /* V3.125 — "Edit in panel" link directs the user to the Figures
     * tab where the canonical editor lives. Inline editing of the
     * doc-side block still works (back-compat) but the panel is the
     * recommended surface. */
    if (ctx.editable) {
      var editPanelBtn = document.createElement('button');
      editPanelBtn.type = 'button';
      editPanelBtn.className = 'pe-edit-in-panel-btn';
      editPanelBtn.textContent = 'Edit on Figures page ↗';
      editPanelBtn.title = 'Open the Figure editor page scrolled to this figure';
      editPanelBtn.addEventListener('click', function (e) {
        e.preventDefault();
        if (!window.PaperEquations) return;
        if (window.PaperEquations.gotoPage) {
          window.PaperEquations.gotoPage('figures', { focus: blockId });
        } else if (window.PaperEquations.scrollToFigureRow) {
          window.PaperEquations.scrollToFigureRow(blockId);
        }
      });
      bar.appendChild(editPanelBtn);
    }

    function reflectFigNumberBadge() {
      if (attrs.get('numbered') === false) {
        numBadge.hidden = true;
        return;
      }
      var nums = (ctx.session.getNumberedFigures)
        ? ctx.session.getNumberedFigures()
        : [];
      var hit = null;
      for (var i = 0; i < nums.length; i++) {
        if (nums[i].blockId === blockId) { hit = nums[i]; break; }
      }
      if (hit) {
        numBadge.hidden = false;
        numBadge.textContent = 'Fig. ' + hit.num;
      } else {
        numBadge.hidden = true;
      }
    }
    reflectFigNumberBadge();

    /* Status pill */
    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pe-status-pill';
    pill.dataset.status = yBlock.get('status') || 'draft';
    pill.textContent = labelForStatus(pill.dataset.status);
    pill.addEventListener('click', function () {
      if (!ctx.editable) return;
      var next = nextStatus(yBlock.get('status'));
      yBlock.doc.transact(function () { yBlock.set('status', next); }, 'local-status');
    });
    bar.appendChild(pill);

    /* Delete */
    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete figure';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);

    wrap.appendChild(bar);

    /* Image preview frame + upload control */
    var preview = document.createElement('div');
    preview.className = 'pe-figure-preview';
    var img = document.createElement('img');
    img.className = 'pe-figure-img';
    img.alt = attrs.get('alt') || '';
    var emptyHint = document.createElement('div');
    emptyHint.className = 'pe-figure-empty';
    emptyHint.textContent = 'No image yet — click Upload to attach one.';
    preview.appendChild(img);
    preview.appendChild(emptyHint);

    function reflectImage() {
      var url = attrs.get('download_url') || '';
      if (url) {
        img.src = url;
        img.style.display = '';
        emptyHint.style.display = 'none';
      } else {
        img.removeAttribute('src');
        img.style.display = 'none';
        emptyHint.style.display = '';
      }
      img.alt = attrs.get('alt') || '';
    }
    reflectImage();

    /* Upload row */
    var uploadRow = document.createElement('div');
    uploadRow.className = 'pe-figure-uploadrow';

    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,application/pdf';
    fileInput.style.display = 'none';

    var uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'pe-figure-upload-btn';
    uploadBtn.textContent = attrs.get('storage_path') ? 'Replace image' : 'Upload image';
    uploadBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      fileInput.click();
    });
    if (!ctx.editable) uploadBtn.disabled = true;

    var statusEl = document.createElement('span');
    statusEl.className = 'pe-figure-uploadstatus';

    fileInput.addEventListener('change', async function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      if (!window.PAPER_FIGURES) {
        statusEl.textContent = 'Upload module not loaded.';
        return;
      }
      if (!ctx.paperId) {
        statusEl.textContent = 'No manuscript id — cannot upload.';
        return;
      }
      uploadBtn.disabled = true;
      statusEl.textContent = 'Uploading…';
      try {
        var info = await window.PAPER_FIGURES.uploadImage(ctx.paperId, f);
        yBlock.doc.transact(function () {
          attrs.set('storage_path', info.storage_path);
          attrs.set('download_url', info.download_url);
          attrs.set('hash', info.hash);
          attrs.set('mime', info.mime);
          if (!attrs.get('alt')) attrs.set('alt', f.name.replace(/\.[^.]+$/, ''));
        }, 'figure-upload');
        statusEl.textContent = info.already_existed
          ? 'Already in storage — reused.'
          : 'Uploaded ' + (info.size_bytes / 1024).toFixed(0) + ' KB.';
        uploadBtn.textContent = 'Replace image';
      } catch (err) {
        console.warn('[paper-figures] upload failed:', err);
        statusEl.textContent = 'Upload failed: ' + (err.message || err);
      } finally {
        uploadBtn.disabled = !ctx.editable;
      }
    });

    uploadRow.appendChild(fileInput);
    uploadRow.appendChild(uploadBtn);
    uploadRow.appendChild(statusEl);

    /* Layout (placement / width / centering / label / alt) — collapsible */
    var layoutDetails = document.createElement('details');
    layoutDetails.className = 'pe-figure-layout';
    var layoutSummary = document.createElement('summary');
    layoutSummary.textContent = 'Layout (LaTeX render options)';
    layoutDetails.appendChild(layoutSummary);

    var layoutGrid = document.createElement('div');
    layoutGrid.className = 'pe-figure-layout-grid';

    function mkField(labelText, control) {
      var row = document.createElement('label');
      row.className = 'pe-figure-field';
      var lbl = document.createElement('span');
      lbl.textContent = labelText;
      row.appendChild(lbl);
      row.appendChild(control);
      return row;
    }

    /* width — text input with common presets surfaced via datalist */
    var widthInput = document.createElement('input');
    widthInput.type = 'text';
    widthInput.value = attrs.get('width') || '\\linewidth';
    widthInput.placeholder = '\\linewidth';
    widthInput.disabled = !ctx.editable;
    var widthList = document.createElement('datalist');
    widthList.id = 'pe-fig-width-' + blockId;
    ['\\linewidth', '0.8\\linewidth', '0.5\\linewidth', '\\textwidth', '0.9\\textwidth', '\\columnwidth'].forEach(function (w) {
      var o = document.createElement('option');
      o.value = w;
      widthList.appendChild(o);
    });
    widthInput.setAttribute('list', widthList.id);
    widthInput.addEventListener('change', function () {
      yBlock.doc.transact(function () { attrs.set('width', widthInput.value || '\\linewidth'); }, 'fig-width');
    });

    /* placement select */
    var placeSel = document.createElement('select');
    placeSel.disabled = !ctx.editable;
    ['H', 'h', 't', 'b', 'p'].forEach(function (p) {
      var o = document.createElement('option');
      o.value = p;
      o.textContent = p + ({ H: ' — here, exactly', h: ' — here', t: ' — top', b: ' — bottom', p: ' — own page' }[p] || '');
      placeSel.appendChild(o);
    });
    placeSel.value = attrs.get('placement') || 'H';
    placeSel.addEventListener('change', function () {
      yBlock.doc.transact(function () {
        attrs.set('placement', placeSel.value);
        /* V3.395 — keep the layout intent (anchor/lock) in sync so the
         * Document view + export derive the same float. */
        if (window.PaperLayout && window.PaperLayout.placementToAnchor) {
          var la = window.PaperLayout.placementToAnchor(placeSel.value);
          attrs.set('anchor', la.anchor);
          attrs.set('lock', la.lock);
        }
      }, 'fig-placement');
    });

    /* centering checkbox */
    var centerWrap = document.createElement('label');
    centerWrap.className = 'pe-figure-checkbox';
    var centerCb = document.createElement('input');
    centerCb.type = 'checkbox';
    centerCb.checked = attrs.get('centering') !== false;
    centerCb.disabled = !ctx.editable;
    centerCb.addEventListener('change', function () {
      yBlock.doc.transact(function () { attrs.set('centering', !!centerCb.checked); }, 'fig-center');
    });
    var centerLbl = document.createElement('span');
    centerLbl.textContent = '\\centering';
    centerWrap.appendChild(centerCb);
    centerWrap.appendChild(centerLbl);

    /* label */
    var labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.value = attrs.get('label') || '';
    labelInput.placeholder = 'fig:cellgrowth';
    labelInput.disabled = !ctx.editable;
    labelInput.addEventListener('change', function () {
      var v = (labelInput.value || '').trim();
      // normalize: prepend 'fig:' if user typed bare slug
      if (v && !/^fig:/.test(v)) v = 'fig:' + v.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      labelInput.value = v;
      yBlock.doc.transact(function () { attrs.set('label', v); }, 'fig-label');
    });

    /* alt text */
    var altInput = document.createElement('input');
    altInput.type = 'text';
    altInput.value = attrs.get('alt') || '';
    altInput.placeholder = 'Brief description of the image';
    altInput.disabled = !ctx.editable;
    altInput.addEventListener('change', function () {
      yBlock.doc.transact(function () { attrs.set('alt', altInput.value || ''); }, 'fig-alt');
    });

    layoutGrid.appendChild(mkField('Width', widthInput));
    layoutGrid.appendChild(widthList);
    layoutGrid.appendChild(mkField('Placement', placeSel));
    layoutGrid.appendChild(mkField('', centerWrap));
    layoutGrid.appendChild(mkField('Label', labelInput));
    layoutGrid.appendChild(mkField('Alt text', altInput));
    layoutDetails.appendChild(layoutGrid);

    /* Caption (Y.Text body) */
    var captionLbl = document.createElement('div');
    captionLbl.className = 'pe-figure-caption-label';
    captionLbl.textContent = 'Caption';
    var captionEl = document.createElement('div');
    captionEl.className = 'pe-block-content pe-figure-caption';
    captionEl.dataset.placeholder = 'Figure caption — supports $math$ and [@cite] tokens.';
    var bodyY = yBlock.get('body');
    if (!(bodyY instanceof Y.Text)) {
      yBlock.doc.transact(function () { yBlock.set('body', new Y.Text('')); }, 'init-fig-body');
      bodyY = yBlock.get('body');
    }
    /* V3.127 — caption is read-only on the doc-side block; the panel
     * is the canonical editor. The bound Y.Text observer still updates
     * the rendered HTML when the panel-side editor edits flow through. */
    var captionUnbind = ctx.bind.bindYTextToContentEditable(bodyY, captionEl, {
      readOnly: true,
      renderHtml: ctx.render.renderParagraphHtml,
    });

    /* Legacy raw_tex hint: when a figure was imported with attrs.raw_tex but
     * has no storage_path, surface the .tex source as read-only context so
     * the user can rebuild from it. */
    var rawTexNote = null;
    var rawTex = attrs.get('raw_tex');
    if (rawTex && !attrs.get('storage_path')) {
      rawTexNote = document.createElement('details');
      rawTexNote.className = 'pe-figure-rawtex';
      var s = document.createElement('summary');
      s.textContent = 'Imported LaTeX (read-only)';
      rawTexNote.appendChild(s);
      var pre = document.createElement('pre');
      pre.textContent = rawTex;
      rawTexNote.appendChild(pre);
    }

    wrap.appendChild(preview);
    wrap.appendChild(uploadRow);
    wrap.appendChild(layoutDetails);
    wrap.appendChild(captionLbl);
    wrap.appendChild(captionEl);
    if (rawTexNote) wrap.appendChild(rawTexNote);

    /* Observers */
    var blockObserver = function () {
      pill.dataset.status = yBlock.get('status') || 'draft';
      pill.textContent = labelForStatus(pill.dataset.status);
    };
    yBlock.observe(blockObserver);

    var attrsObserver = function () {
      reflectImage();
      // Reflect remote attr edits into the form fields (skip if user is
      // currently focused on that input to avoid clobbering in-flight typing).
      if (document.activeElement !== widthInput) widthInput.value = attrs.get('width') || '\\linewidth';
      if (document.activeElement !== placeSel)   placeSel.value = attrs.get('placement') || 'H';
      if (document.activeElement !== centerCb)   centerCb.checked = attrs.get('centering') !== false;
      if (document.activeElement !== labelInput) labelInput.value = attrs.get('label') || '';
      if (document.activeElement !== altInput)   altInput.value = attrs.get('alt') || '';
      uploadBtn.textContent = attrs.get('storage_path') ? 'Replace image' : 'Upload image';
      // V3.115 — also reflect the numbered checkbox + Fig. # badge.
      if (document.activeElement !== numCb) numCb.checked = attrs.get('numbered') !== false;
      reflectFigNumberBadge();
    };
    attrs.observe(attrsObserver);

    /* V3.115 — re-render the Fig. # badge when the document order
     * changes (a figure block was added/deleted/reordered elsewhere
     * shifting our number). Listens for both the legacy event name
     * and the new V3.115 name during the back-compat window. */
    var onPanelChanged = function () { reflectFigNumberBadge(); };
    var offPanel = ctx.on('paper-panel-changed', onPanelChanged);
    var offEquations = ctx.on('paper-equations-changed', onPanelChanged);

    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        try { captionUnbind(); } catch (e) {}
        try { yBlock.unobserve(blockObserver); } catch (e) {}
        try { attrs.unobserve(attrsObserver); } catch (e) {}
        offPanel();
        offEquations();
      });
    }

    return wrap;
  }

  /* Table block — minimal grid editor (Phase C).
   *
   * Schema: yBlock.attrs has
   *   rows: number, cols: number,
   *   cells: Y.Map of "<r>-<c>" → Y.Text  (per-cell collaborative text)
   *   caption: Y.Text
   *   raw_tex: string (legacy fallback for imported tables)
   *
   * For imported tables (raw_tex but no cells map), we render a read-only
   * preview noting the raw .tex was preserved; the user can convert by
   * clicking "Add row / col" once and then editing. Phase F's tableToTex
   * uses cells when present, falls back to raw_tex.
   */
  function renderTable(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');
    var attrs = yBlock.get('attrs');
    if (!attrs) {
      // Defensive: imported blocks may not have an attrs Y.Map.
      yBlock.doc.transact(function () { yBlock.set('attrs', new Y.Map()); }, 'init-table-attrs');
      attrs = yBlock.get('attrs');
    }
    var hasCells = attrs.get('cells') instanceof Y.Map;
    var rawTex = attrs.get('raw_tex');

    /* V3.120 — idempotent migration: caption used to be a string;
     * promote to Y.Text once so the writer can edit collaboratively. */
    var captionY = attrs.get('caption');
    if (captionY != null && !(captionY instanceof Y.Text)) {
      var oldCaption = String(captionY || '');
      yBlock.doc.transact(function () {
        var t = new Y.Text();
        if (oldCaption) t.insert(0, oldCaption);
        attrs.set('caption', t);
      }, 'table-caption-migrate-v3.119');
      captionY = attrs.get('caption');
    } else if (captionY == null) {
      yBlock.doc.transact(function () { attrs.set('caption', new Y.Text('')); }, 'init-table-caption');
      captionY = attrs.get('caption');
    }

    var wrap = document.createElement('div');
    wrap.className = 'pe-block pe-block-table pe-table-preview-only';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'table';

    /* Toolbar */
    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';
    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    /* V3.125 — drag-to-reorder + ↑/↓ buttons. */
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);
    var kindTag = document.createElement('span');
    kindTag.className = 'pe-section-kind';
    kindTag.textContent = 'Table';
    bar.appendChild(kindTag);

    /* V3.120 — Numbered toggle + label input + Tab. # badge mirroring
     * the V3.109 equation toolbar / V3.115 figure toolbar. */
    var numWrap = document.createElement('label');
    numWrap.className = 'pe-eq-num-toggle';
    numWrap.title = 'Number this table (gives it a Tab. N badge that can be cross-referenced)';
    var numCb = document.createElement('input');
    numCb.type = 'checkbox';
    numCb.checked = attrs.get('numbered') !== false;
    numCb.disabled = !ctx.editable;
    numCb.addEventListener('change', function () {
      yBlock.doc.transact(function () {
        attrs.set('numbered', !!numCb.checked);
        if (numCb.checked) {                                             // V3.346
          var tcapY = attrs.get('caption');
          autoLabelOnNumber(attrs, yBlock, 'tab:', tcapY && tcapY.toString ? tcapY.toString() : '');
        }
      }, 'tab-numbered-toggle');
    });
    var numLbl = document.createElement('span');
    numLbl.textContent = '#';
    numWrap.appendChild(numCb);
    numWrap.appendChild(numLbl);
    bar.appendChild(numWrap);

    var labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'pe-eq-label-input';
    labelInput.value = attrs.get('label') || '';
    labelInput.placeholder = 'tab:cellcounts';
    labelInput.title = 'Label for cross-references — e.g. "tab:cellcounts"';
    labelInput.disabled = !ctx.editable;
    labelInput.addEventListener('change', function () {
      var v = (labelInput.value || '').trim();
      if (v && !/^tab:/.test(v)) {
        v = 'tab:' + v.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      }
      labelInput.value = v;
      yBlock.doc.transact(function () { attrs.set('label', v); }, 'tab-label');
    });
    bar.appendChild(labelInput);

    var numBadge = document.createElement('span');
    numBadge.className = 'pe-tab-num-badge';
    numBadge.hidden = true;
    bar.appendChild(numBadge);

    function reflectTabNumberBadge() {
      if (attrs.get('numbered') === false) {
        numBadge.hidden = true;
        return;
      }
      var nums = (ctx.session.getNumberedTables)
        ? ctx.session.getNumberedTables()
        : [];
      var hit = null;
      for (var i = 0; i < nums.length; i++) {
        if (nums[i].blockId === blockId) { hit = nums[i]; break; }
      }
      if (hit) {
        numBadge.hidden = false;
        numBadge.textContent = 'Tab. ' + hit.num;
      } else {
        numBadge.hidden = true;
      }
    }
    reflectTabNumberBadge();

    /* V3.125 — "Edit in panel" link directs to the Tables tab where
     * the panel-side editor lives. */
    if (ctx.editable) {
      var tabEditPanelBtn = document.createElement('button');
      tabEditPanelBtn.type = 'button';
      tabEditPanelBtn.className = 'pe-edit-in-panel-btn';
      tabEditPanelBtn.textContent = 'Edit on Tables page ↗';
      tabEditPanelBtn.title = 'Open the Tables page scrolled to this table';
      tabEditPanelBtn.addEventListener('click', function (e) {
        e.preventDefault();
        if (!window.PaperEquations) return;
        if (window.PaperEquations.gotoPage) {
          window.PaperEquations.gotoPage('tables', { focus: blockId });
        } else if (window.PaperEquations.scrollToTableRow) {
          window.PaperEquations.scrollToTableRow(blockId);
        }
      });
      bar.appendChild(tabEditPanelBtn);
    }

    /* V3.650 — the "+ Row" / "+ Col" buttons that used to live here are
     * gone. This preview has been read-only since V3.127 (cells bind with
     * readOnly:true), so growing the grid from a surface where the content
     * cannot be typed was the wrong half of the job — and both buttons could
     * only APPEND. Insert/delete on any border now lives with the cell
     * editing, on the Tables page; "Edit on Tables page" above goes there. */
    if (ctx.editable && rawTex && !hasCells) {
      bar.appendChild(mkSmallBtn('Convert to grid', function () {
        // Initialize a minimal 1x1 grid so the user can rebuild from the
        // preserved raw_tex below. Future iteration: actually parse the
        // tabular into cells.
        yBlock.doc.transact(function () {
          attrs.set('rows', 1);
          attrs.set('cols', 1);
          attrs.set('cells', new Y.Map());
          attrs.get('cells').set('0-0', new Y.Text(''));
        }, 'table-convert');
      }));
    }

    /* Status pill (cycles draft → needs-review → complete). */
    var pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pe-status-pill';
    pill.dataset.status = yBlock.get('status') || 'draft';
    pill.textContent = labelForStatus(pill.dataset.status);
    pill.addEventListener('click', function () {
      if (!ctx.editable) return;
      var next = nextStatus(yBlock.get('status'));
      yBlock.doc.transact(function () { yBlock.set('status', next); }, 'local-status');
    });
    bar.appendChild(pill);

    /* Delete */
    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete table';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);
    wrap.appendChild(bar);

    /* V3.120 — styling toolbar (booktabs / header row / per-column align). */
    var styleBar = document.createElement('div');
    styleBar.className = 'pe-table-stylebar';
    if (ctx.editable) {
      var bookWrap = document.createElement('label');
      bookWrap.className = 'pe-table-style-cb';
      var bookCb = document.createElement('input');
      bookCb.type = 'checkbox';
      bookCb.checked = attrs.get('booktabs') !== false;
      bookCb.addEventListener('change', function () {
        yBlock.doc.transact(function () {
          attrs.set('booktabs', !!bookCb.checked);
        }, 'tab-booktabs');
      });
      bookWrap.appendChild(bookCb);
      var bookLbl = document.createElement('span');
      bookLbl.textContent = 'booktabs';
      bookWrap.appendChild(bookLbl);
      styleBar.appendChild(bookWrap);

      var headWrap = document.createElement('label');
      headWrap.className = 'pe-table-style-cb';
      var headCb = document.createElement('input');
      headCb.type = 'checkbox';
      headCb.checked = attrs.get('header_row') !== false;
      headCb.addEventListener('change', function () {
        yBlock.doc.transact(function () {
          attrs.set('header_row', !!headCb.checked);
        }, 'tab-header-row');
      });
      headWrap.appendChild(headCb);
      var headLbl = document.createElement('span');
      headLbl.textContent = 'header row';
      headWrap.appendChild(headLbl);
      styleBar.appendChild(headWrap);

      /* Per-column alignment buttons. attrs.align is a string of length
       * cols, each char in {l, c, r}. Default = all 'l' (left). When
       * cols mismatch (legacy table), regenerate as all-l on click. */
      var alignWrap = document.createElement('div');
      alignWrap.className = 'pe-table-align-wrap';
      var alignLbl = document.createElement('span');
      alignLbl.className = 'pe-table-style-label';
      alignLbl.textContent = 'columns:';
      alignWrap.appendChild(alignLbl);
      function buildAlignButtons() {
        // Clear existing column buttons (keep the label).
        var btns = alignWrap.querySelectorAll('.pe-table-align-col');
        btns.forEach(function (b) { b.parentElement && b.parentElement.removeChild(b); });
        var cols = attrs.get('cols') || 0;
        var alignStr = (attrs.get('align') || '').slice(0, cols);
        while (alignStr.length < cols) alignStr += 'l';
        for (var c = 0; c < cols; c++) {
          var col = c;
          var grp = document.createElement('span');
          grp.className = 'pe-table-align-col';
          ['l', 'c', 'r'].forEach(function (a) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pe-table-align-btn';
            btn.dataset.col = String(col);
            btn.dataset.align = a;
            btn.textContent = a.toUpperCase();
            if (alignStr[col] === a) btn.classList.add('active');
            btn.addEventListener('click', function () {
              var current = (attrs.get('align') || '').slice(0, attrs.get('cols') || 0);
              while (current.length < (attrs.get('cols') || 0)) current += 'l';
              var newStr = current.slice(0, col) + a + current.slice(col + 1);
              yBlock.doc.transact(function () { attrs.set('align', newStr); }, 'tab-align');
            });
            grp.appendChild(btn);
          });
          alignWrap.appendChild(grp);
        }
      }
      buildAlignButtons();
      styleBar.appendChild(alignWrap);
    }

    wrap.appendChild(styleBar);

    /* Body */
    var body = document.createElement('div');
    body.className = 'pe-table-body';
    var cellUnbinds = [];
    if (hasCells) {
      var rows = attrs.get('rows') || 0;
      var cols = attrs.get('cols') || 0;
      var cells = attrs.get('cells');
      var table = document.createElement('table');
      table.className = 'pe-grid-table';
      /* Tables II — mirror merges + column widths (read-only preview). */
      var PLm = window.PaperLayout || {};
      /* V3.651 — mirror the styling too, from the same shared parse the
       * editor and the export use. A preview that ignores the formatting
       * is a preview you stop trusting. */
      var mStyle = PLm.parseTableStyle
        ? PLm.parseTableStyle(attrs.get('style_json'), attrs.get('booktabs'))
        : null;
      var mCellSt = PLm.parseTableCellStyles
        ? PLm.parseTableCellStyles(attrs.get('cell_styles_json')) : {};
      var mFills = PLm.TABLE_FILLS || {};
      var mRowExt = PLm.parseTableRowExtras
        ? PLm.parseTableRowExtras(attrs.get('row_heights_json')) : {};
      var mAlign = String(attrs.get('align') || '');
      if (mStyle) {
        table.classList.add('pe-tbl-rules-' + mStyle.rules, 'pe-tbl-dens-' + mStyle.density);
        if (mStyle.zebra) table.classList.add('pe-tbl-zebra');
        if (mStyle.wrap) table.classList.add('pe-tbl-wrap');
        table.style.fontSize = (mStyle.sizeCss * 13).toFixed(1) + 'px';
      }
      var mMerges = PLm.parseTableMerges ? PLm.parseTableMerges(attrs.get('merges_json')) : {};
      var mCover = PLm.tableCoverMap ? PLm.tableCoverMap(mMerges, rows, cols) : { anchors: {}, skip: {}, cont: {} };
      var mWidths = PLm.parseTableWidths ? PLm.parseTableWidths(attrs.get('widths_json'), cols) : null;
      /* V3.651/652 — when the table wraps, EVERY column needs a width:
       * `table-layout: fixed` otherwise takes them from the first row,
       * where a merge can hide one. The shares come from the same helper
       * the .tex export uses. */
      var mShares = (mStyle && mStyle.wrap && PLm.tableColShares)
        ? PLm.tableColShares(mWidths, cols) : mWidths;
      if (mShares && mShares.some(function (w) { return w.mode !== 'auto'; })) {
        var cg = document.createElement('colgroup');
        mShares.forEach(function (w) {
          var colEl = document.createElement('col');
          if (w.mode === 'frac') colEl.style.width = (w.v * 100).toFixed(2) + '%';
          else if (w.mode === 'mm') colEl.style.width = (w.v * 96 / 25.4).toFixed(0) + 'px';
          cg.appendChild(colEl);
        });
        table.appendChild(cg);
      }
      for (var r = 0; r < rows; r++) {
        var tr = document.createElement('tr');
        if (r === 0) tr.classList.add('pe-tbl-r-first');
        if (r === rows - 1) tr.classList.add('pe-tbl-r-last');
        if (attrs.get('header_row') !== false && r === 0) tr.classList.add('pe-tbl-headerrow');
        if (mStyle && mStyle.rule_after.indexOf(r) !== -1) tr.classList.add('pe-tbl-ruled');
        if (mStyle && mStyle.zebra && r % 2 === 1) tr.classList.add('pe-tbl-zebrarow');
        if (mRowExt[r] > 0) {
          tr.classList.add('pe-tbl-rowext');
          tr.style.setProperty('--pe-row-extra', (mRowExt[r] * 96 / 72).toFixed(1) + 'px');
        }
        for (var c = 0; c < cols; c++) {
          var key = r + '-' + c;
          if (mCover.skip[key] || mCover.cont[key] != null) continue;   // merged away
          var td = document.createElement('td');
          td.dataset.r = String(r);
          td.dataset.c = String(c);
          var anch = mCover.anchors[key];
          if (anch) {
            if (anch.cs > 1) td.colSpan = anch.cs;
            if (anch.rs > 1) td.rowSpan = anch.rs;
            td.classList.add('pe-cell-merged');
          }
          var mSt = mCellSt[key] || {};
          var mColA = mAlign.charAt(c);
          var mEff = mSt.al || (mColA === 'c' || mColA === 'r' ? mColA : 'l');
          td.style.textAlign = mEff === 'c' ? 'center' : mEff === 'r' ? 'right' : 'left';
          if (mSt.b) td.classList.add('pe-cell-b');
          if (mSt.i) td.classList.add('pe-cell-i');
          if (mSt.bg && mFills[mSt.bg]) {
            td.classList.add('pe-cell-filled');
            td.style.background = mFills[mSt.bg].css;
          }
          var cellY = cells.get(key);
          if (!(cellY instanceof Y.Text)) {
            // Defensive: create on demand if missing.
            cellY = new Y.Text('');
            yBlock.doc.transact(function () { cells.set(key, cellY); }, 'init-cell');
          }
          var cellEl = document.createElement('div');
          cellEl.className = 'pe-grid-cell';
          /* V3.127 — table cells are read-only on the doc-side block;
           * editing happens on the Tables page. */
          var unbind = ctx.bind.bindYTextToContentEditable(cellY, cellEl, {
            readOnly: true,
            renderHtml: ctx.render.renderParagraphHtml,
          });
          cellUnbinds.push(unbind);
          td.appendChild(cellEl);
          tr.appendChild(td);
        }
        table.appendChild(tr);
      }
      body.appendChild(table);
    } else if (rawTex) {
      var pre = document.createElement('pre');
      pre.className = 'pe-table-rawtex';
      pre.textContent = rawTex;
      body.appendChild(pre);
      var note = document.createElement('div');
      note.className = 'pe-unsupported';
      note.textContent = 'Imported LaTeX preserved above. Click "Convert to grid" to start a fresh editable table — this does NOT auto-parse the .tex (yet); use the source for reference.';
      body.appendChild(note);
    } else {
      var note2 = document.createElement('div');
      note2.className = 'pe-unsupported';
      note2.textContent = 'Empty table — add rows/columns from the toolbar.';
      body.appendChild(note2);
    }
    wrap.appendChild(body);

    /* V3.120 — caption editor below the grid. Bound to attrs.caption
     * Y.Text via the standard paragraph render contract so cite + math
     * + markdown all work in captions. */
    var capLabel = document.createElement('div');
    capLabel.className = 'pe-table-caption-label';
    capLabel.textContent = 'Caption';
    wrap.appendChild(capLabel);

    var capEl = document.createElement('div');
    capEl.className = 'pe-block-content pe-table-caption';
    capEl.dataset.placeholder = 'Table caption — supports $math$, [@cite], **bold**, etc.';
    /* V3.127 — table caption is read-only on the doc-side block. */
    var capUnbind = ctx.bind.bindYTextToContentEditable(captionY, capEl, {
      readOnly: true,
      renderHtml: ctx.render.renderParagraphHtml,
    });
    wrap.appendChild(capEl);

    /* V3.120 — bind the right-click menu so users can insert references
     * from the caption text just like in paragraph bodies. */
    if (ctx.editable && (ctx.pickers || window.PaperEquations) && (ctx.pickers || window.PaperEquations).bindContextMenu) {
      (ctx.pickers || window.PaperEquations).bindContextMenu(capEl);   // V4.131 — the paper's pickers core
    }

    /* Observers */
    var blockObserver = function () {
      pill.dataset.status = yBlock.get('status') || 'draft';
      pill.textContent = labelForStatus(pill.dataset.status);
    };
    yBlock.observe(blockObserver);
    var attrsObserver = function () {
      // V3.120 — reflect Numbered / label / number badge / styling
      // remote edits without clobbering in-flight typing.
      if (document.activeElement !== numCb) numCb.checked = attrs.get('numbered') !== false;
      if (document.activeElement !== labelInput) labelInput.value = attrs.get('label') || '';
      reflectTabNumberBadge();
      // Otherwise full re-render (rows/cols/cells changes).
      ctx.requestRender && ctx.requestRender();
    };
    attrs.observe(attrsObserver);
    var cellsMap = attrs.get('cells');
    var cellsObserver = function () { ctx.requestRender && ctx.requestRender(); };
    if (cellsMap instanceof Y.Map) cellsMap.observe(cellsObserver);

    /* V3.120 — refresh the Tab. # badge when doc order shifts. */
    var onPanelChanged = function () { reflectTabNumberBadge(); };
    var offPanel = ctx.on('paper-panel-changed', onPanelChanged);

    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        cellUnbinds.forEach(function (u) { try { u(); } catch (e) {} });
        try { capUnbind(); } catch (e) {}
        try { yBlock.unobserve(blockObserver); } catch (e) {}
        try { attrs.unobserve(attrsObserver); } catch (e) {}
        if (cellsMap instanceof Y.Map) {
          try { cellsMap.unobserve(cellsObserver); } catch (e) {}
        }
        offPanel();
      });
    }

    return wrap;
  }

  function mkSmallBtn(label, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'pe-section-kind pe-tbl-small-btn';
    b.style.cursor = 'pointer';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  /* V3.125 — shared reorder controls for any block toolbar. Returns a
   * fragment with ↑ / ↓ arrow buttons. The drag handle (`⋮⋮`) on the
   * existing toolbar is wired separately by `wireDragHandle(handle,
   * yBlock, ctx)` below — call from each renderXxx after creating the
   * handle. Both routes call PaperEditor.moveBlock* with ctx.sectionId. */
  function buildReorderControls(yBlock, ctx) {
    var frag = document.createDocumentFragment();
    if (!ctx.editable) return frag;
    var up = document.createElement('button');
    up.type = 'button';
    up.className = 'pe-block-arrow-btn';
    up.title = 'Move up';
    up.textContent = '↑';
    up.addEventListener('click', function (e) {
      e.preventDefault();
      if (ctx.session.moveBlockUp) {
        ctx.session.moveBlockUp(ctx.sectionId, yBlock.get('id'));
      }
    });
    var down = document.createElement('button');
    down.type = 'button';
    down.className = 'pe-block-arrow-btn';
    down.title = 'Move down';
    down.textContent = '↓';
    down.addEventListener('click', function (e) {
      e.preventDefault();
      if (ctx.session.moveBlockDown) {
        ctx.session.moveBlockDown(ctx.sectionId, yBlock.get('id'));
      }
    });
    frag.appendChild(up);
    frag.appendChild(down);
    return frag;
  }

  /* V3.125 — wire drag-and-drop on a `⋮⋮` handle so the user can drop
   * the block on another block in the same section to reorder. */
  function wireDragHandle(handle, blockEl, yBlock, ctx) {
    if (!ctx.editable) return;
    handle.draggable = true;
    handle.style.cursor = 'grab';
    var blockId = yBlock.get('id');
    var sectionId = ctx.sectionId;
    handle.addEventListener('dragstart', function (e) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-pe-block', JSON.stringify({
        sectionId: sectionId,
        blockId: blockId,
      }));
      blockEl.classList.add('is-drag-source');
    });
    handle.addEventListener('dragend', function () {
      blockEl.classList.remove('is-drag-source');
    });
    /* The block itself accepts drops. */
    blockEl.addEventListener('dragover', function (e) {
      // Only accept our own drag type.
      var types = e.dataTransfer && e.dataTransfer.types;
      if (!types || !Array.prototype.indexOf.call(types, 'text/x-pe-block') >= 0) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      blockEl.classList.add('is-drop-target');
    });
    blockEl.addEventListener('dragleave', function () {
      blockEl.classList.remove('is-drop-target');
    });
    blockEl.addEventListener('drop', function (e) {
      blockEl.classList.remove('is-drop-target');
      var raw;
      try { raw = e.dataTransfer.getData('text/x-pe-block'); } catch (er) { return; }
      if (!raw) return;
      var data;
      try { data = JSON.parse(raw); } catch (er) { return; }
      if (!data || data.sectionId !== sectionId) return;  // cross-section out of scope
      if (data.blockId === blockId) return;
      e.preventDefault();
      if (ctx.session.moveBlockBefore) {
        ctx.session.moveBlockBefore(sectionId, data.blockId, blockId);
      }
    });
  }

  /* V3.107 buildRichToolbar() retired in V3.120 — the per-paragraph
   * rich-text toolbar is replaced by the single global toolbar at the
   * top of the editor (see paper-equations.js _installGlobalToolbar).
   * Cmd+B/I/E keybinds still work via richTextKeydownHandler bound on
   * the body contenteditable. */

  /* Placeholder for kinds reserved for later phases. */
  /* Subheading block — a single-line heading in the section flow
   * (\subsection / \subsubsection). Toolbar carries a level toggle
   * (H2/H3); the body Y.Text is the heading text, rendered bold. */
  function renderSubheading(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');

    var attrs = yBlock.get('attrs');
    if (!attrs) {
      yBlock.doc.transact(function () { yBlock.set('attrs', new Y.Map()); }, 'init-sub-attrs');
      attrs = yBlock.get('attrs');
    }
    function level() { return attrs.get('level') === 3 ? 3 : 2; }

    var wrap = document.createElement('div');
    wrap.className = 'pe-block pe-block-subheading';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'subheading';
    wrap.dataset.level = String(level());

    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';

    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);

    var kindTag = document.createElement('span');
    kindTag.className = 'pe-section-kind';
    kindTag.textContent = 'Subheading';
    bar.appendChild(kindTag);

    /* Level toggle: H2 (subsection) / H3 (subsubsection). */
    var lvlWrap = document.createElement('div');
    lvlWrap.className = 'pe-mode-toggle';
    var l2 = document.createElement('button');
    l2.type = 'button'; l2.textContent = 'H2'; l2.title = 'Subsection';
    var l3 = document.createElement('button');
    l3.type = 'button'; l3.textContent = 'H3'; l3.title = 'Sub-subsection';
    function reflectLevel() {
      var lv = level();
      l2.classList.toggle('active', lv === 2);
      l3.classList.toggle('active', lv === 3);
      wrap.dataset.level = String(lv);
    }
    l2.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('level', 2); }, 'sub-level');
    });
    l3.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('level', 3); }, 'sub-level');
    });
    lvlWrap.appendChild(l2);
    lvlWrap.appendChild(l3);
    bar.appendChild(lvlWrap);

    /* Cross-reference label — anchor for [!sec:label]. Stored in attrs;
     * set on blur. */
    if (ctx.editable) {
      var refInput = document.createElement('input');
      refInput.type = 'text';
      refInput.className = 'pe-subheading-reflabel';
      refInput.placeholder = 'sub:label';
      refInput.title = 'Cross-reference label — reference this subheading with [!sec:label]';
      refInput.value = attrs.get('ref_label') || '';
      refInput.addEventListener('change', function () {
        var v = refInput.value.trim();
        yBlock.doc.transact(function () {
          if (v) attrs.set('ref_label', v); else attrs.delete('ref_label');
        }, 'sub-ref-label');
      });
      bar.appendChild(refInput);
    }

    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete subheading';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);
    wrap.appendChild(bar);

    /* Heading text — single-line contenteditable bound to body. Inline
     * math / formatting render via the paragraph contract so `\(x\)`,
     * **bold** etc. work in a heading too. */
    var headEl = document.createElement('div');
    headEl.className = 'pe-block-content pe-subheading-text';
    headEl.dataset.placeholder = 'Subheading title…';
    var unbind = ctx.bind.bindYTextToContentEditable(yBlock.get('body'), headEl, {
      readOnly: !ctx.editable,
      renderHtml: function (text) { return ctx.render.renderParagraphHtml(text); },
      onLocalChange: function () { ctx.onFocusBlock && ctx.onFocusBlock(blockId); },
    });
    headEl.addEventListener('focus', function () {
      if (ctx.onFocusBlock) ctx.onFocusBlock(blockId);
    });
    wrap.appendChild(headEl);

    var attrsObserver = function () { reflectLevel(); };
    attrs.observe(attrsObserver);
    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        try { unbind(); } catch (e) {}
        try { attrs.unobserve(attrsObserver); } catch (e) {}
      });
    }
    reflectLevel();
    return wrap;
  }

  /* E2 — visual-equation overlay: one <math-field> seeded from the
   * block's body Y.Text; Apply = a single transact clobber (the
   * bindYTextToContentEditable observer repaints KaTeX). Fidelity
   * guard: an untouched open/close (dirty=false) writes nothing. */
  function _openEqVisualOverlay(yBlock) {
    var existing = document.getElementById('pe-eqviz-overlay');
    if (existing) existing.remove();
    var original = yBlock.get('body').toString();
    var overlay = document.createElement('div');
    overlay.className = 'pe-eqviz-overlay';
    overlay.id = 'pe-eqviz-overlay';
    var card = document.createElement('div');
    card.className = 'pe-eqviz-card';
    var head = document.createElement('div');
    head.className = 'pe-eqviz-head';
    head.textContent = 'Edit equation';
    card.appendChild(head);
    var host = document.createElement('div');
    host.className = 'pe-eqviz-host';
    host.textContent = 'Loading the visual editor…';
    card.appendChild(host);
    var row = document.createElement('div');
    row.className = 'pe-eqviz-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn btn-sm'; cancel.textContent = 'Cancel';
    var apply = document.createElement('button');
    apply.type = 'button'; apply.className = 'btn btn-sm btn-primary'; apply.textContent = 'Apply';
    apply.disabled = true;
    row.appendChild(cancel);
    row.appendChild(apply);
    card.appendChild(row);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    var mf = null, dirty = false;
    function close() {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
    }
    function onKey(ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); close(); }
    }
    document.addEventListener('keydown', onKey, true);
    cancel.addEventListener('click', close);
    overlay.addEventListener('mousedown', function (ev) {
      if (ev.target === overlay) close();
    });
    apply.addEventListener('click', function () {
      if (mf && dirty) {
        var v = mf.getValue ? mf.getValue('latex') : mf.value;
        if (typeof v === 'string' && v !== original) {
          var body = yBlock.get('body');
          yBlock.doc.transact(function () {
            body.delete(0, body.length);
            body.insert(0, v);
          }, 'eq-visual');
        }
      }
      close();
    });
    window.ensureMathlive().then(function () {
      host.textContent = '';
      mf = document.createElement('math-field');
      mf.className = 'pe-mathfield';
      mf.value = original;
      mf.addEventListener('input', function () { dirty = true; apply.disabled = false; });
      /* V3.458 — snippet bar (accents / matrix / operators). Inserts
       * dispatch 'input', so Apply enables like any hand edit. */
      if (window.mathliveSnippetBar) host.appendChild(window.mathliveSnippetBar(mf));
      host.appendChild(mf);
      try { mf.focus(); } catch (e) {}
    }).catch(function (e) {
      host.textContent = 'Visual editor failed to load: ' + (e.message || e);
    });
  }

  /* Parse a list body (one item per line; leading spaces, 2 per level,
   * nest) into [{depth, text}], dropping blank lines. Shared shape with
   * the doc-view + exporter parsers. */
  function parseListItems(body) {
    var out = [];
    String(body || '').split('\n').forEach(function (line) {
      var m = line.match(/^(\s*)(.*)$/);
      var lead = m[1].replace(/\t/g, '  ');
      var text = m[2].replace(/\s+$/, '');
      if (!text) return;
      out.push({ depth: Math.min(3, Math.floor(lead.length / 2)), text: text });
    });
    return out;
  }
  /* Render list items → nested <ul>/<ol> HTML (each item's text through
   * the paragraph contract for inline cites/math/formatting). */
  function listItemsToHtml(items, listType, renderHtml) {
    var tag = listType === 'number' ? 'ol' : 'ul';
    var html = '<' + tag + ' class="pdv-list">';
    var depth = 0;
    items.forEach(function (it) {
      while (depth < it.depth) { html += '<' + tag + ' class="pdv-list">'; depth++; }
      while (depth > it.depth) { html += '</' + tag + '>'; depth--; }
      html += '<li>' + renderHtml(it.text) + '</li>';
    });
    while (depth-- > 0) html += '</' + tag + '>';
    html += '</' + tag + '>';
    return html;
  }

  /* List block — itemize / enumerate. Body Y.Text = one item per line;
   * leading spaces nest. Toolbar carries a Bullet/Numbered toggle. The
   * bound contenteditable shows raw lines while focused (edit) and the
   * rendered list on blur (via the renderHtml callback). */
  function renderList(yBlock, ctx) {
    var Y = ctx.Y;
    var blockId = yBlock.get('id');

    var attrs = yBlock.get('attrs');
    if (!attrs) {
      yBlock.doc.transact(function () { yBlock.set('attrs', new Y.Map()); }, 'init-list-attrs');
      attrs = yBlock.get('attrs');
    }
    function listType() { return attrs.get('list_type') === 'number' ? 'number' : 'bullet'; }

    var wrap = document.createElement('div');
    wrap.className = 'pe-block pe-block-list';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = 'list';

    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';

    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.title = 'Drag to reorder';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    bar.appendChild(buildReorderControls(yBlock, ctx));
    wireDragHandle(handle, wrap, yBlock, ctx);

    var kindTag = document.createElement('span');
    kindTag.className = 'pe-section-kind';
    kindTag.textContent = 'List';
    bar.appendChild(kindTag);

    var typeWrap = document.createElement('div');
    typeWrap.className = 'pe-mode-toggle';
    var bulletBtn = document.createElement('button');
    bulletBtn.type = 'button'; bulletBtn.textContent = '• Bulleted'; bulletBtn.title = 'itemize';
    var numBtn = document.createElement('button');
    numBtn.type = 'button'; numBtn.textContent = '1. Numbered'; numBtn.title = 'enumerate';
    function reflectType() {
      var t = listType();
      bulletBtn.classList.toggle('active', t === 'bullet');
      numBtn.classList.toggle('active', t === 'number');
      wrap.dataset.listType = t;
      if (document.activeElement !== bodyEl) rerenderBody();
    }
    bulletBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('list_type', 'bullet'); }, 'list-type');
    });
    numBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      yBlock.doc.transact(function () { attrs.set('list_type', 'number'); }, 'list-type');
    });
    typeWrap.appendChild(bulletBtn);
    typeWrap.appendChild(numBtn);
    bar.appendChild(typeWrap);

    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.title = 'Delete list';
    ICON.label(delBtn, 'x-mark');
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);
    wrap.appendChild(bar);

    var bodyEl = document.createElement('div');
    bodyEl.className = 'pe-block-content pe-list-body';
    bodyEl.dataset.placeholder = 'One item per line. Indent two spaces to nest.';
    function rerenderBody() {
      if (document.activeElement === bodyEl) return;
      var v = yBlock.get('body').toString();
      bodyEl.innerHTML = v ? listItemsToHtml(parseListItems(v), listType(), ctx.render.renderParagraphHtml) : '';
      bodyEl.dataset.empty = v ? 'false' : 'true';
    }
    var unbind = ctx.bind.bindYTextToContentEditable(yBlock.get('body'), bodyEl, {
      readOnly: !ctx.editable,
      renderHtml: function (text) {
        return text ? listItemsToHtml(parseListItems(text), listType(), ctx.render.renderParagraphHtml) : '';
      },
      onLocalChange: function () { ctx.onFocusBlock && ctx.onFocusBlock(blockId); },
    });
    bodyEl.addEventListener('focus', function () {
      if (ctx.onFocusBlock) ctx.onFocusBlock(blockId);
    });
    wrap.appendChild(bodyEl);

    var attrsObserver = function () { reflectType(); };
    attrs.observe(attrsObserver);
    if (ctx.registerSubscription) {
      ctx.registerSubscription(yBlock, function () {
        try { unbind(); } catch (e) {}
        try { attrs.unobserve(attrsObserver); } catch (e) {}
      });
    }
    reflectType();
    return wrap;
  }

  function renderUnsupported(yBlock, ctx, kindLabel) {
    var blockId = yBlock.get('id');
    var wrap = document.createElement('div');
    wrap.className = 'pe-block';
    wrap.dataset.blockId = blockId;
    wrap.dataset.kind = yBlock.get('kind');

    var bar = document.createElement('div');
    bar.className = 'pe-block-toolbar';
    var handle = document.createElement('span');
    handle.className = 'pe-block-handle';
    handle.textContent = '⋮⋮';
    bar.appendChild(handle);
    var tag = document.createElement('span');
    tag.className = 'pe-section-kind';
    tag.textContent = kindLabel;
    bar.appendChild(tag);

    var actions = document.createElement('div');
    actions.className = 'pe-block-actions';
    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    ICON.label(delBtn, 'x-mark');
    delBtn.title = 'Delete block';
    delBtn.addEventListener('click', function () {
      if (!ctx.editable) return;
      ctx.onDelete(blockId);
    });
    if (!ctx.editable) delBtn.disabled = true;
    actions.appendChild(delBtn);
    bar.appendChild(actions);
    wrap.appendChild(bar);

    var msg = document.createElement('div');
    msg.className = 'pe-unsupported';
    msg.textContent = kindLabel + ' blocks ship in a later phase. The block is preserved on save but cannot be edited here yet.';
    wrap.appendChild(msg);
    return wrap;
  }

  function nextStatus(s) {
    var order = ['draft', 'needs-review', 'complete'];
    var i = order.indexOf(s);
    return order[(i + 1) % order.length];
  }
  function labelForStatus(s) {
    return ({ 'draft': 'Draft', 'needs-review': 'Needs review', 'complete': 'Complete' })[s] || 'Draft';
  }

  window.PaperBlocks = {
    renderYBlock: renderYBlock,
    nextStatus: nextStatus,
    labelForStatus: labelForStatus,
  };
})();
