#!/usr/bin/env node
/* paper_core_gate.mjs — V4.124: what the paper core may not do.
 *
 * Plan: CodeLog/ClaudesPlan/V4.124_paper_core_gate.md (phase 5 of the paper program, slice 1).
 *
 * The paper editor is being cut into a core that more than one page can mount (the RM paper builder now, the lab
 * notebook next). A core file gets everything from outside through the host object its session is given, so it
 * must not:
 *
 *   dialog       open a browser dialog (alert, confirm, prompt): it stops the page, and a host has its own
 *   navigate     set the page's address or title (location, history, document.title)
 *   byId         look up a page element by id (getElementById, querySelector('#…')): ids belong to one page
 *   paperEvent   send or listen for a window-wide `paper-*` event: two papers open in one page would hear each other
 *   hostGlobal   read a page global the host should hand in (firebridge, api, ICON, TOAST, firebase, katex, the
 *                page's fronts PaperEditor and PaperEquations, or any window.<Name> not on ALLOWED_WINDOW)
 *   style        (CSS) a rule whose selector is not under .pe- (a core style would otherwise leak into its host)
 *
 * Two kinds of file:
 *   rm/js/paper-core-*.js, rm/css/paper-core*.css    the core: every count must be 0
 *   TRACKED (below)                                   the files the core is cut from: a ratchet. Today's counts are in
 *                                                     scripts/paper_core_gate.json and may only fall.
 *
 *   node scripts/paper_core_gate.mjs            check (exit 1 on a rise or on anything in a core file)
 *   node scripts/paper_core_gate.mjs --update   lower the recorded counts to today's (refused if any rose)
 *   node scripts/paper_core_gate.mjs --where rm/js/paper-editor.js [check]   list each finding with its line
 *
 * The lexer is deliberately small: comments are dropped, and string, template and regular-expression contents are
 * masked (kept for the checks that read an event name or a selector), so a word inside a string is never counted.
 * No dependencies. No Firebase reads or writes.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const BASELINE = path.join(ROOT, 'scripts', 'paper_core_gate.json');

export const TRACKED = [
  'rm/js/paper-editor.js',
  'rm/js/paper-blocks.js',
  'rm/js/paper-equations.js',
  'rm/js/paper-values.js',
  'rm/js/paper-cite-style.js',
  'rm/js/paper-versions.js',
  'rm/js/paper-restore.js',
  'rm/js/paper-review.js',
  'rm/js/paper-review-core.js',
];
export const CHECKS = ['dialog', 'navigate', 'byId', 'paperEvent', 'hostGlobal'];

/* window.<Name> a core file may read: the browser's own, and the pure modules the core is built on */
const ALLOWED_WINDOW = new Set([
  'addEventListener', 'removeEventListener', 'getSelection', 'setTimeout', 'clearTimeout', 'setInterval',
  'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'innerWidth', 'innerHeight', 'scrollX', 'scrollY',
  'pageXOffset', 'pageYOffset', 'devicePixelRatio', 'matchMedia', 'getComputedStyle', 'CustomEvent', 'Event',
  'Node', 'HTMLElement', 'Element', 'Range', 'Selection', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
  'performance', 'navigator', 'console', 'Promise', 'Map', 'Set', 'WeakMap', 'JSON', 'Math', 'Date', 'Object',
  'Array', 'String', 'Number', 'Boolean', 'RegExp', 'Error', 'Symbol', 'crypto', 'queueMicrotask', 'clipboardData',
  'PaperSchemas', 'PaperVersionCore', 'PaperReviewCore', 'PaperTreeBuild', 'PaperExportBundle', 'PaperRestore',
  'PaperProseTex',
  'PaperBlocks',   // V4.129: the block renderers, loaded beside the core by each page that draws a paper
]);
const HOST_GLOBALS = ['firebridge', 'api', 'ICON', 'TOAST', 'firebase', 'katex', 'renderMathInElement', 'MathLive',
  'PaperEditor', 'PaperEquations'];

/* ── a small lexer ── */

const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>',
  '~', '^']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await']);

/* → { masked, strings: [{ start, end, text }] }: the source with comments blanked and string, template and regex
 * contents replaced by spaces (quotes kept), the same length and line breaks as the source. */
export function lex(src) {
  const out = src.split('');
  const strings = [];
  let i = 0, lastSig = '', lastWord = '';
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      strings.push({ start: i, end: j + 1, text: src.slice(i + 1, j) });
      blank(i + 1, j); i = j + 1; lastSig = 'str'; lastWord = ''; continue;
    }
    if (c === '`') {
      /* a template: its literal parts are masked; ${…} parts are code, lexed in place (one level of nesting is
       * enough for this code base, and a miss only makes the masking less complete) */
      let j = i + 1, segStart = i + 1;
      while (j < n && src[j] !== '`') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') {
          strings.push({ start: segStart - 1, end: j, text: src.slice(segStart, j) });
          blank(segStart, j);
          let depth = 1, k = j + 2;
          while (k < n && depth) { if (src[k] === '{') depth++; else if (src[k] === '}') depth--; k++; }
          j = k; segStart = k; continue;
        }
        j++;
      }
      strings.push({ start: segStart - 1, end: j + 1, text: src.slice(segStart, j) });
      blank(segStart, j); i = j + 1; lastSig = 'str'; lastWord = ''; continue;
    }
    if (c === '/') {
      const regexHere = lastSig === '' || REGEX_BEFORE.has(lastSig) || (lastSig === 'word' && REGEX_AFTER_WORD.has(lastWord));
      if (regexHere) {
        let j = i + 1, cls = false;
        while (j < n && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false;
          else if (src[j] === '/' && !cls) break;
          j++;
        }
        blank(i + 1, j); j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        i = j; lastSig = 'str'; lastWord = ''; continue;
      }
      lastSig = '/'; i++; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      lastWord = src.slice(i, j); lastSig = 'word'; i = j; continue;
    }
    if (/[0-9]/.test(c)) { let j = i + 1; while (j < n && /[\w.]/.test(src[j])) j++; lastSig = 'num'; lastWord = ''; i = j; continue; }
    if (!/\s/.test(c)) { lastSig = c === ')' || c === ']' ? 'close' : c; lastWord = ''; }
    i++;
  }
  return { masked: out.join(''), strings };
}

function lineOf(src, at) { let l = 1; for (let k = 0; k < at; k++) if (src.charCodeAt(k) === 10) l++; return l; }
function stringAfter(strings, at, within) {
  for (const s of strings) if (s.start >= at && s.start <= at + within) return s.text;
  return null;
}

/* → { dialog: [line…], navigate: […], … } */
export function scanJs(src) {
  const { masked, strings } = lex(src);
  const found = Object.fromEntries(CHECKS.map((c) => [c, []]));
  const add = (check, at, what) => found[check].push({ line: lineOf(src, at), what });
  let m;
  const each = (re, fn) => { re.lastIndex = 0; while ((m = re.exec(masked))) fn(m); };

  each(/(?<![\w$.])(alert|confirm|prompt)\s*\(|\bwindow\s*\.\s*(alert|confirm|prompt)\s*\(/g,
    (x) => add('dialog', x.index, x[1] || x[2]));

  each(/\b(?:window\s*\.\s*)?location\s*(?:\.\s*(href|hash|search|pathname)\s*)?=(?!=)|\blocation\s*\.\s*(assign|replace|reload)\s*\(|\bhistory\s*\.\s*(pushState|replaceState)\s*\(|\bdocument\s*\.\s*title\s*=(?!=)/g,
    (x) => add('navigate', x.index, x[0].replace(/\s+/g, '')));

  each(/\bgetElementById\s*\(/g, (x) => add('byId', x.index, 'getElementById'));
  each(/\bquerySelector(?:All)?\s*\(/g, (x) => {
    const s = stringAfter(strings, x.index + x[0].length - 1, 3);
    if (s != null && /^\s*#[\w-]/.test(s)) add('byId', x.index, 'querySelector(' + s.slice(0, 40) + ')');
  });

  each(/\b(window|document)\s*\.\s*(dispatchEvent|addEventListener|removeEventListener)\s*\(/g, (x) => {
    const s = stringAfter(strings, x.index + x[0].length - 1, 80);
    if (s != null && /^paper-/.test(s)) add('paperEvent', x.index, x[2] + ' ' + s);
  });

  each(new RegExp('(?<![\\w$.])(' + HOST_GLOBALS.join('|') + ')\\b(?!\\s*:(?!:))', 'g'), (x) => {
    /* a property key in an object literal (`api: …`) is not a read; neither is a declaration of the same name */
    const before = masked.slice(Math.max(0, x.index - 12), x.index);
    if (/\b(var|let|const|function)\s+$/.test(before)) return;
    add('hostGlobal', x.index, x[1]);
  });
  each(/\bwindow\s*\.\s*([A-Za-z_$][\w$]*)/g, (x) => {
    const name = x[1];
    /* `window.PaperCoreX = …` is a module putting itself on the page, not a read */
    if (/^\s*=(?!=)/.test(masked.slice(x.index + x[0].length, x.index + x[0].length + 4))) return;
    if (ALLOWED_WINDOW.has(name) || /^PaperCore/.test(name)) return;
    if (['alert', 'confirm', 'prompt', 'location', 'history', 'dispatchEvent'].indexOf(name) >= 0) return; // counted above
    if (HOST_GLOBALS.indexOf(name) >= 0) { add('hostGlobal', x.index, 'window.' + name); return; }
    add('hostGlobal', x.index, 'window.' + name);
  });
  return found;
}

/* CSS: every selector of every rule must be under .pe- (or :root, for the variables) */
export function scanCss(src) {
  const text = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const bad = [];
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(text))) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@')) continue;                // @media / @supports: their rules are checked inside
    if (/^(from|to|\d+%)(\s*,\s*(from|to|\d+%))*$/.test(sel)) continue;    // keyframe steps
    for (const one of sel.split(',')) {
      const s = one.trim();
      if (!s) continue;
      if (/^:root\b/.test(s) || /^\.pe-[\w-]/.test(s) || /^\[data-pe-[\w-]/.test(s)) continue;
      bad.push({ line: lineOf(text, m.index + m[0].indexOf(s)), what: s.slice(0, 80) });
    }
  }
  return bad;
}

function countsOf(found) { return Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])); }

export function run(opts = {}) {
  const coreJs = fs.readdirSync(path.join(ROOT, 'rm/js')).filter((f) => /^paper-core-.*\.js$/.test(f)).map((f) => 'rm/js/' + f);
  const coreCss = fs.readdirSync(path.join(ROOT, 'rm/css')).filter((f) => /^paper-core.*\.css$/.test(f)).map((f) => 'rm/css/' + f);
  const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : { files: {} };
  const now = {}, problems = [], fell = [];
  for (const rel of TRACKED) {
    if (!fs.existsSync(path.join(ROOT, rel))) continue;
    const found = scanJs(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    now[rel] = countsOf(found);
    const was = (base.files || {})[rel];
    for (const c of CHECKS) {
      const w = was ? (was[c] == null ? 0 : was[c]) : null;
      if (w == null) continue;
      if (now[rel][c] > w) problems.push(rel + ': ' + c + ' rose from ' + w + ' to ' + now[rel][c] + '  (node scripts/paper_core_gate.mjs --where ' + rel + ' ' + c + ')');
      else if (now[rel][c] < w) fell.push(rel + ': ' + c + ' ' + w + ' → ' + now[rel][c]);
    }
    if (!was) problems.push(rel + ': not in scripts/paper_core_gate.json yet (run --update to record it)');
  }
  for (const rel of coreJs) {
    const found = scanJs(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    for (const c of CHECKS) for (const f of found[c]) problems.push(rel + ':' + f.line + ': ' + c + ': ' + f.what);
  }
  for (const rel of coreCss) {
    for (const f of scanCss(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) problems.push(rel + ':' + f.line + ': style not under .pe-: ' + f.what);
  }
  return { now, problems, fell, coreJs, coreCss, base };
}

function main() {
  const argv = process.argv.slice(2);
  const wi = argv.indexOf('--where');
  if (wi >= 0) {
    const rel = argv[wi + 1], only = argv[wi + 2];
    const found = scanJs(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    for (const c of CHECKS) {
      if (only && c !== only) continue;
      for (const f of found[c]) console.log(rel + ':' + f.line + '  ' + c + '  ' + f.what);
    }
    return 0;
  }
  const r = run();
  if (argv.includes('--update')) {
    const rose = r.problems.filter((p) => / rose from /.test(p));
    if (rose.length) { console.error('Not updated: these rose (the counts may only fall):\n  ' + rose.join('\n  ')); return 1; }
    fs.writeFileSync(BASELINE, JSON.stringify({
      '//': 'scripts/paper_core_gate.mjs: counts in the files the paper core is cut from. They may only fall. Lower them with --update.',
      files: r.now,
    }, null, 1) + '\n');
    console.log('paper core gate: recorded ' + Object.keys(r.now).length + ' files' + (r.fell.length ? ' (' + r.fell.length + ' counts fell)' : ''));
    return 0;
  }
  const total = (k) => Object.values(r.now).reduce((a, f) => a + f[k], 0);
  console.log('paper core gate: ' + r.coreJs.length + ' core script(s), ' + r.coreCss.length + ' core stylesheet(s); in the files it is cut from: ' +
    CHECKS.map((c) => c + ' ' + total(c)).join(', '));
  for (const f of r.fell) console.log('  fell  ' + f + '  (record it: node scripts/paper_core_gate.mjs --update)');
  if (r.problems.length) { console.error(r.problems.map((p) => '  FAIL  ' + p).join('\n')); return 1; }
  console.log('paper core gate: clean');
  return 0;
}

if (import.meta.url === 'file://' + process.argv[1]) process.exit(main());
