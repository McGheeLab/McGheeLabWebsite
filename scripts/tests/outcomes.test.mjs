/* outcomes.test.mjs — V4.152: the pure parts of rm/js/outcomes.js (the Outcomes page).
 * Run: node scripts/tests/outcomes.test.mjs
 *
 * Pins: the Monday..Sunday week of any date (a Sunday, a year boundary, a bad date); shiftWeek; the grouping (a
 * recorded outcome is its kind; no outcome — planned, done or skipped — is "waiting"; cancelled and the _prefs doc
 * are dropped); the order (date, start time with untimed last, title); byDay; the links an outcome carries. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const O = require('../../rm/js/outcomes.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* weekRange */
let r = O.weekRange('2026-12-09');   // a Wednesday
check('Wednesday → Mon 7 .. Sun 13', r.start === '2026-12-07' && r.end === '2026-12-13', r);
check('seven days in order', same(r.days, ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']), r.days);
r = O.weekRange('2026-12-13');       // a Sunday ends its week
check('Sunday belongs to the week before it', r.start === '2026-12-07' && r.end === '2026-12-13', r);
r = O.weekRange('2026-12-07');       // a Monday starts it
check('Monday starts its week', r.start === '2026-12-07', r);
r = O.weekRange('2027-01-01');       // a Friday across the year boundary
check('year boundary', r.start === '2026-12-28' && r.end === '2027-01-03' && r.days[4] === '2027-01-01', r);
r = O.weekRange('2028-02-29');       // a leap day
check('leap day', r.start === '2028-02-28' && r.end === '2028-03-05', r);
const t = O.weekRange('not a date');
check('a bad date means this week', O.isDate(t.start) && t.days.length === 7, t);
check('2026-02-30 is not a date', !O.isDate('2026-02-30'));

/* shiftWeek */
check('next week from a Wednesday', O.shiftWeek('2026-12-09', 1) === '2026-12-14');
check('previous week across the year', O.shiftWeek('2027-01-02', -1) === '2026-12-21');
check('shift 0 = the Monday', O.shiftWeek('2026-12-13', 0) === '2026-12-07');

/* group */
const items = [
  { id: 'a', date: '2026-12-08', title: 'Image plate', status: 'done', outcome: { kind: 'result', summary: 'GFP up' } },
  { id: 'b', date: '2026-12-07', title: 'Run ELISA', status: 'skipped', outcome: { kind: 'barrier', summary: 'Reader down' } },
  { id: 'c', date: '2026-12-09', title: 'Seed', status: 'done', outcome: { kind: 'no_result' } },
  { id: 'd', date: '2026-12-10', title: 'Planned only', status: 'planned', outcome: null },
  { id: 'e', date: '2026-12-10', title: 'Done, no outcome', status: 'done' },
  { id: 'f', date: '2026-12-11', title: 'Skipped, no outcome', status: 'skipped' },
  { id: 'g', date: '2026-12-11', title: 'Cancelled', status: 'cancelled', outcome: { kind: 'result' } },
  { id: '_prefs', auto_distribute: true },
  { id: 'h', date: '2026-12-08', title: 'Odd kind', status: 'done', outcome: { kind: 'maybe' } },
];
const g = O.group(items);
check('results', same(g.result.map((x) => x.id), ['a']), g.result);
check('barriers', same(g.barrier.map((x) => x.id), ['b']), g.barrier);
check('no result', same(g.no_result.map((x) => x.id), ['c']), g.no_result);
check('waiting: planned, done and skipped without an outcome, and an unknown kind', same(g.waiting.map((x) => x.id), ['h', 'e', 'd', 'f']), g.waiting.map((x) => x.id));
check('cancelled and _prefs dropped from the total', g.total === 7, g.total);
check('KINDS order', same(O.KINDS, ['result', 'barrier', 'no_result', 'waiting']));
check('an empty week', O.group([]).total === 0 && O.group(null).total === 0);

/* sortItems */
const s = O.sortItems([
  { date: '2026-12-08', title: 'b' },
  { date: '2026-12-08', startTime: '13:00', title: 'z' },
  { date: '2026-12-07', title: 'late day first? no' },
  { date: '2026-12-08', startTime: '09:00', title: 'y' },
  { date: '2026-12-08', title: 'a' },
]);
check('date, then start time (untimed last), then title', same(s.map((x) => x.title), ['late day first? no', 'y', 'z', 'a', 'b']), s.map((x) => x.title));

/* byDay */
const wk = O.weekRange('2026-12-09');
const bd = O.byDay(items.concat([{ id: 'x', date: '2026-12-20', title: 'next week', status: 'planned' }]), wk);
check('byDay has the seven days', same(Object.keys(bd), wk.days), Object.keys(bd));
check('byDay: items on their day, cancelled dropped', same(bd['2026-12-11'].map((x) => x.id), ['f']) && bd['2026-12-13'].length === 0, bd['2026-12-11']);
check('byDay: an item outside the week is left out', !Object.values(bd).flat().some((x) => x.id === 'x'));

/* labels */
check('dayLabel', O.dayLabel('2026-12-13') === 'Sun 13' && O.dayLabel('2026-12-07') === 'Mon 7', [O.dayLabel('2026-12-13'), O.dayLabel('2026-12-07')]);
check('weekLabel, one month', O.weekLabel(O.weekRange('2026-12-09')) === 'Dec 7 – 13, 2026', O.weekLabel(O.weekRange('2026-12-09')));
check('weekLabel, two months', O.weekLabel(O.weekRange('2026-12-01')) === 'Nov 30 – Dec 6, 2026', O.weekLabel(O.weekRange('2026-12-01')));
check('weekLabel, two years', O.weekLabel(O.weekRange('2027-01-01')) === 'Dec 28, 2026 – Jan 3, 2027', O.weekLabel(O.weekRange('2027-01-01')));

/* linksOf */
const links = O.linksOf({ outcome: {
  links: [
    { kind: 'figure_board_item', url: '/rm/pages/figure-board.html?paper=p&item=i', title: 'Fig 2 panel' },
    { kind: 'notebook_item', url: '/rm/pages/notebook.html?entry=e&item=i', boardTitle: 'Run 4' },
    { kind: 'link', title: 'no url' },
  ],
  notebook_entry_ids: ['nb-1', ''],
} });
check('links: cards, then notebook entries; one without a url dropped', same(links.map((l) => l.kind), ['board', 'notebook', 'notebook']), links);
check('links: a card without a title takes its board title', links[1].title === 'Run 4', links[1]);
check('links: a notebook entry id becomes its URL', links[2].url === '/rm/pages/notebook.html?entry=nb-1', links[2]);
check('links: none', O.linksOf({}).length === 0 && O.linksOf({ outcome: null }).length === 0);

console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
