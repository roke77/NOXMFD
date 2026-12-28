# Master Mode

**Status:** built, checked in the preview harness. The [in-game checks](#verification) are still to do.

Related: [issue #61](https://github.com/roke77/NOXMFD/issues/61) (WPN modes overrides), A/A and A/G
changing other pages' settings and the panes. Master Mode replaces it once pressing A/A or A/G can apply a
master mode, which is [not in the first version](#not-in-the-first-version).

## Goal

A **master mode** is a named setup of the whole cockpit. One key or HOTAS button switches all of it:

- the layout on every screen running NOXMFD;
- the HUD filters;
- the target filters;
- the combat mode (ALL, A/A or A/G).

Each of these can be saved or switched today, but separately, and a layout has to be loaded on one
screen at a time.

Example with three screens:

| | A/G | A/A |
|---|---|---|
| Screen TABLET | layout "Strike map" | layout "Air picture" |
| Screen LEFT | layout "WPN + RWR" | layout "RDR + RWR" |
| Screen RIGHT | layout "TGP + AVN" | *leave as is* |
| HUD filters | HUD Preset 1 | HUD Preset 2 |
| Target filters | TGT Preset 1 | TGT Preset 2 |
| Combat mode | A/G | A/A |

### Terms

- **Master mode**: the whole setup. **Combat mode** stays the name of the ALL / A/A / A/G weapon
  restriction, which is one part of a master mode. Neither is related to **Master Arm**.
- **Screen**: one browser window running NOXMFD. It has a name, which the player can change.

## What exists today

| Part | Stored in | Switched by | Reaches |
|---|---|---|---|
| Layout | `LayoutStore`, a list with a stable id per layout | Layout 1-5 keys, LOAD | one browser: the one with keyboard focus, or the one holding SOI |
| HUD filters | `HudPresetStore`, 5 slots | HUD Preset 1-5 keys, cards | the game |
| Target filters | `TgtPresetStore`, 5 slots | TGT Preset 1-5 keys, cards | the game |
| Combat mode | `ImmersionState.CombatMode`, not saved | A/A and A/G keys, WPN | the game |

Two things are missing:

1. **A lasting name for a screen.** `telemetry-source.js` gives each browser tab a random id (`cid`) in
   `sessionStorage`. It survives a reload and is lost when the tab closes, so a saved setup can't refer
   to it.
2. **A way to load a layout on a chosen screen.** The only path from the game to a browser's layout is
   `map-act`, which only the SOI browser acts on.

## Model

Five fixed slots, like the HUD and TGT presets. A master mode holds **references**, not copies:

```json
{ "modes": [
  { "name": "A/A",
    "screens": { "TABLET": "l_3f…", "LEFT": "l_9c…" },
    "hud": 2, "tgt": 2, "combat": "aa" }
] }
```

- `screens` maps a screen name to a layout **id**. Layout N positions shift when a layout is deleted;
  ids don't.
- `hud` and `tgt` are preset slots 1-5. Editing HUD Preset 2 therefore changes every master mode that
  uses it.
- Every part is optional. A screen that isn't listed, `0` for a preset and `""` for the combat mode all
  mean *leave as is*.
- An empty `name` is an empty slot.

`MasterModeStore` keeps this in `BepInEx/config/com.roque.NOXMFD.master-modes.json`, written through
`PresetSlots.WriteToDisk` (which makes the backup). It references no Unity or BepInEx type, using the
same seam as `ThemeStore`, so `tools/tests` can compile it.

Which master mode is active lives in memory only. A fresh game start has none.

## Applying a master mode

The key and the `master-mode.load {index}` command end in one method on the main thread.

**Game part, in this order:**

1. `Keybinds.SetCombatMode`
2. `HudPresetStore.LoadPreset`
3. `TgtPresetStore.LoadPreset`

The order matters. Changing the combat mode can switch the weapon, which makes the game change the HUD
filters by itself, and [HUD By Mode](radar-master-arms.md#hud-filter-automation-on-combat-mode--issue-50)
loads its own HUD filters at the same point. The HUD preset has to come after both. TGT comes last
because, while its HUD button is on, the game overwrites the target filters every time HUD filters are
applied (`TargetListSelector.SetFilters`, called on `HUDOptions.OnApplyOptions`).

For the same reason, a master mode that sets a HUD preset and leaves the target filters as they are still
changes them while that button is on. That is what the button is for, so nothing works around it.

**Screen part.** The plugin publishes the state below, and every browser gets it as its own SSE event
(`master-mode`), sent only when it changes, like `themes`:

```json
{ "active": 1, "stamp": "1766750000000", "modes": [ … ] }
```

`stamp` changes on every press and is only compared for equality. Each shell looks up its own screen
name in the active mode and loads that layout with the existing `loadById`. The plugin doesn't track
which screen has which layout, so a missing screen can't hold up the others.

**Pressing the active mode's key again** applies all of it again, the way pressing A/A twice reloads its
HUD filters. It is the quick way to undo changes made by hand. It doesn't return to the previous setup;
that is done by pressing another master mode's key.

**Respawn.** A new aircraft resets the combat mode to ALL and, with HUD By Mode on, restores the HUD
filters (`ImmersionState.EnsureSpawnDefaults`). The game part of the active master mode is applied again
right after that reset, so it matches the layouts still on the screens. `stamp` doesn't change, so no
screen reloads. The same step applies a master mode chosen at the main menu to the first aircraft.

**HUD By Mode.** A HUD preset in the master mode wins over it. A master mode with no HUD preset leaves
HUD By Mode working as it does now.

### Screens that connect late

A screen that connects or reconnects receives the current state straight away. It loads the active
mode's layout only if it hasn't already acted on that `stamp`, which it keeps in `sessionStorage`:

- a tablet opened after the key was pressed comes up in the active mode;
- a reload or a short connection drop doesn't undo a page the player has since changed by hand;
- it runs after the shell's own session restore, which would otherwise overwrite it.

Naming a screen marks the current `stamp` as handled, so typing a name never rearranges the screen.

### What is skipped

| Case | Result |
|---|---|
| Screen not connected | the rest applies; it catches up when it connects |
| Connected screen the mode doesn't list | that screen stays as it is |
| Layout deleted | that screen stays as it is; the editor shows MISSING |
| Layout made for the other view (CLASSIC / F-35) | that screen stays as it is |
| Empty HUD or TGT preset | filters stay as they are |
| Two screens with the same name | both load the same layout |

A master mode never switches a screen between CLASSIC and F-35. That loads a new page, which ends
fullscreen, and a browser only allows fullscreen again after a tap. The editor offers a screen only the
layouts of the view it is on.

## Naming a screen

Every screen always has a name. A window finds it in this order:

1. `?screen=LEFT` in the address;
2. `sessionStorage`: this window, across reloads;
3. `localStorage`: the last name used in this browser;
4. none of those: the plugin gives it `MFD-1`, `MFD-2` and so on.

**Automatic names.** The plugin picks the number, because a browser can't see the screens on other devices.
It takes the lowest one that no connected screen has and no master mode uses, so a new device never takes
over the layouts of a screen that is only switched off. The window keeps it in `sessionStorage`, and in
`localStorage` only if that is empty: a second window's automatic name doesn't replace the first one's.

A second window opened in the same browser would find the first one's name in `localStorage`. It asks the
browser's other windows over `BroadcastChannel` whether the name is taken, and if so gets an automatic name
instead.

**Renaming.** The player can rename a screen at any time. The name is limited to 12 characters:
capital letters, digits and special characters, no spaces. The entry corrects what is typed, and the plugin
applies the same rule to every name it receives or loads. A master mode's name follows it too, up to 24
characters. Master modes refer to the name, so `screen.rename {cid, wname}` also replaces the screen's old name
with the new one in every master mode, with two exceptions:

- another connected screen still has the old name: the modes keep it, for that screen;
- a mode already lists the new name: its row for the new name wins, and the old row stays as a screen that
  isn't connected. This is what happens when a screen takes back a name it lost.

The window also puts the new name in its own address if it was opened with `?screen=`, which would otherwise
bring the old name back on a reload. A bookmark saved earlier still has the old name and has to be saved
again.

**Bookmarks.** `localStorage` is enough for a tablet or phone, which shows one window. It is **not** enough
for two windows of one browser on the same PC: after both close, there is one stored name for the two. Those
windows need their own address, such as `http://noxmfd.local:5005/?screen=LEFT`, saved as a bookmark or
shortcut. The naming dialog shows it, ready to copy. It starts with the same address MAIN shows (`nameUrl`
from `/config`), which other devices can open too and which follows a changed `LanName` or port. With LAN
access off there is no such address, and it shows `localhost`. On the F-35 view the path is `/f35`, because `/`
opens CLASSIC in a browser that has never picked a view.

A browser keeps separate storage for `localhost` and `noxmfd.local`. A PC window that moves from one to the
other keeps its name through `?screen=`, but starts with that address's own view choice and settings.

The browser's clipboard API needs https or `localhost`, so COPY needs the older `execCommand('copy')` when
the page is open under the network name.

`mfd.html` and `f35.html` redirect to each other before the first paint, from the last view chosen in
that browser. Both redirects drop the query string today and have to keep it.

The shell reports its name and view with `screen.name {cid, wname, group}` on every connect, the way it
already reports `soi.panes`; an empty name asks for an automatic one. The plugin keeps them on the live
connection (`SseHub.MfdInstance`) and sends the list to every browser as the `screens` event
(`{"screens":[{cid, name, view}]}`). A screen finds its automatic name there by its own `cid`, and the editor
lists the connected screens from it.

## Interface

The CFG pages have no free key: MAIN, HUD, KEY, LYT, SET and UI fill all six on the CLASSIC bezel's left
bank. Master modes go on the **LYT** page, which already manages the layouts they refer to:

- **THIS SCREEN**, in the page header: a button with the screen's name. It opens the naming dialog: the name
  and the address to bookmark.
- **MASTER MODES (hold to edit)**, the first section: five cards that look and behave like the HUD and TGT
  preset cards, with the mode's key under its name. Tap applies, the active one is lit, an empty one reads
  EMPTY.
- **VIEW**: a new heading over the CLASSIC and F-35 cards, which would otherwise read as part of MASTER
  MODES.

Mockups: [Master Mode on the LYT page](https://claude.ai/artifact/8SVTV8NE9QnUMByUqonDEs) (private canvas).

Holding a card opens the editor:

- name, and the key or HOTAS button;
- **SCREENS**: one row per screen, the connected ones plus any that a master mode already uses. A row shows
  the screen's name, its view (CLASSIC or F-35) and whether it is connected, then a picture of each layout
  it can load, with AS IS first;
- **PRESETS**: HUD preset, TGT preset and combat mode, each with AS IS;
- CLEAR, CANCEL, SAVE.

A screen's view isn't chosen in the editor. A connected screen reports the view it is showing, and its row
offers the layouts saved in that view. A screen that isn't connected takes the view of the layout a master
mode already gives it. A choice the screen can't load, deleted or saved in the other view, stays in its row
with a dashed amber tile, so saving the mode doesn't drop it.

The editor picks from saved layouts and presets. It doesn't capture what the screens show at that
moment: the plugin doesn't know it, and saving a layout first already covers it.

## Keybinds

`master-mode-1` … `master-mode-5`, keyboard and joystick/HOTAS, in their own **MASTER MODES** section
under KEY's MFD SETUP. They behave like HUD Preset 1-5: they work from the game or HOTAS whichever
screen holds SOI, and from a browser only with **Remote Keybinds** on.

They need explicit cases in `remote-keybinds.js` and a loop in its coverage test. Ids registered in a
loop aren't seen by that test's source scan.

## Cost

- Two string comparisons per connection per tick in `SseHub`, like the other change-gated events. The
  `master-mode` event is about 1 KB and is sent on connect, on a press and on an edit; `screens` is smaller
  and is sent when a screen connects, leaves or is renamed. Nothing is added to the
  telemetry frame.
- Loading a layout reloads the pages in it, on several screens at once instead of one. That is the same
  work as pressing Layout N on each of them.

## Build order

Each step works by itself.

1. **Game part.** Store, commands, keybinds, HUD/TGT/combat mode, unit tests.
2. **Screens.** Names, the SSE event, layout loading, late connection.
3. **LYT page.** Cards, editor, screen name.
4. **Manual.** `man/layouts.md`, `man/keybinds.md`.

`tools/serve_web.py` mocks the commands and both events.

## Not in the first version

- **Triggers other than a key.** Pressing A/A or A/G, taking off or a missile warning could each apply a
  master mode. All of them would call the same method as the key.
- **Other settings**: units, compact HUD, map and radar settings, colour theme, input layer.
- **The in-cockpit Internal MFD**, which isn't a browser and has no layouts.
- Exporting and sharing master modes. They refer to layouts and presets by id and slot, so an export
  would have to carry those too.

## Verification

**Unit tests** (`tools/tests`): the store's save/read round trip, an unreadable file, bad slot numbers,
an unknown combat mode, name clean-up, a new `stamp` on every load, the number an automatic name gets,
a rename and its two exceptions.

**Node tests**: the order in which a window finds its name; when a `stamp` is acted on (new, already
handled, screen not in the mode); deleted layout and wrong view.

**Preview harness**: two windows with different `?screen=` names load different layouts from one
command; two new windows get MFD-1 and MFD-2; a reload keeps a page changed by hand; a window opened
later catches up; the name survives the CLASSIC / F-35 redirect.

**In the game:**

- one HOTAS button switches three real screens, the HUD filters, the target filters and the combat mode;
- the HUD preset still wins when the combat mode also changes the weapon, with HUD By Mode on and off;
- after a respawn, the filters and combat mode match the active master mode and no screen reloads;
- a press at the main menu, before the HUD and target lists exist, takes effect on the first aircraft;
- a new tablet gets MFD-1 or the next free number, and keeps a name typed on it after the game restarts;
- the F-35 strip's MASTER MODES widget applies a mode and lights the one a HOTAS button picked;
- a HOTAS button can be set from the editor's key box;
- COPY works on a tablet that opened the page as `noxmfd.local`.
