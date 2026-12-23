# SET

The mod's ON/OFF settings. Reach it from **MAIN → CFG → SET**, alongside [HUD](hud.md),
[KEY](keybinds.md), [LYT](layouts.md) and [UI](ui.md).

![The SET page](images/SET.png)

Each setting is a button with a lamp: lit means ON. Click or tap one to switch it; it is saved
straight away. The settings are shared by every browser and device showing the display, except
**Remote Keybinds**, which belongs to the browser you set it in.

## Input & Display

- **Unfocused Input** — keeps your HOTAS live while the browser window has focus. Turn it on if
  you run the display in a browser on the same PC as the game; otherwise the game has to keep
  focus for the stick to work, and a tap on the browser parks the throttle at its resting value
  until you click back into the game. A tablet used as an extra monitor (Super Display, spacedesk,
  Duet) counts as the same PC. Off by default; leave it off for a tablet or phone running its own
  browser, where the game keeps focus anyway. Only the HOTAS stays live: the game ignores the
  keyboard while another window has focus, so typing in the browser or a chat app never fires a game
  key bind.
- **Remote Keybinds** — lets this browser send the keyboard binds configured on
  [KEY](keybinds.md) back to the game, so a tablet, laptop, or WSO station can operate the same MAP/TGT/SOI/weapon actions
  without physical access to the game PC. It is off by default and stored per browser. Keep it
  enabled only on the browser you intend to use for input. If the page detects it is running on
  the game PC it shows an amber warning under the tile, because the game also receives the same
  physical keypress and an action can fire twice.

  On the game PC, the game reads keyboard binds only while its own window has focus; a click into a
  browser there takes the keyboard with it. To use keyboard binds (SOI Next/Prev, say) while a
  browser on the game PC has focus, turn Remote Keybinds on in that browser. Unfocused Input covers
  the HOTAS only.

  Keyboard and mouse binds also go quiet while the in-game chat box is open, so typing a message
  never fires a weapon. HOTAS buttons still work, the same as the game's own binds.
- **HUD By Mode** — off by default. Turn it on to have switching to A/A or A/G automatically force
  [HUD](hud.md)'s matching preset (the same NAV/GUN/A2A/A2G/EW/LOG tabs HUD's own mode row
  applies), restoring whatever you had set yourself on returning to ALL. Pressing an
  already-active A/A or A/G again re-forces that preset, discarding any HUD tweaks made since it
  last applied — a quick way to reset back to it without leaving WPN. See
  [Combat mode](keybinds.md#combat-mode).
- **Battle Damage** — off by default. Turn it on and an MFD page goes offline when the aircraft
  system it shows is destroyed: [RDR](rdr.md)'s FCR and HSD show RADAR FAIL when you lose the
  radar, and [TGP](tgp.md) shows TGP FAIL when you lose the targeting camera. The page goes
  blank straight away; its bezel labels keep working, so you can still page away. If only the
  laser designator is lost, TGP keeps its picture and shows LASER FAIL. An aircraft that never
  had the system shows the page's usual "not available" instead. Respawning or repairing brings
  the pages back. Every other page (ADI, ENG, HSI, HUD, SYS, MAIN, settings) never fails.

## On at spawn

Whether radar, engine, master arm and power start on when you spawn into a new aircraft. All four
are ON by default, which matches the game's own behavior. Turn any of them off for more immersion —
that system starts off, and you arm, start or power it up yourself.

- **Radar**, **Engine** — start on or off. When you join someone else's server, the engine
  starts on and switches off a moment later.
- **Master Arm** — off means guns, missiles and bombs are blocked until you arm.
- **Power** — off means no in-cockpit HUD until you power up.

The in-flight ON/OFF binds for all four are on KEY, in [Systems](keybinds.md#systems), so you can
flip any of them mid-flight too.
