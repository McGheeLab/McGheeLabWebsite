/* v4119-editor-boot.browser.mjs — the browser half of v4119-editor-boot.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright
 * page. It only drives and reads the DOM; the runner checks what it returns
 * against what the emulator holds. Each "device" is its own browser context,
 * so its own IndexedDB cache. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const BASE = process.env.V4119_BASE, OLD = process.env.V4119_OLD;
  const out = {};
  const save = () => { try { writeFileSync(process.env.V4119_OUT, JSON.stringify(out)); } catch (e) {} };
  const paper = (id, as) => `/rm/pages/paper-builder.html?paper=${id}&__as=${encodeURIComponent(as)}`;
  const list = (as) => `/rm/pages/paper-builder.html?__as=${encodeURIComponent(as)}`;
  const dom = (p) => p.evaluate(() => {
    const vis = (el) => (el && !el.hidden ? (el.textContent || '').trim() : '');
    return {
      sections: Array.from(document.querySelectorAll('.pe-section .pe-section-label')).map((e) => (e.textContent || '').trim()),
      title: (document.getElementById('pe-title') || {}).value || '',
      banner: vis(document.getElementById('pe-readonly-banner')),
      content: (document.getElementById('pe-content') || {}).innerText || '',
      save: ((document.getElementById('pe-savestate') || {}).textContent || '').trim(),
      notSaved: vis(document.querySelector('.pe-notsaved-banner')),
    };
  });
  const sections = (p, n, ms) => p.waitForFunction((k) => document.querySelectorAll('.pe-section').length >= k, n, { timeout: ms || 45000 }).then(() => true, () => false);
  /* What the paper holds right now, read by the runner with the rules off. */
  const holds = async (id) => { try { return await (await fetch(BASE + '/__read?id=' + encodeURIComponent(id))).json(); } catch (e) { return null; } };
  const browser = page.context().browser();
  /* V4.120 — the page asks the server job at its production address. Catch that in the browser and hand it to the
   * runner, which runs the job's own code on the emulator: nothing from a test reaches the real function. */
  const JOB = /cloudfunctions\.net\/paperYjsJob/;
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
  const wire = (ctx) => ctx.route(JOB, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: CORS }).catch(() => {}); return; }
    let status = 502, text = '';
    try {
      const r = await fetch(BASE + '/__job', { method: 'POST', headers: { 'content-type': 'application/json', authorization: req.headers()['authorization'] || '' }, body: req.postData() || '{}' });
      status = r.status; text = await r.text();
    } catch (e) {}
    await route.fulfill({ status, headers: Object.assign({ 'content-type': 'application/json' }, CORS), body: text }).catch(() => {});
  });
  await wire(page.context());
  const device = async () => { const ctx = await browser.newContext(); await wire(ctx); return { ctx, page: await ctx.newPage() }; };
  /* The lab cloud drops out for one device: every request to the Firestore emulator fails. Auth and the site stay up. */
  const FIRESTORE = /127\.0\.0\.1:8199|localhost:8199/;
  const cut = (ctx) => ctx.route(FIRESTORE, (r) => r.abort());
  const restore = (ctx) => ctx.unroute(FIRESTORE);

  try {
    /* A. a brand-new paper, its lead author */
    await page.goto(BASE + paper('p-new', 'lead@test.lab'));
    await sections(page, 6);
    await page.waitForTimeout(1500);
    out.a = await dom(page);
    const write = page.locator('.pe-section .pe-mode-toggle button', { hasText: 'Write' }).first();
    if (await write.count()) await write.click();
    const body = page.locator('.pe-section .pe-paragraph-body-wrap .pe-block-content').first();
    await body.click();
    await page.keyboard.type('Hello from the browser. ', { delay: 20 });
    await page.waitForTimeout(2500);
    out.aTyped = await dom(page);
    save();

    /* B. a co-author, a second device */
    const d2 = await device();
    await d2.page.goto(BASE + paper('p-new', 'coau@test.lab'));
    await sections(d2.page, 6);
    await d2.page.waitForFunction(() => /Hello from the browser\./.test((document.getElementById('pe-content') || {}).innerText || ''), null, { timeout: 20000 }).catch(() => {});
    out.b = await dom(d2.page);
    await d2.ctx.close();
    await page.reload();
    await sections(page, 6);
    await page.waitForTimeout(1200);
    out.aReload = await dom(page);
    save();

    /* F. the lab cloud refuses a write: the paper is checked out by someone else while this page is open */
    await fetch(BASE + '/__lock?id=p-new&by=someone-else');
    const body2 = page.locator('.pe-section .pe-paragraph-body-wrap .pe-block-content').first();
    await body2.click();
    await page.keyboard.press('End');
    await page.keyboard.type('Typed while refused. ', { delay: 20 });
    await page.waitForFunction(() => { const n = document.querySelector('.pe-notsaved-banner'); return n && !n.hidden; }, null, { timeout: 20000 }).catch(() => {});
    out.f = await dom(page);
    out.fPaperDuring = await holds('p-new');
    if (process.env.V4119_SHOTS) await page.screenshot({ path: process.env.V4119_SHOTS + '/not-saved.png' }).catch(() => {});
    await fetch(BASE + '/__lock?id=p-new');
    await page.waitForFunction(() => { const n = document.querySelector('.pe-notsaved-banner'); return !n || n.hidden; }, null, { timeout: 50000 }).catch(() => {});
    await page.waitForTimeout(800);
    out.fAfter = await dom(page);
    out.fPaper = await holds('p-new');
    save();

    /* G. a list typed in a paragraph lays out once the paragraph is left (it used to lay out only while focused) */
    const third = page.locator('.pe-section').nth(2);
    const w3 = third.locator('.pe-mode-toggle button', { hasText: 'Write' }).first();
    if (await w3.count()) await w3.click();
    await third.locator('.pe-paragraph-body-wrap .pe-block-content').first().click();
    await page.keyboard.type('Steps:', { delay: 15 });
    await page.keyboard.press('Enter'); await page.keyboard.type('- weigh', { delay: 15 });
    await page.keyboard.press('Enter'); await page.keyboard.type('- mix', { delay: 15 });
    await page.locator('#pe-title').click();
    await page.waitForTimeout(900);
    out.g = await page.evaluate(() => {
      const sec = document.querySelectorAll('.pe-section')[2];
      const body = sec && sec.querySelector('.pe-paragraph-body-wrap .pe-block-content');
      return { focused: !!body && document.activeElement === body, items: body ? body.querySelectorAll('.pe-body-list li').length : -1, text: body ? body.innerText : '' };
    });
    save();

    /* C. an existing paper */
    await page.goto(BASE + paper('p-real', 'lead@test.lab'));
    await sections(page, 1);
    await page.waitForTimeout(1200);
    out.c = await dom(page);
    save();

    /* H. by now the lead's tab has left p-new twice after writing, so the server job has folded it. A co-author
     * on another device opens the paper as the job left it. */
    const d3 = await device();
    await d3.page.goto(BASE + paper('p-new', 'coau@test.lab'));
    await sections(d3.page, 6);
    await d3.page.waitForFunction(() => /Typed while refused\./.test((document.getElementById('pe-content') || {}).innerText || ''), null, { timeout: 20000 }).catch(() => {});
    out.h = await dom(d3.page);
    await d3.ctx.close();
    save();

    /* I. V4.121 — the Versions panel, as the lead, on the paper the job has been keeping versions of. */
    const panel = (pg) => pg.evaluate(() => {
      const p = document.querySelector('.pver-panel'); if (!p) return null;
      const all = (sel) => Array.from(p.querySelectorAll(sel)).map((e) => (e.innerText || e.textContent || '').replace(/\n+/g, ' | ').trim());
      const one = (sel) => ((p.querySelector(sel) || {}).textContent || '').trim();
      return { rows: all('.pver-list .pver-row'), notes: all('.pver-listnote'), notice: one('.pver-notice'), dname: one('.pver-dname'), dmeta: one('.pver-dmeta'),
        lead: one('.pver-lead'), sum: one('.pver-sumline'), ins: all('.pver-out .pver-ins'), del: all('.pver-out .pver-del'), who: all('.pver-out .pver-who'), err: all('.pver-err') };
    });
    const settle = (pg) => pg.waitForFunction(() => { const o = document.querySelector('.pver-out'); return o && !o.querySelector('.pver-wait'); }, null, { timeout: 20000 }).catch(() => {});
    const d4 = await device();
    const P4 = d4.page;
    await P4.goto(BASE + paper('p-new', 'lead@test.lab'));
    await sections(P4, 6);
    await P4.waitForTimeout(1200);
    await P4.click('#pe-versions-btn');
    await P4.waitForSelector('.pver-panel', { timeout: 10000 });
    await P4.waitForFunction(() => document.querySelectorAll('.pver-list .pver-row').length > 1 || /will appear here once|No versions yet/.test((document.querySelector('.pver-list') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
    await settle(P4);
    out.i1 = await panel(P4);
    await P4.click('.pver-save');
    await P4.fill('.pver-formhost input.pver-input', 'Draft one');
    await P4.fill('.pver-formhost textarea.pver-input', 'Named from the browser test.');
    await P4.click('.pver-formhost button[type=submit]');
    await P4.waitForFunction(() => /Saved as|could not|busy|Only an author/.test((document.querySelector('.pver-notice') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
    await settle(P4);
    out.i2 = await panel(P4);
    if (process.env.V4119_SHOTS) await P4.screenshot({ path: process.env.V4119_SHOTS + '/versions-saved.png' }).catch(() => {});
    await P4.click('.pver-close');
    const w4 = P4.locator('.pe-section .pe-mode-toggle button', { hasText: 'Write' }).first();
    if (await w4.count()) await w4.click();
    const b4 = P4.locator('.pe-section .pe-paragraph-body-wrap .pe-block-content').first();
    await b4.click();
    await P4.keyboard.press('End');
    await P4.keyboard.type('Added after the version.', { delay: 20 });
    await P4.waitForTimeout(2500);
    await P4.click('#pe-versions-btn');
    await P4.waitForSelector('.pver-panel', { timeout: 10000 });
    await P4.waitForFunction(() => document.querySelectorAll('.pver-list .pver-row').length > 1 || /will appear here once/.test((document.querySelector('.pver-list') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
    await P4.waitForTimeout(700);
    await settle(P4);
    out.i3 = await panel(P4);
    if (process.env.V4119_SHOTS) await P4.screenshot({ path: process.env.V4119_SHOTS + '/versions-changes.png' }).catch(() => {});
    const named = P4.locator('.pver-row-named').first();
    if (await named.count()) {
      await named.click();
      await settle(P4);
      out.i4 = await panel(P4);
      await P4.click('.pver-rename');
      await P4.fill('.pver-form-inline input.pver-input', 'Draft one, renamed');
      await P4.click('.pver-form-inline button[type=submit]');
      await P4.waitForFunction(() => /Draft one, renamed/.test((document.querySelector('.pver-list') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      out.i5 = await panel(P4);
    }
    await d4.ctx.close();
    save();

    /* J. the same panel where the job keeps no versions (the runner answers for p-real as a function from before V4.121). */
    const d5 = await device();
    const P5 = d5.page;
    await P5.goto(BASE + paper('p-real', 'lead@test.lab'));
    await sections(P5, 1);
    await P5.waitForTimeout(1200);
    await P5.click('#pe-versions-btn');
    await P5.waitForSelector('.pver-panel', { timeout: 10000 });
    await settle(P5);
    await P5.click('.pver-save');
    await P5.fill('.pver-formhost input.pver-input', 'Old way');
    await P5.click('.pver-formhost button[type=submit]');
    const errs5 = []; P5.on('pageerror', (e) => errs5.push(String(e).slice(0, 300))); P5.on('console', (m) => { if (m.type() === 'error') errs5.push(m.text().slice(0, 300)); });
    await P5.waitForFunction(() => /Saved as|could not/.test((document.querySelector('.pver-notice') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
    out.j2 = await panel(P5);
    out.j2.pageErrors = errs5;
    await P5.locator('.pver-older', { hasText: 'Show earlier snapshots' }).click();
    await P5.waitForSelector('.pver-row-snap', { timeout: 15000 }).catch(() => {});
    out.j3 = await panel(P5);
    const snapRow = P5.locator('.pver-row-snap').first();
    if (await snapRow.count()) { await snapRow.click(); await settle(P5); out.j4 = await panel(P5); }
    await d5.ctx.close();
    save();

    /* D and E. A device that has seen the papers LIST (so the rows and the profile are cached) and has never opened
     * this paper; then the lab cloud drops out and the paper is opened. D on this code, E on the code before V4.119. */
    const firstOpenCut = async (origin, id) => {
      const d = await device();
      await d.page.goto(origin + list('lead@test.lab'));
      const warm = await d.page.waitForFunction(() => /A real paper/.test(document.body.innerText || ''), null, { timeout: 45000 }).then(() => true, () => false);
      await d.page.waitForTimeout(1500);
      const before = await holds(id);
      await cut(d.ctx);
      await d.page.goto(origin + paper(id, 'lead@test.lab'));
      // Either the page refuses (a banner, a "could not be loaded" body) or it renders sections. Firestore takes
      // about 10 s to decide the connection is dead, and the provider waits a little longer for the saved state.
      await d.page.waitForFunction(() => {
        const b = document.getElementById('pe-readonly-banner'), c = (document.getElementById('pe-content') || {}).innerText || '';
        const refused = (b && !b.hidden && /could not load|cannot be reached|Failed to load/i.test(b.textContent || '')) || /could not be loaded/i.test(c);
        return refused || document.querySelectorAll('.pe-section').length > 0;
      }, null, { timeout: 75000 }).catch(() => {});
      await d.page.waitForTimeout(2500);
      const during = await dom(d.page);
      if (process.env.V4119_SHOTS) await d.page.screenshot({ path: process.env.V4119_SHOTS + '/refused-' + id + '.png' }).catch(() => {});
      await restore(d.ctx);
      await d.page.waitForTimeout(9000);          // queued writes, if the page made any, land now
      return { d, warm, during, before, after: await holds(id) };
    };

    const D = await firstOpenCut(BASE, 'p-real');
    out.dWarm = D.warm; out.d = D.during; out.dBefore = D.before; out.dPaper = D.after;
    const retry = D.d.page.locator('#pe-load-retry');
    if (await retry.count()) { await retry.click(); await sections(D.d.page, 1, 30000); await D.d.page.waitForTimeout(1500); }
    out.dAfter = await dom(D.d.page);
    await D.d.ctx.close();
    save();

    if (OLD) {
      const E = await firstOpenCut(OLD, 'p-real-old');
      out.eWarm = E.warm; out.e = E.during; out.eBefore = E.before; out.eAfter = await dom(E.d.page);
      await E.d.ctx.close();
    }
  } catch (e) {
    out.error = String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ');
  }
  save();
  return { cases: Object.keys(out) };
}
