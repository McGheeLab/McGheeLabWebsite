/* paper-core-styles.capture.mjs — V4.132: record the computed style of every element scripts/tests/paper-core-styles.html
 * draws, to compare a change to the paper core's styles against what was there before.
 *
 *   node <browser.mjs> http://localhost:PORT/scripts/tests/paper-core-styles.html --script scripts/tests/paper-core-styles.capture.mjs
 *     with STYLES_OUT=<file.json>             write the record there
 *   node scripts/tests/paper-core-styles.capture.mjs --compare before.json after.json
 *                                              list every element and property that differs (exit 1 if any)
 *
 * An element is named by its path from the body (tag, classes, index among its siblings), so two records of the
 * same page line up. */
import fs from 'node:fs';

const PROPS = ['display', 'position', 'width', 'height', 'color', 'background-color', 'background-image',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style',
  'border-bottom-style', 'border-radius', 'box-shadow', 'outline-color', 'outline-style', 'font-family', 'font-size',
  'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-decoration-line',
  'text-decoration-color', 'text-align', 'vertical-align', 'white-space', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'gap',
  'flex-direction', 'align-items', 'justify-content', 'opacity', 'visibility', 'cursor', 'z-index', 'overflow-x',
  'overflow-y', 'top', 'left', 'transform', 'fill', 'stroke'];

export default async function run(page) {
  await page.waitForSelector('#r[data-done]', { timeout: 30000, state: 'attached' });
  const err = await page.evaluate(() => document.getElementById('r').getAttribute('data-error') ? document.getElementById('r').textContent : null);
  if (err) return { error: err };
  const rec = await page.evaluate((props) => {
    const out = {};
    const name = (el) => {
      const parts = [];
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const i = e.parentElement ? Array.prototype.indexOf.call(e.parentElement.children, e) : 0;
        parts.unshift(e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).sort().join('.') : '') + ':' + i);
      }
      return parts.join(' > ');
    };
    document.querySelectorAll('body *').forEach((el) => {
      if (el.id === 'r' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') return;
      const cs = getComputedStyle(el), o = {};
      props.forEach((p) => { o[p] = cs.getPropertyValue(p); });
      ['::before', '::after'].forEach((ps) => {
        const c2 = getComputedStyle(el, ps);
        if (c2.content && c2.content !== 'none' && c2.content !== 'normal') props.forEach((p) => { o[ps + ' ' + p] = c2.getPropertyValue(p); });
      });
      out[name(el)] = o;
    });
    return out;
  }, PROPS);
  if (process.env.STYLES_OUT) fs.writeFileSync(process.env.STYLES_OUT, JSON.stringify(rec));
  return { elements: Object.keys(rec).length, out: process.env.STYLES_OUT || null };
}

if (process.argv[2] === '--compare') {
  const a = JSON.parse(fs.readFileSync(process.argv[3], 'utf8')), b = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
  const diffs = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!a[k] || !b[k]) { diffs.push((a[k] ? 'only before: ' : 'only after: ') + k); continue; }
    for (const p of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (a[k][p] !== b[k][p]) diffs.push(k + '  ' + p + ': ' + a[k][p] + ' → ' + b[k][p]);
  }
  console.log(Object.keys(a).length + ' elements before, ' + Object.keys(b).length + ' after; ' + diffs.length + ' differences');
  diffs.slice(0, 80).forEach((d) => console.log('  ' + d));
  process.exit(diffs.length ? 1 : 0);
}
