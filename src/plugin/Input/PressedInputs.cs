using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Threading;

namespace NOXMFD
{
    // The latest key and joystick presses, for the KEY page's highlight (GET /keybinds-pressed). Each names
    // the cell it lights: "key:<key name>", "<device id>:B<button>" or "<device id>:A<axis>". Only the press
    // counts and not how long it lasts, so a toggle switch left on shows once and not for as long as it is
    // on. An axis counts as pressed while it moves, wherever it rests, and its value goes with it.
    //
    // Keybinds.Poll writes it on the main thread and only while a page asks, so it costs nothing with the
    // KEY page closed. The HTTP threads read the finished text. BCL-only, so tools/tests drives it.
    internal static class PressedInputs
    {
        private const long WatchMs = 1000;   // a page asks every 100 ms or faster
        internal const long KeepMs = 1000;   // long enough for a page that asks late; it skips what it has seen

        private static long _askedMs = long.MinValue / 2;
        private static volatile string _json = "{\"seq\":0,\"on\":{}}";
        private static readonly Dictionary<string, (long Ms, int Seq, float? Axis)> _presses = new Dictionary<string, (long, int, float?)>(StringComparer.Ordinal);
        private static readonly List<string> _expired = new List<string>();
        private static int _seq;

        internal const float AxisStep = 0.05f;   // of a -1..1 range: above the jitter of a worn sensor
        private const float FineStep = 0.01f;    // once it moves: the page shows whole percents
        private const int SettleFrames = 3;      // Rewired can still read 0 right after input comes back
        private static readonly Dictionary<(int Joy, int Axis), (float From, float Told, long MovedMs)> _axes = new Dictionary<(int, int), (float, float, long)>();
        private static int _settle = SettleFrames;
        private static bool _changed, _deaf;

        internal static bool Watched(long nowMs) => nowMs - Volatile.Read(ref _askedMs) < WatchMs;

        internal static string Ask(long nowMs)   // any thread
        {
            Volatile.Write(ref _askedMs, nowMs);
            return _json;
        }

        internal static void Press(string source, long nowMs, float? axis = null)
        {
            _presses[source] = (nowMs, ++_seq, axis);
            _changed = true;
        }

        // Whether to report the axis: it moved by AxisStep, or by FineStep within KeepMs of that, so the last
        // value reported is where it stopped. joy = Rewired's id for the joystick, which stays the same while
        // it is connected.
        internal static bool AxisMoved(int joy, int axis, float value, long nowMs)
        {
            if (_settle > 0 || !_axes.TryGetValue((joy, axis), out var at))
            {
                _axes[(joy, axis)] = (value, value, long.MinValue / 2);
                return false;
            }
            if (Math.Abs(value - at.From) >= AxisStep) at = (value, value, nowMs);
            else if (nowMs - at.MovedMs < KeepMs && Math.Abs(value - at.Told) >= FineStep) at.Told = value;
            else return false;
            _axes[(joy, axis)] = at;
            return true;
        }

        // For the frames the axes aren't read, so where they are afterwards doesn't count as a move.
        internal static void ForgetAxes()
        {
            _axes.Clear();
            _settle = SettleFrames;
        }

        // Ends a frame's Press calls. deaf = joystick input doesn't reach the game at the moment.
        internal static void Publish(long nowMs, bool deaf)
        {
            if (_settle > 0) _settle--;
            _expired.Clear();
            foreach (var kv in _presses) if (nowMs - kv.Value.Ms >= KeepMs) _expired.Add(kv.Key);
            foreach (string source in _expired) _presses.Remove(source);
            if (!_changed && _expired.Count == 0 && deaf == _deaf) return;
            _changed = false;
            _deaf = deaf;

            var sb = new StringBuilder("{\"seq\":").Append(_seq.ToString(CultureInfo.InvariantCulture)).Append(",\"on\":{");
            foreach (var kv in _presses)
            {
                if (sb[sb.Length - 1] != '{') sb.Append(',');
                sb.Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":").Append(kv.Value.Seq.ToString(CultureInfo.InvariantCulture));
            }
            sb.Append('}');
            string sep = ",\"ax\":{";
            foreach (var kv in _presses)
            {
                if (!(kv.Value.Axis is float v)) continue;
                sb.Append(sep).Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":").Append(v.ToString("0.##", CultureInfo.InvariantCulture));
                sep = ",";
            }
            if (sep == ",") sb.Append('}');
            _json = sb.Append(deaf ? ",\"deaf\":true}" : "}").ToString();
        }
    }
}
