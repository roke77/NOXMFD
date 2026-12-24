using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace NOXMFD
{
    // The STAT page's data (docs/flight-lead-page.md): each squad pilot's fuel and remaining munitions.
    // Callsigns, aircraft and the squad's name are not repeated here; the page reads those from the
    // squad state. Pure BCL, no Squad/Aircraft touchpoint, so tools/tests compiles it standalone;
    // SquadStatus.cs does the live-game reads.
    internal static class SquadStatusStore
    {
        internal const string Empty = "{\"pilots\":[]}";

        // Built on the main thread, read as a plain reference by the HTTP threads.
        internal static volatile string StateJson = Empty;

        internal sealed class Pilot
        {
            internal readonly ulong Id;
            internal readonly int? FuelPct;
            internal readonly List<Weapon> Weapons = new List<Weapon>();

            internal Pilot(ulong id, float? fuel)
            {
                Id = id;
                // A whole percent is all the page shows, and rounding here keeps the JSON from
                // changing (and being pushed) on every tick of fuel burn.
                FuelPct = fuel.HasValue && !float.IsNaN(fuel.Value)
                    ? (int)Math.Round(Math.Max(0f, Math.Min(1f, fuel.Value)) * 100f) : (int?)null;
            }

            // Stations carrying the same weapon count as one entry.
            internal void Add(string category, string name, int ammo, int full)
            {
                Weapon? w = Weapons.Find(x => x.Name == name && x.Category == category);
                if (w == null) Weapons.Add(w = new Weapon(category, name));
                w.Ammo += ammo;
                w.Full += full;
            }
        }

        internal sealed class Weapon
        {
            internal readonly string Category;
            internal readonly string Name;
            internal int Ammo;
            internal int Full;
            internal Weapon(string category, string name) { Category = category; Name = name; }
        }

        // The page's munitions column, or "" for what has none (jammer pods, cargo, boosters), which it
        // only names in a pilot's weapon list. Null is a station WeaponSelectors can't classify.
        internal static string Category(WeaponSelectorRole? role, bool airToAir)
        {
            switch (role)
            {
                case WeaponSelectorRole.Missile: return airToAir ? "aa" : "ag";
                case WeaponSelectorRole.Bomb:    return "bomb";
                case WeaponSelectorRole.Gun:     return "gun";
                default:                         return string.Empty;
            }
        }

        internal static void Set(List<Pilot> pilots)
        {
            var sb = new StringBuilder("{\"pilots\":[");
            for (int i = 0; i < pilots.Count; i++)
            {
                Pilot p = pilots[i];
                if (i > 0) sb.Append(',');
                // SteamIDs go as strings: they are past what JavaScript holds exactly.
                sb.Append("{\"id\":\"").Append(p.Id.ToString(CultureInfo.InvariantCulture)).Append("\",\"fuel\":")
                  .Append(p.FuelPct.HasValue ? p.FuelPct.Value.ToString(CultureInfo.InvariantCulture) : "null")
                  .Append(",\"weapons\":[");
                for (int j = 0; j < p.Weapons.Count; j++)
                {
                    Weapon w = p.Weapons[j];
                    if (j > 0) sb.Append(',');
                    sb.Append("{\"cat\":\"").Append(w.Category)
                      .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(w.Name))
                      .Append("\",\"ammo\":").Append(w.Ammo.ToString(CultureInfo.InvariantCulture))
                      .Append(",\"full\":").Append(w.Full.ToString(CultureInfo.InvariantCulture)).Append('}');
                }
                sb.Append("]}");
            }
            StateJson = sb.Append("]}").ToString();
        }

        internal static void Clear() => StateJson = Empty;
    }
}
