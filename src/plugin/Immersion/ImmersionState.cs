using System;
using System.Reflection;

namespace NOXMFD
{
    // Restricts which missiles Cycle Missile reaches; AirToAir/AirToGround enforced in WeaponSelectors.
    internal enum CombatMode { All, AirToAir, AirToGround }

    // MasterArmsOn/PowerOn/CombatMode have no game-side field to patch, so they're reset here per
    // aircraft instead of at spawn via HarmonyPatches. None persist across restart; only ImmersionConfig does.
    internal static class ImmersionState
    {
        public static bool MasterArmsOn = true;
        public static bool PowerOn = true;
        public static CombatMode CombatMode = CombatMode.All;

        private static Aircraft? _spawnDefaultsAircraft;
        private static Aircraft? _engineOffSentFor;   // client only: we asked the server to toggle it off

        // The wire form of a combat mode; anything unknown is ALL.
        internal static CombatMode ParseCombatMode(string? s) =>
            s == "aa" ? CombatMode.AirToAir : s == "ag" ? CombatMode.AirToGround : CombatMode.All;

        // No-op until the aircraft reference changes.
        public static void EnsureSpawnDefaults(Aircraft ac)
        {
            if (ReferenceEquals(ac, _spawnDefaultsAircraft)) return;
            _spawnDefaultsAircraft = ac;
            MasterArmsOn = ImmersionConfig.MasterArmsOnOnStart;
            PowerOn = ImmersionConfig.PowerOnOnStart;
            // HarmonyPatches' OnStartServer patch only runs where this process is the server. A client
            // on someone else's server spawns with the server's ignition on, so it switches the engine
            // off through the stock networked toggle instead (it may run briefly first). While the boot
            // sequence runs, the game has already sent that toggle.
            if (!ImmersionConfig.EngineOnOnStart && !ac.IsServer && ac.HasAuthority && ac.Ignition && !BootHandler.IsBooting)
            {
                _engineOffSentFor = ac;
                ac.CmdToggleIgnition();
            }
            // Via SetCombatMode so a respawn restores the HUD baseline instead of leaving a stale forced preset applied.
            Keybinds.SetCombatMode(CombatMode.All);
            // On top of that reset: the layouts of the active master mode are still on the screens. Also
            // how a mode chosen at the main menu reaches the first aircraft.
            MasterModeSwitch.ApplyGamePart();
        }

        // Right after the boot sequence's own ignition toggle: puts the engine back off if our default
        // had already switched it off, so the first throttle input starts it.
        internal static void OnBootStarted(Aircraft ac)
        {
            if (ImmersionConfig.EngineOnOnStart) return;
            if (ac.IsServer) ac.NetworkIgnition = false;
            // Not read from ac.Ignition: neither toggle has come back from the server yet.
            else if (ReferenceEquals(ac, _engineOffSentFor)) ac.CmdToggleIgnition();
        }

        // Toggles the engine the way the game's own Toggle Engine input does (PilotPlayerState): its
        // first use also marks the throttle used and raises OnFirstThrottleUse(true), which plays a
        // waiting boot sequence and tells BootHandler the ignition is already handled. A bare
        // CmdToggleIgnition leaves the boot screen waiting, and the first throttle input then has
        // BootHandler toggle the ignition again, switching the engine back off.
        private static FieldInfo? _hasUsedThrottle, _onFirstThrottleUse;
        private static bool _bootFieldsLooked;
        internal static void ToggleIgnition(Aircraft ac)
        {
            ac.CmdToggleIgnition();
            if (!BootHandler.IsBooting || !ac.TryGetPilotPlayerState(out PilotPlayerState pilot)) return;
            if (!_bootFieldsLooked)
            {
                _bootFieldsLooked = true;
                const BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Instance;
                _hasUsedThrottle = typeof(PilotPlayerState).GetField("hasUsedThrottle", flags);
                // A field-like event's backing delegate shares the event's name.
                _onFirstThrottleUse = typeof(PilotPlayerState).GetField("OnFirstThrottleUse", flags);
                if (_hasUsedThrottle == null || _onFirstThrottleUse == null)
                    Plugin.Log?.LogWarning("[NOXMFD] PilotPlayerState.hasUsedThrottle/OnFirstThrottleUse not found: engine binds won't start the boot sequence.");
            }
            if (_hasUsedThrottle == null || _onFirstThrottleUse == null) return;
            try
            {
                if ((bool)_hasUsedThrottle.GetValue(pilot)) return;
                _hasUsedThrottle.SetValue(pilot, true);
                (_onFirstThrottleUse.GetValue(pilot) as Action<bool>)?.Invoke(true);
            }
            catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] starting the boot sequence failed: {ex.Message}"); }
        }
    }
}
