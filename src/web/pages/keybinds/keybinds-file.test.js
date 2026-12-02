// Self-check for the KEY page's IMPORT pre-check. Run: `node keybinds-file.test.js`.
const assert = require('assert');
const { check, withLayerKeys, layerKeys } = require('./keybinds-file.js');

const ids = ['flares', 'gear-up'];
const file = (o) => JSON.stringify(Object.assign({ format: 'noxmfd-keybinds', version: 1, binds: {} }, o), null, 2);

const ok = check(file({ binds: { flares: { key: 'F' }, 'gear-up': {}, 'from-the-future': {} } }), ids);
assert.deepStrictEqual([ok.known, ok.unknown], [2, 1]);
assert.ok(!ok.text.includes('\n'), 'the text sent is compacted');
assert.deepStrictEqual(JSON.parse(ok.text).binds.flares, { key: 'F' });

assert.strictEqual(check('{oops', ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ format: 'noxmfd-theme' }), ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ binds: [] }), ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ version: 2 }), ids).error, 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST');
assert.strictEqual(check(file({ binds: { nope: {} } }), ids).error, 'NO KEYBINDS THIS VERSION KNOWS');
assert.strictEqual(check(file({ binds: { flares: { key: 'x'.repeat(17000) } } }), ids).error, 'FILE TOO LARGE');

// A layer's export: layer binds take the layer's key (or none), joystick binds and non-layer binds stay.
const isLayer = (id) => id !== 'save-layout';
const pc = file({ binds: { flares: { key: 'F', joy: 3, joyNum: 1, joyDev: 'g|Stick' }, 'gear-up': { key: 'G' }, 'save-layout': { key: 'F5' } } });
const out = withLayerKeys(pc, { flares: 'LeftAlt+F' }, isLayer);
const parsed = JSON.parse(out);
assert.deepStrictEqual(parsed.binds.flares, { key: 'LeftAlt+F', joy: 3, joyNum: 1, joyDev: 'g|Stick' });
assert.deepStrictEqual(parsed.binds['gear-up'], {}, 'unbound in the layer');
assert.deepStrictEqual(parsed.binds['save-layout'], { key: 'F5' }, 'not a layer bind: the game PC key stays');
assert.strictEqual(out.trim().split('\n').length, 9, 'one bind per line');
assert.ok(!check(out, ids).error, 'the export passes the import check');

// An import into a layer takes only known layer binds; a listed bind with no key unbinds it there.
const imp = check(file({ binds: { flares: { key: 'F', joy: 2 }, 'gear-up': {}, 'save-layout': { key: 'F5' }, gone: { key: 'X' } } }), ids.concat('save-layout'));
assert.deepStrictEqual(layerKeys(imp.text, ids.concat('save-layout'), isLayer), { flares: 'F', 'gear-up': '' });

console.log('keybinds-file: all assertions passed');
