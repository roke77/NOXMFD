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
    }
}
