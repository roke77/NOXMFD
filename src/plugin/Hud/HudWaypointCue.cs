using System.Globalization;
using NuclearOption.PhysicalHUD;
using TMPro;
using UnityEngine;

namespace NOXMFD
{
    // The in-game HUD navigation cue: a bug riding the native heading tape plus a two-line readout
    // at its top right. RouteStore resolves the effective route waypoint or steer point; this class
    // only draws it. Amber, not HUD green: the tick labels immediately behind the bug are green.
    internal class HudWaypointCue : MonoBehaviour
    {
        // A "V" is the chevron, pointing down at 0 deg.
        private const float BugSize = 10f;
        private const float ReadoutSize = 14f;

        private MeshRenderer? _tape;
        private TMP_Text? _style;          // native readout the font and material come from
        private TMP_Text? _bug;
        private TMP_Text? _readout;
        private string?   _lastReadoutText;
        private static bool _loggedBuildFailure;

        private void LateUpdate()
        {
            // The tape outlives an aircraft respawn, but the readout our material belongs to doesn't.
            // Unity fake-null on it is the signal to rebuild.
            if ((_style == null || _tape == null) && !Build()) return;

            // RouteStore is the plugin's own in-process route data — reading it needs no network
            // round trip.
            if (!RouteStore.TryGetActiveNavigationPoint(
                    out float wx, out float wz, out string pointName, out int pointIndex, out bool isSteerPoint)
                || !ResolveOwnship(out Vector3 world, out float hdg))
            {
                SetVisible(false);
                return;
            }

            // Bearing math runs entirely in the floating-origin-corrected world frame RouteStore
            // stores waypoints in (position - Datum.originPosition). Raw Unity positions drift as
            // the world re-centers, so mixing the two frames would put the bug progressively
            // further off the longer a mission runs.
            float bearing = HudWaypointCueMath.BearingDeg(world.x, world.z, wx, wz);
            float relative = HudWaypointCueMath.RelativeDeg(hdg, bearing); // -180..180, + = turn right
            float distanceKm = HudWaypointCueMath.DistanceKm(world.x, world.z, wx, wz);

            SetVisible(true);
            PlaceBug(relative);

            string label = (isSteerPoint ? "STP" : "WPT ") + (pointIndex + 1).ToString(CultureInfo.InvariantCulture);
            // ASCII separators: the HUD font has no middle dot.
            string readoutText = string.Format(CultureInfo.InvariantCulture,
                "{0}{1}\n{2:0.0} km  brg {3:000}",
                label,
                pointName.Length > 0 ? " - " + pointName : string.Empty,
                distanceKm,
                Mathf.RoundToInt(bearing) % 360);
            if (_lastReadoutText != readoutText)
            {
                _readout!.text = readoutText;
                _lastReadoutText = readoutText;
            }
        }

        // On tape: a chevron at the bearing's own position. Off tape: the same chevron rotated a
        // quarter turn and pinned to the edge it left, so it reads as "turn this way, a lot" rather
        // than as a marker that stopped moving mid-turn — the ±45° window is narrow enough that a
        // silently clamped bug would be actively misleading.
        private void PlaceBug(float relative)
        {
            Transform tape = _tape!.transform;
            Vector3 size = Vector3.Scale(_tape.localBounds.size, tape.localScale);
            var placement = HudWaypointCueMath.PlaceBug(relative, size.x, size.y);

            _bug!.transform.localPosition = tape.localPosition + new Vector3(placement.X, placement.Y, 0f);
            // The chevron points down; -90 aims it right, +90 aims it left.
            _bug.transform.localEulerAngles = new Vector3(0f, 0f, placement.RotationZ);
            // Above the tape's top-right corner, growing upward, clear of the clock beside the tape.
            _readout!.transform.localPosition = tape.localPosition + new Vector3(size.x * 0.5f + 0.7f, size.y * 0.5f + 0.35f, 0f);
        }

        private void SetVisible(bool on)
        {
            PhysicalHudOverlay.SetVisible(_bug, on);
            PhysicalHudOverlay.SetVisible(_readout, on);
        }

        // Ownship's world position and the heading the TAPE is scrolled by. The game drives the tape
        // off the cockpit transform, NOT the aircraft's — the cockpit moves on its own, so reading the
        // aircraft's heading here would leave the bug lagging the tick marks it sits among.
        private static bool ResolveOwnship(out Vector3 world, out float heading)
        {
            world = Vector3.zero;
            heading = 0f;
            if (!GameManager.GetLocalAircraft(out Aircraft aircraft) || aircraft == null) return false;
            if (aircraft.cockpit == null) return false;

            world   = aircraft.transform.position - Datum.originPosition;
            heading = aircraft.cockpit.transform.eulerAngles.y;
            return true;
        }

        // Parented beside the tape rather than under it: the tape is a unit quad sized by its scale,
        // which would stretch a child.
        private bool Build()
        {
            DestroyParts();
            PhysicalHUDRoot root = SceneSingleton<PhysicalHUDRoot>.i;
            PhysicalHUDAppManager apps = SceneSingleton<PhysicalHUDAppManager>.i;
            if (root == null || apps == null) return false;
            _tape = root.HUDCenterController.CompassTapeRenderer;
            PhysicalBearing bearing = apps.GetComponentInChildren<PhysicalBearing>(true);
            _style = bearing != null ? bearing.GetComponentInChildren<TextMeshPro>(true) : null;
            if (_tape == null || _style == null)
            {
                if (!_loggedBuildFailure)
                {
                    _loggedBuildFailure = true;
                    Plugin.Log?.LogWarning("[NOXMFD] HUD heading tape or PhysicalBearing readout not found; waypoint cue unavailable.");
                }
                return false;
            }

            Transform parent = _tape.transform.parent;
            _bug = PhysicalHudOverlay.CreateText("NOXMFD_WaypointBug", _style, parent,
                BugSize, PhysicalHudOverlay.Amber, TextAlignmentOptions.Capline);
            _bug.text = "V";
            _readout = PhysicalHudOverlay.CreateText("NOXMFD_WaypointReadout", _style, parent,
                ReadoutSize, PhysicalHudOverlay.Amber, TextAlignmentOptions.BottomLeft);
            _readout.rectTransform.pivot = Vector2.zero;
            _lastReadoutText = null;
            return true;
        }

        private void DestroyParts()
        {
            if (_bug != null) Destroy(_bug.gameObject);
            if (_readout != null) Destroy(_readout.gameObject);
        }

        // The tape these sit beside belongs to the scene's HUD, which can outlive this mission-scoped
        // component.
        private void OnDestroy() => DestroyParts();
    }
}
