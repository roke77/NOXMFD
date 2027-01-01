// Self-check for scroll-fade.js: the mark goes on with a scroll, holds while scrolling goes on, then
// turns off and is removed. Run: `node scroll-fade.test.js`.
const assert = require('assert');
let now = 0, queue = [];
global.setTimeout = (fn, ms) => { const t = { fn, at: now + ms }; queue.push(t); return t; };
global.clearTimeout = t => { queue = queue.filter(q => q !== t); };
function tick(ms) {
  const end = now + ms;
  for (;;) {
    const next = queue.filter(q => q.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    queue = queue.filter(q => q !== next); now = next.at; next.fn();
  }
  now = end;
}
const { watch, watchFrame, IDLE_MS, FADE_MS } = require('./scroll-fade.js');

let scroll;
const win = { addEventListener(type, fn, opts) { assert.strictEqual(type, 'scroll'); assert(opts.capture); scroll = fn; } };
watch(win);
const list = { dataset: {} };
scroll({ target: list });
assert.strictEqual(list.dataset.scrolling, 'on');
tick(IDLE_MS - 1); scroll({ target: list }); tick(IDLE_MS - 1);
assert.strictEqual(list.dataset.scrolling, 'on', 'a new scroll restarts the wait');
tick(1);
assert.strictEqual(list.dataset.scrolling, 'off', 'fades out once idle');
tick(FADE_MS);
assert(!('scrolling' in list.dataset), 'mark removed after the fade');

const page = { dataset: {} };
scroll({ target: { documentElement: page } });
assert.strictEqual(page.dataset.scrolling, 'on', 'a scrolling document marks its root');

// Each navigation is a new document, so every load attaches again; a cross-origin page is left alone.
let loads, attached = 0;
watchFrame({ contentWindow: { addEventListener() { attached++; } }, addEventListener(type, fn) { loads = fn; } });
loads();
assert.strictEqual(attached, 2);
watchFrame({ contentWindow: { ScrollFade: {}, addEventListener() { attached++; } }, addEventListener() {} });
assert.strictEqual(attached, 2, 'a page that loads the script itself is not watched twice');
watchFrame({ get contentWindow() { throw new Error('cross-origin'); }, addEventListener() {} });
console.log('scroll-fade: ok');
