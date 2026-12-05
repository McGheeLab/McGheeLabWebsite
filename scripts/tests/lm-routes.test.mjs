#!/usr/bin/env node
/* V4.145 — Lab Management's route table (rm/js/lm-routes.js).
 *
 *   node scripts/tests/lm-routes.test.mjs
 *
 * 1. Every folded page maps to the tab that holds it, carrying the keys it
 *    should (item, theme) and none it should not.
 * 2. The parts that did not move stay put: the legacy grant editor
 *    (?grant=), the Library's Papers and Comments tabs.
 * 3. In a browser: a page opened on its own moves; one inside a frame
 *    (window.name rm-embed… / rm-shell…, or ?embed=1) or with ?solo=1 does
 *    not — a redirect inside Lab Management's own frame would loop.
 * 4. Every framed tab's page, as the frame loads it, is recognised as that
 *    tab (lab-management.js drops a frame whose page is not its tab's).
 * 5. firebase-bridge.js's PAGE_ID_CANON (old page id → tab page id, for
 *    saved grants, pins, workflows) agrees with this table.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = fs.readFileSync(path.join(ROOT, 'rm/js/lm-routes.js'), 'utf8');
let failures = 0, passes = 0;
function ok(cond, msg) { if (cond) passes++; else { failures++; console.error('  ✗ ' + msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + ' — got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b)); }

const ORIGIN = 'https://mcgheelab.com';

/* No document: the table only, no side effects. */
function loadPure() {
  const ctx = vm.createContext({ URL, URLSearchParams, console });
  vm.runInContext(SRC, ctx, { filename: 'lm-routes.js' });
  return ctx.LM_ROUTES;
}

/* A stub browser at `href`, with window.name `name`. Returns where the
 * page replaced itself to (null if it stayed) and what it put in <head>. */
function loadAt(href, name = '') {
  const u = new URL(href, ORIGIN);
  let replacedTo = null;
  const appended = [];
  const attrs = {};
  const location = {
    href: u.href, origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash,
    replace(to) { replacedTo = to; },
  };
  const document = {
    documentElement: { setAttribute(k, v) { attrs[k] = v; } },
    head: { appendChild(n) { appended.push(n); } },
    createElement() { return { textContent: '' }; },
  };
  const window = { name, location, document, URL, URLSearchParams, console };
  window.window = window;
  const ctx = vm.createContext(window);
  vm.runInContext(SRC, ctx, { filename: 'lm-routes.js' });
  return { replacedTo, appended, attrs, R: ctx.LM_ROUTES };
}

const R = loadPure();

/* ── 1. every folded page ─────────────────────────────────────── */
console.log('old pages → tabs');
const P = '/rm/pages/research.html';
const CASES = [
  ['/rm/pages/outputs.html',                    P + '?outputs=1'],
  ['/rm/pages/projects.html',                   P + '?tab=tools'],
  ['/rm/pages/projects.html?item=abc',          P + '?tab=tools&item=abc'],
  ['/rm/pages/projects.html?item=abc&foo=1',    P + '?tab=tools&item=abc'],
  ['/rm/pages/library.html?tab=themes',         P + '?tab=topics'],
  ['/rm/pages/library.html?tab=themes&theme=t1', P + '?tab=topics&theme=t1'],
  ['/rm/pages/grant-builder.html',              P + '?tab=grants&sub=grants'],
  ['/rm/pages/grant-builder.html?new=1',        '/rm/pages/paper-builder.html?new=1&type=grant'],
  ['/rm/pages/grants.html',                     P + '?tab=grants&sub=grants'],
  ['/rm/pages/funding.html',                    P + '?tab=grants&sub=funding'],
  ['/rm/pages/grant-biosketch.html',            P + '?tab=grants&sub=biosketches'],
  ['/rm/pages/grant-facilities.html',           P + '?tab=grants&sub=facilities'],
  ['/rm/pages/projects-grants.html',            P + '?tab=finances&sub=accounts'],
  ['/rm/pages/budget.html',                     P + '?tab=finances&sub=budget'],
  ['/rm/pages/analytics.html',                  P + '?tab=finances&sub=analytics'],
  ['/rm/pages/receipts.html',                   P + '?tab=finances&sub=receipts'],
  ['/rm/pages/receipts.html#r12',               P + '?tab=finances&sub=receipts#r12'],
];
CASES.forEach(([from, to]) => eq(R.map(from, ORIGIN + '/'), to, 'map ' + from));
eq(R.OLD_PATHS.length, 12, 'twelve old paths (eleven pages and funding.html)');
R.OLD_PATHS.forEach(p => {
  const probe = p === '/rm/pages/library.html' ? p + '?tab=themes' : p;
  ok(!!R.map(probe, ORIGIN + '/'), 'every OLD path has a case: ' + probe);
});

/* ── 2. what stays ───────────────────────────────────────────── */
console.log('what stays');
eq(R.map('/rm/pages/grant-builder.html?grant=g1', ORIGIN + '/'), null, 'the legacy grant editor keeps ?grant=');
eq(R.tabFor('/rm/pages/grant-builder.html?grant=g1', ORIGIN + '/'), null, '…and is no tab');
eq(R.map('/rm/pages/library.html', ORIGIN + '/'), null, 'Library Papers stays');
eq(R.map('/rm/pages/library.html?tab=comments', ORIGIN + '/'), null, 'Library Comments stays');
eq(R.map('/rm/pages/tasks.html', ORIGIN + '/'), null, 'an unrelated page');
eq(R.map(P + '?tab=tools', ORIGIN + '/'), null, 'Lab Management itself never maps');
eq(R.map('https://example.com/rm/pages/projects.html', ORIGIN + '/'), null, 'another origin');
eq(R.tabFor('https://example.com/rm/pages/research.html?tab=tools', ORIGIN + '/'), null, 'another origin is no tab');

/* ── Lab Management URLs ─────────────────────────────────────── */
console.log('tabFor / build');
eq(R.DEFAULT_TAB, 'vision', 'V4.146: Vision & semester is the first tab');
eq(R.TABS[0].key, 'vision', '…and first in the bar');
eq(R.tabFor(P, ORIGIN + '/'), { tab: 'vision', sub: null, params: {} }, 'the bare page is Vision');
eq(R.tabFor(P + '?tab=map', ORIGIN + '/'), { tab: 'map', sub: null, params: {} }, '?tab=map is the map');
eq(R.tabFor(P + '?id=c1', ORIGIN + '/'), { tab: 'map', sub: null, params: { id: 'c1' } }, 'a card is the map without naming it');
eq(R.tabFor(P + '?outputs=1', ORIGIN + '/'), { tab: 'map', sub: null, params: { outputs: '1' } }, 'All outputs is the map without naming it');
eq(R.tabFor(P + '?tab=tools&id=c1', ORIGIN + '/').tab, 'tools', 'a named tab beats an id');
eq(R.tabFor(P + '?tab=nope', ORIGIN + '/').tab, 'vision', 'an unknown tab is Vision');
eq(R.tabFor(P + '?sem=sem-2026-fall', ORIGIN + '/'), { tab: 'vision', sub: null, params: { sem: 'sem-2026-fall' } }, 'a semester passes to Vision');
eq(R.tab('tools').pass.indexOf('sem'), -1, '…and to no other tab (Tools does not pass it)');
eq(R.tabFor(P + '?tab=finances&sub=bogus', ORIGIN + '/').sub, null, 'an unknown sub is dropped');
eq(R.tabFor(P + '?tab=finances&sub=receipts', ORIGIN + '/').sub, 'receipts', 'a known sub');
eq(R.tabFor(P + '?tab=topics&theme=t9', ORIGIN + '/').params, { theme: 't9' }, 'theme passes');
eq(R.build('map'), P + '?tab=map', 'build map');
eq(R.build('map', null, { id: 'c1' }), P + '?id=c1', 'build a card: no tab named');
eq(R.build('map', null, { outputs: '1' }), P + '?outputs=1', 'build All outputs: no tab named');
eq(R.build('vision'), P, 'build Vision: the bare page');
eq(R.build('vision', null, { sem: 'sem-2027-spring' }), P + '?sem=sem-2027-spring', 'build Vision on a semester');
eq(R.build('grants', 'biosketches'), P + '?tab=grants&sub=biosketches', 'build a sub');
eq(R.build('grants', 'support'), P + '?tab=grants&sub=support', 'V4.147: Current & pending is a sub of Grant writing');
eq(R.build('grants', 'receipts'), P + '?tab=grants', 'a sub of another tab is dropped');
eq(R.build('grants', 'funding'), P + '?tab=grants&sub=funding', 'V4.149: Funding is a sub of Grant writing');
eq(R.build('grants', 'funding', { concept: 'k-1' }), P + '?tab=grants&sub=funding&concept=k-1', 'V4.149: a concept passes to Funding');
eq(R.tabFor(P + '?tab=grants&sub=funding&concept=k1', ORIGIN + '/'), { tab: 'grants', sub: 'funding', params: { concept: 'k1' } }, 'V4.149: …and is read back');
eq(R.tab('grants').pass, ['concept'], 'V4.149: Grant writing passes only the concept');
eq(R.tab('map').pass.indexOf('concept'), -1, '…the map does not');
eq(R.tab('grants').subs.map(s => s.key), ['grants', 'support', 'funding', 'biosketches', 'facilities'], 'V4.149: Funding sits after Current & pending');
ok(R.sub('grants', 'funding').native && !R.sub('grants', 'funding').src && !R.sub('grants', 'funding').admin, 'V4.149: Funding is native, for every lab member');
eq(R.build('tools', null, { item: 'i 1', bogus: 'x' }), P + '?tab=tools&item=i+1', 'build keeps only known keys');

/* ── 3. the redirect stub, in a browser ──────────────────────── */
console.log('redirect stub');
eq(loadAt('/rm/pages/projects.html?item=a').replacedTo, P + '?tab=tools&item=a', 'on its own it moves');
eq(loadAt('/rm/pages/receipts.html').replacedTo, P + '?tab=finances&sub=receipts', 'receipts moves');
ok(loadAt('/rm/pages/projects.html').R.redirecting === true, 'redirecting is set for the Library guard');
eq(loadAt('/rm/pages/projects.html?view=tools', 'rm-embed-lm-tools').replacedTo, null, 'inside a Lab Management frame it stays');
eq(loadAt('/rm/pages/projects.html', 'rm-embed-split-1').replacedTo, null, 'inside Split View it stays');
eq(loadAt('/rm/pages/projects.html', 'rm-shell-frame').replacedTo, null, 'inside the workflow shell it stays');
eq(loadAt('/rm/pages/budget.html?embed=1').replacedTo, null, '?embed=1 stays');
eq(loadAt('/rm/pages/budget.html?solo=1').replacedTo, null, '?solo=1 stays');
eq(loadAt('/rm/pages/grant-builder.html?grant=g').replacedTo, null, 'the legacy editor stays');
eq(loadAt('/rm/pages/library.html').replacedTo, null, 'the Library stays');
eq(loadAt('/rm/pages/tasks.html').replacedTo, null, 'an unrelated page stays');
{
  const lm = loadAt('/rm/pages/receipts.html?embed=1', 'rm-embed-lm-finances-receipts');
  eq(lm.attrs['data-lm-embed'], '1', 'a Lab Management frame is marked');
  ok(lm.appended.length === 1 && /page-title\{display:none\}/.test(lm.appended[0].textContent), '…and its title hidden');
  const split = loadAt('/rm/pages/receipts.html', 'rm-embed-split-1');
  eq(split.attrs['data-lm-embed'], undefined, 'a Split View frame keeps its title');
}

/* ── 4. framed tabs recognise their own page ─────────────────── */
console.log('frames');
R.TABS.forEach(t => {
  const slots = t.subs ? t.subs.map(s => ({ src: s.src, sub: s.key })) : [{ src: t.src, sub: null }];
  slots.forEach(({ src, sub }) => {
    if (!src) return;
    const u = new URL(src, ORIGIN);
    u.searchParams.set('embed', '1');
    const got = R.tabFor(u.href, ORIGIN + '/');
    ok(!!got && got.tab === t.key && (got.sub || null) === sub, 'frame page ' + u.pathname + u.search + ' is ' + t.key + (sub ? '/' + sub : '') + ' — got ' + JSON.stringify(got));
  });
});

/* ── 5. agrees with firebase-bridge.js's PAGE_ID_CANON ───────── */
console.log('page ids');
{
  const bridge = fs.readFileSync(path.join(ROOT, 'rm/js/firebase-bridge.js'), 'utf8');
  const m = bridge.match(/var PAGE_ID_CANON = (\{[^;]*\});/);
  ok(!!m, 'PAGE_ID_CANON found in firebase-bridge.js');
  const CANON = m ? vm.runInNewContext('(' + m[1] + ')') : {};

  const reg = fs.readFileSync(path.join(ROOT, 'rm/js/page-registry.js'), 'utf8');
  const start = reg.indexOf('function pageIdFromHref(href) {');
  const end = reg.indexOf('\n  }\n', start);
  const pageIdFromHref = vm.runInNewContext('(' + reg.slice(start, end + 4) + ')', { URLSearchParams });

  Object.keys(CANON).forEach(oldId => {
    const href = oldId.indexOf('__tab__') > 0
      ? '/rm/pages/' + oldId.split('__tab__')[0] + '.html?tab=' + oldId.split('__tab__')[1]
      : '/rm/pages/' + oldId + '.html';
    const t = R.tabFor(href, ORIGIN + '/');
    ok(!!t, 'old page id ' + oldId + ' is a folded page');
    // The map and Vision are the page itself (nav reads research__tab__map as research).
    if (t) eq((t.tab === 'map' || t.tab === R.DEFAULT_TAB) ? 'research' : pageIdFromHref(R.build(t.tab)), CANON[oldId], 'canonical id of ' + oldId);
  });
  // …and every folded page that had a nav id is in the table.
  R.OLD_PATHS.forEach(p => {
    const slug = p.replace('/rm/pages/', '').replace('.html', '');
    if (slug === 'funding') return;   // a redirect stub, never a nav page
    const id = slug === 'library' ? 'library__tab__themes' : slug;
    ok(Object.prototype.hasOwnProperty.call(CANON, id), id + ' is in PAGE_ID_CANON');
  });
}

console.log('\n' + passes + ' passed, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
