# `src/web/` — the MFD frontend

The whole in-mod UI lives here as real `.html` / `.css` / `.js` files, baked into the DLL as
embedded resources and served by `src/plugin/Http/TelemetryAssets.cs` (`ServeAssetRel`,
suffix-matched against the resource manifest). No C# string blobs, no bundler, no framework —
vanilla JS + `postMessage`.

Full design history and decisions: [`docs/src-architecture.md`](../../docs/src-architecture.md).

## Layout

```
src/web/
  shared/   font.css  colors.css  theme.css  lit-panel.css  cfg-page.css  slide-switch.css  preset-dialog.css  share-tech-mono.woff2   # passive cross-page assets; colors.css holds every colour token
  services/ telemetry-source.js  send-command.js          # active shared code (the providers)
            preset-cards.js  .test.js                     # the 5 preset cards + SAVE PRESET dialog (HUD and TGT)
            pad-cursor.js                                 # the shared PAD crosshair (docs/page-cursor.md)
            cursor-zoom.js                                # FCR/HSD's cursor-anchored zoom + icon-shrink (docs/page-cursor.md)
            pending-selection.js                          # FCR/HSD's optimistic Select tracking, MAP's own shape (docs/page-cursor.md)
            battle-damage.js                              # RDR/HSD/TGP's FAIL screen + page → system rules (docs/battle-damage.md)
            remote-keybinds.js                            # opt-in browser keybind listener
            rail-collapse.js                              # KEY's and UI's collapsible sidebar toggle
            confirm-dialog.js                             # the question asked before a delete (WPT, LYT, SQD, both shells)
            range-format.js                               # the range format TGT, TD and OBJ share (docs/units-toggle.md)
  shell/    shared/        nav-model.js                   # NAV registry — the layout seam, BOTH shells load it
                           layout-pages.js                # where each layout mounts each NAV destination
                           layout-keydown.js               # shared SAVE/LOAD LAYOUT + Layout 1-5 keyboard wiring
                           layout-store.js  .test.js  layout-modal.js/.css  # SAVE/LOAD LAYOUT storage + the F-35's LOAD and ADD WIDGET lists
                           layout-edit-dialog.js/.css  layout-load-dialog.js  # both shells' SAVE (new or replace), CLASSIC's LOAD popup + the LYT edit dialog (docs/lyt-rework.md)
                           layout-keybinds.js              # SAVE/LOAD LAYOUT + Layout 1-5 key matching, slot keybind box
                           master-screen.js  .test.js      # this screen's name + its layout in the active master mode (docs/master-mode.md)
                           layout-pin.js  .test.js         # PIN/SWAP arrangement compare + saved-pin parsing, both shells
                           boot-reveal.js                 # shared boot loading-bar + typewriter mechanics
                           wake-lock.js  wake-lock.test.js # screen wake-lock controller (docs/screen-wake-lock.md)
                           theme-live.js  .test.js        # applies a changed colour theme to every hosted frame (issue #105)
                           scroll-fade.js  .test.js       # marks what is scrolling, so its scrollbar fades in (theme.css); pages with a standalone "back" link load it too
                           ext-nav.js                     # EXT hub's runtime extension-nav plan builder
                           td-nav.js                      # the squad leader's TGT/TD and SQD/STAT switches —
                                                           # same shape as ext-nav.js, gated on live squad leadership
                           tgp-marks.js                   # shared TGP mark-light derivation
            layout-sticky.test.js                         # the classic⇄f35 redirect handoff — belongs to neither
            layout-coverage.test.js                       # every NAV destination reachable in BOTH layouts
            classic/       mfd.html  mfd.css  mfd.js       # the classic bezel shell (host + router)
                           split-keymap.js                 # bezel key-slot logic (split panes)
                           classic-paging.js               # pure split-pane pagination + list-page key layout
                           conn-lost-banner.js  .test.js   # disconnect-banner dismiss/re-arm state machine (issue #79)
            f35/           f35.html  f35.css  f35.js       # a second shell: borderless F-35 glass, N portals
                           f35-glass.js  f35-wpn-paging.js  # portal merge/split geometry, WPN pagination
                           f35-strip.js                    # master-strip widget catalog + slot edits
  pages/
    map/    map.html  map.css  map.js     # the live map view (imports services/telemetry-source.js)
            map-transform.js              # its pure world⇄pixel maths (pan/zoom/letterbox)
            map-hit.js                    # its tap/click hit test: nearest targetable contact in reach
            map-icon-style.js  .test.js   # contact icon opacity/dim/blend from MAP CFG docs/map-icon-settings.md
    wpt/    wpt.html  wpt.css  wpt.js     # route/steer-point manager (docs/wpt-rework.md), thin client over the plugin's
            waypoints-store.js            # RouteStore (docs/steer-points.md) — one bootstrap
                                           # fetch, then the shell's relayed SSE push (docs/sse-push-refactor.md)
            wpt-route.js  wpt-route.test.js  # /wpt-options + POST /command, no local persistence
    rtd/    rtd.html  rtd.css  rtd.js     # route details (/rtd) and steer-point details (/rtd?spd), the WPT family's detail pages
    lyt/    lyt.html  lyt.css  lyt.js     # layout manager (docs/lyt-rework.md): shell cards, key boxes, saved layouts
            lyt-slots.js  .test.js        # pure: saved layout data -> split name, pane rects, pages, SOI membership
            lyt-row.js                    # a saved layout's row + its delete question, shared with both shells' LOAD lists
            lyt-row.js  lyt-rows.css      # the saved-layout row, shared with the shells' SAVE and LOAD popups
            master-modes.js               # MASTER MODES cards, their editor and the screen naming dialog (docs/master-mode.md)
            master-rows.js  .test.js      # pure: the editor's SCREENS rows
    sqd/    sqd.html  sqd.css  sqd.js     # squad membership over Steam P2P (docs/squadron-transport.md) —
                                           # every other squad in the faction (docs/faction-broadcast.md) and
                                           # the pilot's own callsign (docs/self-callsign.md) —
                                           # squad state and the match roster both ride the shell's relayed
                                           # SSE pushes (docs/sse-push-refactor.md), no polling of its own
            sqd-pilots.js      .test.js   # pure duplicate-callsign helpers behind the SAME CALLSIGN /
                                           # ALSO FLOWN BY notes (issue #107)
            callsigns.js       .test.js   # the pickers' built-in callsign list (issue #42) and
                                           # activeCallsigns: the player's callsigns.txt list instead,
                                           # when the SQD state carries one (issue #102)
    stat/   stat.html  stat.css  stat.js  # the squad leader's fuel and munitions list
                                           # (docs/flight-lead-page.md), reached from SQD's nav; names and
                                           # aircraft from 'sqd-state', the rest from 'stat-state-push'
            stat-rows.js       .test.js   # pure: joins the two into rows, sums and the SQUAD total
    td/     td.html  td.css  td.js        # Target Designator (issue #47, docs/target-designator.md) — the
                                           # squad leader's assignment matrix (members answer a designation
                                           # on TGT's dock instead), no polling of its own by design: one
                                           # bootstrap fetch on load, then the shell's relayed 'sqd-state'/
                                           # 'td-state-push' SSE pushes (docs/sse-push-refactor.md), plus the
                                           # shell's own 'tgt-targets' mirror for the leader's live rows
            td-redraw-gate.js  .test.js   # pure "did the id set or the metric preference change"
                                           # decision behind that mirror's redraw gate (issue #84)
            td-matrix.js       .test.js   # pure matrix rules: cell/row/column toggles and each member's
                                           # SENT/CHANGED/UNSENT status
    ui/     ui.html  ui.css  ui.js        # CFG > UI colour themes (issue #105): collapsible saved-theme
                                           # list, tabbed HSD/MAP/RWR/TGT previews, one picker per
                                           # editable colour in two columns, the SOI line's style,
                                           # width and spacing options; bootstraps from
                                           # GET /themes, then the shell's relayed 'themes-push'
            ui-tokens.js  .test.js        # the editable tokens, kept in step with ThemeColors.Tokens (C#)
    set/    set.html  set.css  set.js     # CFG > SET ON/OFF settings (docs/settings-page.md), from the
                                           # shell's relayed 'keybinds-config-push'
    wpn/  tgt/  tgp/  avn/  afm/  adi/  hsi/  rwr/  rdr/  hsd/  hud/  bdf/  mis/  obj/  akf/  mapcfg/  tgpcfg/
    doc/                                       # reactive MFD pages, one folder each (bdf.js doubles as PAL, ?pal;
                                               # akf = kill feed/session stats docs/akf-page.md; mapcfg/tgpcfg =
                                               # each page's own refresh-rate/quality settings, reached from that
                                               # page's own nav row, not CFG — see nav-model.js's NAV.mapcfg/tgpcfg;
                                               # styled together by shared/cfg-page.css;
                                               # doc = kneeboard documents viewer, issue #82, one of the
                                               # AKF/MIS/OBJ/BDF/PAL/DOC switch — see nav-model.js's NAV.doc)
                                               # some carry a pure sibling module — see below
    ext/                                       # EXT hub — lists extensions discovered at runtime via
                                               # /ext-manifest (shell/shared/ext-nav.js), no fixed page content of
                                               # its own; each extension serves its own page under /ext/<id>
                                               # (docs/extensions-api.md)
    keybinds/                                  # frame-hosted like the pages above, not a standalone document
    main/                                      # the split-pane MAIN card (full-view MAIN is shell chrome);
                                               # main-urls.js (+ .test.js) builds both cards' URL rows
```

Two shells render the same pages: the classic bezel (`shell/classic/mfd.js`) and the F-35 glass
(`shell/f35/f35.js`), sharing the NAV model, the page-routing tables (`shell/shared/layout-pages.js`),
`sendCommand`, the opt-in remote keybind listener (`services/remote-keybinds.js`), and the
SAVE/LOAD LAYOUT keyboard wiring
(`shell/shared/layout-keydown.js`) and the boot loading-bar/typewriter mechanics
(`shell/shared/boot-reveal.js`) — see [`docs/layouts.md`](../../docs/layouts.md). `*.test.js` files sitting next to their module (e.g.
`nav-model.test.js`, `f35-glass.test.js`, `classic-paging.test.js`) are Node self-checks, run by hand
(`node src/web/<path>/whatever.test.js` from anywhere), never fetched by a browser (excluded from the
embedded-resource glob). The whole suite: `find src/web -name '*.test.js' -exec node {} \;`. Most are
CommonJS; the two under `services/` load their ES-module subject with dynamic `import()` and so need
Node >= 22.7, since no `package.json` declares the module type.
Logic worth checking gets split into a **pure sibling module** the page loads and a test drives
without a DOM — the page keeps the elements and live state and passes what the module needs in. The
same move the shell makes with `nav-model.js` / `classic-paging.js`. Named for what it does:
`map-transform.js` (world⇄pixel maths), `bdf-funds.js` (the magnitude-band money format, BDF/PAL's and the F-35 strip's),
`keybinds-keymap.js` (KeyboardEvent ⇄ Unity KeyCode names, including Ctrl/Alt/Shift chords), `keybinds-groups.js` (the KEY page's flight-order grouping, bound counts, search text, and the device columns), `keybinds-file.js` (the KEY page's IMPORT pre-check of a picked keybinds file), `remote-keybinds.js` (the
per-browser KEY-page listener that maps configured keys, or those of the browser's own input layer, into `/command` posts), `wpt-route.js`
(navigation display derivation — bearing/distance math, effective route/steer target selection,
and client-side pre-validation for pasted JSON; the actual navigation data and its mutation live
server-side in `RouteStore`, not here — see
`waypoints-store.js`), `doc-cycle.js` (DOC's NEXT/PREV wrap-around stepping, issue #82), and
`<x>-*-policy.js` where the
logic really is a classification rule (`avn-status-policy.js`, `avn-throttle-policy.js`, `avn-eng-policy.js`,
`afm-bg-policy.js`, `afm-failure-policy.js`, `afm-layout-policy.js`). Everything else on a page is DOM-coupled rendering and
is left to the harness and the eye, not to Node asserts.

Convention per page: `src/web/pages/<x>/<x>.{html,css,js}`, served at `/<x>`. The HTML links
`/assets/shared/font.css` + `theme.css`, then its own `<x>.css`, and ends with `<script
src="/assets/pages/<x>/<x>.js">`. Add files freely — the csproj embeds `src/web/**/*`. A page with
a title header sizes and spaces it from `theme.css`'s `--page-title-size`,
`--page-title-tracking`, `--page-head-gap` and `--page-top`, so every page title matches.

Boxed controls have rounded corners, sized by kind: 3px for small controls and fields, 4px for buttons,
5px for lamp buttons (`shared/lit-panel.css`), 6px for dialogs.

Buttons, links and selects get their hover highlight from `theme.css`. A clickable element of any other
kind needs the `pad-hoverable` class; on a page with a PAD cursor, so does every control the cursor
can press.

## Component roles — read this before touching the data path

The three roles are **not** symmetric. The clean rule ("shell funnels data down into dumb pages")
holds for every page but one: **MAP is special**: it is the single telemetry *source*, not a
reactive sink.

```
   mod /stream (SSE, ~10 Hz)
          │
          ▼
   ┌──────────────┐  The ONLY EventSource('/stream') consumer. Internally split (SRP) into
   │  MAP iframe  │  TelemetrySource (services/telemetry-source.js — owns the SSE connection, derives
   │ source +view │  the slices below, posts them UP) and the map view (map.js — renders the live
   │              │  map/HUD from the frames the source hands back). One iframe on purpose:
   │              │  the view needs the full frame every tick, so the parse stays in-process.
   │              │  Slices posted up: status·mapinfo·loadout·cm·tgp·targets·rwr·mw·rdr·avn·
   │              │  tgt·bdf·pal·mis·obj·follow·grid, plus the focus/input events
   │              │  soi-cid·soi·soi-act·cursor·cursor-held·cursor-select·map-act, plus the
   │              │  change-gated SSE relays sqd-state·td-state-push·stat-state-push·wpt-options-push·
   │              │  keybinds-config-push·hud-options-push·server-players-push (docs/sse-push-
   │              │  refactor.md)·sysdmg-push (docs/battle-damage.md), plus map-frame — the raw
   │              │  frame, so a MAP pane/portal that ISN'T this one can render from it
   │              │  instead of opening its own connection (docs/mfd-shared-telemetry-
   │              │  connection.md).
   └──────┬───────┘
          │  postMessage  ▲ UP   ({ mfd:true, type, … })
          ▼
   ┌──────────────┐  Caches each slice and re-forwards DOWN to whoever is visible:
   │  SHELL       │  forwardX*ToFrame (full view) / forwardX*ToPanes (split) — or, on the F-35
   │ (mfd.js OR   │  shell, to whichever portal owns that page. Owns split/portal logic, page
   │  f35.js)     │  hosting, and the SOI focus ring + NAV cursor (derived from each page's own
   │              │  data-action / .nav-item elements). PAD-cursor pages instead get the
   │              │  raw cursor events forwarded down and draw their own crosshair.
   │              │  Guard: only trusts telemetry from the canonical MAP iframe/tap
   │              │  (e.source === mapFrame.contentWindow).
   └──────┬───────┘
          │  postMessage  ▼ DOWN
          ▼
   WPN · TGT · TGP · AVN · AFM   pure reactive renderers — render to their own container,
   RWR · RDR · HUD · BDF/PAL     never know full-vs-split, never touch /stream. SQD/WPT/TD/STAT
   MIS · OBJ · KEYBINDS          also read the state/config pushes above instead of polling their
   ADI · HSI                     own REST endpoints on a timer.
```

**Why MAP carries two hats (and it's deliberate):** MAP needs the raw stream anyway (live map,
floating-origin math, contacts) and must be same-origin to pull the real map PNG, so it already
holds the SSE connection. The mod's `HttpListener` SSE is happiest with **one** consumer, so rather
than open a second connection from the shell, MAP parses once and broadcasts derived state up. That
is why MAP is the **always-on base iframe** (under `#page-frame` + the overlay) and is **not** in
`FRAME_PAGES` — it has to stay connected even while you're looking at WPN/TGT, or data stops
flowing to them. (In split, a MAP *pane* also opens `/stream`, but the shell ignores its mirror
posts — only the base `mapFrame`'s posts drive the caches.)

A frame that fails to parse is **dropped, not fatal**: the server hand-rolls its JSON, so a
serializer bug arrives here as a parse throw, and an uncaught one would take down that tick's whole
fan-out — freezing every page while the SSE connection stays open and the watchdog stays quiet. The
drop is logged (rate-limited, with a running total) and the next good frame ~100 ms later repaints
everything, so a transient glitch self-heals while a persistent one still says so in the console.

**MAP view state (FLW + ZOOM)** persists in `sessionStorage` under `noxmfd.map.view`, shared
same-origin across the base map iframe and any split-pane map — so it survives page navigation,
split-pane reloads, and the mission-exit reset, and follow is mirrored up to the shell's FOLLOW
chip on (re)entry. First run seeds the defaults (follow **on**, a medium zoom). It's view-local —
not part of the data path; `map.js` owns it (`loadPersistedView` / `savePersistedView`). RDR's
selected FCR range follows the same pattern under `noxmfd.rdr.view`; HSD keeps its own
360-degree range under `noxmfd.hsd.view` and additionally reports it server-side (`hsd.js`'s
`saveRange()` sends `hsd.set-view`) so the internal cockpit MFD's own HSD pane
(`InternalMfdHsdPage.cs`, docs/internal-mfd.md) can track the same CEN/DEP mode and range. RWR keeps
whether its missile list is shown under `noxmfd.rwr.view` and posts `rwr-list` up, which lights the
shell's LIST label (docs/advanced-rwr.md).

## Hosting model

- **Full view (bezel):** the visible page renders in the shell's single `#page-frame` iframe
  (`FRAME_PAGES` — actually `layout-pages.js`'s `CLASSIC_FULL` table — the key is the NAV action,
  the value the route, which is why `pal` maps to `/bdf?pal`, `spd` to `/rtd?spd` and `keys` to `/keybinds`; `wpt`, `rtd`, `sqd`,
  `stat`, `mapcfg`, `tgpcfg`, `td`, and `ext` are frame pages the same way). MAP is the base iframe *under*
  it; MAIN's full view is the shell's own info-box chrome (not a hosted page).
- **Split view (bezel):** two stacked pane iframes (`/<page>?bare` each). The shell forwards data
  to both.
- **F-35 (`shell/f35/`):** a third, N-way layout instead of full/split — up to 4 portals, each an
  independent `/<page>?bare` iframe; corner grips merge/split them or expand the leftmost over the
  whole glass (`f35-glass.js`), and a tab at each portal's foot splits it into two panes. WPN's own
  pagination is `f35-wpn-paging.js`; the master strip's widget slots are `f35-strip.js`.
- **Every NAV destination resolves in both layouts**, so nothing renders dimmed. The two routing
  tables sit together in `shell/shared/layout-pages.js` for that reason, and `layout-coverage.test.js`
  fails by name if one layout gains a page the other lacks.
- A page is the **single source of truth** across all of these — one file, with an optional
  `body.full` profile toggled by a `layout:'full'` field in its layout message.
- **A frame page that opens a live resource of its own** (an `EventSource`, TGP's MJPEG stream,
  anything outliving the initial load) must close it on `pagehide` and be listed in the classic
  shell's `STREAMING_FRAME_PAGES` — otherwise leaving `#page-frame` only hides it, not unloads it,
  and that resource keeps running invisibly forever (see docs/src-architecture.md's shell-hooks
  section).

## The contracts (shell ⇄ page, envelope `{ mfd:true, type, … }`)

- **Data down:** `'<page>'` (the sliced rows + selection), `'<page>-layout'` (geometry +
  `layout:'full'|'compact'`), `'cm'`, `'orient'`.
- **SOI (up then down):** `telemetry-source.js` posts `'soi-cid'` (this document's instance id,
  once, from the server's SSE `hello`), `'soi'` (`{focused, pane}`, on change), and `'soi-act'`
  (`{act, pane}`, on a HOTAS keypress) up to whichever shell hosts it; the shell reports its own
  surface count back down via `soi.panes` (below). Most pages carry no SOI-specific code — the
  shell derives their bezel/NAV cursor from their own `data-action` / `.nav-item` elements.
- **PAD cursor (the exception):** a page in `PAD_CURSOR_PAGES` (`map`, `tgt`, `td`, `hud`, `rdr`, `wpt`, `rtd`, `spd`, `sqd`, `stat`, `akf`, `doc`, `hsd`) draws a
  real crosshair over its own content, so the shell forwards the raw `'cursor'` / `'cursor-held'` /
  `'cursor-select'` / `'map-act'` events down to whichever eligible page is focused
  (`focusedCursorWindow()`), and the page integrates them with `services/pad-cursor.js`. Each page
  decides what the events *mean*: MAP hit-tests contacts and pans at the edge, TGT walks its rows,
  RDR/FCR and HSD both hit-test the same aerial target set (Select toggles a lock, reused by TGT
  too) — one HOTAS bind, per-page meaning (docs/page-cursor.md). `tgp` is not in
  the set: the plugin steers the manual camera from the PAD cursor itself (docs/tgp-manual-control.md).
- **Write commands:** `src/web/services/send-command.js` POSTs the flat `{cmd, …}` envelope to `/command`
  — from pages (MAP tap → `target.select`, right-click/Cursor Deselect → `target.deselect`, SLEW/grid keypad → `tgp.slew`; TGP drag → `tgp.pan.set`;
  TGT → `tgt.*` + `target.deselect`; SYS → `avn.toggle`;
  HUD → `hud.*`/`declutter.set`/`preset.*` (issue #50 follow-up); KEYBINDS → the `keybind.*` family;
  WPT → the `wpt.*` family, including its squad-share sub-group (docs/squadron-transport.md); SQD →
  the `sqd.*` family; TD → the `td.*` family (issue #47, docs/target-designator.md))
  and from either shell (`soi.panes`, `weapon.select`, `master-arms.set`, `combat-mode.set`,
  `layout.save`/`.update`/`.rename`/`.delete` (issue #51 — LOAD itself is a client-side `GET /layout-options`
  read, no command), and `avn.toggle` again from the F-35 master strip). Every handler is listed in
  [`src/plugin/README.md`](../plugin/README.md).
- **Captured images:** `src/web/services/retry-image.js` (`retryImage(img, url, onGiveUp)`) loads a game
  sprite the plugin may not have captured yet, retrying a 404 a handful of times. BDF, HUD, SQD, TGT
  and WPN use it; AFM and MAP keep their own retry because it depends on their draw state.
- **Time to impact:** `src/web/services/tti-format.js` (`fmtTti(seconds)`) is the `M:SS` format TGT and
  RWR share with the native HUD cue.
- **Remote keybinds:** `src/web/services/remote-keybinds.js` is loaded by shells and standalone
  pages. A shell consumes the initial SSE snapshot (with a one-shot timeout fallback); a standalone
  page makes one `/keybinds-config` bootstrap request. The top-level copy distributes that snapshot
  and later SSE changes to every iframe. When the per-browser REMOTE KEYBINDS setting (SET page) is on, each
  focused document translates configured keys into `/command` posts and uses explicit held-state
  commands for cursor/fire actions so browser keyup/blur can release them.

## Verifying without the game

`dotnet build` checks the C# routes + embedded-resource manifest but never parses the JS/CSS. Run
the browser harness instead: `python tools/serve_web.py --open` (launch.json `hud-web`, port 8782)
serves the real `src/web/` files, mocks `/stream` (`tools/preview-mock.js` feeds the MAP iframe /
map-tap and both shells), and serves `/config` + captured assets. The mock also exposes
`window.__setSoiTarget(cid, pane)` / `window.__soiPress(act)` to drive SOI focus/keys by hand, since
nothing else moves them without a game. Drive it with the Browser pane tools (`javascript_tool` to
probe/poke state, `computer` for clicks and screenshots, `read_console_messages` /
`read_network_requests` for errors). Then confirm in-game on the next DLL build.

## TGP lifecycle

TGP releases its MJPEG source, retry timer, observer, and any held steering input on
pagehide. Browser-history restoration reconnects without resuming held input.
TGP and its CFG view share one document per display surface. `#cfg` suspends the
feed and shows lazily imported settings; returning reuses TGP DOM and handlers.
The settings controller refreshes values on entry without reinstalling listeners.
See `docs/tgp-lifecycle-investigation.md` for live-stream memory validation.

## MAP lifecycle

F-35 uses `services/telemetry-tap.html` through `/map-view?telemetry=1` for its permanent
transport. This document has no renderer; besides relaying telemetry it answers only the shells'
`held-request`, which asks for the last of each message the server sends only on connect and on
change. Classic retains its MAP transport and sends
`map-active` to suspend rendering outside full-view MAP. MAP disposes render resources on page
exit. Neither one is the connection each *visible MAP pane/portal* used to open for itself —
those now render from the owning document's relayed frames instead
(`docs/mfd-shared-telemetry-connection.md`). See `docs/map-lifecycle-experiment.md` for the
render-lifecycle validation. The architecture description above describes the baseline except
where this section supersedes it.
