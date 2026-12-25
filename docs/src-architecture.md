# src/web frontend architecture — design & refactor plan

Status: **COMPLETE (2026-06-27)** — all seven steps done. Resource plumbing, shared font/theme,
**WPN** as the proof page, then **TGL** (which introduced the **declarative softkey contract**, then
applied in **both** full view and split — the per-target deselect keys rode one path), **TGP** (the
targeting-pod feed — no softkeys/geometry, one profile for both layouts),
**AVN** (avionics silhouette + FUEL/THROTTLE bars — two profiles; full anchors name/frame to the
bezel geometry the shell forwards), and **RWR** (radar-warning scope — one responsive SVG, one
profile, two streams). **Step 5:** MAP, MAIN, and the shell live under `src/web/`, `/config`
replaced URL templating, and the preview harness serves the real files directly. **Step 6 (shared
JS):** scoped to its one real win — `sendCommand` extracted to `src/web/services/send-command.js`;
`sse-client` was moot (MAP is the sole `/stream` consumer post-step-5) and a shared `mfd-protocol`
helper was deliberately skipped (the inbound guard is 7 trivial one-liners and the outbound
envelope literals sit almost entirely in the shell + map — no cross-page win to justify touching
~16 files + a single point of failure). All three architecture goals are met.

> **Since then (2026-07-15) — TGL and the softkey contract are gone.** The **TGT** page subsumed
> TGL (filter panel + the selected-target list with checkbox deselect), leaving TGL unreachable, so
> it was removed. The **declarative bezel-softkey contract** (goal 3 / section B) went with it — TGL
> was the only page that ever emitted it. A page needing a write action now POSTs it directly via
> `send-command.js` (TGT does exactly this). This document records the refactor's 2026-06-27
> end-state: the **playbook below is kept current**, but the historical sections (baseline,
> migration plan, section B) are left as written. See [`tgt-page.md`](tgt-page.md) and
> [`layouts.md`](layouts.md).
>
> **Since then (2026-08-15) — AVN split into AVN + AFM.** The "avionics silhouette + FUEL/THROTTLE
> bars" description of AVN below is the pre-split page. AVN is avionics only now: circular gauges
> (RPM/FUEL/HEAT/THRL) and a bank of bezel-actuated system toggles — no silhouette, no bars. The
> airframe silhouette (now a frontal weapon-station view *and* a top-down damage view, stacked
> vertically under the aircraft name) plus the failure-message callouts moved to a new **AFM** page
> (`src/web/pages/afm/`), split out rather than folded into an existing one. AFM follows the exact
> same one-source-of-truth pattern this document describes for every other page.

## Goal

1. Author the frontend as real **`.html` / `.css` / `.js`** files with proper
   tooling, instead of `const string Html = """ … """` C# blobs.
2. **One source of truth per MFD page** — eliminate the full-view vs split-view
   duplication so each page (MAP, WPN, TGL, TGP, AVN, RWR) is defined once and
   renders identically whether it's the whole screen or one split pane.
3. A **declarative bezel-softkey system** so each page describes its softkeys and
   the shell maps them to the physical bezel dynamically — split "just works".

## Decisions (settled)

- **Unification:** full **iframe unification**. Every page becomes one bare page;
  full view hosts it in **one** iframe, split hosts **two**. The full-view overlay
  renderers in `MfdPage.cs` are deleted. (MAP already works this way.)
- **Packaging:** **embedded resources**. Real files in the repo, marked
  `<EmbeddedResource>`, baked into the DLL at build. Single-DLL distribution is
  preserved; full editor tooling during authoring.
- **No JS framework / bundler.** Stay vanilla JS + ES modules + the existing
  `postMessage` protocol. No Node toolchain. *(This is about the mod-served
  frontend. The planned React client — `docs/react-client*.md` — is a separate
  consumer of the same telemetry/command HTTP API and is out of scope here; this
  refactor cleans up the in-mod UI, it doesn't replace it.)*

## Historical baseline (the original problem, with evidence)

> **Note (historical baseline):** this section describes the *pre-migration* state and its
> line numbers are from before any work landed. WPN is now migrated (see the Migration plan
> and the **Implementation playbook** below); treat the line numbers here as approximate
> history, and `grep` for the real current locations.

Three layers of duplication, all stemming from the old "HTML lives in C# strings" model:

### 1. Everything is a `const string Html` blob
Each page is `internal static class XxxPage { public const string Html = """ …
HTML + <style> + <script> … """; }`, served by `TelemetryServer` via `ServePage`
(`TelemetryServer.cs:279-306`). No highlighting, no linting, no formatting, no
reuse. Editing required `tools/build_preview.py` to extract the blob back out to
a browser-testable file. Pre-migration sizes:

| File | Lines | Role |
|---|---|---|
| `MfdPage.cs` | 3142 | the shell (bezel, split logic, **+ full-view overlay renderers**) |
| `TelemetryReader.cs` | 1191 | (C# — not frontend) |
| `ClientPage.cs` | 1161 | the MAP page (`/map-view`) |
| `TelemetryServer.cs` | 757 | (C# — routes + serving) |
| `AvnPage.cs` | 631 | bare AVN page (split only) |
| `WpnPage.cs` | 405 | bare WPN page (split only) |
| `TglPage.cs` | 206 | bare TGL page (split only) |
| `RwrPage.cs` | 161 | bare RWR page (split only) |
| `TgpPage.cs` | 94 | bare TGP page (split only) |
| `MainPage.cs` | 83 | the MAIN menu page |

### 2. The embedded font is duplicated 8×
The ~50 KB base64 `woff2` `@font-face` block is copy-pasted into **8** files:
`AvnPage, ClientPage, MainPage, MfdPage, RwrPage, TglPage, TgpPage, WpnPage`.
≈ 400 KB of duplicated base64. Same for the shared green-theme CSS (colours,
`Share Tech Mono` stack, the `.cm-*` / `.wp-*` classes).

### 3. Each MFD page is rendered TWICE (the full/split duplication)
- **Full view** is drawn by **overlay panels inside `MfdPage.cs`** — the markup
  (`MfdPage.cs:1160-1201`: `wpn-panel`, `tgp-panel`, `tgl-panel`, `avn-panel`)
  and the renderers `renderWpn` (2469), `renderCm` (2595), `renderTgl` (2672),
  `renderAvn` (2112).
- **Split view** is drawn by the **separate bare pages** (`WpnPage.cs`, etc.)
  loaded as **iframes** (`MfdPage.cs:1138-1140`, sources set in `applySplitMode`).

So WPN's layout, CSS, and bezel bindings exist in *both* `MfdPage.cs` and
`WpnPage.cs`. The `cm-panel` markup at `MfdPage.cs:1162` is byte-identical to
`WpnPage.cs:190`. The bezel mapping is likewise hand-coded twice — once in each
overlay renderer, once in `renderSplitLabels` with `paneOffset` arithmetic.

**MAP is the exception that proves the target.** In both modes it's the same
`/map-view?bare` iframe (`MfdPage.cs:1133` full, pane sources in split). One
source of truth; the shell just hosts one or two of them.

## Target architecture

### A. The shell hosts pages; pages don't know about modes
`MfdPage` (the shell) owns: the bezel frame, the screen recess, the hide-shell collapse,
the info-box, split divider, and **iframe hosting**. It renders:
- **full view:** one full-size iframe → `/<page>?bare`
- **split view:** two stacked iframes → `/<top>?bare` and `/<bot>?bare`

A page is a pure reactive renderer inside its iframe. It renders to **its own
container size** and already receives geometry/data via `postMessage`. It never
needs to know full-vs-split — that distinction disappears from page code
entirely. (This generalises what MAP/`ClientPage` + the bare pages already do.)

Net deletion: all overlay panel markup + `renderWpn/renderCm/renderTgl/renderAvn`
in `MfdPage.cs`. The shell shrinks substantially; each page keeps exactly one
renderer (the bare page, promoted to the single source of truth).

> **The one asymmetry — MAP is the telemetry tap, not a sink.** "Pages are pure
> reactive renderers fed by the shell" holds for WPN/TGT/TGP/AVN/RWR, but **not**
> MAP. MAP is the single `EventSource('/stream')` consumer: it parses each frame and
> posts derived slices (`status`/`loadout`/`cm`/`tgp`/`targets`/`rwr`/`mw`/`avn`/
> `follow`) **up** to the shell, which caches and re-forwards them **down** to the
> other pages. So the data flow is `/stream → MAP → shell → pages`, and MAP is the
> always-on **base** iframe (not a `#page-frame` page) so it stays connected behind
> whatever page is in view. Rationale + diagram: [`src/web/README.md`](../src/web/README.md).

### B. Declarative bezel-softkey contract
Replace the twice-hand-coded bezel binding with a one-way contract:

- A page computes its softkeys for the current state and posts them up:
  ```js
  parent.postMessage({ type: 'softkeys', keys: [
    { side: 'left',  slot: 1, label: 'DESEL', action: 'target.deselect', data: { id: 1234 } },
    { side: 'right', slot: 0, label: 'NEXT',  action: 'page.next' },
  ]}, '*');
  ```
  `slot` is **pane-local**: `0` = top band, `1`/`2` = the two keys below.
- The **shell** owns the single physical mapping:
  `physicalKey = keyBanks[side][slot + paneOffset]`, where `paneOffset = 0` for
  full view / split-top and `3` for split-bottom (the existing `keyBanks` /
  `paneOffset` model in `MfdPage.cs:1262`, `renderSplitLabels:1524`).
- The shell sets the label + binds the click; clicking sends the `action`
  (+`data`) back into that pane's iframe (or to `/command` for write actions like
  `target.deselect`). One protocol, computed once per page, mapped once by the
  shell. Split falls out for free.

This subsumed the old `tgl-deselect` bezel binding (formerly hand-wired in both
the overlay `renderTgl` and `renderSplitLabels`) into a single declarative path.
**Realized, then retired:** the contract shipped on TGL and was deleted along with it on
2026-07-15 — TGL was its only emitter. See the playbook note below for what replaced it.

### C. Proposed file layout
```
src/
  plugin/                         # BepInEx plugin, telemetry reader, HTTP server
  web/
    shared/
      theme.css            # green theme, colours, layout primitives
      font.css             # the @font-face (the woff2 lives here, ONCE)
    services/
      telemetry-source.js  # MAP-owned stream provider
      send-command.js      # flat /command POST helper
    shell/
      mfd.html  mfd.css  mfd.js
    pages/
      wpn/ wpn.html wpn.css wpn.js
      tgl/ tgp/ avn/ rwr/ main/ map/
```
**Convention (adopted):** one folder per page, `src/web/pages/<x>/<x>.{html,css,js}`. The page
links `/assets/shared/font.css` + `theme.css` then `/assets/pages/<x>/<x>.css`, and ends with
`<script src="/assets/pages/<x>/<x>.js">`. Served at `/<x>` via `ServeAssetRel`.
`.csproj`: one `<EmbeddedResource Include="src/web/**/*" />`. `TelemetryServer`
resolves a request path → resource stream (a small static-asset map / convention)
and serves with the right content-type, replacing the per-page `XxxPage.Html`
constants and the `{{LAN_URL_BLOCK}}` string replace (becomes a runtime inject or
a tiny templating pass).

### D. Build / preview impact
The real `src/web/` files are directly servable. `tools/serve_web.py` serves the shell,
pages, `/config`, captured assets, and the MAP mock layer directly — no build/extract step
and no C# string extraction remains.

## Migration plan (incremental, each step shippable)

The DLL keeps building and the UI keeps working after every step.

1. ~~**Resource plumbing.**~~ **DONE.** `src/web/` + `<EmbeddedResource>`; `TelemetryServer`
   serves `src/web/` files via `ServeAsset`/`ServeAssetRel` under `/assets/` (suffix-matched).
2. ~~**Extract shared font + theme.**~~ **DONE.** `src/web/shared/font.css` (woff2 externalised
   to one binary), `theme.css` (base + colour tokens). WPN references them; other pages
   de-dup as they migrate.
3. ~~**Convert one page end-to-end as the proof (WPN).**~~ **DONE.** WPN now lives in
   `src/web/pages/wpn/{wpn.html,wpn.css,wpn.js}` with two layout profiles in one file
   (compact = split pane, full = full screen). The shell hosts full-view WPN in a
   `#page-frame` iframe (forwarding full-screen geometry from the bezel separators) and the
   old `wpn-panel` overlay + `renderWpn`/`renderCm` + their markup/CSS are deleted. Note:
   WPN needs **no softkey contract** — its only keys are nav (MAIN/PREV/NEXT), which stay
   shell-owned because pagination is shell state. The softkey contract arrives with TGL
   (step 4), which has per-target (deselect) keys. Verified in a shell harness over http.
4. **Roll the pattern to TGL, TGP, AVN, RWR, MAIN.** Each: file split (into `src/web/pages/<x>/`),
   drop the overlay, host full-view in `#page-frame`. **TGL: DONE** —
   `src/web/pages/tgl/{tgl.html,tgl.css,tgl.js}`, overlay + `renderTgl` deleted, and the
   **declarative softkey contract** landed (page emits `{side,slot,label,
   action:'target.deselect',data:{id}}`; shell `applySoftkeys` maps `slot+paneOffset`). The
   contract now drives **both** full view (offset 0, rows 1–5) **and split** (offset 0/3, rows
   1–2): each split pane's emitted set is cached (`paneSoftkeys`) so `renderSplitLabels` re-applies
   it after clearing the bezel. The legacy `renderSplitLabels` hand-binding + `tgl-deselect`
   dispatch are gone; deselect keys carry no `data-pane` and fall through to the shared
   `target.deselect` switch case.
   **TGP: DONE** — `src/web/pages/tgp/{tgp.html,tgp.css,tgp.js}`, overlay (`.tgp-panel` markup/CSS +
   `tgpPanel`/`tgpImg` refs + MJPEG handling) deleted, hosted in `#page-frame` via
   `forwardTgpToFrame`. The simplest page: no key-band geometry, no pagination, no softkeys, so
   **no separate `full` profile** — the centred 3:2 feed renders identically in both layouts
   (like MAP). `PAGES.tgp` flipped to `opaque:false`; its only key is the static MAIN label.
   **AVN: DONE** (verified in-game) — `src/web/pages/avn/{avn.html,avn.css,avn.js}`, the largest
   page (shell shed ~660 lines: ~300 CSS + ~360 JS + markup/refs/state). **Two profiles:**
   compact (split pane) keeps the fixed name/frame pixel offsets; full (`body.full`) overrides
   them — name vertical-centred on the bezel `key[0]` row + sized up, frame spanning
   `sep[1]`..last-sep. The shell forwards that geometry via a new `avn-layout` message
   (`forwardAvnLayoutToFrame`, translated into frame coords); the page applies it or falls back
   to the compact CSS. `forwardAvnToFrame` mirrors `forwardAvnToPanes`. Kept `avnData` (forwarders
   read it); deleted `AVN_FAILURE_DEFS` + the `/airframe` layout cache/retry state + all
   `renderAvn..positionAvnBarValue`. **Harness note:** `serve_web.py` now serves captured
   `/airframe[-layout]` data from `preview/assets/manifest.json`, so silhouettes render in the
   HTTP harness when a capture exists (otherwise the page uses its normal no-silhouette fallback).
   **RWR: DONE** — `src/web/pages/rwr/{rwr.html,rwr.css,rwr.js}`. Like TGP, one responsive SVG
   (1000×1000 viewBox, `preserveAspectRatio` meet) → **no separate `full` profile**. Two data
   streams: `forwardRwrToFrame` (contacts) + `forwardMwToFrame` (incoming missiles); kept
   `rwrData` + `mwData` (the forwarders read them); deleted `RWR_COL`/`rwrShort`/`renderRwr`/
   `renderThreats` + the missile-flicker timer. `opaque:false`; only key is the static MAIN label.
   **MAIN: DONE in step 5b/5c** — its split-pane card lives in `src/web/pages/main/`; its full view
   is the shell's info-box + boot loader in `src/web/shell/` (startup chrome, not page content).
   LAN URLs now come from runtime `/config`, so there is no server-side HTML templating path left.
5. ~~**Convert MAP, MAIN, and the shell**~~ **DONE.** `src/web/pages/map/`, `src/web/pages/main/`, and
   `src/web/shell/` are the live frontend sources; `ClientPage.cs`, `MainPage.cs`, and `MfdPage.cs`
   are deleted.
6. ~~**Extract shared JS**~~ **DONE (scoped).** Only `sendCommand` was a real duplicate (map.js +
   mfd.js, near-identical) → extracted to `src/web/services/send-command.js`, linked as a classic
   `<script>` before each consumer's own script; it returns the raw fetch promise so the MAP tap
   keeps inspecting `r.ok` and the shell's fire-and-forget call adds its own `.catch`. `sse-client`
   was **moot** (after step 5 MAP is the sole `EventSource('/stream')` consumer). A shared
   `mfd-protocol` helper was **deliberately skipped**: the inbound `{mfd:true}` guard is 7 trivial
   one-liners and the outbound envelope literals are concentrated in the shell + map, so a shared
   module would touch ~16 files (every page's js + html) for cosmetic savings while adding a single
   point of failure across all pages. The per-page `message` listeners stay local.
7. ~~**Simplify preview tooling**~~ **DONE (pulled into 5c).** `serve_web.py` serves `src/web/`
   directly — no generate/extract step remains.

## Step 5 execution plan (MAP + MAIN + shell)

Scoped 2026-06-27. Step 5 is the highest-blast-radius work: MAP is the **single SSE tap** and
the shell **is** everything, so a regression breaks the whole MFD (not one page). Hence: split
into shippable sub-steps, lowest-risk first, and keep the preview harness green before each
in-game check.

**The data flow to preserve (do not break):** `/stream` → the **map iframe** (`ClientPage`, the
only `EventSource('/stream')`) → it parses + `parent.postMessage`-es derived state up
(`status`/`loadout`/`cm`/`tgp`/`targets`/`rwr`/`mw`/`avn`/`follow`) → the **shell** caches it and
re-forwards to the `#page-frame` (full) or panes (split). MAP is the always-on **base layer**
(`iframe[title=map]` under `#page-frame` + `.overlay`), **not** a `#page-frame` page — moving its
file must keep it as that base data-tap. The shell's relay guard `e.source === mapFrame.contentWindow`
must survive the move intact.

**Locked decisions:**
- **D1 — LAN URLs → `/config` endpoint: DONE.** `GET /config` returns JSON `{ localhost, lanUrl, port }`.
  The shell + the MAIN card `fetch('/config')` on load and fill `.ib-url`. `TelemetryServer` dropped
  the `{{LAN_URL_BLOCK}}`/localhost string-replace (resolves open question #4). No HTML templating.
- **D2 — the info-box + boot loader stay SHELL chrome** (in `src/web/shell/classic/mfd.*`). They're boot
  furniture (`flickerScreen`/`runBootLoading`/`typewriterUrls`), not page content. `src/web/pages/main/`
  is only the **split-pane card** (shares `theme.css`). Accept the minor card duplication; the boot
  animation never has to run inside an iframe. (So MAIN is NOT hosted in `#page-frame` — full-view
  MAIN remains the shell's `#info-box`.)
- **D3 — faithful move first, dedup later.** Do step 5 as a behaviour-preserving move; the shared-JS
  extraction (`sendCommand`/SSE/postMessage) is step 6, after.

**Sub-steps (each builds + verifies in the harness, then in-game):**
- **5a — MAP: DONE.** `src/web/pages/map/{map.html,map.css,map.js}`; point `/map-view` at `ServeAssetRel`;
  delete `ClientPage.cs`. It stays the base data-tap iframe. Biggest single file (~1161 lines) but
  mechanically a move — no overlay twin to delete. Highest leverage to de-risk early.
- **5b — `/config` + MAIN: DONE.** `/config` serves `{ localhost, lanUrl, port }`;
  `src/web/pages/main/{main.html,main.css,main.js}` is the split-pane card; shell + card fetch
  `/config`; the `{{LAN_URL_BLOCK}}`/`MainPage.cs` string-replace path is gone. The full MAIN
  info-box stayed shell chrome and moved with the shell in 5c.
- **5c — the shell: DONE.** `src/web/shell/{mfd.html,mfd.css,mfd.js}` (~1849 lines: bezel/keys, split logic,
  all `forwardX*` relays, `showPage`, `mfdButton`, indicators, orientation, boot, the SSE
  relay handler, the info-box markup). `TelemetryServer` serves it from `/`; `serve_web.py` serves
  it from `/`, injects the MAP mock at `/map-view`, serves `/config`, and serves captured
  `/airframe[-layout]` assets for AVN when available.

**Risks / watch-items:** blast radius (MAP=feed, shell=everything → harness-green-first); the
`mapFrame` source guard; ES modules over http if/when shared JS is extracted (step 6 — fine over the
http harness + live server, but the shell is served at `/`).

## Implementation playbook (for an agent continuing this work)

Concrete, learned-by-doing guidance. **WPN is the reference implementation — copy its
pattern.** Read `src/web/pages/wpn/*` and the WPN-specific hooks in `src/web/shell/classic/mfd.js` first.

### File map (current, post-step 5c)
```
src/
  plugin/
    Http/
      TelemetryServer.cs     # HTTP/SSE endpoint handlers + server lifecycle.
      TelemetryHttpRouter.cs # per-page routes (e.g. /wpn) call TelemetryAssets.ServeAssetRel.
      TelemetryAssets.cs     # /assets suffix-matches the embedded-resource manifest
                             # "<RootNamespace>.src.web.<dotted path>".
    Stores/
      RouteStore.cs LayoutStore.cs HudPresetStore.cs
    TelemetryReader.cs
    TelemetrySnapshot.cs
  web/
    shared/  font.css  theme.css  share-tech-mono.woff2 # font.css → /assets/shared/...woff2
    services/ telemetry-source.js  send-command.js
    shell/   mfd.html  mfd.css  mfd.js                  # bezel shell + split/page hosting
    pages/
      wpn/   wpn.html  wpn.css  wpn.js                  # one file, two profiles
      tgt/   tgt.html  tgt.css  tgt.js                  # full-view only; POSTs its own commands
      tgp/   tgp.html  tgp.css  tgp.js                  # one profile (feed, like MAP)
      avn/   avn.html  avn.css  avn.js                  # two profiles (full anchors to bezel geom)
      rwr/   rwr.html  rwr.css  rwr.js                  # one profile (responsive SVG), 2 streams
      map/   map.html  map.css  map.js                  # base map + only /stream consumer
      main/  main.html main.css main.js                 # split-pane card; full MAIN is shell chrome
NOXMFD.csproj          # <EmbeddedResource Include="src\web\**\*" />
.gitattributes         # *.woff2/png/jpg = binary (don't let git mangle EOLs)
```

### The per-page migration recipe (historical; reuse for future pages)
1. **Move the bare page** `XxxPage.cs` → `src/web/pages/xxx/{xxx.html,xxx.css,xxx.js}`. Link
   `/assets/shared/font.css` + `theme.css` (kills that page's inline font copy). Point its
   route in `TelemetryHttpRouter` at `ServeAssetRel(ctx,"pages/xxx/xxx.html")`; delete the `.cs`.
2. **Add the `full` profile** to the same page files when the page has a distinct full layout,
   gated by a `layout:'full'` field in the page's layout message (adds `body.full`). Scope
   full-only CSS under `body.full` so the verified compact layout is untouched. Historically,
   this came from the old shell overlay renderer + CSS; future work should use the current
   `src/web/shell/classic/mfd.js` hooks as the integration point.
3. **Host full-view in `#page-frame`** (see shell hooks).
4. **Delete the old overlay path** (renderer, markup, element refs/state, CSS) once the iframe
   version is driving full view.

### Shell hooks in `src/web/shell/classic/mfd.js` (grep these — they are the integration points)
- **`#page-frame`** — the full-view host iframe in the `.screen` recess (after the map iframe).
  CSS: `#page-frame{position:absolute;inset:6px;display:none}`, shown via `.screen.page-on`,
  hidden in `.screen.split`. It sits **below** `.overlay` (so bezel labels paint on top).
  `const pageFrame = …`.
- **`showPage(name)`** — for an iframe-hosted page: `screenEl.classList.toggle('page-on', …)`,
  lazy-set `pageFrame.src` once, then forward layout+data+labels. **Set `PAGES.<name>.opaque
  = false`** (the iframe is the opaque content; an opaque overlay would cover the frame).
- **`forwardXToFrame()` functions** — mirror the split `forwardXToPanes` but (a) target
  `pageFrame.contentWindow`, (b) compute **full-screen geometry from the bezel separators**.
  `sepEls = document.querySelectorAll('#keys-left .sep')` indexes as **0 = above key0,
  i+1 = below key i** (7 separators for 6 keys). Map shell-viewport coords into the frame by
  subtracting `pageFrame.getBoundingClientRect().top`. WPN's `forwardWpnLayoutToFrame` is the
  worked example (key-slot spans + an image area).
- **`pageFrame.addEventListener('load', …)`** — re-push the snapshot once the frame loads
  (it may start loading mid-update). Guard `if (splitMode || currentPage !== '<page>') return`.
- **SSE update handler** (the `else if (m.type === 'loadout'|'cm'|…)` chain) — when data
  changes, forward to the frame: `if (currentPage==='<page>' && !splitMode) forwardXToFrame()`.
- **Nav is shell-owned.** Pagination/navigation (MAIN/PREV/NEXT) is **shell state** → keep it
  shell-owned (`placeWpnNavLabels` is the pattern; `mfdButton`'s `wpn-prev/next` cases just
  bump `wpnPage` and call `showPage`). For a page's own **write actions**, don't route through the
  bezel — POST straight from the page with `send-command.js` (TGT's filter toggles and its list's
  `target.deselect` do this). The old softkey contract for this is gone; see the note below.
- **`broadcastOrientation()`** forwards `orient` to panes — also forward to `pageFrame` (for
  CSS that keys off `body.portrait/landscape`, e.g. WPN's image rotation).

**Two easy-to-miss spots, no shared table with anything above:** `showPage(name)` needs an
`if (name === '<x>') showFramePage('<x>');` line (or a block with one, if the page needs forwarded
data — see the `forwardXToFrame` bullet), **and** `mfdButton()`'s full-view switch needs a matching
`case '<x>': showPage('<x>'); break;`. Neither is implied by `NAV`, `layout-pages.js`, or
`split-slots.js` — a page can be correctly wired everywhere else covered by
`layout-coverage.test.js` / `server-route-coverage.test.js` / `split-slots.test.js` and still be a
dead bezel button in full view, because these two switches are hand-maintained and nothing checks
them. This is exactly what happened when the SQD page shipped (2026-08-20): fully wired in NAV,
`layout-pages.js`, and `split-slots.js`, clickable in split mode and on the F-35 (both resolve pages
generically), and silently did nothing in the classic shell's full view. **Fixed going forward** by
`src/web/shell/classic/classic-button-wiring.test.js`, which fails by name if any
`layout-pages.js` `CLASSIC_FULL` entry is missing either line — run it (or the whole suite,
`find src -iname '*.test.js' | xargs -n1 node`) after adding a page, before manual browser testing.

**Nav labels, in both layouts.** A page whose content reaches the screen's edges needs its labels
upright: add it to `isVmainPage` and `LABEL_INSET_PAGES` in `mfd.js` and to `UPRIGHT_LABELS` in
`f35.js`. `src/web/shell/shared/upright-labels.test.js` fails by name when a shell misses one, and
lists the pages that keep horizontal labels. Then look at the page, and at every page whose menu
gained the entry, on `/f35` with four portals and on a 1024px-wide screen: the labels have to clear each
other and the corner grips, and the page has to fit a portal about 170px wide.

**If the new page opens a live resource of its own** (an `EventSource`, an MJPEG/multipart
`<img>` stream, a `WebSocket` — anything that stays open past the initial load), add it to
`STREAMING_FRAME_PAGES` in `mfd.js` and close that resource on the page's own `pagehide`. Leaving
`#page-frame` merely **hidden** (`page-on` toggled off) instead of **unloaded** does not sever it —
a live connection keeps the whole document reachable from the browser's own roots regardless of
navigation, so it keeps running invisibly, forever, for every page the pilot ever visits. This is
exactly what TGP's MJPEG feed did before issue #85: nothing ever cleared `#page-frame`'s `src` on
leaving it for MAIN/MAP, so every visit left one more live camera stream running in the
background. `STREAMING_FRAME_PAGES` is deliberately an allowlist, not the default for every frame
page — most (WPT, TGT, AVN, …) own no live resource, and `showFramePage()`'s own `src !== url`
guard exists specifically so returning to one of those reuses its already-loaded instance instead
of paying for a fresh reload; unloading unconditionally on every excursion to MAIN/MAP would defeat
that for pages that never needed it.

### The shell⇄page postMessage protocol (envelope: `{ mfd:true, type, … }`)
Shell → page (data **down**): `'<page>'` (the sliced rows + selection), `'<page>-layout'`
(geometry; include `layout:'full'|'compact'` + the slots/bands the page needs), `'cm'`,
`'orient'`. Page → shell (**up**): only MAP posts up — the telemetry slices it derives from
`/stream` (see the MAP-asymmetry note above). No page posts softkeys any more.
A page is a pure reactive renderer: it renders to its own container and never knows full-vs-split.

### The softkey contract — REMOVED (2026-07-15)

**Do not look for this mechanism; it no longer exists.** It shipped on TGL (per-target
`target.deselect` keys posted up as `{type:'softkeys', …}`, mapped to physical keys by the shell's
`applySoftkeys`). TGL was the only page that ever emitted it, so when TGT subsumed TGL both were
deleted: `applySoftkeys`, `paneSoftkeys`, `paneSoftkeyMapper`, `fullKey`, the `'softkeys'` handler
and the bezel `target.deselect` key case are all gone.

**What to do instead — a page owns its own write actions.** TGT is the reference: it renders
clickable controls and POSTs commands directly with `send-command.js`
(`sendCommand('target.deselect', {id})`, `sendCommand('tgt.set', …)`), driven by state the shell
forwards down. No bezel round-trip and no pane routing, and it works the same in any layout — which
also means it adds nothing to the bezel coupling the layouts refactor has to unpick
([`layouts.md`](layouts.md)).

Bezel **navigation** stays shell-owned (`placeWpnNavLabels`, `PAGES[].items`) — that's shell state,
not page state. If a future page genuinely needs a *page-driven bezel key*, read this section out of
git history (`git log -p -- docs/src-architecture.md`) rather than assuming the machinery is still
there. The commands themselves (`target.select`, `target.deselect`, `tgt.*`, `weapon.select`) live
in `src/plugin/CommandDispatcher.cs` (+ `src/web/services/send-command.js` on the client).

### Verifying without the game (critical — the C# build does NOT check the JS/CSS)
`dotnet build` verifies the C# routes and embedded-resource inclusion, but it never parses the
browser JS/CSS. So **always verify rendering in a browser**. The proven loop, no game required:
1. Edit `src/web/shell/...` and/or `src/web/pages/...` → `dotnet build` (verifies the server still builds
   and the embedded-resource manifest is valid).
2. Run the **shell harness over http** (`tools/serve_web.py --open`, or launch.json config `hud-web`):
   serves `src/web/shell/classic/mfd.html` at `/`, `/<page>`→`src/web/pages/<page>/<page>.html`, `/assets/*`→`src/web/*`
   with fallback to `preview/assets/*` captures, `/weapon?…`→captured or mock icons, `/config`, and
   `/airframe[-layout]` captures for AVN. `preview-mock.js` is injected into the MAP page and supplies
   a synthetic or captured frame, so the shell drives the frame end-to-end.
3. Drive it with the Preview MCP: `preview_eval` `window.location.href='http://127.0.0.1:<port>/'`,
   click a bezel key (`[...document.querySelectorAll('.key')].find(k=>k.dataset.action==='wpn').click()`),
   then probe `#page-frame.contentDocument`. **Gotchas:** `preview_screenshot` reliably times
   out here — use `preview_eval` structured probes instead (also the *preferred* way to check
   exact values). The preview viewport can glitch to ~2px wide (everything collapses to width 0)
   — fix with `preview_resize` to e.g. 1280×860, then re-feed.
4. Then verify **in-game** (the user does this): build auto-deploys the DLL to
   `<GameDir>\BepInEx\plugins`; restart the game. Check full view, split view, the *other*
   pages (shared `showPage` is touched), hide-shell, portrait/landscape.

### Editing the shell — gotchas
- `src/web/shell/classic/mfd.js` is the single shell source. The `mapFrame` source guard in the message handler
  is critical: telemetry mirror messages should only come from the canonical MAP iframe.
- JS identifiers like `paneWpnPage`, `selWpnPageFull`, and `wpnPage` are shell state, not page files.
  Grep precisely before deleting or renaming.
- Use `tools/serve_web.py --open` for browser checks — there is no build or extract step.

## Open questions / risks

1. **Per-page CSS isolation.** Iframes already give natural style isolation. The remaining check is
   practical: verify full-view iframe sizing after broad shared CSS or shell-frame changes.
2. **Iframe count / perf.** Full view now uses a page iframe over the always-on MAP iframe; split
   already uses multiple iframes. Confirm on the lowest-spec target (tablet) after the shell migration.
3. **Content-type + caching map.** The embedded-resource resolver and suffix lookup are in place;
   cache headers for static assets are still undecided.
4. ~~**Softkey contract for write actions.**~~ **RESOLVED.** Bezel write actions follow "page emits
   intent (softkey) → shell dispatches"; the shell and the MAP page both call the shared
   `sendCommand` (`src/web/services/send-command.js`), so `/command` knowledge lives in one helper.
5. ~~**Shared JS extraction.**~~ **RESOLVED (step 6).** `sendCommand` extracted; `sse-client` moot
   (single consumer); `mfd-protocol` deliberately skipped (not worth ~16 file touches for cosmetic
   savings). See step 6 in the migration plan.

## Related

- The `/command` write channel the softkey contract rides for write actions
  (`target.select` / `target.deselect`) shipped already; its `docs/` doc was removed per the
  done-doc convention. It lives in `src/plugin/{TelemetryServer.cs,CommandDispatcher.cs}` +
  `src/web/services/send-command.js`.
- `docs/react-client*.md` — the planned external React client; a separate consumer
  of the HTTP API, out of scope for this in-mod refactor (see *Decisions*).
- The split-screen design (Strategy A: iframe per pane) that this unifies around
  shipped already; its `docs/` doc was removed per the done-doc convention. The
  iframe-per-pane model survives in `src/web/shell/classic/mfd.js` (`applySplitMode`,
  `renderSplitLabels`).
