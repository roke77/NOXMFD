// Self-check for RWR's incoming-missile labels and list. Run: `node rwr.test.js`.
const assert = require('assert');
global.fmtTti = require('../../services/tti-format.js').fmtTti;   // a plain global on the page
const { fmtMwRngForTest, sortThreats, threatColor, labelPos, loadListOn, listHtmlForTest } = require('./rwr.js');

assert.strictEqual(fmtMwRngForTest(true, 9.26), '9.3 km', 'metric shows km, one decimal');
assert.strictEqual(fmtMwRngForTest(true, 0.4), '0.4 km', 'under 1 km stays in km');
assert.strictEqual(fmtMwRngForTest(false, 9.26), '5.0 nm', 'imperial converts km to nm (0.539957/km)');
assert.strictEqual(fmtMwRngForTest(false, 1.852), '1.0 nm', '1 km is ~1 nm (sanity check on the conversion factor)');

// Order: soonest first in whole seconds, ties as detected, not closing last.
{
  const order = items => sortThreats(items).map(m => m.id).join('');
  assert.strictEqual(order([{ id: 'a', tti: 20 }, { id: 'b' }, { id: 'c', tti: 5 }, { id: 'd' }]), 'cabd');
  assert.strictEqual(order([{ id: 'a', tti: 9.4 }, { id: 'b', tti: 8.6 }]), 'ab', 'both read 0:09, so they keep their order');
}

// Colour steps, on the rounded seconds the row shows.
[[0, 'red'], [8.4, 'red'], [8.5, 'orange'], [15.4, 'orange'], [15.5, 'yellow'], [90, 'yellow'], [undefined, 'white']].forEach(([tti, name]) =>
  assert.strictEqual(threatColor({ tti }), `var(--no-threat-${name})`, `colour at ${tti}`));

// Labels stay inside the 1000-unit viewBox; one pushed sideways moves above its dart.
assert.deepStrictEqual(labelPos(600, 300, 150, true, 330), { x: 600, y: 300 }, 'room to the right: untouched');
assert.deepStrictEqual(labelPos(400, 300, 150, false, 330), { x: 250, y: 300 }, 'left side: ends at the anchor');
assert.deepStrictEqual(labelPos(990, 500, 200, true, 500), { x: 796, y: 462 });
assert.deepStrictEqual(labelPos(10, 500, 200, false, 500), { x: 4, y: 462 });
assert.strictEqual(labelPos(500, 6, 100, true, 40).y, 24);

// The list.
{
  const missile = (az, tti) => ({ az, tti, rng: 4.6, st: 'ARH' });
  const html = listHtmlForTest(true, [missile(232, 6.2), { az: 5, rng: 2.4, st: 'I<R' }]);
  assert.ok(html.includes('rotate(232 '), 'the arrow turns to the bearing');
  assert.ok(html.includes('4.6 km') && html.includes('0:06') && html.includes('>--<'));
  assert.ok(html.includes('I&lt;R'), 'seeker names are escaped');
  assert.ok(listHtmlForTest(false, [missile(0, 6)]).includes('2.5 nm'), 'imperial rows use nm, like the scope label');
  assert.ok(listHtmlForTest(true, []).includes('NO MISSILES INBOUND'));
  const rows = n => listHtmlForTest(true, Array.from({ length: n }, () => missile(0, 6)));
  assert.ok(!rows(5).includes('MORE'));
  assert.ok(rows(8).includes('+3 MORE'));
  assert.strictEqual(rows(8).split('class="num"').length - 1, 5, 'at most five rows');
}

// Hidden until the player turns it on, and a stored choice comes back.
{
  let stored = null;
  global.sessionStorage = { getItem: () => stored };
  assert.strictEqual(loadListOn(), false);
  stored = '{"list":true}';
  assert.strictEqual(loadListOn(), true);
  stored = 'not json';
  assert.strictEqual(loadListOn(), false);
}

console.log('rwr.test.js: OK');
