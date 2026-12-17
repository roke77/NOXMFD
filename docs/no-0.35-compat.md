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

A build against 0.35 does not run on 0.34.6: the countermeasure and kill-verb signatures differ.

## Open: the 3D HUD

`HUDModeManager` defaults to `Physical3D`, which hides the canvas HUD these features draw on or move.
From reading the game's code, not yet confirmed in game:

- Waypoint cue, time-to-impact cue, focus mark, squad target marks: not visible.
- Compact layout, per-readout declutter, HUD power-off: no effect on the 3D HUD.
- TGP cue, kill-feed and minimap declutter: expected to still work.

Open question: port these to the 3D HUD, or force `HUDMode.LegacyCanvas` as a stopgap.

## In-game checks

- Every MFD page updates, and the selected countermeasure shows on the WPN page.
- Keybinds work; flares and jammer fire while held and stop on release.
- A kill appears in the AKF feed with the right verb.
- The NVG tile follows the NVG toggle.
- EW maximum matches the cockpit on an airframe with a capacitor pod.
- `EngineOnOnStart = false`, landed spawn: engine stays off, and throttle or the engine key starts it.
  Repeat as a client on someone else's server.
- TGP feed (Native and High), full-screen TGP and the internal MFD render.
- HOTAS binds still point at the right devices and buttons.
