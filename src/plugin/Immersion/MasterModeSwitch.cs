namespace NOXMFD
{
    // Applies a master mode's game part (docs/master-mode.md): combat mode, HUD filters, target filters.
    // The one entry point behind the keybinds and master-mode.load. Main thread only.
    internal static class MasterModeSwitch
    {
        public static bool Load(int index)
        {
            if (!MasterModeStore.Activate(index)) return false;
            ApplyGamePart();
            return true;
        }

        // Also called on every new aircraft (ImmersionState.EnsureSpawnDefaults), which resets the combat
        // mode. It leaves the stamp alone, so a respawn never reloads the screens.
        //
        // The order matters. A combat mode change can switch the weapon, which makes the game change the
        // HUD filters by itself, and HudCombatModeFilters loads its own at the same point, so the HUD
        // preset comes after both. TGT is last because, while its HUD button is on, the game overwrites
        // the target filters every time HUD filters are applied (TargetListSelector.SetFilters).
        public static void ApplyGamePart()
        {
            MasterMode? mode = MasterModeStore.Active;
            if (mode == null) return;
            if (mode.Combat.Length > 0) Keybinds.SetCombatMode(ImmersionState.ParseCombatMode(mode.Combat));
            if (mode.Hud > 0) HudPresetStore.LoadPreset(mode.Hud);
            if (mode.Tgt > 0) TgtPresetStore.LoadPreset(mode.Tgt);
        }
    }
}
