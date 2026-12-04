# Yjs, as the site loads it

`yjs.mjs` is [Yjs](https://github.com/yjs/yjs) 13.6.33 with the [lib0](https://github.com/dmonad/lib0) 0.2.117 modules it
imports, bundled into one ES module. Both are MIT licensed (`LICENSE`). **Do not edit it**: it is built by
`scripts/vendor_yjs.mjs` from `functions/node_modules`, so the browser and the Cloud Functions run the same Yjs.

| | |
|---|---|
| yjs | 13.6.33 |
| lib0 | 0.2.117 |
| bundler | esbuild@0.25.10, not minified; `DataView` named through `globalThis` (V4.133: the lab notebook declares a `const DataView` of its own) |
| size | 273862 bytes |
| sha256 | `b7ed2269244366fda37c18a8a8ce3009fbd21071a0b0c16d6c9c78e2c04b334f` |

Who imports it (all by the one address `/rm/vendor/yjs/yjs.mjs`, so a page gets one Yjs):
`rm/js/paper-yjs.js`, `rm/js/protocol-yjs.js`, `rm/js/lab-notebook.js`, and the self-test
`scripts/tests/v3650-selftest.html`.

To check it against the installed package: `node scripts/vendor_yjs.mjs --check`.
To change the version: `cd functions && npm install yjs@<version> --save-exact`, then `node scripts/vendor_yjs.mjs`,
then `node scripts/tests/paper-structure.test.mjs` and the paper sync suites. The paper map's fixed structs
(`PaperYjs.STRUCTURE`) must come out byte for byte the same.
