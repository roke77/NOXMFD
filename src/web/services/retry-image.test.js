// Run: node src/web/services/retry-image.test.js
const assert = require('assert');
const { retryImage, RETRY_IMAGE_MAX } = require('./retry-image.js');

const timers = [];
global.setTimeout = fn => { timers.push(fn); };
const flush = () => timers.splice(0).forEach(fn => fn());

// Every load fails: the first request plus RETRY_IMAGE_MAX cache-busted retries, then one give-up.
let img = {}, gaveUp = 0;
retryImage(img, '/icon?type=A', () => gaveUp++);
assert.strictEqual(img.src, '/icon?type=A');
for (let i = 1; i <= RETRY_IMAGE_MAX; i++) {
  img.onerror(); flush();
  assert.strictEqual(img.src, '/icon?type=A&r=' + i);
  assert.strictEqual(gaveUp, 0);
}
img.onerror();
assert.strictEqual(timers.length, 0);
assert.strictEqual(gaveUp, 1);

// A retry pending for the old url never overwrites a newer one, which gets its own full budget.
img = {};
retryImage(img, '/icon?type=A');
img.onerror();
retryImage(img, '/icon?type=B');
flush();
assert.strictEqual(img.src, '/icon?type=B');
img.onerror(); flush();
assert.strictEqual(img.src, '/icon?type=B&r=1');

console.log('retry-image.test.js: OK');
