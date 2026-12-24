// Self-check for the navigation model. Run: `node nav-model.test.js`.
//
// The point of this file is to guard the ONE property that makes NAV worth having: it is
// layout-independent (docs/layouts.md, "The seam"). The bezel is the only layout today, so it
// would be easy — and invisible — to slide a bezel-ism like `key: 0` back into NAV and re-couple
// the model to this shell. That regression is what these asserts catch.
const assert = require('assert');
const { NAV } = require('./nav-model.js');

// ── The invariant: an item describes WHAT, never WHERE ──────────────────────────────
// No key/side/slot/bank/index — placement belongs to the layout renderer (mfd.js fullViewSlot /
// SPLIT_SLOTS), not here. If this fails, the seam has leaked and a second layout can't reuse NAV.
// `mark` is the one exception: it says "this is the current selection" (e.g. NAV.bdf/NAV.pal
// flagging whichever of the two is the live page) — a WHAT, like label/action, not a WHERE; every
// layout renderer honors it the same way.
const PLACEMENT_KEYS = ['key', 'side', 'slot', 'bank', 'index', 'pane', 'paneOffset'];
const ALLOWED_KEYS = new Set(['action', 'label', 'mark']);
for (const [page, items] of Object.entries(NAV)) {
  assert.ok(Array.isArray(items), `NAV.${page} must be an ordered array`);
  items.forEach((item, i) => {
    const where = `NAV.${page}[${i}]`;
    for (const k of Object.keys(item)) {
      assert.ok(ALLOWED_KEYS.has(k), `${where} has unexpected key "${k}" — got ${JSON.stringify(Object.keys(item))}`);
    }
    for (const k of PLACEMENT_KEYS) {
      assert.ok(!(k in item), `${where} carries layout placement "${k}" — NAV must stay layout-independent`);
    }
    assert.ok(typeof item.label === 'string' && item.label.length, `${where}.label must be a non-empty string`);
    assert.ok(typeof item.action === 'string' && item.action.length, `${where}.action must be a non-empty string`);
    if ('mark' in item) assert.strictEqual(typeof item.mark, 'boolean', `${where}.mark must be boolean when present`);
  });
}

// ── Ordering is the contract ────────────────────────────────────────────────────────
// A layout renderer places by INDEX (bezel full view: item i → left key i; bezel split:
// SPLIT_SLOTS[i] places NAV[i]). So order is meaningful and reordering is a behaviour change.
assert.deepStrictEqual(NAV.main.map(i => i.label), ['AVN', 'MAP', 'RWR', 'TGP', 'TGT', 'WPN', 'EXT']);
assert.deepStrictEqual(NAV.map.map(i => i.label), ['MAIN', 'GRID', 'FLW', 'CFG', 'WPT', 'R+', 'R-', 'W+', 'W-', 'Z+', 'Z-', 'SLEW']);
assert.deepStrictEqual(NAV.rdr, [
  { label: 'MAIN', action: 'main' },
  { label: 'FCR',  action: 'rdr', mark: true },
  { label: 'HSD',  action: 'hsd' },
  { label: 'R+',   action: 'rng-in' },
  { label: 'R-',   action: 'rng-out' },
]);
assert.deepStrictEqual(NAV.hsd, [
  { label: 'MAIN', action: 'main' },
  { label: 'FCR',  action: 'rdr' },
  { label: 'HSD',  action: 'hsd', mark: true },
  { label: 'R+',   action: 'rng-in' },
  { label: 'R-',   action: 'rng-out' },
  { label: 'MODE', action: 'hsd-mode' },
]);

// ── Every frame-hosted page can get back to MAIN ────────────────────────────────────
// NAV.ext's static baseline is exactly this shape too — see ext-nav.js for how it grows at
// runtime (untested here on purpose; this file only sees the compile-time baseline). NAV.sqd is
// the same shape too — see nav-model.js's own comment on why (reached from MAIN, not another
// page's own nav row, same as HUD/CFG/MD/RDR).
for (const page of ['rwr', 'tgt', 'ext', 'sqd']) {
  assert.deepStrictEqual(NAV[page], [{ label: 'MAIN', action: 'main' }], `${page} should be just a MAIN back-button`);
}

// The Avionics hub (docs/adi-hsi-pages.md): MAIN's AVN key lands on ADI, and the four pages
// switch between each other alphabetically, each marking itself. ENG is the `avn` page, SYS `afm`.
assert.strictEqual(NAV.main.find(i => i.label === 'AVN').action, 'adi');
for (const [page, label] of [['adi', 'ADI'], ['avn', 'ENG'], ['hsi', 'HSI'], ['afm', 'SYS']]) {
  assert.deepStrictEqual(NAV[page].map(i => i.label), ['MAIN', 'ADI', 'ENG', 'HSI', 'SYS'], `${page}'s hub switch`);
  assert.deepStrictEqual(NAV[page].filter(i => i.mark).map(i => i.label), [label], `${page} marks itself`);
}

// TGP gets a second item, CFG — its own layout renderer pins it to the bottom of its column
// rather than wherever the generic sweep would put it (mfd.js's dedicated 'tgp' branch).
assert.deepStrictEqual(NAV.tgp, [ { label: 'MAIN', action: 'main' }, { label: 'CFG', action: 'tgpcfg' } ]);

// CFG group: HUD/KEY/LYT/SET/UI folded together, same shape as BDF/PAL/MIS/OBJ below (reached from MAIN
// via CFG — mfd.js BEZEL_EXTRAS.main, action now 'hud'), LYT included. The TLM/TGP refresh-rate sliders live on
// NAV.mapcfg/NAV.tgpcfg below instead, not in this group.
assert.deepStrictEqual(NAV.hud, [
  { label: 'MAIN', action: 'main' },
  { label: 'HUD',  action: 'hud', mark: true },
  { label: 'KEY',  action: 'keys' },
  { label: 'LYT',  action: 'lyt'  },
  { label: 'SET',  action: 'set'  },
  { label: 'UI',   action: 'ui'   },
]);
assert.deepStrictEqual(NAV.keys, [
  { label: 'MAIN', action: 'main' },
  { label: 'HUD',  action: 'hud' },
  { label: 'KEY',  action: 'keys', mark: true },
  { label: 'LYT',  action: 'lyt'  },
  { label: 'SET',  action: 'set'  },
  { label: 'UI',   action: 'ui'   },
]);
assert.deepStrictEqual(NAV.set, [
  { label: 'MAIN', action: 'main' },
  { label: 'HUD',  action: 'hud' },
  { label: 'KEY',  action: 'keys' },
  { label: 'LYT',  action: 'lyt'  },
  { label: 'SET',  action: 'set', mark: true },
  { label: 'UI',   action: 'ui'   },
]);
assert.deepStrictEqual(NAV.ui, [
  { label: 'MAIN', action: 'main' },
  { label: 'HUD',  action: 'hud' },
  { label: 'KEY',  action: 'keys' },
  { label: 'LYT',  action: 'lyt'  },
  { label: 'SET',  action: 'set'  },
  { label: 'UI',   action: 'ui', mark: true },
]);
assert.deepStrictEqual(NAV.lyt, [
  { label: 'MAIN', action: 'main' },
  { label: 'HUD',  action: 'hud' },
  { label: 'KEY',  action: 'keys' },
  { label: 'LYT',  action: 'lyt', mark: true },
  { label: 'SET',  action: 'set'  },
  { label: 'UI',   action: 'ui'   },
]);
assert.ok(!('rates' in NAV), 'NAV.rates must not exist — its two settings moved to NAV.mapcfg/NAV.tgpcfg');

// WPT (waypoints/route creator, issue #38) is reached from MAP's own nav row, so its way back is MAP,
// not MAIN. WPT/RTD/SPD switch between each other (docs/wpt-rework.md), `mark` on the live one.
// MAPCFG/TGPCFG follow the single back-link shape, each reached from its own page's nav row.
for (const page of ['wpt', 'rtd', 'spd']) {
  assert.deepStrictEqual(NAV[page].map(i => i.label), ['MAP', 'WPT', 'RTD', 'SPD'], `NAV.${page} order`);
  assert.deepStrictEqual(NAV[page].filter(i => i.mark).map(i => i.action), [page], `NAV.${page} marks itself`);
}
assert.deepStrictEqual(NAV.mapcfg, [ { label: 'MAP', action: 'map' } ]);
assert.deepStrictEqual(NAV.tgpcfg, [ { label: 'TGP', action: 'tgp' } ]);
// TD (issue #47) — the way back to TGT for a pilot who stops leading; td-nav.test.js covers the switch.
assert.deepStrictEqual(NAV.td, [ { label: 'TGT', action: 'tgt' } ]);
// STAT (issue #117) — the same shape under SQD.
assert.deepStrictEqual(NAV.stat, [ { label: 'SQD', action: 'sqd' } ]);

// AKF/MIS/OBJ/BDF/PAL/DOC are folded together (reached from MAIN via MD — mfd.js BEZEL_EXTRAS.main,
// action still 'akf'): each gets MAIN plus a direct switch to the other five, with `mark` on
// whichever is live. Order is AKF, MIS, OBJ, BDF, PAL (issue #34), then DOC trailing as the newest
// member (issue #82) — a split pane pages through this 7-item list rather than declaring
// SPLIT_SLOTS for it (split-slots.js's own comment on the NO_SPLIT_TABLE-style exclusion).
assert.deepStrictEqual(NAV.akf, [
  { label: 'MAIN', action: 'main' },
  { label: 'AKF',  action: 'akf', mark: true },
  { label: 'MIS',  action: 'mis' },
  { label: 'OBJ',  action: 'obj' },
  { label: 'BDF',  action: 'bdf' },
  { label: 'PAL',  action: 'pal' },
  { label: 'DOC',  action: 'doc' },
]);
assert.deepStrictEqual(NAV.mis, [
  { label: 'MAIN', action: 'main' },
  { label: 'AKF',  action: 'akf' },
  { label: 'MIS',  action: 'mis', mark: true },
  { label: 'OBJ',  action: 'obj' },
  { label: 'BDF',  action: 'bdf' },
  { label: 'PAL',  action: 'pal' },
  { label: 'DOC',  action: 'doc' },
]);
assert.deepStrictEqual(NAV.obj, [
  { label: 'MAIN', action: 'main' },
  { label: 'AKF',  action: 'akf' },
  { label: 'MIS',  action: 'mis' },
  { label: 'OBJ',  action: 'obj', mark: true },
  { label: 'BDF',  action: 'bdf' },
  { label: 'PAL',  action: 'pal' },
  { label: 'DOC',  action: 'doc' },
]);
assert.deepStrictEqual(NAV.bdf, [
  { label: 'MAIN', action: 'main' },
  { label: 'AKF',  action: 'akf' },
  { label: 'MIS',  action: 'mis' },
  { label: 'OBJ',  action: 'obj' },
  { label: 'BDF',  action: 'bdf', mark: true },
  { label: 'PAL',  action: 'pal' },
  { label: 'DOC',  action: 'doc' },
]);
assert.deepStrictEqual(NAV.pal, [
  { label: 'MAIN', action: 'main' },
  { label: 'AKF',  action: 'akf' },
  { label: 'MIS',  action: 'mis' },
  { label: 'OBJ',  action: 'obj' },
  { label: 'BDF',  action: 'bdf' },
  { label: 'PAL',  action: 'pal', mark: true },
  { label: 'DOC',  action: 'doc' },
]);

// DOC (kneeboard documents viewer, issue #82) — reached via the switch above, but its own nav is just
// MAIN + MD (back to the switch's landing page), not the whole switch mirrored back. INDX/NEXT/PREV
// are deliberately absent — mfd.js hand-places them only while an image is open (docView), same
// shape as TGP's own dynamic extras, not a static NAV entry.
assert.deepStrictEqual(NAV.doc, [
  { label: 'MAIN', action: 'main' },
  { label: 'MD',   action: 'akf' },
]);

// WPN contributes no navigation of its own: its MAIN/PREV/NEXT are pagination, i.e. shell state
// owned by the bezel renderer. Empty (not absent) so the renderer can iterate it uniformly.
assert.deepStrictEqual(NAV.wpn, [], 'NAV.wpn must be empty — its labels are shell pagination state');

// No duplicate labels within a page (two keys with the same label would be unpressable-by-name).
for (const [page, items] of Object.entries(NAV)) {
  const labels = items.map(i => i.label);
  assert.strictEqual(new Set(labels).size, labels.length, `NAV.${page} has duplicate labels: ${labels}`);
}

console.log('nav-model.test.js: OK');
