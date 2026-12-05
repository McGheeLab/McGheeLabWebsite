/* v4147-lab-grants.browser.mjs — the browser half of v4147-lab-grants.run.mjs.
 * Run by the browser-automation driver (`--script`); `page` is a Playwright page. It drives and reads; the runner
 * prints what it returns. */
import { writeFileSync } from 'node:fs';

export default async function run(page) {
  const B = process.env.LG_BASE;
  const SHOTS = process.env.LG_SHOTS;
  const out = { checks: [], errors: [], notes: [] };
  const save = () => { try { writeFileSync(process.env.LG_OUT, JSON.stringify(out)); } catch (e) { /* none */ } };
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
  const counts = () => main(() => ({ reads: window.__F.counts.reads, writes: window.__F.counts.writes, listeners: window.__F.counts.listeners,
    ops: window.__ops.slice(), api: window.__api.slice(), saves: window.__saves.slice(), mapLoads: window.__mapLoads || 0 }));
  const stored = (p) => main((x) => window.__F.read(x) || null, p);
  const persona = (uid, summary) => page.evaluate((a) => { localStorage.setItem('__lgUid', a[0]); localStorage.setItem('__lgSummary', a[1] ? '1' : '0'); }, [uid, summary !== false]);
  const pageErrs = async () => { try { const e = await main(() => window.__errs || []); out.errors.push(...e); } catch (e) { /* page gone */ } };
  const row = (id) => '[data-lg-grant="' + id + '"]';
  const cp = (id) => '[data-lg-cp="' + id + '"]';
  const open = async (q) => {
    await pageErrs();
    await page.goto(B + P + q);
    return waitFor(() => !!window.RESEARCH_MAP && !!document.querySelector('#lm-grants-root .lg, #lm-grants-support-root .lg'), null, 10000);
  };
  const settled = () => waitFor(() => { const s = window.LAB_GRANTS && window.LAB_GRANTS.state; return !!s && !s.moneyLoading && !s.receiptsLoading && !s.complianceLoading && !s.rosterLoading; }, null, 8000);
  const groupOrder = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-lg-group]')).map((g) => g.getAttribute('data-lg-group')));
  const rowsIn = (g) => page.evaluate((k) => Array.from(document.querySelectorAll('[data-lg-group="' + k + '"] [data-lg-grant]')).map((r) => r.getAttribute('data-lg-grant')), g);

  try {
    await page.goto(B + '/__blank');
    await persona('admin', true);

    /* A — the pipeline, as the admin */
    check('A Grant writing › Grants opens', await open('?tab=grants'));
    await settled();
    await waitFor(() => /Ana/.test((document.querySelector('[data-lg-grant="g1"] .lg-people') || {}).textContent || ''), null, 4000);
    check('A the tab and sub-tab are active, the title says so', await page.evaluate(() =>
      document.querySelector('[data-lm-tab].active').getAttribute('data-lm-tab') === 'grants' &&
      document.querySelector('[data-lm-subtab].active').getAttribute('data-lm-subtab') === 'grants' && /^Grants · Grant writing/.test(document.title)));
    check('A the sub-tabs: Grants, Current & pending, Funding (V4.149), Biosketches, Facilities', JSON.stringify(await texts('[data-lm-subtab]')) === '["Grants","Current & pending","Funding","Biosketches","Facilities"]', await texts('[data-lm-subtab]'));
    const order = await groupOrder();
    check('A the groups, in order', JSON.stringify(order) === '["proposed","in_preparation","submitted","awarded","completed"]', order);
    const prep = await rowsIn('in_preparation');
    check('A In preparation by deadline, the one without last', JSON.stringify(prep) === '["g3","g4","g5"]', prep);
    check('A the aim and the concept are not grants', !(await page.evaluate(() => document.querySelector('[data-lg-grant="a1"], [data-lg-grant="k1"]'))));
    const g3When = await text(row('g3') + ' .lg-when');
    check('A a deadline in 10 days, in red', /in 10 days/.test(g3When) && await page.evaluate((s) => !!document.querySelector(s + ' .lg-when .lg-danger'), row('g3')), g3When);
    check('A a deadline passed: "was due 3 days ago"', /was due 3 days ago/.test(await text(row('g2') + ' .lg-when')), await text(row('g2') + ' .lg-when'));
    check('A no deadline says so', /No deadline set/.test(await text(row('g5') + ' .lg-when')));
    const g1When = await text(row('g1') + ' .lg-when');
    check('A an award shows its period and how long is left', /Apr \d{4} – Mar \d{4}/.test(g1When) && /ends in \d+ months/.test(g1When), g1When);
    check('A the draft, with its live status', /R01 draft/.test(await text(row('g1') + ' .lg-draft')) && /drafting/.test(await text(row('g1') + ' .lg-draft')) &&
      await page.evaluate((s) => (document.querySelector(s + ' .lg-draft a') || {}).getAttribute('href') === '/rm/pages/paper-builder.html?paper=g1-grant', row('g1')));
    check('A no draft yet: Start the draft (admin)', !!(await page.evaluate((s) => !!document.querySelector(s + ' [data-lg-act="start-draft"]'), row('g3'))));
    check('A an award without a draft is not offered one', /No draft linked/.test(await text(row('g8') + ' .lg-draft')) && /No draft linked/.test(await text(row('g6') + ' .lg-draft')));
    check('A the people, by name', /Ana/.test(await text(row('g1') + ' .lg-people')) && /Ben/.test(await text(row('g1') + ' .lg-people')), await text(row('g1') + ' .lg-people'));
    const chips = await texts(row('g1') + ' .lg-chips .lg-chip');
    const chipCls = await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .lg-chips .lg-chip')).map((c) => c.className), row('g1'));
    check('A the protocols: IACUC in 30 days (amber), IRB expired (red)', chips.length === 2 && /IACUC 2024-0101 · expires .* \(in 30 days\)/.test(chips[0]) && /lg-chip-warn/.test(chipCls[0]) &&
      /IRB IRB-7 · expired/.test(chips[1]) && /lg-chip-bad/.test(chipCls[1]), { chips, chipCls });
    const g1Money = await text(row('g1') + ' .lg-money');
    check('A the account and the pot from the summary', /3062920 ONR award · budget \$500,000/.test(g1Money) &&
      /ONR grant: balance \$250,000 · \$20,000 a month · 13 months left · award ends Mar 31, \d{4}/.test(g1Money) && /summary of Nov 2026/.test(g1Money), g1Money);
    const g6Money = await text(row('g6') + ' .lg-money');
    check('A an account in no pot: the receipts filed to it, said as receipts', /5555555 \(not in Grant accounts\)/.test(g6Money) && /Receipts filed to 5555555: \$40/.test(g6Money) && /in no pot/.test(g6Money), g6Money);
    check('A an award with no account: Link an account', /Link an account/.test(await text(row('g8') + ' .lg-money') || ''));
    check('A Details on every row (admin)', (await page.evaluate(() => document.querySelectorAll('[data-lg-grant] [data-lg-act="details"]').length)) >= 8);
    let c = await counts();
    const once = (r) => c.api.filter((x) => x === r).length === 1;
    check('A read once each: the accounts, the summary, both protocol lists, and the receipts (one account has no pot)',
      once('finance/projects.json') && once('finance/summary.json') && once('compliance/iacuc.json') && once('compliance/irb.json') && once('finance/receipts.json'), c.api);
    const userReads = c.ops.filter((o) => /^get users\//.test(o));
    check('A names: one read per person shown, not the admin', JSON.stringify(userReads.sort()) === '["get users/stuA","get users/stuB"]', userReads);
    check('A nothing listens, nothing written', c.listeners === 0 && c.writes === 0, c);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-pipeline.png', fullPage: true });

    /* B — no summary yet */
    await persona('admin', false);
    await open('?tab=grants');
    await settled();
    const noSum = await text(row('g1') + ' .lg-money');
    check('B without a summary: receipts filed to the account, and where to upload the summary', /Receipts filed to 3062920: \$13/.test(noSum) && /upload the monthly summary on Finances › Grant accounts/.test(noSum), noSum);

    /* C — Details */
    await persona('admin', true);
    await open('?tab=grants');
    await settled();
    await page.click(row('g1') + ' [data-lg-act="details"]');
    check('C Details opens', await waitFor(() => !!document.querySelector('[data-lg-details]'), null, 6000));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-details.png' });
    const d = await page.evaluate(() => ({
      accts: Array.from(document.querySelectorAll('[data-lg-acct]')).map((e) => e.value + (e.checked ? '*' : '')),
      comp: Array.from(document.querySelectorAll('[data-lg-comp]')).map((e) => e.value + (e.checked ? '*' : '')),
      amt: document.querySelector('[data-lg-f="amount_total"]').value,
      heads: Array.from(document.querySelectorAll('.lg-effort thead th')).map((t) => t.textContent),
      rows: Array.from(document.querySelectorAll('[data-lg-eff]')).map((r) => r.getAttribute('data-lg-eff')),
      admin0: (document.querySelector('[data-lg-pm="admin"][data-i="0"]') || {}).value,
    }));
    check('C the accounts to tick, the linked one ticked', JSON.stringify(d.accts) === '["3062920*","1101935"]', d.accts);
    check('C the protocols to tick, the linked ones ticked', JSON.stringify(d.comp) === '["iac1*","iac2","irb1*"]', d.comp);
    check('C the amount', d.amt === '1500000', d.amt);
    check('C a column per budget year, from the period', d.heads.length === 5 && /^Year \d{4}$/.test(d.heads[1]) && /overlap/.test(d.heads[4]), d.heads);
    check('C a row per person: the members, then the admin (effort, creator)', JSON.stringify(d.rows) === '["stuA","stuB","admin"]' && d.admin0 === '1.2', d);
    await page.uncheck('[data-lg-comp][value="irb1"]');
    await page.fill('[data-lg-pm="stuB"][data-i="0"]', '1');
    await page.fill('[data-lg-pm="stuB"][data-i="1"]', '1');
    await page.fill('[data-lg-pm="stuB"][data-i="2"]', '1.5');
    await page.fill('[data-lg-ov="stuB"]', 'Shares aim 2 with the CAREER proposal');
    await page.click('[data-lg-d="add-period"]');
    check('C + Period adds a column and keeps what was typed', await page.evaluate(() =>
      document.querySelectorAll('.lg-effort thead th').length === 6 && document.querySelector('[data-lg-pm="stuB"][data-i="2"]').value === '1.5' &&
      document.querySelector('[data-lg-ov="stuB"]').value === 'Shares aim 2 with the CAREER proposal'));
    await page.fill('[data-lg-f="objectives"]', 'x'.repeat(1501));
    check('C the objectives counter turns red over 1500', /1501 \/ 1500/.test(await text('[data-lg-count]')) && await page.evaluate(() => document.querySelector('[data-lg-count]').classList.contains('lg-danger')));
    const w0 = (await counts()).writes;
    await page.click('[data-lg-d="save"]');
    check('C over 1500 characters is refused, nothing written', /1501 characters; the form takes 1500/.test(await text('.rf-modal-err') || '') && (await counts()).writes === w0, await text('.rf-modal-err'));
    await page.fill('[data-lg-f="objectives"]', 'Map the mechanics of tissue, across scales.');
    await page.fill('[data-lg-f="place"]', 'Tucson, AZ, USA');
    await page.click('[data-lg-d="save"]');
    check('C saved: the dialog closes', await waitFor(() => !document.querySelector('[data-lg-details]'), null, 6000));
    c = await counts();
    check('C one write', c.writes - w0 === 1, c.writes - w0);
    const g1 = await stored('researchFoci/g1');
    check('C stored: the protocols, the objectives, the place', JSON.stringify(g1.links.compliance_ids) === '["iac1"]' &&
      g1.grant_meta.major_goals === 'Map the mechanics of tissue, across scales.' && g1.grant_meta.place_of_performance === 'Tucson, AZ, USA', g1.links);
    check('C stored: effort per period, the added period as 0, the overlap', JSON.stringify(g1.member_effort.stuB) === '{"pm":[1,1,1.5,0],"overlap":"Shares aim 2 with the CAREER proposal"}' &&
      JSON.stringify(g1.member_effort.admin.pm) === '[1.2,1.2,1.2,0]', g1.member_effort);
    check('C the card\'s other fields kept (agency, award number, draft, the concept link)', g1.grant_meta.agency === 'NIH' && g1.grant_meta.award_number === 'R01GM000001' &&
      g1.source_draft_id === 'g1-grant' && JSON.stringify(g1.links.concept_ids) === '["k1"]' && JSON.stringify(g1.grant_meta.account_numbers) === '["3062920"]', g1);
    await waitFor(() => document.querySelectorAll('[data-lg-grant="g1"] .lg-chips .lg-chip').length === 1, null, 5000);
    check('C the row redraws: one protocol now', (await texts(row('g1') + ' .lg-chips .lg-chip')).length === 1);

    /* K — feeder grants (V4.150): g2 (CAREER award) feeds g1 (R01 tissue mechanics) */
    const k2 = await text(row('g2') + ' .lg-feeds');
    check('K a feeder\'s row says what it feeds, linked to it', /Feeds into R01 tissue mechanics/.test(k2 || '') &&
      await page.evaluate((s) => /research\.html\?id=g1$/.test((document.querySelector(s + ' .lg-feeds a') || { getAttribute: () => '' }).getAttribute('href') || ''), row('g2')), k2);
    const k1 = await text(row('g1') + ' .lg-feeds');
    check('K the larger grant\'s row names its feeder and the feeder\'s status', /Feeder grant: CAREER award submitted/.test(k1 || ''), k1);
    check('K a grant that feeds nothing and is fed by nothing has no line', !(await page.evaluate((s) => !!document.querySelector(s + ' .lg-feeds'), row('g3'))));
    await page.click(row('g1') + ' [data-lg-act="details"]');
    await waitFor(() => !!document.querySelector('[data-lg-details]'), null, 6000);
    const kf1 = await page.evaluate(() => Array.from(document.querySelectorAll('[data-lg-feeds]')).map((e) => e.value + (e.checked ? '*' : '')));
    check('K Details offers every other grant but itself and the grants that feed it', kf1.indexOf('g1') === -1 && kf1.indexOf('g2') === -1 && kf1.indexOf('g3') !== -1 && kf1.indexOf('g8') !== -1 && !kf1.some((v) => /\*$/.test(v)), kf1);
    await page.click('[data-lg-d="cancel"]');
    await waitFor(() => !document.querySelector('[data-lg-details]'), null, 4000);
    await page.click(row('g3') + ' [data-lg-act="details"]');
    await waitFor(() => !!document.querySelector('[data-lg-details]'), null, 6000);
    await page.check('[data-lg-feeds][value="g1"]');
    let wk = (await counts()).writes;
    await page.click('[data-lg-d="save"]');
    await waitFor(() => !document.querySelector('[data-lg-details]'), null, 6000);
    const g3k = await stored('researchFoci/g3');
    check('K ticking a grant under Details stores it, in one write, the card\'s links kept', JSON.stringify(g3k.links.feeds_grant_ids) === '["g1"]' &&
      JSON.stringify(g3k.links.concept_ids) === '["k1"]' && (await counts()).writes - wk === 1, g3k.links);
    check('K the larger grant now lists both feeders', await waitFor(() => /Feeder grants: CAREER award submitted, DoD idea in_preparation/.test(
      ((document.querySelector('[data-lg-grant="g1"] .lg-feeds') || {}).textContent || '').replace(/\s+/g, ' ')), null, 5000), await text(row('g1') + ' .lg-feeds'));
    await page.click(row('g2') + ' [data-lg-act="details"]');
    await waitFor(() => !!document.querySelector('[data-lg-details]'), null, 6000);
    check('K Details shows what a grant feeds, ticked', await page.evaluate(() => !!document.querySelector('[data-lg-feeds][value="g1"]:checked')));
    await page.uncheck('[data-lg-feeds][value="g1"]');
    await page.click('[data-lg-d="save"]');
    await waitFor(() => !document.querySelector('[data-lg-details]'), null, 6000);
    const g2k = await stored('researchFoci/g2');
    check('K unticking it removes it: the feeder\'s line goes, the larger grant keeps the other feeder', JSON.stringify(g2k.links.feeds_grant_ids) === '[]' &&
      await waitFor(() => !document.querySelector('[data-lg-grant="g2"] .lg-feeds') &&
        /Feeder grant: DoD idea/.test(((document.querySelector('[data-lg-grant="g1"] .lg-feeds') || {}).textContent || '').replace(/\s+/g, ' ')), null, 5000), g2k.links);
    const wAfterK = (await counts()).writes;   // C's one write and K's two

    /* D — Current & pending */
    await page.click('[data-lm-subtab="support"]');
    check('D Current & pending opens, its address says so', await waitFor(() => /sub=support/.test(location.search) && !!document.querySelector('#lm-grants-support-root .lg-support'), null, 6000));
    await settled();
    await waitFor(() => !!document.querySelector('[data-lg-person]'), null, 5000);
    check('D the admin picks whose; it starts on the admin', await page.evaluate(() => document.querySelector('[data-lg-person]').value === 'admin'));
    check('D the alumnus is not on the picker', !(await page.evaluate(() => Array.from(document.querySelectorAll('[data-lg-person] option')).some((o) => o.value === 'stuC'))));
    const cur = await page.evaluate(() => Array.from(document.querySelectorAll('.lg-cp-sec')).map((s) => s.querySelector('h3').textContent.replace(/\s+/g, ' ').trim() + ':' +
      Array.from(s.querySelectorAll('[data-lg-cp]')).map((e) => e.getAttribute('data-lg-cp')).join(',')));
    check('D Current: the awards (by title); Pending: the submitted one; the completed and the proposals left out', JSON.stringify(cur.slice(0, 2)) === '["Current 2:g8,g1","Pending 1:g2"]', cur);
    const f1 = await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .lg-cp-f')).map((f) => f.querySelector('dt').textContent + '=' + f.querySelector('dd').textContent.replace(/\s+/g, ' ').trim()), cp('g1'));
    const want = ['Title=R01 tissue mechanics', 'Status of support=Current', 'Proposal/active project award number=R01GM000001', 'Source of support=NIH',
      'Primary place of performance=Tucson, AZ, USA'];
    check('D the form\'s fields in its order', want.every((w, i) => f1[i] === w) && f1.length === 11, f1);
    check('D the dates as MM/YYYY, the amount, the objectives', /^Start date=04\/\d{4}$/.test(f1[5]) && /^End date=03\/\d{4}$/.test(f1[6]) && /^Total anticipated amount=\$1,500,000/.test(f1[7]) &&
      /Overall objectives=Map the mechanics of tissue, across scales\./.test(f1[9]), f1);
    check('D person-months by year for the admin', /^Person-months per year=Year \d{4}: 1\.20 Year \d{4}: 1\.20 Year \d{4}: 1\.20 Year \d{4}: 0\.00$/.test(f1[8]), f1[8]);
    check('D overlap: None, by default', /^Statement of potential overlap=None \(the default\)$/.test(f1[10]), f1[10]);
    check('D a complete entry says so', /complete/.test(await text(cp('g1') + ' .lg-cp-head')));
    const g2Head = await text(cp('g2') + ' .lg-cp-head');
    const g2Missing = await page.evaluate((s) => Array.from(document.querySelectorAll(s + ' .lg-missing dt')).map((e) => e.textContent), cp('g2'));
    check('D the submitted one: amount and person-months missing, marked', /2 to fill/.test(g2Head) && JSON.stringify(g2Missing) === '["Total anticipated amount","Person-months per year"]', { g2Head, g2Missing });
    check('D an empty optional field (award number) is not marked missing', /^— \(none yet; this field is optional\)$/.test(await text(cp('g2') + ' .lg-cp-f:nth-child(3) dd')), await text(cp('g2') + ' .lg-cp-f:nth-child(3) dd'));
    check('D objectives fall back to the one-liner, and say so', /A career of measuring cells \(from the card’s one-liner\)/.test(await text(cp('g2') + ' .lg-cp-f:nth-child(10) dd')));
    const writing = await texts('.lg-include li');
    check('D Being written: the three in preparation, to tick', writing.length === 3 && /DoD idea/.test(writing.join('|')), writing);
    await page.check('[data-lg-include="g3"]');
    await waitFor(() => !!document.querySelector('[data-lg-cp="g3"]'), null, 3000);
    check('D ticked, it is listed as pending', await page.evaluate(() => /Pending 2/.test(Array.from(document.querySelectorAll('.lg-cp-sec h3')).map((h) => h.textContent.replace(/\s+/g, ' ')).join('|')) &&
      /Pending/.test(document.querySelector('[data-lg-cp="g3"] .lg-pill').textContent)));
    const txt = await main(() => window.LAB_GRANTS.cpText('admin'));
    check('D Copy all: a readable list, numbered, the missing marked', /^Current and pending \(other\) support — Pat PI — /.test(txt) && /\n2\. R01 tissue mechanics\nStatus of support: Current\n/.test(txt) &&
      /\n4\. DoD idea\n/.test(txt) && /Total anticipated amount: \[missing\]/.test(txt), txt.slice(0, 400));
    await page.click('[data-lg-act="copy-all"]');
    await page.click(cp('g1') + ' [data-lg-copy]');
    await page.selectOption('[data-lg-person]', 'stuA');
    await waitFor(() => !document.querySelector('[data-lg-cp="g8"]'), null, 3000);
    const stuCur = await page.evaluate(() => Array.from(document.querySelectorAll('[data-lg-cp]')).map((e) => e.getAttribute('data-lg-cp')));
    check('D Ana: the award and the submitted one; not her own undecided proposal; the tick reset', JSON.stringify(stuCur) === '["g1","g2"]', stuCur);
    check('D Ana\'s own person-months', /Year \d{4}: 6\.00/.test(await text(cp('g1') + ' .lg-cp-f:nth-child(9) dd')));
    c = await counts();
    check('D the picker read the users list once; nothing written', c.api.filter((r) => r === 'lab/users.json').length === 1 && c.writes === wAfterK, c.api);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-support.png', fullPage: true });

    /* E — + New grant and Start the draft: the draft with the card, no dialog */
    await open('?tab=grants');
    await settled();
    dialogs = 0;
    await page.click('[data-lg-act="new"]');
    await waitFor(() => !!document.querySelector('.rf-modal [data-field="title"]'), null, 5000);
    await page.fill('.rf-modal [data-field="title"]', 'Brand new grant');
    await page.click('.rf-modal [data-act="save"]');
    check('E the card is made', await waitFor(() => !!document.querySelector('[data-lg-grant="brand-new-grant"]'), null, 8000));
    check('E its draft is made with it', await waitFor(() => /Brand new grant/.test((document.querySelector('[data-lg-grant="brand-new-grant"] .lg-draft') || {}).textContent || ''), null, 8000),
      await text('[data-lg-grant="brand-new-grant"] .lg-draft'));
    const nb = await stored('researchFoci/brand-new-grant');
    check('E the card points at its draft', nb && nb.source_draft_id === 'brand-new-grant-grant' && nb.grant_meta.promoted_draft_id === 'brand-new-grant-grant', nb);
    await page.click(row('g3') + ' [data-lg-act="start-draft"]');
    check('E Start the draft: the row shows the draft', await waitFor(() => /DoD idea/.test((document.querySelector('[data-lg-grant="g3"] .lg-draft') || {}).textContent || ''), null, 8000));
    check('E no dialog on the way', dialogs === 0, dialogs);
    c = await counts();
    check('E the drafts went to projects/papers.json', c.saves.filter((r) => r === 'projects/papers.json').length === 2, c.saves);

    /* F — a student */
    await persona('stuA', true);
    await open('?tab=grants');
    await waitFor(() => (document.querySelectorAll('[data-lg-grant="g1"] .lg-chips .lg-chip').length === 1), null, 6000);
    await settled();
    c = await counts();
    check('F no money anywhere, no Details, no Start the draft', await page.evaluate(() => !document.querySelector('.lg-money, [data-lg-act="details"], [data-lg-act="start-draft"], [data-lg-act="new"]')));
    check('F Propose a grant instead of New grant', !!(await page.evaluate(() => !!document.querySelector('[data-lg-act="propose"]'))));
    check('F the protocols still show', /IACUC 2024-0101/.test(await text(row('g1') + ' .lg-chips') || ''));
    check('F her own proposal is listed under Proposals', JSON.stringify(await rowsIn('proposed')) === '["g7"]');
    check('F no finance route read', !c.api.some((r) => /^finance\//.test(r)) && c.api.indexOf('lab/users.json') === -1, c.api);
    await page.click('[data-lm-subtab="support"]');
    await waitFor(() => !!document.querySelector('#lm-grants-support-root .lg-support'), null, 6000);
    check('F Current & pending: hers, no picker', await page.evaluate(() => !document.querySelector('[data-lg-person]') &&
      JSON.stringify(Array.from(document.querySelectorAll('[data-lg-cp]')).map((e) => e.getAttribute('data-lg-cp'))) === '["g1","g2"]'));
    check('F no Details on her entries', !(await page.evaluate(() => !!document.querySelector('#lm-grants-support-root [data-lg-act="details"]'))));
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-student.png', fullPage: true });

    /* G — the grant review's section */
    // main() cannot await: start the work, then wait for its result.
    await main(() => {
      window.__rev = null;
      const mk = () => { const s = document.createElement('section'); document.body.appendChild(s); return s; };
      const a = mk(), b = mk();
      Promise.all([window.LAB_GRANTS.fillReview(a, window.RESEARCH_MAP.byId('g1')), window.LAB_GRANTS.fillReview(b, window.RESEARCH_MAP.byId('g3'))]).then(() => {
        window.__rev = { g1: a.isConnected ? a.textContent.replace(/\s+/g, ' ') : null, g3: b.isConnected };
        a.remove();
      });
      return 1;
    });
    await waitFor(() => !!window.__rev, null, 6000);
    const rev = await main(() => window.__rev);
    check('G a student: the grant\'s protocols; a grant without any has no section', /Funding & compliance/.test(rev.g1 || '') && /IACUC 2024-0101/.test(rev.g1 || '') && !/balance|Details/.test(rev.g1 || '') && rev.g3 === false, rev);
    await main(() => {
      window.__rev = null;
      const s = document.createElement('section'); document.body.appendChild(s);
      window.LAB_GRANTS.fillReview(s, window.RESEARCH_MAP.byId('g2')).then(() => {
        window.__rev = { t: s.isConnected ? s.textContent.replace(/\s+/g, ' ') : null };
        s.remove();
      });
      return 1;
    });
    await waitFor(() => !!window.__rev, null, 6000);
    const revK = await main(() => window.__rev);
    check('K a student: a feeder\'s review says what it feeds, though it has no protocols', /Feeds into R01 tissue mechanics/.test(revK.t || '') && !/balance|Details/.test(revK.t || ''), revK);
    await persona('admin', true);
    await open('?tab=grants');
    await settled();
    await main(() => {
      window.__rev = null;
      const s = document.createElement('section'); document.body.appendChild(s);
      window.LAB_GRANTS.fillReview(s, window.RESEARCH_MAP.byId('g1')).then(() => {
        window.__rev = { t: s.textContent.replace(/\s+/g, ' '), det: !!s.querySelector('[data-lg-act="details"]') };
        s.remove();
      });
      return 1;
    });
    await waitFor(() => !!window.__rev, null, 6000);
    const revA = await main(() => window.__rev);
    check('G the admin: protocols, the pot and Details', /IACUC/.test(revA.t) && /ONR grant: balance \$250,000/.test(revA.t) && revA.det, revA);

    /* J — Finances › Grant accounts: the monthly summary */
    {
      const A = '/rm/pages/projects-grants.html?embed=1';
      const GOOD = { kind: 'rm-finance-summary', version: 1, generated_at: '2026-12-04T18:25:39-07:00', fiscal_year: 2027, as_of_month: '2026-11', pots: [
        { fund: 'onr', name: 'ONR grant', kind: 'sponsored', accounts: [{ account: '3062920', short: 'ONR' }], balance: 250000, burn_per_month: 20000,
          runway_months: 12.5, runs_out: null, end_date: '2029-03-31', budget_loaded: 400000, fy_spent: 1, fy_projected_total: 2, year_end_balance: 3,
          by_month: [{ month: '2026-07', balance: 300000, actual: true }] },
        { fund: 'startup', name: 'Startup-side accounts', kind: 'institutional', accounts: [{ account: '1101935', short: 'NEI startup' }], balance: -1000,
          burn_per_month: 9000, runway_months: null, runs_out: '2027-01', end_date: null, budget_loaded: null, fy_spent: 1, fy_projected_total: 2,
          year_end_balance: 3, by_month: [] } ] };
      const file = (name, obj) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) });
      const fsDoc = () => main(() => window.__F.read('userData/admin/financeSummary/current') || null);
      await pageErrs();
      await page.goto(B + '/__blank');
      await page.evaluate(() => sessionStorage.removeItem('__fsDoc'));
      await page.goto(B + A);
      check('J the panel offers the upload and says what to upload', await waitFor(() => /Upload monthly summary/.test((document.getElementById('fs-panel') || {}).textContent || ''), null, 6000) &&
        /reports\/rm_summary\.json/.test(await text('#fs-panel')) && /no names or pay lines/.test(await text('#fs-panel')));
      await page.setInputFiles('[data-fs-file]', file('fy27_projection.json', { fiscal_year: 2027, funds: {}, people: [{ person: 'Somebody' }] }));
      await waitFor(() => !!document.querySelector('.fs-errors'), null, 4000);
      check('J the projection file is refused, and nothing is saved', /not the monthly summary/.test(await text('.fs-errors') || '') && !(await fsDoc()), await text('.fs-errors'));
      const bad = JSON.parse(JSON.stringify(GOOD)); bad.pots[0].people = [{ person: 'Somebody', per_pay_period: 1000 }];
      await page.setInputFiles('[data-fs-file]', file('rm_summary.json', bad));
      await waitFor(() => /unexpected field people/.test((document.querySelector('.fs-errors') || {}).textContent || ''), null, 4000);
      check('J a summary with a people list is refused, and nothing is saved', /unexpected field people/.test(await text('.fs-errors') || '') && !(await fsDoc()), await text('.fs-errors'));
      await page.setInputFiles('[data-fs-file]', file('rm_summary.json', GOOD));
      await waitFor(() => !!document.querySelector('.fs-table'), null, 4000);
      const doc = await fsDoc();
      check('J the summary is saved, as the clean copy', doc && doc.kind === 'rm-finance-summary' && doc.pots.length === 2 && !('people' in doc) &&
        Object.keys(doc).sort().join(',') === 'as_of_month,fiscal_year,generated_at,kind,pots,updatedAt,version', doc && Object.keys(doc));
      const rows = await texts('.fs-table tbody tr');
      check('J the table: each pot, its balance, per month, months left, when it runs out', rows.length === 2 && /ONR grant.*3062920 ONR.*\$250,000.*\$20,000.*13 months left.*not this year.*2029-03-31/.test(rows[0]) &&
        /Startup-side accounts.*−\$1,000.*Jan 2027/.test(rows[1]), rows);
      check('J the account it covers says where its pot stands', /ONR grant \(monthly summary, Nov 2026\): balance \$250,000 · \$20,000 a month · 13 months left/.test(await text('.fs-proj-line') || '') &&
        (await page.evaluate(() => document.querySelectorAll('.fs-proj-line').length)) === 1, await text('.fs-proj-line'));
      await page.reload();
      check('J after a reload it is still there', await waitFor(() => !!document.querySelector('.fs-table'), null, 6000) && /as of Nov 2026/.test(await text('#fs-panel')));
      if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-accounts.png', fullPage: true });
      await page.click('[data-fs-act="remove"]');
      await waitFor(() => /Upload monthly summary/.test((document.getElementById('fs-panel') || {}).textContent || ''), null, 4000);
      check('J Remove deletes it', !(await fsDoc()) && !(await page.evaluate(() => !!document.querySelector('.fs-table'))));
      await pageErrs();
    }

    /* H — phone width */
    await page.setViewportSize({ width: 390, height: 844 });
    await open('?tab=grants');
    await settled();
    const o1 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('H Grants at 390 px: nothing runs off the side', o1.sw <= o1.w + 1, o1);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-phone.png', fullPage: true });
    await open('?tab=grants&sub=support');
    await settled();
    await waitFor(() => !!document.querySelector('[data-lg-cp]'), null, 5000);
    const o2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
    check('H Current & pending at 390 px: nothing runs off the side', o2.sw <= o2.w + 1, o2);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/lg-support-phone.png', fullPage: true });

    /* I — errors */
    await pageErrs();
    check('I no uncaught error', !out.errors.length, out.errors);
  } catch (e) {
    out.fatal = String((e && e.stack) || e);
  }
  save();
  return { checks: out.checks.length, failed: out.checks.filter((c) => !c.ok).length };
}
