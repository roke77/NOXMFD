# Keybind profiles per device

## Goal

Each controller has its own named keybind profile, saved with the device it belongs to. A player can
unplug a stick, plug in another, map it, and later return to the first one with its mapping intact.
Joysticks, throttles, Xbox-style pads and the keyboard can be mixed and swapped freely.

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
- **No named backup.** EXPORT writes the whole setup to one file; nothing in the mod keeps several.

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
  match is certain, so assigning a profile to a device by hand is part of the feature.
- Two XInput pads can't be told apart. All pads of one subtype share one profile.

## Design

### Model

A **profile** is a name, the device it belongs to, and that device's binds:

```json
{ "version": 1,
  "profiles": [
    { "id": "p1", "name": "THROTTLE",
      "device": { "guid": "…", "hw": "81943344", "name": "LEFT VPC MongoosT-50CM3" },
      "binds": { "gear-up": { "joy": 101 }, "cursor-zoom-axis": { "axis": 2, "invert": true } } } ] }
```

- Stored in `BepInEx/config/com.roque.NOXMFD.device-profiles.json` by a new `DeviceProfileStore`, with
  the same shape as `KeyLayerStore`: BCL-only, changed on the main thread, and served to the HTTP
  thread as a prebuilt string.
- A bind holds one button or axis **per device**, so one function can sit on a stick and a pad at once.
- `hw` is empty for XInput pads; their device is `{ "guid": "", "hw": "", "name": "XInput Gamepad" }`,
  without the slot number.
- Bind ids this version doesn't know are kept in the file, so going back a version and forward again
  loses nothing.

### Which binds are live

All connected devices' profiles are live together. There is no active profile to switch when changing
controllers. A profile whose device isn't connected is dormant: it is kept, and it never fires from
another device. The one exception is a carried-over profile that hasn't been confirmed, below.

The keyboard is not a device here. Its keys stay in the `.cfg`, always live, and keyboard layers for
remote browsers are unaffected.

If two connected devices move the same axis function, the larger deflection wins.

### Matching

Runs when Rewired is ready and whenever the joystick count changes, as `RepinJoysticks` does. Each
step runs over all devices before the next one starts, so a certain match is never taken by a weaker
one:

1. Instance GUID (skipped for XInput).
2. Product and vendor ID.
3. Name (for XInput, the name without its slot number).

Steps 2 and 3 apply only when exactly one unclaimed profile and one unclaimed device share the value.
With two of each, the KEY page asks. A match by step 2 or 3 saves the device's current GUID and name,
so the next start matches at step 1, and logs one line.

The result is a list per bind of `(joystick index, button)`, rebuilt only when devices or profiles
change. `Poll` reads that list, so its per-frame cost stays one comparison per live button.

### Capture and conflicts

- Capturing writes to the profile of the device the button was pressed on, creating it if the device
  has none. Other devices' buttons for that function are left alone.
- A conflict is the same button on the **same device**. Button 5 on two devices is not a clash.
- The Layout Preset rules stay: no sharing with another function, and a key or a button but not both.

### KEY page

- A **DEVICES** row, beside the KEYBOARD LAYER row, lists the profiles: name, device, connected or
  not. Each can be renamed, exported, assigned to another device, or deleted (after a confirmation).
- The joystick column shows each connected device's button as `J2 B55`, each with its own clear
  button. The number is the profile's place in the DEVICES list, so it doesn't change between boots.
- Picking a profile in the row narrows the column to it. That is how a disconnected device's binds are
  viewed and cleared.
- A connected device with no profile shows as **NEW DEVICE**. Nothing fires from it until something is
  bound or a profile is assigned.
- Assigning a profile to a device that already has one asks: **MERGE** (keep the device's own binds,
  fill the rest) or **REPLACE**.

### Export and import

EXPORT writes `noxmfd-keybinds` version 2: the keyboard keys plus every profile, or one profile when
exported from its row. IMPORT accepts versions 1 and 2. A version 1 file's joystick binds go through
the same conversion as the `.cfg`. A profile in the file replaces the local profile for the same
device, and other profiles are untouched. The page sends one profile per command, to stay under
`CommandEndpoint.MaxCommandBodyBytes`.

## Existing keybinds survive the update

This is a release requirement, not a best effort.

- **Keyboard keys don't move.** Same `.cfg` entries, same code path.
- **Joystick binds are converted once**, when the profile file doesn't exist. Binds are grouped by
  saved device into one profile each. A group with no recorded device becomes a profile for its
  joystick number.
- **The `.cfg` joystick entries are read, never written or cleared.** They stay as they were at the
  update, so reinstalling the older version brings back that setup.
- **A separate backup is made first**: `com.roque.NOXMFD.cfg.before-device-profiles.bak`, written once.
  The rolling `.bak` is replaced on every save, so it can't serve as the safety copy.
- **Binds that work only through the old number fallback keep working.** A saved device can fail to
  match although its binds work, because the right stick happens to hold the number. Each converted
  profile therefore keeps its old joystick number until its device is matched. While unmatched, it
  drives the device holding that number, but only if that device has no profile of its own. The KEY
  page shows which profile is running on which device, with **KEEP** (makes it that device's profile)
  and **NOT THIS DEVICE** (makes it dormant). The saved identity isn't changed before that answer.
  Binding anything on the device gives it its own profile, which also ends the fallback.
- **Joystick number 0 (any joystick)** becomes an **ANY DEVICE** profile that fires from every
  controller. It exists only when the conversion finds such binds, and can be cleared but not captured
  into.
- **A failed save doesn't drop binds.** The converted profiles run from memory and the conversion runs
  again on the next start.
- **An unreadable profile file is never overwritten.** It is renamed to `.unreadable`, the `.bak` is
  loaded, and only without a usable `.bak` does the conversion run again from the `.cfg`. Each step is
  logged.

One behavior changes on purpose: a missing device's binds no longer fire from a controller that has a
profile of its own.

## Checks

Pure code in `tools/tests`:

- **Same result before and after.** For a table of `.cfg` contents and connected devices, the functions
  each button fires under `JoystickIdentity.Resolve` today equal those of the converted profiles,
  apart from the change above. Cases: one stick, two sticks in either order, a renamed stick with a new
  GUID, a stick missing, no recorded device, number 0, XInput pads.
- Matching: a GUID match beats a product ID match, two identical devices, two profiles competing for one
  device, both `hardwareIdentifier` endings, XInput slots 1 and 2.
- Store: round trip, unknown bind ids kept, unreadable file, `.bak` recovery, failed save.
- `KeybindFile`: version 1 files still import.

In game:

1. Update over a real `.cfg` with two devices: every bind works with no action taken, and the `.cfg`
   joystick entries are unchanged.
2. Unplug a device during a mission: its binds stop, the others keep working, and nothing fires from
   the wrong device. Plug it back in: its binds return.
3. Connect a device the mod hasn't seen: with every saved device matched before, nothing fires until
   it is bound.
4. Stick, throttle, pad and keyboard connected together, one function bound on each.
5. Move a stick to another USB port: its profile follows it.
6. Reinstall the previous version: the keybinds from before the update are there.

## Delivery

Built on `feature/keybind-device-profiles`, which is based on `feature/scan-capture-cost`.

1. **Store, conversion, matching** and their tests, with `Poll` reading the live list. The KEY page
   looks the same. This stage already fixes lost and misfiring binds.
2. **KEY page**: DEVICES row, one button per device, the notices, assign and merge. Also
   `layout-keybinds.js`, which reads `joyButton`/`joyNum`, and the `serve_web.py` mock.
3. **Export and import version 2**, then `man/keybinds.md` and `docs/keybinds-page.md`.

Stages 1 and 2 ship together: without the page, a player can't answer the KEEP question.

## Not in this

- The game's own control mappings. Rewired saves those per device in the registry.
- Profiles that follow the aircraft type.
- Joystick binds for remote browsers.

## Open questions

1. **One profile per device, or several to switch between?** The design has one. Several (say, one for
   jets and one for helicopters) adds an active choice per device and a way to change it in flight.
2. **When only the maker and model match, connect the profile automatically or ask first?** The design
   does it automatically and logs it, so a game update that changes IDs goes unnoticed by the player.
   Asking is safer if someone replaces a stick with the same model and wants to start empty.
