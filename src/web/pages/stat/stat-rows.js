// Pure model behind the STAT page (docs/flight-lead-page.md), split out per src/web/README.md's "pure
// sibling module" pattern so it's checkable without a DOM.

// The munitions columns, in screen order. `pct`: rounds are too many to read at a glance.
export const CATEGORIES = [
  { id: 'aa',   label: 'A/A' },
  { id: 'ag',   label: 'A/G' },
  { id: 'bomb', label: 'BOMB' },
  { id: 'gun',  label: 'GUN', pct: true },
];

export function categoryLabel(id) {
  const c = CATEGORIES.find(function (x) { return x.id === id; });
  return c ? c.label : 'OTHER';
}

function addUp(weapons) {
  const sums = {};
  CATEGORIES.forEach(function (c) { sums[c.id] = { ammo: 0, full: 0 }; });
  weapons.forEach(function (w) {
    if (!sums[w.cat]) return;
    sums[w.cat].ammo += w.ammo;
    sums[w.cat].full += w.full;
  });
  return sums;
}

// `squad` is /squad's inner state, `stat` is /stat-state. The squad state owns who is listed and in what
// order (this pilot, then join order); the two arrive separately, so a pilot missing from `stat` still
// gets a row, with unknown fuel.
export function buildRows(squad, stat) {
  const byId = {};
  ((stat && stat.pilots) || []).forEach(function (p) { byId[p.id] = p; });
  return [{ id: squad.self, name: squad.selfName, aircraft: squad.selfAircraft, self: true }]
    .concat(squad.members || [])
    .map(function (m) {
      const p = byId[m.id] || {};
      const callsign = (squad.pilots || {})[m.id];
      const aircraft = m.aircraft || '';
      const weapons = aircraft && p.weapons || [];
      return {
        id: m.id, self: !!m.self, aircraft: aircraft, weapons: weapons, sums: addUp(weapons),
        name: (callsign && callsign.d) || m.name || '—',
        fuel: aircraft && p.fuel != null ? p.fuel : null,
      };
    });
}

// The SQUAD row: average of the fuel that is known, and every pilot's munitions together.
export function buildTotal(rows) {
  const fuels = rows.map(function (r) { return r.fuel; }).filter(function (f) { return f !== null; });
  return {
    fuel: fuels.length ? Math.round(fuels.reduce(function (a, f) { return a + f; }, 0) / fuels.length) : null,
    sums: addUp([].concat.apply([], rows.map(function (r) { return r.weapons; }))),
  };
}

export function fuelClass(fuel) {
  return fuel === null ? 'none' : fuel < 15 ? 'low' : fuel < 30 ? 'warn' : '';
}

// Rounds left as a percentage: 0 only when the gun really is empty.
export function gunPct(sum) {
  return sum.ammo > 0 ? Math.max(1, Math.round(100 * sum.ammo / sum.full)) : 0;
}
