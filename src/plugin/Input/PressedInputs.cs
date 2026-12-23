using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;

namespace NOXMFD
{
    // What is pressed right now, for the KEY page's highlight (GET /keybinds-pressed). Each entry names
    // the cell it lights: "key:<key name>", or "<device id>:B<button>".
    //
    // Keybinds.Poll writes it on the main thread and only while a page asks, so it costs nothing with the
    // KEY page closed. The HTTP threads read the finished text. BCL-only, so tools/tests drives it.
    internal static class PressedInputs
    {
        private const long WatchMs = 1000;   // a page asks about every 100 ms
        internal const long ShowMs = 300;    // a tap shorter than the page's interval still reaches it

        internal const string Unknown = "{}";   // nothing read since a page started asking

        private static long _askedMs = long.MinValue / 2;
        private static volatile string _json = Unknown;
        private static readonly Dictionary<string, long> _lastDown = new Dictionary<string, long>(StringComparer.Ordinal);
        private static readonly List<string> _expired = new List<string>();
        private static bool _changed, _deaf;

        internal static bool Watched(long nowMs) => nowMs - Volatile.Read(ref _askedMs) < WatchMs;

        // Any thread. After a pause the stored text dates from before it, so it is dropped.
        internal static string Ask(long nowMs)
        {
            if (!Watched(nowMs)) _json = Unknown;
            Volatile.Write(ref _askedMs, nowMs);
            return _json;
        }

        internal static void Down(string source, long nowMs)
        {
            _changed |= !_lastDown.ContainsKey(source);
            _lastDown[source] = nowMs;
        }

        // Ends a frame's Down calls. deaf = joystick input doesn't reach the game at the moment.
        internal static void Publish(long nowMs, bool deaf)
        {
            _expired.Clear();
            foreach (var kv in _lastDown) if (nowMs - kv.Value >= ShowMs) _expired.Add(kv.Key);
            foreach (string source in _expired) _lastDown.Remove(source);
            if (!_changed && _expired.Count == 0 && deaf == _deaf && _json != Unknown) return;
            _changed = false;
            _deaf = deaf;

            var sb = new StringBuilder("{\"on\":[");
            foreach (string source in _lastDown.Keys)
            {
                if (sb[sb.Length - 1] != '[') sb.Append(',');
                sb.Append('"').Append(JsonLite.EscapeJson(source)).Append('"');
            }
            _json = sb.Append(']').Append(deaf ? ",\"deaf\":true}" : "}").ToString();
        }
    }
}
