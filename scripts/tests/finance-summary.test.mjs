/* finance-summary.test.mjs — V4.147: what Finances › Grant accounts accepts as the monthly summary.
 *
 *   node scripts/tests/finance-summary.test.mjs
 *
 * The summary comes from LabManagement/Budgets, a folder that holds payroll for named people, so the upload takes
 * only the exporter's shape (rm/js/finance-summary.js). This pins that: the exporter's shape passes and comes back
 * as a clean copy; any unknown key at any level (people, lines, per_pay_period, role, an account's name) rejects the
 * whole file; account numbers match with or without a sub-account suffix.
 *
 * If the real reports/rm_summary.json sits beside this repo (../LabManagement/Budgets), it is validated too. Only
 * "accepted" or the validator's messages are printed, never a value from it.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const S = require('../../rm/js/finance-summary.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name + (detail !== undefined ? '   → ' + JSON.stringify(detail) : '')); } };
const clone = (x) => JSON.parse(JSON.stringify(x));

const months = (start, n, bal) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(2026, 6 + i, 1));
  return { month: d.toISOString().slice(0, 7), balance: bal - i * 1000, actual: i < 5 };
});
const GOOD = {
  kind: 'rm-finance-summary', version: 1, generated_at: '2026-12-04T18:25:39-07:00', fiscal_year: 2027, as_of_month: '2026-11',
  pots: [
    { fund: 'onr', name: 'ONR grant', kind: 'sponsored', accounts: [{ account: '3062920', short: 'ONR' }],
      balance: 50000, burn_per_month: 10000, runway_months: 5, runs_out: '2027-04', end_date: '2029-03-31',
      budget_loaded: 120000, fy_spent: 40000, fy_projected_total: 110000, year_end_balance: -5000, by_month: months('2026-07', 12, 60000) },
    { fund: 'startup', name: 'Startup-side accounts', kind: 'institutional',
      accounts: [{ account: '1101935', short: 'NEI startup' }, { account: '2176300', short: 'College startup (IDC)' }],
      balance: 20000, burn_per_month: 8000, runway_months: 2.5, runs_out: null, end_date: null,
      budget_loaded: null, fy_spent: 30000, fy_projected_total: 90000, year_end_balance: 1000, by_month: months('2026-07', 12, 30000) },
  ],
};

console.log('\nthe exporter\'s shape');
let r = S.validate(clone(GOOD));
ok('accepted', r.ok, r.errors);
ok('the clean copy keeps every pot and its numbers', r.summary && r.summary.pots.length === 2 && r.summary.pots[0].balance === 50000 &&
  r.summary.pots[1].accounts.length === 2 && r.summary.pots[0].by_month.length === 12);
ok('the clean copy is a new object, not the input', r.summary !== GOOD && r.summary.pots[0] !== GOOD.pots[0]);

console.log('\nwhat is refused');
const refuse = (name, mutate, re) => {
  const x = clone(GOOD); mutate(x);
  const v = S.validate(x);
  ok(name, !v.ok && v.summary === null && (!re || v.errors.some((e) => re.test(e))), v.errors);
};
refuse('a people list at the top', (x) => { x.people = [{ person: 'A Person', lines: [] }]; }, /Unexpected field: people/);
refuse('pay lines on a pot', (x) => { x.pots[0].lines = [{ per_pay_period: 1000 }]; }, /unexpected field lines/);
refuse('per_pay_period on a pot', (x) => { x.pots[1].per_pay_period = 1; }, /per_pay_period/);
refuse('role text on an account', (x) => { x.pots[0].accounts[0].role = 'Pays someone'; }, /an account carries role/);
refuse('an account name', (x) => { x.pots[1].accounts[0].name = 'Somebody Startup'; }, /an account carries name/);
refuse('an extra key on a month', (x) => { x.pots[0].by_month[0].payroll = 1; }, /a month carries payroll/);
refuse('the projection file instead of the summary', (x) => { delete x.kind; x.fiscal_year = 2027; x.funds = {}; }, /not the monthly summary/);
refuse('a different version', (x) => { x.version = 2; }, /version/);
refuse('a missing field on a pot', (x) => { delete x.pots[0].balance; }, /missing balance/);
refuse('a number given as text', (x) => { x.pots[0].balance = '50000'; }, /balance is not a number/);
refuse('a malformed month', (x) => { x.as_of_month = 'November'; }, /as_of_month/);
refuse('no pots', (x) => { x.pots = []; }, /pots is not a list/);
ok('not an object at all', !S.validate([1, 2]).ok && !S.validate(null).ok && !S.validate('x').ok);

console.log('\nmatching an account to its pot');
const sum = S.validate(clone(GOOD)).summary;
ok('the grant account', S.potFor(sum, '3062920') && S.potFor(sum, '3062920').fund === 'onr');
ok('a sub-account suffix and spaces are ignored', S.potFor(sum, ' 2176300-BMEAM ').fund === 'startup');
ok('an unknown account has no pot', S.potFor(sum, '9999999') === null && S.potFor(sum, '') === null && S.potFor(null, '3062920') === null);

console.log('\ndisplay');
ok('money', S.money(1234567.6) === '$1,234,568' && S.money(-5000) === '−$5,000' && S.money(null) === '—');
ok('month', S.month('2027-04') === 'Apr 2027' && S.month('') === '');
ok('runway', S.runway({ runway_months: 2.5 }) === '2.5 months left' && S.runway({ runway_months: 14.2 }) === '14 months left' &&
  S.runway({ runway_months: 0 }) === 'nothing left' && S.runway({ runway_months: null }) === '');

const REAL = path.resolve(new URL('../../', import.meta.url).pathname, '../LabManagement/Budgets/reports/rm_summary.json');
if (existsSync(REAL)) {
  console.log('\nthe real summary beside this repo');
  let v; try { v = S.validate(JSON.parse(readFileSync(REAL, 'utf8'))); } catch (e) { v = { ok: false, errors: ['not JSON'] }; }
  ok('accepted (the exporter and the upload agree)', v.ok, v.errors);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
