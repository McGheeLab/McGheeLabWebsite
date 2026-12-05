/* v4148-lab-dates.browser.mjs — the browser half of v4148-lab-dates.run.mjs. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.LD_BASE;
  const SHOTS = process.env.LD_SHOTS;
  const out = { checks: [], errors: [], notes: [] };
  const save = () => { try { writeFileSync(process.env.LD_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => d.accept());
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const persona = (uid) => page.evaluate((u) => { localStorage.setItem('__ldUid', u); sessionStorage.clear(); }, uid);
  const pageErrs = async () => { try { const e = await main(() => window.__errs || []); out.errors.push(...e); } catch (e) { /* page gone */ } };
  const labRows = () => page.evaluate(() => Array.from(document.querySelectorAll('.outlook-event-lab')).map((r) => {
    const a = r.querySelector('a'); return r.getAttribute('data-lab-kind') + '|' + (a ? a.getAttribute('href') : '') + '|' + r.textContent.replace(/\s+/g, ' ').trim();
  }));
  const fociQueries = () => main(() => window.__ops.filter((o) => /researchFoci/.test(o)));

  try {
    await page.goto(B + '/__blank');
    await persona('admin');

    /* the Calendar */
    await page.goto(B + '/rm/pages/calendar.html');
    await waitFor(() => typeof window.switchTab === 'function' || typeof switchTab === 'function', null, 6000);
    await page.click('#cal-tabs [data-tab="outlook"]');
    check('Calendar: Upcoming Events lists the lab dates', await waitFor(() => document.querySelectorAll('.outlook-event-lab').length > 0, null, 8000));
    const rows = await labRows();
    check('Calendar: the grant due, another grant (admin), the award end and the semester start, each labelled and linked',
      rows.length === 4 && rows.some((r) => r.startsWith('grant-due|/rm/pages/research.html?id=gDue|') && /Lab · Grant due R21 hydrogels/.test(r)) &&
      rows.some((r) => /gOther/.test(r)) && rows.some((r) => r.startsWith('award-end|') && /ONR award/.test(r)) &&
      rows.some((r) => r.startsWith('semester-start|/rm/pages/research.html|') && /Spring term/.test(r)), rows);
    check('Calendar: a proposal is nobody\'s date yet', !rows.some((r) => /Student idea/.test(r)));
    check('Calendar: its own event is still there, on the same day as the grant due', await page.evaluate(() => {
      const g = Array.from(document.querySelectorAll('.outlook-day-group')).find((x) => /R21 hydrogels/.test(x.textContent));
      return !!g && /Seminar/.test(g.textContent);
    }));
    const q1 = await fociQueries();
    check('Calendar: one researchFoci query', q1.length === 1, q1);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/ld-calendar.png', fullPage: true });
    await pageErrs();
    await page.reload();
    await waitFor(() => !!document.querySelector('#cal-tabs [data-tab="outlook"]'), null, 6000);
    await page.click('#cal-tabs [data-tab="outlook"]');
    await waitFor(() => document.querySelectorAll('.outlook-event-lab').length > 0, null, 8000);
    check('Calendar: opened again within 10 minutes, no researchFoci read', (await fociQueries()).length === 0, await fociQueries());
    await pageErrs();

    await persona('stuA');
    await page.goto(B + '/rm/pages/calendar.html');
    await waitFor(() => !!document.querySelector('#cal-tabs [data-tab="outlook"]'), null, 6000);
    await page.click('#cal-tabs [data-tab="outlook"]');
    await waitFor(() => document.querySelectorAll('.outlook-event-lab').length > 0, null, 8000);
    const srows = await labRows();
    check('Calendar: a student sees the grant they are on and the semester, not the others', srows.length === 2 &&
      srows.some((r) => /R21 hydrogels/.test(r)) && srows.some((r) => /Spring term/.test(r)), srows);
    await pageErrs();

    /* My Week */
    await persona('admin');
    await page.goto(B + '/rm/pages/my-week.html?view=week');
    const wk = await waitFor(() => document.querySelectorAll('.md-weekview').length > 0, null, 10000);
    check('My Week: the week view draws', wk);
    if (wk) {
      await waitFor(() => document.querySelectorAll('.md-lab-dl').length > 0, null, 4000);
      const chips = await page.evaluate(() => Array.from(document.querySelectorAll('.md-weekview .md-lab-dl')).map((a) => a.getAttribute('href') + ' ' + a.textContent.replace(/\s+/g, ' ').trim()));
      const dayN = await main(() => { const d = new Date(); return (d.getDay() + 6) % 7; });   // 0 = Monday
      const expected = [2, 3, 4, 5].filter((o) => dayN + o <= 6).length;   // the dates that fall in this week
      check('My Week: the week view shows this week\'s lab dates as links on their days', chips.length === expected &&
        (dayN + 2 > 6 || chips.some((c) => /^\/rm\/pages\/research\.html\?id=gDue Grant due · R21 hydrogels$/.test(c))), { chips, dayN });
      check('My Week: no dayPlan markup on them (no data-id)', await page.evaluate(() => !Array.from(document.querySelectorAll('.md-lab-dl')).some((a) => a.closest('[data-id]'))));
      if (SHOTS) await page.screenshot({ path: SHOTS + '/ld-week.png', fullPage: true });
    }
    const reads = await main(() => window.__ops.filter((o) => /researchFoci/.test(o)));
    check('My Week: the cards are read once, by the focus picker it already had', reads.length === 1, reads);
    await pageErrs();
    await page.goto(B + '/rm/pages/my-week.html?view=day');
    const dy = await waitFor(() => !!document.querySelector('.md-lab-strip'), null, 10000);
    const strip = dy ? await page.evaluate(() => document.querySelector('.md-lab-strip').textContent.replace(/\s+/g, ' ').trim()) : '';
    check('My Week: the day view\'s two-week strip lists all four dates', dy && /Lab dates, next two weeks/.test(strip) &&
      /R21 hydrogels/.test(strip) && /Foundation ask/.test(strip) && /ONR award/.test(strip) && /Spring term/.test(strip), strip);
    await pageErrs();
    await page.goto(B + '/rm/pages/my-week.html?view=month');
    const mo = await waitFor(() => !!document.querySelector('.md-mo-lab'), null, 10000);
    check('My Week: the month view labels the dates in their cells (not links inside the button)', mo &&
      await page.evaluate(() => !document.querySelector('.md-mo-cell a') && document.querySelectorAll('.md-mo-lab').length >= 4));
    await pageErrs();
    check('no uncaught error', !out.errors.length, out.errors);
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
