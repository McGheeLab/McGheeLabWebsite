/* training-lab-notebook.js — V4.171 — the "Lab Notebook basics" training page.
 *
 * Three things on the page, none of them written here:
 *   - the overview video and its chapters (rm/training/lab-notebook-basics.{mp4,jpg,json}, recorded by
 *     scripts/training_video/; the .json holds the chapters' times and every caption);
 *   - the two notebooks side by side;
 *   - the step-by-step guide.
 * The last two are NOTEBOOK_HELP's (rm/js/notebook-help.js): the same words the ? on the Lab Notebook shows.
 *
 * No Firestore reads, no timers. One fetch (the video's .json, checked by NOTEBOOK_HELP.loadMeta before it is used here).
 */
(function () {
  'use strict';
  const H = window.NOTEBOOK_HELP;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n) => { try { return window.ICON && ICON.svg ? ICON.svg(n) : ''; } catch (e) { return ''; } };
  const clock = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const DIR = '/rm/training/';
  let video = null, meta = null, stopAt = null;   // stopAt: the end of the part a "Watch this part" button asked for

  /** until: play to there and wait (one part of the video). Anything the person does with the player clears it. */
  function seek(t, play, until) {
    if (!video) return;
    const go = () => {
      stopAt = null;
      if (until != null) video.addEventListener('seeked', () => { stopAt = until; video.addEventListener('seeking', () => { stopAt = null; }, { once: true }); }, { once: true });
      video.currentTime = t; if (play) video.play().catch(() => {});
    };
    if (video.readyState >= 1) go(); else { video.addEventListener('loadedmetadata', go, { once: true }); video.load(); }
    const box = $('tln-video'); if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function paintVideo(m) {
    const box = $('tln-video'); if (!box) return;
    if (!m) { box.innerHTML = '<p class="tln-wait">The video is not on the site yet. The steps below cover everything it shows.</p>'; return; }
    meta = m;
    const v = '?v=' + encodeURIComponent(m.v || '');
    box.innerHTML = '<video class="tln-v" controls playsinline preload="metadata"' + (m.poster ? ' poster="' + esc(DIR + m.poster + v) + '"' : '') + ' src="' + esc(DIR + m.video + v) + '"></video>' +
      '<ol class="tln-chaps">' + m.chapters.map(c => '<li><button type="button" class="tln-chap" data-t="' + c.t0 + '" data-id="' + esc(c.id) + '"><span class="tln-t">' + clock(c.t0) + '</span><span>' + esc(c.title) + '</span></button></li>').join('') + '</ol>' +
      '<details class="tln-words"><summary>The captions as text (' + m.captions.length + ' lines)</summary><ol>' +
      m.captions.map(c => '<li><button type="button" class="tln-line" data-t="' + c[0] + '"><span class="tln-t">' + clock(c[0]) + '</span><span>' + esc(c[1]) + '</span></button></li>').join('') + '</ol></details>';
    video = box.querySelector('video');
    video.addEventListener('timeupdate', () => {
      const t = video.currentTime;
      if (stopAt != null && t >= stopAt - .12) { const end = stopAt; stopAt = null; video.pause(); if (video.currentTime > end) video.currentTime = Math.max(0, end - .05); }   // back to the part's last frame
      box.querySelectorAll('.tln-chap').forEach(b => { const c = m.chapters.filter(x => x.id === b.dataset.id)[0]; b.classList.toggle('on', !!c && t >= c.t0 - .05 && t < c.t1 - .05); });
    });
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) seek(+b.dataset.t || 0, true); });
    // a topic of the guide that has its own part of the video gets a button to it
    document.querySelectorAll('#tln-guide .nbh-g[data-chapter]').forEach(sec => {
      const c = m.chapters.filter(x => x.id === sec.dataset.chapter)[0]; if (!c || sec.querySelector('.nbh-g-clip')) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'nbh-g-clip';
      b.innerHTML = icon('play') + '<span>Watch this part (' + clock(c.t1 - c.t0) + ')</span>';
      b.addEventListener('click', () => seek(c.t0, true, c.t1)); sec.appendChild(b);
    });
    const cmp = $('tln-compare'), cc = m.chapters.filter(x => x.id === 'compare')[0];
    if (cmp && cc && !cmp.querySelector('.nbh-g-clip')) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'nbh-g-clip';
      b.innerHTML = icon('play') + '<span>Watch this part (' + clock(cc.t1 - cc.t0) + ')</span>';
      b.addEventListener('click', () => seek(cc.t0, true, cc.t1)); cmp.appendChild(b);
    }
  }

  function spy() {
    const links = Array.from(document.querySelectorAll('.training-toc a[href^="#"]'));
    if (!links.length || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => {
      es.forEach(en => { if (en.isIntersecting) links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id)); });
    }, { rootMargin: '-20% 0px -65% 0px' });
    links.forEach(a => { const s = document.getElementById(a.getAttribute('href').slice(1)); if (s) io.observe(s); });
  }

  function start() {
    if (!H) { const g = $('tln-guide'); if (g) g.innerHTML = '<p>The guide did not load. Reload the page.</p>'; return; }
    const c = $('tln-compare'); if (c) c.innerHTML = H.compareHtml();
    const g = $('tln-guide'); if (g) g.innerHTML = H.guideHtml();
    H.loadMeta().then(paintVideo);
    spy();
    // a link from the notebook's help to one topic (#how-picture) lands on it once the guide is on the page
    if (/^#how-/.test(location.hash)) { const t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
