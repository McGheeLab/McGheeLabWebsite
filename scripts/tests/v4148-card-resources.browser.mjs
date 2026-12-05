/* v4148-card-resources.browser.mjs — the browser half of v4148-card-resources.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives and reads; the runner
 * prints what it returns. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.RR_BASE;
  const SHOTS = process.env.RR_SHOTS;
  const out = { checks: [], errors: [], notes: [] };
  const save = () => { try { writeFileSync(process.env.RR_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
  const check = (name, cond, detail) => { out.checks.push({ name, ok: !!cond, detail: cond ? undefined : detail }); };
  page.on('pageerror', (e) => out.errors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => d.accept());

  // page.evaluate runs in an isolated world (the DOM, not the page's globals); main() runs in the page's own.
  const main = async (fn, arg) => (await page.waitForFunction('({ v: (' + fn.toString() + ')(' + JSON.stringify(arg === undefined ? null : arg) + ') })', null, { timeout: 8000 })).jsonValue().then((o) => o.v);
  const waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const text = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
  const stored = (p) => main((x) => window.__F.read(x) || null, p);
  const persona = (uid) => page.evaluate((u) => localStorage.setItem('__rrUid', u), uid);
  const pageErrs = async () => { try { const e = await main(() => window.__errs || []); out.errors.push(...e); } catch (e) { /* page gone */ } };
  const SEC = '[data-rr-sec]';
  const open = async (id) => {
    await pageErrs();
    await page.goto(B + '/rm/pages/research.html?tab=map&id=' + id);
    return waitFor(() => !!document.querySelector('.rf-detail'), null, 10000);
  };
  const settled = () => waitFor(() => { const s = document.querySelector('[data-rr-sec]'); return !s || !/Loading/.test(s.textContent); }, null, 6000);
  const links = () => page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .rr-item')).map((li) => {
    const a = li.querySelector('a'); return (a ? a.getAttribute('href') + ' ' : '') + li.textContent.replace(/\s+/g, ' ').trim();
  }), SEC);

  try {
    await page.goto(B + '/__blank');
    await persona('admin');

    /* A — the admin opens a specialty */
    check('A the specialty opens', await open('sp1'));
    await settled();
    check('A the sidebar has the section, after Concepts and before the topic', await page.evaluate(() => {
      const secs = Array.from(document.querySelectorAll('.rf-detail-side > .rf-sec')).map((s) => s.querySelector('h2') ? s.querySelector('h2').textContent : '');
      const i = secs.indexOf('Protocols, equipment & tools');
      return i > 0 && secs.indexOf('Topic') === i + 1;
    }));
    const L = await links();
    check('A Protocols: the protocol links to its page; the deleted one is marked',
      L.some((x) => x.startsWith('/rm/pages/protocols.html?protocol=p1 Gel casting')) && L.some((x) => /^pGone deleted$/.test(x)), L);
    check('A Equipment: the instrument with its room; the inventory item links to its record',
      L.some((x) => x === '/rm/pages/equipment.html Bioprinter Rm 101') && L.some((x) => x === '/rm/pages/inventory.html?item=i1 Rheometer TA Instruments'), L);
    check('A Tools: the item that names this card, with its type, opening in Tools',
      L.some((x) => x === '/rm/pages/research.html?tab=tools&item=t1 Gel analyzer Tool') && !L.some((x) => /Mech project/.test(x)), L);
    check('A the group headings', JSON.stringify(await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .rr-group h4')).map((h) => h.textContent), SEC)) === '["Protocols","Equipment","Tools"]');
    const ops = await main(() => window.__ops.filter((o) => /^(get|query|list|read)/.test(o) || true));
    const resOps = ops.filter((o) => /protocols|equipment|inventory|items/.test(o));
    check('A what it read: one get per linked doc and one items query — nothing else of those collections',
      resOps.length === 5 && ['protocols/p1', 'protocols/pGone', 'equipment/e1', 'inventory/i1'].every((p) => resOps.some((o) => o.endsWith(' ' + p))) && resOps.some((o) => / items$/.test(o)), resOps);
    check('A nothing listens', (await main(() => window.__F.counts.listeners)) === 0);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/rr-specialty.png', fullPage: true });

    /* B — the editor */
    await page.click(SEC + ' [data-act="edit-resources"]');
    check('B the editor opens', await waitFor(() => !!document.querySelector('.rf-modal [data-rr-kind]'), null, 6000));
    const choice = (kind) => page.evaluate((k) => Array.from(document.querySelectorAll('[data-rr-kind="' + k + '"]')).map((i) => (i.checked ? '*' : '') + i.value), kind);
    const prot = await choice('protocol');
    check('B protocols: linked first (the unreadable one kept), the draft offered, the archived one not', JSON.stringify(prot) === '["*p1","*pGone","p3"]', prot);
    const eq = await choice('equipment');
    check('B instruments: linked first, the one in maintenance offered, the retired one not', JSON.stringify(eq) === '["*e1","e2"]', eq);
    const inv = await choice('inventory');
    check('B major equipment: category equipment or ≥ $5,000 items; not tips, not chemicals', JSON.stringify(inv) === '["*i1","i2"]', inv);
    const tools = await choice('tool');
    check('B tools: the research tools and projects, not papers; this card\'s ticked', JSON.stringify(tools) === '["*t1","t4","t2"]', tools);
    await page.fill('[data-rr-filter]', 'conf');
    check('B the filter narrows every group', await page.evaluate(() => Array.from(document.querySelectorAll('[data-rr-row]')).filter((r) => !r.hidden).map((r) => r.querySelector('input').value).join() === 'e2'));
    await page.fill('[data-rr-filter]', '');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/rr-editor.png', fullPage: false });

    /* C — save */
    await main(() => { window.__F.resetCounts(); window.__ops = []; return true; });
    const tick = async (kind, id, on) => { const s = '[data-rr-kind="' + kind + '"][value="' + id + '"]'; if (on) await page.check(s); else await page.uncheck(s); };
    await tick('protocol', 'pGone', false); await tick('protocol', 'p3', true);
    await tick('equipment', 'e2', true);
    await tick('inventory', 'i1', false); await tick('inventory', 'i2', true);
    await tick('tool', 't1', false); await tick('tool', 't2', true);
    await page.click('.rf-modal [data-act="save"]');
    check('C the editor closes', await waitFor(() => !document.querySelector('.rf-modal [data-rr-kind]'), null, 6000));
    const card = await stored('researchFoci/sp1');
    check('C the card: the three lists as ticked', JSON.stringify(card.links.protocol_ids) === '["p1","p3"]' &&
      JSON.stringify(card.links.equipment_ids) === '["e1","e2"]' && JSON.stringify(card.links.inventory_ids) === '["i2"]', card.links);
    check('C the card\'s other links and fields are kept', card.links.theme_id === 'th1' && JSON.stringify(card.links.training_slugs) === '["bsl2"]' &&
      card.title === 'Bioprinting' && card.updated_by === 'admin', card);
    const t1 = await stored('items/t1'), t2 = await stored('items/t2'), t4 = await stored('items/t4');
    check('C the tools: unticked one loses the card, ticked one gains it, the other card\'s tool untouched',
      JSON.stringify(t1.research_card_ids) === '[]' && JSON.stringify(t2.research_card_ids) === '["sp1"]' && JSON.stringify(t4.research_card_ids) === '["sp2"]' &&
      t2.title === 'Plate mapper' && t2.type === 'utility_tool', [t1, t2, t4]);
    const w = await main(() => window.__ops.filter((o) => /^(set|update|add|delete|batch|commit)/i.test(o)));
    check('C writes: the card once, each changed tool once — 3 in all', (await main(() => window.__F.counts.writes)) === 3, w);
    check('C the items route is told to re-read', (await main(() => window.__inv)).indexOf('items.json') !== -1);
    await waitFor(() => /Draft printing protocol/.test((document.querySelector('[data-rr-sec]') || {}).textContent || ''), null, 6000);
    const L2 = await links();
    check('C the section is redrawn with the new links', L2.some((x) => /Draft printing protocol draft/.test(x)) && L2.some((x) => /Confocal Rm 102 · maintenance/.test(x)) &&
      L2.some((x) => /Incubator/.test(x)) && L2.some((x) => /Plate mapper Utility/.test(x)) && !L2.some((x) => /Gel analyzer|Rheometer|pGone/.test(x)), L2);

    /* D — a student */
    await persona('stuA');
    await open('sp1'); await settled();
    check('D a student sees the section, without the pencil', !!(await page.$(SEC)) && !(await page.$(SEC + ' [data-act="edit-resources"]')));
    await open('sp2'); await settled();
    check('D a specialty with only a tool: the tool shows', JSON.stringify(await links()) === JSON.stringify(['/rm/pages/research.html?tab=tools&item=t4 Mech project Project']), await links());
    await open('sp3'); await settled();
    check('D a specialty with nothing: no section for a student', !(await page.$(SEC)));
    await open('k1'); await settled();
    check('D a concept has no such section', !(await page.$(SEC)) && !!(await page.$('.rf-detail')));
    await persona('admin');
    await open('sp3'); await settled();
    check('D the admin sees the empty section, with a word on what goes there', /Nothing linked yet/.test(await text(SEC)));

    /* E — a collaborator whose equipment reads are refused */
    await persona('collab');
    await open('sp1'); await settled();
    const L3 = await links();
    check('E a refused instrument says "not open to you"; the rest still shows',
      L3.some((x) => /^e1 not open to you$/.test(x)) && L3.some((x) => /Gel casting/.test(x)) && L3.some((x) => /Rheometer/.test(x)), L3);

    /* F — phone width */
    await persona('admin');
    await page.setViewportSize({ width: 390, height: 844 });
    await open('sp1'); await settled();
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('F at 390 px nothing runs off the side', o.sw <= o.w + 1, o);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/rr-phone.png', fullPage: true });

    /* G — errors */
    await pageErrs();
    check('G no uncaught error', !out.errors.length, out.errors);
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
