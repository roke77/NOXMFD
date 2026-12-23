using System;
using System.Collections.Generic;

namespace NOXMFD
{
    // What one device does for one function: a button or an axis, never both.
    internal sealed class DeviceBind
    {
        public int Button = -1, Axis = -1;   // Rewired indices
        public bool Invert;                  // axis only
        internal DeviceBind Copy() => new DeviceBind { Button = Button, Axis = Axis, Invert = Invert };
    }

    // One controller's keybinds (docs/keybind-device-profiles.md).
    internal sealed class DeviceProfile
    {
        internal const string AnyId = "any";   // the profile that answers to every device

        public string Id = string.Empty;
        public string Name = string.Empty;
        public DeviceId Device;
        // The joystick number these binds had in the .cfg, 0 = none. Set by the conversion and dropped
        // the first time the device is recognized. Until then the profile drives whatever device holds
        // the number, because that is what made the binds work before the conversion.
        public int LegacyNum;
        // Bind ids this version doesn't have stay in here untouched, so a version change loses nothing.
        public Dictionary<string, DeviceBind> Binds = new Dictionary<string, DeviceBind>(StringComparer.Ordinal);

        internal bool IsAny => Id == AnyId;
    }

    // One source that fires a function now: a button or axis on the device at 0-based Joy.
    internal readonly struct LiveBind
    {
        internal readonly int Joy, Button, Axis;
        internal readonly bool Invert;
        internal LiveBind(int joy, DeviceBind b) { Joy = joy; Button = b.Button; Axis = b.Axis; Invert = b.Invert; }
    }

    // A joystick source as the .cfg or a version 1 export file holds it. Num 0 = any joystick.
    internal readonly struct LegacyBind
    {
        internal readonly string BindId, Identity;
        internal readonly int Num;
        internal readonly DeviceBind Bind;
        internal LegacyBind(string bindId, int num, string identity, DeviceBind bind)
        {
            BindId = bindId; Num = num; Identity = identity ?? string.Empty; Bind = bind;
        }
    }

    // The rules, free of Rewired and of storage so tools/tests drives them.
    internal static class DeviceProfiles
    {
        // Which profile belongs to each device (-1 = none), and which others drive it.
        internal sealed class Assignment
        {
            public int[] Own = Array.Empty<int>();
            public List<int>[] Legacy = Array.Empty<List<int>>();
        }

        // GUID, then product + vendor ID, then name. Each step covers every device before the
        // next starts, so a certain match is never lost to a weaker one, and a weaker value only counts
        // when exactly one unclaimed profile and one unclaimed device share it.
        internal static Assignment Match(IReadOnlyList<DeviceProfile> profiles, IReadOnlyList<DeviceId> devices)
        {
            var own = new int[devices.Count];
            for (int d = 0; d < own.Length; d++) own[d] = -1;
            var claimed = new bool[profiles.Count];

            for (int d = 0; d < devices.Count; d++)
                for (int p = 0; p < profiles.Count; p++)
                    if (!claimed[p] && !profiles[p].IsAny && !string.IsNullOrEmpty(devices[d].Guid) && profiles[p].Device.Guid == devices[d].Guid)
                    { own[d] = p; claimed[p] = true; break; }
            MatchUnique(profiles, devices, own, claimed, id => id.Hw, p => true);
            MatchUnique(profiles, devices, own, claimed, id => id.Name, p => true);
            // A converted profile keeps to the exact name: its binds may only work through the number.
            MatchUnique(profiles, devices, own, claimed, id => id.Model, p => p.LegacyNum == 0);

            var legacy = new List<int>[devices.Count];
            for (int d = 0; d < legacy.Length; d++) legacy[d] = new List<int>();
            for (int p = 0; p < profiles.Count; p++)
            {
                int d = claimed[p] ? -1 : LegacyTarget(profiles[p], devices);
                if (d >= 0) legacy[d].Add(p);
            }
            return new Assignment { Own = own, Legacy = legacy };
        }

        private static void MatchUnique(IReadOnlyList<DeviceProfile> profiles, IReadOnlyList<DeviceId> devices,
                                        int[] own, bool[] claimed, Func<DeviceId, string> value, Func<DeviceProfile, bool> eligible)
        {
            for (int d = 0; d < devices.Count; d++)
            {
                string v = value(devices[d]);
                if (own[d] >= 0 || string.IsNullOrEmpty(v)) continue;
                int sameDevices = 0, sameProfiles = 0, found = -1;
                for (int i = 0; i < devices.Count; i++) if (own[i] < 0 && value(devices[i]) == v) sameDevices++;
                for (int p = 0; p < profiles.Count; p++)
                    if (!claimed[p] && !profiles[p].IsAny && eligible(profiles[p]) && value(profiles[p].Device) == v) { sameProfiles++; found = p; }
                if (sameDevices != 1 || sameProfiles != 1) continue;
                own[d] = found;
                claimed[found] = true;
            }
        }

        // The device an unrecognized converted profile drives: the one at its number, unless only
        // another device carries its name. -1 = none.
        private static int LegacyTarget(DeviceProfile p, IReadOnlyList<DeviceId> devices)
        {
            if (p.LegacyNum < 1) return -1;
            int at = p.LegacyNum - 1;
            if (!string.IsNullOrEmpty(p.Device.Name) && !(at < devices.Count && devices[at].Name == p.Device.Name))
                for (int d = 0; d < devices.Count; d++)
                    if (devices[d].Name == p.Device.Name) return d;
            return at < devices.Count ? at : -1;
        }

        // Every source that fires each function now. On one device its own profile's bind for a function
        // hides a legacy profile's bind for the same function.
        internal static Dictionary<string, List<LiveBind>> Live(IReadOnlyList<DeviceProfile> profiles, Assignment a)
        {
            var live = new Dictionary<string, List<LiveBind>>(StringComparer.Ordinal);
            void Add(string id, int joy, DeviceBind b)
            {
                if (!live.TryGetValue(id, out List<LiveBind>? list)) live[id] = list = new List<LiveBind>(1);
                list.Add(new LiveBind(joy, b));
            }
            for (int d = 0; d < a.Own.Length; d++)
            {
                DeviceProfile? own = a.Own[d] >= 0 ? profiles[a.Own[d]] : null;
                if (own != null) foreach (var kv in own.Binds) Add(kv.Key, d, kv.Value);
                foreach (int p in a.Legacy[d])
                    foreach (var kv in profiles[p].Binds)
                        if (own == null || !own.Binds.ContainsKey(kv.Key)) Add(kv.Key, d, kv.Value);
                foreach (DeviceProfile any in profiles)
                    if (any.IsAny) foreach (var kv in any.Binds) Add(kv.Key, d, kv.Value);
            }
            return live;
        }

        // One profile per saved device. Binds with no recorded device are grouped by joystick number,
        // and so are identical devices the source gives no GUID for, since the number is all that
        // separates those.
        internal static List<DeviceProfile> Convert(IEnumerable<LegacyBind> rows)
        {
            var profiles = new List<DeviceProfile>();
            var byGroup = new Dictionary<string, DeviceProfile>(StringComparer.Ordinal);
            foreach (LegacyBind r in rows)
            {
                DeviceId dev = DeviceId.Parse(r.Identity);
                string group = r.Num <= 0 ? DeviceProfile.AnyId
                    : !string.IsNullOrEmpty(dev.Guid) ? "g" + dev.Guid
                    : "n" + r.Num + "|" + dev.Name;
                if (!byGroup.TryGetValue(group, out DeviceProfile? p))
                {
                    p = r.Num <= 0 ? new DeviceProfile { Id = DeviceProfile.AnyId, Name = "ANY DEVICE" }
                        : new DeviceProfile { Device = dev, LegacyNum = r.Num, Name = string.IsNullOrEmpty(dev.Name) ? "STICK " + r.Num : dev.Name };
                    byGroup[group] = p;
                    profiles.Add(p);
                }
                p.Binds[r.BindId] = r.Bind;
            }
            return profiles;
        }

        // Adds `from`'s binds to `to`. What `to` already has for a function stays.
        internal static void Fill(DeviceProfile to, DeviceProfile from)
        {
            foreach (var kv in from.Binds)
                if (!to.Binds.ContainsKey(kv.Key)) to.Binds[kv.Key] = kv.Value.Copy();
        }
    }
}
