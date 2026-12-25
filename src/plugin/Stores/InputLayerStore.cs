using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace NOXMFD
{
    // The input layers (docs/input-layers.md): named sets of every bind, keyboard and controllers, one
    // of which the game uses. The controllers themselves are shared by all layers.
    //
    // A command names its layer by id: "" is the one the game uses, and one that no longer exists
    // refuses the command, so an edit meant for a deleted layer can't land in another.
    //
    // Static, plugin-lifetime. Everything here runs on the main thread except the readers of Current,
    // which the HTTP and SSE threads take as one finished snapshot. BCL-only behind
    // ConfigDir/LogWarning/LogInfo/Changed, so tools/tests drives the whole store.
    internal static class InputLayerStore
    {
        // ponytail: a fixed cap keeps /keybinds-config small; raise it if players need more. It only
        // stops new layers: loading never drops one.
        internal const int MaxLayers = 8;

        internal static string? ConfigDir;
        internal static Action<string>? LogWarning, LogInfo;
        internal static Action? Changed;   // the live binds or anything the KEY page shows changed

        internal static volatile InputLayersSnapshot Current = new InputLayersSnapshot();

        // The binds the .cfg holds, which the versions before input layers used.
        internal sealed class CfgBinds
        {
            public Dictionary<string, string> Keys = new Dictionary<string, string>(StringComparer.Ordinal);
            public List<LegacyBind> Joysticks = new List<LegacyBind>();
        }

        private static List<InputLayer> _layers = OnlyDefault();
        private static InputLayer _game = _layers[0];
        private static List<InputDevice> _known = new List<InputDevice>();
        private static List<DeviceId> _connected = new List<DeviceId>();
        private static InputDevices.Assignment _assigned = new InputDevices.Assignment();
        private static Dictionary<string, List<LiveBind>> _live = new Dictionary<string, List<LiveBind>>();
        // Off until Load has finished: a save before that would replace the player's file, or stand in
        // the way of the conversion, with a setup that lacks their binds.
        private static bool _mayWrite;

        internal static string FilePath => Path.Combine(ConfigDir ?? ".", "com.roque.NOXMFD.input-layers.json");
        private static string KeyLayersPath => Path.Combine(ConfigDir ?? ".", "com.roque.NOXMFD.key-layers.json");
        internal static IReadOnlyList<InputDevice> Known => _known;
        internal static IReadOnlyList<InputLayer> Layers => _layers;

        private static List<InputLayer> OnlyDefault() => new List<InputLayer> { new InputLayer { Id = InputLayer.DefaultId, Name = "DEFAULT" } };

        // ── load ─────────────────────────────────────────────────────────────────────────────

        // `cfg` is only called when there is no usable file: on the first start of a version with input
        // layers, or after the file and its .bak are both lost.
        internal static void Load(Func<CfgBinds> cfg)
        {
            _mayWrite = false;
            _connected = new List<DeviceId>();
            bool usable = Read(FilePath), writable = true;
            if (!usable)
            {
                bool damaged = File.Exists(FilePath);
                if (damaged) writable = SetAside();
                bool backup = Read(FilePath + ".bak");
                if (damaged || backup)
                    LogWarning?.Invoke($"[NOXMFD] input layers file missing or unreadable; using {(backup ? "its backup" : "the binds in the .cfg")}.");
                if (!backup) Convert(cfg());
            }
            _mayWrite = writable;
            Refresh();
            if (!usable) Save();
            Changed?.Invoke();
            LogInfo?.Invoke($"[NOXMFD] input layers: {string.Join(", ", _layers.Select(l => $"'{l.Name}' ({l.Keys.Count} key(s), {l.Binds.Values.Sum(b => b.Count)} device bind(s))"))}; the game uses '{_game.Name}'.");
        }

        // DEFAULT gets everything the .cfg has. A keyboard layer made for a remote browser becomes an
        // input layer with the same id, so that browser stays on it; it never had device binds. The
        // layout keys weren't part of one and worked in every browser, so it gets those from DEFAULT.
        private static void Convert(CfgBinds cfg)
        {
            _layers = OnlyDefault();
            _game = _layers[0];
            _known = new List<InputDevice>();
            foreach (var kv in cfg.Keys) if (kv.Value.Length > 0) _game.Keys[kv.Key] = kv.Value;
            foreach (DeviceSetup s in InputDevices.Convert(cfg.Joysticks))
            {
                Add(_game, s);
                LogInfo?.Invoke($"[NOXMFD] device '{s.Device.Name}': {s.Binds.Count} bind(s) carried over from joystick {s.Device.LegacyNum}.");
            }
            foreach (InputLayer l in ReadKeyLayers())
            {
                if (Find(l.Id) != null) continue;
                foreach (var kv in _game.Keys)
                    if (kv.Key.StartsWith("layout-", StringComparison.Ordinal) && !l.Keys.ContainsKey(kv.Key)) l.Keys[kv.Key] = kv.Value;
                l.Name = FreeLayerName(l.Name, null);
                _layers.Add(l);
            }
        }

        private static List<InputLayer> ReadKeyLayers()
        {
            try
            {
                if (File.Exists(KeyLayersPath))
                {
                    if (InputLayerJson.ParseKeyLayers(File.ReadAllText(KeyLayersPath)) is List<InputLayer> layers) return layers;
                    LogWarning?.Invoke("[NOXMFD] keyboard layers file unreadable, so its layers aren't carried over.");
                }
            }
            catch (Exception ex) { LogWarning?.Invoke($"[NOXMFD] keyboard layers file can't be read, so its layers aren't carried over: {ex.Message}"); }
            return new List<InputLayer>();
        }

        // Moves an unreadable file out of the way instead of letting the next save overwrite it. If even
        // that fails (another program holds it), nothing is saved this session.
        private static bool SetAside()
        {
            try
            {
                string aside = FilePath + ".unreadable";
                if (File.Exists(aside)) File.Delete(aside);
                File.Move(FilePath, aside);
                return true;
            }
            catch (Exception ex)
            {
                LogWarning?.Invoke($"[NOXMFD] input layers file can't be moved aside, so this session's keybind changes won't be saved: {ex.Message}");
                return false;
            }
        }

        private static bool Read(string path)
        {
            try
            {
                var skipped = new List<string>();
                if (!File.Exists(path) || !InputLayerJson.TryParseFile(File.ReadAllText(path), out string game, out var known, out var layers, skipped)) return false;
                if (skipped.Count > 0) LogWarning?.Invoke($"[NOXMFD] input layers file '{Path.GetFileName(path)}': left out {string.Join(", ", skipped)}.");
                _known = known;
                _layers = layers;
                _game = Find(game) ?? layers[0];
                return true;
            }
            catch (Exception ex)
            {
                LogWarning?.Invoke($"[NOXMFD] input layers file '{Path.GetFileName(path)}' can't be read: {ex.Message}");
                return false;
            }
        }

        // ── devices ──────────────────────────────────────────────────────────────────────────

        // The controllers connected now, in Rewired's order.
        internal static void SetDevices(List<DeviceId> connected)
        {
            _connected = connected;
            if (Refresh()) Save();
            Changed?.Invoke();
        }

        // Records what recognized devices look like now, so the next match is by GUID. True if anything
        // changed.
        private static bool Learn()
        {
            bool learned = false;
            for (int d = 0; d < _connected.Count; d++)
            {
                if (_assigned.Own[d] < 0) continue;
                InputDevice p = _known[_assigned.Own[d]];
                DeviceId was = p.Identity, now = _connected[d];
                learned |= p.LegacyNum != 0 || p.Hidden == Hidden.UntilConnected;
                p.LegacyNum = 0;
                if (p.Hidden == Hidden.UntilConnected) p.Hidden = Hidden.No;
                // A pad's identity is only its slot, so another slot is used but not recorded: the pad
                // in the recorded slot may still be on its way during startup.
                if (now.IsXInput && was.Guid != now.Guid) continue;
                if (was.Guid == now.Guid && was.Hw == now.Hw && was.Name == now.Name) continue;
                if (was.Guid != now.Guid) LogInfo?.Invoke($"[NOXMFD] device '{p.Name}': recognized '{now.Name}' under a new ID.");
                p.Identity = now;
                learned = true;
            }
            return learned;
        }

        // The 0-based position of the connected device a command names, by the id of the known device
        // that runs on it or by its own key. -1 = not connected.
        internal static int JoyOf(string? device)
        {
            if (string.IsNullOrEmpty(device) || device == InputDevice.AnyId) return -1;
            for (int d = 0; d < _connected.Count; d++)
                if (_connected[d].Key == device || DevicesAt(d).Any(k => k.Id == device)) return d;
            return -1;
        }

        // The known devices whose binds run on the connected one at `joy`, ANY DEVICE not included.
        private static IEnumerable<InputDevice> DevicesAt(int joy)
        {
            if (_assigned.Own[joy] >= 0) yield return _known[_assigned.Own[joy]];
            foreach (int k in _assigned.Legacy[joy]) yield return _known[k];
        }

        // The device columns a press on the connected device at `joy` belongs to.
        internal static IEnumerable<string> ColumnsOf(int joy) =>
            joy < _connected.Count ? DevicesAt(joy).Select(k => k.Id).Append(InputDevice.AnyId) : Enumerable.Empty<string>();

        internal static bool Rename(string? id, string? name)
        {
            InputDevice? p = Device(id);
            if (p == null || p.IsAny || ThemeColors.CleanName(name) is not string clean) return false;
            p.Name = FreeDeviceName(clean, p);
            return Commit();
        }

        // Leaves a device's column out of the KEY page, or shows it again. One hidden while unplugged
        // comes back by itself when it is connected. A connected device not known yet is added, so the
        // choice is remembered.
        internal static bool Hide(string? id, bool hide)
        {
            int joy = JoyOf(id);
            InputDevice? p = Device(id) ?? (joy >= 0 ? OwnDevice(joy) : null);
            if (p == null || p.IsAny) return false;
            p.Hidden = !hide ? Hidden.No : joy >= 0 ? Hidden.Yes : Hidden.UntilConnected;
            return Commit();
        }

        // Clears a device's binds in one layer or in all of them. The device itself stays known.
        internal static bool Reset(string? layerId, string? id, bool everyLayer)
        {
            InputLayer? layer = Layer(layerId);
            if (layer == null || Device(id) is not InputDevice p) return false;
            foreach (InputLayer l in _layers) if (everyLayer || l == layer) l.Binds.Remove(p.Id);
            // With no binds left there is nothing to run on the device that holds its old number.
            if (everyLayer) p.LegacyNum = 0;
            return Commit();
        }

        // Puts a device's binds on a connected one. copy = false: it is the same controller under another
        // ID, so what it has in every layer moves along. copy = true: another controller gets the same
        // binds in one layer, and each keeps its own from then on. What the connected one already has
        // for a function is kept either way.
        internal static bool Assign(string? layerId, string? id, string? connectedKey, bool copy)
        {
            InputDevice? from = Device(id);
            InputLayer? layer = Layer(layerId);
            int joy = _connected.FindIndex(d => d.Key == connectedKey);
            if (layer == null || from == null || from.IsAny || joy < 0) return false;
            InputDevice? own = _assigned.Own[joy] >= 0 ? _known[_assigned.Own[joy]] : null;
            // Moving the binds of a controller that is connected as itself would leave that one without any.
            if (own == from || (!copy && Array.IndexOf(_assigned.Own, _known.IndexOf(from)) >= 0)) return false;
            // Either answer settles what a carried-over device's binds belong to.
            from.LegacyNum = 0;
            if (!copy) from.Hidden = Hidden.No;   // it takes the place of a column that was in view
            if (copy) InputDevices.Fill(layer.On(own ?? OwnDevice(joy)), layer.On(from));
            else if (own == null) from.Identity = _connected[joy];
            else
            {
                foreach (InputLayer l in _layers) InputDevices.Fill(l.On(own), l.On(from));
                Forget(from);
            }
            return Commit();
        }

        // Stops a carried-over device's binds from running on the device that holds its old number.
        internal static bool Release(string? id)
        {
            InputDevice? p = Device(id);
            if (p == null || p.LegacyNum == 0) return false;
            p.LegacyNum = 0;
            return Commit();
        }

        // ── layers ───────────────────────────────────────────────────────────────────────────

        // The browser picks the id, so it can select the new layer at once (POST /command returns
        // nothing). copyFrom "" = an empty layer.
        internal static bool Create(string? id, string? name, string? copyFrom)
        {
            InputLayer? from = string.IsNullOrEmpty(copyFrom) ? new InputLayer() : Find(copyFrom);
            if (_layers.Count >= MaxLayers || !ValidId(id) || Find(id) != null || from == null || ThemeColors.CleanName(name) is not string clean) return false;
            _layers.Add(from.Copy(id!, FreeLayerName(clean, null)));
            return Commit();
        }

        internal static bool RenameLayer(string? id, string? name)
        {
            InputLayer? layer = Find(id);
            if (layer == null || ThemeColors.CleanName(name) is not string clean) return false;
            layer.Name = FreeLayerName(clean, layer);
            return Commit();
        }

        // The last one stays; deleting the one in use moves the game to the first of the others.
        internal static bool DeleteLayer(string? id)
        {
            InputLayer? layer = Find(id);
            if (layer == null || _layers.Count < 2) return false;
            _layers.Remove(layer);
            if (_game == layer) _game = _layers[0];
            return Commit();
        }

        internal static bool SelectLayer(string? id)
        {
            if (Find(id) is not InputLayer layer) return false;
            _game = layer;
            return Commit();
        }

        // ── bind edits ───────────────────────────────────────────────────────────────────────

        internal static bool HasLayer(string? layerId) => Layer(layerId) != null;
        internal static string KeyOf(string? layerId, string bindId) => Layer(layerId)?.Keys.TryGetValue(bindId, out string? key) == true ? key : string.Empty;

        // What fires each function on the devices connected now: in the game's layer, or in another one.
        internal static IReadOnlyList<LiveBind> LiveFor(string bindId) => _live.TryGetValue(bindId, out List<LiveBind>? l) ? l : (IReadOnlyList<LiveBind>)Array.Empty<LiveBind>();
        internal static Dictionary<string, List<LiveBind>> LiveIn(string? layerId) =>
            Layer(layerId) is not InputLayer layer ? new Dictionary<string, List<LiveBind>>()
                : layer == _game ? _live : InputDevices.Live(_known, _assigned, layer);

        // The keys of the binds listed; "" clears one.
        internal static bool SetKeys(string? layerId, IEnumerable<KeyValuePair<string, string>> keys)
        {
            if (Layer(layerId) is not InputLayer layer) return false;
            PutKeys(layer, keys);
            return Commit();
        }

        private static void PutKeys(InputLayer layer, IEnumerable<KeyValuePair<string, string>> keys)
        {
            foreach (var kv in keys)
                if (kv.Value.Length == 0) layer.Keys.Remove(kv.Key);
                else layer.Keys[kv.Key] = kv.Value;
        }

        // Gives a function a button or axis on the connected device at 0-based `joy`: in the column of
        // the known device named, or else in that controller's own, adding it if it has none. The functions
        // in `takeFrom` lose that button.
        internal static bool Set(string? layerId, string bindId, string? device, int joy, DeviceBind bind, IEnumerable<string>? takeFrom = null)
        {
            if (Layer(layerId) is not InputLayer layer || joy < 0 || joy >= _connected.Count) return false;
            foreach (string other in takeFrom ?? Array.Empty<string>())
                foreach (InputDevice d in DevicesAt(joy).Concat(_known.FindAll(k => k.IsAny)))
                    if (layer.On(d).TryGetValue(other, out DeviceBind? b) && b.Button == bind.Button) layer.On(d).Remove(other);
            layer.On(Device(device) ?? OwnDevice(joy))[bindId] = bind;
            return Commit();
        }

        // Clears a function on one device, or with none named on every device that is live now.
        internal static bool Clear(string? layerId, string bindId, string? device)
        {
            if (Layer(layerId) is not InputLayer layer) return false;
            bool any = false;
            foreach (InputDevice d in Named(device)) any |= layer.On(d).Remove(bindId);
            return any && Commit();
        }

        internal static bool SetInvert(string? layerId, string bindId, string? device, bool invert)
        {
            if (Layer(layerId) is not InputLayer layer) return false;
            bool any = false;
            foreach (InputDevice d in Named(device))
                if (layer.On(d).TryGetValue(bindId, out DeviceBind? b) && b.Axis >= 0 && b.Invert != invert) { b.Invert = invert; any = true; }
            return any && Commit();
        }

        private static List<InputDevice> Named(string? device)
        {
            if (!string.IsNullOrEmpty(device)) return _known.FindAll(k => k.Id == device);
            var live = new List<InputDevice>();
            for (int d = 0; d < _connected.Count; d++) live.AddRange(DevicesAt(d));
            live.AddRange(_known.FindAll(k => k.IsAny));
            return live;
        }

        // ── import ───────────────────────────────────────────────────────────────────────────

        // An export file's keys, and for a version 1 file its joystick binds. `listed` is every function
        // the file names: on the devices the file covers it gets exactly the file's binds. Other
        // devices are left alone.
        internal static bool Import(string? layerId, IEnumerable<KeyValuePair<string, string>> keys, IEnumerable<LegacyBind> joysticks, ICollection<string> listed)
        {
            if (Layer(layerId) is not InputLayer layer) return false;
            PutKeys(layer, keys);
            foreach (var (s, local) in PairWithLocal(InputDevices.Convert(joysticks)))
            {
                if (local == null) { Add(layer, s); continue; }
                Dictionary<string, DeviceBind> binds = layer.On(local);
                foreach (string id in listed) binds.Remove(id);
                foreach (var kv in s.Binds) binds[kv.Key] = kv.Value;
            }
            return Commit();
        }

        // Devices of a version 2 export file, as a JSON array. Each one's binds replace those the same
        // device has in this layer. All or nothing: one bad entry refuses the command before anything
        // changes. A device not known here is added, unless the file has no binds for it.
        internal static bool ImportDevices(string? layerId, string? json, out string error)
        {
            error = "no such layer";
            if (Layer(layerId) is not InputLayer layer || InputLayerJson.ParseSetups(json, out error) is not List<DeviceSetup> setups) return false;
            foreach (var (s, local) in PairWithLocal(setups))
            {
                if (local != null) layer.Binds[local.Id] = s.Binds;
                else if (s.Binds.Count > 0) Add(layer, s);
            }
            return Commit();
        }

        // Each incoming device with the local one it is, or null. Matched all together so two identical
        // devices in one file can't both land on the same local one.
        private static List<(DeviceSetup Incoming, InputDevice? Local)> PairWithLocal(List<DeviceSetup> incoming)
        {
            int[] own = InputDevices.Match(_known, incoming.ConvertAll(s => s.Device.IsAny ? default : s.Device.Identity)).Own;
            var pairs = new List<(DeviceSetup, InputDevice?)>();
            for (int i = 0; i < own.Length; i++)
                pairs.Add((incoming[i], incoming[i].Device.IsAny ? _known.Find(k => k.IsAny) : own[i] >= 0 ? _known[own[i]] : null));
            return pairs;
        }

        // ── internals ────────────────────────────────────────────────────────────────────────

        private static InputLayer? Find(string? id) => _layers.Find(l => l.Id == id);
        private static InputLayer? Layer(string? id) => string.IsNullOrEmpty(id) ? _game : Find(id);
        private static InputDevice? Device(string? id) => string.IsNullOrEmpty(id) ? null : _known.Find(k => k.Id == id);

        private static void Add(InputLayer layer, DeviceSetup s)
        {
            if (!s.Device.IsAny) { s.Device.Id = NewId(); s.Device.Name = FreeDeviceName(s.Device.Name, s.Device); }
            _known.Add(s.Device);
            layer.Binds[s.Device.Id] = s.Binds;
        }

        private static void Forget(InputDevice device)
        {
            _known.Remove(device);
            foreach (InputLayer l in _layers) l.Binds.Remove(device.Id);
        }

        private static InputDevice OwnDevice(int joy)
        {
            if (_assigned.Own[joy] >= 0) return _known[_assigned.Own[joy]];
            var p = new InputDevice { Id = NewId(), Identity = _connected[joy] };
            p.Name = FreeDeviceName(p.Identity.Name, p);
            _known.Add(p);
            return p;
        }

        private static string NewId()
        {
            int n = 1;
            while (_known.Exists(k => k.Id == "d" + n)) n++;
            return "d" + n;
        }

        // Browser-made ids: short, plain, so they're safe in JSON, localStorage and logs as they are.
        private static bool ValidId(string? id) =>
            id != null && id.Length >= 4 && id.Length <= 40 && id.All(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_');

        private static string FreeDeviceName(string name, InputDevice self) =>
            ThemeColors.UniqueName(ThemeColors.CleanName(name) ?? "DEVICE", _known.Where(k => k != self).Select(k => k.Name));
        private static string FreeLayerName(string name, InputLayer? self) =>
            ThemeColors.UniqueName(name, _layers.Where(l => l != self).Select(l => l.Name));

        // The label of what the page calls this device's button: "J1 B5", or "JOY 5" on a device the
        // page has no numbered column for.
        internal static string ButtonLabel(int joy, int button)
        {
            InputDevice? device = joy < 0 || joy >= _connected.Count ? null : DevicesAt(joy).FirstOrDefault();
            return device == null ? "JOY " + button : "J" + InputLayerJson.Place(_known, _known.IndexOf(device)) + " B" + button;
        }

        // Re-matches, rebuilds what readers see, and saves. Always true, so an edit can end with it.
        private static bool Commit()
        {
            Refresh();
            Save();
            Changed?.Invoke();
            return true;
        }

        // True if it recorded something that needs saving.
        private static bool Refresh()
        {
            _assigned = InputDevices.Match(_known, _connected);
            bool learned = Learn();
            _live = InputDevices.Live(_known, _assigned, _game);
            Current = InputLayerJson.BuildSnapshot(_game.Id, _known, _layers, _connected, _assigned);
            return learned;
        }

        private static void Save()
        {
            if (!_mayWrite) return;
            try { ConfigBackup.BackupIfExists(FilePath); File.WriteAllText(FilePath, InputLayerJson.BuildFile(_game.Id, _known, _layers)); }
            catch (Exception ex) { LogWarning?.Invoke($"[NOXMFD] failed to save the input layers, kept for this session only: {ex.Message}"); }
        }
    }
}
