// Self-check for the KEY page's IMPORT pre-check. Run: `node keybinds-file.test.js`.
const assert = require('assert');
const { check } = require('./keybinds-file.js');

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

const stick = { name: 'Stick', device: { guid: 'g', hw: '', name: 'Stick' }, binds: { flares: { joy: 3 } } };

// The layer's name comes along to name the layer an import makes; a file from before layers has none.
assert.strictEqual(check(file({ version: 2, layer: ' HELI ', binds: { flares: {} } }), ids).layer, 'HELI');
assert.strictEqual(ok.layer, '');

// Version 2: profiles are sent apart from the keys, in commands that each fit the size limit.
const v2 = check(file({ version: 2, binds: { flares: {} }, profiles: [stick, Object.assign({}, stick, { name: 'Pad' })] }), ids);
assert.deepStrictEqual([v2.names, v2.profiles.length, 'profiles' in JSON.parse(v2.text)], [['Stick', 'Pad'], 1, false]);
assert.deepStrictEqual(JSON.parse(v2.profiles[0])[0], stick);
const many = {};
for (let i = 0; i < 300; i++) many['function-number-' + i] = { joy: i };
const big = check(file({ version: 2, profiles: [1, 2, 3].map((n) => ({ name: 'P' + n, binds: many })) }), ids);
assert.strictEqual(big.profiles.length, 3);
assert.ok(big.profiles.every((t) => JSON.stringify({ cmd: 'inputdevice.import', text: t }).length <= 16 * 1024));
for (const bad of [{ binds: {} }, { name: 'X' }, { name: 'X', binds: { a: { joy: '1' } } }, { name: 'X', binds: { a: {} } }])
  assert.strictEqual(check(file({ version: 2, profiles: [bad] }), ids).error, 'DAMAGED DEVICE IN THIS FILE');
const v1 = check(file({ binds: { flares: { joy: 3, joyNum: 1, joyDev: 'g|Stick' } } }), ids);
assert.deepStrictEqual(JSON.parse(v1.text).binds.flares, { joy: 3, joyNum: 1, joyDev: 'g|Stick' }, 'version 1 joystick binds are sent as they are');

console.log('keybinds-file: all assertions passed');
