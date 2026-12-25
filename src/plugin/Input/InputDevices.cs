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

    // Whether the KEY page leaves out a device's column. Its binds work either way.
    internal enum Hidden { No, UntilConnected, Yes }

    // A controller the mod knows (docs/input-layers.md). It is the same one in every input layer; its
    // binds are the layer's.
    internal sealed class InputDevice
    {
        internal const string AnyId = "any";   // stands for every device

        public string Id = string.Empty;
        public string Name = string.Empty;     // the player's name for it
        public DeviceId Identity;
        // The joystick number its binds had in the .cfg, 0 = none. Set by the conversion and dropped
        // the first time the device is recognized. Until then its binds drive whatever device holds
        // the number, because that is what made them work before the conversion.
        public int LegacyNum;
        public Hidden Hidden;

        internal bool IsAny => Id == AnyId;
    }

    // One whole set of binds: the keyboard's and every device's.
    internal sealed class InputLayer
    {
        internal const string DefaultId = "default";   // the layer made from the .cfg

        public string Id = string.Empty;
        public string Name = string.Empty;
        // bind id -> key name (Keybinds.KeyName form). Ids and names this version doesn't have stay in
        // here and in Binds untouched, so a version change loses nothing.
        public Dictionary<string, string> Keys = new Dictionary<string, string>(StringComparer.Ordinal);
        // device id -> bind id -> button or axis
        public Dictionary<string, Dictionary<string, DeviceBind>> Binds = new Dictionary<string, Dictionary<string, DeviceBind>>(StringComparer.Ordinal);

        internal Dictionary<string, DeviceBind> On(InputDevice device)
        {
            if (!Binds.TryGetValue(device.Id, out Dictionary<string, DeviceBind>? b))
                Binds[device.Id] = b = new Dictionary<string, DeviceBind>(StringComparer.Ordinal);
            return b;
        }

        internal InputLayer Copy(string id, string name)
        {
            var copy = new InputLayer { Id = id, Name = name, Keys = new Dictionary<string, string>(Keys, StringComparer.Ordinal) };
            foreach (var device in Binds)
            {
                var binds = new Dictionary<string, DeviceBind>(StringComparer.Ordinal);
                foreach (var kv in device.Value) binds[kv.Key] = kv.Value.Copy();
                copy.Binds[device.Key] = binds;
            }
            return copy;
        }
    }

    // One device with its binds in one layer, as the .cfg conversion makes them and a file carries them.
    internal sealed class DeviceSetup
    {
        public InputDevice Device = new InputDevice();
        public Dictionary<string, DeviceBind> Binds = new Dictionary<string, DeviceBind>(StringComparer.Ordinal);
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
    internal static class InputDevices
    {
        // Which known device each connected one is (-1 = none), and which others drive it.
        internal sealed class Assignment
        {
            public int[] Own = Array.Empty<int>();
            public List<int>[] Legacy = Array.Empty<List<int>>();
        }

        // GUID, then product + vendor ID, then name. Each step covers every device before the
        // next starts, so a certain match is never lost to a weaker one, and a weaker value only counts
        // when exactly one unclaimed known device and one unclaimed connected one share it.
        internal static Assignment Match(IReadOnlyList<InputDevice> known, IReadOnlyList<DeviceId> devices)
        {
            var own = new int[devices.Count];
            for (int d = 0; d < own.Length; d++) own[d] = -1;
            var claimed = new bool[known.Count];

            for (int d = 0; d < devices.Count; d++)
                for (int p = 0; p < known.Count; p++)
                    if (!claimed[p] && !known[p].IsAny && !string.IsNullOrEmpty(devices[d].Guid) && known[p].Identity.Guid == devices[d].Guid)
                    { own[d] = p; claimed[p] = true; break; }
            MatchUnique(known, devices, own, claimed, id => id.Hw, p => true);
            MatchUnique(known, devices, own, claimed, id => id.Name, p => true);
            // A converted device keeps to the exact name: its binds may only work through the number.
            MatchUnique(known, devices, own, claimed, id => id.Model, p => p.LegacyNum == 0);

            var legacy = new List<int>[devices.Count];
            for (int d = 0; d < legacy.Length; d++) legacy[d] = new List<int>();
            for (int p = 0; p < known.Count; p++)
            {
                int d = claimed[p] ? -1 : LegacyTarget(known[p], devices);
                if (d >= 0) legacy[d].Add(p);
            }
            return new Assignment { Own = own, Legacy = legacy };
        }

        private static void MatchUnique(IReadOnlyList<InputDevice> known, IReadOnlyList<DeviceId> devices,
                                        int[] own, bool[] claimed, Func<DeviceId, string> value, Func<InputDevice, bool> eligible)
        {
            for (int d = 0; d < devices.Count; d++)
            {
                string v = value(devices[d]);
                if (own[d] >= 0 || string.IsNullOrEmpty(v)) continue;
                int sameDevices = 0, sameKnown = 0, found = -1;
                for (int i = 0; i < devices.Count; i++) if (own[i] < 0 && value(devices[i]) == v) sameDevices++;
                for (int p = 0; p < known.Count; p++)
                    if (!claimed[p] && !known[p].IsAny && eligible(known[p]) && value(known[p].Identity) == v) { sameKnown++; found = p; }
                if (sameDevices != 1 || sameKnown != 1) continue;
                own[d] = found;
                claimed[found] = true;
            }
        }

        // The connected device that runs an unrecognized converted one's binds: the one at its number,
        // unless only another device carries its name. -1 = none.
        private static int LegacyTarget(InputDevice p, IReadOnlyList<DeviceId> devices)
        {
            if (p.LegacyNum < 1) return -1;
            int at = p.LegacyNum - 1;
            if (!string.IsNullOrEmpty(p.Identity.Name) && !(at < devices.Count && devices[at].Name == p.Identity.Name))
                for (int d = 0; d < devices.Count; d++)
                    if (devices[d].Name == p.Identity.Name) return d;
            return at < devices.Count ? at : -1;
        }

        // Every source that fires each function in a layer now. On one connected device its own binds
        // hide a converted device's bind for the same function.
        internal static Dictionary<string, List<LiveBind>> Live(IReadOnlyList<InputDevice> known, Assignment a, InputLayer layer)
        {
            var live = new Dictionary<string, List<LiveBind>>(StringComparer.Ordinal);
            void Add(InputDevice from, int joy, Dictionary<string, DeviceBind>? hiddenBy)
            {
                if (!layer.Binds.TryGetValue(from.Id, out Dictionary<string, DeviceBind>? binds)) return;
                foreach (var kv in binds)
                {
                    if (hiddenBy != null && hiddenBy.ContainsKey(kv.Key)) continue;
                    if (!live.TryGetValue(kv.Key, out List<LiveBind>? list)) live[kv.Key] = list = new List<LiveBind>(1);
                    list.Add(new LiveBind(joy, kv.Value));
                }
            }
            for (int d = 0; d < a.Own.Length; d++)
            {
                Dictionary<string, DeviceBind>? own = null;
                if (a.Own[d] >= 0)
                {
                    Add(known[a.Own[d]], d, null);
                    layer.Binds.TryGetValue(known[a.Own[d]].Id, out own);
                }
                foreach (int k in a.Legacy[d]) Add(known[k], d, own);
                foreach (InputDevice any in known)
                    if (any.IsAny) Add(any, d, null);
            }
            return live;
        }

        // One device per saved identity. Binds with no recorded device are grouped by joystick number,
        // and so are identical devices the source gives no GUID for, since the number is all that
        // separates those. Only ANY DEVICE gets its id here.
        internal static List<DeviceSetup> Convert(IEnumerable<LegacyBind> rows)
        {
            var setups = new List<DeviceSetup>();
            var byGroup = new Dictionary<string, DeviceSetup>(StringComparer.Ordinal);
            foreach (LegacyBind r in rows)
            {
                DeviceId dev = DeviceId.Parse(r.Identity);
                string group = r.Num <= 0 ? InputDevice.AnyId
                    : !string.IsNullOrEmpty(dev.Guid) ? "g" + dev.Guid
                    : "n" + r.Num + "|" + dev.Name;
                if (!byGroup.TryGetValue(group, out DeviceSetup? s))
                {
                    s = new DeviceSetup
                    {
                        Device = r.Num <= 0 ? new InputDevice { Id = InputDevice.AnyId, Name = "ANY DEVICE" }
                            : new InputDevice { Identity = dev, LegacyNum = r.Num, Name = string.IsNullOrEmpty(dev.Name) ? "STICK " + r.Num : dev.Name },
                    };
                    byGroup[group] = s;
                    setups.Add(s);
                }
                s.Binds[r.BindId] = r.Bind;
            }
            return setups;
        }

        // Adds `from`'s binds to `to`. What `to` already has for a function stays.
        internal static void Fill(Dictionary<string, DeviceBind> to, Dictionary<string, DeviceBind> from)
        {
            foreach (var kv in from)
                if (!to.ContainsKey(kv.Key)) to[kv.Key] = kv.Value.Copy();
        }
    }
}
