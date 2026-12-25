using System.Collections.Generic;
using System.Text;
using NuclearOption.Networking;
using UnityEngine;

namespace NOXMFD
{
    // Live roster of players in the LOCAL PLAYER'S OWN FACTION for the current match — the source
    // for SQD's "pick a squadmate" list (docs/squadron-transport.md). Scoped to one faction because
    // a squad only makes sense among teammates; the enemy faction's roster is never useful for this.
    // Any client, host or not, can read this: Player/BasePlayer are ordinary Mirage
    // NetworkBehaviours whose SteamID SyncVar replicates server -> every observing client, and
    // FactionHQ.GetPlayers already exposes them per faction — the same source the game's own
    // scoreboard uses — so no host privilege and no new game-side plumbing is needed. Display names
    // come from PlayerNameOverride.OriginalDisplayName: the game's own Steam-derived name, even
    // while a squadmate is shown in game under their designation (docs/squad-callsign-names.md).
    //
    // Further filtered to faction-mates actually running NOXMFD right now (Presence.cs) — someone
    // without the mod can't receive or answer an invite, so offering them just produces a dead
    // invite nobody will ever act on, sitting there forever (Squad.cs's invites have no timeout)
    // reading as a bug rather than "they don't have it."
    internal static class PlayerRoster
    {
        // Server-thread-readable cache, same threading contract as RouteStore.RoutesJson: refreshed
        // synchronously on the Unity main thread (TelemetryReader's 1 Hz slow scan), read as a plain
        // reference by the HTTP server thread — no lock needed.
        internal static volatile string Json = "[]";

        // FactionHQ.GetPlayers(false) returns ITS OWN shared static buffer, cleared again on the next
        // call — copy out immediately, never hold onto the result.
        private static readonly List<Player> _scratch = new List<Player>();

        // Current aircraft type (unitName) for anyone found in the local faction on the last
        // Refresh(), keyed by SteamID — SQD's roster table (Squad.cs's BuildStateJson) reads this
        // to show each squadmate's plane. Distinct from the Json roster above (which is Presence-
        // filtered and excludes self): this dictionary is unfiltered and DOES include self, since a
        // squad member row can be self (SQD viewing a squad you're a member, not leader, of) and the
        // aircraft itself is a plain Player.Aircraft SyncVar read that has nothing to do with whether
        // its owner happens to be running NOXMFD. Player.Aircraft is null whenever there's nothing to
        // report (dead, ejected, not spawned yet) — that naturally becomes "" here, same as a player
        // not found in the faction at all (out of the match, or this poll raced their departure).
        private static readonly Dictionary<ulong, string> _aircraftBySteamId = new Dictionary<ulong, string>();

        internal static string AircraftFor(ulong steamId) =>
            _aircraftBySteamId.TryGetValue(steamId, out string name) ? name : string.Empty;

        // Steam name (never a squad designation) of everyone in the local faction on the last
        // Refresh(), for SQD's rows of squads this pilot isn't in (docs/faction-broadcast.md).
        private static readonly Dictionary<ulong, string> _steamNameBySteamId = new Dictionary<ulong, string>();

        internal static string SteamNameFor(ulong steamId) =>
            _steamNameBySteamId.TryGetValue(steamId, out string name) ? name : string.Empty;

        // issue #48 (MAP squad-member styling) — the same per-SteamID aircraft read as
        // _aircraftBySteamId above, just the unit's persistentID instead of its type name; this is
        // what lets TelemetryReader.BuildUnits flag a map icon as a squadmate's without any new
        // FactionHQ walk of its own. 0 means "no aircraft" (dead/ejected/not spawned), same
        // convention persistentID.Id already uses elsewhere (TelemetrySnapshot's JammedBy etc.).
        private static readonly Dictionary<ulong, uint> _aircraftIdBySteamId = new Dictionary<ulong, uint>();

        // The live aircraft a faction-mate was flying on the last Refresh(), null if none. Main thread only.
        internal static Aircraft? LiveAircraftFor(ulong steamId) =>
            _aircraftIdBySteamId.TryGetValue(steamId, out uint id) && id != 0 &&
            UnitRegistry.TryGetUnit(new PersistentID { Id = id }, out Unit unit) && unit != null && !unit.disabled
                ? unit as Aircraft : null;

        // Every current squadmate's aircraft persistentID (leader + members, self never included —
        // Squad.SquadmateSteamIds' own header comment covers why), rebuilt alongside the dictionaries
        // above on every Refresh() so it naturally clears the moment the squad ends or a member's
        // aircraft changes/despawns — no separate invalidation path needed for either case.
        private static readonly HashSet<uint> _squadAircraftIds = new HashSet<uint>();

        // Aircraft persistentID -> its pilot's callsign group relative to ours (issue #116), for every
        // faction-mate other than us whose callsign we've heard. Rebuilt every Refresh() for the same
        // reason as _squadAircraftIds; empty while we have no callsign.
        private static readonly Dictionary<uint, CallsignGroup> _callsignGroupByAircraft = new Dictionary<uint, CallsignGroup>();

        // SteamID -> when they entered the local faction's roster, for Presence.IsLost's grace window.
        // Includes self and non-NOXMFD players; cleared when we leave the faction.
        private static readonly Dictionary<ulong, float> _factionSince = new Dictionary<ulong, float>();
        private static readonly HashSet<ulong> _seenNow = new HashSet<ulong>();
        private static int _lastNoSteamIdCount;

        internal static bool InFaction(ulong steamId) => _factionSince.ContainsKey(steamId);

        // Everyone in the local faction on the last Refresh(), self included. Main thread only.
        internal static IEnumerable<ulong> FactionSteamIds() => _factionSince.Keys;

        internal static float FactionSince(ulong steamId, out bool inFaction)
        {
            inFaction = _factionSince.TryGetValue(steamId, out float t);
            return inFaction ? t : 0f;
        }

        internal static bool IsSquadAircraft(uint id) => id != 0 && _squadAircraftIds.Contains(id);

        internal static CallsignGroup CallsignGroupOf(uint id) =>
            id != 0 && _callsignGroupByAircraft.TryGetValue(id, out CallsignGroup g) ? g : CallsignGroup.None;

        // Called once per slow-scan tick from TelemetryReader.Update. Cheap: one FactionHQ lookup,
        // not FindObjectsByType. Empty (not stale) whenever there's no local aircraft/HQ yet — the
        // main menu, or between missions.
        internal static void Refresh()
        {
            if (!GameManager.GetLocalHQ(out FactionHQ hq) || hq == null)
            {
                Json = "[]";
                if (_factionSince.Count > 0) Squadron.LinkLog("left the faction roster (no local faction)");
                _factionSince.Clear();
                _aircraftBySteamId.Clear();
                _aircraftIdBySteamId.Clear();
                _steamNameBySteamId.Clear();
                _squadAircraftIds.Clear();
                _callsignGroupByAircraft.Clear();
                return;
            }

            ulong self = Squadron.SelfId();
            if (_factionSince.Count == 0) Squadron.LinkLog($"entered faction '{hq.faction?.factionName}' as {self}");
            Presence.NoteRoster();
            _seenNow.Clear();
            int noSteamId = 0;
            _scratch.Clear();
            _scratch.AddRange(hq.GetPlayers(sortByScore: false));
            _aircraftBySteamId.Clear();
            _aircraftIdBySteamId.Clear();
            _steamNameBySteamId.Clear();

            // Presence gets the WHOLE faction, including anyone filtered out below — it has to probe a
            // peer before Presence.HasNoxmfd can ever return true for them, and this is the one place
            // that already has the faction's peer ids.
            var peerIds = new List<ulong>(_scratch.Count);
            var sb = new StringBuilder("[");
            bool first = true;
            foreach (Player p in _scratch)
            {
                if (p == null) continue;
                ulong id = p.SteamID;
                if (id == 0) { noSteamId++; continue; }   // no Steam id — nothing to key either dictionary on
                _seenNow.Add(id);
                if (!_factionSince.ContainsKey(id))
                {
                    _factionSince[id] = Time.unscaledTime;
                    if (id != self) Squadron.LinkLog($"faction roster: {id} joined (running NOXMFD: {Presence.HasNoxmfd(id)})");
                }

                _aircraftBySteamId[id] = p.Aircraft != null && p.Aircraft.definition != null
                    ? (p.Aircraft.definition.unitName ?? string.Empty) : string.Empty;
                _aircraftIdBySteamId[id] = p.Aircraft != null ? p.Aircraft.persistentID.Id : 0;
                string name = PlayerNameOverride.OriginalDisplayName(p);   // Steam name, never a designation
                _steamNameBySteamId[id] = name;

                if (id == self) continue;   // exclude self from the invite candidate list below
                peerIds.Add(id);
                if (!Presence.HasNoxmfd(id)) continue;   // only offer players actually running NOXMFD
                if (!first) sb.Append(',');
                first = false;
                // `update`: running a NOXMFD too old to squad with this one (issue #107), so SQD tags the
                // row UPDATE NOXMFD and offers no INVITE.
                sb.Append("{\"id\":\"").Append(id).Append("\",\"name\":\"")
                  .Append(TelemetryServer.EscapeJson(name)).Append("\",\"aircraft\":\"")
                  .Append(TelemetryServer.EscapeJson(_aircraftBySteamId[id])).Append("\",\"update\":")
                  .Append(Presence.SquadVersion(id) < FactionIdentity.SquadProtocolVersion ? "true" : "false").Append('}');
            }
            sb.Append(']');
            Json = sb.ToString();

            // A player with SteamID 0 can never be listed or messaged — e.g. a host whose Steam client
            // wasn't initialised when its server started.
            if (noSteamId != _lastNoSteamIdCount)
                Squadron.LinkLog($"faction roster: {noSteamId} player(s) with SteamID 0 excluded (was {_lastNoSteamIdCount})");
            _lastNoSteamIdCount = noSteamId;

            List<ulong>? left = null;
            foreach (ulong id in _factionSince.Keys) if (!_seenNow.Contains(id)) (left ??= new List<ulong>()).Add(id);
            if (left != null)
                foreach (ulong id in left) { _factionSince.Remove(id); Squadron.LinkLog($"faction roster: {id} left"); }
            Presence.LogTransitions();

            // The beat carries this pilot's own fuel reading (docs/atc-extension-support.md item 1):
            // the game has no networked value for another aircraft's true fuel.
            float? myFuel = GameManager.GetLocalAircraft(out Aircraft localAircraft) && localAircraft != null
                ? localAircraft.GetFuelLevel() : (float?)null;
            Presence.Tick(peerIds, myFuel);

            // issue #48 — rebuilt fresh every tick rather than incrementally, so a squad ending or a
            // squadmate switching/losing their aircraft clears or updates the tint on the very next
            // scan with no dedicated event to wire up.
            _squadAircraftIds.Clear();
            foreach (ulong steamId in Squad.SquadmateSteamIds())
            {
                if (_aircraftIdBySteamId.TryGetValue(steamId, out uint aircraftId) && aircraftId != 0)
                    _squadAircraftIds.Add(aircraftId);
            }

            _callsignGroupByAircraft.Clear();
            if (SelfCallsign.IsSet)
            {
                foreach (KeyValuePair<ulong, uint> kv in _aircraftIdBySteamId)
                {
                    if (kv.Key == self || kv.Value == 0) continue;
                    if (!Presence.TryGetIdentity(kv.Key, out FactionIdentity.Identity id) || !id.HasCallsign) continue;
                    CallsignGroup g = PilotCallsign.Group(SelfCallsign.Name, SelfCallsign.Flight, id.Callsign, id.Flight);
                    if (g != CallsignGroup.None) _callsignGroupByAircraft[kv.Value] = g;
                }
            }
        }
    }
}
