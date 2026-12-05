/* frame-host.js — V4.151: one page shown inside another, in a frame.
 *
 * Lab Management's framed tabs (V4.145) and the workflow page's tabs
 * (V4.151) show an RM page inside a same-origin <iframe> in embed mode.
 * The rules were written for Lab Management and are the same for both, so
 * they live here (plan: CodeLog/ClaudesPlan/V4.151_workflow_pages.md):
 *
 *   - a frame is created the first time its tab is shown (ensure);
 *   - sized to the window below its host's top edge; it scrolls inside;
 *   - DROPPED some time after its tab is hidden (scheduleDrop, 60 s). The
 *     old pages keep live Firestore listeners that do not stop when hidden;
 *     a quick flip back costs nothing, a long-hidden tab costs nothing;
 *   - a link clicked inside it that is not this tab's page goes where the
 *     caller says (opts.leave) — never a page inside the frame. A framed
 *     page that navigates itself away is followed the same way;
 *   - still loading after 15 s → a link to open the page on its own
 *     (?solo=1 in place of ?embed=1).
 *
 * State is kept on the host element: _frame, _src, _loaded, _dropTimer,
 * _failTimer, _failEl, _opts (the self-tests read them).
 *
 *   FRAME_HOST.ensure(host, opts)   show opts.src in host (create, or move the frame to a new src)
 *     opts.src        URL with embed=1
 *     opts.name       the frame's window.name (set before src: it names the browsing context;
 *                     'rm-embed-…' tells nav.js to hide its bar)
 *     opts.title      the frame's title (a11y) and the label in the fail notice
 *     opts.belongs(href) → true while href is still this tab's page
 *     opts.leave(href)   go to href instead (the frame is already dropped when the page itself navigated)
 *     opts.className  the frame's class (default 'lm-frame'); opts.failClass (default 'lm-frame-fail')
 *   FRAME_HOST.drop(host) · scheduleDrop(host) · clearDrop(host) · size(host)
 *   FRAME_HOST.stripEmbed(href)     the URL without embed=1
 *   FRAME_HOST.setTimings(dropMs, failMs)   (self-tests shorten the clocks)
 *
 * Globals: window.FRAME_HOST
 */
(function () {
  'use strict';

  var DROP_AFTER_MS = 60000;
  var FAIL_AFTER_MS = 15000;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name) { return (window.ICON && ICON.svg) ? ICON.svg(name) : ''; }

  function stripEmbed(href) {
    try {
      var u = new URL(href, location.origin);
      u.searchParams.delete('embed');
      return u.pathname + u.search + u.hash;
    } catch (e) { return href; }
  }

  function ensure(host, opts) {
    if (!host || !opts || !opts.src) return;
    clearDrop(host);
    host._opts = opts;
    if (host._frame && host._frame.isConnected) {
      if (host._src !== opts.src) {       // same tab, new topic / item / person
        host._src = opts.src;
        host._loaded = false;
        host._frame.src = opts.src;
        armFail(host);
      }
      return;
    }
    host.innerHTML = '';
    var f = document.createElement('iframe');
    f.name = opts.name;                   // before src: it names the browsing context
    f.className = opts.className || 'lm-frame';
    f.title = opts.title || '';
    f.addEventListener('load', function () { onLoad(host, f); });
    f.src = opts.src;
    host.appendChild(f);
    host._frame = f;
    host._src = opts.src;
    host._loaded = false;
    armFail(host);
    size(host);
  }

  function drop(host) {
    if (!host) return;
    clearDrop(host);
    clearFail(host);
    if (host._frame) { try { host._frame.remove(); } catch (e) { /* gone */ } }
    host._frame = null;
    host._src = null;
    host._loaded = false;
    host.innerHTML = '';
  }
  function scheduleDrop(host) {
    if (!host || !host._frame || host._dropTimer) return;
    host._dropTimer = setTimeout(function () { host._dropTimer = null; drop(host); }, DROP_AFTER_MS);
  }
  function clearDrop(host) {
    if (host && host._dropTimer) { clearTimeout(host._dropTimer); host._dropTimer = null; }
  }

  function armFail(host) {
    clearFail(host);
    host._failTimer = setTimeout(function () {
      host._failTimer = null;
      if (host._loaded || !host._frame) return;
      var o = host._opts || {};
      var solo = (host._src || '').replace(/([?&])embed=1/, '$1solo=1');
      var n = document.createElement('div');
      n.className = o.failClass || 'lm-frame-fail';
      n.innerHTML = icon('exclamation-triangle') + '<span>' + esc(o.title || 'This page') +
        ' is taking a while to load.</span> <a href="' + esc(solo) + '">Open it on its own</a>';
      host.insertBefore(n, host.firstChild);
      host._failEl = n;
    }, FAIL_AFTER_MS);
  }
  function clearFail(host) {
    if (host._failTimer) { clearTimeout(host._failTimer); host._failTimer = null; }
    if (host._failEl) { host._failEl.remove(); host._failEl = null; }
  }

  function size(host) {
    if (!host || host.hidden) return;
    var top = host.getBoundingClientRect().top + window.scrollY;
    host.style.height = Math.max(480, Math.round(window.innerHeight - top - 12)) + 'px';
  }

  /* A frame finished loading a document. If that document is no longer the
   * page this tab shows (the framed page set location itself, or a sign-in
   * bounce), follow it out; otherwise route its links. */
  function onLoad(host, f) {
    if (!host || host._frame !== f) return;
    var o = host._opts || {};
    var w, href;
    try { w = f.contentWindow; href = w.location.href; } catch (e) { host._loaded = true; clearFail(host); return; }
    if (!href || href === 'about:blank') return;
    if (o.belongs && !o.belongs(href)) {
      drop(host);
      if (o.leave) o.leave(stripEmbed(href));
      return;
    }
    host._loaded = true;
    clearFail(host);
    routeLinks(host, w);
  }

  /* Bubble phase on the frame's window: the page's own handlers (which
   * preventDefault on the anchors they own) have run by then. */
  function routeLinks(host, w) {
    w.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var target = (a.getAttribute('target') || '').toLowerCase();
      if ((target && target !== '_self') || a.hasAttribute('download')) return;
      var url;
      try { url = new URL(a.getAttribute('href'), w.location.href); } catch (err) { return; }
      if (url.origin !== location.origin) return;
      if (url.pathname === w.location.pathname && url.search === w.location.search) return;   // a #hash in the page
      var o = host._opts || {};
      if (o.belongs && o.belongs(url.href)) return;                                         // stays in this tab
      ev.preventDefault();
      if (o.leave) o.leave(stripEmbed(url.href));
    });
  }

  window.FRAME_HOST = {
    ensure: ensure,
    drop: drop,
    scheduleDrop: scheduleDrop,
    clearDrop: clearDrop,
    size: size,
    stripEmbed: stripEmbed,
    setTimings: function (dropMs, failMs) {
      if (dropMs != null) DROP_AFTER_MS = dropMs;
      if (failMs != null) FAIL_AFTER_MS = failMs;
    },
  };
})();
