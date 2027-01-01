// Scrollbars that show only while something scrolls, shared by both shells (mfd.js, f35.js).
// theme.css hides every scrollbar and fades it in on an element marked data-scrolling="on"; this
// sets that mark. Loading it watches the window it runs in. A shell also watches each page frame, so
// extension pages need no code of their own; a page that can be opened without a shell loads it too.
//
// Classic <script>, a plain global, same as theme-live.js.
(function (root) {
  const IDLE_MS = 900;   // how long the bar stays after the last scroll
  const FADE_MS = 400;   // theme.css's fade-out; the mark goes after it, giving the element its own transitions back
  const timers = new WeakMap();

  function onScroll(e) {
    const el = e.target.documentElement || e.target;   // a scrolling page reports its document
    clearTimeout(timers.get(el));
    el.dataset.scrolling = 'on';
    timers.set(el, setTimeout(function () {
      el.dataset.scrolling = 'off';
      timers.set(el, setTimeout(function () { delete el.dataset.scrolling; }, FADE_MS));
    }, IDLE_MS));
  }

  // Scroll events don't bubble, but they can be captured on the way down.
  function watch(win) { win.addEventListener('scroll', onScroll, { capture: true, passive: true }); }

  // A navigation tears the frame's listeners down with its document, so each load adds them again.
  function watchFrame(iframe) {
    function attach() {
      try { if (!iframe.contentWindow.ScrollFade) watch(iframe.contentWindow); }   // else it watches itself
      catch (e) { /* cross-origin page */ }
    }
    iframe.addEventListener('load', attach);
    attach();   // in case it's already loaded
  }

  const api = { watch: watch, watchFrame: watchFrame, IDLE_MS: IDLE_MS, FADE_MS: FADE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.ScrollFade = api; watch(root); }
})(typeof self !== 'undefined' ? self : this);
