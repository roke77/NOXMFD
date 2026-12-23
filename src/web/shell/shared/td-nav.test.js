// Run: `node td-nav.test.js`. Covers leaderNavPlan only — the pure core of td-nav.js. apply()'s
// fetch/message + mutation glue is deliberately thin and untested here, same convention
// ext-nav.test.js already uses for its own load()'s fetch glue.
const assert = require('assert');
const { leaderNavPlan } = require('./td-nav.js');
const MAIN = { label: 'MAIN', action: 'main' };

for (const [hub, entry] of [['tgt', { label: 'TD', action: 'td' }], ['sqd', { label: 'STAT', action: 'stat' }]]) {
  const base = [MAIN];
  // No squad, or a member of one: exactly the static baseline.
  assert.deepStrictEqual(leaderNavPlan(hub, base, false), [MAIN]);
  // Leading: the hub's entry after MAIN.
  assert.deepStrictEqual(leaderNavPlan(hub, base, true), [MAIN, entry]);
  // The baseline is never mutated, since every later change rebuilds from it.
  assert.deepStrictEqual(base, [MAIN]);
}

console.log('td-nav.test.js: OK');
