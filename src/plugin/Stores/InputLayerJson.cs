using System;
using System.Collections.Generic;
using System.Text;

namespace NOXMFD
{
    // What the HTTP threads read of the input layers: finished strings and copies, never mutated once
    // InputLayerStore publishes them.
    internal sealed class InputLayersSnapshot
    {
        internal sealed class View
        {
            public string Name = string.Empty;
            // Each by bind id. Joy and Axis hold JSON arrays, one entry per device: d is the device's
            // 1-based place in Devices, 0 = any device.
            public Dictionary<string, string> Keys = new Dictionary<string, string>(StringComparer.Ordinal);
            public Dictionary<string, string> Joy = new Dictionary<string, string>(StringComparer.Ordinal);
            public Dictionary<string, string> Axis = new Dictionary<string, string>(StringComparer.Ordinal);
            public string Setups = "[]";   // every device's binds, in the export file's form
        }

        public string Layer = InputLayer.DefaultId;   // the one the game uses
        public Dictionary<string, View> Views = new Dictionary<string, View>(StringComparer.Ordinal);
        public string Layers = "[]", Devices = "[]", NewDevices = "[]";

        private static readonly View Nothing = new View();
        internal View? Find(string? id) => Views.TryGetValue(string.IsNullOrEmpty(id) ? Layer : id!, out View? v) ? v : null;
        internal View Game => Find(null) ?? Nothing;
    }

    // The JSON of the input layers: the stored file, the served snapshot, and a device's binds as an
    // export file carries them. BCL-only.
    internal static class InputLayerJson
    {
        internal const int Version = 1;

        // ── stored file ──────────────────────────────────────────────────────────────────────

        internal static string BuildFile(string gameLayer, List<InputDevice> known, List<InputLayer> layers)
        {
            var sb = new StringBuilder("{\n  \"version\": ").Append(Version).Append(",\n  \"layer\": ");
            Quote(sb, gameLayer).Append(",\n  \"devices\": [");
            for (int i = 0; i < known.Count; i++)
            {
                sb.Append(i > 0 ? ",\n    " : "\n    ").Append("{\"id\":");
                Quote(sb, known[i].Id).Append(',');
                AppendDevice(sb, known[i]);
                if (known[i].LegacyNum > 0) sb.Append(",\"legacyNum\":").Append(known[i].LegacyNum);
                if (known[i].Hidden != Hidden.No) sb.Append(",\"hidden\":").Append((int)known[i].Hidden);
                sb.Append('}');
            }
            sb.Append("\n  ],\n  \"layers\": [");
            for (int i = 0; i < layers.Count; i++)
            {
                sb.Append(i > 0 ? ",\n    " : "\n    ").Append("{\"id\":");
                Quote(sb, layers[i].Id).Append(",\"name\":");
                Quote(sb, layers[i].Name).Append(",\n     \"keys\":");
                AppendMap(sb, layers[i].Keys, (b, v) => Quote(b, v)).Append(",\n     \"binds\":");
                AppendMap(sb, layers[i].Binds, AppendBinds).Append('}');
            }
            return sb.Append("\n  ],\n  \"end\": true\n}\n").ToString();
        }

        // False = cut short or not this file. JsonLite returns what it has from a cut-short file, so the
        // "end" member, written last, is what shows the file is whole. A single bad entry inside a whole
        // file is left out and named in `skipped`.
        internal static bool TryParseFile(string text, out string gameLayer, out List<InputDevice> known, out List<InputLayer> layers, List<string> skipped)
        {
            gameLayer = string.Empty;
            known = new List<InputDevice>();
            layers = new List<InputLayer>();
            if (!(JsonLite.Parse(text) is Dictionary<string, object?> root) || !(root.TryGetValue("end", out object? end) && end is true) ||
                !(root.TryGetValue("devices", out object? dl) && dl is List<object?> devices) ||
                !(root.TryGetValue("layers", out object? ll) && ll is List<object?> list)) return false;
            foreach (object? item in devices)
            {
                string id = item is Dictionary<string, object?> d ? Text(d, "id") : string.Empty;
                if (id.Length == 0 || known.Exists(k => k.Id == id) || ParseDevice(item) is not InputDevice device) { skipped.Add($"device '{id}'"); continue; }
                device.Id = id;
                device.LegacyNum = Math.Max(0, Index((Dictionary<string, object?>)item!, "legacyNum"));
                device.Hidden = (Hidden)Math.Min((int)Hidden.Yes, Math.Max(0, Index((Dictionary<string, object?>)item!, "hidden")));
                known.Add(device);
            }
            foreach (object? item in list)
            {
                var l = item as Dictionary<string, object?>;
                string id = l == null ? string.Empty : Text(l, "id");
                if (l == null || id.Length == 0 || layers.Exists(x => x.Id == id)) { skipped.Add($"layer '{id}'"); continue; }
                var layer = new InputLayer { Id = id, Name = ThemeColors.CleanName(Text(l, "name")) ?? "LAYER" };
                ReadKeys(l, layer.Keys);
                if (l.TryGetValue("binds", out object? b) && b is Dictionary<string, object?> perDevice)
                    foreach (var kv in perDevice)
                    {
                        if (known.Find(k => k.Id == kv.Key) is not InputDevice device) { skipped.Add($"binds of device '{kv.Key}'"); continue; }
                        ParseBinds(kv.Value, layer.On(device), out string error);
                        if (error.Length > 0) skipped.Add($"{error} on '{device.Name}'");
                    }
                layers.Add(layer);
            }
            gameLayer = Text(root, "layer");
            return layers.Count > 0;
        }

        // The keyboard-only layers of the versions before input layers. Null = not that file.
        internal static List<InputLayer>? ParseKeyLayers(string text)
        {
            if (!(JsonLite.Parse(text) is Dictionary<string, object?> root) || !(root.TryGetValue("layers", out object? l) && l is List<object?> list)) return null;
            var layers = new List<InputLayer>();
            foreach (object? item in list)
            {
                if (!(item is Dictionary<string, object?> d) || Text(d, "id") is not { Length: > 0 } id || layers.Exists(x => x.Id == id)) continue;
                var layer = new InputLayer { Id = id, Name = ThemeColors.CleanName(Text(d, "name")) ?? "LAYER" };
                ReadKeys(d, layer.Keys);
                layers.Add(layer);
            }
            return layers;
        }

        private static void ReadKeys(Dictionary<string, object?> layer, Dictionary<string, string> into)
        {
            if (layer.TryGetValue("keys", out object? k) && k is Dictionary<string, object?> keys)
                foreach (var kv in keys)
                    if (kv.Value is string key && key.Length > 0) into[kv.Key] = key;
        }

        // ── export file ──────────────────────────────────────────────────────────────────────

        // A device without binds is listed too: loading the file over the layer it came from then also
        // takes away what was bound on that device since.
        private static string BuildSetups(List<InputDevice> known, InputLayer layer)
        {
            var sb = new StringBuilder("[");
            foreach (InputDevice device in known)
            {
                layer.Binds.TryGetValue(device.Id, out Dictionary<string, DeviceBind>? binds);
                if (device.IsAny && (binds == null || binds.Count == 0)) continue;
                sb.Append(sb.Length > 1 ? ",\n    {" : "{");
                if (device.IsAny) sb.Append("\"id\":\"").Append(InputDevice.AnyId).Append("\",");
                AppendDevice(sb, device);
                sb.Append(",\"binds\":");
                AppendBinds(sb, binds ?? new Dictionary<string, DeviceBind>());
                sb.Append('}');
            }
            return sb.Append(']').ToString();
        }

        // Null with `error` set if anything in it is wrong, so a file is refused whole.
        internal static List<DeviceSetup>? ParseSetups(string? json, out string error)
        {
            error = "not a list of devices";
            if (!(JsonLite.Parse(json ?? string.Empty) is List<object?> list)) return null;
            var setups = new List<DeviceSetup>(list.Count);
            foreach (object? item in list)
            {
                error = "not a device with binds";
                if (ParseDevice(item) is not InputDevice device || !((Dictionary<string, object?>)item!).TryGetValue("binds", out object? binds)) return null;
                if (Text((Dictionary<string, object?>)item!, "id") == InputDevice.AnyId) device.Id = InputDevice.AnyId;
                var setup = new DeviceSetup { Device = device };
                ParseBinds(binds, setup.Binds, out error);
                if (error.Length > 0) return null;
                setups.Add(setup);
            }
            error = string.Empty;
            return setups;
        }

        // ── snapshot ─────────────────────────────────────────────────────────────────────────

        internal static InputLayersSnapshot BuildSnapshot(string gameLayer, List<InputDevice> known, List<InputLayer> layers,
                                                          List<DeviceId> connected, InputDevices.Assignment assigned)
        {
            var snap = new InputLayersSnapshot { Layer = gameLayer };
            var sb = new StringBuilder("[");
            foreach (InputLayer layer in layers)
            {
                var view = new InputLayersSnapshot.View
                {
                    Name = layer.Name, Keys = new Dictionary<string, string>(layer.Keys, StringComparer.Ordinal), Setups = BuildSetups(known, layer),
                };
                for (int i = 0; i < known.Count; i++)
                {
                    if (!layer.Binds.TryGetValue(known[i].Id, out Dictionary<string, DeviceBind>? binds)) continue;
                    int place = Place(known, i);
                    foreach (var kv in binds)
                    {
                        Dictionary<string, string> map = kv.Value.Axis >= 0 ? view.Axis : view.Joy;
                        string entry = "{\"d\":" + place + (kv.Value.Axis >= 0
                            ? ",\"a\":" + kv.Value.Axis + ",\"inv\":" + (kv.Value.Invert ? "true}" : "false}")
                            : ",\"b\":" + kv.Value.Button + "}");
                        map[kv.Key] = map.TryGetValue(kv.Key, out string? before) ? before.Substring(0, before.Length - 1) + "," + entry + "]" : "[" + entry + "]";
                    }
                }
                snap.Views[layer.Id] = view;
                sb.Append(sb.Length > 1 ? ",{\"id\":" : "{\"id\":");
                Quote(sb, layer.Id).Append(",\"name\":");
                Quote(sb, layer.Name).Append(",\"keys\":");
                AppendMap(sb, view.Keys, (b, v) => Quote(b, v)).Append(",\"joy\":");
                AppendMap(sb, view.Joy, (b, v) => b.Append(v)).Append(",\"axis\":");
                AppendMap(sb, view.Axis, (b, v) => b.Append(v)).Append('}');
            }
            snap.Layers = sb.Append(']').ToString();

            sb = new StringBuilder("[");
            for (int i = 0; i < known.Count; i++)
            {
                if (known[i].IsAny) continue;
                int own = Array.IndexOf(assigned.Own, i), legacy = Array.FindIndex(assigned.Legacy, l => l.Contains(i));
                sb.Append(sb.Length > 1 ? ",{\"id\":" : "{\"id\":");
                Quote(sb, known[i].Id).Append(",\"name\":");
                Quote(sb, known[i].Name).Append(",\"device\":");
                Quote(sb, known[i].Identity.Name).Append(",\"on\":").Append(own >= 0 || legacy >= 0 ? "true" : "false");
                if (known[i].Hidden != Hidden.No) sb.Append(",\"hidden\":true");
                // The device its binds run on without it having been recognized: the page asks whether that is right.
                if (legacy >= 0)
                {
                    sb.Append(",\"asks\":{");
                    AppendConnected(sb, connected[legacy]).Append('}');
                }
                else if (own >= 0) Quote(sb.Append(",\"key\":"), connected[own].Key);
                sb.Append('}');
            }
            snap.Devices = sb.Append(']').ToString();

            sb = new StringBuilder("[");
            for (int d = 0; d < connected.Count; d++)
                if (assigned.Own[d] < 0) AppendConnected(sb.Append(sb.Length > 1 ? ",{" : "{"), connected[d]).Append('}');
            snap.NewDevices = sb.Append(']').ToString();
            return snap;
        }

        // 1-based place among the known devices, ANY DEVICE not counted (0 is that one's).
        internal static int Place(List<InputDevice> known, int index)
        {
            if (known[index].IsAny) return 0;
            int n = 0;
            for (int i = 0; i <= index; i++) if (!known[i].IsAny) n++;
            return n;
        }

        // ── pieces ───────────────────────────────────────────────────────────────────────────

        private static StringBuilder AppendConnected(StringBuilder sb, DeviceId id)
        {
            Quote(sb.Append("\"key\":"), id.Key);
            return Quote(sb.Append(",\"name\":"), id.Name);
        }

        private static void AppendDevice(StringBuilder sb, InputDevice device)
        {
            Quote(sb.Append("\"name\":"), device.Name);
            Quote(sb.Append(",\"device\":{\"guid\":"), device.Identity.Guid);
            Quote(sb.Append(",\"hw\":"), device.Identity.Hw);
            Quote(sb.Append(",\"name\":"), device.Identity.Name).Append('}');
        }

        private static InputDevice? ParseDevice(object? value)
        {
            if (!(value is Dictionary<string, object?> d) || ThemeColors.CleanName(Text(d, "name")) is not string name) return null;
            var dev = d.TryGetValue("device", out object? dv) ? dv as Dictionary<string, object?> : null;
            return new InputDevice { Name = name, Identity = dev == null ? default : new DeviceId(Text(dev, "guid"), Text(dev, "hw"), Text(dev, "name")) };
        }

        private static void AppendBinds(StringBuilder sb, Dictionary<string, DeviceBind> binds) =>
            AppendMap(sb, binds, (b, v) =>
            {
                if (v.Axis >= 0) b.Append("{\"axis\":").Append(v.Axis).Append(v.Invert ? ",\"invert\":true}" : "}");
                else b.Append("{\"joy\":").Append(v.Button).Append('}');
            });

        // Reads every valid entry and names the last invalid one in `error`; whether that refuses the
        // whole thing is the caller's choice.
        private static void ParseBinds(object? value, Dictionary<string, DeviceBind> into, out string error)
        {
            error = string.Empty;
            if (!(value is Dictionary<string, object?> binds)) { error = "not a set of binds"; return; }
            foreach (var kv in binds)
            {
                var e = kv.Value as Dictionary<string, object?>;
                var bind = e == null ? new DeviceBind()
                    : new DeviceBind { Button = Index(e, "joy"), Axis = Index(e, "axis"), Invert = e.TryGetValue("invert", out object? inv) && inv is true };
                if ((bind.Button >= 0) == (bind.Axis >= 0)) error = $"bad entry '{kv.Key}'";
                else into[kv.Key] = bind;
            }
        }

        private static StringBuilder AppendMap<T>(StringBuilder sb, Dictionary<string, T> map, Action<StringBuilder, T> value)
        {
            sb.Append('{');
            bool first = true;
            foreach (var kv in map)
            {
                if (!first) sb.Append(',');
                first = false;
                Quote(sb, kv.Key).Append(':');
                value(sb, kv.Value);
            }
            return sb.Append('}');
        }

        private static StringBuilder Quote(StringBuilder sb, string? s) => sb.Append('"').Append(JsonLite.EscapeJson(s ?? string.Empty)).Append('"');
        private static string Text(Dictionary<string, object?> d, string key) => d.TryGetValue(key, out object? v) ? v as string ?? "" : "";
        private static int Index(Dictionary<string, object?> d, string key) =>
            d.TryGetValue(key, out object? v) && v is double n && n >= 0 && n <= 9999 && n == Math.Floor(n) ? (int)n : -1;
    }
}
