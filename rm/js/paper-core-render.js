/* paper-core-render.js — V4.128 — how a paragraph is drawn: its text with chips, in prose or while it is written.
 *
 * Plan: CodeLog/ClaudesPlan/V4.128_paper_core_bind.md (phase 5 of the paper program, slice 5).
 *
 *   var R = PaperCoreRender.create(session, host);
 *   R.renderParagraphHtml(text)       a paragraph as read: math, LaTeX in prose, chips, light markup
 *   R.renderChipsOnlyHtml(text)       a paragraph as written: chips only, the rest as text to type in
 *   R.renderParagraphBodyHtml(text), R.renderChipsOnlyBodyHtml(text)   the same with list lines laid out
 *   R.renderCitationChip, renderFootnoteChip, renderInlineEqLibraryChip, renderEqRefChip, renderFigRefChip,
 *   renderTabRefChip, renderSecRefChip, renderValChip, renderItemChip    one chip each
 *   R.renderEquationHtml(src, display), renderOneMath, ensureKatex, applyRendered(el, text, renderFn, after)
 *   R.escapeHtml, escapeHtmlChar, escapeHtmlForCE, escapeAttr
 *
 * The grammar is rm/js/paper-core-tokens.js's; what a chip says comes from the session (numbering, values, section
 * titles, the citation index in session.state.citationByKey).
 *
 * host:
 *   loadMath() → Promise of an object with renderToString(src, { displayMode, throwOnError, output, strict })
 *                (KaTeX on the RM page; called once, on the first paragraph with math)
 *   citeStyle() → the citation style for numbered and author-year chips (PaperCiteStyle on the RM page), or null
 *
 * Moved from rm/js/paper-editor.js without rewriting.
 */
(function (root) {
  'use strict';

  function create(session, host) {
    if (!session || !session.state) throw new Error('PaperCoreRender: a session is required');
    host = host || {};
    ['loadMath', 'citeStyle'].forEach(function (k) { if (typeof host[k] !== 'function') throw new Error('PaperCoreRender: host.' + k + ' is required'); });
    var state = session.state;
    var getInlineEquationById = session.getInlineEquationById, getNumberedEquationByLabel = session.getNumberedEquationByLabel,
      getNumberedFigureByLabel = session.getNumberedFigureByLabel, getNumberedTableByLabel = session.getNumberedTableByLabel,
      getSectionRefTargets = session.getSectionRefTargets, getValueByKey = session.getValueByKey;

    /* math, loaded through the host the first time a paragraph holds some */
    var _katex = null;
    var _katexPromise = null;
    function ensureKatex() {
      if (_katex) return Promise.resolve(_katex);
      if (_katexPromise) return _katexPromise;
      _katexPromise = Promise.resolve().then(host.loadMath).then(function (k) {
        _katex = k;
        return _katex;
      }).catch(function (err) {
        console.warn('[paper core] math could not be loaded:', err && err.message);
        _katexPromise = null;
        throw err;
      });
      return _katexPromise;
    }

    /** Render inline content in a paragraph (math + citation chips + V3.107
     * markdown formatting) to HTML.
     *
     * - `$...$`, `\(...\)`            → KaTeX inline math
     * - `[@key]`, `[@k1; @k2]`        → citation chips (resolves authors from
     *                                   state.citationByKey when present)
     * - `` `code` ``                  → <code>code</code>          (V3.107)
     * - `**bold**`                    → <strong>bold</strong>      (V3.107)
     * - `*italic*`                    → <em>italic</em>            (V3.107)
     * - `~sub~`                       → <sub>sub</sub>             (V3.107)
     * - `^sup^`                       → <sup>sup</sup>             (V3.107)
     *
     * Formatting tokens recurse through this same scanner so wrapped content
     * can itself contain math / cite / nested formatting (e.g.
     * `**Smith [@smith2024] showed $x^2$**`). Tokens reject when the inner
     * content is empty, contains a newline, has whitespace at the boundary
     * (which is the markdown convention to avoid eating prose with `*` /
     * `~` / `^` characters in it), or contains another copy of the
     * delimiter (single-char tokens only).
     *
     * Plain characters are HTML-escaped. Newlines become <br>. Math falls
     * back to the raw delimiter-wrapped source on KaTeX error. */
    /* V3.915 — what LaTeX in prose renders through: the builder's own
     * reference chips (so \cref{fig:x} numbers like [!fig:x] and takes the
     * journal's prefix in the Document view), citation and footnote chips. */
    function _proseTexCtx() {
      function ref(kind, label, form) {
        var h;
        if (kind === 'figure') h = renderFigRefChip(label, '');
        else if (kind === 'table') h = renderTabRefChip(label);
        else if (kind === 'equation') h = renderEqRefChip(label);
        else if (kind === 'section') h = renderSecRefChip(label);
        else {
          var tries = [renderFigRefChip(label, ''), renderTabRefChip(label), renderEqRefChip(label)];
          h = tries.filter(function (x) { return x.indexOf('-unknown') < 0; })[0] || tries[0];
        }
        /* \ref prints the number alone */
        if (form === 'number') h = h.replace(/>(Fig\.|Tab\.|Eq\.)\s*/, '>');
        return h;
      }
      return {
        render: renderParagraphHtml,
        ref: ref,
        cite: function (keys, narrative) {
          return keys.length ? renderCitationChip((narrative ? '*' : '') + keys.join('; @')) : '';
        },
        footnote: function (t) { return renderFootnoteChip(t); },
        math: function (t) { return _katex ? renderOneMath(t, false, t) : escapeHtmlForCE(t); },
      };
    }

    /* V4.125 — the grammar is read by rm/js/paper-core-tokens.js (one scanner for this, for the paragraph being
     * written, and for whatever reads a paragraph next); these are the editor's renderers for what it finds. */
    var _TOKENS_PROSE = {
      text: escapeHtmlChar,
      math: function (src, raw) { return _katex ? renderOneMath(src, false, raw) : escapeHtmlForCE(raw); },
      tex: function (cmd) { return window.PaperProseTex.toHtml(cmd, _proseTexCtx()); },
      eqi: function (id) { return renderInlineEqLibraryChip(id); },
      eqr: function (label) { return renderEqRefChip(label); },
      tab: function (label) { return renderTabRefChip(label); },
      fig: function (label, panel) { return renderFigRefChip(label, panel || ''); },
      sec: function (label) { return renderSecRefChip(label); },
      val: function (key) { return renderValChip(key); },
      item: function (key) { return renderItemChip(key); },
      cite: function (inner, s0, e0) { return renderCitationChip(inner, s0, e0); },
      footnote: function (inner, s0, e0) { return renderFootnoteChip(inner, s0, e0); },
      code: function (inner) { return '<code>' + escapeHtmlForCE(inner) + '</code>'; },
      bold: function (html) { return '<strong>' + html + '</strong>'; },
      italic: function (html) { return '<em>' + html + '</em>'; },
      sub: function (html) { return '<sub>' + html + '</sub>'; },
      sup: function (html) { return '<sup>' + html + '</sup>'; },
      tie: function () { return '\u00a0'; },   // a LaTeX tie (5~mm) is a no-break space
    };

    function renderParagraphHtml(text) {
      return window.PaperCoreTokens.render(text, 'prose', _TOKENS_PROSE);
    }

    /* Render a Pandoc citation token. `inner` is the body between [@ and ],
     * e.g. "key1; @key2". Looks each key up in state.citationByKey for a
     * tooltip showing first author + year.
     *
     * V3.157 — also stamps `data-cite-src-start` / `-end` / `-keys` on
     * the wrapping `.pe-cite-group` so a delegated click handler on the
     * contenteditable can identify which source-range byte span the
     * group came from and open the popover in edit mode pre-filled with
     * the existing keys. */
    function renderCitationChip(inner, srcStart, srcEnd) {
      /* V3.344 — a leading `*` marks a NARRATIVE citation ("Smith et al.
       * (2024) showed…"), written by the popover's narrative checkbox.
       * Only meaningful for a single key; the `*` is not part of the key. */
      var narrative = inner.charAt(0) === '*';
      var keys = (narrative ? inner.slice(1) : inner)
        .split(/\s*;\s*@?/).map(function (s) { return s.trim().replace(/^\*/, ''); }).filter(Boolean);
      if (keys.length !== 1) narrative = false;

      /* V3.344 — chips follow the export template's citation family when
       * paper-cite-style.js has loaded one (superscript ¹ / [1] / (1) /
       * author-year); otherwise the legacy "Author Year" short label. */
      var PCS = host.citeStyle();
      var family = (PCS && PCS.getFamily()) || null;
      var numericFamily = family === 'superscript' || family === 'numeric-bracket' || family === 'numeric-paren';

      /* One display span; may cover several keys (a collapsed range).
       * data-key carries every covered key ';'-joined (no other consumer
       * reads it — verified V3.393); the tooltip lists one "n. Title"
       * line per key. */
      function chipHtml(rs, label) {
        var known = rs.every(function (r) { return !!r.hit; });
        var tooltip = rs.map(function (r) {
          var t = r.hit ? (r.hit.title || r.key) : ('Unknown citation key: ' + r.key);
          return r.n != null ? (r.n + '. ' + t) : t;
        }).join('\n');
        var cls = known ? 'pe-cite-chip' : 'pe-cite-chip pe-cite-chip-unknown';
        return '<span class="' + cls + '" data-key="' +
               escapeAttr(rs.map(function (r) { return r.key; }).join(';')) +
               '" title="' + escapeAttr(tooltip) + '">' + escapeHtmlForCE(label) + '</span>';
      }

      var parts;
      if (numericFamily) {
        /* V3.393 — journal-style sort & compress (what natbib's
         * sort&compress / the cite package do at compile time): numbers
         * sort ascending and consecutive runs of 3+ collapse to an
         * en-dash range — [@a;@b;@c;@d] cited as 1,2,3,9 renders "1–3,9".
         * Runs of two stay "1,2". Only the DISPLAY is sorted/collapsed;
         * the source token (data-src below) keeps the author's key order
         * verbatim. Keys with no number yet (index still loading) render
         * as the bare key after the numbers. Duplicates dedupe. */
        var seenKeys = Object.create(null);
        var resolved = [];
        keys.forEach(function (key) {
          if (seenKeys[key]) return;
          seenKeys[key] = 1;
          resolved.push({
            key: key,
            hit: state.citationByKey ? state.citationByKey[key] : null,
            n: PCS.getNumber(key),
          });
        });
        var numbered = resolved.filter(function (r) { return r.n != null; })
          .sort(function (a, b) { return a.n - b.n; });
        var bare = resolved.filter(function (r) { return r.n == null; });
        parts = [];
        var ri = 0;
        while (ri < numbered.length) {
          var rj = ri;
          while (rj + 1 < numbered.length && numbered[rj + 1].n === numbered[rj].n + 1) rj++;
          if (rj - ri >= 2) {
            parts.push(chipHtml(numbered.slice(ri, rj + 1),
                                numbered[ri].n + '–' + numbered[rj].n));
            ri = rj + 1;
          } else {
            parts.push(chipHtml([numbered[ri]], String(numbered[ri].n)));
            ri++;
          }
        }
        bare.forEach(function (r) { parts.push(chipHtml([r], r.key)); });
      } else {
        parts = keys.map(function (key) {
          var hit = state.citationByKey ? state.citationByKey[key] : null;
          var label;
          if (narrative && hit) {
            label = (hit.firstAuthor || key) + ' (' + (hit.year || '?') + ')';
          } else {
            label = hit && hit.shortLabel ? hit.shortLabel : key;
          }
          return chipHtml([{ key: key, hit: hit, n: null }], label);
        });
      }
      var srcAttrs = '';
      /* V3.159 — atomic chip: contenteditable=false + data-src=[@k1; @k2]
       * so the chip-mode renderer treats it as a single non-editable
       * unit and the serializer reads the exact source token back. */
      var srcToken = narrative
        ? '[@*' + keys[0] + ']'
        : '[@' + keys.join('; @') + ']';
      if (typeof srcStart === 'number' && typeof srcEnd === 'number') {
        srcAttrs = ' data-cite-src-start="' + srcStart +
                   '" data-cite-src-end="' + srcEnd +
                   '" data-cite-keys="' + escapeAttr(keys.join(';')) + '"' +
                   (narrative ? ' data-cite-narrative="1"' : '') +
                   ' title="Click to edit citation"';
      }
      /* V3.344 — family wrapping: numeric families join with ", " and wrap
       * the whole group; author-year keeps "; " and wraps in parens
       * (except narrative, which reads inline in the sentence). */
      var sep, open = '', close = '', famCls = '';
      if (numericFamily) {
        /* V3.393 — packed, no space ("1–3,9" like the journals set it).
         * The old ", " separator contained a space that justified text
         * stretched into huge gaps between superscript numbers. */
        sep = '<span class="pe-cite-sep">,</span>';
        if (family === 'numeric-bracket') { open = '['; close = ']'; }
        if (family === 'numeric-paren')   { open = '('; close = ')'; }
        famCls = ' pe-cite-family-' + family;
      } else {
        /* V3.453 — no raw space in the separator: the doc view justifies
         * paragraphs, and a space here was a justification opportunity
         * that stretched into wide gaps (same bug V3.393 fixed for
         * numeric families). The visual gap is CSS now (editor:
         * .pe-cite-sep padding-right; sheet: margin, which justify can't
         * stretch). The <wbr> keeps the line-break opportunity a real
         * space used to provide, so long author-year clusters still wrap. */
        sep = '<span class="pe-cite-sep">;</span><wbr>';
        if (family === 'author-year' && !narrative) { open = '('; close = ')'; famCls = ' pe-cite-family-author-year'; }
      }
      return '<span class="pe-cite-group' + famCls + '" contenteditable="false" data-src="' + escapeAttr(srcToken) + '"' + srcAttrs + '>' +
               open + parts.join(sep) + close +
             '</span>';
    }

    /* V3.345 — render a [^text] footnote chip: a superscript dagger whose
     * tooltip shows the note text. Atomic (contenteditable=false) with the
     * exact source token in data-src so the chip serializer round-trips it.
     * data-fn-src-start/end let the delegated mousedown handler open a
     * prompt-based editor over the source byte range (same mechanism as
     * citation chips). */
    /* V3.345 — find the closing `]` of a [^…] footnote, allowing ONE
     * level of nested bracket tokens ([@cite] / [!fig:…]) inside the
     * note text. Returns -1 when unterminated or a newline intervenes. */
    function findFootnoteEnd(text, from) { return window.PaperCoreTokens.findFootnoteEnd(text, from); }

    /* V3.345 — newlines always break the token; brackets are allowed when
     * balanced (nested [@cite]/[!fig:…] tokens), stripped otherwise. */
    function _sanitizeFootnoteText(txt) {
      txt = String(txt || '').replace(/\n/g, ' ').trim();
      var depth = 0, balanced = true;
      for (var i = 0; i < txt.length; i++) {
        if (txt[i] === '[') depth++;
        else if (txt[i] === ']') { depth--; if (depth < 0) { balanced = false; break; } }
      }
      if (!balanced || depth !== 0) txt = txt.replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
      return txt;
    }

    function renderFootnoteChip(inner, srcStart, srcEnd) {
      var srcToken = '[^' + inner + ']';
      var srcAttrs = '';
      if (typeof srcStart === 'number' && typeof srcEnd === 'number') {
        srcAttrs = ' data-fn-src-start="' + srcStart +
                   '" data-fn-src-end="' + srcEnd + '"';
      }
      return '<span class="pe-footnote-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) + '"' +
             srcAttrs + ' title="Footnote: ' + escapeAttr(inner) + ' (click to edit)">†</span>';
    }

    /* V3.109 — render an inline-library equation chip. Looks up the entry
     * by id; if found, renders KaTeX of its latex; otherwise emits a faded
     * placeholder chip so a missing-library reference doesn't crash the
     * paragraph render. */
    function renderInlineEqLibraryChip(id) {
      /* V3.159 — `id` here is whatever was between `[!eqi:` and `]` in
       * the source — could be the entry's raw id or a slugified name
       * (V3.152). Either way, `[!eqi:<id>]` is the exact source token
       * we stamp as data-src so the serializer round-trips losslessly. */
      var srcToken = '[!eqi:' + id + ']';
      var entry = getInlineEquationById(id);
      if (!entry) {
        return '<span class="pe-eqi-chip pe-eqi-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" title="Unknown equation library entry: ' + escapeAttr(id) +
               '" data-eqi-id="' + escapeAttr(id) + '">[?eq]</span>';
      }
      var name = entry.name || '';
      var latex = entry.latex || '';
      if (!latex) {
        return '<span class="pe-eqi-chip pe-eqi-chip-empty" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-eqi-id="' + escapeAttr(id) + '" title="' + escapeAttr(name || id) + ' (empty)">[' +
               escapeHtmlForCE(name || id) + ']</span>';
      }
      if (!_katex) {
        // Fall back to plain LaTeX source while KaTeX is loading.
        return '<span class="pe-eqi-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-eqi-id="' + escapeAttr(id) + '" title="' + escapeAttr(name || id) + '">' +
               escapeHtmlForCE(latex) + '</span>';
      }
      var katexHtml = renderOneMath(latex, false, latex);
      return '<span class="pe-eqi-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-eqi-id="' + escapeAttr(id) + '" title="' + escapeAttr(name || id) + '">' +
             katexHtml + '</span>';
    }

    /* V3.109 — render a numbered-equation reference chip. Looks up the
     * label across the paper's numbered equations and renders `Eq. <n>`
     * where n is the doc-order number. Unknown labels render as a faded
     * `[?Eq. <label>]` chip. */
    function renderEqRefChip(label) {
      var srcToken = '[!eqr:' + label + ']';
      var hit = getNumberedEquationByLabel(label);
      if (!hit) {
        return '<span class="pe-eqref-chip pe-eqref-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" title="No numbered equation with label: ' +
               escapeAttr(label) + '" data-eqref-label="' + escapeAttr(label) + '">[?Eq. ' +
               escapeHtmlForCE(label) + ']</span>';
      }
      return '<span class="pe-eqref-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-eqref-label="' + escapeAttr(label) +
             '" data-block-id="' + escapeAttr(hit.blockId) + '" title="' +
             escapeAttr(label) + ' — click to scroll">Eq. ' + hit.num + '</span>';
    }

    /* V3.115 — render a figure reference chip. */
    function renderFigRefChip(label, panel) {
      var srcToken = '[!fig:' + label + (panel ? ':' + panel : '') + ']';
      var hit = getNumberedFigureByLabel(label);
      if (!hit) {
        return '<span class="pe-figref-chip pe-figref-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" title="No numbered figure with label: ' +
               escapeAttr(label) + '" data-figref-label="' + escapeAttr(label) + '">[?Fig. ' +
               escapeHtmlForCE(label) + (panel ? ' (' + escapeHtmlForCE(panel) + ')' : '') + ']</span>';
      }
      var panelSuffix = '';
      var panelClass = '';
      if (panel) {
        var validPanels = (hit.subfigures || []).map(function (s) { return (s.label || '').toUpperCase(); });
        var isRange = panel.indexOf('-') > 0;
        var ok;
        if (isRange) {
          var parts = panel.split('-');
          ok = parts.length === 2 &&
               validPanels.indexOf(parts[0].toUpperCase()) >= 0 &&
               validPanels.indexOf(parts[1].toUpperCase()) >= 0;
        } else {
          ok = validPanels.indexOf(panel.toUpperCase()) >= 0;
        }
        panelSuffix = ' (' + escapeHtmlForCE(panel) + ')';
        if (!ok) panelClass = ' pe-figref-chip-panel-unknown';
      }
      return '<span class="pe-figref-chip' + panelClass + '" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-figref-label="' + escapeAttr(label) +
             '" data-figref-panel="' + escapeAttr(panel || '') +
             '" data-block-id="' + escapeAttr(hit.blockId) + '">Fig. ' + hit.num + panelSuffix + '</span>';
    }

    /* V3.120 — render a numbered-table reference chip. Same shape as
     * Eq./Fig. chips. Unknown labels render as a faded `[?Tab. label]`. */
    function renderTabRefChip(label) {
      var srcToken = '[!tab:' + label + ']';
      var hit = getNumberedTableByLabel(label);
      if (!hit) {
        return '<span class="pe-tabref-chip pe-tabref-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-tabref-label="' + escapeAttr(label) +
               '">[?Tab. ' + escapeHtmlForCE(label) + ']</span>';
      }
      return '<span class="pe-tabref-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-tabref-label="' + escapeAttr(label) +
             '" data-block-id="' + escapeAttr(hit.blockId) + '">Tab. ' + hit.num + '</span>';
    }

    /* Section / subheading reference chip. Shows the target's TITLE in the
     * editor (the editor has no journal numbering); the document viewer
     * upgrades it to "Section N" post-mount via data-secref-label. Unknown
     * label → faded [?§ label]. */
    function renderSecRefChip(label) {
      var srcToken = '[!sec:' + label + ']';
      var tgt = getSectionRefTargets()[label];
      if (!tgt) {
        return '<span class="pe-secref-chip pe-secref-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-secref-label="' + escapeAttr(label) + '">[?§ ' + escapeHtmlForCE(label) + ']</span>';
      }
      return '<span class="pe-secref-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-secref-label="' + escapeAttr(label) +
             (tgt.id ? '" data-section-id="' + escapeAttr(tgt.id) : '') +
             '" title="' + escapeAttr(tgt.title) + '">§ ' + escapeHtmlForCE(tgt.title || label) + '</span>';
    }

    function renderValChip(key) {
      var srcToken = '[!val:' + key + ']';
      var entry = getValueByKey(key);
      if (!entry) {
        return '<span class="pe-val-chip pe-val-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-val-key="' + escapeAttr(key) + '" title="No value defined for key: ' + escapeAttr(key) +
               '">[?' + escapeHtmlForCE(key) + ']</span>';
      }
      var txt = window.PaperSchemas.formatValueEntry(entry);
      var tip = key + (entry.note ? ' — ' + entry.note : '');
      if (!txt) {
        return '<span class="pe-val-chip pe-val-chip-empty" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-val-key="' + escapeAttr(key) + '" title="' + escapeAttr(tip + ' (no value yet)') +
               '">[' + escapeHtmlForCE(key) + ']</span>';
      }
      return '<span class="pe-val-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-val-key="' + escapeAttr(key) + '" title="' + escapeAttr(tip) + '">' +
             escapeHtmlForCE(txt) + '</span>';
    }

    function renderItemChip(key) {
      var srcToken = '[@item:' + key + ']';
      var entry = getValueByKey(key);
      if (!entry || entry.kind !== 'inventory') {
        return '<span class="pe-item-chip pe-item-chip-unknown" contenteditable="false" data-src="' + escapeAttr(srcToken) +
               '" data-item-key="' + escapeAttr(key) + '" title="No inventory item defined for key: ' + escapeAttr(key) +
               '">[?' + escapeHtmlForCE(key) + ']</span>';
      }
      var txt = window.PaperSchemas.formatValueEntry(entry);
      var tip = (entry.snapshot && entry.snapshot.name) || key;
      if (entry.note) tip += ' — ' + entry.note;
      return '<span class="pe-item-chip" contenteditable="false" data-src="' + escapeAttr(srcToken) +
             '" data-item-key="' + escapeAttr(key) + '" title="' + escapeAttr(tip) + '">' +
             escapeHtmlForCE(txt || key) + '</span>';
    }

    /* V3.650 — the Write view shows REAL bullets, and Enter continues the
     * list. Alex: "it needs to display as bullet points. if i press enter at
     * the end the next bullet point shows up. All the standard rules apply."
     *
     * The trick that makes this safe: the marker is rendered as a **chip** —
     * `contenteditable="false"` with `data-src` holding its exact source
     * prefix ("  - " / "2. "). The editor already has one atomic-token
     * contract, and every source-mapping walker speaks it: `serializeChipDom`
     * contributes `data-src`, `readCaretCharOffset` counts `data-src.length`,
     * `setCaretCharOffset` / `_rangeFromCharOffset` treat it as an
     * indivisible unit, and `replaceParagraphRange` aligns ranges to it. So
     * the marker can look like a bullet, be uneditable, and still round-trip
     * to the exact source — with ZERO changes to the caret machinery, which
     * is the part of this editor least safe to touch.
     *
     * V3.649 showed the raw "- " instead; that read as loose prose, not a
     * list. */
    var _BULLET_GLYPHS = ['\u2022', '\u25E6', '\u25AA', '\u2023'];  // emoji-ok: a typographic list bullet, text presentation

    function renderChipsOnlyBodyHtml(text) {
      var PS = window.PaperSchemas;
      if (!PS || !PS.bodyHasList || !PS.listLineMatch || !PS.bodyHasList(text)) {
        return renderChipsOnlyHtml(text);
      }
      return String(text).split('\n').map(function (line) {
        var m = PS.listLineMatch(line);
        if (!m) return renderChipsOnlyHtml(line);
        var prefix = m.indent + line.slice(m.indent.length, m.indent.length + m.markerLength);
        var glyph = (m.listType === 'number')
          ? line.slice(m.indent.length, m.indent.length + m.markerLength).trim()
          : _BULLET_GLYPHS[Math.min(m.depth, _BULLET_GLYPHS.length - 1)];
        return '<span class="pe-src-li" data-list-depth="' + m.depth + '">' +
                 '<span class="pe-li-mark" contenteditable="false" data-src="' +
                   escapeAttr(prefix) + '">' + escapeHtmlForCE(glyph) + '</span>' +
                 renderChipsOnlyHtml(m.content) +
               '</span>';
      }).join('<br>');
    }

    /* V3.649 — paragraph BODY renderer. `renderParagraphHtml` is the INLINE
     * contract (cites, math, markdown) and is reused for captions, table
     * cells, subheadings and list-block items — so list parsing must NOT go
     * in there: a list item's own text runs back through it and would
     * re-parse its own marker. This wrapper is the block-level layer, used
     * only where a paragraph body is rendered. Prose runs fall straight
     * through, so ordinary paragraphs are byte-identical to before. */
    function renderParagraphBodyHtml(text) {
      var PS = window.PaperSchemas;
      if (!PS || !PS.bodyHasList || !PS.bodyHasList(text)) {
        return renderParagraphHtml(text);
      }
      var runs = PS.parseBodyRuns(text);
      var out = '';
      runs.forEach(function (run) {
        if (run.type === 'prose') { out += renderParagraphHtml(run.text); return; }
        out += renderBodyListHtml(run);
      });
      return out;
    }

    /* Nested <ul>/<ol>; each item's text through the inline contract so
     * citations, math and chips work inside list items. */
    function renderBodyListHtml(run) {
      var tag = run.listType === 'number' ? 'ol' : 'ul';
      /* Both classes on purpose: `pe-body-list` is the editor's styling, and
       * `pdv-list` is what the Document view already styles AND names in its
       * SPLIT_GUARD_SEL — without it the column packer would be free to
       * break a page mid-list, which it deliberately avoids for the list
       * BLOCK. One renderer serves both surfaces, so it carries both hooks. */
      var cls = 'pe-body-list pdv-list';
      var html = '<' + tag + ' class="' + cls + '">';
      var depth = 0;
      run.items.forEach(function (it) {
        while (depth < it.depth) { html += '<' + tag + ' class="' + cls + '">'; depth++; }
        while (depth > it.depth) { html += '</' + tag + '>'; depth--; }
        html += '<li>' + renderParagraphHtml(it.text) + '</li>';
      });
      while (depth-- > 0) html += '</' + tag + '>';
      return html + '</' + tag + '>';
    }

    function renderOneMath(src, displayMode, fallback) {
      try {
        return _katex.renderToString(src, {
          throwOnError: false,
          displayMode: !!displayMode,
          output: 'html',
          strict: 'ignore',
        });
      } catch (e) {
        // Mark as plain source on failure so the user sees the unparsed delimiter.
        return '<span class="pe-math-err" title="' + escapeAttr(e.message) + '">' +
               escapeHtmlForCE(fallback) + '</span>';
      }
    }

    function escapeHtmlChar(c) {
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '&') return '&amp;';
      if (c === '"') return '&quot;';
      if (c === '\n') return '<br>';
      return c;
    }

    function escapeHtmlForCE(s) {
      var out = '';
      for (var i = 0; i < s.length; i++) out += escapeHtmlChar(s[i]);
      return out;
    }

    function escapeAttr(s) {
      return String(s || '').replace(/"/g, '&quot;');
    }

    /* V3.159 — chip-mode HTML renderer for FOCUSED contenteditables.
     * Wraps every bracket-token ([@key], [!eqi:…], [!eqr:…], [!fig:…],
     * [!tab:…]) in an atomic contenteditable=false chip span stamped
     * with data-src so the serializer can round-trip back to source.
     * Everything else — including markdown source like **bold**, *italic*,
     * ~sub~, ^sup^, `code`, and $math$ — is left as escaped text so the
     * user can still type/edit those characters directly. Newlines
     * become <br> so line-break behavior matches the source. */
    var _TOKENS_CHIPS = {
      text: escapeHtmlChar,
      eqi: function (id) { return renderInlineEqLibraryChip(id); },
      eqr: function (label) { return renderEqRefChip(label); },
      tab: function (label) { return renderTabRefChip(label); },
      fig: function (label, panel) { return renderFigRefChip(label, panel || null); },
      sec: function (label) { return renderSecRefChip(label); },
      val: function (key) { return renderValChip(key); },
      item: function (key) { return renderItemChip(key); },
      cite: function (inner, s0, e0) { return renderCitationChip(inner, s0, e0); },
      footnote: function (inner, s0, e0) { return renderFootnoteChip(inner, s0, e0); },
    };

    function renderChipsOnlyHtml(text) {
      return window.PaperCoreTokens.render(text, 'chips', _TOKENS_CHIPS);
    }

    /* Render the source text into a contenteditable element using a callback.
     * If KaTeX hasn't loaded yet, shows plain text and re-renders once the
     * lazy import resolves.
     *
     * V3.216 — accepts an optional `onAfterRender` callback that fires
     * synchronously after each successful HTML render (and again once the
     * lazy KaTeX import resolves a fallback render). This is the hook
     * paper-blocks.js uses to wrap commented prose in highlight spans
     * after the binding has redone the innerHTML on focus/blur/observe. */
    function applyRendered(el, sourceText, renderFn, onAfterRender) {
      if (!sourceText) {
        el.textContent = '';
        el.dataset.empty = 'true';
        if (onAfterRender) try { onAfterRender(el); } catch (e) { console.error(e); }
        return;
      }
      el.dataset.empty = 'false';
      if (!_katex) {
        el.textContent = sourceText;
        if (onAfterRender) try { onAfterRender(el); } catch (e) { console.error(e); }
        ensureKatex().then(function () {
          if (document.activeElement !== el) {
            el.innerHTML = renderFn(sourceText);
            if (onAfterRender) try { onAfterRender(el); } catch (e) { console.error(e); }
          }
        }).catch(function () { /* leave plain */ });
        return;
      }
      el.innerHTML = renderFn(sourceText);
      if (onAfterRender) try { onAfterRender(el); } catch (e) { console.error(e); }
    }

    /* Render an entire equation source as one KaTeX block (display or inline). */
    function renderEquationHtml(text, displayMode) {
      if (!text) return '';
      if (!_katex) return escapeHtmlForCE(text);
      return renderOneMath(text, !!displayMode, text);
    }

    function escapeHtml(s) {
      return String(s || '').replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    return {
      ensureKatex: ensureKatex,
      renderOneMath: renderOneMath,
      renderEquationHtml: renderEquationHtml,
      escapeHtmlChar: escapeHtmlChar,
      escapeHtmlForCE: escapeHtmlForCE,
      escapeAttr: escapeAttr,
      escapeHtml: escapeHtml,
      applyRendered: applyRendered,
      _proseTexCtx: _proseTexCtx,
      renderParagraphHtml: renderParagraphHtml,
      renderChipsOnlyHtml: renderChipsOnlyHtml,
      renderParagraphBodyHtml: renderParagraphBodyHtml,
      renderChipsOnlyBodyHtml: renderChipsOnlyBodyHtml,
      renderBodyListHtml: renderBodyListHtml,
      renderCitationChip: renderCitationChip,
      findFootnoteEnd: findFootnoteEnd,
      _sanitizeFootnoteText: _sanitizeFootnoteText,
      renderFootnoteChip: renderFootnoteChip,
      renderInlineEqLibraryChip: renderInlineEqLibraryChip,
      renderEqRefChip: renderEqRefChip,
      renderFigRefChip: renderFigRefChip,
      renderTabRefChip: renderTabRefChip,
      renderSecRefChip: renderSecRefChip,
      renderValChip: renderValChip,
      renderItemChip: renderItemChip,
      mathReady: function () { return !!_katex; },
    };
  }

  root.PaperCoreRender = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
