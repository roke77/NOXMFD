using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using UnityEngine;

namespace NOXMFD
{
    internal static class ConfigEndpoint
    {
        internal static void ServeConfig(HttpListenerContext ctx)
        {
            try
            {
                string json = string.Format(CultureInfo.InvariantCulture,
                    "{{\"localhost\":\"http://localhost:{0}\",\"lanUrl\":\"{1}\",\"nameUrl\":\"{3}\",\"port\":{0},\"version\":\"{2}\"}}",
                    TelemetryServer.Port, TelemetryServer.EscapeJson(TelemetryServer.LanUrl ?? string.Empty),
                    TelemetryServer.EscapeJson(MyPluginInfo.PLUGIN_VERSION),
                    TelemetryServer.EscapeJson(TelemetryServer.NameUrl ?? string.Empty));
                TelemetryServer.WriteJson(ctx, json, "/config");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/config", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // The keybind registry as JSON for the KEY page and the change-gated SSE snapshot. Safe off
        // the main thread: the registry list is built once at Awake and never mutated, the binds come from
        // InputLayerStore's published snapshot, and the rest are plain capture-state reads (worst case
        // one snapshot stale).
        internal static void ServeKeybindsConfig(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, BuildKeybindsConfig(ctx), "/keybinds-config");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/keybinds-config", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // The latest key and joystick presses, for the KEY page's highlight. Asked for ten to twenty times a second.
        internal static void ServeKeybindsPressed(HttpListenerContext ctx)
        {
            try { TelemetryServer.WriteJson(ctx, Keybinds.Pressed(), "/keybinds-pressed"); }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/keybinds-pressed", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // The KEY page's EXPORT file (KeybindFile): the input layer named by ?layer=, or the game's. The
        // page's link names the download.
        internal static void ServeKeybindsExport(HttpListenerContext ctx)
        {
            try
            {
                if (Keybinds.Export(ctx.Request.QueryString["layer"]) is string file) TelemetryServer.WriteJson(ctx, file, "/keybinds-export");
                else ctx.Response.StatusCode = 404;
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/keybinds-export", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // remoteKeybindsSamePc is request-specific, so the SSE connection and REST fallback both
        // build through this method instead of sharing one process-wide JSON cache.
        internal static string BuildKeybindsConfig(HttpListenerContext ctx)
        {
            var sb = new StringBuilder(16384);
            InputLayersSnapshot layers = InputLayerStore.Current;   // one read: the store replaces it whole
            InputLayersSnapshot.View game = layers.Game;
            sb.Append("{\"binds\":[");
            bool first = true;
            foreach (var b in Keybinds.Binds)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"id\":\"").Append(TelemetryServer.EscapeJson(b.Id))
                  .Append("\",\"section\":\"").Append(TelemetryServer.EscapeJson(Keybinds.SectionTitle(b.Section)))
                  .Append("\",\"label\":\"").Append(TelemetryServer.EscapeJson(b.Label))
                  .Append("\",\"description\":\"").Append(TelemetryServer.EscapeJson(b.Description)).Append('"');
                // Digital source — absent for an axis-only bind (docs/map-cursor.md); the page
                // renders no key/joy cell for a row that has no key/joy field. The two are
                // independently optional: a key-only bind (issue #51's SAVE/LOAD LAYOUT — browser-
                // side only, no joystick/HOTAS) has no "joy" — the page renders one wide key cell
                // for that row instead of an always-empty joystick cell next to it.
                if (b.HasKey)
                    sb.Append(",\"key\":\"").Append(TelemetryServer.EscapeJson(game.Keys.TryGetValue(b.Id, out string? key) ? key : string.Empty)).Append('"');
                // One entry per device that has it (InputLayersSnapshot.View).
                if (b.HasJoy) sb.Append(",\"joy\":").Append(game.Joy.TryGetValue(b.Id, out string? joy) ? joy : "[]");
                // Analog source — present only for the MAP cursor's axis-capable rows.
                if (b.HasAxis) sb.Append(",\"axis\":").Append(game.Axis.TryGetValue(b.Id, out string? axis) ? axis : "[]");
                sb.Append('}');
            }
            // Per-section notes (shared behaviour text under a section header), keyed by the
            // display title the binds carry in "section".
            sb.Append("],\"notes\":{");
            bool firstNote = true;
            var seen = new List<string>(4);
            foreach (var b in Keybinds.Binds)
            {
                if (seen.Contains(b.Section)) continue;
                seen.Add(b.Section);
                string? note = Keybinds.SectionNote(b.Section);
                if (note == null) continue;
                if (!firstNote) sb.Append(',');
                firstNote = false;
                sb.Append('"').Append(TelemetryServer.EscapeJson(Keybinds.SectionTitle(b.Section)))
                  .Append("\":\"").Append(TelemetryServer.EscapeJson(note)).Append('"');
            }
            string? cap = Keybinds.CapturingId;
            string? capKind = Keybinds.CapturingKind;
            sb.Append("},\"capturing\":").Append(cap == null ? "null" : "\"" + TelemetryServer.EscapeJson(cap) + "\"")
              .Append(",\"capturingKind\":").Append(capKind == null ? "null" : "\"" + TelemetryServer.EscapeJson(capKind) + "\"")
              .Append(",\"capturingDevice\":\"").Append(TelemetryServer.EscapeJson(Keybinds.CapturingDevice)).Append('"')
              .Append(",\"rejected\":{\"seq\":").Append(Keybinds.LastRejected.Seq.ToString(CultureInfo.InvariantCulture))
              .Append(",\"bind\":\"").Append(TelemetryServer.EscapeJson(Keybinds.LastRejected.Bind))
              .Append("\",\"by\":\"").Append(TelemetryServer.EscapeJson(Keybinds.LastRejected.By)).Append("\"}")
              .Append(",\"conflict\":").Append(ConflictJson(Keybinds.Conflict))
              .Append(",\"lastPress\":{\"seq\":").Append(Keybinds.LastPress.Seq.ToString(CultureInfo.InvariantCulture))
              .Append(",\"label\":\"").Append(TelemetryServer.EscapeJson(Keybinds.LastPress.Label))
              .Append("\",\"binds\":[").Append(string.Join(",", Array.ConvertAll(Keybinds.LastPress.Binds, id => "\"" + TelemetryServer.EscapeJson(id) + "\""))).Append("]}")
              .Append(",\"bgInput\":").Append(Keybinds.BackgroundInput ? "true" : "false")
              .Append(",\"radarOnOnStart\":").Append(ImmersionConfig.RadarOnOnStart ? "true" : "false")
              .Append(",\"engineOnOnStart\":").Append(ImmersionConfig.EngineOnOnStart ? "true" : "false")
              .Append(",\"masterArmsOnOnStart\":").Append(ImmersionConfig.MasterArmsOnOnStart ? "true" : "false")
              .Append(",\"powerOnOnStart\":").Append(ImmersionConfig.PowerOnOnStart ? "true" : "false")
              .Append(",\"hudFiltersOnCombatMode\":").Append(ImmersionConfig.HudFiltersOnCombatMode ? "true" : "false")
              .Append(",\"battleDamage\":").Append(ImmersionConfig.BattleDamage ? "true" : "false")
              .Append(",\"remoteKeybindsSamePc\":").Append(IsSameMachineRequest(ctx) ? "true" : "false")
              .Append(",\"devices\":").Append(layers.Devices)
              .Append(",\"newDevices\":").Append(layers.NewDevices)
              // The layer the game uses, which is the one "binds" shows, and all of them.
              .Append(",\"layer\":\"").Append(TelemetryServer.EscapeJson(layers.Layer))
              .Append("\",\"layers\":").Append(layers.Layers)
              .Append('}');
            return sb.ToString();
        }

        // The clash the page has to answer (Keybinds.Conflict), or null.
        private static string ConflictJson(Keybinds.PendingConflict? c)
        {
            if (c == null) return "null";
            var sb = new StringBuilder(160);
            sb.Append("{\"bind\":\"").Append(TelemetryServer.EscapeJson(c.BindId))
              .Append("\",\"label\":\"").Append(TelemetryServer.EscapeJson(c.BindLabel))
              .Append("\",\"kind\":\"").Append(c.Kind)
              .Append("\",\"key\":\"").Append(TelemetryServer.EscapeJson(c.KeyName))
              .Append("\",\"button\":\"").Append(TelemetryServer.EscapeJson(c.ButtonLabel))
              .Append("\",\"with\":[");
            for (int i = 0; i < c.With.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('"').Append(TelemetryServer.EscapeJson(c.With[i].Label)).Append('"');
            }
            return sb.Append("]}").ToString();
        }

        private static HashSet<string>? _localAddressCache;

        private static bool IsSameMachineRequest(HttpListenerContext ctx)
        {
            IPAddress? remote = ctx.Request.RemoteEndPoint?.Address;
            if (remote == null) return false;
            if (IPAddress.IsLoopback(remote)) return true;
            string addr = NormalizeAddress(remote);
            if (addr.Length == 0) return false;
            return LocalAddresses().Contains(addr);
        }

        private static HashSet<string> LocalAddresses()
        {
            if (_localAddressCache != null) return _localAddressCache;
            var set = new HashSet<string>(StringComparer.Ordinal);
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    foreach (UnicastIPAddressInformation uni in ni.GetIPProperties().UnicastAddresses)
                    {
                        string normalized = NormalizeAddress(uni.Address);
                        if (normalized.Length > 0) set.Add(normalized);
                    }
                }
            }
            catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] local-address enumeration failed while building /keybinds-config: {ex}"); }
            _localAddressCache = set;
            return set;
        }

        private static string NormalizeAddress(IPAddress ip)
        {
            if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
            if (ip.AddressFamily != AddressFamily.InterNetwork && ip.AddressFamily != AddressFamily.InterNetworkV6)
                return string.Empty;
            return ip.ToString();
        }

        internal static void ServeHudOptions(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, TelemetryServer.HudOptionsJson ?? "{}", "/hud-options");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/hud-options", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeWptOptions(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, RouteStore.RoutesJson ?? "{\"activeRouteId\":null,\"routes\":[]}", "/wpt-options");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/wpt-options", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeThemes(HttpListenerContext ctx)
        {
            try { TelemetryServer.WriteJson(ctx, ThemeStore.StateJson, "/themes"); }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/themes", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // The active theme's overrides, imported by theme.css after colors.css so every page and
        // extension paints with it from its first frame. no-store: a theme change must reach the
        // next page load even though theme.css itself is cached.
        internal static void ServeColorsOverride(HttpListenerContext ctx)
        {
            try
            {
                byte[] body = Encoding.UTF8.GetBytes(ThemeStore.ActiveCss);
                ctx.Response.StatusCode      = 200;
                ctx.Response.ContentType     = "text/css; charset=utf-8";
                ctx.Response.ContentLength64 = body.Length;
                ctx.Response.Headers.Add("Cache-Control", "no-store");
                ctx.Response.OutputStream.Write(body, 0, body.Length);
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/colors-override.css", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeLayoutOptions(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, LayoutStore.LayoutsJson ?? "{\"layouts\":[]}", "/layout-options");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/layout-options", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeHudPresets(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, HudPresetStore.PresetsJson ?? "{\"current\":1,\"presets\":[]}", "/hud-presets");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/hud-presets", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeTgtPresets(HttpListenerContext ctx)
        {
            try
            {
                TelemetryServer.WriteJson(ctx, TgtPresetStore.PresetsJson ?? "{\"current\":1,\"presets\":[]}", "/tgt-presets");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/tgt-presets", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        // Which of one browser's own surfaces (panes/portals) are currently excluded from the SOI
        // ring (issue #58), as {"excluded":[pane,...]} — fetched on demand when that browser's LOAD
        // LAYOUT modal opens, so its checkboxes reflect real server state. cid is never echoed back
        // (the response carries only pane indices), so it needs no sanitizing beyond the empty case
        // SoiFocus.ExcludedJson already handles (no matches).
        internal static void ServeSoiExcluded(HttpListenerContext ctx)
        {
            try
            {
                string cid = ctx.Request.QueryString["cid"] ?? string.Empty;
                TelemetryServer.WriteJson(ctx, "{\"excluded\":" + SoiFocus.ExcludedJson(cid) + "}", "/soi-excluded");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/soi-excluded", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }

        internal static void ServeRatesConfig(HttpListenerContext ctx)
        {
            try
            {
                string json = string.Format(CultureInfo.InvariantCulture,
                    "{{\"fastHz\":{0},\"contactHz\":{1},\"tgpHz\":{2},\"tgpResolution\":\"{3}\",\"tgpJpegQuality\":\"{4}\",\"tgpQuality\":\"{5}\",\"tgpSuppressNative\":{6},\"mapShowPlayerNames\":{7},\"mapCallsignColors\":{8},\"callsignSet\":{9},\"mapContactOpacity\":{10},\"mapFilteredContacts\":\"{11}\",\"mapBlendOverlaps\":{12}}}",
                    RatesConfig.FastHz, RatesConfig.ContactHz, RatesConfig.TgpHz, RatesConfig.TgpResolutionName,
                    RatesConfig.TgpJpegQualityName, RatesConfig.TgpLegacyQualityName,
                    RatesConfig.TgpSuppressNative ? "true" : "false",
                    RatesConfig.MapShowPlayerNames ? "true" : "false",
                    RatesConfig.MapCallsignColors ? "true" : "false",
                    // MAP CFG hints that the callsign colours need a callsign set in SQD.
                    SelfCallsign.IsSet ? "true" : "false",
                    RatesConfig.MapContactOpacity, RatesConfig.MapFilteredContacts,
                    RatesConfig.MapBlendOverlaps ? "true" : "false");
                TelemetryServer.WriteJson(ctx, json, "/rates-config");
            }
            catch (Exception ex) { TelemetryServer.LogHttpFailure(ctx, "/rates-config", ex); }
            finally { try { ctx.Response.Close(); } catch { } }
        }
    }
}
