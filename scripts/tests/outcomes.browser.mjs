/* outcomes.browser.mjs — the browser half of outcomes.run.mjs (run by the browser-automation driver). */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.OC_BASE;
  const out = { checks: [], errors: [] };
  const check = (name, cond, detail) => out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));
  const main = async (fn) => (await page.waitForFunction('({ v: (' + fn.toString() + ')() })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const loaded = () => page.waitForFunction(() => window.OUTCOMES && window.OUTCOMES._state && !window.OUTCOMES._state.loading, null, { timeout: 8000 }).then(() => true, () => false);
  const text = (sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => e.textContent.trim()), sel);
  try {
    /* your own week */
    await page.goto(B + '/rm/pages/outcomes.html');
    check('loads', await loaded());
    const groups = await text('.oc-group-title');
    check('four groups with counts', JSON.stringify(groups) === JSON.stringify(['Results1', 'Barriers1', 'No result1', 'No outcome yet1']), groups);
    check('whose: Your week', (await text('.oc-who'))[0] === 'Your week', await text('.oc-who'));
    const rec = await page.evaluate(() => { const a = document.querySelector('.oc-k-waiting .oc-record'); return a && a.getAttribute('href'); });
    check('a waiting item of your own links to My Week’s day', /^\/rm\/pages\/my-week\.html\?date=\d{4}-\d{2}-\d{2}&view=day$/.test(rec || ''), rec);
    const links = await page.evaluate(() => Array.from(document.querySelectorAll('.oc-k-result .oc-link')).map((a) => a.getAttribute('href')));
    check('a result shows its card and its notebook entry', links.length === 2 && /figure-board/.test(links[0]) && links[1] === '/rm/pages/notebook.html?entry=nb-1', links);
    check('a barrier shows its reason', ((await text('.oc-k-barrier .oc-reason'))[0] || '').indexOf('Reader down') >= 0, await text('.oc-k-barrier .oc-reason'));
    check('text is escaped', (await text('.oc-k-no_result .oc-title'))[0] === 'Seed <cells>', await text('.oc-k-no_result .oc-title'));
    check('cancelled and _prefs not shown', !(await text('.oc-title')).some((t) => /Cancelled/.test(t)));
    check('one query, a date range', await main(() => window.__queries.length === 1 && window.__queries[0].conds.length === 2 && window.__queries[0].who === 'me1'));
    check('the page title is kept for embedded frames to hide', await page.evaluate(() => !!document.querySelector('.page-header .page-title')));
    if (process.env.OC_SHOTS) await page.screenshot({ path: process.env.OC_SHOTS + '/outcomes.png', fullPage: true });

    /* Week view */
    await page.click('[data-oc-view="week"]');
    check('Week view: seven days', (await page.evaluate(() => document.querySelectorAll('.oc-day').length)) === 7);
    check('Week view: ?view=week in the address', await page.evaluate(() => new URLSearchParams(location.search).get('view') === 'week'));
    check('Week view: no new query', await main(() => window.__queries.length === 1));
    if (process.env.OC_SHOTS) await page.screenshot({ path: process.env.OC_SHOTS + '/outcomes-week.png', fullPage: true });

    /* next week */
    await page.click('[data-oc="next"]');
    check('next week: loads', await loaded());
    check('next week: the address names its Monday', await page.evaluate(() => /^\d{4}-\d{2}-\d{2}$/.test(new URLSearchParams(location.search).get('week') || '')));
    check('next week: re-queried', await main(() => window.__queries.length === 2));
    check('next week: its item shows', (await text('.oc-title')).some((t) => /Next week item/.test(t)), await text('.oc-title'));
    check('next week: This week button', await page.evaluate(() => !!document.querySelector('[data-oc="today"]')));
    await page.click('[data-oc="today"]');
    await loaded();
    check('This week: the week param goes', await page.evaluate(() => !new URLSearchParams(location.search).get('week')));

    /* another person */
    await page.goto(B + '/rm/pages/outcomes.html?who=stu1');
    await loaded();
    await page.waitForFunction(() => /Sam Student/.test((document.querySelector('.oc-who') || {}).textContent || ''), null, { timeout: 4000 }).catch(() => {});
    check('another person: named', /Sam Student’s week/.test((await text('.oc-who'))[0] || ''), await text('.oc-who'));
    check('another person: their dayPlans', await main(() => window.__queries[0].who === 'stu1'));
    check('another person: no Record link', await page.evaluate(() => !document.querySelector('.oc-record')));

    /* denied */
    await page.goto(B + '/rm/pages/outcomes.html?who=denied');
    await loaded();
    check('a denied read says so', /cannot see this person/.test((await text('.oc-error'))[0] || ''), await text('.oc-error'));

    check('no page error', out.errors.length === 0, out.errors);
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  writeFileSync(process.env.OC_OUT, JSON.stringify(out));
  return out;
}
