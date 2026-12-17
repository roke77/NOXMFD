using System;
using System.Collections.Generic;
using System.Reflection;
using BepInEx.Configuration;
using NuclearOption.PhysicalHUD;
using UnityEngine;

namespace NOXMFD
{
    // Compact HUD: pulls the native nose-following HUD readouts into a compact cluster
    // (HudCompactLayoutMath holds the tuned preset). The readouts are prefab children of the 3D HUD's
    // center and of the aircraft's PhysicalHUDAppManager. Mission-scoped like HudDeclutter; nothing
    // outlives the HUD.
    //
    // Two pieces of game code write the same transforms. The boot animation collapses every readout
    // to the center and puts it back, so nothing here runs while it plays. The app manager glides
    // some readouts onto the visor when the pilot looks away from the nose, working from positions
    // it cached at spawn; it has to re-read them after every move made here, and nothing here may
    // move a readout while it is on the visor, because that would cache the visor position as home.
    //
    // Original transforms are captured once per PhysicalHUDAppManager instance. The compass survives
    // an aircraft respawn, so everything is restored before a re-capture — otherwise the moved values
    // would be captured as the originals.
    internal class HudCompactLayout : MonoBehaviour
    {
        private static ConfigEntry<bool>? _enabled;
        private static bool Enabled => _enabled?.Value ?? false;

        // The one F1-menu checkbox; read every Sync, so a toggle applies or restores within 0.5 s.
        public static void Bind(ConfigFile config) =>
            _enabled = config.Bind("HUD", "Compact HUD", false,
                "Pull the nose-following HUD readouts into a compact cluster around the pitch ladder.");

        // The Toggle Compact HUD keybind and its remote twin. Writing .Value persists to the cfg, and
        // the next Sync applies or restores.
        internal static void Toggle()
        {
            if (_enabled != null) _enabled.Value = !_enabled.Value;
        }

        private static readonly FieldInfo? WasDockedField = typeof(PhysicalHUDAppManager).GetField("wasDocked", BindingFlags.Instance | BindingFlags.NonPublic);
        private static readonly MethodInfo? RebuildDockableApps = typeof(PhysicalHUDAppManager).GetMethod("RebuildDockableApps", BindingFlags.Instance | BindingFlags.NonPublic);

        private sealed class Moved
        {
            internal Transform T = null!;
            internal Vector3 Orig;          // also its position from the HUD center: every parent
            internal Vector3 OrigScale;     // between the two is an identity transform
        }

        private sealed class BlockState
        {
            internal HudCompactLayoutMath.Block Def;
            internal readonly List<Moved> Members = new List<Moved>();
        }

        private readonly List<BlockState> _blocks = new List<BlockState>();
        private PhysicalHUDAppManager? _apps;
        private float _appliedDistance = -1f;

        private void Update()
        {
            PhysicalHUDRoot root = SceneSingleton<PhysicalHUDRoot>.i;
            PhysicalHUDAppManager apps = SceneSingleton<PhysicalHUDAppManager>.i;
            if (root == null || apps == null) return;
            // The distance follows the FOV, so the blocks keep their place on the ladder in a zoom.
            bool stale = Enabled
                ? apps != _apps || Mathf.Abs(root.CollimationDistance - _appliedDistance) > 0.01f
                : _blocks.Count > 0;
            if (!stale) return;
            try
            {
                if (!CanMove(root, apps)) return;
                if (!Enabled)
                {
                    Restore(apps);
                    return;
                }
                if (apps != _apps)
                {
                    Restore(apps);
                    Capture(root, apps);
                }
                Apply(root, apps);
            }
            catch (Exception ex)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] Compact HUD layout failed; restoring the native layout: {ex}");
                RestoreTransforms();
                enabled = false;
            }
        }

        private static bool CanMove(PhysicalHUDRoot root, PhysicalHUDAppManager apps)
        {
            if (WasDockedField == null || RebuildDockableApps == null)
                throw new MissingMemberException("PhysicalHUDAppManager.wasDocked or RebuildDockableApps");
            if (BootHandler.IsBooting) return false;
            PhysicalLoadingScreen? loading = root.LoadingScreen;
            if (loading != null && loading.IsPlaying) return false;
            return !(bool)WasDockedField.GetValue(apps);
        }

        private void Capture(PhysicalHUDRoot root, PhysicalHUDAppManager apps)
        {
            _apps = apps;
            Transform center = root.HUDCenterController.transform;
            foreach (HudCompactLayoutMath.Block def in HudCompactLayoutMath.Preset)
            {
                var block = new BlockState { Def = def };
                foreach (string name in def.Members)
                {
                    Transform? t = center.Find(name) ?? apps.transform.Find(name);
                    if (t != null) block.Members.Add(new Moved { T = t, Orig = t.localPosition, OrigScale = t.localScale });
                }
                if (block.Members.Count > 0) _blocks.Add(block);
            }
        }

        private void Apply(PhysicalHUDRoot root, PhysicalHUDAppManager apps)
        {
            _appliedDistance = root.CollimationDistance;
            foreach (BlockState b in _blocks)
            {
                Vector3 anchor = b.Members[0].Orig;
                var target = new Vector3(
                    HudCompactLayoutMath.DegToUnits(b.Def.XDeg, _appliedDistance),
                    HudCompactLayoutMath.DegToUnits(b.Def.YDeg, _appliedDistance), 0f);
                foreach (Moved m in b.Members)
                {
                    if (m.T == null) continue;
                    m.T.localPosition = target + (m.Orig - anchor) * b.Def.Size;
                    m.T.localScale = m.OrigScale * b.Def.Size;
                }
            }
            RebuildDockableApps!.Invoke(apps, null);
        }

        private void Restore(PhysicalHUDAppManager apps)
        {
            if (_blocks.Count == 0) return;
            RestoreTransforms();
            RebuildDockableApps!.Invoke(apps, null);
        }

        private void RestoreTransforms()
        {
            foreach (BlockState b in _blocks)
                foreach (Moved m in b.Members)
                    if (m.T != null)
                    {
                        m.T.localPosition = m.Orig;
                        m.T.localScale = m.OrigScale;
                    }
            _blocks.Clear();
            _apps = null;
            _appliedDistance = -1f;
        }

        private void OnDestroy() => RestoreTransforms();
    }
}
