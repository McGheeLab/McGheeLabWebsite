#!/usr/bin/env node
/* sync_functions_shared.mjs — V4.121: the browser files the Cloud Functions also run.
 *
 * `firebase deploy` uploads functions/ and nothing else, so code the server shares with the page is COPIED into
 * functions/shared/ (and loaded there by functions/shared/load.js). The copies must be byte for byte the originals:
 * a version's hashes are only comparable if both sides serialise a paper the same way.
 *
 *   node scripts/sync_functions_shared.mjs           copy
 *   node scripts/sync_functions_shared.mjs --check   fail if a copy differs (run by scripts/tests/paper-version-core.test.mjs)
 *
 * No Firebase reads or writes.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
export const SHARED = ['rm/js/paper-version-core.js', 'rm/js/paper-export-bundle.js'];
const CHECK = process.argv.includes('--check');
let bad = 0;
for (const rel of SHARED) {
  const src = fs.readFileSync(ROOT + rel);
  const dest = path.join(ROOT, 'functions', 'shared', path.basename(rel));
  const have = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  if (have && have.equals(src)) { if (!CHECK) console.log('same   functions/shared/' + path.basename(rel)); continue; }
  if (CHECK) { console.error('functions/shared/' + path.basename(rel) + ' differs from ' + rel + ': run node scripts/sync_functions_shared.mjs'); bad++; continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, src);
  console.log('copied functions/shared/' + path.basename(rel));
}
if (CHECK && import.meta.url === 'file://' + process.argv[1]) process.exit(bad ? 1 : 0);
