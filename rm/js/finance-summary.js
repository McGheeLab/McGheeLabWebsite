/* finance-summary.js — V4.147 (Lab Management phase 3)
 *
 * The monthly summary from LabManagement/Budgets (scripts/export_rm_summary.py
 * writes reports/rm_summary.json). Alex uploads it on Finances › Grant
 * accounts; it is stored through the user route `finance/summary.json`
 * (userData/{uid}/financeSummary/current), so only his account reads it.
 * Plan: CodeLog/ClaudesPlan/V4.147_lab_grants_money.md.
 *
 * The Budgets folder holds payroll for named people. This file is the one
 * thing that leaves it, so the upload takes ONLY the exporter's shape: every
 * key at every level is checked against the lists below, and anything else —
 * `people`, `lines`, `per_pay_period`, `role`, an account's name — rejects the
 * whole file. validate() returns a clean copy built from the known keys, never
 * the object it was given.
 *
 *   FINANCE_SUMMARY.validate(obj)        → { ok, errors: [..], summary }
 *   FINANCE_SUMMARY.potFor(summary, acct) → the pot holding account number `acct`, or null
 *   FINANCE_SUMMARY.money(n), .month(ym), .runway(pot)  → display text
 *
 * Loads in node for scripts/tests/finance-summary.test.mjs.
 */
(function (root) {
  'use strict';

  var KIND = 'rm-finance-summary';
  var TOP = ['kind', 'version', 'generated_at', 'fiscal_year', 'as_of_month', 'pots'];
  var POT = ['fund', 'name', 'kind', 'accounts', 'balance', 'burn_per_month', 'runway_months', 'runs_out',
             'end_date', 'budget_loaded', 'fy_spent', 'fy_projected_total', 'year_end_balance', 'by_month'];
  var ACCOUNT = ['account', 'short'];
  var MONTH = ['month', 'balance', 'actual'];
  var NUM_OR_NULL = ['balance', 'burn_per_month', 'runway_months', 'budget_loaded', 'fy_spent', 'fy_projected_total', 'year_end_balance'];
  var MAX_POTS = 40, MAX_ACCOUNTS = 40, MAX_TEXT = 200;

  var YM = /^\d{4}-\d{2}$/;
  var YMD = /^\d{4}-\d{2}-\d{2}$/;

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function extra(obj, allowed) { return Object.keys(obj).filter(function (k) { return allowed.indexOf(k) === -1; }); }
  function missing(obj, allowed) { return allowed.filter(function (k) { return !(k in obj); }); }
  function numOrNull(v) { return v === null || (typeof v === 'number' && isFinite(v)); }
  function text(v, max) { return typeof v === 'string' && v.length <= (max || MAX_TEXT); }

  function validate(input) {
    var errors = [];
    function err(m) { if (errors.length < 12) errors.push(m); }
    if (!isObj(input)) return { ok: false, errors: ['This is not the monthly summary: the file is not a JSON object.'], summary: null };
    if (input.kind !== KIND) {
      return { ok: false, errors: ['This is not the monthly summary (rm_summary.json from LabManagement/Budgets/reports).'], summary: null };
    }
    var ex = extra(input, TOP), mi = missing(input, TOP);
    if (ex.length) err('Unexpected field' + (ex.length > 1 ? 's' : '') + ': ' + ex.slice(0, 6).join(', ') + '.');
    if (mi.length) err('Missing field' + (mi.length > 1 ? 's' : '') + ': ' + mi.join(', ') + '.');
    if (input.version !== 1) err('Unknown version ' + JSON.stringify(input.version) + '; this page reads version 1.');
    if (!text(input.generated_at, 40)) err('generated_at is not a date.');
    if (typeof input.fiscal_year !== 'number') err('fiscal_year is not a number.');
    if (!(typeof input.as_of_month === 'string' && YM.test(input.as_of_month))) err('as_of_month is not a month (YYYY-MM).');
    if (!Array.isArray(input.pots) || !input.pots.length || input.pots.length > MAX_POTS) {
      err('pots is not a list of pots.');
      return { ok: false, errors: errors, summary: null };
    }

    var pots = input.pots.map(function (p, i) {
      var where = 'Pot ' + (i + 1) + (isObj(p) && typeof p.fund === 'string' ? ' (' + p.fund.slice(0, 30) + ')' : '');
      if (!isObj(p)) { err(where + ' is not an object.'); return null; }
      var pe = extra(p, POT), pm = missing(p, POT);
      if (pe.length) err(where + ': unexpected field' + (pe.length > 1 ? 's' : '') + ' ' + pe.slice(0, 6).join(', ') + '.');
      if (pm.length) err(where + ': missing ' + pm.join(', ') + '.');
      ['fund', 'name', 'kind'].forEach(function (k) { if (!text(p[k])) err(where + ': ' + k + ' is not text.'); });
      NUM_OR_NULL.forEach(function (k) { if (!numOrNull(p[k])) err(where + ': ' + k + ' is not a number.'); });
      if (!(p.runs_out === null || (typeof p.runs_out === 'string' && YM.test(p.runs_out)))) err(where + ': runs_out is not a month.');
      if (!(p.end_date === null || (typeof p.end_date === 'string' && YMD.test(p.end_date)))) err(where + ': end_date is not a date.');
      if (!Array.isArray(p.accounts) || p.accounts.length > MAX_ACCOUNTS) { err(where + ': accounts is not a list.'); return null; }
      var accounts = p.accounts.map(function (a) {
        if (!isObj(a)) { err(where + ': an account is not an object.'); return null; }
        var ae = extra(a, ACCOUNT);
        if (ae.length) err(where + ': an account carries ' + ae.slice(0, 4).join(', ') + ' (only its number and short name may).');
        if (!text(a.account, 40) || !text(a.short, 80)) err(where + ': an account number or short name is not text.');
        return { account: String(a.account), short: String(a.short) };
      });
      if (!Array.isArray(p.by_month) || p.by_month.length > 24) { err(where + ': by_month is not a list.'); return null; }
      var byMonth = p.by_month.map(function (m) {
        if (!isObj(m)) { err(where + ': a month is not an object.'); return null; }
        var me = extra(m, MONTH);
        if (me.length) err(where + ': a month carries ' + me.slice(0, 4).join(', ') + '.');
        if (!(typeof m.month === 'string' && YM.test(m.month)) || !numOrNull(m.balance) || typeof m.actual !== 'boolean') {
          err(where + ': a month is not { month, balance, actual }.');
        }
        return { month: m.month, balance: m.balance, actual: m.actual };
      });
      var out = { fund: p.fund, name: p.name, kind: p.kind, accounts: accounts, by_month: byMonth,
                  runs_out: p.runs_out, end_date: p.end_date };
      NUM_OR_NULL.forEach(function (k) { out[k] = p[k]; });
      return out;
    });

    if (errors.length) return { ok: false, errors: errors, summary: null };
    return { ok: true, errors: [], summary: {
      kind: KIND, version: 1, generated_at: input.generated_at, fiscal_year: input.fiscal_year,
      as_of_month: input.as_of_month, pots: pots,
    } };
  }

  /* An account number as both sides write it: '2176300-BMEAM' and ' 2176300 '
   * are the account 2176300. */
  function acctKey(a) { return String(a == null ? '' : a).split('-')[0].replace(/\s+/g, ''); }
  function potFor(summary, account) {
    var k = acctKey(account);
    if (!k || !summary || !Array.isArray(summary.pots)) return null;
    for (var i = 0; i < summary.pots.length; i++) {
      var p = summary.pots[i];
      if ((p.accounts || []).some(function (a) { return acctKey(a.account) === k; })) return p;
    }
    return null;
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function month(ym) {
    var m = /^(\d{4})-(\d{2})/.exec(String(ym || ''));
    return m ? MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '';
  }
  function money(n) {
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    var s = '$' + Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return n < 0 ? '−' + s : s;
  }
  function runway(p) {
    if (!p) return '';
    if (typeof p.runway_months !== 'number') return '';
    if (p.runway_months <= 0) return 'nothing left';
    return (p.runway_months >= 10 ? Math.round(p.runway_months) : p.runway_months.toFixed(1).replace(/\.0$/, '')) +
      ' month' + (p.runway_months === 1 ? '' : 's') + ' left';
  }

  var API = { validate: validate, potFor: potFor, acctKey: acctKey, money: money, month: month, runway: runway,
              KEYS: { top: TOP, pot: POT, account: ACCOUNT, month: MONTH } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (root) root.FINANCE_SUMMARY = API;
})(typeof window !== 'undefined' ? window : null);
