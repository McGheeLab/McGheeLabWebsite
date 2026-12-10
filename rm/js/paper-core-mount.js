/* paper-core-mount.js — V4.129 — a paper's sections drawn into a page, and kept drawn as the paper changes.
 *
 * Plan: CodeLog/ClaudesPlan/V4.129_paper_core_mount.md (phase 5 of the paper program, slice 6).
 *
 *   var M = PaperCoreMount.create(session, bind, render, host);
 *   var all = M.mountSections(container)    every section of the paper, in order, with the appendix divider
 *   all.update()                            draw what changed (the list of sections is observed, so a page calls
 *                                           this only for a change the paper does not hold, such as a filter)
 *   all.update({ rebuild: true })           draw everything again (a filter or the citation style changed)
 *   all.unmount()                           release everything (listeners, observers, bindings, timers)
 *   var one = M.mountSection(secMap)        one section: { el, unmount() }
 *   var b = M.mountBlock(blockId, opts)     V4.134: one block on its own, found again by its id when it is moved,
 *                                           reported when it leaves the paper: { el, where(), gone(), unmount() }
 *   M.findBlock(blockId)                    V4.134: { secMap, blockMap, index, paragraph } or null
 *
 * Kept up to date by the paper itself: a section's list of blocks (only blocks added or removed are drawn, a block
 * keeps its element), a section's status (its head is drawn again; its blocks too only when it is completed or
 * reopened), a table's cells (that table only). The paragraph being written keeps its element, its focus and its
 * caret through all of it (audit C1: any change used to redraw the whole paper).
 *
 * host (all optional):
 *   icon(el, name, text)                      an icon and its label (ICON.label on the RM page)
 *   canSendBack() → bool                      may this person mark a section "needs revision" (lead author, PI)
 *   onFocusBlock(blockId)                     the writer moved into a block (the RM page's comments pane follows)
 *   onSectionLabel(secId, label)              a section's label changed (the RM page's outline)
 *   onSectionChanged(secMap)                  a section's status or appendix mark changed (the RM page redraws its
 *                                             outline and the appendix control)
 *   addSection()                              "+ Add a section" in an empty paper
 *   insertFromPanel(kind, sectionId, idx, anchor) → bool
 *                                             an equation, figure or table placed from the page's side panel, or
 *                                             'reagent' (Methods); false when the page has no panel for it
 *   comments                                  the paper's comments core (paper-core-comments.js, V4.130): each block's
 *                                             count, thread and highlights
 *   pickers                                   the paper's pickers core (paper-core-pickers.js, V4.131): the right-click
 *                                             menu on a paragraph or caption
 *   decorateBlock(el, blockMap, ctx)          V4.134: a block was drawn; the host may add to it (ctx.solo: drawn by
 *                                             mountBlock, away from its section)
 *   openNoteLink(link, event) → bool          V4.164: a note of the lab notebook was clicked (a section's note link, or
 *                                             the tag on a block the notebook keeps); true when the host opened it
 *                                             (the notebook goes to the note); else the link opens it in a new tab
 *
 * V4.164 — the lab notebook's part (CodeLog/ClaudesPlan/V4.164_manuscript_sockets.md): each section's head lists the
 * notes linked at it (session.getNoteLinks, the paper's meta map, observed here), and a figure, equation or table the
 * notebook keeps (attrs.sis_src) carries a tag that says so.
 *
 * Blocks are drawn by rm/js/paper-blocks.js with a context of their own: the section's, plus `session`, `bind` and
 * `render`, their own `registerSubscription` (released when the block goes) and `requestRender` (that block only).
 *
 * Moved from rm/js/paper-editor.js: renderSection (now buildHead and buildBody), the block inserter and its menu,
 * the final-form decoration, the appendix divider. New in V4.129: the keyed updates below.
 */
(function (root) {
  'use strict';

  function create(session, bind, render, host) {
    host = host || {};
    var state = session.state;
    var insertBlockAt = session.insertBlockAt, moveSection = session.moveSection, deleteSection = session.deleteSection,
      _setSectionStatus = session._setSectionStatus, deleteBlock = session.deleteBlock,
      getNumberedFigures = session.getNumberedFigures, getNumberedTables = session.getNumberedTables,
      getNumberedEquations = session.getNumberedEquations;
    var bindYTextToContentEditable = bind.bindYTextToContentEditable;
    var _openMenu = null;   // the block inserter's menu, while open

    function icon(el, name, text) {
      if (host.icon) return host.icon(el, name, text);
      el.textContent = (text || '').trim();
    }
    function updateOutlineLabel(secId, label) { if (host.onSectionLabel) host.onSectionLabel(secId, label); }

    /* V3.369 — manuscript numbering for a completed section's blocks.
     * The per-block number badges live in the (hidden) block toolbars, so
     * final form re-labels in place: the figure/table "Caption" label
     * becomes "Figure N." / "Table N.", and numbered display equations
     * get a right-aligned (N). Numbers come from the document-order
     * walkers, so they match the rest of the manuscript. */
    function _decorateFinalBlock(blockEl, blockMap) {
      if (!blockEl || !blockMap) return;
      try {
        var kind = blockMap.get('kind');
        var blockId = blockMap.get('id');
        if (kind === 'figure') {
          var fig = getNumberedFigures().find(function (f) { return f.blockId === blockId; });
          var figLbl = blockEl.querySelector('.pe-figure-caption-label');
          if (figLbl) figLbl.textContent = fig ? 'Figure ' + fig.num + '.' : 'Figure.';
        } else if (kind === 'table') {
          var tab = getNumberedTables().find(function (t) { return t.blockId === blockId; });
          var tabLbl = blockEl.querySelector('.pe-table-caption-label');
          if (tabLbl) tabLbl.textContent = tab ? 'Table ' + tab.num + '.' : 'Table.';
        } else if (kind === 'equation') {
          var eq = getNumberedEquations().find(function (e) { return e.blockId === blockId; });
          var had = blockEl.querySelector(':scope > .pe-final-eqnum');   // V4.129 — decorated again when numbers move
          if (had) had.remove();
          if (eq) {
            var num = document.createElement('span');
            num.className = 'pe-final-eqnum';
            num.textContent = '(' + eq.num + ')';
            blockEl.appendChild(num);
          }
        }
      } catch (e) { /* decoration is cosmetic — never break render */ }
    }

    /* V3.456 — the appendix boundary: index of the FIRST appendix-flagged
     * section. Export emits \appendix once before it and the doc view
     * flips to A/B/C numbering there — both one-way — so a single divider
     * is the honest UI for the existing model. */
    function _appendixBoundaryIdx(sections) {
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].get('appendix')) return i;
      }
      return -1;
    }

    /* Place (or clear) the divider: exactly ONE section keeps the
     * `appendix` flag — the boundary. Also normalizes legacy multi-flag
     * docs (harmless before: consumers stop reading flags after the
     * first). targetIdx null/out-of-range clears all flags. */
    function _setAppendixBoundary(targetIdx) {
      if (!state.editable || !state.conn) return;
      var sections = state.sectionsArr.toArray();
      if (typeof targetIdx !== 'number' || targetIdx < 0 || targetIdx >= sections.length) {
        targetIdx = -1;
      }
      state.conn.yDoc.transact(function () {
        sections.forEach(function (secMap, i) {
          if (i === targetIdx) secMap.set('appendix', true);
          else if (secMap.get('appendix')) secMap.delete('appendix');
        });
      }, 'appendix-divider');
    }

    function _renderAppendixDivider(idx, total) {
      var bar = document.createElement('div');
      bar.className = 'pe-appendix-divider';
      var label = document.createElement('span');
      label.className = 'pe-appendix-divider-label';
      label.textContent = '§ Appendices start here';
      label.title = 'Sections below compile after \\appendix and number as Appendix A, B, C in the document view. ' +
        'Moving a section across this divider moves it in or out of the appendices.';
      bar.appendChild(label);
      if (state.editable) {
        var ctrls = document.createElement('span');
        ctrls.className = 'pe-appendix-divider-ctrls';
        var up = document.createElement('button');
        up.type = 'button';
        icon(up, 'chevron-up');
        up.title = 'Move the divider up — the section above becomes an appendix';
        up.disabled = idx <= 0;
        up.addEventListener('click', function () { _setAppendixBoundary(idx - 1); });
        ctrls.appendChild(up);
        var down = document.createElement('button');
        down.type = 'button';
        icon(down, 'chevron-down');
        down.title = (idx + 1 < total)
          ? 'Move the divider down — the section below it leaves the appendices'
          : 'Move the divider past the last section — removes it';
        down.addEventListener('click', function () {
          _setAppendixBoundary(idx + 1 < total ? idx + 1 : null);
        });
        ctrls.appendChild(down);
        var clear = document.createElement('button');
        clear.type = 'button';
        icon(clear, 'x-mark');
        clear.title = 'Remove the divider — all sections return to normal numbering';
        clear.addEventListener('click', function () { _setAppendixBoundary(null); });
        ctrls.appendChild(clear);
        bar.appendChild(ctrls);
      }
      return bar;
    }

    /* The section's head: the element's class and data, the header (label, kind, word count, reference label,
     * actions) and the banners, drawn into a fresh element that the caller takes them from. Moved from the editor's
     * renderSection; its label binding is released with the head (V4.129: it never was, and each redraw of the paper
     * left one behind). */
    function buildHead(m) {
      var secMap = m.secMap;
      var schemas = window.PaperSchemas;
      var wrap = document.createElement('section');
      wrap.className = 'pe-section';
      var secId = secMap.get('id');
      wrap.dataset.sectionId = secId;
      /* V3.334 — expose the section kind on the DOM so the Writing Guide
       * tab can resolve the focused section's kind from the focused
       * contenteditable via closest('.pe-section'). */
      wrap.dataset.sectionKind = secMap.get('kind') || 'custom';

      /* V3.369 — completed sections lock out and render in final document
       * form: every block read-only in prose view (citations resolved via
       * the journal style, KaTeX, cross-refs), edit chrome hidden,
       * manuscript CSS. Derived from `completed_at` on the section map. */
      var sectionLocked = !!secMap.get('completed_at');
      if (sectionLocked) {
        wrap.classList.add('pe-section-final');
        wrap.dataset.completed = '1';
      }

      var header = document.createElement('div');
      header.className = 'pe-section-header';

      /* S-β — submission-document sections never render in the manuscript;
       * they compile as separate PDFs from the Export page. */
      var SUBMISSION_KINDS = { cover_letter: 1, suggested_reviewers: 1, rebuttal: 1 };
      if (SUBMISSION_KINDS[secMap.get('kind')]) {
        wrap.classList.add('pe-section-submission');
        var subBanner = document.createElement('div');
        subBanner.className = 'pe-submission-banner';
        icon(subBanner, 'inbox-arrow-down', ' Not part of the manuscript — compiles as a separate PDF (Export page → Submission documents).');
        wrap.appendChild(subBanner);
      }

      /* Section label — bound to a Y.Text. */
      var labelEl = document.createElement('div');
      labelEl.className = 'pe-section-label';
      labelEl.contentEditable = (state.editable && !sectionLocked) ? 'true' : 'false';
      var labelY = secMap.get('label');
      if (labelY instanceof state.Y.Text) {
        m.headSubs.push(bindYTextToContentEditable(labelY, labelEl, {
          readOnly: !state.editable || sectionLocked,
          onLocalChange: function () {
            // Mirror to outline label without re-rendering everything.
            updateOutlineLabel(secId, labelY.toString());
          },
          onRemoteChange: function () { updateOutlineLabel(secId, labelY.toString()); },
        }));
      } else {
        labelEl.textContent = String(labelY || '');
      }
      header.appendChild(labelEl);

      var kindTag = document.createElement('span');
      kindTag.className = 'pe-section-kind';
      kindTag.textContent = secMap.get('kind');
      header.appendChild(kindTag);

      /* V3.346 — live word-count badge (red when over the section kind's
       * advisory maxWords). Filled by _updateSectionWordBadges. */
      var wordsTag = document.createElement('span');
      wordsTag.className = 'pe-section-words';
      header.appendChild(wordsTag);

      /* Cross-reference label — the anchor a [!sec:label] token points at.
       * Scalar on the section map; set on blur so it doesn't re-render
       * mid-type (secMap.observe re-renders). */
      if (state.editable && !sectionLocked) {
        var refInput = document.createElement('input');
        refInput.type = 'text';
        refInput.className = 'pe-section-reflabel';
        refInput.placeholder = 'sec:label';
        refInput.title = 'Cross-reference label — reference this section elsewhere with [!sec:label]';
        refInput.value = secMap.get('ref_label') || '';
        m.refInput = refInput;
        refInput.addEventListener('change', function () {
          var v = refInput.value.trim();
          state.conn.yDoc.transact(function () {
            if (v) secMap.set('ref_label', v); else secMap.delete('ref_label');
          }, 'section-ref-label');
        });
        header.appendChild(refInput);
      }

      if (state.editable) {
        var actions = document.createElement('div');
        actions.className = 'pe-section-actions';
        actions.appendChild(mkIconBtn('▲', 'Move section up',   function () { moveSection(secId, -1); }));
        actions.appendChild(mkIconBtn('▼', 'Move section down', function () { moveSection(secId,  1); }));
        /* V3.456 — the per-section "§ Appendix" toggle is gone (header
         * clutter). Appendices are now marked by ONE movable divider bar
         * rendered between sections in renderMain; the model is unchanged
         * (first `appendix`-flagged section opens the zone — export and
         * doc view already read it that way). */
        /* V3.455 — section STATUS pill (was a "✓ Complete" action button
         * that read as an already-done state). Shows where the section IS:
         * amber "✎ Editing section" (draft) / green "✓ Completed section"
         * (locked, final form) / red "⚑ Needs revision" (unlocked, sent
         * back by the lead author or PI). Click advances: editing →
         * completed; needs-revision → completed (revision addressed);
         * completed → reopened for editing. Delete still requires the
         * unlocked state (a completed section shouldn't vanish on a
         * stray click). */
        var secStatus = String(secMap.get('status') || 'draft');
        if (secStatus !== 'complete' && sectionLocked) secStatus = 'complete';   // legacy: completed_at set, status stale
        var statusPill = document.createElement('button');
        statusPill.type = 'button';
        if (secStatus === 'complete') {
          statusPill.className = 'pe-section-status-pill pe-section-status-complete';
          icon(statusPill, 'check', ' Completed section');
          statusPill.title = 'This section is complete (locked, final form). Click to reopen it for editing.';
          statusPill.addEventListener('click', function () { _setSectionStatus(secId, 'draft'); });
        } else if (secStatus === 'needs-review') {
          statusPill.className = 'pe-section-status-pill pe-section-status-revision';
          var _rBy = secMap.get('revision_by') || '';
          var _rWhen = String(secMap.get('revision_at') || '').slice(0, 10);
          icon(statusPill, 'flag', ' Needs revision');
          statusPill.title = 'Sent back for revision' + (_rBy ? ' by ' + _rBy : '') +
            (_rWhen ? ' on ' + _rWhen : '') + '. Edit the section, then click to mark it complete.';
          statusPill.addEventListener('click', function () { _setSectionStatus(secId, 'complete'); });
        } else {
          statusPill.className = 'pe-section-status-pill pe-section-status-editing';
          icon(statusPill, 'pencil', ' Editing section');
          statusPill.title = 'This section is being edited. Click to mark it complete — locks it and shows the final document form.';
          statusPill.addEventListener('click', function () { _setSectionStatus(secId, 'complete'); });
        }
        actions.appendChild(statusPill);
        /* ⚑ send-back — lead author / PI only. */
        if (secStatus !== 'needs-review' &&
            host.canSendBack && host.canSendBack()) {
          var flagBtn = document.createElement('button');
          flagBtn.type = 'button';
          flagBtn.className = 'pe-section-flag-btn';
          icon(flagBtn, 'flag');
          flagBtn.title = 'Mark as "Needs revision" — sends the section back for editing (lead author / PI)';
          flagBtn.addEventListener('click', function () { _setSectionStatus(secId, 'needs-review'); });
          actions.appendChild(flagBtn);
        }
        if (!sectionLocked) {
          actions.appendChild(mkIconBtn('✕', 'Delete section', function () { deleteSection(secId); }));
        }
        header.appendChild(actions);
      }
      wrap.appendChild(header);

      /* V4.164 — the notes of the lab notebook linked at this section, drawn again when the paper's links change */
      var notesEl = document.createElement('div');
      notesEl.className = 'pe-section-notes';
      m.notesEl = notesEl;
      drawNoteLinks(m);
      wrap.appendChild(notesEl);
      var metaY = state.paperMap && state.paperMap.get('meta');
      if (metaY && typeof metaY.observe === 'function') {
        var onMeta = function (ev) {
          var hit = false;
          ev.keysChanged.forEach(function (k) { if (String(k).indexOf('sisnote:') === 0) hit = true; });
          if (hit) drawNoteLinks(m);
        };
        metaY.observe(onMeta);
        m.headSubs.push(function () { metaY.unobserve(onMeta); });
      }

      /* V3.369 — completion banner. */
      if (sectionLocked) {
        var finalBanner = document.createElement('div');
        finalBanner.className = 'pe-final-banner';
        var _cBy = secMap.get('completed_by') || '';
        var _cWhen = String(secMap.get('completed_at') || '').slice(0, 10);
        icon(finalBanner, 'lock-closed', ' Final form — completed' +
          (_cBy ? ' by ' + _cBy : '') + (_cWhen ? ' · ' + _cWhen : '') +
          (state.editable ? '. Click the green status pill to reopen.' : '.'));
        wrap.appendChild(finalBanner);
      } else if (String(secMap.get('status') || '') === 'needs-review') {
        /* V3.455 — send-back banner (visible to read-only viewers too). */
        var revBanner = document.createElement('div');
        revBanner.className = 'pe-revision-banner';
        var _rvBy = secMap.get('revision_by') || '';
        var _rvWhen = String(secMap.get('revision_at') || '').slice(0, 10);
        revBanner.textContent = '⚑ Needs revision' +
          (_rvBy ? ' — sent back by ' + _rvBy : '') + (_rvWhen ? ' · ' + _rvWhen : '');
        wrap.appendChild(revBanner);
      }

      /* V3.494 — the per-section PDF upload slot is RETIRED. Final grant PDFs
       * now live on the Grant Docs page (paperExports.grantDocs), not on the
       * manuscript section Y.Map. A legacy `uploaded_file` on an old doc still
       * shows its link through the doc view and the export bundle; the editor's
       * old upload slot is gone (V4.136).
       * See CodeLog/ClaudesPlan/V3.490_import_engine_grant_docs.md. */

      return wrap;
    }

    /* V4.164 — a note of the lab notebook: the Lab Notebook page opens it (in the reader's own notebook) */
    function noteHref(docId) { return '/rm/pages/notebook.html?notebook=scientia&note=' + encodeURIComponent(docId || ''); }
    function openNote(link, e) {
      if (host.openNoteLink) { try { if (host.openNoteLink(link, e) === true) { e.preventDefault(); return; } } catch (x) { console.error(x); } }
    }
    function whose(name) { return name ? name + '\u2019s lab notebook' : 'the lab notebook'; }
    function drawNoteLinks(m) {
      var el = m.notesEl;
      if (!el) return;
      var links = session.getNoteLinks ? session.getNoteLinks(m.secMap.get('id')) : [];
      el.innerHTML = '';
      el.hidden = !links.length;
      if (!links.length) return;
      var k = document.createElement('span');
      k.className = 'pe-section-notes-k';
      icon(k, 'book-open', ' Notes');
      el.appendChild(k);
      links.forEach(function (L) {
        var a = document.createElement('a');
        a.className = 'pe-note-link';
        a.href = noteHref(L.docId);
        a.target = '_blank';
        a.rel = 'noopener';
        a.dataset.note = L.docId || '';
        a.textContent = L.title || 'A note';
        a.title = 'A note in ' + whose(L.byName) + ', linked to this section: opens it in a new tab';
        a.addEventListener('click', function (e) { openNote(L, e); });
        el.appendChild(a);
      });
    }
    /* V4.164 — a figure, equation or table the lab notebook keeps: it follows the component there, so the tag says
     * where it comes from, and opens that note */
    function _decorateMirror(el, blockMap) {
      var a = blockMap && blockMap.get('attrs');
      var src = a && typeof a.get === 'function' ? a.get('sis_src') : '';
      if (!src || !el) return;
      var kind = blockMap.get('kind') || 'block';
      var tag = document.createElement('a');
      tag.className = 'pe-mirror-tag';
      tag.href = noteHref(a.get('sis_doc'));
      tag.target = '_blank';
      tag.rel = 'noopener';
      tag.textContent = 'Lab notebook';
      tag.title = 'This ' + kind + ' is kept by ' + whose(a.get('sis_by_name')) + ': it follows the component there, and a change made to it here is replaced by the next change there. Opens the note in a new tab.';
      tag.addEventListener('click', function (e) { openNote({ docId: a.get('sis_doc') || '', blockId: src, kind: kind }, e); });
      var bar = el.querySelector('.pe-block-toolbar');
      if (bar) bar.appendChild(tag); else el.insertBefore(tag, el.firstChild);
    }

    /* The section's blocks: the context each is drawn with, then the blocks themselves (updateBlocks), then what keeps
     * them up to date. Moved from the editor's renderSection; the loop that drew every block is updateBlocks now. */
    /* The context a section gives its blocks. V4.134: also one block on its own (mountBlock), with opts:
     *   mode            the paragraph's first view, 'skeleton' (its outline) or 'body' (its prose)
     *   onModeChange(m) the writer switched it */
    function sectionCtx(m, opts) {
      var secMap = m.secMap;
      var secId = secMap.get('id');
      var sectionLocked = m.locked;
      var ctx = {
        Y: state.Y,
        paperId: state.paperId,
        /* V3.125 — sectionId on ctx so block-side reorder controls can
         * call moveBlockUp/Down without re-walking sectionsArr. */
        sectionId: secId,
        /* V3.369 — a completed section renders every block read-only (the
         * blocks' readOnly path IS the final-form renderer: resolved
         * citations, KaTeX, cross-ref chips) and always in prose view. */
        editable: state.editable && !sectionLocked,
        viewFilter: sectionLocked ? 'body' : state.viewFilter,
        onDelete: function (blockId) { deleteBlock(secId, blockId); },
        onFocusBlock: function (blockId) {
          session.focusBlock(blockId);
          /* V3.219 — keep the comments pane scoped to the currently
           * focused paragraph so all of that paragraph's comments show
           * by default as the writer moves through the document. No-op
           * when the pane is closed or already targeting this block. */
          if (host.onFocusBlock) host.onFocusBlock(blockId);
        },
        on: session.on,   // V4.127 — the session's events
        /* V4.129 — the paper's session and the two cores, so a block needs nothing from the page that draws it */
        session: session,
        bind: bind,
        render: render,
        /* registerSubscription and requestRender are each block's own (blockCtx below) */
        comments: host.comments || null,   // V4.130 — the paper's comments core: each block's count, thread, highlights
        pickers: host.pickers || null,     // V4.131 — the paper's pickers core: the right-click menu on a paragraph
        getPresenceForBlock: session.presenceFor,
        /* V3.217 — soft per-block lock. The first presence record with
         * `focusBlockId === blockId` (deterministic tie-break by lowest
         * uid) holds the lock. Returns the holder's full presence record
         * (with `isSelf` flag) so the block UI can render either a "You
         * are editing" self-badge or a "Locked by <name>" badge that
         * also disables the contenteditable for non-holders. The 30s
         * presence-stale check in paper-yjs.js already auto-clears locks
         * held by disconnected users. */
        getLockHolderForBlock: session.lockHolder,
        releaseLock: session.releaseLock,
        /* V3.217 — read self's current `focusBlockId` so blur/idle handlers
         * can avoid stomping on a lock acquired on a different block. */
        getSelfFocusBlockId: session.selfFocusBlockId,
      };
      if (opts) {
        ctx.solo = true;   // V4.134 — drawn away from its section (host.decorateBlock can tell)
        if (opts.mode === 'skeleton' || opts.mode === 'body') ctx.initialMode = opts.mode;
        if (opts.onModeChange) ctx.onModeChange = opts.onModeChange;
      }
      return ctx;
    }
    function buildBody(m) {
      var secMap = m.secMap;
      var sectionLocked = m.locked;
      /* Render each block. */
      m.ctx = sectionCtx(m);
      m.childrenArr = secMap.get('children');
      updateBlocks(m);

      /* Re-render this section's blocks if children array changes. */
      var childrenObserver = function (event, transaction) {
        // Avoid a feedback loop with our own additions; the structural change
        // observer at sectionsArr level ALSO fires for nested changes via
        // observeDeep. We only care about the first event level.
        if (event.target === m.childrenArr) {
          updateBlocks(m);   // V4.129 — this section's blocks only, each kept by its map (was: the whole paper)
        }
      };
      m.childrenArr.observe(childrenObserver);
      m.subs.push(function () { m.childrenArr.unobserve(childrenObserver); });
      /* V3.369 — the sectionsArr observer is shallow, so a completion
       * toggle (a scalar set on THIS map) never reaches it. Observe the
       * section map itself so both the local toggle and remote
       * collaborators' toggles re-render this section. */
      var secMetaObserver = function (event) { sectionChanged(m, event); };
      secMap.observe(secMetaObserver);
      m.subs.push(function () { secMap.unobserve(secMetaObserver); });
      /* V4.129 — a completed section shows "Figure N." and "(N)" in its blocks; numbers move when blocks are added or
       * moved elsewhere in the paper, which used to redraw everything. */
      if (sectionLocked) {
        m.subs.push(session.on('paper-equations-changed', function () {
          m.entries.forEach(function (entry) { _decorateFinalBlock(entry.el, entry.blockMap); });
        }));
      }
    }

    /* V3.125 — inline block inserter. Renders a small "+ Add" button;
     * clicking opens a small popover menu of block kinds. Picking a kind
     * calls insertBlockAt(sectionId, idx, kind) and (for figure/table)
     * also opens the side panel on the matching tab. */
    function _buildBlockInserter(sectionId, secMap, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pe-block-inserter';
      btn.title = 'Add a block here';
      btn.textContent = '+ Add';
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        _openBlockInserterMenu(btn, sectionId, secMap, idx);
      });
      return btn;
    }

    function _openBlockInserterMenu(anchorBtn, sectionId, secMap, idx) {
      if (_openMenu) _openMenu.remove();   // V4.129 — one open at a time, kept here (was found by page id)

      var menu = document.createElement('div');
      menu.className = 'pe-block-inserter-menu';
      _openMenu = menu;

      var sectionKind = secMap.get('kind');
      var secStyle = window.PaperSchemas.styleFor({
        kind: sectionKind,
        style_overrides: {},
      });
      var allowFigures = !secStyle || secStyle.allowFigures !== false;
      var allowSubsections = !secStyle || secStyle.allowSubsections !== false;

      function mkItem(label, onClick, disabled) {
        var item = document.createElement('button');
        item.type = 'button';
        item.className = 'pe-block-inserter-item';
        if (disabled) item.classList.add('disabled');
        item.textContent = label;
        if (!disabled) item.addEventListener('click', function () {
          menu.remove();
          onClick();
        });
        return item;
      }

      menu.appendChild(mkItem('Paragraph', function () {
        insertBlockAt(sectionId, idx, 'paragraph');
      }));
      /* Subheading — a \subsection heading in the section flow. Gated by
       * the section style (abstract/keywords/references disallow them). */
      menu.appendChild(mkItem('Subheading', function () {
        insertBlockAt(sectionId, idx, 'subheading');
      }, !allowSubsections));
      /* List — itemize / enumerate block. */
      menu.appendChild(mkItem('List', function () {
        insertBlockAt(sectionId, idx, 'list');
      }));
      /* V3.132 — Equation / Figure / Table options now open a panel-side
       * picker rather than directly creating an in-doc block. The picker
       * lists items already authored in the panel (and a "+ New …" row).
       * All authoring happens in the side panel; the doc only carries
       * placement. */
      /* V4.129 — equations, figures and tables are authored in the page's side panel and placed from it; the host
       * opens the panel's picker (insertFromPanel returns false when it has none, and the block is added empty). The
       * Methods section's reagent and equipment item is the page's own. */
      function fromPanel(kind) {
        if (host.insertFromPanel && host.insertFromPanel(kind, sectionId, idx, anchorBtn)) return;
        insertBlockAt(sectionId, idx, kind);
      }
      menu.appendChild(mkItem('Equation', function () { fromPanel('equation'); }));
      menu.appendChild(mkItem('Figure', function () { fromPanel('figure'); }, !allowFigures));
      menu.appendChild(mkItem('Table', function () { fromPanel('table'); }));
      if (sectionKind === 'methods' && host.insertFromPanel) {
        menu.appendChild(mkItem('Reagent / equipment', function () {
          host.insertFromPanel('reagent', sectionId, idx, anchorBtn);
        }));
      }

      /* Position the menu below the anchor button. */
      var rect = anchorBtn.getBoundingClientRect();
      menu.style.left = rect.left + 'px';
      menu.style.top = (rect.bottom + 2) + 'px';
      document.body.appendChild(menu);

      /* Click-outside dismiss. */
      var dismiss = function (ev) {
        if (!menu.contains(ev.target) && ev.target !== anchorBtn) {
          menu.remove();
          if (_openMenu === menu) _openMenu = null;
          document.removeEventListener('mousedown', dismiss, true);
        }
      };
      setTimeout(function () {
        document.addEventListener('mousedown', dismiss, true);
      }, 0);
    }

    function mkIconBtn(label, title, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pe-icon-btn';
      b.title = title;
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    }

    /* ── V4.129 (audit C1): keyed updates ── */

    /* Keep the writer where they are. Nodes that stay in place keep their focus; if the one being written in has to
     * move, or is drawn again, its focus and selection (in source characters) are put back. */
    function holdFocus(container) {
      var el = document.activeElement;
      if (!el || !container.contains(el) || !el.isContentEditable) return function () {};
      var sel = null;
      try { sel = bind.readRangeCharOffsets(el); } catch (e) { sel = null; }
      return function () {
        if (document.activeElement === el || !el.isConnected) return;
        el.focus();
        if (sel) { try { bind.setRangeCharOffsets(el, sel.start, sel.end); } catch (e) { /* the browser's caret */ } }
      };
    }

    /* A block's own context: the section's, with its own subscriptions and its own redraw. */
    function blockCtx(m, entry) {
      var c = {};
      for (var k in m.ctx) c[k] = m.ctx[k];
      c.registerSubscription = function (yMap, unobserve) { entry.subs.push(unobserve); };
      c.requestRender = function () { redrawBlock(m, entry); };
      return c;
    }
    function drawBlock(m, entry) {
      entry.subs = [];
      entry.drawing = true;
      try {
        entry.el = window.PaperBlocks.renderYBlock(entry.blockMap, blockCtx(m, entry));
        if (m.locked) _decorateFinalBlock(entry.el, entry.blockMap);
        _decorateMirror(entry.el, entry.blockMap);   // V4.164
        /* V4.134 — the host adds to a block it draws (the lab notebook: the notes it is on, Break out) */
        if (host.decorateBlock) { try { host.decorateBlock(entry.el, entry.blockMap, m.ctx); } catch (e) { console.error(e); } }
      } finally { entry.drawing = false; }
      return entry.el;
    }
    function releaseBlock(entry) {
      entry.subs.forEach(function (unobserve) { try { unobserve(); } catch (e) { console.error(e); } });
      entry.subs = [];
    }
    /* A table's rows, columns or cells changed: that table is drawn again (it used to be the whole paper). */
    function redrawBlock(m, entry) {
      if (entry.drawing || m.entries.get(entry.blockMap) !== entry || !entry.el || !entry.el.parentNode) return;
      var old = entry.el;
      releaseBlock(entry);
      old.parentNode.replaceChild(drawBlock(m, entry), old);
    }

    /* The blocks a section shows, in the paper's order: a block still there keeps its element (and is moved only if it
     * is out of place), a new one is drawn, one that went is released. The inserters between them and the filter
     * note are drawn again, since what they hold is a position. */
    function updateBlocks(m) {
      var wrap = m.el, secMap = m.secMap, secId = secMap.get('id'), sectionLocked = m.locked;
      var keep = holdFocus(wrap);
      var sf = state.statusFilter;
      var shown = [], hiddenCount = 0;
      m.childrenArr.forEach(function (blockMap, arrIdx) {
        var s = blockMap.get('status') || 'draft';
        /* V3.369 — final form always shows every block, regardless of the
         * status filter: the document view must be complete. */
        var show = sectionLocked ||
                   (sf === 'all') ||
                   (sf === 'not-complete' && s !== 'complete') ||
                   (sf === s);
        if (!show) { hiddenCount++; return; }
        shown.push({ blockMap: blockMap, arrIdx: arrIdx });
      });
      var still = new Set(shown.map(function (x) { return x.blockMap; }));
      m.entries.forEach(function (entry, blockMap) {
        if (still.has(blockMap)) return;
        releaseBlock(entry);
        if (entry.el && entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
        m.entries.delete(blockMap);
      });
      Array.prototype.slice.call(wrap.children).forEach(function (n) {
        if (n.classList.contains('pe-block-inserter') || n.classList.contains('pe-filter-note')) n.remove();
      });
      var cursor = m.headEnd ? m.headEnd.nextSibling : wrap.firstChild;
      shown.forEach(function (x) {
        var entry = m.entries.get(x.blockMap);
        if (!entry) {
          entry = { blockMap: x.blockMap, subs: [], el: null };
          m.entries.set(x.blockMap, entry);
          drawBlock(m, entry);
        }
        if (entry.el === cursor) cursor = cursor.nextSibling;
        else wrap.insertBefore(entry.el, cursor);
      });
      /* V3.125 — inline + Add buttons between every pair of blocks (and
       * at top + bottom of section). */
      if (state.editable && !sectionLocked) {
        if (shown.length) {
          wrap.insertBefore(_buildBlockInserter(secId, secMap, shown[0].arrIdx), m.entries.get(shown[0].blockMap).el);
          shown.forEach(function (x) {
            var el = m.entries.get(x.blockMap).el;
            wrap.insertBefore(_buildBlockInserter(secId, secMap, x.arrIdx + 1), el.nextSibling);
          });
        } else {
          /* If no blocks were visible, still show one inserter so the user
           * can add their first block. */
          wrap.appendChild(_buildBlockInserter(secId, secMap, 0));
        }
      }
      if (hiddenCount > 0) {
        var note = document.createElement('div');
        note.className = 'pe-filter-note';
        note.textContent = hiddenCount + ' block' + (hiddenCount === 1 ? '' : 's') +
                           ' hidden by status filter';
        wrap.appendChild(note);
      }
      keep();
    }

    /* The head drawn into the section element, before its blocks. */
    function placeHead(m) {
      m.headSubs = [];
      m.refInput = null;
      var tmp = buildHead(m);
      Array.prototype.slice.call(m.el.attributes).forEach(function (a) { m.el.removeAttribute(a.name); });
      Array.prototype.slice.call(tmp.attributes).forEach(function (a) { m.el.setAttribute(a.name, a.value); });
      var first = m.el.firstChild;
      var last = null;
      while (tmp.firstChild) { last = tmp.firstChild; m.el.insertBefore(last, first); }
      m.headEnd = last;
    }
    function releaseHead(m) {
      (m.headSubs || []).forEach(function (unbind) { try { unbind(); } catch (e) { console.error(e); } });
      m.headSubs = [];
      if (m.headEnd) {
        while (m.el.firstChild && m.el.firstChild !== m.headEnd) m.el.removeChild(m.el.firstChild);
        m.el.removeChild(m.headEnd);
      }
      m.headEnd = null;
    }
    function build(m) {
      m.locked = !!m.secMap.get('completed_at');
      m.kind = m.secMap.get('kind') || 'custom';
      m.entries = new Map();
      m.subs = [];
      placeHead(m);
      buildBody(m);
    }
    function teardown(m) {
      m.entries.forEach(releaseBlock);
      m.entries.clear();
      m.subs.forEach(function (off) { try { off(); } catch (e) { console.error(e); } });
      m.subs = [];
      releaseHead(m);
    }

    /* A change to the section's own map. The reference label needs only its box (other paragraphs' references
     * repaint through the paper's events); the appendix mark only the divider. A status change draws the head
     * again and keeps the blocks, unless the section was completed or reopened: then every block changes form. */
    function sectionChanged(m, event) {
      var keys = [];
      if (event && event.keysChanged) event.keysChanged.forEach(function (k) { keys.push(k); });
      var minor = keys.length && keys.every(function (k) { return k === 'ref_label' || k === 'appendix'; });
      if (minor) {
        if (keys.indexOf('ref_label') >= 0 && m.refInput && document.activeElement !== m.refInput) {
          m.refInput.value = m.secMap.get('ref_label') || '';
        }
        if (keys.indexOf('appendix') >= 0) {
          if (m.onAppendix) m.onAppendix();   // the divider (mountSections)
          if (host.onSectionChanged) host.onSectionChanged(m.secMap);
        }
        return;
      }
      var keep = holdFocus(m.el);
      if (!!m.secMap.get('completed_at') === m.locked && m.secMap.get('children') === m.childrenArr &&
          (m.secMap.get('kind') || 'custom') === m.kind) {
        releaseHead(m);
        placeHead(m);
      } else {
        teardown(m);
        m.el.innerHTML = '';
        build(m);
      }
      keep();
      if (host.onSectionChanged) host.onSectionChanged(m.secMap);
    }

    function mountSection(secMap) {
      var m = { secMap: secMap, el: document.createElement('section'), entries: new Map(), subs: [], headSubs: [] };
      build(m);
      return { el: m.el, unmount: function () { teardown(m); }, _m: m };
    }

    /* V4.134 — where a block is now: its section, its map, its place among the section's blocks and paragraphs. */
    function findBlock(blockId) {
      var secs = state.sectionsArr ? state.sectionsArr.toArray() : [];
      for (var i = 0; i < secs.length; i++) {
        var kids = secs[i] && secs[i].get && secs[i].get('children');
        if (!kids) continue;
        var arr = kids.toArray(), para = 0;
        for (var j = 0; j < arr.length; j++) {
          var b = arr[j];
          if (b && b.get && b.get('kind') === 'paragraph') para++;
          if (b && b.get && b.get('id') === blockId) return { secMap: secs[i], blockMap: b, index: j, paragraph: b.get('kind') === 'paragraph' ? para : 0 };
        }
      }
      return null;
    }

    /* V4.134 — one block on its own, away from its section (the lab notebook's paragraph card): drawn with its
     * section's context, kept as the paper changes. Yjs has no move: a block moved, here or in another section, is a
     * new map with the same id, so it is found again by its id and drawn again; one that left the paper is reported.
     *   var one = M.mountBlock(blockId, { mode, onModeChange, onGone(), onPlace(where) })
     *   one.el, one.where() → findBlock's answer or null, one.gone(), one.unmount() */
    function mountBlock(blockId, opts) {
      opts = opts || {};
      var wrap = document.createElement('div');
      wrap.className = 'pe-block-solo';
      var cur = null, gone = false, arr = state.sectionsArr, dead = false;
      function release() {
        if (!cur) return;
        releaseBlock(cur.entry);
        cur = null;
      }
      function place() {
        var keep = holdFocus(wrap);
        release();
        var f = findBlock(blockId);
        if (!f) {
          wrap.innerHTML = '';
          if (!gone) { gone = true; if (opts.onGone) opts.onGone(); }
          return;
        }
        gone = false;
        var m = { secMap: f.secMap, el: wrap, locked: !!f.secMap.get('completed_at'), entries: new Map(), subs: [] };
        m.ctx = sectionCtx(m, opts);
        var entry = { blockMap: f.blockMap, subs: [], el: null };
        m.entries.set(f.blockMap, entry);
        drawBlock(m, entry);
        wrap.innerHTML = '';
        wrap.appendChild(entry.el);
        cur = { m: m, entry: entry, secMap: f.secMap, blockMap: f.blockMap };
        keep();
        if (opts.onPlace) opts.onPlace(f);
      }
      function still() {
        if (!cur || !state.sectionsArr || state.sectionsArr.toArray().indexOf(cur.secMap) < 0) return false;
        var kids = cur.secMap.get('children');
        return !!kids && kids.toArray().indexOf(cur.blockMap) >= 0 && !!cur.secMap.get('completed_at') === cur.m.locked;
      }
      /* Only a change to a list (the sections, a section's blocks) or to a section's own keys can move, remove or lock
       * a block; typing anywhere in the paper is a change to a text, and is passed over at once. */
      var onDeep = function (events) {
        if (dead) return;
        var Y = state.Y, structural = false;
        for (var i = 0; i < events.length && !structural; i++) {
          var t = events[i].target;
          structural = t === arr || (Y && Y.Array && t instanceof Y.Array) || (!!cur && t === cur.secMap);
        }
        if (!structural || still()) return;
        place();
      };
      if (arr) arr.observeDeep(onDeep);
      place();
      return {
        el: wrap,
        where: function () { return findBlock(blockId); },
        gone: function () { return gone; },
        unmount: function () {
          dead = true;
          if (arr) arr.unobserveDeep(onDeep);
          release();
        },
      };
    }

    /* Every section of the paper, in order, kept up to date as sections are added, removed or moved (the paper's
     * list of sections is observed here; host.onSectionChanged(null) follows each change). A section still in the
     * paper keeps its element; the appendix divider and the empty-paper note are drawn again each time. */
    function mountSections(container) {
      var mounts = new Map();   // section Y.Map → mountSection()
      var extra = [];
      var observed = null;
      var onSections = function () { update(); if (host.onSectionChanged) host.onSectionChanged(null); };
      function watch() {
        if (observed === state.sectionsArr) return;
        if (observed) observed.unobserve(onSections);
        observed = state.sectionsArr || null;
        if (observed) observed.observe(onSections);
      }
      function drop(sec) {
        var sm = mounts.get(sec);
        sm.unmount();
        if (sm.el.parentNode) sm.el.parentNode.removeChild(sm.el);
        mounts.delete(sec);
      }
      function update(o) {
        watch();
        var keep = holdFocus(container);
        if (o && o.rebuild) Array.from(mounts.keys()).forEach(drop);
        extra.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
        extra = [];
        var sections = state.sectionsArr ? state.sectionsArr.toArray() : [];
        var still = new Set(sections);
        Array.from(mounts.keys()).forEach(function (sec) { if (!still.has(sec)) drop(sec); });
        var mine = new Set();
        mounts.forEach(function (sm) { mine.add(sm.el); });
        Array.prototype.slice.call(container.childNodes).forEach(function (n) { if (!mine.has(n)) container.removeChild(n); });
        if (!sections.length) {
          var empty = document.createElement('div');
          empty.className = 'pe-empty';
          empty.innerHTML = (state.editable && host.addSection)
            ? 'No sections yet. <button class="btn" type="button">+ Add a section</button>'
            : 'No sections yet.';
          var emptyAdd = empty.querySelector('button');
          if (emptyAdd) emptyAdd.addEventListener('click', function () { host.addSection(); });
          container.appendChild(empty);
          extra.push(empty);
          keep();
          return;
        }
        var cursor = container.firstChild;
        sections.forEach(function (sec) {
          var sm = mounts.get(sec);
          if (!sm) {
            sm = mountSection(sec);
            sm._m.onAppendix = function () { update(); };
            mounts.set(sec, sm);
          }
          if (sm.el === cursor) cursor = cursor.nextSibling;
          else container.insertBefore(sm.el, cursor);
        });
        var boundaryIdx = _appendixBoundaryIdx(sections);
        if (boundaryIdx >= 0) {
          var bar = _renderAppendixDivider(boundaryIdx, sections.length);
          container.insertBefore(bar, mounts.get(sections[boundaryIdx]).el);
          extra.push(bar);
        }
        keep();
      }
      function unmount() {
        if (observed) observed.unobserve(onSections);
        observed = null;
        Array.from(mounts.keys()).forEach(drop);
        extra.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
        extra = [];
      }
      return { update: update, unmount: unmount, size: function () { return mounts.size; } };
    }

    return {
      mountSections: mountSections,
      mountSection: mountSection,
      mountBlock: mountBlock,   // V4.134
      findBlock: findBlock,     // V4.134
      _appendixBoundaryIdx: _appendixBoundaryIdx,
      _setAppendixBoundary: _setAppendixBoundary,
    };
  }

  root.PaperCoreMount = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
