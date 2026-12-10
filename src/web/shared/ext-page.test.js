// Run: `node ext-page.test.js`. Covers route(), the message-to-handler mapping every extension
// page relies on; connect()'s DOM/EventSource glue is exercised in the browser harness.
const assert = require('assert');
const { route } = require('./ext-page.js');

const got = [];
const h = {
  onState: (d) => got.push(['state', d]),
  onEvent: (d) => got.push(['event', d]),
  onVisible: (on) => got.push(['visible', on]),
  onKey: (id) => got.push(['key', id]),
};

assert.ok(route({ mfd: true, type: 'ext', data: { n: 1 } }, h));
assert.ok(route({ mfd: true, type: 'ext-event', data: 'ping' }, h));
assert.ok(route({ mfd: true, type: 'ext-visible', on: true }, h));
assert.ok(route({ mfd: true, type: 'ext-visible', on: 'yes' }, h));   // only a real true counts
assert.ok(route({ mfd: true, action: 'ext-key', id: 'send' }, h));
assert.deepStrictEqual(got, [['state', { n: 1 }], ['event', 'ping'], ['visible', true], ['visible', false], ['key', 'send']]);

// Not ours: no envelope, another page's message, a key press without an id.
assert.strictEqual(route({ type: 'ext', data: 1 }, h), false);
assert.strictEqual(route({ mfd: true, type: 'tgt' }, h), false);
assert.strictEqual(route({ mfd: true, action: 'ext-key' }, h), false);
assert.strictEqual(route(null, h), false);
assert.strictEqual(got.length, 5);

// A page may leave any handler out.
assert.ok(route({ mfd: true, type: 'ext', data: 1 }, {}));

console.log('ext-page.test.js: OK');
