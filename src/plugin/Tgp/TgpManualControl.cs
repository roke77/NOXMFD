using System;
using System.Collections.Generic;
using UnityEngine;

namespace NOXMFD
{
    // Manual pan/tilt/zoom override of the game's own TargetCam (docs/tgp-manual-control.md).
    // Off by default, keybind-driven; auto-exits the instant a real target lock exists, the
    // aircraft is lost, or the native landing cam takes over. Does NOT exit when an external
    // /tgp page closes — pointing at the native in-cockpit MFD alone is equally useful, so the
    // mod's own camera state doesn't depend on whether a browser happens to be open (see
    // docs/tgp-manual-control.md's Status section).
    //
    // A static class (like Keybinds/RatesConfig), not an instance TgpFeed owns: it has its own
    // state machine (ManualMode, pan direction, desired FOV) and its own TargetCam reflection
    // cache, and TgpFeed only needs to know the camera is already enabled — which manual engage
    // arranges by calling the same public TargetCam.SetTargetCam() TgpFeed itself calls on a
    // real lock. No coupling between the two beyond that shared camera.
    //
    // Area Track stores free aim as an offset from the aircraft's own forward so a centered camera
    // turns with the airframe instead of staying pinned to a world bearing. Point Track instead
    // drives the world-space _panDir directly from a locked world point.
    internal static class TgpManualControl
    {
        // Matches TargetCam.SetTargetCam()'s own targetFOV clamp range — the native camera never
        // goes tighter/wider than this, so reusing it needs no separate config. Internal (not
        // private): TgpLockZoom reuses the same range for its own real-lock zoom override
        // (docs/tgp-single-target-view.md), the same physical camera's FOV either way.
        internal const float MinFov = 0.25f;
        internal const float MaxFov = 20f;
        private const float ZoomRateFovPerSec = 6f;
        // How far a bound zoom axis has to move (in its own -1..1 units) before it's treated as
        // "the pilot actually moved it" and reclaims authority from Zoom In/Out — see Tick()'s
        // axisMoved check. Small enough to catch a deliberate nudge, bigger than float noise.
        private const float ZoomAxisMoveEpsilon = 0.01f;
        private const float PanSpeedDegPerSec = 60f;
        private const float TiltSpeedDegPerSec = 45f;
        private const float MaxElevationDeg = 85f;          // stay short of straight up/down — LookRotation degrades near the poles

        internal static bool ManualMode { get; private set; }
        internal static bool PointTrackActive => _pointTrackActive;

        // Read-only seam for the in-game HUD line-of-sight cue. The controller remains the sole
        // writer of _panDir; consumers get the final normalized world direction only while manual
        // mode actually owns TargetCam.
        internal static bool TryGetAimDirection(out Vector3 direction)
        {
            direction = _panDir;
            if (!ManualMode || float.IsNaN(direction.x) || float.IsNaN(direction.y) || float.IsNaN(direction.z) ||
                float.IsInfinity(direction.x) || float.IsInfinity(direction.y) || float.IsInfinity(direction.z) ||
                direction.sqrMagnitude <= 0.0001f)
            {
                direction = Vector3.zero;
                return false;
            }

            direction.Normalize();
            return true;
        }

        // How far a Point Track raycast reaches — matches AimCamera's own far clip plane (60000f)
        // in the decompile, so a locked point can't sit further out than the camera could ever draw it.
        private const float PointTrackRayDistance = 60000f;
        // World-geometry-only layer mask, matching the game's own spectator camera collision
        // checks (_scratch/full/CameraOrbitState.cs/CameraChaseState.cs/CameraControlledState.cs
        // all use this exact literal for a Physics.Linecast against terrain/scenery). Without it, a
        // maskless Physics.Raycast from the TargetCam mount — sitting inside/near the fuselage —
        // immediately self-hits the aircraft's own collider at point-blank range: the ray "hits"
        // a few meters away, often behind or into the airframe, which is exactly what read as
        // "Point Track snaps to face backward into the aircraft."
        private const int WorldGeometryLayerMask = 64;
        // SlewTo's ground probe starts this far above sea level; taller than any terrain.
        private const float SlewProbeHeightM = 10000f;
        // Bigger than ReadAxis's own 0.03 deadzone (Keybinds.cs) — that one's tuned for a
        // self-centering cursor stick, not for gating something as expensive/disruptive as a
        // redesignate raycast. A physical axis resting a few percent off dead center will still
        // pass 0.03 continuously, which re-raycasts and re-locks Point Track's point every single
        // tick — a tiny, imperceptible aim change is enough for the ray to land on a different
        // nearby surface feature each time, which reads as trembling between two close points.
        private const float PointTrackNudgeThreshold = 0.15f;
        // Cursor Select can promote either manual tracking mode into the game's normal unit lock.
        // The current ground look point must be within this many metres of a unit's pivot, or
        // within one full unit length for unusually large units. This is deliberately tighter than
        // the camera view: zooming out should not make an unrelated unit elsewhere in frame
        // selectable.
        private const float UnitLockMinRadiusM = 50f;

        private static Vector3 _panDir = Vector3.forward;   // world-space, unit length — what mount.rotation is actually set from
        // Area Track's real state: an offset from the aircraft's OWN forward, expressed in the
        // aircraft's local space (local (0,0,1) = boresight, dead ahead). _panDir above is derived
        // from this every tick via aircraft.transform.TransformDirection — that's what makes a
        // centered/reset camera turn WITH the airframe instead of staying pinned to a frozen world
        // bearing. Point Track ignores this entirely; it drives _panDir directly from the tracked
        // world point instead (see Tick()).
        private static Vector3 _localPanDir = Vector3.forward;
        private static float   _desiredFov = MaxFov;
        private static float   _panInputX, _panInputY;      // held state, written every frame by Keybinds.Poll
        private static float   _pagePanX, _pagePanY;        // held state from the TGP page, screen-space (down positive)
        private static float   _pagePanLeft;                // seconds until that state expires without a resend
        private const float    PagePanTtlSec = 0.25f;       // a lost release or closed page can't leave the camera turning
        private const float    PagePanPicturesPerSec = 1.5f; // full deflection, in picture heights per second: 30°/s at the widest FOV
        private static bool    _zoomInHeld, _zoomOutHeld;
        private static float?  _zoomAxisValue;               // non-null while a calibrated zoom axis is bound — absolute, applied when moved
        private static float?  _zoomAxisAppliedValue;         // the axis value FOV was last set from — compared each tick to detect real movement

        // Point Track (docs/tgp-manual-control.md's "world-hit raycasting" — real TGP pods call
        // this mode "Point Track" vs. free "Area Track" slewing). A raycast hit is stored as a
        // GlobalPosition (not a raw Vector3) so it survives the engine's floating-origin rebase.
        //
        // _panDir while tracking = _pointTrackBaseline rotated by the (_pointTrackOffsetAz,
        // _pointTrackOffsetEl) offset — two INDEPENDENT quantities, not one fought over by two
        // writers. Baseline recomputes directly toward _trackedPoint every tick, unconditionally
        // (this is what counters the aircraft's own translation/rotation — matches TargetCam's own
        // AimCamera(): a direct Quaternion.LookRotation at the target, no rate limit). The offset
        // only changes from nudge input. Keeping these separate prevents aircraft-motion correction
        // from fighting pilot nudge input.
        private static bool           _pointTrackActive;
        private static GlobalPosition _trackedPoint;
        private static Vector3        _pointTrackBaseline = Vector3.forward;
        private static float          _pointTrackOffsetAz, _pointTrackOffsetEl;
        private static bool           _wasNudgingPointTrack;   // true on a tick where nudge input was above threshold — redesignate fires the tick AFTER this drops back to false

        // Throttled diagnostic log (docs/tgp-manual-control.md testing) — az/el/FOV/Point Track
        // state/raw pan input every ~1s while manual mode is on, so pan/tilt/zoom/Point Track
        // behavior can be checked against the BepInEx log instead of only by eye in-game.
        private const float DiagLogInterval = 1f;
        private static float _diagTimer;

        // ── Input (Keybinds.Poll calls these every frame, remote-ready per docs/tgp-manual-
        // control.md — CommandDispatcher can call the same API from a network command later) ────
        internal static void SetPan(float x, float y)
        {
            _panInputX = Mathf.Clamp(x, -1f, 1f);
            _panInputY = Mathf.Clamp(y, -1f, 1f);
        }

        // Pressing and dragging the picture on the TGP page (docs/tgp-manual-control.md's "Drag to
        // steer"): x/y are the held deflection, right/down positive. Kept apart from SetPan because that
        // one is rewritten every frame from the PAD cursor and only while the camera holds SOI.
        internal static void SetPagePan(float x, float y)
        {
            if (!ManualMode) return;
            if (!float.IsFinite(x) || !float.IsFinite(y))
            {
                // Applied, it would stick in the aim until the next reset.
                Plugin.Log?.LogWarning($"[NOXMFD] TGP page pan: ignored non-finite input ({x}, {y}).");
                return;
            }
            _pagePanX = x;
            _pagePanY = y;
            _pagePanLeft = PagePanTtlSec;
        }

        // Applies the page's held deflection for this frame. True while there is one, which is what
        // tells Point Track a nudge is in progress.
        private static bool SteerFromPage(Aircraft ac, float dt)
        {
            if (_pagePanX == 0f && _pagePanY == 0f) return false;
            _pagePanLeft -= dt;
            if (_pagePanLeft <= 0f)
            {
                _pagePanX = _pagePanY = 0f;
                return false;
            }

            Vector3 dir = _pointTrackActive ? _panDir : ac.transform.TransformDirection(_localPanDir).normalized;
            (float az, float el) = ToAzimuthElevation(dir);
            float step = PagePanPicturesPerSec * dt;
            (float dAz, float dEl) = TgpManualAimMath.PictureMove(_pagePanX * step, _pagePanY * step, _desiredFov, el, MaxElevationDeg);
            if (_pointTrackActive)
            {
                _pointTrackOffsetAz += dAz;
                _pointTrackOffsetEl = Mathf.Clamp(_pointTrackOffsetEl + dEl, -MaxElevationDeg, MaxElevationDeg);
                return true;
            }
            // Turned in world axes, then stored aircraft-local: the picture's own up is world up
            // (Tick()'s LookRotation), so turning in the aircraft's axes would steer off diagonally from
            // the drag whenever the aircraft is banked.
            dir = FromAzimuthElevation(az + dAz, Mathf.Clamp(el + dEl, -MaxElevationDeg, MaxElevationDeg));
            _localPanDir = ac.transform.InverseTransformDirection(dir).normalized;
            return true;
        }

        // dir: +1 = zoom in (narrower FOV), -1 = zoom out. Mirrors the remote fire.set shape
        // ({group, on}) so a future remote zoom command needs no new dispatch pattern. Zoom Axis
        // and buttons coexist: a moved axis jumps to its absolute value, then buttons work while
        // that axis is stationary.
        internal static void SetZoom(int dir, bool on)
        {
            if (dir > 0) _zoomInHeld = on;
            else if (dir < 0) _zoomOutHeld = on;
        }

        // dir: +1 = jump to the next magnification level up, -1 = the next one down
        // (TgpManualAimMath.NextZoomLevelMag's fixed level list — mag = 10/FOV, same formula
        // ComputeOverlaySample already reports as "Mag x_" on the overlay). Sweeping the full
        // MinFov..MaxFov range at ZoomRateFovPerSec (the physical Cursor Zoom In/Out keybind's own
        // continuous rate) reads as painfully slow when all you want is "roughly double the
        // magnification" — a bezel tap should land on a specific, predictable number instead of
        // however far a press-and-guess landed. Unlike SetZoom/SetPan's held-state fields (only
        // ever applied through Tick()'s own gate), this writes _desiredFov directly — same "a UI
        // action's own value IS the result, immediately" reasoning SetZoomAxis's direct assignment
        // already uses, not a rate to integrate over time. Harmless to call while ManualMode is
        // off: Tick() never reads _desiredFov outside manual mode, and Engage() resets it to
        // MaxFov on the next entry regardless.
        internal static void StepZoom(int dir)
        {
            _desiredFov = TgpManualAimMath.NextZoomLevelFov(_desiredFov, dir, MinFov, MaxFov);
        }

        // A calibrated physical axis (e.g. a HOTAS slider), driving zoom as an absolute position
        // rather than a rate: -1 = fully zoomed out (MaxFov), +1 = fully zoomed in (MinFov). Pass
        // null when the axis isn't bound, so Tick() falls back to the in/out held buttons above.
        internal static void SetZoomAxis(float? normalized) => _zoomAxisValue = normalized;

        // claimSoi false leaves SOI where it is: a map slew is driven from MAP, and stealing focus onto
        // the camera would turn the next PAD cursor move into a camera pan and drop the next slew keybind.
        internal static void Toggle(bool claimSoi = true)
        {
            if (ManualMode)
            {
                GameManager.GetLocalAircraft(out Aircraft ac);
                ExitManual(ac != null ? ac.targetCam : null, "player toggle");
                return;
            }

            if (!GameManager.GetLocalAircraft(out Aircraft aircraft) || aircraft == null)
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: no aircraft — ignored.");
                return;
            }
            TargetCam? tc = aircraft.targetCam;
            if (tc == null)
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: aircraft has no TargetCam — ignored.");
                return;
            }
            if (!TgpManualTargetCamAccess.Ensure())
            {
                Plugin.Log?.LogWarning("[NOXMFD] TGP manual control: could not locate TargetCam fields — feature disabled.");
                return;
            }
            Engage(tc, aircraft, claimSoi);
        }

        internal static void Reset()
        {
            if (!ManualMode) return;
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null)
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: reset ignored — no aircraft.");
                return;
            }
            _localPanDir = Vector3.forward;   // boresight — zero offset from the nose
            _panDir = ac.transform.forward;   // immediate value for the log line below; Tick() re-derives this from _localPanDir every frame regardless
            // Minimum zoom (widest FOV), not the mid-range default — after a reset the pilot has
            // lost track of where they're pointed, and a wide view re-establishes context fastest.
            _desiredFov = MaxFov;
            _pointTrackActive = false;

            // If a held pan/tilt key or a mis-centered axis is still feeding non-zero input right
            // now, the very next Tick() calls NudgeDirection and immediately rotates the aim away
            // from boresight — the reset would then look like it silently didn't take. Zeroing
            // here (same as Engage()) guarantees at least this frame sticks;
            // logging the values makes an ongoing offender (an axis resting off-center) visible
            // instead of just "reset sometimes doesn't work."
            if (_panInputX != 0f || _panInputY != 0f)
                Plugin.Log?.LogWarning($"[NOXMFD] TGP manual control: reset with non-zero pan input still active (x={_panInputX:0.00}, y={_panInputY:0.00}) — a held key or a mis-centered axis will immediately pan back off-center next tick.");
            _panInputX = _panInputY = 0f;

            (float az, float el) = ToAzimuthElevation(_panDir);
            Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: reset to aircraft-forward (az={az:0.0}, el={el:0.0}), minimum zoom.");
        }

        // Snaps Area Track's aim to wherever the pilot's own view currently points — TrackIR, VR
        // head tracking, or plain mouse-look all end up baked into mainCamera.transform.forward the
        // same way CameraCockpitState.UpdateState applies them, so reading it here needs no separate
        // TrackIR-specific path. Converted to aircraft-local like Point Track's own baseline capture
        // (see _localPanDir's field comment) so a centered camera still turns with the airframe
        // afterward instead of pinning to a world bearing. Releases Point Track like Reset() does,
        // since a locked point would otherwise immediately override this frame's snap. Leaves zoom
        // alone — unlike Reset(), the pilot already knows where they're looking.
        internal static void SnapToHeadTracker()
        {
            if (!ManualMode) return;
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null)
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: snap to head tracker ignored — no aircraft.");
                return;
            }
            CameraStateManager? cameraState = SceneSingleton<CameraStateManager>.i;
            Camera? camera = cameraState != null ? cameraState.mainCamera : null;
            if (camera == null)
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: snap to head tracker ignored — no camera.");
                return;
            }

            _localPanDir = ac.transform.InverseTransformDirection(camera.transform.forward).normalized;
            _panDir = camera.transform.forward;   // immediate value for the log line below; Tick() re-derives this from _localPanDir every frame regardless
            _pointTrackActive = false;

            // Same reasoning as Reset(): a held pan/tilt key or a mis-centered axis would otherwise
            // immediately nudge away from this frame's snap on the very next Tick().
            if (_panInputX != 0f || _panInputY != 0f)
                Plugin.Log?.LogWarning($"[NOXMFD] TGP manual control: snap to head tracker with non-zero pan input still active (x={_panInputX:0.00}, y={_panInputY:0.00}) — a held key or a mis-centered axis will immediately pan back off-center next tick.");
            _panInputX = _panInputY = 0f;

            (float az, float el) = ToAzimuthElevation(_panDir);
            Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: snapped to head tracker (az={az:0.0}, el={el:0.0}).");
        }

        // Point Track (see the field comment above): raycast along the current aim and lock onto
        // whatever it hits. No-op (logged) if nothing's in range, or if manual mode is off. An
        // internal toggle: press again while already tracking to release back to free Area Track
        // slewing. Pan/tilt input while tracking does NOT release it — see Tick()'s handling.
        internal static void TogglePointTrack()
        {
            if (!ManualMode) return;
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (_pointTrackActive)
            {
                _pointTrackActive = false;
                // Hand off to Area Track from wherever Point Track was actually looking, not
                // wherever _localPanDir was last set (before Point Track engaged) — otherwise the
                // camera would visibly snap back to that stale offset the instant it releases.
                if (ac != null) _localPanDir = ac.transform.InverseTransformDirection(_panDir).normalized;
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: Point Track released.");
                return;
            }

            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (tc == null || !TgpManualTargetCamAccess.Ensure()) return;
            Transform? mount = TgpManualTargetCamAccess.GetMount(tc);
            if (mount == null) return;

            if (Physics.Raycast(mount.position, _panDir, out RaycastHit hit, PointTrackRayDistance, WorldGeometryLayerMask))
            {
                LockPointTrack(hit.point, _panDir);
                Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: Point Track locked at {hit.distance:0}m.");
            }
            else
            {
                Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: Point Track found nothing to lock onto — ignored.");
            }
        }

        // Starts Point Track on a local-space point, aimed along dir until the next Tick recomputes the
        // baseline toward it. Shared by the aim-ray lock (TogglePointTrack) and the map slew (SlewTo).
        private static void LockPointTrack(Vector3 localPoint, Vector3 dir)
        {
            _trackedPoint = localPoint.ToGlobalPosition();
            _pointTrackActive = true;
            _pointTrackBaseline = dir;
            _pointTrackOffsetAz = _pointTrackOffsetEl = 0f;
            _wasNudgingPointTrack = false;
        }

        // Map/grid slew (issue #103): engage manual control if needed and lock Point Track on the
        // ground at world (wx, wz). Ground height comes from a downward raycast; where no terrain
        // collider answers (streamed out, or beyond the loaded area) the point sits at sea level,
        // which still gives the right bearing for a coarse slew. Aim limits are not enforced in
        // manual mode, so the pod always reaches the point.
        internal static void SlewTo(float wx, float wz)
        {
            if (!float.IsFinite(wx) || !float.IsFinite(wz))
            {
                Plugin.Log?.LogWarning($"[NOXMFD] TGP slew: ignored non-finite target ({wx}, {wz}).");
                return;
            }
            if (!ManualMode) Toggle(claimSoi: false);
            if (!ManualMode) return;
            GameManager.GetLocalAircraft(out Aircraft ac);
            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (tc == null || !TgpManualTargetCamAccess.Ensure()) return;
            Transform? mount = TgpManualTargetCamAccess.GetMount(tc);
            if (mount == null) return;

            Vector3 top = new Vector3(wx, 0f, wz) + Datum.originPosition;
            top.y = Datum.LocalSeaY + SlewProbeHeightM;
            bool onTerrain = Physics.Raycast(top, Vector3.down, out RaycastHit hit, SlewProbeHeightM * 2f, WorldGeometryLayerMask);
            Vector3 ground = onTerrain ? hit.point : new Vector3(top.x, Datum.LocalSeaY, top.z);
            Vector3 toPoint = ground - mount.position;
            if (toPoint.sqrMagnitude < 1f) return;

            _panDir = toPoint.normalized;
            LockPointTrack(ground, _panDir);
            Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: slewed to ({wx:0}, {wz:0}), {toPoint.magnitude:0}m{(onTerrain ? "" : ", no terrain collider — sea level")}.");
        }

        // PAD Cursor Select handoff: resolve the current ground look point from either Point Track's
        // retained position or Area Track's live aim ray. When it is close to a live/selectable
        // unit, put that unit into WeaponManager's real target list, then release manual ownership
        // immediately; TargetCam/TgpFeed resume the native locked-camera path on their next update.
        internal static void TryLockTrackedUnit()
        {
            if (!ManualMode) return;
            if (!GameManager.GetLocalAircraft(out Aircraft ac) || ac == null || ac.weaponManager == null) return;

            TargetCam? tc = ac.targetCam;
            if (tc == null || !TgpManualTargetCamAccess.Ensure()) return;
            Transform? mount = TgpManualTargetCamAccess.GetMount(tc);
            if (mount == null) return;
            if (!TryGetLookPoint(mount, out Vector3 lookPointLocal, out _))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] TGP unit lock: no surface under {(_pointTrackActive ? "Point Track" : "Area Track")} aim — ignored.");
                return;
            }

            GlobalPosition lookPoint = lookPointLocal.ToGlobalPosition();
            string trackMode = _pointTrackActive ? "Point Track" : "Area Track";

            TargetListSelector tgtSel = SceneSingleton<TargetListSelector>.i;
            Unit? nearest = null;
            float nearestDistance = float.MaxValue;
            bool undetectedInRange = false;

            foreach (Unit unit in UnitRegistry.allUnits)
            {
                if (unit == null || unit.disabled || unit is Scenery || ReferenceEquals(unit, ac)) continue;
                if (DynamicMap.GetFactionMode(unit.NetworkHQ) == FactionMode.NoFaction) continue;
                if (tgtSel != null && tgtSel.CheckExclusions(unit)) continue;
                if (ac.weaponManager.CheckIsTarget(unit)) continue;

                float distance = (unit.GlobalPosition() - lookPoint).magnitude;
                float unitLength = unit.definition != null ? unit.definition.length : 0f;
                float lockRadius = Mathf.Max(UnitLockMinRadiusM, unitLength);
                if (distance > lockRadius) continue;
                // Seeing a unit on the pod is not detecting it: only units the game has already shown
                // the player (MAP/FCR contacts) can be locked, or a standoff orbit could spot and lock
                // anything for free.
                if (ac.NetworkHQ == null || !CommandDispatcher.IsDetectedByPlayer(ac, unit))
                {
                    undetectedInRange = true;
                    continue;
                }
                if (distance < nearestDistance)
                {
                    nearest = unit;
                    nearestDistance = distance;
                }
            }

            if (nearest == null)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] TGP unit lock: {(undetectedInRange ? "unit near " + trackMode + " aim is not detected yet" : "no selectable unit near " + trackMode + " aim")} — ignored.");
                return;
            }

            if (CommandDispatcher.TrySelectTarget(nearest, "TGP unit lock"))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] TGP unit lock: {trackMode} handoff at {nearestDistance:0}m.");
                ExitManual(tc, $"{trackMode} promoted to unit lock");
            }
        }

        // COLOR/IR toggle — shared by manual control AND a real (native) unit lock. In manual mode,
        // AimCamera() normally decides this automatically by time-of-day/distance
        // (_scratch/full/TargetCam.cs's SetTargetCam, not AimCamera itself despite this method's old
        // name for it), but that whole call chain is skipped while ManualMode is on
        // (TargetCam_AimCamera_ManualGate, HarmonyPatches.cs), so IRMode just freezes at whatever it
        // was on entry — nothing else drives it during manual mode, so there's no automatic logic for
        // this to fight, and SetIR can flip it directly. A real lock has no such gate — SetTargetCam's
        // own auto-switch (and the "always IR" PlayerSettings.tacScreenIR setting) runs every frame
        // regardless — so SetIR instead records the choice in _nativeIrOverride and
        // TargetCam_SetTargetCam_IrOverride (HarmonyPatches.cs) re-asserts it every frame right after
        // the native logic runs. SwitchIRState itself is private but otherwise self-contained (sets a
        // bool, tweaks a post-process ColorAdjustments volume) and isn't patched by anything else.
        internal static void ToggleIR()
        {
            GameManager.GetLocalAircraft(out Aircraft ac);
            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (tc == null || !TgpManualTargetCamAccess.Ensure()) return;
            SetIR(!tc.UsingIR());
        }

        // The native lock's own CLR/IR choice (docs/tgp-manual-control.md's NAV additions) — null
        // until the player uses CLR/IR outside manual mode. Sticky once set: there's no "revert to
        // automatic" control, only CLR/IR, so it persists across a new lock too, the same "this mod's
        // choice wins" reasoning ManualMode's own frozen IRMode already gets for free.
        private static bool? _nativeIrOverride;
        internal static bool? NativeIrOverride => _nativeIrOverride;

        // Explicit-state twin of ToggleIR — the TGP page's CLR/IR buttons (docs/tgp-manual-
        // control.md's NAV additions) are a two-button mutually-exclusive pair like WPN's ARM/SAFE,
        // so they need an idempotent "set to X" rather than a blind flip.
        internal static void SetIR(bool ir)
        {
            GameManager.GetLocalAircraft(out Aircraft ac);
            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (tc == null || !TgpManualTargetCamAccess.Ensure()) return;

            if (!ManualMode) _nativeIrOverride = ir;

            if (tc.UsingIR() == ir) return;
            if (!TgpManualTargetCamAccess.SwitchIR(tc, ir)) return;
            Plugin.Log?.LogInfo($"[NOXMFD] TGP {(ManualMode ? "manual control" : "native lock")}: IR {(ir ? "ON" : "OFF")}.");
        }

        // Called every frame from TelemetryReader alongside TgpFeed.Tick — cheap no-op while off.
        internal static void Tick(float dt)
        {
            if (!ManualMode) return;

            // Every exit trigger (docs/tgp-manual-control.md "Lifecycle"), checked every tick. Not
            // gated on TelemetryServer.WantsTgpFrames (any external /tgp page being open) — manual
            // control drives the real TargetCam directly, the same component the native in-cockpit
            // TGP screen renders from, so it works with no browser page open at all. TgpFeed picks
            // up the same camera automatically once/if a page does connect (see TgpFeed.CaptureFrame
            // — it only skips its own SetTargetCam() call while !hasTargets, not capture itself).
            GameManager.GetLocalAircraft(out Aircraft ac);
            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (ac == null || tc == null) { ExitManual(null, "aircraft lost"); return; }
            List<Unit>? targets = ac.weaponManager != null ? ac.weaponManager.GetTargetList() : null;
            if (targets != null && targets.Count > 0) { ExitManual(tc, "real target lock acquired"); return; }

            if (!TgpManualTargetCamAccess.Ensure()) { ExitManual(tc, "TargetCam reflection failed"); return; }
            Camera? cam = TgpManualTargetCamAccess.GetCamera(tc);
            Transform? mount = TgpManualTargetCamAccess.GetMount(tc);
            if (cam == null || mount == null) { ExitManual(tc, "TargetCam/mount torn down"); return; }

            if (TgpManualTargetCamAccess.IsLandingMode(tc))
            {
                ExitManual(tc, "gear/landing-cam conflict");
                return;
            }

            // The upgrade path TargetCam_Update_ManualGate's own comment names (HarmonyPatches.cs):
            // skipping the whole native Update() also skips its cosmetic per-second exposure ramp
            // (UpdateExposure — ambient-light-driven postExposure/contrast on the screen volume).
            // Harmless on a real lock, where a prior tick already ran it — but on the FIRST manual
            // engage of a fresh mission, before any real lock has ever run Update() even once, the
            // volume is still sitting at Awake()'s cold-start values: a visibly darker, lower-
            // contrast picture than the normal feed, until a real lock finally ran the ramp for the
            // first time. Calling the same private method directly here (not reimplementing its
            // ambient-light formula) keeps this correct even if the game changes that formula later.
            TgpManualTargetCamAccess.UpdateExposure(tc);

            bool steering = SteerFromPage(ac, dt);

            // Point Track: aim = _pointTrackBaseline (aircraft-motion correction) rotated by the
            // (_pointTrackOffsetAz, _pointTrackOffsetEl) nudge offset — two independent writers,
            // not one field both fight over. See the field comment for why that decoupling matters.
            if (_pointTrackActive)
            {
                bool panning = Mathf.Abs(_panInputX) > PointTrackNudgeThreshold || Mathf.Abs(_panInputY) > PointTrackNudgeThreshold;
                bool nudging = panning || steering;   // SteerFromPage has already moved the offset itself

                // Baseline: DIRECT toward the locked point every tick, unconditionally, matching
                // the game's own AimCamera() (a plain Quaternion.LookRotation at the target, no
                // rate limit) — never touched by nudge input, so nudging can never fight it. A
                // near-overhead pass can still swing this fast (the same "keyhole" a real gimbal
                // has); that's a candidate for its own guard later if it reads as broken in play,
                // not something to fix by slowing down every normal tick's tracking.
                Vector3 toPoint = _trackedPoint.ToLocalPosition() - mount.position;
                if (toPoint.sqrMagnitude > 0.0001f) _pointTrackBaseline = toPoint.normalized;

                if (panning)
                {
                    // Zoom-scaled (see ZoomScale) so the offset itself doesn't feel twitchy at
                    // high zoom — this is the "user-driven slew" case ZoomScale is actually for.
                    float scale = ZoomScale();
                    _pointTrackOffsetAz += _panInputX * PanSpeedDegPerSec * scale * dt;
                    _pointTrackOffsetEl = Mathf.Clamp(_pointTrackOffsetEl + _panInputY * TiltSpeedDegPerSec * scale * dt, -MaxElevationDeg, MaxElevationDeg);
                }
                else if (!nudging && _wasNudgingPointTrack)
                {
                    // Just released — commit exactly one fresh raycast along the current combined
                    // aim (baseline+offset, i.e. _panDir as of last tick), not one every tick
                    // during the drag. Re-anchor the baseline to that exact direction and zero the
                    // offset so next tick starts clean — no leftover offset double-counted once the
                    // baseline itself already points there.
                    float prevDist = toPoint.magnitude;
                    Vector3 newLocalPoint = Physics.Raycast(mount.position, _panDir, out RaycastHit hit, PointTrackRayDistance, WorldGeometryLayerMask)
                        ? hit.point
                        : mount.position + _panDir * Mathf.Max(prevDist, 1f);
                    _trackedPoint = newLocalPoint.ToGlobalPosition();
                    _pointTrackBaseline = _panDir;
                    _pointTrackOffsetAz = _pointTrackOffsetEl = 0f;
                    Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: Point Track redesignated at drag release ({(newLocalPoint == hit.point ? hit.distance.ToString("0") + "m hit" : "extrapolated, no hit")}).");
                }
                _wasNudgingPointTrack = nudging;

                (float baseAz, float baseEl) = ToAzimuthElevation(_pointTrackBaseline);
                _panDir = FromAzimuthElevation(baseAz + _pointTrackOffsetAz, Mathf.Clamp(baseEl + _pointTrackOffsetEl, -MaxElevationDeg, MaxElevationDeg));

            }
            else
            {
                // Area Track: re-derive the world direction from the aircraft's CURRENT attitude
                // every tick, not just when there's pan/tilt input — this is what makes a
                // centered/reset camera turn WITH the airframe as it banks/turns, instead of
                // staying pinned to whatever world bearing happened to be forward at reset time.
                _localPanDir = NudgeDirection(_localPanDir, dt);
                _panDir = ac.transform.TransformDirection(_localPanDir).normalized;
            }
            mount.rotation = Quaternion.LookRotation(_panDir, Vector3.up);

            // Axis and buttons coexist by taking turns, not by one permanently overriding the
            // other: the axis is authoritative only on a tick where it's actually MOVED since the
            // last tick it was applied — a stationary slider stops claiming authority, so Zoom
            // In/Out work normally the rest of the time. Without this, a bound-but-untouched axis
            // silently ate every button press forever (its value never changes on its own, so it
            // "wins" every tick with a value that's just sitting there).
            bool axisMoved = _zoomAxisValue.HasValue &&
                (!_zoomAxisAppliedValue.HasValue || Mathf.Abs(_zoomAxisValue.Value - _zoomAxisAppliedValue.Value) > ZoomAxisMoveEpsilon);
            if (axisMoved)
            {
                // Direct, not rate-limited: a calibrated slider's whole point is that its physical
                // position IS the zoom level, matched instantly — that's what "calibrated to the
                // min and max values of the zoom" means. Do not add a rate cap or smoothing here to
                // tame an erratic-looking raw signal: the axis value dwelling at each extreme for a
                // full second or more (not single-frame spikes) isn't the noise pattern a low-pass
                // fixes — it's a real signal from a miscalibrated or wrong physical control, which
                // smoothing only masks with added lag instead of fixing. If Zoom Axis still looks
                // erratic, check its row on /keybinds first.
                _desiredFov = TgpManualAimMath.ZoomFromAxis(_zoomAxisValue!.Value, MinFov, MaxFov);
                _zoomAxisAppliedValue = _zoomAxisValue.Value;
            }
            else
            {
                int zoomDir = (_zoomInHeld ? 1 : 0) - (_zoomOutHeld ? 1 : 0);
                _desiredFov = Mathf.Clamp(_desiredFov - zoomDir * ZoomRateFovPerSec * dt, MinFov, MaxFov);
            }
            cam.fieldOfView = _desiredFov;

            // Belt-and-suspenders: Update()'s own countdown never runs while ManualMode is true
            // (Harmony-gated, HarmonyPatches.cs), but pin it high anyway in case anything else
            // ever reads camTimeout directly.
            TgpManualTargetCamAccess.SetCamTimeout(tc, 99f);

            _diagTimer += dt;
            if (_diagTimer >= DiagLogInterval)
            {
                _diagTimer = 0f;
                (float az, float el) = ToAzimuthElevation(_panDir);
                string zoomAxisStr = _zoomAxisValue.HasValue ? _zoomAxisValue.Value.ToString("0.00") : "unbound";
                Plugin.Log?.LogDebug($"[NOXMFD] TGP manual control diag: az={az:0.0} el={el:0.0} fov={_desiredFov:0.00} pointTrack={_pointTrackActive} panIn=({_panInputX:0.00},{_panInputY:0.00}) pagePan=({_pagePanX:0.00},{_pagePanY:0.00}) zoomIn={_zoomInHeld} zoomOut={_zoomOutHeld} zoomAxis={zoomAxisStr}.");
            }
        }

        // Rotates an arbitrary direction by the current pan/tilt input: azimuth around its own
        // "up" axis from x, elevation (clamped short of the poles, where LookRotation degrades)
        // from y. Shared by Area Track (nudges _localPanDir, aircraft-relative) and Point Track's
        // redesignate (nudges _panDir, world-space) — same math, different frame of reference,
        // decided entirely by which field the caller passes in and writes back.
        private static Vector3 NudgeDirection(Vector3 dir, float dt)
        {
            if (_panInputX == 0f && _panInputY == 0f) return dir;
            TgpManualAimMath.AimVector v = TgpManualAimMath.NudgeDirection(dir.x, dir.y, dir.z,
                _panInputX, _panInputY, dt,
                _desiredFov, MaxFov,
                PanSpeedDegPerSec, TiltSpeedDegPerSec, MaxElevationDeg);
            return new Vector3(v.X, v.Y, v.Z);
        }

        // World-angle-per-second rates (PanSpeedDegPerSec, TiltSpeedDegPerSec) are blind to how
        // much of the picture they actually sweep — at MinFov (~40x magnification, 0.25° wide)
        // even a fraction of a degree crosses a huge share of the visible frame, so a rate tuned
        // to feel right at wide FOV reads as violent shake once zoomed in ("the more zoom, the
        // more jumpy" — confirmed directly, not inferred). Scaling every user-driven angular rate by
        // current FOV / MaxFov keeps the picture-relative (on-screen) rate roughly constant across
        // the whole zoom range instead of the world-angular rate staying constant while its visual
        // effect balloons — the same reason real gimbal/TGP slew rate drops as magnification rises.
        private static float ZoomScale() => TgpManualAimMath.ZoomScale(_desiredFov, MaxFov);

        private static (float az, float el) ToAzimuthElevation(Vector3 dir) =>
            TgpManualAimMath.ToAzimuthElevation(dir.x, dir.y, dir.z);

        private static Vector3 FromAzimuthElevation(float azimuthDeg, float elevationDeg)
        {
            TgpManualAimMath.AimVector v = TgpManualAimMath.FromAzimuthElevation(azimuthDeg, elevationDeg);
            return new Vector3(v.X, v.Y, v.Z);
        }

        // Ordering matters: ManualMode must already be true before tc.SetTargetCam() is called,
        // or its own tail call to AimCamera() runs un-gated and snaps the mount toward whatever
        // an empty target list computes (docs/tgp-manual-control.md's reflection-surface note).
        private static void Engage(TargetCam tc, Aircraft aircraft, bool claimSoi)
        {
            ManualMode = true;

            TgpManualTargetCamAccess.ForceTargetForward(tc);
            TgpManualTargetCamAccess.HideLandingCanvas(tc);

            Camera? cam = TgpManualTargetCamAccess.GetCamera(tc);
            if (cam == null || !cam.enabled)
            {
                try { tc.SetTargetCam(); }
                catch (Exception ex)
                {
                    Plugin.Log?.LogWarning($"[NOXMFD] TGP manual control: engage SetTargetCam threw: {ex.Message}");
                    ManualMode = false;
                    return;
                }
                cam = TgpManualTargetCamAccess.GetCamera(tc);
            }
            if (cam == null) { ManualMode = false; return; }

            TgpManualTargetCamAccess.SetCamTimeout(tc, 99f);
            // Centered on the aircraft's nose and minimum zoom, not wherever the native camera
            // happened to leave the mount/FOV — every toggle-on starts from the same known state.
            _localPanDir = Vector3.forward;
            _panDir = aircraft.transform.forward;
            _desiredFov = MaxFov;
            _panInputX = _panInputY = 0f;
            _pagePanX = _pagePanY = 0f;
            _zoomInHeld = _zoomOutHeld = false;
            _zoomAxisAppliedValue = null;   // force a fresh sync to the axis's current position on the first tick, if one's bound
            _pointTrackActive = false;
            _diagTimer = 0f;

            // PAD Cursor consolidation (docs/tgp-manual-control.md) — the camera is now a cyclable
            // SOI target; engaging steals focus onto it immediately rather than making the pilot Tab
            // to the newly-added ring entry by hand.
            if (claimSoi) TelemetryServer.ClaimNativeTgpSoi();

            Plugin.Log?.LogInfo("[NOXMFD] TGP manual control: ON (centered, minimum zoom).");
        }

        private static void ExitManual(TargetCam? tc, string reason)
        {
            if (!ManualMode) return;
            ManualMode = false;
            _pointTrackActive = false;
            // Must run after ManualMode flips false, so the camera is already gone from the SOI
            // ring by the time this looks for somewhere else to send focus.
            TelemetryServer.ReleaseNativeTgpSoi();
            if (tc != null && TgpManualTargetCamAccess.Ensure())
            {
                Camera? cam = TgpManualTargetCamAccess.GetCamera(tc);
                Transform? mount = TgpManualTargetCamAccess.GetMount(tc);
                if (cam != null) cam.transform.localRotation = Quaternion.identity;
                if (mount != null) mount.localRotation = Quaternion.identity;
                try { tc.CancelTarget(); }
                catch (Exception ex) { Plugin.Log?.LogDebug($"[NOXMFD] TGP manual control: CancelTarget threw on exit: {ex.Message}"); }
            }
            Plugin.Log?.LogInfo($"[NOXMFD] TGP manual control: OFF ({reason}).");
        }

        // What the aim is currently pointed at (docs/tgp-manual-control.md's "In-cockpit overlay").
        // While Point Track is locked, reuses the already-tracked point directly — Tick() is already
        // recomputing toward it every frame, so a second raycast here would be redundant. Otherwise
        // (free Area Track), fires one fresh raycast along the current aim, same mask Point Track
        // itself uses to avoid self-hitting the fuselage. Called at whatever cadence the caller
        // needs (TargetScreenUI's own overlay ticks at 10 Hz) — cheap enough not to need throttling
        // of its own.
        private static bool TryGetLookPoint(Transform mount, out Vector3 hitPointLocal, out float rangeM)
        {
            if (_pointTrackActive)
            {
                hitPointLocal = _trackedPoint.ToLocalPosition();
                rangeM = (hitPointLocal - mount.position).magnitude;
                return true;
            }
            if (Physics.Raycast(mount.position, _panDir, out RaycastHit hit, PointTrackRayDistance, WorldGeometryLayerMask))
            {
                hitPointLocal = hit.point;
                rangeM = hit.distance;
                return true;
            }
            hitPointLocal = default;
            rangeM = 0f;
            return false;
        }

        // Everything a manual-mode overlay needs to show, computed once and shared by both
        // consumers instead of each re-deriving it: TgpNativeOverlay (in-cockpit TextMeshPro
        // fields) and TgpOverlay.PopulateManual (the external web TGP page, docs/tgp-manual-
        // control.md's "In-cockpit overlay" — same data, second surface). Az/el are aircraft-
        // relative (0° = nose) for the same reason TgpNativeOverlay always used that frame: a
        // Point Track lock on a fixed ground point drifts the WORLD bearing continuously just
        // from the aircraft's own translation, which reads as "the needle moves for no reason"
        // with zero pilot input.
        internal readonly struct ManualOverlaySample
        {
            public float AzimuthDeg { get; }
            public float ElevationDeg { get; }
            public float Mag { get; }
            public bool IR { get; }
            public bool PointTrackActive { get; }
            public bool HasHit { get; }
            public float RangeM { get; }
            public float AltitudeM { get; }
            public float RelAltitudeM { get; }
            public float ClosureMps { get; }
            public string Grid { get; }
            // Floating-origin-corrected world X/Z (same space RouteStore's waypoints/steer points
            // use) — only meaningful when HasHit. Not shown on any overlay; carried here purely so
            // MarkSteerPoint() below can reuse this same computed hit point instead of re-raycasting.
            public float PosX { get; }
            public float PosZ { get; }

            public ManualOverlaySample(float azimuthDeg, float elevationDeg, float mag, bool ir,
                bool pointTrackActive, bool hasHit, float rangeM, float altitudeM, float relAltitudeM,
                float closureMps, string grid, float posX, float posZ)
            {
                AzimuthDeg = azimuthDeg;
                ElevationDeg = elevationDeg;
                Mag = mag;
                IR = ir;
                PointTrackActive = pointTrackActive;
                HasHit = hasHit;
                RangeM = rangeM;
                AltitudeM = altitudeM;
                RelAltitudeM = relAltitudeM;
                ClosureMps = closureMps;
                Grid = grid;
                PosX = posX;
                PosZ = posZ;
            }
        }

        internal static ManualOverlaySample ComputeOverlaySample(TargetCam tc, Transform mount, Aircraft? ac)
        {
            Vector3 localDir = ac != null ? ac.transform.InverseTransformDirection(_panDir) : _panDir;
            (float az, float el) = ToAzimuthElevation(localDir);
            float mag = 10f / _desiredFov;
            bool ir = tc.UsingIR();

            Vector3 hitLocal = default;
            float rangeM = 0f;
            if (ac == null || !TryGetLookPoint(mount, out hitLocal, out rangeM))
                return new ManualOverlaySample(az, el, mag, ir, _pointTrackActive, false, 0f, 0f, 0f, 0f, "", 0f, 0f);

            GlobalPosition hitGlobal = hitLocal.ToGlobalPosition();
            Vector3 rel = hitGlobal - ac.GlobalPosition();
            // Positive = closing (moving toward the look point, range decreasing) — a new value
            // ("CLO"), not the native rel_speed formula for a moving target, so it defines its
            // own clear sign convention instead.
            float closure = ac.rb != null ? Vector3.Dot(ac.rb.velocity, rel.normalized) : 0f;
            DynamicMap? map = SceneSingleton<DynamicMap>.i;
            string grid = map != null && map.gridLabels != null ? map.gridLabels.GetGridPosition(hitGlobal) : "";
            return new ManualOverlaySample(az, el, mag, ir, _pointTrackActive, true, rangeM, hitGlobal.y, rel.y, closure, grid, hitGlobal.x, hitGlobal.z);
        }

        // MARK STEER POINT (docs/steer-points.md's TGP STP button/keybind): captures whatever TGP
        // is currently showing as a new steer point — a real lock's own position, or the manual
        // camera's current aim point. Mirrors the exact hasTargets/ManualMode branch TgpFeed.
        // CaptureFrame already uses to pick Populate vs PopulateManual, so this can't disagree with
        // what the overlay is showing at the moment it's pressed. Named "" like a MAP long-press
        // steer point — the pilot renames it on WPT if they want one.
        internal static void MarkSteerPoint()
        {
            GameManager.GetLocalAircraft(out Aircraft ac);
            TargetCam? tc = ac != null ? ac.targetCam : null;
            if (ac == null || tc == null) return;

            List<Unit>? targets = ac.weaponManager != null ? ac.weaponManager.GetTargetList() : null;
            if (targets != null && targets.Count > 0)
            {
                GlobalPosition gp = targets[0].GlobalPosition();
                RouteStore.AddSteerPoint(gp.x, gp.z, string.Empty);
                return;
            }

            if (!ManualMode) return;
            ManualOverlaySample s = ComputeOverlaySample(tc, tc.GetCamMount(), ac);
            if (!s.HasHit) return;
            RouteStore.AddSteerPoint(s.PosX, s.PosZ, string.Empty);
        }
    }
}
