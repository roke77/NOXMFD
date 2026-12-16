# Plugin: scan and capture cost in long or busy missions

Four reported issues, all in the plugin's 1 Hz world scan (`TelemetryReader.ScanWorld`) and the
one-shot asset capture it drives (`AssetCapture`, `SpriteCapture`). None changes what the MFD pages
show; each targets main-thread cost or memory that grows over a mission. Each section states the
problem, the proposed change, the reasoning behind it, and what checking it against the current code
and the decompiled game (`_scratch/full/`) turned up.

| # | Issue | Files | Size |
|---|-------|-------|------|
| 1 | Sprite captures start in bursts | `Assets/SpriteCapture.cs`, new `Assets/SpriteCaptureQueue.cs` | +86 / −1 |
| 2 | Missing cockpit images are searched for every scan | `Assets/AssetCapture.cs` | +19 |
| 3 | Jam hooks and contact caches are never pruned | `Telemetry/TelemetryReader.cs` | +37 / −4 |
| 4 | `ScanWorld` searches the whole scene every second | `Telemetry/TelemetryReader.cs` | +5 / −1 |

Issues 3 and 4 both edit the top of `ScanWorld`; whichever lands second needs a rebase.

---

## 1. Sprite captures start in bursts

### Problem

`SpriteCapture.Request` starts work right away on the main thread: it allocates a `RenderTexture`,
does a `Graphics.Blit`, and issues an `AsyncGPUReadback`. The readback and encode are already off the
critical path (performance.md item #A), but the start itself is not free, and nothing limits how many
start in one frame. The first scans of a mission start many at once: up to `IconsPerScan` (16) unit
icons, plus the vehicle, ship, building and HUD-category icon sets, CM icons, the missile-warning
sprite, the faction logos and the map. Every one of those is a fresh RT and readback in the same frame.

### Proposed change

- A new `SpriteCaptureQueue` `MonoBehaviour` on its own `DontDestroyOnLoad` GameObject.
- `Request` builds a request record and enqueues it. The queue's `Update` starts **at most one
  capture every 50 ms**, with **at most two in flight**, through the old body (renamed
  `RequestNow`).
- Completion is guarded so the callback fires exactly once (`Interlocked` on a per-request flag).
  A synchronous failure, an exception, or the queue's `OnDestroy` all deliver `null`.
- When 256 requests are pending, `Request` falls back to starting immediately, as it does today.
- `Request` now returns `true` for "accepted", not "started".

### Why

This spreads the start cost over frames instead of paying it all in one frame at mission start, and it
caps how many GPU readbacks and background encodes run at once. The persistent runner means a capture
that has been accepted still finishes, and still calls back, across a mission teardown.

### Findings

- **Stale callbacks after a mission change.** `MissionLifecycle.StopReader` destroys the reader and
  calls `TelemetryServer.Reset()`. Because the queue survives that, a capture accepted in mission A
  can deliver its bytes into the server state after the reset, e.g. mission A's map JPEG showing up
  in mission B. (Icons are keyed by type and survive a reset anyway, so only the map matters.)
  Today the same race exists only for readbacks already in flight (1–3 frames). With the queue it
  can last up to 256 × 50 ms ≈ 13 s. The fix needs either to drop the queue on reader teardown or to
  stamp each request with a session generation that the callback checks.
- **Lifetime convention.** Anything that must outlive `Plugin` lives on the `NOXMFD_Worker`
  GameObject, not on a GameObject of its own (see CLAUDE.md, "Unity / BepInEx safety").
- **Callers that use the return value.** `TryCaptureIcon`, `TryCaptureMap` and the frontal capture
  branch on `started`. With the queue, a sprite that becomes invalid before its turn comes back as a
  `null` callback, not `false`. The icon and map callbacks already handle `null` (sentinel icon, or a
  logged map-file fallback), so the visible behaviour is the same. The "has no texture" warnings fire
  less often, and the "read back empty" ones fire instead.
- **The in-flight counter relies on completion.** If a readback callback never arrives, `inFlight`
  stays raised. After two such losses the queue stalls until it fills to 256 and every later request
  takes the immediate path. Unity does call `AsyncGPUReadback` callbacks, but nothing recovers if one
  doesn't (no timeout).
- **Numbers.** The 50 ms and 2-in-flight limits have no measurement behind them yet. Whether the start
  cost is a real frame hitch, compared with the readback and encode, should be shown with a perf A/B
  session (`_scratch/perf-sessions/`) before the extra machinery goes in.
- **Testing.** The throttle (interval and in-flight cap) is pure logic and could be pulled out for an
  xUnit test in `tools/tests/`.

### Decision

A smaller queue inside `SpriteCapture`, with no new GameObject, timer or in-flight counter:

- `Request` validates the sprite and queues it. `TelemetryReader.Update` calls `SpriteCapture.Pump`,
  which starts at most two captures per frame.
- `TelemetryReader.OnDestroy` clears the queue, so nothing queued crosses into the next mission. The
  captured-sets live in the reader's `AssetCapture`, so the next mission requests everything again.
  A readback already in flight at teardown (1–3 frames) can still land after the reset.
- No saturation fallback: each image is requested once per mission, which bounds the queue.
- Images can arrive about half a second after the telemetry that names them. The WPN selected-weapon
  image, the BDF faction logo and the SQD aircraft icons retry a failed load, as the other pages do
  (`src/web/services/retry-image.js`, shared with the TGT, HUD and BDF type icons).
- The cap is on the number of starts, not their size: the map's blit costs the same in its own frame.

`Pump` logs each burst's start count, total time and worst frame. The total approximates what one
frame would pay without the queue. If it is small in a real mission start, the queue isn't worth
keeping.

---

## 2. Missing cockpit images are searched for every scan

### Problem

`ScanWorld` calls `TryCaptureAirframe` and `TryCaptureFrontalSilhouette` once a second for the local
aircraft. Until each capture succeeds, every call repeats an object search:

- Airframe: `FindObjectOfType<StatusDisplay>(includeInactive: true)`. If the aircraft never builds a
  `StatusDisplay`, or it never fills in, this runs every second for the whole sortie, with no cap.
- Frontal: `Resources.FindObjectsOfTypeAll<Image>()`, which walks every `Image` loaded, assets
  included, plus `FindObjectOfType<PylonIndicator>`. This one is already bounded: after
  `FrontalIndicatorWaitScans` (10) misses it falls back to `CaptureHardpointStations` and marks the
  type captured.

### Proposed change

`AssetCapture` keeps one retry deadline per capture kind, reset whenever the aircraft instance
changes. Each `Try…` call returns early unless 2 s have passed since its last attempt.

### Why

This halves the cost of the uncapped airframe search and of the frontal search while it waits. The live
damage and pylon-state reads (`ReadFrontalMarkerStates`, failure indicators) are not affected.

### Findings

- **It stretches the frontal fallback.** `_frontalMisses` and `_frontalWaits` count *calls*, so with
  the throttle the 10-scan wait becomes about 20 s before the hardpoint fallback or the
  no-`PylonIndicator` capture runs. The FRONT view then takes twice as long to show up on an airframe
  without a panel.
- **The uncapped case is the airframe search, not the frontal one.** A miss counter on the airframe
  path, like the frontal one already has (give up and mark the type captured after N misses), removes
  the unbounded repeat without slowing down the airframes that do capture.
- **Redundant condition.** `now < due && due - now <= 2f`: `due` is always `last + 2`, so the second
  half is always true.
- **Placement.** The new fields sit between the existing reflection-fields comment and the members it
  describes, so the comment ends up on the wrong lines.

---

## 3. Jam hooks and contact caches are never pruned

### Problem

`TelemetryReader` holds three collections keyed by `Unit`:

- `_jamHooked`: every radar-equipped unit whose `onJam` was subscribed (a closure that captures the
  reader).
- `_jammedBy`: last jammer per unit.
- `_lastHeading`: last heading shown for contacts that went stale.

None is ever pruned. The comments call this a deliberate tradeoff, bounded by the units spawned in
one mission. In a long mission with heavy respawns, all three keep entries for every destroyed unit,
and each entry keeps a destroyed managed wrapper alive.

### Proposed change

- Keep the exact delegate per hooked unit (`_jamCallbacks`).
- At the start of each `ScanWorld`, `PruneContacts()` drops every key that compares `== null`
  (destroyed), unsubscribes its stored delegate, and drops any `_jammedBy` entry whose jammer is gone.
- `OnDestroy` unsubscribes from every unit still hooked and clears all the collections.
- Replace the "never unhooked" comments.

### Why

This bounds memory by the units alive at the moment, not by every unit seen in the mission. It also
stops a reader destroyed at mission end from staying reachable through closures on units that outlive
it.

### Findings

- **The game already drops the delegates.** `Unit.OnDestroy` sets `this.onJam = null`, so
  unsubscribing from a destroyed unit does nothing. That part of the prune can go. What is left, and
  still useful, is removing the dictionary keys and the unsubscribe in the reader's `OnDestroy` for
  units still alive at teardown.
- **No behaviour change.** `GetJamState` already treats a destroyed or disabled jammer as unknown, so
  dropping those `_jammedBy` entries changes nothing on screen.
- **Cost.** `PruneContacts` walks the three collections once a second, and the scratch list is reused,
  so there are no per-scan allocations. That cost is negligible.

---

## 4. `ScanWorld` searches the whole scene every second

### Problem

`ScanWorld` takes its unit list from `Object.FindObjectsByType<Unit>(FindObjectsSortMode.None)`,
which scans every scene object, once a second. performance.md already lists it as the scan's costly
call, a lower priority than the 10 Hz paths because it only runs at 1 Hz.

### Proposed change

While `MissionManager.IsRunning`, build the list from the game's own registry instead:
`UnitRegistry.allUnits`, filtered to non-null, `activeInHierarchy`, and without `HideFlags.DontSave`.
`FindObjectsByType` stays as the fallback outside a mission.

### Why

`UnitRegistry.allUnits` is a maintained `List<Unit>`, so enumerating it costs O(units) instead of a
search of every object. The plugin already relies on it elsewhere (`TargetTtiEstimator`,
`TgpManualControl`). The two filters reproduce what `FindObjectsByType` returns: it skips inactive
objects by default, and it never returns objects flagged `DontSave`.

### Findings

- **The registry drops disabled units.** In the decompiled `UnitRegistry`, a unit is removed from
  `allUnits` on `onDisableUnit` (killed or disabled) as well as on destroy. `FindObjectsByType` still
  returns those units until their GameObject goes away. Every reader of `_units` (`BuildRdr` pass 2,
  `BuildHsd`, the HSD threats, `BuildPitbull`, `BuildUnits`) already skips `u.disabled`, so nothing
  displayed changes. The icon capture and jam hooks in `ScanWorld` stop seeing units that are already
  dead, which makes no difference.
- **Allocation.** The LINQ `Where(...).ToArray()` allocates an iterator, a closure and an array every
  scan. That is 1 Hz and small, but a plain loop into a reused buffer is just as short and matches
  performance.md's guidance against per-tick LINQ.
- **Size of the gain is unmeasured.** No numbers back the change. A perf A/B session in a busy mission
  would show whether this 1 Hz call is worth changing ahead of the 10 Hz items performance.md ranks
  higher.

---

## Live-game verification

All four touch code only a running game exercises:

1. Mission start with many unit types: icons, map and faction logos all arrive; no frame hitch on
   the first scans; switch missions quickly and confirm no icons or map from the previous mission
   appear.
2. An airframe with no frontal panel: the FRONT view appears (note the delay). An airframe with a
   working panel: the AVN silhouette and failure indicators still come up.
3. A long mission with respawns and jamming: jammer attribution on contacts still works; memory
   stays flat; no exceptions in the log at mission end.
4. MAP, TGT, RDR, HSD and the PITBULL cue show the same contacts as before, in single-player and on
   a multiplayer client.

## Open questions

- Issue 1: does the `SpriteCapture burst` log line show a total large enough to keep the queue?
- Issue 2: throttle, or a miss-count cap on the airframe path matching the frontal one?
- Issue 3: keep the destroyed-unit unsubscribe for symmetry, or drop it as redundant with
  `Unit.OnDestroy`?
