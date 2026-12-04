#!/usr/bin/env node
/* vendor_yjs.mjs — V4.120: build rm/vendor/yjs/yjs.mjs, the one copy of Yjs the site loads.
 *
 * The paper editor, the protocol editor and the lab notebook's protocol reader used to import Yjs from jsDelivr.
 * They now import /rm/vendor/yjs/yjs.mjs: the same package the Cloud Functions install (functions/package.json
 * pins it exactly), with the lib0 modules it needs, in one file. Not minified, so it can be read and compared.
 *
 *   node scripts/vendor_yjs.mjs            build, and rewrite rm/vendor/yjs/README.md with the versions and hash
 *   node scripts/vendor_yjs.mjs --check    build to a temporary file and compare with the one in the repo
 *
 * To move to another Yjs: `cd functions && npm install yjs@<version> --save-exact`, run this, then
 * `node scripts/tests/paper-structure.test.mjs` (the fixed structs must not change) and the paper sync suites.
 *
 * Needs: functions/node_modules (npm ci in functions/), and network the first time (npx fetches esbuild).
 * No Firebase reads or writes.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ESBUILD = 'esbuild@0.25.10';       // pinned: the bundle's bytes depend on it
const ROOT = new URL('../', import.meta.url).pathname;
const FN = path.join(ROOT, 'functions');
const OUT_DIR = path.join(ROOT, 'rm', 'vendor', 'yjs');
const OUT = path.join(OUT_DIR, 'yjs.mjs');
const CHECK = process.argv.includes('--check');

const pkg = (name) => JSON.parse(fs.readFileSync(path.join(FN, 'node_modules', name, 'package.json'), 'utf8'));
const yjs = pkg('yjs'), lib0 = pkg('lib0');
const pinned = JSON.parse(fs.readFileSync(path.join(FN, 'package.json'), 'utf8')).dependencies.yjs;
if (pinned !== yjs.version) {
  console.error(`functions/package.json pins yjs ${pinned} but functions/node_modules holds ${yjs.version}: run npm ci in functions/.`);
  process.exit(1);
}

const banner = `/*! Yjs ${yjs.version} with lib0 ${lib0.version} (both MIT; see LICENSE beside this file). ` +
  `Built by scripts/vendor_yjs.mjs with ${ESBUILD} from the package the Cloud Functions install. Do not edit. */`;
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-yjs-')), 'yjs.mjs');
// cwd = functions/, so the path comments esbuild writes read "node_modules/…" on every computer.
// V4.133 — DataView is named through globalThis. A module resolves a free name through the page's top-level `const`s
// before the browser's built-ins, and Scientia declares a `const DataView` (its data view): in the lab notebook's
// document, lib0's `new DataView(…)` met that object and Yjs did not load at all. Nothing else in the bundle is
// shadowed there (checked against every name Scientia declares, V4.133).
execFileSync('npx', ['--yes', ESBUILD, 'node_modules/yjs/dist/yjs.mjs', '--bundle', '--format=esm', '--platform=browser',
  '--target=es2020', '--legal-comments=none', '--charset=utf8', '--log-level=warning', '--define:DataView=globalThis.DataView', '--banner:js=' + banner, '--outfile=' + tmp],
  { cwd: FN, stdio: ['ignore', 'inherit', 'inherit'] });
const built = fs.readFileSync(tmp);
const sha = createHash('sha256').update(built).digest('hex');

if (CHECK) {
  const have = fs.existsSync(OUT) ? fs.readFileSync(OUT) : null;
  if (!have || !have.equals(built)) {
    console.error('rm/vendor/yjs/yjs.mjs is not what this script builds from functions/node_modules (yjs ' + yjs.version + ').');
    process.exit(1);
  }
  console.log('rm/vendor/yjs/yjs.mjs matches: yjs ' + yjs.version + ', lib0 ' + lib0.version + ', sha256 ' + sha);
  process.exit(0);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, built);
const lic = (name) => fs.readFileSync(path.join(FN, 'node_modules', name, 'LICENSE'), 'utf8').trim();
fs.writeFileSync(path.join(OUT_DIR, 'LICENSE'), `yjs ${yjs.version}\n${'='.repeat(40)}\n${lic('yjs')}\n\n\nlib0 ${lib0.version}\n${'='.repeat(40)}\n${lic('lib0')}\n`);
fs.writeFileSync(path.join(OUT_DIR, 'README.md'), `# Yjs, as the site loads it

\`yjs.mjs\` is [Yjs](https://github.com/yjs/yjs) ${yjs.version} with the [lib0](https://github.com/dmonad/lib0) ${lib0.version} modules it
imports, bundled into one ES module. Both are MIT licensed (\`LICENSE\`). **Do not edit it**: it is built by
\`scripts/vendor_yjs.mjs\` from \`functions/node_modules\`, so the browser and the Cloud Functions run the same Yjs.

| | |
|---|---|
| yjs | ${yjs.version} |
| lib0 | ${lib0.version} |
| bundler | ${ESBUILD}, not minified; \`DataView\` named through \`globalThis\` (V4.133: the lab notebook declares a \`const DataView\` of its own) |
| size | ${built.length} bytes |
| sha256 | \`${sha}\` |

Who imports it (all by the one address \`/rm/vendor/yjs/yjs.mjs\`, so a page gets one Yjs):
\`rm/js/paper-yjs.js\`, \`rm/js/protocol-yjs.js\`, \`rm/js/lab-notebook.js\`, and the self-test
\`scripts/tests/v3650-selftest.html\`.

To check it against the installed package: \`node scripts/vendor_yjs.mjs --check\`.
To change the version: \`cd functions && npm install yjs@<version> --save-exact\`, then \`node scripts/vendor_yjs.mjs\`,
then \`node scripts/tests/paper-structure.test.mjs\` and the paper sync suites. The paper map's fixed structs
(\`PaperYjs.STRUCTURE\`) must come out byte for byte the same.
`);
console.log('wrote rm/vendor/yjs/yjs.mjs: yjs ' + yjs.version + ', lib0 ' + lib0.version + ', ' + built.length + ' bytes, sha256 ' + sha);
