/* paper-core-gate.test.mjs — V4.124: the paper core gate counts what it should and nothing else.
 *
 *   node scripts/tests/paper-core-gate.test.mjs
 *
 * The gate (scripts/paper_core_gate.mjs) reads code with a small lexer. These cases pin it: a word inside a string,
 * a comment, a template or a regular expression is never counted; each thing a core file may not do is.
 */
import { scanJs, scanCss, lex, run } from '../paper_core_gate.mjs';

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok    ' + name); pass++; }
  else { console.log('  FAIL  ' + name + '   → got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); fail++; }
}
const n = (src, check) => scanJs(src)[check].length;

console.log('\n── not counted ──');
eq('a word in a string', n("var s = 'alert(1)'; var t = \"confirm(\";", 'dialog'), 0);
eq('a word in a comment', n('// alert(1)\n/* confirm(2) */ var a = 1;', 'dialog'), 0);
eq('a word in a template', n('var s = `please confirm(${x}) now`;', 'dialog'), 0);
eq('a word in a regular expression', n('var re = /alert\\(|confirm\\(/g; x = re.test(s);', 'dialog'), 0);
eq('a division is not a regular expression', n('var a = b / 2; alert(a / 3);', 'dialog'), 1);
eq('a method of another object', n('TOAST.confirm("x"); foo.prompt(); self.alert();', 'dialog'), 0);
eq('an id inside a string that is not a selector', n("el.querySelector('.pe-x'); el.querySelector('[data-id=\"#a\"]');", 'byId'), 0);
eq('an event that is not paper-*', n("window.dispatchEvent(new CustomEvent('resize'));", 'paperEvent'), 0);
eq('an event on an element', n("root.dispatchEvent(new CustomEvent('paper-x'));", 'paperEvent'), 0);
eq('an object key named like a global', n('var o = { api: 1, ICON: 2 };', 'hostGlobal'), 0);
eq('a declaration named like a global', n('function api() {} var firebase = 1;', 'hostGlobal'), 0);
eq('a property named like a global', n('host.firebridge.db(); x.api.get();', 'hostGlobal'), 0);
eq('a module putting itself on the page', n('window.PaperCoreSession = {}; window.PaperX = 1;', 'hostGlobal'), 0);
eq('the browser on window', n('window.getSelection(); window.addEventListener("keydown", f); window.PaperSchemas.x;', 'hostGlobal'), 0);
eq('a comparison with location is not a navigation', n('if (location.href == a || document.title === b) {}', 'navigate'), 0);

console.log('\n── counted ──');
eq('alert, confirm, prompt, window.confirm', n('alert(1); confirm("a"); prompt("b"); window.confirm("c");', 'dialog'), 4);
eq('a dialog after a regular expression on the same line', n('if (/x/.test(s)) confirm("y");', 'dialog'), 1);
eq('the address and the title', n('location.href = "x"; window.location = y; history.pushState({}, "", u); document.title = "t"; location.reload();', 'navigate'), 5);
eq('getElementById and an id selector', n("document.getElementById('a'); document.querySelector('#pe-b'); el.querySelectorAll(\"#c .d\");", 'byId'), 3);
eq('window-wide paper-* events, sent and heard', n("window.dispatchEvent(new CustomEvent('paper-a')); document.addEventListener('paper-b', f); window.removeEventListener('paper-c', f);", 'paperEvent'), 3);
eq('the page globals', n('firebridge.db(); api.get(); ICON("x"); TOAST.ok(); firebase.firestore; katex.render(); window.PaperEditor.x; PaperEquations.y;', 'hostGlobal'), 8);
eq('a window global not on the list', n('window.LOCAL_CACHE.get(); window.RM.go();', 'hostGlobal'), 2);
eq('lines are right', scanJs('var a = 1;\n\n// x\nalert(2);\n')['dialog'].map((f) => f.line), [4]);
eq('lexing keeps the length and the line breaks', (() => { const s = "a('x\\'y');\n`t${b}u`\n/re/g;"; const l = lex(s); return [l.masked.length === s.length, l.masked.split('\n').length]; })(), [true, 3]);

console.log('\n── styles ──');
eq('rules under .pe-, :root and keyframe steps pass', scanCss(':root { --pe-fg: #111; }\n.pe-a, .pe-b .x { color: var(--pe-fg); }\n@media (max-width: 700px) { .pe-c { display: none; } }\n@keyframes pe-spin { from { opacity: 0; } to { opacity: 1; } }').length, 0);
eq('a rule outside .pe- is found, with its line', scanCss('.pe-a { }\n\nbody .pe-a { }\n.pe-b, h1 { }').map((f) => f.line + ' ' + f.what), ['3 body .pe-a', '4 h1']);

console.log('\n── the repository today ──');
const r = run();
eq('the gate passes on the repository as it is', r.problems, []);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
