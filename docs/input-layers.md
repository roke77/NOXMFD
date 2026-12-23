# Input layers

## Goal

An **input layer** is a complete set of binds: the keyboard's plus those of every controller. A player can
keep several, switch between them, and save each to a file. Within a layer every controller has its own
binds, so a player can unplug a stick, map another, and later return to the first one with its mapping
intact. Joysticks, throttles, Xbox-style pads and the keyboard can be mixed and swapped freely.

An update must not cost a player their keybinds: every bind that works in the version before this
feature works after it, with nothing to redo. See
[Existing keybinds survive the update](#existing-keybinds-survive-the-update).

## What limits this today

A bind has one keyboard key and one joystick slot in the `.cfg`: button index, joystick number, and
the device's `JoystickIdentity` (`<instance guid>|<name>`).

- **One slot per function.** Capturing `gear-up` on a second controller overwrites the first
  controller's button.
- **A missing device's binds stay live.** `Repin` leaves the saved number alone when the device isn't
  connected, so whichever controller holds that number fires them.
- **An empty device entry is filled by guess.** `JoystickIdentity.Learn` records whatever holds the
  number at that moment, which can be the wrong controller.
- **One setup.** EXPORT writes it to a file; nothing in the mod keeps several. Keyboard layers
  ([keyboard-layers.md](keyboard-layers.md)) hold keyboard keys only, and only for remote browsers.

## What identifies a device

From the decompiled `Rewired_Core.dll` and `Rewired_Windows.dll` of Nuclear Option 0.35:

| Value | Stick or throttle | XInput pad |
|---|---|---|
| `deviceInstanceGuid` | separates two identical devices; not promised to be the same between input sources | SHA-1 of type, subtype and **player slot**: it identifies the slot, not the pad |
| `hardwareIdentifier` | platform, input source, name, then product and vendor ID as 8 hex digits | `WindowsXInputGamepadGamepad` for every ordinary pad |
| `name` | depends on the input source (`R-VPC Stick MT-50CM3` and `RIGHT VPC Stick MT-50CM3` are one stick) | `XInput Gamepad <slot>` |

- When the game switches Rewired's input source, the GUID and the name can both change. The product and
  vendor ID stay, so they are the fallback after the GUID. `RawInput`, `DirectInput` and
  `WindowsGamingInput` end the identifier with those 8 digits; older saves append
  `-0000-0000-0000-504944564944`.
- The product ID isn't permanent either: some vendors' configuration tools can change it. No automatic
  match is certain, so giving a device another one's binds by hand is part of the feature.
- Two XInput pads can only be told apart by their slot. Each slot's pad is its own device, and a lone pad
  matches in any slot.

## Design

### Model

The controllers are shared by all layers. A layer has keyboard keys by bind id, and binds by controller:

```json
{ "version": 1, "layer": "default",
  "devices": [ { "id": "d1", "name": "THROTTLE",
                 "device": { "guid": "…", "hw": "81943344", "name": "LEFT VPC MongoosT-50CM3" } } ],
  "layers": [ { "id": "default", "name": "DEFAULT",
                "keys": { "gear-up": "PageUp" },
                "binds": { "d1": { "gear-up": { "joy": 101 }, "cursor-zoom-axis": { "axis": 2, "invert": true } } } } ],
  "end": true }
```

- Stored in `BepInEx/config/com.roque.NOXMFD.input-layers.json` by `InputLayerStore`: BCL-only, changed on
  the main thread, and served to the HTTP thread as a finished snapshot.
- `layer` is the one the game uses. Up to 8 layers; the limit stops new ones and never drops a loaded one.
- A bind holds one button or axis **per device**, so one function can sit on a stick and a pad at once.
- `hw` is empty for XInput pads, whose identifier has no IDs in it.
- `JsonLite` returns what it has from a cut-short file, so a file without `"end": true` counts as
  unreadable.
- A converted device also has `legacyNum`, its old joystick number, until it is recognized.
- Bind ids this version doesn't know are kept in the file, so going back a version and forward again
  loses nothing.
- Every edit names its layer. One that no longer exists refuses the edit, so a page showing a deleted
  layer can't change another.

### Which binds are live

The keys of the game's layer, and that layer's binds of every connected controller, all together. There is
nothing to switch when changing controllers. A controller that isn't connected keeps its binds, and they
never fire from another one. The one exception is a carried-over device that hasn't been confirmed, below.

If two connected devices move the same axis function, the larger deflection wins.

### Remote browsers

A browser that listens for keybinds picks its own layer, saved in that browser, and uses that layer's
keyboard keys, layout keys included. The game's layer is unaffected. Controllers are read by the game, so
they always follow the game's layer. A browser whose layer is deleted uses the game's.

### Matching

Runs when Rewired is ready and whenever the connected joysticks change. Each
step runs over all devices before the next one starts, so a certain match is never taken by a weaker
one:

1. Instance GUID (for XInput, the slot).
2. Product and vendor ID.
3. Name (for XInput, then also the name without its slot number).

Steps 2 and 3 apply only when exactly one unclaimed known device and one unclaimed connected one share the value.
With two of each, neither is guessed: they show as new devices, to be filled by hand. A match by step 2 or
3 saves the device's current GUID and name, so the next start matches at step 1, and logs one line. A pad in
another slot is matched but not saved.

The result is a list per bind of `(joystick index, button)`, rebuilt only when devices or layers
change. `Poll` reads that list, so its per-frame cost stays one comparison per live button.

### Capture and conflicts

- A cell belongs to one device. Capture reads only that device and writes to the layer shown.
- A conflict is the same button on the **same device** in the same layer. Button 5 on two devices is not a
  clash.
- The Layout Preset rules stay: no sharing with another function, and a key or a button but not both.

### KEY page

- Columns: FUNCTION, KEYBOARD, then one per controller, connected or not. The table scrolls sideways;
  FUNCTION, KEYBOARD and the first controller stay in view.
- The **INPUT LAYER** row above it picks the layer (for the game, or for this browser when it listens
  remotely), and has NEW (a copy or empty), RENAME, DELETE, EXPORT and IMPORT.
- A controller's header shows its number, its name and whether it is connected. The number is its place in
  the file, so it doesn't change between boots. The header's menu has RENAME, USE BINDS FROM…,
  HIDE and RESET.
- HIDE leaves the column out and changes nothing else, so a hidden connected controller's binds still fire.
  A HIDDEN button in the INPUT LAYER row brings columns back. It is saved per device (`hidden`): 1 = hidden
  while unplugged, which ends when the controller is connected, 2 = hidden until shown.
- RESET clears the controller's binds in the shown layer or in every layer, after a prompt that starts on
  CANCEL. A known controller is never forgotten, so unplugging one can't lose its binds.
- A connected controller the store doesn't know is a column marked **NEW**. It is stored once something is
  bound on it.
- USE BINDS FROM… asks **COPY** (the same binds in this layer) or **SAME DEVICE** (the binds in every layer
  move over; refused while the other controller is connected). Either way what the controller already has
  wins.

### Export and import

EXPORT writes one layer as `noxmfd-keybinds` version 2: its name, the keyboard keys and every device's
binds. IMPORT accepts versions 1 and 2, as a new layer or over the one shown. A version 1 file's joystick
binds go through the same conversion as the `.cfg`. A device in the file gets exactly the file's binds in
that layer, and other devices are untouched. The page sends the devices in as few commands as
`CommandEndpoint.MaxCommandBodyBytes` allows, because two identical devices are only told apart within one
command.

## Existing keybinds survive the update

This is a release requirement, not a best effort.

- **Everything in the `.cfg` becomes the DEFAULT layer, once**, when the layers file doesn't exist:
  keyboard keys as they are, joystick binds grouped by saved device. A group with no recorded device
  becomes a device for its joystick number.
- **Keyboard layers become input layers with the same ids**, so a remote browser stays on the one it
  picked. They get DEFAULT's layout keys, which every browser used to share.
- **The `.cfg` binds and `key-layers.json` are read, never written or cleared.** They stay as they were at
  the update, so reinstalling the older version brings back that setup.
- **A separate backup is made first**: `com.roque.NOXMFD.cfg.before-input-layers.bak`, written once.
  The rolling `.bak` is replaced on every save, so it can't serve as the safety copy.
- **Nothing is saved until the load has finished**, so a conversion that fails runs again on the next
  start instead of leaving an empty file in its place.
- **Binds that work only through the old number fallback keep working.** A saved device can fail to
  match although its binds work, because the right stick happens to hold the number. Each converted
  device therefore keeps its old joystick number until it is matched. While unmatched, its binds run on the
  controller holding that number, also when that one has binds of its own, which then win function by
  function. The KEY page shows whose binds are running on which controller, with **KEEP** (they are the same
  device) and **NOT THIS DEVICE** (its binds wait for the right one). Only
  those answers or recognizing the device end it; binding something on the device doesn't.
- **Joystick number 0 (any joystick)** becomes an **ANY DEVICE** column that fires from every
  controller. It exists only when the conversion finds such binds, and can be cleared but not captured
  into.
- **A failed save doesn't drop binds.** The converted layers run from memory and the conversion runs
  again on the next start.
- **An unreadable layers file is never overwritten.** It is renamed to `.unreadable`, the `.bak` is
  loaded, and only without a usable `.bak` does the conversion run again from the `.cfg`. Each step is
  logged.

One behavior changes on purpose: once a device has been recognized, its binds never fire from another
controller.

## Checks

Pure code in `tools/tests`:

- **Same result before and after.** For a table of `.cfg` contents and connected devices, the functions
  each button fires under the previous version's rule (kept in `InputDevicesTests` as the reference) equal
  those after the conversion, for a table of cases and for random setups. Cases: one stick, two sticks in either order, a renamed stick with a new
  GUID, a stick missing, no recorded device, number 0, XInput pads.
- Matching: a GUID match beats a product ID match, two identical devices, two known devices competing for one
  controller, both `hardwareIdentifier` endings, XInput slots 1 and 2.
- Store: round trip, unknown bind ids kept, unreadable file, `.bak` recovery, failed save, keyboard layers
  converted, edits confined to their layer.
- `KeybindFile`: version 1 files still import.

In game:

1. Update over a real `.cfg` with two devices: every key and button works with no action taken, and the
   `.cfg` binds are unchanged.
2. Unplug a device during a mission: its binds stop, the others keep working, and nothing fires from
   the wrong device. Plug it back in: its binds return.
3. Connect a device the mod hasn't seen: with every saved device matched before, nothing fires until
   it is bound.
4. Stick, throttle, pad and keyboard connected together, one function bound on each.
5. Move a stick to another USB port: its binds follow it.
6. Capture a button in one device's column while pressing another device: only the first counts.
7. Make a second layer, change binds in it and switch back and forth in flight: the keys and buttons
   change at once.
8. A browser on another PC with REMOTE KEYBINDS on picks its own layer: its keys follow that layer and the
   game's stay.
9. Hide an unplugged device, then plug it in: its column returns. Hide a connected one: its buttons still
   work, also after a restart.
10. Reinstall the previous version: the keybinds from before the update are there.

Results so far:

- **1, with a changed device:** 44 keys and 61 joystick binds carried over and the `.cfg` binds were
  unchanged. The throttle was recognized. A new stick had replaced the old one and the two devices had
  traded numbers, so the old stick's binds ran on the throttle until **NOT THIS DEVICE** was answered. An
  update with both saved devices connected is not checked.
- **2:** a stick disconnected during a mission took only its own binds with it, and they returned with it.
- **6:** a throttle button pressed during a capture for the stick was ignored.

- **Restart with the new layers file:** all three devices came back with their binds (45, 16 and 17), and
  both connected ones were recognized.

The others are not checked in game.

## Not in this

- The game's own control mappings. Rewired saves those per device in the registry.
- Switching layers with a bind, or by aircraft type.
- Joystick binds for remote browsers.

## Decisions

- **One set per device in each layer.** Several setups for one controller are several layers, so there is
  one thing to switch.
- **Switching a layer switches everything**, keyboard included. A player who wants the same keys in two
  layers copies the layer.
- **A match by maker and model connects automatically** when it is the only candidate, so a game update
  that changes a device's ID goes unnoticed by the player.
