/* v4153-selftest-page.browser.mjs — the browser half of v4153-workflow-editors.run.mjs.
 * Run by the browser-automation driver (`--script`) on a self-test page that sets its title to "… PASS (…)" or
 * "… FAIL (…)" when done; writes { title, text, errors } to $ST_OUT. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
  let title = '';
  try {
    await page.waitForFunction(() => / (PASS|FAIL) \(/.test(document.title), null, { timeout: 45000 });
  } catch (e) { errors.push('timed out waiting for the result: ' + String(e).split('\n')[0]); }
  title = await page.title();
  const text = await page.evaluate(() => { const r = document.getElementById('results'); return r ? r.innerText : ''; });
  writeFileSync(process.env.ST_OUT, JSON.stringify({ title, text, errors }));
  return title;
}
