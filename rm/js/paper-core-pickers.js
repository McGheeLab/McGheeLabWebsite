/* paper-core-pickers.js — V4.131 — the paper's tools for writing in a paragraph: the toolbar above the page, the
 * caret saved when a tool takes the focus, the inserts at that caret, the right-click menu on a paragraph, and the
 * pickers they open (inline equations, equation, figure, table and section references, footnotes, citations, values).
 *
 * Plan: CodeLog/ClaudesPlan/V4.131_paper_core_pickers.md (phase 5 of the paper program, slice 8).
 *
 *   var P = PaperCorePickers.create(session, bind, render, host);
 *   P.mountToolbar(barEl)            build the toolbar into an element of the host's → unmount()
 *   P.bindContextMenu(el)            the right-click menu on a paragraph (or a caption) being written in
 *   P.openPicker(x, y, spec)         the searchable picker with its inline form (paper-values.js builds on it)
 *   P.saveCaret()                    remember the caret of the paragraph being written in → true when there is one
 *   P.insertAtCaret(text)            insert at the remembered caret (a token goes in as its chip)
 *   P.insertInlineEquation(id), P.insertFigureReference(fig), P.openCitations()
 *   P.autoAssignFloatLabel(blockId, 'fig:' | 'tab:'), P.sectionIdForInsert()
 *   P.hideContextMenu(), P.caret ({ savedEl, savedCaret, savedRange }), P.destroy()
 *   P.inserts, P.openInsert(kind, x, y)   V4.135: the right-click menu's inserts by name (cite, footnote, inline-eq,
 *                                    value, eq-ref, fig-ref, tab-ref, sec-ref), for a host's own menu
 *
 * host (all optional):
 *   notice(message)                  tell the writer why nothing happened (the RM page: a toast, not the browser's alert)
 *   icon(el, name, text), iconSvg(name)
 *   openCitations({ anchorEl, paragraphEl, onPickKeys })   the citation picker (the RM page's popover)
 *   insertCitationKeys(keys, { narrative })                 put picked citations at the caret
 *   openValuePicker(anchorEl, { x, y })                     the value and inventory picker (paper-values.js)
 *
 * Moved from rm/js/paper-equations.js (V3.109 to V3.649) without rewriting: what came from the page
 * (window.PaperEditor, PaperValues, ICON, TOAST, alert, the toolbar and its buttons found by id) comes from the
 * session, the binding, the renderers or the host.
 */
(function (root) {
  'use strict';

  function create(session, bind, render, host) {
    host = host || {};
    /* the caret saved when a tool takes the focus, and what is open */
    var _state = { savedRange: null, savedEl: null, savedCaret: 0, contextMenu: null, pickerOpen: false };
    var _citeBtn = null, _valueBtn = null, _bar = null;
    function notice(msg) { if (host.notice) host.notice(msg); else console.warn('[paper-core-pickers] ' + msg); }
    function icon(el, name, text) { if (host.icon) return host.icon(el, name, text); el.textContent = (text || '').trim(); }
    function iconSvg(name) { return host.iconSvg ? host.iconSvg(name) : ''; }
    /* listeners on the document, kept so destroy() can take them off */
    var _listening = [];
    function _listen(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      _listening.push(function () { target.removeEventListener(type, fn, opts); });
    }
    function _escHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }
    function _escAttr(s) {
      return String(s == null ? '' : s).replace(/"/g, '&quot;');
    }

    /* ── V3.120 / V3.136 — global toolbar ────────────────────────────────
     *
     * Replaces the V3.107 per-paragraph rich-text toolbar with a single
     * persistent toolbar at the top of the editor. V3.136 splits the bar
     * into three labeled groups:
     *
     *   FORMAT     bold / italic / sub / sup / code  (markdown-ish styling)
     *   INLINE     Inline Eq / Citation              (insert from library;
     *                                                  renders as a chip)
     *   REFERENCE  Eq # / Fig # / Tab #              (cross-reference to a
     *                                                  numbered object)
     *
     * Each group has a small uppercase sublabel, separated by a vertical
     * divider. Rich-text buttons call PaperEditor.wrapSelectionInTokens;
     * inline & reference buttons open the relevant picker (anchored at
     * the toolbar button). Each button uses mousedown.preventDefault to
     * keep the focused contenteditable's selection alive. */
    function _installGlobalToolbar(bar) {
      if (!bar || bar.children.length) return;

      /* ── Format group ─────────────────────────────────────────────── */
      var fmtGroup = _makeGroup('format', 'Format');
      [
        { label: 'B',  title: 'Bold (Cmd+B)',   lhs: '**', cls: 'pe-gt-bold' },
        { label: 'I',  title: 'Italic (Cmd+I)', lhs: '*',  cls: 'pe-gt-italic' },
        { label: 'X₂', title: 'Subscript',      lhs: '~',  cls: 'pe-gt-sub' },
        { label: 'X²', title: 'Superscript',    lhs: '^',  cls: 'pe-gt-sup' },
        { label: '<>', title: 'Code (Cmd+E)',   lhs: '`',  cls: 'pe-gt-code' },
      ].forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pe-gt-btn ' + b.cls;
        btn.title = b.title;
        btn.textContent = b.label;
        btn.addEventListener('mousedown', function (e) {
          e.preventDefault();
          if (bind.wrapSelectionInTokens) {
            bind.wrapSelectionInTokens(b.lhs);
          }
        });
        fmtGroup.row.appendChild(btn);
      });
      /* V3.649 — bullet / numbered lists inside the paragraph you are
       * writing. These are LINE toggles, not selection wraps: they mark
       * every line the selection touches, and pressing the same button
       * again strips the markers. Export emits itemize / enumerate. */
      [
        { label: '• List', title: 'Bullet list — marks every line the selection touches (press again to remove)', type: 'bullet', cls: 'pe-gt-ul', id: 'pe-gt-ul' },
        { label: '1. List', title: 'Numbered list — marks every line the selection touches (press again to remove)', type: 'number', cls: 'pe-gt-ol', id: 'pe-gt-ol' },
      ].forEach(function (b) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pe-gt-btn ' + b.cls;
        btn.title = b.title;
        btn.id = b.id;
        btn.textContent = b.label;
        btn.addEventListener('mousedown', function (e) {
          e.preventDefault();
          if (bind.toggleListAtSelection) {
            bind.toggleListAtSelection(b.type);
          }
        });
        fmtGroup.row.appendChild(btn);
      });
      bar.appendChild(fmtGroup.el);

      bar.appendChild(_makeDivider());

      /* ── Inline group — V3.136 — chips that render the *thing itself*
       * inline in the prose (not pointers to numbered objects). ──── */
      var inlineGroup = _makeGroup('inline', 'Inline');
      [
        { label: '+ Inline Eq', title: 'Insert inline equation chip from the library', action: _toolbarInsertInlineEquation, id: 'pe-gt-inline-eq' },
        /* V3.158 — id stamped so Cmd+K (and any other surface that opens
         * the citation popover) can anchor the popover under the same
         * `+ Cite` button regardless of which surface triggered it. */
        { label: '+ Cite',      title: 'Insert citation (Cmd+K)',                      action: _toolbarInsertCitation,       id: 'pe-gt-cite' },
        /* V3.345 — footnote token; renders as a superscript † chip and
         * exports as \footnote{}. */
        { label: '+ Note',      title: 'Insert footnote',                              action: _toolbarInsertFootnote,       id: 'pe-gt-footnote' },
        /* V3.645 — value keys / inventory refs. One button for both
         * namespaces: the picker lists defined keys and offers a live
         * inventory search, so defining and inserting are one action. */
        { label: '+ Value',     title: 'Insert a value key or inventory item',         action: _toolbarInsertValue,          id: 'pe-gt-value' },
        /* V3.346 — discoverability: a static shortcuts & tips card. */
        { label: '', icon: 'keyboard', title: 'Keyboard shortcuts & tips',                    action: _toolbarShowShortcuts,        id: 'pe-gt-shortcuts' },
      ].forEach(function (b) {
        var btn = _makeRefBtn(b);
        if (b.id === 'pe-gt-cite') _citeBtn = btn;
        if (b.id === 'pe-gt-value') _valueBtn = btn;
        inlineGroup.row.appendChild(btn);
      });
      bar.appendChild(inlineGroup.el);

      bar.appendChild(_makeDivider());

      /* ── Reference group — pointers to numbered objects. ─────────── */
      var refGroup = _makeGroup('reference', 'Reference');
      [
        { label: '+ Eq',    title: 'Insert equation reference (Eq. N)',   action: _toolbarInsertEquation },
        { label: '+ Fig',   title: 'Insert figure reference (Fig. N)',    action: _toolbarInsertFigure   },
        { label: '+ Table', title: 'Insert table reference (Tab. N)',     action: _toolbarInsertTable    },
        /* V3.649 — section / subheading cross-references. The [!sec:] token,
         * its chip, the Document view's "Section N" numbering and the
         * exporter's \\label{}/\\ref{} pair all shipped in V3.432, but the only
         * way to make one was to hand-type a ref_label into a section header
         * and then hand-type the token. This is the missing picker. */
        { label: '+ Section', title: 'Insert a cross-reference to a section or subheading', action: _toolbarInsertSectionRef, id: 'pe-gt-secref' },
      ].forEach(function (b) {
        var btn = _makeRefBtn(b);
        refGroup.row.appendChild(btn);
      });
      bar.appendChild(refGroup.el);
    }

    function _makeGroup(id, label) {
      var el = document.createElement('div');
      el.className = 'pe-gt-group pe-gt-group-' + id;
      var lbl = document.createElement('span');
      lbl.className = 'pe-gt-group-label';
      lbl.textContent = label;
      var row = document.createElement('div');
      row.className = 'pe-gt-group-row';
      el.appendChild(lbl);
      el.appendChild(row);
      return { el: el, row: row };
    }

    function _makeDivider() {
      var d = document.createElement('span');
      d.className = 'pe-gt-divider';
      d.setAttribute('aria-hidden', 'true');
      return d;
    }

    function _makeRefBtn(b) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pe-gt-btn pe-gt-ref';
      btn.title = b.title;
      if (b.icon) icon(btn, b.icon, b.label);
      else btn.textContent = b.label;
      if (b.id) btn.id = b.id;
      btn.addEventListener('mousedown', function (e) {
        _saveCaretFromCurrentFocus();
        e.preventDefault();
      });
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        b.action(btn);
      });
      return btn;
    }

    function _saveCaretFromCurrentFocus() {
      var active = document.activeElement;
      if (active && active.isContentEditable) {
        _state.savedEl = active;
        var sel = window.getSelection();
        if (sel && sel.rangeCount && active.contains(sel.getRangeAt(0).endContainer)) {
          var live = sel.getRangeAt(0);
          _state.savedRange = live.cloneRange();
          _state.savedCaret = _readCharOffset(active, live.endContainer, live.endOffset);
          return true;
        }
        /* Element is contenteditable but no selection inside it. Build a
         * collapsed range at the end so the picker still has somewhere to
         * insert. */
        try {
          var r = document.createRange();
          r.selectNodeContents(active);
          r.collapse(false);
          _state.savedRange = r;
          _state.savedCaret = (active.textContent || '').length;
          return true;
        } catch (e) { /* fall through */ }
      }
      /* V3.140 — fall back to PaperEditor's last-focused-editable tracker.
       * The tracker survives blur (it's set on keyup/mouseup/input on
       * every contenteditable), so even if the user blurred the
       * paragraph before clicking the toolbar button, we can still
       * recover their last caret position. */
      {
        var lastEl = bind.focus.el;
        var lastCaret = bind.focus.caret;
        if (lastEl && document.body.contains(lastEl)) {
          _state.savedEl = lastEl;
          _state.savedCaret = lastCaret || 0;
          _state.savedRange = _rangeFromCharOffset(lastEl, _state.savedCaret);
          if (_state.savedRange) return true;
        }
      }
      return false;
    }

    /* V3.141 — read a char-offset from a (container, offset) pair inside
     * a contenteditable. Mirrors PaperEditor's readCaretCharOffset.
     * V3.159 — chip-aware: atomic chip spans contribute `data-src.length`
     * bytes (not visible text length), so the offset stays in
     * source-space and round-trips through `_rangeFromCharOffset`. */
    function _readCharOffset(el, endContainer, endOffset) {
      try {
        var count = 0;
        var done = false;
        function visit(parent) {
          for (var i = 0; i < parent.childNodes.length; i++) {
            if (done) return;
            var node = parent.childNodes[i];
            if (node === endContainer && endContainer.nodeType === 3 /* TEXT_NODE */) {
              count += endOffset;
              done = true;
              return;
            }
            if (parent === endContainer && i === endOffset) {
              done = true;
              return;
            }
            if (node.nodeType === 3 /* TEXT_NODE */) {
              count += node.length;
            } else if (node.nodeType === 1 /* ELEMENT_NODE */) {
              if (node.dataset && node.dataset.src) {
                count += node.dataset.src.length;
              } else if (node.tagName === 'BR') {
                count += 1;
              } else {
                visit(node);
              }
            }
          }
          if (parent === endContainer && endOffset === parent.childNodes.length) {
            done = true;
          }
        }
        visit(el);
        return count;
      } catch (e) { return 0; }
    }

    /* V3.137 — build a collapsed range at the given character offset
     * inside `el` (a contenteditable). Mirrors PaperEditor's
     * setCaretCharOffset walker but returns the range instead of
     * applying it to window.getSelection.
     * V3.159 — chip-aware: atomic chip spans (data-src) contribute
     * `data-src.length` bytes but are not text nodes, so the walker
     * accounts for them with parent-relative positions (before/after
     * the chip node) rather than trying to set caret inside them. */
    function _rangeFromCharOffset(el, offset) {
      if (!el) return null;
      try {
        var range = document.createRange();
        var found = false;
        var charCount = 0;
        function visit(parent) {
          for (var i = 0; i < parent.childNodes.length; i++) {
            if (found) return;
            var node = parent.childNodes[i];
            if (node.nodeType === 3 /* TEXT_NODE */) {
              var next = charCount + node.length;
              if (offset >= charCount && offset <= next) {
                range.setStart(node, offset - charCount);
                range.collapse(true);
                found = true;
                return;
              }
              charCount = next;
            } else if (node.nodeType === 1 /* ELEMENT_NODE */) {
              if (node.dataset && node.dataset.src) {
                /* Atomic chip — caret lands before (if at chip start)
                 * or after (anywhere inside / past chip start). */
                var chipLen = node.dataset.src.length;
                var nextC = charCount + chipLen;
                if (offset >= charCount && offset <= nextC) {
                  if (offset === charCount) {
                    range.setStart(parent, i);
                  } else {
                    range.setStart(parent, i + 1);
                  }
                  range.collapse(true);
                  found = true;
                  return;
                }
                charCount = nextC;
              } else if (node.tagName === 'BR') {
                var nextB = charCount + 1;
                if (offset >= charCount && offset <= nextB) {
                  if (offset === charCount) {
                    range.setStart(parent, i);
                  } else {
                    range.setStart(parent, i + 1);
                  }
                  range.collapse(true);
                  found = true;
                  return;
                }
                charCount = nextB;
              } else {
                visit(node);
              }
            }
          }
        }
        visit(el);
        if (!found) {
          range.selectNodeContents(el);
          range.collapse(false);
        }
        return range;
      } catch (e) { return null; }
    }

    /* V3.137 — every toolbar reference button confirms there's a caret
     * to insert into BEFORE opening the picker. The mousedown handler
     * already saved the caret if it could; if it couldn't, fall through
     * to the PaperEditor.lastFocusedEditable tracker. If neither path
     * yields a target, alert the user immediately instead of silently
     * opening a picker whose pick will silently no-op. */
    function _ensureCaretOrAlert() {
      /* V3.154 — gate on savedEl only. The Range cache is unreliable
       * (goes stale after blur+rerender, V3.143/V3.152), so we trust the
       * char-offset (savedCaret) which we'll always rebuild fresh at
       * insertion time. As long as we have a target element, the
       * insertion logic in _insertAtSavedCaret will recover. */
      if (_state.savedEl && document.body.contains(_state.savedEl)) return true;
      if (_saveCaretFromCurrentFocus()) return true;
      notice('Place your cursor in a paragraph first, then click the button to insert.');
      return false;
    }

    /* V3.136 — inline equation insert from the global toolbar. Mirrors
     * the right-click → Insert inline equation flow but doesn't require
     * the user to remember the right-click context menu. */
    function _toolbarInsertInlineEquation(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var rect = anchorBtn.getBoundingClientRect();
      _openInlinePicker(rect.left, rect.bottom + 4);
    }

    function _toolbarInsertEquation(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var rect = anchorBtn.getBoundingClientRect();
      _openRefPicker(rect.left, rect.bottom + 4);
    }

    function _toolbarInsertFigure(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var rect = anchorBtn.getBoundingClientRect();
      _openFigRefPicker(rect.left, rect.bottom + 4);
    }

    function _toolbarInsertTable(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var rect = anchorBtn.getBoundingClientRect();
      if (typeof _openTabRefPicker === 'function') {
        _openTabRefPicker(rect.left, rect.bottom + 4);
      }
    }

    function _toolbarInsertCitation(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      _openCitationPopoverFallback();
    }

    /* V3.345 — footnote insert: the [^text] token goes in at the saved caret
     * and renders immediately as a † chip via the bracket-token chip path in
     * _insertAtSavedCaret.
     * V3.648 — the text is typed in the picker's inline form, not a
     * window.prompt box. */
    function _sanitizeFootnote(txt) {
      /* Newlines always break the token; unbalanced brackets would too. */
      txt = String(txt || '').replace(/\n/g, ' ').trim();
      var d = 0, bal = true;
      for (var ci = 0; ci < txt.length; ci++) {
        if (txt[ci] === '[') d++;
        else if (txt[ci] === ']') { d--; if (d < 0) { bal = false; break; } }
      }
      if (!bal || d !== 0) txt = txt.replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
      return txt;
    }

    function _toolbarInsertFootnote(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var r = anchorBtn && anchorBtn.getBoundingClientRect
        ? anchorBtn.getBoundingClientRect() : null;
      _openPicker(
        r ? r.left : (window.innerWidth / 2 - 160),
        r ? (r.bottom + 4) : (window.innerHeight / 2 - 100),
        {
          title: 'Footnote', emptyMsg: '', renderRowMode: 'plain', rows: [],
          form: {
            title: 'Footnote',
            fields: [{
              key: 'text', label: 'Note text', value: '',
              placeholder: 'Measured on the 2026-04 calibration.',
              hint: 'Prints as a numbered footnote; exports as \\footnote{}.',
            }],
            submitLabel: 'Insert',
            backLabel: 'Cancel',
            validate: function (vals) {
              if (!_sanitizeFootnote(vals.text)) {
                return { field: 'text', message: 'Type the note text first.' };
              }
              return null;
            },
            onSubmit: function (vals, handle) {
              handle.close();
              _insertAtSavedCaret('[^' + _sanitizeFootnote(vals.text) + ']');
            },
          },
        }
      );
    }

    /* V3.346 — static shortcuts / tips card. Singleton; dismissed on
     * outside click or Esc. Content is curated, not generated. */
    var _shortcutsEl = null;

    function _toolbarShowShortcuts(anchorBtn) {
      if (_shortcutsEl && !_shortcutsEl.hidden) { _shortcutsEl.hidden = true; return; }
      if (!_shortcutsEl) {
        _shortcutsEl = document.createElement('div');
        _shortcutsEl.className = 'pe-shortcuts-pop';
        _shortcutsEl.innerHTML =
          '<div class="pe-shortcuts-title">Shortcuts &amp; tips</div>' +
          '<table class="pe-shortcuts-table">' +
            '<tr><td><kbd>Cmd/Ctrl+K</kbd></td><td>Insert citation at the caret</td></tr>' +
            '<tr><td><kbd>Cmd/Ctrl+Enter</kbd></td><td>Commit a multi-pick in the citation popover</td></tr>' +
            '<tr><td>Right-click a paragraph</td><td>Insert inline equation / references</td></tr>' +
            '<tr><td>Click a chip</td><td>Edit that citation or footnote in place</td></tr>' +
            '<tr><td><code>**b**</code> <code>*i*</code> <code>~sub~</code> <code>^sup^</code> <code>$math$</code></td><td>Inline formatting in any paragraph</td></tr>' +
            '<tr><td><code>[^text]</code></td><td>Footnote (or use + Note)</td></tr>' +
            '<tr><td><code>- item</code> / <code>1. item</code></td><td>Bullet / numbered list in a paragraph (2 spaces to nest)</td></tr>' +
            '<tr><td>View selector</td><td>Mixed / all-skeleton / all-body reading modes</td></tr>' +
            '<tr><td>' + iconSvg('pencil') + ' Guide pill</td><td>Section-aware writing guidance + live checks</td></tr>' +
          '</table>';
        document.body.appendChild(_shortcutsEl);
        _listen(document, 'mousedown', function (e) {
          if (_shortcutsEl && !_shortcutsEl.hidden && !_shortcutsEl.contains(e.target)) {
            _shortcutsEl.hidden = true;
          }
        });
        _listen(document, 'keydown', function (e) {
          if (e.key === 'Escape' && _shortcutsEl) _shortcutsEl.hidden = true;
        });
      }
      var rect = anchorBtn && anchorBtn.getBoundingClientRect ? anchorBtn.getBoundingClientRect() : null;
      if (rect) {
        _shortcutsEl.style.left = Math.max(10, Math.min(window.innerWidth - 380, rect.left)) + 'px';
        _shortcutsEl.style.top = (rect.bottom + 6) + 'px';
      }
      _shortcutsEl.hidden = false;
    }

    /* V3.124 — find the section containing the last-focused paragraph
     * (or any paragraph block) by walking up from _state.savedEl. The
     * section's id is on the .pe-section ancestor's data-section-id; if
     * not found, fall back to the first section in the document. */
    function _resolveSectionIdForInsert() {
      var el = _state.savedEl;
      if (!el && document.activeElement && document.activeElement.isContentEditable) {
        el = document.activeElement;
      }
      while (el && el !== document.body) {
        if (el.classList && el.classList.contains('pe-section') && el.dataset && el.dataset.sectionId) {
          return el.dataset.sectionId;
        }
        el = el.parentElement;
      }
      /* Fallback: first section. */
      var paperMap = session.state.paperMap;
      if (!paperMap) return null;
      var sections = paperMap.get('sections');
      if (!sections || typeof sections.get !== 'function') return null;
      var first = sections.get(0);
      return first && first.get && first.get('id') || null;
    }

    /* V3.346 — auto-assign a cross-reference label to a numbered float
     * that doesn't have one yet, so ref pickers never dead-end on an
     * alert. Slug from the caption's first words, else the block id.
     * Returns the assigned label (or null when the block isn't found). */
    function _autoAssignFloatLabel(blockId, prefix) {
      var paperMap = session.state.paperMap;
      if (!paperMap || !blockId) return null;
      var sections = paperMap.get('sections');
      if (!sections || typeof sections.forEach !== 'function') return null;
      var label = null;
      sections.forEach(function (secMap) {
        if (label) return;
        var children = secMap && secMap.get && secMap.get('children');
        if (!children || typeof children.forEach !== 'function') return;
        children.forEach(function (blk) {
          if (label) return;
          if (!blk || typeof blk.get !== 'function' || blk.get('id') !== blockId) return;
          var attrs = blk.get('attrs');
          if (!attrs || typeof attrs.get !== 'function') return;
          if ((attrs.get('label') || '').trim()) { label = attrs.get('label'); return; }
          var capY = (prefix === 'tab:') ? attrs.get('caption') : blk.get('body');
          var cap = capY && capY.toString ? capY.toString() : '';
          var base = String(cap).trim().toLowerCase()
            .replace(/[^a-z0-9\s_-]+/g, '')
            .trim().split(/\s+/).slice(0, 4).join('-');
          if (!base) base = String(blockId).replace(/^p-/, '');
          label = prefix + base.slice(0, 40);
          blk.doc.transact(function () { attrs.set('label', label); }, 'auto-label');
        });
      });
      return label;
    }

    /* ── Right-click context menu on paragraph bodies ────────────────── */
    function bindContextMenu(el) {
      if (!el || el.__paperEqContextBound) return;
      el.__paperEqContextBound = true;
      el.addEventListener('contextmenu', function (e) {
        _saveCaretFromEvent(e, el);
        _showContextMenu(e.clientX, e.clientY);
        e.preventDefault();
      });
    }

    function _saveCaretFromEvent(e, el) {
      _state.savedEl = el;
      var sel = window.getSelection();
      if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).endContainer)) {
        var live = sel.getRangeAt(0);
        _state.savedRange = live.cloneRange();
        _state.savedCaret = _readCharOffset(el, live.endContainer, live.endOffset);
      } else {
        _state.savedRange = null;
        _state.savedCaret = (el.textContent || '').length;
      }
    }

    function _showContextMenu(x, y) {
      _hideContextMenu();
      var menu = document.createElement('div');
      menu.className = 'pe-eq-context-menu';
      menu.style.left = x + 'px';
      menu.style.top = y + 'px';

      var item1 = _ctxMenuItem('Insert inline equation', function () {
        _hideContextMenu();
        _openInlinePicker(x, y);
      }, 'variable');
      var item2 = _ctxMenuItem('Eq. # — Insert equation reference', function () {
        _hideContextMenu();
        _openRefPicker(x, y);
      });
      /* V3.115 — figure references + citation insert. */
      var item3 = _ctxMenuItem('Insert figure reference', function () {
        _hideContextMenu();
        _openFigRefPicker(x, y);
      }, 'photo');
      /* V3.120 — table references. */
      var item4 = _ctxMenuItem('Insert table reference', function () {
        _hideContextMenu();
        _openTabRefPicker(x, y);
      }, 'table-cells');
      var item5 = _ctxMenuItem('Insert citation (Cmd+K)', function () {
        _hideContextMenu();
        _openCitationPopoverFallback();
      }, 'books');
      /* V3.649 — section cross-reference, in the same family as the figure
       * and table reference items above it. */
      var itemSec = _ctxMenuItem('§ Insert section reference', function () {
        _hideContextMenu();
        _openSectionRefPicker(x, y);
      });
      /* V3.647 — values / inventory items, reachable from the paragraph you
       * are writing in. The picker's "＋ New …" rows define the key and
       * insert its token in one action, so a value can be introduced mid-
       * sentence without leaving for the Values page and losing the caret. */
      var item6 = _ctxMenuItem('Insert value or inventory item', function () {
        _hideContextMenu();
        if (!host.openValuePicker) return;
        host.openValuePicker(null, { x: x, y: y });
      }, 'key');
      menu.appendChild(item1);
      menu.appendChild(item2);
      menu.appendChild(item3);
      menu.appendChild(item4);
      menu.appendChild(itemSec);
      menu.appendChild(item5);
      menu.appendChild(item6);

      document.body.appendChild(menu);
      _state.contextMenu = menu;

      // Clamp to viewport so the menu doesn't render off-screen.
      requestAnimationFrame(function () {
        var rect = menu.getBoundingClientRect();
        if (rect.right > window.innerWidth - 8) {
          menu.style.left = Math.max(8, window.innerWidth - rect.width - 8) + 'px';
        }
        if (rect.bottom > window.innerHeight - 8) {
          menu.style.top = Math.max(8, window.innerHeight - rect.height - 8) + 'px';
        }
      });

      var dismiss = function (ev) {
        if (!menu.contains(ev.target)) {
          _hideContextMenu();
          document.removeEventListener('mousedown', dismiss, true);
        }
      };
      setTimeout(function () {
        document.addEventListener('mousedown', dismiss, true);
      }, 0);
    }

    function _ctxMenuItem(label, onClick, iconName) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'pe-eq-context-menu-item';
      if (iconName) icon(item, iconName, ' ' + label);
      else item.textContent = label;
      item.addEventListener('click', onClick);
      return item;
    }

    function _hideContextMenu() {
      if (_state.contextMenu && _state.contextMenu.parentElement) {
        _state.contextMenu.parentElement.removeChild(_state.contextMenu);
      }
      _state.contextMenu = null;
    }

    /* V3.144 — slugify an inline-equation name for use as a token key.
     * Tokens become `[!eqi:<slug>]` so authors see meaningful refs in
     * the source (e.g. `[!eqi:hookes-law]`) rather than the auto-generated
     * `eq-abc123` id. Falls back to the raw id when the entry has no
     * name. The renderer accepts either form (V3.144). */
    function _eqiSlugFromEntry(e) {
      var n = (e.name || '').trim();
      if (!n) return e.id;
      var slug = n.toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
      return slug || e.id;
    }

    /* ── Pickers ──────────────────────────────────────────────────────── */
    function _openInlinePicker(x, y) {
      var entries = session.getInlineEquationLibrary();
      _openPicker(x, y, {
        title: 'Insert inline equation',
        emptyMsg: 'No inline equations yet. Open the Equations panel to add one.',
        rows: entries.map(function (e) {
          return {
            key: e.id,
            name: e.name || '(unnamed)',
            latex: e.latex,
            searchKey: ((e.name || '') + ' ' + (e.latex || '')).toLowerCase(),
            insert: '[!eqi:' + _eqiSlugFromEntry(e) + ']',
            renderDisplay: false,
          };
        }),
      });
    }

    function _openRefPicker(x, y) {
      var nums = session.getNumberedEquations();
      _openPicker(x, y, {
        title: 'Insert equation reference',
        emptyMsg: 'No numbered equations yet. Add a numbered Equation block first.',
        rows: nums.map(function (n) {
          return {
            key: n.label,
            name: 'Eq. ' + n.num + ' — ' + n.label,
            latex: n.latex,
            searchKey: (n.label + ' ' + (n.latex || '')).toLowerCase(),
            insert: '[!eqr:' + n.label + ']',
            renderDisplay: true,
          };
        }),
      });
    }

    /* V3.120 — table reference picker. Single-step (no sub-panels). */
    function _openTabRefPicker(x, y) {
      var tabs = session.getNumberedTables() || [];
      var rows = tabs.map(function (t) {
        return {
          key: t.label || t.blockId,
          name: 'Tab. ' + t.num + ' — ' + (t.label || '(no label)'),
          searchKey: ((t.label || '') + ' ' + (t.captionPreview || '')).toLowerCase(),
          captionPreview: t.captionPreview || '',
          insert: t.label ? '[!tab:' + t.label + ']' : null,
          _tabRow: t,
        };
      });
      _openPicker(x, y, {
        title: 'Insert table reference',
        emptyMsg: 'No numbered tables yet. Add a Table block, set Numbered + a label.',
        rows: rows,
        renderRowMode: 'plain',
        onPick: function (row) {
          if (!row.insert) {
            /* V3.346 — auto-assign instead of dead-ending. */
            var newTabLabel = row._tabRow ? _autoAssignFloatLabel(row._tabRow.blockId, 'tab:') : null;
            if (!newTabLabel) return;
            row.insert = '[!tab:' + newTabLabel + ']';
          }
          _insertAtSavedCaret(row.insert);
        },
      });
    }

    /* V3.115 — figure reference picker. Two-step flow when the figure has
     * subfigures: first pick the figure, then pick the panel (or whole
     * figure / consecutive range). Single-step when the figure has no
     * subfigures — insert immediately. */
    function _openFigRefPicker(x, y) {
      var figs = session.getNumberedFigures() || [];
      if (!figs.length) {
        _openPicker(x, y, {
          title: 'Insert figure reference',
          emptyMsg: 'No numbered figures yet. Add a Figure block in any section, set a label, and keep "Numbered" checked.',
          rows: [],
        });
        return;
      }
      /* First popover: list the figures. Each row's `insert` is null
       * because we hijack the click handler to open the sub-panel picker
       * (or insert immediately if no subfigures). */
      var rows = figs.map(function (f) {
        return {
          key: f.label,
          name: 'Fig. ' + f.num + ' — ' + (f.label || '(no label)'),
          thumbUrl: f.downloadUrl || '',
          captionPreview: f.captionPreview || '',
          searchKey: ((f.label || '') + ' ' + (f.captionPreview || '')).toLowerCase(),
          // No `insert` — handled by onPick below.
          _figRow: f,
        };
      });
      _openPicker(x, y, {
        title: 'Insert figure reference',
        emptyMsg: 'No figures yet.',
        rows: rows,
        renderRowMode: 'figure',  // tell _openPicker to use thumbnail not KaTeX
        onPick: function (row) {
          var fig = row._figRow;
          if (!fig.label) {
            /* V3.346 — auto-assign instead of dead-ending. */
            fig.label = _autoAssignFloatLabel(fig.blockId, 'fig:');
            if (!fig.label) return;
          }
          if (!fig.subfigures || fig.subfigures.length === 0) {
            _insertAtSavedCaret('[!fig:' + fig.label + ']');
            return;
          }
          // Subfigures present — open the panel picker.
          _openSubfigurePicker(x, y, fig);
        },
      });
    }

    /* Subfigure picker — opens after the user has chosen a figure. Shows
     * `[whole]`, each individual panel `(A)` `(B)`…, and auto-generated
     * consecutive ranges `(A-B)` `(A-C)` `(B-C)` etc. Inserts the
     * appropriate token. */
    function _openSubfigurePicker(x, y, fig) {
      var panels = (fig.subfigures || []).map(function (sf) { return sf.label || ''; }).filter(Boolean);
      var rows = [];
      rows.push({
        key: '__whole__',
        name: 'Whole figure (no panel)',
        searchKey: 'whole figure',
        insert: '[!fig:' + fig.label + ']',
      });
      panels.forEach(function (p) {
        rows.push({
          key: p,
          name: 'Fig. ' + fig.num + ' (' + p + ')',
          searchKey: p.toLowerCase(),
          insert: '[!fig:' + fig.label + ':' + p + ']',
        });
      });
      /* Auto-generated consecutive ranges: A-B, A-C, A-…, B-C, B-D, … */
      for (var i = 0; i < panels.length; i++) {
        for (var j = i + 1; j < panels.length; j++) {
          var range = panels[i] + '-' + panels[j];
          rows.push({
            key: range,
            name: 'Fig. ' + fig.num + ' (' + range + ')',
            searchKey: range.toLowerCase(),
            insert: '[!fig:' + fig.label + ':' + range + ']',
          });
        }
      }
      _openPicker(x, y, {
        title: 'Insert reference to ' + (fig.label || 'figure') + ' — pick panel(s)',
        emptyMsg: 'No panels.',
        rows: rows,
        renderRowMode: 'plain',
      });
    }

    /* V3.115 — wraps PaperEditor.openCitationPopover so the right-click
     * menu can offer "Insert citation" without requiring the user to know
     * Cmd+K. Restores caret first so the popover's onPick lands at the
     * right spot. */
    function _openCitationPopoverFallback() {
      if (!host.openCitations) {
        notice('Citation popover not available — try Cmd+K manually.');
        return;
      }
      /* V3.154 — restore caret via the live element + char-offset
       * (avoiding the stale-Range trap) so the popover's
       * insertCitationAtFocus has the right anchor. The popover uses its
       * own `lastFocusedEditable` tracker; focusing the saved element
       * with a fresh range below triggers PaperEditor's mouseup/keyup
       * listener chain to update that tracker. */
      if (_state.savedEl && document.body.contains(_state.savedEl)) {
        try {
          _state.savedEl.focus();
          var freshRange = _rangeFromCharOffset(_state.savedEl, _state.savedCaret || 0);
          if (freshRange) {
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(freshRange);
          }
        } catch (e) { /* best effort */ }
      }
      /* V3.157 — toolbar `+ Cite` uses the multi-pick popover so the
       * user can pick multiple citations and insert them as a single
       * `[@k1; @k2]` Pandoc citation group. Each row click toggles
       * selection; the popover's footer "Insert N" button (or
       * Cmd/Ctrl+Enter) commits all selected.
       * V3.158 — anchor the popover under the toolbar `+ Cite` button so
       * the picker has a consistent screen position regardless of which
       * paragraph the caret is in. */
      var citeBtn = (_citeBtn && _citeBtn.isConnected ? _citeBtn : null) || _state.savedEl;
      /* V3.192 — pass the source paragraph so the popover surfaces
       * claims and linked highlights for it. _state.savedEl is the
       * paragraph contenteditable the user just had the caret in
       * (mousedown caret-save records it). */
      var paragraphEl = (_state.savedEl && _state.savedEl.isContentEditable)
        ? _state.savedEl
        : bind.focus.el;
      host.openCitations({
        anchorEl: citeBtn,
        paragraphEl: paragraphEl,
        onPickKeys: function (keys, narrative) {
          if (keys && keys.length && host.insertCitationKeys) {
            /* V3.344 — narrative flag from the popover checkbox. */
            host.insertCitationKeys(keys, { narrative: narrative });
          }
        },
      });
    }

    /* V3.115 — used by the Figures-tab "Insert reference" button. If the
     * figure has subfigures we'd ideally pop the panel picker, but the
     * panel button is on the row itself so we open the picker anchored
     * roughly at the row's center. Without a saved caret, fall back to
     * the currently-focused editable. */
    function _insertFigureReferenceAtSavedCaret(fig) {
      /* V3.154 — drop stale savedRange gate; rely on savedEl/savedCaret
       * with PaperEditor.lastFocusedEditable fallback. */
      if (!_state.savedEl || !document.body.contains(_state.savedEl)) {
        _saveCaretFromCurrentFocus();
      }
      if (!_state.savedEl || !document.body.contains(_state.savedEl)) {
        notice('Place the cursor in a paragraph first, then click Insert reference.');
        return;
      }
      if (!fig.label) {
        /* V3.346 — auto-assign instead of dead-ending. */
        fig.label = _autoAssignFloatLabel(fig.blockId, 'fig:');
        if (!fig.label) return;
      }
      if (!fig.subfigures || fig.subfigures.length === 0) {
        _insertAtSavedCaret('[!fig:' + fig.label + ']');
        return;
      }
      /* Subfigures — open the panel picker centered. */
      var x = window.innerWidth / 2 - 160;
      var y = window.innerHeight / 2 - 100;
      _openSubfigurePicker(x, y, fig);
    }

    /* ── V3.649 — section / subheading cross-references ───────────────
     *
     * Lists every anchor a [!sec:] token could point at, not just the ones
     * that already carry a ref_label, and mints the label on the way past —
     * so referencing a section is one click rather than "go invent a label
     * first". Subheadings render indented under their section.
     */
    function _toolbarInsertSectionRef(anchorBtn) {
      if (!_ensureCaretOrAlert()) return;
      var r = anchorBtn && anchorBtn.getBoundingClientRect
        ? anchorBtn.getBoundingClientRect() : null;
      _openSectionRefPicker(
        r ? r.left : (window.innerWidth / 2 - 160),
        r ? (r.bottom + 4) : (window.innerHeight / 2 - 100)
      );
    }

    function _openSectionRefPicker(x, y) {
      var choices = session.getSectionRefChoices();
      /* The section the caret is in is the one you are least likely to want
       * to point at, and "see Section 2" inside Section 2 is a mistake worth
       * making hard — so it is listed last, marked. */
      var hereId = _resolveSectionIdForInsert();

      var rows = choices.map(function (c) {
        var title = (c.title || '').trim() || '(untitled)';
        var isHere = (c.kind === 'section' && c.id === hereId);
        var prefix = c.kind === 'subheading' ? '    ↳ ' : '';
        var suffix = '';
        if (c.appendixBoundary) suffix += '  · appendix';
        if (isHere) suffix += '  · you are here';
        return {
          name: prefix + title + suffix,
          searchKey: (title + ' ' + (c.refLabel || '') + ' ' + c.kind).toLowerCase(),
          _anchorId: c.id,
          _here: isHere,
        };
      });
      /* Stable sort: everything in document order, the current section last. */
      rows.sort(function (a, b) { return (a._here ? 1 : 0) - (b._here ? 1 : 0); });

      _openPicker(x, y, {
        title: 'Reference a section',
        emptyMsg: 'This manuscript has no sections yet.',
        renderRowMode: 'plain',
        rows: rows,
        onPick: function (row) {
          if (!row || !row._anchorId) return;
          var label = session.ensureSectionRefLabel(row._anchorId);
          if (!label) {
            notice('Could not label that section — is the manuscript read-only?');
            return;
          }
          _insertAtSavedCaret('[!sec:' + label + ']');
        },
      });
    }

    /* V3.645 — hand off to paper-values.js, anchored under the button so
     * the picker appears where the user clicked. */
    function _toolbarInsertValue() {
      if (!host.openValuePicker) return;
      host.openValuePicker(_valueBtn);
    }

    function _openPicker(x, y, opts) {
      var pop = document.createElement('div');
      pop.className = 'pe-eq-picker';
      pop.style.left = x + 'px';
      pop.style.top = y + 'px';
      pop.innerHTML =
        '<div class="pe-eq-picker-title">' + _escHtml(opts.title) + '</div>' +
        '<input type="text" class="pe-eq-picker-search" placeholder="Search…" autocomplete="off">' +
        '<div class="pe-eq-picker-list"></div>' +
        '<div class="pe-eq-picker-hint">Esc to close</div>';
      document.body.appendChild(pop);

      var titleEl = pop.querySelector('.pe-eq-picker-title');
      var hintEl = pop.querySelector('.pe-eq-picker-hint');
      var input = pop.querySelector('.pe-eq-picker-search');
      var listEl = pop.querySelector('.pe-eq-picker-list');
      /* V3.648 — the picker can swap its list for an inline multi-field form,
       * so "create the thing you were looking for" happens INSIDE the dropdown
       * instead of in a chain of window.prompt() boxes. Alex: "i dont want the
       * options to be popups from the browser… never have an input popup". */
      var formEl = null;
      var formSpec = null;
      var formInputs = null;
      var current = opts.rows.slice();
      var activeIdx = current.length ? 0 : -1;
      /* V3.647 — the raw (un-lowercased) search text. Rows can render their
       * label from it (`name` as a function) and onPick receives it, so a
       * picker can offer "create what you just typed" instead of dead-ending
       * on "no match". */
      var lastQuery = '';

      function renderList() {
        listEl.innerHTML = '';
        if (!current.length) {
          listEl.innerHTML = '<div class="pe-eq-picker-empty">' + _escHtml(opts.emptyMsg) + '</div>';
          return;
        }
        current.forEach(function (r, i) {
          var row = document.createElement('button');
          row.type = 'button';
          row.className = 'pe-eq-picker-row';
          if (i === activeIdx) row.classList.add('active');
          /* V3.115 — renderRowMode controls how the preview area is built:
           *   'figure' → thumbnail <img> + caption preview
           *   'plain'  → plain text (no preview area; for subfigure picker)
           *   default  → existing KaTeX preview */
          var preview = '';
          if (opts.renderRowMode === 'figure') {
            var thumb = r.thumbUrl
              ? '<img class="pe-eq-picker-figthumb" src="' + _escAttr(r.thumbUrl) + '" alt="">'
              : '<span class="pe-eq-picker-figthumb pe-eq-picker-figthumb-empty">(no image)</span>';
            var capLine = r.captionPreview
              ? '<div class="pe-eq-picker-figcap">' + _escHtml(r.captionPreview.slice(0, 100)) + (r.captionPreview.length > 100 ? '…' : '') + '</div>'
              : '';
            preview = thumb + capLine;
          } else if (opts.renderRowMode === 'plain') {
            preview = '';
          } else {
            preview = r.latex
              ? render.renderEquationHtml(r.latex, !!r.renderDisplay)
              : '<span class="pe-eq-picker-empty-tex">(empty)</span>';
          }
          var rowName = (typeof r.name === 'function') ? r.name(lastQuery) : r.name;
          row.innerHTML =
            '<div class="pe-eq-picker-row-name">' + (r.icon ? iconSvg(r.icon) + ' ' : '') + _escHtml(rowName) + '</div>' +
            (preview ? '<div class="pe-eq-picker-row-preview">' + preview + '</div>' : '');
          // V3.149 — same fix as V3.148: do NOT renderList() on mouseenter.
          // The destroy-and-rebuild was racing the click event so the
          // user's mousedown landed on the parent .pe-eq-picker-list
          // instead of the row button. Toggle .active in place.
          row.addEventListener('mouseenter', function () {
            if (activeIdx === i) return;
            activeIdx = i;
            Array.prototype.forEach.call(listEl.querySelectorAll('.pe-eq-picker-row'), function (r2, idx) {
              r2.classList.toggle('active', idx === i);
            });
          });
          row.addEventListener('click', function () { pickIdx(i); });
          listEl.appendChild(row);
        });
      }

      function refresh() {
        lastQuery = (input.value || '').trim();
        var q = lastQuery.toLowerCase();
        if (!q) {
          current = opts.rows.slice();
        } else {
          /* V3.647 — `always` rows survive filtering. They are the escapes
           * ("create what you typed", "search somewhere else"), and they
           * matter MOST at the moment the query matches nothing. */
          current = opts.rows.filter(function (r) {
            return r.always || r.searchKey.indexOf(q) >= 0;
          });
        }
        activeIdx = current.length ? 0 : -1;
        renderList();
      }

      function pickIdx(i) {
        var entry = current[i];
        if (!entry) return;
        /* V3.648 — a `keepOpen` row hands the popover to onPick instead of
         * dismissing it, so the handler can call handle.showForm(...) and the
         * user never leaves the dropdown they were already looking at. */
        if (!entry.keepOpen) _closePicker();
        /* V3.115 — opts.onPick override (used by figure picker so it can
         * branch into a subfigure picker rather than insert immediately).
         * Default behavior: insert the row's `insert` token at saved caret. */
        if (typeof opts.onPick === 'function') {
          opts.onPick(entry, lastQuery, handle);   // V3.647 query, V3.648 handle
        } else if (entry.insert) {
          _insertAtSavedCaret(entry.insert);
        }
      }

      /* ── V3.648 — inline form mode ───────────────────────────────────
       *
       * `spec` is declarative so the picker owns the chrome, the keyboard
       * (Enter saves, Esc goes back to the list) and the validation seam:
       *
       *   { title, fields: [{ key, label, value, placeholder, hint }],
       *     submitLabel, backLabel,
       *     validate(vals) -> null | { field, message },
       *     onSubmit(vals, handle) }
       */
      function showForm(spec) {
        formSpec = spec || {};
        formInputs = {};
        if (formEl) { formEl.remove(); formEl = null; }
        input.hidden = true;
        listEl.hidden = true;
        titleEl.textContent = formSpec.title || opts.title;
        hintEl.textContent = 'Enter to save · Esc to go back';

        formEl = document.createElement('div');
        formEl.className = 'pe-eq-picker-form';
        /* Only the FIELDS scroll. The error line and the buttons are pinned
         * below them — a five-field form is taller than the popover, and a
         * Save button you have to scroll an inner pane to find is a Save
         * button nobody presses. */
        var fieldsEl = document.createElement('div');
        fieldsEl.className = 'pe-eq-picker-form-fields';
        formEl.appendChild(fieldsEl);
        /* An explanatory line above the fields. With `fields: []` this is the
         * whole body — which is how a confirm-before-you-delete panel is built
         * out of the same primitive instead of window.confirm(). */
        if (formSpec.note) {
          var noteEl = document.createElement('div');
          noteEl.className = 'pe-eq-picker-form-note';
          noteEl.textContent = formSpec.note;
          fieldsEl.appendChild(noteEl);
        }
        (formSpec.fields || []).forEach(function (f) {
          var row = document.createElement('label');
          row.className = 'pe-eq-picker-field';
          var lab = document.createElement('span');
          lab.className = 'pe-eq-picker-field-label';
          lab.textContent = f.label;
          row.appendChild(lab);
          var inp = document.createElement('input');
          inp.type = 'text';   // text even for numbers: units, blanks, "as typed"
          inp.className = 'pe-eq-picker-field-input';
          inp.value = (f.value == null) ? '' : String(f.value);
          if (f.placeholder) inp.placeholder = f.placeholder;
          row.appendChild(inp);
          if (f.hint) {
            var h = document.createElement('span');
            h.className = 'pe-eq-picker-field-hint';
            h.textContent = f.hint;
            row.appendChild(h);
          }
          formInputs[f.key] = inp;
          fieldsEl.appendChild(row);
        });

        var err = document.createElement('div');
        err.className = 'pe-eq-picker-form-err';
        err.hidden = true;
        formEl.appendChild(err);
        formEl._err = err;

        var actions = document.createElement('div');
        actions.className = 'pe-eq-picker-form-actions';
        var back = document.createElement('button');
        back.type = 'button';
        back.className = 'pe-eq-picker-form-btn';
        back.textContent = formSpec.backLabel || 'Back';
        back.addEventListener('click', function () { showList(); });
        var save = document.createElement('button');
        save.type = 'button';
        save.className = 'pe-eq-picker-form-btn pe-eq-picker-form-btn-primary' +
          (formSpec.danger ? ' pe-eq-picker-form-btn-danger' : '');
        save.textContent = formSpec.submitLabel || 'Save';
        save.addEventListener('click', submitForm);
        actions.appendChild(back);
        actions.appendChild(save);
        formEl.appendChild(actions);

        pop.insertBefore(formEl, hintEl);
        var first = (formSpec.fields || [])[0];
        var firstEl = first && formInputs[first.key];
        if (firstEl) { firstEl.focus(); firstEl.select(); }
        else save.focus();   // fieldless panels (confirm) still take the keyboard
        hintEl.textContent = firstEl
          ? 'Enter to save · Esc to go back'
          : 'Enter to confirm · Esc to cancel';
      }

      function formValues() {
        var out = {};
        Object.keys(formInputs || {}).forEach(function (k) {
          out[k] = formInputs[k].value;
        });
        return out;
      }

      function submitForm() {
        if (!formSpec) return;
        var vals = formValues();
        var bad = formSpec.validate ? formSpec.validate(vals) : null;
        if (bad) {
          /* Errors land IN the form, next to the field that caused them —
           * the whole point of not being a browser alert. */
          formEl._err.textContent = bad.message || String(bad);
          formEl._err.hidden = false;
          var target = bad.field && formInputs[bad.field];
          if (target) { target.focus(); target.select(); }
          return;
        }
        formEl._err.hidden = true;
        if (formSpec.onSubmit) formSpec.onSubmit(vals, handle);
      }

      function showList() {
        formSpec = null;
        formInputs = null;
        if (formEl) { formEl.remove(); formEl = null; }
        input.hidden = false;
        listEl.hidden = false;
        titleEl.textContent = opts.title;
        hintEl.textContent = 'Esc to close';
        refresh();
        input.focus();
      }

      var handle = {
        close: function () { _closePicker(); },
        showForm: showForm,
        showList: showList,
        setError: function (msg) {
          if (!formEl) return;
          formEl._err.textContent = msg;
          formEl._err.hidden = !msg;
        },
      };

      function _closePicker() {
        if (pop.parentElement) pop.parentElement.removeChild(pop);
        document.removeEventListener('mousedown', dismiss, true);
        document.removeEventListener('keydown', keyHandler, true);
        _state.pickerOpen = false;
      }
      function dismiss(ev) {
        if (!pop.contains(ev.target)) _closePicker();
      }
      function keyHandler(ev) {
        /* V3.648 — while the inline form is up it owns the keyboard: Esc steps
         * BACK to the list rather than throwing away half-typed input, Enter
         * saves, and the arrow keys must not move a list the user can't see. */
        if (formSpec) {
          if (ev.key === 'Escape') { showList(); ev.preventDefault(); ev.stopPropagation(); return; }
          if (ev.key === 'Enter')  { submitForm(); ev.preventDefault(); ev.stopPropagation(); return; }
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') return;
          return;
        }
        if (ev.key === 'Escape') { _closePicker(); ev.preventDefault(); return; }
        if (ev.key === 'Enter') {
          if (activeIdx >= 0 && activeIdx < current.length) {
            pickIdx(activeIdx);
            ev.preventDefault();
          }
          return;
        }
        if (ev.key === 'ArrowDown') {
          if (current.length) activeIdx = (activeIdx + 1) % current.length;
          renderList(); ev.preventDefault();
        }
        if (ev.key === 'ArrowUp') {
          if (current.length) activeIdx = (activeIdx - 1 + current.length) % current.length;
          renderList(); ev.preventDefault();
        }
      }
      input.addEventListener('input', refresh);
      document.addEventListener('mousedown', dismiss, true);
      document.addEventListener('keydown', keyHandler, true);

      // Clamp + render
      refresh();
      /* V3.648 — `opts.form` opens the popover straight into form mode with no
       * list behind it. That is how page-level "add" buttons (the Values page)
       * get the same inline editor without a browser prompt. */
      if (opts.form) showForm(opts.form);
      requestAnimationFrame(function () {
        var rect = pop.getBoundingClientRect();
        if (rect.right > window.innerWidth - 8) {
          pop.style.left = Math.max(8, window.innerWidth - rect.width - 8) + 'px';
        }
        if (rect.bottom > window.innerHeight - 8) {
          pop.style.top = Math.max(8, window.innerHeight - rect.height - 8) + 'px';
        }
      });
      if (!opts.form) setTimeout(function () { input.focus(); }, 30);
      _state.pickerOpen = true;
      return handle;
    }

    /* ── Insertion at saved caret position ─────────────────────────────
     *
     * V3.141 — always rebuild the Range fresh against the live DOM. The
     * cached `_state.savedRange` becomes stale the moment the
     * contenteditable blurs (e.g. the picker's search input grabs
     * focus): `applyRendered` does `el.innerHTML = renderFn(...)` which
     * swaps out the text nodes the Range references, leaving the Range
     * pointing at detached nodes. Applying that range silently fails and
     * `execCommand('insertText')` no-ops — the user sees "click button,
     * pick item, nothing happens." Instead we save (savedEl, savedCaret)
     * and walk the live DOM at insertion time to find the right text
     * node + offset.
     */
    function _insertAtSavedCaret(text) {
      /* Last-chance fallback to PaperEditor's tracker if nothing is
       * staged. */
      if (!_state.savedEl) {
        _saveCaretFromCurrentFocus();
      }
      var el = _state.savedEl;
      if (!el || !document.body.contains(el)) {
        console.warn('[paper-equations] insertAtSavedCaret: no saved caret');
        notice('Place your cursor in a paragraph first, then try again.');
        return;
      }
      /* V3.144 — focus FIRST so the contenteditable swaps from rendered
       * HTML back to source text (via the editor's focus handler that
       * does `el.textContent = yText.toString()`), THEN build the fresh
       * Range against the source-text DOM. The previous order built the
       * Range against the rendered DOM, then `el.focus()` immediately
       * destroyed that DOM by re-rendering source — so the Range pointed
       * at detached nodes by the time we applied selection, and the
       * caret silently snapped to position 0. */
      el.focus();
      var freshRange = _rangeFromCharOffset(el, _state.savedCaret || 0);
      if (!freshRange) {
        notice('Couldn’t restore the caret. Click into the paragraph and try again.');
        return;
      }
      try {
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(freshRange);
      } catch (e) {
        console.warn('[paper-equations] failed to restore caret:', e);
      }
      /* V3.159 — when inserting a bracket token (Pandoc citation or one
       * of the `[!eqi:…]`/`[!eqr:…]`/`[!fig:…]`/`[!tab:…]` reference
       * tokens), build the chip DOM element directly and insert via
       * range.insertNode rather than execCommand('insertText'). The
       * chip then appears as an atomic, rendered span immediately —
       * matching the V3.159 chip-mode focused-contenteditable invariant
       * that the user never sees raw `[@…]` text. Plain (non-token)
       * inserts still go through execCommand for the standard
       * insertText behavior. */
      var isBracketToken = (text.charAt(0) === '[' &&
                            text.charAt(text.length - 1) === ']' &&
                            /* V3.345 — `^` = footnote token. */
                            (text.charAt(1) === '@' || text.charAt(1) === '!' || text.charAt(1) === '^'));
      var chipInserted = false;
      if (isBracketToken && render.renderChipsOnlyHtml) {
        try {
          var chipHtml = render.renderChipsOnlyHtml(text);
          var tpl = document.createElement('template');
          tpl.innerHTML = chipHtml;
          var chipNode = tpl.content.firstChild;
          if (chipNode && chipNode.dataset && chipNode.dataset.src) {
            var rangeForChip = window.getSelection().getRangeAt(0);
            rangeForChip.deleteContents();
            rangeForChip.insertNode(chipNode);
            /* Caret moves after the inserted chip. */
            var after = document.createRange();
            after.setStartAfter(chipNode);
            after.collapse(true);
            var sel2 = window.getSelection();
            sel2.removeAllRanges();
            sel2.addRange(after);
            /* Fire input event so the V3.159 chip-mode input handler
             * serializes the DOM (chip's data-src contributes the
             * token) and updates Y.Text. */
            el.dispatchEvent(new InputEvent('input', { bubbles: true }));
            chipInserted = true;
          }
        } catch (eChip) { /* fall through to execCommand path */ }
      }
      var ok = chipInserted;
      if (!ok) {
        try {
          ok = document.execCommand('insertText', false, text);
        } catch (e) { ok = false; }
      }
      if (!ok) {
        try {
          var s = window.getSelection();
          if (s && s.rangeCount) {
            var r = s.getRangeAt(0);
            r.deleteContents();
            r.insertNode(document.createTextNode(text));
            el.dispatchEvent(new InputEvent('input', { bubbles: true }));
          } else {
            /* Selection didn't take. Splice the text in at savedCaret
             * (source-space) so the inserted token lands at the user's
             * intended position rather than at the end. Dispatch input
             * so the Y.Text observer picks up the change. */
            var src = el.textContent || '';
            var pos = Math.max(0, Math.min(src.length, _state.savedCaret || 0));
            el.textContent = src.slice(0, pos) + text + src.slice(pos);
            el.dispatchEvent(new InputEvent('input', { bubbles: true }));
          }
        } catch (e2) { /* nothing */ }
      }
      /* Bump savedCaret past the inserted text so successive picks
       * stack rather than overwrite each other. */
      _state.savedCaret = (_state.savedCaret || 0) + text.length;
    }

    /* Used by the panel "Insert" button — falls back to a focus-based
     * lookup when there's no saved caret (i.e., user opened panel without
     * right-clicking first). V3.144 — emits the slug-based token (uses
     * the equation's name when available) instead of the raw id. */
    function _insertInlineEquationAtSavedCaret(eqId) {
      if (!_state.savedEl) {
        _saveCaretFromCurrentFocus();
      }
      if (!_state.savedEl) {
        notice('Place the cursor in a paragraph first, then click Insert.');
        return;
      }
      /* Resolve the entry to its name slug. */
      var entry = null;
      if (session.getInlineEquationById) {
        entry = session.getInlineEquationById(eqId);
      }
      var slug = entry ? _eqiSlugFromEntry(entry) : eqId;
      _insertAtSavedCaret('[!eqi:' + slug + ']');
    }

    function mountToolbar(bar) {
      if (!bar) return function () {};
      _installGlobalToolbar(bar);
      _bar = bar;
      return function unmountToolbar() {
        if (_bar !== bar) return;
        bar.innerHTML = '';
        _bar = null; _citeBtn = null; _valueBtn = null;
      };
    }

    function destroy() {
      _hideContextMenu();
      if (_shortcutsEl && _shortcutsEl.parentElement) _shortcutsEl.parentElement.removeChild(_shortcutsEl);
      _shortcutsEl = null;
      _listening.splice(0).forEach(function (off) { off(); });
      if (_bar) { _bar.innerHTML = ''; _bar = null; }
      _state.savedEl = null; _state.savedRange = null;
    }

    /* V4.135 — the inserts the right-click menu offers, by name, for a host's own menu (the lab notebook's `/` at the
     * start of a word in a paragraph). Save the caret first (saveCaret); the picker opens at (x, y) and inserts there. */
    var INSERTS = [
      { kind: 'cite', label: 'Citation', sub: 'A paper of the lab library', icon: 'books' },
      { kind: 'footnote', label: 'Footnote', sub: 'A numbered note at the foot of the page' },
      { kind: 'inline-eq', label: 'Inline equation', sub: 'One of the manuscript’s equations, in the sentence', icon: 'variable' },
      { kind: 'value', label: 'Value', sub: 'A value key or an inventory item', icon: 'key' },
      { kind: 'eq-ref', label: 'Equation reference', sub: 'Eq. N' },
      { kind: 'fig-ref', label: 'Figure reference', sub: 'Fig. N', icon: 'photo' },
      { kind: 'tab-ref', label: 'Table reference', sub: 'Table N', icon: 'table-cells' },
      { kind: 'sec-ref', label: 'Section reference', sub: 'Section N' },
    ];
    function openInsert(kind, x, y) {
      if (kind === 'cite') { _openCitationPopoverFallback(); return true; }
      if (kind === 'footnote') { _toolbarInsertFootnote({ getBoundingClientRect: function () { return { left: x, bottom: y }; } }); return true; }
      if (kind === 'inline-eq') { _openInlinePicker(x, y); return true; }
      if (kind === 'value') { if (!host.openValuePicker) return false; host.openValuePicker(null, { x: x, y: y }); return true; }
      if (kind === 'eq-ref') { _openRefPicker(x, y); return true; }
      if (kind === 'fig-ref') { _openFigRefPicker(x, y); return true; }
      if (kind === 'tab-ref') { _openTabRefPicker(x, y); return true; }
      if (kind === 'sec-ref') { _openSectionRefPicker(x, y); return true; }
      return false;
    }

    return {
      caret: _state,
      inserts: INSERTS,           // V4.135
      openInsert: openInsert,     // V4.135
      mountToolbar: mountToolbar,
      bindContextMenu: bindContextMenu,
      openPicker: _openPicker,
      saveCaret: _saveCaretFromCurrentFocus,
      insertAtCaret: _insertAtSavedCaret,
      insertInlineEquation: _insertInlineEquationAtSavedCaret,
      insertFigureReference: _insertFigureReferenceAtSavedCaret,
      openCitations: _openCitationPopoverFallback,
      autoAssignFloatLabel: _autoAssignFloatLabel,
      sectionIdForInsert: _resolveSectionIdForInsert,
      hideContextMenu: _hideContextMenu,
      readCharOffset: _readCharOffset,
      rangeFromCharOffset: _rangeFromCharOffset,
      destroy: destroy,
    };
  }

  root.PaperCorePickers = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
