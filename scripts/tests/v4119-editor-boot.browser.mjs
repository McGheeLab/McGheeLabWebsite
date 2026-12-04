/* v4119-editor-boot.browser.mjs — the browser half of v4119-editor-boot.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright
 * page. It only drives and reads the DOM; the runner checks what it returns
 * against what the emulator holds. Each "device" is its own browser context,
 * so its own IndexedDB cache. */
import { writeFileSync } from 'node:fs';
/* The end of the paragraph being written in. On a Mac, End scrolls the page and leaves the caret where the click put
 * it (V4.129: a test that typed after End passed only while the paragraph was short enough for the click to land
 * past its last word). */
const TO_END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';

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
    const write = page.locator('.pe-section .pe-mode-toggle button', { hasText: /^(Write|Prose)$/ }).first();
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
    /* V4.129 (audit C1): the co-author adds a paragraph to the section the lead is writing in. The lead's paragraph
     * keeps its element and its focus, and what the lead types next follows what they typed before. (Before V4.129
     * any such change drew the whole paper again under the lead.) */
    out.c1Before = await page.evaluate(() => {
      const el = document.activeElement; window.__c1 = el;
      return { inPara: !!(el && el.classList.contains('pe-block-content')), blocks: document.querySelectorAll('.pe-section .pe-block').length };
    });
    try {
      await d2.page.locator('.pe-section').first().locator(':scope > .pe-block-inserter').last().click();
      await d2.page.locator('.pe-block-inserter-menu .pe-block-inserter-item', { hasText: 'Paragraph' }).click();
      await page.waitForFunction((n) => document.querySelectorAll('.pe-section .pe-block').length > n, out.c1Before.blocks, { timeout: 20000 }).catch(() => {});
      out.c1 = await page.evaluate(() => ({
        blocks: document.querySelectorAll('.pe-section .pe-block').length,
        same: !!window.__c1 && window.__c1.isConnected,
        focused: !!window.__c1 && document.activeElement === window.__c1,
      }));
      await page.keyboard.type('Still here. ', { delay: 20 });
      await page.waitForTimeout(1500);
      out.c1Typed = await dom(page);
    } catch (e) { out.c1Err = String(e && e.message || e).slice(0, 300); }
    save();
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
    await page.keyboard.press(TO_END);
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
    const w3 = third.locator('.pe-mode-toggle button', { hasText: /^(Write|Prose)$/ }).first();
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
    const w4 = P4.locator('.pe-section .pe-mode-toggle button', { hasText: /^(Write|Prose)$/ }).first();
    if (await w4.count()) await w4.click();
    const b4 = P4.locator('.pe-section .pe-paragraph-body-wrap .pe-block-content').first();
    await b4.click();
    await P4.keyboard.press(TO_END);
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

    /* K. V4.122 — putting things back. The lead restores; a co-author has the paper open on another device the
     * whole time and never reloads. */
    const rpanel = (pg) => pg.evaluate(() => {
      const p = document.querySelector('.pver-panel'); if (!p) return null;
      const all = (sel) => Array.from(p.querySelectorAll(sel)).map((e) => (e.innerText || e.textContent || '').replace(/\n+/g, ' | ').trim());
      const one = (sel) => ((p.querySelector(sel) || {}).textContent || '').trim();
      return { rbox: one('.pver-rbox-text'), buttons: all('.pver-rbtn'), ask: one('.pver-ask .pver-confirm-text'), hasGo: !!p.querySelector('.pver-ask .pver-go'),
        notice: one('.pver-notice'), sum: one('.pver-sumline'), ins: all('.pver-out .pver-ins'), err: all('.pver-err'), rows: all('.pver-list .pver-row'),
        hasRestore: !!p.querySelector('.pver-restore'), hasSave: !!p.querySelector('.pver-save') };
    });
    const openNamed = async (pg) => {          // Versions → the named version
      await pg.click('#pe-versions-btn');
      await pg.waitForSelector('.pver-panel', { timeout: 10000 });
      await pg.waitForSelector('.pver-row-named', { timeout: 15000 });
      await pg.locator('.pver-row-named').first().click();
      await settle(pg);
    };
    const restoring = async (pg) => { await pg.click('.pver-restore'); await pg.waitForSelector('.pver-rbox', { timeout: 10000 }); await settle(pg); };
    const asked = (pg) => pg.waitForFunction(() => { const a = document.querySelector('.pver-ask'); return a && a.querySelector('button'); }, null, { timeout: 30000 }).catch(() => {});
    const finished = (pg) => pg.waitForFunction(() => /Put back|could not|stopped|nothing to put back|is putting part of this manuscript back|is writing|marked complete|not reached|cannot be|kept changing/.test((document.querySelector('.pver-notice') || {}).textContent || ''), null, { timeout: 60000 }).catch(() => {});
    const typeIn = async (pg, nth, text, delay) => {
      const sec = pg.locator('.pe-section').nth(nth);
      const w = sec.locator('.pe-mode-toggle button', { hasText: /^(Write|Prose)$/ }).first();
      if (await w.count()) await w.click();
      await sec.locator('.pe-paragraph-body-wrap .pe-block-content').first().click();
      await pg.keyboard.press(TO_END);
      await pg.keyboard.type(text, { delay: delay || 20 });
    };
    if (out.i1 && out.i1.rows && out.i1.rows.length > 1) {
      const d6 = await device(), d7 = await device(), P6 = d6.page, P7 = d7.page;
      await P7.goto(BASE + paper('p-new', 'coau@test.lab'));
      await sections(P7, 6);
      await P6.goto(BASE + paper('p-new', 'lead@test.lab'));
      await sections(P6, 6);
      await P6.waitForTimeout(1500);
      out.kPaper0 = await holds('p-new');

      // a paragraph
      await openNamed(P6); await restoring(P6);
      out.k1 = await rpanel(P6);
      if (process.env.V4119_SHOTS) await P6.screenshot({ path: process.env.V4119_SHOTS + '/restore-offered.png' }).catch(() => {});
      await P6.locator('.pver-out .pver-blk .pver-rbtn').first().click();
      await asked(P6);
      out.k2 = await rpanel(P6);
      if (process.env.V4119_SHOTS) await P6.screenshot({ path: process.env.V4119_SHOTS + '/restore-asked.png' }).catch(() => {});
      await P6.click('.pver-ask .pver-go');
      await finished(P6); await settle(P6);
      out.k3 = await rpanel(P6);
      if (process.env.V4119_SHOTS) await P6.screenshot({ path: process.env.V4119_SHOTS + '/restore-done.png' }).catch(() => {});
      await P6.click('.pver-close');
      await P6.waitForTimeout(600);
      out.k4 = await dom(P6);
      await P7.waitForFunction(() => !/Added after the version\./.test((document.getElementById('pe-content') || {}).innerText || ''), null, { timeout: 20000 }).catch(() => {});
      out.k5 = await dom(P7);
      await P6.waitForTimeout(2500);                 // (the version named for the restore is asked for without waiting)
      out.kPaperA = await holds('p-new');
      save();

      // a section, while the co-author types in another one
      await typeIn(P6, 0, ' Second addition.');
      await P6.waitForTimeout(2500);
      const sec2 = P7.locator('.pe-section').nth(1);
      const w7 = sec2.locator('.pe-mode-toggle button', { hasText: /^(Write|Prose)$/ }).first();
      if (await w7.count()) await w7.click();
      await sec2.locator('.pe-paragraph-body-wrap .pe-block-content').first().click();
      const coTyping = P7.keyboard.type('The co-author is writing in the second section while the first is put back.', { delay: 90 });   // about 7 s
      await openNamed(P6); await restoring(P6);
      await P6.locator('.pver-out .pver-sec > .pver-rrow .pver-rbtn').first().click();
      await asked(P6);
      const k6ask = await rpanel(P6);
      if (k6ask && k6ask.hasGo) { await P6.click('.pver-ask .pver-go'); await finished(P6); await settle(P6); }
      out.k6 = await rpanel(P6);
      if (out.k6) out.k6.ask = k6ask && k6ask.ask;
      await coTyping;
      await P7.waitForTimeout(2500);
      await P6.waitForFunction(() => /while the first is put back\./.test((document.getElementById('pe-content') || {}).innerText || ''), null, { timeout: 20000 }).catch(() => {});
      out.k7 = { lead: (await dom(P6)).content, coau: (await dom(P7)).content };
      out.kPaperB = await holds('p-new');
      save();

      // the co-author is still in that paragraph: the whole paper cannot be put back over it
      await P6.locator('.pver-rbox .pver-rbtn').first().click();
      await asked(P6);
      out.k8 = await rpanel(P6);
      await P6.locator('.pver-ask button').first().click();          // Close
      // the co-author steps out; someone else (not on either page) holds the claim
      await P7.locator('#pe-title').click();
      await P7.waitForTimeout(2500);
      await fetch(BASE + '/__claim?id=p-new&by=someone-else&name=Maria');
      await P6.locator('.pver-rbox .pver-rbtn').first().click();
      await asked(P6);
      if ((await rpanel(P6)).hasGo) { await P6.click('.pver-ask .pver-go'); await finished(P6); }
      out.k9 = await rpanel(P6);
      out.kPaperHeld = await holds('p-new');
      await fetch(BASE + '/__claim?id=p-new');
      await P6.locator('.pver-ask button').last().click().catch(() => {});   // Close
      // and now the whole paper
      await P6.locator('.pver-rbox .pver-rbtn').first().click();
      await asked(P6);
      const k10ask = await rpanel(P6);
      if (k10ask && k10ask.hasGo) { await P6.click('.pver-ask .pver-go'); await finished(P6); await settle(P6); }
      out.k10 = await rpanel(P6);
      if (out.k10) out.k10.ask = k10ask && k10ask.ask;
      if (process.env.V4119_SHOTS) await P6.screenshot({ path: process.env.V4119_SHOTS + '/restore-paper.png' }).catch(() => {});
      await P6.waitForTimeout(3000);
      out.kPaperC = await holds('p-new');
      await d6.ctx.close(); await d7.ctx.close();
      save();

      // a mentor reads, and is offered nothing to press
      const d8 = await device(), P8 = d8.page;
      await P8.goto(BASE + paper('p-new', 'mentor@test.lab'));
      await sections(P8, 6);
      await P8.waitForTimeout(1200);
      await openNamed(P8).catch(() => {});
      out.k11 = await rpanel(P8);
      await d8.ctx.close();
      save();
    }

    /* L. the same from an earlier snapshot, on the paper whose job keeps no versions: the copy kept first is a snapshot. */
    {
      const d9 = await device(), P9 = d9.page;
      await P9.goto(BASE + paper('p-real', 'lead@test.lab'));
      await sections(P9, 1);
      await P9.waitForTimeout(1200);
      await typeIn(P9, 0, ' Extra words typed after the snapshot.');
      await P9.waitForTimeout(2500);
      out.lPaper0 = await holds('p-real');
      await P9.click('#pe-versions-btn');
      await P9.waitForSelector('.pver-panel', { timeout: 10000 });
      await settle(P9);
      await P9.locator('.pver-older', { hasText: 'Show earlier snapshots' }).click();
      await P9.waitForSelector('.pver-row-snap', { timeout: 15000 }).catch(() => {});
      const snap9 = P9.locator('.pver-row-snap', { hasText: 'Old way' }).first();
      if (await snap9.count()) {
        await snap9.click(); await settle(P9);
        await restoring(P9);
        out.l1 = await rpanel(P9);
        await P9.locator('.pver-out .pver-blk .pver-rbtn').first().click();
        await asked(P9);
        const l2ask = await rpanel(P9);
        if (l2ask && l2ask.hasGo) { await P9.click('.pver-ask .pver-go'); await finished(P9); await settle(P9); }
        out.l2 = await rpanel(P9);
        if (out.l2) out.l2.ask = l2ask && l2ask.ask;
      }
      await P9.waitForTimeout(1500);
      out.lPaper = await holds('p-real');
      await d9.ctx.close();
      save();
    }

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
