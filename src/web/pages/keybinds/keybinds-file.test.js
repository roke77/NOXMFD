// Self-check for the KEY page's IMPORT pre-check. Run: `node keybinds-file.test.js`.
const assert = require('assert');
const { check, onlyProfile, withLayerKeys, layerKeys } = require('./keybinds-file.js');

const ids = ['flares', 'gear-up'];
const file = (o) => JSON.stringify(Object.assign({ format: 'noxmfd-keybinds', version: 1, binds: {} }, o), null, 2);

const ok = check(file({ binds: { flares: { key: 'F' }, 'gear-up': {}, 'from-the-future': {} } }), ids);
assert.deepStrictEqual([ok.known, ok.unknown], [2, 1]);
assert.ok(!ok.text.includes('\n'), 'the text sent is compacted');
assert.deepStrictEqual(JSON.parse(ok.text).binds.flares, { key: 'F' });

assert.strictEqual(check('{oops', ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ format: 'noxmfd-theme' }), ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ binds: [] }), ids).error, 'NOT A KEYBINDS FILE');
assert.strictEqual(check(file({ version: 3 }), ids).error, 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST');
assert.strictEqual(check(file({ binds: { nope: {} } }), ids).error, 'NO KEYBINDS THIS VERSION KNOWS');
assert.strictEqual(check(file({ binds: { flares: { key: 'x'.repeat(17000) } } }), ids).error, 'FILE TOO LARGE');

// A layer's export: layer binds take the layer's key (or none), joystick binds and non-layer binds stay.
const isLayer = (id) => id !== 'save-layout';
const stick = { name: 'Stick', device: { guid: 'g', hw: '', name: 'Stick' }, binds: { flares: { joy: 3 } } };
const pc = file({ version: 2, profiles: [stick], binds: { flares: { key: 'F' }, 'gear-up': { key: 'G' }, 'save-layout': { key: 'F5' } } });
const out = withLayerKeys(pc, { flares: 'LeftAlt+F' }, isLayer);
const parsed = JSON.parse(out);
assert.deepStrictEqual(parsed.binds.flares, { key: 'LeftAlt+F' });
assert.deepStrictEqual(parsed.profiles, [stick], 'device profiles stay in');
assert.deepStrictEqual(parsed.binds['gear-up'], {}, 'unbound in the layer');
assert.deepStrictEqual(parsed.binds['save-layout'], { key: 'F5' }, 'not a layer bind: the game PC key stays');
assert.strictEqual(out.trim().split('\n').length, 12, 'one bind and one profile per line');
assert.ok(!check(out, ids).error, 'the export passes the import check');

// An import into a layer takes only known layer binds; a listed bind with no key unbinds it there.
const imp = check(file({ binds: { flares: { key: 'F', joy: 2 }, 'gear-up': {}, 'save-layout': { key: 'F5' }, gone: { key: 'X' } } }), ids.concat('save-layout'));
assert.deepStrictEqual(layerKeys(imp.text, ids.concat('save-layout'), isLayer), { flares: 'F', 'gear-up': '' });

// Version 2: profiles are sent apart from the keys, in commands that each fit the size limit.
const v2 = check(file({ version: 2, binds: { flares: {} }, profiles: [stick, Object.assign({}, stick, { name: 'Pad' })] }), ids);
assert.deepStrictEqual([v2.names, v2.profiles.length, 'profiles' in JSON.parse(v2.text)], [['Stick', 'Pad'], 1, false]);
assert.deepStrictEqual(JSON.parse(v2.profiles[0])[0], stick);
const many = {};
for (let i = 0; i < 300; i++) many['function-number-' + i] = { joy: i };
const big = check(file({ version: 2, profiles: [1, 2, 3].map((n) => ({ name: 'P' + n, binds: many })) }), ids);
assert.strictEqual(big.profiles.length, 3);
assert.ok(big.profiles.every((t) => JSON.stringify({ cmd: 'deviceprofile.import', text: t }).length <= 16 * 1024));
for (const bad of [{ binds: {} }, { name: 'X' }, { name: 'X', binds: { a: { joy: '1' } } }, { name: 'X', binds: { a: {} } }])
  assert.strictEqual(check(file({ version: 2, profiles: [bad] }), ids).error, 'DAMAGED DEVICE PROFILE IN THIS FILE');
const v1 = check(file({ binds: { flares: { joy: 3, joyNum: 1, joyDev: 'g|Stick' } } }), ids);
assert.deepStrictEqual(JSON.parse(v1.text).binds.flares, { joy: 3, joyNum: 1, joyDev: 'g|Stick' }, 'version 1 joystick binds are sent as they are');

// One device's export has that profile only, and imports without touching any key.
const one = check(onlyProfile(pc, 'Stick'), ids);
assert.deepStrictEqual([one.error, one.names, one.known], [undefined, ['Stick'], 0]);

console.log('keybinds-file: all assertions passed');
