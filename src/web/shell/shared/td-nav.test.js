// Run: `node td-nav.test.js`. Covers leaderNavPlan only — the pure core of td-nav.js. apply()'s
// fetch/message + mutation glue is deliberately thin and untested here, same convention
// ext-nav.test.js already uses for its own load()'s fetch glue.
const assert = require('assert');
const { PAGES, leaderNavPlan } = require('./td-nav.js');
const { NAV } = require('./nav-model.js');

const LEADING = {
  tgt:  ['MAIN', 'TGT*', 'TD'],
  td:   ['MAIN', 'TGT', 'TD*'],
  sqd:  ['MAIN', 'SQD*', 'STAT'],
  stat: ['MAIN', 'SQD', 'STAT*'],
};
assert.deepStrictEqual(PAGES, Object.keys(LEADING));
for (const page of PAGES) {
  const base = NAV[page], before = JSON.stringify(base);
  // No squad, or a member of one: exactly the static baseline.
  assert.deepStrictEqual(leaderNavPlan(page, base, false), base);
  // Leading: MAIN plus the pair, the live page marked.
  assert.deepStrictEqual(leaderNavPlan(page, base, true).map(i => i.label + (i.mark ? '*' : '')), LEADING[page]);
  // The baseline is never mutated, since it comes back when the squad ends.
  assert.strictEqual(JSON.stringify(base), before);
}

console.log('td-nav.test.js: OK');
