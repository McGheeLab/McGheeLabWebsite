/* projects-grants.js — manage funded projects/grants and their account numbers
 *
 * V4.147 — the Monthly summary panel: the no-names summary from
 * LabManagement/Budgets (reports/rm_summary.json), uploaded here, checked by
 * FINANCE_SUMMARY.validate and stored through finance/summary.json in the
 * signed-in user's own data. Lab Management's Grants pipeline reads it too.
 * Plan: CodeLog/ClaudesPlan/V4.147_lab_grants_money.md. */

var DATA_PATH = 'finance/projects.json';
var ITEMS_PATH = 'inventory/items.json';
var SUMMARY_PATH = 'finance/summary.json';
var _projects = [];
var _items = [];
var _summary = null;        // the stored monthly summary (validated), or null
var _summaryErrors = null;  // why the last upload was refused

var PROJECT_FIELDS = [
  { key: 'name', label: 'Project Name', type: 'text', required: true },
  { key: 'account_number', label: 'Account Number', type: 'text', required: true, placeholder: 'e.g. 1101935' },
  // V3.813 — what purchasing actually charges, when it is more than the account
  // number (sub-account / worktags). Procurement shows funding_string || account_number.
  { key: 'funding_string', label: 'Funding string (if different from the account number)', type: 'text', placeholder: 'e.g. 1101917-MCMI, or the Workday worktags' },
  { key: 'type', label: 'Type', type: 'select', options: ['startup', 'grant', 'contract', 'gift', 'internal'] },
  { key: 'pi', label: 'PI', type: 'text', placeholder: 'e.g. Alexander McGhee' },
  { key: 'status', label: 'Status', type: 'select', options: ['active', 'pending', 'completed', 'expired'] },
  { key: 'start_date', label: 'Start Date', type: 'date' },
  { key: 'end_date', label: 'End Date', type: 'date' },
  { key: 'total_budget', label: 'Total Budget ($)', type: 'number' },
  { key: 'funder', label: 'Funder / Agency', type: 'text', placeholder: 'e.g. NIH, NSF, DOD, UA' },
  { key: 'grant_number', label: 'Grant / Award Number', type: 'text' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

/* V3.813 — this list is per-user (finance/projects.json), but lab members pick
 * from it on the Procurement page, where the project decides the funding
 * string. Admins therefore PUBLISH the active projects to
 * labConfig/fundedProjects (auth-read, admin-write) on every save, and once on
 * load if nothing has been published yet. */
async function publishFundedProjects(projects) {
  if (typeof firebridge === 'undefined' || !firebridge.isAdmin || !firebridge.isAdmin()) return false;
  try {
    var pub = (projects || []).map(function (p) {
      return { id: p.id || '', name: p.name || '', account_number: p.account_number || '', funding_string: p.funding_string || '',
               type: p.type || '', status: p.status || 'active', funder: p.funder || '', end_date: p.end_date || '' };
    });
    await firebridge.db().collection('labConfig').doc('fundedProjects').set({
      projects: pub, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), publishedBy: firebridge.getUser().uid,
    });
    return true;
  } catch (e) { console.warn('[projects-grants] publish to lab failed:', e); return false; }
}

async function loadAndRender() {
  var results = await Promise.all([
    api.load(DATA_PATH),
    api.load(ITEMS_PATH),
    loadSummary(),
  ]);
  _projects = results[0].projects || [];
  _items = results[1].items || [];
  _summary = results[2];
  render();
  // First admin visit after V3.813: publish what is already here.
  if (_projects.length && typeof firebridge !== 'undefined' && firebridge.isAdmin && firebridge.isAdmin()) {
    try {
      var snap = await firebridge.db().collection('labConfig').doc('fundedProjects').get();
      if (!snap.exists) { if (await publishFundedProjects(_projects)) { if (window.TOAST) TOAST.info('Published ' + _projects.length + ' projects to the lab — members pick from them on the Procurement page.'); } }
    } catch (e) { /* non-admins cannot read labConfig? they can — ignore */ }
  }
}

function render() {
  var content = document.getElementById('content');

  if (_projects.length === 0) {
    content.innerHTML = summaryPanelHtml() + '<div class="empty-state">No projects yet. Click "+ Add Project" to add a funded grant or account.</div>';
    return;
  }

  var html = summaryPanelHtml();
  if (typeof firebridge !== 'undefined' && firebridge.isAdmin && firebridge.isAdmin()) {
    html += '<div class="pt-muted" style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">Lab members pick one of these projects when they request a purchase; the project decides the funding string the purchaser charges (<em>funding string</em> if set, otherwise the account number). Active projects are published to the lab automatically when you save.</div>';
  }

  _projects.forEach(function (proj, i) {
    // Count items charged to this project
    var projItems = _items.filter(function (it) { return it.project_tag === proj.id || it.account_number === proj.account_number; });
    var totalSpent = projItems.reduce(function (s, it) { return s + (it.extended_price || it.unit_price || 0); }, 0);
    var remaining = proj.total_budget ? proj.total_budget - totalSpent : null;

    // Card for each project
    html += '<div class="card" style="margin-bottom:16px;padding:16px 20px;">';

    // Header row
    html += '<div style="display:flex;justify-content:space-between;align-items:start;margin-bottom:12px;">';
    html += '<div>';
    html += '<div style="font-size:18px;font-weight:700;">' + proj.name + '</div>';
    html += '<div style="font-size:14px;color:var(--text-muted);margin-top:2px;">';
    html += '<code style="background:var(--bg);padding:2px 6px;border-radius:4px;">' + (proj.funding_string || proj.account_number) + '</code>';
    if (proj.funding_string && proj.funding_string !== proj.account_number) html += ' <span style="font-size:12px;">(account ' + proj.account_number + ')</span>';
    if (proj.type) html += ' &middot; ' + proj.type;
    if (proj.funder) html += ' &middot; ' + proj.funder;
    if (proj.grant_number) html += ' &middot; #' + proj.grant_number;
    html += ' &middot; ' + statusChip(proj.status);
    html += '</div></div>';
    html += '<div class="row-actions"><button onclick="editProject(' + i + ')">Edit</button><button onclick="deleteProject(' + i + ')">Delete</button></div>';
    html += '</div>';

    // Stats row
    html += '<div style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:12px;">';
    if (proj.total_budget) {
      html += '<div><span style="font-size:12px;text-transform:uppercase;color:var(--text-muted);display:block;">Budget</span><span style="font-size:20px;font-weight:700;">$' + proj.total_budget.toLocaleString() + '</span></div>';
    }
    html += '<div><span style="font-size:12px;text-transform:uppercase;color:var(--text-muted);display:block;">Spent</span><span style="font-size:20px;font-weight:700;">$' + totalSpent.toLocaleString(undefined, { maximumFractionDigits: 0 }) + '</span></div>';
    if (remaining !== null) {
      var remainColor = remaining > 0 ? 'var(--green)' : 'var(--red)';
      html += '<div><span style="font-size:12px;text-transform:uppercase;color:var(--text-muted);display:block;">Remaining</span><span style="font-size:20px;font-weight:700;color:' + remainColor + ';">$' + remaining.toLocaleString(undefined, { maximumFractionDigits: 0 }) + '</span></div>';
      // Budget bar
      var pct = Math.min(100, (totalSpent / proj.total_budget) * 100);
      var barColor = pct > 90 ? 'var(--red)' : pct > 70 ? 'var(--amber)' : 'var(--green)';
      html += '<div style="flex:1;min-width:150px;align-self:end;"><span style="font-size:12px;text-transform:uppercase;color:var(--text-muted);display:block;">Used ' + pct.toFixed(0) + '%</span>';
      html += '<div style="background:var(--bg);border-radius:4px;height:8px;margin-top:4px;"><div style="background:' + barColor + ';border-radius:4px;height:100%;width:' + pct + '%;"></div></div></div>';
    }
    html += '<div><span style="font-size:12px;text-transform:uppercase;color:var(--text-muted);display:block;">Items</span><span style="font-size:20px;font-weight:700;">' + projItems.length + '</span></div>';
    html += '</div>';

    // Dates
    if (proj.start_date || proj.end_date) {
      html += '<div style="font-size:13px;color:var(--text-muted);">';
      if (proj.start_date) html += formatDate(proj.start_date);
      if (proj.start_date && proj.end_date) html += ' \u2013 ';
      if (proj.end_date) html += formatDate(proj.end_date);
      if (proj.end_date && proj.end_date !== 'TBD') {
        var d = daysUntil(proj.end_date);
        if (d !== null) html += ' ' + deadlineChip(proj.end_date);
      }
      html += '</div>';
    }

    // V4.147 — where this account's pot stands, from the monthly summary.
    var pot = (window.FINANCE_SUMMARY && _summary) ? FINANCE_SUMMARY.potFor(_summary, proj.account_number) : null;
    if (pot) {
      html += '<div class="fs-proj-line">' + fsEsc(pot.name) + ' (monthly summary, ' + fsEsc(FINANCE_SUMMARY.month(_summary.as_of_month)) + '): ' +
        'balance <b>' + FINANCE_SUMMARY.money(pot.balance) + '</b> · ' + FINANCE_SUMMARY.money(pot.burn_per_month) + ' a month' +
        (FINANCE_SUMMARY.runway(pot) ? ' · ' + FINANCE_SUMMARY.runway(pot) : '') + '</div>';
    }

    if (proj.pi) html += '<div style="font-size:13px;color:var(--text-muted);margin-top:4px;">PI: ' + proj.pi + '</div>';
    if (proj.notes) html += '<div style="font-size:13px;color:var(--text-muted);margin-top:4px;">' + proj.notes + '</div>';

    // Top spending categories for this project
    if (projItems.length > 0) {
      var byCat = {};
      projItems.forEach(function (it) {
        var cat = it.category || 'Other';
        byCat[cat] = (byCat[cat] || 0) + (it.extended_price || it.unit_price || 0);
      });
      var topCats = Object.entries(byCat).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 5);
      html += '<div style="margin-top:8px;font-size:12px;color:var(--text-muted);">Top categories: ';
      html += topCats.map(function (kv) { return kv[0].replace(/_/g, ' ') + ' $' + kv[1].toFixed(0); }).join(', ');
      html += '</div>';
    }

    // Link to inventory filtered by this project
    html += '<div style="margin-top:10px;"><a href="/rm/pages/inventory.html" class="btn btn-sm" style="font-size:12px;">View Items &rarr;</a></div>';

    html += '</div>';
  });

  content.innerHTML = html;
}

/* ---- V4.147: the monthly summary ---- */

function fsEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* The stored summary, re-checked on the way in (a doc edited by hand in the
 * console is not trusted either). Missing or unreadable → null. */
async function loadSummary() {
  if (!window.FINANCE_SUMMARY) return null;
  try {
    var d = await api.load(SUMMARY_PATH);
    if (!d || !d.kind) return null;
    var copy = Object.assign({}, d); delete copy.id; delete copy.updatedAt;
    var v = FINANCE_SUMMARY.validate(copy);
    return v.ok ? v.summary : null;
  } catch (e) { return null; }
}

function summaryPanelHtml() {
  if (!window.FINANCE_SUMMARY) return '';
  var S = FINANCE_SUMMARY, sm = _summary;
  var html = '<section class="card fs-panel" id="fs-panel">' +
    '<div class="fs-head"><div><h2 class="fs-title">Monthly summary</h2>' +
      '<p class="fs-sub">' + (sm
        ? 'From the Budgets folder, as of ' + fsEsc(S.month(sm.as_of_month)) + ' (fiscal year ' + fsEsc(sm.fiscal_year) + '). Only your account can read it.'
        : 'After each monthly run of <code>python3 scripts/update.py</code> in LabManagement/Budgets, upload <code>reports/rm_summary.json</code>. It holds balances and runway per pot of money, with no names or pay lines, and only your account can read it here. Lab Management’s Grants tab shows each grant’s pot from it.') +
      '</p></div>' +
      '<div class="fs-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" data-fs-act="upload">' + (sm ? 'Upload a newer summary' : 'Upload monthly summary') + '</button>' +
        (sm ? '<button type="button" class="btn btn-sm" data-fs-act="remove">Remove</button>' : '') +
        '<input type="file" accept=".json,application/json" data-fs-file hidden>' +
      '</div></div>';
  if (_summaryErrors) {
    html += '<div class="fs-errors" role="alert"><b>That file was not saved.</b><ul>' +
      _summaryErrors.map(function (e) { return '<li>' + fsEsc(e) + '</li>'; }).join('') + '</ul></div>';
  }
  if (sm) {
    html += '<div class="fs-table-wrap"><table class="fs-table"><thead><tr>' +
      '<th>Pot</th><th>Accounts</th><th class="fs-num">Balance</th><th class="fs-num">Per month</th><th>Months left</th><th>Runs out this year</th><th>Award ends</th>' +
      '</tr></thead><tbody>' +
      sm.pots.map(function (p) {
        return '<tr><td><b>' + fsEsc(p.name) + '</b></td>' +
          '<td>' + p.accounts.map(function (a) { return '<code>' + fsEsc(a.account) + '</code>' + (a.short ? ' ' + fsEsc(a.short) : ''); }).join('<br>') + '</td>' +
          '<td class="fs-num' + (typeof p.balance === 'number' && p.balance < 0 ? ' fs-neg' : '') + '">' + S.money(p.balance) + '</td>' +
          '<td class="fs-num">' + S.money(p.burn_per_month) + '</td>' +
          '<td>' + fsEsc(S.runway(p) || '—') + '</td>' +
          '<td' + (p.runs_out ? ' class="fs-neg"' : '') + '>' + fsEsc(p.runs_out ? S.month(p.runs_out) : 'not this year') + '</td>' +
          '<td>' + fsEsc(p.end_date || '—') + '</td></tr>';
      }).join('') +
      '</tbody></table></div>';
  }
  return html + '</section>';
}

async function uploadSummary(file) {
  _summaryErrors = null;
  var parsed;
  try { parsed = JSON.parse(await file.text()); }
  catch (e) { _summaryErrors = ['The file is not JSON. Upload reports/rm_summary.json.']; render(); return; }
  var v = FINANCE_SUMMARY.validate(parsed);
  if (!v.ok) { _summaryErrors = v.errors; render(); return; }
  try {
    // A copy: the adapter stamps updatedAt (a sentinel) onto what it is given.
    await api.save(SUMMARY_PATH, JSON.parse(JSON.stringify(v.summary)));
    if (api.invalidate) { try { await api.invalidate(SUMMARY_PATH); } catch (e) { /* the save cleared it */ } }
    _summary = v.summary;
    if (window.TOAST) TOAST.success('Monthly summary saved (' + FINANCE_SUMMARY.month(v.summary.as_of_month) + ').');
  } catch (e) {
    _summaryErrors = ['Saving failed: ' + ((e && e.message) || e)];
  }
  render();
}

async function removeSummary() {
  if (!confirmAction('Remove the monthly summary from RM? The file in the Budgets folder is not touched.')) return;
  try {
    var user = firebridge.getUser();
    await firebridge.db().doc('userData/' + user.uid + '/financeSummary/current').delete();
    if (api.invalidate) { try { await api.invalidate(SUMMARY_PATH); } catch (e) { /* stale cache only */ } }
    _summary = null; _summaryErrors = null;
    if (window.TOAST) TOAST.info('Monthly summary removed.');
  } catch (e) {
    if (window.TOAST) TOAST.error('Removing failed: ' + ((e && e.message) || e));
  }
  render();
}

(function wireSummary() {
  var content = document.getElementById('content');
  if (!content) return;
  content.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-fs-act]');
    if (!b) return;
    var act = b.getAttribute('data-fs-act');
    if (act === 'upload') { var f = content.querySelector('[data-fs-file]'); if (f) { f.value = ''; f.click(); } }
    if (act === 'remove') removeSummary();
  });
  content.addEventListener('change', function (e) {
    var input = e.target.closest && e.target.closest('[data-fs-file]');
    if (input && input.files && input.files[0]) uploadSummary(input.files[0]);
  });
})();

/* ---- CRUD ---- */

window.editProject = async function (index) {
  var data = await api.load(DATA_PATH);
  var proj = data.projects[index];
  openForm({
    title: 'Edit Project',
    fields: PROJECT_FIELDS,
    values: proj,
    onSave: async function (vals) {
      vals.id = slugify(vals.name);
      Object.assign(data.projects[index], vals);
      await api.save(DATA_PATH, data);
      await publishFundedProjects(data.projects);
      loadAndRender();
    },
  });
};

window.deleteProject = async function (index) {
  if (!confirmAction('Remove this project? (Items assigned to it will keep their account numbers.)')) return;
  var data = await api.load(DATA_PATH);
  data.projects.splice(index, 1);
  await api.save(DATA_PATH, data);
  await publishFundedProjects(data.projects);
  loadAndRender();
};

document.getElementById('add-project').onclick = function () {
  openForm({
    title: 'Add Project / Grant',
    fields: PROJECT_FIELDS,
    onSave: async function (vals) {
      var data = await api.load(DATA_PATH);
      vals.id = slugify(vals.name);
      data.projects.push(vals);
      await api.save(DATA_PATH, data);
      await publishFundedProjects(data.projects);
      loadAndRender();
    },
  });
};

(async function () {
  if (typeof firebridge !== 'undefined' && firebridge.requireSignIn) await firebridge.requireSignIn('Sign in to view projects and grants.');
  await loadAndRender();
  // No LIVE_SYNC.attach: projects-grants overview rolls up cached data;
  // edits happen on projects.html / grants.html which own their own sync.
})();
