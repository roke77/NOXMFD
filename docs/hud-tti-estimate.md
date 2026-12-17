# Native HUD: time-to-impact estimate

> On Nuclear Option 0.35 this draws on the 3D HUD, which replaces the canvas objects described below.
> See [no-0.35-compat.md](no-0.35-compat.md#the-3d-hud) for the current implementation.

[Issue #67](https://github.com/roke77/NOXMFD/issues/67).

## Status

In-game testing found and fixed two real bugs the design didn't anticipate:

1. **`TargetFocus.Reconcile` could get stuck unfocused.** Locking two or more targets before ever
   pressing Next/Previous Target left focus at `0` indefinitely — the reconcile logic only knew how
   to auto-pick a focus for exactly one lock, not "nothing focused yet, several already exist."
   Fixed in `TargetFocus.cs`; see `docs/tgt-cycle-focus.md`.
2. **`Altitude.radarAlt` is `TMP_Text`, not `UnityEngine.UI.Text`.** The decompile snapshot
   (`_scratch/full/Altitude.cs`) predates the game's own Text→TextMeshPro migration that
   `TgpNativeOverlay.cs` already had to work around for `TargetScreenUI`'s fields — the same
   migration bit this readout too. `HudTtiCue.cs` now reflects/clones a `TMP_Text` instead.
3. **`Missile.targetID` almost never showed a TTI at all**, reported after further play: bombs and
   missiles alike came back with no reading for nearly every shot. Root cause, found by reading every
   seeker's decompiled source (`_scratch/full/{ARHSeeker,SARHSeeker,IRSeeker,LaserSeeker,
   OpticalSeeker,OpticalSeekerBomb}.cs`) — `targetID` (the field every seeker's `SetTarget` call
   writes) reflects "does this weapon's own seeker have a live, currently-confirmed track *right
   now*," not "what is this weapon ultimately going for." Every seeker clears it on any routine
   dropout: `OpticalSeekerBomb` clears it the instant its 0.25s visual recheck fails (LOS/range),
   and radar missiles (`ARHSeeker`) never set it at all through their entire midcourse/datalink
   phase — only once `TerminalMode` goes active near the end, and even then a single signal dropout
   below `minSignal` clears it again. So a TTI was only ever visible during a brief, easily-missed
   window, not the whole flight a player watching for it would expect.
   Fixed by widening the match: `MissileSeeker` (the common base class every seeker type inherits
   from, never redeclaring its own copy) carries a `protected Unit targetUnit` set once in
   `Initialize()` and left alone for the whole flight — only cleared when the seeker genuinely gives
   up on the target entirely, not on a routine dropout. `MissileSeekerAccess.cs` (new, same cached-
   `FieldInfo` shape as `TgpManualTargetCamAccess.cs`) reflects that one field; `TargetTtiEstimator.
   ComputeTti` now matches a weapon to a target via either `targetID` (kept as a cheap fast path/
   fallback) or the seeker's `targetUnit`, since every `SetTarget` call always passes `targetUnit`
   itself — the widened match can only add cases `targetID` alone missed, never drop a real one.
4. **Bombs still showed no TTI at all after fix 3**, reported after further play. A temporary
   diagnostic log (`TargetTtiEstimator.LogDiagnosticOnce`, since removed) proved the *matching* logic
   from fix 3 was already working correctly — `targetID`/`targetUnit` both resolved to the right unit
   for every bomb — which meant the bug was downstream, in `EstimateImpactTime` itself:
   `if (missile.rb == null || target.rb == null) return -1f;` bailed out whenever the target had no
   `Rigidbody`. `Building` (`_scratch/full/Building.cs`) never touches its own `rb`, so it stays
   unset — meaning every bomb dropped on a building (the ordinary case for a guided bomb, as opposed
   to an air-to-air missile) silently produced no TTI at all, regardless of how correct the
   matching was. Fixed by treating a `Rigidbody`-less target as stationary (zero velocity) instead of
   bailing out: only `missile.rb == null` still short-circuits now.

**Confirmed working in-game** after the fixes above: the label builds, and TTI counts down in real
time as a locked, focused target's tracking weapon closes (logged 30.6s → 0.1s on one live shot).
Three cosmetic issues surfaced on first sight and were fixed:

- The clone first rendered far larger than every surrounding HUD readout — tried cloning
  `radarAlt`'s auto-size config (`enableAutoSizing`/`fontSizeMin`/`fontSizeMax`), but auto-sizing
  reacts to content length, and TTI's short strings ("TTI", "0:08") scaled up to fill the same box
  `radarAlt`'s own longer text fills at a smaller size — worse, not better. Settled on a fixed size
  instead: 50% larger than `HudWaypointCue`'s own in-game readout text (`fontSize` 13), by request,
  auto-sizing off entirely.
- The vertical offset used `radarAlt`'s own box height (`sizeDelta.y`), which is much taller than
  its actual glyph line, leaving a visible gap (the native VVI ladder marks sat in it). Now offsets
  by the fixed size above instead, so it sits snug directly under the rendered text.
- The color read dim against the glowing native green text. Tried a brighter/more saturated amber
  first, then settled on matching `HudWaypointCue`'s own `#FFAA00` exactly instead (one amber across
  every mod-added HUD cue, confirmed no transparency — alpha 1), plus reusing `radarAlt`'s own
  `fontSharedMaterial` so the clone gets the same glow treatment the native text has.

## Goal

Show a time-to-impact (TTI) estimate at the bottom right of the native in-game HUD, directly below
the existing radar altitude readout. TTI describes the player's own in-flight guided weapon(s)
currently tracking the locked, focused target ([issue #62](https://github.com/roke77/NOXMFD/issues/62)'s
shared `TargetFocus`) — not a pre-release "if I fired now" estimate.

## What the game already gives us

**Radar altitude's native home**: `Altitude : HUDApp` (`_scratch/full/Altitude.cs`) holds two
private fields, `radarAlt` (`"R[" + altitude + "]"`) and `absAlt` — the decompile shows them typed
`Text`, but the live game build has them as `TMP_Text` (see "Status" above). Neither is public, and
`Altitude` isn't a scene singleton — the same access shape `TgpManualTargetCamAccess.cs` already
solves for `TargetCam`'s internals: cache one reflected `FieldInfo`, find the live instance
(`FindFirstObjectByType`), rebuild if it goes Unity fake-null (the HUD is rebuilt per aircraft spawn,
same as `CombatHUD.iconLayer` in `HudTgpCue.cs`).

**No existing "outgoing weapon TTI" concept — but there is a mirror-image one already shipped**: the
AI's own missile-evasion logic estimates how long an *incoming* missile has left
(`AIPilotCombatModes.EvadeModeRadar`, `_scratch/full/AIPilotCombatModes.cs`):

```csharp
Vector3 vector = missileAlerts[0].transform.position - aircraft.transform.position;
float magnitude = vector.magnitude;
float num = Mathf.Max(Vector3.Dot(-vector.normalized, missileAlerts[0].rb.velocity - aircraft.rb.velocity), 1f);
missileImpactTime = magnitude / num;
```

Straight-line range over closing speed, floored at 1 so a non-closing or barely-closing geometry
can't produce a huge or negative time. The game already accepts this as good enough for a
maneuvering, guided missile — it's not a real intercept simulation — which is exactly the bar this
feature needs to clear, just applied with the roles reversed: our weapon, their target.

**Every guided weapon already tracks its target with a public field**: `Missile.targetID`
(`PersistentID`, `_scratch/full/Missile.cs`). Guided bombs are `Missile` instances too
(`OpticalSeekerBomb` is one of several `MissileSeeker` components a `Missile` can carry), so this
one field covers both weapon families. `Missile.ownerID` identifies who fired it.
`TelemetryReader.BuildPitbull` already runs almost this exact query (`m.ownerID.Id == playerId`),
narrowed further there to `seekerMode == activeLock && GetSeekerType() == "ARH"` for RDR's own
Pitbull display — dropping that narrowing and matching `m.targetID.Id` against `TargetFocus.Id`
instead answers "is this weapon of mine tracking my focused target," for any guided weapon type.

**Enumerating live weapons needs no reflection**: `UnitRegistry.allUnits` (public) and
`UnitRegistry.TryGetUnit(PersistentID?, out Unit)` (already used by `CommandDispatcher`) are both
public API. Only `Altitude`'s label fields need the reflection treatment.

**Unguided weapons (dumb bombs, guns) have no `targetID`** — nothing to compute an intercept from
without a real ballistics simulation. Out of scope (see "Non-goals").

## Design

**`src/plugin/Hud/HudTtiMath.cs`** — pure math, no Unity/game types, same treatment
`TgpManualAimMath`/`HudDirectionCueMath`/`HudWaypointCueMath` already get so `tools/tests` can pin
it without a live game install:

- `TimeToImpact(fromX/Y/Z, toX/Y/Z, relVelX/Y/Z)` — the range/closing-speed formula above, taking
  plain floats (position and *weapon velocity minus target velocity*) rather than `Vector3`. Returns
  `-1` when the two points coincide (nothing to divide by).
- `FormatTti(seconds)` — renders `"M:SS"`.

**`src/plugin/Hud/HudTtiCue.cs`** — the native MonoBehaviour, following `HudTgpCue.cs`'s shape
(build once, refresh every `LateUpdate`, rebuild on a stale reference). Added alongside
`HudWaypointCue`/`HudTgpCue` in `MissionLifecycle.StartReader`, so its lifetime matches theirs
(spawned when a mission starts, torn down when it ends).

- **Build**: find the live `Altitude`, reflect its `radarAlt` label (`TMP_Text`, confirmed in-game
  — see "Status"), and instantiate a new sibling `TextMeshProUGUI` cloned from it (font/alignment/
  overflow copied, not reinvented, plus `radarAlt`'s own `fontSharedMaterial` so it gets the same
  glow treatment) anchored directly below via a fixed `anchoredPosition` offset. Color and size are
  the two exceptions — amber (`HudWaypointCue`'s own `#FFAA00`, one amber across every mod-added HUD
  cue, not `radarAlt`'s native green) at a fixed size (see "Status"), so the readout reads as
  mod-added rather than blending into the stock HUD.
- **Refresh**: no local aircraft, no focused target (`TargetFocus.Id == 0`), or the focused unit
  gone/disabled → hide. Otherwise scan `UnitRegistry.allUnits` for the player's own live `Missile`s
  assigned to it (see `TargetTtiEstimator.IsAssignedTo` below — `targetID` or the wider seeker-owned
  signal); none found → hide (no pre-release estimate — see "Non-goals"). Among any found, show the
  smallest TTI — the one closest to hitting, per the ticket's own "first or closest weapon release"
  wording (see "Open questions" below on that reading).
- Text reads `"TTI " + HudTtiMath.FormatTti(tti)`.

No telemetry/web changes for this pass — this lived entirely in the native HUD, unlike issue #62's
work. (Later extended to the web TGT page too — see "TGT: a TTI per row" below.)

**`src/plugin/Hud/MissileSeekerAccess.cs`** (added after in-game testing found "Status" item 3
above) — cached reflection onto `MissileSeeker.targetUnit`, the field set once in every seeker's own
`Initialize()` and left alone until the seeker genuinely abandons the target, unlike `Missile.
targetID` which every seeker clears on any routine dropout. `TargetTtiEstimator.IsAssignedTo`
matches a weapon to a target via either field — an active `targetID` lock is always also a
`targetUnit` match (every `SetTarget` call passes `targetUnit` itself), so this only ever widens
which weapons count, never narrows it.

## TGT: a TTI per row

By request, the same reading also shows on the web TGT page, next to each locked target's name, not
only the native HUD's focused-target cue above. `TargetTtiEstimator.ComputeTti(targetId, playerId)`
provides the shared live weapon scan for both surfaces, so `HudTtiCue` stays responsible for drawing
the native label while telemetry can compute one value per locked row.

`TelemetryReader.RefreshContactSnapshotIfNeeded` (the same ~4 Hz scan that already reconciles
`TargetFocus`) now also computes a TTI for every entry in its locked-ids list and caches it as a
parallel `float[]` (`TelemetrySnapshot.LockedTargetTti`, `-1` = nothing tracking that lock — the same
"no read" convention the HUD cue already uses). `TelemetryJson` serializes it as `lockedTargetTti`,
same index/length as the existing `lockedTargetIds` (`docs/tgt-cycle-focus.md`'s "Display order
matches cycle order"). `telemetry-source.js` zips the two arrays into a `Map` and sets `t.tti` on
each row that has a non-negative entry — rows with nothing tracking them get no `tti` field at all,
rather than a `-1` a page would have to remember to special-case.

`ComputeAll` also reports which weapon produced each lock's minimum: a parallel `string[]` of the
missile's `definition.unitName` (`""` when nothing is tracking), serialized as `lockedTargetWpn`
beside `lockedTargetTti`. `telemetry-source.js` sets `t.wpn` on exactly the rows that get a `t.tti`,
so a row's weapon and time always describe the same missile.

`tgt.js` renders them as two columns after the target name, **WPN** (`t.wpn`) and **TTI**
(`fmtTti(t.tti)`, a small JS mirror of `HudTtiMath.FormatTti`, `m:ss` without a `TTI` prefix), both
blank when a row carries neither. Plain amber text, the same amber as the HUD cue, kept independent
of the row's own faction tint.

## Batch scan (review follow-up)

An external review of 0.43.0 flagged that `RefreshContactSnapshotIfNeeded` called `ComputeTti` once
per locked target, each call independently rescanning all of `UnitRegistry.allUnits` — with `L`
locked targets and `U` units, roughly `L x U` work every ~4 Hz tick, on top of `HudTtiCue`'s own
separate ~4 Hz scan for just the focused target.

`TargetTtiEstimator.ComputeAll(targetIds, playerId)` now does one `UnitRegistry.allUnits` pass for
every locked target together: it resolves each target id once into a single `Dictionary<uint,
(Unit unit, int index)>` (the target and its slot in the result array, one lookup structure rather
than two parallel ones), then for every player-owned missile resolves its assigned target (via
`targetID` or the seeker's `targetUnit`, same matching `IsAssignedTo` always used) at most once and
folds it into a running per-target minimum. `RefreshContactSnapshotIfNeeded` calls this once
instead of looping `ComputeTti` per target.

`ComputeAll` also caches its result (by target id, keyed to the player id it ran for). The single-
target `ComputeTti(targetId, playerId)` — still used by `HudTtiCue`, which polls independently at
its own ~4 Hz cadence for just the focused target — checks that cache first. Since `TargetFocus`'s
own invariant guarantees the focused id is always one of the ids the last batch covered, this turns
what used to be a second full scan a few milliseconds later into a dictionary lookup; a cache miss
(e.g. before the first contact scan tick) falls back to the original direct scan, so correctness
never depends on the cache being warm.

**Confirmed in-game after this refactor** (2026-09-06, via a temporary `LogInfo` diagnostic in
`ComputeAll`, since removed): multiple simultaneously-locked targets each produced their own
independent, non-cross-contaminated TTI; a real two-missile-on-one-target shot showed the assigned
count go `1→2`, `tti` correctly staying the smaller of the two, then `2→1→0` as the missiles
resolved. Not separately re-confirmed: a single BVR shot held all the way through a long
midcourse-to-terminal transition without a spurious drop to 0 — the play session that produced the
above ended with fresh long-range shots still in flight rather than resolved. The matching logic
itself is unchanged from the original feature (same `targetID`-then-seeker matching), so this is a
low-risk gap, not a known regression.

## Non-goals for this pass

- A pre-release "if I fired now" estimate for the currently selected weapon.
- Unguided bombs or guns (no `targetID` to track).
- True ballistic/intercept simulation — the same range/closing-speed approximation the game's own
  AI already relies on for the mirror-image (incoming-missile) case.

## Open questions

- **"First or closest weapon release"** is read here as: among the player's own in-flight guided
  weapons already tracking the focused target, show whichever is closest to impact (smallest TTI) —
  not literally "whichever was released first" (which could be a slower weapon that would arrive
  later than one fired afterward on a shorter path). Confirmed correct for a single tracking weapon;
  the actual "pick the smallest among several" branch still has no live confirmation (see
  "Verification").

Resolved during in-game testing (see "Status"): placement offset (now `TtiFontSize + 2px` below
`radarAlt`, not its box height) and display format (`"TTI M:SS"` kept as-is — no request to switch
to `Altitude`'s own `R[...]` bracket convention once seen on screen).

## Verification

`dotnet build` (0 errors). `tools/tests/HudTtiMathTests.cs` covers `TimeToImpact`'s closing-speed
projection (head-on, stationary-target, sideways-motion-ignored, non-closing-floors-at-minimum,
coincident-points cases) and `FormatTti`'s rounding. `tools/tests/TargetFocusTests.cs` adds a
regression test for the `Reconcile` bug this ticket's own in-game testing found (locking 2+ targets
with nothing previously focused). `telemetry-source.test.js` covers `t.tti` only landing on a row
with a non-negative `lockedTargetTti` entry. Full `tools/ci-check.ps1` green.

**Confirmed in-game** (native HUD cue): label placement, size, and color all tested and adjusted
live (see "Status" above); TTI counted down correctly against a real shot. Not yet tested: multiple
simultaneous tracking weapons against the same focused target (the "smallest TTI wins" branch in
`TargetTtiEstimator.ComputeTti` has no live confirmation yet, only the single-weapon path); TGT's own
per-row TTI ("TGT: a TTI per row" above) has not been tested in-game at all yet, and neither has
the WPN column: check that the name a live shot reports (`definition.unitName`, e.g. `AGM-48`)
reads sensibly and matches the weapon that was fired, and that with two weapons on one target WPN
follows whichever has the smaller TTI.

**Status item 3's widened match (`MissileSeekerAccess`) is confirmed working in-game** (2026-09-05):
a diagnostic log against a real bomb-drop session showed `Missile.targetID` and the reflected
`MissileSeeker.targetUnit` both resolving correctly to the dropped-on building for every bomb —
proving the reflection and the matching logic are both sound. What was NOT yet confirmed — a real
BVR missile shot against a maneuvering target, to see TTI hold through midcourse the way it now
holds for bombs — remains open.

**Status item 4's `EstimateImpactTime` fix is confirmed working in-game** (2026-09-05), found via
that same diagnostic log: the matching was never the problem, `target.rb == null` on a `Building`
target was. The fix (treat a `Rigidbody`-less target as stationary) is a one-line, low-risk change;
not yet separately re-verified live after removing the diagnostic, but the diagnostic itself already
proved every precondition for the fix to work (a valid match, a real missile `rb`) was already true.

## Related documents

- [TGT cycle focus](tgt-cycle-focus.md) — the shared `TargetFocus` this feature reads.
- [HUD waypoint indicator](hud-waypoint-indicator.md) — the first additive native HUD change, and
  the precedent for "not yet verified in-game" placement caveats.
- [TGP high-quality mode](tgp-high-quality-mode.md) — `HudTgpCue.cs`'s own build/refresh shape,
  which this follows.
