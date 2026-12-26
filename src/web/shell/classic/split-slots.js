// Bezel layout renderer: split placement. Carries no DOM refs so it can be unit-tested in Node
// (split-slots.test.js), including a check that SPLIT_SLOTS stays index-aligned with NAV[page]
// the way nav-model.test.js checks NAV's own shape.
//
// Where each NAV item lands in a split pane, as pane-local { side, slot } — index-aligned with
// NAV[page], so entry i places NAV[page][i]. SplitKeymap.paneKey resolves the pane-local position
// to a physical bezel key per orientation (top/bottom vs left/right).
//
// Split placement is not derivable from the ordered list in general: some pages spill a sibling
// switch onto the other column or group a control on one side, so each static-nav split-capable
// page declares its own slot list here.
//
// MAIN and MAP aren't here: their split placement is pagination in renderSplitLabels
// (mainPaneSlice / mapNavPaneSlice), not a fixed slot table, since both have more destinations
// than fit in six keys. A page absent here entirely cannot be a split pane — picking it from a
// pane collapses the split instead (see mfdButton's pane branch).
//
// MAP_FULL_LEFT/RIGHT/mapFullRight (bottom of file) piggyback on this module despite naming for
// full view rather than split: this is the one place NAV.map's action list gets reordered/
// filtered for its various renderings, shared and tested so mfd.js's full view and f35.js's glass
// can't drift out of sync with each other.
(function (root) {
  const SPLIT_SLOTS = {
    // MAP has no entry here: NAV.map has more items than a split pane's 6-key budget, so it's
    // paginated instead (mfd.js's mapNavPaneSlice, same treatment as MAIN). AKF/MIS/OBJ/BDF/PAL/DOC
    // have no entry either, for the same reason: DOC joining that switch (issue #82,
    // docs/doc-page.md) grew NAV.akf etc. to 7 items (NAV.doc to 10), past the budget — mfd.js's
    // mdPaneSlice paginates that group instead.
    //
    // Every page's first item (MAIN, or the way back) takes the pane's top-left slot (L0 for top,
    // physically L3 for bottom); it navigates only that pane.
    //
    // The Avionics hub (ADI/AFM/HSI/SYS, docs/adi-hsi-pages.md): MAIN plus the four-way switch,
    // the CFG group's fill below. SYS is the `avn` page; its status tiles are clickable in the pane.
    adi: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 } ],
    afm: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 } ],
    hsi: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 } ],
    avn: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 } ],
    // TGP gets a second item now (CFG) — pinned to the bottom of the left column (slot 2, the
    // last slot before a page would spill onto the right bank), mirroring full view's own
    // bottom-of-column placement (mfd.js's dedicated 'tgp' branch) at this pane's smaller 3-slot
    // scale.
    tgp: [ { side: 'left', slot: 0 }, { side: 'left', slot: 2 } ],
    // DOC's static baseline (MAIN, MD) — its own dynamic INDX/PREV/NEXT extras (issue #82 follow-
    // up) are hand-placed by mfd.js's dedicated 'doc' branch, same "declared here for coverage,
    // rendered by hand" shape as TGP's own CFG slot above.
    doc: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 } ],
    // This entry is for an INDIVIDUAL extension's own page (e.g. 'atc'), not the EXT hub itself —
    // NAV[<id>] is always exactly one item (MAIN, ext-nav.js), same shape as TGP/RWR, so mfd.js
    // falls back to this one slot for any registered extension id rather than needing a
    // per-extension entry here (renderSplitLabels' own SPLIT_SLOTS[page] || ... fallback,
    // guarded by ExtNav.isExtensionPage). The EXT hub page itself (NAV.ext, the list you PICK an
    // extension from) is a different, open-ended list — it grows by one item per installed
    // extension, so it's paginated like MAIN/MAP instead (mfd.js's own 'ext' branch in
    // renderSplitLabels, extPaneSlice) and never reads this entry at all.
    ext: [ { side: 'left', slot: 0 } ],
    rwr: [ { side: 'left', slot: 0 } ],
    // RDR/HSD are one sibling group: MAIN, FCR, HSD, then the page-local range rocker. HSD gets a
    // 6th slot (right,2) for its own MODE toggle after R+/R- (CEN<->DEP, docs/rdr-fcr-hsd.md) —
    // FCR has no such control, so it stays at 5. R+/R- sit at right,0/right,1 (not right,1/right,2)
    // so the right column has no empty leading slot — a 'v' split's right column renders
    // top-to-bottom starting at slot 0, and leaving slot 0 empty left a visible gap between HSD
    // (left,2) and R+/R- in that orientation. Slots are matched to NAV.hsd purely by index, so
    // this list doesn't need to change if NAV.hsd's own item order does — only its length matters.
    rdr: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 } ],
    hsd: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 }, { side: 'right', slot: 2 } ],
    // CFG group: MAIN/HUD/KEY/LYT/SET/UI switch directly between each other, the same left-then-right
    // fill as AKF/BDF/PAL/MIS/OBJ (see the header comment above) with six items: three on the left,
    // three on the right. Index-aligned with NAV.hud/NAV.keys/NAV.set/NAV.ui.
    hud:   [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 }, { side: 'right', slot: 2 } ],
    keys:  [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 }, { side: 'right', slot: 2 } ],
    set:   [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 }, { side: 'right', slot: 2 } ],
    ui:    [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 }, { side: 'right', slot: 1 }, { side: 'right', slot: 2 } ],
    // WPT/RTD/SPD: MAP back plus the three-way switch, three on the left and one on the right,
    // the CFG group's fill. Index-aligned with NAV.wpt/NAV.rtd/NAV.spd.
    wpt: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 } ],
    rtd: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 } ],
    spd: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 }, { side: 'right', slot: 0 } ],
    // SQD (docs/squadron-transport.md) and STAT (docs/flight-lead-page.md) — see tgt below.
    sqd:  [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 } ],
    stat: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 } ],
    // MAP's and TGP's own CFG pages get the same single MAIN-equivalent back-button shape, back to
    // the page that reached them (NAV.mapcfg/NAV.tgpcfg).
    mapcfg: [ { side: 'left', slot: 0 } ],
    tgpcfg: [ { side: 'left', slot: 0 } ],
    // TGT/TD and SQD/STAT declare 3 slots even though their static NAV lists (nav-model.js) hold one
    // item: while leading a squad td-nav.js gives each a MAIN-plus-pair switch, and an entry with no
    // slot reserved here is dropped with only a console warning (mfd.js's "has no SPLIT_SLOTS entry —
    // not placed"). split-slots.test.js special-cases them for the same reason.
    tgt: [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 } ],
    td:  [ { side: 'left', slot: 0 }, { side: 'left', slot: 1 }, { side: 'left', slot: 2 } ],
    // WPN is a valid split page but places no NAV labels: its MAIN/PREV + NEXT depend on the
    // pane's pagination state, so renderSplitLabels' list branch owns them (NAV.wpn is empty to
    // match).
    wpn: [],
  };

  // NAV.map's own item order for SPLIT pagination (mfd.js's mapSplitItems/mapNavPaneSlice) —
  // deliberately not NAV.map's own full-view order, chosen to mirror the bezel's own full-view
  // grouping: MAIN/GRID/FLW/Z+/Z- fill page 1, then CFG/R+/R-/WPT/W+/W- fill pages 2-3 —
  // mainPageSizes' generic even-fill of this 12-item list lands as 5/4/3, with mapcfg placed to
  // keep page 1 exactly the original 5 (see its own comment below for why). SLEW trails the list,
  // so it lands last on page 3 and no decorator pair moves. An action-name list,
  // not NAV items directly — this module holds no reference to NAV (nav-model.js), so mfd.js maps
  // these onto the real NAV.map items; split-slots.test.js checks the resulting pairing against
  // NAV.map directly, so an edit to NAV.map that breaks the pairing fails there instead of
  // shipping a decorator that can never render.
  //
  // Within page 2, R+/R- lead and W+/W- trail the bare 'wpt' entry rather than wpt/R+/R-/W+/W- in
  // literal reading order: in an 'h' (top/bottom) split, page 2's item slots fill
  // left-bank-then-right-bank (listPaneLayout's 'h' branch) — R+/R- on the left bank, then WPT
  // alone, then W+/W- adjacent on the right bank, so every pair lands on one bank rather than
  // straddling the left/right boundary (see split-slots.test.js's per-orientation adjacency
  // check).
  // mapcfg sits between the ROUTE pair and WPT, not right after FLW (its full-view position,
  // MAP_FULL_LEFT below) or right after the ZOOM pair — mainPageSizes' generic even-fill pages
  // this list as 5/4/3, and page 2 only has 4 physical slots (items0-3 of listPaneLayout's
  // 'h' branch: left+1/left+2/right+0/right+1) split 2-and-2 across the bank boundary. Leading
  // page 2 with R+/R- (as before) keeps them on items0-1 (both left) so they stay adjacent;
  // inserting mapcfg ahead of them instead would push R- onto items1 and R+ onto... no, would push
  // R+/R- onto items1/items2, straddling left/right and breaking the ROUTE decorator entirely
  // (split-slots.test.js's assertAdjacentPair catches exactly this). Page 1 (MAIN/GRID/FLW/Z+/Z-)
  // and page 3 (W+/W-) are untouched either way, since mapcfg lands inside page 2.
  const MAP_SPLIT_ORDER = ['main', 'grid', 'flw', 'zin', 'zout', 'rt-next', 'rt-prev', 'mapcfg', 'wpt', 'wpt-next', 'wpt-prev', 'slew'];

  // A 'v'/'vw' split has no bank split — listPaneLayout's non-'h' branch keeps every item slot on
  // the same side, so no pair can straddle a boundary. WPT leads here, reading as "the page, then
  // its controls" instead of splitting the controls around it.
  // mapcfg trails WPT rather than leading page 2 — same 5/4/3 pagination as the 'h' order above,
  // just placed to keep "WPT leads page 2" intact (the whole reason this V order exists) instead
  // of mapcfg displacing it.
  const MAP_SPLIT_ORDER_V = ['main', 'grid', 'flw', 'zin', 'zout', 'wpt', 'mapcfg', 'rt-next', 'rt-prev', 'wpt-next', 'wpt-prev', 'slew'];

  // R+/R- stay useful while any saved route can be selected. The navigation pair is W+/W- while a
  // route is active and S+/S- while steer points are in control; it only disappears when neither
  // mode has anything to step. Every MAP rendering applies this policy through the helpers below.
  const MAP_ROUTE_ACTIONS    = new Set(['rt-next', 'rt-prev']);
  const MAP_WAYPOINT_ACTIONS = new Set(['wpt-next', 'wpt-prev']);
  function mapActionLabel(action, label, hasActiveRoute) {
    return !hasActiveRoute && MAP_WAYPOINT_ACTIONS.has(action) ? label.replace('W', 'S') : label;
  }
  function filterMapRouteActions(list, hasRoutes, hasActiveRoute, hasSteerPoints) {
    return list.filter(function (a) {
      if (MAP_ROUTE_ACTIONS.has(a)) return hasRoutes;
      if (MAP_WAYPOINT_ACTIONS.has(a)) return hasActiveRoute || hasSteerPoints;
      return true;
    });
  }
  function mapSplitOrder(variant, hasRoutes, hasActiveRoute, hasSteerPoints) {
    return filterMapRouteActions(variant === 'h' ? MAP_SPLIT_ORDER : MAP_SPLIT_ORDER_V, hasRoutes, hasActiveRoute, hasSteerPoints);
  }

  // MAP's full-view left/right grouping — the single source both the classic bezel (mfd.js's
  // showPage 'map' branch) and the F-35 glass (f35.js's mapNavItems) build their own placement
  // from, so the two layouts can't silently drift out of sync on which actions land left vs.
  // right, or which filter drops which pair. The fixed actions always show; route and navigation
  // actions are filtered from the live WPT store state.
  const MAP_FULL_LEFT  = ['main', 'grid', 'flw', 'mapcfg', 'zin', 'zout'];
  const MAP_FULL_RIGHT = ['wpt', 'rt-next', 'rt-prev', 'wpt-next', 'wpt-prev', 'slew'];
  function mapFullRight(hasRoutes, hasActiveRoute, hasSteerPoints) {
    return filterMapRouteActions(MAP_FULL_RIGHT, hasRoutes, hasActiveRoute, hasSteerPoints);
  }

  // RWR's LIST key sits opposite MAIN (docs/advanced-rwr.md): across the pane in a top/bottom split, at
  // the far end of the pane's one key column in a left/right split. Not in SPLIT_SLOTS, which only
  // places NAV's own items.
  function rwrListSlot(variant) { return { side: 'right', slot: variant === 'h' ? 0 : 2 }; }

  const api = { SPLIT_SLOTS, rwrListSlot, MAP_SPLIT_ORDER, MAP_SPLIT_ORDER_V, MAP_ROUTE_ACTIONS, MAP_WAYPOINT_ACTIONS, mapActionLabel, mapSplitOrder, MAP_FULL_LEFT, MAP_FULL_RIGHT, mapFullRight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SplitSlots = api;
})(typeof self !== 'undefined' ? self : this);
