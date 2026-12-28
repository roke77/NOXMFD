using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace NOXMFD
{
    internal static class SseHub
    {
        // The loop ticks at CursorTickMs (the MAP cursor's rate — a continuous analog signal, so
        // latency here is felt directly as a heavy, lagging crosshair) and emits the telemetry frame
        // every FrameEveryMs. 10 Hz for telemetry both during a mission and at the main menu, where
        // SOI focus changes must still feel immediate.
        private const int CursorTickMs = 16;    // ~60 Hz, but only ~60 bytes and only when it changes
        private const int FrameEveryMs = 100;   // 10 Hz

        // One /stream connection IS one MFD instance: HandleAsync runs for exactly as long as a
        // browser sits on the display, so registering on entry and dropping in finally is the whole
        // of the registry. Nothing else needs to track anything.
        //
        // Keyed by a server-side connection number, not by the client's cid. A duplicated browser tab
        // copies its sessionStorage and so claims a cid that is already in use — keying on that would
        // let the copy evict a live connection from the list, and let either one's disconnect remove
        // the other. The connection number is unique by construction; the cid rides along as data.
        internal sealed class MfdInstance
        {
            public long     Conn;
            public string   Cid    = string.Empty;
            public string   Remote = string.Empty;
            public DateTime ConnectedUtc;
            // How many independently-focusable SURFACES this instance shows right now — 1 in full
            // view, 2 in a classic split, up to 4 F-35 portals. The client reports it (soi.panes) and
            // re-reports on every layout change; SOI cycles surfaces, not whole documents. Defaults to
            // 1 so a client that never reports behaves exactly as before (whole-instance focus).
            public int      PaneCount = 1;
            // What the screen calls itself and which shell it runs (ScreenNames). Empty until the
            // client's first screen.name.
            public string   ScreenName = string.Empty;
            public string   View       = "classic";
        }

        private static readonly ConcurrentDictionary<long, MfdInstance> _instances =
            new ConcurrentDictionary<long, MfdInstance>();
        private static long _nextConn;

        // Snapshot of the live instances, oldest connection first — a stable order to cycle SOI
        // through, unlike the dictionary's own.
        internal static List<MfdInstance> Instances()
        {
            var all = new List<MfdInstance>(_instances.Values);
            all.Sort((a, b) => a.Conn.CompareTo(b.Conn));
            return all;
        }

        internal static async Task HandleAsync(HttpListenerContext ctx, CancellationToken ct)
        {
            ctx.Response.StatusCode   = 200;
            ctx.Response.ContentType  = "text/event-stream; charset=utf-8";
            ctx.Response.SendChunked  = true;
            ctx.Response.Headers.Add("Cache-Control", "no-cache");
            ctx.Response.Headers.Add("X-Accel-Buffering", "no");

            // Register this instance for its whole lifetime. The cid is the client's own durable id
            // (telemetry-source.js), empty when its storage is unavailable.
            long conn = Interlocked.Increment(ref _nextConn);
            // A client with no usable storage sends nothing; give it a connection-scoped id anyway so
            // that every instance is addressable. It is told which id it got (the hello event below),
            // because focus is broadcast BY cid and a client that doesn't know its own can never
            // recognise itself. Such an id lasts only as long as the connection — which is exactly
            // what "no durable identity" means.
            string cid = SanitizeCid(ctx.Request.QueryString["cid"]);
            if (cid.Length == 0) cid = "conn-" + conn.ToString(CultureInfo.InvariantCulture);

            _instances[conn] = new MfdInstance
            {
                Conn         = conn,
                Cid          = cid,
                Remote       = ctx.Request.RemoteEndPoint?.ToString() ?? string.Empty,
                ConnectedUtc = DateTime.UtcNow,
            };
            // No auto-claim: a fresh display does NOT become the SOI on its own. Focus stays empty
            // until the pilot presses a SOI key, so mouse/touch users never get the ring.

            Plugin.Log?.LogInfo($"[NOXMFD] Client connected from {ctx.Request.RemoteEndPoint} (instance {conn})");

            try
            {
                // Tell this client which id it is known by, once, before the stream proper. A named
                // SSE event so it can't be mistaken for a telemetry frame, and written to this one
                // connection only — the shared frame stays shared.
                byte[] hello = Encoding.UTF8.GetBytes(
                    "event: hello\ndata: {\"cid\":\"" + TelemetryServer.EscapeJson(cid) + "\"}\n\n");
                await ctx.Response.OutputStream.WriteAsync(hello, 0, hello.Length, ct).ConfigureAwait(false);

                // The loop ticks at the CURSOR's rate and sends the telemetry frame every Nth tick, so
                // the two cadences are independent: a slewed axis gets ~60 Hz of tiny updates while
                // the expensive snapshot keeps its 10 Hz. lastCursor suppresses repeats, so a centred
                // stick costs one comparison per tick and no traffic at all.
                string lastCursor = string.Empty;
                // Per-extension high-rate events (Api.PublishEvent) — one "last sent" entry per
                // event name this connection has seen, same change-gating as cursor above but for
                // a runtime-registered set of names instead of one fixed one.
                var lastExtEvents = new Dictionary<string, string>(StringComparer.Ordinal);
                // Squad state (docs/squadron-transport.md): same latest-value-wins comparison as the
                // cursor above — role/leader/members/pending/notice is a snapshot, not a queue, so a
                // display only needs the newest one, not every intermediate value. Compared against
                // Squad.StateJson directly (the cheap, already-cached inner string) so the wrap-in-
                // {ready,state}-and-encode work below only happens on an actual change, not on every
                // tick regardless — this loop runs at CursorTickMs (~60 Hz) per connected display.
                string lastSquadInner = string.Empty;
                // TD state / squad fuel and munitions / waypoint route library: same latest-value-wins
                // reasoning as lastSquad above — all are already volatile snapshot strings
                // (TdStore.StateJson/SquadStatusStore.StateJson/RouteStore.RoutesJson), not queues.
                string lastTdInner = string.Empty;
                string lastStat = string.Empty;
                string lastWpt = string.Empty;
                string lastHudOptions = string.Empty;
                long lastKeybindVersion = -1;
                long lastImmersionVersion = -1;
                // Match roster for SQD's invite picker (docs/squadron-transport.md) — same latest-
                // value-wins comparison as squad/TD/waypoint state above. Replaces SQD's own 2s
                // /server-players poll.
                string lastServerPlayers = string.Empty;
                string lastThemes = string.Empty;
                string lastSysDmg = string.Empty;
                string lastMasterMode = string.Empty;
                string lastScreens = string.Empty;
                int sinceFrame = FrameEveryMs;   // send a frame immediately on connect
                while (!ct.IsCancellationRequested)
                {
                    // Tracks whether this tick wrote anything so Flush() stays off the ~60 Hz idle
                    // path between 10 Hz telemetry frames.
                    bool wrote = false;

                    if (sinceFrame >= FrameEveryMs)
                    {
                        // Shared frame: serialized at most once per snapshot version, regardless of
                        // how many clients are connected. Always send something — real data during a
                        // mission, a ping otherwise.
                        byte[] bytes = TelemetryServer.GetFrameBytes(out _);
                        await ctx.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length, ct).ConfigureAwait(false);
                        sinceFrame = 0;
                        wrote = true;
                    }

                    string cursor = TelemetryServer.CursorJson();
                    if (!string.Equals(cursor, lastCursor, StringComparison.Ordinal))
                    {
                        lastCursor = cursor;
                        byte[] cbytes = Encoding.UTF8.GetBytes("event: cursor\ndata: " + cursor + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(cbytes, 0, cbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Squad state, sent on its own event rather than inside the telemetry frame so a
                    // role/roster/invite change arrives as soon as it lands instead of waiting for
                    // the next 10 Hz tick — the same reasoning the cursor event uses. Wrapped in the
                    // same {ready, state} shape SquadEndpoint.ServeSquad's GET /squad already uses —
                    // ready (Squadron.Ready) doesn't change mid-session, but shipping the identical
                    // shape here means a client can point the exact same parsing code at either one
                    // (docs/sse-push-refactor.md), no special-casing the push vs. the initial fetch.
                    // Compared against the cached inner StateJson (cheap reference/string compare, no
                    // allocation) BEFORE building the wrapped/encoded form — this loop runs at
                    // CursorTickMs (~60 Hz) per connected display, so the wrap+encode cost matters and
                    // should only be paid on an actual change, not every tick regardless.
                    string squadInner = Squad.StateJson;
                    if (!string.Equals(squadInner, lastSquadInner, StringComparison.Ordinal))
                    {
                        lastSquadInner = squadInner;
                        string squadState = "{\"ready\":" + (Squadron.Ready ? "true" : "false") + ",\"state\":" + squadInner + "}";
                        byte[] qbytes = Encoding.UTF8.GetBytes("event: sqd\ndata: " + squadState + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(qbytes, 0, qbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Target Designator state (docs/target-designator.md) — same "own event, change-
                    // gated, {ready,state}-wrapped" shape as squad state above. Lets TD, TGT's squad
                    // column, and SQD's own page all drop their independent /td-state polling in
                    // favor of this single push (docs/sse-push-refactor.md), same connection every
                    // page already keeps open.
                    string tdInner = TdStore.StateJson;
                    if (!string.Equals(tdInner, lastTdInner, StringComparison.Ordinal))
                    {
                        lastTdInner = tdInner;
                        string tdState = "{\"ready\":" + (Squadron.Ready ? "true" : "false") + ",\"state\":" + tdInner + "}";
                        byte[] tbytes = Encoding.UTF8.GetBytes("event: td-state\ndata: " + tdState + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(tbytes, 0, tbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Squad fuel and munitions (docs/flight-lead-page.md). Its own event because it
                    // changes far more often than the squad state, which several pages redraw from.
                    string stat = SquadStatusStore.StateJson;
                    if (!string.Equals(stat, lastStat, StringComparison.Ordinal))
                    {
                        lastStat = stat;
                        byte[] stbytes = Encoding.UTF8.GetBytes("event: stat-state\ndata: " + stat + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(stbytes, 0, stbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Waypoint route library (docs/hud-waypoint-indicator.md) — same shape again.
                    // Replaces WPT's own 1.2s /wpt-options poll (docs/sse-push-refactor.md).
                    string wptOptions = RouteStore.RoutesJson;
                    if (!string.Equals(wptOptions, lastWpt, StringComparison.Ordinal))
                    {
                        lastWpt = wptOptions;
                        byte[] wbytes = Encoding.UTF8.GetBytes("event: wpt-options\ndata: " + wptOptions + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(wbytes, 0, wbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Configuration changes are rare but must reach every already-open shell. The
                    // version check avoids rebuilding and retransmitting the ~16 KB registry at a
                    // polling cadence; each connection still gets one initial request-specific copy.
                    long keybindVersion = Keybinds.ConfigVersion;
                    long immersionVersion = ImmersionConfig.ConfigVersion;
                    if (keybindVersion != lastKeybindVersion || immersionVersion != lastImmersionVersion)
                    {
                        lastKeybindVersion = keybindVersion;
                        lastImmersionVersion = immersionVersion;
                        string config = ConfigEndpoint.BuildKeybindsConfig(ctx);
                        byte[] kbytes = Encoding.UTF8.GetBytes("event: keybinds-config\ndata: " + config + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(kbytes, 0, kbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // TelemetryServer already caches this one-second game snapshot. Relaying it only
                    // when the cached string changes prevents HUD pages from rebuilding their DOM on
                    // every 1.2-second client poll.
                    string hudOptions = TelemetryServer.HudOptionsJson ?? "{}";
                    if (!string.Equals(hudOptions, lastHudOptions, StringComparison.Ordinal))
                    {
                        lastHudOptions = hudOptions;
                        byte[] hbytes = Encoding.UTF8.GetBytes("event: hud-options\ndata: " + hudOptions + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(hbytes, 0, hbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Match roster for SQD's invite picker (docs/squadron-transport.md) — same shape
                    // as wpt-options above (bare JSON, PlayerRoster.Json already cached at 1 Hz).
                    // Replaces SQD's own 2s /server-players poll.
                    string serverPlayers = PlayerRoster.Json;
                    if (!string.Equals(serverPlayers, lastServerPlayers, StringComparison.Ordinal))
                    {
                        lastServerPlayers = serverPlayers;
                        byte[] pbytes = Encoding.UTF8.GetBytes("event: server-players\ndata: " + serverPlayers + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(pbytes, 0, pbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Colour themes (CFG > UI, issue #105) — same bare-JSON, change-gated shape as
                    // wpt-options. The shells apply its css to every frame they host, so a theme
                    // change repaints every open display without a reload.
                    string themes = ThemeStore.StateJson;
                    if (!string.Equals(themes, lastThemes, StringComparison.Ordinal))
                    {
                        lastThemes = themes;
                        byte[] thbytes = Encoding.UTF8.GetBytes("event: themes\ndata: " + themes + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(thbytes, 0, thbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Battle damage (issue #110): per-system status, rebuilt by BattleDamage only on
                    // a change, so this compare is the whole idle cost.
                    string sysDmg = BattleDamage.StateJson;
                    if (!string.Equals(sysDmg, lastSysDmg, StringComparison.Ordinal))
                    {
                        lastSysDmg = sysDmg;
                        byte[] dbytes = Encoding.UTF8.GetBytes("event: sysdmg\ndata: " + sysDmg + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(dbytes, 0, dbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // Master modes (docs/master-mode.md): the five slots, the active one and its
                    // stamp. Each shell loads its own screen's layout from this.
                    string masterMode = MasterModeStore.StateJson;
                    if (!string.Equals(masterMode, lastMasterMode, StringComparison.Ordinal))
                    {
                        lastMasterMode = masterMode;
                        byte[] mbytes = Encoding.UTF8.GetBytes("event: master-mode\ndata: " + masterMode + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(mbytes, 0, mbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    // The connected screens' names and views, this one included.
                    string screens = ScreenNames.StateJson;
                    if (!string.Equals(screens, lastScreens, StringComparison.Ordinal))
                    {
                        lastScreens = screens;
                        byte[] snbytes = Encoding.UTF8.GetBytes("event: screens\ndata: " + screens + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(snbytes, 0, snbytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }

                    foreach (var kv in ExtensionRegistry.EventsSnapshot())
                    {
                        if (lastExtEvents.TryGetValue(kv.Key, out string prev) && prev == kv.Value) continue;
                        lastExtEvents[kv.Key] = kv.Value;
                        byte[] ebytes = Encoding.UTF8.GetBytes("event: ext-" + kv.Key + "\ndata: " + kv.Value + "\n\n");
                        await ctx.Response.OutputStream.WriteAsync(ebytes, 0, ebytes.Length, ct).ConfigureAwait(false);
                        wrote = true;
                    }
                    if (wrote) ctx.Response.OutputStream.Flush();

                    await Task.Delay(CursorTickMs, ct).ConfigureAwait(false);
                    sinceFrame += CursorTickMs;
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/stream", ex); }
            finally
            {
                _instances.TryRemove(conn, out _);
                ScreenNames.Rebuild();
                TelemetryServer.SoiReleaseOnDisconnect(cid);
                try { ctx.Response.Close(); } catch { }
                Plugin.Log?.LogInfo($"[NOXMFD] Client disconnected from {ctx.Request.RemoteEndPoint} (instance {conn})");
            }
        }

        // The live MFD instances as JSON — the SOI instance registry made visible. Diagnostic for now:
        // it is what proves the registry tracks connects, disconnects and reloads correctly before any
        // of SOI is wired to it, and it stays useful afterwards for "which displays does the server
        // think are open?". Safe off the main thread — the dictionary is concurrent and touches no
        // Unity state.
        internal static void ServeInstances(HttpListenerContext ctx)
        {
            try
            {
                var sb = new StringBuilder("{\"instances\":[");
                var all = Instances();
                for (int i = 0; i < all.Count; i++)
                {
                    var it = all[i];
                    if (i > 0) sb.Append(',');
                    sb.AppendFormat(CultureInfo.InvariantCulture,
                        "{{\"conn\":{0},\"cid\":\"{1}\",\"remote\":\"{2}\",\"upSec\":{3:0.0}}}",
                        it.Conn, TelemetryServer.EscapeJson(it.Cid), TelemetryServer.EscapeJson(it.Remote),
                        (DateTime.UtcNow - it.ConnectedUtc).TotalSeconds);
                }
                sb.Append("]}");
                TelemetryServer.WriteJson(ctx, sb.ToString(), "/soi-instances");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/soi-instances", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // The cid arrives over the network, so it is untrusted: it lands in JSON and, later, in an
        // SOI target comparison. Keep it to what the client is supposed to send — a UUID or the
        // fallback id — and drop anything else rather than escaping it downstream. An empty cid is
        // legal and means "this instance has no durable identity" (private mode, storage blocked).
        private const int MaxCidLength = 64;
        private static string SanitizeCid(string? raw)
        {
            if (string.IsNullOrEmpty(raw) || raw!.Length > MaxCidLength) return string.Empty;
            foreach (char c in raw)
                if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                      (c >= '0' && c <= '9') || c == '-'))
                    return string.Empty;
            return raw;
        }
    }
}
