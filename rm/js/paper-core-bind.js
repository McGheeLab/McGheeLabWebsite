/* paper-core-bind.js — V4.128 — a paragraph's text bound to the element it is written in, and where the writer is.
 *
 * Plan: CodeLog/ClaudesPlan/V4.128_paper_core_bind.md (phase 5 of the paper program, slice 5).
 *
 *   var B = PaperCoreBind.create(session, render, host);
 *   B.bindYTextToContentEditable(yText, el, opts) → unbind      a paragraph (chips while written, prose when not)
 *   B.bindYTextToInput(yText, el, opts) → unbind                a label or caption in an <input> or <textarea>
 *   B.focus                     { el, caret }: the paragraph last written in and the caret there (for inserts)
 *   B.rememberFocus(el), readCaretCharOffset, setCaretCharOffset, setCaretFromPoint, readRangeCharOffsets,
 *   serializeChipDom, textDiff, applyDeltaToOffset, handleListKey, wrapSelectionInTokens, toggleListAtSelection,
 *   richTextKeydownHandler, replaceParagraphRange
 *
 * host:
 *   openPicker(x, y, spec)      the picker the footnote editor opens in (the pickers core's, paper-core-pickers.js)
 *   openCitationEditor(opts)    the citation editor, for a click on a citation chip
 *   onFocus(el)                 the writer moved to another paragraph (the RM page mirrors its outline in the sidebar)
 *   onCite(el) → bool           optional (V4.131): Cmd+K in a paragraph; true when the host opened its citation picker
 *
 * Moved from rm/js/paper-editor.js without rewriting, then (V4.128): each binding writes with an origin of its own,
 * so two bindings of one paragraph keep each other up to date; a change from elsewhere to the paragraph being
 * written keeps the caret where it was; and nothing is written or redrawn while an input method is composing.
 */
(function (root) {
  'use strict';

  function create(session, render, host) {
    if (!session || !session.state) throw new Error('PaperCoreBind: a session is required');
    if (!render) throw new Error('PaperCoreBind: the renderers are required');
    host = host || {};
    ['openPicker', 'openCitationEditor', 'onFocus'].forEach(function (k) { if (typeof host[k] !== 'function') throw new Error('PaperCoreBind: host.' + k + ' is required'); });
    var state = session.state;
    var renderParagraphHtml = render.renderParagraphHtml, renderChipsOnlyHtml = render.renderChipsOnlyHtml,
      applyRendered = render.applyRendered, escapeHtmlForCE = render.escapeHtmlForCE, escapeHtml = render.escapeHtml,
      _sanitizeFootnoteText = render._sanitizeFootnoteText;
    var focus = { el: null, caret: 0 };   // the paragraph last written in, and the caret there

    function rememberFocus(el) {
      focus.el = el;
      focus.caret = readCaretCharOffset(el) || 0;
      /* V3.197 — mirror the focused paragraph's skeleton in the sidebar. */
      host.onFocus(el);
      /* V3.334 — notify the Writing Guide tab of the focused section/block.
       * rememberFocus fires on every keystroke, so only dispatch when the
       * resolved section or block id actually changes. */
      _notifyFocusChanged(el);
    }

    /* V3.334 — resolve + broadcast the focus context for paper-writing-guide.js. */
    var _lastGuideFocusKey = null;

    function _notifyFocusChanged(el) {
      var sectionId = null, sectionKind = null, blockId = null, blockKind = null;
      if (el && el.closest) {
        var secEl = el.closest('.pe-section[data-section-id]');
        if (secEl) { sectionId = secEl.dataset.sectionId; sectionKind = secEl.dataset.sectionKind || null; }
        var blkEl = el.closest('.pe-block[data-block-id]');
        if (blkEl) { blockId = blkEl.dataset.blockId; blockKind = blkEl.dataset.kind || null; }
      }
      var key = sectionId + '|' + blockId;
      if (key === _lastGuideFocusKey) return;
      _lastGuideFocusKey = key;
      try {
        session.emit('paper-focus-changed', { sectionId: sectionId, sectionKind: sectionKind, blockId: blockId, blockKind: blockKind });
      } catch (e) {}
    }

    /* V3.157 — open the citation popover in edit mode for an existing
     * citation chip. The chip span carries data-cite-src-start/end (the
     * byte range in the paragraph's Y.Text source that produced this
     * group) plus data-cite-keys (semicolon-joined initial selection).
     * Commit replaces the byte range with a fresh `[@k1; @k2]` token
     * (or removes it entirely when no keys remain). */
    function _openCitationEditor(paragraphEl, yText, groupEl) {
      var srcStart = parseInt(groupEl.dataset.citeSrcStart, 10);
      var srcEnd = parseInt(groupEl.dataset.citeSrcEnd, 10);
      if (isNaN(srcStart) || isNaN(srcEnd)) return;
      var initialKeys = (groupEl.dataset.citeKeys || '').split(';').filter(Boolean);
      var initialNarrative = groupEl.dataset.citeNarrative === '1';   // V3.344
      /* Stash the paragraph element on lastFocused so the commit path
       * (which routes through replaceParagraphRange + execCommand) lands
       * in the right contenteditable. */
      focus.el = paragraphEl;
      host.openCitationEditor({
        anchorEl: groupEl,
        editing: true,
        initialKeys: initialKeys,
        initialNarrative: initialNarrative,
        title: 'Edit citation (' + initialKeys.length + ' key' + (initialKeys.length === 1 ? '' : 's') + ')',
        onPickKeys: function (keys, narrative) {
          /* Source-text offsets reflect the SOURCE state at render time.
           * Once the contenteditable focuses, its DOM is the source text
           * via the focus handler — so srcStart/srcEnd map directly to
           * positions in el.textContent. */
          var newToken = '';
          if (keys.length) {
            newToken = (narrative && keys.length === 1)
              ? '[@*' + keys[0] + ']'
              : '[@' + keys.join('; @') + ']';
          }
          replaceParagraphRange(paragraphEl, srcStart, srcEnd, newToken);
        },
        onRemove: function () {
          replaceParagraphRange(paragraphEl, srcStart, srcEnd, '');
        },
      });
    }

    /* V3.157 / V3.159 — edit-mode helper. Replaces the source-text
     * range [srcStart, srcEnd) inside `paragraphEl` with `newText`.
     * Used by the click-on-citation-chip flow: the chip span carries
     * data-cite-src-start/end (render-time stamp) and the popover
     * replaces those bytes with the new `[@k1; @k2]` token.
     *
     * V3.159: walks BOTH text nodes (each char = 1 byte) AND atomic
     * chips (each chip's `data-src.length` = N bytes, range must align
     * to the chip's outer boundary since chips are contenteditable=false
     * and can't be split). When inserting non-empty newText, builds a
     * chip span via renderChipsOnlyHtml so the replacement renders as
     * an atomic chip immediately rather than as raw bracket text. */
    function replaceParagraphRange(paragraphEl, srcStart, srcEnd, newText) {
      if (!paragraphEl) return false;
      paragraphEl.focus();
      var startNode = null, startOff = 0, endNode = null, endOff = 0;
      var charCount = 0;
      function visit(parent) {
        for (var i = 0; i < parent.childNodes.length; i++) {
          if (startNode && endNode) return;
          var node = parent.childNodes[i];
          if (node.nodeType === Node.TEXT_NODE) {
            var len = node.length;
            var next = charCount + len;
            if (!startNode && srcStart >= charCount && srcStart <= next) {
              startNode = node; startOff = srcStart - charCount;
            }
            if (!endNode && srcEnd >= charCount && srcEnd <= next) {
              endNode = node; endOff = srcEnd - charCount;
            }
            charCount = next;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.dataset && node.dataset.src) {
              var chipLen = node.dataset.src.length;
              var nextC = charCount + chipLen;
              if (!startNode && srcStart >= charCount && srcStart <= nextC) {
                startNode = parent;
                startOff = (srcStart === charCount) ? i : i + 1;
              }
              if (!endNode && srcEnd >= charCount && srcEnd <= nextC) {
                endNode = parent;
                endOff = (srcEnd === charCount) ? i : i + 1;
              }
              charCount = nextC;
            } else if (node.tagName === 'BR') {
              var nextB = charCount + 1;
              if (!startNode && srcStart >= charCount && srcStart <= nextB) {
                startNode = parent;
                startOff = (srcStart === charCount) ? i : i + 1;
              }
              if (!endNode && srcEnd >= charCount && srcEnd <= nextB) {
                endNode = parent;
                endOff = (srcEnd === charCount) ? i : i + 1;
              }
              charCount = nextB;
            } else {
              visit(node);
            }
          }
        }
      }
      visit(paragraphEl);
      if (!startNode || !endNode) {
        console.warn('[paper-editor] replaceParagraphRange: source range not found');
        return false;
      }
      var range = document.createRange();
      range.setStart(startNode, startOff);
      range.setEnd(endNode, endOff);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      range.deleteContents();
      if (newText) {
        try {
          var chipHtml = renderChipsOnlyHtml(newText);
          var tpl = document.createElement('template');
          tpl.innerHTML = chipHtml;
          /* V3.649 — insert the WHOLE fragment. This used to insert
           * `tpl.content.firstChild` only, which was invisible while every
           * caller replaced a single token (a footnote or a citation group
           * renders to exactly one chip node). A multi-line replacement
           * renders to text/<br>/text/<br>/text, and all but the first node
           * was silently dropped — turning three lines into one. Capture
           * lastChild BEFORE inserting: insertNode empties the fragment. */
          var frag = tpl.content;
          var lastNode = frag.lastChild;
          if (lastNode) {
            range.insertNode(frag);
            var after = document.createRange();
            after.setStartAfter(lastNode);
            after.collapse(true);
            sel.removeAllRanges();
            sel.addRange(after);
          } else {
            range.insertNode(document.createTextNode(newText));
          }
        } catch (e3) {
          try { range.insertNode(document.createTextNode(newText)); } catch (e4) {}
        }
      }
      paragraphEl.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return true;
    }

    /* V3.650 — the standard list keys, applied in SOURCE space and repainted,
     * rather than by mutating the live DOM: the source is the thing that has
     * to stay correct, and repainting through the same renderer guarantees
     * the DOM the caret walkers see is the one the renderer would produce.
     *
     * Enter        — new item at the same depth (empty item → leave the list)
     * Tab / S-Tab  — indent / outdent one level
     * Backspace    — at the very start of an item, outdent, then unlist
     *
     * Returns true when it handled the key. */
    function handleListKey(ev, el, repaint) {
      var PS = window.PaperSchemas;
      if (!PS || !PS.listLineMatch) return false;
      var key = ev.key;
      if (key !== 'Enter' && key !== 'Tab' && key !== 'Backspace') return false;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return false;
      if (key === 'Enter' && ev.shiftKey) return false;   // Shift+Enter = plain break

      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return false;
      if (!sel.getRangeAt(0).collapsed) return false;     // ranged edits: browser default

      var src = serializeChipDom(el);
      var caret = readCaretCharOffset(el);
      if (caret == null) return false;

      var lineStart = src.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
      var nlAt = src.indexOf('\n', caret);
      var lineEnd = (nlAt === -1) ? src.length : nlAt;
      var line = src.slice(lineStart, lineEnd);
      var m = PS.listLineMatch(line);
      if (!m) return false;                               // not in a list: default

      var head = src.slice(0, lineStart);
      var tail = src.slice(lineEnd);                      // starts with \n, or empty
      var next, nextLine, nextCol;
      /* Caret is tracked as (line index, column) across the renumber pass,
       * because renumbering can change the width of any marker ("9. " ->
       * "10. ") and a raw offset would drift. */
      var lineIdx = head ? head.split('\n').length - 1 : 0;

      if (key === 'Enter') {
        if (!m.content.trim()) {
          /* Empty item + Enter leaves the list — the item becomes a blank
           * prose line, exactly like every other editor. */
          next = head + tail;
          nextLine = lineIdx;
          nextCol = 0;
        } else {
          var marker = (m.listType === 'number') ? '1. ' : '- ';
          var carried = m.indent + marker;
          /* Split the item at the caret: text to the right of the caret moves
           * down to the new item, which is what Enter does mid-item. */
          var col = caret - lineStart;
          next = head + line.slice(0, col) + '\n' + carried + line.slice(col) + tail;
          nextLine = lineIdx + 1;
          nextCol = carried.length;
        }
      } else if (key === 'Tab') {
        if (ev.shiftKey && !m.indent.length) return false;   // already flush left
        if (!ev.shiftKey && m.depth >= 3) return false;      // parser caps nesting at 3
        var newIndent = ev.shiftKey ? m.indent.slice(2) : ('  ' + m.indent);
        next = head + newIndent + line.slice(m.indent.length) + tail;
        nextLine = lineIdx;
        nextCol = Math.max(0, (caret - lineStart) + (ev.shiftKey ? -2 : 2));
      } else {
        /* Backspace, only at the very start of the item's own text: outdent
         * one level, or strip the marker when already flush left. */
        if (caret !== lineStart + m.indent.length + m.markerLength) return false;
        if (m.indent.length) {
          next = head + m.indent.slice(2) + line.slice(m.indent.length) + tail;
          nextLine = lineIdx;
          nextCol = (caret - lineStart) - 2;
        } else {
          next = head + m.content + tail;
          nextLine = lineIdx;
          nextCol = 0;
        }
      }

      if (PS.renumberOrderedRuns) next = PS.renumberOrderedRuns(next);

      /* (line, col) -> absolute offset against the FINAL source. */
      var finalLines = next.split('\n');
      var offset = 0;
      for (var i = 0; i < Math.min(nextLine, finalLines.length - 1); i++) {
        offset += finalLines[i].length + 1;
      }
      offset += Math.min(nextCol, (finalLines[Math.min(nextLine, finalLines.length - 1)] || '').length);

      ev.preventDefault();
      repaint(next, offset);
      return true;
    }

    /* V3.159 — read back source text from a chip-mode contenteditable.
     * Walks children: text nodes contribute their text; chip elements
     * (anything with a data-src attribute) contribute their data-src
     * (the original source token); <br> contributes '\n'; everything
     * else recurses for inner content. The serialized string MUST be
     * identical to what the user would see if the chip-mode renderer
     * were re-applied, so the binding's diff against lastValue produces
     * the correct Y.Text mutations. */
    /* V3.649 — block elements are line breaks too.
     *
     * This used to recurse into every non-chip element with NO separator, so
     * `- a<div>- b</div>` serialized to `- a- b`. That matters because
     * pressing Enter in a contenteditable does not produce a <br> in Chrome
     * or Safari — it wraps the new line in a <div>. So every newline the
     * writer typed into a paragraph body was silently dropped on the way
     * back into the Y.Text: multi-line prose collapsed to one line, and a
     * typed list came back as "- a- b- c" all on one line, which is exactly
     * what Alex reported. (V3.649 also stops the divs being created at all —
     * see the Enter handler in bindYTextToContentEditable — but this has to
     * be correct anyway for content typed before that landed, and for paste.)
     */
    var _BLOCK_TAGS = {
      DIV: 1, P: 1, LI: 1, UL: 1, OL: 1, BLOCKQUOTE: 1, PRE: 1, SECTION: 1,
      ARTICLE: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, TR: 1,
    };

    function serializeChipDom(node) {
      var acc = { s: '' };
      _serializeChipInto(node, acc, true);
      return acc.s;
    }

    function _serializeChipInto(node, acc, isRoot) {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) { acc.s += node.nodeValue || ''; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      /* Atomic chip — its data-src is the canonical source token. */
      if (node.dataset && node.dataset.src) { acc.s += node.dataset.src; return; }
      if (node.tagName === 'BR') { acc.s += '\n'; return; }
      /* A block boundary starts a new line — unless we are at the very start
       * or the previous node already ended one (`text<br><div>x</div>` must
       * not produce a blank line). */
      if (!isRoot && _BLOCK_TAGS[node.tagName] &&
          acc.s && acc.s.charAt(acc.s.length - 1) !== '\n') {
        acc.s += '\n';
      }
      /* Recurse for any other element (e.g. <span> wrappers Chrome
       * sometimes inserts around composed text). */
      for (var i = 0; i < node.childNodes.length; i++) {
        _serializeChipInto(node.childNodes[i], acc, false);
      }
    }

    /** Bind a Y.Text to a contenteditable element. Plain-text source under the
     * hood; when the element isn't focused, opts.renderHtml(text) → string is
     * called and the result is set as innerHTML. Click → revert to plain
     * source for editing → blur → re-render.
     *
     * opts.renderHtml defaults to renderParagraphHtml (math + citations). */
    function bindYTextToContentEditable(yText, el, opts) {
      opts = opts || {};
      /* V4.128 — this binding's own origin. Every binding used to write as 'local-input' and skip 'local-input', so a
       * second binding of the same paragraph (the page and a card in the notebook) never heard the first. */
      var origin = { binding: 'paragraph' };
      var composing = false;       // an input method (Japanese, Chinese, accents on some keyboards) is composing
      var heldDeltas = [];         // changes from elsewhere that arrived while it was, in order
      var renderFn = opts.renderHtml || renderParagraphHtml;
      /* V3.649 — chip mode (focused) has its own renderer so a paragraph body
       * can lay its list lines out while still showing editable source. */
      var chipFn = opts.renderChipsHtml || renderChipsOnlyHtml;
      /* V3.216 — `onRendered(el)` fires after every full-HTML render
       * (initial bind, blur, remote update while unfocused, equation-
       * library refresh). Used by paper-blocks.js to overlay anchored
       * comment highlights on freshly rendered paragraph bodies. */
      var onRendered = opts.onRendered || null;
      function fireOnRendered() {
        if (!onRendered) return;
        try { onRendered(el); } catch (e) { console.error(e); }
      }
      el.contentEditable = opts.readOnly ? 'false' : 'true';
      el.spellcheck = true;
      var lastValue = yText.toString();
      if (document.activeElement === el) {
        el.textContent = lastValue;
        el.dataset.empty = lastValue ? 'false' : 'true';
      } else {
        applyRendered(el, lastValue, renderFn, fireOnRendered);
      }

      // Plain-text paste only.
      el.addEventListener('paste', function (e) {
        if (opts.readOnly) { e.preventDefault(); return; }
        e.preventDefault();
        var text = (e.clipboardData || window.clipboardData).getData('text/plain');
        document.execCommand('insertText', false, text);
      });

      /* V3.647 — survive the focus-time re-render with the caret where the
       * user actually clicked.
       *
       * The focus handler below replaces this element's innerHTML with
       * chip-mode HTML, which destroys the caret the browser had just placed
       * from the click. What's left is a selection collapsed at offset 0 —
       * or no selection at all, in which case paper-equations'
       * `_saveCaretFromCurrentFocus` falls back to the END of the paragraph.
       * Either way the next "Insert citation" lands somewhere the user never
       * pointed at: the "it bumps me off the location I'm trying to insert
       * at, and it happens when I click into the text the first time" half of
       * the bug. The click POINT survives the swap, so re-derive the caret
       * from it against the freshly rendered DOM. */
      var clickPt = null;    // last mousedown on this element
      var pendingPt = null;  // promoted by the focus handler; consumed on mouseup
      el.addEventListener('mousedown', function (ev) {
        if (opts.readOnly) return;
        clickPt = { x: ev.clientX, y: ev.clientY, t: Date.now() };
      });
      function applyCaretPoint(pt) {
        if (!pt || Date.now() - pt.t > 2000) return;
        var sel = window.getSelection();
        /* A drag-selection that survived the swap is the user's — leave it. */
        if (sel && sel.rangeCount && !sel.getRangeAt(0).collapsed &&
            el.contains(sel.getRangeAt(0).startContainer)) return;
        setCaretFromPoint(el, pt.x, pt.y);
      }

      el.addEventListener('focus', function () {
        /* V3.159 — show chip-mode HTML when focused so atomic
         * `[@cite]` / `[!eqi:…]` / `[!eqr:…]` / `[!fig:…]` / `[!tab:…]`
         * tokens render as their pretty chips even while editing. Source
         * is still tracked in `lastValue` (= yText.toString()); the
         * input handler reads source back via `serializeChipDom(el)`. */
        if (opts.readOnly) return;
        var src = yText.toString();
        el.innerHTML = chipFn(src);
        lastValue = src;
        el.dataset.empty = src ? 'false' : 'true';
        /* V3.218 — re-apply highlights on top of the chip-mode HTML so
         * commented spans stay visible while the user edits. */
        fireOnRendered();
        /* V3.647 — restore the caret the innerHTML above discarded, and
         * record the focus now instead of waiting for the first
         * keyup/mouseup (a Tab into the element never fires either). The
         * mouseup handler re-applies the same point afterwards, so the
         * browser's own default selection handling can't win the race. */
        pendingPt = clickPt;
        clickPt = null;
        applyCaretPoint(pendingPt);
        rememberFocus(el);
      });

      /* V3.157 — click on a rendered citation group opens the popover
       * in edit mode pre-filled with the group's existing keys. We
       * intercept on `mousedown` capture phase so the contenteditable's
       * default click-to-focus behavior doesn't run (and thereby trigger
       * the focus handler that would swap the rendered chip back to
       * source text before we can read its data-cite-* attributes). */
      el.addEventListener('mousedown', function (ev) {
        if (opts.readOnly) return;
        /* V3.345 — footnote chip → a text editor over the chip's source byte
         * range. Checked before the cite group since both are atomic chips
         * inside the same contenteditable.
         * V3.648 — edited in the picker's inline form anchored on the chip,
         * not a window.prompt box. */
        var fnEl = ev.target && ev.target.closest && ev.target.closest('.pe-footnote-chip');
        if (fnEl && el.contains(fnEl) && fnEl.dataset.fnSrcStart != null) {
          ev.preventDefault();
          ev.stopPropagation();
          var fnStart = parseInt(fnEl.dataset.fnSrcStart, 10);
          var fnEnd = parseInt(fnEl.dataset.fnSrcEnd, 10);
          var currentText = (fnEl.dataset.src || '').replace(/^\[\^/, '').replace(/\]$/, '');
          var fnRect = fnEl.getBoundingClientRect();
          if (!host.openPicker) return;
          host.openPicker(fnRect.left, fnRect.bottom + 6, {
            title: 'Footnote', emptyMsg: '', renderRowMode: 'plain', rows: [],
            form: {
              title: 'Edit footnote',
              fields: [{
                key: 'text', label: 'Note text', value: currentText,
                placeholder: 'Measured on the 2026-04 calibration.',
                hint: 'Clear the field and save to remove the footnote.',
              }],
              submitLabel: 'Save',
              backLabel: 'Cancel',
              onSubmit: function (vals, handle) {
                handle.close();
                var next = _sanitizeFootnoteText(vals.text);
                replaceParagraphRange(el, fnStart, fnEnd, next ? '[^' + next + ']' : '');
              },
            },
          });
          return;
        }
        /* V3.645 — value / inventory chip → the "where is this used"
         * fold-out. Same capture-phase reasoning as above: the chip's
         * data-* attributes are gone once focus swaps in chip-mode HTML. */
        var valEl = ev.target && ev.target.closest &&
          ev.target.closest('.pe-val-chip, .pe-item-chip');
        if (valEl && el.contains(valEl)) {
          var vKey = valEl.dataset.valKey || valEl.dataset.itemKey || '';
          if (vKey) {
            ev.preventDefault();
            ev.stopPropagation();
            session.emit('paper-value-chip-click', { key: vKey, anchor: valEl });
            return;
          }
        }
        var groupEl = ev.target && ev.target.closest && ev.target.closest('.pe-cite-group');
        if (!groupEl || !el.contains(groupEl)) return;
        if (groupEl.dataset.citeSrcStart == null) return;
        ev.preventDefault();
        ev.stopPropagation();
        _openCitationEditor(el, yText, groupEl);
      }, true);

      /* Track caret across blur so Cmd+K's citation popover can insert at the
       * right spot in the right element. The contenteditable loses native
       * selection on blur; we save the offset to a module-level var. */
      /* V3.649 — Enter must produce a <br>, not a <div>.
       *
       * Chrome and Safari wrap a new line in a <div>; the chip-mode renderer
       * emits <br>. Two things break when the DOM disagrees with the
       * renderer: `serializeChipDom` has to guess at block boundaries, and —
       * worse — `readCaretCharOffset` / `_rangeFromCharOffset` count a <br>
       * as one source character but a <div> boundary as zero, so every caret
       * offset past the first line was short by one per line. That silently
       * misplaced inserted citations and values in any multi-line paragraph.
       * Forcing the line break keeps the live DOM identical to what the
       * renderer would produce for the same source. */
      el.addEventListener('keydown', function (ev) {
        if (opts.readOnly) return;
        if (ev.defaultPrevented) return;
        /* V3.650 — Enter / Tab / Backspace inside a list line get the standard
         * list behaviour. Only bindings that opted into the body renderer have
         * lists at all, so the plain chip renderer is untouched. */
        if (opts.renderChipsHtml && handleListKey(ev, el, function (nextSrc, nextCaret) {
          el.innerHTML = chipFn(nextSrc);
          el.dataset.empty = nextSrc ? 'false' : 'true';
          setCaretCharOffset(el, nextCaret);
          /* The input handler diffs serializeChipDom(el) against lastValue and
           * writes the minimal Y.Text mutation — one path for every edit. */
          el.dispatchEvent(new InputEvent('input', { bubbles: true }));
          rememberFocus(el);
        })) return;
        if (ev.key !== 'Enter' || ev.shiftKey || ev.metaKey || ev.ctrlKey || ev.altKey) return;
        var ok = false;
        try { ok = document.execCommand('insertLineBreak'); } catch (e) { ok = false; }
        if (!ok) {
          try {
            var sel = window.getSelection();
            if (sel && sel.rangeCount) {
              var r = sel.getRangeAt(0);
              r.deleteContents();
              var br = document.createElement('br');
              r.insertNode(br);
              var after = document.createRange();
              after.setStartAfter(br);
              after.collapse(true);
              sel.removeAllRanges();
              sel.addRange(after);
              ok = true;
            }
          } catch (e2) { ok = false; }
        }
        if (!ok) return;                       // let the browser do its thing
        ev.preventDefault();
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      });

      el.addEventListener('keyup',     function () { rememberFocus(el); });
      el.addEventListener('mouseup',   function () {
        /* V3.647 — the click that focused this element re-rendered it out
         * from under the browser's caret. Re-apply the click point here, once
         * the default mousedown/mouseup selection handling has finished. */
        if (pendingPt) { applyCaretPoint(pendingPt); pendingPt = null; }
        rememberFocus(el);
      });
      el.addEventListener('input',     function () { rememberFocus(el); }, true);

      el.addEventListener('blur', function () {
        if (composing) endComposition();   // V4.128 — a browser that blurs before ending the composition keeps it
        // Re-render on blur using the provided renderFn.
        pendingPt = null;   // V3.647 — never replay a point into a later click
        clickPt = null;
        var v = yText.toString();
        lastValue = v;
        applyRendered(el, v, renderFn, fireOnRendered);
      });

      el.addEventListener('input', function () {
        if (opts.readOnly) return;
        if (composing) return;   // V4.128 — written once, when the input method is done (compositionend below)
        /* V3.159 — serialize via data-src so chips contribute their
         * original source token. `el.textContent` would return the
         * visible chip-label text (e.g. "Smith 2024" not "[@smith2024]"),
         * making the diff wrong. */
        var newVal = serializeChipDom(el);
        if (newVal === lastValue) return;
        var diff = textDiff(lastValue, newVal);
        lastValue = newVal;
        if (!diff) return;
        yText.doc.transact(function () {
          if (diff.removed > 0) yText.delete(diff.pos, diff.removed);
          if (diff.inserted) yText.insert(diff.pos, diff.inserted);
        }, origin);
        el.dataset.empty = newVal ? 'false' : 'true';
        if (opts.onLocalChange) opts.onLocalChange();
      });

      /* V4.128 — an input method builds a character over several keystrokes, and the browser rewrites the element as
       * it goes. Writing or redrawing in the middle of that breaks the character. Write it when it is done, then
       * draw anything that arrived meanwhile. */
      el.addEventListener('compositionstart', function () { composing = true; });
      el.addEventListener('compositionend', endComposition);
      function endComposition() {
        if (!composing) return;
        composing = false;
        if (!heldDeltas.length) {
          el.dispatchEvent(new InputEvent('input', { bubbles: true }));   // the one write path; a no-op if nothing changed
          return;
        }
        /* Changes arrived while composing. The element still shows the text before them plus what was composed, so
         * the composed edit is found against that older text and written where it now belongs: each held change
         * moves it, as it moves the caret. */
        var deltas = heldDeltas; heldDeltas = [];
        var mapR = function (o) { for (var i = 0; i < deltas.length; i++) o = applyDeltaToOffset(o, deltas[i]); return o; };
        var dom = opts.readOnly ? lastValue : serializeChipDom(el);
        var diff = dom === lastValue ? null : textDiff(lastValue, dom);
        var mapFn = mapR;
        if (diff) {
          var a = mapR(diff.pos), b = diff.removed > 0 ? Math.max(a, mapR(diff.pos + diff.removed)) : a;
          var ins = diff.inserted.length;
          yText.doc.transact(function () {
            if (b > a) yText.delete(a, b - a);
            if (ins) yText.insert(a, diff.inserted);
          }, origin);
          /* the caret is in the composed text's coordinates: before the edit, inside it, or after it */
          mapFn = function (c) {
            if (c <= diff.pos) return mapR(c);
            if (c >= diff.pos + ins) return a + ins + (mapR(c - ins + diff.removed) - b);
            return a + (c - diff.pos);
          };
          if (opts.onLocalChange) opts.onLocalChange();
        }
        redrawKeepingCaret(mapFn);
        if (opts.onRemoteChange) opts.onRemoteChange();
      }

      /* V4.128 (audit C2) — a change from elsewhere to the paragraph being written used to redraw it and drop the caret
       * at the start. The caret (or selection) is read in the element as it stands and moved by what arrived
       * (`move`, from the change's delta); without one, by the difference between the old text and the new. */
      function redrawKeepingCaret(move) {
        var newVal = yText.toString();
        var sel = null;
        try { sel = readRangeCharOffsets(el); } catch (e) { sel = null; }
        if (!move) {
          var d = textDiff(lastValue, newVal);
          move = function (o) {
            if (!d || o <= d.pos) return o;
            if (o >= d.pos + d.removed) return o - d.removed + d.inserted.length;
            return d.pos + d.inserted.length;
          };
        }
        lastValue = newVal;
        el.innerHTML = chipFn(newVal);
        el.dataset.empty = newVal ? 'false' : 'true';
        fireOnRendered();
        if (sel) {
          var a = move(sel.start), b = move(sel.end);
          try { setRangeCharOffsets(el, a, b); } catch (e) { /* the caret stays where the browser put it */ }
        }
        return true;
      }

      var observer = function (event, transaction) {
        if (transaction.origin === origin) return;   // V4.128 — only this binding's own writes
        var newVal = yText.toString();
        if (document.activeElement === el) {
          /* While focused the element shows chips with the source around them. A change from elsewhere (a
           * co-author, another binding of this paragraph, an accepted suggestion) is drawn in, and the caret
           * stays where the writer had it (V4.128, C2); during an input method's composition it waits. */
          if (composing) { heldDeltas.push(event.delta); return; }
          if (newVal === lastValue) return;
          redrawKeepingCaret(function (o) { return applyDeltaToOffset(o, event.delta); });
        } else {
          // Not focused — re-render via the provided renderFn (full
          // rendering with KaTeX, etc.).
          if (newVal === lastValue) return;
          lastValue = newVal;
          applyRendered(el, newVal, renderFn, fireOnRendered);
        }
        if (opts.onRemoteChange) opts.onRemoteChange();
      };
      yText.observe(observer);

      /* V3.109 — re-render the rendered HTML when the equation library
       * or document-order numbering changes, so [!eqi:] / [!eqr:] chips
       * stay in sync without requiring a focus blur on every binding.
       * Skipped while the element is focused (user is editing source). */
      var onEquationsChanged = function () {
        if (document.activeElement === el) return;
        var v = yText.toString();
        // Cheap optimization: only re-render if the source actually
        // contains an equation token. Saves work on prose without any.
        /* V3.344 — `[@` included so numeric citation chips renumber when
         * citations are added/moved elsewhere in the doc. */
        /* V3.645 — `[!val:` added so a value edit repaints chips already
         * on screen. `[@item:` needs no entry: it is covered by the
         * `[@` test. Miss this and changing a value looks exactly like
         * the edit failed to save. */
        if (v.indexOf('[!eqi:') === -1 && v.indexOf('[!eqr:') === -1 && v.indexOf('[!fig:') === -1 && v.indexOf('[!tab:') === -1 && v.indexOf('[!val:') === -1 && v.indexOf('[@') === -1) return;
        applyRendered(el, v, renderFn, fireOnRendered);
      };
      var offEquations = session.on('paper-equations-changed', onEquationsChanged);
      /* V3.645 — the Values page fires its own event; same repaint. */
      var offValues = session.on('paper-values-changed', onEquationsChanged);

      return function unbind() {
        yText.unobserve(observer);
        offEquations();
        offValues();
      };
    }

    /** Bind a Y.Text to an <input type="text"> or <textarea>. */
    function bindYTextToInput(yText, el, opts) {
      opts = opts || {};
      el.disabled = !!opts.readOnly;
      var lastValue = yText.toString();
      el.value = lastValue;

      var origin = { binding: 'input' };   // V4.128 — its own, as above
      el.addEventListener('input', function () {
        if (opts.readOnly) return;
        var newVal = el.value;
        if (newVal === lastValue) return;
        var diff = textDiff(lastValue, newVal);
        lastValue = newVal;
        if (!diff) return;
        yText.doc.transact(function () {
          if (diff.removed > 0) yText.delete(diff.pos, diff.removed);
          if (diff.inserted) yText.insert(diff.pos, diff.inserted);
        }, origin);
        if (opts.onLocalChange) opts.onLocalChange();
      });

      var observer = function (event, transaction) {
        if (transaction.origin === origin) return;
        var newVal = yText.toString();
        if (newVal === lastValue && newVal === el.value) return;
        var caretStart = el.selectionStart, caretEnd = el.selectionEnd;
        if (caretStart != null) caretStart = applyDeltaToOffset(caretStart, event.delta);
        if (caretEnd   != null) caretEnd   = applyDeltaToOffset(caretEnd,   event.delta);
        el.value = newVal;
        lastValue = newVal;
        if (document.activeElement === el && caretStart != null) {
          try { el.setSelectionRange(caretStart, caretEnd != null ? caretEnd : caretStart); } catch (e) {}
        }
        if (opts.onRemoteChange) opts.onRemoteChange();
      };
      yText.observe(observer);
      return function unbind() { yText.unobserve(observer); };
    }

    /** Compute a minimal {pos, removed, inserted} diff between two strings. */
    function textDiff(oldStr, newStr) {
      var prefix = 0;
      var minLen = Math.min(oldStr.length, newStr.length);
      while (prefix < minLen && oldStr.charCodeAt(prefix) === newStr.charCodeAt(prefix)) prefix++;
      var suffix = 0;
      var maxSuffix = minLen - prefix;
      while (suffix < maxSuffix &&
             oldStr.charCodeAt(oldStr.length - 1 - suffix) === newStr.charCodeAt(newStr.length - 1 - suffix)) {
        suffix++;
      }
      var removed = oldStr.length - prefix - suffix;
      var inserted = newStr.slice(prefix, newStr.length - suffix);
      if (removed === 0 && !inserted) return null;
      return { pos: prefix, removed: removed, inserted: inserted };
    }

    /** Adjust a caret offset based on a Yjs delta (array of {retain,insert,delete}). */
    function applyDeltaToOffset(offset, delta) {
      var pos = 0;
      for (var i = 0; i < delta.length; i++) {
        var op = delta[i];
        if (op.retain != null) {
          pos += op.retain;
        } else if (op.insert != null) {
          var len = typeof op.insert === 'string' ? op.insert.length : 1;
          if (pos < offset) offset += len;
          pos += len;
        } else if (op.delete != null) {
          if (pos < offset) {
            offset = pos + Math.max(0, offset - pos - op.delete);
          }
        }
      }
      return offset;
    }

    /* V3.159 — chip-aware caret-offset helpers. The source-space char
     * offset must count chip `data-src.length` bytes (not the chip's
     * visible label text) so the saved offset round-trips correctly
     * when we restore the caret post-blur or post-rerender. */
    function readCaretCharOffset(el) {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      var range = sel.getRangeAt(0);
      if (!el.contains(range.endContainer)) return null;
      var target = range.endContainer;
      var targetOff = range.endOffset;
      var count = 0;
      var done = false;
      function visit(parent) {
        for (var i = 0; i < parent.childNodes.length; i++) {
          if (done) return;
          var node = parent.childNodes[i];
          /* When target === parent and i === targetOff, we've passed
           * the caret's parent-relative position. */
          if (node === target && target.nodeType === Node.TEXT_NODE) {
            count += targetOff;
            done = true;
            return;
          }
          if (parent === target && i === targetOff) {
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
        /* Caret is at end of `parent` (target === parent, targetOff === childCount). */
        if (parent === target && targetOff === parent.childNodes.length) {
          done = true;
        }
      }
      visit(el);
      return count;
    }

    function setCaretCharOffset(el, offset) {
      var sel = window.getSelection();
      var range = document.createRange();
      var found = false;
      var charCount = 0;
      function visit(parent) {
        for (var i = 0; i < parent.childNodes.length; i++) {
          if (found) return;
          var node = parent.childNodes[i];
          if (node.nodeType === Node.TEXT_NODE) {
            var next = charCount + node.length;
            if (offset >= charCount && offset <= next) {
              range.setStart(node, offset - charCount);
              range.collapse(true);
              found = true;
              return;
            }
            charCount = next;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.dataset && node.dataset.src) {
              var nextC = charCount + node.dataset.src.length;
              if (offset >= charCount && offset <= nextC) {
                range.setStart(parent, (offset === charCount) ? i : i + 1);
                range.collapse(true);
                found = true;
                return;
              }
              charCount = nextC;
            } else if (node.tagName === 'BR') {
              var nextB = charCount + 1;
              if (offset >= charCount && offset <= nextB) {
                range.setStart(parent, (offset === charCount) ? i : i + 1);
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
      sel.removeAllRanges();
      sel.addRange(range);
    }

    /* V3.647 — place a collapsed caret at a viewport point inside `el`.
     *
     * Used to re-derive the caret after the focus-time chip-mode re-render
     * has thrown away the one the browser placed from the click. A point that
     * resolves inside an atomic chip is nudged to just after it: chips are
     * contenteditable=false and `readCaretCharOffset` counts them as
     * `data-src.length` without walking in, so a caret parked inside one
     * reads back as the wrong source offset. */
    function setCaretFromPoint(el, x, y) {
      var range = null;
      try {
        if (document.caretRangeFromPoint) {
          range = document.caretRangeFromPoint(x, y);
        } else if (document.caretPositionFromPoint) {
          var pos = document.caretPositionFromPoint(x, y);
          if (pos && pos.offsetNode) {
            range = document.createRange();
            range.setStart(pos.offsetNode, pos.offset);
          }
        }
      } catch (e) { return false; }
      if (!range || !el.contains(range.startContainer)) return false;
      range.collapse(true);
      var node = range.startContainer;
      var nodeEl = (node.nodeType === Node.ELEMENT_NODE) ? node : node.parentElement;   // V4.131 — was `host`, which hid the core's host here
      var chip = (nodeEl && nodeEl.closest) ? nodeEl.closest('[data-src]') : null;
      if (chip && chip !== el && el.contains(chip)) {
        try { range.setStartAfter(chip); range.collapse(true); } catch (e) { return false; }
      }
      try {
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (e) { return false; }
      return true;
    }

    /* Expose the bindings + helpers to PaperBlocks for in-block use. */
    /* V3.107 — rich-text utilities. The paragraph block renders a small
     * toolbar above the body contenteditable; the toolbar's mousedown
     * handler calls these helpers to wrap the current selection in the
     * relevant markdown delimiters. Routes the insert through
     * `document.execCommand('insertText', ...)` so the contenteditable's
     * own input event fires and the existing Y.Text binding picks up the
     * diff — no special path. */
    function _findContenteditableAncestor(node) {
      var n = (node && node.nodeType === 1) ? node : (node && node.parentElement);
      while (n) {
        if (n.contentEditable === 'true' || n.isContentEditable) return n;
        n = n.parentElement;
      }
      return null;
    }

    function wrapSelectionInTokens(lhs, rhs) {
      rhs = (rhs == null) ? lhs : rhs;
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return false;
      var range = sel.getRangeAt(0);
      var ce = _findContenteditableAncestor(range.startContainer);
      if (!ce) return false;
      var selText = sel.toString();
      var hadSelection = selText.length > 0;
      var replacement = hadSelection ? (lhs + selText + rhs) : (lhs + rhs);
      var ok = false;
      try {
        ok = document.execCommand('insertText', false, replacement);
      } catch (e) { ok = false; }
      if (!ok) {
        // Fallback: replace via Range API and dispatch input.
        try {
          range.deleteContents();
          range.insertNode(document.createTextNode(replacement));
          ce.dispatchEvent(new InputEvent('input', { bubbles: true }));
        } catch (e2) { return false; }
      }
      // If empty original selection, move caret back by rhs.length so user
      // can type inside the tokens immediately.
      if (!hadSelection) {
        try {
          var s2 = window.getSelection();
          if (s2 && s2.rangeCount) {
            var r2 = s2.getRangeAt(0);
            var startNode = r2.startContainer;
            var startOffset = r2.startOffset;
            if (startNode.nodeType === 3 && startOffset >= rhs.length) {
              r2.setStart(startNode, startOffset - rhs.length);
              r2.setEnd(startNode, startOffset - rhs.length);
              s2.removeAllRanges();
              s2.addRange(r2);
            }
          }
        } catch (e3) { /* caret reposition is best-effort */ }
      }
      return true;
    }

    /* V3.649 — bullet / numbered lists in a paragraph body.
     *
     * Unlike bold/italic this is a LINE operation, not a selection wrap: it
     * takes every line the selection touches, toggles the marker on all of
     * them, and writes the result back through `replaceParagraphRange` —
     * which already knows how to map source offsets across atomic chips, so
     * a line containing a citation survives being turned into a list item.
     *
     * Re-applying the same marker strips it, like every other toggle. */
    function toggleListAtSelection(type) {
      var PS = window.PaperSchemas;
      if (!PS || !PS.toggleListLines) return false;

      var el = null;
      var active = document.activeElement;
      if (active && active.isContentEditable) el = active;
      else if (focus.el && document.body.contains(focus.el)) el = focus.el;
      if (!el) return false;

      var src = serializeChipDom(el);
      var off = readRangeCharOffsets(el);
      /* No live selection (the toolbar button was clicked after a blur) —
       * fall back to the remembered caret so the button still does something
       * sensible instead of silently no-opping. */
      var from = off ? off.start : (focus.caret || 0);
      var to = off ? off.end : from;
      if (to < from) { var tmp = from; from = to; to = tmp; }

      /* Grow the range to whole lines. */
      var lineStart = src.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
      var nl = src.indexOf('\n', to);
      var lineEnd = (nl === -1) ? src.length : nl;

      var lines = src.slice(lineStart, lineEnd).split('\n');
      var next = PS.toggleListLines(lines, type).join('\n');
      if (next === src.slice(lineStart, lineEnd)) return false;

      replaceParagraphRange(el, lineStart, lineEnd, next);
      return true;
    }

    /* Both ends of the current selection as source-space char offsets, or
     * null when the selection isn't inside `el`. Mirrors
     * readCaretCharOffset's chip-aware walk for the START container too. */
    /* V4.128 — put a selection back by source offsets (start = end: a caret) */
    function setRangeCharOffsets(el, start, end) {
      setCaretCharOffset(el, start);
      if (end === start) return;
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var a = sel.getRangeAt(0).cloneRange();
      setCaretCharOffset(el, end);
      var b = sel.getRangeAt(0);
      sel.setBaseAndExtent(a.startContainer, a.startOffset, b.startContainer, b.startOffset);
    }
    function readRangeCharOffsets(el) {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      var range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
      function walk(target, targetOff) {
        var count = 0, done = false;
        function visit(parent) {
          for (var i = 0; i < parent.childNodes.length; i++) {
            if (done) return;
            var node = parent.childNodes[i];
            if (node === target && target.nodeType === Node.TEXT_NODE) {
              count += targetOff; done = true; return;
            }
            if (parent === target && i === targetOff) { done = true; return; }
            if (node.nodeType === Node.TEXT_NODE) {
              count += node.length;
            } else if (node.nodeType === Node.ELEMENT_NODE) {
              if (node.dataset && node.dataset.src) count += node.dataset.src.length;
              else if (node.tagName === 'BR') count += 1;
              else visit(node);
            }
          }
          if (parent === target && targetOff === parent.childNodes.length) done = true;
        }
        visit(el);
        return count;
      }
      return {
        start: walk(range.startContainer, range.startOffset),
        end: walk(range.endContainer, range.endOffset),
      };
    }

    /* Map Cmd/Ctrl+B/I/E to the corresponding markdown wrap. Returns true
     * when the event was consumed so callers can short-circuit other
     * handling. Doesn't fire on Shift/Alt to leave room for native browser
     * shortcuts (e.g. Cmd+Shift+I devtools). */
    function richTextKeydownHandler(e) {
      if (!(e.metaKey || e.ctrlKey)) return false;
      if (e.shiftKey || e.altKey) return false;
      var key = (e.key || '').toLowerCase();
      if (key === 'b') { e.preventDefault(); return wrapSelectionInTokens('**'); }
      if (key === 'i') { e.preventDefault(); return wrapSelectionInTokens('*'); }
      if (key === 'e') { e.preventDefault(); return wrapSelectionInTokens('`'); }
      /* V4.131 — Cmd+K cites, from the paragraph: the host opens its citation picker (a page-wide Cmd+K would take
       * the key from a host that uses it for something else, as the lab notebook does for Search) */
      if (key === 'k' && host.onCite) {
        var cel = _findContenteditableAncestor(e.target) || e.target;
        if (host.onCite(cel)) { e.preventDefault(); return true; }
      }
      return false;
    }

    return {
      focus: focus,
      bindYTextToContentEditable: bindYTextToContentEditable,
      bindYTextToInput: bindYTextToInput,
      textDiff: textDiff,
      applyDeltaToOffset: applyDeltaToOffset,
      readCaretCharOffset: readCaretCharOffset,
      setCaretCharOffset: setCaretCharOffset,
      setCaretFromPoint: setCaretFromPoint,
      _findContenteditableAncestor: _findContenteditableAncestor,
      readRangeCharOffsets: readRangeCharOffsets,
      setRangeCharOffsets: setRangeCharOffsets,
      serializeChipDom: serializeChipDom,
      _serializeChipInto: _serializeChipInto,
      handleListKey: handleListKey,
      rememberFocus: rememberFocus,
      _notifyFocusChanged: _notifyFocusChanged,
      wrapSelectionInTokens: wrapSelectionInTokens,
      toggleListAtSelection: toggleListAtSelection,
      richTextKeydownHandler: richTextKeydownHandler,
      _openCitationEditor: _openCitationEditor,
      replaceParagraphRange: replaceParagraphRange,
    };
  }

  root.PaperCoreBind = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
