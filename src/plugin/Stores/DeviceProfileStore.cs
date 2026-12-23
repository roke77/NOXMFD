using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace NOXMFD
{
    // The saved keybind profiles, one per controller (docs/keybind-device-profiles.md), and which of
    // them are live on the devices connected now.
    //
    // Static, plugin-lifetime. Everything here runs on the main thread except the readers of Current,
    // which the HTTP and SSE threads take as one finished snapshot. BCL-only behind
    // ConfigDir/LogWarning/LogInfo/Changed, so tools/tests drives the whole store.
    internal static class DeviceProfileStore
    {
        internal const int Version = 1;

        internal static string? ConfigDir;
        internal static Action<string>? LogWarning, LogInfo;
        internal static Action? Changed;   // the live binds or anything the KEY page shows changed

        // What /keybinds-config and /keybinds-export serve. Never mutated once published.
        internal sealed class Snapshot
        {
            // bind id -> its "joy" or "axis" array. d is the profile's 1-based place in Devices, 0 = ANY DEVICE.
            public Dictionary<string, string> Joy = new Dictionary<string, string>(StringComparer.Ordinal);
            public Dictionary<string, string> Axis = new Dictionary<string, string>(StringComparer.Ordinal);
            public string Devices = "[]", NewDevices = "[]", Export = "[]";
        }
        internal static volatile Snapshot Current = new Snapshot();

        private static List<DeviceProfile> _profiles = new List<DeviceProfile>();
        private static List<DeviceId> _devices = new List<DeviceId>();
        private static DeviceProfiles.Assignment _assigned = new DeviceProfiles.Assignment();
        private static Dictionary<string, List<LiveBind>> _live = new Dictionary<string, List<LiveBind>>();
        private static bool _mayWrite = true;

        internal static IReadOnlyList<DeviceProfile> Profiles => _profiles;
        internal static string FilePath => Path.Combine(ConfigDir ?? ".", "com.roque.NOXMFD.device-profiles.json");

        internal static IReadOnlyList<LiveBind> LiveFor(string bindId) =>
            _live.TryGetValue(bindId, out List<LiveBind>? l) ? l : (IReadOnlyList<LiveBind>)Array.Empty<LiveBind>();

        // ── load ─────────────────────────────────────────────────────────────────────────────

        // `legacy` supplies the .cfg's joystick binds and is only called when there is no usable profile
        // file: on the first start of a version with profiles, or after the file and its .bak are both lost.
        internal static void Load(Func<IEnumerable<LegacyBind>> legacy)
        {
            _mayWrite = true;
            _devices = new List<DeviceId>();
            List<DeviceProfile>? loaded = Read(FilePath);
            if (loaded != null) { _profiles = loaded; Refresh(); return; }
            bool damaged = File.Exists(FilePath);
            if (damaged) SetAside();
            loaded = Read(FilePath + ".bak");
            if (damaged || loaded != null)
                LogWarning?.Invoke($"[NOXMFD] device profiles file missing or unreadable; using {(loaded != null ? "its backup" : "the binds in the .cfg")}.");
            if (loaded != null) { _profiles = loaded; Commit(); return; }

            _profiles = DeviceProfiles.Convert(legacy());
            foreach (DeviceProfile p in _profiles)
            {
                if (!p.IsAny) p.Id = NewId();
                p.Name = FreeName(p.Name, p);
                LogInfo?.Invoke($"[NOXMFD] device profile '{p.Name}': {p.Binds.Count} bind(s) carried over from joystick {p.LegacyNum}.");
            }
            Commit();
        }

        // Moves an unreadable file out of the way instead of letting the next save overwrite it. If even
        // that fails (another program holds it), nothing is saved this session.
        private static void SetAside()
        {
            try
            {
                string aside = FilePath + ".unreadable";
                if (File.Exists(aside)) File.Delete(aside);
                File.Move(FilePath, aside);
            }
            catch (Exception ex)
            {
                _mayWrite = false;
                LogWarning?.Invoke($"[NOXMFD] device profiles file can't be moved aside, so this session's profile changes won't be saved: {ex.Message}");
            }
        }

        // null = missing, unreadable or cut short. JsonLite returns what it has from a cut-short file,
        // so the "end" member, written last, is what shows the file is whole.
        private static List<DeviceProfile>? Read(string path)
        {
            try
            {
                if (!File.Exists(path) || !(JsonLite.Parse(File.ReadAllText(path)) is Dictionary<string, object?> root) ||
                    !(root.TryGetValue("end", out object? end) && end is true) ||
                    !(root.TryGetValue("profiles", out object? l) && l is List<object?> list)) return null;
                var result = new List<DeviceProfile>();
                foreach (object? item in list)
                    if (ParseProfile(item, out _) is DeviceProfile p && p.Id.Length > 0 && !result.Exists(x => x.Id == p.Id)) result.Add(p);
                return result;
            }
            catch (Exception ex)
            {
                LogWarning?.Invoke($"[NOXMFD] device profiles file '{Path.GetFileName(path)}' can't be read: {ex.Message}");
                return null;
            }
        }

        // ── devices ──────────────────────────────────────────────────────────────────────────

        // The controllers connected now, in Rewired's order.
        internal static void SetDevices(List<DeviceId> devices)
        {
            _devices = devices;
            if (Refresh()) Save();
            Changed?.Invoke();
        }

        // Records what recognized devices look like now, so the next match is by GUID. True if anything
        // changed.
        private static bool Learn()
        {
            bool learned = false;
            for (int d = 0; d < _devices.Count; d++)
            {
                if (_assigned.Own[d] < 0) continue;
                DeviceProfile p = _profiles[_assigned.Own[d]];
                DeviceId was = p.Device, now = _devices[d];
                learned |= p.LegacyNum != 0;
                p.LegacyNum = 0;
                // A pad's identity is only its slot, so another slot is used but not recorded: the pad
                // in the recorded slot may still be on its way during startup.
                if (now.IsXInput && was.Guid != now.Guid) continue;
                if (was.Guid == now.Guid && was.Hw == now.Hw && was.Name == now.Name) continue;
                if (was.Guid != now.Guid) LogInfo?.Invoke($"[NOXMFD] device profile '{p.Name}': recognized '{now.Name}' under a new ID.");
                p.Device = now;
                learned = true;
            }
            return learned;
        }

        // ── bind edits ───────────────────────────────────────────────────────────────────────

        // Gives a function a button or axis on the device at 0-based `joy`, creating that device's
        // profile if it has none.
        internal static bool Set(string bindId, int joy, DeviceBind bind)
        {
            if (joy < 0 || joy >= _devices.Count) return false;
            OwnProfile(joy).Binds[bindId] = bind;
            Commit();
            return true;
        }

        // Clears a function in one profile, or with no profile named in every profile live now.
        internal static bool Clear(string bindId, string? profileId)
        {
            bool any = false;
            foreach (DeviceProfile p in string.IsNullOrEmpty(profileId) ? LiveProfiles(-1) : Named(profileId))
                any |= p.Binds.Remove(bindId);
            if (any) Commit();
            return any;
        }

        // Clears a function wherever this device's button fires it.
        internal static void ClearButton(string bindId, int joy, int button)
        {
            bool any = false;
            foreach (DeviceProfile p in LiveProfiles(joy))
                if (p.Binds.TryGetValue(bindId, out DeviceBind? b) && b.Button == button) any |= p.Binds.Remove(bindId);
            if (any) Commit();
        }

        internal static bool SetInvert(string bindId, string? profileId, bool invert)
        {
            bool any = false;
            foreach (DeviceProfile p in string.IsNullOrEmpty(profileId) ? LiveProfiles(-1) : Named(profileId))
                if (p.Binds.TryGetValue(bindId, out DeviceBind? b) && b.Axis >= 0 && b.Invert != invert) { b.Invert = invert; any = true; }
            if (any) Commit();
            return any;
        }

        // ── profile edits ────────────────────────────────────────────────────────────────────

        internal static bool Rename(string? id, string? name)
        {
            DeviceProfile? p = Find(id);
            if (p == null || p.IsAny || ThemeColors.CleanName(name) is not string clean) return false;
            p.Name = FreeName(clean, p);
            Commit();
            return true;
        }

        internal static bool Delete(string? id)
        {
            if (_profiles.RemoveAll(p => p.Id == id) == 0) return false;
            Commit();
            return true;
        }

        // Puts a profile on a connected device. copy = false: it is the same controller under another
        // ID, so the profile moves to it. copy = true: another controller gets the same binds and the
        // profile stays with its own. What the device already has for a function is kept either way.
        internal static bool Assign(string? id, string? deviceKey, bool copy)
        {
            DeviceProfile? p = Find(id);
            int joy = _devices.FindIndex(d => d.Key == deviceKey);
            if (p == null || p.IsAny || joy < 0) return false;
            DeviceProfile? own = _assigned.Own[joy] >= 0 ? _profiles[_assigned.Own[joy]] : null;
            // Moving the profile of a controller that is connected as itself would leave that one without binds.
            if (own == p || (!copy && Array.IndexOf(_assigned.Own, _profiles.IndexOf(p)) >= 0)) return false;
            // Either answer settles what a carried-over profile belongs to.
            p.LegacyNum = 0;
            if (copy) DeviceProfiles.Fill(own ?? OwnProfile(joy), p);
            else if (own == null) p.Device = _devices[joy];
            else { DeviceProfiles.Fill(own, p); _profiles.Remove(p); }
            Commit();
            return true;
        }

        // Stops a carried-over profile from driving the device that holds its old number.
        internal static bool Release(string? id)
        {
            DeviceProfile? p = Find(id);
            if (p == null || p.LegacyNum == 0) return false;
            p.LegacyNum = 0;
            Commit();
            return true;
        }

        // ── import ───────────────────────────────────────────────────────────────────────────

        // Profiles of a version 2 export file, as a JSON array. Each replaces the local profile of the
        // same device. All or nothing: one bad profile refuses the command before anything changes.
        internal static bool ImportProfiles(string? json, out string error)
        {
            error = "not a list of device profiles";
            if (!(JsonLite.Parse(json ?? string.Empty) is List<object?> list)) return false;
            var incoming = new List<DeviceProfile>(list.Count);
            foreach (object? item in list)
            {
                if (ParseProfile(item, out error) is not DeviceProfile p) return false;
                p.LegacyNum = 0;
                incoming.Add(p);
            }
            foreach (var (p, local) in PairWithLocal(incoming))
            {
                if (local == null) { AddImported(p); continue; }
                p.Id = local.Id;
                p.Device = local.Device;
                p.Name = p.IsAny ? local.Name : FreeName(p.Name, local);
                _profiles[_profiles.IndexOf(local)] = p;
            }
            Commit();
            return true;
        }

        // The joystick binds of a version 1 file. `listed` is every function the file names: it gets
        // exactly the file's binds in the profiles the file covers. Other devices' profiles are left alone.
        internal static void ImportLegacy(IEnumerable<LegacyBind> rows, ICollection<string> listed)
        {
            foreach (var (p, local) in PairWithLocal(DeviceProfiles.Convert(rows)))
            {
                if (local == null) { AddImported(p); continue; }
                foreach (string id in listed) local.Binds.Remove(id);
                foreach (var kv in p.Binds) local.Binds[kv.Key] = kv.Value;
            }
            Commit();
        }

        // Each incoming profile with the local one of the same device, or null. Matched all together so
        // two identical devices in one file can't both land on the same local profile.
        private static List<(DeviceProfile Incoming, DeviceProfile? Local)> PairWithLocal(List<DeviceProfile> incoming)
        {
            int[] own = DeviceProfiles.Match(_profiles, incoming.ConvertAll(p => p.IsAny ? default : p.Device)).Own;
            var pairs = new List<(DeviceProfile, DeviceProfile?)>();
            for (int i = 0; i < own.Length; i++)
                pairs.Add((incoming[i], incoming[i].IsAny ? _profiles.Find(p => p.IsAny) : own[i] >= 0 ? _profiles[own[i]] : null));
            return pairs;
        }

        private static void AddImported(DeviceProfile p)
        {
            if (!p.IsAny) { p.Id = NewId(); p.Name = FreeName(p.Name, p); }
            _profiles.Add(p);
        }

        // ── internals ────────────────────────────────────────────────────────────────────────

        private static DeviceProfile? Find(string? id) => _profiles.Find(p => p.Id == id);
        private static IEnumerable<DeviceProfile> Named(string? id) { if (Find(id) is DeviceProfile p) yield return p; }

        // The profiles that drive the device at `joy`, or any connected device for -1.
        private static List<DeviceProfile> LiveProfiles(int joy)
        {
            var list = new List<DeviceProfile>();
            for (int d = 0; d < _devices.Count; d++)
            {
                if (joy >= 0 && d != joy) continue;
                if (_assigned.Own[d] >= 0) list.Add(_profiles[_assigned.Own[d]]);
                foreach (int p in _assigned.Legacy[d]) list.Add(_profiles[p]);
            }
            list.AddRange(_profiles.FindAll(p => p.IsAny));
            return list;
        }

        private static DeviceProfile OwnProfile(int joy)
        {
            if (_assigned.Own[joy] >= 0) return _profiles[_assigned.Own[joy]];
            var p = new DeviceProfile { Id = NewId(), Device = _devices[joy] };
            p.Name = FreeName(p.Device.Name, p);
            _profiles.Add(p);
            return p;
        }

        private static string NewId()
        {
            int n = 1;
            while (_profiles.Exists(p => p.Id == "p" + n)) n++;
            return "p" + n;
        }

        private static string FreeName(string name, DeviceProfile self)
        {
            var taken = new List<string>();
            foreach (DeviceProfile p in _profiles) if (p != self) taken.Add(p.Name);
            return ThemeColors.UniqueName(ThemeColors.CleanName(name) ?? "DEVICE", taken);
        }

        // The label of what the page calls this device's button: "J1 B5", or "JOY 5" on a device with
        // no profile to number it by.
        internal static string ButtonLabel(int joy, int button)
        {
            int p = joy < 0 || joy >= _devices.Count ? -1
                : _assigned.Own[joy] >= 0 ? _assigned.Own[joy]
                : _assigned.Legacy[joy].Count > 0 ? _assigned.Legacy[joy][0] : -1;
            return p < 0 ? "JOY " + button : "J" + Place(p) + " B" + button;
        }

        // 1-based place among the profiles, ANY DEVICE not counted (0 is that one's).
        private static int Place(int index)
        {
            if (_profiles[index].IsAny) return 0;
            int n = 0;
            for (int i = 0; i <= index; i++) if (!_profiles[i].IsAny) n++;
            return n;
        }

        // Re-matches, rebuilds what readers see, and saves.
        private static void Commit()
        {
            Refresh();
            Save();
            Changed?.Invoke();
        }

        // True if it recorded something that needs saving.
        private static bool Refresh()
        {
            _assigned = DeviceProfiles.Match(_profiles, _devices);
            bool learned = Learn();
            _live = DeviceProfiles.Live(_profiles, _assigned);
            Current = BuildSnapshot();
            return learned;
        }

        private static Snapshot BuildSnapshot()
        {
            var joy = new Dictionary<string, StringBuilder>(StringComparer.Ordinal);
            var axis = new Dictionary<string, StringBuilder>(StringComparer.Ordinal);
            var devices = new StringBuilder("[");
            var export = new StringBuilder("[");
            for (int i = 0; i < _profiles.Count; i++)
            {
                DeviceProfile p = _profiles[i];
                int place = Place(i);
                foreach (var kv in p.Binds)
                {
                    var map = kv.Value.Axis >= 0 ? axis : joy;
                    if (!map.TryGetValue(kv.Key, out StringBuilder? sb)) map[kv.Key] = sb = new StringBuilder("[");
                    if (sb.Length > 1) sb.Append(',');
                    sb.Append("{\"d\":").Append(place);
                    if (kv.Value.Axis >= 0) sb.Append(",\"a\":").Append(kv.Value.Axis).Append(",\"inv\":").Append(kv.Value.Invert ? "true" : "false");
                    else sb.Append(",\"b\":").Append(kv.Value.Button);
                    sb.Append('}');
                }
                if (export.Length > 1) export.Append(",\n    ");
                AppendProfile(export, p, stored: false);
                if (p.IsAny) continue;
                int own = Array.IndexOf(_assigned.Own, i), legacy = Array.FindIndex(_assigned.Legacy, l => l.Contains(i));
                if (devices.Length > 1) devices.Append(',');
                devices.Append("{\"id\":\"").Append(p.Id)
                       .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(p.Name))
                       .Append("\",\"device\":\"").Append(JsonLite.EscapeJson(p.Device.Name))
                       .Append("\",\"on\":").Append(own >= 0 || legacy >= 0 ? "true" : "false");
                // The device it runs on without having been recognized: the page asks whether that is right.
                if (legacy >= 0)
                    devices.Append(",\"asks\":{\"key\":\"").Append(JsonLite.EscapeJson(_devices[legacy].Key))
                           .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(_devices[legacy].Name)).Append("\"}");
                else if (own >= 0) devices.Append(",\"key\":\"").Append(JsonLite.EscapeJson(_devices[own].Key)).Append('"');
                devices.Append('}');
            }
            var fresh = new StringBuilder("[");
            for (int d = 0; d < _devices.Count; d++)
            {
                if (_assigned.Own[d] >= 0) continue;
                if (fresh.Length > 1) fresh.Append(',');
                fresh.Append("{\"key\":\"").Append(JsonLite.EscapeJson(_devices[d].Key))
                     .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(_devices[d].Name)).Append("\"}");
            }
            var snap = new Snapshot
            {
                Devices = devices.Append(']').ToString(), NewDevices = fresh.Append(']').ToString(), Export = export.Append(']').ToString(),
            };
            foreach (var kv in joy) snap.Joy[kv.Key] = kv.Value.Append(']').ToString();
            foreach (var kv in axis) snap.Axis[kv.Key] = kv.Value.Append(']').ToString();
            return snap;
        }

        // stored: the profile file's form, which also keeps the id and the old joystick number.
        private static void AppendProfile(StringBuilder sb, DeviceProfile p, bool stored)
        {
            sb.Append('{');
            if (stored || p.IsAny) sb.Append("\"id\":\"").Append(p.Id).Append("\",");
            sb.Append("\"name\":\"").Append(JsonLite.EscapeJson(p.Name))
              .Append("\",\"device\":{\"guid\":\"").Append(JsonLite.EscapeJson(p.Device.Guid ?? string.Empty))
              .Append("\",\"hw\":\"").Append(JsonLite.EscapeJson(p.Device.Hw ?? string.Empty))
              .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(p.Device.Name ?? string.Empty)).Append("\"}");
            if (stored && p.LegacyNum > 0) sb.Append(",\"legacyNum\":").Append(p.LegacyNum);
            sb.Append(",\"binds\":{");
            bool first = true;
            foreach (var kv in p.Binds)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":{");
                if (kv.Value.Axis >= 0) sb.Append("\"axis\":").Append(kv.Value.Axis).Append(kv.Value.Invert ? ",\"invert\":true" : "");
                else sb.Append("\"joy\":").Append(kv.Value.Button);
                sb.Append('}');
            }
            sb.Append("}}");
        }

        // null with `error` set for anything that isn't a whole, valid profile.
        private static DeviceProfile? ParseProfile(object? value, out string error)
        {
            error = "not a device profile";
            if (!(value is Dictionary<string, object?> d) || !(d.TryGetValue("binds", out object? b) && b is Dictionary<string, object?> binds) ||
                ThemeColors.CleanName(Text(d, "name")) is not string name) return null;
            var dev = d.TryGetValue("device", out object? dv) ? dv as Dictionary<string, object?> : null;
            var p = new DeviceProfile
            {
                Id = Text(d, "id"), Name = name,
                Device = dev == null ? default : new DeviceId(Text(dev, "guid"), Text(dev, "hw"), Text(dev, "name")),
                LegacyNum = Math.Max(0, Index(d, "legacyNum")),
            };
            foreach (var kv in binds)
            {
                error = $"bad entry '{kv.Key}'";
                if (!(kv.Value is Dictionary<string, object?> e)) return null;
                var bind = new DeviceBind { Button = Index(e, "joy"), Axis = Index(e, "axis"), Invert = e.TryGetValue("invert", out object? inv) && inv is true };
                if ((bind.Button >= 0) == (bind.Axis >= 0)) return null;
                p.Binds[kv.Key] = bind;
            }
            error = string.Empty;
            return p;
        }

        private static string Text(Dictionary<string, object?> d, string key) => d.TryGetValue(key, out object? v) ? v as string ?? "" : "";
        private static int Index(Dictionary<string, object?> d, string key) =>
            d.TryGetValue(key, out object? v) && v is double n && n >= 0 && n <= 9999 && n == Math.Floor(n) ? (int)n : -1;

        private static void Save()
        {
            if (!_mayWrite) return;
            var sb = new StringBuilder("{\n  \"version\": ").Append(Version).Append(",\n  \"profiles\": [");
            for (int i = 0; i < _profiles.Count; i++)
            {
                sb.Append(i > 0 ? ",\n    " : "\n    ");
                AppendProfile(sb, _profiles[i], stored: true);
            }
            sb.Append("\n  ],\n  \"end\": true\n}\n");
            try { ConfigBackup.BackupIfExists(FilePath); File.WriteAllText(FilePath, sb.ToString()); }
            catch (Exception ex) { LogWarning?.Invoke($"[NOXMFD] failed to save the device profiles, kept for this session only: {ex.Message}"); }
        }
    }
}
