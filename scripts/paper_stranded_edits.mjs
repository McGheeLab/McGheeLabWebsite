#!/usr/bin/env node
/* paper_stranded_edits.mjs — V4.119: count the edits compaction left behind.
 *
 * The paper builder orders edits by `seq`, each writer's own clock. An edit that
 * commits after a compaction but sorts below the compaction's mark was never
 * read again by the code before V4.119 (CodeLog/ClaudesPlan/V4.119_paper_safe_sync.md).
 * Such edits are still in papers/{id}/yjs_updates. This lists them per paper.
 *
 * READ-ONLY. It never downloads an edit's bytes or a paper's saved state: only
 * `seq`, `ts`, `authorUid` and the saved state's `seq` / `savedAt`.
 *
 *   node scripts/paper_stranded_edits.mjs            # every builder paper
 *   node scripts/paper_stranded_edits.mjs <paperId>  # one paper
 *   --json                                           # machine-readable
 *
 * Two kinds are told apart, as rm/js/paper-yjs.js does:
 *   recent  committed after the saved state was written (less ten minutes):
 *           V4.119 pages load these; older pages did not.
 *   held    older than that, stranded by an earlier compaction: no page loads
 *           these. Bringing one back is a deliberate step (a version before, a
 *           version after), not part of this script.
 *
 * Needs: the Google Cloud CLI signed in to an account that can read the project
 * (`gcloud auth login`). gcloud is looked for in $GCLOUD, on PATH, then in
 * "gcloud auth login/google-cloud-sdk/bin/" in this repo (as firebase_usage.py does).
 *
 * Firebase cost: one query for the builder papers (one read each), then per paper
 * one read for the saved state's two fields, two count queries (one read per
 * 1,000 edits) and one read per stranded edit listed (300 at most a paper).
 * About 100 reads for the lab today. Run by hand, never on a timer.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const ONLY = args.find((a) => !a.startsWith('--')) || null;
const STRAY_WINDOW_MS = 10 * 60 * 1000;   // the same window rm/js/paper-yjs.js applies (TIMING.strayWindow)

function die(msg) { console.error(msg); process.exit(1); }
function project() {
  try { return JSON.parse(fs.readFileSync(ROOT + '.firebaserc', 'utf8')).projects.default; } catch (e) { die('no default project in .firebaserc'); }
}
function gcloud() {
  const cands = [process.env.GCLOUD, 'gcloud', path.join(ROOT, 'gcloud auth login', 'google-cloud-sdk', 'bin', 'gcloud')].filter(Boolean);
  for (const c of cands) { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return c; } catch (e) {} }
  die('gcloud not found: install the Google Cloud CLI and run `gcloud auth login`, or set GCLOUD=/path/to/gcloud.');
}
const P = project();
let TOKEN = '';
try { TOKEN = execFileSync(gcloud(), ['auth', 'print-access-token'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); }
catch (e) { die('gcloud has no signed-in account: run `gcloud auth login`.'); }
const BASE = `https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`;
async function call(url, body) {
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json', 'x-goog-user-project': P }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 300));
  return r.json();
}
const val = (f) => (f == null ? null : ('stringValue' in f ? f.stringValue : 'timestampValue' in f ? f.timestampValue : 'booleanValue' in f ? f.booleanValue : 'integerValue' in f ? Number(f.integerValue) : null));
const ms = (iso) => (iso ? Date.parse(iso) : 0);
const day = (iso) => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '?');

async function papers() {
  if (ONLY) return [{ id: ONLY, title: '' }];
  // The mirror rows paper-author-sync writes for builder papers (the library's own rows in `papers` are skipped).
  const rows = await call(BASE + ':runQuery', { structuredQuery: { from: [{ collectionId: 'papers' }],
    where: { fieldFilter: { field: { fieldPath: 'is_library_entry' }, op: 'EQUAL', value: { booleanValue: false } } },
    select: { fields: [{ fieldPath: 'title' }] } } });
  return (rows || []).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), title: val((x.document.fields || {}).title) || '' }));
}
async function count(paperId, where) {
  const q = { from: [{ collectionId: 'yjs_updates' }] }; if (where) q.where = where;
  const r = await call(`${BASE}/papers/${encodeURIComponent(paperId)}:runAggregationQuery`, { structuredAggregationQuery: { structuredQuery: q, aggregations: [{ alias: 'n', count: {} }] } });
  return Number((((r || [])[0] || {}).result || {}).aggregateFields ? r[0].result.aggregateFields.n.integerValue : 0);
}

const out = [];
for (const p of await papers()) {
  const snap = await call(`${BASE}/papers/${encodeURIComponent(p.id)}/yjs_snapshot/state?mask.fieldPaths=seq&mask.fieldPaths=savedAt&mask.fieldPaths=savedBy`);
  const total = await count(p.id, null);
  const row = { id: p.id, title: p.title, edits: total, mark: null, savedAt: null, below: 0, recent: 0, held: 0, heldBy: {}, heldFrom: null, heldTo: null };
  if (snap && snap.fields && val(snap.fields.seq)) {
    row.mark = val(snap.fields.seq); row.savedAt = val(snap.fields.savedAt);
    const below = { fieldFilter: { field: { fieldPath: 'seq' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: row.mark } } };
    row.below = await count(p.id, below);
    if (row.below) {
      const docs = await call(`${BASE}/papers/${encodeURIComponent(p.id)}:runQuery`, { structuredQuery: { from: [{ collectionId: 'yjs_updates' }], where: below,
        select: { fields: [{ fieldPath: 'seq' }, { fieldPath: 'ts' }, { fieldPath: 'authorUid' }] }, limit: 300 } });
      for (const d of (docs || []).filter((x) => x.document)) {
        const f = d.document.fields || {}, ts = val(f.ts), who = val(f.authorUid) || '?';
        if (row.savedAt && ts && ms(ts) > ms(row.savedAt) - STRAY_WINDOW_MS) { row.recent++; continue; }
        row.held++; row.heldBy[who] = (row.heldBy[who] || 0) + 1;
        if (ts && (!row.heldFrom || ts < row.heldFrom)) row.heldFrom = ts;
        if (ts && (!row.heldTo || ts > row.heldTo)) row.heldTo = ts;
      }
    }
  }
  out.push(row);
}

if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const withSnap = out.filter((r) => r.mark), stranded = out.filter((r) => r.below);
console.log(`\n${P}: ${out.length} builder paper(s), ${withSnap.length} with a saved state, ${out.reduce((s, r) => s + r.edits, 0)} edit(s) in the logs.`);
if (!stranded.length) console.log('No edit sits below a compaction mark. Nothing is stranded.\n');
else {
  console.log(`${stranded.length} paper(s) have edits below their compaction mark:\n`);
  for (const r of stranded) {
    console.log(`  ${r.id}${r.title ? '  "' + r.title + '"' : ''}`);
    console.log(`    saved state written ${day(r.savedAt)}; ${r.edits} edit(s) in the log, ${r.below} below the mark`);
    if (r.recent) console.log(`    ${r.recent} recent: pages on V4.119 load these; older pages do not`);
    if (r.held) console.log(`    ${r.held} held (${day(r.heldFrom)} to ${day(r.heldTo)}): no page loads these. By author: ` +
      Object.entries(r.heldBy).map(([u, n]) => `${u} ×${n}`).join(', '));
  }
  console.log('');
}
