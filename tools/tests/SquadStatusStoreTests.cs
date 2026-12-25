using NOXMFD;

namespace NOXMFD.Tests
{
    public class SquadStatusStoreTests
    {
        private const ulong A = 76561198000000001;

        [Fact]
        public void Set_sums_stations_of_one_weapon_and_rounds_fuel()
        {
            var p = new SquadStatusStore.Pilot(A, 0.7249f);
            p.Add("aa", "IRM-S2", 1, 2);
            p.Add("gun", "20mm \"Rotary\"", 410, 500);
            p.Add("aa", "IRM-S2", 0, 2);
            SquadStatusStore.Set(new List<SquadStatusStore.Pilot> { p });
            Assert.Equal("{\"pilots\":[{\"id\":\"76561198000000001\",\"fuel\":72,\"weapons\":[" +
                "{\"cat\":\"aa\",\"name\":\"IRM-S2\",\"ammo\":1,\"full\":4}," +
                "{\"cat\":\"gun\",\"name\":\"20mm \\\"Rotary\\\"\",\"ammo\":410,\"full\":500}]}]}", SquadStatusStore.StateJson);

            SquadStatusStore.Clear();
            Assert.Equal(SquadStatusStore.Empty, SquadStatusStore.StateJson);
        }

        [Theory]
        [InlineData(null, null)]
        [InlineData(float.NaN, null)]
        [InlineData(-0.1f, 0)]
        [InlineData(1.2f, 100)]
        public void Fuel_is_clamped_and_unknown_stays_unknown(float? fuel, int? expected) =>
            Assert.Equal(expected, new SquadStatusStore.Pilot(A, fuel).FuelPct);

        [Fact]
        public void Category_splits_missiles_and_leaves_the_rest_uncounted()
        {
            Assert.Equal("aa", SquadStatusStore.Category(WeaponSelectorRole.Missile, true));
            Assert.Equal("ag", SquadStatusStore.Category(WeaponSelectorRole.Missile, false));
            Assert.Equal("bomb", SquadStatusStore.Category(WeaponSelectorRole.Bomb, false));
            Assert.Equal("gun", SquadStatusStore.Category(WeaponSelectorRole.Gun, false));
            Assert.Equal("", SquadStatusStore.Category(WeaponSelectorRole.JammerPod, false));
            Assert.Equal("", SquadStatusStore.Category(null, false));
        }
    }
}
