# Security & privacy

**Short version:** NO XMFD is an open-source BepInEx mod. Like *every* BepInEx mod, it runs as
unsandboxed code inside the game with your user account's privileges — there is no such thing as
a "safe" sandbox for a Unity mod. So the only real basis for trust is being able to read what it
does. This page tells you exactly what it can access, what it deliberately does **not** do, and
how to verify that yourself.

If you'd rather just read the code: the whole mod is in [`src/plugin/`](src/plugin/) (see its
[README](src/plugin/README.md) for a file-by-file map).

## The trust model (applies to all BepInEx mods)

BepInEx loads plugins as .NET DLLs directly into the game process. A plugin can do anything your
user account can do — read/write files, open network connections, run programs. **Nothing
sandboxes it**, and BepInEx doesn't verify or sign plugins. This is true of any mod you install,
not just this one. Only install mods whose source you (or someone you trust) can inspect, and
prefer downloading through a moderated channel such as [Thunderstore](https://thunderstore.io/c/nuclear-option/),
which virus-scans and manually reviews uploads.

## What NO XMFD does

- **Reads game state in memory** — your aircraft's position, speed, loadout, targets, the map
  image, unit icons, and the targeting-pod camera. This is the telemetry the display shows.
- **Runs a local web server** — an HTTP/SSE server on TCP port **5005** (configurable), bound to
  all network interfaces so a tablet/phone on your Wi-Fi can open the display. It serves the MFD
  web UI, the telemetry stream, and the captured images. See [NETWORKING.md](NETWORKING.md).
  If you've installed a third-party **extension** (see [EXTENSIONS.md](EXTENSIONS.md)), this same
  server also serves that extension's own page, assets, and commands under `/ext/<id>/` — NO XMFD
  routes the bytes but doesn't inspect or vouch for their content; that's the extension's own code
  doing the same thing any other installed BepInEx plugin can already do (see the trust model
  above).
- **Answers mDNS for its LAN name** — while LAN access is on, it listens on UDP port 5353 for
  local-network name lookups of `<name>.local` (`[Network] LanName`, `noxmfd` by default) and
  answers with this PC's LAN address, nothing else. Clear `LanName` to turn this off. mDNS is link-local
  multicast and never leaves your network. See [`MdnsResponder.cs`](src/plugin/Http/MdnsResponder.cs).
- **Sends input to the game, for explicit keybind actions** — tap-to-target, and the mod's own
  extended keybinds (countermeasures, gear, weapon cycling/fire, and the immersion binds: radar,
  engine, and Master Arm on/off, combat-mode select). Each goes through the game's own APIs (the
  same calls the cockpit makes), so it behaves exactly like normal input and replicates over
  multiplayer the same way.
- **Patches thirteen game methods with Harmony, in three groups.** Harmony is a well-established
  patching library used across the BepInEx modding ecosystem (already a transitive dependency of
  `BepInEx.Core` — no separate install). (1) **Master Arm, countermeasure keys + radar/engine spawn defaults** —
  `WeaponManager.Fire` (guns/missiles/bombs) is blocked outright while Master Arm is off
  (including the stock keybind, not just this mod's own fire keys); `Aircraft.OnStartClient`/
  `OnStartServer` set the radar/engine's initial on/off state when you spawn into a new aircraft,
  per the KEY page's on-start toggles, and `BootHandler.Start` keeps the engine off through the
  game's own boot sequence when that toggle is off; `Aircraft.Countermeasures` keeps a countermeasure
  firing while this mod's key for it is held. Each of them acts only on your own aircraft, never on
  another player's or an AI's. (2) **Kill-feed
  weapon attribution** (four methods, feeding [AKF](man/akf.md)) — read-only: records which
  weapon/aircraft dealt a kill so the kill feed can quote it, using data the game's own kill
  message already carries; doesn't change any game behavior. (3) **Manual TGP camera control**
  (four methods, `docs/tgp-manual-control.md`) — while the mod's manual targeting-pod pointing is
  on, two patches stop the native camera from fighting the pilot's own pan/tilt/zoom input; a third
  keeps the pilot's own COLOR/IR choice from being overwritten by the game's automatic day/night
  switch on a real target lock; a fourth swaps the cockpit TGP screen's info panel to manual-mode
  data instead of "NO LOCK" while manual mode is on — purely cockpit-display/local-camera behavior,
  no network or weapon effect. See [`HarmonyPatches.cs`](src/plugin/HarmonyPatches.cs) for the
  exact list. Beyond these three groups, the mod only reads game state.
- **Optionally runs `netsh` once** — *only* if the LAN bind is denied, the game is running as
  Administrator, and `AutoSetupLanAccess` is left on. It adds a Windows URL reservation and an
  inbound firewall rule **for its own port only**, so a tablet can connect. It never runs
  otherwise, never elevates on its own (no UAC prompt), and touches nothing but its own port's
  rules. Full detail + the manual alternative: [NETWORKING.md](NETWORKING.md).
- **Sends and receives data over the internet, through Steam, for the squad feature**
  (`docs/squadron-transport.md`) — this is genuinely internet traffic, not LAN-only, and is the one
  exception to "no internet connections" below. Two things happen automatically, without you
  inviting or joining anyone:
  - **A small presence beacon every 5 seconds** to every faction-mate in your current match
    (`Presence.cs`), so the SQD page can tell who else has the mod installed. It carries your own
    identity and fuel (`FactionIdentity.cs`, `docs/faction-broadcast.md`, `docs/self-callsign.md`):
    the callsign you picked for yourself (callsign, flight and number, stored in the mod's config
    file), your squad's callsign and flight and the Steam ID of its leader while you are in one,
    the squad protocol version of your build, and your aircraft's fuel level. That is how every
    other player running the mod sees your callsign, in a squad or not. With no callsign and no
    squad it carries only the version and the fuel level. It is sent again as soon as any of it
    changes, and it stops the moment you leave the match.
  - **Accepting an incoming Steam messaging session from anyone** (`Squadron.cs`'s trust model) —
    an invite has to reach a stranger before they can decide whether to accept it, so the transport
    layer itself doesn't pre-filter senders. What a message actually *does* is gated by type and
    relationship one layer up (`Squad.cs`): an invite is accepted from anyone, but a roster,
    leadership handoff, kick, or shared route/target-designation is only ever acted on if it comes
    from your actual current leader or a current member.
  - Once you're actually in a squad, this same channel carries the roster, shared waypoint routes,
    and target designations/lock highlights described in `docs/squadron-transport.md`,
    `docs/target-designator.md`, and `docs/hud-squad-target-marks.md` — sent only to your own
    leader/members, never broadcast beyond the squad (the beacon above is the one exception, and
    carries only the identity fields it lists). Valve's relay (not this mod) handles the
    actual internet routing, NAT traversal, and encryption; see `Squadron.cs`'s own header comment
    for why this is a separate Steamworks interface from the game's own multiplayer connection.

## What NO XMFD does NOT do

- **No internet connections beyond the Steam squad transport described above.** The web server
  itself is localhost/LAN only. The mod makes no outbound HTTP requests, has no analytics,
  telemetry, auto-update, or "phone-home" of any kind — the squad feature's Steam P2P traffic is
  addressed to specific players (faction-mates for the presence beacon, your own squad for
  everything else), not a general internet service, and only exists at all because you're playing
  a multiplayer match to begin with. (The one plain network syscall outside the web server, the
  squad transport and the mDNS responder is a UDP socket briefly opened toward `8.8.8.8` purely to ask Windows which local
  network interface would route outbound — **no data is ever sent** through it; it exists only to
  discover your LAN IP to show on the display. See `DetectLanIp` in
  [`TelemetryServer.cs`](src/plugin/Http/TelemetryServer.cs).)
- **No file access beyond BepInEx.** It reads/writes only its own config file
  (`BepInEx/config/com.roque.NOXMFD.cfg`) and BepInEx's log. Captured game images are held in
  memory and served over HTTP — they are not written to disk. It reads no personal files.
- **No credential, keystroke, or clipboard capture.** It reads game state, not your system.

## The two real caveats: the LAN server, and the squad transport, are both unauthenticated

The web server has **no password**. Anyone who can reach port 5005 on your machine can view your
in-game telemetry and send the same tap-to-target / deselect commands the UI sends (they cannot
touch anything outside the game's normal targeting). On a trusted home network this is fine — it's
the whole point of the second-screen feature. On an untrusted or public network, treat it as
exposed. To keep it strictly local, leave `AutoSetupLanAccess` **off** and don't open the firewall
port: the server then binds localhost-only and nothing on the LAN can reach it.

**If you've installed any extensions, this caveat covers them too.** An extension's own
`/ext/<id>/command` endpoint is exposed on the same unauthenticated port — anyone who can reach
it can send commands to *any installed extension*, not just NO XMFD's own tap-to-target/deselect.
What that command endpoint is able to do is entirely up to that extension's own code, which NO
XMFD neither reviews nor limits. The security properties of your whole display depend on which
extensions you've chosen to install, not on NO XMFD's own code alone.

The squad transport (Steam P2P, see above) has no password either — Steam identity is the only
authentication it has. Concretely: anyone can send you an invite (accepting one is always your own
choice); but only your actual current leader can hand you leadership, disband/kick you, or push a
roster/route/target-designation update — every one of those checks the sender against who you
already know your leader/members to be, so a stranger you've never interacted with cannot make
you do anything beyond receiving an invite you're free to decline. The presence beacon is
self-reported: a modified client can announce any callsign, or name any squad leader, but a record
only ever describes its own sender (Steam authenticates who sent it), is size- and range-checked on
receipt, and changes nothing but the labels you see. A callsign is not proof of who someone is.

Both command endpoints reject non-POST and non-JSON requests and cap the request body at 16 KB —
request hygiene, not a change to the trust model above; the port is still unauthenticated exactly
as described.

## Antivirus false positives

Your antivirus may flag **BepInEx** (not this mod specifically) — its loader injects a DLL into
the game, which looks like malware to a heuristic scanner even though it's benign. This is a
well-known false positive across the whole modding ecosystem
([BepInEx #219](https://github.com/BepInEx/BepInEx/issues/219),
[#1014](https://github.com/BepInEx/BepInEx/discussions/1014)). Separately, this mod's optional
`netsh` firewall call can trip behaviour-based heuristics, since firewall changes are a common
malware pattern — that's why it's opt-in, elevation-gated, and scoped to its own port. If you're
unsure, build the DLL yourself from this repo and compare.

## Verifying and reporting

- **Verify:** the source is the whole story — build `NOXMFD.csproj` and diff the DLL against a
  release, or just read [`src/plugin/`](src/plugin/).
- **Report a vulnerability:** open a GitHub issue, or for anything sensitive contact the
  maintainer directly rather than filing publicly.
