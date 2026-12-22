// Linked as a classic <script> before the page's own script, so `retryImage` is a plain global.
//
// The mod captures game sprites a few per frame (SpriteCapture.cs), so a request made early in a
// mission can 404. Loads `url` (which must already carry a query string) and retries a handful of
// times; onGiveUp runs once the last retry fails. Calling it again on the same <img> drops the
// earlier retries. It owns img.onerror: show/hide handling goes through addEventListener or onload.
const RETRY_IMAGE_MAX = 6, RETRY_IMAGE_MS = 1200;

function retryImage(img, url, onGiveUp) {
  const run = img._retryRun = {};
  let tries = 0;
  img.onerror = function () {
    if (++tries > RETRY_IMAGE_MAX) { if (onGiveUp) onGiveUp(); return; }
    setTimeout(function () { if (img._retryRun === run) img.src = url + '&r=' + tries; }, RETRY_IMAGE_MS);
  };
  img.src = url;
}

if (typeof module !== 'undefined') module.exports = { retryImage, RETRY_IMAGE_MAX };
