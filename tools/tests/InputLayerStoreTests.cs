using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace NOXMFD.Tests
{
    // Each test points the store at its own empty temp folder.
    public class InputLayerStoreTests : IDisposable
    {
        private readonly string _dir = Path.Combine(Path.GetTempPath(), "noxmfd-layers-test-" + Guid.NewGuid());
        private static readonly DeviceId Stick = new DeviceId("s", "11112222", "Stick"), Throttle = new DeviceId("t", "33334444", "Throttle"),
                                         Other = new DeviceId("o", "55556666", "Other");
        private int _conversions;
        private const string Default = InputLayer.DefaultId;

        public InputLayerStoreTests()
        {
            Directory.CreateDirectory(_dir);
            InputLayerStore.ConfigDir = _dir;
        }

        public void Dispose()
        {
            InputLayerStore.ConfigDir = null;
            InputLayerStore.LogWarning = null;
            try { Directory.Delete(_dir, true); } catch { }
        }

        private static string File_ => InputLayerStore.FilePath;
        private static LegacyBind Row(string id, int button, int num, string identity) =>
            new LegacyBind(id, num, identity, new DeviceBind { Button = button });
        private static InputLayerStore.CfgBinds Cfg(IEnumerable<LegacyBind> rows, params (string Id, string Key)[] keys)
        {
            var cfg = new InputLayerStore.CfgBinds { Joysticks = rows.ToList() };
            foreach (var (id, key) in keys) cfg.Keys[id] = key;
            return cfg;
        }

        // A stick on number 1, a throttle on number 2 and three keys, as the .cfg holds them.
        private void Load(params DeviceId[] connected)
        {
            InputLayerStore.Load(() =>
            {
                _conversions++;
                return Cfg(new[] { Row("gear", 1, 1, "s|Stick"), Row("flares", 5, 2, "t|Throttle") },
                    ("gear", "G"), ("layout-save", "F5"), ("jammer", ""));
            });
            InputLayerStore.SetDevices(connected.ToList());
        }

        private static string Text(IEnumerable<LiveBind> live) => string.Join(" ", live.Select(l => l.Joy + ":" + (l.Axis >= 0 ? "a" + l.Axis : "b" + l.Button)));
        private static string Live(string id) => Text(InputLayerStore.LiveFor(id));
        private static string LiveIn(string layer, string id) => InputLayerStore.LiveIn(layer).TryGetValue(id, out var l) ? Text(l) : "";
        private static string Key(string layer, string id) => InputLayerStore.KeyOf(layer, id);
        private static InputDevice Named(string name) => InputLayerStore.Known.Single(p => p.Name == name);
        private static bool Button(string layer, string id, int joy, int button, string device = "") =>
            InputLayerStore.Set(layer, id, device, joy, new DeviceBind { Button = button });
        private static bool SetKey(string layer, string id, string key) =>
            InputLayerStore.SetKeys(layer, new[] { new KeyValuePair<string, string>(id, key) });
        private static void Connect(params DeviceId[] devices) => InputLayerStore.SetDevices(devices.ToList());

        // ── conversion and storage ───────────────────────────────────────────────────────────

        [Fact]
        public void TheCfgsBindsBecomeTheDefaultLayerOnceAndEditsSurviveRestarts()
        {
            Load(Stick, Throttle);
            Assert.Equal(("0:b1", "1:b5", "G", ""), (Live("gear"), Live("flares"), Key("", "gear"), Key("", "jammer")));
            Assert.Equal((Default, "DEFAULT"), (InputLayerStore.Current.Layer, InputLayerStore.Current.Game.Name));
            Assert.True(Button("", "gear", 0, 8));
            Assert.True(SetKey("", "jammer", "J"));
            Load(Throttle, Stick);
            Assert.Equal(1, _conversions);
            Assert.Equal(("1:b8", "0:b5", "G", "J"), (Live("gear"), Live("flares"), Key("", "gear"), Key("", "jammer")));
        }

        [Fact]
        public void KeyboardLayersOfRemoteBrowsersCarryOverWithTheirIds()
        {
            string old = Path.Combine(_dir, "com.roque.NOXMFD.key-layers.json");
            string layers = string.Join(",", Enumerable.Range(0, 8).Select(i => $"{{\"id\":\"wso{i}\",\"name\":\"WSO\",\"keys\":{{\"flares\":\"Keypad{i}\"}}}}"));
            File.WriteAllText(old, "{\"layers\":[" + layers + "]}");
            Load(Stick);
            Assert.Equal(9, InputLayerStore.Layers.Count);   // over the cap for new ones, and none dropped
            Assert.Equal(("Keypad3", "", "F5", ""), (Key("wso3", "flares"), Key("wso3", "gear"), Key("wso3", "layout-save"), LiveIn("wso3", "gear")));
            Assert.Equal(new[] { "DEFAULT", "WSO", "WSO (2)" }, InputLayerStore.Layers.Take(3).Select(l => l.Name));
            Assert.Equal("G", Key("", "gear"));
            Assert.False(InputLayerStore.Create("more", "More", ""));
            Load(Stick);
            Assert.Equal(9, InputLayerStore.Layers.Count);
            Assert.True(File.Exists(old));
        }

        [Fact]
        public void ADamagedFileFallsBackToItsBackupAndIsKept()
        {
            Load(Stick, Throttle);
            Button("", "gear", 0, 8);
            Button("", "jammer", 0, 2);                                          // .bak now has gear = 8
            string whole = File.ReadAllText(File_);
            File.WriteAllText(File_, whole.Substring(0, whole.Length / 2));      // cut short, as after a crash

            Load(Stick, Throttle);
            Assert.Equal((1, "0:b8", "G"), (_conversions, Live("gear"), Key("", "gear")));
            Assert.True(File.Exists(File_ + ".unreadable"));
            Load(Stick, Throttle);                                               // the restored file is whole again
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
            InputLayerStore.ConfigDir = Path.Combine(_dir, "missing");
            Load(Stick, Throttle);
            Assert.Equal("0:b1", Live("gear"));
            Load(Stick, Throttle);
            Assert.Equal(2, _conversions);
        }

        [Fact]
        public void AFailedConversionWritesNothingSoTheNextStartTriesAgain()
        {
            Assert.Throws<InvalidOperationException>(() => InputLayerStore.Load(() => throw new InvalidOperationException()));
            SetKey("", "gear", "H");
            Assert.False(File.Exists(File_));
            Load(Stick);
            Assert.Equal("G", Key("", "gear"));
        }

        [Fact]
        public void OneBadEntryDoesNotCostTheRestOfTheFile()
        {
            Load(Stick, Throttle);
            File.WriteAllText(File_, File.ReadAllText(File_).Replace("{\"joy\":1}", "{\"joy\":\"one\"}"));
            string warned = "";
            InputLayerStore.LogWarning = m => warned += m;
            Load(Stick, Throttle);
            Assert.Equal((1, "", "1:b5", "G"), (_conversions, Live("gear"), Live("flares"), Key("", "gear")));
            Assert.Contains("bad entry 'gear' on 'Stick'", warned);
        }

        [Fact]
        public void UnknownFunctionsAndInvertedAxesSurviveARoundTrip()
        {
            Load(Stick, Throttle);
            InputLayerStore.Set("", "from-a-newer-version", "", 0, new DeviceBind { Axis = 3, Invert = true });
            SetKey("", "from-a-newer-version", "NewKey");
            Load(Stick, Throttle);
            LiveBind l = Assert.Single(InputLayerStore.LiveFor("from-a-newer-version"));
            Assert.Equal((3, true, -1, "NewKey"), (l.Axis, l.Invert, l.Button, Key("", "from-a-newer-version")));
        }

        // ── layers ───────────────────────────────────────────────────────────────────────────

        [Fact]
        public void ALayerIsAWholeSetAndEditingOneLeavesTheOthersAlone()
        {
            Load(Stick, Throttle);
            Assert.True(InputLayerStore.Create("heli", "Helicopter", Default));
            Assert.True(InputLayerStore.Create("empty", "helicopter", ""));
            Assert.Equal(("0:b1", "G", "", ""), (LiveIn("heli", "gear"), Key("heli", "gear"), LiveIn("empty", "gear"), Key("empty", "gear")));

            Assert.True(Button("heli", "gear", 0, 30));
            Assert.True(SetKey("heli", "gear", ""));
            Assert.Equal(("0:b1", "G"), (Live("gear"), Key("", "gear")));

            Assert.True(InputLayerStore.SelectLayer("heli"));
            Assert.Equal(("0:b30", "1:b5", ""), (Live("gear"), Live("flares"), Key("", "gear")));
            Load(Stick, Throttle);                                               // the choice is kept too
            Assert.Equal(("heli", "0:b30", "0:b1"), (InputLayerStore.Current.Layer, Live("gear"), LiveIn(Default, "gear")));
        }

        [Fact]
        public void CreateRefusesBadInputAndKeepsNamesUnique()
        {
            Load();
            Assert.False(InputLayerStore.Create("ab", "X", ""));        // id too short
            Assert.False(InputLayerStore.Create("Bad Id", "X", ""));    // id charset
            Assert.False(InputLayerStore.Create("wso1", "  ", ""));     // blank name
            Assert.False(InputLayerStore.Create("wso1", "X", "gone"));  // nothing to copy
            Assert.True(InputLayerStore.Create("wso1", "DEFAULT", ""));
            Assert.False(InputLayerStore.Create("wso1", "Y", ""));      // id taken
            Assert.Equal("DEFAULT (2)", InputLayerStore.Layers[1].Name);
            Assert.True(InputLayerStore.RenameLayer("wso1", "  Backseat  "));
            Assert.Equal("Backseat", InputLayerStore.Layers[1].Name);
        }

        [Fact]
        public void DeletingTheLayerInUseMovesTheGameAndTheLastOneStays()
        {
            Load(Stick, Throttle);
            InputLayerStore.Create("heli", "Helicopter", "");
            InputLayerStore.SelectLayer("heli");
            Assert.True(InputLayerStore.DeleteLayer("heli"));
            Assert.Equal((Default, "0:b1"), (InputLayerStore.Current.Layer, Live("gear")));
            Assert.False(InputLayerStore.DeleteLayer(Default));
        }

        [Fact]
        public void AnEditForADeletedLayerIsRefused()
        {
            Load(Stick, Throttle);
            Assert.False(Button("gone", "gear", 0, 9) || SetKey("gone", "gear", "H") || InputLayerStore.Clear("gone", "gear", "") ||
                         InputLayerStore.ImportDevices("gone", "[]", out _) || InputLayerStore.Assign("gone", Named("Stick").Id, "t", true));
            Assert.Equal(("0:b1", "G"), (Live("gear"), Key("", "gear")));
        }

        // ── devices ──────────────────────────────────────────────────────────────────────────

        [Fact]
        public void SwappingControllersKeepsBothSetups()
        {
            Load(Stick, Throttle);
            Connect(Other, Throttle);                       // Other takes the stick's number
            Assert.Equal(("", "1:b5"), (Live("gear"), Live("flares")));
            Button("", "gear", 0, 3);
            Assert.Equal("0:b3", Live("gear"));
            Connect(Stick, Throttle);
            Assert.Equal("0:b1", Live("gear"));
            Connect(Stick, Throttle, Other);                // both at once
            Assert.Equal("0:b1 2:b3", Live("gear"));
        }

        [Fact]
        public void ACarriedOverDevicesBindsRunOnItsNumberUntilAnswered()
        {
            Load(Other);
            string stick = Named("Stick").Id;
            Assert.Equal(("0:b1", 0), (Live("gear"), InputLayerStore.JoyOf(stick)));
            Assert.Contains("\"asks\":{\"key\":\"o\"", InputLayerStore.Current.Devices);
            Button("", "jammer", 0, 2);                     // binding something doesn't end it
            Assert.Equal(("0:b1", "0:b2"), (Live("gear"), Live("jammer")));
            // A press on the new controller shows in both columns, its own first.
            Assert.Equal(new[] { Named("Other").Id, stick, InputDevice.AnyId }, InputLayerStore.ColumnsOf(0));
            Assert.Empty(InputLayerStore.ColumnsOf(1));

            Assert.True(InputLayerStore.Release(stick));    // NOT THIS DEVICE
            Assert.Equal(("", "0:b2", -1), (Live("gear"), Live("jammer"), InputLayerStore.JoyOf(stick)));
            Connect(Stick);
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ABindGoesToTheColumnItWasSetIn()
        {
            Load(Other);
            string stick = Named("Stick").Id;
            Assert.True(Button("", "radar", 0, 4, stick));  // the stick's column, which runs on Other
            Assert.Equal("0:b4", Live("radar"));
            Assert.Equal(2, InputLayerStore.Known.Count);
            Assert.True(Button("", "radar", 0, 6, "o"));    // the new device's own
            Assert.Equal(3, InputLayerStore.Known.Count);
            InputLayerStore.Release(stick);
            Assert.Equal("0:b6", Live("radar"));
        }

        [Fact]
        public void SameDeviceMovesEveryLayersBindsAndTheDevicesOwnWin()
        {
            Load(Other);
            string stick = Named("Stick").Id;
            InputLayerStore.Create("heli", "Heli", Default);
            Button("", "gear", 0, 9);
            Assert.True(InputLayerStore.Assign("", stick, "o", copy: false));
            Assert.DoesNotContain(InputLayerStore.Known, p => p.Id == stick);
            Assert.Equal(("0:b9", "0:b1"), (Live("gear"), LiveIn("heli", "gear")));
        }

        [Fact]
        public void CopyIsForOneLayerAndLeavesTheOriginalWithItsDevice()
        {
            Load(Stick, Throttle);
            InputLayerStore.Create("heli", "Heli", Default);
            Connect(Other);
            Assert.True(InputLayerStore.Assign("", Named("Stick").Id, "o", copy: true));
            Assert.Equal(("0:b1", ""), (Live("gear"), LiveIn("heli", "gear")));
            Button("", "gear", 0, 7);
            Connect(Stick);
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void AConnectedControllersBindsCanBeCopiedButNotMoved()
        {
            Load(Stick, Throttle);
            Assert.False(InputLayerStore.Assign("", Named("Stick").Id, "t", copy: false));
            Assert.True(InputLayerStore.Assign("", Named("Stick").Id, "t", copy: true));
            Assert.Equal("0:b1 1:b1", Live("gear"));
        }

        [Fact]
        public void ANewIdIsLearnedByMakerAndModelAndThenKept()
        {
            Load(Stick, Throttle);
            Connect(Throttle, new DeviceId("s2", "11112222", "RIGHT Stick"));
            Assert.Equal("1:b1", Live("gear"));
            Load(new DeviceId("s2", "11112222", "RIGHT Stick"));
            Assert.Equal("s2", Named("Stick").Identity.Guid);
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ResettingADeviceClearsItsBindsAndKeepsTheDevice()
        {
            Load(Stick, Throttle);
            InputLayerStore.Create("heli", "Heli", Default);
            string stick = Named("Stick").Id;
            Assert.True(InputLayerStore.Reset("heli", stick, everyLayer: false));
            Assert.Equal(("0:b1", "", "1:b5"), (Live("gear"), LiveIn("heli", "gear"), LiveIn("heli", "flares")));
            Assert.True(InputLayerStore.Reset("", stick, everyLayer: true));
            Assert.Equal(("", "1:b5", "G", stick), (Live("gear"), Live("flares"), Key("", "gear"), Named("Stick").Id));
            Assert.False(InputLayerStore.Reset("gone", stick, everyLayer: true));
        }

        [Fact]
        public void AHiddenDeviceKeepsWorkingAndOneHiddenUnpluggedReturnsWhenConnected()
        {
            Load(Stick);
            string stick = Named("Stick").Id, throttle = Named("Throttle").Id;
            Assert.True(InputLayerStore.Hide(stick, true) && InputLayerStore.Hide(throttle, true));
            Assert.Equal("0:b1", Live("gear"));
            Load(Stick);                                   // both choices are saved
            Assert.Equal((Hidden.Yes, Hidden.UntilConnected), (Named("Stick").Hidden, Named("Throttle").Hidden));
            Assert.Contains("\"hidden\":true", InputLayerStore.Current.Devices);
            Connect(Stick, Throttle);
            Assert.Equal((Hidden.Yes, Hidden.No, "1:b5"), (Named("Stick").Hidden, Named("Throttle").Hidden, Live("flares")));
            Assert.True(InputLayerStore.Hide(stick, false));
            Assert.Equal(Hidden.No, Named("Stick").Hidden);
        }

        [Fact]
        public void HidingANewDeviceRemembersIt()
        {
            Load(Stick, Throttle);
            Connect(Stick, Throttle, Other);
            Assert.True(InputLayerStore.Hide("o", true));
            Assert.Equal((Hidden.Yes, "[]"), (Named("Other").Hidden, InputLayerStore.Current.NewDevices));
            Assert.False(InputLayerStore.Hide("gone", true));
        }

        [Fact]
        public void ClearingTouchesOnlyTheDeviceNamed()
        {
            Load(Stick, Throttle);
            Button("", "gear", 1, 6);
            Assert.Equal("0:b1 1:b6", Live("gear"));
            Assert.True(InputLayerStore.Clear("", "gear", Named("Throttle").Id));
            Assert.Equal("0:b1", Live("gear"));
            Connect(Throttle);
            Assert.False(InputLayerStore.Clear("", "gear", null));   // the stick isn't connected
            Connect(Stick);
            Assert.Equal("0:b1", Live("gear"));
        }

        [Fact]
        public void ReplacingTakesTheButtonFromTheOthersOnThatDeviceOnly()
        {
            Load(Stick, Throttle);
            Button("", "gear", 1, 1);
            Assert.True(InputLayerStore.Set("", "jammer", "", 0, new DeviceBind { Button = 1 }, new[] { "gear" }));
            Assert.Equal(("1:b1", "0:b1"), (Live("gear"), Live("jammer")));
        }

        // ── files ────────────────────────────────────────────────────────────────────────────

        [Fact]
        public void ImportingADeviceReplacesOnlyThatOneInOneLayer()
        {
            Load(Stick, Throttle);
            InputLayerStore.Create("heli", "Heli", Default);
            Assert.True(InputLayerStore.ImportDevices("heli", "[{\"name\":\"Mine\",\"device\":{\"guid\":\"s\",\"hw\":\"\",\"name\":\"Stick\"},\"binds\":{\"radar\":{\"joy\":4}}}," +
                "{\"name\":\"Unused\",\"device\":{\"guid\":\"u\",\"hw\":\"\",\"name\":\"Unused\"},\"binds\":{}}]", out _));
            Assert.Equal(("", "0:b4", "1:b5"), (LiveIn("heli", "gear"), LiveIn("heli", "radar"), LiveIn("heli", "flares")));
            Assert.Equal(("0:b1", ""), (Live("gear"), Live("radar")));
            Assert.Equal(new[] { "Stick", "Throttle" }, InputLayerStore.Known.Select(k => k.Name));   // the local name stays, an unused device isn't added
            Assert.False(InputLayerStore.ImportDevices("heli", "[{\"name\":\"Bad\",\"device\":{\"guid\":\"s\"},\"binds\":{\"gear\":{\"joy\":\"4\"}}}]", out string error));
            Assert.Equal(("bad entry 'gear'", "0:b4"), (error, LiveIn("heli", "radar")));
        }

        [Fact]
        public void AVersion1ImportSetsListedFunctionsOnTheFilesDevices()
        {
            Load(Stick, Throttle);
            Button("", "keep", 0, 7);
            Assert.True(InputLayerStore.Import("", new Dictionary<string, string> { ["gear"] = "", ["radar"] = "R" },
                new[] { Row("radar", 4, 2, "s|Stick") }, new[] { "gear", "radar" }));
            Assert.Equal(("", "0:b4", "0:b7", "1:b5"), (Live("gear"), Live("radar"), Live("keep"), Live("flares")));
            Assert.Equal(("", "R", "F5"), (Key("", "gear"), Key("", "radar"), Key("", "layout-save")));
        }

        // The path EXPORT and IMPORT take between two PCs: identical sticks stay two devices.
        [Fact]
        public void AnExportImportsOnAFreshInstall()
        {
            var a = new DeviceId("a", "11112222", "Same"); var b = new DeviceId("b", "11112222", "Same");
            InputLayerStore.Load(() => Cfg(new[] { Row("gear", 1, 1, "a|Same"), Row("flares", 2, 2, "b|Same"), Row("radar", 3, 0, "") }));
            Connect(a, b);
            string export = InputLayerStore.Current.Game.Setups;
            File.Delete(File_); File.Delete(File_ + ".bak");
            InputLayerStore.Load(() => new InputLayerStore.CfgBinds());
            Connect(b, a);
            for (int i = 0; i < 2; i++)   // a second import changes nothing
            {
                Assert.True(InputLayerStore.ImportDevices("", export, out _));
                Assert.Equal(("1:b1", "0:b2", "0:b3 1:b3"), (Live("gear"), Live("flares"), Live("radar")));
                Assert.Equal(3, InputLayerStore.Known.Count);
            }
        }

        // The shape keybinds.js reads.
        [Fact]
        public void TheSnapshotServesEveryLayerByTheDevicesPlace()
        {
            Load(Throttle, Other);
            Button("", "gear", 0, 6);
            InputLayerStore.Set("", "zoom", "", 0, new DeviceBind { Axis = 2, Invert = true });
            InputLayerStore.Create("heli", "Heli", "");
            InputLayersSnapshot s = InputLayerStore.Current;
            Assert.Equal("[{\"d\":1,\"b\":1},{\"d\":2,\"b\":6}]", s.Game.Joy["gear"]);
            Assert.Equal("[{\"d\":2,\"a\":2,\"inv\":true}]", s.Game.Axis["zoom"]);
            var layers = (List<object?>)JsonLite.Parse(s.Layers)!;
            Assert.Equal(new[] { "DEFAULT", "Heli" }, layers.Select(l => (string)((Dictionary<string, object?>)l!)["name"]!));
            Assert.Contains("\"keys\":{\"gear\":\"G\",\"layout-save\":\"F5\"},\"joy\":{\"gear\":[{\"d\":1,", s.Layers);
            Assert.EndsWith("\"keys\":{},\"joy\":{},\"axis\":{}}]", s.Layers);
            Assert.Equal("[{\"key\":\"o\",\"name\":\"Other\"}]", s.NewDevices);
        }
    }
}
