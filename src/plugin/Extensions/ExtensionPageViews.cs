using System;
using System.Collections.Generic;

namespace NOXMFD
{
    // Which extension pages each connected display shows right now, for Api.IsPageOpen
    // (docs/extension-page-kit.md section 2). A display reports its whole set (ext.view) on every
    // page/split/visibility change; the set lives exactly as long as that display's /stream
    // connection, so an extension never runs a heartbeat of its own.
    //
    // Locked rather than main-thread-only: reports arrive on the main thread (CommandDispatcher),
    // but the disconnect that drops them runs on an SSE worker (SseHub).
    internal static class ExtensionPageViews
    {
        // A display shows at most four portals; the cap only bounds a malformed report.
        private const int MaxPagesPerDisplay = 8;

        private static readonly Dictionary<string, HashSet<string>> _byCid =
            new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        private static readonly object _lock = new object();

        // pages: comma-separated extension ids; "" means the display shows none.
        internal static void Report(string cid, string? pages)
        {
            if (string.IsNullOrEmpty(cid)) return;
            var set = new HashSet<string>(StringComparer.Ordinal);
            foreach (string raw in (pages ?? string.Empty).Split(','))
            {
                string id = raw.Trim();
                if (id.Length > 0 && set.Count < MaxPagesPerDisplay) set.Add(id);
            }
            lock (_lock)
            {
                if (set.Count == 0) _byCid.Remove(cid);
                else _byCid[cid] = set;
            }
        }

        internal static void Drop(string cid)
        {
            lock (_lock) _byCid.Remove(cid);
        }

        internal static bool IsOpen(string id)
        {
            if (string.IsNullOrEmpty(id)) return false;
            lock (_lock)
            {
                foreach (var pages in _byCid.Values)
                    if (pages.Contains(id)) return true;
            }
            return false;
        }
    }
}
