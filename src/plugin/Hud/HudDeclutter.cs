using System;
using System.Collections.Generic;
using System.Reflection;
using NuclearOption.PhysicalHUD;
using UnityEngine;
using UnityEngine.UI;

namespace NOXMFD
{
    // Mission-scoped HUD declutter. Lives on the same GameObject as TelemetryReader (created when
    // a mission starts, destroyed when it ends), so there's nothing to restore on mission end —
    // the HUD is torn down with the aircraft anyway.
    //
    // Re-applied on a slow interval because the game rebuilds the HUD per aircraft spawn. Reading
    // HudDeclutterConfig each tick means a flag flip elsewhere hides or restores within one interval.
    internal class HudDeclutter : MonoBehaviour
    {
        private const float Interval = 0.5f;
        private float _timer = Interval; // apply immediately on first Update

        private void Update()
        {
            UpdateMinimap();                       // cheap, every frame — responsive, no flicker

            _timer += Time.unscaledDeltaTime;
            if (_timer < Interval) return;
            _timer = 0f;
            ApplyHudApps();
        }

        // ---- HUD widgets -----------------------------------------------------------------------

        private void ApplyHudApps()
        {
            UpdateWeaponPanel(HudDeclutterConfig.HideWeaponAmmo);
            UpdateKillFeed(HudDeclutterConfig.HideKillFeed);
            UpdateVisorReadouts(HudDeclutterConfig.HideTopBoxes);
        }

        // The flight readouts that follow the pilot's head away from the nose: the visor's heading and
        // attitude panel, and the cockpit HUD's own readouts, which glide onto the visor. With docking
        // disallowed those stay in the cockpit-fixed HUD, so they're still there looking forward.
        private static FieldInfo? _topPanelField;
        private static bool _loggedTopPanelFailure;
        private bool _visorHidden;

        private void UpdateVisorReadouts(bool shouldHide)
        {
            if (!shouldHide && !_visorHidden) return;

            // The boot sequence holds docking off itself and hands it back when it ends.
            PhysicalHUDAppManager apps = SceneSingleton<PhysicalHUDAppManager>.i;
            if (apps != null) apps.SetVisorDockingAllowed(!shouldHide && !BootHandler.IsBooting);

            PhysicalHMDCenter visor = SceneSingleton<PhysicalHMDCenter>.i;
            if (visor != null)
            {
                _topPanelField ??= typeof(PhysicalHMDCenter).GetField("topPanelBearing", BindingFlags.Instance | BindingFlags.NonPublic);
                if (_topPanelField?.GetValue(visor) is Transform panel && panel != null)
                    // Scale, because the game re-asserts the panel's active state every frame.
                    panel.localScale = shouldHide ? Vector3.zero : Vector3.one;
                else if (!_loggedTopPanelFailure)
                {
                    _loggedTopPanelFailure = true;
                    Plugin.Log?.LogWarning("[NOXMFD] PhysicalHMDCenter.topPanelBearing not found; the visor heading panel can't be hidden.");
                }
            }
            _visorHidden = shouldHide;
        }

        // Weapon / ammo / countermeasure readouts. The player's HUD Weapons setting picks where the
        // game draws them: 1 is CombatHUD's private 'topRightPanel', 0 the two 3D HUD apps. 2 also uses
        // the 3D apps, but only on an aircraft without a Tac Screen, so they are switched whatever the
        // setting.
        private static FieldInfo? _topRightPanelField;
        private static bool _loggedWeaponPanelReadFailure;
        private bool _weaponPanelHidden;

        private void UpdateWeaponPanel(bool shouldHide)
        {
            if (!shouldHide && !_weaponPanelHidden) return;
            _weaponPanelHidden = shouldHide;
            SetAppActive<PhysicalWeaponIndicator>(!shouldHide);
            SetAppActive<PhysicalCounterMeasureIndicator>(!shouldHide);

            CombatHUD hud = SceneSingleton<CombatHUD>.i;
            if (hud == null) return;
            if (_topRightPanelField == null)
                _topRightPanelField = typeof(CombatHUD).GetField("topRightPanel", BindingFlags.Instance | BindingFlags.NonPublic);
            GameObject? panel;
            try { panel = (_topRightPanelField ?? throw new MissingFieldException("CombatHUD.topRightPanel")).GetValue(hud) as GameObject; }
            catch (Exception ex)
            {
                if (!_loggedWeaponPanelReadFailure)
                {
                    _loggedWeaponPanelReadFailure = true;
                    Plugin.Log?.LogWarning($"[NOXMFD] HUD weapon-panel reflection read failed; declutter is unavailable: {ex}");
                }
                return;
            }
            if (panel == null) return;

            panel.SetActive(!shouldHide && PlayerSettings.hudWeapons == 1);
        }

        private static void SetAppActive<T>(bool active) where T : PhysicalHUDApp
        {
            PhysicalHUDAppManager apps = SceneSingleton<PhysicalHUDAppManager>.i;
            if (apps == null) return;
            T app = apps.GetComponentInChildren<T>(true);
            if (app != null && app.gameObject.activeSelf != active) app.SetActive(active);
        }

        // Native kill-feed ticker = MessageUI's private 'killFeedText' TextMeshProUGUI — a Graphic,
        // so it's disabled rather than SetActive'd: the underlying MessageFeed queue keeps
        // enqueueing/dequeuing lines regardless, only the on-screen text needs to disappear.
        // MessageUI's general message feed ('messageText') is a separate field, untouched.
        private static FieldInfo? _killFeedTextField;
        private static bool _loggedKillFeedReadFailure;
        private bool _killFeedHidden;

        private void UpdateKillFeed(bool shouldHide)
        {
            MessageUI ui = SceneSingleton<MessageUI>.i;
            if (ui == null) return;
            if (_killFeedTextField == null)
                _killFeedTextField = typeof(MessageUI).GetField("killFeedText", BindingFlags.Instance | BindingFlags.NonPublic);
            Graphic? feed;
            try { feed = (_killFeedTextField ?? throw new MissingFieldException("MessageUI.killFeedText")).GetValue(ui) as Graphic; }
            catch (Exception ex)
            {
                if (!_loggedKillFeedReadFailure)
                {
                    _loggedKillFeedReadFailure = true;
                    Plugin.Log?.LogWarning($"[NOXMFD] HUD kill-feed reflection read failed; declutter is unavailable: {ex}");
                }
                return;
            }
            if (feed == null) return;

            if (shouldHide)
            {
                if (feed.enabled)
                {
                    feed.enabled = false;
                    _killFeedHidden = true;
                }
            }
            else if (_killFeedHidden)
            {
                feed.enabled = true;
                _killFeedHidden = false;
            }
        }

        // ---- Minimap ---------------------------------------------------------------------------
        // The corner minimap and the full M-key map are the same DynamicMap (minimized vs
        // maximized), so we can't destroy it. While minimized we: suppress the map canvas (the
        // game re-enables it itself on Maximize), disable the LowerLeftPanel box background, and
        // hide the forwardRef / GridAircraft ornaments. All restored when maximized or toggled off.
        private bool _minimapHidden;
        private Image? _minimapBox;
        private readonly List<GameObject> _minimapOrnaments = new List<GameObject>();

        private void UpdateMinimap()
        {
            DynamicMap map = SceneSingleton<DynamicMap>.i;
            if (map == null) return;

            bool hide = HudDeclutterConfig.HideMinimap && !DynamicMap.mapMaximized;
            if (hide)
            {
                DynamicMap.EnableCanvas(false);       // idempotent; re-asserts after Minimize()
                ResolveMinimapExtras(map);
                if (_minimapBox != null) _minimapBox.enabled = false;
                foreach (GameObject o in _minimapOrnaments) if (o != null) o.SetActive(false);
                _minimapHidden = true;
            }
            else if (_minimapHidden)
            {
                DynamicMap.EnableCanvas(true);
                if (_minimapBox != null) _minimapBox.enabled = true;
                foreach (GameObject o in _minimapOrnaments) if (o != null) o.SetActive(true);
                _minimapHidden = false;
            }
        }

        // The box background is the LowerLeftPanel Image (parent of HUDMapAnchor); the ornaments are
        // the map markers parented directly under HUDMapAnchor (everything except the MapCanvas,
        // which EnableCanvas already handles, and which hosts the persistent DynamicMap logic).
        private void ResolveMinimapExtras(DynamicMap map)
        {
            if (_minimapBox != null || map.hudMapAnchor == null) return;
            Transform anchor = map.hudMapAnchor.transform;

            if (anchor.parent != null) anchor.parent.TryGetComponent(out _minimapBox);

            _minimapOrnaments.Clear();
            for (int i = 0; i < anchor.childCount; i++)
            {
                Transform c = anchor.GetChild(i);
                if (c.name != "MapCanvas") _minimapOrnaments.Add(c.gameObject);
            }
        }

        private void OnDestroy() => _minimapOrnaments.Clear();
    }
}
