# Extension API

## Status

**Built and available as API version 8.** A separate BepInEx plugin can register an MFD page,
publish telemetry, receive commands on the Unity main thread, appear under the EXT navigation hub,
provide an MJPEG feed, override MAP's unit icon colors (by faction, by type, or by one specific
unit instance), drive a shared MAP highlight, read and step the active WPT route, read the faction's
NOXMFD pilots and its own squad standing, and message other players' copies of itself
(docs/extension-messaging.md) — all without changing NOXMFD source.

The concrete example is
[NOXMFD-Extension-Remote-Control-Missile-Camera-POC](https://github.com/roke77/NOXMFD-Extension-Remote-Control-Missile-Camera-POC),
which converts the MissileCamera remote-control page proposed in
[PR #45](https://github.com/roke77/NOXMFD/pull/45) into a separate plugin that references a built
`NOXMFD.dll`. The example validates registration, navigation, page serving, and its no-camera-plugin
placeholder. Its live camera integration still requires the corresponding camera plugins and is
tracked by that extension rather than this repository.

NOXMFD does not contain integration-specific bridge classes. Extensions depend on NOXMFD and call
the public `NOXMFD.Api` surface directly.

## Dependency and lifecycle

An extension references a built `NOXMFD.dll` and declares NOXMFD as a BepInEx dependency:

```csharp
[BepInDependency("com.roque.NOXMFD", MinimumVersion = "<required NOXMFD version>")]
```

The extension normally calls `Api.RegisterExtension` from its `Awake()` method and
`Api.UnregisterExtension` during teardown. Use a stable, URL-safe id because it becomes part of the
page, command, feed, telemetry, and navigation contracts.

Threading requirements differ by callback:

- Registration, unregistration, and ordinary publishing normally run on the Unity main thread.
- The asset resolver runs on an HTTP worker and must not touch Unity or other main-thread-only game
  state.
- The command handler always runs on the Unity main thread after its request has been validated and
  queued.

`Api.ApiVersion` is currently `8`. Breaking public-API changes require incrementing it. Runtime
compatibility is informational; BepInEx's `MinimumVersion` is the load-time enforcement mechanism.

## 1. Page and asset serving

```csharp
bool registered = Api.RegisterExtension(
    id,
    label,
    ResolveAsset,
    HandleCommand);
```

`RegisterExtension` returns `false` for an empty id, a null resolver, or an already registered id.
An empty label falls back to the id.

The resolver receives paths relative to the extension root:

- `""` serves `GET /ext/<id>` and normally returns the page HTML.
- A non-empty path serves `GET /ext/<id>/<relative-path>`.
- `null` produces a 404.

`ExtensionEndpoint` infers the content type from the path through the same mapping used by built-in
assets. Responses are same-origin, so extension pages can reuse resources such as
`/assets/shared/theme.css` and `/assets/shared/font.css`.

`GET /ext-manifest` returns registered entries sorted by id:

```json
[{"id":"example","label":"EXAMPLE"}]
```

## 2. Telemetry publishing

`Api.PublishSlice(id, json)` stores the latest JSON value for an id. `TelemetryJson` inserts the
current values into the normal telemetry frame:

```json
{"ext":{"example":{"value":42}}}
```

The no-aircraft ping (`TelemetryJson.Ping`) carries the same `ext` object, so an extension whose
state is independent of the game (SRS) stays live at the main menu and on the spawn screen. Pages
read it from `TelemetrySource`'s `onNoMission(didEnd, ping)`; the shells' `ext` forward stays
frame-only, so pages that use it see no change outside a mission.

The browser telemetry service emits this as `ext_<id>`. Both shells forward the active extension's
slice into its iframe using the stable page-facing message:

```js
{ mfd: true, type: 'ext', data: payload }
```

Published JSON must be a complete JSON value. NOXMFD validates syntax at publication time; invalid
payloads are rejected, the last valid value remains live, and the plugin logs one warning for that
extension slice or event name.

`Api.PublishEvent(eventName, json)` stores a latest-value, change-gated SSE event. `SseHub` sends it
as `event: ext-<eventName>`. The server side exists, but the shells do not automatically subscribe
to runtime-discovered event names. An extension that needs this channel must currently arrange its
own browser listener; use `PublishSlice` for the portable default.

## 3. Commands

If registration includes a command handler, the page can send:

```text
POST /ext/<id>/command
Content-Type: application/json
```

`CommandEndpoint` requires POST and a JSON content type, limits the body to 16 KiB, and queues at
most 64 pending extension commands. It returns an accepted response only after enqueueing succeeds.
`MissionLifecycle.Update()` drains the queue every frame, including at the main menu, and invokes
the registered handler with the raw JSON string on the Unity main thread. Handler exceptions are
logged without stopping the queue.

Extension commands deliberately do not use NOXMFD's internal `CommandEnvelope`; each extension owns
and parses its command schema.

## 4. Navigation

Both layouts contain a built-in EXT hub. At startup, `ext-nav.js` fetches `/ext-manifest`, appends
one navigation item per registered extension, and records each id as a runtime page destination.
The classic and F-35 shells resolve those destinations through `/ext/<id>` fallbacks rather than
static per-extension page tables.

EXT always opens the hub first. Selecting an installed extension opens its registered page. An
extension page currently has a MAIN return item; switching directly between extensions requires a
trip through MAIN and EXT.

The merge and layout behavior is covered by `ext-nav.test.js`, `nav-model.test.js`,
`layout-coverage.test.js`, and `split-slots.test.js`.

## 5. MJPEG feed

An extension can publish a continuous JPEG stream:

```csharp
if (Api.WantsMjpegFrames(id))
    Api.PushMjpegFrame(id, jpgBytes);
```

`GET /ext/<id>/feed.mjpg` serves the latest frames as
`multipart/x-mixed-replace`. `WantsMjpegFrames` reports whether at least one client is subscribed,
allowing the producer to skip capture and encoding work while unused. `ClearMjpegFrame` removes the
current frame.

The registry keeps independent frame, sequence, lock, and subscriber state for each id. The HTTP
handler polls for a changed frame every 30 ms; the extension controls the actual publish cadence.

## 6. Icon color overrides

An extension can recolor MAP's unit icons without owning MAP's rendering itself — the intended
use is a bridge to a third-party mod that already recolors the game's own native HUD/map icons
(docs/vanilla-icons-plus-extension.md is the worked example, VanillaIconsPLUS):

```csharp
Api.SetFactionColorOverride(string? friendlyHex, string? enemyHex, string? neutralHex);
Api.ClearFactionColorOverride();
Api.SetUnitTypeColorOverride(string unitType, string hex, int? factionFilter = null);
Api.ClearUnitTypeColorOverride(string unitType);
Api.SetUnitColorOverride(uint id, string hex);
Api.ClearUnitColorOverride(uint id);
```

`SetFactionColorOverride` supersedes NOXMFD's own once-per-session read of the game's HUD faction
colors — any hex left `null` falls back to that read, and any override can be replaced or cleared
at any time; there is no polling, the next telemetry frame carries the new value.
`SetUnitTypeColorOverride` colors one unit type regardless of (or, with `factionFilter` set to `0`
neutral / `1` friendly / `2` enemy, restricted to) its faction — `unitType` is the same key a
contact's `t` telemetry field and the `/icon?type=` lookup already use, so no separate
classification step is needed. Colors must use `#RRGGBB` or `#RRGGBBAA`; invalid colors, blank
unit types, and faction filters outside `0`–`2` are logged and rejected without replacing the live
override — this validation is `ApiVersion` 3+ (see below); an extension pinning `MinimumVersion`
below that could previously pass any non-empty string, which the browser applied to a canvas
`fillStyle`/`shadowColor` unvalidated.

`SetUnitColorOverride` (`ApiVersion` 4+, docs/atc-extension-support.md item 2) colors one specific
unit **instance**, keyed by the same id a contact's `id` telemetry field already carries — unlike
the two overrides above, MAP does not fold this into the icon's own fill color: it draws a ring
around the icon instead (`map.js`'s `drawStatusRing`), so the unit's normal faction/type
identification stays visible underneath. There is no faction-filter parameter; an id already names
one specific unit. Same hex validation and rejection behavior as the other two.

All three channels ship to the browser inside the existing telemetry frame's `colors` object
(`{"f","e","n","types","ids"}`), each addition additive to the prior shape.

## 7. A shared MAP highlight

```csharp
Api.SetSelectedUnit(uint id);
```

`ApiVersion` 5+ (docs/atc-extension-support.md item 3). Sets `SharedSelection.Id`, carried in the
frame as a new top-level `selectedUnitId` field (alongside the existing `focusedTargetId`,
`TelemetryJson.cs`) — `map.js` reads it every frame and draws a dashed highlight ring around that
contact when it's on screen, keeping it until changed or cleared with `id = 0`.

Deliberately its own concept, not layered onto `TargetFocus`/`focusedTargetId`: those track a real
weapon lock (`weaponManager.GetTargetList()`), and MAP's own click-to-select (`map.js`'s
`selectAt`) issues an actual `target.select` command in-game. `SetSelectedUnit` never touches
either — it only draws a highlight, so it can't have an in-game side effect. One direction only:
an extension can tell MAP what to highlight, but there's no way (yet) for an extension to learn
what a pilot clicked on MAP themselves — see "Known limitations."

```csharp
Api.SetSelectedUnitTrack(bool on);
```

`ApiVersion` 6+ (the item 3 follow-on). Sets `SharedSelection.Track`, carried in the frame as
`selectedUnitTrack` alongside `selectedUnitId` — while `true`, `map.js` re-centers each frame on
the current `selectedUnitId` (dropping its own player-follow/FLW mode the same way pressing the
FLW key would) instead of only drawing the highlight ring. `false` just stops the re-centering; it
does not restore FLW. Meaningless while `selectedUnitId` is `0` — MAP simply finds no matching
contact and leaves the view alone. Built for the ATC extension's TRACK ON MAP checkbox (a
controller keeping MAP centered on whichever aircraft they're currently handling), but generic to
any extension.

```csharp
Api.LocateOnMap(uint id);
```

`ApiVersion` 8+. `SetSelectedUnit(id)` plus a one-shot re-center: `SharedSelection.Center` bumps a
count carried in the frame as `selectedUnitCenter`, and `map.js` centers on `selectedUnitId` once
per change of that count — dropping FLW, and zooming to MAP's default zoom first when at full
extent (where there's nothing to pan). The first frame MAP sees only records the count, so opening
MAP later doesn't jump to an old request; a unit with no live contact on the next draw gets the
ring but no re-center. A count rather than a flag, so the same unit can be located twice and MAP
never has to acknowledge anything. Built for the TAC extension's LOCATE.

## 8. WPT navigation

```csharp
NavRoute? Api.GetActiveRoute();
NavPoint? Api.GetActiveSteerPoint();
int Api.RouteRevision { get; }
bool Api.SetActiveRouteNextIndex(int index);
```

`ApiVersion` 7+ (issue #86, coupling an autopilot mod to NOXMFD's route). `RouteStore` stays the
single source of truth for the navigation library and the only proximity authority; an extension
reads copies and steps progress through the same path WPT's per-waypoint reset uses.

- `GetActiveRoute` returns a detached `NavRoute` (`Id`, `Name`, `NextIndex`, `NavPoint[] Points`)
  or `null` when no route is active. `NextIndex` is a count of completed waypoints, so
  `Points[NextIndex]` is the current target and `NextIndex == Points.Length` means complete.
- `GetActiveSteerPoint` returns the selected standalone steer point, or `null`. It applies only
  when no route is active: an active route owns navigation even when complete, the same priority
  the HUD waypoint cue uses.
- `NavPoint` carries `Id`, `Name`, `X`, `Z` in global coordinates (`GlobalPosition().x/z`), with no
  altitude.
- `RouteRevision` changes on every library or selection change, including the 1 Hz proximity
  advance, so an extension polls it in `Update()` and re-reads only when it moves.
- `SetActiveRouteNextIndex` clamps to `0..Points.Length` and returns `false` when no route is
  active. It is the hook for direct-to, looping, and keeping another mod's own waypoint
  sequencing in step with `RouteStore`.

All four are main-thread only, like the store's mutators: call them from `Update()` or a command
handler, never from the asset resolver.

### Faction, squad and messaging

```csharp
ulong Api.LocalSteamId { get; }
IReadOnlyList<FactionPilot> Api.GetFactionPilots();
LocalSquad Api.GetLocalSquad();
bool Api.SetMessageHandler(string id, Api.MessageHandler? handler);
bool Api.SendMessage(string id, ulong to, string payload);
bool Api.SelectTarget(uint unitId);
```

`ApiVersion` 8+ (docs/extension-messaging.md, asked for by the TAC extension). The roster and squad
reads are views over `PlayerRoster`, `Presence` and the faction identity table; messages ride the
squadron transport under the wire type `ext.<id>`, capped at 4096 UTF-8 bytes, sent only to peers
known to run NOXMFD and delivered to the same extension id's handler on the main thread.
`SelectTarget` runs MAP's own `target.select` path (`CommandDispatcher.SelectById`), detection gate
and TGT filters included. All six are main-thread only.

## Known limitations

Bezel keys for extension pages, a page-visibility signal, ping-slice and event forwarding, and a
page client helper are planned in [extension-page-kit.md](extension-page-kit.md).

- The generic browser side does not subscribe to names published through `Api.PublishEvent`.
- Mission-end `_emitEmpties()` cannot emit id-specific clears because the telemetry service does not
  own the runtime extension manifest. An extension page should also derive mission availability from
  normal frame state when stale data matters.
- Published telemetry and SSE strings are syntax-validated by NOXMFD before they are retained.
- Extension ids are not normalized or escaped for use as route segments; extensions must choose
  stable URL-safe ids.
- The API does not provide a generic browser command helper. An extension posts to its own endpoint
  directly because the built-in `send-command.js` targets NOXMFD's internal `/command` envelope.
- `SetSelectedUnit` (surface 7) is one-way only. No API tells an extension what a pilot clicked on
  MAP — that click is a `target.select` weapons command, not a generic selection broadcast, and
  there's no extension-facing echo of it beyond the normal `tg`/`focusedTargetId` fields.

## Implementation map

- `src/plugin/Extensions/Api.cs` — public API contract.
- `src/plugin/Extensions/ExtensionRegistry.cs` — registrations, telemetry values, MJPEG state, and command
  queue.
- `src/plugin/Http/ExtensionEndpoint.cs` — manifest, extension assets, commands, and MJPEG routing.
- `src/plugin/Http/CommandEndpoint.cs` — request validation and bounded command-body handling.
- `src/plugin/Http/SseHub.cs` and `src/plugin/Telemetry/TelemetryJson.cs` — extension event and slice
  serialization.
- `src/web/shell/shared/ext-nav.js` and `src/web/pages/ext/ext.html` — runtime discovery and EXT hub.
- `src/web/services/telemetry-source.js` plus the classic and F-35 shells — extension telemetry
  forwarding.
- `src/plugin/Extensions/IconColorRegistry.cs` — faction and per-unit-type color override storage.
- `src/web/pages/map/map.js` — consumes `colors.types` alongside the existing `colors.f/e/n`.
- `src/plugin/Stores/RouteStore.cs` — `NavRoute`/`NavPoint` snapshots and `Revision` behind the WPT
  navigation reads.
