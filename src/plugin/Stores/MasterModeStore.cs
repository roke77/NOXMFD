using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace NOXMFD
{
    internal sealed class MasterMode
    {
        public string Name = string.Empty;   // empty = the slot is empty
        // Screen name -> LayoutStore id. A screen that isn't listed is left as it is.
        public Dictionary<string, string> Screens = new Dictionary<string, string>(StringComparer.Ordinal);
        public int Hud;                      // HUD / TGT preset slot 1-5, 0 = leave the filters as they are
        public int Tgt;
        public string Combat = string.Empty; // "all" | "aa" | "ag", empty = leave the combat mode as it is
    }

    // Master modes (docs/master-mode.md): five fixed slots, each a named setup of every screen's layout,
    // the HUD and TGT filters and the combat mode. A slot holds references (a layout id, preset slot
    // numbers), so editing a layout or preset changes every mode that uses it.
    //
    // This is the data half; MasterModeSwitch applies a mode to the game, and each browser applies its
    // own screen's layout from StateJson. BCL-only behind the same ConfigDir/LogWarning seam as
    // ThemeStore, so tools/tests can drive the whole store.
    internal static class MasterModeStore
    {
        public const int SlotCount = 5;
        internal const int PresetCount = 5;          // HudPresetStore.SlotCount / TgtPresetStore.SlotCount
        internal const int MaxNameLength = 24;
        internal const int MaxScreenNameLength = 12;
        // ponytail: bounds the event every browser receives; raise it if someone runs more screens.
        internal const int MaxScreens = 16;
        private const int MaxLayoutIdLength = 64;
        private const string AutoNamePrefix = "MFD-";

        internal static string? ConfigDir;
        internal static Action<string>? LogWarning;

        private static MasterMode[] _modes = EmptyModes();
        // In memory only: a fresh game start has no active mode.
        private static int _active;
        private static long _stamp;

        // Server-thread-readable cache, same threading contract as ThemeStore.StateJson: mutators run on
        // the Unity main thread and rebuild it as their last step. `stamp` changes on every press, so a
        // browser can tell a new press from a state it has already acted on.
        internal static volatile string StateJson = "{\"active\":0,\"stamp\":\"\",\"modes\":[]}";

        private static string FilePath => Path.Combine(ConfigDir ?? ".", "com.roque.NOXMFD.master-modes.json");

        internal static MasterMode? Active => _active == 0 ? null : _modes[_active - 1];

        // ── lifecycle ────────────────────────────────────────────────────────────────────────

        public static void Load()
        {
            _modes = EmptyModes();
            _active = 0;
            _stamp = 0;
            if (File.Exists(FilePath))
            {
                try
                {
                    // Parse never throws: text that is no JSON object at all comes back as something else.
                    if (JsonLite.Parse(File.ReadAllText(FilePath)) is not Dictionary<string, object?> root)
                        throw new FormatException("not valid JSON");
                    if (root.TryGetValue("modes", out object? v) && v is List<object?> list)
                        for (int i = 0; i < SlotCount && i < list.Count; i++)
                            if (list[i] is Dictionary<string, object?> d)
                                _modes[i] = Parse(d.TryGetValue("name", out object? n) ? n as string : null, d);
                }
                catch (Exception ex)
                {
                    LogWarning?.Invoke($"[NOXMFD] master modes file unreadable, starting empty: {ex.Message}");
                    _modes = EmptyModes();
                }
            }
            Rebuild();
        }

        private static MasterMode[] EmptyModes()
        {
            var modes = new MasterMode[SlotCount];
            for (int i = 0; i < SlotCount; i++) modes[i] = new MasterMode();
            return modes;
        }

        // Shared by the file and master-mode.save, so a hand-edited file and a command get the same
        // checks. Anything out of range reads as "leave as is".
        private static MasterMode Parse(string? name, Dictionary<string, object?> d)
        {
            var mode = new MasterMode { Name = Clean(name, MaxNameLength) };
            if (mode.Name.Length == 0) return mode;
            mode.Hud = PresetSlot(d, "hud");
            mode.Tgt = PresetSlot(d, "tgt");
            string combat = d.TryGetValue("combat", out object? c) ? c as string ?? string.Empty : string.Empty;
            if (combat == "all" || combat == "aa" || combat == "ag") mode.Combat = combat;
            if (d.TryGetValue("screens", out object? s) && s is Dictionary<string, object?> screens)
                foreach (KeyValuePair<string, object?> kv in screens)
                {
                    if (mode.Screens.Count >= MaxScreens) break;
                    string screen = CleanScreenName(kv.Key);
                    if (screen.Length > 0 && kv.Value is string id && id.Length > 0 && id.Length <= MaxLayoutIdLength)
                        mode.Screens[screen] = id;
                }
            return mode;
        }

        private static int PresetSlot(Dictionary<string, object?> d, string key)
        {
            if (!d.TryGetValue(key, out object? v) || v is not double n) return 0;
            return n >= 1 && n <= PresetCount && n == Math.Floor(n) ? (int)n : 0;
        }

        // ── modes ────────────────────────────────────────────────────────────────────────────

        // dataJson is the editor's {screens, hud, tgt, combat}. Editing the active mode doesn't apply
        // it: the stamp only changes on a press.
        public static bool Save(int index, string? name, string? dataJson)
        {
            if (!ValidIndex(index) || string.IsNullOrEmpty(dataJson)) return false;
            if (JsonLite.Parse(dataJson!) is not Dictionary<string, object?> d) return false;
            MasterMode mode = Parse(name, d);
            if (mode.Name.Length == 0) return false;
            _modes[index - 1] = mode;
            Persist();
            return true;
        }

        public static bool Clear(int index)
        {
            if (!ValidIndex(index) || _modes[index - 1].Name.Length == 0) return false;
            _modes[index - 1] = new MasterMode();
            if (_active == index) _active = 0;
            Persist();
            return true;
        }

        // Makes a mode the active one, under a new stamp even when it already was: pressing it again
        // applies all of it again. An empty slot is refused.
        public static bool Activate(int index)
        {
            if (!ValidIndex(index) || _modes[index - 1].Name.Length == 0) return false;
            _active = index;
            // Browsers keep the last stamp across a game restart, so it has to differ from every earlier
            // one, not only from this session's.
            _stamp = Math.Max(_stamp + 1, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            Rebuild();
            return true;
        }

        private static bool ValidIndex(int index) => index >= 1 && index <= SlotCount;

        // ── screen names ─────────────────────────────────────────────────────────────────────

        internal static string CleanScreenName(string? name) => Clean(name, MaxScreenNameLength);

        // The name for a screen that has none: the lowest MFD-N no connected screen has and no mode
        // uses, so a new device never takes over the layouts of a screen that is only switched off.
        internal static string NextScreenName(ICollection<string> connected)
        {
            for (int n = 1; ; n++)
            {
                string name = AutoNamePrefix + n.ToString(CultureInfo.InvariantCulture);
                if (!connected.Contains(name) && !UsesScreen(name)) return name;
            }
        }

        private static bool UsesScreen(string name)
        {
            foreach (MasterMode m in _modes) if (m.Screens.ContainsKey(name)) return true;
            return false;
        }

        // Moves every mode's row from a screen's old name to its new one. A mode that already lists the
        // new name keeps that row, and the old one stays: it is how a screen takes back a name it lost.
        public static bool RenameScreen(string? from, string? to)
        {
            string oldName = CleanScreenName(from), newName = CleanScreenName(to);
            if (oldName.Length == 0 || newName.Length == 0 || oldName == newName) return false;
            bool changed = false;
            foreach (MasterMode m in _modes)
            {
                if (m.Screens.ContainsKey(newName) || !m.Screens.TryGetValue(oldName, out string? id)) continue;
                m.Screens.Remove(oldName);
                m.Screens[newName] = id!;
                changed = true;
            }
            if (changed) Persist();
            return changed;
        }

        // Letters, digits, punctuation and symbols, in capitals, cut to a length. No spaces: the name is
        // part of an address the player types or bookmarks. The surrogate halves of an emoji are none of
        // these, so the cut can't split one. MasterScreen.cleanName (master-screen.js) is the same rule.
        private static string Clean(string? raw, int max)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            var sb = new StringBuilder(max);
            foreach (char c in raw!)
                if (sb.Length < max && (char.IsLetterOrDigit(c) || char.IsPunctuation(c) || char.IsSymbol(c)))
                    sb.Append(char.ToUpperInvariant(c));
            return sb.ToString();
        }

        // ── output ───────────────────────────────────────────────────────────────────────────

        private static void Persist()
        {
            Rebuild();
            PresetSlots.WriteToDisk(FilePath, "{\"modes\":" + ModesJson() + "}", "master modes");
        }

        private static void Rebuild()
        {
            StateJson = "{\"active\":" + _active.ToString(CultureInfo.InvariantCulture) +
                        ",\"stamp\":\"" + (_stamp == 0 ? "" : _stamp.ToString(CultureInfo.InvariantCulture)) +
                        "\",\"modes\":" + ModesJson() + "}";
        }

        private static string ModesJson()
        {
            var sb = new StringBuilder(512);
            sb.Append('[');
            for (int i = 0; i < _modes.Length; i++)
            {
                if (i > 0) sb.Append(',');
                MasterMode m = _modes[i];
                sb.Append("{\"name\":\"").Append(JsonLite.EscapeJson(m.Name)).Append("\",\"screens\":{");
                bool first = true;
                foreach (KeyValuePair<string, string> kv in m.Screens)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":\"")
                      .Append(JsonLite.EscapeJson(kv.Value)).Append('"');
                }
                sb.Append("},\"hud\":").Append(m.Hud).Append(",\"tgt\":").Append(m.Tgt)
                  .Append(",\"combat\":\"").Append(m.Combat).Append("\"}");
            }
            return sb.Append(']').ToString();
        }
    }
}
