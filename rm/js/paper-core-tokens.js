/* paper-core-tokens.js — V4.125 — the paragraph token grammar, read in one place.
 *
 * Plan: CodeLog/ClaudesPlan/V4.125_paper_core_tokens.md (phase 5 of the paper program, slice 2).
 *
 * A paragraph's source is plain text with tokens in it: citations [@key], footnotes [^text], references
 * [!fig:label:panel] [!tab:label] [!eqr:label] [!sec:label], library equations [!eqi:id], values [!val:KEY], lab
 * items [@item:KEY], math $…$ and \(…\), LaTeX written in prose (\si{…}, \cref{…}, \%), and the light markup
 * `code`, **bold**, *italic*, ~sub~ and ^sup^. Until V4.125 the editor read this grammar with two scanners of its
 * own (one for a paragraph as drawn, one for the paragraph being written, where only chips are drawn); they are
 * this one now.
 *
 *   PaperCoreTokens.render(text, mode, R)   → HTML
 *        mode 'prose': everything above; 'chips': only the bracket tokens (the rest stays as text to type in).
 *        R holds the renderers (below); the scanner decides what is a token and where it ends, R draws it.
 *   PaperCoreTokens.findFootnoteEnd(text, from), escapeChar(c), escape(s)
 *   PaperCoreTokens.signature(text)        → string: the paragraph's bracket tokens in order, and nothing else. What
 *        other paragraphs show (citation numbers, reference chips) can change only when a signature changes.
 *
 * Renderers R (each returns HTML; all are required for the mode that uses them):
 *   text(char)                       one plain character, escaped ('<br>' for a line break)
 *   math(src, raw)                   inline math; raw is the source with its delimiters
 *   tex(cmd) → html | null           LaTeX in prose (cmd from PaperProseTex.readCommand); null: not a token here
 *   eqi(id)  eqr(label)  tab(label)  fig(label, panel|null)  sec(label)  val(key)  item(key)
 *   cite(inner, start, end)          inner: what is between "[@" and "]"; start, end: source offsets of the token
 *   footnote(inner, start, end)
 *   code(inner)  bold(html)  italic(html)  sub(html)  sup(html)   (html: the inner text, rendered the same way)
 *   tie()                            a LaTeX tie (5~mm): a no-break space (U+00A0) in the editor
 *
 * Offsets passed to cite and footnote count from the start of the text being rendered, which for text inside
 * bold, italic, sub or sup is that inner text (as the editor has always done; a click on such a chip finds its
 * token by its source, not by these offsets).
 *
 * Pure: no DOM, no page globals. PaperProseTex (rm/js/paper-prose-tex.js) is used when it is loaded, as before.
 */
(function (root) {
  'use strict';

  var REF_ID = /^[\w:.\-]+$/;                 // eqi, eqr, tab, sec
  var KEY = /^[A-Za-z0-9][\w-]*$/;            // val, item
  var CITE = /^\*?[\w:.\-+/]+(\s*;\s*@[\w:.\-+/]+)*$/;   // optional leading * = narrative (V3.344)
  var FIG = /^([\w:.\-]+?)(?::([\w]+(?:-[\w]+)?))?$/;

  function escapeChar(c) {
    if (c === '<') return '&lt;';
    if (c === '>') return '&gt;';
    if (c === '&') return '&amp;';
    if (c === '"') return '&quot;';
    if (c === '\n') return '<br>';
    return c;
  }
  function escape(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) out += escapeChar(s[i]);
    return out;
  }

  /* [^ … ]: brackets inside are allowed when balanced; a line break ends the attempt */
  function findFootnoteEnd(text, from) {
    var depth = 0;
    for (var j = from; j < text.length; j++) {
      var c = text[j];
      if (c === '\n') return -1;
      if (c === '[') depth++;
      else if (c === ']') {
        if (depth === 0) return j;
        depth--;
      }
    }
    return -1;
  }

  /* A bracket token at i, or null: { t, end (index after it), … }. The same in both modes. */
  function bracketAt(text, i) {
    if (text[i] !== '[') return null;
    var c1 = text[i + 1];
    if (c1 === '!') {
      var kind = text.slice(i + 2, i + 6);
      if (kind === 'eqi:' || kind === 'eqr:' || kind === 'tab:' || kind === 'sec:' || kind === 'val:' || kind === 'fig:') {
        var end = text.indexOf(']', i + 6);
        if (end > i + 6) {
          var inner = text.slice(i + 6, end).trim();
          if (kind === 'fig:') {
            var m = FIG.exec(inner);
            if (m) return { t: 'fig', label: m[1], panel: m[2] || null, end: end + 1 };
          } else if (kind === 'val:') {
            if (KEY.test(inner)) return { t: 'val', key: inner, end: end + 1 };
          } else if (REF_ID.test(inner)) {
            return { t: kind.slice(0, 3), id: inner, end: end + 1 };
          }
        }
      }
      return null;
    }
    if (c1 === '@') {
      /* [@item:KEY] before [@key]: the citation pattern allows a colon, so an item would otherwise read as a citation */
      if (text.slice(i + 2, i + 7) === 'item:') {
        var endItem = text.indexOf(']', i + 7);
        if (endItem > i + 7) {
          var itemKey = text.slice(i + 7, endItem).trim();
          if (KEY.test(itemKey)) return { t: 'item', key: itemKey, end: endItem + 1 };
        }
      }
      var endB = text.indexOf(']', i + 2);
      if (endB > i) {
        var cite = text.slice(i + 2, endB);
        if (CITE.test(cite)) return { t: 'cite', inner: cite, end: endB + 1 };
      }
      return null;
    }
    if (c1 === '^') {
      var endFn = findFootnoteEnd(text, i + 2);
      if (endFn > i + 2) return { t: 'footnote', inner: text.slice(i + 2, endFn), end: endFn + 1 };
    }
    return null;
  }

  function markAt(text, i, ch) {
    if (ch === '`') {
      var endTick = text.indexOf('`', i + 1);
      if (endTick > i + 1) {
        var codeInner = text.slice(i + 1, endTick);
        if (codeInner.indexOf('\n') === -1 && codeInner.length > 0) return { t: 'code', inner: codeInner, end: endTick + 1 };
      }
      return null;
    }
    if (ch === '*' && text[i + 1] === '*') {
      var endBold = text.indexOf('**', i + 2);
      if (endBold > i + 2) {
        var boldInner = text.slice(i + 2, endBold);
        if (boldInner.indexOf('\n') === -1 && !/^\s|\s$/.test(boldInner)) return { t: 'bold', inner: boldInner, end: endBold + 2 };
      }
    }
    if (ch === '*' || ch === '^' || ch === '~') {
      var endM = text.indexOf(ch, i + 1);
      if (endM > i + 1) {
        var inner = text.slice(i + 1, endM);
        if (inner.indexOf('\n') === -1 && inner.indexOf(ch) === -1 && !/^\s|\s$/.test(inner)) {
          return { t: ch === '*' ? 'italic' : ch === '^' ? 'sup' : 'sub', inner: inner, end: endM + 1 };
        }
      }
    }
    return null;
  }

  function texModule(opts) { return (opts && opts.proseTex) || root.PaperProseTex || null; }

  /* ── the one reading ── */

  function render(text, mode, R, opts) {
    if (!text) return '';
    var prose = mode !== 'chips';
    var PT = prose ? texModule(opts) : null;
    var out = '', i = 0, n = text.length;
    while (i < n) {
      var ch = text[i];
      if (prose) {
        /* $…$ (a dollar after a backslash is a dollar) */
        if (ch === '$' && (i === 0 || text[i - 1] !== '\\')) {
          var j = i + 1;
          while (j < n) { if (text[j] === '$' && text[j - 1] !== '\\') break; j++; }
          if (j < n && j > i + 1) {
            var src = text.slice(i + 1, j);
            out += R.math(src, '$' + src + '$');
            i = j + 1;
            continue;
          }
        }
        /* \(…\) */
        if (ch === '\\' && text[i + 1] === '(') {
          var k1 = text.indexOf('\\)', i + 2);
          if (k1 > i) {
            var src2 = text.slice(i + 2, k1);
            out += R.math(src2, '\\(' + src2 + '\\)');
            i = k1 + 2;
            continue;
          }
        }
        /* LaTeX written in prose (V3.915), set the way the PDF sets it; an unknown command prints as its source */
        if (ch === '\\' && PT) {
          var cmd = PT.readCommand(text, i);
          if (cmd && cmd.name !== '(' && cmd.name !== ')') {
            var texHtml = R.tex(cmd);
            if (texHtml != null) {
              out += texHtml;
              i = cmd.resume != null ? cmd.resume : cmd.end;
              continue;
            }
          }
        }
      }
      if (ch === '[') {
        var b = bracketAt(text, i);
        if (b) {
          switch (b.t) {
            case 'eqi': out += R.eqi(b.id); break;
            case 'eqr': out += R.eqr(b.id); break;
            case 'tab': out += R.tab(b.id); break;
            case 'sec': out += R.sec(b.id); break;
            case 'fig': out += R.fig(b.label, b.panel); break;
            case 'val': out += R.val(b.key); break;
            case 'item': out += R.item(b.key); break;
            case 'cite': out += R.cite(b.inner, i, b.end); break;
            case 'footnote': out += R.footnote(b.inner, i, b.end); break;
          }
          i = b.end;
          continue;
        }
      }
      if (prose) {
        /* ~ is a subscript or a LaTeX tie (5~mm), by paper-prose-tex.js's rule when it is loaded */
        if (ch === '~' && PT) {
          var tl = PT.tildeAt(text, i);
          if (tl.kind === 'sub') { out += R.sub(render(tl.inner, mode, R, opts)); i = tl.end + 1; continue; }
          if (tl.kind === 'tie') { out += R.tie(); i++; continue; }
        } else if (ch === '`' || ch === '*' || ch === '^' || ch === '~') {
          var mk = markAt(text, i, ch);
          if (mk) {
            if (mk.t === 'code') out += R.code(mk.inner);
            else out += R[mk.t](render(mk.inner, mode, R, opts));
            i = mk.end;
            continue;
          }
        }
      }
      out += R.text(ch);
      i++;
    }
    return out;
  }

  /* V4.127 — the bracket tokens of a text, in order, as one string. Typing words between them leaves it unchanged;
   * adding, removing, reordering or editing a citation, reference, value, item or footnote changes it. */
  function signature(text) {
    text = String(text || '');
    var out = [], i = text.indexOf('[');
    while (i >= 0) {
      var b = bracketAt(text, i);
      if (b) { out.push(text.slice(i, b.end)); i = text.indexOf('[', b.end); }
      else i = text.indexOf('[', i + 1);
    }
    return out.join('\u0001');
  }

  root.PaperCoreTokens = {
    render: render, findFootnoteEnd: findFootnoteEnd, bracketAt: bracketAt, signature: signature,
    escapeChar: escapeChar, escape: escape,
  };
})(typeof window !== 'undefined' ? window : globalThis);
