using System;
using System.Collections.Generic;
using System.Text;

namespace NOXMFD
{
    // The name and view each connected screen reports, which is what master modes refer to
    // (docs/master-mode.md). Kept on the live connection only: the browser stores its own name and
    // reports it on every connect.
    internal static class ScreenNames
    {
        // {"screens":[{"cid":..,"name":..,"view":"classic"|"f35"}]}, sent to every browser as the
        // `screens` event. A screen that asked for an automatic name finds it here by its own cid.
        internal static volatile string StateJson = "{\"screens\":[]}";

        // Report/Rename run on the main thread, a disconnect on that connection's own thread.
        private static readonly object _lock = new object();

        // screen.name. An empty name asks for an automatic one.
        internal static void Report(string cid, string name, string view)
        {
            string clean = MasterModeStore.CleanScreenName(name);
            if (clean.Length == 0) clean = NameOf(cid);
            if (clean.Length == 0) clean = MasterModeStore.NextScreenName(NamesExcept(cid));
            Set(cid, clean, view == "f35" ? "f35" : "classic");
        }

        // screen.rename. The master modes follow the screen to its new name, unless another connected
        // screen still has the old one.
        internal static bool Rename(string cid, string name)
        {
            string from = NameOf(cid), to = MasterModeStore.CleanScreenName(name);
            if (from.Length == 0 || to.Length == 0) return false;
            Set(cid, to, null);
            if (!NamesExcept(cid).Contains(from)) MasterModeStore.RenameScreen(from, to);
            return true;
        }

        internal static void Rebuild()
        {
            lock (_lock)
            {
                var sb = new StringBuilder("{\"screens\":[");
                bool first = true;
                foreach (SseHub.MfdInstance it in SseHub.Instances())
                {
                    if (it.ScreenName.Length == 0) continue;
                    if (!first) sb.Append(',');
                    first = false;
                    sb.Append("{\"cid\":\"").Append(JsonLite.EscapeJson(it.Cid))
                      .Append("\",\"name\":\"").Append(JsonLite.EscapeJson(it.ScreenName))
                      .Append("\",\"view\":\"").Append(it.View).Append("\"}");
                }
                StateJson = sb.Append("]}").ToString();
            }
        }

        private static void Set(string cid, string name, string? view)
        {
            lock (_lock)
                foreach (SseHub.MfdInstance it in SseHub.Instances())
                {
                    if (!string.Equals(it.Cid, cid, StringComparison.Ordinal)) continue;
                    it.ScreenName = name;
                    if (view != null) it.View = view;
                }
            Rebuild();
        }

        private static string NameOf(string cid)
        {
            foreach (SseHub.MfdInstance it in SseHub.Instances())
                if (string.Equals(it.Cid, cid, StringComparison.Ordinal) && it.ScreenName.Length > 0) return it.ScreenName;
            return string.Empty;
        }

        private static HashSet<string> NamesExcept(string cid)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (SseHub.MfdInstance it in SseHub.Instances())
                if (!string.Equals(it.Cid, cid, StringComparison.Ordinal)) names.Add(it.ScreenName);
            return names;
        }
    }
}
