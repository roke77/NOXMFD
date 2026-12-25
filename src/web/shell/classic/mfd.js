const COUNTS = { 'keys-left': 6, 'keys-right': 6, 'keys-top': 5, 'keys-bottom': 5 };
function addSep(c) { const s = document.createElement('div'); s.className = 'sep'; c.appendChild(s); }
function addKey(c) { const b = document.createElement('button'); b.className = 'key'; b.type = 'button'; c.appendChild(b); }

// Ridge, key, ridge, key, … ridge — a separator both above the first key and below the last so keys sit centered.
for (const id in COUNTS) {
  const container = document.getElementById(id);
  addSep(container);
  for (let i = 0; i < COUNTS[id]; i++) {
    addKey(container);
    addSep(container);
  }
}

const keyBanks = {
  left:   document.querySelectorAll('#keys-left .key'),
  right:  document.querySelectorAll('#keys-right .key'),
  top:    document.querySelectorAll('#keys-top .key'),
  bottom: document.querySelectorAll('#keys-bottom .key'),
};
const leftKeys  = keyBanks.left;    // compatibility aliases for side-specific renderers
const rightKeys = keyBanks.right;
// placeOverlayLabel stamps this same bank+index string on the label it places, which is what lets
// the SOI cursor go from a physical key to the label riding on it.
['left', 'right', 'top', 'bottom'].forEach(function(side) {
  keyBanks[side].forEach(function(k, i) { k.dataset.pos = side + i; });
});
// Both banks are wired once at startup and excluded from clearKeyActions, so they survive page switches.
const layoutIcons = [
  { cls: 'ic-square', title: 'Full view',                        action: 'unsplit'   },
  { cls: 'ic-2x1',    title: 'Split top/bottom',                 action: 'split'     },   // H_SPLIT
  { cls: 'ic-1x2',    title: 'Split left/right',                 action: 'vsplit'    },   // V_SPLIT (50/50)
  { cls: 'ic-lr23',   title: 'Split left/right 2:1, wide left',  action: 'vwsplit'   },   // V_WIDE_SPLIT_L (2:1)
  { cls: 'ic-rl23',   title: 'Split left/right 2:1, wide right', action: 'vwsplit-r' },   // V_WIDE_SPLIT_R (2:1)
];
const functionIcons = [
  { cls: 'ic-hide-shell', title: 'Hide shell',         action: 'hide-shell' },
  { cls: 'ic-fullscreen', title: 'Fullscreen',         action: 'fll' },
  { cls: 'ic-wake',       title: 'Keep screen awake',  action: 'wake' },
  { cls: 'ic-pin',        title: 'Pin',                action: 'pin' },
  { cls: 'ic-swap',       title: 'Swap',               action: 'swap' },
];
function applyIconBank(bankName, icons) {
  icons.forEach(function(icon, i) {
    const key = keyBanks[bankName][i];
    if (!key) return;
    key.classList.add('icon');
    key.title = icon.title;
    if (icon.action) key.dataset.action = icon.action;
    const span = document.createElement('span');
    span.className = icon.cls;
    span.setAttribute('aria-hidden', 'true');
    key.appendChild(span);
  });
}
applyIconBank('top', functionIcons);
applyIconBank('bottom', layoutIcons);

// Remember the chosen layout so a fresh load honors it (docs/layouts.md). The head guard in each
// shell's HTML reads this value and redirects before paint. Guarded: localStorage throws in some
// private-mode browsers, and a failed write just means the choice isn't sticky.
function setLayout(name) { try { localStorage.setItem('layout', name); } catch (e) {} }
const overlayEl = document.getElementById('overlay');
const mapFrame  = document.querySelector('.screen > iframe[title="map"]');
const screenEl  = document.getElementById('screen');
const paneIframes = [document.getElementById('pane-top'), document.getElementById('pane-bot')];
const soiRingEl = document.getElementById('soi-ring');
const pageFrame = document.getElementById('page-frame');   // full-view host for the frame-hosted pages (WPN, TGT, TGP)
// Pages that render in #page-frame in full view (rather than as overlay renderers); showPage
// switches the frame's src as you move between them. This layout's full-view half of
// layout-pages.js — see PAGE_URL below for the split-pane half.
const FRAME_PAGES = LayoutPages.CLASSIC_FULL;
// Extension pages (docs/extensions-api.md) have no entry in FRAME_PAGES/PAGE_URL — their URL is
// always /ext/<id> (or ?bare for a split pane), computed generically instead of hand-authored
// per extension, which is the whole point of this surface. Every FRAME_PAGES[name] lookup that
// decides whether/where a page renders goes through this instead of the raw table.
function frameUrlFor(name) {
  return FRAME_PAGES[name] || (ExtNav.isExtensionPage(name) ? '/ext/' + name : undefined);
}
const infoBox   = document.getElementById('info-box');
const ibStatus  = document.getElementById('ib-status');
const connLostBanner = document.getElementById('conn-lost-banner');
// (TGP's panel/img + has-feed handling live in src/web/pages/tgp/, hosted in #page-frame.)
const sepEls      = document.querySelectorAll('#keys-left .sep');    // 0 = above key[0], i+1 = below key[i]
const sepElsRight = document.querySelectorAll('#keys-right .sep');   // same structure for the right column
// (No RWR element refs here — full-view RWR is hosted in #page-frame, src/web/pages/rwr/, which
//  owns the scope SVG. The shell keeps only rwrData + mwData + the forwarders below.)
// (No AVN element refs here — full-view AVN is hosted in #page-frame, src/web/pages/avn/, which
//  owns the silhouette/bars DOM. The shell keeps only avnData + the forwarders below.)
// (No WPN/CM overlay element refs here — full-view WPN is hosted in #page-frame, which owns
//  its own weapon rows + CM panel; see src/web/pages/wpn/.)

// ── Pages ─────────────────────────────────────────────────────────────────────────
// ── Navigation model ─────────────────────────────────────────────────────────────────
// The layout-independent { label, action } list per page lives in nav-model.js (loaded before this
// script) — see docs/layouts.md, "The seam". Everything below is the BEZEL layout renderer: how
// this particular shell places that model on physical keys. A second layout would consume the same
// NAV and bring its own placement.
const NAV = NavModel.NAV;

// ── Bezel layout renderer: full-view placement ───────────────────────────────────────
// NAV item i lands on left-column key i, overflowing onto the right bank once the left column's six
// keys are full. Uniform across every page, so placement is derived rather than declared here (see
// SPLIT_SLOTS for the split case, where it isn't derivable).
function fullViewSlot(i) { return i < 6 ? { bank: 'left', index: i } : { bank: 'right', index: i - 6 }; }

// Screens this layout puts on the glass beyond NAV's — the mirror of the F-35's own MAIN_EXTRAS. NAV
// is shared and pinned at MAIN's six items (nav-model.test.js), one per left-bank key, so a layout
// that wants more names them itself.
const BEZEL_EXTRAS = {
  // CFG, MD, RDR and SQD — the layout-owned MAIN items the six shared NAV items don't
  // cover. CFG opens the CFG group (HUD/KEY/LYT/SET/UI), landing on HUD by default
  // (mirrors MD's own sibling group below: action names whichever sibling is the landing page,
  // same as MD staying 'akf'); MD (Mission Data) folds AKF/MIS/OBJ/BDF/PAL together
  // — landing on AKF by default (issue #34 follow-up; the other four are a switch away via
  // NAV.akf/NAV.mis/NAV.obj/NAV.bdf/NAV.pal) rather than its own MAIN entry; SQD is squad
  // membership/invites (docs/squadron-transport.md). AFM is not here: it is one of the Avionics
  // hub's pages, reached from NAV.main's AVN (docs/adi-hsi-pages.md).
  // All are frame-hosted pages that get their MAIN back from NAV like every other, so none needs an
  // entry of its own here beyond this one.
  // No bank/index/mark here: MAIN_SPLIT_ITEMS is the only consumer, in both full
  // view and split, and it places by alphabetical order, not a fixed key.
  main: [
    { label: 'CFG', action: 'hud' },   // CFG's own MAIN-entry action — lands on HUD now
    { label: 'MD', action: 'akf' },
    { label: 'RDR', action: 'rdr' },   // → RDR radar page (docs/rdr-page.md)
    { label: 'SQD', action: 'sqd' },   // → SQD squad page (docs/squadron-transport.md)
    // DOC is NOT here — it's the 6th member of the AKF/MIS/OBJ/BDF/PAL switch (nav-model.js's
    // NAV.akf etc.), reached via MD like the other five, not its own MAIN entry.
    // EXT is NOT here — it's a real, shared NAV.main entry (docs/extensions-api.md), not a
    // layout-owned stub; a second entry here would render a duplicate "EXT" label.
  ],
};

// All twelve MAIN destinations, alphabetically — the single ordering both full view (showPage) and a
// split pane's paginated list (renderSplitLabels' 'main' branch) place from. Full view has room for
// all of them at once (six left-bank keys, six of the right bank); a split pane's budget is 6
// physical keys, too few — including HUD/KEY/LYT/BDF/PAL, which a split pane couldn't reach at all
// before (the right bank is the pane's own column there, not BEZEL_EXTRAS) — so MAIN becomes a
// paginated list there, the same idea as WPN's weapon list.
const MAIN_SPLIT_ITEMS = NAV.main.concat(BEZEL_EXTRAS.main)
  .slice()
  .sort(function (a, b) { return a.label.localeCompare(b.label); });

// action → NAV.map item, shared by every full-view/split MAP ordering below — each is just a list
// of actions mapped through this once, since full view's fixed 5-left/5-right split doesn't line up
// with NAV.map's own array order (same reasoning MAIN's full view diverges from NAV.main via
// MAIN_SPLIT_ITEMS).
const mapItemByAction = (function () {
  const byAction = {};
  NAV.map.forEach(function (item) { byAction[item.action] = item; });
  return byAction;
})();

// NAV.map's own order for split pagination — deliberately NOT NAV.map's own full-view order (same
// divergence MAIN_SPLIT_ITEMS has from full view's own MAIN placement). The order itself
// (SplitSlots.MAP_SPLIT_ORDER/MAP_SPLIT_ORDER_V/mapSplitOrder) lives in split-slots.js, tested there
// against NAV.map directly — see those constants' own comments for why split variants get different
// orders. Read live rather than cached: routes, steer points, active route, and orientation can all
// change without a reload, altering which controls and labels are meaningful.
function mapSplitItems() {
  const c = WaypointsStore.load();
  const hasActiveRoute = !!WaypointsStore.getActiveRoute();
  const hasSteerPoints = (c.steerPoints || []).length > 0;
  return SplitSlots.mapSplitOrder(splitVariant, c.routes.length > 0, hasActiveRoute, hasSteerPoints)
    .map(function (a) {
      const item = mapItemByAction[a];
      return !hasActiveRoute && SplitSlots.MAP_WAYPOINT_ACTIONS.has(a)
        ? Object.assign({}, item, { label: SplitSlots.mapActionLabel(a, item.label, hasActiveRoute) })
        : item;
    });
}

// MAP's full-view placement uses explicit left/right banks instead of the generic fullViewSlot
// sweep. The action lists (SplitSlots
// .MAP_FULL_LEFT/RIGHT) live in split-slots.js, shared with f35.js's own glass placement so the two
// layouts can't drift apart. Route cycling and the context navigation pair are filtered
// independently; the latter relabels to S+/S- when steer points are in control. WPT always stays.
const MAP_FULL_LEFT = SplitSlots.MAP_FULL_LEFT.map(function (a) { return mapItemByAction[a]; });
function mapFullRight(hasRoutes, hasActiveRoute, hasSteerPoints) {
  return SplitSlots.mapFullRight(hasRoutes, hasActiveRoute, hasSteerPoints).map(function (a) {
    const item = mapItemByAction[a];
    return !hasActiveRoute && SplitSlots.MAP_WAYPOINT_ACTIONS.has(a)
      ? Object.assign({}, item, { label: SplitSlots.mapActionLabel(a, item.label, hasActiveRoute) })
      : item;
  });
}

// Which pages draw an OPAQUE full-view overlay. MAIN paints a panel over the still-running map;
// every other page is transparent (its content is the map, or the #page-frame beneath).
const OPAQUE_PAGES = { main: true };
// Frame pages that own a live streaming/network resource of their own (issue #85) — the only ones
// that actually need #page-frame unloaded rather than just hidden when you leave them for a page
// it doesn't host (see showPage/applySplitMode). Every other frame page (WPT, TGT, AVN, ...) has
// no such resource, so leaving it loaded-but-hidden is both safe and cheaper — reusing it on
// return, same as showFramePage()'s own `src !== url` guard already relies on.
const STREAMING_FRAME_PAGES = { tgp: true, tgpcfg: true };
let currentPage = 'map';

// ── Split-screen state ──────────────────────────────────────────────────────────────
// When splitMode is on, the screen renders two stacked iframes (the panes) instead
// of the single map iframe + overlay panels. Each pane has its own currentPage;
// the shell still owns the bezel labels and dispatches clicks to the right pane.
// See docs/mfd-split-screen.md — Strategy A, implementation sequence steps 1-4.
let splitMode = false;
// Split orientation: 'h' = top/bottom (H_SPLIT), 'v' = left/right 50/50 (V_SPLIT),
// 'vw' = left/right 2:1, wide left (V_WIDE_SPLIT_L), 'vwr' = left/right 2:1, wide right
// (V_WIDE_SPLIT_R) — pane 0 (pane-top) is always the left pane; only its share of the width
// flips between 'vw' and 'vwr' (mfd.css). Drives the .split-<variant> CSS class and the bezel
// key mapping (SplitKeymap.paneKey), which treats every non-'h' variant identically — column
// ownership doesn't depend on which side is wider. Meaningful only while splitMode is on.
let splitVariant = 'h';
// [topPage, botPage], seeded with MAIN on entry; per-pane navigation updates this from MAIN's
// L0..L2 / R0..R2 keys.
let panePages = ['main', 'main'];
// Per-pane WPN pagination index. WPN's weapon list can exceed one split page; each pane
// scrolls independently via its PREV/NEXT bezel labels. Reset to 0 when a pane (re)enters
// WPN. The bare WPN page is a pure renderer — the shell slices the list here.
//
// A split pane shows at most 4 weapons (slots L1, L2, R1, R2). The top band's keys are
// reserved: L0 = MAIN/PREV back-button, R0 = NEXT (shown only when the loadout exceeds 4).
let paneWpnPage = [0, 0];
const WPN_SPLIT_MAX = ClassicPaging.WPN_SPLIT_MAX;

// ARM/SAFE/A-A/A-G (docs/radar-master-arms.md) in a split pane, and the pair-never-straddles-a-page
// rule that shapes the slot list, live in classic-paging.js alongside the rest of the pagination.
const buildWpnSplitPages = ClassicPaging.buildWpnSplitPages;

// Per-pane MAIN pagination index — MAIN_SPLIT_ITEMS paged across the pane's keys (mainPaneSlice).
// Reset to 0 when a pane (re)enters MAIN (paneNavigate), same as paneWpnPage for WPN.
let paneMainPage = [0, 0];

// Per-pane TGP pagination index — a plain 2-page toggle (renderSplitLabels' own 'tgp' branch),
// not a generic list-pagination scheme like MAIN/MAP/WPN above: TGP only ever has exactly 2 fixed
// sets of keys (never an open-ended list), so a bare 0/1 flip is all it needs. Reset to 0 when a
// pane (re)enters TGP, same as the others.
let paneTgpPage = [0, 0];

// Per-pane MAP pagination index — NAV.map paged across the pane's keys the same way MAIN's list
// is (mapNavPaneSlice), since NAV.map's 10 items exceed a split pane's 6-key budget. Reset to 0
// when a pane (re)enters MAP (paneNavigate).
let paneMapNavPage = [0, 0];

// Per-pane EXT pagination index — NAV.ext paged the same way MAIN/MAP's own lists are
// (extPaneSlice). NAV.ext grows by one item per installed extension (ext-nav.js) on top of its
// one-item static baseline, so a split pane's fixed 6-key budget is exceeded as soon as any
// extension is installed. Reset to 0 when a pane (re)enters EXT.
let paneExtPage = [0, 0];

// AKF/MIS/OBJ/BDF/PAL (the MD-hub switch, docs/doc-page.md) — one shared pagination index for all
// five page names, same idea as MAIN's own paneMainPage: NAV[page] runs to 6 items (the other four
// siblings plus DOC), past a split pane's 6-key budget once MAIN is counted too, so this group is
// paged exactly like MAIN/MAP rather than declaring SPLIT_SLOTS for it (that file's own comment).
// DOC itself is NOT here (its own follow-up, docs/doc-page.md): it's reached via this switch but,
// once open, shows its own small hand-placed nav (placeDocNavLabels/paneDocView below) rather than
// mirroring the whole switch back — same "hand-placed, not paginated" shape as TGP. Reset to 0
// whenever a pane (re)enters any one of these five pages (paneNavigate) — including switching from
// one sibling to another, so AKF -> MIS always reopens on that page's own first screen.
let paneMdPage = [0, 0];
const MD_GROUP_PAGES = { akf: true, mis: true, obj: true, bdf: true, pal: true };
// This pane's slice of NAV[page] (any MD_GROUP_PAGES member), with the page clamped in range —
// same shape as mainPaneSlice/mapNavPaneSlice above, just parameterized on which of the six pages
// is showing instead of a single fixed list.
function mdPaneSlice(page, idx) {
  const slice = ClassicPaging.mainPaneSlice(NAV[page], paneMdPage[idx]);
  paneMdPage[idx] = slice.pageIndex;
  return slice;
}

// classic-paging.js's pagedListCells is variant-parameterized (pure, no shell state) — this just
// supplies splitVariant, same wrapper shape as this file's own listPaneLayout/mapSplitItems.
function pagedListCells(paneIdx, listPage, slice, prevAction, nextAction) {
  return ClassicPaging.pagedListCells(splitVariant, paneIdx, listPage, slice, prevAction, nextAction);
}

// Latest connection status mirrored from the map iframe — kept so we can push the
// current value to a freshly-loaded pane iframe (its onload may fire AFTER the
// shell has already received and forwarded the last status broadcast).
let lastStatusCls  = 'disconnected';
let lastStatusText = '● DISCONNECTED';

// Disconnect banner (issue #79) — dismiss/re-arm state machine lives in shell/shared/conn-lost-
// banner.js (shared with f35.js); this shell only supplies the class toggle.
const connLostBannerCtrl = ConnLostBanner.createController({
  onShow: function () { connLostBanner.classList.add('show'); },
  onHide: function () { connLostBanner.classList.remove('show'); },
});
document.getElementById('conn-lost-dismiss').addEventListener('click', connLostBannerCtrl.dismiss);

// ── Bezel layout renderer: split placement ───────────────────────────────────────────
// The pane-local { side, slot } table for each split-capable page — index-aligned with NAV[page].
// Lives in its own module (split-slots.js) so it can be unit-checked in Node against NAV's shape;
// see that file's header for the full rationale and per-page notes.
const SPLIT_SLOTS = SplitSlots.SPLIT_SLOTS;

// URL for each iframe-served page — this layout's half of layout-pages.js, which keeps it beside
// the F-35's table so the two can't quietly diverge. paneNavigate rejects pages that resolve to
// 'about:blank', preserving the pane when a control or saved layout carries an unknown page id.
const PAGE_URL = LayoutPages.CLASSIC_SPLIT;
function paneUrl(page) { return PAGE_URL[page] || (ExtNav.isExtensionPage(page) ? '/ext/' + page + '?bare' : 'about:blank'); }

// Map a pane's pane-local (side, slot) label position to the physical bezel key {bank, index}
// for the current split orientation (see split-keymap.js). Used by every split-mode key placer.
function paneKey(paneIdx, side, slot) { return SplitKeymap.paneKey(splitVariant, paneIdx, side, slot); }

// Apply the split CSS classes: `.split` gates the shared split rules; `.split-<variant>` picks
// the orientation (h = top/bottom, v = left/right 50/50, vw = left/right 2:1).
function applySplitClasses() {
  screenEl.classList.toggle('split', splitMode);
  screenEl.classList.remove('split-h', 'split-v', 'split-vw', 'split-vwr');
  if (splitMode) screenEl.classList.add('split-' + splitVariant);
}

// Enter a split (seeding the top/left pane from the current full-view page, the other from MAIN),
// or — if already split — just switch orientation, keeping each pane's page + scroll state and
// only re-laying the container (CSS) and re-mapping the bezel labels to the new key columns.
function setSplit(variant) {
  splitVariant = variant;
  if (splitMode) {
    applySplitClasses();
    renderSplitLabels();            // key mapping is orientation-dependent
    renderIndicators();             // the arrangement changed → PINNED chip visibility follows
    // Re-forward list-page geometry so WPN panes re-lay-out for the new orientation (else they
    // keep the previous layout's row arrangement — e.g. H's 2-column grid in a V column).
    forwardWpnLayoutToPanes();
    positionSoiRing();              // the panes moved (axis flip / v↔vw); re-frame the focused one
    return;
  }
  splitMode = true;
  // paneUrl, not PAGE_URL: an extension page has no PAGE_URL entry but still renders in a pane.
  panePages = [paneUrl(currentPage) !== 'about:blank' ? currentPage : 'main', 'main'];
  applySplitMode();
}

function applySplitMode() {
  syncMapActivity();
  applySplitClasses();
  // The vertical-MAIN overlay style is full-view only (TGT / HUD / BDF / PAL); split entry doesn't
  // go through showPage, so drop it here or its label style would leak onto the split MAIN labels.
  // Restored on unsplit (showPage re-toggles it). TGT, HUD, BDF and PAL split into a pane like the
  // other frame pages (they get their upright pane MAIN via the per-label vlabel class instead);
  // LYT does not (not in PAGE_URL — it's a whole-document layout switch, not per-pane content), so
  // picking it from a pane collapses the split instead (mfdButton's pane branch).
  overlayEl.classList.remove('vmain');
  if (splitMode) {
    // Entering split leaves the full view behind. If it was showing a page that owns a live
    // resource of its own (TGP's MJPEG feed — issue #85), drop it here for the same reason exiting
    // split drops the panes below: hidden isn't unloaded, and that resource would otherwise keep
    // running invisibly. Scoped to STREAMING_FRAME_PAGES, same reasoning as showPage's own check —
    // every other frame page is safe and cheaper to leave loaded for when split exits again.
    unloadIfStreaming(currentPage);
    paneFollowOn = [false, false];   // fresh panes; follow restarts off, re-reported on load
    paneGridOn = [false, false];     // fresh panes; grid guessed off (its default), re-reported on load
    paneSlewOn = [false, false];     // fresh panes start disarmed
    paneIframes[0].src = paneUrl(panePages[0]);
    paneIframes[1].src = paneUrl(panePages[1]);
    syncLabelInset(paneIframes[0], panePages[0]);
    syncLabelInset(paneIframes[1], panePages[1]);
    renderSplitLabels();
    refreshFollowIndicator();
  } else {
    // Drop iframe sources so they stop holding resources while hidden.
    paneIframes[0].removeAttribute('src');
    paneIframes[1].removeAttribute('src');
    // Re-render the single-pane layout for whatever page was current before.
    showPage(currentPage);
    refreshFollowIndicator();        // prune any split-mode FOLLOW chip; single-mode recompute
  }
  // The surface count just changed (1 full view ↔ 2 split); tell the server so SOI cycles the right
  // surfaces, and re-place the ring, which now frames a pane instead of the whole recess (or back).
  reportPanes();
  positionSoiRing();
}

// Place per-pane labels for both panes' current pages. Each pane-local (side, slot) resolves to
// a physical key via paneKey, which depends on the split orientation: top/bottom (H) gives each
// pane both columns (pane 1 offset +3); left/right (V/VW) gives each pane its own column. Labels
// are tagged with data-pane so the click dispatcher knows which pane to update.
function isListPage(page) { return page === 'wpn'; }

// Physical keys for a paginated list page (WPN, MAIN) in split pane paneIdx, per orientation:
//   h    → MAIN at the pane's L0, the 4 rows at L1,L2 + 2 of R0-R2, NEXT at the remaining R slot.
//          WPN keeps its long-standing NEXT at R0 (top-right); every other list (MAIN's own)
//          puts NEXT at R2 (bottom-right) instead, so it doesn't read as if it were the way back.
//   v/vw → one column: MAIN at key 0 (top), the 4 rows at keys 1..4, NEXT at key 5 (bottom) —
//          same for every list page, so `page` only matters to the 'h' branch.
// Returns {bank,index} for main/next/each item, plus the per-item side class the page renders with.
function listPaneLayout(paneIdx, page) {
  return ClassicPaging.listPaneLayout(splitVariant, paneIdx, page);
}

// Place an overlay label on a physical key {bank,index} and tag it with the owning pane. Returns the
// label element so the caller can style it (e.g. the vertical MAIN for a TGT pane). `mark` lights it
// engaged amber, same as placeOverlayLabel's own param — used by WPN's ARM/SAFE/A-A/A-G.
function placeSplitKey(m, label, action, paneTag, mark, pending) {
  const el = placeOverlayLabel(m.bank, m.index, label, action, mark, pending);
  const k = keyBanks[m.bank] && keyBanks[m.bank][m.index];
  if (k) k.dataset.pane = paneTag;
  return el;
}

// Pages whose own content sits in the top-left where the MAIN bezel label lands, so that label is
// stood upright to clear it — in full view via .overlay.vmain, in a split pane via a per-label class
// (renderSplitLabels). TGT's RESET FILTER, TD's squad buttons and BDF/PAL/MIS/OBJ's WARHEADS readout are that content —
// on a narrow display the panel widens to the edge and a horizontal MAIN would sit over that
// header. All are split-capable. The Avionics hub's four pages (ADI, ENG, HSI, SYS) all stand their
// labels upright, so the hub's switch looks the same whichever page it is on.
// RDR/HSD are not in this list: their MAIN + FCR/HSD + R+ + R- row reads fine horizontal, not
// cramped enough to need the narrow vertical treatment. KEY is in it: its section rail starts at the
// left edge, where a horizontal label would cover it.
// HUD is in it too.
// Extension pages are not: they declare their own keys (ext-nav.js), whose labels need to read
// across, and LABEL_INSET_PAGES' gutters already keep any label off their content.
const AVIONICS_PAGES = ['adi', 'afm', 'hsi', 'avn'];

// Pages whose frame this layout insets from the left/right edges (.label-inset, mfd.css), so the
// labels it draws on the glass there never cover page content. The spacing is the layout's, not
// the page's: a page fills whatever box it is given, and the F-35 frame gives it a different one.
// Not the pages that lay themselves out against the bezel keys (AFM, WPN) or are pictures the
// labels sit on (MAP, TGP, RWR, RDR/HSD).
const LABEL_INSET_PAGES = { adi: 1, hsi: 1, avn: 1, wpt: 1, rtd: 1, spd: 1, tgt: 1, td: 1, sqd: 1, stat: 1, akf: 1, bdf: 1,
                            pal: 1, mis: 1, obj: 1, lyt: 1, keys: 1, hud: 1, set: 1, ui: 1 };
function syncLabelInset(iframe, page) {
  iframe.classList.toggle('label-inset', !!LABEL_INSET_PAGES[page] || ExtNav.isExtensionPage(page));
}

// Each inset frame's gutters, sized to the left/right labels that land on it: the widest one's
// reach into the frame plus LABEL_GUTTER_PAD, or nothing on a side with no label. Measured rather
// than fixed because the footprint varies (upright vs horizontal, lit vs plain, full view vs a
// split pane's own column), and a fixed worst case wastes most of it. Driven off the overlay's
// own child changes, so every path that re-places labels (page change, split change, resize,
// paging) re-fits without each having to remember to.
const LABEL_GUTTER_PAD = 6;
function fitLabelGutters() {
  const labels = overlayEl.querySelectorAll('.overlay-item.left, .overlay-item.right');
  [pageFrame].concat(paneIframes).forEach(function (f) {
    if (!f.classList.contains('label-inset')) return;
    const r = f.getBoundingClientRect();
    if (!r.width) return;   // hidden (full view's frame in split, or the reverse)
    let left = 0, right = 0;
    labels.forEach(function (el) {
      const l = el.getBoundingClientRect();
      if (l.bottom <= r.top || l.top >= r.bottom || l.right <= r.left || l.left >= r.right) return;
      if (l.left + l.width / 2 < r.left + r.width / 2) left = Math.max(left, l.right - r.left);
      else right = Math.max(right, r.right - l.left);
    });
    f.style.setProperty('--gutter-l', left ? Math.ceil(left + LABEL_GUTTER_PAD) + 'px' : '0px');
    f.style.setProperty('--gutter-r', right ? Math.ceil(right + LABEL_GUTTER_PAD) + 'px' : '0px');
  });
}
// Labels are the overlay's direct children; class changes count too, since a label lit after
// placement (.on adds padding and an outline) grows. The subtree is watched only for those class
// changes — the info box's status text also lives under #overlay and changes several times a second.
new MutationObserver(function (records) {
  const labelsChanged = records.some(function (r) {
    return r.type === 'childList' ? r.target === overlayEl : r.target.classList.contains('overlay-item');
  });
  if (labelsChanged) fitLabelGutters();
}).observe(overlayEl, { childList: true, subtree: true, attributeFilter: ['class'] });

function isVmainPage(p) { return AVIONICS_PAGES.indexOf(p) !== -1 || p === 'tgt' || p === 'td' || p === 'sqd' || p === 'stat' || WPT_PAGES.indexOf(p) !== -1 || p === 'akf' || p === 'bdf' || p === 'pal' || p === 'mis' || p === 'obj' || p === 'lyt' || p === 'keys' || p === 'hud' || p === 'set' || p === 'ui'; }

// The item count on each MAIN split page. Unlike WPN, MAIN reserves no fixed back-slot: PREV anchors
// the first key only on pages past the first, NEXT the last key only on pages before the last, and
// items fill every slot in between — INCLUDING the first when there's no PREV and the last when
// there's no NEXT. So the page sizes are chosen to fill all six keys: the first page holds five (no
// PREV), a middle page four (PREV + NEXT both eat a slot), and the last page up to five (no NEXT).
// The first page a split opens on is therefore full, not four items with two empty keys.
function mainPageSizes() {
  return ClassicPaging.mainPageSizes(MAIN_SPLIT_ITEMS.length);
}

// This pane's slice of the MAIN list, with the page clamped in range.
function mainPaneSlice(idx) {
  const slice = ClassicPaging.mainPaneSlice(MAIN_SPLIT_ITEMS, paneMainPage[idx]);
  paneMainPage[idx] = slice.pageIndex;
  return slice;
}

// This pane's slice of MAP_SPLIT_ITEMS, same shape as mainPaneSlice above.
function mapNavPaneSlice(idx) {
  const slice = ClassicPaging.mainPaneSlice(mapSplitItems(), paneMapNavPage[idx]);
  paneMapNavPage[idx] = slice.pageIndex;
  return slice;
}

// This pane's slice of NAV.ext, same shape as mainPaneSlice/mapNavPaneSlice above.
function extPaneSlice(idx) {
  const slice = ClassicPaging.mainPaneSlice(NAV.ext, paneExtPage[idx]);
  paneExtPage[idx] = slice.pageIndex;
  return slice;
}

// The tick-driven inputs split labels show: TGP's lit marks, WPN's names/ARM/MODE, and the pane pages
// the ticks can move. 'tgp' and 'loadout' arrive every frame and almost never change any of these,
// and a rebuild per tick tears down the label under the pilot's finger (and its hover/press state)
// many times a second. Every other input changes through a deliberate action that renders anyway.
let splitLabelsTickKey = null;
function splitLabelsTickInputs() {
  const m = tgpMarks();
  return [m.man, m.clr, m.ir, m.wtv, m.stv, wpnData.masterArmsOn, wpnData.combatMode,
          (wpnData.items || []).map(function (it) { return it.n; }).join(','),
          paneWpnPage.join(','), paneTgpPage.join(',')].join('|');
}
function renderSplitLabelsOnTickChange() {
  if (splitLabelsTickInputs() !== splitLabelsTickKey) renderSplitLabels();
}

function renderSplitLabels() {
  splitLabelsTickKey = splitLabelsTickInputs();
  clearKeyActions();
  // .wpn-decor too: full view's MASTER/MODE and ZOOM decorators (docs/radar-master-arms.md) must
  // not survive entering split mode — split doesn't place them.
  overlayEl.querySelectorAll('.overlay-item, .wpn-decor').forEach(function(el) { el.remove(); });
  for (let paneIdx = 0; paneIdx < 2; paneIdx++) {
    const page = panePages[paneIdx];
    const paneTag = paneIdx === 0 ? 'top' : 'bot';   // pane identity for click dispatch (orientation-agnostic)

    if (page === 'main') {
      // MAIN_SPLIT_ITEMS instead of SPLIT_SLOTS/NAV.main — see mainPaneSlice/mainPageSizes. PREV
      // anchors the first physical key, NEXT the last, and the page's items fill every key in between
      // — and the first key too when there's no PREV, the last when there's no NEXT. The page sizes
      // keep those free keys exactly filled, so the first page shows NEXT in the last slot with no
      // gaps, a middle page has PREV first and NEXT last, and the last page has PREV first and no NEXT.
      const { positions, cells } = pagedListCells(paneIdx, 'main', mainPaneSlice(paneIdx), 'main-prev', 'main-next');
      // pending (EXT, a stub — BEZEL_EXTRAS.main) carries through so a split pane dims it the same
      // way full view does, not just an unpaginated MAIN.
      cells.forEach(function (cell, i) { if (cell) placeSplitKey(positions[i], cell.label, cell.action, paneTag, undefined, cell.pending); });
      continue;
    }

    if (page === 'map') {
      // MAP's own list paging — NAV.map exceeds a split pane's 6-key budget, so it's paginated
      // exactly like MAIN above (mapNavPaneSlice/mainPageSizes) rather than declaring
      // SPLIT_SLOTS.map slots (map has none — see split-slots.js).
      const { positions, cells } = pagedListCells(paneIdx, 'map', mapNavPaneSlice(paneIdx), 'map-nav-prev', 'map-nav-next');
      cells.forEach(function (cell, i) { if (cell) placeSplitKey(positions[i], cell.label, cell.action, paneTag); });
      // ZOOM/ROUTE decorators only render when both keys of their pair landed on the SAME page —
      // a rare pagination edge case (mainPageSizes has no pairing awareness), skipped rather than
      // drawn wrong, same reasoning as WPN's MASTER/MODE split-pane decorators.
      placeMapPaneDecorator(positions, cells, 'zin', 'zout', 'ZOOM');
      placeMapPaneDecorator(positions, cells, 'rt-next', 'rt-prev', 'ROUTE');
      placeMapPaneDecorator(positions, cells, 'wpt-next', 'wpt-prev', WaypointsStore.getActiveRoute() ? 'WYPT' : 'STRP');
      continue;
    }

    if (page === 'tgp') {
      // TGP's split-pane twin of placeTgpNavLabels (full view) — MAN/CLR/IR/WTV/STV are dynamic
      // (tgpMarks()), so like full view they're hand-placed rather than read off NAV.tgp/
      // SPLIT_SLOTS.tgp (which stay MAIN+CFG only, same "empty NAV, hand-rolled labels" shape as
      // WPN's ARM/SAFE/A-A/A-G split rendering). A pane only has 3 slots per bank (6 total), and
      // TGP has 12 destinations — more than even two pages fit. Rather than a generic
      // list-pagination scheme (MAIN/MAP's own, built for an open-ended list), this just steps
      // through three fixed sets (paneTgpPage), since TGP only ever needs exactly three.
      // Page 0 matches full view's own left-then-right column order (placeTgpNavLabels): MAIN,
      // CFG, TRK poured into left0-2, RST, STP poured into right0-1, NEXT anchoring right2.
      // Pages 1-2 deliberately REGROUP rather than pour the fixed reading order sequentially
      // (issue #81): MAN doesn't pair with anything, so it sits alone on page 1 leaving left2
      // spare, and WTV/STV take the right bank so their VIEW decorator has two adjacent same-bank
      // keys to sit between. CLR/IR sits on page 2 alongside Z+/Z- for the same same-bank-pair
      // reason, leaving right2 spare there instead. Every decorated pair here MUST land on the
      // same bank, adjacent — placeWpnDecorator only draws between two keys of one bank — so this
      // hand-placement, not a blind pour, is what keeps VIEW/IMG/ZOOM each landing on a real pair.
      // PREV takes over MAIN's own slot (left0) on every page after the first
      // rather than sharing NEXT's slot — same "PREV anchors the first physical key" convention
      // listPaneLayout/mainPaneSlice already use for MAIN/MAP's own paging, so a page's "go back"
      // key is always in the same place whether it means back-to-MAIN or back-a-page. NEXT anchors
      // the last slot in use on every page but the last, the same way.
      const marks = tgpMarks();
      const tgpPage = paneTgpPage[paneIdx] || 0;
      // Translucent pill behind every one of THIS pane's own labels (mfd.css's
      // .overlay-item.tgp-scrim) — same reason as full view's own sweep (placeTgpNavLabels), but
      // collected explicitly rather than swept from #overlay: the OTHER pane can be showing a
      // different page in that same shared overlay, so only these labels' own elements (each
      // placeSplitKey call returns the one it created) may be touched.
      let labels;
      if (tgpPage === 0) {
        labels = [
          placeSplitKey(paneKey(paneIdx, 'left', 0), NAV.tgp[0].label, NAV.tgp[0].action, paneTag),
          placeSplitKey(paneKey(paneIdx, 'left', 1), NAV.tgp[1].label, NAV.tgp[1].action, paneTag),
          placeSplitKey(paneKey(paneIdx, 'left', 2), 'TRK', 'tgp-point-track', paneTag),
          placeSplitKey(paneKey(paneIdx, 'right', 0), 'RST', 'tgp-manual-reset',   paneTag),
          placeSplitKey(paneKey(paneIdx, 'right', 1), 'STP', 'tgp-mark-steerpoint', paneTag),
          placeSplitKey(paneKey(paneIdx, 'right', 2), 'NEXT', 'tgp-nav-next', paneTag),
        ];
      } else if (tgpPage === 1) {
        // MAN doesn't pair with anything, so it sits alone (left2 spare); WTV/STV take the right
        // bank so their VIEW decorator lands between two adjacent same-bank keys.
        labels = [
          placeSplitKey(paneKey(paneIdx, 'left', 0), 'PREV', 'tgp-nav-prev', paneTag),
          placeSplitKey(paneKey(paneIdx, 'left', 1), 'MAN', 'tgp-manual-toggle', paneTag, marks.man),
          placeSplitKey(paneKey(paneIdx, 'right', 0), 'WTV', 'tgp-view-wtv', paneTag, marks.wtv),
          placeSplitKey(paneKey(paneIdx, 'right', 1), 'STV', 'tgp-view-stv', paneTag, marks.stv),
          placeSplitKey(paneKey(paneIdx, 'right', 2), 'NEXT', 'tgp-nav-next', paneTag),
        ];
        const wtvKey = paneKey(paneIdx, 'right', 0);
        placeWpnDecorator(wtvKey.bank, wtvKey.index + 1, 'VIEW', '6,0 12,8 0,8', '0,0 12,0 6,8');
      } else {
        // Last page: CLR/IR joins Z+/Z- here (moved off page 1 to keep WTV/STV's pair intact) —
        // right2 is left empty rather than reshuffled further, same "an unused slot is fine" shape
        // HUD/KEYS's own 4-of-6 split placement already uses.
        labels = [
          placeSplitKey(paneKey(paneIdx, 'left', 0), 'PREV', 'tgp-nav-prev', paneTag),
          placeSplitKey(paneKey(paneIdx, 'left', 1), 'CLR', 'tgp-ir-off', paneTag, marks.clr),
          placeSplitKey(paneKey(paneIdx, 'left', 2), 'IR',  'tgp-ir-on',  paneTag, marks.ir),
          placeSplitKey(paneKey(paneIdx, 'right', 0), 'Z+', 'tgp-zoom-in',  paneTag),
          placeSplitKey(paneKey(paneIdx, 'right', 1), 'Z-', 'tgp-zoom-out', paneTag),
        ];
        const clrKey = paneKey(paneIdx, 'left', 1);
        const zKey = paneKey(paneIdx, 'right', 0);
        placeWpnDecorator(clrKey.bank, clrKey.index + 1, 'IMG',  '6,0 12,8 0,8', '0,0 12,0 6,8');
        placeWpnDecorator(zKey.bank, zKey.index + 1, 'ZOOM', '6,0 12,8 0,8', '0,0 12,0 6,8');
      }
      labels.forEach(function(el) { if (el) el.classList.add('tgp-scrim'); });
      continue;
    }

    if (page === 'doc') {
      // DOC's own split-pane nav (issue #82 follow-up) — hand-placed like TGP's own branch below,
      // not NAV/SPLIT_SLOTS-driven: MAIN/MD (NAV.doc, always) then INDX/PREV/NEXT only while this
      // PANE's own DOC instance has an image open (paneDocView[paneIdx], reported up by doc.js's
      // 'doc-view' messages — see the message listener). Left column for the base pair (mirrors
      // full view's placeDocNavLabels); INDX spills onto right,0 with PREV/NEXT beside it, since a
      // pane's left column only has 3 slots and the full 5-item set doesn't fit on one side here.
      placeSplitKey(paneKey(paneIdx, 'left', 0), NAV.doc[0].label, NAV.doc[0].action, paneTag);
      placeSplitKey(paneKey(paneIdx, 'left', 1), NAV.doc[1].label, NAV.doc[1].action, paneTag);
      if (paneDocView[paneIdx] === 'image') {
        placeSplitKey(paneKey(paneIdx, 'left', 2), 'INDX', 'doc-indx', paneTag);
        placeSplitKey(paneKey(paneIdx, 'right', 0), 'PREV', 'doc-prev', paneTag);
        placeSplitKey(paneKey(paneIdx, 'right', 1), 'NEXT', 'doc-next', paneTag);
      }
      continue;
    }

    if (MD_GROUP_PAGES[page] || ExtNav.isExtensionPage(page)) {
      // An extension page's declared keys (docs/extension-page-kit.md) page the same way.
      // AKF/MIS/OBJ/BDF/PAL's own switch — NAV[page] paginated exactly like MAIN's own list
      // (via mdPaneSlice above) rather than declaring SPLIT_SLOTS for it (split-slots.js's own
      // comment), since DOC (issue #82) joining this switch pushed its list past a split pane's
      // 6-key budget. `mark` carries through (e.g. NAV.akf flagging AKF as current). isVmainPage:
      // these five pages' own content sits top-left (their WARHEADS-style readout), same reasoning
      // as the static-nav branch below — every item of one of those five pages' own render stands
      // upright here, not just its MAIN back-item.
      const { positions, cells } = pagedListCells(paneIdx, page, mdPaneSlice(page, paneIdx), 'md-prev', 'md-next');
      cells.forEach(function (cell, i) {
        if (!cell) return;
        const el = placeSplitKey(positions[i], cell.label, cell.action, paneTag, cell.mark, cell.pending);
        if (el && isVmainPage(page)) el.classList.add('vlabel');
      });
      continue;
    }

    if (page === 'ext') {
      // The EXT hub's own list paging — NAV.ext paginated exactly like MAIN's own list (via
      // extPaneSlice above), same reasoning as the MD-hub branch just above. An individual
      // extension's own page (e.g. 'atc') is paged by the MD-hub branch instead, since its
      // NAV[<id>] carries whatever keys the page declared.
      const { positions, cells } = pagedListCells(paneIdx, 'ext', extPaneSlice(paneIdx), 'ext-nav-prev', 'ext-nav-next');
      cells.forEach(function (cell, i) { if (cell) placeSplitKey(positions[i], cell.label, cell.action, paneTag); });
      continue;
    }

    const slots = SPLIT_SLOTS[page];
    if (!slots) continue;                            // not a split-capable page (e.g. LYT)

    if (isListPage(page)) {
      // Paginated list (WPN): MAIN (or PREV once scrolled) on the pane's top key, NEXT on its
      // bottom key — positions per orientation via listPaneLayout; the 4 rows sit on .items.
      const L = listPaneLayout(paneIdx, page);
      const slice = wpnPaneSlice(paneIdx);
      placeSplitKey(L.main, slice.hasPrev ? 'PREV' : 'MAIN', slice.hasPrev ? 'wpn-prev' : 'main', paneTag);
      if (slice.hasNext) placeSplitKey(L.next, 'NEXT', 'wpn-next', paneTag);
      // Wire this pane's weapon rows to weapon.select, tagged with the owning pane so the SOI
      // cursor (soiKeys(), scoped per pane) can reach them — dispatch itself doesn't need the tag
      // (weapon selection is aircraft-global and falls through to the shared case regardless).
      wireWpnPaneWeaponKeys(slice.items, paneIdx, paneTag);
      // ARM/SAFE/A-A/A-G (docs/radar-master-arms.md) — appended after the weapon list into the same
      // 4 item slots (buildWpnSplitPages), since a split pane has no spare keys the way full view
      // does. Only 'ctrl' slots need placing here ('empty' slots need nothing — clearKeyActions
      // already cleared them).
      slice.slots.forEach(function(s, i) {
        if (s.type !== 'ctrl') return;
        const mark = s.id === 'master-arms-on'  ? wpnData.masterArmsOn === true
                   : s.id === 'master-arms-off' ? wpnData.masterArmsOn === false
                   : s.id === 'combat-mode-aa'  ? wpnData.combatMode === 'aa'
                   :                              wpnData.combatMode === 'ag';
        placeSplitKey(L.items[i], s.label, s.id, paneTag, mark);
      });
      // MASTER/MODE decorators (docs/radar-master-arms.md) — never wired up for split before; full
      // view has always had them (placeWpnDecorators), split just never got the equivalent call.
      if (page === 'wpn') {
        placeWpnPaneDecorator(L, slice.slots, 'master-arms-on', 'master-arms-off', 'MASTER');
        placeWpnPaneDecorator(L, slice.slots, 'combat-mode-aa', 'combat-mode-ag', 'MODE');
      }
    } else {
      // Static nav (RWR/TGT/…, AVN/AFM/etc. via the same SPLIT_SLOTS table): render the navigation
      // model at this page's declared pane-local slots — SPLIT_SLOTS[page][i] places NAV[page][i].
      // `mark` lights an item active (NAV.bdf/NAV.pal's current-page flag). AKF/MIS/OBJ/BDF/PAL/DOC
      // don't come through here: their list outgrows this fixed-slot shape, so they're paginated
      // above instead (MD_GROUP_PAGES).
      (NAV[page] || []).forEach(function(item, i) {
        const s = slots[i];
        // SPLIT_SLOTS is index-aligned with NAV, so a NAV item added without a matching slot would
        // silently not render here. Say so.
        if (!s) { console.warn('[mfd] NAV.' + page + '[' + i + '] "' + item.label + '" has no SPLIT_SLOTS entry — not placed'); return; }
        const el = placeSplitKey(paneKey(paneIdx, s.side, s.slot), item.label, item.action, paneTag, item.mark);
        // TGT keeps clickable content under its MAIN label; stand it upright in the pane too, the
        // way full view does via .overlay.vmain.
        if (el && isVmainPage(page)) el.classList.add('vlabel');
      });
      // RANGE decorator between R+/R-. R+ is NAV[page][3]/SPLIT_SLOTS[page][3].
      if (page === 'rdr' || page === 'hsd') placeRdrDecorators(paneKey(paneIdx, slots[3].side, slots[3].slot));
    }
  }
  syncExtViews();            // a pane may have changed page, or the split come up
  renderPaneMainPageInd();   // main-prev/next (mfdButton) calls renderSplitLabels directly, not
                             // refreshFollowIndicator, so the chip needs its own call here too.
  renderSoiCursor();         // same reason: the labels this just rebuilt carry the cursor mark
  markFollowLabels();        // ...and the FLW label carries the follow state
  markGridLabels();          // ...and the GRID label carries the grid-overlay state
  markSlewLabels();          // ...and the SLEW label carries the armed state
  syncCursorFocus();         // a pane may have paged onto/off MAP under the focused surface
}

// Send a map action (toggle-follow / zoom-in / zoom-out) to a single pane's map iframe.
// Same protocol the shell uses for the full-view map (mapSend), but targeted at one pane.
function paneMapSend(paneIdx, action) {
  const w = paneIframes[paneIdx].contentWindow;
  if (w) w.postMessage({ mfd: true, action: action }, '*');
}

function paneNavigate(paneIdx, page) {
  const url = paneUrl(page);
  if (url === 'about:blank') {
    console.warn('[mfd] Unknown split page "' + page + '"; keeping the current pane.');
    return;
  }
  panePages[paneIdx] = page;
  if (page === 'wpn') paneWpnPage[paneIdx] = Math.max(0, selWeaponPage());   // open on the selected weapon's page
  if (page === 'main') paneMainPage[paneIdx] = 0;   // fresh pane always opens on MAIN's first page
  if (page === 'map')  paneMapNavPage[paneIdx] = 0; // fresh pane always opens on MAP's first nav page
  if (page === 'ext')  paneExtPage[paneIdx]    = 0; // fresh pane always opens on EXT's first nav page
  if (page === 'tgp')  paneTgpPage[paneIdx]  = 0;   // fresh pane always opens on TGP's first page
  if (MD_GROUP_PAGES[page] || ExtNav.isExtensionPage(page)) paneMdPage[paneIdx] = 0;   // fresh pane always opens on that page's own first screen
  if (page === 'doc') paneDocView[paneIdx] = 'index';   // fresh pane always opens on DOC's own index
  paneFollowOn[paneIdx] = false;   // iframe reloads; follow restarts off (re-reported on load)
  LayoutPages.navigateFrame(paneIframes[paneIdx], url);
  syncLabelInset(paneIframes[paneIdx], page);
  renderSplitLabels();
  refreshFollowIndicator();        // entering/leaving MAP changes whether the chip shows
  reportSoiPage();                 // this pane's content changed — tell the server if it's now
                                    // (or no longer) TGP, for the manual camera's PAD Cursor input
}

// Forwarding from shell → pane iframes. The shell already mirrors all the data streams from the
// map iframe (status, avn, tgp, etc.); this just relays the latest snapshot to whichever pane
// needs it. Every page's pair follows the same shape (docs/mfd-shell-relay-consolidation.md): a
// small xMsg() builds that page's payload once, and these two generic helpers do the actual
// iterate-filter-postMessage/single-postMessage work every page used to hand-write separately.
// Not every page uses both — a pane-only or frame-only page just calls the one side it needs.
// Geometry-forwarding functions (*LayoutToPanes/*LayoutToFrame, and WPN's whole cluster) are
// excluded: their payload is computed per-destination from live bezel-key rects, not a single
// shared value, so they don't fit this shape and stay hand-written.
function forwardToPanes(page, payload) {
  paneIframes.forEach(function(iframe, idx) {
    if (panePages[idx] !== page || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(payload, '*');
  });
}
function forwardToFrame(payload) {
  const w = frameWin(); if (!w) return;
  w.postMessage(payload, '*');
}
function forwardStatusToPanes() {
  forwardToPanes('main', { mfd: true, type: 'status', cls: lastStatusCls, text: lastStatusText });
}
// The ENG page (id `avn`): the gauges' readouts only; the system flags go to SYS (afmMsg).
function avnMsg() {
  return { mfd: true, type: 'avn', name: avnData.name, fuel: avnData.fuel,
           throttle: avnData.throttle, heat: avnData.heat, heatColor: avnData.heatColor,
           rpm: avnData.rpm, hasAb: avnData.hasAb, abStart: avnData.abStart,
           eng: avnData.eng, metric: avnData.metric };
}
function forwardAvnToPanes() { forwardToPanes('avn', avnMsg()); }
// Full-view AVN: forward the snapshot to the #page-frame iframe (same payload as the panes).
function forwardAvnToFrame() { forwardToFrame(avnMsg()); }
// Forward the full-view geometry: AVN's content block (icon grid + gauges) centres itself in the
// band below the top bezel row, from below the first separator sep[0]'s row (sep1) to the bottom
// strip. The gauge grid is a plain CSS grid, not anchored to individual bezel-key rects.
function forwardAvnLayoutToFrame() {
  const w = frameWin(); if (!w) return;
  const frameTop = pageFrame.getBoundingClientRect().top;
  const geom = {};
  if (sepEls.length >= 2) {
    const sep0 = sepEls[0].getBoundingClientRect();   // top separator (above key[0])
    const botSep = sepEls[sepEls.length - 1].getBoundingClientRect();
    // The content band spans the WHOLE key column — from above key[0] down to the bottom strip —
    // rather than starting below key[0]'s row. That row holds only the MAIN label, and the page's
    // gauges' round dials keep clear of the bezel-label zone on their own, so reserving a full row
    // for one short word just left dead space at the top with the gauges squeezed below it.
    geom.frameTop     = sep0.bottom - frameTop;
    geom.frameHeight  = botSep.top - sep0.bottom;
  }
  w.postMessage({ mfd: true, type: 'avn-layout', layout: 'full', geom: geom }, '*');
}

// AFM (airframe: name + damage silhouette) shares avnData's name/parts/failures — the shell
// already tracks them for AVN's own snapshot, so AFM just reads the same fields rather than
// parsing its own copy. No per-pane layout forwarding, unlike AVN: AFM has no bezel-actuated
// content in a split pane, so compact's fixed CSS offsets are enough there — only full view
// needs its bezel-anchored geometry, below.
function afmMsg() {
  return { mfd: true, type: 'afm', name: avnData.name, parts: avnData.parts,
           failures: avnData.failures, pylons: avnData.pylons, gearDown: avnData.gearDown,
           radar: avnData.radar, guns: avnData.guns, ignition: avnData.ignition,
           assist: avnData.assist, turret: avnData.turret, nvg: avnData.nvg,
           navLights: avnData.navLights, loadout: wpnData.items };
}
function forwardAfmToPanes() { forwardToPanes('afm', afmMsg()); }
// Full-view AFM: forward the snapshot to the #page-frame iframe (same payload as the panes).
function forwardAfmToFrame() { forwardToFrame(afmMsg()); }
// Forward the full-view geometry: AFM's name band fills the top bezel row — from below the first
// separator sep[0] to above the second sep[1] — and the silhouette frame spans from below sep[1]
// to the bottom strip (last sep).
function forwardAfmLayoutToFrame() {
  const w = frameWin(); if (!w) return;
  const frameTop = pageFrame.getBoundingClientRect().top;
  const geom = {};
  if (sepEls.length >= 2) {
    const sep0 = sepEls[0].getBoundingClientRect();   // top separator (above key[0])
    const sep1 = sepEls[1].getBoundingClientRect();   // below key[0] — bottom of the top bezel row
    const botSep = sepEls[sepEls.length - 1].getBoundingClientRect();
    geom.headerTop    = sep0.bottom - frameTop;       // name band …
    geom.headerHeight = sep1.top - sep0.bottom;       // … the top bezel row
    geom.frameTop     = sep1.bottom - frameTop;       // silhouette starts below sep[1]
    geom.frameHeight  = botSep.top - sep1.bottom;
  }
  w.postMessage({ mfd: true, type: 'afm-layout', layout: 'full', geom: geom }, '*');
}

function tgpMsg() { return { mfd: true, type: 'tgp', active: tgpActive, resolution: tgpResolution, quality: tgpQuality, data: tgpData, manual: tgpManual }; }
function forwardTgpToPanes() { forwardToPanes('tgp', tgpMsg()); }
// Full-view TGP: forward the lock flag to the #page-frame iframe (the page toggles its feed).
// No geometry to forward — the feed is a single centred box, not key-band rows.
function forwardTgpToFrame() { forwardToFrame(tgpMsg()); }
// Extension pages (docs/extensions-api.md) — ONE generic forward pair for every installed
// extension, unlike every page above which gets its own. An extension's page always receives
// the same shape regardless of which one it is: {mfd:true, type:'ext', data:<its last published
// slice>}. `page` is the extension's own id, doubling as its NAV/FRAME_PAGES-fallback page name.
function extMsg(page) { return { mfd: true, type: 'ext', data: extData[page] }; }
function forwardExtToPanes(page) { forwardToPanes(page, extMsg(page)); }
function forwardExtToFrame(page) { forwardToFrame(extMsg(page)); }
function extEventMsg(page) { return { mfd: true, type: 'ext-event', data: extEventData[page] }; }
function forwardExtEventToPanes(page) { if (page in extEventData) forwardToPanes(page, extEventMsg(page)); }
function forwardExtEventToFrame(page) { if (page in extEventData) forwardToFrame(extEventMsg(page)); }
function rwrMsg() { return { mfd: true, type: 'rwr', items: rwrData.items || [] }; }
function forwardRwrToPanes() { forwardToPanes('rwr', rwrMsg()); }
// Full-view RWR: forward the contact + missile streams to the #page-frame iframe (same payloads
// as the panes). RWR is one responsive SVG, so there's no geometry to forward.
function forwardRwrToFrame() { forwardToFrame(rwrMsg()); }
// RDR (docs/rdr-page.md): forward the whole B-scope block (present/range/cone/hdg/items) to the
// pane(s) or the full-view frame. Like RWR it's one responsive SVG — no geometry to forward.
function forwardRdrToPanes() { forwardToPanes('rdr', rdrMsg()); }
function forwardRdrToFrame() { forwardToFrame(rdrMsg()); }
function rdrMsg() {
  return { mfd: true, type: 'rdr', present: rdrData.present, range: rdrData.range,
           cone: rdrData.cone, metric: rdrData.metric, radarOn: rdrData.radarOn,
           levelTime: rdrData.levelTime, hdg: rdrData.hdg, items: rdrData.items || [],
           pb: rdrData.pb || [], focusedTargetId: rdrData.focusedTargetId || 0 };
}
function forwardHsdToPanes() { forwardToPanes('hsd', hsdMsg()); }
function forwardHsdToFrame() { forwardToFrame(hsdMsg()); }
function hsdMsg() {
  return { mfd: true, type: 'hsd', metric: hsdData.metric, hdg: mapInfoData.hdg || 0,
           ownX: mapInfoData.x || 0, ownZ: mapInfoData.z || 0,
           radarPresent: !!rdrData.present, radarRange: rdrData.range || 0, radarCone: rdrData.cone || 0,
           items: hsdData.items || [], threats: hsdData.threats || [],
           focusedTargetId: hsdData.focusedTargetId || 0 };
}
function mwMsg() { return { mfd: true, type: 'mw', items: mwData.items || [], metric: !!mwData.metric }; }
// MW shares RWR's pane/page (no separate NAV entry), hence the 'rwr' filter on the Panes side.
function forwardMwToFrame() { forwardToFrame(mwMsg()); }
function forwardMwToPanes() { forwardToPanes('rwr', mwMsg()); }
// Full-view TGT: forward the whole filter-state block to the #page-frame iframe. It's a plain
// state mirror (no geometry — the page is fully clickable, not bezel-anchored). Split-pane twin
// sends the same payload to any pane showing TGT — nothing else (no bezel-key wiring) is needed.
function tgtMsg() { return Object.assign({ mfd: true, type: 'tgt' }, tgtData); }
function forwardTgtToFrame() { forwardToFrame(tgtMsg()); }
function forwardTgtToPanes() { forwardToPanes('tgt', tgtMsg()); }

// Squad state fans out to every page that needs it (docs/sse-push-refactor.md), unlike
// forwardToPanes' single-page filter above — SQD (its own roster), WPT (per-route share button),
// TGT (leader-only TD column), TD (its own squad/td tables), and STAT (names, aircraft) all read it.
// `if (sqdStateData)` guards every sender: skip forwarding a null cache rather than sending a page a
// bogus empty snapshot before the first push has even arrived — that page's own bootstrap fetch
// covers the gap.
const SQD_STATE_PAGES = ['sqd', 'wpt', 'tgt', 'td', 'stat'];
// The navigation family (docs/wpt-rework.md): WPT manages routes and steer points, RTD and SPD are
// their detail pages. All three read the mapinfo slice and switch between each other.
const WPT_PAGES = ['wpt', 'rtd', 'spd'];
// Everything that reads the mapinfo slice: the WPT family plus the HSI (docs/adi-hsi-pages.md).
const MAPINFO_PAGES = WPT_PAGES.concat(['hsi']);
// ADI and HSI read the adi slice (attitude, heading, turn rate, TAS).
const ADI_PAGES = ['adi', 'hsi'];
function adiMsg() { return Object.assign({ mfd: true, type: 'adi' }, adiData); }
function forwardAdiToFrame() { if (adiData) forwardToFrame(adiMsg()); }
function forwardAdiToPanes() { if (adiData) ADI_PAGES.forEach(function (p) { forwardToPanes(p, adiMsg()); }); }
function sqdStateMsg() { return { mfd: true, type: 'sqd-state', data: sqdStateData }; }
function forwardSqdStateToFrame() { if (sqdStateData) forwardToFrame(sqdStateMsg()); }
function forwardSqdStateToPanes() { if (sqdStateData) SQD_STATE_PAGES.forEach(function (p) { forwardToPanes(p, sqdStateMsg()); }); }

// Same shape, for TGT's leader-only TD column and TD's own tables.
const TD_STATE_PAGES = ['tgt', 'td'];
function tdStateMsg() { return { mfd: true, type: 'td-state-push', data: tdStateData }; }
function forwardTdStateToFrame() { if (tdStateData) forwardToFrame(tdStateMsg()); }
function forwardTdStateToPanes() { if (tdStateData) TD_STATE_PAGES.forEach(function (p) { forwardToPanes(p, tdStateMsg()); }); }
function forwardHudOptionsToFrame() { if (hudOptionsData) forwardToFrame(hudOptionsData); }
function forwardHudOptionsToPanes() { if (hudOptionsData) forwardToPanes('hud', hudOptionsData); }
// SQD's match-roster invite list (docs/squadron-transport.md) — same change-gated push as HUD
// options above, replacing SQD's own 2s /server-players poll.
function forwardServerPlayersToFrame() { if (serverPlayersData) forwardToFrame(serverPlayersData); }
function forwardServerPlayersToPanes() { if (serverPlayersData) forwardToPanes('sqd', serverPlayersData); }
// STAT's fuel and munitions (docs/flight-lead-page.md).
function forwardStatToFrame() { if (statData) forwardToFrame(statData); }
function forwardStatToPanes() { if (statData) forwardToPanes('stat', statData); }
function forwardThemesToFrame() { if (themesData) forwardToFrame(themesData); }
// Battle damage (docs/battle-damage.md): the pages that can go offline with a system.
const SYSDMG_PAGES = ['rdr', 'hsd', 'tgp'];
function forwardSysdmgToFrame() { if (sysdmgData) forwardToFrame(sysdmgData); }
function forwardSysdmgToPanes() { if (sysdmgData) SYSDMG_PAGES.forEach(function (p) { forwardToPanes(p, sysdmgData); }); }
function forwardThemesToPanes() { if (themesData) forwardToPanes('ui', themesData); }
// The TGT page shows the selected-target list under its filters (mirrored in targetsData).
// No pagination — the page scrolls — so forward the whole list, to the frame and any TGT pane.
function tgtTargetsMsg() {
  return { mfd: true, type: 'tgt-targets', items: targetsData.targets || [],
           focusedTargetId: targetsData.focusedTargetId || 0, metric: targetsData.metric || false,
           sortKey: targetsData.sortKey || '', sortDir: targetsData.sortDir || 1 };
}
function forwardTgtTargetsToFrame() { forwardToFrame(tgtTargetsMsg()); }
function forwardTgtTargetsToPanes() { forwardToPanes('tgt', tgtTargetsMsg()); }
// Full-view BDF: forward the whole faction-forces block to the #page-frame iframe (docs/bdf-page.md).
// A plain state mirror, same shape as TGT — no geometry, the page isn't bezel-anchored. Split-pane
// twin sends the same payload to any pane showing BDF.
function bdfMsg() { return Object.assign({ mfd: true, type: 'bdf' }, bdfData); }
function forwardBdfToFrame() { forwardToFrame(bdfMsg()); }
function forwardBdfToPanes() { forwardToPanes('bdf', bdfMsg()); }
// Full-view PAL: same as BDF, for the PRIMEVA block (docs/bdf-page.md). Split-pane twin as above.
function palMsg() { return Object.assign({ mfd: true, type: 'pal' }, palData); }
function forwardPalToFrame() { forwardToFrame(palMsg()); }
function forwardPalToPanes() { forwardToPanes('pal', palMsg()); }
// Full-view MIS: forward the mission-info block (docs/md-pages.md). Same shape as BDF/PAL.
function misMsg() { return Object.assign({ mfd: true, type: 'mis' }, misData); }
function forwardMisToFrame() { forwardToFrame(misMsg()); }
function forwardMisToPanes() { forwardToPanes('mis', misMsg()); }
// Full-view OBJ: forward the active-objectives list (docs/md-pages.md).
function objMsg() { return Object.assign({ mfd: true, type: 'obj' }, objData); }
function forwardObjToFrame() { forwardToFrame(objMsg()); }
function forwardObjToPanes() { forwardToPanes('obj', objMsg()); }
// Full-view AKF: forward the kill-feed/session-stats block (docs/akf-page.md).
function akfMsg() { return Object.assign({ mfd: true, type: 'akf' }, akfData); }
function forwardAkfToFrame() { forwardToFrame(akfMsg()); }
function forwardAkfToPanes() { forwardToPanes('akf', akfMsg()); }
// Full-view WPT/RTD/SPD: forward the mapinfo slice (position/heading/grid meta) their readouts need
// for distance/bearing to the navigation point. Split-pane twin sends the same payload to any pane
// showing one of them. Not to be confused with forwardWptRoutes*/wptRoutesMsg below, which push
// the navigation library rather than this mapinfo slice.
function wptMsg() { return Object.assign({ mfd: true, type: 'mapinfo' }, mapInfoData); }
function forwardWptToFrame() { forwardToFrame(wptMsg()); }
function forwardWptToPanes() { MAPINFO_PAGES.forEach(function (p) { forwardToPanes(p, wptMsg()); }); }
// Slice the full loadout+controls to the page a given pane is scrolled to. Returns the visible
// weapon rows (items — always a prefix of the page's 4 slots, since weapons never follow a control
// within one page, see buildWpnSplitPages) plus the raw per-slot descriptors (slots — renderSplitLabels
// uses these to place ARM/SAFE/A-A/A-G on whichever physical keys they land on) and whether
// PREV/NEXT exist. Clamps a stale page index (e.g. the loadout shrank) back into range as a side effect.
function wpnPaneSlice(idx) {
  const slice = ClassicPaging.wpnPaneSlice(wpnData.items, paneWpnPage[idx]);
  paneWpnPage[idx] = slice.pageIndex;
  return slice;
}
function forwardWpnToPanes() {
  paneIframes.forEach(function(iframe, idx) {
    if (panePages[idx] !== 'wpn') return;
    if (!iframe.contentWindow) return;
    const sl = wpnPaneSlice(idx);
    iframe.contentWindow.postMessage(
      { mfd: true, type: 'wpn', items: sl.items, selWeapon: wpnData.selWeapon,
        softGun: wpnData.softGun, softRel: wpnData.softRel, masterArmsOn: wpnData.masterArmsOn,
        // A controls-only page legitimately sends items:[] even with a real loadout — tell the page
        // explicitly so it doesn't mistake "no weapons on THIS page" for "no loadout at all" (which
        // would wrongly show the NO LOADOUT placeholder and hide the CM panel).
        hasLoadout: (wpnData.items || []).length > 0,
        page: sl.page, pages: sl.pages }, '*');
  });
}
// 0-indexed page that holds the currently selected weapon, or -1 if there's no selection
// (or it isn't in the loadout).
function selWeaponPage() {
  return ClassicPaging.pageOfSelection(wpnData.items, wpnData.selWeapon, WPN_SPLIT_MAX);
}
// Jump every visible WPN pane to the page containing the selected weapon. Called only when the
// selection actually changes (not on every ammo/loadout tick), so a pane the user has manually
// paged elsewhere is left alone until the in-game weapon selection moves off its page.
function autoPageToSelection() {
  const page = selWeaponPage();
  if (page < 0) return;
  paneIframes.forEach(function(iframe, idx) {
    if (panePages[idx] === 'wpn') paneWpnPage[idx] = page;
  });
}
// CM shares WPN's pane/page (no separate NAV entry), hence the 'wpn' filter on the Panes side.
function cmMsg() {
  return { mfd: true, type: 'cm', flares: cmData.flares, flaresMax: cmData.flaresMax,
           ewKJ: cmData.ewKJ, ewKJMax: cmData.ewKJMax, cmCat: cmData.cmCat };
}
function forwardCmToPanes() { forwardToPanes('wpn', cmMsg()); }
// Tell each WPN pane where its weapon-row slots should sit so the rows line up with the
// physical bezel keys flanking that pane. Slot order matches the pane's fill order:
// L1, L2 (the two left keys below MAIN at L0), then R0, R1, R2. Positions are the keys'
// vertical centres in the pane iframe's own coordinate space, recomputed on load + resize.
function forwardWpnLayoutToPanes() {
  paneIframes.forEach(function(iframe, idx) {
    if (panePages[idx] !== 'wpn') return;
    if (!iframe.contentWindow) return;
    const paneTop = iframe.getBoundingClientRect().top;
    const L = listPaneLayout(idx, 'wpn');
    function rectOf(m) { return keyBanks[m.bank][m.index].getBoundingClientRect(); }
    function cyOf(m) { const r = rectOf(m); return r.top + r.height / 2 - paneTop; }
    // Weapon-row vertical centres + their per-item side class (both from the orientation layout):
    // H = L1,L2,R1,R2 across the pane; V/VW = keys 1..4 down the pane's own column.
    const slotYs = L.items.map(cyOf);
    // CM band = MAIN's key slot, between its flanking separators — measured on the pane's OWN column
    // (each column has the same sep structure) so the CM panel hugs the top the same in every layout.
    const seps = L.main.bank === 'right' ? sepElsRight : sepEls;
    const bandTop = seps[L.main.index].getBoundingClientRect().bottom - paneTop;
    const bandHeight = (seps[L.main.index + 1].getBoundingClientRect().top - paneTop) - bandTop;
    const msg = { mfd: true, type: 'wpn-layout', slotYs: slotYs, sides: L.itemSides, cmTop: bandTop, cmHeight: bandHeight };
    // Left/right split has the horizontal room top/bottom lacks, so show the selected-weapon image
    // in the pane half OPPOSITE the list (like full view). Forward the list side + the image's
    // vertical span (the weapon-row band). H_SPLIT sends no image geometry, so it stays suppressed.
    if (splitVariant !== 'h') {
      const first = rectOf(L.items[0]), last = rectOf(L.items[L.items.length - 1]);
      msg.listSide = L.itemSides[0];
      msg.iconTop = first.top - paneTop;
      msg.iconHeight = last.bottom - first.top;
    }
    iframe.contentWindow.postMessage(msg, '*');
  });
}

// Wire a split WPN pane's up-to-4 weapon rows to weapon.select. Fill order matches the pane
// renderer (wpn.js compact) and forwardWpnLayoutToPanes' slotYs: items → L1, L2, R1, R2. Sets the
// aligned physical key's action + weapon name so a bezel press selects that weapon, and tags it
// with the owning pane so the SOI cursor (soiKeys()) can reach it — dispatch itself doesn't need
// the tag (weapon selection is aircraft-global and falls through to the shared case regardless).
// Called from renderSplitLabels after clearKeyActions has cleared the key zone, so only occupied
// rows are set and empty ones stay clean.
function wireWpnPaneWeaponKeys(weapons, paneIdx, paneTag) {
  const items = listPaneLayout(paneIdx, 'wpn').items;
  for (let i = 0; i < items.length && i < weapons.length; i++) {
    const key = keyBanks[items[i].bank][items[i].index];
    if (key) { key.dataset.action = 'weapon.select'; key.dataset.wname = weapons[i].n; key.dataset.pane = paneTag; }
  }
}

// ── Full-view WPN frame (single-pane) ──────────────────────────────────────────────────
// Full-view WPN is hosted in #page-frame (the src/web/pages/wpn page in its 'full' profile).
// These mirror the split forwarders but compute the full-screen geometry (5 left-column slots
// + the right-half image area + the CM band) from the bezel separators, and slice the loadout
// to the full-view page (WPN_MAX_DISPLAY, wpnPage).
function frameWin() { return pageFrame && pageFrame.contentWindow; }
// Drops #page-frame's src when leaving a page that owns a live resource of its own (issue #85) —
// shared by showPage (frame -> non-frame) and applySplitMode (full view -> split), the only two
// places #page-frame's content stops being shown without showFramePage() already navigating it
// itself. See STREAMING_FRAME_PAGES's own comment for why this is scoped rather than unconditional.
function unloadIfStreaming(page) {
  if (STREAMING_FRAME_PAGES[page] && pageFrame.getAttribute('src')) {
    // The one place the classic shell explicitly drops #page-frame's src for a streaming page, which
    // ends the TGP feed — logged with currentPage/splitMode at the moment of the call, separately
    // from tgp.js's own pagehide log this triggers.
    console.info('[NOXMFD TGP] unloadIfStreaming("' + page + '"): dropping #page-frame src (currentPage="' + currentPage + '", splitMode=' + splitMode + ').');
    pageFrame.removeAttribute('src');
  }
}
// Point #page-frame at a frame-hosted page, switching its src when moving between frame pages
// (WPN ↔ TGT) and lazy-loading on first entry. No-op if it already shows that page.
//
// Adding a page: showPage() below needs `if (name === '<x>') showFramePage('<x>');` (or a block
// with one, if the page needs forwarded data), AND mfdButton()'s switch needs a matching
// `case '<x>':`. Neither is implied by NAV/layout-pages.js/split-slots.js — see
// docs/src-architecture.md's "Shell hooks" section; classic-button-wiring.test.js is the backstop
// if either is missed.
function showFramePage(name) {
  const url = frameUrlFor(name);
  if (url) LayoutPages.navigateFrame(pageFrame, url);
}

function forwardWpnToFrame() {
  const w = frameWin(); if (!w) return;
  const list = wpnData.items || [];
  const total = list.length;
  const maxPage = Math.max(0, Math.ceil(total / WPN_MAX_DISPLAY) - 1);
  if (wpnPage > maxPage) wpnPage = maxPage;
  if (wpnPage < 0) wpnPage = 0;
  const start = wpnPage * WPN_MAX_DISPLAY;
  const items = list.slice(start, start + WPN_MAX_DISPLAY);
  w.postMessage({ mfd: true, type: 'wpn', items: items, selWeapon: wpnData.selWeapon,
                  softGun: wpnData.softGun, softRel: wpnData.softRel, masterArmsOn: wpnData.masterArmsOn,
                  page: maxPage > 0 ? wpnPage + 1 : 1, pages: maxPage + 1 }, '*');

  // Wire each visible weapon's LEFT line-select key (keys 1..5) to select that weapon: a bezel
  // press sends weapon.select with the row's name. The labels live inside the frame — here we
  // only attach the action to the aligned physical key. Clear the unused row keys so a shorter
  // loadout leaves no stale action. Full view only (forwardWpnToFrame runs solely on the WPN
  // page); split-mode weapon rows aren't wired yet.
  for (let k = 0; k < WPN_MAX_DISPLAY; k++) {
    const key = keyBanks.left[k + 1];
    if (!key) continue;
    if (k < items.length) { key.dataset.action = 'weapon.select'; key.dataset.wname = items[k].n; }
    else                  { delete key.dataset.action; delete key.dataset.wname; }
  }
}
function forwardCmToFrame() { forwardToFrame(cmMsg()); }
// Full-view geometry, mapped into the frame's own coordinate space (sepEls are shell-side, so
// subtract the frame's top). sepEls: index 0 = above key0, i+1 = below key i (7 separators for
// 6 keys). Weapon slot k (0..4) = key k+1, spanning sep[k+1].bottom → sep[k+2].top; CM band =
// key-0 slot (sep[0].bottom → sep[1].top); the image area spans keys 1..5 (sep[1] → sep[6])
// with a 20px inset top+bottom.
function forwardWpnLayoutToFrame() {
  const w = frameWin(); if (!w) return;
  const frameTop = pageFrame.getBoundingClientRect().top;
  function bot(i) { return sepEls[i].getBoundingClientRect().bottom - frameTop; }
  function top(i) { return sepEls[i].getBoundingClientRect().top - frameTop; }
  const slots = [];
  for (let k = 0; k < WPN_MAX_DISPLAY; k++) {
    const t = bot(k + 1), b = top(k + 2);
    slots.push({ top: t, height: Math.max(0, b - t) });
  }
  const cmTop = bot(0), cmBot = top(1);
  const icoTop = bot(1) + 20, icoBot = top(sepEls.length - 1) - 20;
  w.postMessage({ mfd: true, type: 'wpn-layout', layout: 'full', slots: slots,
                  cmTop: cmTop, cmHeight: cmBot - cmTop,
                  iconTop: icoTop, iconHeight: icoBot - icoTop }, '*');
}
// Full-view WPN nav labels (shell-owned, since pagination is shell state): left key-0 is MAIN
// on page 0 / PREV after; right key-0 is NEXT when the loadout overflows the page. ARM/SAFE and
// A/A/A-G (docs/radar-master-arms.md) are unconditional, unlike NEXT — always shown, on
// right[1..4] (weapon rows occupy left[1..5]; right[1..4] are otherwise unused in full-view WPN).
// Since this whole function reruns every loadout tick (not just on a page change), passing `mark`
// from the current wpnData.masterArmsOn/combatMode here IS the live update — no separate
// re-apply-in-place step is needed the way FLW's markFollowLabels needs one (FLW's labels persist
// across ticks; WPN's don't).
// Rebuilding this tears down and recreates every label (see the comment on renderSoiCursor() below),
// so it's worth skipping when nothing that actually affects the output moved — it otherwise reruns
// on every single loadout tick (docs/web-efficiency-audit.md finding 03). `force` is for the two
// page-entry call sites: navigating onto WPN must always render even if the key happens to match
// whatever was last drawn before the pilot left the page (the labels themselves are long gone by
// then, replaced by whatever page was shown in between).
let wpnNavLabelsKey = null;
function placeWpnNavLabels(force) {
  const total = (wpnData.items || []).length;
  const maxPage = Math.max(0, Math.ceil(total / WPN_MAX_DISPLAY) - 1);
  const cur = Math.min(Math.max(wpnPage, 0), maxPage);
  const key = cur + '|' + maxPage + '|' + wpnData.masterArmsOn + '|' + wpnData.combatMode;
  if (!force && key === wpnNavLabelsKey) return;
  wpnNavLabelsKey = key;

  overlayEl.querySelectorAll('.overlay-item, .wpn-decor').forEach(function(el) { el.remove(); });
  delete keyBanks.left[0].dataset.action;
  delete keyBanks.right[0].dataset.action;
  placeOverlayLabel('left', 0, cur > 0 ? 'PREV' : 'MAIN', cur > 0 ? 'wpn-prev' : 'main');
  if (cur < maxPage) placeOverlayLabel('right', 0, 'NEXT', 'wpn-next');
  placeOverlayLabel('right', 1, 'ARM',  'master-arms-on',  wpnData.masterArmsOn === true);
  placeOverlayLabel('right', 2, 'SAFE', 'master-arms-off', wpnData.masterArmsOn === false);
  // No ALL label — holding A/A or A/G already resets to ALL (see PollTapHold in Keybinds.cs), so
  // ALL just reads as neither of these two lit, the same way it does for the keybinds themselves.
  placeOverlayLabel('right', 3, 'A/A', 'combat-mode-aa', wpnData.combatMode === 'aa');
  placeOverlayLabel('right', 4, 'A/G', 'combat-mode-ag', wpnData.combatMode === 'ag');
  placeWpnDecorators();
  // The rebuild above just threw away every label, including whichever one carried the SOI cursor's
  // mark — re-apply it. Unreachable on the early-return fast path above, where nothing was thrown
  // away in the first place.
  renderSoiCursor();
}

// Purely decorative — a word + triangle above/below, centered in the gap BETWEEN a control pair
// rather than on either key (docs/radar-master-arms.md; also reused for MAP's Z+/Z- as ZOOM).
// Vertically centered on the separator between the
// pair's two keys (sepElsRight[2] sits between right[1]/ARM and right[2]/SAFE; sepElsRight[4]
// between right[3]/A-A and right[4]/A-G; sepEls[4] between left[3]/Z+ and left[4]/Z- — each side's
// array has index i+1 = below key i). Horizontally centered on the pair's own labels rather than
// sharing their right:16px anchor — ARM/SAFE/A-A/A-G/Z+/Z- are unpadded nowrap text right-aligned
// to that edge, so two different-width words (e.g. "ARM" vs "SAFE") don't share a center; anchoring
// the decorator to that same edge made it hug the narrower word's edge instead of sitting in the
// middle of the pair.
function placeWpnDecorator(bank, sepIndex, word, upPoints, downPoints) {
  const sep = (bank === 'right' ? sepElsRight : sepEls)[sepIndex];
  const labelA = overlayEl.querySelector('[data-key="' + bank + (sepIndex - 1) + '"]');
  const labelB = overlayEl.querySelector('[data-key="' + bank + sepIndex + '"]');
  if (!sep || !labelA || !labelB) return;
  const oRect = overlayEl.getBoundingClientRect();
  const sRect = sep.getBoundingClientRect();
  const aRect = labelA.getBoundingClientRect();
  const bRect = labelB.getBoundingClientRect();
  const centerX = ((aRect.left + aRect.right) / 2 + (bRect.left + bRect.right) / 2) / 2;

  const el = document.createElement('div');
  el.className = 'wpn-decor';
  el.style.top = (sRect.top + sRect.height / 2 - oRect.top) + 'px';
  el.innerHTML =
    '<svg width="12" height="8" viewBox="0 0 12 8"><polygon points="' + upPoints + '" fill="currentColor"/></svg>' +
    '<div class="wpn-decor-word">' + word + '</div>' +
    '<svg width="12" height="8" viewBox="0 0 12 8"><polygon points="' + downPoints + '" fill="currentColor"/></svg>';
  overlayEl.appendChild(el);
  el.style.right = 'auto';
  el.style.left = (centerX - oRect.left - el.offsetWidth / 2) + 'px';
}
function placeWpnDecorators() {
  placeWpnDecorator('right', 2, 'MASTER', '6,0 12,8 0,8', '0,0 12,0 6,8');
  placeWpnDecorator('right', 4, 'MODE',   '6,0 12,8 0,8', '0,0 12,0 6,8');
}

// TGP's full-view nav (docs/tgp-manual-control.md's NAV additions, docs/tgp-single-target-view.md's
// VIEW toggle) — not the generic fullViewSlot sweep every other single-MAIN page uses: MAN and
// CLR/IR/WTV/STV light dynamically off tgpMarks(), so like WPN's ARM/SAFE/A-A/A-G (NAV.wpn is empty
// by design) they're hand-placed here rather than carrying a static `mark` in NAV.tgp. Left bank is
// the "go somewhere else" column — MAIN, CFG, the three one-shot actions (TRK/RST/STP), and MAN
// (a blind toggle, no destination); right bank is the "change how the feed looks" column — WTV/STV,
// CLR/IR, and Z+/Z-, in that reading order. Called once on page entry (showPage, force=true) and
// again on every tgp telemetry tick so the highlight tracks live state — same rebuild-guard shape
// as placeWpnNavLabels above (docs/web-efficiency-audit.md finding 03): only MAN/CLR/IR/WTV/STV
// actually change between calls, so the tick-driven calls skip the full teardown/rebuild when none
// of them have.
let tgpNavLabelsKey = null;
function placeTgpNavLabels(force) {
  const marks = tgpMarks();
  const key = marks.man + '|' + marks.clr + '|' + marks.ir + '|' + marks.wtv;
  if (!force && key === tgpNavLabelsKey) return;
  tgpNavLabelsKey = key;

  overlayEl.querySelectorAll('.overlay-item, .wpn-decor').forEach(function(el) { el.remove(); });
  placeOverlayLabel('left', 0, NAV.tgp[0].label, NAV.tgp[0].action);
  placeOverlayLabel('left', 1, NAV.tgp[1].label, NAV.tgp[1].action);
  // TRK/RST/STP — page-button twins of the Point Track / Manual Control Reset keybinds
  // (docs/tgp-manual-control.md) and the MARK STEER POINT command (docs/steer-points.md).
  placeOverlayLabel('left', 2, 'TRK', 'tgp-point-track');
  placeOverlayLabel('left', 3, 'RST', 'tgp-manual-reset');
  placeOverlayLabel('left', 4, 'STP', 'tgp-mark-steerpoint');
  // MAN (issue #81) — the left bank's 6th slot, right after STP. A blind toggle, unlike
  // CLR/IR/WTV/STV's explicit-state pairs: pressing it flips manual mode either way.
  placeOverlayLabel('left', 5, 'MAN', 'tgp-manual-toggle', marks.man);
  // WTV/STV (issue #81, docs/tgp-single-target-view.md) — the right bank's first pair, with a
  // VIEW decorator between them.
  placeOverlayLabel('right', 0, 'WTV', 'tgp-view-wtv', marks.wtv);
  placeOverlayLabel('right', 1, 'STV', 'tgp-view-stv', marks.stv);
  placeOverlayLabel('right', 2, 'CLR', 'tgp-ir-off',     marks.clr);
  placeOverlayLabel('right', 3, 'IR',  'tgp-ir-on',      marks.ir);
  placeWpnDecorator('right', 1, 'VIEW', '6,0 12,8 0,8', '0,0 12,0 6,8');
  placeWpnDecorator('right', 3, 'IMG',  '6,0 12,8 0,8', '0,0 12,0 6,8');
  // Z+/Z- (manual camera zoom, docs/tgp-manual-control.md's remote-ready SetZoom(dir, on)).
  placeOverlayLabel('right', 4, 'Z+', 'tgp-zoom-in');
  placeOverlayLabel('right', 5, 'Z-', 'tgp-zoom-out');
  placeWpnDecorator('right', 5, 'ZOOM', '6,0 12,8 0,8', '0,0 12,0 6,8');
  // Translucent pill behind every one of THIS page's own labels (mfd.css's .overlay-item.tgp-scrim)
  // — the live picture behind them runs full-bleed (tgp.css), unlike every other page's plain
  // background. Safe to sweep all .overlay-item here: this function just cleared and is the only
  // thing populating #overlay while TGP full view is showing.
  overlayEl.querySelectorAll('.overlay-item').forEach(function(el) { el.classList.add('tgp-scrim'); });
}

// DOC's own full-view nav (issue #82 follow-up) — hand-placed like placeTgpNavLabels above, not the
// generic NAV[name] sweep, since which extras show depends on live view state (docView) rather than
// a fixed list: MAIN/MD (NAV.doc, always) then INDX/PREV/NEXT — only while an image is actually
// open, so they're not left clickable-but-inert over an index with nothing to act on. All left-bank,
// which doubles as this page's own overflow-avoidance:
// at most 5 items, always under fullViewSlot's 6-per-bank ceiling.
function placeDocNavLabels(force) {
  if (!force && docView === docNavLabelsKey) return;
  docNavLabelsKey = docView;
  overlayEl.querySelectorAll('.overlay-item, .wpn-decor').forEach(function(el) { el.remove(); });
  placeOverlayLabel('left', 0, NAV.doc[0].label, NAV.doc[0].action);   // MAIN
  placeOverlayLabel('left', 1, NAV.doc[1].label, NAV.doc[1].action);   // MD
  if (docView === 'image') {
    placeOverlayLabel('left', 2, 'INDX', 'doc-indx');
    placeOverlayLabel('left', 3, 'PREV', 'doc-prev');
    placeOverlayLabel('left', 4, 'NEXT', 'doc-next');
  }
}
// Split-pane MASTER/MODE: unlike full view's fixed right2/right4, a split pane's ctrl pair can land
// on any of its 4 item slots depending on pagination (buildWpnSplitPages) — found here by id rather
// than a hardcoded position. buildWpnSplitPages pads so a pair never straddles a PAGE boundary, but
// WPN_SPLIT_MAX=4 doesn't guarantee it stays on one BANK — a pair can still straddle L.items[1]/[2]
// (the left/right column boundary), where no sensible "between" position exists; skipped rather than
// drawn somewhere wrong (a rare pagination edge case, not the common case).
function placeWpnPaneDecorator(L, slots, idA, idB, word) {
  const i0 = slots.findIndex(function(s) { return s.id === idA; });
  const i1 = slots.findIndex(function(s) { return s.id === idB; });
  if (i0 < 0 || i1 < 0) return;
  const a = L.items[i0], b = L.items[i1];
  if (!a || !b || a.bank !== b.bank || Math.abs(a.index - b.index) !== 1) return;
  placeWpnDecorator(a.bank, Math.max(a.index, b.index), word, '6,0 12,8 0,8', '0,0 12,0 6,8');
}
// MAP's own pane-pagination twin: same "found by action, skip if the pair straddles a
// page or a bank" reasoning as placeWpnPaneDecorator above, adapted to mapNavPaneSlice's flat
// { positions, cells } shape rather than buildWpnSplitPages' slot list. A pair CAN straddle a page
// boundary here (mainPageSizes is a plain even-fill, no pairing awareness) — when it does, the
// decorator just doesn't render on either page, same as a WPN pair straddling a bank does.
function placeMapPaneDecorator(positions, cells, actionA, actionB, word) {
  const i0 = cells.findIndex(function(c) { return c && c.action === actionA; });
  const i1 = cells.findIndex(function(c) { return c && c.action === actionB; });
  if (i0 < 0 || i1 < 0) return;
  const a = positions[i0], b = positions[i1];
  if (!a || !b || a.bank !== b.bank || Math.abs(a.index - b.index) !== 1) return;
  placeWpnDecorator(a.bank, Math.max(a.index, b.index), word, '6,0 12,8 0,8', '0,0 12,0 6,8');
}
// MAP's twin — ZOOM between Z+/Z-, same word+triangle treatment. Takes Z+'s own
// physical key ({bank,index}) rather than hardcoding one: full view and each split pane/orientation
// put Z+ on a different physical key (split-keymap.js's paneKey), but SPLIT_SLOTS.map always keeps
// Z+/Z- adjacent (slot 0/1) on the same bank, so the separator directly below Z+ (index+1) is
// always the one between them, in every context.
function placeMapDecorators(zinKey) {
  placeWpnDecorator(zinKey.bank, zinKey.index + 1, 'ZOOM', '6,0 12,8 0,8', '0,0 12,0 6,8');
}
// MAP's ROUTE decorator — R+/R- switch the active waypoint route, same word+triangle
// treatment as ZOOM. Takes R+'s own physical key; in full view SPLIT_SLOTS doesn't apply (MAP is
// paginated in split, see mapNavPaneSlice/placeMapPaneDecorator instead), so this is full-view only.
function placeMapRouteDecorator(rPlusKey) {
  placeWpnDecorator(rPlusKey.bank, rPlusKey.index + 1, 'ROUTE', '6,0 12,8 0,8', '0,0 12,0 6,8');
}
// MAP's context navigation decorator: WYPT between W+/W- for route progress, STRP between S+/S-
// for steer-point selection. Takes the plus action's physical key; full-view only.
function placeMapWptDecorator(wPlusKey, word) {
  placeWpnDecorator(wPlusKey.bank, wPlusKey.index + 1, word, '6,0 12,8 0,8', '0,0 12,0 6,8');
}
// RDR's twin — RANGE between R+/R-, same word+triangle treatment. Takes R+'s
// own physical key, same reasoning as placeMapDecorators: SPLIT_SLOTS.rdr keeps R+/R- adjacent
// (slot 1/2) on the same bank in every context, so index+1 is always the separator between them.
function placeRdrDecorators(rPlusKey) {
  placeWpnDecorator(rPlusKey.bank, rPlusKey.index + 1, 'RANGE', '6,0 12,8 0,8', '0,0 12,0 6,8');
}

// ── App-wide orientation ─────────────────────────────────────────────────────────────
// A media query INSIDE an iframe evaluates against that iframe's own box, so a split
// pane (wide + short) would wrongly read landscape even when the device is portrait.
// To keep portrait/landscape rules tied to the WHOLE APP regardless of split state, the
// shell is the single source of truth: it reads the window orientation, tags its own
// <body class="portrait|landscape">, and forwards the value to each pane iframe so they
// tag their own <body> identically. Bare pages key their orientation CSS off that class
// instead of @media (orientation).
const orientMq = window.matchMedia('(orientation: portrait)');
function appOrientation() { return orientMq.matches ? 'portrait' : 'landscape'; }
function applyShellOrientation() {
  document.body.classList.toggle('portrait',  orientMq.matches);
  document.body.classList.toggle('landscape', !orientMq.matches);
}
function forwardOrientationToPane(iframe) {
  if (iframe && iframe.contentWindow)
    iframe.contentWindow.postMessage({ mfd: true, type: 'orient', orientation: appOrientation() }, '*');
}
function broadcastOrientation() { paneIframes.forEach(forwardOrientationToPane); forwardOrientationToPane(pageFrame); }
orientMq.addEventListener('change', function() { applyShellOrientation(); broadcastOrientation(); });
applyShellOrientation();

// Extension nav discovery (docs/extensions-api.md) — fetches /ext-manifest and merges installed
// extensions into NAV.ext / NAV[<id>]. At boot only the session restore at the bottom waits on it;
// also re-run every time EXT is clicked (the 'ext' case below) to pick up an extension that
// registered after this tab loaded.
const extNavLoaded = ExtNav.load(NAV);

// The leader's TGT/TD and SQD/STAT switches (td-nav.js) — rides the relayed 'sqd-state' push and keeps
// them in sync with live squad leadership.
TdNav.start(NAV, function () {
  if (splitMode) renderSplitLabels();
  else if (TdNav.PAGES.indexOf(currentPage) !== -1) showPage(currentPage);
});

// On pane iframe load, push the latest snapshot for whichever page that pane is
// rendering — the page may have been mid-update at the moment its iframe started
// loading — plus the current app orientation (every bare page can use it).
paneIframes.forEach(function(iframe, idx) {
  iframe.addEventListener('load', function() {
    if (!splitMode) return;
    forwardOrientationToPane(iframe);
    const page = panePages[idx];
    if      (page === 'main') forwardStatusToPanes();
    else if (page === 'avn')  forwardAvnToPanes();
    else if (page === 'afm')  forwardAfmToPanes();
    else if (page === 'tgp')  forwardTgpToPanes();
    else if (page === 'rwr')  { forwardRwrToPanes(); forwardMwToPanes(); }
    else if (page === 'rdr')  forwardRdrToPanes();
    else if (page === 'hsd')  forwardHsdToPanes();
    else if (page === 'hud')  forwardHudOptionsToPanes();
    else if (page === 'tgt')  { forwardTgtToPanes(); forwardTgtTargetsToPanes(); }
    else if (page === 'bdf')  forwardBdfToPanes();
    else if (page === 'pal')  forwardPalToPanes();
    else if (page === 'mis')  forwardMisToPanes();
    else if (page === 'obj')  forwardObjToPanes();
    else if (page === 'akf')  forwardAkfToPanes();
    else if (WPT_PAGES.indexOf(page) !== -1) forwardWptToPanes();
    else if (page === 'adi')  forwardAdiToPanes();
    else if (page === 'hsi')  { forwardAdiToPanes(); forwardWptToPanes(); }
    else if (page === 'wpn')  { forwardWpnToPanes(); forwardCmToPanes(); forwardWpnLayoutToPanes(); }
    else if (page === 'sqd')  forwardServerPlayersToPanes();
    else if (page === 'stat') forwardStatToPanes();
    else if (ExtNav.isExtensionPage(page)) {
      forwardExtToPanes(page); forwardExtEventToPanes(page);
      extVisibleSent.delete(iframe.contentWindow); syncExtViews();   // a fresh document missed it
    }
    // Not mutually exclusive with the chain above — 'tgt' needs both its own catch-up AND these.
    if (SQD_STATE_PAGES.indexOf(page) !== -1) forwardSqdStateToPanes();
    if (TD_STATE_PAGES.indexOf(page) !== -1) forwardTdStateToPanes();
    if (SYSDMG_PAGES.indexOf(page) !== -1) forwardSysdmgToPanes();
    // docs/page-cursor.md, docs/map-cursor.md: a fresh document means a fresh message listener, so
    // any earlier cursor-focus post (sent the moment this pane's src changed, before its script had
    // attached one) was silently dropped — a straight re-run of syncCursorFocus() wouldn't resend it
    // either, since contentWindow's identity survives the reload and the target-unchanged check
    // would no-op. Resend directly, bypassing that dedup, whenever this freshly-loaded pane is the
    // one eligible.
    if (PAD_CURSOR_PAGES[page] && focusedCursorWindow() === iframe.contentWindow)
      iframe.contentWindow.postMessage({ mfd: true, action: 'cursor-focus', on: true }, '*');
  });
});

// Full-view frame load: push the current snapshot once it's ready (it may have started loading
// mid-update, or its src just switched between frame pages), plus orientation + layout geometry.
pageFrame.addEventListener('load', function() {
  if (splitMode || !frameUrlFor(currentPage)) return;
  forwardOrientationToPane(pageFrame);
  if (currentPage === 'wpn')      { forwardWpnLayoutToFrame(); forwardWpnToFrame(); forwardCmToFrame(); }
  else if (currentPage === 'tgp') { forwardTgpToFrame(); }
  else if (currentPage === 'avn') { forwardAvnLayoutToFrame(); forwardAvnToFrame(); }
  else if (currentPage === 'afm') { forwardAfmLayoutToFrame(); forwardAfmToFrame(); }
  else if (currentPage === 'rwr') { forwardRwrToFrame(); forwardMwToFrame(); }
  else if (currentPage === 'rdr') { forwardRdrToFrame(); }
  else if (currentPage === 'hsd') { forwardHsdToFrame(); }
  else if (currentPage === 'hud') { forwardHudOptionsToFrame(); }
  else if (currentPage === 'tgt') { forwardTgtToFrame(); forwardTgtTargetsToFrame(); }
  else if (currentPage === 'bdf') { forwardBdfToFrame(); }
  else if (currentPage === 'pal') { forwardPalToFrame(); }
  else if (currentPage === 'mis') { forwardMisToFrame(); }
  else if (currentPage === 'obj') { forwardObjToFrame(); }
  else if (currentPage === 'akf') { forwardAkfToFrame(); }
  else if (WPT_PAGES.indexOf(currentPage) !== -1) { forwardWptToFrame(); }
  else if (currentPage === 'adi') { forwardAdiToFrame(); }
  else if (currentPage === 'hsi') { forwardAdiToFrame(); forwardWptToFrame(); }
  else if (currentPage === 'sqd') { forwardServerPlayersToFrame(); }
  else if (currentPage === 'stat') { forwardStatToFrame(); }
  else if (ExtNav.isExtensionPage(currentPage)) {
    forwardExtToFrame(currentPage); forwardExtEventToFrame(currentPage);
    extVisibleSent.delete(pageFrame.contentWindow); syncExtViews();   // a fresh document missed it
  }
  // Not mutually exclusive with the chain above — see the pane-load handler's own comment.
  if (SQD_STATE_PAGES.indexOf(currentPage) !== -1) forwardSqdStateToFrame();
  if (TD_STATE_PAGES.indexOf(currentPage) !== -1) forwardTdStateToFrame();
  if (SYSDMG_PAGES.indexOf(currentPage) !== -1) forwardSysdmgToFrame();
  // docs/page-cursor.md: full-view TGT/HUD render in the shared #page-frame, which reloads (fresh
  // document, fresh listener) on every navigation onto the page — same dropped-cursor-focus gap
  // the split-pane fix above closes, just for the full-view frame instead of a pane.
  if (PAD_CURSOR_PAGES[currentPage] && focusedCursorWindow() === pageFrame.contentWindow)
    pageFrame.contentWindow.postMessage({ mfd: true, action: 'cursor-focus', on: true }, '*');
});

// Top-right indicator stack (PINNED). pinnedLayout is the pinned arrangement (captureArrangement's
// shape), or null when nothing is pinned. indicatorOrder records the chronological order indicators were turned on — the first activated
// stays at the right edge and later arrivals stack to its left, matching how chips render with
// flex-direction:row-reverse on #mfd-indicators. (FOLLOW was once a chip here too; it now lights
// its own FLW label instead — markFollowLabels.)
const indicatorsEl = document.getElementById('mfd-indicators');
let pinnedLayout  = null;
// Map follow state, mirrored from the map iframe(s) via postMessage: one for the full-view map,
// and one per pane in a split, since each MAP pane follows independently. Both drive the FLW label.
let followOn      = false;
let paneFollowOn  = [false, false];
// Grid overlay state, mirrored the same way — one for the full-view map, one per pane.
// Default false (fresh-pane guess before the pane reports its own persisted state on load) since
// the grid defaults off.
let gridOn        = false;
let paneGridOn    = [false, false];
// TGP SLEW armed state (issue #103), mirrored the same way — the SLEW label flashes while armed.
let slewOn        = false;
let paneSlewOn    = [false, false];
let indicatorOrder = [];   // ['pinned'] — kept a list, since the stack is built to hold more
// Last non-pinned arrangement we left to jump to pinnedLayout via SWAP. Lets the second SWAP
// press return there. Cleared whenever the pin itself changes (re-pin or unpin) since
// the partner relationship is tied to the current pin.
let swapPartner   = null;
// WAKE LOCK FAILED text (docs/screen-wake-lock.md) — set by the wake controller's onError below,
// cleared by its own 5s timer or by renderIndicators() the next time it's re-rendered false.
let wakeLockError = '';
let wakeLockErrorTimer = null;

// Screen wake-lock toggle (docs/screen-wake-lock.md) — the WAKE top function key. onState lights
// the key amber while the preference is on (regardless of whether a lock is actually held from
// moment to moment — e.g. briefly released while the tab is hidden); onError surfaces the 5s
// WAKE LOCK FAILED chip through the existing indicator stack above.
const wakeKey = keyBanks.top[2];
const wakeController = WakeLock.createBrowserController({
  onState: function (state) {
    if (!wakeKey) return;
    wakeKey.classList.toggle('on', state.enabled);
    wakeKey.title = state.enabled ? 'Allow screen sleep' : 'Keep screen awake';
  },
  onError: function (error) {
    console.error('Wake lock failed:', error);
    wakeLockError = 'WAKE LOCK FAILED';
    renderIndicators();
    if (wakeLockErrorTimer !== null) clearTimeout(wakeLockErrorTimer);
    wakeLockErrorTimer = setTimeout(function () {
      wakeLockError = '';
      wakeLockErrorTimer = null;
      renderIndicators();
    }, 5000);
  },
});

// Pin an arrangement, resetting the SWAP cycle (the partner is tied to the pin). Appending to
// indicatorOrder lands PINNED to the LEFT of any chip activated earlier, and to the right of any
// activated later this session.
function setPin(arr) {
  pinnedLayout = arr;
  swapPartner = null;
  if (indicatorOrder.indexOf('pinned') === -1) indicatorOrder.push('pinned');
  renderIndicators();
}

// Drop the pin (and its SWAP partner) and pull the PINNED chip.
function clearPin() {
  pinnedLayout = null;
  swapPartner = null;
  indicatorOrder = indicatorOrder.filter(function(x) { return x !== 'pinned'; });
  renderIndicators();
}

function indicatorVisible(name) {
  // PINNED shows while the screen matches the pinned arrangement. (FOLLOW is shown on the FLW
  // label itself — see markFollowLabels.)
  if (name === 'pinned') {
    return pinnedLayout !== null && LayoutPin.sameArrangement(captureArrangement(), pinnedLayout);
  }
  return false;
}

// FOLLOW is shown by lighting the FLW label in the engaged amber, rather than by a separate chip in
// the corner: the state belongs to the control that sets it, and the F-35 already reads that way
// (.nav-item.on there, the same amber outline .overlay-item.on gives here). It also scales to a
// split for free — each pane's own FLW carries its own pane's state, where the corner chips needed
// a per-pane box and a set of anchoring rules to say the same thing.
//
// Toggles the class in place instead of re-rendering: the labels are rebuilt often (page changes,
// loadout ticks), and this is called from those same paths.
function markFollowLabels() {
  ['left', 'right'].forEach(function(side) {
    (keyBanks[side] || []).forEach(function(k) {
      if (k.dataset.action !== 'flw') return;
      // In a split each pane's FLW reports its own pane; in full view there is one map.
      const on = splitMode ? !!paneFollowOn[k.dataset.pane === 'bot' ? 1 : 0] : followOn;
      const el = overlayEl.querySelector('.overlay-item[data-key="' + k.dataset.pos + '"]');
      if (el) el.classList.toggle('on', on);
    });
  });
}
// GRID's twin of markFollowLabels — same "light the label, not a corner chip" reasoning.
function markGridLabels() {
  ['left', 'right'].forEach(function(side) {
    (keyBanks[side] || []).forEach(function(k) {
      if (k.dataset.action !== 'grid') return;
      const on = splitMode ? !!paneGridOn[k.dataset.pane === 'bot' ? 1 : 0] : gridOn;
      const el = overlayEl.querySelector('.overlay-item[data-key="' + k.dataset.pos + '"]');
      if (el) el.classList.toggle('on', on);
    });
  });
}
// SLEW's twin of markGridLabels: lit amber while armed, and blinking so the pilot sees the map is
// waiting for a click.
function markSlewLabels() {
  ['left', 'right'].forEach(function(side) {
    (keyBanks[side] || []).forEach(function(k) {
      if (k.dataset.action !== 'slew') return;
      const on = splitMode ? !!paneSlewOn[k.dataset.pane === 'bot' ? 1 : 0] : slewOn;
      const el = overlayEl.querySelector('.overlay-item[data-key="' + k.dataset.pos + '"]');
      if (el) el.classList.toggle('blink', on);
    });
  });
}
// Paint a "PAGE x/y" chip in the bottom-right of each pane showing MAIN with more than one page
// (mainPageSizes) — the split twin of WPN's #page-ind, but drawn on the shared overlay rather than
// inside the /main iframe: MAIN's pagination is bezel/shell state, not anything the page itself
// knows, so there's nothing to forward in. Split mode only.
function renderPaneMainPageInd() {
  const pages = mainPageSizes().length;
  [0, 1].forEach(function(i) {
    const box = document.getElementById(i === 0 ? 'mainpage-top' : 'mainpage-bot');
    const on = splitMode && panePages[i] === 'main' && pages > 1;
    box.innerHTML = on ? '<div class="mfd-chip">PAGE ' + (paneMainPage[i] + 1) + '/' + pages + '</div>' : '';
    box.classList.toggle('show', on);
  });
}
// Re-apply follow state to the FLW label(s). Called whenever follow state, pane pages, or split
// mode change — the name is kept because those call sites all mean "follow may have changed".
function refreshFollowIndicator() {
  markFollowLabels();
  markGridLabels();
  markSlewLabels();
  renderIndicators();
  renderPaneMainPageInd();
}

function renderIndicators() {
  indicatorsEl.innerHTML = '';
  indicatorOrder.forEach(function(name) {
    if (!indicatorVisible(name)) return;
    const el = document.createElement('div');
    el.className = 'mfd-indicator';
    el.textContent = 'PINNED';
    indicatorsEl.appendChild(el);
  });
  // WAKE LOCK FAILED (docs/screen-wake-lock.md): a transient failure message, not a named
  // persistent state like PINNED, so it rides alongside indicatorOrder rather than joining it —
  // wakeLockError clears itself on its own timer (see the wake controller's onError below).
  if (wakeLockError) {
    const el = document.createElement('div');
    el.className = 'mfd-indicator error';
    el.textContent = wakeLockError;
    indicatorsEl.appendChild(el);
  }
}

// Latest loadout snapshot mirrored from the map iframe (postMessage). Even when WPN isn't
// in view we keep it fresh, so opening the page renders immediately without a round-trip.
let wpnData      = { items: [], selWeapon: null, softGun: null, softRel: null, masterArmsOn: true, combatMode: 'all' };
let wpnPage = 0;             // 0-indexed page for the weapon list pagination (full-view nav state)
const WPN_MAX_DISPLAY = ClassicPaging.WPN_MAX_DISPLAY;   // weapons per page = 5 line-select slots (keys 1..5)

// Full-view twin of selWeaponPage() — same lookup, the layout's own page size.
function selWpnPageFull() {
  return ClassicPaging.pageOfSelection(wpnData.items, wpnData.selWeapon, WPN_MAX_DISPLAY);
}

// Latest countermeasures snapshot mirrored from the map iframe.
let cmData = { flares: -1, flaresMax: -1, ewKJ: -1, ewKJMax: -1, cmCat: 0 };

// Latest TGP feed state mirrored from the map iframe. False until the first frame is
// produced, and back to false during the 3-second post-loss hold's expiry. tgpQuality/tgpData
// are the HQ-mode stat overlay (docs/tgp-high-quality-mode.md) — data is null whenever there's
// no lock, regardless of quality.
let tgpActive = false;
let tgpResolution = 'native';
let tgpQuality = 'native';
let tgpData = null;
let tgpManual = false;   // docs/tgp-manual-control.md — TgpManualControl.ManualMode, mirrored for the TGP page's status indicator
let tgpStv = false;      // docs/tgp-single-target-view.md — TgpSingleTargetView.Stv (issue #81), mirrored for the WTV/STV NAV highlight

// DOC's own index-vs-image view state (issue #82 follow-up) — page-internal UI state with no game-
// telemetry equivalent, so doc.js reports it up itself ('doc-view' messages) rather than the shell
// deriving it from a relayed frame the way wpnData/tgpData above are. docView is the full-view
// #page-frame's own state; paneDocView tracks each split pane independently, same "one state per
// surface" shape as paneGridOn. Both default to 'index' — INDX/NEXT/PREV only ever exist to act on
// an open image, so nothing is lost defaulting to the state that hides them.
let docView = 'index';
let paneDocView = ['index', 'index'];
let docNavLabelsKey = null;

// MAN/CLR/IR/WTV/STV highlight state (docs/tgp-manual-control.md's NAV additions,
// docs/tgp-single-target-view.md's VIEW toggle) — the actual rule lives in tgp-marks.js (shared
// with f35.js's own equivalent, so the two can't drift). tgpData is only ever {cnt:0} with no lock
// and no manual mode (TelemetryJson.cs's TgpBlock).
function tgpMarks() {
  return TgpMarks.tgpMarks(tgpData ? tgpData.cnt : 0, tgpManual, tgpData && tgpData.ir, tgpStv);
}

// Latest published slice per installed extension (docs/extensions-api.md), keyed by extension
// id — mirrored from the map iframe the same way as every other slice above, just for a
// runtime-discovered set of keys instead of one fixed field.
const extData = {};
const extEventData = {};

// Latest selected-target list mirrored from the map iframe. The TGT page renders it under its
// filters (forwardTgtTargetsToFrame) — the whole list, unpaginated, since that page scrolls.
let targetsData = { targets: [], focusedTargetId: 0, metric: false };

// Latest avionics snapshot mirrored from the map iframe. name = aircraft display name (also
// the key for /airframe + /airframe-layout); parts = the live HP list from the snapshot;
// failures = list of failure-message strings currently active (e.g. ["LEFT ENGINE FIRE"]).
// Latest AVN snapshot, mirrored from the map iframe's SSE feed. The shell keeps only this
// state (the forwarders read it); all rendering — silhouette, failure labels, FUEL/THROTTLE
// bars, the failure-label parsing/placement, the /airframe layout cache — lives in src/web/pages/avn/.
// The adi slice (docs/adi-hsi-pages.md) for ADI and HSI; null until the first frame.
let adiData = null;
let avnData = { name: null, parts: null, failures: null, pylons: null, fuel: -1, throttle: -1, heat: -1, heatColor: null, rpm: -1, hasAb: false, abStart: 1, eng: null, metric: true, gearDown: false, radar: false, guns: false, ignition: false, assist: false, turret: false, nvg: false, navLights: false };

// Latest RWR emitters + incoming missiles, mirrored from the map iframe's SSE feed. The shell
// keeps only this state (the forwarders read it); all scope SVG rendering lives in src/web/pages/rwr/.
let rwrData = { items: [] };
let mwData  = { items: [], metric: false };

// Latest RDR B-scope block (docs/rdr-page.md), mirrored from the map iframe's SSE feed. present is
// false when the aircraft has no radar; the page draws its own scale/contacts from range/cone/items.
let rdrData = { present: false, range: 0, cone: 0, metric: false, radarOn: false, levelTime: 0, hdg: 0, items: [], pb: [], focusedTargetId: 0 };
let hsdData = { metric: false, items: [], threats: [], focusedTargetId: 0 };

// Latest TGT filter state, mirrored from the map iframe's SSE feed. The shell keeps only this
// state and forwards it to the frame; the page renders the toggles + POSTs the tgt.* commands.
let tgtData = { present: false };

// Squad roster/role state and Target Designator state (docs/sse-push-refactor.md), mirrored from
// the map iframe's SSE feed — the one relayed push SQD/WPT/TGT/TD/STAT all read instead of each polling
// /squad (and TGT/TD /td-state too) independently. null until the first push arrives (the
// forwarders below skip a null cache rather than sending a page a bogus empty snapshot — a freshly
// loaded page's own bootstrap fetch covers that brief gap instead).
let sqdStateData = null;
let tdStateData = null;
let hudOptionsData = null;
let sysdmgData = null;
let serverPlayersData = null;
let statData = null;
let themesData = null;

// Latest BDF faction-forces state, mirrored from the map iframe's SSE feed (docs/bdf-page.md).
// The shell keeps only this state and forwards it to the frame or the pane showing it.
let bdfData = { present: false };
// Same, for PAL — the PRIMEVA faction's panel (docs/bdf-page.md).
let palData = { present: false };

// MIS mission-info panel (docs/md-pages.md), mirrored the same way.
let misData = { present: false };
// OBJ active-objectives list (docs/md-pages.md), mirrored the same way.
let objData = { present: false };

// AKF advanced kill feed (docs/akf-page.md), mirrored the same way — no present:false gate (an
// empty session just reads as all-zero).
let akfData = { all: [], player: [], kills: { aircraft: 0, ship: 0, vehicle: 0, building: 0 },
                 value: 0, fundsGained: 0, fundsSpent: 0 };

// WPT waypoints/routes readout — the widened 'mapinfo' slice (mission/grid/x/z/hdg/
// ox/oy), mirrored the same way as OBJ/MIS. Unlike those, WPT isn't the only consumer — the map
// page itself derives the same values straight from its own frame — but WPT is a separate
// document/iframe, so it needs its own copy forwarded the same way every other page's data is.
let mapInfoData = { mission: null, grid: null, x: null, z: null, hdg: null, ox: null, oy: null };

function clearKeyActions() {
  // Only the page-dynamic banks (left/right) get cleared between pages. The top and bottom
  // banks hold page-independent controls (fullscreen on top; PIN, SWAP, layout… on bottom)
  // whose actions are wired once at startup and must survive page switches.
  ['left', 'right'].forEach(function(bank) {
    keyBanks[bank].forEach(function(k) {
      delete k.dataset.action;
      delete k.dataset.pane;     // split-mode tag; harmless to clear unconditionally
      delete k.dataset.wname;    // weapon.select name (WPN page); clear so it never lingers
      delete k.dataset.pending;  // stub flag (EXT); clear so a later page's key isn't stuck inert
    });
  });
}

// PREV/NEXT actions across every paginated list (WPN's, MAIN's, MAP's, EXT's) — bordered
// (.overlay-item.paging) so a paging control reads as distinct from a destination label, in both
// full view and split.
const PAGING_ACTIONS = { 'wpn-prev': true, 'wpn-next': true, 'main-prev': true, 'main-next': true,
                          'map-nav-prev': true, 'map-nav-next': true,
                          'ext-nav-prev': true, 'ext-nav-next': true };

// `mark` lights the label in the engaged amber — only LAYOUT's current item uses it; every other
// label names a page rather than a state. `pending` dims a label that names a page not built yet
// (a stub) — mirrors f35.js's canDo()-driven '.nav-item.pending' so a placeholder MAIN item (e.g.
// EXT, BEZEL_EXTRAS.main) reads the same dimmed-and-inert way in both layouts.
function placeOverlayLabel(bankName, keyIndex, label, action, mark, pending) {
  const side = bankName || 'left';
  const bank = keyBanks[side];
  const k = bank && bank[keyIndex];
  if (!k) return null;

  if (action) k.dataset.action = action;
  if (pending) k.dataset.pending = '1';   // mfdButton() bails before doing anything for this key
  const el = document.createElement('div');
  el.className = 'overlay-item ' + side + (mark ? ' on' : '') + (pending ? ' pending' : '') + (PAGING_ACTIONS[action] ? ' paging' : '');
  el.textContent = label;
  el.dataset.key = side + keyIndex;   // ties the label to its physical key, so the SOI cursor can mark it

  const oRect = overlayEl.getBoundingClientRect();
  const kr = k.getBoundingClientRect();
  if (side === 'top' || side === 'bottom') {
    el.style.left = (kr.left + kr.width / 2 - oRect.left) + 'px';
    el.style.top = (side === 'top' ? 16 : oRect.height - 16) + 'px';
  } else {
    el.style.top = (kr.top + kr.height / 2 - oRect.top) + 'px';
  }
  overlayEl.appendChild(el);
  return el;
}

// Render a page: set the overlay background, (re)assign key actions, and position
// each item label next to its physical key.
function syncMapActivity() {
  if (mapFrame.contentWindow)
    mapFrame.contentWindow.postMessage({ mfd: true, action: 'map-active', on: !splitMode && currentPage === 'map' }, '*');
}
mapFrame.addEventListener('load', syncMapActivity);

function showPage(name) {
  const previousPage = currentPage;
  currentPage = name;
  syncMapActivity();
  overlayEl.classList.toggle('opaque', !!OPAQUE_PAGES[name]);
  // Stand the MAIN label up for pages with their own content in the top-left (TGT's RESET FILTER,
  // BDF's WARHEADS readout), so a horizontal label doesn't cover it. HUD clears the same corner a
  // different way — see isVmainPage below. See .overlay.vmain in mfd.css and isVmainPage below.
  overlayEl.classList.toggle('vmain', isVmainPage(name));
  syncLabelInset(pageFrame, name);
  infoBox.classList.toggle('show', name === 'main');
  const frameUrl = frameUrlFor(name);
  screenEl.classList.toggle('page-on', !!frameUrl);   // WPN/TGT/TGP/AVN render in #page-frame
  // Moving to a page #page-frame doesn't host (MAIN, MAP, ...) while leaving a page that owns a
  // live streaming resource of its own (issue #85): drop it rather than just hiding it via
  // 'page-on' above, or that resource (TGP's MJPEG feed) keeps running invisibly forever —
  // unloading fires that page's own pagehide cleanup. Scoped to STREAMING_FRAME_PAGES rather than
  // every frame page: showFramePage()'s own `src !== url` guard exists specifically so returning
  // to an ordinary page like WPT/TGT/AVN reuses its already-loaded instance instead of a full
  // reload, and unconditionally dropping pageFrame here would defeat that for every page, not
  // just the one that actually needs it.
  if (!frameUrl) unloadIfStreaming(previousPage);
  clearKeyActions();
  // Only wipe dynamic line-select labels (+ WPN's purely-decorative MASTER/MODE and MAP's ZOOM
  // labels, docs/radar-master-arms.md); static children (info-box) stay put.
  overlayEl.querySelectorAll('.overlay-item, .wpn-decor').forEach(function(el) { el.remove(); });

  if (name === 'main') {
    // MAIN_SPLIT_ITEMS — all twelve destinations (including EXT, a stub — see BEZEL_EXTRAS.main),
    // alphabetically — rather than NAV.main + BEZEL_EXTRAS.main separately: full view has room for
    // all of them at once (six left-bank keys, then the right bank), so it's the same ordering a
    // split pane pages through, just unpaginated.
    MAIN_SPLIT_ITEMS.forEach(function (item, i) {
      const bank = i < 6 ? 'left' : 'right';
      placeOverlayLabel(bank, i < 6 ? i : i - 6, item.label, item.action, item.mark, item.pending);
    });
  } else if (name === 'map') {
    // MAP_FULL_LEFT/RIGHT, not the generic NAV sweep — see their own comment.
    MAP_FULL_LEFT.forEach(function (item, i) { placeOverlayLabel('left', i, item.label, item.action); });
    // rt-next/rt-prev only show — and so only work, since clearKeyActions already wiped every key's
    // action and nothing reassigns a skipped one's — while at least one route is saved (they still
    // work with none ACTIVE, cycling into one). wpt-next/wpt-prev need a route actually active,
    // since they step ITS next waypoint. WPT (index 0) always shows regardless.
    const wptData = WaypointsStore.load();
    const hasRoutes = wptData.routes.length > 0;
    const hasActiveRoute = !!WaypointsStore.getActiveRoute();
    const hasSteerPoints = (wptData.steerPoints || []).length > 0;
    const mapRightItems = mapFullRight(hasRoutes, hasActiveRoute, hasSteerPoints);
    mapRightItems.forEach(function (item, i) { placeOverlayLabel('right', i, item.label, item.action); });
    placeMapDecorators({ bank: 'left', index: 4 });                  // ZOOM between Z+/Z- (left4/left5)
    if (hasRoutes) {
      placeMapRouteDecorator({ bank: 'right', index: 1 });           // ROUTE between R+/R- (right1/right2)
    }
    if (hasActiveRoute || hasSteerPoints) {
      const plusIndex = mapRightItems.findIndex(function (item) { return item.action === 'wpt-next'; });
      placeMapWptDecorator({ bank: 'right', index: plusIndex }, hasActiveRoute ? 'WYPT' : 'STRP');
    }
  } else if (name === 'tgp') {
    placeTgpNavLabels(true);
  } else if (name === 'doc') {
    placeDocNavLabels(true);
  } else {
    // Bezel full-view rendering of the navigation model: item i → left-column key i. `mark` lights
    // an item active (e.g. NAV.bdf/NAV.pal flagging whichever of BDF/PAL is the current page).
    (NAV[name] || []).forEach(function(item, i) {
      const m = fullViewSlot(i);
      placeOverlayLabel(m.bank, m.index, item.label, item.action, item.mark, item.pending);
    });
    // ...then this layout's own, which name their own key (see BEZEL_EXTRAS).
    (BEZEL_EXTRAS[name] || []).forEach(function(item) {
      placeOverlayLabel(item.bank, item.index, item.label, item.action, item.mark);
    });
  }

  // RDR/HSD range rocker. R+ is the fourth sibling-nav item, so fullViewSlot(3) is its physical key.
  if (name === 'rdr' || name === 'hsd') placeRdrDecorators(fullViewSlot(3));

  // WPN owns its own nav labels (PREV/MAIN + NEXT) because they depend on the page state; run
  // after the generic label sweep so they don't get clobbered. It renders in #page-frame: point
  // the frame at the page (switching src as needed) then forward layout + data.
  if (name === 'wpn') {
    showFramePage('wpn');
    placeWpnNavLabels(true);                                      // MAIN/PREV/NEXT (shell-owned)
    forwardWpnLayoutToFrame(); forwardWpnToFrame(); forwardCmToFrame();
  }
  // TGP renders in #page-frame too. Its only key is the static MAIN label (NAV.tgp,
  // placed by the generic sweep above), so there's no extra nav wiring — just forward the
  // lock flag. The page connects to /tgp.mjpg itself once loaded.
  if (name === 'tgp') {
    showFramePage('tgp');
    forwardTgpToFrame(); forwardSysdmgToFrame();
  }
  // The Avionics hub's pages (docs/adi-hsi-pages.md) render in #page-frame; their MAIN + four-way
  // switch comes from the generic NAV sweep above. SYS (id avn) also gets the bezel geometry (full
  // profile) + snapshot.
  if (name === 'avn') {
    showFramePage('avn');
    forwardAvnLayoutToFrame(); forwardAvnToFrame();
  }
  // ADI reads the adi slice; HSI that plus the mapinfo slice (the navigation library comes to it
  // through the unconditional wpt-routes push).
  if (name === 'adi') { showFramePage('adi'); forwardAdiToFrame(); }
  if (name === 'hsi') { showFramePage('hsi'); forwardAdiToFrame(); forwardWptToFrame(); }
  // AFM: forward the bezel geometry (full profile) + snapshot.
  if (name === 'afm') {
    showFramePage('afm');
    forwardAfmLayoutToFrame(); forwardAfmToFrame();
  }
  // RWR renders in #page-frame too. Its only key is the static MAIN label (NAV.rwr,
  // placed by the generic sweep above); forward the contact + missile snapshots.
  if (name === 'rwr') {
    showFramePage('rwr');
    forwardRwrToFrame(); forwardMwToFrame();
  }
  // FCR renders at the historical /rdr route in #page-frame too (docs/rdr-page.md). The sibling
  // NAV row (MAIN/FCR/HSD/R+/R-) is placed by the generic sweep above; the PAD cursor + lock work
  // inside the FCR page.
  if (name === 'rdr') {
    showFramePage('rdr');
    forwardRdrToFrame(); forwardSysdmgToFrame();
  }
  if (name === 'hsd') {
    showFramePage('hsd');
    forwardHsdToFrame(); forwardSysdmgToFrame();
  }
  // TGT renders in #page-frame too. Its bezel keys are NAV.tgt's (placed by the generic sweep
  // above); everything else is clickable in the page. Forward state.
  if (name === 'tgt') {
    showFramePage('tgt');
    forwardTgtToFrame();
    forwardTgtTargetsToFrame();
  }
  // TD (issue #47, docs/target-designator.md) renders in #page-frame too — reached from TGT's
  // switch (td-nav.js), not MAIN. Self-driven for squad/assignment state (fetches /squad
  // and /td-state once on load, and again on its own REFRESH button — no automatic polling); only
  // the live target-row mirror needs forwarding, same slice TGT gets.
  if (name === 'td') {
    showFramePage('td');
    forwardTgtTargetsToFrame();
  }
  // AKF renders in #page-frame too — same MD family as BDF/PAL/MIS/OBJ (NAV.akf marks AKF instead).
  if (name === 'akf') {
    showFramePage('akf');
    forwardAkfToFrame();
  }
  // BDF renders in #page-frame too. Its bezel keys are MAIN/AKF/MIS/OBJ/BDF/PAL (NAV.bdf, placed by
  // the generic sweep above, `mark` lighting BDF since this is that page) — reached from MAIN via
  // MD (BEZEL_EXTRAS.main, action 'akf' lands on AKF instead) and carried into a split via
  // SPLIT_SLOTS.bdf. Forward state.
  if (name === 'bdf') {
    showFramePage('bdf');
    forwardBdfToFrame();
  }
  // PAL renders in #page-frame too — same as BDF (NAV.pal marks PAL instead), for the PRIMEVA block.
  if (name === 'pal') {
    showFramePage('pal');
    forwardPalToFrame();
  }
  // MIS renders in #page-frame too — same MD family as BDF/PAL (NAV.mis marks MIS instead).
  if (name === 'mis') {
    showFramePage('mis');
    forwardMisToFrame();
  }
  // OBJ renders in #page-frame too — same MD family (NAV.obj marks OBJ instead).
  if (name === 'obj') {
    showFramePage('obj');
    forwardObjToFrame();
  }
  // DOC renders in #page-frame too (issue #82) — self-driven like KEY/mapcfg/tgpcfg below: it
  // fetches its own /doc-list and /doc-image, so the shell forwards it no telemetry.
  if (name === 'doc') showFramePage('doc');
  // HUD bootstraps itself, then receives change-gated option snapshots from the shell.
  if (name === 'hud') { showFramePage('hud'); forwardHudOptionsToFrame(); }
  // KEY bootstraps itself, then receives the same configuration push shared shell services use.
  if (name === 'keys') showFramePage('keys');
  // SET (docs/settings-page.md) reads the same configuration push.
  if (name === 'set') showFramePage('set');
  // UI (issue #105) bootstraps from GET /themes, then follows the relayed themes push.
  if (name === 'ui') { showFramePage('ui'); forwardThemesToFrame(); }
  // MAP's and TGP's own CFG pages render in #page-frame too — same self-driven shape as KEY/HUD:
  // each polls /rates-config and POSTs its own rates.set commands, so the shell forwards them
  // nothing.
  if (name === 'mapcfg') showFramePage('mapcfg');
  if (name === 'tgpcfg') showFramePage('tgpcfg');
  // EXT's static "no extensions installed" fallback (docs/extensions-api.md) — fully static,
  // no data to forward, unlike the ExtNav.isExtensionPage branch below for a real extension.
  if (name === 'ext') showFramePage('ext');
  // WPT renders in #page-frame too — unlike KEY/RTS it isn't self-driven: it needs the mapinfo
  // slice (own-ship position/heading + map meta) forwarded for its readout.
  if (name === 'wpt') {
    showFramePage('wpt');
    forwardWptToFrame();
  }
  // RTD/SPD (route and steer-point details, docs/wpt-rework.md) read the same mapinfo slice.
  if (name === 'rtd') { showFramePage('rtd'); forwardWptToFrame(); }
  if (name === 'spd') { showFramePage('spd'); forwardWptToFrame(); }
  // SQD (docs/squadron-transport.md) renders in #page-frame too — like WPT/TGT/TD it reads the
  // squad-state push (SQD_STATE_PAGES below), and now also the server-players push (RELAY_MESSAGES
  // below) instead of its own 2s /server-players poll.
  if (name === 'sqd') showFramePage('sqd');
  // STAT (docs/flight-lead-page.md) — reached from SQD's switch (td-nav.js), leader only.
  if (name === 'stat') { showFramePage('stat'); forwardSqdStateToFrame(); forwardStatToFrame(); }
  // LYT (docs/lyt-rework.md) — the layout manager. Fetches its own list and answers to the shell
  // only through 'lyt-act' (message listener), so there is nothing to forward.
  if (name === 'lyt') showFramePage('lyt');
  // Extension pages (docs/extensions-api.md) render in #page-frame too. Same shape as TGP —
  // static MAIN label, no extra nav wiring, just forward the extension's last published slice.
  if (ExtNav.isExtensionPage(name)) {
    showFramePage(name);
    forwardExtToFrame(name);
  }

  // refreshFollowIndicator (not just renderIndicators) because the FOLLOW chip's membership
  // depends on currentPage, which just changed: entering MAP with follow already on must add the
  // chip now (the map's follow state was reported earlier, while another page was in view), and
  // leaving MAP must drop it. It renders the full indicator stack (incl. PINNED) internally.
  refreshFollowIndicator();
  renderSoiCursor();   // the labels were just rebuilt; re-mark the cursored one (and clamp it)
  syncCursorFocus();   // full view just navigated onto/off MAP — the focused surface may be it
  syncExtViews();
  reportSoiPage();     // full view just navigated onto/off TGP — tell the server, for the manual
                        // camera's PAD Cursor input
}

// The map iframe broadcasts status + loadout + cm via postMessage; mirror onto the
// info-box (MAIN page), the cached wpnData + cmData (WPN page).
// These 7 message types share one exact shape in the dispatcher below — store the raw message
// verbatim, then forward it to whichever surface shows the page. Everything else in the dispatcher
// derives its own store shape (targets/rwr/mw/rdr reshape m.items, tgp/status/etc. pull single
// fields) or isn't a page-forward at all, so it stays its own branch rather than being folded in
// here. `page` is the page whose visibility gates the forward — 'mapinfo' messages feed WPT, not a
// 'mapinfo' page, so it's the one entry where the map key and the page name differ.
const RELAY_MESSAGES = Object.assign(Object.create(null), {
  tgt:     { page: 'tgt', set: function (m) { tgtData     = m; }, toFrame: forwardTgtToFrame, toPanes: forwardTgtToPanes },
  bdf:     { page: 'bdf', set: function (m) { bdfData     = m; }, toFrame: forwardBdfToFrame, toPanes: forwardBdfToPanes },
  pal:     { page: 'pal', set: function (m) { palData     = m; }, toFrame: forwardPalToFrame, toPanes: forwardPalToPanes },
  mis:     { page: 'mis', set: function (m) { misData     = m; }, toFrame: forwardMisToFrame, toPanes: forwardMisToPanes },
  obj:     { page: 'obj', set: function (m) { objData     = m; }, toFrame: forwardObjToFrame, toPanes: forwardObjToPanes },
  akf:     { page: 'akf', set: function (m) { akfData     = m; }, toFrame: forwardAkfToFrame, toPanes: forwardAkfToPanes },
  'hud-options-push': { page: 'hud', set: function (m) { hudOptionsData = m; }, toFrame: forwardHudOptionsToFrame, toPanes: forwardHudOptionsToPanes },
  'server-players-push': { page: 'sqd', set: function (m) { serverPlayersData = m; }, toFrame: forwardServerPlayersToFrame, toPanes: forwardServerPlayersToPanes },
  'stat-state-push': { page: 'stat', set: function (m) { statData = m; }, toFrame: forwardStatToFrame, toPanes: forwardStatToPanes },
  // Colour themes (issue #105): every frame repaints first (theme-live.js), so the UI page reads the
  // new effective colours when it re-renders from the relayed state.
  'themes-push': { page: 'ui', set: function (m) { ThemeLive.apply(window, m.data && m.data.css); themesData = m; }, toFrame: forwardThemesToFrame, toPanes: forwardThemesToPanes },
  mapinfo: { page: MAPINFO_PAGES, set: function (m) { mapInfoData = m; }, toFrame: forwardWptToFrame, toPanes: forwardWptToPanes },
  'sysdmg-push': { page: SYSDMG_PAGES, set: function (m) { sysdmgData = m; }, toFrame: forwardSysdmgToFrame, toPanes: forwardSysdmgToPanes },
  adi:     { page: ADI_PAGES, set: function (m) { adiData = m; }, toFrame: forwardAdiToFrame, toPanes: forwardAdiToPanes },
});

window.addEventListener('message', function(e) {
  const m = e.data;
  if (!m || m.mfd !== true) return;
  // Telemetry-mirror messages come only from the canonical map iframe (mapFrame). In split mode
  // a MAP *pane* is a second map iframe that also streams to the shell; ignoring its duplicate
  // data posts keeps the RWR/AVN/etc. mirrors on a single source — otherwise two out-of-phase
  // feeds drive them (jumpy in preview, redundant live). 'follow' and 'grid' are both per-pane and
  // route by e.source itself, so they must pass through from any map source, or a split pane's
  // label for that state gets stuck unlit even though its own map persisted and drew it regardless.
  // 'wpt-routes-request' (a freshly-loaded MAP/WPT pane or the full-view frame catching up on the
  // navigation library, docs/hud-waypoint-indicator.md) comes from whichever iframe just loaded, not
  // necessarily mapFrame, same reasoning as 'follow'/'grid'.
  // 'doc-view' (issue #82 follow-up) comes from DOC's own iframe, same reasoning again — it's
  // page-internal UI state (index vs image) with no game-telemetry equivalent to ride in on.
  // 'lyt-act' (the LYT page's shell switch / LOAD) comes from #page-frame, same reasoning again.
  // 'ext-keys' (docs/extension-page-kit.md) comes from an extension page's own frame or pane.
  if (m.type !== 'follow' && m.type !== 'grid' && m.type !== 'slew' && m.type !== 'wpt-routes-request' && m.type !== 'doc-view' && m.type !== 'lyt-act' && m.type !== 'ext-keys' && e.source !== mapFrame.contentWindow) return;
  if (m.type === 'ext-keys') {
    // Accepted only for the extension page the sending frame is showing right now.
    const shown = extFrames().filter(function (f) { return f.shown && f.frame.contentWindow === e.source; })[0];
    if (!shown || !ExtNav.applyPageKeys(NAV, shown.page, m.keys)) return;
    if (splitMode) renderSplitLabels();
    else showPage(shown.page);
    return;
  }
  if (m.type === 'status') {
    lastStatusCls  = m.cls;
    lastStatusText = m.text;
    ibStatus.className = 'ib-status mfd-status ' + m.cls;
    ibStatus.textContent = m.text;
    connLostBannerCtrl.update(m.cls);
    if (splitMode) forwardStatusToPanes();
  } else if (m.type === 'soi-cid') {
    // The tap learned this instance's cid — remember it and report the surface count under it (this
    // also fires after an SSE reconnect, when the server has reset the count to 1).
    myCid = m.cid || '';
    reportPanes();
    syncExtViews(true);
  } else if (m.type === 'soi') {
    // Which of this instance's surfaces (if any) is the sensor of interest. Reported by the tap, the
    // only part that knows this instance's cid. Ring frames the focused pane; the cursor scopes to
    // it. Moving to a different surface (or losing focus) drops the cursor — the destination reveals
    // it fresh on the next NAV, like a first focus.
    const prevPane = soiPane;
    soiPane = m.focused ? (typeof m.pane === 'number' ? m.pane : 0) : -1;
    if (soiPane !== prevPane) setSoiCursor(-1);
    positionSoiRing();
    syncCursorFocus();   // the focused surface itself changed — re-evaluate who owns the map cursor
    reportSoiPage();     // newly (or still) focused — tell the server what page this surface shows
  } else if (m.type === 'soi-act') {
    soiAct(m.act);
  } else if (m.type === 'cursor') {
    // docs/page-cursor.md, docs/map-cursor.md — forward straight to whichever iframe is both the
    // focused surface AND currently showing a PAD-cursor-eligible page (focusedCursorWindow
    // returns null otherwise, so this is a safe no-op).
    const w = focusedCursorWindow();
    if (w) w.postMessage({ mfd: true, action: 'cursor', x: m.x || 0, y: m.y || 0 }, '*');
  } else if (m.type === 'cursor-select') {
    const w = focusedCursorWindow();
    if (w) w.postMessage({ mfd: true, action: 'cursor-select' }, '*');
  } else if (m.type === 'cursor-held') {
    // docs/page-cursor.md — Cursor Select's live held state, for a page (TGT) that tells a tap from
    // a hold. MAP ignores this action; only pages that opt in (pass onHold to createPadCursor) do.
    const w = focusedCursorWindow();
    if (w) w.postMessage({ mfd: true, action: 'cursor-held', held: !!m.held }, '*');
  } else if (m.type === 'map-act' && loadSlotAct(m.act)) {
    // Layout 1-5 (issue #90) — loaded above; the layout is this shell's business, not the
    // focused page's, so it's not forwarded.
  } else if (m.type === 'map-act') {
    // Follow/Zoom In/Zoom Out — MAP interprets these as view controls; TGT repurposes Zoom In/Out
    // to scroll its target list (docs/page-cursor.md), HUD has nothing to do with them yet, so
    // both are simply inert there. Routed the same way cursor/cursor-select are: straight to
    // whichever surface is focused AND showing a PAD-cursor-eligible page.
    const w = focusedCursorWindow();
    if (w) w.postMessage({ mfd: true, action: m.act }, '*');
  } else if (m.type === 'loadout') {
    const prevSel = wpnData.selWeapon;
    wpnData = { items: m.items || [], selWeapon: m.selWeapon || null,
                softGun: m.softGun || null, softRel: m.softRel || null,
                masterArmsOn: m.masterArmsOn !== false, combatMode: m.combatMode || 'all' };
    const selChanged = wpnData.selWeapon && wpnData.selWeapon !== prevSel;
    // Full-view: follow the in-game selection to its page when it moves off the current page.
    // Only on an actual change, so manual paging is preserved on ammo/loadout ticks.
    if (selChanged) {
      const p = selWpnPageFull();
      if (p >= 0) wpnPage = p;
    }
    // Full-view: re-forward the slice to the frame + refresh the nav labels (loadout change
    // can add/remove pages, changing PREV/NEXT visibility).
    if (currentPage === 'wpn' && !splitMode) { forwardWpnToFrame(); placeWpnNavLabels(); }
    // Loadout change can add/remove pages, so refresh the panes' slices + NEXT/PREV labels.
    if (splitMode) {
      // Split-pane twin of the above: jump each visible WPN pane to the selection's page.
      if (selChanged) autoPageToSelection();
      forwardWpnToPanes();
      // Same guard the tgp branch below already uses — skip the label rebuild when no pane is even
      // showing WPN (docs/web-efficiency-audit.md finding 02).
      if (panePages.indexOf('wpn') !== -1) renderSplitLabelsOnTickChange();
    }
  } else if (m.type === 'cm') {
    cmData = {
      flares:    typeof m.flares    === 'number' ? m.flares    : -1,
      flaresMax: typeof m.flaresMax === 'number' ? m.flaresMax : -1,
      ewKJ:      typeof m.ewKJ      === 'number' ? m.ewKJ      : -1,
      ewKJMax:   typeof m.ewKJMax   === 'number' ? m.ewKJMax   : -1,
      cmCat:     m.cmCat || 0
    };
    if (currentPage === 'wpn' && !splitMode) forwardCmToFrame();
    if (splitMode) forwardCmToPanes();
  } else if (m.type === 'tgp') {
    tgpActive  = !!m.active;
    tgpResolution = m.resolution || (m.quality === 'hq' ? 'mid' : 'native');
    tgpQuality = m.quality || 'native';
    tgpData    = m.data || null;
    tgpManual  = !!m.manual;
    tgpStv     = !!m.stv;
    // Only matters while the TGP page is in view — outside it the frame/pane isn't shown. Full
    // view also refreshes the MAN/CLR/IR/WTV/STV highlight (placeTgpNavLabels); split only re-renders
    // when a pane is actually showing TGP, same guard MAP's own tick-driven re-render uses below.
    if (currentPage === 'tgp' && !splitMode) { forwardTgpToFrame(); placeTgpNavLabels(); }
    if (splitMode) {
      forwardTgpToPanes();
      if (panePages.indexOf('tgp') !== -1) renderSplitLabelsOnTickChange();
    }
  } else if (m.type.indexOf('ext_') === 0) {
    // Extension telemetry (docs/extensions-api.md) — one generic branch for every installed
    // extension's slice, keyed by the 'ext_<id>' type telemetry-source.js posts up. `page` here
    // IS the extension's own id (see forwardExtToPanes/Frame — the same string doubles as the
    // page name FRAME_PAGES/PAGE_URL fall back on).
    const page = m.type.slice(4);
    extData[page] = m.data;
    if (currentPage === page && !splitMode) forwardExtToFrame(page);
    if (splitMode) forwardExtToPanes(page);
  } else if (m.type.indexOf('extev_') === 0) {
    // The extension's own Api.PublishEvent channel (docs/extension-page-kit.md section 3) — a
    // latest-value channel like the slice, kept so a page that loads later still gets it.
    const page = m.type.slice(6);
    extEventData[page] = m.data;
    if (currentPage === page && !splitMode) forwardExtEventToFrame(page);
    if (splitMode) forwardExtEventToPanes(page);
  } else if (m.type === 'avn') {
    avnData = {
      name: m.name || null,
      parts: Array.isArray(m.parts) ? m.parts : null,
      failures: Array.isArray(m.failures) ? m.failures : null,
      pylons:   Array.isArray(m.pylons)   ? m.pylons   : null,
      fuel:     typeof m.fuel     === 'number' ? m.fuel     : -1,
      throttle: typeof m.throttle === 'number' ? m.throttle : -1,
      heat:     typeof m.heat     === 'number' ? m.heat     : -1,
      heatColor: typeof m.heatColor === 'string' ? m.heatColor : null,
      rpm:      typeof m.rpm      === 'number' ? m.rpm      : -1,
      hasAb:    m.hasAb === true,
      abStart:  typeof m.abStart === 'number' ? m.abStart : 1,
      eng:      m.eng && typeof m.eng === 'object' ? m.eng : null,
      metric:   m.metric !== false,
      gearDown: m.gearDown === true,
      radar:    m.radar    === true,
      guns:     m.guns     === true,
      ignition: m.ignition === true,
      assist:   m.assist   === true,
      turret:   m.turret   === true,
      nvg:      m.nvg      === true,
      navLights: m.navLights === true,
    };
    // AVN renders in the #page-frame iframe (full) or a pane (split); forward the snapshot.
    if (currentPage === 'avn' && !splitMode) forwardAvnToFrame();
    if (splitMode) forwardAvnToPanes();
    // AFM shares this same snapshot (name/parts/failures) for its silhouette.
    if (currentPage === 'afm' && !splitMode) forwardAfmToFrame();
    if (splitMode) forwardAfmToPanes();
  } else if (m.type === 'follow') {
    // Map iframe broadcasts its follow state on toggle / mission clear. Route by source: the
    // canonical full-view map drives single-mode follow; each split MAP pane drives its own.
    // The FOLLOW chip (refreshFollowIndicator → followActive) reflects whichever map context
    // is currently visible, so it lives in the same stack as PINNED.
    const on = !!m.on;
    if      (e.source === mapFrame.contentWindow)       followOn = on;
    else if (e.source === paneIframes[0].contentWindow) paneFollowOn[0] = on;
    else if (e.source === paneIframes[1].contentWindow) paneFollowOn[1] = on;
    else return;
    refreshFollowIndicator();
  } else if (m.type === 'grid') {
    // Map iframe broadcasts its grid-overlay state on toggle / mission clear, same protocol as
    // 'follow' above — routed by source, one state per map context.
    const on = !!m.on;
    if      (e.source === mapFrame.contentWindow)       gridOn = on;
    else if (e.source === paneIframes[0].contentWindow) paneGridOn[0] = on;
    else if (e.source === paneIframes[1].contentWindow) paneGridOn[1] = on;
    else return;
    refreshFollowIndicator();
  } else if (m.type === 'slew') {
    // MAP's TGP SLEW armed state, routed by source like 'grid' above.
    const on = !!m.on;
    if      (e.source === mapFrame.contentWindow)       slewOn = on;
    else if (e.source === paneIframes[0].contentWindow) paneSlewOn[0] = on;
    else if (e.source === paneIframes[1].contentWindow) paneSlewOn[1] = on;
    else return;
    refreshFollowIndicator();
  } else if (m.type === 'lyt-act') {
    if (e.source !== pageFrame.contentWindow || currentPage !== 'lyt' || splitMode) return;
    if (m.act === 'classic' || m.act === 'f35') chooseShell(m.act);
    else if (m.act === 'load' && typeof m.id === 'string') loadById(m.id);
  } else if (m.type === 'doc-view') {
    // DOC's own index-vs-image view state (issue #82 follow-up) — routed by source, same reasoning
    // as follow/grid above: DOC can be the full-view page or either split pane, each tracked and
    // re-rendered independently.
    const view = m.view === 'image' ? 'image' : 'index';
    if (e.source === pageFrame.contentWindow) {
      docView = view;
      if (currentPage === 'doc' && !splitMode) placeDocNavLabels(true);
    } else if (e.source === paneIframes[0].contentWindow) {
      paneDocView[0] = view;
      if (panePages[0] === 'doc') renderSplitLabels();
    } else if (e.source === paneIframes[1].contentWindow) {
      paneDocView[1] = view;
      if (panePages[1] === 'doc') renderSplitLabels();
    }
  } else if (m.type === 'targets') {
    // Mirror the selected-target list; the TGT page renders it under its filters, and TD (issue
    // #47, docs/target-designator.md) mirrors the identical list on its leader view.
    targetsData = { targets: Array.isArray(m.items) ? m.items : [], focusedTargetId: m.focusedTargetId || 0, metric: !!m.metric,
                    sortKey: m.sortKey || '', sortDir: m.sortDir || 1 };
    if ((currentPage === 'tgt' || currentPage === 'td') && !splitMode) forwardTgtTargetsToFrame();
    if (splitMode) { forwardTgtTargetsToPanes(); forwardToPanes('td', tgtTargetsMsg()); }
  } else if (m.type === 'sqd-state') {
    // Squad roster/role state (docs/sse-push-refactor.md) — one relayed push for every page
    // in SQD_STATE_PAGES, instead of each polling /squad.
    sqdStateData = m.data;
    if (!splitMode && SQD_STATE_PAGES.indexOf(currentPage) !== -1) forwardSqdStateToFrame();
    if (splitMode) forwardSqdStateToPanes();
  } else if (m.type === 'td-state-push') {
    // Target Designator state (docs/sse-push-refactor.md) — replaces TGT/TD's own independent
    // /td-state polling with this one relayed push.
    tdStateData = m.data;
    if (!splitMode && TD_STATE_PAGES.indexOf(currentPage) !== -1) forwardTdStateToFrame();
    if (splitMode) forwardTdStateToPanes();
  } else if (m.type === 'rwr') {
    // Mirror the radar-warning emitters (already nose-up plot data from ClientPage) for the RWR
    // scope, which renders in the #page-frame iframe (full) or a pane (split); forward it on.
    rwrData = { items: Array.isArray(m.items) ? m.items : [] };
    if (currentPage === 'rwr' && !splitMode) forwardRwrToFrame();
    if (splitMode) forwardRwrToPanes();
  } else if (m.type === 'mw') {
    // Mirror incoming missiles for the RWR's launch indicator (same plumbing as 'rwr').
    mwData = { items: Array.isArray(m.items) ? m.items : [], metric: !!m.metric };
    if (currentPage === 'rwr' && !splitMode) forwardMwToFrame();
    if (splitMode) forwardMwToPanes();
  } else if (m.type === 'rdr') {
    // Mirror the RDR B-scope block (own-radar air contacts, already nose-up from ClientPage) and
    // forward it to whichever surface shows RDR. See docs/rdr-page.md.
    rdrData = { present: !!m.present, range: m.range || 0, cone: m.cone || 0, metric: !!m.metric,
                radarOn: !!m.radarOn, levelTime: m.levelTime || 0, hdg: m.hdg || 0,
                items: Array.isArray(m.items) ? m.items : [],
                pb: Array.isArray(m.pb) ? m.pb : [],
                focusedTargetId: m.focusedTargetId || 0 };
    if (currentPage === 'rdr' && !splitMode) forwardRdrToFrame();
    if (currentPage === 'hsd' && !splitMode) forwardHsdToFrame();
    if (splitMode) forwardRdrToPanes();
    if (splitMode) forwardHsdToPanes();
  } else if (m.type === 'hsd') {
    hsdData = { metric: !!m.metric, items: Array.isArray(m.items) ? m.items : [],
                threats: Array.isArray(m.threats) ? m.threats : [],
                focusedTargetId: m.focusedTargetId || 0 };
    if (currentPage === 'hsd' && !splitMode) forwardHsdToFrame();
    if (splitMode) forwardHsdToPanes();
  } else if (RELAY_MESSAGES[m.type]) {
    // Verbatim store-and-forward types — see RELAY_MESSAGES above. Renders in the #page-frame
    // iframe (full) or a pane (split); forward on when it's the page in view.
    const r = RELAY_MESSAGES[m.type];
    r.set(m);
    if ([].concat(r.page).indexOf(currentPage) !== -1 && !splitMode) r.toFrame();   // mapinfo and adi each feed a family
    if (splitMode) r.toPanes();
  } else if (m.type === 'map-frame') {
    // Relayed straight to any split pane showing MAP (docs/mfd-shared-telemetry-connection.md) —
    // such a pane never opens its own /stream, to avoid exhausting the browser's per-origin
    // connection limit. Full view never needs this: mapFrame IS the connection owner, so it
    // already has its own data locally.
    if (splitMode) forwardToPanes('map', m);
  } else if (m.type === 'wpt-routes-request') {
    // A freshly-loaded MAP/WPT iframe catching up (docs/hud-waypoint-indicator.md perf fix) —
    // only this shell polls /wpt-options now, so a new iframe starts with an empty cache until
    // either this reply or the next real change arrives. Reply straight to the asker; e.source is
    // exactly the iframe's own window, not necessarily mapFrame.
    if (e.source) e.source.postMessage({ mfd: true, type: 'wpt-routes', data: WaypointsStore.load() }, '*');
  }
});
// The map tap may have received the battle-damage status before the listener above existed
// (docs/battle-damage.md) — ask for it now. If the tap isn't listening yet, its own first copy
// arrives after this point instead.
mapSend('sysdmg-request');

// Drive the map iframe without reaching into it (keeps the map a standalone component;
// also works cross-origin under file://).
function mapSend(action) {
  if (mapFrame && mapFrame.contentWindow)
    mapFrame.contentWindow.postMessage({ mfd: true, action: action }, '*');
}

// Replay the CRT boot flicker (≤2s, capped by the 1.6s animation). Re-arming requires
// clearing the class and forcing a reflow so the animation restarts from 0% each time.
function flickerScreen() {
  screenEl.classList.remove('powering-on');
  void screenEl.offsetWidth;                 // reflow — restart the animation
  screenEl.classList.add('powering-on');
  setTimeout(function() { screenEl.classList.remove('powering-on'); }, 1100);
}

// Boot loader for the centre info box: shows a LOADING… line + a fill bar, keeps the title
// visible, hides the data rows until the bar hits 100%. Runs alongside the first-load boot
// flicker. The fill-bar and typewriter mechanics are shared with f35.js via
// src/web/shell/boot-reveal.js.
function runBootLoading() {
  const fill = document.getElementById('ib-bar-fill');
  if (!infoBox || !fill) return;
  infoBox.classList.add('booting');            // CSS swaps data rows → loading block
  BootReveal.runBootFill(fill, function() {
    infoBox.classList.remove('booting');       // reveal the data rows
    typewriterUrls();                          // then type the URL lines out
  });
}

// Type the info box's URL line(s) out character-by-character. Called once the boot loader
// reveals the data, and again if /config lands after that (setInfoUrls, below) — pinWidthEl
// freezes .ib-body's width for the duration so neither the cursor nor sub-pixel kerning at the
// typed/untyped split can nudge the centred box's frame.
function typewriterUrls() {
  if (!infoBox) return;
  const body  = infoBox.querySelector('.ib-body');
  const lines = [].slice.call(infoBox.querySelectorAll('.ib-data .ib-url'));
  if (!body || !lines.length) return;
  BootReveal.typewriterReveal(lines, { pinWidthEl: body });
}

function setInfoUrls(cfg) {
  if (!infoBox) return;
  const status = document.getElementById('ib-status');
  if (!status || !status.parentNode) return;

  MainUrls.render(cfg, status);

  // If /config arrives after the boot loader has revealed the rows, replay the typewriter
  // against the fresh URL nodes. During boot, runBootLoading() will call typewriterUrls().
  if (!infoBox.classList.contains('booting')) typewriterUrls();

  const versionEl = document.getElementById('ib-version');
  if (versionEl && cfg && cfg.version) versionEl.textContent = 'v' + cfg.version;
}

function loadConfigUrls() {
  fetch('/config', { cache: 'no-store' })
    .then(function(r) { if (!r.ok) throw new Error('config'); return r.json(); })
    .then(setInfoUrls)
    .catch(function() {});
}

// sendCommand(cmd, args) — POST /command — is provided by src/web/services/send-command.js
// (linked before this script in mfd.html). State changes (e.g. a deselected target dropping off
// the target list) come back via normal telemetry, so the shell's calls are fire-and-forget: add
// .catch() at the call site since the shared sender returns the raw promise.

// ── SOI cursor ───────────────────────────────────────────────────────────────────────
// NAV UP/DOWN walk a cursor over this display's line-select keys and SELECT presses the one it
// stops on — reaching out and touching a bezel key, for a screen you are not touching. Only ever
// driven while this display is the SOI; the tap forwards nothing otherwise (docs/keybinds-page.md).
//
// The list is DERIVED, never maintained: everything navigable in this shell is already a label on a
// physical key carrying a data-action, and mfdButton() is already the single activation entry. So
// the cursor needs no per-page knowledge and every page with keys gets it at once — MAIN's menu,
// WPN's weapon list and paging, MAP's zoom rocker, LYT. Pages whose controls live inside their
// iframe (TGT, HUD) expose only their MAIN key here; operating those needs a page-level cursor
// protocol, which is the MVP limit the doc names.
//
// Left bank then right, top to bottom — how the bezel reads. The top/bottom banks stay out: they
// are fixed chrome (fullscreen, PIN, the split presets), not page navigation.
//
// Focus is a SURFACE, not the whole display (docs/keybinds-page.md): full view is one surface, a
// split is two panes. soiPane says which of THIS instance's surfaces is focused (-1 = none), so the
// cursor scopes to that pane's keys and the ring frames just it — SOI NEXT steps top→bottom→next
// display, and the cursor no longer spans both panes.
let soiCursor = -1;   // index into soiKeys(); -1 = no cursor
let soiPane   = -1;   // focused surface index of this instance, from the tap; -1 = not the SOI
let myCid     = '';   // this instance's cid, for soi.panes/soi.page reports (from the tap's soi-cid)

// Report how many focusable surfaces this display shows now — 1 in full view, 2 in a split — so the
// server cycles surfaces, not whole documents. Needs the cid, which arrives from the tap; until then
// this no-ops and the soi-cid handler re-invokes it. Re-sent on every split change and reconnect.
function reportPanes() {
  if (!myCid) return;
  sendCommand('soi.panes', { cid: myCid, n: splitMode ? 2 : 1 }).catch(function() {});
  reportSoiPage();   // myCid may have just arrived after focus was already established (reconnect)
}

// ── PAD cursor forwarding (docs/page-cursor.md, docs/map-cursor.md) ───────────────────
// Pages that carry their own PAD cursor (pad-cursor.js) — MAP's canvas crosshair, and everyone
// else's DOM-hit-test cursor. AKF has its ALL/PLAYER resizer to click; BDF/PAL stay
// out: read-only, nothing to click (docs/page-cursor.md). TGP is the one exception to "draws a
// crosshair": it doesn't use pad-cursor.js at all, but still wants the raw vector while it's the
// focused page — its on-screen joystick uses it purely to detect physical PAD Cursor input and
// hide itself in favor of prioritizing that (docs/tgp-manual-control.md's "On-screen joystick").
const PAD_CURSOR_PAGES = { map: true, tgt: true, hud: true, rdr: true, wpt: true, rtd: true, spd: true, sqd: true, akf: true, doc: true, hsd: true, tgp: true, td: true, stat: true };

// The focused surface is drivable as a PAD cursor only while it's actually SHOWING an eligible
// page — the SOI ring/bezel-key cursor above frames "the recess," but the cursor needs the real
// content check (a focused pane can page onto/off an eligible page without soiPane itself
// changing). null = nothing eligible. MAP renders in its own always-alive mapFrame in full view;
// every other eligible page (TGT/HUD) renders in the shared #page-frame.
function focusedCursorWindow() {
  if (soiPane < 0) return null;
  if (splitMode) {
    const page = panePages[soiPane];
    return PAD_CURSOR_PAGES[page] ? paneIframes[soiPane].contentWindow : null;
  }
  if (!PAD_CURSOR_PAGES[currentPage]) return null;
  return currentPage === 'map' ? mapFrame.contentWindow : pageFrame.contentWindow;
}

// Tell the iframe that just lost eligibility to drop its cursor, and the one that just gained
// it to show one — called after anything that could change the answer (focus moves, page
// navigation under the focused surface, split toggling). No-ops when the answer didn't change.
let cursorFocusTarget = null;   // the iframe window currently holding cursor focus, or null
function syncCursorFocus() {
  const target = focusedCursorWindow();
  if (target === cursorFocusTarget) return;
  if (cursorFocusTarget) cursorFocusTarget.postMessage({ mfd: true, action: 'cursor-focus', on: false }, '*');
  if (target) target.postMessage({ mfd: true, action: 'cursor-focus', on: true }, '*');
  cursorFocusTarget = target;
}

// Position the SOI ring over the focused surface: the whole recess in full view (the map iframe
// fills it), one pane's box in a split. Measured rather than CSS-placed so a flex-sized pane
// (V_WIDE is 2:1) is framed exactly. Hidden when this display isn't the SOI.
//
// The manual TGP camera (docs/tgp-manual-control.md's PAD Cursor consolidation plan) is a native
// target, not a browser surface — every display's own `soiFocused` compares against ITS OWN cid,
// which the camera's synthetic one never matches (telemetry-source.js), so `soiPane` is already -1
// everywhere while the camera holds focus and this naturally hides the ring on every display, with
// no special case needed here. A real TGP pane is its own separate, independently focusable ring
// member (SOI can be tabbed onto it directly, distinct from the camera), so the ring must never
// light up a TGP-showing pane just because the camera — a different ring member — holds focus. The
// in-cockpit "SOI" tag (TgpNativeOverlay.SyncCrosshair) is the tell when the camera itself — not a
// pane — holds focus.
function positionSoiRing() {
  if (soiPane < 0) { soiRingEl.style.display = 'none'; return; }
  const target = splitMode ? paneIframes[soiPane === 1 ? 1 : 0] : mapFrame;
  if (!target) { soiRingEl.style.display = 'none'; return; }
  const s = screenEl.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  soiRingEl.style.left   = (t.left - s.left) + 'px';
  soiRingEl.style.top    = (t.top  - s.top ) + 'px';
  soiRingEl.style.width  = t.width  + 'px';
  soiRingEl.style.height = t.height + 'px';
  soiRingEl.style.display = 'block';
}

// Extension page visibility (docs/extension-page-kit.md section 2). Every frame that can hold a
// page — the full-view frame and both panes — with the page it holds and whether it's on screen.
// The full-view frame keeps its page loaded (hidden) while a split is up, hence `shown`.
function extFrames() {
  return [{ frame: pageFrame, page: currentPage, shown: !splitMode }].concat(paneIframes.map(function (f, i) {
    return { frame: f, page: panePages[i], shown: splitMode };
  }));
}
// Tells each extension page when it is shown or hidden and reports the set this display shows,
// for Api.IsPageOpen. A tab in the background counts as hidden.
const extVisibleSent = new Map();
let extViewReported = null;
function syncExtViews(forceReport) {
  const text = ExtNav.syncVisible(extFrames().map(function (f) {
    return { win: f.frame.contentWindow, page: f.page, shown: f.shown };
  }), extVisibleSent, document.visibilityState !== 'hidden');
  if (!myCid || (text === extViewReported && !forceReport)) return;
  extViewReported = text;
  sendCommand('ext.view', { cid: myCid, text: text }).catch(function () {});
}
document.addEventListener('visibilitychange', function () { syncExtViews(); });

// Report which page the SOI-focused surface is showing (docs/tgp-manual-control.md's PAD Cursor
// consolidation plan) — the plugin can't know a pane's content on its own, but needs to know when
// it's 'tgp' so the manual camera also receives PAD Cursor input while the pilot is looking at the
// external TGP page directly, not just when they've Tab'd onto the camera's own ring entry. Skips
// silently until myCid arrives (mirrors reportPanes()); harmless no-op if this isn't the SOI.
function reportSoiPage() {
  if (soiPane < 0 || !myCid) return;
  const page = splitMode ? panePages[soiPane] : currentPage;
  sendCommand('soi.page', { cid: myCid, n: soiPane, wname: page || '' }).catch(function () {});
}

// The focused surface's keys. In a split, only the focused pane's — each split key carries its
// data-pane, so the cursor stops spanning both panes. In full view (one surface) it's every key.
function soiKeys() {
  const out = [];
  const paneTag = splitMode ? (soiPane === 1 ? 'bot' : 'top') : null;
  ['left', 'right'].forEach(function(side) {
    keyBanks[side].forEach(function(k) {
      if (!k.dataset.action) return;
      if (paneTag && k.dataset.pane !== paneTag) return;
      out.push(k);
    });
  });
  return out;
}

// Paint the cursor on the KEY, and on its label when it has one. Marking only the label would lose
// the cursor exactly where it matters most: WPN's weapon rows are keys with an action whose text is
// drawn inside the page iframe, so no overlay label exists to mark. Every action key has a key.
//
// Re-run after anything that rebuilds labels — they are thrown away and recreated on each page
// change. The index is CLAMPED rather than reset, so paging (WPN's PREV/NEXT, MAIN's) keeps the
// cursor roughly where it was instead of snapping back to the top on every press.
function renderSoiCursor() {
  overlayEl.querySelectorAll('.overlay-item.cursor').forEach(function(el) { el.classList.remove('cursor'); });
  ['left', 'right'].forEach(function(side) {
    keyBanks[side].forEach(function(k) { k.classList.remove('cursor'); });
  });
  if (soiCursor < 0) return;
  const keys = soiKeys();
  if (!keys.length) { soiCursor = -1; return; }
  if (soiCursor >= keys.length) soiCursor = keys.length - 1;
  const k = keys[soiCursor];
  k.classList.add('cursor');
  const el = overlayEl.querySelector('.overlay-item[data-key="' + k.dataset.pos + '"]');
  if (el) el.classList.add('cursor');
}

function setSoiCursor(i) { soiCursor = i; renderSoiCursor(); }

function soiAct(act) {
  const keys = soiKeys();
  if (!keys.length) return;

  if (act === 'select') {
    if (soiCursor >= 0 && soiCursor < keys.length) {
      // A SELECT that navigates to a new screen drops the cursor, so the destination shows nothing
      // highlighted until the pilot summons it again with NAV — landing pre-parked on the new page's
      // first key (usually MAIN) reads as a selection nobody made. A SELECT that stays put (a weapon
      // pick, a page-turn) keeps the cursor, so you can act again without re-summoning it. The nav
      // signature covers both full view (currentPage) and a split pane (panePages).
      const navBefore = currentPage + '|' + panePages.join(',');
      mfdButton(keys[soiCursor]);
      if (currentPage + '|' + panePages.join(',') !== navBefore) { setSoiCursor(-1); return; }
    }
    renderSoiCursor();   // stayed put: re-apply the mark to the (possibly rebuilt) label set
    return;
  }

  const dir = act === 'up' ? -1 : 1;
  // The first NAV press only reveals the cursor — landing it somewhere unannounced and moving it in
  // the same press would make the first press of a session unpredictable. Entering from the end the
  // key came from, as SOI NEXT/PREV do from no focus.
  if (soiCursor < 0) setSoiCursor(dir > 0 ? 0 : keys.length - 1);
  else setSoiCursor(((soiCursor + dir) % keys.length + keys.length) % keys.length);
}

// The LYT page's two cards land here. CLASSIC is this document, so choosing it is just leaving the
// page for MAIN; F-35 is a different document, so it is a real navigation (that shell lands on its
// own MAIN). Either choice is remembered (setLayout → localStorage) so a fresh load honors it — the
// head guard in each shell's HTML redirects on that value (docs/layouts.md).
function chooseShell(name) {
  setLayout(name);
  if (name === 'f35') { location.href = '/f35'; return; }
  showPage('main');
  mapSend('status-request');
}

function mfdButton(el) {
  if (el.dataset.pending) return;   // a stub label (EXT) — not wired to anything yet, not even feedback
  el.classList.add('lit');                                   // brief press feedback
  setTimeout(function() { el.classList.remove('lit'); }, 150);

  // An extension page's declared key: handed back to the page that owns it, in full view or the
  // pane whose key was pressed (docs/extension-page-kit.md section 1).
  const extKey = ExtNav.keyIdOf(el.dataset.action);
  if (extKey !== null) {
    const frame = splitMode && el.dataset.pane ? paneIframes[el.dataset.pane === 'top' ? 0 : 1] : pageFrame;
    if (frame.contentWindow) frame.contentWindow.postMessage({ mfd: true, action: 'ext-key', id: extKey }, '*');
    return;
  }

  // Split-mode line-select keys carry a data-pane tag (top/bot). In-place actions target that
  // pane or aircraft state below; remaining actions are treated as destination pages for it.
  if (splitMode && el.dataset.pane && el.dataset.action) {
    const paneIdx = el.dataset.pane === 'top' ? 0 : 1;
    const act = el.dataset.action;
    // WPN paging stays within the pane — bump its page index and re-send the slice + labels
    // rather than navigating.
    if (act === 'wpn-prev' || act === 'wpn-next') {
      paneWpnPage[paneIdx] += (act === 'wpn-next' ? 1 : -1);
      forwardWpnToPanes();
      renderSplitLabels();
    } else if (act === 'main-prev' || act === 'main-next') {
      // MAIN's own list paging — same idea as WPN's, but bumping paneMainPage (mainPaneSlice).
      paneMainPage[paneIdx] += (act === 'main-next' ? 1 : -1);
      renderSplitLabels();
    } else if (act === 'map-nav-prev' || act === 'map-nav-next') {
      // MAP's own list paging (NAV.map exceeds a split pane's 6-key budget) — same idea as MAIN's
      // own paging just above, bumping paneMapNavPage (mapNavPaneSlice).
      paneMapNavPage[paneIdx] += (act === 'map-nav-next' ? 1 : -1);
      renderSplitLabels();
    } else if (act === 'ext-nav-prev' || act === 'ext-nav-next') {
      // The EXT hub's own list paging (NAV.ext grows past a split pane's 6-key budget once any
      // extension is installed) — same idea as MAP's own paging just above, bumping paneExtPage
      // (extPaneSlice).
      paneExtPage[paneIdx] += (act === 'ext-nav-next' ? 1 : -1);
      renderSplitLabels();
    } else if (act === 'md-prev' || act === 'md-next') {
      // AKF/MIS/OBJ/BDF/PAL/DOC's own switch paging (docs/doc-page.md) — same idea as MAIN's own
      // paging above, bumping the shared paneMdPage (mdPaneSlice) regardless of which of the six
      // page names is currently showing.
      paneMdPage[paneIdx] += (act === 'md-next' ? 1 : -1);
      renderSplitLabels();
    } else if (act === 'tgp-nav-prev' || act === 'tgp-nav-next') {
      // TGP's own 3-page step (renderSplitLabels' 'tgp' branch) — bumps and clamps to [0,2], not a
      // generic paged-list bump like the others above (TGP only ever has exactly three fixed pages).
      paneTgpPage[paneIdx] = Math.max(0, Math.min(2, paneTgpPage[paneIdx] + (act === 'tgp-nav-next' ? 1 : -1)));
      renderSplitLabels();
    } else if (act === 'tgp-zoom-in' || act === 'tgp-zoom-out') {
      // One level per call. A pointer press steps (and repeats) on pointerdown instead, and the
      // click listener skips these keys, so this only runs for a SOI Nav Select.
      stepTgpZoom(act === 'tgp-zoom-in' ? 1 : -1);
    } else if (act === 'lyt') {
      // LYT is a whole-document layout switch, not per-pane content (no PAGE_URL entry) — leaving
      // split is the only sensible destination, same as the 'unsplit' case below but landing on LYT
      // instead of the top/left pane's page.
      goToLyt();
    } else if (act === 'flw' || act === 'zin' || act === 'zout' || act === 'grid' || act === 'rt-next' || act === 'rt-prev'
        || act === 'wpt-next' || act === 'wpt-prev' || act === 'slew') {
      // MAP controls act on the pane's own map iframe — they don't navigate it away.
      paneMapSend(paneIdx, act === 'flw' ? 'toggle-follow' : act === 'zin' ? 'zoom-in' : act === 'zout' ? 'zoom-out'
        : act === 'grid' ? 'toggle-grid' : act === 'rt-next' ? 'route-next' : act === 'rt-prev' ? 'route-prev'
        : act === 'wpt-next' ? 'waypoint-next' : act === 'slew' ? 'slew-toggle' : 'waypoint-prev');
    } else if (act === 'rng-in' || act === 'rng-out') {
      // RDR's range rocker acts on the pane's own iframe, same as MAP's zoom above — paneMapSend
      // just posts to whichever iframe is in this pane, not MAP-specific despite the name. Reuses
      // the SAME 'zoom-in'/'zoom-out' action names MAP's zoom sends, which is also what SOI's Zoom
      // In/Out keybind sends when RDR is the focused surface (docs/page-cursor.md).
      paneMapSend(paneIdx, act === 'rng-in' ? 'zoom-in' : 'zoom-out');
    } else if (act === 'hsd-mode') {
      // HSD's CEN<->DEP toggle, same per-pane targeting as the range rocker above.
      paneMapSend(paneIdx, 'hsd-mode');
    } else if (act === 'doc-indx' || act === 'doc-next' || act === 'doc-prev') {
      // DOC's INDX/NEXT/PREV (issue #82) act on the pane's own iframe, same per-pane targeting as
      // the range rocker/MODE above — paneMapSend just posts to whichever iframe is in this pane,
      // not MAP-specific despite the name. No renaming needed (unlike rng-in/rng-out): these
      // actions are unique to DOC, so the action name is sent verbatim.
      paneMapSend(paneIdx, act);
    } else if (act === 'weapon.select') {
      // A weapon row: selection is aircraft-global, not a destination page — same case as the
      // full-view/shared switch below. It carries a data-pane tag only so the SOI cursor (soiKeys())
      // can scope to the focused pane; that tag would otherwise make this branch mistake
      // 'weapon.select' for a page name and hand it to paneNavigate.
      if (el.dataset.wname) sendCommand('weapon.select', { wname: el.dataset.wname }).catch(function() {});
    } else if (act === 'master-arms-on' || act === 'master-arms-off') {
      // Same reasoning as weapon.select above: a mod-state action, not a destination page. Only
      // carries a data-pane tag because it shares WPN's paginated item slots (buildWpnSplitPages).
      sendCommand('master-arms.set', { on: act === 'master-arms-on' }).catch(function() {});
    } else if (act === 'combat-mode-aa' || act === 'combat-mode-ag') {
      sendCommand('combat-mode.set', { group: act === 'combat-mode-aa' ? 'aa' : 'ag' }).catch(function() {});
    } else if (act === 'tgp-manual-toggle') {
      // MAN flips aircraft-global TGP manual mode without navigating the pane. The pane tag only
      // scopes the physical key to its split surface; treating the action as a page blanks it.
      sendCommand('tgp.manual-toggle').catch(function() {});
    } else if (act === 'tgp-ir-on' || act === 'tgp-ir-off') {
      // CLR/IR has the same in-place behavior as MAN.
      sendCommand('tgp.ir.set', { on: act === 'tgp-ir-on' }).catch(function() {});
    } else if (act === 'tgp-view-wtv' || act === 'tgp-view-stv') {
      // WTV/STV (issue #81) — same explicit-state in-place behavior as CLR/IR.
      sendCommand('tgp.view.set', { on: act === 'tgp-view-stv' }).catch(function() {});
    } else if (act === 'tgp-mark-steerpoint') {
      // STP (docs/steer-points.md) — a one-shot action, not a destination page.
      sendCommand('tgp.mark-steerpoint').catch(function() {});
    } else if (act === 'tgp-point-track') {
      // TRK — same action as the Point Track keybind, not a destination page.
      sendCommand('tgp.point-track').catch(function() {});
    } else if (act === 'tgp-manual-reset') {
      // RST — same action as the Manual Control Reset keybind, not a destination page.
      sendCommand('tgp.manual-reset').catch(function() {});
    } else {
      paneNavigate(paneIdx, act);
    }
    return;
  }

  switch (el.dataset.action) {
    case 'main': showPage('main'); mapSend('status-request'); break;   // pull fresh status on open
    case 'map':  showPage('map');  break;
    case 'wpt':  showPage('wpt');  break;
    case 'rtd':  showPage('rtd');  break;
    case 'adi':  showPage('adi');  break;
    case 'hsi':  showPage('hsi');  break;
    case 'spd':  showPage('spd');  break;
    case 'wpn':       wpnPage = Math.max(0, selWpnPageFull()); showPage('wpn'); break;   // open on the selected weapon's page
    case 'wpn-prev':  wpnPage--;   showPage('wpn'); break;   // renderWpn clamps on overshoot
    case 'wpn-next':  wpnPage++;   showPage('wpn'); break;
    case 'weapon.select':                                    // WPN bezel key → select the aligned weapon
      if (el.dataset.wname) sendCommand('weapon.select', { wname: el.dataset.wname }).catch(function() {});
      break;
    case 'master-arms-on':  sendCommand('master-arms.set', { on: true  }).catch(function() {}); break;
    case 'master-arms-off': sendCommand('master-arms.set', { on: false }).catch(function() {}); break;
    case 'combat-mode-aa':  sendCommand('combat-mode.set', { group: 'aa'  }).catch(function() {}); break;
    case 'combat-mode-ag':  sendCommand('combat-mode.set', { group: 'ag'  }).catch(function() {}); break;
    case 'tgp':  showPage('tgp');  break;
    // MAN is a blind toggle, with no paired "off" button (issue #81); CLR/IR and WTV/STV
    // (docs/tgp-single-target-view.md) are explicit-state commands, same shape as
    // master-arms.set/combat-mode.set above.
    case 'tgp-manual-toggle': sendCommand('tgp.manual-toggle').catch(function() {}); break;
    case 'tgp-ir-on':      sendCommand('tgp.ir.set', { on: true  }).catch(function() {}); break;
    case 'tgp-ir-off':     sendCommand('tgp.ir.set', { on: false }).catch(function() {}); break;
    case 'tgp-view-wtv':   sendCommand('tgp.view.set', { on: false }).catch(function() {}); break;
    case 'tgp-view-stv':   sendCommand('tgp.view.set', { on: true  }).catch(function() {}); break;
    case 'tgp-mark-steerpoint': sendCommand('tgp.mark-steerpoint').catch(function() {}); break;
    case 'tgp-point-track':     sendCommand('tgp.point-track').catch(function() {}); break;
    case 'tgp-manual-reset':    sendCommand('tgp.manual-reset').catch(function() {}); break;
    // Z+/Z- — SOI Nav Select only; a pointer press steps on pointerdown (isTgpZoomKey below).
    case 'tgp-zoom-in':  stepTgpZoom(1);  break;
    case 'tgp-zoom-out': stepTgpZoom(-1); break;
    // EXT (docs/extensions-api.md) always lands on the EXT hub itself — NAV.ext (ext-nav.js)
    // lists MAIN plus one entry per installed extension, rendered as ordinary full-view keys by
    // the generic NAV sweep in showPage. Picking one of THOSE is handled by the `default` case
    // below, since an extension id is a runtime string, not a literal `case` this switch can name.
    // Re-scans /ext-manifest on every click (not just at boot): an extension whose own Awake()
    // hadn't registered it yet the first time this shell fetched now gets picked up without a
    // full page reload. showPage('ext') again once the rescan lands — iframe.src assigned to its
    // own current value is a no-op, so this only touches the nav labels, not a page reload — but
    // only if EXT is still the page open by the time the fetch resolves.
    case 'ext':
      showPage('ext');
      ExtNav.load(NAV).then(function () { if (currentPage === 'ext') showPage('ext'); });
      break;
    case 'hud':  showPage('hud');  break;
    case 'keys':  showPage('keys');  break;
    case 'set':   showPage('set');   break;
    case 'ui':    showPage('ui');    break;
    case 'mapcfg': showPage('mapcfg'); break;
    case 'tgpcfg': showPage('tgpcfg'); break;
    case 'lyt':   showPage('lyt');   break;
    case 'avn':  showPage('avn');  break;
    case 'afm':  showPage('afm');  break;
    case 'rwr':  showPage('rwr');  break;
    case 'rdr':  showPage('rdr');  break;
    case 'hsd':  showPage('hsd');  break;
    case 'tgt':  showPage('tgt');  break;
    case 'td':   showPage('td');   break;
    case 'akf':  showPage('akf');  break;
    case 'sqd':  showPage('sqd');  break;
    case 'stat': showPage('stat'); break;
    case 'bdf':  showPage('bdf');  break;
    case 'pal':  showPage('pal');  break;
    case 'mis':  showPage('mis');  break;
    case 'obj':  showPage('obj');  break;
    case 'doc':  showPage('doc');  break;
    // DOC's own INDX/NEXT/PREV (issue #82) act on the page in place — same frameWin() targeting
    // as RDR's range rocker / HSD's MODE toggle above, since DOC is a #page-frame page too.
    case 'doc-indx': { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'doc-indx' }, '*'); } break;
    case 'doc-next': { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'doc-next' }, '*'); } break;
    case 'doc-prev': { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'doc-prev' }, '*'); } break;
    case 'flw':  mapSend('toggle-follow'); break;
    case 'zin':  mapSend('zoom-in');  break;
    case 'zout': mapSend('zoom-out'); break;
    case 'grid': mapSend('toggle-grid'); break;
    case 'rt-next': mapSend('route-next'); break;   // switch the active waypoint route
    case 'rt-prev': mapSend('route-prev'); break;
    case 'wpt-next': mapSend('waypoint-next'); break;   // route step or steer-point cycle
    case 'wpt-prev': mapSend('waypoint-prev'); break;
    case 'slew': mapSend('slew-toggle'); break;   // arm; the hold below opens the grid keypad
    // RDR's range rocker — mapSend() targets mapFrame specifically, wrong for RDR (a #page-frame
    // page), so this posts to frameWin() instead. Same 'zoom-in'/'zoom-out' action names as MAP's
    // zin/zout above: reused, not new, so SOI's Zoom In/Out keybind (which sends the same names —
    // docs/page-cursor.md) drives RDR range for free once RDR is SOI focus.
    case 'rng-in':  { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'zoom-in'  }, '*'); } break;
    case 'rng-out': { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'zoom-out' }, '*'); } break;
    // HSD's own CEN<->DEP toggle (docs/rdr-fcr-hsd.md) — same frameWin() targeting as the range
    // rocker above, since it's the same #page-frame page. FCR has no MODE key, so this action
    // name only ever fires from HSD's nav row.
    case 'hsd-mode': { const w = frameWin(); if (w) w.postMessage({ mfd: true, action: 'hsd-mode' }, '*'); } break;
    case 'hide-shell':
      // Collapse the whole shell (frame + strips + side keys) so the screen fills the
      // viewport — for fitting behind a physical MFD frame. Restore button brings it back.
      setShellHidden(true);
      break;
    case 'fll':  toggleFullscreen(); break;
    case 'wake': wakeController.toggle(); break;
    // Layout presets. Each enters split (carrying the full-view page into the top/left pane,
    // MAIN into the other) or, if already split, switches orientation in place. The square
    // (unsplit) below collapses back to single.
    case 'split':   setSplit('h');  break;   // H_SPLIT — top/bottom
    case 'vsplit':  setSplit('v');  break;   // V_SPLIT — left/right 50/50
    case 'vwsplit':   setSplit('vw');  break;   // V_WIDE_SPLIT_L — left/right 2:1, wide left
    case 'vwsplit-r': setSplit('vwr'); break;   // V_WIDE_SPLIT_R — left/right 2:1, wide right
    case 'unsplit':
      // One-way: collapse split back to single. No-op if already in single mode.
      // The full-screen pane adopts whatever the TOP pane was showing.
      if (!splitMode) break;
      splitMode = false;
      currentPage = panePages[0];
      applySplitMode();
      break;
    case 'swap': {
      // Between the pinned arrangement and the last one SWAP left for it (LayoutPin.swapStep).
      // ponytail: re-applying an arrangement reloads each pane's page, so per-pane scroll and
      // list paging reset; keeping them would mean snapshotting each pane's own state too.
      const step = LayoutPin.swapStep(captureArrangement(), pinnedLayout, swapPartner);
      if (!step) break;
      swapPartner = step.partner;
      applyArrangement(step.to);
      renderIndicators();   // the arrangement changed → PINNED chip visibility follows
      break;
    }
    case 'pin': {
      // Pin/unpin the whole current arrangement — split, variant and every pane's page.
      const here = captureArrangement();
      if (!LayoutPin.pinnable(here)) break;
      if (pinnedLayout && LayoutPin.sameArrangement(here, pinnedLayout)) { clearPin(); break; }   // toggle off
      setPin(here);
      break;
    }
    // Every other case above is a literal, authored page id — an installed extension's is a
    // runtime string (its manifest id), so it can't be one of them. Mirrors f35.js dispatch's
    // `if (has(action)) showPage(action)` tail.
    default:
      if (ExtNav.isExtensionPage(el.dataset.action)) showPage(el.dataset.action);
      break;
  }
}

// Toggle the browser's fullscreen mode on the whole page. Webkit prefix is for older Safari.
function toggleFullscreen() {
  const d = document, el = d.documentElement;
  if (!d.fullscreenElement && !d.webkitFullscreenElement) {
    (el.requestFullscreen || el.webkitRequestFullscreen || function(){}).call(el);
  } else {
    (d.exitFullscreen || d.webkitExitFullscreen || function(){}).call(d);
  }
}

// Hide/show the whole shell (frame chrome + strips + side keys). Collapsing it lets the
// screen fill the viewport; a resize event re-runs the page/pane layout for the new size.
function setShellHidden(hidden) {
  document.querySelector('.mfd').classList.toggle('shell-hidden', hidden);
  window.dispatchEvent(new Event('resize'));
}
document.getElementById('shell-restore').addEventListener('click', function() {
  setShellHidden(false);
});

// A/A · A/G bezel keys: press-and-HOLD resets combat mode to ALL, mirroring the physical PC
// keybind's own tap/hold pair (Keybinds.cs's PollTapHold, docs/radar-master-arms.md). soiAct
// ('select') below calls mfdButton() directly with no pointer events to time, so this only covers
// a literal mouse/touch press-and-hold on the on-screen key, not a SOI-navigated physical Select
// press.
const COMBAT_MODE_HOLD_MS = 500;   // matches tgt.js's LONG_MS / pad-cursor.js's DEFAULT_HOLD_MS
let combatModeHoldTimer = null;
let combatModeHoldFired = false;
function isCombatModeKey(el) {
  return !!el && (el.dataset.action === 'combat-mode-aa' || el.dataset.action === 'combat-mode-ag');
}
function clearCombatModeHold() {
  if (combatModeHoldTimer) { clearTimeout(combatModeHoldTimer); combatModeHoldTimer = null; }
}
document.querySelector('.mfd').addEventListener('pointerdown', function(e) {
  const k = e.target.closest('.key');
  if (!isCombatModeKey(k)) return;
  combatModeHoldFired = false;
  combatModeHoldTimer = setTimeout(function() {
    combatModeHoldFired = true;
    k.classList.add('lit');   // same brief press feedback mfdButton gives every tap
    setTimeout(function() { k.classList.remove('lit'); }, 150);
    sendCommand('combat-mode.set', { group: 'all' }).catch(function() {});
  }, COMBAT_MODE_HOLD_MS);
});
document.querySelector('.mfd').addEventListener('pointerup', clearCombatModeHold);
document.querySelector('.mfd').addEventListener('pointercancel', clearCombatModeHold);
document.querySelector('.mfd').addEventListener('pointerleave', clearCombatModeHold);

// W- bezel key: press-and-HOLD resets the active route to its first waypoint instead of stepping
// back one, mirroring the physical PC keybind's own tap/hold pair (Keybinds.cs's PollTapHold,
// map-waypoint-prev). Same shape as the combat-mode hold above; waypoint-reset (map.js) is a
// route-only reset that no-ops with no active route.
let wptPrevHoldTimer = null;
let wptPrevHoldFired = false;
function isWptPrevKey(el) { return !!el && el.dataset.action === 'wpt-prev'; }
function clearWptPrevHold() {
  if (wptPrevHoldTimer) { clearTimeout(wptPrevHoldTimer); wptPrevHoldTimer = null; }
}
document.querySelector('.mfd').addEventListener('pointerdown', function(e) {
  const k = e.target.closest('.key');
  if (!isWptPrevKey(k)) return;
  wptPrevHoldFired = false;
  wptPrevHoldTimer = setTimeout(function() {
    wptPrevHoldFired = true;
    k.classList.add('lit');   // same brief press feedback mfdButton gives every tap
    setTimeout(function() { k.classList.remove('lit'); }, 150);
    // Split mode: the pane's own map iframe, same targeting mfdButton's wpt-prev tap uses.
    if (splitMode && k.dataset.pane) paneMapSend(k.dataset.pane === 'top' ? 0 : 1, 'waypoint-reset');
    else mapSend('waypoint-reset');
  }, COMBAT_MODE_HOLD_MS);
});
document.querySelector('.mfd').addEventListener('pointerup', clearWptPrevHold);
document.querySelector('.mfd').addEventListener('pointercancel', clearWptPrevHold);
document.querySelector('.mfd').addEventListener('pointerleave', clearWptPrevHold);

// SLEW bezel key (issue #103): a tap arms the map (mfdButton's slew-toggle), press-and-HOLD opens
// the grid keypad instead. Same shape as the W- hold above; the tap's click is swallowed once the
// hold fired.
let slewHoldTimer = null;
let slewHoldFired = false;
function isSlewKey(el) { return !!el && el.dataset.action === 'slew'; }
function clearSlewHold() {
  if (slewHoldTimer) { clearTimeout(slewHoldTimer); slewHoldTimer = null; }
}
document.querySelector('.mfd').addEventListener('pointerdown', function(e) {
  const k = e.target.closest('.key');
  if (!isSlewKey(k)) return;
  slewHoldFired = false;
  slewHoldTimer = setTimeout(function() {
    slewHoldFired = true;
    k.classList.add('lit');
    setTimeout(function() { k.classList.remove('lit'); }, 150);
    if (splitMode && k.dataset.pane) paneMapSend(k.dataset.pane === 'top' ? 0 : 1, 'slew-keypad');
    else mapSend('slew-keypad');
  }, COMBAT_MODE_HOLD_MS);
});
document.querySelector('.mfd').addEventListener('pointerup', clearSlewHold);
document.querySelector('.mfd').addEventListener('pointercancel', clearSlewHold);
document.querySelector('.mfd').addEventListener('pointerleave', clearSlewHold);

// TGP page's Z+/Z- bezel keys: discrete magnification LEVELS (tgp.zoom.step,
// TgpManualControl.StepZoom) rather than the physical Cursor Zoom In/Out keybind's own
// continuous rate — dialing through every intermediate magnification decimal-by-decimal was slow
// to land on a specific number. One press jumps a level; holding repeats at a fixed interval
// (typematic — press once immediately, then repeat after an initial delay) until released.
// Tracked by pointerId rather than re-checking which key is under the pointer at release, so
// dragging off the key before lifting still stops the repeat.
const TGP_ZOOM_STEP_INITIAL_DELAY_MS = 350;
const TGP_ZOOM_STEP_REPEAT_MS = 150;
function isTgpZoomKey(el) { return !!el && (el.dataset.action === 'tgp-zoom-in' || el.dataset.action === 'tgp-zoom-out'); }
let tgpZoomPointerId = null;
let tgpZoomTimer = null;
function stepTgpZoom(dir) { sendCommand('tgp.zoom.step', { index: dir }).catch(function() {}); }
document.querySelector('.mfd').addEventListener('pointerdown', function(e) {
  const k = e.target.closest('.key');
  if (!isTgpZoomKey(k) || tgpZoomPointerId !== null) return;
  const dir = k.dataset.action === 'tgp-zoom-in' ? 1 : -1;
  tgpZoomPointerId = e.pointerId;
  stepTgpZoom(dir);
  tgpZoomTimer = setTimeout(function repeat() {
    stepTgpZoom(dir);
    tgpZoomTimer = setTimeout(repeat, TGP_ZOOM_STEP_REPEAT_MS);
  }, TGP_ZOOM_STEP_INITIAL_DELAY_MS);
});
function stopTgpZoom(e) {
  if (e.pointerId !== tgpZoomPointerId) return;
  tgpZoomPointerId = null;
  clearTimeout(tgpZoomTimer);
  tgpZoomTimer = null;
}
document.querySelector('.mfd').addEventListener('pointerup', stopTgpZoom);
document.querySelector('.mfd').addEventListener('pointercancel', stopTgpZoom);
document.querySelector('.mfd').addEventListener('pointerleave', stopTgpZoom);

// Event delegation covers both generated keys and standalone controls.
document.querySelector('.mfd').addEventListener('click', function(e) {
  const k = e.target.closest('.key');
  if (!k) return;
  // The holds above already fired — the click that follows pointerup must not also re-engage the
  // tap behavior (a browser fires click after pointerup regardless of press duration).
  if (isCombatModeKey(k) && combatModeHoldFired) { combatModeHoldFired = false; return; }
  if (isWptPrevKey(k) && wptPrevHoldFired) { wptPrevHoldFired = false; return; }
  if (isSlewKey(k) && slewHoldFired) { slewHoldFired = false; return; }
  if (isTgpZoomKey(k)) return;   // pointerdown already stepped
  mfdButton(k);
});

window.addEventListener('resize', function() {
  // Orientation can flip on resize without matchMedia's 'change' always firing in every
  // environment, so refresh + re-broadcast here too (resize is guaranteed to fire).
  applyShellOrientation();
  broadcastOrientation();
  // Re-align labels to the (moved) bezel keys. In split mode the labels belong to the
  // per-pane layout, so re-run renderSplitLabels — calling showPage(currentPage) here
  // would clobber the split bezel with the single-pane page's full 6-item layout.
  if (splitMode) { renderSplitLabels(); forwardWpnLayoutToPanes(); }
  else           showPage(currentPage);
  positionSoiRing();   // the recess/panes resized — keep the ring on the focused surface
});
// Route-LIBRARY forward (not to be confused with forwardWptToFrame/Panes above, which forward the
// mapinfo readout slice specifically) — pushes RouteStore's data down to every pane/frame so only
// this shell document polls /wpt-options (docs/hud-waypoint-indicator.md); an independent poller
// per open MAP/WPT pane would multiply requests and redraws by however many were open. Sent to
// every pane/frame unconditionally rather than gated by panePages like the mapinfo forwards —
// routes matter to both MAP and WPT, and an unused postMessage to a page that isn't listening for
// it is negligible next to the redundant fetch/parse/compare loop it replaces.
function wptRoutesMsg() { return { mfd: true, type: 'wpt-routes', data: WaypointsStore.load() }; }
// Unlike every other ToPanes function above, this one is unconditional — sent to every pane
// regardless of page (routes matter to both MAP and WPT, see the comment above), so it doesn't
// filter by panePages and can't go through the generic forwardToPanes(page, payload) helper.
function forwardWptRoutesToPanes() {
  const payload = wptRoutesMsg();
  paneIframes.forEach(function (iframe) { if (iframe.contentWindow) iframe.contentWindow.postMessage(payload, '*'); });
}
function forwardWptRoutesToFrame() { forwardToFrame(wptRoutesMsg()); }
// MAP runs in its own always-loaded mapFrame (the tap), separate from both #page-frame and the
// split panes, whether or not MAP is the currently visible page — so it needs this push too, not
// just the two targets above, or its route overlay stays stuck on whatever it caught up with at
// load and never sees a later edit.
function forwardWptRoutesToMap() {
  if (mapFrame && mapFrame.contentWindow)
    mapFrame.contentWindow.postMessage(wptRoutesMsg(), '*');
}

// MAP's route and context-navigation controls derive from the shared navigation library. The
// plugin is the single source of truth (docs/steer-points.md) — this shell document loads its own
// copy of waypoints-store.js (mfd.html), which listens for the SSE-pushed 'wpt-options-push' and
// fires this event on any change, from any page, any device (a squadmate's shared route or steer
// point is applied directly plugin-side, Squad.HandleData, and shows up as a pendingShared entry
// the same way — WPT's own ACCEPT/REJECT is what turns it into a real item, not this event).
// Re-render live to pick that up while MAP is showing, full view or split, and push the new data
// down to every embedded MAP/WPT iframe.
window.addEventListener('wptroutes:changed', function() {
  if (splitMode) { if (panePages.indexOf('map') !== -1) renderSplitLabels(); }
  else if (currentPage === 'map') showPage('map');
  forwardWptRoutesToPanes();
  forwardWptRoutesToFrame();
  forwardWptRoutesToMap();
});

// ── SAVE/LOAD LAYOUT — browser-side keyboard shortcuts only, no joystick/HOTAS. ────────────────
// S saves the current arrangement (split mode + variant + per-pane pages, or the full-view page)
// under a name; L opens a picker of every saved CLASSIC layout and applies the one clicked.
// Storage is server-side (LayoutStore.cs), so a layout saved here shows up on every other
// connected browser (including the F-35 shell, which keeps its own list — see f35.js's twin of
// this block — filtered by `shell` so a browser is never offered an arrangement it can't apply).
// The split, its variant and every pane's page — what PIN pins and SWAP restores.
function captureArrangement() {
  return splitMode
    ? { splitMode: true, splitVariant: splitVariant, pages: panePages.slice() }
    : { splitMode: false, pages: [currentPage] };
}

function captureLayoutState() {
  const state = captureArrangement();
  // The PIN — a layout saved while the LYT page is showing (it has no per-pane content, so it's
  // always full-view) remembers LYT itself, not whatever arrangement the pilot actually cares
  // about. Carrying pinnedLayout along lets a single SWAP after LOAD jump straight back to it.
  state.pinnedLayout = pinnedLayout;
  return state;
}

function applyArrangement(state) {
  const pages = (state && state.pages && state.pages.length) ? state.pages : ['main'];
  if (state && state.splitMode) {
    const validVariant = ['v', 'vw', 'vwr'].indexOf(state.splitVariant) !== -1;
    setSplit(validVariant ? state.splitVariant : 'h');
    paneNavigate(0, pages[0] || 'main');
    paneNavigate(1, pages[1] || 'main');
  } else if (splitMode) {
    splitMode = false;
    currentPage = pages[0] || 'main';
    applySplitMode();   // its own showPage(currentPage) lands on the restored page directly
  } else {
    showPage(pages[0] || 'main');
  }
}

function applyLayoutState(state) {
  applyArrangement(state);
  // Panes the layout keeps out of the SOI rotation (the LYT page's edit dialog writes `soi`, one
  // entry per pane, a full view's single one included); a layout without one leaves the current
  // membership alone.
  if (state && Array.isArray(state.soi)) {
    state.soi.forEach(function(on, pane) {
      sendCommand('soi.include', { cid: myCid, n: pane, on: on !== false }).catch(function() {});
    });
  }
  const restoredPin = LayoutPin.pinFromState(state);
  if (restoredPin) setPin(restoredPin);
  else clearPin();
}

// SOI include/exclude checkboxes (issue #58), shown above LOAD LAYOUT's list — describes this
// browser's own live surfaces so LayoutKeydown can fetch/set their SOI-ring membership without
// knowing CLASSIC's split model itself. Pane 0 is always TOP (H_SPLIT) or LEFT (any V_SPLIT
// variant); pane 1 is BOTTOM or RIGHT — same convention soiKeys()'s paneTag already uses.
function soiSurfaces() {
  const labels = !splitMode
    ? ['Include panel in SOI']
    : splitVariant === 'h'
      ? ['Include TOP panel in SOI', 'Include BOTTOM panel in SOI']
      : ['Include LEFT panel in SOI', 'Include RIGHT panel in SOI'];
  const names = !splitMode ? ['FULL VIEW'] : splitVariant === 'h' ? ['TOP PANE', 'BOTTOM PANE'] : ['LEFT PANE', 'RIGHT PANE'];
  return { cid: myCid, labels: labels, names: names };
}

// Leaves a split for the LYT page (whole-document, never a pane) or opens it from full view.
function goToLyt() {
  if (splitMode) { splitMode = false; currentPage = 'lyt'; applySplitMode(); }
  else showPage('lyt');
}

// SAVE/LOAD LAYOUT keyboard wiring is shared with f35.js via src/web/shell/layout-keydown.js —
// only captureLayoutState/applyLayoutState (this shell's own state shape) stay here.
const { openSaveLayoutModal, openLoadLayoutModal, loadSlotAct, loadById, handleLayoutKeydown, wireLayoutKeydown } =
  LayoutKeydown.makeLayoutKeydownHandlers('classic', captureLayoutState, applyLayoutState, soiSurfaces,
    { slots: LayoutKeybinds.SLOT_COUNT });
window.addEventListener('keydown', handleLayoutKeydown);
wireLayoutKeydown(mapFrame);
wireLayoutKeydown(pageFrame);
wireLayoutKeydown(paneIframes[0]);
wireLayoutKeydown(paneIframes[1]);

wakeController.start();
loadConfigUrls();
// Each window keeps its own pages, split and PIN across a reload, and a new window starts on MAIN:
// sessionStorage is per tab and survives a reload but not a close. Written once on pagehide (which
// a reload and a hard reload both fire) rather than on every change. Guarded like setLayout:
// storage throws in some private-mode browsers.
const SESSION_KEY = 'classic-session';
window.addEventListener('pagehide', function() {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(captureLayoutState())); } catch (e) {}
});
let sessionState = null;
try { sessionState = JSON.parse(sessionStorage.getItem(SESSION_KEY)); } catch (e) {}
// A restored extension page needs the manifest first, or NAV doesn't know it yet.
if (sessionState) extNavLoaded.catch(function() {}).then(function() { applyLayoutState(sessionState); });
else showPage('main');   // start on the MAIN page
flickerScreen();    // CRT boot flicker on first load
runBootLoading();   // boot loader in the centre info box on first load
