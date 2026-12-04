/* v4133-manuscript.browser.mjs — the browser half of v4133-manuscript.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives the web Scientia and reads
 * the DOM; the runner checks what it returns against what the emulator holds. The mentor is a second browser
 * context, so a second sign-in. */
import { writeFileSync } from 'node:fs';
const TO_END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

export default async function run(page) {
  const BASE = process.env.V4133_BASE, SHOTS = process.env.V4133_SHOTS || '';
  const out = {};
  const save = () => { try { writeFileSync(process.env.V4133_OUT, JSON.stringify(out)); } catch (e) {} };
  const shot = async (p, name) => { if (SHOTS) { try { await p.screenshot({ path: SHOTS + '/' + name + '.png' }); } catch (e) {} } };
  const app = (as, hash) => `${BASE}/rm/scientia/scientia.html?__as=${encodeURIComponent(as)}${hash}`;
  const holds = async (id) => { try { return await (await fetch(BASE + '/__read?id=' + encodeURIComponent(id))).json(); } catch (e) { return null; } };
  /* The driver's page.evaluate runs in an isolated world (it sees the DOM, not the page's scripts); waitForFunction runs
   * in the page's own. So anything that touches the notebook (App, SIS_MS, DB…) goes through main(): the function's
   * source, run in the page, its answer returned (a promise is not awaited: start it, then wait for what it sets). */
  const main = async (p, fn, arg) => (await p.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 30000 })).jsonValue().then((o) => o.v);
  const until = async (p, fn, arg, ms) => { try { return (await p.waitForFunction('(' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ')', null, { timeout: ms || 30000 })).jsonValue(); } catch (e) { return null; } };
  /* Started and signed in. */
  const boot = async (p) => {
    const up = await until(p, () => !!(window.__ready && window.SIS_LAB && window.__sisCloud), null, 45000);
    if (!up) return false;
    await main(p, () => { window.__signed = null; Promise.resolve(window.__sisCloud.ready).then((u) => { window.__signed = u ? 'yes' : 'no'; }, () => { window.__signed = 'no'; }); });
    return (await until(p, () => window.__signed, null, 30000)) === 'yes';
  };
  const para = (scope) => `${scope} .ms-main .pe-block[data-kind="paragraph"] .pe-paragraph-body-wrap .pe-block-content`;
  const browser = page.context().browser();

  try {
    /* A. the Portfolio */
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(app('lead@ms.lab', '#/portfolio'));
    out.boot = await boot(page);
    if (!out.boot) throw new Error('the notebook did not start, or did not sign in');
    await page.locator('.pf-row', { hasText: 'Gel stiffness paper' }).first().click({ timeout: 20000 });
    await until(page, () => document.querySelectorAll('.lab-ms-sr').length >= 2, null, 20000);
    out.a = await page.evaluate(() => ({
      write: !!Array.from(document.querySelectorAll('.pf-acts button')).find((b) => b.textContent.trim() === 'Write'),
      secs: Array.from(document.querySelectorAll('.lab-ms-sr')).map((a) => (a.firstChild.textContent || '').trim()),
      done: document.querySelectorAll('.lab-ms-sr.done').length,
    }));
    await shot(page, 'a-portfolio');
    save();

    /* B. Write */
    await page.locator('.pf-acts button', { hasText: /^Write$/ }).first().click();
    await until(page, (sel) => document.querySelectorAll(sel).length >= 1, para(''), 45000);
    await until(page, () => location.hash === '#/manuscript/p1/sec-intro', null, 5000);
    await until(page, () => !!document.querySelector('.ms-main .pe-cite-chip:not(.pe-cite-chip-unknown)'), null, 12000);
    out.b = await page.evaluate(() => ({
      hash: location.hash,
      title: (document.querySelector('.ms-title') || {}).textContent || '',
      rail: Array.from(document.querySelectorAll('.ms-rs .ms-rl')).map((e) => e.textContent),
      toolbar: document.querySelectorAll('.ms-bar button').length,
      cite: !!document.querySelector('.ms-bar #pe-gt-cite'),
      blocks: document.querySelectorAll('.ms-main .pe-block[data-kind="paragraph"]').length,
      text: (document.querySelector('.ms-main') || {}).innerText || '',
      chip: Array.from(document.querySelectorAll('.ms-main .pe-cite-chip')).map((e) => e.textContent).join('|'),
      save: ((document.querySelector('.ms-save') || {}).textContent || '').trim(),
      tab: ((document.querySelector('#tabs .tab.on') || {}).dataset || {}).k || '',
    }));
    await shot(page, 'b-page');
    /* the comments pane, open and closed again */
    await page.locator('.ms-head button.ms-cbtn').click();
    await until(page, () => !!document.querySelector('.ms-side .pe-comments-pane'), null, 5000);
    out.bPane = await page.evaluate(() => ({ pane: !!document.querySelector('.ms-root.ms-side-on .ms-side .pe-comments-pane'), title: ((document.querySelector('.ms-side .pe-comments-title') || {}).textContent || '').trim() }));
    await page.locator('.ms-side .pe-comments-header button').click();
    out.bPane.closed = await page.evaluate(() => !document.querySelector('.ms-side .pe-comments-pane') && !document.querySelector('.ms-root.ms-side-on'));
    save();

    /* C. writing, and the notebook redrawing itself */
    const p0 = page.locator(para('')).first();
    await p0.click();
    await page.keyboard.press(TO_END);
    await page.keyboard.type(' Typed in the notebook.', { delay: 15 });
    await page.waitForTimeout(2500);
    out.cPaper = await holds('p1');
    out.c = await main(page, () => {
      const el = document.activeElement;
      window.__para = el;
      for (let i = 0; i < 20; i++) App.refresh();
      return { same: window.__para.isConnected && document.contains(window.__para), focused: document.activeElement === window.__para, tag: el && el.className };
    });
    await page.keyboard.type(' And more.', { delay: 15 });
    await page.waitForTimeout(2500);
    out.cPaper2 = await holds('p1');
    save();

    /* D. the next section */
    await page.locator('.ms-rs[data-sec="sec-res"]').click();
    await until(page, (sel) => location.hash === '#/manuscript/p1/sec-res' && document.querySelectorAll(sel).length >= 2, para(''), 20000);
    out.d = await main(page, () => ({ hash: location.hash, blocks: document.querySelectorAll('.ms-main .pe-block[data-kind="paragraph"]').length, sessions: window.SIS_MS.sessions() }));
    save();

    /* E. Cmd+K cites */
    const r1 = page.locator(para('')).first();
    await r1.click();
    await page.keyboard.press(TO_END);
    await page.keyboard.press(MOD + '+k');
    const picker = await until(page, () => Array.from(document.querySelectorAll('.ovl .modal h3')).some((e) => /Cite a paper from the lab library/.test(e.textContent)), null, 5000);
    const search = await page.evaluate(() => !!document.querySelector('.ovl.search'));
    out.e = { picker: picker && !search, search };
    if (picker) {
      await page.locator('.ovl .pk-q').fill('Traction');
      await page.locator('.ovl .opt').first().click();
      await until(page, () => Array.from(document.querySelectorAll('.ms-main .pe-cite-chip')).some((e) => /Lee/.test(e.textContent)), null, 10000);
      out.e.chips = await page.evaluate(() => Array.from(document.querySelectorAll('.ms-main .pe-cite-chip')).map((e) => e.textContent).join('|'));
      await page.waitForTimeout(2500);
      out.ePaper = await holds('p1');
    }
    await shot(page, 'e-cited');
    save();

    /* F. beside a note: first the note, so the page knows which one to go back to */
    await main(page, () => App.go('#/doc/d1'));
    await until(page, () => App.route.name === 'doc', null, 10000);
    await main(page, () => App.go('#/manuscript/p1/sec-res'));
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2, para(''), 20000);
    await page.locator('.ms-head button', { hasText: /^Beside a note$/ }).click();
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2 && App.route.name === 'doc', para('.ms-beside'), 20000);
    out.f = await main(page, () => ({
      besides: document.body.classList.contains('ms-besides'), pane: !!document.querySelector('.ms-beside'),
      note: App.route.name === 'doc' && App.route.args[0] === 'd1', blocks: document.querySelectorAll('.ms-beside .pe-block[data-kind="paragraph"]').length,
      sessions: window.SIS_MS.sessions(),
    }));
    await shot(page, 'f-beside');
    await page.locator('.ms-beside .ms-head button', { hasText: /^Close$/ }).click();
    await page.waitForTimeout(300);
    out.fClosed = await main(page, () => ({ besides: document.body.classList.contains('ms-besides'), pane: !!document.querySelector('.ms-beside'), sessions: window.SIS_MS.sessions() }));
    save();

    /* G. a section card, placed as + Insert → Manuscript section… places it */
    await main(page, () => {
      window.__g = null;
      window.SIS_MS.sections('p1').then((got) => {
        const s = got.sections.filter((x) => x.id === 'sec-res')[0];
        const proj = DB.all('projects').filter((x) => x.rmDraftId === 'p1')[0];
        const b = window.SIS_LAB.placeManuscriptSection(M.doc('d1'), { x: 560, y: 0 }, proj, got.title, s);
        window.__g = { id: b.id, copy: (M.block(b.id).body || {}).text || '' };
      }, (e) => { window.__g = { err: String(e && e.message || e) }; });
    });
    out.g = (await until(page, () => window.__g, null, 30000)) || {};
    await until(page, () => !!document.querySelector('.lab-ms[data-sec="sec-res"]'), null, 10000);
    out.g.text = await page.evaluate(() => { const c = document.querySelector('.lab-ms[data-sec="sec-res"]'), box = c && c.closest('.box'); const lab = box && box.querySelector('.blab'); return ((lab && (lab.value || lab.textContent)) || '') + '\n' + ((box || c || {}).innerText || ''); });
    await shot(page, 'g-card');
    await page.locator('.lab-ms[data-sec="sec-res"] button', { hasText: /^Open$/ }).click();
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2, para(''), 20000);
    out.g.opened = await page.evaluate(() => location.hash);
    save();

    /* K. (V4.134) Break out: the page beside the note, a paragraph put on the note as a card */
    await main(page, () => App.go('#/doc/d1'));
    await until(page, () => App.route.name === 'doc', null, 10000);
    await main(page, () => App.go('#/manuscript/p1/sec-res'));
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2, para(''), 20000);
    await page.locator('.ms-head button', { hasText: /^Beside a note$/ }).click();
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2 && App.route.name === 'doc', para('.ms-beside'), 20000);
    await page.locator('.ms-beside .pe-block[data-block-id="blk-r1"] .lab-para-out').click();
    const CARD = '.box .lab-para[data-block="blk-r1"]';
    await until(page, (sel) => !!document.querySelector(sel + ' .lab-para-live [contenteditable="true"]'), CARD, 15000);
    out.k = await main(page, (sel) => {
      const el = document.querySelector(sel), box = el && el.closest('.box'), b = box && M.block(box.dataset.id);
      if (b) { b.x = 0; b.y = 300; DB.put('blocks', b); App.refresh(); }   // where the test can reach it
      const chip = document.querySelector('.ms-beside .pe-block[data-block-id="blk-r1"] .lab-para-on');
      return { card: !!el, id: b && b.id, label: b && b.label, live: el ? el.querySelectorAll('[contenteditable="true"]').length : 0, copy: b && b.body && b.body.text, chip: chip ? chip.textContent : '' };
    }, CARD);
    await page.waitForTimeout(400);
    await shot(page, 'k-card');
    save();

    /* L. writing in the card: the paper, and the page beside it, have it; the note redrawing keeps the caret */
    const cardPara = page.locator(CARD + ' .pe-paragraph-body-wrap .pe-block-content').first();
    await cardPara.click();
    await page.keyboard.press(TO_END);
    await page.keyboard.type(' Typed in the card.', { delay: 15 });
    await page.waitForTimeout(2500);
    out.lChip0 = await main(page, (sel) => { const c = document.querySelector(sel + ' .pe-paragraph-body-wrap .pe-block-content [data-src]'); return c ? c.getAttribute('contenteditable') : 'none'; }, CARD);
    out.lPaper = await holds('p1');
    out.l = await main(page, () => {
      const page_ = document.querySelector('.ms-beside .pe-block[data-block-id="blk-r1"]');
      const el = document.activeElement; window.__cardEl = el;
      for (let i = 0; i < 20; i++) App.refresh();
      return { page: page_ ? page_.innerText : '', inCard: !!(el && el.closest && el.closest('.lab-para')), same: el.isConnected, focused: document.activeElement === el };
    });
    await page.keyboard.type(' Still here.', { delay: 15 });
    await page.waitForTimeout(2500);
    out.lPaper2 = await holds('p1');
    /* L2. Cmd+K in the card cites; the note's Search does not open */
    await page.keyboard.press(MOD + '+k');
    const cardPicker = await until(page, () => Array.from(document.querySelectorAll('.ovl .modal h3')).some((e) => /Cite a paper from the lab library/.test(e.textContent)), null, 5000);
    out.l2 = { picker: !!cardPicker, search: await page.evaluate(() => !!document.querySelector('.ovl.search')) };
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('.ovl'), null, 3000);
    out.l2.closed = await page.evaluate(() => !document.querySelector('.ovl'));
    save();

    /* M. leaving the card: its plain copy is written back */
    await main(page, () => { if (document.activeElement) document.activeElement.blur(); });
    await page.waitForTimeout(800);
    out.m = await main(page, (id) => { const b = M.block(id); return { copy: (b && b.body && b.body.text) || '', src: (b && b.para && b.para.src) || '' }; }, out.k && out.k.id);
    save();

    /* N. wired like any component; Links on the page lists it */
    await main(page, (id) => {
      const o = M.addBlock('d1', null, { label: 'Stiffness data', body: { text: 'AFM: 30 kPa at 10 min', marks: [] } });
      o.x = 520; o.y = 300; DB.put('blocks', o);
      M.wire(o.id, id, 'supports');
    }, out.k && out.k.id);
    await page.waitForTimeout(400);
    await page.locator('.ms-beside .ms-head button.ms-lbtn').click();
    await until(page, () => !!document.querySelector('.ms-beside .ms-links .ms-link'), null, 5000);
    out.n = await page.evaluate(() => (document.querySelector('.ms-beside .ms-links') || {}).innerText || '');
    await shot(page, 'n-links');
    save();

    /* O. the paragraph removed from the paper (as a co-author would): the card greys; Put it back */
    await main(page, () => {
      const S = window.SIS_MS.papers.p1.S, res = S.st.sectionsArr.toArray().filter((x) => x.get('id') === 'sec-res')[0], kids = res.get('children');
      const i = kids.toArray().findIndex((b) => b.get('id') === 'blk-r1');
      S.st.conn.yDoc.transact(() => kids.delete(i, 1));
    });
    await until(page, () => !!document.querySelector('.box .lab-para.gone'), null, 8000);
    out.o = await page.evaluate(() => { const el = document.querySelector('.box .lab-para.gone'); return { gone: !!el, text: el ? el.innerText : '' }; });
    await page.waitForTimeout(2500);
    out.oPaper = await holds('p1');
    await page.locator('.box .lab-para.gone button', { hasText: /^Put it back$/ }).click();
    await until(page, () => { const el = document.querySelector('.box .lab-para'); return !!el && !el.classList.contains('gone') && el.dataset.block !== 'blk-r1' && !!el.querySelector('[contenteditable="true"]'); }, null, 15000);
    await page.waitForTimeout(2500);
    out.oBack = await page.evaluate(() => { const el = document.querySelector('.box .lab-para'); return { block: el && el.dataset.block, live: el ? el.querySelectorAll('[contenteditable="true"]').length : 0 }; });
    out.oPaper2 = await holds('p1');
    save();

    /* P. the card's own view: Outline */
    await page.locator('.box .lab-para .pe-mode-toggle button', { hasText: /^Outline$/ }).click();
    out.p = await main(page, (id) => ((M.block(id) || {}).para || {}).mode || '', out.k && out.k.id);
    await main(page, () => window.SIS_MS.unbeside());
    save();

    /* Q. (V4.135) the page: who last changed a paragraph (the job's record), its column, "/" in a paragraph */
    await main(page, () => { FEAT.setTune('manuscript', 'width', 'wide'); App.go('#/manuscript/p1/sec-res'); });
    await until(page, (sel) => document.querySelectorAll(sel).length >= 2, para(''), 20000);
    await until(page, () => !!document.querySelector('.ms-main .pe-block[data-block-id="blk-r2"] .lab-para-by'), null, 10000);
    out.q = await main(page, () => {
      const by = document.querySelector('.ms-main .pe-block[data-block-id="blk-r2"] .lab-para-by'), root = by && by.closest('.ms-root');
      return { by: by ? by.textContent : '', title: by ? by.title : '', wide: !!(root && root.classList.contains('ms-w-wide')), col: root ? getComputedStyle(root).getPropertyValue('--ms-col').trim() : '' };
    });
    await page.locator('.ms-main .pe-block[data-block-id="blk-r2"]').hover();
    await page.waitForTimeout(300);
    await shot(page, 'q-by');
    await main(page, () => FEAT.setTune('manuscript', 'width', 'normal'));
    await page.locator('.ms-main .pe-block[data-block-id="blk-r2"] .pe-paragraph-body-wrap .pe-block-content').click();
    await page.keyboard.press(TO_END);
    await page.keyboard.type(' and/or', { delay: 15 });
    await page.waitForTimeout(400);
    out.q.andOr = await page.evaluate(() => !!document.querySelector('.ovl'));
    const slashOpen = () => until(page, () => Array.from(document.querySelectorAll('.ovl .modal h3')).some((e) => /Insert in the paragraph/.test(e.textContent)), null, 5000);
    await page.keyboard.type(' /', { delay: 15 });
    out.q.slash = !!(await slashOpen());
    await shot(page, 'q-slash');
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('.ovl'), null, 3000);
    await page.keyboard.type('2 /', { delay: 15 });
    out.q.slash2 = !!(await slashOpen());
    if (out.q.slash2) {
      await page.locator('.ovl .pk-q').fill('cit');
      await page.locator('.ovl .opt').first().click();
      const cp = await until(page, () => Array.from(document.querySelectorAll('.ovl .modal h3')).some((e) => /Cite a paper from the lab library/.test(e.textContent)), null, 5000);
      out.q.cite = !!cp;
      if (cp) { await page.locator('.ovl .pk-q').fill('Traction'); await page.locator('.ovl .opt').first().click(); }
    }
    await page.waitForTimeout(2500);
    out.qPaper = await holds('p1');
    save();

    /* H. leaving: nothing on screen shows the paper (the card's note is not open either) */
    out.hBefore = await holds('p1');
    await main(page, () => { window.SIS_MS.closeAfter = 1500; App.go('#/portfolio'); });
    await page.waitForTimeout(5500);
    out.h = await main(page, () => ({ sessions: window.SIS_MS.sessions() }));
    out.hPaper = await holds('p1');
    /* …and a note full of cards opens on their copies, connecting nothing */
    await main(page, () => App.go('#/doc/d1'));
    await until(page, () => !!document.querySelector('.box .lab-para'), null, 10000);
    await page.waitForTimeout(1000);
    out.h2 = await main(page, () => { const el = document.querySelector('.box .lab-para'); return { copy: el ? el.innerText : '', live: el ? el.querySelectorAll('[contenteditable="true"]').length : -1, sessions: window.SIS_MS.sessions() }; });
    save();

    /* I. a mentor */
    const ctx = await browser.newContext();
    const m = await ctx.newPage();
    await m.goto(app('mentor@ms.lab', '#/manuscript/p1/sec-intro'));
    out.iBoot = await boot(m);
    await until(m, (sel) => document.querySelectorAll(sel).length >= 1, para(''), 45000);
    await m.waitForTimeout(800);
    out.i = await m.evaluate(() => ({
      why: (document.querySelector('.ms-why') || {}).textContent || '',
      save: ((document.querySelector('.ms-save') || {}).textContent || '').trim(),
      editable: document.querySelectorAll('.ms-main [contenteditable="true"]').length,
      tools: document.querySelectorAll('.ms-bar button').length,
      blocks: document.querySelectorAll('.ms-main .pe-block[data-kind="paragraph"]').length,
    }));
    await shot(m, 'i-mentor');
    const mj = await main(m, () => ({ popups: window.__popups, rej: window.__rej, fn: window.__fn }));
    await ctx.close();

    /* J. nothing else */
    const lj = await main(page, () => ({ popups: window.__popups, rej: window.__rej, fn: window.__fn }));
    out.j = { popups: lj.popups.concat(mj.popups), rej: lj.rej.concat(mj.rej), fn: lj.fn.concat(mj.fn) };
    out.j.audit = await main(page, () => FEAT.audit());
    out.j.feature = await main(page, () => { const f = FEAT.list.filter((x) => x.id === 'manuscript')[0]; return f ? { on: FEAT.on('manuscript'), group: f.group } : null; });
  } catch (e) {
    out.error = String((e && e.stack) || e).slice(0, 600);
    try { await shot(page, 'error'); } catch (x) {}
    try { out.errJ = await main(page, () => ({ popups: window.__popups, rej: window.__rej, fn: window.__fn, hash: location.hash, body: document.body.innerText.slice(0, 600) })); } catch (x) {}
  }
  save();
  return { done: true, error: out.error || null };
}
