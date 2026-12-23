using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace NOXMFD.Tests
{
    // Each test points the store at its own empty temp folder.
    public class DeviceProfileStoreTests : IDisposable
    {
        private readonly string _dir = Path.Combine(Path.GetTempPath(), "noxmfd-profiles-test-" + Guid.NewGuid());
        private static readonly DeviceId Stick = new DeviceId("s", "11112222", "Stick"), Throttle = new DeviceId("t", "33334444", "Throttle"),
                                         Other = new DeviceId("o", "55556666", "Other");
        private int _conversions;

        public DeviceProfileStoreTests()
        {
            Directory.CreateDirectory(_dir);
            DeviceProfileStore.ConfigDir = _dir;
        }

        public void Dispose()
        {
            DeviceProfileStore.ConfigDir = null;
            try { Directory.Delete(_dir, true); } catch { }
        }

        private static string File_ => DeviceProfileStore.FilePath;
        private static LegacyBind Row(string id, int button, int num, string identity) =>
            new LegacyBind(id, num, identity, new DeviceBind { Button = button });

        // A stick on number 1 and a throttle on number 2, as the .cfg holds them.
        private void Load(params DeviceId[] connected)
        {
            DeviceProfileStore.Load(() => { _conversions++; return new[] { Row("gear", 1, 1, "s|Stick"), Row("flares", 5, 2, "t|Throttle") }; });
            DeviceProfileStore.SetDevices(connected.ToList());
        }

        private static string Live(string id) =>
            string.Join(" ", DeviceProfileStore.LiveFor(id).Select(l => l.Joy + ":" + (l.Axis >= 0 ? "a" + l.Axis : "b" + l.Button)));
        private static DeviceProfile Named(string name) => DeviceProfileStore.Profiles.Single(p => p.Name == name);

        [Fact]
        public void ConvertsOnceAndKeepsEditsAcrossRestarts()
        {
            Load(Stick, Throttle);
            Assert.Equal(("0:b1", "1:b5"), (Live("gear"), Live("flares")));
            Assert.True(DeviceProfileStore.Set("gear", 0, new DeviceBind { Button = 8 }));
            Load(Throttle, Stick);
            Assert.Equal(1, _conversions);
            Assert.Equal(("1:b8", "0:b5"), (Live("gear"), Live("flares")));
        }

        [Fact]
        public void SwappingControllersKeepsBothSetups()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.SetDevices(new List<DeviceId> { Other, Throttle });   // Other takes the stick's number
            Assert.Equal(("", "1:b5"), (Live("gear"), Live("flares")));
            DeviceProfileStore.Set("gear", 0, new DeviceBind { Button = 3 });
            Assert.Equal("0:b3", Live("gear"));
            DeviceProfileStore.SetDevices(new List<DeviceId> { Stick, Throttle });
            Assert.Equal("0:b1", Live("gear"));
            DeviceProfileStore.SetDevices(new List<DeviceId> { Stick, Throttle, Other });   // both at once
            Assert.Equal("0:b1 2:b3", Live("gear"));
        }

        [Fact]
        public void ACarriedOverProfileRunsOnItsNumberUntilAnswered()
        {
            Load(Other);
            Assert.Equal("0:b1", Live("gear"));
            Assert.Contains("\"asks\":{\"key\":\"o\"", DeviceProfileStore.Current.Devices);
            DeviceProfileStore.Set("jammer", 0, new DeviceBind { Button = 2 });   // binding something doesn't end it
            Assert.Equal(("0:b1", "0:b2"), (Live("gear"), Live("jammer")));

            Assert.True(DeviceProfileStore.Release(Named("Stick").Id));           // NOT THIS DEVICE
            Assert.Equal(("", "0:b2"), (Live("gear"), Live("jammer")));
            DeviceProfileStore.SetDevices(new List<DeviceId> { Stick });
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void KeepMergesIntoTheDevicesOwnProfileWhichWins()
        {
            Load(Other);
            DeviceProfileStore.Set("gear", 0, new DeviceBind { Button = 9 });
            string stick = Named("Stick").Id;
            Assert.True(DeviceProfileStore.Set("jammer", 0, new DeviceBind { Button = 2 }));
            Named("Stick").Binds["radar"] = new DeviceBind { Button = 4 };
            Assert.True(DeviceProfileStore.Assign(stick, "o", copy: false));
            Assert.DoesNotContain(DeviceProfileStore.Profiles, p => p.Id == stick);
            Assert.Equal(("0:b9", "0:b2", "0:b4"), (Live("gear"), Live("jammer"), Live("radar")));
        }

        [Fact]
        public void CopyLeavesTheOriginalWithItsDevice()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.SetDevices(new List<DeviceId> { Other });
            Assert.True(DeviceProfileStore.Assign(Named("Stick").Id, "o", copy: true));
            Assert.Equal("0:b1", Live("gear"));
            DeviceProfileStore.Set("gear", 0, new DeviceBind { Button = 7 });
            DeviceProfileStore.SetDevices(new List<DeviceId> { Stick });
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ANewIdIsLearnedByMakerAndModelAndThenKept()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.SetDevices(new List<DeviceId> { Throttle, new DeviceId("s2", "11112222", "RIGHT Stick") });
            Assert.Equal("1:b1", Live("gear"));
            Load(new DeviceId("s2", "11112222", "RIGHT Stick"));
            Assert.Equal("s2", Named("Stick").Device.Guid);
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ADamagedFileFallsBackToItsBackupAndIsKept()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.Set("gear", 0, new DeviceBind { Button = 8 });
            DeviceProfileStore.Set("jammer", 0, new DeviceBind { Button = 2 });   // .bak now has gear = 8
            string whole = File.ReadAllText(File_);
            File.WriteAllText(File_, whole.Substring(0, whole.Length / 2));      // cut short, as after a crash

            Load(Stick, Throttle);
            Assert.Equal(1, _conversions);
            Assert.Equal("0:b8", Live("gear"));
            Assert.True(File.Exists(File_ + ".unreadable"));
            Load(Stick, Throttle);                                                // the restored file is whole again
            Assert.Equal(("0:b8", 1), (Live("gear"), _conversions));
        }

        [Fact]
        public void WithTheBackupLostTooItConvertsAgain()
        {
            Load(Stick, Throttle);
            File.WriteAllText(File_, "");
            File.WriteAllText(File_ + ".bak", "{");
            Load(Stick, Throttle);
            Assert.Equal((2, "0:b1"), (_conversions, Live("gear")));
        }

        [Fact]
        public void AFailedSaveKeepsTheBindsForTheSession()
        {
            DeviceProfileStore.ConfigDir = Path.Combine(_dir, "missing");
            Load(Stick, Throttle);
            Assert.Equal("0:b1", Live("gear"));
            Load(Stick, Throttle);
            Assert.Equal(2, _conversions);
        }

        [Fact]
        public void UnknownFunctionsAndInvertedAxesSurviveARoundTrip()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.Set("from-a-newer-version", 0, new DeviceBind { Axis = 3, Invert = true });
            Load(Stick, Throttle);
            LiveBind l = Assert.Single(DeviceProfileStore.LiveFor("from-a-newer-version"));
            Assert.Equal((3, true, -1), (l.Axis, l.Invert, l.Button));
        }

        [Fact]
        public void ClearingTouchesOnlyTheProfileNamed()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.Set("gear", 1, new DeviceBind { Button = 6 });
            Assert.Equal("0:b1 1:b6", Live("gear"));
            Assert.True(DeviceProfileStore.Clear("gear", Named("Throttle").Id));
            Assert.Equal("0:b1", Live("gear"));
            DeviceProfileStore.SetDevices(new List<DeviceId> { Throttle });
            Assert.False(DeviceProfileStore.Clear("gear", null));                 // the stick isn't connected
            DeviceProfileStore.SetDevices(new List<DeviceId> { Stick });
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ImportingAProfileReplacesOnlyThatDevice()
        {
            Load(Stick, Throttle);
            Assert.True(DeviceProfileStore.ImportProfiles("[{\"name\":\"Mine\",\"device\":{\"guid\":\"s\",\"hw\":\"\",\"name\":\"Stick\"},\"binds\":{\"radar\":{\"joy\":4}}}]", out _));
            Assert.Equal(("", "0:b4", "1:b5"), (Live("gear"), Live("radar"), Live("flares")));
            Assert.False(DeviceProfileStore.ImportProfiles("[{\"name\":\"Bad\",\"binds\":{\"gear\":{\"joy\":\"4\"}}}]", out string error));
            Assert.Equal("bad entry 'gear'", error);
            Assert.Equal("0:b4", Live("radar"));
        }

        [Fact]
        public void AVersion1ImportSetsListedFunctionsOnTheFilesDevices()
        {
            Load(Stick, Throttle);
            DeviceProfileStore.Set("keep", 0, new DeviceBind { Button = 7 });
            DeviceProfileStore.ImportLegacy(new[] { Row("radar", 4, 2, "s|Stick") }, new[] { "gear", "radar" });
            Assert.Equal(("", "0:b4", "0:b7", "1:b5"), (Live("gear"), Live("radar"), Live("keep"), Live("flares")));
        }

        // The path EXPORT and IMPORT take between two PCs: identical sticks stay two profiles.
        [Fact]
        public void AnExportImportsOnAFreshInstall()
        {
            var a = new DeviceId("a", "11112222", "Same"); var b = new DeviceId("b", "11112222", "Same");
            DeviceProfileStore.Load(() => new[] { Row("gear", 1, 1, "a|Same"), Row("flares", 2, 2, "b|Same"), Row("radar", 3, 0, "") });
            DeviceProfileStore.SetDevices(new List<DeviceId> { a, b });
            string export = DeviceProfileStore.Current.Export;
            File.Delete(File_); File.Delete(File_ + ".bak");
            DeviceProfileStore.Load(() => Array.Empty<LegacyBind>());
            DeviceProfileStore.SetDevices(new List<DeviceId> { b, a });
            for (int i = 0; i < 2; i++)   // a second import changes nothing
            {
                Assert.True(DeviceProfileStore.ImportProfiles(export, out _));
                Assert.Equal(("1:b1", "0:b2", "0:b3 1:b3"), (Live("gear"), Live("flares"), Live("radar")));
                Assert.Equal(3, DeviceProfileStore.Profiles.Count);
            }
        }

        [Fact]
        public void AConnectedControllersProfileCanBeCopiedButNotMoved()
        {
            Load(Stick, Throttle);
            Assert.False(DeviceProfileStore.Assign(Named("Stick").Id, "t", copy: false));
            Assert.True(DeviceProfileStore.Assign(Named("Stick").Id, "t", copy: true));
            Assert.Equal("0:b1 1:b1", Live("gear"));
        }
    }
}
