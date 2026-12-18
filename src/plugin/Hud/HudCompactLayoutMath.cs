using System;

namespace NOXMFD
{
    // Pure layout data for HudCompactLayout: the compact target spot and size of each native HUD
    // readout block, in degrees from the nose marker, plus the degree-to-HUD-unit conversion. Targets
    // are angular so the block keeps its place against the pitch ladder, which the game draws at true
    // scale.
    internal static class HudCompactLayoutMath
    {
        internal readonly struct Block
        {
            internal Block(float xDeg, float yDeg, float size, params string[] members)
            {
                XDeg = xDeg;
                YDeg = yDeg;
                Size = size;
                Members = members;
            }

            internal float XDeg { get; }
            internal float YDeg { get; }
            // Scale of the members and of their spacing from the anchor; 1 is the game's size.
            internal float Size { get; }
            // Objects moved together, keeping the prefab's spacing inside the block. Direct children
            // of the HUD center or of the aircraft's PhysicalHUDAppManager. The first one the
            // aircraft has is the anchor that lands on the target.
            internal string[] Members { get; }
        }

        // ponytail: one fixed preset, tuned in game on the FS-12 Revoker prefab at 90° vertical FOV.
        // Other airframes place these readouts within 4 units of the Revoker's; a per-aircraft table is
        // the upgrade path.
        internal static readonly Block[] Preset =
        {
            new Block(-9.5f, 0.5f, 0.5f,
                "PhysicalSpeedGauge", "PhysicalAoADisplay", "PhysicalMachIndicator", "PhysicalGIndicator"),
            new Block(9.5f, -0.5f, 0.5f, "PhysicalAltitudeGauge", "PhysicalClimbrateGauge"),
            // The tape sits 4 units above its anchor, so this puts the tape itself at 12.75°.
            new Block(0f, 10.15f, 0.55f, "CompassAnchor", "PhysicalBearing"),
            // The AoA indexer sits inside the fuel arc in the prefab; they move as one.
            new Block(-24f, 0f, 1f, "PhysicalFuelGauge", "PhysicalAoAIndexer"),
            // Every aircraft has one of these.
            new Block(24f, 0f, 1f, "PhysicalThrottleGauge", "PhysicalThrottleGauge_AB",
                "PhysicalPusherPropGauge", "PhysicalRepulsorGauge"),
            new Block(19.6f, -6.5f, 1f, "PhysicalGearIndicator"),
            new Block(-13f, -14f, 1f, "PhysicalGameTime"),
            new Block(13f, -14f, 1f, "PhysicalOtherTime"),
        };

        // HUD units from the center for an angle off the HUD's axis: the HUD is a flat plane
        // collimationDistance away.
        internal static float DegToUnits(float deg, float collimationDistance) =>
            (float)(collimationDistance * Math.Tan(deg * Math.PI / 180.0));
    }
}
