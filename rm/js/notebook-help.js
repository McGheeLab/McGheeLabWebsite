/* ================================================================
   notebook-help.js — V4.171 — the Lab Notebook's "?": how to do things, step by step
   ================================================================
   Alex: "we need a help button (?) on the lab notebook that drops down with a
   walkthrough guide for how to do various things", for "an absolute beginner
   … to load in images or videos of their results to a specific project, make
   textboxes for describing the results", and to "show the differences between
   the basic lab notebook and scientia".

   One module, three uses:
     - the ? button (the Lab Notebook's menu, the simple notebook's bar, beside
       the "Lab Notebook" button in Scientia — rm/js/notebook-scientia.js writes
       NOTEBOOK_HELP.buttonHtml() where it wants one): a panel drops from it
       with the topics below. A topic is a list of numbered steps with Back /
       Next; the step you are on rings the control it names ("Show me"), found
       in the app's frame at that moment and followed while it moves;
     - the overview video (rm/training/lab-notebook-basics.mp4, recorded by
       scripts/training_video/): the panel plays it, and a topic plays its own
       chapter. The chapters' times come from the recorder's .json, so a new
       take needs no change here;
     - the training page (rm/pages/training-lab-notebook.html) prints the same
       topics as one written guide (guideHtml, compareHtml).

   The steps are words about controls, so they go stale when a control moves.
   TOPICS is the only place they live; scripts/tests/v4171-notebook-help.run.mjs
   opens the real pages and fails when a step's "Show me" no longer finds its
   control.

   No Firestore reads, no timers left running: the ring's frame loop runs only
   while a ring is on screen (8 s at most); a step whose control is not on the
   screen yet is looked for again every 400 ms, only while the panel shows that
   step and no video is playing over it; the video's .json is fetched once,
   when a ? is first drawn.

   On a phone the web Scientia shows its phone layout (body.mobile: a list of
   cards, other buttons), in both notebooks. The steps are for the canvas, so
   a topic says so there and says how to get the canvas (onPhone).
   ================================================================ */
(function () {
'use strict';

const DIR = '/rm/training/', META_URL = DIR + 'lab-notebook-basics.json', GUIDE_URL = '/rm/pages/training-lab-notebook.html';
const RING_MS = 8000;
const BAR = 64;            // RM's top bar: a panel that opens upward stops under it
const MIN_H = 150;         // the panel is never squeezed shorter than this to clear a control

const S = { ctx: null, open: false, topic: null, step: 0, at: '', side: null, clear: null, panel: null, meta: undefined, metaP: null,
  ring: null, ringFor: null, ringUntil: 0, ringAt: '', raf: 0, watch: 0, video: null, videoFrom: null };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function icon(name) { try { return window.ICON && ICON.svg ? ICON.svg(name) : ''; } catch (e) { return ''; } }
function ctx() { let c = null; try { c = typeof S.ctx === 'function' ? S.ctx() : S.ctx; } catch (e) {} return c || { mode: 'page', frame: null }; }
/** The app in its frame is showing its phone layout (a touch screen under 760 px, unless the person chose the canvas). */
function onPhone() { const f = ctx().frame; try { return !!(f && f.isConnected && f.contentDocument && f.contentDocument.body && f.contentDocument.body.classList.contains('mobile')); } catch (e) { return false; } }
function clock(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }

/* ─── the guide ───
   A step: { t: html, show?: target, mode?: 'simple' | 'full' } (mode: the one notebook this step's control is in, when
   the topic is done in both). A target: { in: 'app' | 'page', sel, text?, or?: [target…] } — 'app' is the
   notebook in its frame, 'page' this page; `text` picks the element whose text is exactly that; `or` is tried when
   the first is not on screen (the fan is shut: ring the button that opens it).
   mode: where the steps are done — 'simple', 'full' (Scientia) or 'any'. chapter: its part of the video. */
const MAC = k => '<span class="nbh-nw">(<kbd>⌘</kbd>' + (k ? '+<kbd>' + k + '</kbd>' : '') + ' on a Mac)</span>';
const A = (sel, text) => text == null ? { in: 'app', sel } : { in: 'app', sel, text };
const P = (sel) => ({ in: 'page', sel });
const or = (first, ...rest) => Object.assign({}, first, { or: rest });
/* A round button (＋, the hand, ⊕) and the buttons it opens. Left open for a few seconds, the buttons settle into a row
   beside it and stay, and a click on the round button then folds them away. So a step that says "click ＋" rings ＋
   only while its buttons are away, and rings the row when it is out. */
const pill = (name) => A('[data-pill="' + name + '"] .lab-pill-btn');
const pillOpen = (name) => or(A('[data-pill="' + name + '"]:not(.open):not(.docked) .lab-pill-btn'), A('[data-pill="' + name + '"] .lab-dock-rail'), A('[data-pill="' + name + '"] .lab-fan-item'));
const item = (name, title) => or(A('[data-pill="' + name + '"] .lab-fan-item[title^="' + title + '"]'), pill(name));
const PLUS_OPEN = pillOpen('insert'), fan = (title) => item('insert', title);
const WEEK = P('#nbc-simple-bar .nbc-sb-week');

const TOPICS = [
  { id: 'picture', mode: 'simple', chapter: 'picture', group: 'simple', title: 'Add a picture or a video of a result',
    intro: 'Pictures and videos go in an <b>image panel</b>: a frame that holds one file, or several side by side.',
    steps: [
      { t: 'Click <b>＋</b> at the bottom of the canvas. Five round buttons open. If you can already see them in a row beside ＋, skip this step: a second click folds them away.', show: PLUS_OPEN },
      { t: 'Click the <b>picture</b> button. It is called <i>Image panel</i>: point at any button to read its name.', show: fan('Image panel') },
      { t: 'Pick a shape with a place for each file: <b>1 × 1</b> for one, <b>1 × 2</b> for two side by side. Your computer’s file window opens.', show: A('.modal .fg-preset') },
      { t: 'Choose your files and click <b>Open</b>. Hold <kbd>Ctrl</kbd> ' + MAC() + ' to choose several. They fill the panel in order: A, B, C.' },
      { t: 'Click <b>A caption</b> under a picture and type what it shows.', show: A('.box.w-figure .fg-cap') },
    ],
    notes: ['Buttons left open for a few seconds settle into a row beside ＋ and stay there, ready for next time. Click ＋ to fold them away.',
      '<b>Faster:</b> drag the files out of a folder on your computer and drop them on an <b>empty part</b> of the canvas. A file dropped on a picture takes that picture’s place.',
      '<b>Files that work:</b> JPG, PNG or GIF pictures, MP4 or WebM videos, each under 30 MB. A larger file stays only in the browser you added it in, so it will be missing on another computer.',
      'Microscope files (.nd2, .czi, .lif) and most .tif files do not show in a browser: export a JPG, PNG or MP4 from your imaging software first.',
      'A video plays while you point at it. <b>⤢</b> at the top of the panel shows it large.',
      'No file window in step 3? <b>Start empty</b> is chosen at the top of the window with the shapes. You get an empty panel: click a place in it to add a file.'] },
  { id: 'text', mode: 'simple', chapter: 'describe', group: 'simple', title: 'Describe a result (add a text box)',
    intro: 'A text box is called a <b>block</b>. Use one for each thing you want to say about a result.',
    steps: [
      { t: 'Click <b>＋</b> at the bottom of the canvas, unless its row of buttons is already showing.', show: PLUS_OPEN },
      { t: 'Click the <b>pencil</b> button (<i>New block</i>). An empty box appears in the middle of the window.', show: fan('New block') },
      { t: 'Click in the box and type what the result shows: what you did, what you see, what you think it means. The box grows as you write.', show: or(A('.box.cmp.sel:not(.widget) .ed'), A('.box.cmp:not(.widget) .ed')) },
      { t: 'Click the word <b>label</b> at the top of the box and give it a short name, for example <i>Result</i>.', show: or(A('.box.cmp.sel:not(.widget) .blab'), A('.box.cmp:not(.widget) .blab')) },
    ],
    notes: ['A new box lands in the middle of the window, so it may sit on top of your pictures. Drag it by the bar along its top to where you want it.',
      '<kbd>Enter</kbd> starts a new line. The bar that appears above the box makes text bold, italic or a list.',
      'There is no Save button: every change is kept as you make it.'] },
  { id: 'arrange', mode: 'any', chapter: 'arrange', group: 'both', title: 'Move, resize or delete a box',
    first: 'There is no box on this canvas yet: add a picture or a text box first.',
    steps: [
      { t: '<b>Move:</b> drag the box by the bar along its top.', show: or(A('.box.cmp.sel .bh'), A('.box.cmp .bh')) },
      { t: '<b>Resize:</b> click the box, then drag its right edge. An image panel also has a handle in its bottom right corner.', show: or(A('.box.cmp.sel .rz'), A('.box.cmp .rz')) },
      { t: '<b>Delete:</b> point at the box and click <b>⋯</b> at its top right, then <b>Delete</b> (in Scientia: <b>Delete component</b>).', show: or(A('.box.cmp.sel .bmore'), A('.box.cmp .bmore')) },
      { t: '<b>Undo:</b> <span class="nbh-nw"><kbd>Ctrl</kbd>+<kbd>Z</kbd></span> ' + MAC('Z') + ' takes back the last change, a delete included. While you are typing in a box it takes back typing only: click an empty part of the canvas first.' },
    ],
    notes: ['A new box always lands in the middle of the window. If a box seems to have vanished, it is under a newer one: drag the top one aside.'] },
  { id: 'view', mode: 'any', group: 'both', title: 'Move around the canvas and zoom',
    intro: 'The canvas is much larger than the window. You look at one part of it at a time.',
    steps: [
      { t: 'Drag an empty part of the canvas to slide it.' },
      { t: 'Click <b>⊕</b> at the top left, unless its buttons are already showing. They zoom in, zoom out, or go back to 100 %.', show: pillOpen('view') },
      { t: '<b>Lost?</b> Among those buttons, <b>Fit everything on the screen</b> (four arrows pointing outward) brings all of your boxes back into view.', show: item('view', 'Fit everything') },
    ] },
  { id: 'weeks', mode: 'simple', chapter: 'weeks', group: 'simple', title: 'Find an earlier week',
    intro: 'The simple notebook keeps one canvas for each week. A new one starts the first time you open the notebook in a new week. The week’s name is at the top.',
    steps: [
      { t: 'Click the week’s name to choose any earlier week.', show: WEEK },
      { t: '<b>‹</b> and <b>›</b> beside it go to the canvas before and the one after. A week in which you never opened the notebook has no canvas, so they pass over it.', show: or(P('#nbc-simple-bar .nbc-sb-step:not([disabled])'), WEEK) },
      { t: '<b>This week</b> brings you back to the current week. It shows only while you look at another week.', show: or(P('#nbc-simple-bar [data-s="today"]'), WEEK) },
    ] },
  { id: 'draw', mode: 'any', group: 'both', title: 'Draw or highlight on the canvas',
    steps: [
      { t: 'Click the round button at the bottom right, unless its row of tools is already showing. It shows a <b>hand</b> at first, and afterwards the tool you last chose.', show: pillOpen('hand') },
      { t: 'Choose <b>Pen</b> or <b>Highlighter</b>, then draw with the mouse or a stylus. On a touch screen a finger slides the canvas: it does not draw.', show: item('hand', 'Pen —') },
      { t: 'To stop drawing, choose <b>Move</b>, the hand, among the same tools.', show: item('hand', 'Move —') },
    ] },
  { id: 'files', mode: 'simple', group: 'simple', title: 'Add a PDF or a web page',
    intro: 'Three more buttons under ＋. Use the one that matches your file.',
    steps: [
      { t: 'Click <b>＋</b> at the bottom of the canvas, unless its row of buttons is already showing.', show: PLUS_OPEN },
      { t: '<b>PDF</b> (the page button): choose a PDF from your computer. Its pages show in a box you can scroll.', show: fan('PDF') },
      { t: '<b>HTML file</b> (the button with <b>&lt;&gt;</b>): choose a plot or a report that you saved as a web page.', show: fan('HTML file') },
      { t: '<b>Website</b> (the globe) keeps a copy of a web page as it is today. First save the page in Chrome or Edge: <span class="nbh-nw"><kbd>Ctrl</kbd>+<kbd>S</kbd></span> ' + MAC('S') + ', as <i>Webpage, Single File</i>. Then click the globe and <b>Add a page saved in the browser</b>.', show: fan('Website') },
    ],
    notes: ['Typing an address into the Website window works only in the Scientia desktop app. On the lab site, add a saved page as in step 4.'] },
  { id: 'project', mode: 'full', chapter: 'project', group: 'full', title: 'File results under a project',
    intro: 'In Scientia every note can belong to a project, so the results of one project stay together.',
    steps: [
      { t: 'Click <b>Portfolio</b> in the row of tabs at the top.', show: A('#tabs a.tab', 'Portfolio') },
      { t: 'Find your project by name in the list on the left and click it. The projects your PI gave you are under <b>Assigned to you in RM</b>.', show: or(A('.pf-grp[data-g="assigned"]'), A('.pf-grp[data-g="mine"]'), A('.pf-rows')) },
      { t: 'Click <b>+ Note</b> under the project’s name. A new note opens, already filed under that project, with one empty text box in it.', show: A('.pf-acts .btn', '+ Note') },
      { t: 'The card at the top of the note has a <b>Title</b> line. Select what is there and type your own, for example <i>Scratch assay, day 1</i>.', show: or(A('.box.head input.lab-h-title'), A('.box.head input')) },
      { t: 'Add your pictures and text boxes: <b>＋</b> at the bottom, or drop the files on an empty part of the note.', show: PLUS_OPEN },
      { t: 'To let the lab read what you wrote, set <b>Seen by</b> to <b>Lab members</b>. They can then read the note’s text on the project’s page in RM. Pictures, videos and drawings are not shown there. Until you do, only you see the note.', show: A('.box.head button', 'Lab members') },
    ],
    notes: ['No project under <b>Assigned to you in RM</b>? Click <b>Refresh from RM</b> under the list. If it is still missing, ask your PI to assign you to the project in RM. <b>+ Project</b> makes one of your own.',
      '<b>Seen by</b> is only on a note in a project your PI assigned you.',
      '<b>To show someone your pictures too</b>, share the project: in Portfolio, click the <b>people</b> button in the row with <b>+ Note</b> and choose the person. <b>Share</b> lets them read the whole project in their own Scientia. <b>Collaborate</b> lets them edit it.',
      'A note you already wrote can be filed afterwards: choose the project on the <b>Project</b> line of its card.',
      'A week from the simple notebook can be filed the same way. The whole week then belongs to the project, and <b>Seen by</b> covers everything you add to that week later. To share one result, make a note for it in the project.'] },
  { id: 'full-picture', mode: 'full', group: 'full', title: 'Add a picture or a video in Scientia',
    intro: 'Open the note the picture belongs in first. (To make one, see <i>File results under a project</i>.) Scientia’s ＋ holds more than five things, so the image panel is one step further in.',
    first: 'Open a note first: ＋ is at the bottom of an open note.',
    steps: [
      { t: 'Click <b>＋</b> at the bottom of the note, unless its row of buttons is already showing.', show: PLUS_OPEN },
      { t: 'Click <b>⋯</b>, the last button: <i>Everything that can go in this note</i>.', show: fan('Everything that can go') },
      { t: 'Click in the search line, type <b>image</b> and click <b>Image panel…</b>. Then pick a shape and choose your files, as in the simple notebook.', show: A('.pop input') },
    ],
    notes: ['Click the <b>bolt</b> at the right of the Image panel row to keep it in your ＋ row from then on.', 'Dropping files on an empty part of the note works here too.'] },
  { id: 'switch', mode: 'any', chapter: 'scientia', group: 'both', title: 'Go between the simple notebook and Scientia',
    intro: 'They are two views of the same notes, so nothing is lost by moving between them.',
    steps: [
      { t: 'From the simple notebook: <b>Open in Scientia</b>, at the top right, opens the week you are on in Scientia.', show: P('#nbc-simple-bar [data-s="full"]'), mode: 'simple' },
      { t: 'From Scientia: <b>Lab Notebook</b>, at the bottom left, then <b>Simple notebook</b>.', show: P('#nbc-fab .nbc-fab-b'), mode: 'full' },
      { t: 'In Scientia your weeks are listed under <b>Portfolio</b>, in <b>Quick notes</b>. A week you filed under a project is listed under that project instead.' },
    ] },
];
const GROUPS = [
  { key: 'simple', label: 'In the simple notebook' },
  { key: 'full', label: 'In Scientia' },
  { key: 'both', label: 'In both' },
];
/* the two notebooks, side by side (the panel's "Simple notebook or Scientia?", the training page, the video's card) */
const COMPARE = {
  heads: ['', 'Simple notebook', 'Scientia'],
  rows: [
    ['What it is', 'One canvas for each week, started for you', 'The full notebook: every note you keep, organised by project'],
    ['Use it for', 'Getting started, and a quick record of the week', 'Results that belong to a project, experiments, protocols, reading'],
    ['How notes are arranged', 'By week', 'By project and theme (the Portfolio tab), with Today, Calendar and Tasks beside it'],
    ['What you can add', 'Text boxes, pictures and videos, PDFs, web pages, pen and highlighter', 'All of that, and protocols, well plates, tasks, materials, equations, recordings, papers from the lab library'],
    ['Projects', 'A week starts outside any project', 'A note is filed under a project your PI assigned you, or one of your own'],
    ['Who can read it', 'Only you, unless you share the week from Scientia', 'Only you, until you share. <b>Seen by</b> → <b>Lab members</b> shows a note’s text on its project’s page in RM. Sharing the project shows all of it to the people you choose'],
    ['On your computer', 'In the browser', 'In the browser, and in step with the Scientia desktop app once you connect it to your account'],
  ],
  foot: 'Both save themselves to your lab account as you work, and they hold the same notes: a week you wrote in the simple notebook is an ordinary note in Scientia.',
};
const SAVED = 'Your notebook saves itself to your lab account as you work, so it is there when you sign in on another computer. Keep the original files of your pictures and videos as well.';

function topicById(id) { return TOPICS.filter(t => t.id === id)[0] || null; }
function modeName(m) { return m === 'full' ? 'Scientia' : m === 'simple' ? 'the simple notebook' : ''; }

/* ─── the video's chapters (written by the recorder) ─── */
function loadMeta() {
  if (S.metaP) return S.metaP;
  S.metaP = fetch(META_URL, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(j => { S.meta = cleanMeta(j); return S.meta; }).catch(() => { S.meta = null; return null; });
  return S.metaP;
}
/** The recorder's .json, taken only in the shape this page writes into its markup: file names, finite times, plain text. */
function cleanMeta(j) {
  const name = v => typeof v === 'string' && /^[\w.-]+$/.test(v), num = v => typeof v === 'number' && isFinite(v) && v >= 0, str = v => typeof v === 'string' ? v : '';
  if (!j || typeof j !== 'object' || !name(j.video) || !Array.isArray(j.chapters)) return null;
  const chapters = j.chapters.filter(c => c && /^[\w-]+$/.test(str(c.id)) && num(c.t0) && num(c.t1) && c.t1 >= c.t0).map(c => ({ id: c.id, title: str(c.title), t0: c.t0, t1: c.t1 }));
  if (!chapters.length) return null;
  const captions = (Array.isArray(j.captions) ? j.captions : []).filter(c => Array.isArray(c) && num(c[0]) && typeof c[1] === 'string').map(c => [c[0], c[1]]);
  return { title: str(j.title), video: j.video, poster: name(j.poster) ? j.poster : '', v: /^[\w.-]*$/.test(str(j.v)) ? str(j.v) : '', duration: num(j.duration) ? j.duration : chapters[chapters.length - 1].t1, chapters, captions };
}
function chapter(id) { return S.meta && id ? S.meta.chapters.filter(c => c.id === id)[0] || null : null; }
function videoSrc() { return S.meta ? DIR + S.meta.video + '?v=' + encodeURIComponent(S.meta.v || '') : ''; }

/* ─── the ? button ─── */
/** Markup for a ? button: buttonHtml({ label: 'Help', at: 'bar' }). A click on one opens the panel under (or over) it.
 *  `at` names the place, so the panel stays with its button when the bar it sits in is drawn again. */
function buttonHtml(o) {
  o = o || {};
  return '<button type="button" class="nbh-btn' + (o.label ? ' nbh-btn-l' : '') + (o.cls ? ' ' + esc(o.cls) : '') + '" data-nbh="open" data-at="' + esc(o.at || '') + '" aria-haspopup="dialog" title="' + esc(o.title || 'Help: how to add pictures and text, find a week, file results under a project') + '">' +
    '<span class="nbh-q" aria-hidden="true">?</span>' + (o.label ? '<span>' + esc(o.label) + '</span>' : '<span class="nbh-sr">Help</span>') + '</button>';
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-nbh]'); if (!b) return;
  const act = b.dataset.nbh;
  if (act === 'open') { e.preventDefault(); if (S.open && S.at === (b.dataset.at || '')) close(); else open({ at: b.dataset.at || '', topic: b.dataset.topic || null }); }
  else if (act === 'video') { e.preventDefault(); openVideo(b.dataset.chapter || null); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (S.video) { e.preventDefault(); closeVideo(); } else if (S.open) { e.preventDefault(); close(); }
});

/* ─── the panel ─── */
/** The ? the panel belongs to: the one at S.at, else any that is on screen (the bar it was in may be gone). */
function anchorEl() {
  const all = Array.from(document.querySelectorAll('[data-nbh="open"]')).filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  return all.filter(b => (b.dataset.at || '') === S.at)[0] || all[0] || null;
}
function open(o) {
  o = o || {};
  S.at = o.at != null ? String(o.at) : S.at; S.side = null; S.clear = null;
  S.topic = o.topic && topicById(o.topic) ? o.topic : null; S.step = 0;
  if (!S.panel) {
    const p = document.createElement('div'); p.className = 'nbh nbh-panel'; p.id = 'nbh-panel'; p.tabIndex = -1; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Lab Notebook help');
    p.addEventListener('click', onPanelClick); document.body.appendChild(p); S.panel = p;
    window.addEventListener('resize', () => { if (!S.open) return; S.clear = null; place(); const b = S.ringFor && resolve(S.ringFor); if (b) dodge(b); });
  }
  S.open = true; S.panel.hidden = false; place(); paint(); place();   // placed first: a step measures the panel to keep it off its control
  try { S.panel.focus({ preventScroll: true }); } catch (e) {}       // Tab now walks the panel; the notebook stays usable beside it
  if (S.meta === undefined) loadMeta().then(() => { if (S.open) { paint(); place(); } });
  const a = anchorEl(); if (a) a.setAttribute('aria-expanded', 'true');
}
function close() {
  S.open = false; ring(null); clearInterval(S.watch); S.watch = 0;
  if (S.panel) S.panel.hidden = true;
  document.querySelectorAll('[data-nbh="open"][aria-expanded]').forEach(b => b.removeAttribute('aria-expanded'));
  const a = anchorEl(); if (a) { try { a.focus({ preventScroll: true }); } catch (e) {} }
}
/** Under the button when it is in the top half of the window, over it otherwise; a sheet along the bottom on a phone.
 *  dodge() moves it off the control a step points at: S.side puts it on the other side of the window; when there is no
 *  room beside the control (a narrow window, a phone's sheet), S.clear { edge, max } puts it above or below the
 *  control and no taller than the room there. */
function place() { placeBox(); keep(); }
function placeBox() {
  const p = S.panel; if (!p || !S.open) return;
  const vw = window.innerWidth, vh = window.innerHeight, sheet = vw < 600, c = S.clear;
  p.classList.toggle('nbh-sheet', sheet); p.classList.toggle('nbh-top', sheet && !!c && c.edge === 'top');
  p.style.left = p.style.right = p.style.top = p.style.bottom = ''; p.style.maxHeight = '';
  if (sheet) { if (c) p.style.maxHeight = Math.max(MIN_H, Math.min(c.max, vh * (c.edge === 'top' ? .48 : .62))) + 'px'; return; }
  const el = anchorEl(), a = el ? el.getBoundingClientRect() : null, w = Math.min(380, vw - 24);
  if (S.side === 'left') p.style.left = '12px'; else if (S.side === 'right') p.style.right = '12px';
  else if (!a) p.style.right = '16px';
  else if (a.left + a.width / 2 > vw / 2) p.style.right = Math.max(12, vw - a.right) + 'px'; else p.style.left = Math.max(12, Math.min(a.left, vw - w - 12)) + 'px';
  if (c) { if (c.edge === 'top') p.style.top = (BAR + 8) + 'px'; else p.style.bottom = '12px'; p.style.maxHeight = Math.max(MIN_H, c.max) + 'px'; return; }
  if (!a) { p.style.top = '72px'; p.style.maxHeight = (vh - 88) + 'px'; return; }
  if (a.top < vh / 2) { p.style.top = (a.bottom + 8) + 'px'; p.style.maxHeight = Math.max(220, vh - a.bottom - 24) + 'px'; }
  else { p.style.bottom = (vh - a.top + 8) + 'px'; p.style.maxHeight = Math.max(220, a.top - 8 - BAR) + 'px'; }   // stays under RM's own bar
}
/** The panel must not sit on the control it points at. Checked again after each move, not assumed. */
function dodge(box) {
  const p = S.panel; if (!p || !box) return;
  const m = 10, vw = window.innerWidth, vh = window.innerHeight;
  const hit = () => { const r = p.getBoundingClientRect(); return !(box.x + box.w <= r.left - m || box.x >= r.right + m || box.y + box.h <= r.top - m || box.y >= r.bottom + m); };
  if (!hit()) return;
  const sheet = p.classList.contains('nbh-sheet');
  if (!sheet) {
    const side = box.x + box.w / 2 > vw / 2 ? 'left' : 'right';
    if (S.side !== side || S.clear) { S.side = side; S.clear = null; place(); if (!hit()) return; }
  }
  const above = box.y - m - (sheet ? 0 : BAR + 8), below = vh - (box.y + box.h) - m - (sheet ? 0 : 12);
  S.clear = below >= above ? { edge: 'bottom', max: below } : { edge: 'top', max: above };
  place();
}
/** What the person is looking at in the panel stays in sight: the control there that has the keyboard's focus, else the
 *  step they are on (or the element given). Run when the steps are drawn, when the panel is moved or made shorter, and
 *  when a step's note appears. Only the panel's own list is scrolled, never the page or the notebook. */
function keep(el) {
  const p = S.panel, b = p && p.querySelector('.nbh-body'); if (!b || !S.open) return;
  const f = document.activeElement, fin = !!f && f !== b && b.contains(f);
  if (el && fin && !el.contains(f)) return;   // the keyboard is on another control in the list: the list stays where it is
  el = el || (fin ? f : p.querySelector('.nbh-step.on')); if (!el || !b.contains(el)) return;
  const r = el.getBoundingClientRect(), o = b.getBoundingClientRect(), pad = 6;
  if (r.top < o.top + pad) b.scrollTop -= o.top + pad - r.top;
  else if (r.bottom > o.bottom - pad) b.scrollTop += Math.min(r.bottom - (o.bottom - pad), r.top - (o.top + pad));   // a step taller than the list shows its top
}
function paint() {
  const p = S.panel; if (!p) return;
  clearInterval(S.watch); S.watch = 0;
  const t = S.topic === 'compare' || S.topic === 'saved' ? null : topicById(S.topic);
  const had = p.contains(document.activeElement) ? document.activeElement : null, d = had && had.dataset || {};
  const again = had && d.h ? '[data-h="' + d.h + '"]' + (d.i != null ? '[data-i="' + d.i + '"]' : '') + (d.id != null ? '[data-id="' + d.id + '"]' : '') : null;
  p.innerHTML = '<div class="nbh-head"><span class="nbh-q" aria-hidden="true">?</span><b>' + (S.topic ? 'How to' : 'Lab Notebook help') + '</b><span class="nbh-sp"></span>' +
    '<button type="button" class="nbh-x" data-h="close" title="Close" aria-label="Close help">' + (icon('x-mark') || '×') + '</button></div>' +
    '<div class="nbh-body">' + (S.topic === 'compare' ? compareView() : t ? topicView(t) : homeView()) + '</div>' + (t ? navHtml(t) : '');
  const b = p.querySelector('.nbh-body'); if (b) b.scrollTop = 0;
  if (had) { const to = (again && p.querySelector(again + ':not([disabled])')) || (d.h === 'next' || d.h === 'prev' ? p.querySelector('.nbh-pri') : null) || p; try { to.focus({ preventScroll: true }); } catch (e) {} }
  if (t) { keep(); showStep(); }
}
function homeView() {
  const c = ctx(), m = S.meta, order = c.mode === 'full' ? ['full', 'both', 'simple'] : ['simple', 'both', 'full'];
  let h = '';
  if (m) h += '<button type="button" class="nbh-watch" data-nbh="video"><span class="nbh-thumb">' + (m.poster ? '<img src="' + esc(DIR + m.poster + '?v=' + encodeURIComponent(m.v)) + '" alt="" loading="lazy">' : '') + '<span class="nbh-play">' + icon('play') + '</span></span>' +
    '<span class="nbh-watch-t"><b>Watch the overview</b><span>' + Math.max(1, Math.round(m.duration / 60)) + ' min · no sound needed</span></span></button>';
  h += '<p class="nbh-lead">Pick what you want to do. Each topic is a list of steps. A step rings the button it means: click that button yourself, then click <b>Next</b> here.</p>';
  order.forEach(k => {
    const g = GROUPS.filter(x => x.key === k)[0], ts = TOPICS.filter(t => t.group === k); if (!ts.length) return;
    h += '<div class="nbh-grp">' + esc(g.label) + (k === c.mode ? ' <span class="nbh-here">you are here</span>' : '') + '</div>' +
      ts.map(t => '<button type="button" class="nbh-row" data-h="topic" data-id="' + esc(t.id) + '"><span>' + esc(t.title) + '</span>' + icon('chevron-right') + '</button>').join('');
  });
  h += '<div class="nbh-grp">About the two notebooks</div>' +
    '<button type="button" class="nbh-row" data-h="topic" data-id="compare"><span>Simple notebook or Scientia: what is the difference?</span>' + icon('chevron-right') + '</button>' +
    '<p class="nbh-saved">' + SAVED + '</p>' +
    '<a class="nbh-all" href="' + GUIDE_URL + '" target="_blank" rel="noopener">The whole guide on one page' + icon('arrow-top-right-on-square') + '</a>';
  return h;
}
function needNote(t) {
  const c = ctx(); if (c.mode === 'page' || c.mode === t.mode || (t.mode === 'any' && c.mode !== 'menu')) return '';
  const go = typeof c.go === 'function', to = t.mode === 'any' ? 'simple' : t.mode;
  return '<div class="nbh-need"><span>' + (t.mode === 'any' ? 'These steps work in both notebooks. Open one to follow along.' :
    'These steps are done in <b>' + modeName(t.mode) + '</b>' + (c.mode === 'menu' ? '.' : ', and you are in ' + modeName(c.mode) + '.')) + '</span>' +
    (go ? '<button type="button" class="nbh-b" data-h="go" data-m="' + esc(to) + '">Open ' + (to === 'full' ? 'Scientia' : 'the simple notebook') + '</button>' : '') + '</div>';
}
function phoneNote() {
  return onPhone() ? '<div class="nbh-need nbh-phone"><span>You are on a phone, where the notebook shows a list of cards with other buttons. These steps are for the <b>canvas</b>, as on a computer. To get the canvas here, open a note and tap <b>Canvas</b> under its cards.</span></div>' : '';
}
/** Back, Step n of N, Next: kept in a footer under the steps, so it stays in sight when the list is long. */
function navHtml(t) {
  const n = t.steps.length;
  return '<div class="nbh-foot"><div class="nbh-nav"><button type="button" class="nbh-b" data-h="prev"' + (S.step ? '' : ' disabled') + '>Back</button><span class="nbh-count">Step ' + (S.step + 1) + ' of ' + n + '</span>' +
    (S.step < n - 1 ? '<button type="button" class="nbh-b nbh-pri" data-h="next">Next</button>' : '<button type="button" class="nbh-b nbh-pri" data-h="home">Done</button>') + '</div></div>';
}
function topicView(t) {
  const ch = chapter(t.chapter);
  return '<button type="button" class="nbh-back" data-h="home">' + icon('chevron-left') + '<span>All topics</span></button>' +
    '<h2 class="nbh-title">' + esc(t.title) + '</h2>' + needNote(t) + phoneNote() + (t.intro ? '<p class="nbh-intro">' + t.intro + '</p>' : '') +
    '<ol class="nbh-steps">' + t.steps.map((s, i) => '<li class="nbh-step' + (i === S.step ? ' on' : '') + '" data-h="step" data-i="' + i + '"><span class="nbh-n">' + (i + 1) + '</span><div class="nbh-st"><div>' + s.t + '</div>' +
      (s.show ? '<button type="button" class="nbh-show" data-h="show" data-i="' + i + '">' + icon('cursor-arrow-rays') + '<span>Show me</span></button><span class="nbh-miss" hidden></span>' : '') + '</div></li>').join('') + '</ol>' +
    (t.notes && t.notes.length ? '<ul class="nbh-notes">' + t.notes.map(x => '<li>' + x + '</li>').join('') + '</ul>' : '') +
    (ch ? '<button type="button" class="nbh-clip" data-nbh="video" data-chapter="' + esc(ch.id) + '">' + icon('play') + '<span>Watch this part of the video (' + clock(ch.t1 - ch.t0) + ')</span></button>' : '');
}
function compareHtml() {
  return '<table class="nbh-cmp"><thead><tr>' + COMPARE.heads.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' +
    COMPARE.rows.map(r => '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>').join('') + '</tbody></table><p class="nbh-cmp-foot">' + COMPARE.foot + '</p>';
}
function compareView() {
  const ch = chapter('compare');
  return '<button type="button" class="nbh-back" data-h="home">' + icon('chevron-left') + '<span>All topics</span></button><h2 class="nbh-title">Simple notebook or Scientia?</h2>' +
    '<p class="nbh-intro">Start in the simple notebook. Move to Scientia when your results belong to a project.</p>' + compareHtml() +
    (ch ? '<button type="button" class="nbh-clip" data-nbh="video" data-chapter="compare">' + icon('play') + '<span>Watch this part of the video (' + clock(ch.t1 - ch.t0) + ')</span></button>' : '');
}
function onPanelClick(e) {
  const b = e.target.closest('[data-h]'); if (!b || b.disabled) return;
  const k = b.dataset.h, t = topicById(S.topic);
  if (k === 'close') return close();
  if (k === 'home') { S.topic = null; S.step = 0; ring(null); paint(); place(); return; }
  if (k === 'topic') { S.topic = b.dataset.id; S.step = 0; paint(); place(); return; }
  if (k === 'go') { const c = ctx(); if (typeof c.go === 'function') { try { c.go(b.dataset.m); } catch (err) { console.warn('[notebook-help] go', err); } } setTimeout(() => { if (S.open) { paint(); place(); } }, 0); return; }
  if (!t) return;
  if (k === 'next' && S.step < t.steps.length - 1) { S.step++; paint(); }
  else if (k === 'prev' && S.step > 0) { S.step--; paint(); }
  else if (k === 'show') { e.stopPropagation(); S.step = +b.dataset.i || 0; paint(); }
  else if (k === 'step') { const i = +b.dataset.i || 0; if (i !== S.step) { S.step = i; paint(); } }
}
/** The step you are on: ring what it names, or say why it cannot be shown. A control that is not on the screen yet
 *  (the notebook is still opening, or the step before has not been done) is looked for again until it is. */
function showStep() {
  const t = topicById(S.topic), s = t && t.steps[S.step]; ring(null); clearInterval(S.watch); S.watch = 0;
  if (S.clear) { S.clear = null; place(); }   // the room the last step's control left is not this step's
  if (!s || !s.show || !S.panel || S.video) return;   // a video is playing over the page: closeVideo() comes back here
  const li = S.panel.querySelector('.nbh-step.on'), miss = li && li.querySelector('.nbh-miss');
  const say = (text) => { if (!miss || !miss.isConnected || miss.textContent === (text || '')) return; miss.hidden = !text; miss.textContent = text || ''; if (text) keep(li); };
  const c = ctx(), need = s.mode || (t.mode === 'any' ? null : t.mode);
  if (c.mode === 'menu') return say('Open ' + (need ? modeName(need) : 'a notebook') + ' to see where this is.');
  if (need && c.mode !== need) return say(s.mode ? 'This button is in ' + modeName(need) + '.' : 'Open ' + modeName(need) + ' to see where this is.');
  const key = S.topic + ':' + S.step, t0 = Date.now();
  const look = () => {
    if (!S.open || S.video || S.topic + ':' + S.step !== key) { clearInterval(S.watch); S.watch = 0; return true; }
    if (onPhone()) { say('This button is not in the phone layout. Tap Canvas under the note first.'); return false; }
    const hit = resolve(s.show);
    if (hit) { clearInterval(S.watch); S.watch = 0; const ph = S.panel.querySelector('.nbh-phone'); if (ph) ph.remove(); say(''); dodge(hit); ring(s.show); return true; }
    if (Date.now() - t0 > 1500) say(S.step === 0 ? (t.first || 'It is not on the screen yet.') : 'It is not on the screen yet. It will be shown once the step before this one is done.');
    return false;
  };
  if (!look()) S.watch = setInterval(look, 400);
}

/* ─── "Show me": a ring round a control, in the app's frame or on this page ─── */
function docFor(where) {
  if (where === 'page') return { doc: document, dx: 0, dy: 0, w: window.innerWidth, h: window.innerHeight };
  const f = ctx().frame; let doc = null; try { doc = f && f.isConnected ? f.contentDocument : null; } catch (e) {}
  if (!doc) return null; const r = f.getBoundingClientRect(); return { doc, dx: r.left, dy: r.top, w: f.clientWidth, h: f.clientHeight };
}
/** → { x, y, w, h, alt } in this window (alt: 0 the control itself, 1+ one of its `or` stand-ins), or null when none is
 *  on screen. The first candidate that can be seen and used is taken: one scrolled out of its frame, or disabled, is
 *  passed over. The box is the part of it that shows (a frame clips what is past its edge). */
function resolve(target) {
  const tries = [target].concat(target.or || []), vw = window.innerWidth, vh = window.innerHeight;
  for (let i = 0; i < tries.length; i++) {
    const c = tries[i], d = docFor(c.in); if (!d) continue;
    let els = []; try { els = Array.from(d.doc.querySelectorAll(c.sel)); } catch (e) { continue; }
    for (const el of els) {
      if (el.disabled || (c.text != null && el.textContent.trim() !== c.text)) continue;
      const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) continue;
      const l = Math.max(r.left, 0), t = Math.max(r.top, 0), rr = Math.min(r.right, d.w), bb = Math.min(r.bottom, d.h);   // inside its own frame
      const x0 = Math.max(l + d.dx, 0), y0 = Math.max(t + d.dy, 0), x1 = Math.min(rr + d.dx, vw), y1 = Math.min(bb + d.dy, vh);   // inside this window
      if (x1 - x0 < 6 || y1 - y0 < 6) continue;
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, alt: i };
    }
  }
  return null;
}
function ring(target) {
  cancelAnimationFrame(S.raf); S.raf = 0; S.ringFor = target || null; S.ringAt = '';
  if (!target) { if (S.ring) S.ring.hidden = true; return; }
  if (!S.ring) { S.ring = document.createElement('div'); S.ring.className = 'nbh nbh-ring'; S.ring.setAttribute('aria-hidden', 'true'); document.body.appendChild(S.ring); }
  S.ringUntil = Date.now() + RING_MS;
  const tick = () => {
    if (S.ringFor !== target || Date.now() > S.ringUntil || !S.open) { if (S.ring) S.ring.hidden = true; S.raf = 0; return; }
    const b = resolve(target);
    if (!b) S.ring.hidden = true;
    else { const pad = 6, st = S.ring.style, at = [b.x, b.y, b.w, b.h].map(Math.round).join(); if (at !== S.ringAt) { S.ringAt = at; dodge(b); } S.ring.hidden = false; st.left = (b.x - pad) + 'px'; st.top = (b.y - pad) + 'px'; st.width = (b.w + 2 * pad) + 'px'; st.height = (b.h + 2 * pad) + 'px'; st.borderRadius = Math.min(b.w, b.h) < 60 && Math.abs(b.w - b.h) < 8 ? '50%' : '10px'; }
    S.raf = requestAnimationFrame(tick);
  };
  tick();
}

/* ─── the video ─── */
/** Plays the overview over the page. With a chapter id: that part, from its start to its end, then it waits. */
function openVideo(chapterId) {
  loadMeta().then((m) => {
    if (!m) { if (window.TOAST && TOAST.info) TOAST.info('The video is not on this site yet.'); return; }
    closeVideo(); ring(null); clearInterval(S.watch); S.watch = 0;
    S.videoFrom = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const o = document.createElement('div'); o.className = 'nbh nbh-video'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', m.title || 'Lab Notebook basics');
    o.innerHTML = '<div class="nbh-vbox"><div class="nbh-vhead"><b>' + esc(m.title || 'Lab Notebook basics') + '</b><span class="nbh-sp"></span><a class="nbh-vlink" href="' + GUIDE_URL + '" target="_blank" rel="noopener">Written guide</a>' +
      '<button type="button" class="nbh-x" data-v="close" title="Close" aria-label="Close the video">' + (icon('x-mark') || '×') + '</button></div>' +
      '<video class="nbh-v" controls playsinline preload="metadata"' + (m.poster ? ' poster="' + esc(DIR + m.poster + '?v=' + encodeURIComponent(m.v)) + '"' : '') + ' src="' + esc(videoSrc()) + '"></video>' +
      '<div class="nbh-chaps">' + m.chapters.map(c => '<button type="button" class="nbh-chap" data-v="seek" data-id="' + esc(c.id) + '"><span>' + clock(c.t0) + '</span>' + esc(c.title) + '</button>').join('') + '</div></div>';
    document.body.appendChild(o); S.video = o;
    const v = o.querySelector('video'); let stopAt = null;   // the end of the part asked for; anything the person does with the player clears it
    const mark = () => { const t = v.currentTime; o.querySelectorAll('.nbh-chap').forEach(b => { const c = chapter(b.dataset.id); b.classList.toggle('on', !!c && t >= c.t0 - .05 && t < c.t1 - .05); }); };
    v.addEventListener('timeupdate', () => { if (stopAt != null && v.currentTime >= stopAt - .12) { const end = stopAt; stopAt = null; v.pause(); if (v.currentTime > end) v.currentTime = Math.max(0, end - .05); } mark(); });   // timeupdate comes every ~250 ms: step back to the part's last frame
    o.addEventListener('click', (e) => {
      if (e.target === o) return closeVideo();
      const b = e.target.closest('[data-v]'); if (!b) return;
      if (b.dataset.v === 'close') closeVideo();
      else if (b.dataset.v === 'seek') { const c = chapter(b.dataset.id); stopAt = null; v.currentTime = c ? c.t0 : 0; v.play().catch(() => {}); }
    });
    o.addEventListener('keydown', (e) => {   // Tab stays in the player while it covers the page
      if (e.key !== 'Tab') return;
      const f = Array.from(o.querySelectorAll('a[href], button, video')), a = document.activeElement, first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (a === first || !o.contains(a))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (a === last || !o.contains(a))) { e.preventDefault(); first.focus(); }
    });
    const c = chapter(chapterId), start = () => {
      if (c) { v.addEventListener('seeked', () => { stopAt = c.t1; v.addEventListener('seeking', () => { stopAt = null; }, { once: true }); }, { once: true }); v.currentTime = c.t0; }
      v.play().catch(() => {}); mark();
    };
    if (v.readyState >= 1) start(); else v.addEventListener('loadedmetadata', start, { once: true });
    const x = o.querySelector('.nbh-x'); if (x) x.focus({ preventScroll: true });
  });
}
function closeVideo() {
  if (!S.video) return;
  const v = S.video.querySelector('video'); try { if (v) { v.pause(); v.removeAttribute('src'); v.load(); } } catch (e) {}
  S.video.remove(); S.video = null;
  const from = S.videoFrom, to = from && from.isConnected ? from : S.open && S.panel ? S.panel : anchorEl(); S.videoFrom = null;
  if (to) { try { to.focus({ preventScroll: true }); } catch (e) {} }
  if (S.open && topicById(S.topic)) showStep();   // the step the video covered is shown again
}

/* ─── the same guide, written out (the training page) ─── */
function guideHtml() {
  return GROUPS.map(g => '<h3 class="nbh-g-h">' + esc(g.label) + '</h3>' + TOPICS.filter(t => t.group === g.key).map(t =>
    '<section class="nbh-g" id="how-' + esc(t.id) + '" data-chapter="' + esc(t.chapter || '') + '"><h4>' + esc(t.title) + '</h4>' + (t.intro ? '<p>' + t.intro + '</p>' : '') +
    '<ol>' + t.steps.map(s => '<li>' + s.t + '</li>').join('') + '</ol>' + (t.notes && t.notes.length ? '<ul class="nbh-g-notes">' + t.notes.map(x => '<li>' + x + '</li>').join('') + '</ul>' : '') + '</section>').join('')).join('');
}

window.NOTEBOOK_HELP = {
  /** where the person is: () => ({ mode: 'menu' | 'simple' | 'full', frame: the app's iframe, go(mode) }) */
  setContext(fn) { S.ctx = fn; },
  buttonHtml, open, close, isOpen: () => S.open, openVideo, closeVideo, loadMeta, guideHtml, compareHtml,
  /** the page moved to another notebook: a topic's note about where its steps are done is redrawn */
  refresh() { if (S.open) { paint(); place(); } },
  topics: () => TOPICS.map(t => ({ id: t.id, title: t.title, mode: t.mode, group: t.group, chapter: t.chapter || null, steps: t.steps.map(s => ({ t: s.t, show: s.show || null })) })),
  SAVED, GUIDE_URL, _resolve: resolve, _state: S, _onPhone: onPhone, _cleanMeta: cleanMeta, _dodge: dodge,
};
})();
