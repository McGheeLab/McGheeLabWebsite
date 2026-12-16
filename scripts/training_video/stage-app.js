/* stage-app.js — served to the web Scientia in place of rm/scientia/cloud-sync.js (scripts/training_video/stage.mjs).
 *
 * Without the cloud layer the app keeps its notebook in this browser only (its own rule for a computer that cannot
 * be reached), so the stage never touches a lab member's notebook. Once the app has started, this gives it what a
 * new student would find on the lab site: one project assigned to them in RM, one of their own, and last week's canvas
 * in the simple notebook. All of it is made up.
 */
(function () {
  'use strict';
  var t0 = Date.now();
  (function seed() {
    if (window.__ready !== true || typeof M === 'undefined' || typeof DB === 'undefined') { if (Date.now() - t0 < 60000) setTimeout(seed, 150); return; }
    try {
      if (DB.all('projects').length) return;
      var p = M.createProject('Wound closure on soft gels');
      Object.assign(p, { rm: true, rmSource: 'focus', rmId: 'stage-wound-closure', rmKind: 'concept', rmStatus: 'active', rmRole: 'member', rmAssigned: true,
        rmLine: 'Does the stiffness of the gel change how fast an epithelial sheet closes a scratch?', rmParents: ['Collective migration'], rmUrl: '', rmDraftId: '' });
      DB.put('projects', p);
      M.createProject('Reading and ideas');
      // last week's canvas of the simple notebook, so the list of weeks has an earlier week to go back to
      try {
        var pad = function (n) { return (n < 10 ? '0' : '') + n; }, now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7 - 7);
        var wk = mon.getFullYear() + '-' + pad(mon.getMonth() + 1) + '-' + pad(mon.getDate()), id = 'wk' + wk.replace(/-/g, '');
        var stamp = typeof isoLocal === 'function' ? isoLocal(new Date(mon.getTime() + 36e5 * 10)) : new Date(mon.getTime() + 36e5 * 10).toISOString();
        if (!M.doc(id)) {
          DB.put('documents', { id: id, type: 'note', scope: 'note', projectId: null, themeId: null, title: 'Week of ' + mon.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), templateId: null,
            header: { tags: [] }, blockIds: [], synthesis: { text: '', marks: [] }, citeMode: (typeof settings === 'function' && settings().citeMode) || 'inline', layout: { head: { x: 0, y: 0 }, synth: null },
            created: stamp, modified: stamp, backdate: null, simpleWeek: wk });
          M.addBlock(id, null, { label: 'Plan', body: { text: 'Seed the cells on the soft and the stiff gels. Scratch on Monday, then image at 0 h and at 24 h.', marks: [] }, x: 196, y: 126, w: 392 });
        }
      } catch (e) { console.warn('[stage] last week', e); }
      try { saveSettings({ hintOff: true }); } catch (e) {}
      try { changed(); } catch (e) {}
      window.__stageSeeded = true;
    } catch (e) { console.warn('[stage] seed', e); }
  })();
})();
