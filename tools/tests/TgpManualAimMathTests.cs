using System;
using NOXMFD;

namespace NOXMFD.Tests
{
    public class TgpManualAimMathTests
    {
        private static void Near(float actual, float expected, float tolerance = 0.001f) =>
            Assert.True(Math.Abs(actual - expected) <= tolerance, $"got {actual}, expected {expected}");

        [Fact]
        public void Azimuth_elevation_round_trip_preserves_cardinal_directions()
        {
            var right = TgpManualAimMath.FromAzimuthElevation(90f, 0f);
            Near(right.X, 1f);
            Near(right.Y, 0f);
            Near(right.Z, 0f);

            (float az, float el) = TgpManualAimMath.ToAzimuthElevation(right.X, right.Y, right.Z);
            Near(az, 90f);
            Near(el, 0f);

            var up = TgpManualAimMath.FromAzimuthElevation(0f, 30f);
            (az, el) = TgpManualAimMath.ToAzimuthElevation(up.X, up.Y, up.Z);
            Near(az, 0f);
            Near(el, 30f);
        }

        [Fact]
        public void Nudge_direction_scales_angular_rate_by_current_fov()
        {
            var wide = TgpManualAimMath.NudgeDirection(0f, 0f, 1f,
                panInputX: 1f, panInputY: 0f, dt: 1f,
                desiredFov: 20f, maxFov: 20f,
                panSpeedDegPerSec: 60f, tiltSpeedDegPerSec: 45f, maxElevationDeg: 85f);
            var zoomed = TgpManualAimMath.NudgeDirection(0f, 0f, 1f,
                panInputX: 1f, panInputY: 0f, dt: 1f,
                desiredFov: 5f, maxFov: 20f,
                panSpeedDegPerSec: 60f, tiltSpeedDegPerSec: 45f, maxElevationDeg: 85f);

            Near(TgpManualAimMath.ToAzimuthElevation(wide.X, wide.Y, wide.Z).az, 60f);
            Near(TgpManualAimMath.ToAzimuthElevation(zoomed.X, zoomed.Y, zoomed.Z).az, 15f);
        }

        [Fact]
        public void Nudge_direction_clamps_elevation_short_of_the_poles()
        {
            var v = TgpManualAimMath.NudgeDirection(0f, 0f, 1f,
                panInputX: 0f, panInputY: 1f, dt: 10f,
                desiredFov: 20f, maxFov: 20f,
                panSpeedDegPerSec: 60f, tiltSpeedDegPerSec: 45f, maxElevationDeg: 85f);

            Near(TgpManualAimMath.ToAzimuthElevation(v.X, v.Y, v.Z).el, 85f);
        }

        [Fact]
        public void Dragging_the_full_picture_height_turns_by_exactly_the_fov_against_the_drag()
        {
            var (dAz, dEl) = TgpManualAimMath.DragOffset(1f, 1f, fov: 5f, elevationDeg: 0f, maxElevationDeg: 85f);
            Near(dAz, -5f);   // dragged right: the camera turns left
            Near(dEl, 5f);    // dragged down: the camera tilts up
        }

        [Fact]
        public void Drag_turns_further_in_azimuth_away_from_the_horizon_but_stays_bounded_at_the_poles()
        {
            Near(TgpManualAimMath.DragOffset(1f, 1f, 5f, -60f, 85f).dAz, -10f);
            Near(TgpManualAimMath.DragOffset(1f, 1f, 5f, -60f, 85f).dEl, 5f);
            float atLimit = TgpManualAimMath.DragOffset(1f, 0f, 5f, 85f, 85f).dAz;
            Near(TgpManualAimMath.DragOffset(1f, 0f, 5f, 90f, 85f).dAz, atLimit);
        }

        [Fact]
        public void Zoom_axis_maps_full_travel_to_native_fov_limits()
        {
            Near(TgpManualAimMath.ZoomFromAxis(-1f, minFov: 0.25f, maxFov: 20f), 20f);
            Near(TgpManualAimMath.ZoomFromAxis(1f, minFov: 0.25f, maxFov: 20f), 0.25f);
            // Midpoint is the geometric mean of the FOV range (log-linear interpolation), not the
            // arithmetic mean — sqrt(0.25 * 20).
            Near(TgpManualAimMath.ZoomFromAxis(0f, minFov: 0.25f, maxFov: 20f), (float)Math.Sqrt(0.25 * 20));
            Near(TgpManualAimMath.ZoomFromAxis(2f, minFov: 0.25f, maxFov: 20f), 0.25f);
        }

        [Fact]
        public void Zoom_axis_moves_magnification_by_equal_ratios_not_equal_amounts()
        {
            // mag = 10 / fov (TgpManualControl.ComputeOverlaySample). Log-linear FOV interpolation
            // means equal axis steps produce equal *ratios* of mag change, not equal absolute
            // deltas — going from 1x to 2x should take the same amount of stick as 10x to 20x, so
            // the low-zoom range pilots actually use most isn't squeezed into a sliver of travel.
            float MagAt(float axis) => 10f / TgpManualAimMath.ZoomFromAxis(axis, minFov: 0.25f, maxFov: 20f);

            float magLow  = MagAt(-1f);   // widest FOV -> lowest mag
            float magMid  = MagAt(0f);
            float magHigh = MagAt(1f);    // narrowest FOV -> highest mag

            float ratioLow  = magMid / magLow;
            float ratioHigh = magHigh / magMid;
            Assert.True(Math.Abs(ratioHigh - ratioLow) < 0.01f,
                $"expected equal mag ratios across axis halves, got low-half={ratioLow:0.###}x high-half={ratioHigh:0.###}x");
        }

        [Fact]
        public void Next_zoom_level_steps_through_the_fixed_list_in_each_direction()
        {
            Near(TgpManualAimMath.NextZoomLevelMag(1f, dir: 1), 2f);
            Near(TgpManualAimMath.NextZoomLevelMag(1f, dir: -1), 0.5f);
            // Sitting exactly on a level still advances past it, not stuck re-selecting it.
            Near(TgpManualAimMath.NextZoomLevelMag(2f, dir: 1), 4f);
            Near(TgpManualAimMath.NextZoomLevelMag(2f, dir: -1), 1f);
        }

        [Fact]
        public void Next_zoom_level_clamps_at_the_ends_instead_of_wrapping()
        {
            Near(TgpManualAimMath.NextZoomLevelMag(40f, dir: 1), 40f);
            Near(TgpManualAimMath.NextZoomLevelMag(0.5f, dir: -1), 0.5f);
        }

        [Fact]
        public void Next_zoom_level_fov_steps_through_the_same_fixed_list_as_the_mag_form()
        {
            // mag = 10/FOV: FOV 10 is 1x. Stepping in should land on the next level up (2x -> FOV 5),
            // stepping out on the next one down (0.5x -> FOV 20).
            Near(TgpManualAimMath.NextZoomLevelFov(10f, dir: 1, minFov: 0.25f, maxFov: 20f), 5f);
            Near(TgpManualAimMath.NextZoomLevelFov(10f, dir: -1, minFov: 0.25f, maxFov: 20f), 20f);
        }

        [Fact]
        public void Next_zoom_level_fov_clamps_to_the_supplied_range()
        {
            // 40x (FOV 0.25) is already the top level; stepping in further must not go past minFov.
            Near(TgpManualAimMath.NextZoomLevelFov(0.25f, dir: 1, minFov: 0.25f, maxFov: 20f), 0.25f);
            // 0.5x (FOV 20) is already the bottom level; stepping out further must not go past maxFov.
            Near(TgpManualAimMath.NextZoomLevelFov(20f, dir: -1, minFov: 0.25f, maxFov: 20f), 20f);
        }
    }
}
