// F-35 layout — Stage 2 (docs/layouts.md). A second layout renderer consuming the same NAV model
// the bezel shell does.
//
// What this layout owns (the doc's four: frame + label placement + split behaviour + page geometry):
//   • frame           — the PCD's OSB side zones. No bezel: each portal keeps a column of glass
//                       either side of its page window for the labels and grips (f35.css .portal).
//   • label placement — a grid, in one of two modes (NAV_LAYOUT below): 'edge' puts the labels
//                       in the L/R OSB columns, where the bezel has its key banks; 'center'
//                       puts them in the middle of the glass for MAIN, which has no page behind them.
//   • split behaviour — portals. Four side-by-side MFDs, each with its own page, labels and
//                       state; the corner grips merge adjacent ones and split them back, and
//                       the leftmost portal's outer grip takes the whole glass. The
//                       arrangement rule is f35-glass.js. The tab at each portal's foot
//                       brings up a lower pane, a second MFD in the portal's bottom half.
//                       Nothing of the bezel's split machinery (SplitKeymap, SPLIT_SLOTS) is
//                       reused: it resolves labels to physical keys, and there are none here.
//   • page geometry   — none, except WPN. See forwardWpnLayout.
//
// Shared with the bezel and unchanged: NAV (nav-model.js), the pages, and sendCommand.
//
// Data path: #map-tap owns the only EventSource('/stream') and posts the derived per-page slices
// up here; the shell caches them and each portal replays what its page needs. Every layout
// inherits this dependency, map or no map.
(function () {
  const NAV       = NavModel.NAV;
  const mapTap    = document.getElementById('map-tap');
  const portalsEl = document.getElementById('portals');

  const ROWS = 6;   // 'edge' mode only — must match grid-template-rows in f35.css

  // A MAP portal mounts its own map (its URL lives in layout-pages.js with the rest). The tap is a
  // data source only and is never shown — see #map-tap in f35.css, and "the glass" below for why no
  // portal can ever borrow it. (The tap keeps its own src in f35.html and needs no ?nochrome:
  // nothing about it is ever looked at.)

  // Screens this layout can show, and the page each mounts. Every NAV action has an entry, so
  // nothing renders dimmed except this layout's own placeholders (MAIN_EXTRAS).
  //
  // MAIN maps to no page, and `null` is meaningful there — test membership with `in`, not
  // truthiness. Its whole content is its navigation, and this shell's grid already draws that, so
  // there is nothing left for a page to render. (The bezel needs MAIN twice: #info-box chrome in
  // full view, /main in a split pane. Here it needs it zero times; src/web/pages/main/ is
  // untouched and still serves the bezel.)
  //
  // ?nochrome tells a page this shell already shows its own-ship readouts, so it should not draw
  // them twice. MAP does not get the flag: the strip carries no mission name/grid chip of its own
  // (that room goes to the gauges instead), so MAP is the one place left to see them, same as the
  // bezel. Each page owns the option and decides what it means; this layout only picks it. It is a
  // URL flag rather than a message because a page reads it before its first paint, and a message
  // would show the readouts and then take them away on every mount. The bezel passes it to nothing
  // and is unaffected.
  //
  // ENG (id avn) and SYS (id afm) don't take the flag either: ENG's gauges and SYS's toggles also
  // show on the strip, but each page stays whole so it reads the same under either layout.
  // This layout's half of layout-pages.js, which keeps it beside the bezel's table so the two can't
  // quietly diverge — every NAV destination needs an entry in both, or the button is dead here and
  // works there. MAIN maps to no page and `null` is meaningful, so membership is tested with `in`.
  const F35_PAGES = LayoutPages.F35;

  // The telemetry each screen needs, by the tap's own type names. A page that just mounted has
  // missed whatever already arrived, and slices land while other screens are up — so the shell
  // caches every slice and each portal replays the relevant ones.
  //
  // TGT needs no command plumbing: it POSTs its own tgt.* via send-command.js.
  const PAGE_FEEDS = {
    avn: ['avn'],
    afm: ['avn'],   // AFM shares AVN's snapshot (name/parts/failures/pylons) — see forwardSlice's afm case
    adi: ['adi'],                            // attitude + tapes (docs/adi-hsi-pages.md)
    hsi: ['adi', 'mapinfo', 'wpt-routes'],   // heading/turn/TAS + own position + navigation library
    rwr: ['rwr', 'mw'],       // scope contacts + incoming-missile warnings
    tgt: ['tgt', 'targets', 'sqd-state', 'td-state-push'],   // sqd/td-state: leader-only TD column
    td: ['targets', 'sqd-state', 'td-state-push'],   // Target Designator (issue #47) — mirrors TGT's
                                                      // own live target list, plus its own squad/td tables
    tgp: ['tgp', 'sysdmg-push'],   // + battle damage (docs/battle-damage.md)
    hud: ['hud-options-push'],
    wpn: ['loadout', 'cm'],   // 'loadout' is derived, not forwarded as-is — see DERIVED
    bdf: ['bdf'],             // read-only faction-forces block (docs/bdf-page.md)
    pal: ['pal'],             // same, for PRIMEVA
    mis: ['mis'],             // mission-info block (docs/md-pages.md)
    obj: ['obj'],             // active-objectives list (docs/md-pages.md)
    akf: ['akf'],             // kill-feed/session-stats block (docs/akf-page.md)
    rdr: ['rdr', 'sysdmg-push'],   // radar contacts (docs/rdr-page.md) + battle damage
    hsd: ['hsd', 'mapinfo', 'rdr', 'wpt-routes', 'sysdmg-push'],  // 360-degree datalink picture + FCR cone
                                                    // (docs/rdr-fcr-hsd.md) + active route overlay
    wpt: ['mapinfo', 'wpt-routes', 'sqd-state'],   // navigation readout + shared navigation library + share-button gate
    rtd: ['mapinfo', 'wpt-routes'],                // route / steer-point details (docs/wpt-rework.md)
    spd: ['mapinfo', 'wpt-routes'],
    // map-frame: the raw frame, so a MAP portal renders from the tap's connection instead of
    // opening its own (docs/mfd-shared-telemetry-connection.md). wpt-routes: navigation library
    // (docs/hud-waypoint-indicator.md perf fix).
    map: ['map-frame', 'wpt-routes'],
    // SQD (docs/squadron-transport.md, docs/sse-push-refactor.md) — squad roster/role state and the
    // match-roster invite list now ride these relayed pushes instead of their own /squad and
    // /server-players polls.
    sqd: ['sqd-state', 'server-players-push'],
    stat: ['sqd-state', 'stat-state-push'],   // squad fuel and munitions (docs/flight-lead-page.md)
    // UI (issue #105): saved colour themes. The glass applies each push's css to every frame
    // before relaying it, so the page re-renders from the new effective colours.
    ui: ['themes-push'],
    // LYT: the master modes and connected screens (docs/master-mode.md), built by masterScreen.
    lyt: ['master-mode-state'],
  };

  // The tap calls it 'targets'; TGT listens for 'tgt-targets'. The bezel renames it in exactly the
  // same place (mfd.js forwardTgtTargetsToFrame), so this mirrors the existing contract rather
  // than inventing one. Every other slice forwards under its own name.
  const FEED_AS = { targets: 'tgt-targets' };

  // Slices needing more than a rename — the portal derives these itself. WPN is the only one: the
  // page shows five rows, so the shell owns *which* five. Pagination is shell state, which is why
  // NAV.wpn is empty and why the bezel hand-rolls its WPN labels too.
  const DERIVED = { loadout: true };

  // Pages carrying their own PAD cursor (pad-cursor.js) — docs/page-cursor.md, docs/tgt-keybind-nav.md.
  // Mirrors the bezel's own PAD_CURSOR_PAGES (mfd.js); kept as its own copy since this layout has
  // no shared module with the bezel to hang it on. AKF is included because its ALL/PLAYER resizer
  // is clickable and needs cursor support. TGP stays out: the plugin steers its camera from the PAD
  // cursor itself (docs/tgp-manual-control.md).
  const PAD_CURSOR_PAGES = { map: true, tgt: true, td: true, hud: true, rdr: true, wpt: true, rtd: true, spd: true, sqd: true, stat: true, akf: true, doc: true, hsd: true };

  const WPN_MAX_DISPLAY = ROWS - 1;   // row 1 is the nav + CM band; rows 2..6 carry the weapons
  const WPN_ICON_INSET  = 20;         // keeps the image off its band edges, as the bezel does

  // Screens this layout puts on MAIN beyond NAV's — can't go in NAV since NAV is the bezel's menu
  // too, and it has six physical keys for six items. Kept here, they stay F-35's business and the
  // bezel is unaffected (there CFG, MD, RDR and SQD are their own BEZEL_EXTRAS keys). Each of
  // these has an F35_PAGES entry and renders as a real page (docs/bdf-page.md, src-architecture.md).
  // CFG, MD, RDR and SQD are frame pages with an F35_PAGES entry — CFG opens the CFG group
  // (HUD/KEY/LYT/SET/UI), landing on HUD by default (mirrors MD staying 'akf' — the action names
  // whichever sibling is the landing page). LYT in that group opens the LYT page
  // in the portal it was pressed in, like any other page. All match where the bezel keeps them
  // — MAIN — so a pilot finds the same names in the same place in either layout.
  //
  // MD is one combined entry covering PAL/BDF — mirrors the bezel's own SCR→MD rename and
  // BDF/PAL fold. Action is 'akf' (AKF is the group's default landing page); NAV.akf/NAV.mis/
  // NAV.obj/NAV.bdf/NAV.pal (shared, consumed generically below) carry the MAIN/AKF/MIS/OBJ/BDF/PAL
  // sub-nav once you're on any of them, with `mark` lighting whichever is current — this layout
  // already renders NAV[page] like any other.
  const MAIN_EXTRAS = [
    { label: 'CFG', action: 'hud' },   // CFG's own MAIN-entry action — lands on HUD now
    { label: 'MD', action: 'akf' },
    { label: 'RDR', action: 'rdr' },   // → RDR hub, landing on FCR at /rdr (docs/rdr-fcr-hsd.md)
    { label: 'SQD', action: 'sqd' },   // → SQD squad page (docs/squadron-transport.md) — mirrors BEZEL_EXTRAS.main
    // DOC is NOT here — it's the 6th member of the AKF/MIS/OBJ/BDF/PAL switch (docs/doc-page.md),
    // reached via MD like the other five, not its own MAIN_EXTRAS entry.
    // EXT is NOT here — it's a real, shared NAV.main entry (docs/extensions-api.md), not this
    // layout's own placeholder; a second entry here would render a duplicate "EXT" item.
  ];

  // Paging actions, and the direction each moves. Not pages, so they dispatch separately.
  const PAGER = { 'wpn-prev': -1, 'wpn-next': 1 };

  // MAP's own actions → the message the map view listens for. Also not pages: they drive the map
  // in place rather than navigating. Same protocol the bezel uses (mfd.js mapSend), but routed to
  // the portal's OWN map — with several maps on the glass, "the map" is no longer unambiguous.
  // rng-in/rng-out (RDR hub range rocker) reuse the same zoom-in/zoom-out action names MAP's
  // zin/zout send — mapSend() here already targets frameWin() generically (unlike the classic
  // shell's mapFrame-specific version), so FCR/HSD need nothing beyond this mapping.
  const MAP_ACTIONS = { flw: 'toggle-follow', zin: 'zoom-in', zout: 'zoom-out', grid: 'toggle-grid', slew: 'slew-toggle',
                         'rng-in': 'zoom-in', 'rng-out': 'zoom-out',
                         'rt-next': 'route-next', 'rt-prev': 'route-prev',
                         'wpt-next': 'waypoint-next', 'wpt-prev': 'waypoint-prev',
                         // HSD's CEN<->DEP toggle (docs/rdr-fcr-hsd.md) — self-mapped since it's
                         // not a MAP relay action, just reusing this generic "post straight to
                         // frameWin()" mechanism the same way rng-in/rng-out already do.
                         'hsd-mode': 'hsd-mode',
                         'rwr-list': 'toggle-list',   // RWR's missile list (docs/advanced-rwr.md)
                         // DOC's INDX/NEXT/PREV (issue #82) — same self-mapped "post straight to
                         // frameWin()" shape as hsd-mode above.
                         'doc-indx': 'doc-indx', 'doc-next': 'doc-next', 'doc-prev': 'doc-prev' };

  // ARM/SAFE (docs/radar-master-arms.md) — WPN's own unconditional controls, same shape as
  // MAP_ACTIONS: an action name maps to what it sends, dispatched by command rather than page nav.
  const MASTER_ARMS_ACTIONS = { 'master-arms-on': true, 'master-arms-off': false };
  // Right column, rows 2-3: col 1 rows 2..6 are the weapon-row hit targets (.wpn-hit, f35.css), so
  // col 2 below NEXT's row 1 is free. Appended in itemsFor() rather than living in f35-wpn-paging.js
  // — unconditional, unlike NEXT, so they don't belong in that pure/tested pagination module.
  const MASTER_ARMS_NAV = [
    { label: 'ARM',  action: 'master-arms-on',  cell: { row: 2, col: 2 } },
    { label: 'SAFE', action: 'master-arms-off', cell: { row: 3, col: 2 } },
  ];

  // Combat mode (docs/radar-master-arms.md) — same shape as ARM/SAFE, one row lower: rows 4-5 of
  // the right column are free too (only col 1 rows 2..6 are spoken for, by the weapon-row hits).
  // No ALL item — holding A/A or A/G already resets to ALL (PollTapHold, Keybinds.cs), so ALL just
  // reads as neither of these two lit, same as for the keybinds themselves. That hold behavior is
  // not wired up on these two on-screen buttons — see the pointerdown/pointerup pair on them in
  // renderNav() below.
  const COMBAT_MODE_ACTIONS = { 'combat-mode-aa': 'aa', 'combat-mode-ag': 'ag' };
  const COMBAT_MODE_HOLD_MS = 500;   // matches tgt.js's LONG_MS / pad-cursor.js's DEFAULT_HOLD_MS
  const COMBAT_MODE_NAV = [
    { label: 'A/A', action: 'combat-mode-aa', cell: { row: 4, col: 2 } },
    { label: 'A/G', action: 'combat-mode-ag', cell: { row: 5, col: 2 } },
  ];

  // MAN, WTV/STV, and CLR/IR (docs/tgp-manual-control.md's NAV additions,
  // docs/tgp-single-target-view.md's VIEW toggle, issue #81) — the bezel's mfd.js twin
  // (placeTgpNavLabels/tgpMarks). Column 1 is the "go somewhere else" column (MAIN/CFG, the
  // one-shot TRK/RST/STP below, and MAN — a blind toggle, no destination); column 2 is the
  // "change how the feed looks" column (WTV/STV, CLR/IR, Z+/Z-), matching mfd.js's own
  // placeTgpNavLabels left/right split. MAN dispatches directly (no ACTIONS-map entry — see
  // dispatch()) since a blind toggle has no "set to X" value to look up, same as TRK/RST/STP;
  // WTV/STV stays an explicit-state pair like ARM/SAFE above, so it keeps its own ACTIONS map.
  const TGP_MAN_NAV = [
    { label: 'MAN', action: 'tgp-manual-toggle', cell: { row: 6, col: 1 } },
  ];
  // RWR's list toggle, opposite MAIN.
  const RWR_LIST_NAV = [
    { label: 'LIST', action: 'rwr-list', cell: { row: 1, col: 2 } },
  ];
  const TGP_VIEW_ACTIONS = { 'tgp-view-stv': true, 'tgp-view-wtv': false };
  const TGP_VIEW_NAV = [
    { label: 'WTV', action: 'tgp-view-wtv', cell: { row: 1, col: 2 } },
    { label: 'STV', action: 'tgp-view-stv', cell: { row: 2, col: 2 } },
  ];
  const TGP_IR_ACTIONS = { 'tgp-ir-on': true, 'tgp-ir-off': false };
  const TGP_IR_NAV = [
    { label: 'CLR', action: 'tgp-ir-off', cell: { row: 3, col: 2 } },
    { label: 'IR',  action: 'tgp-ir-on',  cell: { row: 4, col: 2 } },
  ];
  // Z+/Z- (manual camera zoom) — column 2's own rows 5-6, unlike COMBAT_MODE_ACTIONS/
  // TGP_VIEW_ACTIONS/TGP_IR_ACTIONS this isn't an explicit-state "set" (no single boolean value to
  // react to) — it jumps between discrete magnification LEVELS (tgp.zoom.step,
  // TgpManualControl.StepZoom), wired with its own pointerdown/pointerup pair in renderNav() below
  // rather than through dispatch(); the value here is the dir tgp.zoom.step's `index` field
  // expects. Holding repeats the step at a fixed interval (typematic) rather than the physical
  // Cursor Zoom In/Out keybind's own continuous rate — see the wiring below for why
  // (docs/tgp-manual-control.md).
  const TGP_ZOOM_ACTIONS = { 'tgp-zoom-in': 1, 'tgp-zoom-out': -1 };
  const TGP_ZOOM_STEP_INITIAL_DELAY_MS = 350;
  const TGP_ZOOM_STEP_REPEAT_MS = 150;
  const TGP_ZOOM_NAV = [
    { label: 'Z+', action: 'tgp-zoom-in',  cell: { row: 5, col: 2 } },
    { label: 'Z-', action: 'tgp-zoom-out', cell: { row: 6, col: 2 } },
  ];
  // TRK/RST/STP's three actions, plus MAN's own blind toggle, dispatched directly (below) rather
  // than through an ACTIONS lookup like TGP_VIEW_ACTIONS/TGP_IR_ACTIONS/TGP_ZOOM_ACTIONS above —
  // canDo() needs its own explicit list for these since it has no ACTIONS object to check `in`.
  const TGP_ONESHOT_ACTIONS = ['tgp-point-track', 'tgp-manual-reset', 'tgp-mark-steerpoint', 'tgp-manual-toggle'];
  // TRK/RST/STP — page-button twins of the Point Track / Manual Control Reset keybinds
  // (docs/tgp-manual-control.md) and the MARK STEER POINT command (docs/steer-points.md). One-shot
  // actions, not explicit-state pairs like the others above, so each is dispatched directly rather
  // than through an ACTIONS lookup. Column 1's rows 3-5 are free (MAIN/CFG only spoke for rows 1-2,
  // tgpNavItems; row 6 is MAN, TGP_MAN_NAV above).
  const TGP_TRK_NAV = [
    { label: 'TRK', action: 'tgp-point-track', cell: { row: 3, col: 1 } },
  ];
  const TGP_RST_NAV = [
    { label: 'RST', action: 'tgp-manual-reset', cell: { row: 4, col: 1 } },
  ];
  const TGP_STP_NAV = [
    { label: 'STP', action: 'tgp-mark-steerpoint', cell: { row: 5, col: 1 } },
  ];

  // MAP's placement mirrors mfd.js's explicit control banks rather than using generic overflow. The action
  // lists (SplitSlots.MAP_FULL_LEFT/RIGHT/mapFullRight) are shared with the classic bezel — see
  // that module's own comment — so the two layouts can't drift out of sync. Route cycling and the
  // context-sensitive W+/W- or S+/S- pair are filtered independently; WPT remains reachable.
  function mapNavItems() {
    const byAction = {};
    (NAV.map || []).forEach(function (item) { byAction[item.action] = item; });
    const wptData = WaypointsStore.load();
    const hasRoutes = wptData.routes.length > 0;
    const hasActiveRoute = !!WaypointsStore.getActiveRoute();
    const hasSteerPoints = (wptData.steerPoints || []).length > 0;
    const left = SplitSlots.MAP_FULL_LEFT.map(function (a, i) {
      return Object.assign({}, byAction[a], { cell: { row: i + 1, col: 1 } });
    });
    return left.concat(SplitSlots.mapFullRight(hasRoutes, hasActiveRoute, hasSteerPoints).map(function (a, i) {
      const item = Object.assign({}, byAction[a]);
      item.label = SplitSlots.mapActionLabel(a, item.label, hasActiveRoute);
      item.cell = { row: i + 1, col: 2 };
      return item;
    }));
  }

  // TGP's own placement (mfd.js's own full-view twin, its dedicated 'tgp' branch): MAIN/CFG stack
  // at the top of column 1, with TRK/RST/STP (TGP_TRK_NAV/TGP_RST_NAV/TGP_STP_NAV below) filling
  // the rest of that column — matching the bezel's own left-bank order.
  function tgpNavItems() {
    return [
      Object.assign({}, NAV.tgp[0], { cell: { row: 1, col: 1 } }),
      Object.assign({}, NAV.tgp[1], { cell: { row: 2, col: 1 } }),
    ];
  }

  // Where a screen's NAV items sit. Default 'edge' = the bezel's left key bank, minus the bezel.
  // MAIN is 'center': its labels ARE the screen, so they own the middle of the glass instead of
  // hugging an edge that frames nothing. Both modes consume NAV in order — only placement differs,
  // which is exactly the split the seam predicts.
  const NAV_LAYOUT = { main: 'center' };

  // Pages whose window fills the whole portal, under the OSB columns, instead of sitting between them.
  // MAP, TGP and the scopes (RWR, FCR, HSD) are pictures, not content a label can cover: they give up
  // the columns' clear glass for a centered, wider picture, and their labels and grips sit on top of it.
  const FULL_BLEED = { map: true, tgp: true, rwr: true, rdr: true, hsd: true };

  // Pages whose edge labels stand upright (.osb-v, f35.css), so their OSB columns shrink to one
  // glyph and the page gets the width. The same pages the bezel stands up (mfd.js isVmainPage);
  // extension pages join them in renderNav.
  const UPRIGHT_LABELS = { adi: true, afm: true, hsi: true, avn: true, tgt: true, td: true, sqd: true, stat: true,
                           wpt: true, rtd: true, spd: true, akf: true, bdf: true, pal: true, mis: true, doc: true,
                           obj: true, keys: true, hud: true, set: true, ui: true, lyt: true,
                           mapcfg: true, tgpcfg: true };

  const slices  = Object.create(null);   // the tap's latest message, by type — shared by all portals
  // Not the source of orientation — a portal measures its own box for that (forwardOrientation).
  // This only says "the glass turned", which is one of the things that resizes a portal.
  const orientMq = window.matchMedia('(orientation: portrait)');
  let   portals = [];   // the glass, left to right

  // Extension pages (docs/extensions-api.md) have no F35_PAGES entry — folding
  // ExtNav.isExtensionPage into `has` is what makes them a valid `showPage`/`dispatch`/`canDo`
  // target everywhere those three already gate on it, with no other change needed here.
  function has(page) { return Object.prototype.hasOwnProperty.call(F35_PAGES, page) || ExtNav.isExtensionPage(page); }
  // A remembered page may be gone: its extension uninstalled, or a hand-edited layout.
  function pageOrMain(page) { return typeof page === 'string' && has(page) ? page : 'main'; }
  function feedsFor(page) { return PAGE_FEEDS[page] || (ExtNav.isExtensionPage(page) ? ['ext_' + page] : []); }
  function canDo(action) {
    return has(action) || (action in PAGER) || (action in MAP_ACTIONS) ||
           (action in MASTER_ARMS_ACTIONS) || (action in COMBAT_MODE_ACTIONS) ||
           (action in TGP_VIEW_ACTIONS) || (action in TGP_IR_ACTIONS) || (action in TGP_ZOOM_ACTIONS) ||
           TGP_ONESHOT_ACTIONS.indexOf(action) !== -1;
  }

  // 'edge' placement: an item's index → its cell. The left column, top-down, IS the bezel's left
  // key bank — the same derivation mfd.js fullViewSlot() uses, which is why NAV needs no placement
  // hints for full view — including the overflow into column 2 once 6 rows fill (MAP's R+/R- is
  // the first 'edge' page past that mark; WPN's NEXT already proved col 2 works via its own
  // item.cell). ('center' needs no function: items flow in NAV order and the grid's own columns
  // arrange them.)
  function cellOf(i) { return i < ROWS ? { row: i + 1, col: 1 } : { row: i - ROWS + 1, col: 2 }; }

  // ── Corner grips ─────────────────────────────────────────────────────────────────────
  // The F-35's expand/retract control: an outline triangle in a portal's bottom corner. Portal
  // chrome, not navigation — it resizes the glass rather than choosing a page, so it lives outside
  // the label grid (which renderNav rebuilds).
  //
  // A grip sits in the corner facing what it acts on, and only its DIRECTION says what that is:
  //   * outward — take the neighbour on that side, becoming twice as wide.
  //   * inward  — give back the slot it took, splitting in two again.
  // The leftmost portal's outer corner adds one more, marked with a double chevron inside the
  // triangle: across the whole glass to take all of it, then from the far corner back to restore
  // what was there.
  // Which grips a portal has is f35-glass's rule, not this file's: it depends on how the whole
  // glass is currently divided, not on any one portal.
  const GRIP_POINTS = { left: '2,50 98,2 98,98', right: '98,50 2,2 2,98' };
  const GRIP_LABEL = {
    'merge-left':  'Expand over the portal to the left',
    'merge-right': 'Expand over the portal to the right',
    'split':       'Split this portal in two',
    'full':        'Expand this portal over the whole display',
    'restore':     'Restore the portals this one covered',
  };
  // The double chevron sits in the triangle's wide end, where there is room for it.
  const GRIP_CHEVRONS = { right: ['14,36 26,50 14,64', '28,36 40,50 28,64'],
                          left:  ['86,36 74,50 86,64', '72,36 60,50 72,64'] };

  // Drawn as SVG because the reference's triangles are outlines, and the CSS border trick only
  // makes solid ones. The triangle fills its square button; non-scaling-stroke (in the CSS) keeps
  // the outline 2px however large that gets, and the 2-unit inset keeps the stroke inside the box.
  function makeGrip(spec, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'portal-grip ' + spec.corner;
    b.title = GRIP_LABEL[spec.action];
    b.setAttribute('aria-label', GRIP_LABEL[spec.action]);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', GRIP_POINTS[spec.aim]);
    svg.appendChild(poly);
    if (spec.action === 'full' || spec.action === 'restore') {
      GRIP_CHEVRONS[spec.aim].forEach(function (pts) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('points', pts);
        svg.appendChild(line);
      });
    }
    b.appendChild(svg);
    b.addEventListener('click', function () { onClick(spec.action); });
    return b;
  }

  // ── Portal ───────────────────────────────────────────────────────────────────────────
  // One independent MFD: a page iframe with a label grid over it, and the state that belongs to
  // *this* screen rather than the shell — which page is up, where its WPN list is paged to, and
  // whether its map is following. Everything a second portal must not share lives in here; only
  // the telemetry cache and the tap are shell-wide.
  function makePortal(onGrip, onNavRendered) {
    const el    = document.createElement('div');
    const frame = document.createElement('iframe');
    const grid  = document.createElement('div');
    el.className    = 'portal';
    frame.className = 'page-frame';
    frame.title     = 'page';
    grid.className  = 'nav-grid';
    el.appendChild(frame);
    el.appendChild(grid);
    // SAVE/LOAD LAYOUT — see wireLayoutKeydown's own comment further down: every portal's content
    // is its own iframe, so it needs the keydown handler re-attached here too.
    wireLayoutKeydown(frame);
    ScrollFade.watchFrame(frame);

    let currentPage = null;
    let wpnPage     = 0;    // 0-indexed pagination state
    let wpnNavKey   = '';   // what this grid last drew; guards a per-tick rebuild
    let wpnSelSeen  = null; // last selWeapon this portal followed; guards the page jump below
    let followOn    = false;
    let gridOn      = false;   // corrected as soon as the map reports its real (persisted) state
    let slewOn      = false;   // TGP SLEW armed (issue #103), reported by the map
    let rwrListOn   = false;   // RWR's missile list shown, reported by the page
    // DOC's own index-vs-image view state (issue #82 follow-up), per portal — page-internal UI
    // state with no game-telemetry equivalent, reported up by doc.js's own 'doc-view' messages
    // (routed to whichever portal's frame sent it, setDocView below), same reasoning as followOn/
    // gridOn above being per-portal rather than glass-wide.
    let docView     = 'index';

    // The press-and-hold nav buttons below (combat-mode/wpt-prev reset, TGP zoom repeat) wire their
    // timer straight to that specific <button>'s own pointerup/cancel/leave — but renderNav() can
    // wipe the grid (grid.textContent = '') out from under an in-progress hold (a page/loadout
    // change while the pilot's finger is still down), and a plain DOM removal doesn't reliably fire
    // those events on the removed element. Without this, the orphaned timer — the TGP zoom one
    // reschedules ITSELF every tick — just keeps firing forever, invisibly, for the rest of the
    // session. Whichever hold is currently live registers its own stop function here so renderNav()
    // can always kill it first, regardless of why it's re-rendering.
    let pendingNavHoldClear = null;
    // Wraps a hold's own stop logic with the pendingNavHoldClear registration/self-unregistration
    // bookkeeping every hold site below needs identically — only their actual timer-clearing
    // differs. Register the RETURNED function on pointerdown, not stopFn directly.
    function trackHold(stopFn) {
      const stop = function () {
        stopFn();
        if (pendingNavHoldClear === stop) pendingNavHoldClear = null;
      };
      return stop;
    }

    // Half of a column split in two (setHalf): too short for upright labels (renderNav).
    let half = false;

    // This portal's footprint on the glass: one slot, or two with a memory of which side it ate.
    // f35-glass reads these to decide what the grips offer.
    const cell = { span: 1 };

    // Grips come and go with the arrangement — merging removes a neighbour and with it a divider —
    // so they are rebuilt rather than re-aimed. `api` is passed back so the shell can find this
    // portal's current index at click time, which merging shifts.
    function setGrips(specs) {
      el.querySelectorAll('.portal-grip').forEach(function (g) { g.remove(); });
      // A grip's corner reserves room in that side's OSB column (f35.css --osb-left/--osb-right).
      el.classList.toggle('grip-l', specs.some(function (s) { return s.corner === 'left'; }));
      el.classList.toggle('grip-r', specs.some(function (s) { return s.corner === 'right'; }));
      specs.forEach(function (spec) {
        el.appendChild(makeGrip(spec, function (action) { onGrip(api, action); }));
      });
    }

    function frameWin() { return frame.contentWindow; }
    // A portal showing MAP mounts its own, so its map IS its page — the tap is never displayed.
    function isMapWin(w) { return currentPage === 'map' && w === frameWin(); }

    // ── Feeds ──────────────────────────────────────────────────────────────────────────
    function forwardSlice(type) {
      if (DERIVED[type]) return forwardWpn();
      if (currentPage === 'hsd' && (type === 'hsd' || type === 'mapinfo' || type === 'rdr')) return forwardHsd();
      // AFM reuses the 'avn' feed but under its own message type (mirrors mfd.js
      // forwardAfmToFrame) — a per-page rename, unlike FEED_AS below which is global per type and
      // would also rename AVN's own 'avn' feed if used for this.
      if (type === 'avn' && currentPage === 'afm') return forwardAfm();
      const w = frameWin(), m = slices[type];
      if (!w || !m) return;
      // Extension slices (docs/extensions-api.md) always rename to the plain 'ext' type on the
      // wire — the same contract the classic bezel's forwardExtToPanes/Frame use — so an
      // extension's page.js is written once and renders identically under either layout. `id`
      // is dropped: the extension already knows who it is.
      if (type.indexOf('ext_') === 0) { w.postMessage({ mfd: true, type: 'ext', data: m.data }, '*'); return; }
      w.postMessage(FEED_AS[type] ? Object.assign({}, m, { type: FEED_AS[type] }) : m, '*');
    }
    function forwardAfm() {
      const w = frameWin(), m = slices.avn;
      if (!w || !m) return;
      w.postMessage({ mfd: true, type: 'afm', name: m.name, parts: m.parts, failures: m.failures, pylons: m.pylons,
                      gearDown: m.gearDown, radar: m.radar, guns: m.guns, ignition: m.ignition,
                      assist: m.assist, turret: m.turret, nvg: m.nvg, navLights: m.navLights,
                      loadout: slices.loadout ? slices.loadout.items : null }, '*');
    }
    function forwardHsd() {
      const w = frameWin(), hsd = slices.hsd || {}, mapinfo = slices.mapinfo || {}, rdr = slices.rdr || {};
      if (!w) return;
      w.postMessage({ mfd: true, type: 'hsd', metric: !!hsd.metric, hdg: mapinfo.hdg || 0,
                      ownX: mapinfo.x || 0, ownZ: mapinfo.z || 0,
                      radarPresent: !!rdr.present, radarRange: rdr.range || 0, radarCone: rdr.cone || 0,
                      items: Array.isArray(hsd.items) ? hsd.items : [],
                      threats: Array.isArray(hsd.threats) ? hsd.threats : [],
                      focusedTargetId: hsd.focusedTargetId || 0 }, '*');
    }
    function onSlice(type) {
      if (feedsFor(currentPage).indexOf(type) !== -1) forwardSlice(type);
      // MAN/CLR/IR/WTV/STV can change without the page changing (docs/tgp-manual-control.md's NAV
      // additions, docs/tgp-single-target-view.md) — same "re-apply on every tick" need as
      // markMasterArms/markCombatMode, which get theirs via the 'loadout' feed's own forwardWpn()
      // instead since WPN is a DERIVED feed.
      if (type === 'tgp' && currentPage === 'tgp') { markTgpManual(); markTgpView(); markTgpImg(); }
    }
    // Everything the current page needs — on its load, and whenever it changes.
    function forwardToPage() {
      feedsFor(currentPage).forEach(forwardSlice);
      if (currentPage === 'wpn') { forwardWpnLayout(); forwardOrientation(); }
      // docs/map-cursor.md: a fresh document means a fresh message listener, so an earlier
      // cursor-focus post (sent the moment this portal's src changed, before its script had
      // attached one) was silently dropped — and a plain re-run of syncCursorFocus() wouldn't
      // resend it either, since frameWin()'s identity survives the reload. Resend directly,
      // bypassing that dedup, whenever this freshly-loaded portal is the one eligible. Any
      // PAD_CURSOR_PAGES page can land here, not just MAP — TGT/HUD/RDR reload their iframe on
      // every page switch exactly like MAP does.
      if (PAD_CURSOR_PAGES[currentPage] && focusedCursorWindow() === frameWin())
        frameWin().postMessage({ mfd: true, action: 'cursor-focus', on: true }, '*');
    }

    // ── WPN ────────────────────────────────────────────────────────────────────────────
    // The one page needing geometry from this layout. Everything else places itself: AVN/TGP/RWR
    // stay in their default profiles and TGT is fully clickable. WPN's `full` profile is the only
    // one that renders a weapon image, and it lays out solely against forwarded rects — so the
    // escape hatch docs/layouts.md banked on (drive the `compact` profile) can't serve a
    // full-screen WPN: compact scatters weapons into four corners and draws no image at all.
    //
    // So this layout supplies its own rects, derived from its grid instead of the bezel's
    // separators. The page is untouched and cannot tell the difference; the row bands ARE the key
    // bands.

    // This portal's slice + nav, from the loadout and its page state. All the paging math (clamp,
    // slice boundaries, MAIN/PREV/NEXT labels) lives in the pure f35-wpn-paging module so
    // f35-wpn-paging.test.js can pin it; everything below just reads this.
    function wpnList()  { return (slices.loadout && slices.loadout.items) || []; }
    function wpnState() { return F35WpnPaging.wpnPaging(wpnList(), wpnPage, WPN_MAX_DISPLAY); }

    // Slice the loadout to this portal's page and hand the page its five rows.
    //
    // The labels and hit targets depend on this slice, but a 'loadout' arrives on every tick and
    // most carry nothing but an ammo count. Re-rendering on each would destroy and rebuild the
    // very buttons under the pilot's cursor — the bezel never had to care, since its keys are
    // static DOM and only their labels get replaced. So rebuild only when something the grid shows
    // actually changes: the page, the page count, or the visible names. wpn.js keys its own row
    // rebuild the same way (layout + names).
    function forwardWpn() {
      const w = frameWin(), lo = slices.loadout;
      if (!w || !lo) return;
      // Follow the in-game selection to its page when it CHANGES (the weapon keybinds' cycle keys
      // select, possibly onto another page) — the bezel shell does the same. Change-gated so manual
      // paging survives the per-tick ammo loadouts.
      if (lo.selWeapon && lo.selWeapon !== wpnSelSeen) {
        wpnSelSeen = lo.selWeapon;
        const i = wpnList().findIndex(function (it) { return it.n === lo.selWeapon; });
        if (i >= 0) wpnPage = Math.floor(i / WPN_MAX_DISPLAY);
      }
      const st = wpnState();
      wpnPage = st.page;
      w.postMessage({ mfd: true, type: 'wpn', items: st.visible, selWeapon: lo.selWeapon,
                      softGun: lo.softGun || null, softRel: lo.softRel || null,
                      masterArmsOn: lo.masterArmsOn !== false,
                      page: st.maxPage > 0 ? st.page + 1 : 1, pages: st.maxPage + 1 }, '*');
      const key = st.page + '|' + st.maxPage + '|' + st.visible.map(function (it) { return it.n; }).join(',');
      if (currentPage === 'wpn' && key !== wpnNavKey) { wpnNavKey = key; renderNav(); }
      // masterArmsOn/combatMode can change without the page/weapon list changing, so re-apply them
      // every tick — renderNav() above is change-gated and would otherwise miss that case.
      if (currentPage === 'wpn') { markMasterArms(); markCombatMode(); }
    }

    // Row 1 is the CM band; rows 2..6 are the weapon slots; the image spans rows 2..6. The edge grid
    // and the frame share the same top (f35.css) — so a row's offset is already the frame's own
    // coordinate space, with no frameTop to subtract unlike the bezel reading shell-side separators.
    function forwardWpnLayout() {
      const w = frameWin();
      if (!w) return;
      // The grid's own first row, not frame height / ROWS: the grips' foot row (f35.css)
      // can take a slice of the height below the six label rows.
      // showPage forwards before renderNav switches the grid to 'edge', so the grid can still be the
      // previous screen's; the frame's load forwards again once it is WPN's.
      if (!grid.classList.contains('edge')) return;
      const rowH = parseFloat(getComputedStyle(grid).gridTemplateRows);
      const slots = [];
      for (let k = 0; k < WPN_MAX_DISPLAY; k++) slots.push({ top: (k + 1) * rowH, height: rowH });
      w.postMessage({ mfd: true, type: 'wpn-layout', layout: 'full', slots: slots,
                      cmTop: 0, cmHeight: rowH,
                      iconTop: rowH + WPN_ICON_INSET,
                      iconHeight: (ROWS - 1) * rowH - 2 * WPN_ICON_INSET }, '*');
    }

    // WPN is the only page here keying CSS off the orientation class: 'portrait' turns its weapon
    // image 90° and swaps its dimensions, to fill a box that is taller than it is wide. A page
    // can't read this from its own box — an iframe's media query sees only itself — so the host
    // has to tell it.
    //
    // This reports the PORTAL's shape, which is where the F-35 parts company with the bezel. The
    // bezel reports the window's on purpose: its panes are wide-and-short, so a pane measuring
    // itself would call a portrait device landscape, and the app's real orientation is the useful
    // answer. Portals are the opposite — a quarter of a panoramic glass is 320x720, genuinely
    // portrait on a landscape screen, and the page needs to know about the box it is actually in.
    // Reporting the window there leaves the weapon image an unrotated sliver in a tall column.
    // See docs/layouts.md, "Per-portal orientation".
    function forwardOrientation() {
      const w = frameWin();
      if (!w) return;
      const r = el.getBoundingClientRect();
      w.postMessage({ mfd: true, type: 'orient',
                      orientation: r.width < r.height ? 'portrait' : 'landscape' }, '*');
    }

    // Invisible click targets over the weapon bands. The page draws the rows; this is the F-35's
    // line-select key — the same weapon.select the bezel sends, with no physical key to press.
    function addWeaponHits() {
      wpnState().visible.forEach(function (it, k) {
        const b = document.createElement('button');
        b.className = 'wpn-hit';
        b.style.gridRow = String(k + 2);   // rows 2..6, aligned to the slots forwarded above
        b.title = it.n;
        b.setAttribute('aria-label', 'Select ' + it.n);
        b.addEventListener('click', function () {
          sendCommand('weapon.select', { wname: it.n }).catch(function () {});
        });
        grid.appendChild(b);
      });
    }

    // ── Nav ────────────────────────────────────────────────────────────────────────────
    // What this screen puts on the grid.
    //   main — NAV's items plus this layout's own (MAIN_EXTRAS), alphabetical. Sorting here rather
    //          than in NAV keeps ordering a rendering choice: it interleaves HUD/PAL/BDF among the
    //          NAV items, where the bezel just shows NAV's six in their given order.
    //   wpn  — nothing from NAV (it's empty by design); its labels are pagination.
    //   map  — map controls plus WPT/route/context-navigation actions via explicit cells
    //          (mapNavItems — see its own comment).
    //   tgp  — MAIN + CFG via explicit cells (tgpNavItems), CFG pinned to the bottom row rather
    //          than landing right under MAIN via the generic index-into-6-rows overflow.
    function itemsFor(page) {
      if (page === 'wpn') return wpnState().nav.concat(MASTER_ARMS_NAV, COMBAT_MODE_NAV);
      if (page === 'map') return mapNavItems();
      if (page === 'tgp') return tgpNavItems().concat(TGP_MAN_NAV, TGP_VIEW_NAV, TGP_IR_NAV, TGP_ZOOM_NAV, TGP_STP_NAV, TGP_TRK_NAV, TGP_RST_NAV);
      // INDX/PREV/NEXT only while this portal's own DOC has an image open (setDocView above).
      if (page === 'doc') return docView === 'image' ? NAV.doc.concat(NavModel.DOC_IMAGE_KEYS) : NAV.doc;
      if (page === 'rwr') return NAV.rwr.concat(RWR_LIST_NAV);
      const items = (NAV[page] || []).slice();
      if (page !== 'main') return items;
      return items.concat(MAIN_EXTRAS).sort(function (a, b) { return a.label.localeCompare(b.label); });
    }

    // Drive this portal's own map. Not the tap: several maps can be on the glass at once, so
    // "the map" only means something per portal.
    function mapSend(action) {
      const w = frameWin();
      if (w) w.postMessage({ mfd: true, action: action }, '*');
    }

    // FLW is a toggle, so it has to show its state. The bezel puts that in a separate FOLLOW chip
    // over the screen; with no chrome to hang one on, the label carries it — it's the control
    // itself. Per-portal, since each map follows independently. The map reports the state back (it
    // also follows on its own when the player moves), so this reflects the map rather than
    // assuming the click won.
    function setFollow(on) { followOn = on; markFollow(); }
    function markFollow() {
      const b = grid.querySelector('.nav-item[data-action="flw"]');
      if (b) b.classList.toggle('on', followOn);
    }
    // GRID's twin — same reasoning: the label is the control, so it carries the state, reflecting
    // the map's own report rather than assuming the click won.
    function setGrid(on) { gridOn = on; markGrid(); }
    function markGrid() {
      const b = grid.querySelector('.nav-item[data-action="grid"]');
      if (b) b.classList.toggle('on', gridOn);
    }
    // SLEW's twin: lit amber and blinking while the map is armed for a TGP slew.
    function setSlew(on) { slewOn = on; markSlew(); }
    function markSlew() {
      const b = grid.querySelector('.nav-item[data-action="slew"]');
      if (b) b.classList.toggle('blink', slewOn);
    }
    // RWR's LIST, same reasoning as GRID.
    function setRwrList(on) { rwrListOn = on; markRwrList(); }
    function markRwrList() {
      const b = grid.querySelector('.nav-item[data-action="rwr-list"]');
      if (b) b.classList.toggle('on', rwrListOn);
    }
    // DOC's INDX/PREV/NEXT (issue #82 follow-up) only exist in the item set while an image is
    // open, unlike FLW/GRID above (same item, different state) — a full renderNav() is needed to
    // add or remove them, not just re-mark an existing label.
    function setDocView(view) {
      const v = view === 'image' ? 'image' : 'index';
      if (v === docView) return;
      docView = v;
      if (currentPage === 'doc') renderNav();
    }

    // ARM/SAFE (docs/radar-master-arms.md) reflect masterArmsOn straight off the loadout slice —
    // no local state to track, unlike followOn (which the map reports back independently). Called
    // from forwardWpn() on every tick (not gated by the nav-rebuild key), since the amber state can
    // change without the weapon list/page changing.
    function markMasterArms() {
      const armed = !(slices.loadout && slices.loadout.masterArmsOn === false);
      const on  = grid.querySelector('.nav-item[data-action="master-arms-on"]');
      const off = grid.querySelector('.nav-item[data-action="master-arms-off"]');
      if (on)  on.classList.toggle('on', armed);
      if (off) off.classList.toggle('on', !armed);
    }

    // Combat mode (docs/radar-master-arms.md) — same shape as markMasterArms above.
    function markCombatMode() {
      const mode = (slices.loadout && slices.loadout.combatMode) || 'all';
      COMBAT_MODE_NAV.forEach(function (item) {
        const b = grid.querySelector('.nav-item[data-action="' + item.action + '"]');
        if (b) b.classList.toggle('on', COMBAT_MODE_ACTIONS[item.action] === mode);
      });
    }

    // MAN/CLR/IR/WTV/STV (docs/tgp-manual-control.md's NAV additions,
    // docs/tgp-single-target-view.md's VIEW toggle) — read straight off the cached tgp slice
    // rather than tracked local state (no click here can change it on its own, unlike
    // followOn/gridOn). The actual rule lives in tgp-marks.js (shared with mfd.js's own equivalent,
    // so the two can't drift). Called on every 'tgp' slice tick (onSlice) as well as on nav rebuild.
    function tgpMarks() {
      const s = slices.tgp;
      const data = s && s.data;
      return TgpMarks.tgpMarks(data ? data.cnt : 0, s && s.manual, data && data.ir, s && s.stv);
    }
    function markTgpManual() {
      const man = grid.querySelector('.nav-item[data-action="tgp-manual-toggle"]');
      if (man) man.classList.toggle('on', tgpMarks().man);
    }
    function markTgpView() {
      const marks = tgpMarks();
      const wtv = grid.querySelector('.nav-item[data-action="tgp-view-wtv"]');
      const stv = grid.querySelector('.nav-item[data-action="tgp-view-stv"]');
      if (wtv) wtv.classList.toggle('on', marks.wtv);
      if (stv) stv.classList.toggle('on', marks.stv);
    }
    function markTgpImg() {
      const marks = tgpMarks();
      const clr = grid.querySelector('.nav-item[data-action="tgp-ir-off"]');
      const ir  = grid.querySelector('.nav-item[data-action="tgp-ir-on"]');
      if (clr) clr.classList.toggle('on', marks.clr);
      if (ir)  ir.classList.toggle('on', marks.ir);
    }

    // Decorative MASTER/MODE labels (docs/radar-master-arms.md) — the bezel's mfd.js equivalent,
    // adapted to this layout: no separator element sits between ARM/SAFE (adjacent grid rows, not
    // bezel keys with a real gap), so the vertical centre is just the midpoint between the two
    // buttons' own rects; horizontal centre likewise averages their rects rather than sharing their
    // right-edge margin (which two different-width labels don't actually share, same reasoning as
    // the bezel version). Recomputed from scratch each call rather than diffed in place — cheap, and
    // simpler than tracking whether a resize invalidated the last position.
    function placeWpnDecorator(actionA, actionB, word) {
      const a = grid.querySelector('.nav-item[data-action="' + actionA + '"]');
      const b = grid.querySelector('.nav-item[data-action="' + actionB + '"]');
      if (!a || !b) return;
      // A caller outside placeWpnDecorators() (map/rdr/hsd/tgp, via resized() on every merge/split
      // or window resize) never clears the grid first, so without this the previous call's element
      // for this same word would linger underneath the freshly-repositioned one instead of moving.
      const existing = grid.querySelector('.wpn-decor[data-word="' + word + '"]');
      if (existing) existing.remove();
      const gRect = grid.getBoundingClientRect();
      const aRect = a.getBoundingClientRect();
      const bRect = b.getBoundingClientRect();
      const centerX = ((aRect.left + aRect.right) / 2 + (bRect.left + bRect.right) / 2) / 2;
      const centerY = (aRect.bottom + bRect.top) / 2;
      const el = document.createElement('div');
      el.className = 'wpn-decor';
      el.dataset.word = word;
      el.innerHTML =
        '<svg width="12" height="8" viewBox="0 0 12 8"><polygon points="6,0 12,8 0,8" fill="currentColor"/></svg>' +
        '<div class="wpn-decor-word">' + word + '</div>' +
        '<svg width="12" height="8" viewBox="0 0 12 8"><polygon points="0,0 12,0 6,8" fill="currentColor"/></svg>';
      grid.appendChild(el);
      // Short rows, a lower pane's or a phone's: the word alone, or nothing once even that would run
      // into the labels.
      const gap = bRect.top - aRect.bottom;
      if (el.offsetHeight > gap) el.querySelectorAll('svg').forEach(function (a) { a.remove(); });
      if (el.offsetHeight > gap) { el.remove(); return; }
      el.style.left = (centerX - gRect.left - el.offsetWidth / 2) + 'px';
      el.style.top  = (centerY - gRect.top - el.offsetHeight / 2) + 'px';
    }
    function placeWpnDecorators() {
      grid.querySelectorAll('.wpn-decor').forEach(function (el) { el.remove(); });
      placeWpnDecorator('master-arms-on', 'master-arms-off', 'MASTER');
      placeWpnDecorator('combat-mode-aa', 'combat-mode-ag', 'MODE');
    }

    function dispatch(action) {
      // EXT (docs/extensions-api.md): F35_PAGES.ext already names the hub page, so `has('ext')` is
      // true and the generic showPage(action) tail below lands there like any other page. NAV.ext
      // (ext-nav.js) lists MAIN plus one entry per installed extension; picking one of those is
      // `has(action)` too, via ExtNav.isExtensionPage. The one thing EXT does need a special case
      // for: a rescan on every click, not just at boot — an extension whose own Awake() hadn't
      // registered it yet the first time this shell fetched now gets picked up without a full page
      // reload. renderNav() alone (not showPage again) once the rescan lands, so this only rebuilds
      // the nav grid, not the iframe's src — but only if EXT is still open when the fetch resolves.
      if (action === 'ext') {
        showPage('ext');
        ExtNav.load(NAV).then(function () { if (currentPage === 'ext') renderNav(); });
        return;
      }
      if (action in PAGER)       { wpnPage = wpnState().page + PAGER[action]; forwardWpn(); return; }
      if (action in MAP_ACTIONS) { mapSend(MAP_ACTIONS[action]); return; }
      if (action in MASTER_ARMS_ACTIONS) {
        sendCommand('master-arms.set', { on: MASTER_ARMS_ACTIONS[action] }).catch(function () {});
        return;
      }
      if (action in COMBAT_MODE_ACTIONS) {
        sendCommand('combat-mode.set', { group: COMBAT_MODE_ACTIONS[action] }).catch(function () {});
        return;
      }
      if (action === 'tgp-manual-toggle') {
        sendCommand('tgp.manual-toggle').catch(function () {});
        return;
      }
      if (action in TGP_VIEW_ACTIONS) {
        sendCommand('tgp.view.set', { on: TGP_VIEW_ACTIONS[action] }).catch(function () {});
        return;
      }
      if (action in TGP_IR_ACTIONS) {
        sendCommand('tgp.ir.set', { on: TGP_IR_ACTIONS[action] }).catch(function () {});
        return;
      }
      if (action === 'tgp-mark-steerpoint') {
        sendCommand('tgp.mark-steerpoint').catch(function () {});
        return;
      }
      if (action === 'tgp-point-track') {
        sendCommand('tgp.point-track').catch(function () {});
        return;
      }
      if (action === 'tgp-manual-reset') {
        sendCommand('tgp.manual-reset').catch(function () {});
        return;
      }
      if (has(action)) showPage(action);
    }

    function renderNav() {
      // See pendingNavHoldClear's own comment — always kill any hold/repeat timer still pending
      // from the grid this is about to wipe, whatever caused this render.
      if (pendingNavHoldClear) { pendingNavHoldClear(); pendingNavHoldClear = null; }
      const mode = NAV_LAYOUT[currentPage] || 'edge';
      grid.className = 'nav-grid ' + mode;
      grid.dataset.page = currentPage;   // lets f35.css special-case a page's labels (see TGT)
      grid.toggleAttribute('data-ext', ExtNav.isExtensionPage(currentPage));   // any extension page, same reason
      grid.textContent = '';
      // Size the OSB columns (f35.css --osb-label/--osb-right) before anything below measures a
      // label: upright labels take a narrower column, and the right one exists only when used.
      const items = itemsFor(currentPage);
      el.classList.toggle('osb-v', mode === 'edge' && !half &&
                          (!!UPRIGHT_LABELS[currentPage] || ExtNav.isExtensionPage(currentPage)));
      el.classList.toggle('osb-r', mode === 'edge' &&
                          items.some(function (item, i) { return (item.cell || cellOf(i)).col === 2; }));
      items.forEach(function (item, i) {
        // An item may name its own cell (WPN's NEXT sits top-right); otherwise it takes the
        // index's. NAV items never carry placement — nav-model.test.js enforces that — so this
        // only ever fires for items this layout built itself.
        const cell = item.cell || cellOf(i);
        if (mode === 'edge' && cell.row > ROWS) {
          console.warn('[f35] ' + currentPage + '[' + i + '] "' + item.label +
                       '" falls outside the ' + ROWS + '-row grid — not placed');
          return;
        }
        const wired = canDo(item.action);
        const b = document.createElement('button');
        b.className   = 'nav-item' + (wired ? '' : ' pending')
                       + (item.mark ? ' on' : '');   // e.g. NAV.bdf/NAV.pal lighting the live one
        b.textContent = item.label;
        b.dataset.action = item.action;   // markFollow finds FLW by this
        if (mode === 'edge') {
          b.style.gridRow    = String(cell.row);
          b.style.gridColumn = cell.col === 2 ? '3' : '1';   // the L / R OSB columns; 2 is the page window
        }
        if (wired && item.action in COMBAT_MODE_ACTIONS) {
          // Press-and-HOLD resets combat mode to ALL (see the COMBAT_MODE_ACTIONS comment above) —
          // a real pointerdown/pointerup pair exists here (unlike soiAct-driven presses elsewhere),
          // so a client-only timer is enough; no server plumbing needed for this on-screen button.
          let holdTimer = null, holdFired = false;
          const clearHold = trackHold(function () { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } });
          b.addEventListener('pointerdown', function () {
            holdFired = false;
            pendingNavHoldClear = clearHold;
            holdTimer = setTimeout(function () {
              holdFired = true;
              sendCommand('combat-mode.set', { group: 'all' }).catch(function () {});
            }, COMBAT_MODE_HOLD_MS);
          });
          b.addEventListener('pointerup', clearHold);
          b.addEventListener('pointercancel', clearHold);
          b.addEventListener('pointerleave', clearHold);
          b.addEventListener('click', function () { if (!holdFired) dispatch(item.action); });
        } else if (wired && item.action === 'wpt-prev') {
          // Press-and-HOLD resets the active route to its first waypoint instead of stepping back
          // one — same shape as the combat-mode hold above, mirroring Keybinds.cs's PollTapHold
          // pair on the physical PC keybind (map-waypoint-prev). waypoint-reset (map.js) is a
          // route-only reset that no-ops with no active route.
          let holdTimer = null, holdFired = false;
          const clearHold = trackHold(function () { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } });
          b.addEventListener('pointerdown', function () {
            holdFired = false;
            pendingNavHoldClear = clearHold;
            holdTimer = setTimeout(function () {
              holdFired = true;
              mapSend('waypoint-reset');
            }, COMBAT_MODE_HOLD_MS);
          });
          b.addEventListener('pointerup', clearHold);
          b.addEventListener('pointercancel', clearHold);
          b.addEventListener('pointerleave', clearHold);
          b.addEventListener('click', function () { if (!holdFired) dispatch(item.action); });
        } else if (wired && item.action === 'slew') {
          // Tap arms the map (MAP_ACTIONS.slew); press-and-HOLD opens the grid keypad instead —
          // same shape as the wpt-prev hold above.
          let holdTimer = null, holdFired = false;
          const clearHold = trackHold(function () { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } });
          b.addEventListener('pointerdown', function () {
            holdFired = false;
            pendingNavHoldClear = clearHold;
            holdTimer = setTimeout(function () {
              holdFired = true;
              mapSend('slew-keypad');
            }, COMBAT_MODE_HOLD_MS);
          });
          b.addEventListener('pointerup', clearHold);
          b.addEventListener('pointercancel', clearHold);
          b.addEventListener('pointerleave', clearHold);
          b.addEventListener('click', function () { if (!holdFired) dispatch(item.action); });
        } else if (wired && item.action in TGP_ZOOM_ACTIONS) {
          // Discrete magnification LEVELS (tgp.zoom.step, TgpManualControl.StepZoom) — one jump
          // per press. Holding repeats the step at a fixed interval (typematic — once
          // immediately, then repeat after an initial delay) until released, so the plain
          // dispatch() click fallback below is skipped entirely — dispatch('tgp-zoom-in') would
          // be a harmless no-op anyway (not in any of its recognized dictionaries, and
          // has('tgp-zoom-in') is false), but there is no reason to fire it on top of the tap
          // step pointerdown already sends.
          const dir = TGP_ZOOM_ACTIONS[item.action];
          let repeatTimer = null;
          const stepZoom = function () { sendCommand('tgp.zoom.step', { index: dir }).catch(function () {}); };
          const stop = trackHold(function () { clearTimeout(repeatTimer); repeatTimer = null; });
          b.addEventListener('pointerdown', function () {
            pendingNavHoldClear = stop;
            stepZoom();
            repeatTimer = setTimeout(function repeat() {
              stepZoom();
              repeatTimer = setTimeout(repeat, TGP_ZOOM_STEP_REPEAT_MS);
            }, TGP_ZOOM_STEP_INITIAL_DELAY_MS);
          });
          b.addEventListener('pointerup', stop);
          b.addEventListener('pointercancel', stop);
          b.addEventListener('pointerleave', stop);
          // A click with no pointer behind it (detail 0: SOI Nav Select's .click(), keyboard
          // activation) had no pointerdown to step, so it steps once here.
          b.addEventListener('click', function (e) { if (e.detail === 0) stepZoom(); });
        } else if (wired) {
          b.addEventListener('click', function () { dispatch(item.action); });
        } else {
          b.disabled = true;
        }
        grid.appendChild(b);
      });
      fitOsb();
      if (currentPage === 'wpn') { addWeaponHits(); markMasterArms(); markCombatMode(); placeWpnDecorators(); }
      if (currentPage === 'tgp') {
        markTgpManual(); markTgpView(); markTgpImg();
        placeWpnDecorator('tgp-view-wtv', 'tgp-view-stv', 'VIEW');
        placeWpnDecorator('tgp-ir-off', 'tgp-ir-on', 'IMG');
        placeWpnDecorator('tgp-zoom-in', 'tgp-zoom-out', 'ZOOM');
      }
      // ZOOM between Z+/Z- and ROUTE between R+/R- — same decorator, MAP's twin of WPN's
      // MASTER/MODE. Found by data-action, so the 2-column overflow (cellOf) needs no
      // special-casing here — the decorator just measures wherever the two buttons actually landed.
      if (currentPage === 'map') { placeWpnDecorator('zin', 'zout', 'ZOOM'); placeWpnDecorator('rt-next', 'rt-prev', 'ROUTE'); placeWpnDecorator('wpt-next', 'wpt-prev', WaypointsStore.getActiveRoute() ? 'WYPT' : 'STRP'); }
      // RANGE between R+/R- — RDR/HSD's twin.
      if (currentPage === 'rdr' || currentPage === 'hsd') placeWpnDecorator('rng-out', 'rng-in', 'RANGE');
      markFollow();   // the labels were just rebuilt; re-apply the state to the new FLW
      markGrid();     // ...and the state to the new GRID
      markRwrList();  // ...and to RWR's new LIST
      markSlew();     // ...and to the new SLEW
      // A decorator wider than its labels widens the column, which moves the labels it sits
      // between, so everything measured off them is placed again.
      if (fitOsb()) api.resized();
      // The grid was just rebuilt, so an SOI cursor mark on one of its items is gone — let the shell
      // re-apply it if this is the focused portal (the F-35 twin of mfd.js's post-rebuild renderSoiCursor).
      if (onNavRendered) onNavRendered(api);
    }

    // Sizes a horizontal-label page's OSB columns (f35.css --osb-w) to its widest label or
    // decorator, so the page window gets everything else. Measured rather than counted because a
    // decorator's word is in a smaller face than the labels. Returns whether the width changed.
    function fitOsb() {
      if (!grid.classList.contains('edge') || el.classList.contains('osb-v')) return false;
      let w = 0;
      grid.querySelectorAll('.nav-item, .wpn-decor').forEach(function (n) {
        w = Math.max(w, n.scrollWidth, n.offsetWidth);
      });
      const next = w ? Math.ceil(w) + 4 + 'px' : '';
      if (el.style.getPropertyValue('--osb-w') === next) return false;
      el.style.setProperty('--osb-w', next);
      return true;
    }

    function showPage(name) {
      if (!has(name)) return;
      currentPage = name;
      wpnNavKey = '';   // entering any page redraws the grid; don't let a stale key suppress it
      if (name === 'doc') docView = 'index';   // fresh portal always opens on DOC's own index
      frame.classList.toggle('full-bleed', !!FULL_BLEED[name]);
      // A page with no content of its own (MAIN) blanks the frame rather than hiding it: the
      // iframe's background is the glass colour, so what shows through is the label grid on black.
      LayoutPages.navigateFrame(frame, F35_PAGES[name] || (ExtNav.isExtensionPage(name) ? '/ext/' + name : 'about:blank'));
      forwardToPage();
      renderNav();   // forwardToPage reruns on the frame's load
    }

    frame.addEventListener('load', forwardToPage);

    const api = {
      el: el,
      cell: cell,
      showPage: showPage,
      onSlice: onSlice,
      isMapWin: isMapWin,
      setFollow: setFollow,
      setGrid: setGrid,
      setSlew: setSlew,
      setRwrList: setRwrList,
      setDocView: setDocView,
      setGrips: setGrips,
      // For the SOI cursor: the page this portal shows (to tell a navigating SELECT from an
      // in-place one) and its enabled nav labels, in reading order, as the cursor's targets.
      page: function () { return currentPage; },
      // This portal's frame window regardless of what page it's showing — unlike cursorWin() below,
      // not gated to PAD_CURSOR_PAGES. Used to identify which portal a page-originated message
      // (e.source) came from.
      frameWin: function () { return frameWin(); },
      navItems: function () { return [].slice.call(grid.querySelectorAll('.nav-item:not([disabled])')); },
      // docs/page-cursor.md — this portal's frame window, but only while it's showing a page with its
      // own PAD cursor (null otherwise), so the glass-level cursor forwarding can't target a page
      // with nothing listening for it.
      cursorWin: function () { return PAD_CURSOR_PAGES[currentPage] ? frameWin() : null; },
      // Rebuilds just the label grid — unlike showPage, doesn't touch frame.src, so it can't
      // reload (and so lose pan/zoom on) an already-showing MAP. The glass's
      // own 'storage' listener uses this to pick up an active route appearing/disappearing live.
      refreshNav: renderNav,
      setHalf: function (on) {
        if (half === on) return;
        half = on;
        if (currentPage) renderNav();
      },
      // The portal's box, or its labels' width (fitOsb), just changed. The OSB columns are refitted
      // first, since everything below is measured off where the labels now sit. WPN cares twice:
      // its rects come from the box, and its orientation IS the box's shape — a quarter is
      // portrait, a half may not be. The decorators re-centre between their labels. Every other
      // page reflows itself with CSS; the map notices via its own resize handling, and must not be
      // re-entered here — that would reload the iframe and throw away the zoom and pan the pilot set.
      resized: function () {
        fitOsb();
        if (currentPage === 'wpn') { forwardOrientation(); forwardWpnLayout(); placeWpnDecorators(); }
        if (currentPage === 'map') { placeWpnDecorator('zin', 'zout', 'ZOOM'); placeWpnDecorator('rt-next', 'rt-prev', 'ROUTE'); placeWpnDecorator('wpt-next', 'wpt-prev', WaypointsStore.getActiveRoute() ? 'WYPT' : 'STRP'); }
        if (currentPage === 'rdr' || currentPage === 'hsd') placeWpnDecorator('rng-out', 'rng-in', 'RANGE');
        if (currentPage === 'tgp') {
          placeWpnDecorator('tgp-view-wtv', 'tgp-view-stv', 'VIEW');
          placeWpnDecorator('tgp-ir-off', 'tgp-ir-on', 'IMG');
          placeWpnDecorator('tgp-zoom-in', 'tgp-zoom-out', 'ZOOM');
        }
      },
      // Same reasoning as renderNav()'s own pendingNavHoldClear check — a merge can remove this
      // portal (and the button under a still-active hold) without pointerup/cancel/leave ever
      // firing on it, same as a re-render can.
      destroy: function () {
        // A portal merge/removal destroys its iframe (and any live MJPEG connection) outright, so
        // it's logged when that happens to a TGP portal specifically, distinct from tgp.js's own
        // pagehide log this triggers.
        if (currentPage === 'tgp') console.info('[NOXMFD TGP] F-35 portal destroyed while showing TGP.');
        if (pendingNavHoldClear) { pendingNavHoldClear(); pendingNavHoldClear = null; }
        el.remove();
      },
    };
    return api;
  }

  // ── The glass ────────────────────────────────────────────────────────────────────────
  // The F-35's panoramic display is one wide sheet carrying four side-by-side portals, each an
  // independent MFD — not a 2x2 grid. Four slots, and a portal fills one or two of them, so any
  // two ADJACENT portals may merge. Which arrangements that allows, and
  // which grips each portal gets, is f35-glass's rule (and f35-glass.test.js pins it): five
  // layouts, no triples, and every merge reachable from either side.
  //
  // A merge is a pair and nothing wider. The one way to a single screen is the leftmost portal's
  // full grip, which covers the whole glass and remembers the arrangement it covered.
  //
  // A MAP portal always mounts its own map alongside the stream the tap is already running, full
  // or not. The bezel pays the same in split mode.
  //
  // Each portal heads a column of the glass, and its column may hold a second MFD under it: the
  // lower pane (`low`), a portal of its own in every way but one: it has no cell, since it is always
  // as wide as the column. Merging, full and restore act on whole columns; the column's grips sit
  // at its foot, in the lower pane when there is one.
  function cells() { return portals.map(function (p) { return p.cell; }); }
  // Every MFD on the glass: the portals left to right, then the lower panes left to right. The SOI's
  // surface numbers are this order, so bringing up a lower pane renumbers no portal.
  function livePortals() {
    return portals.concat(portals.map(function (p) { return p.low; }).filter(Boolean));
  }

  // Rebuild every portal's grips from the arrangement, and let each know its box moved. Called
  // after anything that changes the glass — a merge, a split, full or restore.
  function refreshGlass() {
    const cs = cells();
    // Every span is applied before any portal measures: a portal's width depends on its
    // neighbours' flex-grow, so measuring mid-loop places decorators against a stale layout.
    portals.forEach(function (p, i) {
      const grips = F35Glass.gripsFor(cs, i);
      applySpan(p);
      p.setGrips(p.low ? [] : grips);
      if (p.low) p.low.setGrips(grips);
      syncTab(p);
    });
    livePortals().forEach(function (p) { p.resized(); });
    // The glass just changed shape — a portal was added or destroyed. Tell the server the new
    // surface count (SOI cycles portals), and re-apply the ring/cursor: a destroyed portal may have
    // held focus, and a merge shifts indices until the server's clamped target arrives.
    reportPanes();
    renderSoiRing();
    renderSoiCursor();
    renderPin();
  }

  // A portal and its column, not yet on the glass. `c` is its cell, with the page of its lower pane
  // as `low` when it has one (captureArrangement).
  function makeColumn(c) {
    const p = makePortal(onGrip, onNavRendered);
    p.col = document.createElement('div');
    p.col.className = 'portal-col';
    p.col.appendChild(p.el);
    p.low = null;
    p.lowPage = 'main';   // what the lower pane opens on: the page it last showed
    p.tab = makeTab(p);
    p.col.appendChild(p.tab);
    setCell(p, c);
    applySpan(p);
    return p;
  }
  function destroyColumn(p) {
    if (p.low) p.low.destroy();
    p.destroy();
    p.col.remove();
  }
  // Flex-grow tracks the span, so a merged portal's column takes exactly the two slots it owns and
  // its neighbours keep theirs.
  function applySpan(p) { p.col.style.flexGrow = String(p.cell.span); }

  // ── Lower pane ──
  function openLow(p, page) {
    const low = makePortal(onGrip, onNavRendered);
    low.setHalf(true);
    p.low = low;
    p.col.insertBefore(low.el, p.tab);
    p.setHalf(true);
    low.showPage(pageOrMain(page));
  }
  function closeLow(p) {
    p.lowPage = p.low.page();
    p.low.destroy();
    p.low = null;
    p.setHalf(false);
  }
  // The tab at the column's foot: brings the lower pane up, and collapses it again.
  function makeTab(p) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'low-tab';
    b.innerHTML = '<svg viewBox="0 0 80 30" aria-hidden="true"><path d="M1 30 15 1H65L79 30"/>' +
                  '<polygon points="32,21 40,9 48,21"/></svg>';
    b.addEventListener('click', function () {
      if (p.low) closeLow(p); else openLow(p, p.lowPage);
      refreshGlass();
    });
    return b;
  }
  function syncTab(p) {
    p.col.classList.toggle('split', !!p.low);
    p.tab.title = p.low ? 'Collapse the lower pane' : 'Bring up a lower pane';
    p.tab.setAttribute('aria-label', p.tab.title);
    p.tab.setAttribute('aria-expanded', p.low ? 'true' : 'false');
  }

  function addPortal(at) {
    const p = makeColumn({ span: 1 });
    portals.splice(at, 0, p);
    portalsEl.insertBefore(p.col, portalsEl.children[at] || null);
    p.showPage('main');   // every portal opens on the menu, as the bezel's landing page does
    return p;
  }

  // A portal's cell object is held by the portal, so it is rewritten in place rather than replaced.
  // `low` stays out of it: p.low is the live answer, and captureArrangement adds its page.
  function setCell(p, c) {
    Object.keys(p.cell).forEach(function (k) { delete p.cell[k]; });
    Object.assign(p.cell, c);
    delete p.cell.low;
  }

  // A grip was pressed. The survivor is left alone — it keeps its page and everything on it, and
  // just changes width, its lower pane with it. An absorbed portal is destroyed with its lower pane,
  // taking their iframes and any map stream along, and comes back fresh on MAIN — except after full,
  // whose restore brings each one back on the pages it had.
  function onGrip(portal, action) {
    const i = portals.findIndex(function (p) { return p === portal || p.low === portal; });
    if (i < 0) return;
    portal = portals[i];   // a lower pane's grips are its column's

    if (action === 'full') {
      const here = captureArrangement();
      const next = F35Glass.full(here.cells, i);
      if (!next) return;
      next[0].was.pages = here.pages;
      portals.forEach(function (p) { if (p !== portal) destroyColumn(p); });
      portals = [portal];
      setCell(portal, next[0]);
    } else if (action === 'restore') {
      const back = F35Glass.restore(cells());
      if (!back) return;
      const pages = (portal.cell.was && portal.cell.was.pages) || [];
      // Inserted around the survivor rather than rebuilding the row: moving its iframe in the DOM
      // would reload it and drop the map's zoom and pan.
      portals = back.cells.map(function (c, k) {
        if (k === back.survivor) { setCell(portal, c); return portal; }
        const p = makeColumn(c);
        portalsEl.insertBefore(p.col, k < back.survivor ? portal.col : null);
        p.showPage(pageOrMain(pages[k]));
        if (c.low) openLow(p, c.low);
        return p;
      });
    } else if (action === 'split') {
      const next = F35Glass.split(cells(), i);
      if (!next) return;
      portal.cell.span = 1;
      delete portal.cell.ate;
      addPortal(next.survivor === i ? i + 1 : i);   // the newcomer takes the slot that was eaten
    } else {
      const side = action === 'merge-left' ? 'left' : 'right';
      if (!F35Glass.merge(cells(), i, side)) return;   // the rule refused; leave the glass alone
      const victim = portals[side === 'left' ? i - 1 : i + 1];
      destroyColumn(victim);
      portals.splice(portals.indexOf(victim), 1);
      portal.cell.span = 2;
      portal.cell.ate  = side;
    }
    refreshGlass();
  }

  function buildGlass() {
    portalsEl.textContent = '';
    portals = [];
    for (let i = 0; i < F35Glass.SLOTS; i++) addPortal(i);
    refreshGlass();
  }

  // ── SOI (sensor of interest) ───────────────────────────────────────────────────────────
  // Focus is a SURFACE (docs/keybinds-page.md): on the F-35, a surface is one portal. The server
  // cycles the glass's live portals; this shell rings the focused one and walks a cursor over its
  // nav labels — the F-35 twin of the bezel's per-key cursor, over `.nav-item` divs since the glass
  // has no physical keys. soiPane is the focused portal's index (-1 = this glass isn't the SOI);
  // soiCursor indexes that portal's nav items.
  let soiPane = -1, soiCursor = -1, myCid = '';

  // Report the live surface count so the server cycles portals, not documents. Needs the cid, which
  // the tap supplies (soi-cid); until then this no-ops and the soi-cid handler re-invokes it.
  function reportPanes() {
    if (!myCid) return;
    sendCommand('soi.panes', { cid: myCid, n: livePortals().length }).catch(function () {});
    reportSoiPage();   // myCid may have just arrived after focus was already established (reconnect)
  }

  function focusedPortal() { return livePortals()[soiPane] || null; }

  // Ring the focused portal (a class on its box; f35.css draws it). Out of range — a merge just
  // removed it, before the server's clamped target lands — rings nothing, which is the safe default.
  //
  // The manual TGP camera (docs/tgp-manual-control.md's PAD Cursor consolidation plan) is a native
  // target, not a portal — soiPane never matches it, so focusedPortal() naturally returns null and
  // this rings nothing while the camera itself holds focus, with no special case needed. A real
  // TGP portal is its own separate, independently focusable ring member, so the ring must never
  // light up a TGP-showing portal just because the camera — a different ring member — holds focus.
  // The in-cockpit "SOI" tag (TgpNativeOverlay.SyncCrosshair) is the tell when the camera itself
  // holds focus.
  function renderSoiRing() {
    const fp = focusedPortal();
    livePortals().forEach(function (p) { p.el.classList.toggle('soi', p === fp); });
  }

  // Report which page the SOI-focused portal is showing (docs/tgp-manual-control.md's PAD Cursor
  // consolidation plan) — see mfd.js's twin for the full reasoning. Harmless no-op if this glass
  // isn't the SOI.
  function reportSoiPage() {
    const fp = focusedPortal();
    if (!fp || !myCid) return;
    sendCommand('soi.page', { cid: myCid, n: soiPane, wname: fp.page() || '' }).catch(function () {});
  }

  // Paint the cursor on the focused portal's cursored nav item, clearing any elsewhere. Clamped, so
  // a page change that shortened the list keeps it in range; re-run after any nav rebuild.
  function renderSoiCursor() {
    livePortals().forEach(function (p) {
      [].slice.call(p.el.querySelectorAll('.nav-item.cursor')).forEach(function (b) { b.classList.remove('cursor'); });
    });
    const fp = focusedPortal();
    if (!fp || soiCursor < 0) return;
    const items = fp.navItems();
    if (!items.length) { soiCursor = -1; return; }
    if (soiCursor >= items.length) soiCursor = items.length - 1;
    items[soiCursor].classList.add('cursor');
  }
  function setSoiCursor(i) { soiCursor = i; renderSoiCursor(); }

  // Focus moved (or cleared). A different portal drops the cursor — the destination reveals it fresh
  // on the next NAV, like a first focus.
  function onSoiFocus(m) {
    const prev = soiPane;
    soiPane = m.focused ? (typeof m.pane === 'number' ? m.pane : 0) : -1;
    if (soiPane !== prev) soiCursor = -1;
    renderSoiRing();
    renderSoiCursor();
    syncCursorFocus();
    reportSoiPage();   // newly (or still) focused — tell the server what page this portal shows
  }

  // A SOI key press, applied to the focused portal. SELECT clicks the cursored label through its own
  // wiring; a press that navigates the portal to a new page drops the cursor (as the bezel does),
  // one that stays put (paging, a map control) keeps it. NAV walks the portal's items, first press
  // revealing the cursor from the end it came from.
  function onSoiAct(act) {
    const fp = focusedPortal();
    if (!fp) return;
    const items = fp.navItems();
    if (!items.length) { setSoiCursor(-1); return; }

    if (act === 'select') {
      if (soiCursor >= 0 && soiCursor < items.length) {
        const before = fp.page();
        items[soiCursor].click();
        if (fp.page() !== before) setSoiCursor(-1); else renderSoiCursor();
      }
      return;
    }
    const dir = act === 'up' ? -1 : 1;
    if (soiCursor < 0) setSoiCursor(dir > 0 ? 0 : items.length - 1);
    else setSoiCursor(((soiCursor + dir) % items.length + items.length) % items.length);
  }

  // A focused portal just rebuilt its nav grid (page change, WPN paging) — re-apply the cursor mark,
  // and tell the server if this changed what page the SOI-focused portal shows (docs/tgp-manual-
  // control.md's PAD Cursor consolidation plan).
  function onNavRendered(p) {
    renderPin();   // the portal may have changed page, onto or off the pinned arrangement
    if (p !== focusedPortal()) return;
    renderSoiCursor();
    syncCursorFocus();   // the focused portal may have paged onto/off MAP under it
    reportSoiPage();
  }

  // ── PAD cursor forwarding (docs/page-cursor.md, docs/map-cursor.md) ───────────────────
  // Twin of the bezel's syncCursorFocus: tell the portal that just lost eligibility to drop its
  // cursor, and the one that just gained it (focused AND showing a PAD_CURSOR_PAGES page — MAP,
  // TGT, HUD, RDR) to show one. null-safe no-op when the answer didn't change.
  let cursorFocusTarget = null;
  function focusedCursorWindow() {
    const fp = focusedPortal();
    return fp ? fp.cursorWin() : null;
  }
  function syncCursorFocus() {
    const target = focusedCursorWindow();
    if (target === cursorFocusTarget) return;
    if (cursorFocusTarget) cursorFocusTarget.postMessage({ mfd: true, action: 'cursor-focus', on: false }, '*');
    if (target) target.postMessage({ mfd: true, action: 'cursor-focus', on: true }, '*');
    cursorFocusTarget = target;
  }

  window.addEventListener('message', function (e) {
    const m = e.data;
    if (!m || m.mfd !== true || typeof m.type !== 'string') return;

    // 'follow' belongs to whichever map sent it, so it routes by source rather than coming from
    // the canonical tap — with a map per portal, each follows independently. The bezel routes it
    // the same way and for the same reason.
    if (m.type === 'follow') {
      livePortals().forEach(function (p) { if (p.isMapWin(e.source)) p.setFollow(!!m.on); });
      return;
    }

    // 'grid' routes the same way, for the same reason.
    if (m.type === 'grid') {
      livePortals().forEach(function (p) { if (p.isMapWin(e.source)) p.setGrid(!!m.on); });
      return;
    }

    // 'slew' (TGP SLEW armed state, issue #103) routes the same way.
    if (m.type === 'slew') {
      livePortals().forEach(function (p) { if (p.isMapWin(e.source)) p.setSlew(!!m.on); });
      return;
    }

    // 'rwr-list' (whether that RWR shows its missile list) routes the same way.
    if (m.type === 'rwr-list') {
      livePortals().forEach(function (p) { if (p.frameWin() === e.source) p.setRwrList(!!m.on); });
      return;
    }

    // 'wpt-routes-request' — a freshly-loaded portal catching up on the navigation library (docs/hud-
    // waypoint-indicator.md perf fix) — comes from the portal's own iframe, not the tap, same
    // reasoning as 'follow'/'grid' above.
    if (m.type === 'wpt-routes-request') {
      if (e.source) e.source.postMessage({ mfd: true, type: 'wpt-routes', data: WaypointsStore.load() }, '*');
      return;
    }

    // 'doc-view' (issue #82 follow-up) — DOC's own index-vs-image view state, page-internal UI
    // state with no game-telemetry equivalent. Same routes-by-source reasoning as 'follow'/'grid'
    // above: DOC can be open in more than one portal at once, each tracked independently.
    if (m.type === 'doc-view') {
      livePortals().forEach(function (p) { if (p.frameWin() === e.source) p.setDocView(m.view); });
      return;
    }

    // 'lyt-act' — the LYT page's requests — routes by source too: LYT is whichever portal opened it.
    if (m.type === 'lyt-act') {
      livePortals().forEach(function (p) { if (p.page() === 'lyt' && p.frameWin() === e.source) onLytAct(p, m); });
      return;
    }

    // Telemetry comes only from the tap. A portal's own map streams too, and its duplicate posts
    // are ignored here — otherwise two out-of-phase feeds would drive the same page. This is the
    // bezel's canonical-source guard, for the same reason.
    if (e.source !== mapTap.contentWindow) return;

    // SOI control messages from the tap — not telemetry slices, so handle and return before caching.
    if (m.type === 'soi-cid') { myCid = m.cid || ''; reportPanes(); masterScreen.onCid(myCid); return; }
    if (m.type === 'master-mode-push') { masterScreen.onState(m.data); return; }
    if (m.type === 'screens-push')     { masterScreen.onScreens(m.data); return; }
    if (m.type === 'soi')     { onSoiFocus(m); return; }
    if (m.type === 'soi-act') { onSoiAct(m.act); return; }
    if (m.type === 'cursor') {
      const w = focusedCursorWindow();
      if (w) w.postMessage({ mfd: true, action: 'cursor', x: m.x || 0, y: m.y || 0 }, '*');
      return;
    }
    if (m.type === 'cursor-select') {
      const w = focusedCursorWindow();
      if (w) w.postMessage({ mfd: true, action: 'cursor-select' }, '*');
      return;
    }
    if (m.type === 'cursor-held') {
      // docs/page-cursor.md — TGT/RDR's Select tap-vs-hold arbitration lives entirely in this
      // held state (pad-cursor.js's setSelectHeld), not the plain edge-driven cursor-select above;
      // MAP/HUD have no onHold registered and simply ignore it. Missing this meant those two pages'
      // Select never fired ANY outcome under this layout, not just the wrong one.
      const w = focusedCursorWindow();
      if (w) w.postMessage({ mfd: true, action: 'cursor-held', held: !!m.held }, '*');
      return;
    }
    // Layout 1-5 (issue #90) — the layout is the glass's business, not the focused portal's.
    if (m.type === 'map-act' && loadSlotAct(m.act)) return;
    if (m.type === 'map-act') {
      // Same wire action the bezel forwards (toggle-follow/zoom-in/zoom-out/tgt-next/tgt-prev/
      // tgt-datalink/tgt-stale, docs/tgt-keybind-nav.md) — no MAP_ACTIONS translation needed since
      // the server already sends those exact strings.
      const w = focusedCursorWindow();
      if (w) w.postMessage({ mfd: true, action: m.act }, '*');
      return;
    }

    if (m.type === 'themes-push') ThemeLive.apply(window, m.data && m.data.css);

    slices[m.type] = m;   // cache every slice: the screen that wants it may not be up yet
    livePortals().forEach(function (p) { p.onSlice(m.type); });

    // The master strip isn't a portal, so it has no PAGE_FEEDS entry; the slices it shows are
    // handed to it straight from here. status → the connection line; avn → the flags and the
    // THRL/FUEL gauges; adi/mis → the flight-data, mission-clock and nuclear/funds readouts.
    if (m.type === 'status') updateStripStatus(m);
    else if (m.type === 'avn') { updateStripFlags(m); updateStripGauges(m); }
    else if (m.type === 'adi') paintAdiReadouts();
    else if (m.type === 'mis') { paintMisClocks(); paintMisStatus(); }
    else if (m.type === 'loadout') { paintWpnModes(); paintWeapon(); }
  });
  // The map tap may have received what the server sends only on connect (battle damage, master
  // modes) before the listener above existed — ask for it now. If the tap isn't listening yet, its
  // own first copy arrives after this point instead.
  mapTap.contentWindow.postMessage({ mfd: true, action: 'held-request' }, '*');

  // WPN's rects and the label decorators are derived from the portal's box, so they go stale when it
  // changes. The bezel recomputes from its separators for the same reason; every page's content
  // lays itself out with CSS.
  function relayoutAll() { livePortals().forEach(function (p) { p.resized(); }); }
  // The OSB columns are measured off the labels, so they need the real face, not its fallback.
  document.fonts.ready.then(relayoutAll);
  window.addEventListener('resize', relayoutAll);
  orientMq.addEventListener('change', relayoutAll);

  // MAP's route and context-navigation controls derive from the shared navigation library. The
  // plugin is the single source of truth (docs/steer-points.md) — this shell document loads its own
  // copy of waypoints-store.js (f35.html), which listens for the SSE-pushed 'wpt-options-push' and
  // fires this event on any change, from any page, any device (a squadmate's shared route or steer
  // point is applied directly plugin-side, Squad.HandleData, and shows up as a pendingShared entry
  // the same way — WPT's own ACCEPT/REJECT is what turns it into a real item). refreshNav
  // (not showPage) so it can't reload — and so can't lose the pan/zoom of — a MAP portal that's
  // already showing.
  //
  // Also pushes the route data into the same slices/onSlice relay every other feed uses — each
  // portal picks it up through the normal PAGE_FEEDS mechanism (map/wpt both list 'wpt-routes'
  // above), including automatic catch-up on a freshly loaded portal via forwardToPage(), the same
  // as every other slice.
  window.addEventListener('wptroutes:changed', function () {
    slices['wpt-routes'] = { mfd: true, type: 'wpt-routes', data: WaypointsStore.load() };
    livePortals().forEach(function (p) {
      p.onSlice('wpt-routes');
      if (p.page() === 'map') p.refreshNav();
    });
  });

  // ── Master strip ───────────────────────────────────────────────────────────────────────
  // Fixed chrome across the top (docs/layouts.md). It holds no page and no NAV, so it isn't a
  // portal — the status/avn/mapinfo slices reach it from the message pump above, and the URLs come
  // from the server once (the same /config the bezel's MAIN reads). The flags and the THRL gauge
  // reuse avn-status-policy and avn-throttle-policy, so the GEAR-down-is-red rule and the MIL/AB
  // split stay in one place each, shared with the SYS and ENG pages.
  const stripEl      = document.querySelector('.master-strip');
  const stripFlags   = [].slice.call(document.querySelectorAll('.ms-flag[data-kind]'));
  const stripStatus  = document.getElementById('ms-status');
  const stripName    = document.getElementById('ms-name');
  const stripThr  = gauge('ms-thr', 'thr');
  const stripFuel = gauge('ms-fuel', 'fuel');
  const stripRpm  = gauge('ms-rpm', 'rpm');
  const stripHeat = gauge('ms-heat', 'heat');
  let stripHeatColor = null;

  // Click-to-toggle — data-kind already names the avn.toggle group 1:1 (gear, radar,
  // guns, eng, assist, nvg, lights, turret), so the click handler needs no mapping table. Fire-and-
  // forget: the next 'avn' telemetry frame repaints the tile via updateStripFlags below, same as
  // every other live-state indicator on this strip.
  stripFlags.forEach(function (el) {
    el.classList.add('pad-hoverable');
    el.addEventListener('click', function () {
      sendCommand('avn.toggle', { group: el.dataset.kind }).catch(function () {});
    });
  });

  function gauge(id, kind) {
    return { el: document.getElementById(id),
             fill: document.getElementById(id + '-fill'),
             num: document.getElementById(id + '-num'),
             kind: kind,
             sig: null };   // last-written {na,fill,text,state} signature — see setGauge below
  }

  // FUEL's warning levels, as AVN calls them (avn.js paintAvnBars: cautionAt 0.25, criticalAt
  // 0.10). They live at that call site rather than in a policy module, so they are repeated here
  // rather than imported — the two must agree, or the strip and the page it summarises would
  // disagree about the same tank.
  const FUEL_CAUTION  = 0.25;
  const FUEL_CRITICAL = 0.10;
  // The URLs type in only once BOTH the loading bar has finished and /config has landed — whichever
  // is last. maybeRevealUrls checks both flags so the order of the two async events doesn't matter.
  let bootDone = false, urlsLoaded = false;

  // The 8 tiles rewrite className every 'avn' message regardless of whether gear/radar/guns/
  // ignition actually flipped since the last one — the common case, since these are discrete states
  // that typically hold for many seconds (docs/web-efficiency-audit.md finding 03). stripFlags is a
  // fixed array queried once at module load and never rebuilt, so unlike the classic shell's WPN/TGP
  // nav labels there's no page-entry/teardown case to force past this guard.
  let stripFlagsKey = null;
  function updateStripFlags(m) {
    const key = stripFlags.map(function (el) { return !!m[el.dataset.field]; }).join('|');
    if (key === stripFlagsKey) return;
    stripFlagsKey = key;
    stripFlags.forEach(function (el) {
      const active = !!m[el.dataset.field];
      el.classList.remove('on', 'off', 'gear-down');
      el.classList.add(AvnStatusPolicy.tileClass(el.dataset.kind, active));
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  // THRL + FUEL, off the same 'avn' slice as the flags — fuel and throttle were already in it, so
  // the gauges cost no telemetry. Both values are 0..1, and < 0 means the airframe has no such
  // system (or there is no data yet).
  //
  // THRL's rule is AvnThrottlePolicy, shared with the AVN page: the MIL/AB split, the readout
  // string ('60%' / 'MIL' / the rescaled reheat %), and the zone all come from there, so the strip
  // can't drift from the gauge it is summarising.
  //
  // The fill's MIL/AB split is AVN's too, but it needs no measuring here: AVN sizes that gradient
  // in px because its boundary must stay pinned to a fraction of the tube while the fill grows past
  // it, and it remeasures every paint. The tube is a container query instead, so CSS resolves the
  // same fraction on its own — see .ms-gauge.ab-capable in f35.css.
  function updateStripGauges(m) {
    const t = AvnThrottlePolicy.throttleReadout(m.throttle, m.hasAb, m.abStart);
    // Where the fill turns from green to red. The CSS pins the boundary to a fraction of the tube
    // (see .ms-gauge.ab-capable), so it stays put while the fill grows past it — as on AVN.
    setGauge(stripThr, t.na, t.fill, t.text,
             (t.boundary !== null ? ' ab-capable' : '') + (t.zone === 'ab' ? ' ab-active' : ''),
             t.boundary);

    percentGauge(stripFuel, m.fuel, function (v) {
      return v <= FUEL_CRITICAL ? ' critical' : v <= FUEL_CAUTION ? ' caution' : '';
    });

    // RPM and HEAT carry no caution/critical zones, as on AVN: low RPM at idle is normal, and
    // HEAT's warning is its colour — the game's own IR-gauge colour, computed plugin-side.
    percentGauge(stripRpm, m.rpm);
    percentGauge(stripHeat, m.heat);
    if (m.heatColor !== stripHeatColor) {
      stripHeatColor = m.heatColor;
      stripHeat.fill.style.backgroundColor = m.heatColor || '';
    }
  }
  // A plain 0..1 gauge read as a whole percent; a missing or negative value is no data (na).
  // stateOf(v), when given, adds the warning class for the clamped value.
  function percentGauge(g, value, stateOf) {
    const na = typeof value !== 'number' || value < 0;
    const v  = na ? 0 : Math.max(0, Math.min(1, value));
    setGauge(g, na, v, Math.round(v * 100) + '%', stateOf ? stateOf(v) : '');
  }

  // `kind` is 'thr', 'fuel', 'rpm' or 'heat' and is written back every time: the tube's styling
  // keys off it (only FUEL is segmented), and this assigns className wholesale rather than toggling
  // each state off.
  // Skips all three writes (plus the AB-boundary custom property, thr only) when nothing in the
  // signature moved since the last call — thr/fuel are continuously-varying analog values, but the
  // actual writes are already quantized (a rounded % width, whole-percent text), so most 10 Hz ticks
  // land on an unchanged rendered value regardless (docs/web-efficiency-audit.md finding 03). The
  // signature is built from that same rounded width string, not the raw `fill` float — two raw
  // values that round to an identical width would otherwise still produce different signatures and
  // defeat the guard on exactly the ticks it exists to catch.
  function setGauge(g, na, fill, text, state, boundary) {
    const widthPct = (fill * 100).toFixed(1) + '%';
    const sig = na + '|' + widthPct + '|' + text + '|' + state + '|' + boundary;
    if (sig === g.sig) return;
    g.sig = sig;
    if (boundary !== undefined && boundary !== null) g.el.style.setProperty('--ab-start', boundary);
    g.el.className = 'ms-gauge ' + g.kind + (na ? ' na' : state);
    g.fill.style.width = widthPct;
    g.num.textContent = na ? '--' : text;
  }
  function updateStripStatus(m) {
    stripStatus.className = 'ms-status ' + m.cls;
    stripStatus.textContent = m.text;
  }

  function setStripUrls(cfg) {
    // Only the name URL, the one address worth bookmarking since it survives an IP change.
    // Localhost stands in when there is none (LAN access off), so the strip always shows a URL.
    // Shown without its scheme: a browser fills in http:// on its own, and the brand block is narrow.
    stripName.textContent =
      ((cfg && (cfg.nameUrl || cfg.localhost)) || 'http://localhost:5005').replace(/^https?:\/\//, '');
    urlsLoaded = true;
    maybeRevealUrls();
  }
  function loadStripUrls() {
    fetch('/config', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('config'); return r.json(); })
      .then(setStripUrls)
      // Fall back to the default localhost URL (as the bezel MAIN does) so the reveal still fires.
      .catch(function () { setStripUrls({ localhost: 'http://localhost:5005' }); });
  }

  // Boot loader: a LOADING… bar filling 0→100% over ~1s, then the URLs type in. The fill-bar and
  // typewriter mechanics are shared with mfd.js's runBootLoading/typewriterUrls via
  // src/web/shell/boot-reveal.js. The strip starts in .booting from the HTML so nothing flashes
  // before the bar; this only drives the fill and lifts .booting at 100%.
  function runStripBoot() {
    const fill = document.getElementById('ms-bar-fill');
    if (!stripEl || !fill) return;
    BootReveal.runBootFill(fill, function () {
      stripEl.classList.remove('booting');   // reveal the connection block
      bootDone = true;
      maybeRevealUrls();
    });
  }

  function maybeRevealUrls() {
    if (bootDone && urlsLoaded) typeStripUrls();
  }

  // Type the URL lines out. Runs once, when /config lands — BootReveal.typewriterReveal's
  // supersede-guard is a no-op here since this is only ever called once.
  function typeStripUrls() {
    const lines = [].slice.call(document.querySelectorAll('.ms-url'))
      .filter(function (el) { return el.textContent; });
    BootReveal.typewriterReveal(lines);
  }

  // SAVE/LOAD LAYOUT keyboard + modal wiring is shared with mfd.js via
  // src/web/shell/layout-keydown.js — only captureLayoutState/applyLayoutState (this shell's
  // own state shape, below) stay here. Declared here (ahead of its own captureLayoutState/
  // applyLayoutState definitions further down, which are hoisted function declarations so the
  // reference is fine) because the MENU wiring just below needs these as values.
  // SOI include/exclude checkboxes (issue #58) — one per MFD on the glass, in livePortals() order,
  // the same numbers soi.panes reports. Declared here for the same hoisting reason as
  // captureLayoutState/applyLayoutState above.
  function soiSurfaces() {
    const names = [], lower = [];
    portals.forEach(function (p, i) {
      names.push('portal ' + (i + 1));
      if (p.low) lower.push('portal ' + (i + 1) + ' lower');
    });
    const all = names.concat(lower);
    return { cid: myCid, labels: all.map(function (n) { return 'Include ' + n + ' in SOI'; }),
             names: all.map(function (n) { return n.toUpperCase(); }) };
  }

  const { openSaveLayoutModal, openLoadLayoutModal, loadSlotAct, loadById, handleLayoutKeydown, wireLayoutKeydown } =
    LayoutKeydown.makeLayoutKeydownHandlers('f35', captureLayoutState, applyLayoutState, soiSurfaces);

  // ── LYT ──────────────────────────────────────────────────────────────────────────────
  // The LYT page (F35_PAGES.lyt, /lyt?f35) in a portal asks this shell for what only it can do. The
  // F-35 card is this document, so picking it sends that portal back to MAIN, as CLASSIC's card does
  // on the bezel; CLASSIC is the bezel shell at /. LOAD rebuilds the whole glass, LYT portal included.
  //
  // Remembering the choice lets a fresh load honor it (docs/layouts.md, Stage 3); the head guard in
  // each shell's HTML reads it and redirects before paint. Guarded — localStorage throws in some
  // private-mode browsers, and a failed write just means the choice isn't sticky.
  function setLayout(name) { try { localStorage.setItem('layout', name); } catch (e) {} }
  function onLytAct(portal, m) {
    if (m.act === 'f35') { setLayout('f35'); portal.showPage('main'); }
    else if (m.act === 'classic') { setLayout('classic'); location.href = '/' + location.search; }
    else if (m.act === 'load' && typeof m.id === 'string') loadById(m.id);
    else if (m.act === 'rename-screen') masterScreen.rename(m.name);
  }

  // ── MENU ───────────────────────────────────────────────────────────────────────────────
  // The strip's dropdown (f35.html #ms-menu) opens and light-dismisses natively; an item closes it
  // once pressed.
  const stripMenu = document.getElementById('ms-menu');
  stripMenu.addEventListener('click', function (e) { if (e.target.closest('.ms-menu-item')) stripMenu.hidePopover(); });
  // SAVE, LOAD, PIN and SWAP are each on the strip twice: in MENU and in the LAYOUT CONTROLS widget.
  function layoutBtns(name) { return [document.getElementById('ms-' + name), document.getElementById('ms-w-' + name)]; }
  function onLayoutBtns(btns, fn) { btns.forEach(function (b) { b.addEventListener('click', fn); }); }
  onLayoutBtns(layoutBtns('save'), openSaveLayoutModal);
  onLayoutBtns(layoutBtns('load'), openLoadLayoutModal);

  // ── PIN / SWAP ─────────────────────────────────────────────────────────────────────────
  // CLASSIC's PIN/SWAP keys (mfd.js), for the glass: PIN pins the whole arrangement (LayoutPin),
  // SWAP jumps to it and back. swapPartner is the arrangement SWAP left for the pin; it is tied to
  // the current pin, so re-pinning or unpinning drops it.
  // ponytail: re-applying an arrangement reloads each portal's page, so per-page scroll and list
  // paging reset; keeping them would mean snapshotting each portal's own state too.
  let pinnedLayout = null, swapPartner = null;
  const pinBtns  = layoutBtns('pin');
  const swapBtns = layoutBtns('swap');

  function setPin(arr) {
    pinnedLayout = arr;
    swapPartner = null;
    renderPin();
  }

  // PIN is lit while the glass matches the pin (CLASSIC's PINNED chip). SWAP has nothing to do with
  // no pin.
  function renderPin() {
    const on = pinnedLayout !== null && LayoutPin.sameArrangement(captureArrangement(), pinnedLayout);
    pinBtns.forEach(function (b) {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    swapBtns.forEach(function (b) { b.disabled = pinnedLayout === null; });
  }

  onLayoutBtns(pinBtns, function () {
    const here = captureArrangement();
    if (!LayoutPin.pinnable(here)) return;
    setPin(pinnedLayout && LayoutPin.sameArrangement(here, pinnedLayout) ? null : here);
  });

  onLayoutBtns(swapBtns, function () {
    const step = LayoutPin.swapStep(captureArrangement(), pinnedLayout, swapPartner);
    if (!step) return;
    swapPartner = step.partner;
    applyArrangement(step.to);
    renderPin();
  });

  // ── Fullscreen ─────────────────────────────────────────────────────────────────────────
  // Same toggle as the bezel's top-key icon (mfd.js toggleFullscreen) — this shell has no bezel key
  // bank to carry it, so it gets its own item in the strip's MENU.
  document.getElementById('ms-fll').addEventListener('click', function () {
    const d = document, el = d.documentElement;
    if (!d.fullscreenElement && !d.webkitFullscreenElement) {
      (el.requestFullscreen || el.webkitRequestFullscreen || function () {}).call(el);
    } else {
      (d.exitFullscreen || d.webkitExitFullscreen || function () {}).call(d);
    }
  });

  // ── Screen wake-lock (docs/screen-wake-lock.md) ───────────────────────────────────────────
  // Same shared controller the bezel shell's WAKE key uses (shell/wake-lock.js) — this shell's
  // .nav-item.on already gives a master-strip button the amber engaged treatment, so no new CSS
  // state is needed here the way the bezel key needed one.
  (function () {
    const wakeButton = document.getElementById('ms-wake');
    const wakeError = document.getElementById('ms-wake-error');
    let wakeErrorTimer = null;
    const wakeController = WakeLock.createBrowserController({
      onState: function (state) {
        wakeButton.classList.toggle('on', state.enabled);
        wakeButton.setAttribute('aria-pressed', state.enabled ? 'true' : 'false');
        wakeButton.title = state.enabled ? 'Allow screen sleep' : 'Keep screen awake';
      },
      onError: function (error) {
        console.error('Wake lock failed:', error);
        wakeError.textContent = 'WAKE LOCK FAILED';
        wakeError.hidden = false;
        if (wakeErrorTimer !== null) clearTimeout(wakeErrorTimer);
        wakeErrorTimer = setTimeout(function () { wakeError.hidden = true; wakeErrorTimer = null; }, 5000);
      },
    });
    wakeButton.addEventListener('click', function () { wakeController.toggle(); });
    wakeController.start();
  })();

  // ── Strip widgets (docs/f35-strip-widgets.md) ────────────────────────────────────────────
  // F35Strip.SLOTS slots sit between the fixed brand block and the fixed button group; the
  // arrangement is one widget id (or null) per slot. Every widget element exists once, from
  // f35.html or the readout groups below, and stays alive out of a slot — detached, still fed by
  // the updaters above — so putting one back costs nothing and it shows the latest state at once.
  // The slots travel in each saved layout and in this window's session state (captureLayoutState).
  const widgetsEl  = document.getElementById('ms-widgets');
  const editBtn    = document.getElementById('ms-edit');
  // FLIGHT DATA, CLOCKS and NUCLEAR / FUNDS: one widget each, a row of label-over-value readouts.
  const readoutEls = {};
  [['flight', F35Strip.FLIGHT], ['clocks', F35Strip.CLOCKS], ['nuclear', F35Strip.NUCLEAR]].forEach(function (group) {
    const box = document.createElement('div');
    box.className = 'ms-readouts';
    box.dataset.widget = group[0];
    group[1].forEach(function (id) {
      const el = document.createElement('div');
      el.className = 'ms-readout';
      el.innerHTML = '<span class="ms-readout-label"></span><span class="ms-readout-value"></span>';
      box.appendChild(el);
      readoutEls[id] = el;
    });
    widgetsEl.appendChild(box);
  });
  // MASTER MODES: five buttons in the avionics flags' style, the slot's number where a flag has its
  // glyph. Unlike WPN MODES' switches each mode is its own button: stepping through them would load
  // every layout on the way.
  const modesEl = document.createElement('div');
  modesEl.className = 'ms-flags';
  modesEl.dataset.widget = 'modes';
  const modeEls = F35Strip.modeButtons(null).map(function (_, i) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ms-flag ms-mode-btn pad-hoverable';
    b.innerHTML = '<span class="ms-flag-label"></span><span class="ms-flag-lamp"></span><span class="ms-mode-num">' + (i + 1) + '</span>';
    b.addEventListener('click', function () { sendCommand('master-mode.load', { index: i + 1 }).catch(function () {}); });
    modesEl.appendChild(b);
    return b;
  });
  widgetsEl.appendChild(modesEl);
  const widgetEls = {};
  [].forEach.call(widgetsEl.querySelectorAll('[data-widget]'), function (el) { widgetEls[el.dataset.widget] = el; });

  // Each slot holds its widget plus edit mode's two controls: + (empty slot) and X (filled slot).
  // CSS shows whichever applies only while editing.
  const slotEls = [];
  for (let i = 0; i < F35Strip.SLOTS; i++) {
    const slot = document.createElement('div');
    slot.className = 'ms-slot';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'ms-slot-add';
    add.textContent = '+';
    add.setAttribute('aria-label', 'Add widget to slot ' + (i + 1));
    add.addEventListener('click', function () { openAddWidget(i); });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'ms-slot-clear';
    clear.textContent = '✕';
    clear.setAttribute('aria-label', 'Remove widget from slot ' + (i + 1));
    clear.addEventListener('click', function () { setStrip(F35Strip.clear(stripSlots, i)); });
    slot.append(add, clear);
    slotEls.push(slot);
  }

  let stripSlots = F35Strip.DEFAULT;
  let stripEditing = false;

  function setStrip(slots) {
    stripSlots = slots;
    renderStrip();
  }
  // The first call also detaches the widgets f35.html declared loose in #ms-widgets.
  function renderStrip() {
    widgetsEl.textContent = '';
    slotEls.forEach(function (slot, i) {
      const id = stripSlots[i];
      [].forEach.call(slot.querySelectorAll(':scope > [data-widget]'), function (el) { el.remove(); });
      const el = id && widgetEls[id];
      if (id && !el) console.warn('f35 strip: no element for widget', id);
      if (el) slot.appendChild(el);
      slot.classList.toggle('filled', !!el);
      widgetsEl.appendChild(slot);
    });
    paintAdiReadouts();
    paintMisClocks();
    paintMisStatus();
    paintClock();
  }

  // A readout group off the strip isn't formatted at all ('adi' arrives every telemetry frame);
  // renderStrip repaints it from the cached slice when it comes back.
  function paintReadout(id, r) {
    const el = readoutEls[id];
    if (!r) return;
    const label = el.firstChild, value = el.lastChild;
    if (label.textContent !== r.label) label.textContent = r.label;
    if (value.textContent !== r.value) value.textContent = r.value;
  }
  function paintAdiReadouts() {
    if (!widgetEls.flight.isConnected) return;
    const m = slices.adi;
    const units = AdiMath.units(!!(m && m.metric));
    F35Strip.FLIGHT.forEach(function (id) { paintReadout(id, F35Strip.readout(id, m, units, WptRoute.formatBearing)); });
  }
  function paintMisClocks() {
    if (!widgetEls.clocks.isConnected) return;
    paintReadout('mis-time', F35Strip.misClock('mis-time', slices.mis));
    paintReadout('mis-dur', F35Strip.misClock('mis-dur', slices.mis));
  }
  function paintMisStatus() {
    if (!widgetEls.nuclear.isConnected) return;
    F35Strip.NUCLEAR.forEach(function (id) { paintReadout(id, F35Strip.misStatus(id, slices.mis, BdfFunds.fmtFunds)); });
  }
  function paintClock() {
    if (widgetEls.clocks.isConnected) paintReadout('clock', F35Strip.localClock(new Date()));
  }
  setInterval(paintClock, 1000);

  // WPN MODES: the state is read off the cached 'loadout' slice, the same one WPN's ARM/SAFE and
  // A/A/A/G marks use, so a press only sends the command and the next frame lights the result.
  // Painted off the strip too (unlike the readouts): it is two class flips, and only on a change.
  const wpnSwitches = [document.getElementById('ms-master'), document.getElementById('ms-mode')];
  let wpnModesKey = null;
  function wpnStates() {
    const l = slices.loadout;
    return { master: l && l.masterArmsOn === false ? 'safe' : 'arm', mode: (l && l.combatMode) || 'all' };
  }
  function paintWpnModes() {
    const s = wpnStates();
    const key = s.master + '|' + s.mode;
    if (key === wpnModesKey) return;
    wpnModesKey = key;
    wpnSwitches.forEach(function (b) {
      const cur = s[b.dataset.switch];
      [].forEach.call(b.querySelectorAll('.ms-seg'), function (seg) {
        seg.classList.toggle('on', seg.dataset.state === cur);
        if (seg.dataset.state === cur) b.setAttribute('aria-label', b.firstElementChild.textContent + ' ' + seg.textContent);
      });
    });
  }
  wpnSwitches[0].addEventListener('click', function () {
    sendCommand('master-arms.set', { on: F35Strip.nextState('master', wpnStates().master) === 'arm' }).catch(function () {});
  });
  wpnSwitches[1].addEventListener('click', function () {
    sendCommand('combat-mode.set', { group: F35Strip.nextState('mode', wpnStates().mode) }).catch(function () {});
  });
  paintWpnModes();

  // The selected weapon (F35Strip.selectedAmmo), repainted only when its name or rounds change —
  // 'loadout' arrives every telemetry frame but a weapon's count moves only on a shot or a switch.
  const weaponEl = document.getElementById('ms-weapon');
  const weaponName = document.getElementById('ms-weapon-name');
  const weaponBar = document.getElementById('ms-weapon-bar');
  const weaponCount = document.getElementById('ms-weapon-count');
  let weaponKey = null;
  function paintWeapon() {
    const w = F35Strip.selectedAmmo(slices.loadout);
    const key = w ? w.name + '|' + w.a + '|' + w.f : '';
    if (key === weaponKey) return;
    weaponKey = key;
    weaponEl.classList.toggle('empty', !!(w && w.empty));
    weaponName.textContent = w ? w.name : '--';
    weaponCount.innerHTML = w && w.f > 0 ? '<b>' + w.a + '</b> / ' + w.f : '';
    weaponBar.className = 'ms-weapon-bar ' + (w ? w.bar : 'none');
    weaponBar.textContent = '';
    if (w && w.bar === 'pips') {
      for (let j = 0; j < w.f; j++) {
        const pip = document.createElement('span');
        if (j < w.a) pip.className = 'on';
        weaponBar.appendChild(pip);
      }
    } else if (w && w.bar === 'fill') {
      const fill = document.createElement('span');
      fill.style.width = Math.min(100, w.a / w.f * 100) + '%';
      weaponBar.appendChild(fill);
    }
  }
  paintWeapon();

  // From the same state as the LYT page's cards, so it lights whatever pressed the mode. Sent only on
  // connect and on a change, so there is nothing to skip while the widget is off the strip.
  function paintMasterModes() {
    const msg = slices['master-mode-state'];
    F35Strip.modeButtons(msg && msg.state).forEach(function (m, i) {
      const b = modeEls[i], name = m.name || 'EMPTY';
      b.firstChild.textContent = name;
      b.title = name;
      b.disabled = !m.name;
      b.classList.toggle('on', m.on);
      b.setAttribute('aria-pressed', String(m.on));
      b.setAttribute('aria-label', 'Master mode ' + (i + 1) + ': ' + name);
    });
  }
  paintMasterModes();

  // In edit mode a widget is inert: the capture listener runs before the flags' avn.toggle and stops
  // the event reaching it. The slot's own + and X pass through.
  widgetsEl.addEventListener('click', function (e) {
    if (!stripEditing || e.target.closest('.ms-slot-add, .ms-slot-clear')) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  editBtn.addEventListener('click', function () {
    stripEditing = !stripEditing;
    stripEl.classList.toggle('editing', stripEditing);
    editBtn.classList.toggle('on', stripEditing);
    editBtn.setAttribute('aria-pressed', stripEditing ? 'true' : 'false');
  });

  // The catalog in the shared layout modal; a pick fills slot i.
  function openAddWidget(i) {
    const list = document.createElement('div');
    list.className = 'layout-modal-body ms-add-list';
    const avail = F35Strip.available(stripSlots);
    if (!avail.length) list.textContent = 'Every widget is already on the strip.';
    avail.forEach(function (w) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'layout-modal-btn';
      b.textContent = w.label;
      b.addEventListener('click', function () {
        LayoutModal.close();
        setStrip(F35Strip.place(stripSlots, i, w.id));
      });
      list.appendChild(b);
    });
    LayoutModal.open('ADD WIDGET', list);
  }

  // ── SAVE/LOAD LAYOUT — the browser-side keys and the strip's MENU items. ──
  // SAVE stores the glass's current arrangement (F35Glass cells + each portal's page) under a name;
  // LOAD opens a picker of every saved F-35 layout and applies the one clicked. Storage is
  // server-side (LayoutStore.cs), so a layout saved here shows up on every other connected browser
  // (including the bezel shell, which keeps its own list — see mfd.js's twin of this block —
  // filtered by `shell` so a browser is never offered an arrangement it can't apply).
  // The cells and every portal's page — what PIN pins and SWAP restores. A portal with a lower pane
  // carries that pane's page on its cell, as `low`. Cells are copied: a portal's own cell object
  // changes under a later merge or split.
  function captureArrangement() {
    return { cells: portals.map(function (p) { return Object.assign({}, p.cell, p.low ? { low: p.low.page() } : {}); }),
             pages: portals.map(function (p) { return p.page(); }) };
  }

  // The pin rides along, so a single SWAP after LOAD (or a reload) jumps straight back to it.
  function captureLayoutState() {
    return Object.assign(captureArrangement(), { strip: stripSlots.slice(), pinnedLayout: pinnedLayout });
  }

  function applyLayoutState(state) {
    // A layout saved before the strip was editable carries no strip and leaves it as it is.
    const strip = F35Strip.normalize(state && state.strip);
    if (strip) setStrip(strip);
    applyArrangement(state);
    // Portals the layout keeps out of the SOI rotation (the LYT page's edit dialog writes `soi`, one
    // entry per portal); a layout without one leaves the current membership alone. Sent after the
    // rebuild so it follows the new portal count's soi.panes report.
    if (state && Array.isArray(state.soi)) {
      state.soi.forEach(function (on, pane) {
        sendCommand('soi.include', { cid: myCid, n: pane, on: on !== false }).catch(function () {});
      });
    }
    setPin(LayoutPin.pinFromState(state));
  }

  // Rebuilds the glass directly from a saved arrangement, rather than replaying merge/split
  // actions to reach it — buildGlass()'s own addPortal always starts a portal at span 1, so this
  // is a small variant of it that seeds each portal's cell from the saved spec up front.
  function applyArrangement(state) {
    const cs = state && state.cells;
    if (!cs || !F35Glass.valid(cs)) {
      buildGlass();
    } else {
      portalsEl.textContent = '';
      portals = cs.map(function (c) {
        const p = makeColumn(c);
        portalsEl.appendChild(p.col);
        return p;
      });
      const pages = state.pages || [];
      portals.forEach(function (p, i) {
        p.showPage(pageOrMain(pages[i]));
        if (cs[i].low) openLow(p, cs[i].low);
      });
      refreshGlass();
    }
  }

  window.addEventListener('keydown', handleLayoutKeydown);
  wireLayoutKeydown(mapTap);

  loadStripUrls();
  runStripBoot();
  renderStrip();
  // Extension nav discovery (docs/extensions-api.md) — fetches /ext-manifest and merges installed
  // extensions into NAV.ext / NAV[<id>]. At boot only the session restore below waits on it; also
  // re-run every time EXT is clicked (dispatch's 'ext' case) to pick up an extension that
  // registered after this tab loaded.
  const extNavLoaded = ExtNav.load(NAV);
  // The leader's TGT/TD and SQD/STAT switches (td-nav.js) — rides the relayed 'sqd-state' push and
  // keeps them in sync with live squad leadership.
  TdNav.start(NAV, function () {
    livePortals().forEach(function (p) { if (TdNav.PAGES.indexOf(p.page()) !== -1) p.refreshNav(); });
  });
  // Each window keeps its own glass and strip across a reload, and a new window starts from the
  // defaults: sessionStorage is per tab and survives a reload but not a close. Written once on
  // pagehide (which a reload and a hard reload both fire) rather than on every change. Guarded
  // like setLayout: storage throws in some private-mode browsers.
  const SESSION_KEY = 'f35-session';
  window.addEventListener('pagehide', function () {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(captureLayoutState())); } catch (e) {}
  });
  let sessionState = null;
  try { sessionState = JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch (e) {}
  // A restored portal on an extension page needs the manifest first, or has() rejects the page.
  const sessionRestored = extNavLoaded.catch(function () {}).then(function () { if (sessionState) applyLayoutState(sessionState); });
  // Master Mode (docs/master-mode.md): this screen's name, and its layout in the active mode.
  const masterScreen = MasterScreen.start({
    view: 'f35',
    loadById: loadById,
    ready: sessionRestored,
    onChange: function (msg) {
      slices[msg.type] = msg;
      paintMasterModes();
      livePortals().forEach(function (p) { p.onSlice(msg.type); });
    },
  });
  if (!sessionState) buildGlass();
})();
