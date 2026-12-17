using NuclearOption.PhysicalHUD;
using TMPro;
using UnityEngine;

namespace NOXMFD
{
    // Amber "+" at the top-left of the shared focused lock's native target marker (TargetFocus.Id,
    // issue #62), so a pilot with several targets locked can tell which one Next/Previous has focus
    // without looking away to a display. Issue #68 (docs/single-target-weapon-release.md) releases at
    // that same lock.
    //
    // Runs after PhysicalHUDMarkerManager and PhysicalHUDRoot (orders 0 and 3), so it reads this
    // frame's marker position rather than trailing the marker by a frame.
    [DefaultExecutionOrder(10)]
    internal sealed class HudFocusMark : MonoBehaviour
    {
        private const float MarkSize = 14f;

        private TMP_Text? _mark;

        private void LateUpdate()
        {
            uint focusedId = TargetFocus.Id;
            if (focusedId == 0 || !PhysicalHudOverlay.TryGetVisorStyle(out PhysicalHUDRoot root, out TMP_Text style)
                || !PhysicalHudOverlay.TryGetMarkerCorner(root, focusedId, -1f, out Vector3 corner))
            {
                PhysicalHudOverlay.SetVisible(_mark, false);
                return;
            }

            if (_mark == null)
            {
                _mark = PhysicalHudOverlay.CreateText("NOXMFD_FocusMark", style, root.HMDCenter,
                    MarkSize, PhysicalHudOverlay.Amber, TextAlignmentOptions.Center);
                _mark.text = "+";
            }
            _mark.transform.localPosition = corner;
            PhysicalHudOverlay.SetVisible(_mark, true);
        }

        private void OnDestroy()
        {
            if (_mark != null) Destroy(_mark.gameObject);
        }
    }
}
