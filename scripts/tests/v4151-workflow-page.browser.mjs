/* v4151-workflow-page.browser.mjs — the browser half of v4151-workflow-page.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.WF_BASE;
  const SHOTS = process.env.WF_SHOTS;
  const out = { checks: [], errors: [] };
  const save = () => { try { writeFileSync(process.env.WF_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));

  const P = '/rm/pages/workflow.html';
  const SR = P + '?wf=student-research';
  // evaluate runs in an isolated world (the DOM, not the page's scripts); main() runs in the page's own.
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const path = () => page.evaluate(() => location.pathname + location.search);
  const waitPath = (re, ms = 8000) => page.waitForFunction((src) => new RegExp(src).test(location.pathname + location.search), re.source, { timeout: ms }).then(() => true, () => false);
  const ready = () => page.waitForFunction(() => document.querySelector('#wfp-tabs .wfp-tab'), null, { timeout: 8000 }).then(() => true, () => false);
  const tabs = () => page.evaluate(() => Array.from(document.querySelectorAll('#wfp-tabs [data-wfp-tab]')).map((a) => a.querySelector('span').textContent + (a.classList.contains('active') ? '*' : '')));
  const subs = () => page.evaluate(() => Array.from(document.querySelectorAll('#wfp-subtabs [data-wfp-sub]')).map((a) => a.getAttribute('data-wfp-sub') + (a.classList.contains('active') ? '*' : '')));
  const frameSrc = (name) => page.evaluate((n) => { const f = document.querySelector('iframe[name="' + n + '"]'); return f ? f.getAttribute('src') : null; }, name);
  const frameReady = (name, ms = 8000) => page.waitForFunction((n) => {
    const f = document.querySelector('iframe[name="' + n + '"]');
    try { return !!(f && f.contentDocument && f.contentDocument.getElementById('stub')); } catch (e) { return false; }
  }, name, { timeout: ms }).then(() => true, () => false);
  const frame = (name) => page.frame({ name });
  const mark = () => main(() => { window.__mark = Math.random(); return window.__mark; });
  const marked = (m) => main((x) => window.__mark === x, m);
  const setAdmin = (v) => page.evaluate((x) => localStorage.setItem('__wfAdmin', x ? '1' : '0'), v);
  const reset = () => page.evaluate(() => { localStorage.removeItem('__wfStore'); localStorage.removeItem('rm.nav.pins.v1'); localStorage.removeItem('rm.nav.wfLabels.v1'); sessionStorage.clear(); });
  const noteText = () => page.evaluate(() => { const n = Array.from(document.querySelectorAll('.wfp-slot:not([hidden]) .wfp-note')).find((x) => !x.hidden); return n ? n.textContent : ''; });

  try {
    await page.goto(B + '/__blank');
    await reset();
    await setAdmin(true);

    /* A — the page opens on its landing tab */
    await page.goto(B + SR);
    check('A tabs drawn', await ready());
    check('A the seed\'s tabs, Week active', JSON.stringify(await tabs()) === JSON.stringify(['Lab vision', 'Semester', 'Week*', 'Huddle', 'Results', 'PMR', 'Lab progress']), await tabs());
    check('A Week\'s sub-tabs, My Week first', JSON.stringify(await subs()) === JSON.stringify(['my-week*', 'team-focus~view-week', 'tasks']), await subs());
    check('A the address names tab and sub-tab', await waitPath(/^\/rm\/pages\/workflow\.html\?wf=student-research&tab=g-week&sub=my-week$/), await path());
    check('A My Week loads in an embedded frame named for the tab', await frameReady('rm-embed-wf-my-week') && (await frameSrc('rm-embed-wf-my-week')) === '/rm/pages/my-week.html?embed=1', await frameSrc('rm-embed-wf-my-week'));
    const look = await frame('rm-embed-wf-my-week').evaluate(() => ({ marked: document.documentElement.getAttribute('data-lm-embed'), title: getComputedStyle(document.querySelector('.page-title')).display }));
    check('A the framed page is marked and its title hidden', look.marked === '1' && look.title === 'none', look);
    check('A the document title names the tab and the workflow', (await page.title()) === 'My Week · Student research — McGhee Lab', await page.title());
    check('A the group tab shows its count', await page.evaluate(() => document.querySelector('[data-wfp-tab="g-week"] .wfp-count').textContent === '3'));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/wf-student-research.png' });

    /* B — Lab vision / Lab progress are Lab Management, halved */
    let m = await mark();
    await page.click('[data-wfp-tab="research~part-vision"]');
    check('B Lab vision frames Lab Management with part=vision', await frameReady('rm-embed-wf-research-part-vision') && (await frameSrc('rm-embed-wf-research-part-vision')) === '/rm/pages/research.html?part=vision&embed=1', await frameSrc('rm-embed-wf-research-part-vision'));
    const lv = await frame('rm-embed-wf-research-part-vision').evaluate(() => ({
      vision: getComputedStyle(document.getElementById('lv-vision')).display,
      semester: getComputedStyle(document.getElementById('lv-semester')).display,
      tabs: getComputedStyle(document.getElementById('lm-tabs')).display,
      header: getComputedStyle(document.querySelector('.lm-page > .page-header')).display,
    }));
    check('B …the vision shows; the semester half, its tab bar and header do not', lv.vision !== 'none' && lv.semester === 'none' && lv.tabs === 'none' && lv.header === 'none', lv);
    check('B in place', await marked(m));
    await page.click('[data-wfp-tab="research~part-progress"]');
    await frameReady('rm-embed-wf-research-part-progress');
    const lp = await frame('rm-embed-wf-research-part-progress').evaluate(() => ({
      vision: getComputedStyle(document.getElementById('lv-vision')).display,
      semester: getComputedStyle(document.getElementById('lv-semester')).display,
    }));
    check('B Lab progress shows the semester half only', lp.vision === 'none' && lp.semester !== 'none', lp);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/wf-lab-progress.png' });
    // A card link inside Lab Management is not this tab: it opens Lab Management's map in the window.
    await frame('rm-embed-wf-research-part-progress').click('#to-card');
    check('B a card link inside Lab progress opens the card in the window', await waitPath(/^\/rm\/pages\/research\.html\?id=c1$/), await path());

    /* C — links inside a tab */
    await page.goto(B + SR);
    await ready();
    await frameReady('rm-embed-wf-my-week');
    m = await mark();
    await frame('rm-embed-wf-my-week').click('#to-huddle');
    check('C a link to another tab of the workflow switches in place', await waitPath(/tab=g-huddle&sub=huddle$/) && await marked(m), await path());
    check('C …and Huddle loads', await frameReady('rm-embed-wf-huddle'));
    check('C the My Week frame waits, hidden', await page.evaluate(() => !!document.querySelector('iframe[name="rm-embed-wf-my-week"]') && document.querySelector('[data-wfp-slot="my-week"]').hidden));
    await frame('rm-embed-wf-huddle').click('#to-self');
    await page.waitForTimeout(300);
    check('C a link within the same page stays in the frame', /huddle\.html\?x=1/.test(await page.evaluate(() => { try { return document.querySelector('iframe[name="rm-embed-wf-huddle"]').contentWindow.location.search ? 'huddle.html' + document.querySelector('iframe[name="rm-embed-wf-huddle"]').contentWindow.location.search : ''; } catch (e) { return ''; } })) && await marked(m));
    await frame('rm-embed-wf-huddle').click('#to-library');
    check('C a link to a page outside the workflow opens it in the window', await waitPath(/^\/rm\/pages\/library\.html$/), await path());

    /* D — sub-tabs and Back */
    await page.goto(B + SR);
    await ready();
    m = await mark();
    await page.click('[data-wfp-sub="tasks"]');
    check('D a sub-tab switches the frame and the address', await frameReady('rm-embed-wf-tasks') && await waitPath(/tab=g-week&sub=tasks$/), await path());
    check('D …and the title', (await page.title()) === 'Tasks · Student research — McGhee Lab', await page.title());
    await page.goBack();
    check('D Back returns to My Week, in place', await waitPath(/sub=my-week$/) && await marked(m) && JSON.stringify(await subs()) === JSON.stringify(['my-week*', 'team-focus~view-week', 'tasks']), [await path(), await subs()]);

    /* E — the person picker */
    const picker = await page.waitForFunction(() => { const p = document.getElementById('wfp-person'); return p && !p.hidden; }, null, { timeout: 6000 }).then(() => true, () => false);
    check('E the admin has a person picker', picker);
    const opts = await page.evaluate(() => Array.from(document.querySelectorAll('#wfp-who option')).map((o) => o.value + ':' + o.textContent));
    check('E it lists every current member but you and the alumni', JSON.stringify(opts) === JSON.stringify([':Me', 'u-ann:Ann Student', 'u-bo:Bo Postdoc']), opts);
    await page.selectOption('#wfp-who', 'u-ann');
    check('E the address carries the person', await waitPath(/&who=u-ann$/), await path());
    const wk = await page.waitForFunction(() => { const f = document.querySelector('iframe[name="rm-embed-wf-my-week"]'); return f && f.getAttribute('src') === '/rm/pages/outcomes.html?view=week&who=u-ann&embed=1'; }, null, { timeout: 6000 }).then(() => true, () => false);
    check('E My Week becomes her week, read-only (Outcomes, view=week)', wk, await frameSrc('rm-embed-wf-my-week'));
    check('E …with a note naming her', /Ann Student.s week, read-only/.test(await noteText()), await noteText());
    await page.click('[data-wfp-tab="team-focus~view-semester"]');
    check('E Semester shows her Team Focus', await frameReady('rm-embed-wf-team-focus-view-semester') && (await frameSrc('rm-embed-wf-team-focus-view-semester')) === '/rm/pages/team-focus.html?view=semester&uid=u-ann&embed=1', await frameSrc('rm-embed-wf-team-focus-view-semester'));
    await page.click('[data-wfp-tab="pmr"]');
    check('E PMR opens hers', await frameReady('rm-embed-wf-pmr') && (await frameSrc('rm-embed-wf-pmr')) === '/rm/pages/pmr.html?uid=u-ann&embed=1', await frameSrc('rm-embed-wf-pmr'));
    await page.click('[data-wfp-tab="g-week"]');
    await page.click('[data-wfp-sub="tasks"]');
    await frameReady('rm-embed-wf-tasks');
    check('E Tasks says it shows your own', /Tasks shows your own, not Ann Student/.test(await noteText()), await noteText());
    check('E Tasks is still your Tasks', (await frameSrc('rm-embed-wf-tasks')) === '/rm/pages/tasks.html?embed=1', await frameSrc('rm-embed-wf-tasks'));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/wf-person.png' });
    await page.selectOption('#wfp-who', '');
    check('E "Me" undoes it', await waitPath(/sub=tasks$/) && (await noteText()) === '', [await path(), await noteText()]);

    /* F — your version: × and Reset */
    await page.click('[data-wfp-tab="g-huddle"]');
    await page.evaluate(() => document.querySelector('#wfp-subtabs [data-wfp-remove="meetings"]').click());
    const gone = await page.waitForFunction(() => !document.querySelector('[data-wfp-sub="meetings"]') && document.querySelector('[data-wfp-tab="g-huddle"] .wfp-count').textContent === '3', null, { timeout: 4000 }).then(() => true, () => false);
    check('F × removes Meetings; the Huddle group has three', gone, await subs());
    await page.waitForTimeout(700);
    const prefs = await main(() => window.__writes.filter((w) => /workflowPrefs\/student-research/.test(w)).length);
    check('F your version is saved (workflowPrefs)', prefs >= 1, prefs);
    await page.reload();
    await ready();
    await page.click('[data-wfp-tab="g-huddle"]');
    check('F it stays removed after a reload', !(await subs()).some((s) => /^meetings/.test(s)), await subs());
    await page.click('.nav-wf-trigger');
    const resetBtn = await page.waitForSelector('.nav-wf-menu .nav-wf-action >> text=Reset to lab default', { timeout: 4000 }).then(() => true, () => false);
    check('F Workflows ▾ offers Reset', resetBtn);
    if (resetBtn) await page.click('.nav-wf-menu .nav-wf-action >> text=Reset to lab default');
    const back = await page.waitForFunction(() => !!document.querySelector('[data-wfp-sub="meetings"]'), null, { timeout: 4000 }).then(() => true, () => false);
    check('F Reset brings Meetings back', back, await subs());

    /* G — the bar */
    await page.goto(B + SR);
    await ready();
    const chips = await page.waitForFunction(() => document.querySelector('.nav-chip--wf[data-page-id="wf:student-research"]') && document.querySelector('.nav-chip--wf[data-page-id="wf:lab-management"]'), null, { timeout: 6000 }).then(() => true, () => false);
    check('G the admin\'s workflow pins are seeded and drawn', chips);
    check('G the current workflow\'s chip is active', await page.evaluate(() => document.querySelector('.nav-chip--wf[data-page-id="wf:student-research"]').classList.contains('active')));
    const seeded = await main(() => { const d = JSON.parse(localStorage.getItem('__wfStore') || '{}')['userData/me/navPrefs/pins']; return d ? { ids: d.pageIds, s: d.wfSeeded } : null; });
    check('G the seed is saved once, with wfSeeded', !!seeded && seeded.s === true && seeded.ids.indexOf('wf:student-research') >= 0 && seeded.ids.indexOf('wf:lab-management') >= 0, seeded);
    check('G the chip opens the workflow page; Lab Management\'s opens Lab Management', await page.evaluate(() =>
      document.querySelector('.nav-chip--wf[data-page-id="wf:student-research"]').getAttribute('href') === '/rm/pages/workflow.html?wf=student-research' &&
      document.querySelector('.nav-chip--wf[data-page-id="wf:lab-management"]').getAttribute('href') === '/rm/pages/research.html'));
    await page.click('.nav-wf-trigger');
    await page.waitForSelector('.nav-wf-menu .nav-wf-item-label', { timeout: 4000 }).catch(() => null);
    const menu = await page.evaluate(() => Array.from(document.querySelectorAll('.nav-wf-menu a.nav-wf-item:not(.nav-wf-item--muted)')).map((a) => a.querySelector('.nav-wf-item-label').textContent + (a.classList.contains('active') ? '*' : '') + (a.querySelector('.nav-wf-item-pin.is-pinned') ? '★' : '')));
    check('G Workflows ▾ lists them, names and stars the current one', menu.indexOf('Student research*★') >= 0 && menu.indexOf('Lab Management★') >= 0 && menu.indexOf('Inbox & archive') >= 0, menu);
    check('G Task Scheduling is retired', !menu.some((x) => /Task Scheduling/.test(x)), menu);
    check('G the trigger names the workflow', (await page.evaluate(() => document.querySelector('.nav-wf-trigger .nav-label').textContent)) === 'Student research');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/wf-menu.png' });
    await page.evaluate(() => { const a = Array.from(document.querySelectorAll('.nav-wf-menu a.nav-wf-item')).find((x) => /Paper Writing/.test(x.textContent)); a.querySelector('.nav-wf-item-pin').click(); });
    check('G a star pins a workflow to the bar', await page.waitForFunction(() => !!document.querySelector('.nav-chip--wf[data-page-id="wf:paper-writing"]'), null, { timeout: 4000 }).then(() => true, () => false));
    await page.keyboard.press('Escape');

    /* H — old URLs */
    await page.goto(B + '/rm/pages/workflow-shell.html?workflow=student-research&active=pmr');
    check('H the old shell lands on the workflow page, on the tab it named', await waitPath(/^\/rm\/pages\/workflow\.html\?wf=student-research&tab=pmr$/) && await ready() && (await tabs()).indexOf('PMR*') >= 0, [await path(), await tabs()]);
    await page.goto(B + P + '?wf=lab-management');
    check('H ?wf=lab-management opens Lab Management', await waitPath(/^\/rm\/pages\/research\.html$/), await path());
    await page.goto(B + P + '?wf=task-scheduling');
    check('H the retired workflow says where its pages went', await page.waitForFunction(() => /was retired/.test((document.querySelector('.wfp-message') || {}).textContent || ''), null, { timeout: 6000 }).then(() => true, () => false));
    await page.goto(B + '/rm/pages/explorer.html?workflow=lab-research');
    check('H an old ?workflow= link is read as the plain page', await page.waitForFunction(() => !/workflow=/.test(location.search) && !sessionStorage.getItem('mcgheelab.activeWorkflow'), null, { timeout: 4000 }).then(() => true, () => false), await path());

    /* I — a member who mentors Ann */
    await reset();
    await setAdmin(false);
    await page.goto(B + SR);
    await ready();
    const mpick = await page.waitForFunction(() => { const p = document.getElementById('wfp-person'); return p && !p.hidden; }, null, { timeout: 6000 }).then(() => true, () => false);
    const mopts = await page.evaluate(() => Array.from(document.querySelectorAll('#wfp-who option')).map((o) => o.value));
    check('I a mentor\'s picker lists their mentees only', mpick && JSON.stringify(mopts) === JSON.stringify(['', 'u-ann']), mopts);
    const mchips = await page.waitForFunction(() => !!document.querySelector('.nav-chip--wf[data-page-id="wf:student-research"]'), null, { timeout: 6000 }).then(() => true, () => false);
    check('I a member gets Student research pinned, not Lab Management', mchips && !(await page.evaluate(() => !!document.querySelector('.nav-chip--wf[data-page-id="wf:lab-management"]'))));
    await page.click('.nav-wf-trigger');
    await page.waitForSelector('.nav-wf-menu .nav-wf-item-label', { timeout: 4000 }).catch(() => null);
    const mmenu = await page.evaluate(() => Array.from(document.querySelectorAll('.nav-wf-menu a.nav-wf-item .nav-wf-item-label')).map((x) => x.textContent));
    check('I no Inbox & archive for a member', mmenu.indexOf('Inbox & archive') < 0 && mmenu.indexOf('Student research') >= 0, mmenu);

    /* P — errors */
    const errs = await main(() => window.__errs || []);
    check('P no uncaught error', !out.errors.length && !errs.length, out.errors.concat(errs));
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
}
