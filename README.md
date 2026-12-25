# <img src="docs/images/icon.svg" alt="" width="30" height="30" align="absmiddle"> Nuclear Option eXternal MFD

[![Nuclear Option](https://img.shields.io/badge/Game-Nuclear%20Option-green)](https://store.steampowered.com/app/2168680/Nuclear_Option/)
[![BepInEx 5](https://img.shields.io/badge/Loader-BepInEx%205-orange)](https://docs.bepinex.dev/)
[![Release](https://img.shields.io/github/v/release/roke77/NOXMFD?label=Release&color=blue)](https://github.com/roke77/NOXMFD/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![NO XMFD running on a flight-sim rig](docs/images/SIM.png)

NO XMFD is a BepInEx plugin for [Nuclear Option](https://store.steampowered.com/app/2168680/)
that reads live flight telemetry from the game and serves it over the local
network as a browser-based multi-function display (MFD). The display opens in
any web browser, on the same PC or on another device on the same network.

> [!IMPORTANT]
> **AI disclaimer:** NO XMFD is developed with AI assistance. Its code is generated with
> Anthropic's Claude models, under the author's direction and review.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Features](#features)
- [Extensions](#extensions)
- [Reporting](#reporting)
- [Compatibility](#compatibility)
- [Security & privacy](#security--privacy)
- [Credits](#credits)
- [Other mods](#other-mods)
- [License](#license)

## Requirements

- **Nuclear Option** (PC, via Steam). Requires game version 0.35 or later.
- **BepInEx 5** (x64) installed into the game.
- A device with a modern web browser — the same PC, or a tablet/phone on the
  same local network.

## Installation

NO XMFD ships as a single BepInEx plugin (the web display is bundled inside the DLL).

<details>
<summary><strong>With NOMM (recommended)</strong></summary>

[NOMM](https://github.com/Combat787/NOMM) (Nuclear Option Mod Manager) installs BepInEx and
NO XMFD for you, and keeps it up to date.

1. **Install NOMM** from its [latest release](https://github.com/Combat787/NOMM/releases/latest)
   — on Windows, the `portable.exe` or the `.msi` installer.
2. **Find "Nuclear Option eXternal MFD"** in NOMM's mod list and install it. NOMM pulls in
   BepInEx automatically if it isn't already present.
3. **Launch the game** and open `http://localhost:5005/` in a browser. From a tablet or phone on
   your network, open `http://noxmfd.local:5005/` — see [NETWORKING.md](NETWORKING.md).

</details>

<details>
<summary><strong>Manually</strong></summary>

1. **Install BepInEx 5** (x64) into Nuclear Option — grab it from the
   [BepInEx releases](https://github.com/BepInEx/BepInEx/releases). Run the game
   once so BepInEx creates its folders.
2. **Download the latest NO XMFD release** — the `NOXMFD_x.y.z.zip` asset — from
   the [Releases page](https://github.com/roke77/NOXMFD/releases).
3. **Extract it** into a subfolder of BepInEx's plugins directory:

   ```
   BepInEx/plugins/NOXMFD/
   ```

4. **Launch the game.** Open `http://localhost:5005/` in a browser to see the
   display. From a tablet or phone on your network, open `http://noxmfd.local:5005/` — see
   [NETWORKING.md](NETWORKING.md).

</details>

**To open NO XMFD:** start the game, open a web browser and type **`localhost:5005`** in the address bar.
On a tablet or phone, type **`noxmfd.local:5005`** instead ([not working?](NETWORKING.md)).

Your own files — `callsigns.txt`, kneeboard documents, theme files and kill logs — live in
`BepInEx/config/NOXMFD/`, outside the plugin folder, so reinstalling or updating the mod keeps them.

## Features

NO XMFD's features are built around flight immersion. It declutters Nuclear
Option's in-game HUD instruments and relocates those readouts onto external
displays — a second monitor, tablet, or phone — the way a physical flight-sim
rig spreads its instrumentation across dedicated screens and panels around the
pilot, with HOTAS-friendly keybinds to match.

### MFD pages

- **AVN** — avionics hub.
  - **[ADI](man/adi.md)** — attitude indicator with airspeed and altitude tapes.
  - **[ENG](man/eng.md)** — per-engine status, throttle and heat, fuel tanks, burn, endurance and range.
  - **[HSI](man/hsi.md)** — compass and navigation to the active waypoint or steer point.
  - **[SYS](man/sys.md)** — airframe damage, loaded weapons and system toggles.
- **CFG** — configuration and settings hub.
  - **[HUD](man/hud.md)** — in-cockpit HUD config.
  - **[KEY](man/keybinds.md)** — extended keybinds.
  - **[LYT](man/layouts.md)** — layout chooser.
  - **[SET](man/settings.md)** — the mod's ON/OFF settings.
  - **[UI](man/ui.md)** — colour themes for the whole MFD.
- **[EXT](man/ext.md)** — third-party extension pages.
- **[MAIN](man/main.md)** — landing page.
- **[MAP](man/map.md)** — tactical map.
  - **[CFG](man/mapcfg.md)** — MAP's own refresh-rate setting.
  - **[WPT](man/wpt.md)** — waypoint/route manager, with RTD (route) and SPD (steer-point) guidance pages.
- **MD** — mission data hub.
  - **[AKF](man/akf.md)** — kill feed.
  - **[BDF / PAL](man/bdf.md)** — faction forces.
  - **[DOC](man/doc.md)** — kneeboard documents viewer.
  - **[MIS](man/mis.md)** — mission info.
  - **[OBJ](man/obj.md)** — objectives.
- **RDR** — radar hub.
  - **[FCR](man/rdr.md#fcr)** — Fire Control Radar
  - **[HSD](man/rdr.md#hsd)** — Horizontal Situation Display
- **[RWR](man/rwr.md)** — radar warning receiver.
- **[SQD](man/sqd.md)** — squadrons: set your own callsign, form and lead a squad, and see every squad in your faction.
  - **[STAT](man/stat.md)** — your squad's fuel and munitions (requires leading a squad).
- **[TGP](man/tgp.md)** — targeting-pod camera.
  - **[CFG](man/tgpcfg.md)** — feed rate, resolution, and quality settings.
- **[TGT](man/tgt.md)** — target-selection table.
  - **[TD](man/td.md)** — hand off targets to squad members (requires a squad).
- **[WPN](man/wpn.md)** — weapon loadout.

## Extensions

NO XMFD supports third-party extensions that add their own MFD pages — see [man/ext.md](man/ext.md)
for how they show up in-app, and [EXTENSIONS.md](EXTENSIONS.md) for the full guide to building one.

Known extensions:

- **[Remote Control Missile Camera](https://github.com/roke77/NOXMFD-Extension-Remote-Control-Missile-Camera)** — a Remote Control Missile Camera page for NOXMFD.
- **[Vanilla Icons Plus](https://github.com/roke77/NOXMFD-Extension-Vanilla-Icons-Plus)** — mirrors NO-VanillaIconsPLUS's unit colors onto NOXMFD's MAP page.
- **[ATC](https://github.com/roke77/NOXMFD-Extension-ATC)** — ATC traffic management / flight-progress display for NOXMFD.
- **[NOAutopilot](https://github.com/roke77/NOXMFD-Extension-NOAutopilot)** — an Auto pilot page for NOXMFD that controls the NOAutopilot mod.
- **[SRS](https://github.com/roke77/NOXMFD-Extension-SRS)** — an SRS radio page for NOXMFD that shows and tunes your SRS radios.
- **[TAC](https://github.com/roke77/NOXMFD-Extension-TAC)** — a Tactical Command target board for NOXMFD: TAC officers assign targets to squadrons, squad leaders acquire and report them.

## Reporting

Found a bug, or want a feature? Open an issue on the
[issue tracker](https://github.com/roke77/NOXMFD/issues) — include your game and
NO XMFD versions, and steps to reproduce for bugs. It's also where planned and
in-progress work is tracked. Security issues have their own process — see
[Verifying and reporting](SECURITY.md#verifying-and-reporting).

To build NO XMFD from source, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Compatibility

Mixed BepInEx installations have not been systematically tested. If you hit a conflict, please
[open an issue](https://github.com/roke77/NOXMFD/issues) with the names and versions of every
installed plugin involved.

The main shared surfaces to check are:

- **Keybinds** — extended keybinds (flares, gear, weapon cycling, Master Arm,
  radar/engine, combat mode) are read directly from raw keyboard/joystick state. Two plugins bound
  to the same physical key/button will both fire; NO XMFD cannot detect that collision.
- **Harmony patches** — a handful of game methods are patched to enforce Master
  Arms and set radar/engine spawn defaults (see
  [SECURITY.md](SECURITY.md#what-no-xmfd-does) for the exact list). Additional patches on the same
  methods can change behavior according to Harmony's patch order.
- **HUD declutter** — hiding native HUD elements (weapon panel, minimap, visor
  readouts) works by directly toggling those elements' visibility. A second writer can conflict
  with NO XMFD over the same on/off state.

Temporarily disabling plugins one at a time is the fastest way to isolate which component owns a
conflict.

## Security & privacy

NO XMFD is open source and collects nothing. Most of it runs entirely on your machine and local
network: it runs a local web server (so a tablet can connect), answers local-network lookups for
its `noxmfd.local` name, and can optionally add a Windows firewall rule for its own port. The one exception is the squad feature (SQD/WPT-share/Target
Designator), which uses Steam's own peer-to-peer relay to talk to your squadmates over the
internet — see [squadron-transport.md](docs/squadron-transport.md). Like all BepInEx mods it runs
unsandboxed, so it's worth knowing exactly what it can access: see **[SECURITY.md](SECURITY.md)**
for the full capability disclosure, both network caveats (the LAN server and the squad transport
are each unauthenticated in their own way), and how to verify the build yourself.
Network/firewall setup is covered in [NETWORKING.md](NETWORKING.md).

## Credits

Other Nuclear Option mods whose approaches informed NO XMFD's own concepts and features:

- **[NOBlackBox](https://github.com/KopterBuzz/NOBlackBox)**
- **[MFDCustomizer](https://github.com/9138noms/MFDCustomizer)**

## Other mods

Other Nuclear Option mods from the same author:

- **[NOCCC](https://github.com/roke77/NOCCC)** — hides the flight HUD and the cockpit interior.
- **[NOSDA](https://github.com/roke77/NOSDA)** — plays a sound and shows a banner when a player is shot down or crashes.
- **[NOCZ](https://github.com/roke77/NOCZ)** — sets your own minimum and maximum cockpit zoom.
- **[NOTGS](https://github.com/roke77/NOTGS)** — target units with your eyes using a Tobii eye tracker.

## License

[MIT](LICENSE) © Roque Alejandro Cuello
