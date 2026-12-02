using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace NOXMFD
{
    internal sealed class KeyLayer
    {
        public string Id = string.Empty;
        public string Name = string.Empty;
        // bind id -> key name (Keybinds.KeyName form). A bind missing here is unbound in this layer.
        public Dictionary<string, string> Keys = new Dictionary<string, string>(StringComparer.Ordinal);
    }

    // Named keyboard layers for remote browsers (docs/keyboard-layers.md): a WSO on another PC keeps
    // their own keys for the remote keybind listener while the game PC keeps its own. Stored on the
    // game PC, so a layer survives a cleared browser and every device can pick it; each browser only
    // remembers which layer it uses (remote-keybinds.js). A layer is independent of the game PC's
    // keys: what it doesn't list is unbound.
    //
    // The browser picks the layer id on create, so it can select the new layer at once (POST
    // /command returns nothing). Which binds belong in a layer is the remote listener's call; this
    // store only checks that ids and key names are real, through the IsBind/IsKey seam.
    //
    // Static, plugin-lifetime. Mutators run on the main thread (CommandDispatcher.Drain); the HTTP and
    // SSE threads only read LayersJson. BCL-only behind ConfigDir/LogWarning/IsBind/IsKey/Changed, so
    // tools/tests drives the whole store.
    internal static class KeyLayerStore
    {
        // ponytail: a fixed cap keeps /keybinds-config small; raise it if players need more.
        internal const int MaxLayers = 8;
        internal const string DefaultName = "DEFAULT";  // the page's name for "no layer"; taken

        internal static string? ConfigDir;
        internal static Action<string>? LogWarning;
        internal static Func<string, bool> IsBind = _ => true;
        internal static Func<string, bool> IsKey = _ => true;
        internal static Action? Changed;   // bumps Keybinds.ConfigVersion so the SSE push carries it

        private static List<KeyLayer> _layers = new List<KeyLayer>();

        // The "layers" array of /keybinds-config. Rebuilt as each mutator's last step.
        internal static volatile string LayersJson = "[]";

        private static string FilePath => Path.Combine(ConfigDir ?? ".", "com.roque.NOXMFD.key-layers.json");

        public static void Load()
        {
            _layers = new List<KeyLayer>();
            if (File.Exists(FilePath))
            {
                try
                {
                    if (JsonLite.Parse(File.ReadAllText(FilePath)) is Dictionary<string, object?> root &&
                        root.TryGetValue("layers", out object? l) && l is List<object?> list)
                        foreach (object? item in list)
                            if (item is Dictionary<string, object?> d && _layers.Count < MaxLayers && Parse(d) is KeyLayer layer)
                                _layers.Add(layer);
                }
                catch (Exception ex)
                {
                    LogWarning?.Invoke($"[NOXMFD] keyboard layers file unreadable, starting with none: {ex.Message}");
                    _layers = new List<KeyLayer>();
                }
            }
            LayersJson = BuildJson();
        }

        // A stored layer; a key whose bind or name is no longer valid (a bind removed in a newer
        // version) is dropped rather than refusing the whole layer.
        private static KeyLayer? Parse(Dictionary<string, object?> d)
        {
            string id = d.TryGetValue("id", out object? i) ? i as string ?? "" : "";
            if (!ValidId(id) || _layers.Exists(x => x.Id == id)) return null;
            if (ThemeColors.CleanName(d.TryGetValue("name", out object? n) ? n as string : null) is not string name) return null;
            var layer = new KeyLayer { Id = id, Name = name };
            if (d.TryGetValue("keys", out object? k) && k is Dictionary<string, object?> keys)
                foreach (var kv in keys)
                    if (kv.Value is string key && key.Length > 0 && IsBind(kv.Key) && IsKey(key)) layer.Keys[kv.Key] = key;
            return layer;
        }

        // ── commands (main thread) ───────────────────────────────────────────────────────────

        // keysJson: the starting keys as a {bindId: keyName} object ("" or "{}" = an empty layer).
        public static bool Create(string? id, string? name, string? keysJson)
        {
            if (_layers.Count >= MaxLayers || !ValidId(id) || Find(id) != null ||
                ThemeColors.CleanName(name) is not string clean || ParseKeys(keysJson) is not Dictionary<string, string> keys) return false;
            var layer = new KeyLayer { Id = id!, Name = ThemeColors.UniqueName(clean, TakenNames(null)) };
            foreach (var kv in keys) if (kv.Value.Length > 0) layer.Keys[kv.Key] = kv.Value;
            _layers.Add(layer);
            Save();
            return true;
        }

        // An imported keybinds file's keys for this layer, as in Create; a "" key unbinds that function
        // here. Functions not listed keep their key, as a game PC import does.
        public static bool Import(string? id, string? keysJson)
        {
            KeyLayer? layer = Find(id);
            if (layer == null || ParseKeys(keysJson) is not Dictionary<string, string> keys) return false;
            foreach (var kv in keys)
                if (kv.Value.Length == 0) layer.Keys.Remove(kv.Key);
                else layer.Keys[kv.Key] = kv.Value;
            Save();
            return true;
        }

        public static bool Rename(string? id, string? name)
        {
            KeyLayer? layer = Find(id);
            if (layer == null || ThemeColors.CleanName(name) is not string clean) return false;
            layer.Name = ThemeColors.UniqueName(clean, TakenNames(layer.Id));
            Save();
            return true;
        }

        public static bool Delete(string? id)
        {
            if (_layers.RemoveAll(l => l.Id == id) == 0) return false;
            Save();
            return true;
        }

        // key "" clears the bind in this layer.
        public static bool SetKey(string? id, string? bind, string? key)
        {
            KeyLayer? layer = Find(id);
            if (layer == null || bind == null || !IsBind(bind)) return false;
            if (string.IsNullOrEmpty(key)) layer.Keys.Remove(bind);
            else if (IsKey(key!)) layer.Keys[bind] = key!;
            else return false;
            Save();
            return true;
        }

        // ── internals ────────────────────────────────────────────────────────────────────────

        private static KeyLayer? Find(string? id) => id == null ? null : _layers.Find(l => l.Id == id);

        // {bindId: keyName} sent by the page, or null if any entry is wrong: the whole command is
        // refused rather than half-applied. "" (or "{}") is no keys.
        private static Dictionary<string, string>? ParseKeys(string? keysJson)
        {
            var keys = new Dictionary<string, string>(StringComparer.Ordinal);
            if (string.IsNullOrEmpty(keysJson)) return keys;
            if (!(JsonLite.Parse(keysJson!) is Dictionary<string, object?> d)) return null;
            foreach (var kv in d)
            {
                if (!(kv.Value is string key) || !IsBind(kv.Key) || (key.Length > 0 && !IsKey(key))) return null;
                keys[kv.Key] = key;
            }
            return keys;
        }

        // Browser-made ids: short, plain, so they're safe in JSON, localStorage and logs as they are.
        private static bool ValidId(string? id)
        {
            if (id == null || id.Length < 4 || id.Length > 40) return false;
            foreach (char c in id)
                if (!(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') && c != '-' && c != '_') return false;
            return true;
        }

        private static IEnumerable<string> TakenNames(string? excludeId)
        {
            yield return DefaultName;
            foreach (KeyLayer l in _layers) if (l.Id != excludeId) yield return l.Name;
        }

        private static string BuildJson()
        {
            var sb = new StringBuilder(256);
            sb.Append('[');
            for (int i = 0; i < _layers.Count; i++)
            {
                KeyLayer l = _layers[i];
                if (i > 0) sb.Append(',');
                sb.Append("{\"id\":\"").Append(JsonLite.EscapeJson(l.Id))
                  .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(l.Name)).Append("\",\"keys\":{");
                bool first = true;
                foreach (var kv in l.Keys)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":\"").Append(JsonLite.EscapeJson(kv.Value)).Append('"');
                }
                sb.Append("}}");
            }
            return sb.Append(']').ToString();
        }

        private static void Save()
        {
            LayersJson = BuildJson();
            Changed?.Invoke();
            // Back up whatever was on disk BEFORE overwriting it — see RouteStore.Save's comment.
            try { ConfigBackup.BackupIfExists(FilePath); File.WriteAllText(FilePath, "{\"layers\":" + LayersJson + "}"); }
            catch (Exception ex) { LogWarning?.Invoke($"[NOXMFD] failed to persist keyboard layers: {ex.Message}"); }
        }
    }
}
