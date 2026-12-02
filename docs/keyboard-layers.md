# Keyboard layers for remote browsers

## Goal

A second device that sends keybinds to the game (the remote keybind listener,
[remote-keybinds.md](remote-keybinds.md)) uses its own keyboard keys instead of the game PC's. The
use case is a two-seat setup: the pilot flies on the game PC with their binds, and a WSO on another
PC drives MAP/TGT/weapons from the keyboard they're used to. Before this, every remote browser
translated presses through the game PC's one bind set, so the WSO had to learn the pilot's keys.

## Decisions

- **Stored on the game PC, picked per browser.** Layers live in
  `BepInEx/config/com.roque.NOXMFD.key-layers.json` (`KeyLayerStore`), next to the other stores, so
  they survive a cleared browser, a different URL for the same server (`noxmfd.local` and the IP
  are separate browser storage), and a reinstall of the mod. A browser only remembers which layer
  it uses, in `localStorage` (`noxmfd.remoteKeybinds.layer`), the same way it remembers whether
  the listener is on. A forgotten choice is one pick away; the layer itself is never lost.
- **Independent of the game PC keys.** A remote bind a layer doesn't list is unbound in that layer;
  it never falls back to the game PC's key. That keeps the two sets from colliding (the pilot's key
  for one function being the WSO's key for another). A new layer starts as a copy of the keys the
  page shows, so it isn't empty.
- **Remote listener only.** A layer holds keys for the binds the listener can send
  (`RemoteKeybinds.isRemoteBind`: every bind with a command, cursor role or fire group). The
  browser-side SAVE/LOAD LAYOUT shortcuts stay shared by every browser, and joystick/HOTAS binds
  belong to the game PC, since a remote browser reads no stick.

## How it works

- **Plugin.** `KeyLayerStore` (BCL-only, unit-tested) keeps up to 8 layers `{id, name, keys}`.
  `keylayer.create` / `rename` / `delete` / `set-key` mutate it on the main thread; the browser
  picks a new layer's id, so it can select it before the plugin answers (POST `/command` returns
  nothing). Ids and key names are checked through `Keybinds.IsKeyBind` / `IsKeyName`, the same
  parser `keybind.set-key` uses. The layers ride `/keybinds-config` as `layers`, and a change
  bumps `Keybinds.ConfigVersion`, so every open shell gets them over the existing SSE push.
- **Listener.** `remote-keybinds.js`'s `applyConfig` swaps the configured keys for the chosen
  layer's (`layerBinds`) before building its key maps. A layer that no longer exists (deleted
  from another device) means the game PC keys. Changing the choice re-applies at once, and other
  documents of the same origin follow through the `storage` event.
- **KEY page.** A KEYBOARD picker under the search box chooses GAME PC or a layer for this
  browser, which is both what its listener uses and what the keyboard column edits. NEW LAYER,
  RENAME and DELETE manage layers. In a layer, a key that another bind in the shown set already
  uses gets the usual KEEP BOTH / REPLACE / CANCEL prompt, settled in the page (the plugin's
  pending-conflict prompt covers the game PC set only). Rows outside the layer (SAVE/LOAD LAYOUT)
  show the game PC key as `SET ON GAME PC`. EXPORT/IMPORT act on the game PC binds and are hidden
  while a layer is shown.

## Not in this

- Exporting or importing a layer as a file. Layers already live on the game PC, which removes
  most of the backup need; the KEY file format (`KeybindFile.cs`) is what it would build on.
- Per-layer joystick binds. A remote browser reads no stick; if browser-side gamepad input ever
  arrives, its buttons would be a layer field.

## Still needs an in-game check

- A WSO browser on a second PC with REMOTE KEYBINDS on and a layer picked: its keys drive the
  game, and the pilot's game PC keys keep working unchanged.
- Deleting the layer from the game PC's KEY page sends the WSO browser back to the game PC keys.
