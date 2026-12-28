// Self-check for the master mode editor's SCREENS rows. Run: node master-rows.test.js
const assert = require('assert');
const { screenRows } = require('./master-rows.js');

const layouts = [
  { id: 'c1', name: 'MAP', shell: 'classic' }, { id: 'f1', name: 'STRIKE', shell: 'f35' }, { id: 'c2', name: 'RWR', shell: 'classic' },
];
const screens = [{ cid: 'a', name: 'TABLET', view: 'f35' }, { cid: 'b', name: 'LEFT', view: 'classic' }];
const modes = [{ screens: { LEFT: 'c1', RIGHT: 'c2' } }, { screens: { OLD: 'gone' } }, {}];
const rows = (o) => screenRows(Object.assign({ modes, picked: modes[0].screens, screens, cid: 'b', layouts }, o));
const row = (list, name) => list.find((r) => r.name === name);

let r = rows();
assert.deepStrictEqual(r.map((x) => [x.name, x.view, x.status]), [
  ['TABLET', 'f35', 'on'], ['LEFT', 'classic', 'self'], ['RIGHT', 'classic', 'off'], ['OLD', '', 'off'],
], 'connected screens, then the ones only the modes know, with the view of a layout they were given');
assert.deepStrictEqual(row(r, 'TABLET').options.map((l) => l.id), ['f1'], "a screen's own view only");
assert.deepStrictEqual(row(r, 'LEFT').options.map((l) => l.id), ['c1', 'c2']);
assert.strictEqual(row(r, 'LEFT').pick, 'c1');
assert.strictEqual(row(r, 'TABLET').pick, '', 'not in the mode: AS IS');

// A choice the screen can't load stays in the row, so saving doesn't drop it.
r = rows({ picked: { LEFT: 'f1', TABLET: 'gone' } });
assert.deepStrictEqual(row(r, 'LEFT').stray, { id: 'f1', layout: layouts[1] }, 'saved in the other view');
assert.deepStrictEqual(row(r, 'TABLET').stray, { id: 'gone', layout: null }, 'deleted');
assert.ok(row(r, 'RIGHT'), 'a screen dropped from the draft stays until it is saved');

// Two screens with one name are one row, and this screen's own view decides it.
r = rows({ screens: [{ cid: 'x', name: 'LEFT', view: 'f35' }, screens[1]] });
assert.deepStrictEqual(r.filter((x) => x.name === 'LEFT').map((x) => [x.view, x.status]), [['classic', 'self']]);

console.log('master-rows.test.js: OK');
