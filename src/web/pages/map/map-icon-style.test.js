// Self-check for MapIconStyle, how MAP CFG's icon settings change a contact's icon (map.js).
// Run: node src/web/pages/map/map-icon-style.test.js

const assert = require('assert');
const { settings, contact } = require('./map-icon-style.js');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

// A frame without the fields draws the defaults: solid icons, the in-game map's 0.67 dim, no blend.
const def = settings({});
assert.deepStrictEqual(contact({}, def), { dim: 1, alpha: 1 });
assert.deepStrictEqual(contact({ ex: true }, def), { dim: 0.67, alpha: 0.67 });
near(contact({ st: true }, def).alpha, 0.5, 'stale fades to half');
assert.strictEqual(def.blend, 'source-over');
assert.deepStrictEqual(settings({ contactOpacity: 100, filteredContacts: 'game', blendOverlaps: false }), def);

// Opacity multiplies with the stale fade; DARK dims the colour only.
const s = settings({ contactOpacity: 80, filteredContacts: 'dark', blendOverlaps: true });
near(contact({}, s).alpha, 0.8, 'opacity');
near(contact({ st: true }, s).alpha, 0.4, 'stale under opacity');
assert.deepStrictEqual(contact({ ex: true }, s), { dim: 0.4, alpha: 0.8 });
assert.strictEqual(s.blend, 'screen');

// Every filtered style stays visibly apart from a live contact, in DARK < GAME < BRIGHT order.
const light = name => { const c = contact({ ex: true }, settings({ filteredContacts: name })); return c.dim * c.alpha; };
assert.ok(light('dark') < light('game') && light('game') < light('bright') && light('bright') < 0.8);

// An unknown style name falls back to the default one.
assert.deepStrictEqual(settings({ filteredContacts: 'nope' }), def);

console.log('map-icon-style.test.js: OK');
