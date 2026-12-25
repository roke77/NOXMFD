// Self-check for the shared time-to-impact format. Run: `node tti-format.test.js`.
const assert = require('assert');
const { fmtTti } = require('./tti-format.js');

assert.strictEqual(fmtTti(0), '0:00');
assert.strictEqual(fmtTti(8.4), '0:08', 'rounds to the nearest second');
assert.strictEqual(fmtTti(59.6), '1:00', 'rounding carries into the minutes');
assert.strictEqual(fmtTti(125), '2:05');

console.log('tti-format.test.js: OK');
