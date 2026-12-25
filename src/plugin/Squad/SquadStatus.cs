using System.Collections.Generic;

namespace NOXMFD
{
    // Live-game side of the STAT page (docs/flight-lead-page.md), leader only. Nothing here is sent over
    // the network: the game replicates every aircraft's weapon stations to all clients, and a
    // squadmate's fuel is already in their presence beat (Presence.FuelFor).
    internal static class SquadStatus
    {
        private static readonly List<SquadStatusStore.Pilot> _pilots = new List<SquadStatusStore.Pilot>();

        // 1 Hz on the main thread, after PlayerRoster.Refresh, which resolves everyone's aircraft.
        internal static void Tick()
        {
            if (!Squad.IsLeader) { SquadStatusStore.Clear(); return; }

            _pilots.Clear();
            GameManager.GetLocalAircraft(out Aircraft own);
            _pilots.Add(Read(Squadron.SelfId(), own, own != null ? own.GetFuelLevel() : (float?)null));
            foreach (ulong id in Squad.SquadmateSteamIds())
            {
                Aircraft? ac = PlayerRoster.LiveAircraftFor(id);
                // The last beat outlives the aircraft it was about, so no aircraft means no fuel.
                _pilots.Add(Read(id, ac, ac != null ? Presence.FuelFor(id) : null));
            }
            SquadStatusStore.Set(_pilots);
        }

        private static SquadStatusStore.Pilot Read(ulong id, Aircraft? ac, float? fuel)
        {
            var pilot = new SquadStatusStore.Pilot(id, fuel);
            if (ac == null || ac.weaponStations == null) return pilot;
            foreach (WeaponStation st in ac.weaponStations)
            {
                if (st == null) continue;
                WeaponInfo info = st.WeaponInfo;
                if (info == null || info.hideInDisplay) continue;
                string name = WeaponSelectors.EntryName(info);
                if (string.IsNullOrEmpty(name)) continue;
                pilot.Add(SquadStatusStore.Category(WeaponSelectors.RoleOf(st, info), WeaponSelectors.IsAirToAir(info)),
                    name, st.Ammo, st.FullAmmo);
            }
            return pilot;
        }
    }
}
