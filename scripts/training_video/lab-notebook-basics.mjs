// Lab Notebook basics — the training video for someone who has never opened the notebook.
//
//   node scripts/training_video/record.mjs lab-notebook-basics --shots --no-write   a take to look at, with a still per caption, all in out/
//   node scripts/training_video/record.mjs lab-notebook-basics --shots              the take that is kept: rm/training/lab-notebook-basics.{mp4,jpg,json}
//
// What it shows, in the order a new student needs it: the two notebooks; in the simple notebook, pictures and a
// video of a result in an image panel, moving and resizing a box, undo, a text box that describes the result, the
// weeks; then Scientia: the same canvas, a note filed under a project the PI assigned, sharing its text with the lab; the
// two notebooks side by side; the ? that holds all of it as steps.
//
// The scenes' ids are the chapters the site seeks to (rm/js/notebook-help.js names them in its topics: picture,
// arrange, describe, weeks, scientia, project, compare). Rename one here and there together.
// Everything on screen is made up (stage.mjs): the lab member, the project, the "results" (make_assets.py).
const J = JSON.stringify;
const app = (sel, o) => Object.assign({ in: 'app', sel }, o || {});
const nb = (sel, o) => Object.assign({ in: 'nb', sel }, o || {});
const el = (js, o) => Object.assign({ in: 'app', js }, o || {});
const cast = name => app(`[data-pill="insert"] .lab-fan-item[title^="${name}"]`, { round: true });
/** a caption, then a moment to read it before anything moves */
const tell = async (R, html, lead = 1000) => { await R.say(html); await R.sleep(lead); };
/** where something is inside the app's own frame: { x, y, w, h } */
const boxOf = (R, js) => R.app(`const e = ${js}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
const origin = R => R.top(`return __tv.origin('app')`);
/** the ＋ row has settled (a fan left open rolls into a row after 3 s and stays) */
const settled = async R => { await R.until('app', `(() => { const p = document.querySelector('[data-pill="insert"]'); return !!p && p.classList.contains('docked') && !p.classList.contains('rolling'); })()`, 15000); await R.sleep(800); };
/** files dragged in from a folder: the pointer carries a chip to (ax, ay) in the app's frame, and the app gets the drop */
async function dropFiles(R, files, ax, ay, label) {
  const o = await origin(R);
  await R.move([R.view[0] - 14, o.y + 190], 450);
  await R.top(`__tv.chip(${J(label)}); return 1`);
  await R.move([o.x + ax, o.y + ay], 1500); await R.sleep(450);
  await R.top(`__tv.chip(null); return 1`);
  await R.app(`const dt = new DataTransfer();
    for (const [n, t] of ${J(files)}) dt.items.add(new File([await (await fetch('/__assets/' + n)).blob()], n, { type: t }));
    const x = ${ax}, y = ${ay}, at = document.elementFromPoint(x, y);
    for (const t of ['dragenter', 'dragover', 'drop']) at.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
    return 1`);
}
const PICS = `[...document.querySelectorAll('.box.w-figure')][0]`;
const TEXT = `document.querySelector('.box.cmp.sel:not(.widget)')`;

const TITLE = `<div class="kick">McGhee Lab · Training</div><h1>Lab Notebook basics</h1>
  <p>Add pictures and videos of your results, describe them, and file them under a project.</p>
  <p class="small">No sound: the captions are under the picture. The results shown are made-up examples.</p>`;
const COMPARE = `<div class="kick">Which one?</div>
  <div class="cols">
    <div class="col"><h2>Simple notebook</h2><p class="sub">Start here</p><ul><li>One canvas each week</li><li>Text, pictures, videos, PDFs, pen</li><li>Arranged by week</li><li>Private: sharing is done in Scientia</li></ul></div>
    <div class="col"><h2>Scientia</h2><p class="sub">When results belong to a project</p><ul><li>Notes filed under your projects</li><li>All of that, and protocols, plates, tasks</li><li>Share a note’s text, or a whole project</li><li>In step with the desktop app</li></ul></div>
  </div>
  <p style="margin-top:24px">They hold the same notes. Move between them whenever you like.</p>`;
const END = `<div class="kick">That is the basics</div><h1>Now open the Lab Notebook and try it.</h1>
  <p>Every step from this video is under the <b>?</b> on the Lab Notebook, with a few more: zoom, pen, PDFs.</p>
  <p class="small">RM → Training → Lab Notebook basics has this video and the written guide.</p>`;

export default {
  title: 'Lab Notebook basics', out: 'rm/training/lab-notebook-basics', page: '/rm/pages/notebook.html', poster: 1.5, crf: 27,
  before: async R => {
    await R.until('nb', `!!document.querySelector('.nbc-choice[data-m="simple"]')`, 40000);
    await R.card(TITLE, 900);
  },
  scenes: [
    { id: 'title', run: async R => { await R.sleep(5600); await R.uncard(); } },

    { id: 'open', title: 'The two notebooks', run: async R => {
      await R.spot(nb('.nav-goto'), 300);
      await tell(R, 'To get to the <b>Lab Notebook</b> from anywhere in RM: click <b>Go to…</b> at the top and type <b>notebook</b>.', 2400);
      await R.read(); await R.spot(null);
      await tell(R, 'It opens on two choices.', 900);
      await R.spot(nb('.nbc-choice[data-m="simple"]'), 300);
      await tell(R, 'The <b>simple notebook</b>: one canvas each week. Start here.', 2400);
      await R.spot(nb('.nbc-choice[data-m="full"]'), 300);
      await tell(R, '<b>Scientia</b>: the full notebook, organised by project. We come back to it.', 2400);
      await R.read(); await R.spot(null);
      await R.click(nb('.nbc-choice[data-m="simple"]'), { rest: 500 });
      await R.cut(async () => { await R.until('app', `window.__ready === true && document.documentElement.classList.contains('sis-simple-on') && !!document.querySelector('[data-pill="insert"] .lab-pill-btn')`, 60000); await R.sleep(1800); });
      await tell(R, 'This is your canvas for this week. It is empty, and only you can see it.', 1600);
    } },

    { id: 'picture', title: 'Add pictures and a video', run: async R => {
      await tell(R, 'To add anything, click <b>＋</b> at the bottom of the canvas.');
      await R.click(app('[data-pill="insert"] .lab-pill-btn', { round: true }), { spot: true });
      await tell(R, 'Five buttons open. Point at one to read its name.', 200);
      await R.move(cast('Image panel'), 600);
      await settled(R);
      await tell(R, 'Left open, they settle into a row beside ＋ and stay there.', 1200);
      await tell(R, 'The <b>picture</b> button makes an <b>image panel</b>: a frame for pictures and videos.');
      await R.click(cast('Image panel'), { spot: true });
      await R.until('app', `!!document.querySelector('.modal .fg-preset[title="1 × 3"]')`);
      await tell(R, 'Pick a shape with a place for each file. <b>1 × 3</b> holds three side by side.', 1400);
      await R.say('The file window of your computer opens. Choose the files there: here, two pictures and a video.');
      await R.files(['scratch_0h.jpg', 'scratch_24h.jpg', 'scratch_timelapse.mp4'], () => R.click(app('.modal .fg-preset[title="1 × 3"]'), { spot: true }));
      await R.until('app', `document.querySelectorAll('.box.w-figure .fg-cell img').length === 2 && !!document.querySelector('.box.w-figure video')`, 20000);
      await R.sleep(1200);
      await tell(R, 'They fill the panel in order: A, B, C. A scratch in a cell layer at 0 hours, at 24 hours, and the time-lapse.', 1500);
      await tell(R, 'Click under a picture to write its caption.');
      await R.click(el(`document.querySelectorAll('.box.w-figure .fg-cap')[0]`)); await R.type('0 h');
      await R.click(el(`document.querySelectorAll('.box.w-figure .fg-cap')[1]`)); await R.type('24 h');
      await R.click(el(`document.querySelectorAll('.box.w-figure .fg-cap')[2]`)); await R.type('Time-lapse');
      await tell(R, 'Point at a video to play it.', 300);
      await R.move(app('.box.w-figure video'), 700); await R.sleep(3600);
      await tell(R, 'Files that work: JPG and PNG pictures, MP4 videos, each under 30 MB.', 2000);
      await tell(R, 'Microscope files (.nd2, .czi, most .tif) do not show in a browser. Export a JPG, PNG or MP4 first.', 2600);
    } },

    { id: 'arrange', title: 'Move, resize, undo', run: async R => {
      await tell(R, 'To move a box, drag it by the bar along its top.');
      const f = await boxOf(R, PICS), p = await R.point(app('.box.w-figure .bh', { dx: 230 }));
      await R.drag([p.x, p.y], [p.x + (440 - f.x), p.y + (40 - f.y)], { ms: 1200 });
      await tell(R, 'To make it larger or smaller, drag the handle in its bottom right corner.');
      const h = el(`document.querySelectorAll('.box.w-figure .rz')[1]`, { round: true }), hp = await R.point(h);
      await R.spot(h, 700); await R.spot(null);
      await R.drag([hp.x, hp.y], [hp.x + 200, hp.y + 74], { ms: 1300 });
      await tell(R, 'To delete a box, click <b>⋯</b> at its top right, then <b>Delete</b>.');
      await R.click(app('.box.w-figure .bmore', { round: true }), { spot: true });
      await R.until('app', `!!document.querySelector('.pop.menu')`);
      await R.click({ in: 'app', sel: '.pop.menu *', text: 'Delete' }, { rest: 700 });
      await R.until('app', `!document.querySelector('.box.w-figure')`);
      await tell(R, 'Deleted by mistake? <kbd>Ctrl</kbd>+<kbd>Z</kbd> (<kbd>⌘</kbd>+<kbd>Z</kbd> on a Mac) takes back the last change.', 1500);
      await R.key('z', { ctrl: true });
      await R.until('app', `!!document.querySelector('.box.w-figure video')`, 8000);
      await R.sleep(900);
    } },

    { id: 'describe', title: 'Describe the result', run: async R => {
      await tell(R, 'Now say what the result shows. The <b>pencil</b> button adds a text box.');
      await R.click(cast('New block'), { spot: true });
      await R.until('app', `!!${TEXT}`);
      await tell(R, 'It lands in the middle of the window, ready for typing.', 500);
      await R.type('After 24 h the gap is nearly closed.\nThe cells at the edge moved in as a sheet.', 40);
      await tell(R, 'It is on top of the pictures. Drag it by its top bar to where it belongs.');
      const f = await boxOf(R, PICS), b = await boxOf(R, TEXT), p = await R.point(app('.box.cmp.sel:not(.widget) .bh', { dx: 52 }));
      await R.drag([p.x, p.y], [p.x + (f.x - b.x), p.y + (f.y + f.h + 28 - b.y)], { ms: 1300 });
      await tell(R, 'Drag its right edge to make it wider.');
      const b2 = await boxOf(R, TEXT), e = await R.point(app('.box.cmp.sel:not(.widget) .rz'));
      await R.drag([e.x, e.y], [e.x + Math.round(f.w * .62 - b2.w), e.y], { ms: 1000 });
      await tell(R, 'Click <b>label</b> at the top of the box and give it a short name.');
      await R.click(app('.box.cmp.sel:not(.widget) .blab'), { spot: true }); await R.type('Result');
      const o = await origin(R);
      await R.click([o.x + 220, o.y + 300]);
      await tell(R, 'There is no Save button: the notebook saves itself to your lab account. Keep your original files as well.', 2600);
    } },

    { id: 'weeks', title: 'A canvas for every week', run: async R => {
      await tell(R, 'Each week has its own canvas. A new one starts when you open the notebook in a new week.', 1800);
      await R.spot(nb('#nbc-simple-bar .nbc-sb-week'), 300);
      await tell(R, 'Earlier weeks are in the list at the top. <b>‹</b> and <b>›</b> go to the one before and the one after.', 2000);
      await R.read(); await R.spot(null);
      await R.click(nb('#nbc-simple-bar .nbc-sb-step:not([disabled])', { round: true }), { spot: true });
      await R.until('app', `[...document.querySelectorAll('.box.cmp .ed')].some(e => /Seed the cells/.test(e.textContent))`, 15000);
      await tell(R, 'Last week, as you left it.', 1800);
      await R.click(nb('#nbc-simple-bar [data-s="today"]'), { spot: true });
      await R.until('app', `!!document.querySelector('.box.w-figure video')`, 15000);
      await tell(R, '<b>This week</b> brings you back.', 1500);
    } },

    { id: 'scientia', title: 'Open Scientia', run: async R => {
      await tell(R, 'The simple notebook is arranged by week. For results that belong to a project, open <b>Scientia</b>.', 1200);
      await R.click(nb('#nbc-simple-bar [data-s="full"]'), { spot: true });
      await R.cut(async () => { await R.until('app', `window.__ready === true && !!document.querySelector('#tabs a.tab') && !!document.querySelector('.box.head') && !!document.querySelector('.box.w-figure video')`, 60000); await R.sleep(2200); });
      await tell(R, 'The same canvas, now in Scientia. Nothing was lost: they are two views of the same notes.', 2400);
      await R.spot(app('#tabs'), 300);
      await tell(R, 'Scientia adds the tabs along the top…', 1800);
      await R.spot(app('.box.head'), 300);
      await tell(R, '…and a card on every note: its title, its type and its <b>project</b>. This one has no project yet.', 2600);
      await R.read(); await R.spot(null);
    } },

    { id: 'project', title: 'File results under a project', run: async R => {
      await tell(R, '<b>Portfolio</b> lists your projects.');
      await R.click({ in: 'app', sel: '#tabs a.tab', text: 'Portfolio' }, { spot: true });
      await R.until('app', `!!document.querySelector('.pf-rows .pf-row')`);
      await R.sleep(700);
      await tell(R, 'The projects your PI assigned to you in RM are at the top. Find yours by name and click it.', 1400);
      await R.click({ in: 'app', sel: '.pf-rows .pf-row', text: 'Wound closure' }, { spot: true });
      await tell(R, '<b>+ Note</b> starts a note that is already filed under this project.', 1200);
      await R.click({ in: 'app', sel: '.pf-acts .btn', text: '+ Note' }, { spot: true });
      await R.until('app', `!!document.querySelector('.box.head input.lab-h-title')`);
      await R.sleep(1400);
      const proj = el(`[...document.querySelectorAll('.box.head select')].find(s => s.selectedOptions[0] && /Wound closure/.test(s.selectedOptions[0].textContent))`);
      await R.spot(proj, 300);
      await tell(R, 'The note’s card shows where it belongs: <b>Project</b>, Wound closure on soft gels.', 2200);
      await R.read(); await R.spot(null);
      await tell(R, 'Give the note a title: select the old one and type.');
      await R.click(app('.box.head input.lab-h-title'));
      await R.key('a', { ctrl: true, after: 300 });
      if (!await R.app(`const i = document.querySelector('.box.head input.lab-h-title'); return i.selectionStart === 0 && i.selectionEnd === i.value.length && i.value.length > 0`)) await R.app(`document.querySelector('.box.head input.lab-h-title').select(); return 1`);
      await R.type('Scratch assay, day 1'); await R.key('Enter');
      await tell(R, 'Drag the empty canvas to slide it and make room.');
      const o = await origin(R);
      await R.drag([o.x + 250, o.y + 330], [o.x + 250 - 360, o.y + 330], { ms: 1400, hold: 600 });
      await tell(R, 'Add your results as before. The quickest way: drag the files out of a folder and drop them on an empty part of the note.', 600);
      const hd = await boxOf(R, `document.querySelector('.box.head')`);
      await dropFiles(R, [['scratch_0h.jpg', 'image/jpeg'], ['scratch_24h.jpg', 'image/jpeg']], Math.round(hd.x + hd.w + 56), Math.round(hd.y + 6), 'scratch_0h.jpg, scratch_24h.jpg');
      await R.until('app', `document.querySelectorAll('.box.w-figure .fg-cell img').length === 2`, 20000);
      await R.sleep(1400);
      await tell(R, 'The note starts with one empty text box. Click it and describe the result.');
      await R.click(el(`document.querySelector('.box.cmp:not(.widget) .ed')`)); await R.type('On the soft gel the gap is nearly closed at 24 h.', 40);
      await tell(R, 'The note is private until you set <b>Seen by</b> to <b>Lab members</b>.', 1400);
      await R.click({ in: 'app', sel: '.box.head button', text: 'Lab members' }, { spot: true });
      await tell(R, 'Lab members can now read the note’s <b>text</b> on this project’s page in RM. Pictures and videos are not shown there.', 3000);
      await tell(R, 'Back in <b>Portfolio</b>, the note is listed under its project.', 900);
      await R.click({ in: 'app', sel: '#tabs a.tab', text: 'Portfolio' }, { spot: true });
      await R.until('app', `!!document.querySelector('.pf-rows .pf-row') && /Scratch assay, day 1/.test(document.body.innerText)`, 10000);
      await R.sleep(2000);
      if (await R.app(`return !!document.querySelector('.pf-acts .lab-sharebtn')`)) {
        await R.spot(app('.pf-acts .lab-sharebtn', { round: true }), 300);
        await tell(R, 'To show someone the pictures too, share the whole project with them: the <b>people</b> button.', 2800);
        await R.read(); await R.spot(null);
      }
    } },

    { id: 'compare', title: 'Which notebook?', run: async R => {
      await R.say('');
      await R.card(COMPARE, 12500);
      await R.uncard();
    } },

    { id: 'help', title: 'The ? button', run: async R => {
      await tell(R, 'Stuck? Click <b>?</b>. It is on the menu, in the simple notebook, and here in Scientia.', 1200);
      await R.click(nb('#nbc-fab [data-nbh="open"]', { round: true }), { spot: true });
      await R.until('nb', `!!document.querySelector('#nbh-panel:not([hidden]) .nbh-row')`);
      await tell(R, 'Pick what you want to do.', 1600);
      await R.click(nb('#nbh-panel [data-h="topic"][data-id="project"]'), { spot: true });
      await R.until('nb', `(() => { const r = document.querySelector('.nbh-ring'); return !!r && !r.hidden; })()`, 8000);
      await tell(R, 'Each topic lists the steps, and rings the button that the step means.', 2600);
      await tell(R, '<b>Next</b> moves the ring to the following button.', 700);
      await R.click(nb('#nbh-panel [data-h="next"]')); await R.sleep(2000);
      await R.click(nb('#nbh-panel [data-h="next"]')); await R.sleep(2000);
      await R.click(nb('#nbh-panel [data-h="home"]'));
      if (await R.nb(`return !!document.querySelector('#nbh-panel .nbh-watch')`)) { await R.spot(nb('#nbh-panel .nbh-watch'), 300); await tell(R, 'The same panel plays this video, one part at a time.', 2400); await R.read(); await R.spot(null); }
      await R.read();
      await R.say('');
      await R.card(END, 7500);
    } },
  ],
};
