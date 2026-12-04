/* v4123-review.browser.mjs — the browser half of v4123-review.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright
 * page. Three people, each on their own device (browser context), have the
 * same paper open throughout: the lead author (L), a co-author (C) and a
 * mentor (M). It drives and reads the DOM only; the runner checks what it
 * returns against what the emulator holds. (page.evaluate runs in an
 * isolated world: it sees the DOM and the selection, not the page's scripts.) */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const BASE = process.env.V4123_BASE, REFUSED = !!process.env.V4123_REFUSED, SHOTS = process.env.V4123_SHOTS;
  const out = { pageErrors: [] };
  const save = () => { try { writeFileSync(process.env.V4123_OUT, JSON.stringify(out)); } catch (e) {} };
  const paper = (as) => `/rm/pages/paper-builder.html?paper=p-rev&__as=${encodeURIComponent(as)}`;
  const holds = async () => { try { return await (await fetch(BASE + '/__read?id=p-rev')).json(); } catch (e) { return null; } };
  const browser = page.context().browser();
  const watchErrors = (pg, who) => {
    pg.on('pageerror', (e) => out.pageErrors.push(who + ': ' + String(e).slice(0, 300)));
    pg.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/Failed to load resource|favicon|net::ERR|Could not reach Cloud Firestore|sign-in failed: .*network/i.test(t)) return;
      out.pageErrors.push(who + ': ' + t.slice(0, 300));
    });
    /* V4.123 — the drawer asks in itself; a browser dialog is counted (and accepted, so a run never hangs) */
    pg.on('dialog', (d) => { out.dialogs = (out.dialogs || 0) + 1; d.accept().catch(() => {}); });
  };
  const device = async (as, who) => {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const pg = await ctx.newPage();
    watchErrors(pg, who);
    await pg.goto(BASE + paper(as));
    await pg.waitForFunction(() => document.querySelectorAll('.pe-section').length >= 2, null, { timeout: 45000 }).catch(() => {});
    await pg.waitForTimeout(1500);
    return { ctx, pg };
  };
  const blk = (id) => `.pe-block[data-block-id="${id}"]`;
  const body = (id) => blk(id) + ' .pe-paragraph-body-wrap .pe-block-content';   // (the first .pe-block-content in a block is its outline)
  const text = (pg, sel) => pg.evaluate((s) => { const e = document.querySelector(s); return e ? (e.innerText || e.textContent || '').trim() : null; }, sel);
  const texts = (pg, sel) => pg.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => (e.innerText || e.textContent || '').trim()), sel);
  /* the caret at the start or the end of an element, the element focused */
  const caret = (pg, sel, where) => pg.evaluate(([s, w]) => {
    const el = document.querySelector(s); if (!el) return false;
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el); r.collapse(w === 'start');
    const g = window.getSelection(); g.removeAllRanges(); g.addRange(r);
    return true;
  }, [sel, where]);
  /* select a phrase in a paragraph's body (as a reader would with the mouse) */
  const selectPhrase = (pg, sel, phrase) => pg.evaluate(([s, ph]) => {
    const el = document.querySelector(s); if (!el) return false;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const i = n.nodeValue.indexOf(ph);
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ph.length);
      const g = window.getSelection(); g.removeAllRanges(); g.addRange(r);
      return true;
    }
    return false;
  }, [sel, phrase]);
  const drawer = (pg) => pg.evaluate(() => {
    const d = document.querySelector('.prv-drawer'); if (!d) return null;
    const one = (s) => { const e = d.querySelector(s); return e ? (e.innerText || e.textContent || '').trim() : ''; };
    const all = (s) => Array.from(d.querySelectorAll(s)).map((e) => (e.innerText || e.textContent || '').trim());
    const acc = d.querySelector('.prv-accept');
    return { notice: one('.prv-notice'), who: one('.prv-who'), state: one('.prv-state'), why: one('.prv-why'), accept: acc ? acc.textContent.trim() : '',
      acceptDisabled: acc ? acc.disabled : null, hasAccept: !!acc, hasReject: !!d.querySelector('.prv-reject'), conflicts: d.querySelectorAll('.prv-conflict').length,
      clash: d.querySelectorAll('.prv-chg-clash').length, ins: all('.prv-cmp .prv-ins'), del: all('.prv-cmp .prv-del'), propose: one('.prv-propose'),
      edit: one('.prv-edit'), rows: all('.prv-row'), where: one('.prv-where-text') };
  });
  const noticeIs = (pg, re) => pg.waitForFunction((src) => new RegExp(src).test((document.querySelector('.prv-notice') || {}).textContent || ''), re.source, { timeout: 30000 }).catch(() => {});
  const propose = async (pg, blockId, start, end, note) => {
    await pg.click(blk(blockId) + ' .pe-suggest-btn');
    await pg.waitForSelector('.prv-edit', { timeout: 10000 });
    await pg.waitForTimeout(300);
    if (start) { await caret(pg, '.prv-edit', 'start'); await pg.keyboard.type(start, { delay: 15 }); }
    if (end) { await caret(pg, '.prv-edit', 'end'); await pg.keyboard.type(end, { delay: 15 }); }
    if (note) await pg.fill('.prv-notebox', note);
    await pg.waitForTimeout(400);
  };

  try {
    const L = { pg: page };
    watchErrors(page, 'lead');
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.goto(BASE + paper('lead@test.lab'));
    await page.waitForFunction(() => document.querySelectorAll('.pe-section').length >= 2, null, { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const C = await device('coau@test.lab', 'co-author');
    const M = await device('mentor@test.lab', 'mentor');

    /* M. the mentor suggests a rewrite of the first paragraph */
    out.m0 = { pencils: (await texts(M.pg, '.pe-suggest-btn')).length };
    if (REFUSED) {
      await M.pg.click(blk('blk-1') + ' .pe-suggest-btn');
      await M.pg.waitForSelector('.prv-drawer', { timeout: 10000 });
      await noticeIs(M.pg, /not switched on|could not be saved/);
      out.mRefused = await drawer(M.pg);
      await M.pg.click('.prv-close');
      save();
    } else {
      await M.pg.click(blk('blk-1') + ' .pe-suggest-btn');
      await M.pg.waitForSelector('.prv-edit', { timeout: 10000 });
      await M.pg.waitForTimeout(400);
      out.m1 = await drawer(M.pg);
      await caret(M.pg, '.prv-edit', 'start'); await M.pg.keyboard.type('Indeed, ', { delay: 15 });
      await caret(M.pg, '.prv-edit', 'end'); await M.pg.keyboard.type(' Added by the mentor.', { delay: 15 });
      await M.pg.fill('.prv-notebox', 'Two small things.');
      await M.pg.waitForTimeout(500);
      out.m2 = await drawer(M.pg);
      if (SHOTS) await M.pg.screenshot({ path: SHOTS + '/suggest-compose.png' }).catch(() => {});
      await M.pg.click('.prv-propose');
      await noticeIs(M.pg, /Proposed|could not/);
      out.m3 = await drawer(M.pg);
      out.mPaper = await holds();
      await page.waitForFunction((s) => /1/.test((document.querySelector(s) || {}).textContent || ''), blk('blk-1') + ' .pe-suggest-btn', { timeout: 20000 }).catch(() => {});
      out.m4 = { count: await text(page, blk('blk-1') + ' .pe-suggest-btn'), review: await text(page, '#pe-review-btn') };
      save();

      /* N. the co-author writes at the very place the mentor added a sentence, and stays in the paragraph */
      await caret(C.pg, body('blk-1'), 'end');
      await C.pg.keyboard.type(' Coauthor wrote this.', { delay: 20 });
      await page.waitForFunction((s) => /Coauthor wrote this\./.test((document.querySelector(s) || {}).innerText || ''), body('blk-1'), { timeout: 20000 }).catch(() => {});
      out.n0 = { p1: await text(page, body('blk-1')) };
      await page.click(blk('blk-1') + ' .pe-suggest-btn');
      await page.waitForSelector('.prv-redline', { timeout: 10000 });
      await page.waitForFunction(() => /is writing in this paragraph/.test((document.querySelector('.prv-why') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
      out.n1 = await drawer(page);
      if (SHOTS) await page.screenshot({ path: SHOTS + '/review-refused.png' }).catch(() => {});
      await C.pg.click('#pe-title');                      // the co-author leaves the paragraph
      await page.waitForFunction(() => { const b = document.querySelector('.prv-accept'); return b && !b.disabled; }, null, { timeout: 45000 }).catch(() => {});
      out.n2 = await drawer(page);
      if (SHOTS) await page.screenshot({ path: SHOTS + '/review-accept.png' }).catch(() => {});
      await page.click('.prv-accept');
      await noticeIs(page, /Accepted|could not|cannot/);
      out.n3 = await drawer(page);
      await C.pg.waitForFunction((s) => /^Indeed, /.test(((document.querySelector(s) || {}).innerText || '').trim()), body('blk-1'), { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500);
      out.n4 = { lead: await text(page, body('blk-1')), coau: await text(C.pg, body('blk-1')),
        count: await text(page, blk('blk-1') + ' .pe-suggest-btn') };
      out.nPaper = await holds();
      await page.click('.prv-close');
      save();

      /* O. a co-author's suggestion, rejected */
      await propose(C.pg, 'blk-2', '', ' Clearly.', '');
      await C.pg.click('.prv-propose');
      await noticeIs(C.pg, /Proposed|could not/);
      await C.pg.click('.prv-close');
      await page.waitForFunction((s) => /1/.test((document.querySelector(s) || {}).textContent || ''), blk('blk-2') + ' .pe-suggest-btn', { timeout: 20000 }).catch(() => {});
      await page.click(blk('blk-2') + ' .pe-suggest-btn');
      await page.waitForSelector('.prv-reject', { timeout: 10000 });
      await page.click('.prv-reject');
      await page.waitForSelector('.prv-ask-yes', { timeout: 10000 });
      out.askText = await page.evaluate(() => (document.querySelector('.prv-notice-ask') || {}).textContent || '');
      if (SHOTS) await page.screenshot({ path: SHOTS + '/review-ask.png' }).catch(() => {});
      await page.click('.prv-ask-yes');
      await noticeIs(page, /Rejected|could not/);
      await page.click('.prv-close');
      /* …and the mentor's, in the section marked complete (its paragraphs show no toolbar: a selection's Suggest) */
      await selectPhrase(M.pg, body('blk-3'), 'drives');
      await M.pg.waitForSelector('.pe-suggest-floating-btn:not([hidden])', { timeout: 10000 }).catch(() => {});
      await M.pg.dispatchEvent('.pe-suggest-floating-btn', 'mousedown');
      await M.pg.waitForSelector('.prv-edit', { timeout: 10000 }).catch(() => {});
      await M.pg.waitForTimeout(300);
      await caret(M.pg, '.prv-edit', 'end'); await M.pg.keyboard.type(' In every gel.', { delay: 15 });
      await M.pg.waitForTimeout(300);
      await M.pg.click('.prv-propose');
      await noticeIs(M.pg, /Proposed|could not/);
      out.o2 = await drawer(M.pg);
      await page.click('#pe-review-btn');
      await page.waitForSelector('.prv-drawer', { timeout: 10000 });
      await page.waitForFunction(() => Array.from(document.querySelectorAll('.prv-row')).some((r) => /In every gel|1 change/.test(r.textContent || '') && /Mentor/.test(r.textContent || '')), null, { timeout: 20000 }).catch(() => {});
      await page.locator('.prv-row', { hasText: 'Mentor Person' }).first().click();
      await page.waitForSelector('.prv-redline', { timeout: 10000 });
      await page.waitForTimeout(500);
      out.o1 = await drawer(page);
      await page.click('.prv-close');
      await M.pg.click('.prv-withdraw');
      await M.pg.waitForSelector('.prv-ask-yes', { timeout: 10000 });
      await M.pg.click('.prv-ask-yes');
      await noticeIs(M.pg, /Withdrawn|could not/);
      await M.pg.click('.prv-close');
      out.oPaper = await holds();
      save();
    }

    /* P. comments. The lead comments on a phrase of the first paragraph… */
    /* as a person does it: click into the paragraph first (the editor redraws it on focus), then select */
    await page.click(body('blk-1'));
    await page.waitForTimeout(400);
    out.pSel = await selectPhrase(page, body('blk-1'), 'spread within four hours');
    await page.waitForSelector('.pe-comment-floating-btn:not(.pe-suggest-floating-btn):not([hidden])', { timeout: 10000 }).catch(() => {});
    out.pProbe = await page.evaluate((s) => {
      const g = window.getSelection(), b = document.querySelector(s);
      return { sel: g ? g.toString() : null, collapsed: g ? g.isCollapsed : null, pane: !(document.getElementById('pe-comments-pane') || {}).hidden,
        btns: Array.from(document.querySelectorAll('.pe-comment-floating-btn')).map((x) => x.className + (x.hidden ? ' hidden' : '')),
        ce: b ? b.getAttribute('contenteditable') : null, active: document.activeElement ? document.activeElement.className : '', text: b ? b.innerText.slice(0, 120) : null };
    }, body('blk-1'));
    save();
    await page.dispatchEvent('.pe-comment-floating-btn:not(.pe-suggest-floating-btn)', 'mousedown');
    await page.waitForSelector('#pe-comments-pane:not([hidden])', { timeout: 10000 });
    await page.fill('#pe-comments-input', 'Is four hours right?');
    await page.click('#pe-comments-submit');
    await page.waitForTimeout(1500);
    /* …the co-author types words in front of it… */
    await caret(C.pg, body('blk-1'), 'start');
    await C.pg.keyboard.type('New start. ', { delay: 20 });
    await caret(C.pg, body('blk-2'), 'start');
    await C.pg.keyboard.type('First, ', { delay: 20 });
    await C.pg.click('#pe-title');
    await page.waitForFunction((s) => /^New start\./.test(((document.querySelector(s) || {}).innerText || '').trim()), body('blk-1'), { timeout: 20000 }).catch(() => {});
    await page.waitForFunction((s) => /^First, /.test(((document.querySelector(s) || {}).innerText || '').trim()), body('blk-2'), { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    out.p1 = { marks: await texts(page, '.pe-comment-highlight') };
    if (SHOTS) await page.screenshot({ path: SHOTS + '/comment-follows.png' }).catch(() => {});
    /* …the mentor replies, and has no Resolve on the lead's comment */
    await M.pg.click(blk('blk-1') + ' .pe-comment-btn:not(.pe-suggest-btn)');
    await M.pg.waitForFunction(() => Array.from(document.querySelectorAll('#pe-comments-list .pe-comment')).some((c) => /Is four hours right\?/.test(c.textContent || '')), null, { timeout: 20000 }).catch(() => {});
    out.p2 = await M.pg.evaluate(() => {
      const card = Array.from(document.querySelectorAll('#pe-comments-list .pe-comment')).find((c) => /Is four hours right\?/.test(c.textContent || ''));
      if (!card) return { found: false };
      const acts = Array.from(card.querySelectorAll(':scope > .pe-comment-actions .pe-comment-action')).map((b) => b.textContent.trim());
      return { found: true, resolve: acts.indexOf('Resolve') >= 0, reply: acts.indexOf('Reply') >= 0, acts };
    });
    const card = M.pg.locator('#pe-comments-list .pe-comment', { hasText: 'Is four hours right?' }).first();
    await card.locator('.pe-comment-action', { hasText: 'Reply' }).first().click();
    await card.locator('.pe-comment-replybox textarea').fill('Yes, from the time-lapse.');
    await card.locator('.pe-comment-replybox .btn-primary').click();
    await page.waitForFunction(() => /Yes, from the time-lapse\./.test((document.querySelector('#pe-comments-list') || {}).textContent || ''), null, { timeout: 20000 }).catch(() => {});
    out.p3 = { replies: await texts(page, '#pe-comments-list .pe-comment-reply .pe-comment-body') };
    if (SHOTS) await page.screenshot({ path: SHOTS + '/comment-thread.png' }).catch(() => {});
    /* the lead resolves it from Review */
    await page.click('#pe-review-btn');
    await page.waitForSelector('.prv-drawer', { timeout: 10000 });
    await page.locator('.prv-tab', { hasText: 'Comments' }).click();
    await page.locator('.prv-row', { hasText: 'Is four hours right?' }).first().click();
    await page.waitForSelector('.prv-resolve', { timeout: 10000 });
    if (SHOTS) await page.screenshot({ path: SHOTS + '/review-comment.png' }).catch(() => {});
    await page.click('.prv-resolve');
    await noticeIs(page, /Resolved|could not/);
    await page.waitForTimeout(1000);
    await page.locator('.prv-listbtn').click();
    await page.waitForTimeout(400);
    out.p4 = { open: (await texts(page, '.prv-row')).some((r) => /Is four hours right\?/.test(r)), notice: await text(page, '.prv-notice') };
    out.p4.paneClosed = await page.evaluate(() => !!(document.getElementById('pe-comments-pane') || {}).hidden);   // Review closed it on opening
    await page.click('.prv-close');
    await page.click(blk('blk-1') + ' .pe-comment-btn:not(.pe-suggest-btn)');
    await page.waitForSelector('#pe-comments-pane:not([hidden])', { timeout: 10000 });
    await page.check('#pe-comments-pane .pe-comments-resolved-toggle input');   // V4.130: the core's toggle carries no page id
    await page.waitForFunction(() => /Is four hours right\?/.test((document.querySelector('#pe-comments-list') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
    out.p5 = { shown: /Is four hours right\?/.test(await text(page, '#pe-comments-list') || '') };
    await C.ctx.close(); await M.ctx.close();
  } catch (e) {
    out.error = String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ');
  }
  save();
  return { cases: Object.keys(out) };
}
