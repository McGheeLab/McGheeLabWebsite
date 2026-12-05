/* v4149-lab-funding.browser.mjs — the browser half of v4149-lab-funding.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives and reads; the runner
 * prints what it returns. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.LF_BASE;
  const SHOTS = process.env.LF_SHOTS;
  const out = { checks: [], errors: [], notes: [] };
  const save = () => { try { writeFileSync(process.env.LF_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  let dialogs = 0;
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => { dialogs++; d.accept(); });

  const P = '/rm/pages/research.html';
  // page.evaluate runs in an isolated world (the DOM, not the page's globals); main() runs in the page's own.
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  const texts = (sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => e.textContent.replace(/\s+/g, ' ').trim()), sel);
  const counts = () => main(() => ({ reads: window.__F.counts.reads, writes: window.__F.counts.writes, deletes: window.__F.counts.deletes,
    listeners: window.__F.counts.listeners, ops: window.__ops.slice(), saves: window.__saves.slice() }));
  const zero = () => main(() => { window.__F.resetCounts(); window.__ops = []; window.__saves = []; return true; });
  const stored = (p) => main((x) => window.__F.read(x) || null, p);
  const setLS = (o) => page.evaluate((x) => { Object.keys(x).forEach((k) => { if (x[k] === null) localStorage.removeItem(k); else localStorage.setItem(k, x[k]); }); }, o);
  const pageErrs = async () => { try { const e = await main(() => window.__errs || []); out.errors.push(...e); } catch (e) { /* page gone */ } };
  const ROOTSEL = '#lm-grants-funding-root';
  const openFunding = async (q) => {
    await pageErrs();
    await page.goto(B + P + '?tab=grants&sub=funding' + (q || ''));
    return waitFor(() => { const r = document.getElementById('lm-grants-funding-root'); return !!r && !!window.RESEARCH_MAP && !r.querySelector('.rf-loading') && r.textContent.trim().length > 0; }, null, 10000);
  };
  const openCard = async (id) => {
    await pageErrs();
    await page.goto(B + P + '?id=' + id);
    return waitFor(() => !!document.querySelector('.rf-detail'), null, 10000);
  };
  const shown = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-lf-entry]')).map((r) => r.getAttribute('data-lf-entry')));
  const note = () => text(ROOTSEL + ' .lf-note');
  const pick = async (sel, v) => { await page.selectOption(ROOTSEL + ' ' + sel, v); };
  const upload = async (name, body) => page.setInputFiles(ROOTSEL + ' [data-lf-file]', { name, mimeType: 'application/json', buffer: Buffer.from(body) });

  const day = (off) => { const d = new Date(); d.setDate(d.getDate() + off); const p = (n) => (n < 10 ? '0' : '') + n; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  const entry = (id, d) => Object.assign({ id, name: id, agency: 'NIH', mechanism: 'R01', award_type: 'Research', career_stage: 'pi',
    url: 'https://example.org/' + encodeURIComponent(id), last_updated: '2026-10-01', purpose: 'Purpose of ' + id, eligibility: 'Faculty', budget: '$250k/yr',
    deadline_pattern: '', fit_notes: 'Fits the lab', next_deadlines: [] }, d || {});
  const GOOD = {
    kind: 'rm-funding', version: 1, generated_at: '2026-12-04T10:00:00-07:00',
    catalog: [
      entry('nih/r01.md', { name: 'NIH Research Project Grant (R01)', next_deadlines: [day(40), day(160)] }),
      entry('nsf/career.md', { name: 'NSF CAREER', agency: 'NSF', mechanism: 'CAREER', deadline_pattern: 'Late July each year' }),
      entry('nsf/grfp.md', { name: 'NSF Graduate Research Fellowship', agency: 'NSF', mechanism: 'GRFP', career_stage: 'both' }),
      entry("foundation/l'oreal.md", { name: "L'Oréal USA For Women in Science", agency: 'Foundation', mechanism: 'Fellowship', career_stage: 'postdoc', next_deadlines: [day(-10), day(200)] }),
    ],
    matches: [
      { concept_id: 'k1', slug: 'concept_k1', topic: 'Mechanobiology', matched_at: '2026-12-01', ranked: [
        { rank: 1, kind: 'catalog', catalog_id: 'nih/r01.md', program: '', mechanism: 'R01', composite: 0.91, why: 'Mechanics of tissue fits NIBIB' },
        { rank: 2, kind: 'profile', catalog_id: '', program: 'foundation/AACR', mechanism: '', composite: 0.7, why: 'Cancer mechanics' },
        { rank: 3, kind: 'catalog', catalog_id: 'nsf/grfp.md', program: '', mechanism: 'GRFP', composite: 0.5, why: 'For a student on the project' } ] },
      { concept_id: 'mech_two', slug: 'concept_mech_two', topic: 'Gut', matched_at: '2026-12-02', ranked: [
        { rank: 1, kind: 'catalog', catalog_id: 'nsf/career.md', program: '', mechanism: 'CAREER', composite: 0.8, why: 'Career plan' } ] },
      { concept_id: 'kGone', slug: 'concept_kgone', topic: 'Gone', matched_at: '2026-12-02', ranked: [
        { rank: 1, kind: 'catalog', catalog_id: 'nih/r01.md', program: '', mechanism: 'R01', composite: 0.6, why: 'x' } ] },
    ],
  };

  try {
    await page.goto(B + '/__blank');
    await page.evaluate(() => sessionStorage.clear());
    await setLS({ __lfUid: 'admin', __lfSeed: null });

    /* A — Funding, as the admin, before any import */
    check('A Grant writing › Funding opens', await openFunding());
    check('A the sub-tab is there, after Current & pending, and active', JSON.stringify(await texts('[data-lm-subtab]')) === '["Grants","Current & pending","Funding","Biosketches","Facilities"]' &&
      (await text('[data-lm-subtab].active')) === 'Funding' && /^Funding · Grant writing/.test(await page.title()), [await texts('[data-lm-subtab]'), await page.title()]);
    check('A no catalog yet: says how to make one', /No catalog yet/.test(await text(ROOTSEL)) && /npx grantx export:rm/.test(await text(ROOTSEL)), await text(ROOTSEL));
    check('A the admin\'s two buttons', !!(await page.$(ROOTSEL + ' [data-lf-act="concepts"]')) && !!(await page.$(ROOTSEL + ' [data-lf-file]')));
    let c = await counts();
    const lp = c.ops.filter((o) => /labPlan/.test(o));
    check('A what it read: the catalog\'s one document', lp.length === 1 && / labPlan\/fundingCatalog$/.test(lp[0]), lp);
    check('A nothing listens, nothing written', c.listeners === 0 && c.writes === 0, c);

    /* B — Copy concepts for matching */
    const cf = await main(() => window.LAB_FUNDING.conceptsFile());
    check('B the concepts file: kind rm-concepts, the approved concepts, with specialty and one-liner',
      cf.kind === 'rm-concepts' && cf.version === 1 && JSON.stringify(cf.concepts.map((x) => x.id).sort()) === '["Mech-Two","k1","k3"]' &&
      JSON.stringify(cf.concepts.find((x) => x.id === 'k1')) === JSON.stringify({ id: 'k1', title: 'Mechanobiology', one_liner: 'Cells feel their matrix', specialty: 'Bioprinting' }), cf);
    const dl = page.waitForEvent('download', { timeout: 4000 }).catch(() => null);
    await page.click(ROOTSEL + ' [data-lf-act="concepts"]');
    const d = await dl;
    if (d) check('B the download is rm_concepts.json', d.suggestedFilename() === 'rm_concepts.json', d.suggestedFilename());
    else out.notes.push('the driver reported no download event; the note is checked instead');
    const n1 = await note();
    check('B the steps: match each concept, export with --concepts, import here', /rm_concepts\.json saved \(3 concepts\)/.test(n1) &&
      /grantx match/.test(n1) && /export:rm --concepts rm_concepts\.json/.test(n1) && /funding_rm\.json/.test(n1), n1);

    /* C — files that are not the contract */
    await zero();
    const extra = JSON.parse(JSON.stringify(GOOD)); extra.catalog[0].evidence = 'from Pivot';
    await upload('funding_rm.json', JSON.stringify(extra));
    await waitFor(() => /Not imported/.test((document.querySelector('#lm-grants-funding-root .lf-note') || {}).textContent || ''), null, 5000);
    check('C a key the contract does not have: refused, named', /Not imported/.test(await note()) && /catalog\[0\] has keys it should not: evidence/.test(await note()), await note());
    await upload('notes.json', 'not json at all');
    await waitFor(() => /not JSON/.test((document.querySelector('#lm-grants-funding-root .lf-note') || {}).textContent || ''), null, 5000);
    check('C not JSON: refused', /That file is not JSON/.test(await note()), await note());
    c = await counts();
    check('C nothing written', c.writes === 0 && c.deletes === 0, c);

    /* D — import */
    await zero();
    await upload('funding_rm.json', JSON.stringify(GOOD));
    check('D the import finishes', await waitFor(() => /Imported\./.test((document.querySelector('#lm-grants-funding-root .lf-note') || {}).textContent || ''), null, 8000), await note());
    const n2 = await note();
    check('D the summary: 4 opportunities, matches on both concepts, the one not on the map named',
      /4 opportunities/.test(n2) && /matches on 2 concepts \(Mechanobiology, Gut models\)/.test(n2) && /Not on the map, so skipped: kGone/.test(n2), n2);
    c = await counts();
    check('D writes: the catalog document and the two cards — 3', c.writes === 3 && c.deletes === 0, c.ops.filter((o) => !/^get|^query|^list/.test(o)));
    const head = await stored('labPlan/fundingCatalog');
    check('D the catalog document: every entry, sorted by id, who and when', head && head.count === 4 && head.parts === 1 && head.imported_by === 'admin' &&
      /^\d{4}-\d\d-\d\dT/.test(head.imported_at) && head.entries.map((e) => e.id).join() === "foundation/l'oreal.md,nih/r01.md,nsf/career.md,nsf/grfp.md" &&
      head.kind === 'rm-funding-catalog', head && { count: head.count, parts: head.parts, ids: head.entries.map((e) => e.id) });
    const k1 = await stored('researchFoci/k1');
    const fm = (k1 && k1.funding_matches) || [];
    check('D the concept card: its three matches, as rows that draw without the catalog', fm.length === 3 &&
      fm[0].name === 'NIH Research Project Grant (R01)' && fm[0].agency === 'NIH' && fm[0].url === 'https://example.org/nih%2Fr01.md' &&
      fm[0].next_deadline === day(40) && fm[0].fit_note === 'Mechanics of tissue fits NIBIB' && fm[0].matched_at === '2026-12-01' &&
      fm[1].kind === 'profile' && fm[1].name === 'AACR programs' && fm[1].agency === 'Foundation' && fm[2].mechanism === 'GRFP', fm);
    check('D the card\'s other fields are kept', k1.title === 'Mechanobiology' && k1.one_liner === 'Cells feel their matrix' &&
      JSON.stringify(k1.links.specialty_ids) === '["sp1"]' && k1.updated_by === 'admin', k1);
    const m2 = await stored('researchFoci/Mech-Two');
    check('D grantx\'s lowercased id (mech_two) found the card Mech-Two', m2 && m2.funding_matches && m2.funding_matches[0].catalog_id === 'nsf/career.md', m2 && m2.funding_matches);
    check('D the map was told: the matches are on the map\'s cards', await main(() => (window.RESEARCH_MAP.all.find((x) => x.id === 'k1').funding_matches || []).length) === 3);

    /* E — the list */
    await waitFor(() => document.querySelectorAll('[data-lf-entry]').length > 0, null, 4000);
    check('E the admin sees faculty opportunities first: dated, then by name', JSON.stringify(await shown()) === '["nih/r01.md","nsf/career.md"]', await shown());
    check('E a dated call says when it closes; an undated one its pattern',
      /Call closes/.test(await text('[data-lf-entry="nih/r01.md"] .lf-when')) && /Late July each year/.test(await text('[data-lf-entry="nsf/career.md"] .lf-when')),
      [await text('[data-lf-entry="nih/r01.md"] .lf-when'), await text('[data-lf-entry="nsf/career.md"] .lf-when')]);
    check('E the concept a row was matched to, with its rank', /Mechanobiology #1/.test(await text('[data-lf-entry="nih/r01.md"] .lf-chips')) &&
      /Gut models #1/.test(await text('[data-lf-entry="nsf/career.md"] .lf-chips')), await text('[data-lf-entry="nih/r01.md"] .lf-chips'));
    await pick('[data-lf-stage]', '');
    check('E everyone: all four, by the next close date (a past one ignored), then by name',
      JSON.stringify(await shown()) === JSON.stringify(['nih/r01.md', "foundation/l'oreal.md", 'nsf/career.md', 'nsf/grfp.md']), await shown());
    await pick('[data-lf-stage]', 'phd');
    check('E PhD students: the fellowship open to PhD students and postdocs', JSON.stringify(await shown()) === '["nsf/grfp.md"]', await shown());
    await pick('[data-lf-stage]', '');
    await pick('[data-lf-agency]', 'NSF');
    check('E one funder', JSON.stringify(await shown()) === '["nsf/career.md","nsf/grfp.md"]', await shown());
    await pick('[data-lf-agency]', '');
    await page.fill(ROOTSEL + ' [data-lf-q]', 'oréal');
    await waitFor(() => document.querySelectorAll('[data-lf-entry]').length === 1, null, 3000);
    check('E search', JSON.stringify(await shown()) === JSON.stringify(["foundation/l'oreal.md"]), await shown());
    check('E search keeps the box\'s focus', await page.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-lf-q')));
    await page.fill(ROOTSEL + ' [data-lf-q]', '');
    await waitFor(() => document.querySelectorAll('[data-lf-entry]').length === 4, null, 3000);
    await pick('[data-lf-stage]', 'pi');
    await pick('[data-lf-concept]', 'k1');
    check('E a concept: its matches in rank order, whoever they are for', JSON.stringify(await shown()) === '["nih/r01.md","nsf/grfp.md"]', await shown());
    check('E …the address names the concept', await waitFor(() => /[?&]tab=grants&sub=funding&concept=k1$/.test(location.search), null, 3000), await page.evaluate(() => location.search));
    check('E …the career filter steps aside', await page.evaluate(() => document.querySelector('[data-lf-stage]').disabled));
    check('E …and the whole-program matches are named', /Also matched, as whole programs: AACR programs \(Foundation\)/.test(await text(ROOTSEL + ' .lf-programs') || ''), await text(ROOTSEL + ' .lf-programs'));
    await page.click('[data-lf-entry="nih/r01.md"] summary');
    const body = await text('[data-lf-entry="nih/r01.md"] .lf-body');
    check('E opened: why it fits this concept, purpose, eligibility, budget, the funder\'s page', /Why it fits: Mechanics of tissue fits NIBIB/.test(body) &&
      /Purpose\. Purpose of nih\/r01\.md/.test(body) && /Budget\. \$250k\/yr/.test(body) &&
      (await page.getAttribute('[data-lf-entry="nih/r01.md"] .lf-body a', 'href')) === 'https://example.org/nih%2Fr01.md', body);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lf-list.png', fullPage: true });

    /* F — Start a grant from the list */
    await zero();
    await page.click('[data-lf-entry="nih/r01.md"] [data-lf-act="start"]');
    check('F the composer opens', await waitFor(() => !!document.querySelector('.rf-modal [data-field="title"]'), null, 5000));
    const form = await page.evaluate(() => {
      const v = (s) => (document.querySelector('.rf-modal ' + s) || {}).value;
      const k = document.querySelector('.rf-modal [data-parent-id="k1"]');
      return { title: v('[data-field="title"]'), agency: v('[data-gm="agency"]'), mech: v('[data-gm="mechanism"]'), to: v('[data-gm="submit_to"]'),
        url: v('[data-gm="submission_url"]'), due: v('[data-gm="target_deadline"]'), k1: !!(k && k.checked) };
    });
    check('F pre-filled: title, funder, mechanism, where, url, the concept ticked; no target date (a close date is not the lab\'s)',
      form.title === 'R01 — Mechanobiology' && form.agency === 'NIH' && form.mech === 'R01' && form.to === 'NIH Research Project Grant (R01)' &&
      form.url === 'https://example.org/nih%2Fr01.md' && form.due === '' && form.k1, form);
    await page.click('.rf-modal [data-act="save"]');
    const made = await waitFor(() => (window.RESEARCH_MAP.all || []).some((x) => x.level === 'grant' && x.source_draft_id && (x.grant_meta || {}).funding_catalog_id === 'nih/r01.md'), null, 8000);
    check('F the grant card is made, with its draft', made);
    const g = await main(() => (window.RESEARCH_MAP.all || []).find((x) => x.level === 'grant' && (x.grant_meta || {}).funding_catalog_id === 'nih/r01.md') || null);
    check('F the card: under the concept, the funding entry it came from, target date TBD', g && JSON.stringify(g.links.concept_ids) === '["k1"]' &&
      g.grant_meta.agency === 'NIH' && g.grant_meta.target_deadline === 'TBD' && g.grant_meta.submission_url === 'https://example.org/nih%2Fr01.md', g && { links: g.links, gm: g.grant_meta });
    c = await counts();
    check('F the draft went to projects/papers.json; no dialog', c.saves.filter((r) => r === 'projects/papers.json').length === 1 && dialogs === 0, { saves: c.saves, dialogs });
    await main(() => window.__persist(['labPlan/fundingCatalog', 'researchFoci/k1', 'researchFoci/Mech-Two']));

    /* G — the concept card */
    check('G the concept opens', await openCard('k1'));
    await zero();
    await page.evaluate(() => { const b = document.querySelector('[data-act="edit"]'); if (b) b.blur(); });
    const sec = '[data-lf-sec]';
    check('G the Funding matches section', !!(await page.$(sec)) && (await text(sec + ' h2')) === 'Funding matches');
    const items = await texts(sec + ' .lf-match');
    check('G its matches, in rank order, with funder, close date and why', items.length === 3 && /^NIH Research Project Grant \(R01\)/.test(items[0]) &&
      /NIH · R01/.test(items[0]) && /closes /.test(items[0]) && /Mechanics of tissue fits NIBIB/.test(items[0]) && /^AACR programs/.test(items[1]), items);
    check('G the match links to the funder\'s page', (await page.getAttribute(sec + ' .lf-match-name a', 'href')) === 'https://example.org/nih%2Fr01.md');
    check('G Start a grant on each, for the admin', (await page.$$(sec + ' [data-act="funding-start"]')).length === 3);
    check('G when it was matched', /Matched Dec 1, 2026 in Grant Explorer/.test(await text(sec)), await text(sec));
    c = await counts();
    check('G drawn from the card: no catalog read', !c.ops.some((o) => /labPlan/.test(o)), c.ops.filter((o) => /labPlan/.test(o)));
    await page.click(sec + ' [data-act="funding-start"][data-lf-i="0"]');
    check('G Start a grant: the composer, pre-filled', await waitFor(() => { const t = document.querySelector('.rf-modal [data-field="title"]'); return !!t && t.value === 'R01 — Mechanobiology'; }, null, 5000));
    await page.click('.rf-modal [data-act="cancel"]');
    await waitFor(() => !document.querySelector('.rf-modal'), null, 3000);
    check('G All → names the concept', (await page.getAttribute(sec + ' .rf-sec-head a', 'href')) === P + '?tab=grants&sub=funding&concept=k1');
    await main(() => { window.__noReload = true; return true; });   // gone if the link reloads the page
    await page.click(sec + ' .rf-sec-head a');
    check('G …and opens Funding on it, in place', await waitFor(() => /concept=k1/.test(location.search) && document.querySelectorAll('[data-lf-entry]').length === 2 && window.__noReload === true, null, 8000),
      await main(() => [location.search, document.querySelectorAll('[data-lf-entry]').length, window.__noReload === true]));
    check('G …the concept chosen in the filter', (await page.evaluate(() => document.querySelector('[data-lf-concept]').value)) === 'k1');
    await openCard('k3');
    check('G a concept with no matches: the admin is told how', /No matches yet/.test(await text('[data-lf-sec]') || ''), await text('[data-lf-sec]'));
    await openCard('sp1');
    check('G a specialty has no such section', !(await page.$('[data-lf-sec]')));
    if (SHOTS) { await openCard('k1'); await page.screenshot({ path: SHOTS + '/lf-card.png', fullPage: true }); }

    /* K — phone width (the admin, with the catalog) */
    await page.setViewportSize({ width: 390, height: 844 });
    await openFunding();
    await pick('[data-lf-stage]', '');
    await page.click('[data-lf-entry="nih/r01.md"] summary');
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('K at 390 px the Funding list does not run off the side', o.sw <= o.w + 1, o);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lf-phone.png', fullPage: true });
    await openCard('k1');
    const o2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('K …nor the concept card', o2.sw <= o2.w + 1, o2);
    await page.setViewportSize({ width: 1280, height: 900 });

    /* H — a student */
    await setLS({ __lfUid: 'stuA' });
    check('H a student opens Funding', await openFunding());
    await waitFor(() => document.querySelectorAll('[data-lf-entry]').length > 0, null, 4000);
    check('H no import, no copy', !(await page.$(ROOTSEL + ' [data-lf-file]')) && !(await page.$(ROOTSEL + ' [data-lf-act="concepts"]')));
    check('H a grad student sees PhD-student opportunities first', (await page.evaluate(() => document.querySelector('[data-lf-stage]').value)) === 'phd' &&
      JSON.stringify(await shown()) === '["nsf/grfp.md"]', await shown());
    await page.click('[data-lf-entry="nsf/grfp.md"] summary');
    check('H no Start a grant', !(await page.$(ROOTSEL + ' [data-lf-act="start"]')));
    await openCard('k1');
    check('H the concept card shows the matches, without buttons', (await page.$$('[data-lf-sec] .lf-match')).length === 3 && !(await page.$('[data-lf-sec] [data-act="funding-start"]')));
    await openCard('k3');
    check('H a concept with no matches: no section for a student', !(await page.$('[data-lf-sec]')) && !!(await page.$('.rf-detail')));
    c = await counts();
    check('H a student wrote nothing', c.writes === 0, c.ops.filter((o) => !/^get|^query|^list/.test(o)));

    /* I — a guest */
    await setLS({ __lfUid: 'guestG' });
    await pageErrs();
    await page.goto(B + P + '?tab=grants&sub=funding');
    await waitFor(() => /lab members/.test((document.getElementById('lm-grants-funding-root') || {}).textContent || ''), null, 8000);
    check('I a guest: Funding is for lab members', /Funding is for lab members/.test(await text(ROOTSEL)), await text(ROOTSEL));
    c = await counts();
    check('I …and the catalog is not read', !c.ops.some((o) => /labPlan/.test(o)), c.ops.filter((o) => /labPlan/.test(o)));

    /* J — a catalog in two parts */
    await page.evaluate(() => sessionStorage.clear());
    await setLS({ __lfUid: 'admin', __lfSeed: 'old' });
    check('J the admin opens Funding over a two-part catalog', await openFunding());
    await waitFor(() => document.querySelectorAll('[data-lf-entry]').length > 0, null, 4000);
    check('J every part is read: three entries', JSON.stringify(await shown()) === '["old/a.md","old/b.md","old/c.md"]', await shown());
    c = await counts();
    check('J …from its two documents', JSON.stringify(c.ops.filter((o) => /labPlan/.test(o)).map((o) => o.split(' ').pop())) === '["labPlan/fundingCatalog","labPlan/fundingCatalog-2"]', c.ops);
    await zero();
    await upload('funding_rm.json', JSON.stringify(GOOD));
    await waitFor(() => /Imported\./.test((document.querySelector('#lm-grants-funding-root .lf-note') || {}).textContent || ''), null, 8000);
    check('J a new import takes its place and removes the part it no longer needs',
      (await stored('labPlan/fundingCatalog-2')) === null && (await stored('labPlan/fundingCatalog')).parts === 1 && (await counts()).deletes === 1, await counts());
    await setLS({ __lfSeed: null });

    /* L — errors */
    await pageErrs();
    check('L no uncaught error', !out.errors.length, out.errors);
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
