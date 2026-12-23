using System;
using System.Collections.Generic;
using System.Linq;

namespace NOXMFD.Tests
{
    public class DeviceProfilesTests
    {
        private static DeviceId Dev(string guid, string name, string hw = "") => new DeviceId(guid, hw, name);
        private static DeviceProfile Prof(DeviceId dev, int legacyNum = 0) => new DeviceProfile { Device = dev, LegacyNum = legacyNum };
        private static int[] Own(DeviceProfile[] profiles, params DeviceId[] devices) => DeviceProfiles.Match(profiles, devices).Own;

        // ── DeviceId ─────────────────────────────────────────────────────────────────────────

        [Theory]
        [InlineData("WindowsDirectInputLEFTVPCMongoosT-50CM381943344", "81943344")]
        [InlineData("WindowsRawInputL-VPCMongoosT-50CM381943344", "81943344")]
        [InlineData("WindowsRawInputT-Rudder46713b679044f-0000-0000-0000-504944564944", "b679044f")]
        [InlineData("WindowsRawInputMOZAR5Base0004346E", "0004346e")]
        [InlineData("WindowsXInputGamepadGamepad", "")]
        [InlineData("WindowsRawInputNoIds", "")]
        [InlineData("WindowsRawInputStick00000000", "")]
        [InlineData("", "")]
        [InlineData(null, "")]
        public void ProductVendorIsTheTailOfTheHardwareIdentifier(string? identifier, string expected) =>
            Assert.Equal(expected, DeviceId.ProductVendor(identifier));

        [Fact]
        public void ParseSplitsAtTheFirstBar()
        {
            Assert.Equal(("g", "Odd|Name"), (DeviceId.Parse("g|Odd|Name").Guid, DeviceId.Parse("g|Odd|Name").Name));
            Assert.True(DeviceId.Parse("").IsEmpty);
        }

        // ── matching ─────────────────────────────────────────────────────────────────────────

        [Fact]
        public void GuidWinsOverAWeakerMatchOnAnEarlierDevice()
        {
            var p = new[] { Prof(Dev("a", "Stick", "11112222")) };
            Assert.Equal(new[] { -1, 0 }, Own(p, Dev("x", "Stick", "11112222"), Dev("a", "Stick", "11112222")));
        }

        [Fact]
        public void ANewGuidAndNameStillMatchByProductAndVendor()
        {
            var p = new[] { Prof(Dev("a", "R-VPC Stick", "43913344")), Prof(Dev("b", "Throttle", "81943344")) };
            Assert.Equal(new[] { 1, 0 }, Own(p, Dev("b", "Throttle", "81943344"), Dev("new", "RIGHT VPC Stick", "43913344")));
        }

        [Fact]
        public void IdenticalDevicesUnderNewIdsAreNotGuessed()
        {
            var p = new[] { Prof(Dev("a", "Stick", "11112222")), Prof(Dev("b", "Stick", "11112222")) };
            Assert.Equal(new[] { -1, -1 }, Own(p, Dev("x", "Stick", "11112222"), Dev("y", "Stick", "11112222")));
            Assert.Equal(new[] { 0, 1 }, Own(p, Dev("a", "Stick", "11112222"), Dev("y", "Stick", "11112222")));   // the other is then certain
        }

        [Fact]
        public void APadMatchesInAnotherSlotButTwoPadsStayApart()
        {
            DeviceId slot1 = Dev("s1", "XInput Gamepad 1"), slot2 = Dev("s2", "XInput Gamepad 2");
            Assert.Equal(new[] { 0 }, Own(new[] { Prof(slot1) }, slot2));
            Assert.Equal(new[] { -1, 0 }, Own(new[] { Prof(slot1) }, slot2, slot1));
            Assert.Equal(new[] { 1, 0 }, Own(new[] { Prof(slot1), Prof(slot2) }, slot2, slot1));
        }

        [Fact]
        public void ARecognizedProfileWhoseDeviceIsMissingIsDormant()
        {
            var a = DeviceProfiles.Match(new[] { Prof(Dev("a", "Stick")) }, new[] { Dev("x", "Other") });
            Assert.Equal(new[] { -1 }, a.Own);
            Assert.Empty(a.Legacy[0]);
        }

        // ── conversion: what fired before still fires, and nothing else does ─────────────────

        // The rule the .cfg entries worked by: a saved device moves the number, and a bind without one
        // records the device at its number. Kept here as the reference to compare the conversion with.
        private static int OldNumber(string identity, int saved, IReadOnlyList<DeviceId> joys)
        {
            int bar = identity.IndexOf('|');
            if (bar < 0) return saved;
            string guid = identity.Substring(0, bar), name = identity.Substring(bar + 1);
            if (guid.Length > 0)
                for (int i = 0; i < joys.Count; i++) if (joys[i].Guid == guid) return i + 1;
            if (saved >= 1 && saved <= joys.Count && joys[saved - 1].Name == name) return saved;
            for (int i = 0; i < joys.Count; i++) if (joys[i].Name == name) return i + 1;
            return saved;
        }

        private static SortedSet<string> Before(IEnumerable<LegacyBind> rows, IReadOnlyList<DeviceId> joys)
        {
            var fires = new SortedSet<string>(StringComparer.Ordinal);
            foreach (LegacyBind r in rows)
            {
                int num = r.Num <= 0 ? 0 : OldNumber(r.Identity, r.Num, joys);
                for (int j = 0; j < joys.Count; j++)
                    if (num == 0 || num == j + 1) fires.Add($"{j}:{r.Bind.Button}/{r.Bind.Axis}{(r.Bind.Invert ? "-" : "+")}>{r.BindId}");
            }
            return fires;
        }

        private static SortedSet<string> After(IEnumerable<LegacyBind> rows, IReadOnlyList<DeviceId> joys)
        {
            List<DeviceProfile> profiles = DeviceProfiles.Convert(rows);
            var fires = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var kv in DeviceProfiles.Live(profiles, DeviceProfiles.Match(profiles, joys)))
                foreach (LiveBind l in kv.Value) fires.Add($"{l.Joy}:{l.Button}/{l.Axis}{(l.Invert ? "-" : "+")}>{kv.Key}");
            return fires;
        }

        private static LegacyBind Row(string id, int button, int num, string identity) =>
            new LegacyBind(id, num, identity, new DeviceBind { Button = button });

        public static IEnumerable<object[]> Setups()
        {
            DeviceId stick = Dev("s", "Stick"), throttle = Dev("t", "Throttle"), pad = Dev("x1", "XInput Gamepad 1");
            DeviceId renamed = Dev("s2", "RIGHT Stick");
            var hotas = new[] { Row("gear", 1, 1, "s|Stick"), Row("flares", 1, 2, "t|Throttle"), Row("radar", 7, 2, "t|Throttle") };
            object[] Case(string why, LegacyBind[] rows, params DeviceId[] joys) => new object[] { why, rows, joys };
            yield return Case("one stick", new[] { hotas[0] }, stick);
            yield return Case("same order", hotas, stick, throttle);
            yield return Case("other order", hotas, throttle, stick);
            yield return Case("a third device first", hotas, pad, throttle, stick);
            yield return Case("stick missing", hotas, throttle);
            yield return Case("nothing connected", hotas);
            yield return Case("renamed stick, works through its number", hotas, renamed, throttle);
            yield return Case("renamed stick, other order", hotas, throttle, renamed);
            yield return Case("renamed stick with a few binds captured again since",
                new[] { hotas[0], Row("jammer", 3, 1, "s2|RIGHT Stick") }, renamed);
            yield return Case("filed under a pad that isn't there", new[] { Row("gear", 34, 1, "x1|XInput Gamepad 1") }, throttle);
            yield return Case("no device recorded", new[] { Row("gear", 1, 2, ""), Row("flares", 2, 1, "") }, stick, throttle);
            yield return Case("any joystick", new[] { Row("gear", 1, 0, ""), Row("flares", 1, 1, "s|Stick") }, stick, throttle);
            yield return Case("identical sticks with GUIDs", new[] { Row("gear", 1, 1, "a|S"), Row("flares", 1, 2, "b|S") }, Dev("b", "S"), Dev("a", "S"));
            yield return Case("identical sticks without GUIDs", new[] { Row("gear", 1, 1, "|S"), Row("flares", 1, 2, "|S") }, Dev("", "S"), Dev("", "S"));
        }

        [Theory]
        [MemberData(nameof(Setups))]
        public void TheSameButtonsFireTheSameFunctionsAfterTheConversion(string why, object rows, object joys)
        {
            var list = (LegacyBind[])rows;
            var connected = (DeviceId[])joys;
            Assert.True(Before(list, connected).SetEquals(After(list, connected)), why);
        }

        // The same comparison over random setups. Device names are distinct here: with identical names and
        // changed GUIDs the old rule could put two sticks' binds on one of them.
        [Fact]
        public void RandomSetupsConvertWithoutChangingWhatFires()
        {
            var rng = new Random(12345);
            for (int round = 0; round < 5000; round++)
            {
                int n = rng.Next(1, 5);
                var saved = Enumerable.Range(0, n).Select(i => Dev("g" + i, "Device " + (char)('A' + i))).ToList();
                var rows = new List<LegacyBind>();
                for (int f = 0; f < 12; f++)
                {
                    int d = rng.Next(n), kind = rng.Next(10);
                    string identity = kind == 0 ? "" : saved[d].Guid + "|" + saved[d].Name;
                    var bind = rng.Next(4) == 0 ? new DeviceBind { Axis = rng.Next(6), Invert = rng.Next(2) == 0 } : new DeviceBind { Button = rng.Next(20) };
                    rows.Add(new LegacyBind("f" + f, kind == 1 ? 0 : d + 1, kind == 1 ? "" : identity, bind));
                }
                var now = saved.Where(_ => rng.Next(4) != 0)
                    .Select((d, i) => rng.Next(5) switch { 0 => Dev("n" + d.Guid, d.Name), 1 => Dev("n" + d.Guid, "New " + d.Name), _ => d })
                    .OrderBy(_ => rng.Next()).ToList();
                if (rng.Next(3) == 0) now.Insert(rng.Next(now.Count + 1), Dev("extra", "Extra"));
                SortedSet<string> before = Before(rows, now), after = After(rows, now);
                Assert.True(before.SetEquals(after), $"round {round}: lost [{string.Join(", ", before.Except(after))}] gained [{string.Join(", ", after.Except(before))}]");
            }
        }

        [Fact]
        public void ADevicesOwnBindHidesACarriedOverOneForTheSameFunction()
        {
            var own = Prof(Dev("new", "New")); own.Binds["gear"] = new DeviceBind { Button = 9 };
            var old = Prof(Dev("gone", "Old"), legacyNum: 1);
            old.Binds["gear"] = new DeviceBind { Button = 1 }; old.Binds["flares"] = new DeviceBind { Button = 2 };
            var profiles = new[] { own, old };
            var live = DeviceProfiles.Live(profiles, DeviceProfiles.Match(profiles, new[] { Dev("new", "New") }));
            Assert.Equal(9, Assert.Single(live["gear"]).Button);
            Assert.Equal(2, Assert.Single(live["flares"]).Button);
        }
    }
}
