# Flight-lead page: squad fuel and munitions

Issue #117. Status: **built**, not yet checked in a match with a second player (see In-game checks).
Game code references are to the decompiled 0.35.2 assembly.

## Goal

One page where a squad leader sees every pilot in the squad at a glance: callsign, aircraft, fuel and
remaining munitions.

## Decisions

- **SQD and STAT are one hub**, like the AVN and CFG pages: while the pilot leads a squad, both carry
  `MAIN / SQD / STAT` with the current page lit. TGT and TD work the same way (`MAIN / TGT / TD`).
  Without a squad to lead, SQD and TGT have just `MAIN`.
- **Leader only.** Members don't see it.
- **Munitions in grouped columns.** A/A, A/G, bombs and guns; tapping a pilot shows each weapon by name.
  `WeaponSelectors.cs` already classifies weapons this way (`WeaponInfo` flags plus its list of
  air-to-air missiles), so the page uses the same rules.
- **No status column.** The game has no RTB state. The fuel color (amber under 30%, red under 15%, the
  thresholds the ATC extension uses) and `NO AIRCRAFT` cover it without a network message.
- **One list, no tabs.** Name-by-name detail opens under a pilot's row.
- **The late-join gap is accepted** until the in-game checks show how it behaves. If it matters, each
  member can send its counts once to a new leader.

## Network cost: none

The page needs no new message and adds nothing to an existing one.

| Data | Source | New traffic |
|---|---|---|
| Callsign | `presence` beat (`FactionIdentity.cs`) | none |
| Aircraft | game, through `PlayerRoster.cs` | none |
| Fuel | `fu` in the `presence` beat, every 5 s | none |
| Munitions | the teammate's `Aircraft.weaponStations`, read locally | none |

### Fuel

The game doesn't replicate another aircraft's true fuel (`docs/atc-extension-support.md`, item 1), so
each pilot reports their own. It is about 11 bytes of a roughly 100-byte beat that has to go out anyway
for callsigns, squad membership and liveness. Sending fuel in coarser steps would save nothing.
`Presence.FuelFor(steamId)` returns it, at most about 5 s old, and null after 45 s of silence.

### Munitions

Every client holds each aircraft's weapon stations, and the game keeps their counts current:

- **Loadout:** `Aircraft.loadout` is a SyncVar; each client spawns the weapons from it.
- **Missiles and bombs:** `RpcLaunchMissile` reaches every client, which runs
  `WeaponStation.LaunchMount` and takes one off `Ammo`.
- **Guns:** clients simulate the burst, and `RpcSyncAmmoCount` sets the exact count when firing stops.
  Slow-firing guns send the count with each shot (`RpcSingleRemoteFire`).
- **Rearm:** `RpcRearm` reaches every client.

The game's own map tooltip relies on the same values: its Ammo mode shows `Ammo/FullAmmo` for friendly
units (`MapToolTip.cs`).

**Known gap: joining late.** `Ammo` is not a SyncVar, and no catch-up for it was found in the game code.
A leader who joins after a teammate has fired would see that teammate's missiles as full until they
rearm or respawn. Guns correct themselves after the next burst.

## Design

**Plugin.** `SquadStatus.Tick`, 1 Hz after `PlayerRoster.Refresh`, which does nothing unless `Squad.IsLeader`:

1. For the leader and each `Squad.SquadmateSteamIds()`, find the aircraft from `PlayerRoster`'s
   SteamID-to-aircraft table.
2. Sum its stations by weapon, classed by `WeaponSelectors.RoleOf`. The page names weapons and shows no
   icons, so none are captured.
3. Take fuel from `Presence.FuelFor`, or the aircraft itself for the leader's own row, rounded to a
   whole percent.
4. Build the state JSON (`SquadStatusStore`, the Unity-free half). Callsigns, aircraft and the squad's
   name are left out: the page takes them from the squad state.

The state is cleared when the mission ends (`MissionLifecycle.StopReader`) and when a tick fails, so the
page never shows old numbers as current ones.

**Browser push.** Its own SSE event (`stat-state`, bootstrapped from `GET /stat-state`), sent only when the
JSON changes, like `td-state`. It stays out of the squad state: SQD, WPT, TGT and TD all re-render on that
one, and fuel would change it constantly.

**Cost.** For an 8-pilot squad, about 50 additions and one 2.5 KB string per second in the plugin, and at
most one 2.5 KB local push per second to each display. Drawing one update takes the page 1 to 2 ms. A
pilot who isn't leading a squad pays nothing.

**Page.** A normal internal page (`docs/src-architecture.md`, "Shell hooks"). `td-nav.js` gives
TGT/TD and SQD/STAT their switches while leading, and redraws an open page's labels, since a squad is
created on SQD itself. The page itself also refuses a non-leader.
A pilot with no aircraft, or with no recent fuel report, shows a dash rather than a stale number.

## In-game checks

None done yet. With two players squadded in the same faction, the leader on STAT:

- The member fires a missile, fires a gun burst, then rearms: their row follows each one, and matches
  the game's own map tooltip set to Ammo.
- The member respawns with a different loadout, and sits without an aircraft in between.
- The leader joins after the member has fired: note whether the count is right.
- Fuel follows the member's own gauge within about 5 seconds.
- Leadership handed over: `STAT` appears for the new leader and goes away for the old one.
- After quitting to the main menu, STAT shows every pilot as `NO AIRCRAFT` with dashes, and SQD shows no
  aircraft either.
- Repeat on a dedicated server and on a player-hosted game.
