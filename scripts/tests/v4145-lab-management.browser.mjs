/* v4145-lab-management.browser.mjs — the browser half of v4145-lab-management.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives and reads; the runner
 * prints what it returns. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.LM_BASE;
  const SHOTS = process.env.LM_SHOTS;
  const out = { checks: [], errors: [] };
  const save = () => { try { writeFileSync(process.env.LM_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));

  const P = '/rm/pages/research.html';
  /* The driver's page.evaluate runs in an isolated world: it sees the DOM, not the page's scripts. waitForFunction runs
   * in the page's own, so anything that touches LAB_MANAGEMENT or the page's globals goes through main(). (The marks
   * this script sets with evaluate live in the isolated world, which a reload resets all the same.) */
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const path = () => page.evaluate(() => location.pathname + location.search);
  const activeTab = () => page.evaluate(() => { const a = document.querySelector('[data-lm-tab].active'); return a && a.getAttribute('data-lm-tab'); });
  const subs = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-lm-subtab]')).map((a) => a.getAttribute('data-lm-subtab') + (a.classList.contains('active') ? '*' : '')));
  const frameCount = (name) => page.evaluate((n) => document.querySelectorAll('iframe[name="' + n + '"]').length, name);
  const frameReady = (name, ms = 8000) => page.waitForFunction((n) => {
    const f = document.querySelector('iframe[name="' + n + '"]');
    try { return !!(f && f.contentDocument && f.contentDocument.getElementById('stub') && f.contentWindow.LM_ROUTES); } catch (e) { return false; }
  }, name, { timeout: ms }).then(() => true, () => false);
  const frame = (name) => page.frame({ name });
  const frameSrc = (name) => page.evaluate((n) => { const f = document.querySelector('iframe[name="' + n + '"]'); return f ? f.getAttribute('src') : null; }, name);
  const frameHref = (name) => page.evaluate((n) => { const f = document.querySelector('iframe[name="' + n + '"]'); try { return f.contentWindow.location.pathname + f.contentWindow.location.search; } catch (e) { return null; } }, name);
  const ready = () => page.waitForFunction(() => window.LAB_MANAGEMENT && window.LAB_MANAGEMENT.state.ready, null, { timeout: 8000 }).then(() => true, () => false);
  const waitPath = (re, ms = 8000) => page.waitForFunction((src) => new RegExp(src).test(location.pathname + location.search), re.source, { timeout: ms }).then(() => true, () => false);
  const setAdmin = (v) => page.evaluate((x) => localStorage.setItem('__lmAdmin', x ? '1' : '0'), v);
  const mark = () => page.evaluate(() => { window.__mark = Math.random(); return window.__mark; });
  const marked = (m) => page.evaluate((x) => window.__mark === x, m);

  try {
    await setAdmin(true);

    /* A — an old page on its own moves to its tab */
    await page.goto(B + '/rm/pages/projects.html?item=i1');
    check('A old Projects URL lands on the Tools tab', await waitPath(/^\/rm\/pages\/research\.html\?tab=tools&item=i1$/), await path());
    await ready();
    check('A Tools tab is active', (await activeTab()) === 'tools', await activeTab());
    check('A Tools frame loads', await frameReady('rm-embed-lm-tools'));
    const src = await frameSrc('rm-embed-lm-tools');
    check('A frame is the Tools view, embedded, with the item', /\/rm\/pages\/projects\.html\?view=tools&embed=1&item=i1$/.test(src || ''), src);
    const look = await frame('rm-embed-lm-tools').evaluate(() => ({
      marked: document.documentElement.getAttribute('data-lm-embed'),
      title: getComputedStyle(document.querySelector('.page-title')).display,
    }));
    check('A framed page is marked and its title hidden', look.marked === '1' && look.title === 'none', look);
    check('A document title names the tab', /^Tools — Lab Management/.test(await page.title()), await page.title());
    check('A no sub-tab bar on Tools', await page.evaluate(() => document.getElementById('lm-subtabs').hidden));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lm-tools.png' });

    /* B — a link that stays in the tab navigates the frame only */
    let m = await mark();
    await frame('rm-embed-lm-tools').click('#to-item');
    const movedB = await page.waitForFunction(() => { const f = document.querySelector('iframe[name="rm-embed-lm-tools"]'); try { return /item=i2/.test(f.contentWindow.location.search) && f.contentDocument.getElementById('stub'); } catch (e) { return false; } }, null, { timeout: 8000 }).then(() => true, () => false);
    check('B in-tab link moves the frame', movedB, await frameHref('rm-embed-lm-tools'));
    check('B the window stays on Tools, unreloaded', (await activeTab()) === 'tools' && await marked(m));
    await page.waitForTimeout(200);
    await frame('rm-embed-lm-tools').evaluate(() => { window.__fmark = 'kept'; });

    /* C — a link to another tab switches in place */
    await frame('rm-embed-lm-tools').click('#to-receipts');
    check('C a link to Receipts switches to Finances › Receipts', await waitPath(/tab=finances&sub=receipts/), await path());
    check('C in place (no reload)', await marked(m));
    check('C Receipts frame loads', await frameReady('rm-embed-lm-finances-receipts'));
    check('C the Tools frame waits, hidden', (await frameCount('rm-embed-lm-tools')) === 1);
    check('C document title names the sub-tab', /^Receipts · Finances — /.test(await page.title()), await page.title());

    /* D — Back */
    await page.goBack();
    check('D Back returns to Tools', await waitPath(/tab=tools/), await path());
    check('D in place', await marked(m));
    check('D the same frame', (await frame('rm-embed-lm-tools').evaluate(() => window.__fmark).catch(() => null)) === 'kept');

    /* E — the drop clock */
    await main(() => { window.LAB_MANAGEMENT._setTimings(400); return 1; });
    await page.click('[data-lm-tab="map"]');
    await page.waitForTimeout(120);
    await page.click('[data-lm-tab="tools"]');
    await page.waitForTimeout(600);
    check('E a quick flip keeps the frame', (await frame('rm-embed-lm-tools').evaluate(() => window.__fmark).catch(() => null)) === 'kept');
    await page.click('[data-lm-tab="map"]');
    await page.waitForTimeout(900);
    check('E a tab hidden past the clock loses its frame', (await frameCount('rm-embed-lm-tools')) === 0);
    check('E the map is drawn', await page.evaluate(() => !!document.getElementById('hub-stub') && !document.querySelector('[data-lm-panel="map"]').hidden));
    check('E the map\'s address names it (V4.146: the bare page is Vision)', (await path()) === P + '?tab=map', await path());
    check('E document title on the map', (await page.title()) === 'Research map — Lab Management — McGhee Lab', await page.title());

    /* F — the map's topic link */
    await page.click('#topic-link');
    check('F the topic link opens Topics in place', await waitPath(/tab=topics&theme=t1$/) && await marked(m), await path());
    check('F Topics frame loads', await frameReady('rm-embed-lm-topics'));
    const tsrc = await frameSrc('rm-embed-lm-topics');
    check('F the frame shows the Library\'s Topics with the topic', /library\.html\?tab=themes&embed=1&theme=t1$/.test(tsrc || ''), tsrc);
    check('F the Library\'s own tab bar is hidden', (await frame('rm-embed-lm-topics').evaluate(() => getComputedStyle(document.getElementById('lib-hub-tabs')).display)) === 'none');
    await page.click('[data-lm-tab="tools"]');
    check('F the tab bar returns to Tools as it was left: a fresh frame, the same item', await frameReady('rm-embed-lm-tools') && /projects\.html\?view=tools&embed=1&item=i1$/.test(await frameSrc('rm-embed-lm-tools') || '') && /tab=tools&item=i1$/.test(await path()), [await frameSrc('rm-embed-lm-tools'), await path()]);

    /* G — a link to a page that is no tab */
    await frame('rm-embed-lm-tools').click('#to-tasks');
    check('G a link to Tasks opens Tasks in the window', await waitPath(/^\/rm\/pages\/tasks\.html$/), await path());

    /* H — a framed page that navigates itself */
    await page.goto(B + P + '?tab=tools');
    await ready();
    await frameReady('rm-embed-lm-tools');
    await frame('rm-embed-lm-tools').evaluate(() => { location.href = '/rm/pages/notebook.html'; });
    check('H a frame that leaves is followed', await waitPath(/^\/rm\/pages\/notebook\.html$/), await path());

    /* I — Finances, not an admin */
    await setAdmin(false);
    await page.goto(B + P + '?tab=finances&sub=accounts');
    await ready();
    check('I a member sees Receipts only', JSON.stringify(await subs()) === JSON.stringify(['receipts*']), await subs());
    check('I the address is corrected', await waitPath(/tab=finances&sub=receipts$/), await path());
    check('I the Receipts frame loads, no Accounts frame', await frameReady('rm-embed-lm-finances-receipts') && (await frameCount('rm-embed-lm-finances-accounts')) === 0);
    if (SHOTS) await page.setViewportSize({ width: 390, height: 800 });
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lm-finances-member-phone.png' });
    if (SHOTS) await page.setViewportSize({ width: 1280, height: 800 });

    /* J — Finances, an admin */
    await setAdmin(true);
    await page.goto(B + P + '?tab=finances');
    await ready();
    check('J an admin sees four, Grant accounts first', JSON.stringify(await subs()) === JSON.stringify(['accounts*', 'budget', 'analytics', 'receipts']), await subs());
    check('J the address names the sub-tab', await waitPath(/tab=finances&sub=accounts$/), await path());
    check('J Accounts frame loads', await frameReady('rm-embed-lm-finances-accounts'));
    m = await mark();
    await page.click('[data-lm-subtab="budget"]');
    check('J a sub-tab switches the frame', await frameReady('rm-embed-lm-finances-budget'));
    check('J …the address and the title', /tab=finances&sub=budget$/.test(await path()) && /^Budget & burn rate · Finances/.test(await page.title()), [await path(), await page.title()]);
    check('J in place', await marked(m));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lm-finances-admin.png' });

    /* K — the fail notice */
    await main(() => { window.LAB_MANAGEMENT._setTimings(null, 300); return 1; });
    await page.evaluate(() => fetch('/__slow?path=/rm/pages/analytics.html&on=1'));
    await page.click('[data-lm-subtab="analytics"]');
    const notice = await page.waitForSelector('.lm-frame-fail a', { timeout: 2500 }).then(() => true, () => false);
    const solo = await page.evaluate(() => { const a = document.querySelector('.lm-frame-fail a'); return a && a.getAttribute('href'); });
    check('K a slow frame offers to open the page on its own', notice && /analytics\.html\?solo=1$/.test(solo || ''), solo);
    check('K the notice goes when the page loads', await frameReady('rm-embed-lm-finances-analytics', 6000) && await page.waitForFunction(() => !document.querySelector('.lm-frame-fail'), null, { timeout: 2000 }).then(() => true, () => false));
    await page.evaluate(() => fetch('/__slow?path=/rm/pages/analytics.html&on=0'));

    /* L — All outputs */
    await page.goto(B + '/rm/pages/outputs.html');
    check('L the old Outputs URL opens the map with All outputs', await waitPath(/^\/rm\/pages\/research\.html\?outputs=1$/), await path());
    await ready();
    check('L All outputs is open and its script loaded', await page.evaluate(() => document.getElementById('lm-outputs').open && !!document.querySelector('script[src="/rm/js/outputs-manager.js"]')));
    await page.goto(B + P + '?tab=map');
    await ready();
    m = await mark();
    await page.click('#outputs-link');
    check('L the hub\'s old Outputs link opens it in place', await waitPath(/\?outputs=1$/) && await marked(m) && await page.evaluate(() => document.getElementById('lm-outputs').open));

    /* O — a card's page */
    await page.goto(B + P + '?id=c1');
    await ready();
    check('O a card\'s page has no All outputs', await page.evaluate(() => document.getElementById('lm-outputs').hidden));
    m = await mark();
    await page.click('[data-lm-tab="tools"]');
    await waitPath(/tab=tools$/);
    await page.click('[data-lm-tab="map"]');
    check('O back to the map keeps the card, in place', await waitPath(/\?id=c1$/) && await marked(m) && await page.evaluate(() => !!document.getElementById('card-stub')), await path());
    await page.click('[data-lm-tab="map"]');
    check('O the map tab again goes up to the hub', await waitPath(/^\/rm\/pages\/research\.html\?tab=map$/) && await page.waitForSelector('#hub-stub', { timeout: 5000 }).then(() => true, () => false), await path());

    /* M — what stays */
    await page.goto(B + '/rm/pages/receipts.html?solo=1');
    await page.waitForTimeout(400);
    check('M ?solo=1 stays', (await path()) === '/rm/pages/receipts.html?solo=1', await path());
    await page.goto(B + '/rm/pages/library.html');
    await page.waitForTimeout(400);
    check('M the Library stays', (await path()) === '/rm/pages/library.html', await path());
    await page.goto(B + '/rm/pages/library.html?tab=themes&theme=t3');
    check('M the Library\'s Topics moves', await waitPath(/^\/rm\/pages\/research\.html\?tab=topics&theme=t3$/), await path());

    /* V — V4.146: the bare page opens on Vision & semester */
    await page.goto(B + P);
    await ready();
    check('V the bare page is Vision', (await activeTab()) === 'vision' && (await path()) === P, [await activeTab(), await path()]);
    check('V Vision is first in the bar', await page.evaluate(() => document.querySelector('[data-lm-tab]').getAttribute('data-lm-tab')) === 'vision');
    check('V its panel shows, with a root for lab-vision.js; the map hides', await page.evaluate(() =>
      !document.querySelector('[data-lm-panel="vision"]').hidden && !!document.getElementById('lm-vision-root') &&
      document.querySelector('[data-lm-panel="map"]').hidden));
    check('V document title', (await page.title()) === 'Lab Management — McGhee Lab', await page.title());
    await page.click('[data-lm-tab="map"]');
    check('V the map tab says ?tab=map', await waitPath(/\?tab=map$/), await path());
    await page.click('[data-lm-tab="vision"]');
    check('V and back to the bare page', await waitPath(/^\/rm\/pages\/research\.html$/), await path());

    /* N — Grant writing */
    await page.goto(B + P + '?tab=grants');
    await ready();
    // V4.147 — Current & pending (lab-grants.js) is the second native sub-tab; V4.149 — Funding (lab-funding.js) the third.
    check('N Grants is the first sub-tab, drawn in the page', JSON.stringify(await subs()) === JSON.stringify(['grants*', 'support', 'funding', 'biosketches', 'facilities']) &&
      await page.evaluate(() => { const g = document.getElementById('grants-stub'); return !!g && g.offsetParent !== null; }), await subs());
    check('N the address names it', await waitPath(/tab=grants&sub=grants$/), await path());
    await page.click('[data-lm-subtab="biosketches"]');
    check('N Biosketches is a frame', await frameReady('rm-embed-lm-grants-biosketches'));
    check('N Grants hidden behind it', await page.evaluate(() => document.getElementById('grants-stub').offsetParent === null));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lm-grants-biosketches.png' });

    /* P — errors */
    const errs = await main(() => window.__errs || []);
    check('P no uncaught error', !out.errors.length && !errs.length, out.errors.concat(errs));
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
