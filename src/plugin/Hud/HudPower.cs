using NuclearOption.PhysicalHUD;
using UnityEngine;

namespace NOXMFD
{
    // Full HUD kill-switch (issue #69). Unlike HudDeclutter's per-widget hiding, Power OFF hides the
    // entire in-cockpit HUD in one shot. It has two layers, each with its own switch: the 3D HUD,
    // drawn by one overlay camera, and the canvas tree (FlightHud.EnableCanvas) that still hosts the
    // weapon panel, the TGP cue and the objective overlay. NOXMFD's own cues live on one or the other.
    //
    // Runs after PhysicalHUDRoot (order 3), which turns its overlay camera back on every frame in
    // cockpit view. That also makes restoring it automatic.
    [DefaultExecutionOrder(10)]
    internal class HudPower : MonoBehaviour
    {
        private bool _forcedOff;

        private void LateUpdate()
        {
            if (!ImmersionState.PowerOn)
            {
                PhysicalHUDRoot root = SceneSingleton<PhysicalHUDRoot>.i;
                if (root != null) root.HUDOverlayCamera.enabled = false;
                // Re-asserted every frame: the game enables the canvas on camera and pause changes.
                FlightHud.EnableCanvas(false);
                _forcedOff = true;
                return;
            }
            if (!_forcedOff) return;
            // Only restore in cockpit view — matches GameplayUI.ResumeGame's own guard, so powering
            // back on mid chase-cam doesn't fight the native camera-driven hide.
            CameraStateManager cam = SceneSingleton<CameraStateManager>.i;
            if (cam != null && cam.currentState != cam.cockpitState) return;
            FlightHud.EnableCanvas(true);
            _forcedOff = false;
        }
    }
}
