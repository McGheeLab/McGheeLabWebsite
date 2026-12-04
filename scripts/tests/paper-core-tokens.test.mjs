/* paper-core-tokens.test.mjs — V4.125: the paragraph token grammar (rm/js/paper-core-tokens.js) under Node.
 *
 *   node scripts/tests/paper-core-tokens.test.mjs
 *
 * The browser check (paper-core-pages.run.mjs → paper-tokens-golden) shows the editor draws all 673 recorded
 * paragraphs exactly as it did before the scanner moved. This file pins the grammar itself with renderers that
 * write down what they were given, so a change to what counts as a token shows here by name.
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.PaperProseTex = require('../../rm/js/paper-prose-tex.js');
require('../../rm/js/paper-core-tokens.js');
const T = globalThis.PaperCoreTokens;

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { console.log('  ok    ' + name); pass++; }
  else { console.log('  FAIL  ' + name + '\n          got  ' + JSON.stringify(got) + '\n          want ' + JSON.stringify(want)); fail++; }
}

/* renderers that name what they were handed */
const TAG = {
  text: (c) => (c === '\n' ? '/' : c),
  math: (src) => '{math ' + src + '}',
  tex: (cmd) => '{tex ' + cmd.name + '}',
  eqi: (id) => '{eqi ' + id + '}', eqr: (l) => '{eqr ' + l + '}', tab: (l) => '{tab ' + l + '}',
  fig: (l, p) => '{fig ' + l + (p ? ' ' + p : '') + '}', sec: (l) => '{sec ' + l + '}',
  val: (k) => '{val ' + k + '}', item: (k) => '{item ' + k + '}',
  cite: (inner, s, e) => '{cite ' + inner + ' ' + s + '-' + e + '}',
  footnote: (inner, s, e) => '{fn ' + inner + ' ' + s + '-' + e + '}',
  code: (inner) => '{code ' + inner + '}',
  bold: (h) => '{b ' + h + '}', italic: (h) => '{i ' + h + '}', sub: (h) => '{sub ' + h + '}', sup: (h) => '{sup ' + h + '}',
  tie: () => '{tie}',
};
const P = (s) => T.render(s, 'prose', TAG);
const C = (s) => T.render(s, 'chips', TAG);

console.log('── bracket tokens (both modes) ──');
eq('citation, with its source offsets', P('see [@smith2020] now'), 'see {cite smith2020 4-16} now');
eq('two keys and a narrative star', P('[@*a; @b:c]'), '{cite *a; @b:c 0-11}');
eq('an item is not read as a citation', P('[@item:24WP]'), '{item 24WP}');
eq('an item with a bad key falls back to a citation', P('[@item:-x]'), '{cite item:-x 0-10}');
eq('a citation with a space in a key is text', P('[@a b]'), '[@a b]');
eq('figure, figure with panel, figure with a range', P('[!fig:f1] [!fig:f1:a] [!fig:f1:a-c]'), '{fig f1} {fig f1 a} {fig f1 a-c}');
eq('equation, reference, table, section, value', P('[!eqi:e1][!eqr:e2][!tab:t1][!sec:s1][!val:Tg]'), '{eqi e1}{eqr e2}{tab t1}{sec s1}{val Tg}');
eq('an unknown kind is text', P('[!zzz:a]'), '[!zzz:a]');
eq('a value key must start with a letter or digit', P('[!val:_x]'), '[!val:_x]');
eq('footnote with balanced brackets inside', P('a[^see [1] there]b'), 'a{fn see [1] there 1-17}b');
eq('a footnote does not cross a line', P('[^a\nb]'), '[^a/b]');
eq('chips mode reads the same bracket tokens', C('x [@k] [!fig:f:b] [^n]'), 'x {cite k 2-6} {fig f b} {fn n 18-22}');

console.log('\n── prose only ──');
eq('dollar math', P('a $x^2$ b'), 'a {math x^2} b');
eq('an escaped dollar is a LaTeX symbol, not math', P('\\$5 and $6'), '{tex $}5 and $6');
eq('\\( math \\)', P('\\(a+b\\)'), '{math a+b}');
eq('LaTeX in prose', P('5 \\si{\\metre}'), '5 {tex si}');
eq('code is not read inside', P('`*x*`'), '{code *x*}');
eq('bold ends at the first closing pair; its inside is read again', P('**a *b***'), '{b a *b}*');
eq('italic inside bold', P('**a *b* c**'), '{b a {i b} c}');
eq('italic must not start or end with a space', P('* a*'), '* a*');
eq('superscript and subscript', P('x^2^ H~2~O'), 'x{sup 2} H{sub 2}O');
eq('a tilde between words is a tie', P('5~mm'), '5{tie}mm');
eq('a citation inside bold counts from the inner text', P('**[@k]**'), '{b {cite k 0-4}}');
eq('a line break is handed to text', P('a\nb'), 'a/b');

console.log('\n── chips mode leaves the rest to type ──');
eq('markup and math stay as text', C('**b** $x$ `c` ~s~ ^p^ \\si{m}'), '**b** $x$ `c` ~s~ ^p^ \\si{m}');
const ECHO = Object.assign({}, TAG, {
  text: (c) => c,
  eqi: (id) => '[!eqi:' + id + ']', eqr: (l) => '[!eqr:' + l + ']', tab: (l) => '[!tab:' + l + ']',
  fig: (l, p) => '[!fig:' + l + (p ? ':' + p : '') + ']', sec: (l) => '[!sec:' + l + ']',
  val: (k) => '[!val:' + k + ']', item: (k) => '[@item:' + k + ']',
  cite: (inner) => '[@' + inner + ']', footnote: (inner) => '[^' + inner + ']',
});
const FRAG = ['[!fig:f]', '[!fig:f:a]', '[!val:K]', '[!eqi:e]', '[@item:I]', '[@k]', '[@a; @b]', '[^n]', '[^', '[', ']',
  '@', '!', '**', '$', '~', 'w', '\n', 'x y', '[!sec:s]', '[!tab:t]', '[!eqr:r]'];
let seed = 7, same = 0;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
for (let c = 0; c < 2000; c++) {
  let s = ''; for (let k = 1 + rnd(10); k > 0; k--) s += FRAG[rnd(FRAG.length)];
  if (T.render(s, 'chips', ECHO) === s) same++;
  else if (fail < 40) eq('chips mode gives back its source: ' + JSON.stringify(s), T.render(s, 'chips', ECHO), s);
}
eq('2000 random paragraphs: every chip covers exactly its source', same, 2000);

console.log('\n── signature (V4.127): what other paragraphs can see of this one ──');
const SG = T.signature;
eq('words around tokens do not change it', SG('A [@k] b [!fig:f] c'), SG('Another [@k] text [!fig:f] here'));
eq('no tokens: empty', SG('Just words, [not a token] and $x$.'), '');
eq('adding a citation changes it', SG('a [@k] b') === SG('a [@k] [@j] b'), false);
eq('reordering two citations changes it', SG('[@a] [@b]') === SG('[@b] [@a]'), false);
eq('editing inside a token changes it', SG('[!val:Tg]') === SG('[!val:Tm]'), false);
eq('a token being typed counts only once it is closed', SG('see [@smi'), '');
eq('footnotes and items count', SG('x [^note] [@item:24WP]'), '[^note]\u0001[@item:24WP]');

console.log('\n── helpers ──');
eq('findFootnoteEnd: the closing bracket', T.findFootnoteEnd('[^a [b] c] d', 2), 9);
eq('findFootnoteEnd: unclosed', T.findFootnoteEnd('[^a [b] c', 2), -1);
eq('escape', T.escape('<a & "b">\n'), '&lt;a &amp; &quot;b&quot;&gt;<br>');
eq('an empty paragraph', P(''), '');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
