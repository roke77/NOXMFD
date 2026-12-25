using System.Reflection;
using NuclearOption.PhysicalHUD;
using TMPro;
using UnityEngine;

namespace NOXMFD
{
    // Time-to-impact readout for the shared focused target, one line below the native radar altitude.
    // It sits inside the altitude gauge, so it follows the gauge onto the visor when the pilot looks
    // away from the nose, and is rebuilt with it on each aircraft respawn.
    internal sealed class HudTtiCue : MonoBehaviour
    {
        // The gauge's own line spacing, in HUD units.
        private const float LineSpacing = 2.25f;

        private static FieldInfo? _radarAltField;
        private static bool _loggedBuildFailure;

        // Recomputing TTI walks UnitRegistry.allUnits, so keep it on the same 4 Hz cadence as the
        // contact snapshots. Visibility still reacts every frame through the cheap focus/aircraft
        // gates above.
        private const float RecomputeInterval = 0.25f;
        private float _recomputeTimer;
        private uint  _cachedTargetId;
        private float _cachedTti = -1f;

        private TMP_Text? _label;
        private string?   _lastLabelText;

        private void LateUpdate()
        {
            uint targetId = TargetFocus.Id;
            if (!GameManager.GetLocalAircraft(out Aircraft ac) || ac == null || targetId == 0)
            {
                Hide();
                return;
            }

            if (_label == null && !Build())
            {
                Hide();
                return;
            }

            _recomputeTimer += Time.deltaTime;
            if (targetId != _cachedTargetId || _recomputeTimer >= RecomputeInterval)
            {
                _recomputeTimer = 0f;
                _cachedTargetId = targetId;
                _cachedTti = TargetTtiEstimator.ComputeTti(targetId, ac.persistentID.Id);
            }

            if (_cachedTti < 0f)
            {
                // Not Hide(): that resets _cachedTti to -1, which the recompute condition above no
                // longer treats as its own trigger — adding it back would defeat the 4 Hz throttle on
                // every frame a lock has nothing airborne to show a TTI for, the normal state. Just
                // stay hidden; the cached "no TTI" result survives to the next frame, and a new lock
                // still forces a recompute via the targetId check above.
                SetVisible(false);
                return;
            }
            SetLabelText("TTI " + HudTtiMath.FormatTti(_cachedTti));
            SetVisible(true);
        }

        // Formatting runs every frame; skip the text write when the second hasn't changed.
        private void SetLabelText(string text)
        {
            if (_lastLabelText == text) return;
            _lastLabelText = text;
            _label!.text = text;
        }

        private bool Build()
        {
            PhysicalHUDAppManager apps = SceneSingleton<PhysicalHUDAppManager>.i;
            if (apps == null) return false;
            PhysicalAltitudeGauge gauge = apps.GetComponentInChildren<PhysicalAltitudeGauge>(true);
            _radarAltField ??= typeof(PhysicalAltitudeGauge).GetField("radarAltDisplay", BindingFlags.NonPublic | BindingFlags.Instance);
            var radarAlt = gauge != null ? _radarAltField?.GetValue(gauge) as TMP_Text : null;
            if (radarAlt == null)
            {
                if (!_loggedBuildFailure)
                {
                    _loggedBuildFailure = true;
                    Plugin.Log?.LogWarning("[NOXMFD] HUD TTI: PhysicalAltitudeGauge.radarAltDisplay not found; cue unavailable.");
                }
                return false;
            }

            _label = PhysicalHudOverlay.CreateText("NOXMFD_TtiCue", radarAlt, radarAlt.transform.parent,
                radarAlt.fontSize, PhysicalHudOverlay.Amber, radarAlt.alignment);
            RectTransform rect = _label.rectTransform;
            RectTransform source = radarAlt.rectTransform;
            rect.pivot = source.pivot;
            rect.sizeDelta = source.sizeDelta;
            rect.anchoredPosition = source.anchoredPosition - new Vector2(0f, LineSpacing);
            _lastLabelText = null;
            return true;
        }

        private void SetVisible(bool visible) => PhysicalHudOverlay.SetVisible(_label, visible);

        // Drop the cached TTI with visibility so a new lock cannot briefly inherit the previous
        // lock's countdown before the next scheduled recompute.
        private void Hide()
        {
            SetVisible(false);
            _cachedTargetId = 0;
            _cachedTti = -1f;
            _recomputeTimer = 0f;
        }

        private void OnDestroy()
        {
            if (_label != null) Destroy(_label.gameObject);
            _label = null;
        }
    }
}
