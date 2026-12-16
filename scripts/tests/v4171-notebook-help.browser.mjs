/* v4171-notebook-help.browser.mjs — the scenario v4171-notebook-help.run.mjs runs in a headless browser.
 * It does what the help tells a beginner to do, on the staged notebook, and after each action asks the help
 * (NOTEBOOK_HELP._resolve) whether the next step's "Show me" finds its control. Result → the file in ST_OUT.
 *
 * Two rules for a check here, after a review found some that could pass without proving anything:
 *   - where a control is comes from this file's own query (elBox), never from the help's answer about itself;
 *   - a state is read from the thing that holds it (the select's value, the button's class), not from text that
 *     is on the page either way.
 * Every request that is not to the stage is refused, and the run fails if one was to the lab's own services. */
import fs from 'node:fs';
import path from 'node:path';

export default async function run(page) {
  const BASE = process.env.ST_BASE, ASSETS = process.env.ST_ASSETS, SHOTS = process.env.ST_SHOTS || '';
  const checks = [], errors = [], outside = [], seen = new Set();
  const wall = (ctx) => ctx.route('**/*', (route) => { const u = route.request().url(); if (u.startsWith(BASE + '/') || /^(data|blob|about):/i.test(u)) return route.continue(); outside.push(u); return route.abort(); });
  await wall(page.context());
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  const ok = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail: detail == null ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) }); return !!pass; };
  const shot = async (tag, pg) => { if (SHOTS) { try { await (pg || page).screenshot({ path: path.join(SHOTS, tag + '.png') }); } catch (e) {} } };
  const app = () => page.frameLocator('#nbc-sis-frame');
  const frameOf = (pg) => pg.frames().find(f => /\/rm\/scientia\/scientia\.html/.test(f.url()));
  const inApp = (fn, arg) => frameOf(page).evaluate(fn, arg);
  const apart = (a, b) => a.x + a.w <= b.x || a.x >= b.x + b.w || a.y + a.h <= b.y || a.y >= b.y + b.h;
  const pick = ([sel, text]) => { const e = Array.from(document.querySelectorAll(sel)).filter(x => (text == null || x.textContent.trim() === text) && x.getBoundingClientRect().width > 0)[0]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  /** where a control is in the window, found by this test: { x, y, w, h } | null */
  const elBox = async (where, sel, text, pg) => {
    pg = pg || page;
    if (where === 'page') return pg.evaluate(pick, [sel, text == null ? null : text]);
    const b = await frameOf(pg).evaluate(pick, [sel, text == null ? null : text]); if (!b) return null;
    const o = await pg.evaluate(() => { const r = document.querySelector('#nbc-sis-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; });
    return { x: b.x + o.x, y: b.y + o.y, w: b.w, h: b.h };
  };
  const ringBox = (pg) => (pg || page).evaluate(() => { const r = document.querySelector('.nbh-ring'); if (!r || r.hidden) return null; const b = r.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; });
  const panelBox = (pg) => (pg || page).evaluate(() => { const r = document.querySelector('#nbh-panel').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  /** ask the help where a step's control is: { alt, x, y, w, h } | null */
  const where = (topic, i) => page.evaluate(([topic, i]) => {
    const t = NOTEBOOK_HELP.topics().filter(x => x.id === topic)[0], s = t && t.steps[i];
    return s && s.show ? NOTEBOOK_HELP._resolve(s.show) : 'no-target';
  }, [topic, i]);
  /** the step's own control (alt 0; a stand-in only where the caller allows one) is on the screen, inside the window */
  const shown = async (topic, i, { alt = 0 } = {}) => {
    seen.add(topic + ':' + i);
    let b = null; for (let k = 0; k < 20; k++) { b = await where(topic, i); if (b && b !== 'no-target' && b.alt <= alt) break; await page.waitForTimeout(150); }
    const vp = page.viewportSize();
    const good = b && b !== 'no-target' && b.alt <= alt && b.w > 4 && b.h > 4 && b.x >= -2 && b.y >= -2 && b.x + b.w <= vp.width + 2 && b.y + b.h <= vp.height + 2;
    return ok(`${topic} step ${i + 1}: "Show me" finds its control`, good, b);
  };
  const openPill = async (name) => {
    const open = await inApp((n) => { const b = document.querySelector('[data-pill="' + n + '"] .lab-pill-btn'); return b ? b.getAttribute('aria-expanded') : null; }, name);
    if (open !== 'true') await app().locator('[data-pill="' + name + '"] .lab-pill-btn').click();
    await page.waitForTimeout(450);
  };
  /** what "click ＋" means right now: ＋ itself, or its row when the row is out */
  const plusSel = (pg) => frameOf(pg || page).evaluate(() => { const p = document.querySelector('[data-pill="insert"]'); return p.classList.contains('docked') ? '[data-pill="insert"] .lab-dock-rail' : p.classList.contains('open') ? '[data-pill="insert"] .lab-fan-item' : '[data-pill="insert"] .lab-pill-btn'; });
  /** with the panel open on a step: the ring is drawn round the control this test found, and the panel is off it */
  const ringed = async (name, where, sel, text, pg) => {
    pg = pg || page;
    await pg.waitForFunction(() => { const r = document.querySelector('.nbh-ring'); return r && !r.hidden; }, null, { timeout: 10000 });
    await pg.waitForTimeout(900);   /* a round button settles into place as the notebook opens */
    const el = await elBox(where, sel, text, pg), rg = await ringBox(pg), pn = await panelBox(pg);
    const on = !!el && !!rg && Math.abs((rg.x + rg.w / 2) - (el.x + el.w / 2)) < 5 && Math.abs((rg.y + rg.h / 2) - (el.y + el.h / 2)) < 5 && Math.abs(rg.w - el.w - 12) < 6 && Math.abs(rg.h - el.h - 12) < 6;
    ok(name + ': the ring is round the control', on, { el, rg });
    ok(name + ': the panel is off the control', !!el && apart(pn, el), { el, pn });
    return { el, pn };
  };
  /** a control placed under the panel: dodge() must move the panel off it */
  const covered = async (name, vw, vh, box) => {
    await page.setViewportSize({ width: vw, height: vh }); await page.waitForTimeout(350);
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'bar' })); await page.waitForTimeout(250);
    const before = await panelBox();
    const after = await page.evaluate((b) => { NOTEBOOK_HELP._dodge(b); const r = document.querySelector('#nbh-panel').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, box);
    ok(name, !apart(before, box) && apart(after, box) && after.h >= 140, { before, after, box });
    await page.evaluate(() => NOTEBOOK_HELP.close());
  };
  /* walk a topic's steps with the mouse, clicking Next where it is drawn; after each click: is Next still in sight and
     outside the scrolling list, is the step you are on inside the list's box? */
  const nextAt = () => page.evaluate(() => { const b = document.querySelector('#nbh-panel [data-h="next"]'); if (!b) return null; const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x: Math.round(x), y: Math.round(y), top: document.elementFromPoint(x, y) === b, inList: !!b.closest('.nbh-body') }; });
  const stepSeen = () => page.evaluate(() => { const li = document.querySelector('#nbh-panel .nbh-step.on'), b = document.querySelector('#nbh-panel .nbh-body'); if (!li || !b) return null; const r = li.getBoundingClientRect(), o = b.getBoundingClientRect(); return { step: NOTEBOOK_HELP._state.step, inView: r.top >= o.top - 1 && r.top + Math.min(r.height, 60) <= o.bottom + 1 }; });
  const walkSteps = async () => {
    const n = await page.locator('#nbh-panel .nbh-step').count(), log = []; let next = n > 1, seen = true;
    for (let i = 0; i < n; i++) {
      const st = await stepSeen(); log.push({ i, st }); if (!st || st.step !== i || !st.inView) seen = false;
      if (i === n - 1) break;
      const p = await nextAt(); log[log.length - 1].next = p; if (!p || !p.top || p.inList) { next = false; break; }
      await page.mouse.click(p.x, p.y); await page.waitForTimeout(250);
    }
    return { n, next, seen: seen && log.length === n, log: JSON.stringify(log).slice(0, 600) };
  };
  const guard = async (name, fn) => { try { await fn(); } catch (e) { ok(name + ' (ran to the end)', false, String(e && e.message || e).split('\n')[0]); await shot('fail-' + name.replace(/\W+/g, '-')); } };

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(BASE + '/rm/pages/notebook.html');

  /* ── the menu ── */
  await guard('menu', async () => {
    await page.waitForSelector('#nbc-menu .nbc-choice', { timeout: 30000 });
    ok('menu: a ? is offered under the two notebooks', await page.locator('.nbc-menu-help [data-nbh="open"]').count() === 1);
    await page.click('.nbc-menu-help [data-nbh="open"]');
    await page.waitForSelector('#nbh-panel:not([hidden])');
    ok('opening the panel puts keyboard focus in it', await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('#nbh-panel')));
    const n = await page.evaluate(() => ({ rows: document.querySelectorAll('#nbh-panel .nbh-row').length, topics: NOTEBOOK_HELP.topics().length }));
    ok('panel: every topic is listed, and the comparison', n.rows === n.topics + 1, n);
    const box = await page.evaluate(() => { const r = document.querySelector('#nbh-panel').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight }; });
    ok('panel: inside the window, under the site\'s top bar', box.l >= 0 && box.t >= 56 && box.r <= box.vw && box.b <= box.vh, box);
    await shot('menu-panel');
    await page.click('#nbh-panel [data-h="topic"][data-id="compare"]');
    ok('comparison: the table has the two notebooks', await page.locator('#nbh-panel table.nbh-cmp tbody tr').count() >= 6);
    await page.click('#nbh-panel [data-h="home"]');
    await page.click('#nbh-panel [data-h="topic"][data-id="picture"]');
    ok('a simple-notebook topic opened from the menu says where its steps are done', /simple notebook/.test(await page.locator('#nbh-panel .nbh-need').innerText()));
    await page.keyboard.press('Escape');
    ok('Esc closes the panel', await page.evaluate(() => !NOTEBOOK_HELP.isOpen()));
    const cm = await page.evaluate(() => { const c = NOTEBOOK_HELP._cleanMeta; return {
      time: c({ video: 'a.mp4', chapters: [{ id: 'x', title: 't', t0: '1" onmouseover="x', t1: 2 }] }),
      name: c({ video: '"><img src=x onerror=1>', chapters: [{ id: 'a', title: 't', t0: 0, t1: 1 }] }),
      shape: c({ video: 'a.mp4', chapters: 'no' }),
      good: c({ video: 'a.mp4', poster: 'a.jpg', v: 'abc', duration: 9, chapters: [{ id: 'a', title: 'T', t0: 0, t1: 9 }], captions: [[1, 'x'], ['2', 'y'], [3]] }) }; });
    ok('video metadata with a time that is not a number, or a file name that is markup, is refused', cm.time === null && cm.name === null && cm.shape === null, cm);
    ok('good video metadata is kept, without its malformed captions', !!cm.good && cm.good.chapters.length === 1 && cm.good.captions.length === 1, cm.good);
    await page.click('.nbc-menu-help [data-nbh="open"]');
    await page.click('#nbh-panel [data-h="topic"][data-id="picture"]');
    await page.click('#nbh-panel [data-h="go"]');
  });

  /* ── the simple notebook ── */
  await guard('simple notebook', async () => {
    await app().locator('[data-pill="insert"] .lab-pill-btn').waitFor({ timeout: 40000 });
    ok('the topic\'s button opened the simple notebook', await page.evaluate(() => NOTEBOOK_SCIENTIA._state.mode === 'simple' && NOTEBOOK_SCIENTIA._state.active));
    ok('the simple notebook\'s bar has a ? Help', await page.locator('#nbc-simple-bar [data-nbh="open"]').count() === 1);
    /* the panel stayed open on the topic, and its ring finds ＋ once the notebook is up */
    await ringed('＋, once the notebook the topic opened is up', 'app', '[data-pill="insert"] .lab-pill-btn');
    await shot('simple-ring');
    await page.focus('#nbh-panel [data-h="next"]'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    ok('Next keeps keyboard focus on Next when the steps are drawn again', await page.evaluate(() => !!document.activeElement && document.activeElement.dataset.h === 'next' && NOTEBOOK_HELP._state.step === 1));
    await page.evaluate(() => NOTEBOOK_HELP.close());

    await shown('picture', 0); await shown('text', 0); await shown('files', 0);
    await openPill('insert');
    await shown('picture', 1); await shown('text', 1); await shown('files', 1); await shown('files', 2); await shown('files', 3);
    await app().locator('[data-pill="insert"] .lab-fan-item[title^="Image panel"]').click();
    await app().locator('.modal .fg-preset').first().waitFor({ timeout: 8000 });
    await shown('picture', 2);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), app().locator('.modal .fg-preset[title="1 × 2"]').click()]);
    await chooser.setFiles([path.join(ASSETS, 'scratch_0h.jpg'), path.join(ASSETS, 'scratch_24h.jpg')]);
    await app().locator('.box.w-figure .fg-cell img').first().waitFor({ timeout: 15000 });
    ok('two pictures chosen from the computer fill an image panel', await app().locator('.box.w-figure .fg-cell img').count() === 2);
    await shown('picture', 4);
    await shown('arrange', 0, { alt: 1 }); await shown('arrange', 2, { alt: 1 });

    await openPill('insert');
    await app().locator('[data-pill="insert"] .lab-fan-item[title^="New block"]').click();
    await page.waitForTimeout(500);
    await shown('text', 2);
    await page.keyboard.type('The gap is nearly closed after 24 hours.');
    ok('New block makes a box you can type in at once', await inApp(() => Array.from(document.querySelectorAll('.box.cmp .ed')).some(e => /nearly closed/.test(e.textContent))));
    await shown('text', 3);
    await shown('arrange', 1, { alt: 1 });

    await shown('view', 1, { alt: 2 });
    await openPill('view');
    await shown('view', 2);
    await page.keyboard.press('Escape');

    await shown('draw', 0, { alt: 2 });
    await openPill('hand');
    await shown('draw', 1); await shown('draw', 2);
    await shot('simple-hand');
    await page.keyboard.press('Escape');

    /* the weeks: go to last week (the stage has one), where This week is a real button, and come back with it */
    await shown('weeks', 0); await shown('weeks', 1);
    await page.click('#nbc-simple-bar .nbc-sb-step:not([disabled])');
    await page.waitForFunction(() => { const f = document.querySelector('#nbc-sis-frame'); try { return Array.from(f.contentDocument.querySelectorAll('.box.cmp .ed')).some(e => /Seed the cells/.test(e.textContent)); } catch (e) { return false; } }, null, { timeout: 15000 });
    ok('‹ opens the week before', await page.locator('#nbc-simple-bar [data-s="today"]').count() === 1);
    await shown('weeks', 2);
    await page.click('#nbc-simple-bar [data-s="today"]');
    await app().locator('.box.w-figure .fg-cell img').first().waitFor({ timeout: 15000 });
    ok('This week brings the current week back, and then is gone', await page.locator('#nbc-simple-bar [data-s="today"]').count() === 0);
    await shown('switch', 0);
    await shot('simple-end');

    /* no room beside the control: the panel goes above or below it instead */
    await page.setViewportSize({ width: 700, height: 800 }); await page.waitForTimeout(500);
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'bar', topic: 'picture' }));
    await ringed('a 700 px window, ＋ in the middle of it', 'app', await plusSel());
    await shot('narrow-dodge');
    await page.evaluate(() => NOTEBOOK_HELP.close());
    await covered('a control under the panel in a 700 px window: the panel moves off it', 700, 800, { x: 420, y: 378, w: 44, h: 44 });
    await covered('a control under a phone\'s sheet, in the middle of the screen: the sheet moves off it', 390, 780, { x: 173, y: 336, w: 44, h: 44 });
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400);
  });

  /* ── Scientia ── */
  await guard('Scientia', async () => {
    await page.click('#nbc-simple-bar [data-s="full"]');
    await app().locator('#tabs a.tab').first().waitFor({ timeout: 40000 });
    await page.waitForTimeout(800);
    ok('Scientia has a ? beside the Lab Notebook button', await page.locator('#nbc-fab [data-nbh="open"]').count() === 1);
    await shown('switch', 1);
    await page.click('#nbc-fab [data-nbh="open"]');
    await page.waitForSelector('#nbh-panel:not([hidden])');
    ok('in Scientia the panel lists Scientia\'s topics first', (await page.locator('#nbh-panel .nbh-grp').first().innerText()).toLowerCase().startsWith('in scientia'));
    const box = await page.evaluate(() => { const r = document.querySelector('#nbh-panel').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight }; });
    ok('panel: inside the window when opened from the bottom left', box.l >= 0 && box.t >= 0 && box.r <= box.vw && box.b <= box.vh, box);
    await shot('full-panel');
    await page.click('#nbh-panel [data-h="topic"][data-id="project"]');
    await ringed('Portfolio, with the panel opened at the bottom left', 'app', '#tabs a.tab', 'Portfolio');
    await shot('full-dodge');
    /* Back and Next stay in sight, and the step you are on stays in view, in a window as short as the video's (720 px).
       page.click would scroll a button into view before clicking it and hide the fault the training video showed
       (Next under the fold), so the clicks are made with the mouse where Next is drawn. Every step is checked, not
       only the last: "picture" has a step with no "Show me", and in Scientia its steps also carry a note saying
       where they are done, which makes them taller. */
    await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(400);
    for (const topic of ['picture', 'project']) {
      await page.evaluate((id) => { NOTEBOOK_HELP.close(); NOTEBOOK_HELP.open({ at: 'fab', topic: id }); }, topic); await page.waitForTimeout(300);
      const w = await walkSteps(topic);
      ok(topic + ': Next is in sight below the steps at every step, and a click where it is drawn moves on', w.next, w.log);
      ok(topic + ': the step you are on is in view at every step', w.seen, w.log);
    }
    /* a note that appears under the step later (its control is not on the screen) is in view too */
    await page.waitForTimeout(1900);
    const late = await page.evaluate(() => { const m = document.querySelector('#nbh-panel .nbh-step.on .nbh-miss'), b = document.querySelector('#nbh-panel .nbh-body'); if (!m || !b) return null; const r = m.getBoundingClientRect(), o = b.getBoundingClientRect(); return { shown: !m.hidden, text: m.textContent, inView: r.top >= o.top - 1 && r.bottom <= o.bottom + 1 }; });
    ok('a note that appears under the last step later is in view', !!late && late.shown && late.inView, late);
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(300);
    await page.evaluate(() => NOTEBOOK_HELP.close());

    await shown('project', 0);
    await app().locator('#tabs a.tab', { hasText: 'Portfolio' }).click();
    await app().locator('.pf-rows .pf-row').first().waitFor({ timeout: 10000 });
    await shown('project', 1);
    /* step 2 rings the assigned projects, not whichever row comes first */
    const rows = await inApp(() => { const c = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      return { mine: c(Array.from(document.querySelectorAll('.pf-row')).filter(r => /Wound closure/.test(r.textContent))[0]), quick: c(document.querySelector('.pf-row[data-row="quick"]')) }; });
    const grp = await where('project', 1), off = await page.evaluate(() => { const r = document.querySelector('#nbc-sis-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; });
    const inside = (p) => !!p && !!grp && p.x + off.x >= grp.x && p.x + off.x <= grp.x + grp.w && p.y + off.y >= grp.y && p.y + off.y <= grp.y + grp.h;
    ok('project step 2 rings the assigned projects, and not Quick notes', inside(rows.mine) && !!rows.quick && !inside(rows.quick), { rows, grp });
    const row = app().locator('.pf-rows .pf-row', { hasText: 'Wound closure' }).first(), pid = await row.getAttribute('data-row');
    await row.click();
    await page.waitForTimeout(500);
    await shown('project', 2);
    await app().locator('.pf-acts .btn', { hasText: '+ Note' }).first().click();
    await app().locator('.box.head').first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(700);
    await shown('project', 3); await shown('project', 4, { alt: 2 }); await shown('project', 5);
    const filed = await inApp(() => { const s = document.querySelector('.box.head select.lab-h-proj'); return s ? s.value : null; });
    ok('a note made from the project is filed under it (the Project line holds that project)', !!pid && filed === pid, { pid, filed });
    await app().locator('.box.head button', { hasText: 'Lab members' }).click(); await page.waitForTimeout(300);
    ok('Seen by → Lab members is taken (the button is the chosen one)', await inApp(() => { const b = document.querySelector('.box.head [data-share="lab"]'); return !!b && b.classList.contains('on'); }));
    await shot('full-note');

    await shown('full-picture', 0, { alt: 2 });
    await openPill('insert');
    await shown('full-picture', 1);
    await app().locator('[data-pill="insert"] .lab-fan-item[title^="Everything that can go"]').click();
    await page.waitForTimeout(500);
    await shown('full-picture', 2);
    const list = () => inApp(() => { const p = document.querySelector('.pop'); return p ? Array.from(p.querySelectorAll('*')).filter(e => e.children.length === 0 && e.getBoundingClientRect().height > 0).map(e => e.textContent.trim()) : []; });
    const all = await list();
    await app().locator('.pop input').click();
    await page.keyboard.type('image');
    await page.waitForTimeout(400);
    const few = await list();
    ok('typing "image" narrows the list to Image panel… (Equation was in it, and is gone)', all.includes('Equation') && all.includes('Image panel…') && few.includes('Image panel…') && !few.includes('Equation') && few.length < all.length, { all: all.length, few });
    await app().locator('.pop').getByText('Image panel…', { exact: true }).click();
    await app().locator('.modal .fg-preset').first().waitFor({ timeout: 8000 });
    ok('clicking Image panel… there opens the shapes', await app().locator('.modal .fg-preset').count() > 0);
    await shot('full-insert-list');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  });

  /* ── the video over a walkthrough ── */
  await guard('video', async () => {
    const ch = await page.evaluate(() => NOTEBOOK_HELP.loadMeta().then(m => m ? m.chapters.filter(c => c.id === 'project')[0] || null : null));
    if (!ch) { ok('the video\'s .json is in rm/training (python3 make_assets.py, then record.mjs)', false, 'no chapter "project"'); return; }
    await page.setViewportSize({ width: 1280, height: 640 }); await page.waitForTimeout(300);   // short enough that the list scrolls
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'fab', topic: 'project' }));
    await page.waitForFunction(() => { const r = document.querySelector('.nbh-ring'); return r && !r.hidden; }, null, { timeout: 10000 });
    await page.focus('#nbh-panel .nbh-clip'); await page.keyboard.press('Enter');
    await page.waitForSelector('.nbh-video video', { timeout: 8000 });
    await page.waitForTimeout(700);
    ok('a video over the page stops the walkthrough\'s timer and hides its ring', await page.evaluate(() => NOTEBOOK_HELP._state.watch === 0 && (document.querySelector('.nbh-ring') || { hidden: true }).hidden));
    let stays = true; for (let i = 0; i < 16; i++) { await page.keyboard.press('Tab'); if (!await page.evaluate(() => !!document.activeElement && !!document.activeElement.closest('.nbh-video'))) stays = false; }
    ok('Tab stays in the player while it covers the page', stays);
    await page.waitForFunction(() => { const v = document.querySelector('.nbh-video video'); return v && v.readyState >= 2 && !v.seeking; }, null, { timeout: 20000 });
    const t0 = await page.evaluate(() => { const v = document.querySelector('.nbh-video video'); v.playbackRate = 16; return v.currentTime; });
    ok('"Watch this part" starts at the part\'s start', Math.abs(t0 - ch.t0) < 3, { t0, ch });
    const end = await page.waitForFunction((t1) => { const v = document.querySelector('.nbh-video video'); return v && v.paused && v.currentTime > t1 - 3 ? v.currentTime : false; }, ch.t1, { timeout: 40000 }).then(h => h.jsonValue()).catch(() => null);
    ok('…and stops on the part\'s last frame, not in the next part (played at 16×)', end != null && end <= ch.t1 + .01 && end > ch.t1 - .5, { end, t1: ch.t1 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    const back = await page.evaluate(() => ({ video: !!document.querySelector('.nbh-video'), focus: !!document.activeElement && !!document.activeElement.closest('#nbh-panel'), ring: (r => !!r && !r.hidden)(document.querySelector('.nbh-ring')) }));
    ok('Esc closes the video, focus returns to the panel, and the step\'s ring comes back', !back.video && back.focus && back.ring, back);
    const fv = await page.evaluate(() => { const f = document.activeElement, b = document.querySelector('#nbh-panel .nbh-body'); if (!f || !b) return null; const r = f.getBoundingClientRect(), o = b.getBoundingClientRect(); return { clip: f.classList.contains('nbh-clip'), inView: r.top >= o.top - 1 && r.bottom <= o.bottom + 1, list: b.scrollHeight > b.clientHeight }; });
    ok('…to the button the video was opened from, which is still in view (the list scrolls)', !!fv && fv.clip && fv.inView && fv.list, fv);
    await page.evaluate(() => NOTEBOOK_HELP.close());
  });

  /* ── a narrow window (the canvas at a phone's width) ── */
  await guard('narrow', async () => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.waitForTimeout(400);
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'fab', topic: 'project' }));
    await page.waitForTimeout(300);
    const b = await page.evaluate(() => { const p = document.querySelector('#nbh-panel'), r = p.getBoundingClientRect(); return { sheet: p.classList.contains('nbh-sheet'), l: r.left, r: r.right, b: r.bottom, t: r.top, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth }; });
    ok('390 px: the panel is a sheet along the bottom, no wider than the screen', b.sheet && b.l >= 0 && b.r <= b.vw + 1 && Math.abs(b.b - b.vh) < 2 && b.t > 60, b);
    await shot('phone-sheet');
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'fab', topic: 'full-picture' }));
    await ringed('390 px: ＋ at the bottom, under the sheet', 'app', await plusSel());
    await shot('phone-sheet-top');
    await page.evaluate(() => NOTEBOOK_HELP.open({ at: 'fab', topic: 'project' })); await page.waitForTimeout(300);
    for (let i = 0; i < 5; i++) { const p = await nextAt(); if (!p || !p.top) break; await page.mouse.click(p.x, p.y); await page.waitForTimeout(200); }
    await page.evaluate(() => NOTEBOOK_HELP._dodge({ x: 160, y: innerHeight - 70, w: 60, h: 50 }));   // a control at the bottom: the sheet goes to the top, shorter
    await page.waitForTimeout(300);
    const sh = await page.evaluate(() => ({ top: document.querySelector('#nbh-panel').classList.contains('nbh-top'), step: NOTEBOOK_HELP._state.step }));
    const ss = await stepSeen();
    ok('390 px: on the last step, the sheet moved to the top and made shorter still shows that step', sh.top && sh.step === 5 && !!ss && ss.inView, { sh, ss });
    await page.evaluate(() => NOTEBOOK_HELP.close());
  });

  /* ── a touch phone: the app shows its phone layout, where the steps' controls are not ── */
  await guard('touch phone', async () => {
    const br = page.context().browser();
    if (!br) { ok('a touch phone could be opened (the browser driver gave no browser to open one in)', false); return; }
    const ctx = await br.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    try {
      await wall(ctx);
      const p2 = await ctx.newPage(); p2.on('pageerror', (e) => errors.push('phone: ' + String(e && e.message || e)));
      await p2.goto(BASE + '/rm/pages/notebook.html?notebook=simple');
      await p2.waitForFunction(() => { const f = document.querySelector('#nbc-sis-frame'); try { return f && f.contentWindow.__ready === true && !!f.contentDocument.querySelector('.m-top, [data-pill="insert"]'); } catch (e) { return false; } }, null, { timeout: 40000 });
      await p2.waitForTimeout(1200);
      const f2 = () => frameOf(p2);
      ok('touch phone: the app shows its phone layout, and the help knows', await f2().evaluate(() => document.body.classList.contains('mobile')) && await p2.evaluate(() => NOTEBOOK_HELP._onPhone()));
      const hb = await p2.evaluate(() => { const r = document.querySelector('#nbc-simple-bar [data-nbh="open"]').getBoundingClientRect(); return { l: r.left, r: r.right, vw: innerWidth, sw: document.documentElement.scrollWidth }; });
      ok('touch phone: the ? in the simple notebook\'s bar is on the screen', hb.l >= 0 && hb.r <= hb.vw + 1 && hb.sw <= hb.vw + 1, hb);
      await p2.tap('#nbc-simple-bar [data-nbh="open"]');
      await p2.waitForSelector('#nbh-panel:not([hidden])');
      await p2.tap('#nbh-panel [data-h="topic"][data-id="picture"]');
      await p2.waitForTimeout(900);
      const said = await p2.evaluate(() => ({ note: (document.querySelector('#nbh-panel .nbh-phone') || {}).textContent || '', miss: (document.querySelector('#nbh-panel .nbh-step.on .nbh-miss') || {}).textContent || '', ring: (r => !!r && !r.hidden)(document.querySelector('.nbh-ring')) }));
      ok('touch phone: the topic says its steps are for the canvas and how to get it', /Canvas/.test(said.note) && /phone layout/.test(said.miss) && !said.ring, said);
      await shot('touch-phone-note', p2);
      /* do what it says */
      await p2.frameLocator('#nbc-sis-frame').locator('button', { hasText: /^Canvas$/ }).tap();
      await p2.waitForFunction(() => { const r = document.querySelector('.nbh-ring'); return r && !r.hidden; }, null, { timeout: 15000 });
      ok('touch phone: Canvas shows the canvas, and the note about the phone layout goes', await f2().evaluate(() => !document.body.classList.contains('mobile')) && await p2.evaluate(() => !document.querySelector('#nbh-panel .nbh-phone')));
      await ringed('touch phone: ＋ on the canvas', 'app', await plusSel(p2), null, p2);
      await shot('touch-phone-canvas', p2);
    } finally { await ctx.close().catch(() => {}); }
  });

  const targets = await page.evaluate(() => NOTEBOOK_HELP.topics().flatMap(t => t.steps.map((s, i) => s.show ? t.id + ':' + i : null).filter(Boolean)));
  const unchecked = targets.filter(k => !seen.has(k));
  ok('every step that has a "Show me" was checked (' + targets.length + ')', !unchecked.length, unchecked);
  const lab = outside.filter(u => /cloudfunctions\.net|firebase|mcgheelab|googleapis\.com/i.test(u) && !/\/\/fonts\.googleapis\.com\//.test(u));
  ok('no page asked for the lab\'s own services (every request outside the stage was refused)', !lab.length, lab.slice(0, 5));

  const hosts = {}; outside.forEach(u => { let h = u; try { h = new URL(u).host; } catch (e) {} hosts[h] = (hosts[h] || 0) + 1; });
  const result = { checks, errors, failed: checks.filter(c => !c.pass).length, refused: hosts };
  if (process.env.ST_OUT) fs.writeFileSync(process.env.ST_OUT, JSON.stringify(result));
  return result;
}
