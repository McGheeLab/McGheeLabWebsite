// V4.155 — chat's parseMarkdown keeps a whole link a link.
// Run: node scripts/tests/v4155-chat-links.test.mjs
// Pulls parseMarkdown and escHTML out of rm/js/chat.js and renders sample messages.
// With --before it also renders them with the committed chat.js (git HEAD) for comparison.
import fs from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function load(src) {
  const grab = (name) => {
    const i = src.indexOf('function ' + name + '(');
    let d = 0;
    for (let k = src.indexOf('{', i); k < src.length; k++) {
      if (src[k] === '{') d++;
      else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
    }
  };
  const _allUsers = [{ name: 'Alex McGhee', uid: 'a' }];
  return new Function('_allUsers', grab('escHTML') + '\n' + grab('parseMarkdown') + '\nreturn parseMarkdown;')(_allUsers);
}
const now = load(fs.readFileSync(path.join(root, 'rm/js/chat.js'), 'utf8'));
const before = process.argv.includes('--before')
  ? load(execSync('git show HEAD:rm/js/chat.js', { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })) : null;

const DRIVE = 'https://drive.google.com/file/d/1-OuaW_uSvRchkmLwRYLjYLXBhsW6dMdC/view?usp=drive_link';
const a = (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`;
const cases = [
  ['Drive link with underscores', DRIVE, a(DRIVE)],
  ['Drive link in a sentence', `Data: ${DRIVE} (raw)`, `Data: ${a(DRIVE)} (raw)`],
  ['two links, italic between', 'see https://a.com/x_y and _this_ https://b.com/p_q_r',
    `see ${a('https://a.com/x_y')} and <em>this</em> ${a('https://b.com/p_q_r')}`],
  ['italic text', 'this is _important_', 'this is <em>important</em>'],
  ['bold text', 'this is *important*', 'this is <strong>important</strong>'],
  ['italic link', '_https://example.com/a_', `<em>${a('https://example.com/a')}</em>`],
  ['bold link', '*https://example.com/a*', `<strong>${a('https://example.com/a')}</strong>`],
  ['ampersand in a link', 'https://x.com/?a=1&b=2', a('https://x.com/?a=1&amp;b=2')],
  ['@ in a link is not a mention', 'https://medium.com/@alex.mcghee/post',
    a('https://medium.com/@alex.mcghee/post')],
  ['mention still works', 'hi @alex.mcghee', 'hi <span class="chat-mention">@Alex McGhee</span>'],
  ['@channel still works', '@channel look', '<span class="chat-mention chat-mention--channel">@channel</span> look'],
  ['link in inline code', '`https://x.com/a_b_c`', `<code class="chat-code-inline">${a('https://x.com/a_b_c')}</code>`],
  ['link then newline', `${DRIVE}\nnext`, `${a(DRIVE)}<br>next`],
  ['NUL in text is dropped', 'a\u00000\u0000b https://x.com', `a0b ${a('https://x.com')}`],
  ['html is escaped', '<b>x</b> https://x.com/"y', `&lt;b&gt;x&lt;/b&gt; ${a('https://x.com/&quot;y')}`],
];
let pass = 0;
for (const [name, input, want] of cases) {
  const got = now(input);
  const ok = got === want;
  if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) console.log(`      want ${want}\n      got  ${got}`);
  if (before) {
    const old = before(input);
    console.log(`      before: ${old === want ? 'same' : old}`);
  }
}
console.log(`\n${pass} of ${cases.length} pass`);
process.exit(pass === cases.length ? 0 : 1);
