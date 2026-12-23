using System;
using BepInEx;
using BepInEx.Logging;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace NOXMFD
{
    [BepInPlugin("com.roque.NOXMFD", "NO XMFD", MyPluginInfo.PLUGIN_VERSION)]
    [BepInProcess("NuclearOption.exe")]
    [BepInProcess("NuclearOptionServer.exe")]
    public class Plugin : BaseUnityPlugin
    {
        internal static ManualLogSource? Log;

        // BepInEx hosts the Plugin on its own GameObject and marks it DontDestroyOnLoad, but in
        // Nuclear Option / Unity 2022.3 that flag doesn't hold — the GameObject dies on the
        // boot -> MainMenu scene transition, and would take the HTTP server with it. So the
        // durable state lives off the Plugin GameObject:
        //   * the server is static and starts in Awake,
        //   * a static handler subscribes to the FIRST scene load,
        //   * from that callback (a real scene exists, so DontDestroyOnLoad holds here) we spawn
        //     our own GameObject and mark IT persistent.
        // Plugin itself can be torn down — the static state and the MissionLifecycle GameObject survive.

        private static MissionLifecycle? _lifecycle;
        private static bool _sceneSubscribed;
        private static bool _quitSubscribed;

        private void Awake()
        {
            Log = Logger;
            // Each wrapped separately: a config-system problem on the host (e.g. BepInEx missing a
            // type converter it needs, e.g. ConfigFile.Bind<KeyboardShortcut>
            // throwing ArgumentException on a broken/mismatched BepInEx install) would otherwise take
            // the whole plugin down in Awake, silently disabling telemetry along with it. This way
            // one broken subsystem logs a clear cause and the rest of the mod still starts.
            TryBind("HUD declutter", () => HudDeclutterConfig.Bind(Config));   // HUD-declutter toggles (persisted + shown in the in-game config menu)
            TryBind("Compact HUD", () => HudCompactLayout.Bind(Config));         // F1-menu Compact HUD checkbox
            TryBind("Keybinds", () => Keybinds.Bind(Config));                  // gameplay keybinds (countermeasures + gear) — configured on the /keybinds page
            TryBind("Immersion options", () => ImmersionConfig.Bind(Config)); // docs/radar-master-arms.md — radar/engine/master-arms start-state settings
            TryBind("Refresh rates", () => RatesConfig.Bind(Config));         // TLM/TGP rate + quality settings — MAP CFG and TGP CFG pages
            TryBind("Self callsign", () => SelfCallsign.Bind(Config));          // issue #107 - the pilot's own callsign, set on SQD
            UserData.Dir = System.IO.Path.Combine(Paths.ConfigPath, "NOXMFD");
            UserData.LogInfo = msg => Log?.LogInfo(msg);
            UserData.LogWarning = msg => Log?.LogWarning(msg);
            UserData.ForeignDir = Paths.PluginPath;
            // Before anything reads a player file: the plugins-folder location, plus the DLL's own folder for NOMM's nested install.
            TryBind("Player files migration", () => UserData.MigrateFrom(
                System.IO.Path.Combine(Paths.PluginPath, "NOXMFD"),
                System.IO.Path.GetDirectoryName(typeof(Plugin).Assembly.Location) ?? ""));
            CustomCallsigns.LogWarning = msg => Log?.LogWarning(msg);           // same BepInEx-free seam as RouteStore
            TryBind("Custom callsigns", () => CustomCallsigns.Load(System.IO.Path.Combine(UserData.Dir, "callsigns.txt")));   // issue #102 - before Squad builds its first state
            TryBind("Harmony", HarmonyPatches.Init);                          // docs/radar-master-arms.md — spawn-default + Master Arm patches
            TryBind("JSON self-check", JsonLite.SelfCheck);                     // docs/hud-waypoint-indicator.md — pure parser, no C# test runner exists in this repo
            RouteStore.ConfigDir = Paths.ConfigPath;                           // injected so RouteStore.cs stays BepInEx-free
            RouteStore.LogWarning = msg => Log?.LogWarning(msg);
            ConfigBackup.LogWarning = msg => Log?.LogWarning(msg);
            TelemetryAssets.LogDebug = msg => Log?.LogDebug(msg);                  // same BepInEx-free seam, for /assets error logging
            TdStore.LogInfo = msg => Log?.LogInfo(msg);                          // same BepInEx-free seam, for TdStore.cs's DESIGNATE-receipt log
            PresetSlots.LogWarning = msg => Log?.LogWarning(msg);                 // same BepInEx-free seam, shared by HudPresetStore/TgtPresetStore
            IconColorRegistry.LogWarning = msg => Log?.LogWarning(msg);           // same BepInEx-free seam, for rejected extension color overrides
            StepGuard.LogWarning = msg => Log?.LogWarning(msg);                   // same seam, for a per-frame step that throws
            RouteStore.SendSquadData = Squad.SendData;                        // docs/squadron-transport.md — same BepInEx-free seam, for the Squad.cs dependency
            TryBind("Waypoint routes", RouteStore.Load);                       // docs/hud-waypoint-indicator.md — route library persisted to disk
            TryBind("Saved layouts", LayoutStore.Load);                        // issue #51 — SAVE/LOAD LAYOUT library persisted to disk
            ThemeStore.ConfigDir = Paths.ConfigPath;                           // same BepInEx-free seam as RouteStore
            ThemeStore.LogWarning = msg => Log?.LogWarning(msg);
            ThemeStore.ThemesDir = ThemesFolder();                             // drop-in theme files, beside DOC's kneeboard folder
            TryBind("Colour themes", ThemeStore.Load);                         // issue #105 — CFG > UI colour themes persisted to disk
            DeviceProfileStore.ConfigDir = Paths.ConfigPath;                   // same BepInEx-free seam as ThemeStore
            DeviceProfileStore.LogWarning = msg => Log?.LogWarning(msg);
            DeviceProfileStore.LogInfo = msg => Log?.LogInfo(msg);
            DeviceProfileStore.Changed = Keybinds.ProfilesChanged;
            TryBind("Keybind device profiles", () => DeviceProfileStore.Load(Keybinds.LegacyBinds));   // docs/keybind-device-profiles.md — after Keybinds.Bind, whose .cfg entries it converts
            KeyLayerStore.ConfigDir = Paths.ConfigPath;                        // same BepInEx-free seam as ThemeStore
            KeyLayerStore.LogWarning = msg => Log?.LogWarning(msg);
            KeyLayerStore.IsBind = Keybinds.IsKeyBind;
            KeyLayerStore.IsKey = Keybinds.IsKeyName;
            KeyLayerStore.Changed = Keybinds.LayersChanged;
            TryBind("Keyboard layers", KeyLayerStore.Load);                    // docs/keyboard-layers.md — after Keybinds.Bind, which IsBind reads
            TryBind("HUD presets", HudPresetStore.Load);                       // issue #50 follow-up — 5 numbered HUD-filter presets persisted to disk
            TryBind("HUD presets self-check", HudPresetStore.SelfCheck);        // docs/hud-presets.md — pure JSON round-trip, same reasoning as JsonLite above
            TryBind("TGT presets", TgtPresetStore.Load);                       // issue #78 — 5 numbered TGT-filter presets persisted to disk
            TryBind("TGT presets self-check", TgtPresetStore.SelfCheck);        // docs/tgt-presets.md — pure JSON round-trip, same reasoning as HudPresetStore above
            // DOC's kneeboard folder (issue #82, docs/doc-page.md) — created eagerly here rather than
            // lazily on the first /doc-list request, so it exists in Explorer for a player to drop
            // images into the moment the plugin loads, not only after they've opened DOC once
            // in-game. Not a TryBind: KneeboardDir() already guards its own Directory.CreateDirectory
            // internally (logs and returns on failure, never throws), so this call can't take Awake
            // down.
            DocEndpoint.KneeboardDir();

            // Network: the port the tablet connects to, and whether to auto-open the Windows LAN
            // gates when the wildcard bind is denied (see NETWORKING.md). Read once here —
            // the server binds at startup, so changing these needs a game restart.
            var netPort = Config.Bind("Network", "Port", 5005,
                "TCP port the mod's HTTP/SSE server listens on; the tablet connects to http://<pc-ip>:<port>/. Change only if 5005 is taken. Requires a game restart, and must match the URL you open on the tablet.");
            var autoLan = Config.Bind("Network", "AutoSetupLanAccess", true,
                "On first launch, if binding the LAN port is denied, automatically add the Windows URL reservation + firewall rule so a tablet can connect — ONLY works when the game is run as Administrator. Turn OFF to manage them yourself (see NETWORKING.md). No effect once configured. Localhost always works regardless.");
            var lanName = Config.Bind("Network", "LanName", "noxmfd",
                "Fixed LAN name: the mod answers for it on your network so a tablet can always open http://<name>.local:<port>/ (http://noxmfd.local:5005/ by default), whatever IP the PC gets. Letters, digits and '-' only. Clear it to use your PC's own name instead (http://<pc-name>.local:<port>/). Give each PC on the network a different name. Requires a game restart. See NETWORKING.md.");
            TelemetryServer.Configure(netPort.Value, autoLan.Value, lanName.Value);

            // Read on every kill, so toggling it mid-mission takes effect at once.
            var killLog = Config.Bind("Kill log", "Enabled", false,
                "Write every kill seen during a mission (yours, teammates', enemies', AI) to a CSV file, one file per mission, in BepInEx/config/NOXMFD/kills/. Columns: time, killer, killer_faction, victim, victim_faction, type (aircraft/vehicle/ship/building/missile), weapon (best-effort, blank for gun kills).");
            KillLog.Enabled = () => killLog.Value;
            KillLog.Dir = System.IO.Path.Combine(UserData.Dir, "kills");   // beside DOC's kneeboard and the themes folder
            KillLog.LogWarning = msg => Log?.LogWarning(msg);

            // The BepInEx-owned Plugin component is destroyed during boot, so its OnDestroy cannot
            // own process cleanup. A static application handler survives with the static server.
            if (!_quitSubscribed)
            {
                Application.quitting += OnApplicationQuitting;
                _quitSubscribed = true;
            }
            TelemetryServer.Start();
            if (!_sceneSubscribed)
            {
                SceneManager.sceneLoaded += OnSceneLoaded;
                _sceneSubscribed = true;
            }
            Log.LogInfo("NO XMFD loaded. Waiting for a mission to start...");
        }

        private static void OnApplicationQuitting() => TelemetryServer.Stop();

        // The drop-in theme folder (CFG > UI, issue #105), created eagerly like DOC's kneeboard folder so
        // it exists in Explorer as soon as the plugin loads. A failure only logs: ThemeStore treats a
        // missing folder as "no folder themes".
        private static string ThemesFolder()
        {
            string dir = System.IO.Path.Combine(UserData.Dir, "themes");
            try { System.IO.Directory.CreateDirectory(dir); }
            catch (Exception ex) { Log?.LogWarning($"[NOXMFD] Could not create themes folder {dir}: {ex.Message}"); }
            return dir;
        }

        // Runs a config-binding step without letting its failure take the rest of Awake down.
        private static void TryBind(string what, Action bind)
        {
            try { bind(); }
            catch (Exception ex)
            {
                Log?.LogError($"[NOXMFD] {what} failed to initialize and will be unavailable this session: {ex.Message}\n" +
                    "This usually means BepInEx's config system on this install is missing a type converter it " +
                    "needs (a broken or mismatched BepInEx install) — try reinstalling BepInEx. The rest of " +
                    "NO XMFD will still run.");
            }
        }

        private static void OnSceneLoaded(Scene scene, LoadSceneMode mode)
        {
            if (_lifecycle != null) return;
            var go = new GameObject("NOXMFD_Lifecycle");
            UnityEngine.Object.DontDestroyOnLoad(go);
            _lifecycle = go.AddComponent<MissionLifecycle>();
            Log?.LogInfo("[NOXMFD] MissionLifecycle attached (scene='" + scene.name + "').");
        }
    }
}
