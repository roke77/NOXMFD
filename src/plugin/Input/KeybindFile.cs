using System;
using System.Collections.Generic;
using System.Text;

namespace NOXMFD
{
    // The KEY page's EXPORT/IMPORT file, so a setup carries over between installs, mod versions and PCs.
    // Version 2 is one input layer: its name, every bind's keyboard key by bind id, and every device's
    // binds in the form InputLayerJson writes and reads ("profiles"). Version 1 holds one joystick
    // source per bind beside the key.
    // A field left out means that source is unset. BCL-only so tools/tests links it directly.
    internal static class KeybindFile
    {
        internal const string Format = "noxmfd-keybinds";
        internal const int Version = 2;

        internal sealed class Entry
        {
            public string Key = string.Empty;      // Keybinds.KeyName form ("LeftAlt+Alpha1"), "" = none
            // Version 1 only:
            public int Joy = -1, JoyNum;           // Rewired button index (-1 = none), joystick number
            public string JoyDev = string.Empty;   // DeviceId.Parse form
            public int Axis = -1, AxisNum;
            public string AxisDev = string.Empty;
            public bool Invert;
        }

        // One bind per line, so a diff or a hand edit of the file stays readable.
        internal static string Build(string layer, IEnumerable<KeyValuePair<string, string>> keys, string setupsJson)
        {
            var sb = new StringBuilder(4096);
            sb.Append("{\n  \"format\": \"").Append(Format).Append("\",\n  \"version\": ").Append(Version)
              .Append(",\n  \"layer\": \"").Append(JsonLite.EscapeJson(layer)).Append("\",\n  \"binds\": {");
            bool first = true;
            foreach (var kv in keys)
            {
                sb.Append(first ? "\n" : ",\n").Append("    \"").Append(JsonLite.EscapeJson(kv.Key)).Append("\": {");
                first = false;
                if (kv.Value.Length > 0) sb.Append("\"key\": \"").Append(JsonLite.EscapeJson(kv.Value)).Append('"');
                sb.Append('}');
            }
            return sb.Append("\n  },\n  \"profiles\": ").Append(setupsJson).Append("\n}\n").ToString();
        }

        // The file's binds by id, or null with `error` set. Strict about shape and types so a wrong
        // file is refused whole rather than half-applied; key names are left to Keybinds to check,
        // since only it can resolve them to Unity KeyCodes.
        internal static Dictionary<string, Entry>? Parse(string? text, out int version, out string error)
        {
            error = string.Empty;
            version = 0;
            if (!(JsonLite.Parse(text ?? string.Empty) is Dictionary<string, object?> root) ||
                !(root.TryGetValue("format", out object? f) && f as string == Format))
            { error = "not a keybinds file"; return null; }
            if (!(root.TryGetValue("version", out object? v) && v is double ver && ver >= 1 && ver <= Version))
            { error = "unsupported version"; return null; }
            version = (int)ver;
            if (!(root.TryGetValue("binds", out object? b) && b is Dictionary<string, object?> binds))
            { error = "no binds"; return null; }

            var result = new Dictionary<string, Entry>(StringComparer.Ordinal);
            foreach (var kv in binds)
            {
                var e = new Entry();
                if (!(kv.Value is Dictionary<string, object?> o) ||
                    !TryStr(o, "key", ref e.Key) ||
                    !TryInt(o, "joy", 0, ref e.Joy) || !TryInt(o, "joyNum", 0, ref e.JoyNum) || !TryStr(o, "joyDev", ref e.JoyDev) ||
                    !TryInt(o, "axis", 0, ref e.Axis) || !TryInt(o, "axisNum", 0, ref e.AxisNum) || !TryStr(o, "axisDev", ref e.AxisDev) ||
                    !TryBool(o, "invert", ref e.Invert))
                { error = $"bad entry '{kv.Key}'"; return null; }
                result[kv.Key] = e;
            }
            return result;
        }

        // Each Try* leaves the default when the field is absent and fails only on a wrong type/range.
        private static bool TryStr(Dictionary<string, object?> o, string name, ref string value)
        {
            if (!o.TryGetValue(name, out object? x)) return true;
            if (!(x is string s)) return false;
            value = s;
            return true;
        }

        private static bool TryInt(Dictionary<string, object?> o, string name, int min, ref int value)
        {
            if (!o.TryGetValue(name, out object? x)) return true;
            if (!(x is double d) || d != Math.Floor(d) || d < min || d > 9999) return false;
            value = (int)d;
            return true;
        }

        private static bool TryBool(Dictionary<string, object?> o, string name, ref bool value)
        {
            if (!o.TryGetValue(name, out object? x)) return true;
            if (!(x is bool v)) return false;
            value = v;
            return true;
        }
    }
}
