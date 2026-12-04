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

    /* H. leaving */
    out.hBefore = await holds('p1');
    await main(page, () => { window.SIS_MS.closeAfter = 1500; App.go('#/doc/d1'); });
    await page.waitForTimeout(4500);
    out.h = await main(page, () => ({ sessions: window.SIS_MS.sessions() }));
    out.hPaper = await holds('p1');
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
