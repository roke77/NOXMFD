# Nuclear Option 0.35 compatibility

0.35 moves the game to Unity 6000.3 and changes several members NOXMFD uses.

## Fixed

| Game change | Effect on 0.88.0 | Fix |
|---|---|---|
| `CountermeasureManager.activeIndex` is `byte?` (null = none) | `PushSnapshot` throws every tick: no telemetry | Read null as "none" |
| `Aircraft.Countermeasures(bool, byte?)` | `Keybinds.Poll` throws every frame: no keybinds | Rebuild against 0.35 |
| `GetVerb` and the kill RPC take a `KillCause` | Every kill is dropped from AKF | Pass the cause through |
| `NightVision.nightVisActive` removed | NVG tile always off | Read the post-processing Volume's `enabled` |
| `PowerSupply.extraCapacitance` added to capacity | EW maximum reads low | Add it to `maxCharge` |
| `BootHandler` toggles the ignition on a landed cockpit spawn | `EngineOnOnStart = false` starts the engine instead | Switch it off again after that toggle |
| The boot sequence waits for the throttle or the Toggle Engine key, which raises `PilotPlayerState.OnFirstThrottleUse(true)` | Engine ON leaves it waiting; the first throttle input then switches the engine back off | `ImmersionState.ToggleIgnition` raises it too, like the key |

A build against 0.35 does not run on 0.34.6: the countermeasure and kill-verb signatures differ.

## The 3D HUD

`HUDModeManager` defaults to `Physical3D` and nothing in the game switches it back, so the canvas HUD
is hidden for good. NOXMFD's HUD features target the 3D HUD only.

### How the game draws it

- `PhysicalHUDRoot` places two planes in front of the camera every `LateUpdate`: the **HUD**, aligned
  with the cockpit, and the **HMD** (visor), aligned with the head. An overlay camera draws layer 9
  ("HUD") into its own texture, which is composited over the frame.
- The planes' distance follows the FOV (100 units at 50°), so one unit is always the same share of the
  screen: 93 units are the full height, 1 unit is about 11.6 px at 1080p.
- Unit markers are not objects. `PhysicalHUDMarkerManager` draws them all in one GPU call and exposes
  each on-screen one's position and size through `TryGetMarker`.
- The readouts are `PhysicalHUDApp` children of a per-aircraft prefab. Their positions are nearly the
  same on all 15 aircraft. Some "dock": they glide onto the visor when the pilot looks away from the
  nose, using positions cached at spawn.
- Cockpit-fixed text uses a material the cockpit can mask; visor text uses one that always draws.
- The canvas still hosts the weapon panel, kill feed, minimap, objective overlay and NOXMFD's TGP cue.

### What each feature does

| Feature | On the 3D HUD |
|---|---|
| Waypoint cue | "V" bug and readout beside `CompassTape`. Separators are ASCII: the HUD font has no middle dot |
| Time to impact | One line under `PhysicalAltitudeGauge.radarAltDisplay`, inside the gauge, so it docks with it |
| Focus mark, squad marks | Text on the visor plane at the corners of the unit's native marker. The member mark is `^`, because the font has no `⌃` |
| Declutter: FLIGHT | Hides the visor heading/attitude panel and stops the readouts docking, so looking away shows a clean visor. The readouts around the nose stay |
| Declutter: WEAPONS | Hides the canvas panel or the two 3D apps, whichever the game's HUD Weapons setting uses. Turning FLIGHT off also stops the 3D ones docking |
| Compact HUD | Moves the same blocks to the same angles. The game's ladder is already true scale, so NOXMFD no longer touches it |
| Power off | Also switches the overlay camera off, after `PhysicalHUDRoot` turns it on |
| TGP cue, FEED, MINIMAP | Unchanged; still on the canvas |

`PhysicalHudOverlay.cs` holds the shared parts: creating text and finding a marker's corner.

Compact HUD has to share its transforms with two pieces of game code. It does nothing while the boot
animation plays, and nothing while a readout is docked; after each move it calls the app manager's
private `RebuildDockableApps` so docking starts from the new positions.

## In-game checks

Confirmed in a single-player flight: the web pages load and show correct data, the map image is served,
the GEAR, GUNS and NVG tiles follow their toggles, and the 3D HUD looks clean overall. Still open:

- The selected countermeasure shows on the WPN page.
- Keybinds work; flares and jammer fire while held and stop on release.
- A kill appears in the AKF feed with the right verb.
- EW maximum matches the cockpit on an airframe with a capacitor pod.
- `EngineOnOnStart = false`, landed spawn: engine stays off, and throttle or the engine key starts it.
  Repeat as a client on someone else's server.
- Landed cockpit spawn, Engine ON bind and the AVN engine button: the engine starts, the boot sequence
  plays, and moving the throttle afterwards leaves the engine running. After the boot sequence and on
  an air spawn, Engine ON/OFF is a plain toggle.
- TGP feed (Native and High), full-screen TGP and the internal MFD render.
- HOTAS binds still point at the right devices and buttons.
- Squad and network features with a second player: squad join, chat, target marks, callsigns, TD.

3D HUD, specific cases not checked one by one:

- Waypoint cue: the bug sits on the tape's top edge at the waypoint's bearing and turns sideways at the
  ends; the readout clears the clock to its right.
- Lock a target and fire: the TTI line appears under the radar altitude, with its row spacing, and
  follows it onto the visor when looking away.
- Focus "+" and squad "*" / "^" sit on the marker's corners, stay with it while turning and zooming, and
  don't trail it.
- FLIGHT hidden: look 90° to the side and no heading, speed or altitude follows; looking forward is
  unchanged. Shown again: they come back.
- WEAPONS hidden and shown again, with the game's HUD Weapons setting on each of its positions. From
  0.35.2, repeat on an aircraft without a Tac Screen with the setting that turns the corner panel off:
  the game then draws the two 3D apps.
- MINIMAP hidden: the incoming missile list keeps its place. From 0.35.2 the game positions it from the
  minimap's anchor.
- Compact HUD: matches the tuned layout on the Revoker; survives zoom, looking away and back, a respawn
  and the boot animation. Toggle it off while looking to the side: it restores on looking forward.
- Power off hides the whole HUD with no flicker, and Power on brings it back.
- TGP cue still shows in full-screen manual TGP.
