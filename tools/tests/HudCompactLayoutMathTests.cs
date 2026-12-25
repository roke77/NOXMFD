namespace NOXMFD.Tests
{
    public class HudCompactLayoutMathTests
    {
        [Fact]
        public void An_angle_lands_where_the_hud_plane_crosses_it()
        {
            Assert.Equal(100f, HudCompactLayoutMath.DegToUnits(45f, 100f), 3);
            Assert.Equal(-57.735f, HudCompactLayoutMath.DegToUnits(-30f, 100f), 3);
        }

        [Fact]
        public void Every_readout_belongs_to_one_block()
        {
            var seen = new System.Collections.Generic.HashSet<string>();
            foreach (HudCompactLayoutMath.Block b in HudCompactLayoutMath.Preset)
                foreach (string member in b.Members)
                    Assert.True(seen.Add(member), $"{member} is moved by two blocks");
        }
    }
}
