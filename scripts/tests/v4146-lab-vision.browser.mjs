/* v4146-lab-vision.browser.mjs — the browser half of v4146-lab-vision.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives and reads; the runner
 * prints what it returns. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.LV_BASE;
  const SHOTS = process.env.LV_SHOTS;
  const out = { checks: [], errors: [], notes: [] };
  const save = () => { try { writeFileSync(process.env.LV_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => d.accept());

  const P = '/rm/pages/research.html';
  // page.evaluate runs in an isolated world (the DOM, not the page's globals); main() runs in the page's own.
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const path = () => page.evaluate(() => location.pathname + location.search);
  const waitPath = (re, ms = 8000) => page.waitForFunction((src) => new RegExp(src).test(location.pathname + location.search), re.source, { timeout: ms }).then(() => true, () => false);
  const waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  const texts = (sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => e.textContent.replace(/\s+/g, ' ').trim()), sel);
  const counts = () => main(() => ({ reads: window.__F.counts.reads, writes: window.__F.counts.writes, deletes: window.__F.counts.deletes,
    listeners: window.__F.counts.listeners, opened: window.__F.counts.opened, ops: window.__ops.slice(), api: window.__api.slice() }));
  const stored = (p) => main((x) => window.__F.read(x) || null, p);
  const persona = (uid, deny) => page.evaluate((a) => { localStorage.setItem('__lvUid', a[0]); localStorage.setItem('__lvDeny', a[1] ? '1' : '0'); }, [uid, !!deny]);
  const loaded = () => waitFor(() => {
    const s = window.LAB_VISION && window.LAB_VISION.state;
    return !!s && s.started && !s.planLoading && !s.peopleLoading && !s.visionLoading && !!s.map;
  }, null, 10000);
  const focus = (id) => '[data-lv-focus="' + id + '"]';

  try {
    await page.goto(B + '/__blank');
    await persona('admin', false);

    /* A — Vision */
    await page.goto(B + P + '?sem=sem-fall-2026');
    check('A the page opens on Vision, the semester in the address', await waitPath(/^\/rm\/pages\/research\.html\?sem=sem-fall-2026$/) &&
      await page.evaluate(() => document.querySelector('[data-lm-tab].active').getAttribute('data-lm-tab')) === 'vision', await path());
    check('A waits for the map before drawing the foci', await waitFor(() => /Loading the research map/.test((document.getElementById('lv-semester') || {}).textContent || ''), null, 3000));
    check('A everything loads', await loaded());
    const stmt = await page.evaluate(() => { const e = document.querySelector('[data-lv-slot="statement"]'); return e ? e.innerHTML : null; });
    check('A the statement is drawn, sanitized (bold kept; no script, no img)', /We build <b>tools<\/b>/.test(stmt || '') && !/script|<img|onerror/i.test(stmt || ''), stmt);
    check('A nothing in the stored statement ran', !(await main(() => window.__pwned || 0)));
    check('A 5 years shows its text', /Five-year text/.test(await text('[data-lv-slot="five_year"]') || ''));
    check('A This year, unwritten, says so to the admin', (await text('[data-lv-slot="this_year"]')) === 'Not written yet. Edit to write it.', await text('[data-lv-slot="this_year"]'));
    check('A This semester is labelled with the semester', /Fall 2026/.test(await text('[data-lv-horizon="semester_goal"] h3') || ''), await text('[data-lv-horizon="semester_goal"] h3'));
    check('A tenure milestones: the one not done', /Tenure milestones 1/.test(await text('[data-lv-horizon="five_year"] details summary') || '') &&
      /Third-year review/.test(await text('[data-lv-horizon="five_year"] details') || '') && !/Already done/.test(await text('[data-lv-horizon="five_year"] details') || ''));
    const fromYear = await texts('[data-lv-horizon="this_year"] .lv-goal');
    check('A From the lab, this year: Ana\'s PMR goal', fromYear.length === 1 && /Ana.*Two papers this year/.test(fromYear[0]), fromYear);
    const fromSem = await texts('[data-lv-horizon="semester_goal"] .lv-goal');
    check('A From the lab, this semester: Ana\'s, and Ben\'s found through his PMR index', fromSem.length === 2 && /Ana.*Finish aim 1/.test(fromSem[0]) && /Ben.*Ben semester goal/.test(fromSem[1]), fromSem);

    /* B — the roll-up */
    const order = await page.evaluate(() => Array.from(document.querySelectorAll('[data-lv-focus]')).map((e) => e.getAttribute('data-lv-focus')));
    check('B the foci in their order', JSON.stringify(order) === '["g1","a2"]', order);
    check('B each with its goal', (await text(focus('g1') + ' .lv-focus-goal')) === 'Data for the renewal' && (await text(focus('a2') + ' .lv-focus-goal')) === 'Finish the aim 2 figures');
    const g1People = await texts(focus('g1') + ' .lv-person .lv-name');
    check('B under the grant: Ana (aim 1 below it) and Ben (a loose weekly on aim 1)', JSON.stringify(g1People) === '["Ana","Ben"]', g1People);
    const anaWork = await text(focus('g1') + ' .lv-person:nth-child(1) .lv-work');
    check('B Ana\'s semester focus, its status, and the card it sits on', /Aim 1 assays/.test(anaWork) && /Confirmed/.test(anaWork) && /on Aim 1/.test(anaWork), anaWork);
    const anaMarks = await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .lv-person:nth-child(1) .lv-mark')).map((m) => m.className.replace('lv-mark ', '') + ':' + m.getAttribute('aria-label')), focus('g1'));
    check('B two weekly marks this semester (the summer week left out), in week order', anaMarks.length === 2 && /lv-m-success:W40/.test(anaMarks[0]) && /lv-m-open:W41/.test(anaMarks[1]), anaMarks);
    const tasks = await texts(focus('g1') + ' .lv-tasks li');
    check('B open tasks only', JSON.stringify(tasks) === '["Order beads"]', tasks);
    const benLoose = await page.evaluate((s) => { const e = document.querySelector(s + ' .lv-person:nth-child(2) .lv-loose'); return e ? e.textContent + '|' + e.querySelectorAll('.lv-m-failure').length : null; }, focus('g1'));
    check('B Ben\'s loose weekly on aim 1 counts under the grant', /Weekly foci\|1$/.test(benLoose || ''), benLoose);
    const a2People = await texts(focus('a2') + ' .lv-person');
    check('B the output under aim 2 (and linked to the grant too) goes to aim 2, the inner focus, not the grant', a2People.length === 1 && /Ben.*Paper figures.*on Aim 2 paper/.test(a2People[0]), a2People);
    const g1Barriers = await texts(focus('g1') + ' .lv-barriers li');
    check('B barriers: open and tagged under the focus only (resolved, discussed, untagged left out)', g1Barriers.length === 1 && /^Ana Bead supply Open on Aim 1$/.test(g1Barriers[0]), g1Barriers);
    check('B the chips count people and barriers', (await text(focus('g1') + ' .lv-focus-head')).includes('2 people') && (await text(focus('g1') + ' .lv-focus-head')).includes('1 barrier'));
    const also = await text('.lv-also');
    check('B Also in progress: the MRI focus and the barrier tagged elsewhere', /Also in progress/.test(also || '') && /MRI pilot/.test(also || '') && /Scope creep/.test(also || '') && /Discussing/.test(also || ''), also);
    check('B the alumnus and the guest are nowhere', !/Cal|Gus|Alumnus/.test(await text('#lm-vision-root')));
    let c = await counts();
    check('B the alumnus and the guest were never read', !c.ops.some((o) => /stuC|guest1/.test(o)), c.ops.filter((o) => /stuC|guest1/.test(o)));

    /* C — the cost */
    out.notes.push('opening reads: ' + c.reads + ' — ' + c.ops.join(', '));
    out.notes.push('api loads: ' + c.api.join(', '));
    check('C opening costs 16 reads: 2 plan docs; admin 4, Ana 5, Ben 5', c.reads === 16, c.reads);
    check('C no listener was opened', c.opened === 0 && c.listeners === 0, c);
    check('C the map was not read again (no researchFoci read, no map route)', !c.ops.some((o) => /researchFoci/.test(o)) && !c.api.some((r) => /research|foci/i.test(r)), c.api);
    check('C notebooks are not read until opened', !c.ops.some((o) => /scientiaNotes/.test(o)));
    await page.click(focus('g1') + ' details.lv-notes summary');
    check('C opening Notebooks shows the note filed under the grant', await waitFor((s) => /Bead protocol notes/.test((document.querySelector(s + ' .lv-notes-host') || {}).textContent || ''), focus('g1')));
    let c2 = await counts();
    check('C …for two queries', c2.ops.filter((o) => /scientiaNotes/.test(o)).length === 2, c2.ops.filter((o) => /scientiaNotes/.test(o)));
    await page.click('[data-lm-tab="map"]');
    await page.waitForTimeout(150);
    await page.click('[data-lm-tab="vision"]');
    await page.waitForTimeout(250);
    const c3 = await counts();
    check('C flipping to the map and back reads nothing', c3.reads === c2.reads, [c2.reads, c3.reads]);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lv-admin.png', fullPage: true });

    /* D — admin edits */
    await page.click('[data-lv-act="edit"][data-lv-field="statement"]');
    check('D Edit opens an editor with the toolbar', await waitFor(() => !!document.querySelector('[data-lv-slot="statement"] .lv-editor[contenteditable="true"]') && !!document.querySelector('[data-lv-slot="statement"] .rf-rt-toolbar')));
    await page.evaluate(() => { document.querySelector('.lv-editor').innerHTML = '<p>A new <i>vision</i></p><img src=x onerror="window.__pwned=2"><a href="javascript:alert(1)">bad</a>'; });
    let w0 = (await counts()).writes;
    await page.click('[data-lv-act="save"]');
    check('D Save closes the editor', await waitFor(() => !document.querySelector('.lv-editor')));
    let doc = await stored('labPlan/vision');
    check('D the statement is stored sanitized (no img, no javascript: link), one write', doc && /^<p>A new <i>vision<\/i><\/p><a [^>]*>bad<\/a>$/.test(doc.statement_html) &&
      !/img|onerror|javascript|href/i.test(doc.statement_html) && doc.updated_by === 'admin' && (await counts()).writes === w0 + 1, doc && doc.statement_html);
    check('D …and drawn', /A new vision/.test(await text('[data-lv-slot="statement"]') || ''));

    await page.click('[data-lv-act="edit"][data-lv-field="this_year"]');
    await waitFor(() => !!document.querySelector('[data-lv-slot="this_year"] .lv-editor'));
    await page.evaluate(() => { document.querySelector('.lv-editor').innerHTML = '<ul><li>Two R01s</li></ul>'; });
    await page.focus('.lv-editor');
    await page.keyboard.press('Meta+Enter');
    await waitFor(() => !document.querySelector('.lv-editor'));
    doc = await stored('labPlan/vision');
    check('D ⌘Enter saves a horizon; the 5-year text is kept (merged)', doc && doc.horizons.this_year.text_html === '<ul><li>Two R01s</li></ul>' && doc.horizons.five_year.text_html === '<p>Five-year text</p>', doc && doc.horizons);

    await page.click('[data-lv-act="edit"][data-lv-field="this_year"]');
    await waitFor(() => !!document.querySelector('.lv-editor'));
    await page.evaluate(() => { document.querySelector('.lv-editor').innerHTML = '<p>Discard me</p>'; });
    w0 = (await counts()).writes;
    await page.keyboard.press('Escape');
    check('D Esc cancels without a write', await waitFor(() => !document.querySelector('.lv-editor')) && (await counts()).writes === w0 && /Two R01s/.test(await text('[data-lv-slot="this_year"]') || ''));

    await page.click('[data-lv-act="edit"][data-lv-field="semester_goal"]');
    await waitFor(() => !!document.querySelector('.lv-editor'));
    await page.evaluate(() => { document.querySelector('.lv-editor').innerHTML = '<p>Ship the renewal</p>'; });
    await page.click('[data-lv-act="save"]');
    await waitFor(() => !document.querySelector('.lv-editor'));
    doc = await stored('labPlan/semester-sem-fall-2026');
    check('D the semester goal goes on the semester\'s plan, foci untouched', doc && doc.goal_html === '<p>Ship the renewal</p>' && doc.foci.length === 2, doc);

    await page.selectOption('.lv-add-card', 's1');
    await page.fill('.lv-add-goal', 'Keep the chips flowing');
    w0 = (await counts()).writes;
    await page.click('[data-lv-act="add"]');
    check('D Add a focus: it is drawn last', await waitFor(() => { const l = document.querySelectorAll('[data-lv-focus]'); return l.length === 3 && l[2].getAttribute('data-lv-focus') === 's1'; }));
    doc = await stored('labPlan/semester-sem-fall-2026');
    check('D …stored with its goal and order, one write', doc && JSON.stringify(doc.foci) === JSON.stringify([
      { card_id: 'g1', goal: 'Data for the renewal', order: 0 }, { card_id: 'a2', goal: 'Finish the aim 2 figures', order: 1 },
      { card_id: 's1', goal: 'Keep the chips flowing', order: 2 }]) && (await counts()).writes === w0 + 1, doc && doc.foci);
    check('D the barrier tagged to it moves from Also in progress to under it', /Scope creep/.test(await text(focus('s1')) || '') && !/Scope creep/.test(await text('.lv-also') || ''), await text(focus('s1')));
    check('D a picked card leaves the picker', !(await page.evaluate(() => Array.from(document.querySelectorAll('.lv-add-card option')).some((o) => o.value === 's1'))));

    await page.click(focus('s1') + ' [data-lv-act="up"]');
    check('D Move up', await waitFor(() => Array.from(document.querySelectorAll('[data-lv-focus]')).map((e) => e.getAttribute('data-lv-focus')).join() === 'g1,s1,a2'));
    doc = await stored('labPlan/semester-sem-fall-2026');
    check('D …stored in the new order', doc && doc.foci.map((f) => f.card_id + f.order).join() === 'g10,s11,a22', doc && doc.foci);

    await page.click(focus('a2') + ' [data-lv-act="edit-goal"]');
    await waitFor(() => !!document.querySelector('.lv-goal-input'));
    await page.fill('.lv-goal-input', 'Aim 2 figures by finals');
    await page.press('.lv-goal-input', 'Enter');
    check('D Edit a goal (Enter saves)', await waitFor((s) => (document.querySelector(s + ' .lv-focus-goal') || {}).textContent === 'Aim 2 figures by finals', focus('a2')));
    doc = await stored('labPlan/semester-sem-fall-2026');
    check('D …stored', doc && doc.foci.filter((f) => f.card_id === 'a2')[0].goal === 'Aim 2 figures by finals');

    await page.click(focus('s1') + ' [data-lv-act="remove"]');
    check('D Remove (after a confirm)', await waitFor(() => !document.querySelector('[data-lv-focus="s1"]')));
    doc = await stored('labPlan/semester-sem-fall-2026');
    check('D …stored; the card itself is untouched', doc && doc.foci.map((f) => f.card_id).join() === 'g1,a2' && (await counts()).deletes === 0);

    /* E — semesters and Refresh */
    let r0 = (await counts()).reads;
    await page.click('[data-lv-act="sem-next"]');
    check('E next semester: the label and the address', await waitFor(() => (document.querySelector('.lv-sem-label') || {}).textContent === 'Spring 2027') &&
      await waitPath(/^\/rm\/pages\/research\.html(\?sem=sem-spring-2027)?$/), await path());
    await loaded();
    check('E it has no foci yet', /No foci picked for Spring 2027 yet/.test(await text('#lv-semester') || ''), await text('#lv-semester'));
    check('E Ben\'s spring focus shows there, unplaced', /Next term/.test(await text('.lv-also') || ''), await text('.lv-also'));
    check('E the vision was not read again', !(await counts()).ops.slice(-20).some((o) => o === 'get labPlan/vision'));
    out.notes.push('next-semester reads: ' + ((await counts()).reads - r0));
    await page.goBack();
    check('E Back returns to Fall 2026, with its foci', await waitPath(/\?sem=sem-fall-2026$/) &&
      await waitFor(() => (document.querySelector('.lv-sem-label') || {}).textContent === 'Fall 2026') && await loaded() &&
      await waitFor(() => document.querySelectorAll('[data-lv-focus]').length === 2), await path());
    r0 = (await counts()).reads;
    await page.click('[data-lv-act="refresh"]');
    await page.waitForTimeout(100);
    await loaded();
    const r1 = (await counts()).reads;
    check('E Refresh re-reads what opening read (the vision, the plan, the people): 16', r1 - r0 === 16, r1 - r0);

    /* F — a student */
    await persona('stuA', false);
    await page.goto(B + P + '?sem=sem-fall-2026');
    await loaded();
    c = await counts();
    out.notes.push('student opening reads: ' + c.reads + ' — ' + c.ops.join(', '));
    check('F a student reads the plan and their own rows only', !c.ops.some((o) => /userData\/(?!stuA\/)/.test(o)) && c.ops.some((o) => /userData\/stuA\//.test(o)), c.ops);
    check('F …and lists their mentees (none) from users, never the cached roster', c.api.indexOf('lab/users.json') === -1 && c.ops.some((o) => o === 'query users'), [c.api, c.ops]);
    check('F no Edit, no Add, no move buttons', await page.evaluate(() => !document.querySelector('[data-lv-act="edit"], .lv-add, [data-lv-act="up"], [data-lv-act="remove"]')));
    check('F no tenure milestones, and the tenure dossier is not loaded', !(await text('[data-lv-horizon="five_year"] details')) && c.api.indexOf('career/tenure_dossier.json') === -1);
    check('F This year, unwritten, says only that', (await text('[data-lv-slot="this_year"]')) === 'Not written yet.');
    const stuPeople = await texts('.lv-person .lv-name');
    check('F only Ana\'s own rows', stuPeople.length && stuPeople.every((n) => n === 'Ana'), stuPeople);
    check('F a line says whose work shows', /your own, and your mentees/.test(await text('.lv-scope') || ''));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lv-student.png', fullPage: true });

    /* G — labPlan denied (before the rules deploy) */
    await persona('admin', true);
    await page.goto(B + P + '?sem=sem-fall-2026');
    await loaded();
    check('G the vision says it is not set up yet, and how', /not set up yet/.test(await text('#lv-vision') || '') && /firebase deploy --only firestore:rules/.test(await text('#lv-vision') || ''), await text('#lv-vision'));
    check('G no Edit and no Add while denied', await page.evaluate(() => !document.querySelector('[data-lv-act="edit"], .lv-add')));
    check('G the people still show, all under "In progress this semester"', /In progress this semester/.test(await text('.lv-also') || '') && /Aim 1 assays/.test(await text('.lv-also') || ''), await text('#lv-semester'));
    check('G no access-changed toast or uncaught error', !(await page.evaluate(() => /access/i.test(document.body.innerText.split('\n').filter((l) => /changed/i.test(l)).join(' ')))));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lv-denied.png', fullPage: true });

    /* H — phone width */
    await persona('admin', false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(B + P + '?sem=sem-fall-2026');
    await loaded();
    const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('H at 390 px nothing runs off the side', over.sw <= over.w + 1, over);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lv-phone.png', fullPage: true });

    /* I — errors */
    const errs = await main(() => window.__errs || []);
    check('I no uncaught error', !out.errors.length && !errs.length, out.errors.concat(errs));
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
