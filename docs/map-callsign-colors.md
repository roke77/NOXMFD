# MAP: callsign-group aircraft colors

Issue #116. Status: **built** on `feature/callsign-map-colors`, following the approach and
decisions below. Flight is `--no-flight` (255, 214, 120), package `--no-package` (140, 168, 230).
Both are CFG > UI theme tokens (FLIGHT and PACKAGE under ACCENTS, theme-file keys `flight` and
`package`), so a player can change them.

**Still needs an in-game check** (two NOXMFD pilots in the same faction):
- Matching callsign and flight: the other pilot's aircraft shows gold; different flight, blue.
- Also in an SQD squad: flight pilot stays gold, package pilot turns teal.
- Change a callsign mid-mission: the colour follows within a few seconds.
- Respawn in a new aircraft: the new aircraft is coloured.
- MAPCFG toggle OFF: plain faction/squad colours return at once; hint shows with no callsign set.

## Goal

Color friendly aircraft on MAP by the viewer's **callsign group**, not only by squad membership:

| Group | Rule (viewer `PHANTOM 1-1`) | Example matches |
|---|---|---|
| **Flight** | same callsign name **and** same flight number | `PHANTOM 1-2`, `PHANTOM 1-3`, `PHANTOM 1-4` |
| **Package** | same callsign name, any flight | `PHANTOM 2-1`, `PHANTOM 3-4` |

No SQD squad is needed. Pilots who already fly under agreed callsigns see their flight and package
on MAP without inviting anyone mid-mission. Squad coloring (#48, `docs/map-squad-styling.md`) stays
as it is and works alongside this.

## What already exists

Every piece of data this needs is already in the plugin; the feature is one more classification on
an existing per-tick pass plus one more contact field.

- **Own callsign**: `SelfCallsign.Name` / `Flight` / `Number` (#107, `docs/self-callsign.md`),
  persisted in local config, empty until the pilot sets one.
- **Everyone else's callsign**: `Presence.TryGetIdentity(steamId, out Identity)` returns the
  callsign, flight and number each NOXMFD pilot in the faction broadcasts in the `presence` beat
  (`FactionIdentity.cs`, 5 s beat). Received values are already shape-validated
  (`PilotCallsign`), and a callsign survives missed beats for `DesignationTtlSeconds` (120 s), so
  labels don't flicker while someone loads in.
- **SteamID → aircraft**: `PlayerRoster.Refresh()` (1 Hz slow tick) already fills
  `_aircraftIdBySteamId` for the whole local faction and turns the squadmates' entries into
  `_squadAircraftIds`.
- **Per-unit flag**: `TelemetryReader.BuildUnits` (contact rate, 4 Hz default) reads
  `PlayerRoster.IsSquadAircraft(id)` into `UnitInfo.SquadMember`, sent as `sq`.
- **MAP colour pick**: `map.js` picks `--no-squad` when `u.sq` is set, else the extension type
  colour, else the faction colour. The viewer's own aircraft is drawn separately and never takes
  part.
- **MAP settings**: the MAPCFG page already holds MAP display toggles (player names) backed by a
  `ConfigEntry` in `RatesConfig.cs` and sent to MAP in the telemetry frame (`showPlayerNames`).

## Proposed approach

### Plugin

1. A pure, BCL-only classifier, unit-tested in `tools/tests/`:

   ```csharp
   enum CallsignGroup { None = 0, Package = 1, Flight = 2 }
   CallsignGroup Classify(string selfName, int selfFlight, string otherName, int otherFlight)
   ```

   `None` when either name is empty. Names compare case-insensitively (ordinal): the built-in list
   is upper-case, but custom callsign lists (#102) may not be.

2. `PlayerRoster.Refresh()`, right where it rebuilds `_squadAircraftIds`, also rebuilds a
   `Dictionary<uint, CallsignGroup>` (aircraft id → group) for every faction player other than self
   who has an aircraft and an identity. Rebuilt from scratch each tick, same as the squad set, so a
   callsign change, a pilot leaving or an aircraft despawning clears on the next tick with no
   invalidation path.

3. `BuildUnits` sets `UnitInfo.CallsignGroup` from that dictionary. On the wire it's `cg` (1 or 2),
   **left off when 0** the same way `psn` is, so ungrouped contacts cost nothing.

### Web

`map.js`'s colour pick gains the group, in the precedence order under Decisions
(flight > squad > package > extension type > faction). Same icon pipeline; stale and excluded
dimming still apply on top. `themeHex()` reads the new colours like it reads `--no-squad-rgb`.

### Colours

Two new theme variables in `src/web/shared/colors.css`, following the `--no-squad` pattern
(`--no-flight-rgb` / `--no-flight`, `--no-package-rgb` / `--no-package`). They must stay
distinguishable from:

- faction green / red and neutral gray,
- the viewer's own-ship colour,
- `--no-squad` teal,
- extension type colours and status rings (unknown in advance, chosen by extension authors),
- their own dimmed (excluded) and faded (stale) variants,

in both shells and every colour theme, and for common colour-vision deficiencies. **Flight** is a
warm pale gold (the closest group, the most prominent); **package** is a desaturated soft blue.

### Setting

A MAPCFG ON/OFF toggle, default ON, backed by a new `ConfigEntry` and sent with
`showPlayerNames` in the frame. The plugin still sends `cg` regardless; the toggle only changes
what MAP draws, so flipping it is instant and costs no telemetry change. While the pilot has no
callsign, MAPCFG shows a hint under the toggle that one must be set in SQD; this needs the frame
(or MAPCFG's config read) to say whether `SelfCallsign.IsSet`.

## Decisions

1. **Precedence**: flight > squad > package > extension type > faction. The closest group stands
   out most.
2. **Groups shown**: both flight and package, each with its own colour.
3. **Setting**: one ON/OFF toggle on MAPCFG, **default ON**.
4. **Colours**: flight in a warm **pale gold**, package in a desaturated **soft blue**. Exact values
   are tuned during implementation against the constraints under Colours, and can change after
   in-game use.
5. **Viewer without a callsign**: no grouping on MAP. MAPCFG shows a short hint under the toggle
   that the feature needs a callsign set in SQD.
6. **Surfaces**: MAP only. TSD and HUD markers are follow-ups once the colours are settled.
7. **Duplicates**: a pilot with exactly the viewer's callsign (`PHANTOM 1-1` twice) gets the flight
   colour. SQD already warns about the duplicate.

## Limits

- **NOXMFD pilots only.** Players without NOXMFD broadcast no identity and are never grouped, even
  if their in-game name looks like a callsign. Parsing display names (`pn`) is not proposed: names
  are free text and would produce false matches.
- **Grouping is only as good as the callsigns.** Callsigns are self-assigned and not enforced, so
  the feature depends on the group agreeing on them.
- **Friendly faction only.** Identities come from the faction-wide broadcast; enemy pilots are
  never classified.
- **Up to ~1 s lag** after a callsign change or a respawn (slow tick), plus up to one beat (5 s) for
  a remote pilot's change to arrive.

## Cost

- Plugin: inside the existing 1 Hz `Refresh()` loop over the faction roster, one identity lookup
  and one string compare per player, plus one dictionary rebuild. Per contact frame, one dictionary
  lookup per visible unit, the same cost as `sq`. No new scans, reflection or allocations per unit.
- Payload: `,"cg":2` (7 bytes) on grouped aircraft only; nothing on everything else.
- Web: one more branch in the existing colour pick. No new draw calls.

## Testing (for the implementation ticket)

- xUnit: `Classify` (same flight, same package, different name, case, empty names, numbers out of
  range) and the `cg` field in `TelemetryJson` round-trip, including omitted when 0.
- `serve_web.py` mock: friendly aircraft in the viewer's flight, package and squad, plus one that
  is both squad and flight, to check precedence and colours in both shells.
- In-game: two NOXMFD pilots with matching and non-matching callsigns; change a callsign mid-mission
  and confirm the colour follows within a beat; respawn and confirm the new aircraft is coloured.
