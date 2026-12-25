// Where each layout sends a NAV destination — the two routing tables, deliberately side by side.
//
// NAV (nav-model.js) says WHAT a pilot can reach; this says where each layout mounts it. They live
// together because they must agree: every destination in NAV needs an entry in EVERY table below,
// or that button is dead in one place and nobody notices until someone presses it there. Keeping
// them adjacent means adding a page puts the omission in front of you; layout-coverage.test.js is
// the backstop that fails if it still slips through.
//
// Three tables, not two — the bezel routes full view and split panes differently (?bare, and MAIN/
// MAP are chrome in full view but ordinary panes in a split), so it carries one of each.
//
// Layout-SPECIFIC data, unlike NAV — the URLs differ (the bezel serves panes ?bare, the F-35 mounts
// portals) and each layout may host a destination differently. That is the seam working as intended
// (docs/layouts.md), not a leak: NAV still carries no placement.
(function (root) {
  // Classic bezel, FULL view — pages that render in #page-frame; showPage switches the frame's src
  // as you move between them. MAIN and MAP are absent on purpose: MAIN's full view is the shell's
  // own info-box chrome and MAP is the always-on base iframe underneath, so neither is ever mounted
  // here. Every other destination must appear, or the page renders blank in full view while still
  // working in a split pane.
  const CLASSIC_FULL = {
    wpn:  '/wpn',
    tgp:  '/tgp',
    avn:  '/avn',
    afm:  '/afm',
    adi:  '/adi',   // the Avionics hub's attitude and navigation pages (docs/adi-hsi-pages.md)
    hsi:  '/hsi',
    rwr:  '/rwr',
    rdr:  '/rdr',
    hsd:  '/hsd',
    tgt:  '/tgt',
    hud:  '/hud',
    akf:  '/akf',
    bdf:  '/bdf',
    pal:  '/bdf?pal',
    mis:  '/mis',
    obj:  '/obj',
    keys: '/keybinds',
    set:  '/set',
    ui:   '/ui',
    wpt: '/wpt',
    // Route and steer-point details (docs/wpt-rework.md) — one page, two views, the same way /bdf
    // serves PAL.
    rtd: '/rtd',
    spd: '/rtd?spd',
    sqd: '/sqd',
    mapcfg: '/mapcfg',
    tgpcfg: '/tgp#cfg',
    td: '/td',   // Target Designator (issue #47) — reached from TGT's switch (td-nav.js), not MAIN
    stat: '/stat',   // squad fuel and munitions (docs/flight-lead-page.md) — reached from SQD's
    // EXT hub (docs/extensions-api.md) — the EXT dispatch's landing page regardless of how many
    // extensions are installed. Its own content distinguishes "none installed" from "pick one
    // below"; the picking itself happens via NAV.ext's per-extension entries, each its own
    // /ext/<id> destination (not listed here — see ExtNav.isExtensionPage's fallback in
    // paneUrl/frameUrlFor/F35_PAGES' `has`).
    ext: '/ext',
    // DOC (kneeboard documents viewer, issue #82) — reached via the AKF/MIS/OBJ/BDF/PAL switch,
    // not from MAIN directly — see nav-model.js's own comment on NAV.doc.
    doc: '/doc',
    // LYT (docs/lyt-rework.md) — the layout manager, reached from CFG. Full view only on the bezel
    // (its LYT key collapses a split), so it has no split-pane entry; the F-35 mounts it in a portal.
    lyt: '/lyt',
  };

  // Classic bezel, SPLIT panes — the same destinations served ?bare, plus MAIN and MAP, which do
  // mount as ordinary pane iframes here. paneUrl represents an unresolved page as 'about:blank';
  // paneNavigate rejects that sentinel before it changes the current pane.
  const CLASSIC_SPLIT = {
    main: '/main?bare',
    // relay=1: this pane never opens its own /stream — it renders from the shell-relayed
    // 'map-frame' messages the always-on mapFrame's connection already produces
    // (docs/mfd-shared-telemetry-connection.md).
    map:  '/map-view?bare&relay=1',
    avn:  '/avn?bare',
    afm:  '/afm?bare',
    adi:  '/adi?bare',
    hsi:  '/hsi?bare',
    tgp:  '/tgp?bare',
    wpn:  '/wpn?bare',
    rwr:  '/rwr?bare',
    rdr:  '/rdr?bare',
    hsd:  '/hsd?bare',
    tgt:  '/tgt?bare',
    akf:  '/akf?bare',
    bdf:  '/bdf?bare',
    pal:  '/bdf?bare&pal',
    mis:  '/mis?bare',
    obj:  '/obj?bare',
    hud:  '/hud?bare',
    keys: '/keybinds?bare',
    set:  '/set?bare',
    ui:   '/ui?bare',
    wpt: '/wpt?bare',
    rtd: '/rtd?bare',
    spd: '/rtd?bare&spd',
    sqd: '/sqd?bare',
    mapcfg: '/mapcfg?bare',
    tgpcfg: '/tgp?bare#cfg',
    td: '/td?bare',
    stat: '/stat?bare',
    ext: '/ext?bare',
    doc: '/doc?bare',
  };

  // F-35 glass — the page each portal mounts. MAIN maps to no page and `null` is meaningful there
  // (the portal shows this layout's own chooser), so membership is tested with `in`, not truthiness.
  const F35 = {
    main: null,
    // No ?nochrome: the master strip doesn't carry the mission name/grid (that room goes to the
    // THRL/FUEL gauges instead), so a MAP portal draws its own mission bar + GRID chip, same as
    // the bezel's MAP. relay=1: never opens its own /stream — see CLASSIC_SPLIT.map above.
    // ?grips: the portal's corner grips sit over the map, so its bottom-right chips move clear.
    map:  '/map-view?bare&relay=1&grips',
    // ?ecam: ENG's ECAM skin (docs/eng-page.md) — the same page and data, drawn with minimal
    // ECAM-style dials. A URL flag for the same reason as ?nochrome: the page picks its markup
    // before its first paint.
    avn:  '/avn?ecam',
    afm:  '/afm',   // reuses the avn feed — see PAGE_FEEDS in f35.js
    adi:  '/adi',
    hsi:  '/hsi',
    rwr:  '/rwr',
    rdr:  '/rdr',
    hsd:  '/hsd',
    tgt:  '/tgt',
    tgp:  '/tgp',
    wpn:  '/wpn',
    akf:  '/akf',
    bdf:  '/bdf',
    pal:  '/bdf?pal',
    mis:  '/mis',
    obj:  '/obj',
    hud:  '/hud',
    keys: '/keybinds',
    set:  '/set',
    ui:   '/ui',
    wpt: '/wpt',
    rtd: '/rtd',
    spd: '/rtd?spd',
    sqd: '/sqd',
    mapcfg: '/mapcfg',
    tgpcfg: '/tgp#cfg',
    td: '/td',
    stat: '/stat',
    ext: '/ext',
    doc: '/doc',
    // ?f35: the page marks this shell's card and lists its layouts (lyt.js).
    lyt: '/lyt?f35',
  };

  function navigateFrame(frame, url) {
    const destination = new URL(url, root.location.href);
    try {
      const current = new URL(frame.contentWindow.location.href);
      if (current.origin === destination.origin && current.pathname === '/tgp' &&
          destination.pathname === '/tgp' && current.search === destination.search) {
        if (current.hash !== destination.hash) frame.contentWindow.location.hash = destination.hash;
        return;
      }
      // A hard reload here (as opposed to the hash-only reuse above) destroys the whole TGP
      // document and its live MJPEG connection — logged when that happens for
      // a TGP/TGPCFG destination specifically, versus tgp.js's own pagehide/hashchange logging
      // firing for a reason that didn't originate here (e.g. the browser reclaiming a backgrounded
      // iframe on its own).
      if (destination.pathname === '/tgp' || current.pathname === '/tgp') {
        console.info('[NOXMFD TGP] navigateFrame: reloading ' + current.href + ' -> ' + destination.href + ' (no shared-document match).');
      }
    } catch (_) { /* Extension frames can be cross-origin; normal navigation replaces them. */ }
    if (frame.getAttribute('src') !== url) frame.src = url;
  }
  const api = { CLASSIC_FULL, CLASSIC_SPLIT, F35, navigateFrame };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LayoutPages = api;
})(typeof self !== 'undefined' ? self : this);
