// Self-check for the KEY page's grouping. Run: `node keybinds-groups.test.js`.
const assert = require('assert');
const { GROUPS, build, isBound, sourceText, sourceTitle, viewBinds, searchText, usesKey, keyClash } = require('./keybinds-groups.js');

const bind = (id, section, extra) => Object.assign({ id, section, label: id, description: '', key: '', joy: [] }, extra);

// One representative bind per registry section (Keybinds.SectionTitle's display titles) plus the
// id-claimed ones, and where each must land: [group id, sub-section title].
const EXPECTED = [
  ['power-on', 'IMMERSION OPTIONS', 'systems', 'POWER · ENGINE · RADAR'],
  ['engine-off', 'IMMERSION OPTIONS', 'systems', 'POWER · ENGINE · RADAR'],
  ['radar-on', 'IMMERSION OPTIONS', 'systems', 'POWER · ENGINE · RADAR'],
  ['master-arms-off', 'IMMERSION OPTIONS', 'systems', 'MASTER ARM'],
  ['gear-up', 'GEAR', 'systems', 'GEAR'],
  ['combat-mode-aa', 'IMMERSION OPTIONS', 'combat', 'COMBAT MODE'],
  ['gun-trigger', 'WEAPONS', 'combat', 'WEAPONS'],
  ['flares', 'COUNTERMEASURES', 'combat', 'COUNTERMEASURES'],
  ['tgt-next', 'TGT', 'sensors', 'TGT'],
  ['tgp-point-track', 'TGP', 'sensors', 'TGP'],
  ['soi-next', 'SOI', 'displays', 'SOI'],
  ['cursor-up', 'CURSOR', 'displays', 'CURSOR'],
  ['map-follow', 'MAP', 'nav', 'MAP'],
  ['layout-save', 'LAYOUT', 'setup', 'LAYOUT'],
  ['layout-preset-1', 'LAYOUT PRESETS', 'setup', 'LAYOUT PRESETS'],
  ['hud-preset-1', 'HUD PRESETS', 'setup', 'HUD PRESETS'],
  ['tgt-preset-1', 'TGT PRESETS', 'setup', 'TGT PRESETS'],
  ['units-toggle', 'Units Keybinds', 'setup', 'MISC'],
  ['compact-hud-toggle', 'Compact HUD Keybinds', 'setup', 'MISC'],
  ['internal-mfd-poc-toggle', 'Internal MFD Keybinds', 'setup', 'MISC'],
];

const binds = EXPECTED.map(([id, section]) => bind(id, section));
const groups = build(binds, {});
for (const [id, , gid, title] of EXPECTED) {
  const g = groups.find(x => x.id === gid);
  const s = g && g.secs.find(x => x.rows.some(r => r.id === id));
  assert.ok(s && s.t === title, `${id} should land in ${gid} / ${title}, got ${s ? s.t : 'nowhere'}`);
}
assert.ok(!groups.some(g => g.id === 'other'), 'every representative bind is claimed, so no OTHER group');
assert.deepStrictEqual(groups.map(g => g.n), ['01', '02', '03', '04', '05', '06'], 'groups keep their flight order');
assert.strictEqual(GROUPS.length, 6);

// A bind no sub-section claims still shows up, under its own section, in a trailing OTHER group.
const withNew = build(binds.concat(bind('new-thing', 'Brand New Keybinds')), {});
const other = withNew[withNew.length - 1];
assert.strictEqual(other.id, 'other');
assert.deepStrictEqual(other.secs.map(s => [s.t, s.rows.map(r => r.id)]), [['Brand New Keybinds', ['new-thing']]]);

// A bind is only ever listed once, and empty sections/groups are dropped.
assert.strictEqual(groups.reduce((n, g) => n + g.all, 0), binds.length);
assert.ok(build([bind('flares', 'COUNTERMEASURES')], {}).every(g => g.secs.length), 'no empty sections');

// Notes: a sub-section's own title by default; COMBAT MODE borrows the IMMERSION OPTIONS note.
const noted = build(binds, { 'IMMERSION OPTIONS': 'tap or hold', TGT: 'regardless of focus' });
const note = (gid, title) => noted.find(g => g.id === gid).secs.find(s => s.t === title).note;
assert.strictEqual(note('combat', 'COMBAT MODE'), 'tap or hold');
assert.strictEqual(note('sensors', 'TGT'), 'regardless of focus');
assert.strictEqual(note('sensors', 'TGP'), '');

// Bound counts: a key, a joystick button or an axis each count; unbound rows (an empty list) don't.
assert.ok(!isBound(bind('a', 'GEAR')));
assert.ok(isBound(bind('a', 'GEAR', { key: 'G' })));
assert.ok(isBound(bind('a', 'GEAR', { joy: [{ d: 1, b: 0 }] })), 'button 0 is a real button');
assert.ok(isBound({ id: 'ax', axis: [{ d: 1, a: 3 }] }) && !isBound({ id: 'ax', axis: [] }));
assert.ok(!isBound({ id: 'k', key: '' }), 'a key-only row with no key is unbound');
const counted = build([bind('gear-up', 'GEAR', { key: 'G' }), bind('gear-down', 'GEAR')], {});
assert.deepStrictEqual([counted[0].bound, counted[0].all, counted[0].secs[0].bound], [1, 2, 1]);

// Display text and search.
assert.strictEqual(sourceText({ d: 2, b: 11 }), 'J2 B11');
assert.strictEqual(sourceText({ d: 0, b: 5 }), 'JOY 5');
assert.strictEqual(sourceText({ d: 2, a: 3, inv: true }), 'J2 A3');
assert.strictEqual(sourceText({ d: 0, a: 3 }), 'AXIS 3');
const shown = k => k.toUpperCase();
const g = bind('gear-up', 'GEAR', { label: 'Gear Up', description: 'Raise the landing gear.', key: 'g', joy: [{ d: 2, b: 11 }] });
for (const q of ['gear up', 'landing', 'j2 b11', 'g']) assert.ok(searchText(g, shown).includes(q), `search text should contain ${q}`);
assert.ok(!searchText(bind('x', 'GEAR', { label: 'X' }), shown).includes('j2'), 'an unbound row has no binding text');

// Press matching is exact: "G" is the Gear Down key, not every bind with a G in it, and a chord is
// a different key from its bare key.
const bs = [bind('gear-down', 'GEAR', { key: 'G' }), bind('flares', 'COUNTERMEASURES', { key: 'LeftShift+G' }),
  bind('axis', 'CURSOR', { axis: [{ d: 2, a: 3 }], joy: undefined, key: undefined })];
assert.deepStrictEqual(bs.filter(usesKey('G')).map(b => b.id), ['gear-down']);
assert.deepStrictEqual(bs.filter(usesKey('LeftShift+G')).map(b => b.id), ['flares']);
assert.deepStrictEqual(bs.filter(usesKey('')).map(b => b.id), [], 'an empty key matches nothing');
assert.ok(keyClash(bs, 'flares', 'G') && !keyClash(bs, 'gear-down', 'G'), 'a bind never clashes with itself');

// Which joystick sources a row shows: connected devices and "any", or one profile when picked.
const devices = [
  { id: 'p1', name: 'Stick', device: 'VPC Stick', on: true, key: 'k1' },
  { id: 'p2', name: 'Pad', device: 'Pad', on: false },
  { id: 'p3', name: 'Old', device: 'Old', on: true, asks: { key: 'k1', name: 'VPC Stick' } },
];
const cfgBinds = [
  { id: 'all', joy: [{ d: 1, b: 1 }, { d: 2, b: 2 }, { d: 3, b: 3 }, { d: 0, b: 4 }] },
  { id: 'old-only', joy: [{ d: 3, b: 5 }] },
  { id: 'zoom', axis: [{ d: 2, a: 0 }] },
  { id: 'layout-save', key: 'S' },
];
const view = (only) => viewBinds(cfgBinds, devices, only).map(b => (b.joy || b.axis || []).map(sourceText).join(' '));
assert.deepStrictEqual(view(''), ['J1 B1 JOY 4', 'J3 B5', '', ''], "the device's own bind hides the carried-over one");
assert.deepStrictEqual(view('p2'), ['J2 B2', '', 'J2 A0', ''], 'a disconnected profile can be viewed');
assert.strictEqual(cfgBinds[0].joy.length, 4, 'the received config is left alone');
assert.ok(!('joy' in viewBinds(cfgBinds, devices, '')[3]), 'a key-only row stays key-only');
assert.strictEqual(sourceTitle({ d: 1 }, devices), 'Stick (VPC Stick)');
assert.strictEqual(sourceTitle({ d: 2 }, devices), 'Pad · not connected');
assert.strictEqual(sourceTitle({ d: 0 }, devices), 'Any device');

console.log('keybinds-groups.test.js: OK');
