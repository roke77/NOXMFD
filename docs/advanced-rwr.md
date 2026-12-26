# Advanced RWR: incoming-missile list

Issue #122. Status: **built, some in-game checks left**. Mockups:
[Advanced RWR: incoming-missile list](https://claude.ai/artifact/GuuQKyqKzWWXdmBmQ3i6zR) (private canvas;
the first two rows show `LIST` off and on, the last row the list's states).

## Goal

A list on the RWR page of every missile the aircraft's warning system currently detects, with its
distance and estimated time to impact (TTI). The scope shows where each missile comes from; the list
compares them and shows how long is left to react.

## Decisions

- **Hidden by default, with a `LIST` toggle.** RWR's keys are `MAIN / LIST`. `LIST` works like MAP's FLW:
  the label is lit amber while the list is shown, and the choice is remembered.
- **With the list hidden, the page keeps today's layout**: full-size scope, no numbers on the darts. The 3D
  range and the clamped labels (see Layout) apply either way.
- **Placement: on the RWR page. The list goes below the scope when the pane is square or taller than wide,
  and beside it only when the pane is wider than tall.** No second page: direction and time stay visible
  together.
- **Columns: `#`, `DIR`, `TYPE`, `RNG`, `TTI`.**
- **`DIR` is an arrow that points to where the missile is**, relative to the nose like the scope: up is
  ahead, right is right, down is behind. The scope's darts point at the player, so for the same missile the
  dart points in and the arrow points out.
- **Range is 3D**, for the list and for the scope's missile label.
- **Every range follows the player's Metric/Imperial setting in the game**: `km` or `nm`, one decimal, in
  every `RNG` row and on the scope's missile labels.
- **TTI reuses `HudTtiMath`** and shows `--` when the missile isn't closing.
- **Soonest impact first.** Missiles without a TTI go last. Ties keep the order the game detected them in.
- **At most five rows**, then `+N MORE`. The hidden ones always have the most time left.
- **While the list is shown, the row number is also drawn on the dart.** 1 is always the next to hit. A
  missile's number changes when the order does, so telemetry needs no missile ID.
- **Color shows how urgent the missile is**, from its TTI: the row's arrow, its type, and the number's
  background in the row and on the dart (see Color scale).
- **While the list is on, its area stays there.** With nothing inbound it reads `NO MISSILES INBOUND`, so
  the scope doesn't move or resize when a missile launches.
- **The in-cockpit RWR page (`InternalMfdRwrPage.cs`) doesn't get the list.** It is a separate native
  renderer.

## What the game reports

- `MissileWarning.knownMissiles` holds a missile only while `missile.targetID` is the player. An evaded
  missile that drops its lock leaves the list by itself, within the warning system's 0.2 s check. `--` is
  for one that still has the lock but is opening.
- The same missile can be in it twice. A multiplayer client that isn't the host applies a new missile's target
  once when its spawn data arrives and again when it starts, and each adds an entry. `BuildMw` skips repeats.
- A missile enters it inside `detectionRange` (5 km by default) with line of sight, or when the player's
  faction already tracks it and its seeker is active, not passive. The second path has no range limit, so
  long ranges and TTIs over a minute are possible.
- The game's own threat list shows `Missile [ARH] <distance>` with 3D distance (`ThreatItem.AnimateItem`).
  Horizontal distance would disagree with it when the missile is well above or below, so the RWR page uses
  3D as well.

## Color scale

| TTI shown | Number background, arrow and type |
|---|---|
| 0:08 or less | red, `--no-threat-red` |
| 0:09 to 0:15 | orange, new token `--no-threat-orange` (`#ff9500`) |
| over 0:15 | yellow, `--no-threat-yellow` |
| `--` (not closing) | white, `--no-threat-white` |

- The scale is fixed times, not rank. A single missile 30 s away is yellow even though it is number 1, and
  two missiles about to hit are both red.
- Red starts at 8 s because that is when the game's own AI pilots start using countermeasures against a radar
  missile (`AIPilotCombatModes.EvadeModeRadar`). 15 s is a starting value to tune in game.
- The color uses the rounded seconds the row shows, so it always agrees with the number beside it.
- The digit is black on every step. Order and TTI carry the same information without color.
- On the scope only the number changes color. The dart and its label stay red.

## The LIST toggle

It follows FLW and GRID on MAP, end to end:

- The page owns the state. `rwr.js` keeps it in `sessionStorage` under `noxmfd.rwr.view`, like
  `noxmfd.map.view`, and starts with the list hidden when nothing is stored.
- The key sends `toggle-list` to the page. The page reports its state up (`rwr-list`, on or off) on every
  change and once when it loads, and the shell lights the label. Each split pane and each F-35 portal
  lights its own.
- `sessionStorage` lasts as long as the browser tab. The choice survives changing pages, layouts and
  reloads, but a new tab or a restarted browser starts with the list hidden, as FLW starts at its own
  default. Two RWR panes on one screen toggle separately, and the last one toggled is what the next RWR
  page opens with.

`LIST` sits opposite `MAIN`:

| Layout | `MAIN` | `LIST` |
|---|---|---|
| F-35, any portal | top left | top right |
| Classic, full view | top left | top right |
| Classic, `H_SPLIT` (top/bottom), either pane | top left | top right of the same pane |
| Classic, `V_SPLIT` (left/right, 50/50 and 2:1), left pane | top left | bottom left |
| Classic, `V_SPLIT`, right pane | top right | bottom right |

In a `V_SPLIT` each pane only has the key column on its own outer edge, so `LIST` takes that column's last
key. RWR's labels get the translucent backing TGP's labels have (`--no-scrim`). A contact or missile label
at that spot can still end up behind one.

## Layout

With the list hidden, the scope fills the pane as today. With it shown, stacked is the base
arrangement and `@media (orientation: landscape)` switches to side by side. CSS counts a square as portrait,
which is the rule above. The page is an iframe, so the query reads the pane's own shape and the shell sends
no geometry. The scope and the list are centered as one group, and the list reserves its full five-row height.

| Pane | List | Scope size, list hidden → shown |
|---|---|---|
| Classic, full (976×776) | beside | 776 → 700 px (−10%) |
| Classic, full, square window (776×776) | below | 776 → about 540 px (−30%) |
| Classic, split left/right (487×776) | below | 487 px, unchanged |
| Classic, split top/bottom (976×387) | beside | 387 px, unchanged |
| Classic, 2:1 split, wide pane (649×776) | below | 649 → about 490 px (−24%) |
| Classic, 2:1 split, narrow pane (325×776) | below | 325 px, unchanged |
| F-35, single portal (398×727) | below | 398 px, unchanged |
| F-35, two merged portals (about 800×727) | beside | 727 → about 540 px (−26%) |

**The list takes the full available width, in both layouts.** Below the scope it spans the pane, less a small
margin. Beside the scope it takes all the width the scope leaves. In an `H_SPLIT` the scope starts one label
width in from the left, clear of `MAIN`.

**In a pane taller than wide the rows end above the bottom corners.** In a `V_SPLIT` the pane's bottom key,
`LIST`, is level with the end of a stacked list; on an F-35 portal a merge grip is in the corner. There
(`@media (max-aspect-ratio: 99/100)`) the scope and the five rows stay out of the bottom tenth of the pane.
`+N MORE` is centered, in every layout, so it can share that strip.

Panes close to square lose the most, and only while the list is shown.

**Labels stay inside the scope.** A missile label near 3 or 9 o'clock runs past the edge of the SVG and is
cut off in a pane as narrow as the scope. The number on the dart has to be readable, so labels are clamped
to the viewBox and move above the dart when clamped sideways.

## Implementation

Plugin:

- `HudTtiMath.cs`: split the closing speed out of `TimeToImpact` so a caller can tell "not closing" from
  "closing slowly". `TimeToImpact` floors the closing speed at 1 m/s, which turns an opening missile at
  4 km into a 66-minute TTI. The player's own weapons keep the floor.
- `TelemetryReader.BuildMw`: add the 3D range and the TTI, from the missile's and the player's
  `GlobalPosition()` and `rb.velocity`. TTI is −1 when either `rb` is missing or the missile isn't closing.
- `MwContact` and `TelemetryJson.MwArray`: two new fields, range in meters and TTI in seconds. They are
  sent only while a missile is inbound.

Web:

- `telemetry-source.js`: `rng` comes from the new range field instead of the horizontal distance; pass the
  TTI through. The `mw` message already reaches the RWR page in both shells.
- `LIST` stays out of `NAV.rwr`, because `NAV` places items by their order and `LIST` has a fixed corner.
  Each shell adds it, as with TGP's own keys: `mfd.js` on right key 0 in full view, `f35.js` with
  `cell: { row: 1, col: 2 }`.
- `split-slots.js`: a small function gives `LIST`'s split slot, `right 0` for `h` and `right 2` for
  the left/right variants. `paneKey` turns that into the physical key.
- `mfd.js` and `f35.js`: send `toggle-list`, route the page's report by source and light the label.
- `rwr.js`: sort once per `mw` message and draw both the darts and the list from that array, so their
  numbers can't disagree. TTIs are compared as whole seconds, so near-equal ones don't swap every frame.
- `DIR` rotates an inline SVG arrow by the `az` each missile already has in the `mw` message, the angle its
  dart is drawn at. It needs no new telemetry.
- `RNG` uses `fmtMwRng`, the formatter the scope's missile label uses, with the `metric` flag each `mw`
  message carries. The list and the scope can't show different units, and a change of the setting in the game
  shows on the next message. Range stays in kilometers until it is formatted.
- `fmtTti` moves from `tgt.js` to a shared file. TGT, the HUD and this list then use one `M:SS` format.
- `rwr.js` also holds the toggle state and reports it.
- `rwr.html` and `rwr.css`: the list and the two arrangements, applied only while it is shown.
  TTI is `--no-amber`, as on TGT and the HUD. `colors.css` gets `--no-threat-orange`.

The dart's distance from the center follows `rng`, so it becomes 3D as well. The in-cockpit page keeps
horizontal distance for its darts and shows no missile label.

## Tests

- `HudTtiMathTests.cs`: an opening missile reports no TTI; the existing floor cases still pass.
- `TelemetryJsonTests.cs`: the new `mw` fields.
- `telemetry-source.test.js`: `rng` from the 3D field, TTI passed through.
- `split-slots.test.js`: `LIST`'s physical key for both panes in every split variant, never the same key as
  `MAIN`.
- `rwr.test.js`: the arrow's angle, the row's color; `RNG` rows in both unit systems, matching the
  scope label; the list starts hidden and restores a stored choice; order, missiles without a TTI last,
  ties, the color at each boundary, and the five-row limit with its `+N` count.

## In-game checks

Confirmed in flight:

- TTI counts down to about 0 at impact.
- `--` appears while a missile is opening, and its row goes away once it loses the lock.
- Range agrees with the game's own threat list, and switching Metric/Imperial changes every `RNG` row and
  scope label together.
- With several missiles, the numbers on the darts match the rows and each arrow follows its missile through
  turns.

Still to check:

- The color steps: whether missiles spend useful time in each one. Most are first detected inside 5 km, so a
  fast one can start out red.
- Eight missiles in a `V_SPLIT` pane, left and right: all five rows stay clear of `LIST`.
- Several missiles at once: `+N MORE` and overlapping labels.
- On a server hosted by someone else: one missile shows one row, and two missiles show two.

## Out of scope

- Showing a missile the game's warning system hasn't reported.
- Sound.
- The list on the in-cockpit RWR page.
- A keybind for `LIST`. FLW has one (`map-follow`).
