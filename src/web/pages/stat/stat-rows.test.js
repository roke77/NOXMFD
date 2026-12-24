// Run: `node stat-rows.test.js`.
const assert = require('assert');

(async () => {
  const { buildRows, buildTotal, fuelClass, gunPct, categoryLabel } = await import('./stat-rows.js');

  const squad = {
    self: '1', selfName: 'Falcon', selfAircraft: 'EW-25 Medusa',
    pilots: { 1: { d: 'TALON 1-1' }, 2: { d: 'REAPER 2-1' } },
    members: [{ id: '2', name: 'Ghost', aircraft: 'FS-12 Revoker' }, { id: '3', name: 'Havoc', aircraft: '' },
              { id: '4', name: 'Widow', aircraft: 'SAH-46 Chicane' }],
  };
  const w = (cat, name, ammo, full) => ({ cat, name, ammo, full });
  const stat = { pilots: [
    { id: '2', fuel: 27, weapons: [w('aa', 'IRM-S2', 0, 2), w('aa', 'MMR-S3', 1, 2), w('gun', '20mm', 60, 500)] },
    { id: '1', fuel: 72, weapons: [w('aa', 'IRM-S2', 2, 2), w('', 'Radar Jamming Pod', 0, 0)] },
    { id: '3', fuel: 50, weapons: [w('ag', 'AGM-48', 4, 4)] },
  ] };
  const rows = buildRows(squad, stat);

  // The squad state orders the rows; a pilot without a callsign keeps the Steam name.
  assert.deepStrictEqual(rows.map((r) => r.name), ['TALON 1-1', 'REAPER 2-1', 'Havoc', 'Widow']);
  assert.deepStrictEqual(rows.map((r) => r.self), [true, false, false, false]);
  assert.deepStrictEqual(rows[1].sums.aa, { ammo: 1, full: 4 });
  // No aircraft wins over a report that hasn't caught up; no report at all is unknown, not zero.
  assert.strictEqual(rows[2].fuel, null);
  assert.deepStrictEqual(rows[2].weapons, []);
  assert.strictEqual(rows[3].fuel, null);

  // Unknown fuel stays out of the average, and uncounted weapons out of the sums.
  const total = buildTotal(rows);
  assert.strictEqual(total.fuel, 50);
  assert.deepStrictEqual(total.sums, { aa: { ammo: 3, full: 6 }, ag: { ammo: 0, full: 0 },
                                       bomb: { ammo: 0, full: 0 }, gun: { ammo: 60, full: 500 } });
  assert.strictEqual(buildTotal(buildRows(squad, null)).fuel, null);

  assert.deepStrictEqual([null, 14, 15, 29, 30].map(fuelClass), ['none', 'low', 'warn', 'warn', '']);
  assert.deepStrictEqual([gunPct({ ammo: 0, full: 500 }), gunPct({ ammo: 1, full: 500 }), gunPct({ ammo: 500, full: 500 })], [0, 1, 100]);
  assert.strictEqual(categoryLabel(''), 'OTHER');
  console.log('stat-rows.test.js: OK');
})().catch((e) => { console.error(e); process.exit(1); });
