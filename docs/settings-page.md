# Settings page (SET)

The mod's plain ON/OFF settings on one page, `/set`, in the CFG group next to HUD, KEY, LYT and UI.
KEY holds only binds. Player-facing manual: [man/settings.md](../man/settings.md).

## Groups

| Group | Setting | Saved in | Command |
|---|---|---|---|
| INPUT & DISPLAY | UNFOCUSED INPUT | `.cfg` (`Keybinds.BackgroundInput`) | `keybind.set-bg-input` |
| | REMOTE KEYBINDS | this browser's `localStorage` ([remote-keybinds.md](remote-keybinds.md)) | none |
| | HUD BY MODE | `.cfg` (`ImmersionConfig`) | `keybind.set-hud-filters-on-combat-mode` |
| | BATTLE DAMAGE | `.cfg` (`ImmersionConfig`, [battle-damage.md](battle-damage.md)) | `keybind.set-battle-damage` |
| ON AT SPAWN | RADAR, ENGINE, MASTER ARM, POWER | `.cfg` (`ImmersionConfig`, [radar-master-arms.md](radar-master-arms.md), [power-toggle.md](power-toggle.md)) | `keybind.set-radar-on-start`, `-engine-`, `-master-arms-`, `-power-` |

The four ON AT SPAWN settings default to ON, the game's own behaviour. The others default to OFF.

## How it works

- `set.js` declares every setting in `GROUPS`: its label, icon, text, field in `/keybinds-config` and
  command. A new ON/OFF setting is one entry there, plus its field and command in the plugin and in
  `tools/serve_web.py`.
- The values come with the KEY page's configuration payload: one GET when the page opens, then the
  `keybinds-config-push` the shell relays after any change. The command names keep their `keybind.`
  prefix, which is the wire format, not a page name.
- A press updates the tile at once and sends the command. A GET 1.2 s later corrects the tile if the
  command was refused.
- REMOTE KEYBINDS goes through `RemoteKeybinds.setEnabled`. The shell and an open KEY page hear the
  change from the browser's `storage` event; KEY then shows the layer this browser uses.
- No tile is drawn before the first values arrive, so none ever shows a state that isn't the saved one.
