using System.Reflection;
using NuclearOption.PhysicalHUD;
using TMPro;
using UnityEngine;

namespace NOXMFD
{
    // Shared pieces for drawing NOXMFD's own symbology on the game's 3D HUD. That HUD is world-space
    // meshes on one layer, rendered by its own overlay camera, so added text has to be a 3D
    // TextMeshPro on the same layer, with a native readout's font and material.
    //
    // Units: both HUD planes sit at a distance the game derives from the FOV, so a local unit is the
    // same fraction of the screen at any zoom (the screen is about 93 units tall). A font size is
    // ten times the line height in those units.
    internal static class PhysicalHudOverlay
    {
        // #FFAA00, colors.css's --no-amber: the one accent for every cue NOXMFD adds to the HUD, distinct
        // from the game's green symbology where the two overlap.
        internal static readonly Color Amber = new Color(1f, 0.6667f, 0f, 1f);

        // `style` decides the stencil as well as the look: cockpit-fixed readouts use a material the
        // cockpit can mask, visor readouts one that always draws. Pass one from the plane the text
        // goes on.
        internal static TextMeshPro CreateText(string name, TMP_Text style, Transform parent,
            float fontSize, Color color, TextAlignmentOptions alignment)
        {
            var go = new GameObject(name) { layer = style.gameObject.layer };
            go.transform.SetParent(parent, false);
            var text = go.AddComponent<TextMeshPro>();
            text.font = style.font;
            text.fontSharedMaterial = style.fontSharedMaterial;
            text.fontSize = fontSize;
            text.textWrappingMode = TextWrappingModes.NoWrap;
            text.alignment = alignment;
            text.color = color;
            return text;
        }

        internal static void SetVisible(TMP_Text? text, bool visible)
        {
            if (text != null && text.gameObject.activeSelf != visible) text.gameObject.SetActive(visible);
        }

        private static FieldInfo? _bearingReadoutField;
        private static bool _loggedVisorStyleFailure;

        // The visor's own heading readout, as the style source for marks on the visor plane.
        internal static bool TryGetVisorStyle(out PhysicalHUDRoot root, out TMP_Text style)
        {
            root = SceneSingleton<PhysicalHUDRoot>.i;
            style = null!;
            if (root == null || root.HMDCenterController == null) return false;
            _bearingReadoutField ??= typeof(PhysicalHMDCenter).GetField("bearingReadout", BindingFlags.Instance | BindingFlags.NonPublic);
            style = (_bearingReadoutField?.GetValue(root.HMDCenterController) as TMP_Text)!;
            if (style != null) return true;
            if (!_loggedVisorStyleFailure)
            {
                _loggedVisorStyleFailure = true;
                Plugin.Log?.LogWarning("[NOXMFD] PhysicalHMDCenter.bearingReadout not found; focus and squad target marks are unavailable.");
            }
            return false;
        }

        // A top corner (xSign -1 left, +1 right) of the unit's native marker, in HMDCenter space.
        // False when the game draws no marker for it, which includes every off-screen unit.
        internal static bool TryGetMarkerCorner(PhysicalHUDRoot root, uint unitId, float xSign, out Vector3 localPosition)
        {
            localPosition = default;
            if (!TargetUnitLookup.TryResolve(unitId, out Unit unit)) return false;
            if (root.MarkerManager == null || !root.MarkerManager.TryGetMarker(unit, out var marker)) return false;
            Vector2 corner = marker.screenPos + new Vector2(xSign * marker.pixelSize.x, marker.pixelSize.y) * 0.5f;
            localPosition = root.MainCamera.ScreenToCollimatedLocal(corner, root.CollimationDistance);
            return true;
        }
    }
}
