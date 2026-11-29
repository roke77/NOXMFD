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
assert.strictEqual(check(file({ version: 2 }), ids).error, 'MADE BY A NEWER NO XMFD — UPDATE THE MOD FIRST');
assert.strictEqual(check(file({ binds: { nope: {} } }), ids).error, 'NO KEYBINDS THIS VERSION KNOWS');
assert.strictEqual(check(file({ binds: { flares: { key: 'x'.repeat(17000) } } }), ids).error, 'FILE TOO LARGE');

console.log('keybinds-file: all assertions passed');
