/* functions/shared/load.js — V4.121 — the page's own code, run on the server.
 *
 * The two files beside this one are byte-equal COPIES of rm/js/paper-version-core.js and
 * rm/js/paper-export-bundle.js (scripts/sync_functions_shared.mjs copies them; a test fails if they differ). They are
 * browser scripts that hang their API on `window`, so each is run here with an object standing in for it. Nothing in
 * them touches the DOM or the network when loaded; the bundle's download functions (JSZip, Storage) are never called.
 * Do not edit the copies: edit the originals and run the sync script.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const win = {};
['paper-version-core.js', 'paper-export-bundle.js'].forEach((f) => {
  // eslint-disable-next-line no-new-func
  new Function('window', fs.readFileSync(path.join(__dirname, f), 'utf8'))(win);
});
if (!win.PaperVersionCore || !win.PaperExportBundle || typeof win.PaperExportBundle.serialize !== 'function') {
  throw new Error('functions/shared: the shared paper code did not load');
}
module.exports = { Core: win.PaperVersionCore, Bundle: win.PaperExportBundle };
