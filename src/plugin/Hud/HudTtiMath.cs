using System;

namespace NOXMFD
{
    // Pure time-to-impact math kept free of Unity/game types, so tools/tests can pin the geometry
    // and formatting without a live Nuclear Option install.
    //
    // Mirrors the game's own incoming-missile TTI approximation (AIPilotCombatModes.EvadeModeRadar,
    // _scratch/full/): straight-line range over closing speed, floored so a non-closing or
    // barely-closing geometry doesn't produce a huge or negative time. TimeToImpact applies it to our
    // own outgoing weapon against our own focused target. InboundTimeToImpact is for a missile coming
    // at us, and reports that geometry as -1 instead of flooring it.
    //
    // ponytail: this is the game's own accepted approximation for a maneuvering, guided intercept,
    // not a real prediction — no foresight of a hard turn by either side between frames. Upgrade
    // path, if ever needed: sample position/velocity over a couple of frames and extrapolate a
    // proper closing curve instead of this instant's straight-line rate.
    internal static class HudTtiMath
    {
        private const float MinClosingSpeedMps = 1f;

        // fromX/Y/Z: the weapon's position. toX/Y/Z: the target's position. relVelX/Y/Z: the
        // weapon's velocity minus the target's velocity (weapon relative to target). Returns -1
        // when the two points coincide — nothing meaningful to divide by, same "no read" the
        // caller already gives a target that's gone or a weapon that isn't tracking anything.
        internal static float TimeToImpact(
            float fromX, float fromY, float fromZ,
            float toX, float toY, float toZ,
            float relVelX, float relVelY, float relVelZ)
        {
            float distance = Distance(toX - fromX, toY - fromY, toZ - fromZ);
            if (distance <= 0f) return -1f;
            float closing = ClosingSpeed(toX - fromX, toY - fromY, toZ - fromZ, distance, relVelX, relVelY, relVelZ);
            return distance / MathF.Max(closing, MinClosingSpeedMps);
        }

        // The same estimate for a missile coming at us (the RWR list, docs/advanced-rwr.md), taking the
        // missile-to-player offset. Below the minimum closing speed it returns -1 instead of flooring:
        // the list has to tell a missile that isn't closing from one that is far away.
        internal static float InboundTimeToImpact(
            float dx, float dy, float dz,
            float relVelX, float relVelY, float relVelZ)
        {
            float distance = Distance(dx, dy, dz);
            if (distance <= 0f) return -1f;
            float closing = ClosingSpeed(dx, dy, dz, distance, relVelX, relVelY, relVelZ);
            return closing < MinClosingSpeedMps ? -1f : distance / closing;
        }

        internal static float Distance(float dx, float dy, float dz) => MathF.Sqrt(dx * dx + dy * dy + dz * dz);

        private static float ClosingSpeed(
            float dx, float dy, float dz, float distance,
            float relVelX, float relVelY, float relVelZ)
            => (dx * relVelX + dy * relVelY + dz * relVelZ) / distance;

        // "M:SS". Not clamped to a max — a silly multi-minute value is still meaningful (a very
        // long-range shot), just an unlikely one.
        internal static string FormatTti(float seconds)
        {
            int total = (int)MathF.Round(seconds);
            return (total / 60) + ":" + (total % 60).ToString("00");
        }
    }
}
