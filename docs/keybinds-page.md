# Extended Keybinds page (/keybinds)

An MFD page for binding the mod's *extended keybinds*: cockpit functions the game has no native
keybind for. It is the only keybind UI — the F1 (ConfigurationManager) menu shows none of these
entries. The binds are kept in input layers ([input-layers.md](input-layers.md)); the `.cfg` entries
are read once, to create the first one.

Reached from **KEY** on MAIN in both layouts. It is a frame-hosted page exactly like HUD — it
requests the shell's cached configuration, receives later changes through the shell's SSE relay, and
POSTs its own `keybind.*` commands. It is reached through `FRAME_PAGES`/`PAGE_URL`/`SPLIT_SLOTS` in the bezel,
`F35_PAGES` in the F-35, with a MAIN back-key from `NAV.keys` in both. So it renders in the classic
`#page-frame` (and as a split pane), and in an F-35 portal, without leaving the shell. `KEY` lives
in `BEZEL_EXTRAS.main` / the F-35's `MAIN_EXTRAS` since `NAV`'s six items don't cover it.

Opening `/keybinds` directly (typed, bookmarked) still serves the same page standalone; there it
shows a `< MAIN` link back to `/` (the sticky-layout head guard resolves that to whichever shell is
current). Embedded in a shell the link is redundant with the shell's own MAIN key, so `keybinds.js`
removes it when `window.parent !== window`.

The page is a header (back link, title, `bound / total` count), a section rail and one scrolling
column. The rail has a link per group and section, with bound counts; a toggle at its top collapses
it to a strip of group numbers (a 200ms linear width ease). The toggle's choice is saved in
`localStorage` (`noxmfd.keybinds.railCollapsed`) and restored on every load; with nothing saved the
rail starts collapsed when the pane is 1152px wide or less and follows the width. A search box fixed above the column filters the binds (it matches function
name, description and the bound key/button). The button beside it listens for a key or joystick
button and filters to exactly the binds using it: the key is read in the browser, the joystick
button by the plugin's search probe (`keybind.arm-joy` with the reserved id `__search__`), which
publishes it as `lastPress` in `/keybinds-config` instead of writing it into a bind. The column holds the binds in six
numbered groups in flight order: 01 Systems, 02 Combat, 03 Sensors, 04 Display Control, 05 Navigation, 06 MFD Setup. The groups are one
table (one row per function) under a single header that stays at the top while they scroll; a section header inside it can carry a note for behaviour shared by
its binds (WEAPONS uses it for how the cycle keys work). `GROUPS` in `keybinds-groups.js` maps the
registry's sections (and a few bind ids, for the Power/Engine/Radar, Master Arm and combat-mode
pairs) onto those groups; a bind it doesn't claim lands in a trailing OTHER group. Axis rows show `AXIS ONLY` in the keyboard column and the axis cell with an
`INV` toggle in the device columns; key-only rows show `KEYBOARD ONLY` there.

| column | content |
|---|---|
| **Function** | the function name with a one-line description beneath it |
| **Keyboard** | current key; click to capture, `Esc` cancels, `×` clears |
| **One per device** | that device's button as `B<button>`; click to arm capture on that device only, `×` clears |

Every known device has a column, connected or not. The table scrolls sideways; the function, keyboard
and first device columns are sticky. A header's menu renames, fills, hides or resets its device.

## The binds

| Function | Behaviour | Driven |
|---|---|---|
| Flares | select + deploy IR flares; hold to keep popping | held |
| Jammer | select + activate the radar jammer; HOLD to jam | held |
| Jamming Pod | select + activate a weapon-mounted ECM pod (e.g. the Medusa's); HOLD to keep jamming — see below | held |
| Gear Up / Gear Down | dedicated raise/lower (stock bind is a toggle); no-op if already there, mid-transition, or on the ground | edge |
| Cycle Guns / Missiles / Bombs / Cargo / JATO | select within the class — see below | edge |
| Deploy Cargo | two-stage like the fire keys, but one release per press — see below | edge |
| Fire JATO | two-stage like the fire keys; one press fires every rocket of the type — see below | edge |
| Gun Trigger / Weapon Release | two-stage class fire keys — see below | held |
| Master Arm ON / OFF, Radar ON / OFF, Engine ON / OFF | plain dedicated pairs — see below | edge |
| A/A / A/G | restrict Cycle Missile to one class; hold either to reset to ALL — see below | held (tap/hold) |

### Weapon selectors (WeaponSelectors.cs)

Alongside the game's single active-weapon selection, the mod remembers a **gun** choice, a
**missile-or-bomb** choice, a **jamming pod** choice, a **cargo** choice, and a **JATO** choice
("soft selections", pointing at the same aggregated loadout entries the WPN page lists).
Classification uses the game's public `WeaponInfo` flags: `gun`; `bomb`/`glideBomb`; missiles are
the `missile` flag plus flagless launched ordnance (rockets carry no flag); `jammer` is a
weapon-mounted ECM pod (e.g. the Medusa's Radar Jamming Pod — distinct from the airframe
`RadarJammer` countermeasure behind the "Jammer" keybind above); `cargo`/`troops`/`sling`, or any
item on the shared cargo-mount station (`WeaponStation.Cargo`), is cargo — checked first, since
that station's `WeaponInfo` becomes whichever item is next in the bay; `jato` is the booster
rockets (JATO Rockets for takeoff, JAL Rockets for landing), which set no other class flag. The
jamming pod has no cycle key — same two-stage switch-then-fire model as Gun Trigger/Weapon
Release, just one soft selection and no need to advance through a list.

- **Cycle keys select.** With the active weapon in the key's class, each press advances to
  the next entry and makes it active; from another class, the first press recalls the
  class's remembered weapon (or its first) and activates it, and the next press cycles.
  Cycling skips depleted entries; a fully depleted class makes the key a no-op.
- **Fire keys are two-stage across classes.** When the active weapon isn't the key's class,
  a press only *switches* to the class's weapon — bringing up the right reticle — and that
  same hold never fires; release and press again to fire. In-class, hold to keep firing
  (`WeaponManager.Fire()` per frame; the game's `Ready()` rate-limits, so it feels like the
  stock trigger, guns-linked included).
- **Deploy Cargo is edge-driven.** Same switch-then-release as the fire keys, but one action per
  press: one vehicle/container, one troop deployment, or one sling hook step
  (deploy → release → retract). Holding never repeats, so a hold can't empty the bay.
- **Fire JATO is edge-driven.** `WeaponManager.Fire()` ignites every rocket on the active JATO
  station at once. JATO is outside the missile bucket: Cycle Missiles, Weapon Release and the
  A/A / A/G modes never touch it. Master Arm OFF blocks it, like every `WeaponManager.Fire()` call.
- **Selectors follow the pilot.** Selecting a weapon by any means (stock cycle, WPN page
  tap) snaps the matching selector to it, so the fire keys always commit the most recent
  choice. Stale names after an aircraft change fall back to the first of the class.
- **WPN page display:** both soft selections show as a stroked outline around the entry
  label (red when empty), suppressed when the entry is the actively selected weapon — the
  filled box already says it. A selection change also pages the WPN view (bezel and F-35)
  to the page holding it.

### Immersion options (docs/radar-master-arms.md)

The immersion settings are on the SET page ([settings-page.md](settings-page.md)), and their binds
are spread across the groups above (Power/Engine/Radar and Master Arm in 01 Systems, A/A and A/G in
02 Combat) — see [docs/radar-master-arms.md](radar-master-arms.md) for the full design and known
limitations (e.g. the dedicated-server gap for Engine).

- **Master Arm ON / OFF, Radar ON / OFF, Engine ON / OFF** — plain dedicated pairs, no tap/hold
  (the game already has its own single-toggle bind for Radar/Engine). Master Arm OFF blocks all
  gun/missile/bomb fire, including the stock trigger.
- **A/A / A/G** — restrict Cycle Missile to air-to-air or air-to-ground missiles only; A/A also
  disables Cycle Bombs. Hold either to reset to ALL (unrestricted) — there's no dedicated ALL bind,
  since holding already gets there.
- **WPN page:** always shows **ARM**/**SAFE** (Master Arm) and **A/A**/**A/G** (combat mode)
  controls, independent of these keybinds — no dedicated ALL control there either, same reasoning.
  Master Arm OFF also draws a full-screen X with a SAFE label over the WPN page.

## Capture

Capture is split by source, because each side can only see its own input:

- **Keyboard is captured in the browser** — while you're on the page, keyboard focus is on
  the browser and the game never sees the key. The `KeyboardEvent.code` maps to a Unity
  `KeyCode` name (letters/digits/F-keys/numpad mechanically, the rest via a small table in
  `keybinds-keymap.js`); unmappable keys flash UNSUPPORTED. Mouse buttons are not capturable — a
  click is how the page is driven.
- **Modifier chords** — a key name may carry Ctrl/Alt/Shift, stored as
  `LeftControl+LeftAlt+LeftShift+<key>` (fixed order, only the modifiers held, always the `Left*`
  name). `KeybindsKeymap.captureStep` runs on keydown and keyup: modifiers alone keep the cell
  listening (`ALT+…`), the next key finishes the chord, and releasing a modifier first binds that
  modifier alone. The plugin checks the chord's shape (`KeyChord.TrySplit`, pure and unit-tested in
  `KeyChordTests.cs`), parses it into a `KeyboardShortcut` with modifiers
  (`Keybinds.TryParseChord`), and serves it back in the same form (`Keybinds.KeyName` →
  `KeyChord.Join`). Either side
  of a modifier satisfies it, in game (`ModifiersHeld`) and in the browser, which only sees
  `ctrlKey`/`altKey`/`shiftKey`.
- **Most specific wins** — a bind on `1` doesn't fire on Alt+1 when another bind claims Alt+1
  (`Keybinds.Shadowed` in game; `KeybindsKeymap.eventKeys` tries the chord before the bare key in
  the browser). With nothing claiming the chord, the bare key still fires with a modifier held, so
  a modifier held for flight never blocks a gameplay key. The layout shortcuts
  (`LayoutKeybinds.match`) skip that fallback while Ctrl/Alt are held, so a bare `S` bind doesn't
  fire on the browser's own Ctrl+S.
- **Silent while typing** — keyboard/mouse binds don't fire while the in-game chat box is open
  (`CursorFlags.Chat`) or a text field has focus (`InputFieldChecker.InsideInputField`), checked
  in `Keybinds.Typing`. The game disables only its own keyboard/mouse Rewired maps during chat, so
  HOTAS buttons stay live here too.
- **Joystick is captured by the plugin** (`Keybinds.ArmJoyCapture`) — only Rewired's button
  numbering matches playback (a browser Gamepad index doesn't line up; XInput, for one, is
  offset). While armed, the plugin overrides `Application.runInBackground` and Rewired's
  `ignoreInputWhenAppNotInFocus` so the stick stays live with the browser focused, and
  restores both on disarm. Buttons already held at arm time are excluded — a latched
  toggle switch (VPC mode selectors etc.) would otherwise be "captured" instantly; flip it
  off and on again while armed to bind it deliberately. The button is
  saved on the device whose column was clicked, in the layer shown, so each controller keeps its own
  ([input-layers.md](input-layers.md)).
- **Unfocused Input is HOTAS-only.** `ignoreInputWhenAppNotInFocus` is global, so with it off
  Rewired would also read the keyboard from the background and fire the game's key binds while
  the pilot types elsewhere. `Keybinds.MuteBackgroundKeyboard` disables the Rewired keyboard
  controller while the game is unfocused (setting on, or a capture armed) and restores its prior
  `enabled` on refocus. It works on the controller, not the maps, so it never fights the game's
  own chat-time map disabling.

## Pressed highlight

A press turns its cell and the function's name amber for a second, then they fade. Only the press counts:
a HOTAS switch can stay on for good, and its cell would stay amber with it. Each cell with a value
carries a `data-src` (`key:<key name>`, `<device id>:B<button>` or `<device id>:A<axis>`), and a press is a string in the same form.

- **Keys** come from the page's own `keydown`, and from the shell's document when the page is embedded,
  because the focus often stays there. A chord's cell takes the press from the bare key's, as in game.
- **Joystick buttons**, and the bound keys while the game has focus, come from the plugin.
  `Keybinds.TrackPresses` reads them each frame into `PressedInputs`, but only within a second of the
  last `GET /keybinds-pressed`, so a closed KEY page costs nothing. The page asks every 100 ms and stops
  while hidden.
- **Axes** come from the plugin the same way. One counts as pressed when it has moved by 0.05 on
  Rewired's -1 to 1 scale, and for a second after that with every 0.01, so its cell stays lit while it
  moves, ends on the value it stopped at, and a throttle at rest stays dark wherever it is. Where
  it was is forgotten while no page asks or Rewired ignores the joysticks, and its first three frames
  after that only set the starting point.
- **The axis bar.** Each axis press carries its value, before `INV`, in the answer's `"ax"` object. The
  cell shows it as a bar and a percentage after `INV`: from the middle for Cursor Horizontal/Vertical,
  from the left end for Cursor Zoom Axis, whose position is the zoom level. The function decides which,
  because Rewired reports sliders and sticks on the same scale. The page asks every 50 ms while an axis
  moves, and CSS moves the bar between answers. A pane 860px wide or less shows the bar without the number.
- **The answer** is `{"seq":N,"on":{"<press>":n}}`: the presses of the last second, each with its own
  number, and the latest number. The page shows the ones above the last `seq` it saw, so each shows once;
  the first answer only gives it that number. `"deaf":true` means Rewired is ignoring the joysticks
  because the game is unfocused with **UNFOCUSED INPUT** off.
- The page scrolls to a new press only when none of its cells is in view, and not during a capture, a
  prompt or an open menu. Keys typed in the search box are no presses.
- In the harness, `GET /__pressed?on=p1:B4,p2:A3=0.42,key:G` presses those once; `&deaf=1` adds that state.

To check in game: a button on each device lights its own column with the browser focused, a switch
left on lights only when it is switched on, a bound axis shows a bar that follows it while it moves
and not when the game gets the focus back, a key pressed with the game focused shows on another device's
browser, and the note appears with **UNFOCUSED INPUT** off.

## Remote keybind listener

The opt-in **REMOTE KEYBINDS** setting is on the SET page ([settings-page.md](settings-page.md)). It
is deliberately per browser: `remote-keybinds.js` stores it in `localStorage` under
`noxmfd.remoteKeybinds.enabled`, and the browser's other documents hear the change from the `storage`
event. KEY reads it to show the input layer this browser uses.

`src/web/services/remote-keybinds.js` owns one top-level bootstrap fetch, builds keyboard maps from
the same configured bind ids, and distributes the snapshot to every loaded document. Later changes
arrive once over SSE and follow the same distribution path. When enabled, each focused document
translates keydown/keyup into `/command` posts.
Ordinary edge actions use fixed id -> command mappings. Cursor and fire actions use explicit
held-state commands instead: `cursor.set` / `cursor.select` and `fire.set`, with short server-side
expiry so a closed tab or lost keyup cannot leave an input stuck on.

`/keybinds-config` also reports `remoteKeybindsSamePc`, computed from the request's remote address
against loopback and local interface addresses. The SET page shows a warning when true because the
game PC already polls the physical keyboard/HOTAS locally; enabling the browser listener on that
same machine can send the same keypress twice.

## Export and import

Moves an input layer between installs and PCs (a WSO bringing their binds to the game PC) and
backs one up. **EXPORT** is a plain download of `GET /keybinds-export?layer=<id>` (`Keybinds.Export`,
format in `KeybindFile.cs`, version 2): the layer's name, every bind id with its keyboard key, and every
device's binds. **IMPORT** reads a picked file in the page, pre-checks it (`keybinds-file.js`: format,
version, the 16 KB command limit, how many ids this version knows) and asks whether to load it as a new
layer or over the one shown. It then sends `keybind.import`. `Keybinds.Import` is all or nothing: a bad
file or an unknown key name refuses it before any value changes. Otherwise each listed bind gets exactly
the file's key and unlisted binds keep theirs. The devices follow as `inputdevice.import` commands, as
many in each as the command limit allows; each replaces that device's binds in the layer. A version 1 file
carries one joystick source per bind instead, which `InputLayerStore.Import` puts on the devices it names.

The import does not apply the Layout Preset duplicate rule (`KeybindConflict`): a file exported
from a valid setup can't break it, and a hand-edited one only makes two binds share a key.

A remote browser can use its own layer (the WSO keeping their keys while the pilot keeps the game's):
[input-layers.md](input-layers.md).

## Plumbing

- `GET /keybinds-config` — the bind registry (id, section title, label, description,
  current key, and `joy` / `axis`: one entry per device that has it, all from the layer the game uses),
  that layer's id (`layer`) and every layer with its binds (`layers`), the known devices (`devices`) and the
  connected ones not known yet (`newDevices`), the per-section `notes`, which bind is armed for capture and
  on which device (`capturingDevice`), and `remoteKeybindsSamePc` for the remote-listener warning
  ([input-layers.md](input-layers.md)). A standalone page makes one bootstrap
  request; an embedded page asks its shell for the SSE cache. `SseHub` emits a version-gated
  `keybinds-config` event after any bind,
  capture-state, or immersion-setting change. While joystick/axis capture is armed, the KEY page
  also runs a temporary 600 ms fallback so a standalone page can observe the result.
  Section display titles and notes come from `Keybinds.SectionTitle`/`SectionNote` — the
  `.cfg` section names underneath are persistence identity and never change.
- **Clashes.** The page sends `keybind.set-key` and `keybind.arm-joy` with `on: true`, which asks
  the plugin to check whether another bind already uses the value. A clash that doesn't involve a
  Layout Preset (those are refused outright) is held in `Keybinds.PendingConflict` instead of being
  applied, and `/keybinds-config` reports it as `conflict` (`bind`, `label`, `kind`, `key` or
  `button`, `with`: the labels already using it). The page shows a keep both / replace /
  cancel prompt (the shared preset dialog's box and buttons, as the LYT dialogs use) and answers with `keybind.resolve { group }`; a clash nobody answers is dropped after two minutes. Callers that don't send `on` (the LYT
  page's key boxes) keep the old behavior of silently sharing the key.
- `POST /command`: `keybind.set-key { layer, bind, key }` (`""`/`"None"` clears),
  `keybind.arm-joy { layer, bind, group }`, `keybind.cancel-joy`, `keybind.clear-joy { layer, bind, group }`
  (`layer` = a layer id, without it the game's; `group` = a device id, without it any connected device),
  `inputlayer.create` / `.rename` / `.delete` / `.select`, and `inputdevice.rename` / `.hide` / `.reset` /
  `.assign` / `.release` / `.import`. Commands
  drain on the main thread from `MissionLifecycle.Update` (persistent), so the page works
  at the main menu too.
- The registry lives in `Keybinds.cs`: one `BindDef` row per function (config entries,
  edge/held mode, drive action). Adding a keybind is one `Def()` call — the page, the
  JSON and the change notification all pick it up from the registry.
- `tools/serve_web.py` carries a stateful mock of the endpoint and commands (including a
  simulated stick capture), so the whole page is drivable in the harness without the game.
  `GET /__devices?set=normal|all|many|new|asks|none` changes which controllers are connected.
- Every `config.Bind(section, key, KeyboardShortcut.Empty, ...)` in `Keybinds.cs` uses
  `KeyboardShortcut.Empty`, never a bare `new KeyboardShortcut()` — the latter compiles to an
  `initobj`, which Mono doesn't reliably run the struct's static constructor for (the constructor
  that registers its TOML converter with BepInEx's config system). Miss it and every keybind fails
  to bind on that install, silently rendering every section of this page empty (0.36.1's fix; see
  `KeyboardShortcutRegressionTests.cs`). `ConfigBackup.cs` backs up `com.roque.NOXMFD.cfg` (and the
  route/layout/preset JSON files) right before every write, so a corrupted config — this bug, a bad
  BepInEx reinstall, antivirus quarantine — is recoverable from the `.bak` alongside it.

---

# SOI (sensor of interest)

**Initial stage (historical): implemented on the classic layout.** All five binds, the focus ring,
and the cursor landed here. The per-display limitations described in this section are resolved by
the surface-level implementation below.

Borrowed from DCS: one display at a time is the *sensor of interest*, and a fixed set of
HOTAS keys drives whichever display that is. Here a "display" is one MFD instance — a
browser somewhere on the network — and, within it, one pane. Focus moves; the keys don't.
The point is to work a screen you are not touching: a tablet clamped to the rig, a second
monitor, a phone velcroed to the throttle.

Five binds, in the page's own SOI section:

| Bind | Effect |
|---|---|
| `NAV UP` / `NAV DOWN` | move a cursor through the focused display's line-select keys |
| `SELECT` | press the cursored key — the same thing clicking it does |
| `SOI NEXT` / `SOI PREV` | move focus to the next/previous display, wrapping |

They are the only binds that act on the mod rather than on the aeroplane, which is why they are
registered with `DefFree` and run in `Poll()`'s aircraft-free pass — every other bind is skipped
when `GetLocalAircraft` comes back empty, and these have to work at the main menu.

## The instance registry — **built**

Each frontend document opens exactly one `EventSource('/stream')` (`telemetry-source.js` owns
the only one; the shell and every page read it second-hand), and each of those lands in its
own `SseHub.HandleAsync` task that lives as long as the browser stays on the page. One live task
= one instance, so `SseHub` registers on entry and drops the entry in that method's existing
`finally`. `GET /soi-instances` lists them (`conn`, `cid`, `remote`, `upSec`) — a diagnostic,
and the way the registry was proven before anything was wired to it.

A document identifies itself with a **cid** it sends as `/stream?cid=…`: `crypto.randomUUID()`
kept in **`sessionStorage`**. Not `localStorage` — the id has to be the *same* across a reload
(a tablet that refreshes should stay the instance it was, and get its focus back rather than
becoming a stranger) and *different* in a second tab (two displays on one PC are two
instances). `localStorage` is per-origin and gets the second half exactly wrong. Read from the
map-tap iframe, `sessionStorage` resolves to the tab's store, which is the document we mean.
Both hops are guarded: `sessionStorage` throws in some private-mode browsers, and
`randomUUID` needs a secure context, which plain `http://` over the LAN is not — the fallback
id identifies the instance while it is connected but does not survive a reload.

The registry keys on a server-side connection number, not the cid. A duplicated browser tab
copies its `sessionStorage`, and so its cid; keying on that would let the copy evict a live
connection from the list, and let either one's disconnect remove the other.

One constraint this imposes on everything after it: **the frame is shared, deliberately.**
`GetFrameBytes` serializes each snapshot version once and every client writes the same bytes
(docs/performance.md #2). Per-client payloads would throw that away at exactly the moment
there are several clients. So SOI state rides in the *broadcast*: the frame names which
instance is focused, and each client compares that against its own cid. Nothing in the design
needs a private channel.

## What the plugin sends

Deliberately almost nothing. The plugin does not know what a page contains, and shouldn't:

- `soiTarget` — the focused `cid` — **built.** In every frame including the 1 Hz ping, so a
  display is focusable at the main menu. Every client sees it and compares it against its own
  id; the match draws itself as focused, the rest draw normally. It is server state rather than
  snapshot state, so it versions the frame cache separately — otherwise a target moving between
  two identical pings would never ship.
- `soiSeq` + `soiAct` — a counter and the last key pressed (`up`/`down`/`select`) — **built.** A
  client acts when the counter changes and ignores the fields otherwise, which makes the transport
  idempotent: a dropped or duplicated frame can't double-press a key, and the 10 Hz frame rate caps
  the input lag at ~100 ms (1 Hz at the main menu). The first counter a client sees is recorded
  without acting — presses made before it connected are history, not input. Both fields are present
  in every frame from the first, ping included, precisely so that rule can tell "no presses yet"
  from "a press just happened".

**SOI is opt-in.** Focus is empty until the pilot presses a SOI key, and never moves on its own
— so a mouse/touch user who never touches the keys never sees the ring, and the MFD pages stay
uncluttered.

- **A fresh display does not take focus.** Connecting changes nothing; the ring only appears once
  `SOI NEXT`/`PREV` is pressed.
- **`SOI NEXT`/`PREV`** move focus along the registered instances, oldest connection first,
  wrapping at both ends. From empty, either key picks the first (`NEXT`) or last (`PREV`) — that
  press is what activates SOI in the first place.
- **A display dropping only affects focus if it held it**, and then focus *clears* — it never
  jumps to another display, because that would be the ring appearing on a screen the pilot didn't
  pick. The next `SOI NEXT`/`PREV` re-picks from what is left.
- A duplicated tab copies its `sessionStorage`, so two connections can carry one cid. If a twin
  is still connected the display is still there, and focus stays put.

Connects and disconnects each arrive on their own threadpool thread and both can touch the
target, so every change takes one lock. `tools/tests/soi-focus.test.js` models these rules and locks
them.

`POST /command` `soi.next` / `soi.prev` drive focus as well as the binds do, which is how it is
exercised without a controller.

**Focus is per instance, not yet per pane.** Pane count is something only the client knows (a
split has two, full view one), so cycling panes needs the client to report its panes first —
that arrives with the cursor, which is the thing that makes a pane distinguishable anyway.

## What the cursor moves over — **built** (classic)

The bezel already answered this. Every navigable thing in the classic shell is a key carrying a
`data-action`, and `mfdButton(key)` is the single activation entry. So the cursor is an index into
"keys that currently have a `data-action`", left bank then right, and `SELECT` is `mfdButton()` on
the one it stops on. The list is derived on every press, never maintained. No page knows SOI
exists, and every page with keys got it at once: MAIN's menu, WPN's weapon list and paging, MAP's
zoom rocker, LYT. In split mode the keys already carry `data-pane`, so a press lands on the right
pane without SOI knowing panes exist.

The cursor marks the **key**, and its overlay label when it has one. Marking only the label loses
the cursor exactly where it is most useful: WPN's weapon rows are keys with an action whose text is
drawn *inside* the page iframe, so no label exists to mark. Every action key has a key. Two things
rebuild labels without a page change — WPN's per-tick `placeWpnNavLabels` and `renderSplitLabels` —
so both re-apply the mark; the index is clamped rather than reset, so paging keeps the cursor
roughly where it was.

The first `NAV` press only reveals the cursor rather than also moving it: entering from the end the
key came from (`DOWN` → first, `UP` → last), so the first press of a session is predictable.

The flip side: controls that live *inside* a page iframe are invisible to it. TGT's filter
toggles and HUD's category rows are clicked, not keyed, and BDF/PAL are read-only panels — none
of them offer the shell anything but the single MAIN back-label. Fixing that means a page-level
cursor protocol (the shell forwards `up`/`down`/`select` into the iframe and the page decides
what it has), which is a second stage, not this one.

In practice they degrade rather than break: such a page contributes only its MAIN back-key, so a
display sitting on one has a one-item cursor and `SELECT` gets you out of it. That is the right
behaviour to keep even once the gap is closed — dropping focus off a page you can no longer key
your way out of would be worse.

Skipping them entirely, so `SOI NEXT` never lands on one, needs focus to be per *pane* rather than
per display: a display isn't skippable when the pilot may want the pane beside it. That waits on
pane reporting.

## Showing focus — **built** (classic)

> On the `soi-surfaces` branch this ring became per-**surface** (per pane in a split), a
> JS-positioned `#soi-ring` div — see "Planned: surface-level focus" below. The description here is
> the original whole-screen instance ring.

The focused display rings its whole screen in off-white, the way a real MFD says it — DCS
draws a bright box around the display area, and so does this. Unfocused displays draw nothing.

The ring traces the recess exactly: a `::after` on `.screen`, inset by the 6px padding and
sharing the iframes' 3px corner radius, so it lands on the boundary between bezel and glass. No
markup, no layout effect, and `pointer-events: none` so it can never eat a tap. It is drawn
above the overlay, so bezel labels and chips sit inside it rather than over it.

Off-white (`--no-soi`, which defaults to the bezel labels' `--no-label`) rather than the theme's
green: green is what instruments report in, and this is chrome saying where the controls are
pointed — the same distinction the bezel's key labels already make. CFG > UI's SOI section sets its
colour, line style, width and spacing per theme (`man/ui.md#soi`).

It frames the display, not a pane, so a split doesn't change it — the cursor's own amber mark is
what says which pane you are working in.

The telemetry tap owns the comparison: it is the only part of the frontend that knows this
instance's cid, so it posts a `soi` slice up to the shell as a plain boolean, and only when it
changes rather than ten times a second. Losing focus takes the cursor with it.

## The cursor mark

Amber, the theme's engaged colour: a filled label (`--no-ink` on amber) and a steady glow on the
key itself. Filled rather than outlined because `.overlay-item.on` and `.paging` already use both
outline idioms, and a cursor is a *position* rather than a property of the label — it has to read
at a glance from across the cockpit. The glow is distinguishable from `.key.lit`'s green
press-flash, which is momentary.

## Scope

> **Both layouts, per surface** as of the `soi-surfaces` branch (see "Planned: surface-level focus"
> below, now built). The notes below are from the original classic-only MVP.

Classic layout only. It is the layout whose navigation is already a flat, ordered, shell-owned
list of keys, so the cursor was nearly free there; the F-35's portals would need their own cursor
over `.nav-item` labels, and it has up to four portals per instance rather than two panes.
Everything server-side — the instance registry, the target, the action counter — is
layout-agnostic and carries over unchanged.

## Still open

- **Pages with in-iframe controls can be reached but not operated** — TGT's filter toggles, HUD's
  category rows. Needs a page-level cursor protocol. (On the F-35, WPN's weapon rows are the same
  kind of gap — see step 3.)
- **Ordering of `SOI NEXT`.** Connection order is what the server has, and it is neither stable
  nor spatial — reconnect a tablet and it moves to the end of the ring. A named or user-ordered
  instance list is the fix, and it needs somewhere to live.
- **Key repeat.** The binds are edge-driven, so `NAV DOWN` is one step per press. Holding it to
  walk a long list would need a repeat cadence, which the plugin would own since the counter is
  its own. Edge-only is deliberate for now: it can't overshoot.
- **Does an unfocused display need to say anything?** It shows nothing, which is the right
  default — but a rig with four displays wants to see *where* focus went without looking away
  from the one it just left. A brief marker on every display when the target changes is cheap, if
  it turns out to be missed.

## Surface-level focus (Option B) — the F-35, and the split done right

**Status: implemented and merged to `main`.** Server, classic per-pane client, and F-35 portal
client are done; SOI works in both layouts, per surface.

Today the unit of SOI focus is an *instance* (a `cid` = one document). That already strains the
classic split — the whole screen rings and the cursor walks *both* panes as one flat list — and it
doesn't fit the F-35 at all, whose glass is up to four independently-navigable portals. The fix is
to make the unit of focus a **surface**: an instance contributes 1 surface in full view, 2 in a
split, and N = its live `portals.length` on the F-35. Focus addresses **(cid, paneIndex)**; `SOI
NEXT`/`PREV` walk a flat ring **instance-major, surface-minor** — instances in connection order,
and within each, its surfaces in visual order (classic top→bottom, F-35 left→right) — so a
3-portal F-35 steps portal 0 → 1 → 2 → next instance, wrapping. Only the focused surface rings, and
the cursor is scoped to that surface's nav.

The server change is **backward-compatible**: a client that never reports its surface count stays
at `PaneCount = 1` and behaves exactly as today (whole-instance focus). So it lands in three stages.

### Step 1 — server (`SseHub.cs`, `TelemetryServer.cs`, `CommandDispatcher.cs`) — **built**

- `SseHub.MfdInstance` gains `int PaneCount = 1`.
- Focus state gains `_soiTargetPane` (int, `-1` = none) beside `_soiTargetCid`, under the same
  `_soiLock` / `_soiVersion`. `SetSoiTarget(cid, pane)` replaces the string-only setter.
- `SoiCycle(dir)` walks the flat ring built from `Instances()` × `0..PaneCount-1` (deduped by cid so
  twins collapse), instance-major/surface-minor, wrapping; from empty, `NEXT`→first, `PREV`→last.
- New `soi.panes { cid, n }` command (`CommandEnvelope` gains `n`): a `POST /command` isn't tied to
  the SSE connection, so it carries the `cid`; the handler sets that instance's `PaneCount`. If that
  cid is focused and `_soiTargetPane >= n` (a merge shrank the glass), **clamp** to `n-1` — the one
  sanctioned focus move without a keypress, confined to the same instance.
- `SoiJson()` gains `"soiPane":<int>` (`-1` when unfocused), in the ping too.
- `SoiReleaseOnDisconnect` is unchanged in spirit: a focused instance dropping (no twin) clears;
  focus never hops to another display.
- `soi-focus.test.js` extends its model to the flat surface ring: cycling, wrap, clamp-on-shrink,
  clear-on-disconnect.

### Step 2 — classic client (`mfd.js`, `telemetry-source.js`) — **built** (the split upgrade)

The tap posts its cid up on every `hello` (`soi-cid` — including after an SSE reconnect, when the
server has reset the count) and carries `pane` on the `soi`/`soi-act` messages. The shell remembers
that cid and reports `soi.panes {cid, n: splitMode ? 2 : 1}` on load and split toggle. `soiKeys()`
scopes to the focused pane (`data-pane` 'top'/'bot'), so the cursor stops spanning both panes;
moving to a different surface drops the cursor, revealed fresh on the next NAV.

The ring is no longer `.screen.soi::after` (whole screen) — it's a JS-positioned `#soi-ring` div
(`positionSoiRing`) sized to the focused surface's measured box: the recess (the map iframe) in full
view, one pane in a split. Measured, not CSS-placed, because a split pane is flex-sized — V_WIDE is
2:1 — and only reading its box rings it exactly. Repositioned on the `soi` message, split
enter/exit, axis flip, and window resize.

### Step 3 — F-35 client (`f35.js`, `f35.css`) — **built** (the new surface)

`f35.js` grew the SOI handling it lacked entirely: it listens for `soi-cid`/`soi`/`soi-act` from
the tap, reports `soi.panes {cid, n: portals.length}` on load and on every grip merge/split
(`refreshGlass`, the one "glass changed" hook), rings the focused portal (a `.soi` class → a white
inner ring in `f35.css`), and walks a cursor over that portal's enabled `.nav-item`s — a class on
the div, since the glass has no physical keys. `SELECT` clicks the cursored item through its own
wiring; a press that navigates the portal drops the cursor, one that stays put (paging, a map
control) keeps it — the same rule the bezel uses, told apart by the portal's `page()`. The portal
calls back (`onNavRendered`) after each nav rebuild so the focused one re-applies its cursor, the
F-35 twin of the bezel's post-rebuild `renderSoiCursor`. `focusedPortal()` bounds-checks the index,
so the frame between a merge and the server's clamped target rings nothing rather than the wrong
box.

**Gap:** the cursor walks a portal's `.nav-item`s (MAIN menu, page nav, WPN's MAIN/PREV/NEXT) but
not WPN's weapon rows — on the F-35 those are `.wpn-hit` overlays, not nav items, so unlike the
bezel (where weapon rows *are* keys) SOI can page WPN but not pick a weapon on it. Reaching them
means folding `.wpn-hit` into the cursor's target list in reading order; deferred.

### Deferred

Surface **identity is by index** (`0..n-1`) for now — simplest, and the server already thinks in
ordered lists. The soft spot: a merge that removes a portal *left of* the focused one shifts indices
for a frame until the re-report + clamp settle. If that ever reads wrong, upgrade to client-reported
stable surface IDs (`(cid, surfaceId)`), strictly more protocol.
