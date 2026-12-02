using System;
using System.Collections.Generic;
using System.IO;

namespace NOXMFD.Tests
{
    // Each test points the store at its own empty temp folder; "flares"/"gear-up" are the only real
    // binds and "F"/"G"/"LeftAlt+F" the only real keys.
    public class KeyLayerStoreTests : IDisposable
    {
        private readonly string _dir = Path.Combine(Path.GetTempPath(), "noxmfd-keylayers-test-" + Guid.NewGuid());
        private int _changes;

        public KeyLayerStoreTests()
        {
            Directory.CreateDirectory(_dir);
            KeyLayerStore.ConfigDir = _dir;
            KeyLayerStore.IsBind = b => b == "flares" || b == "gear-up";
            KeyLayerStore.IsKey = k => k == "F" || k == "G" || k == "LeftAlt+F";
            KeyLayerStore.Changed = () => _changes++;
            KeyLayerStore.Load();
        }

        public void Dispose()
        {
            KeyLayerStore.ConfigDir = null;
            KeyLayerStore.IsBind = _ => true;
            KeyLayerStore.IsKey = _ => true;
            KeyLayerStore.Changed = null;
            try { Directory.Delete(_dir, true); } catch { }
        }

        private static List<object?> Layers() => (List<object?>)JsonLite.Parse(KeyLayerStore.LayersJson)!;
        private static Dictionary<string, object?> Layer(int i) => (Dictionary<string, object?>)Layers()[i]!;
        private static Dictionary<string, object?> Keys(int i) => (Dictionary<string, object?>)Layer(i)["keys"]!;

        [Fact]
        public void Create_SetKey_Rename_Delete_PersistAndNotify()
        {
            Assert.True(KeyLayerStore.Create("wso1", "WSO", "{\"flares\":\"LeftAlt+F\",\"gear-up\":\"\"}"));
            Assert.True(KeyLayerStore.SetKey("wso1", "gear-up", "G"));
            Assert.True(KeyLayerStore.SetKey("wso1", "flares", ""));
            Assert.True(KeyLayerStore.Rename("wso1", "  Backseat  "));
            Assert.Equal(4, _changes);

            KeyLayerStore.Load();   // from disk
            Assert.Equal("Backseat", Layer(0)["name"]);
            Assert.Equal(new Dictionary<string, object?> { ["gear-up"] = "G" }, Keys(0));

            Assert.True(KeyLayerStore.Delete("wso1"));
            KeyLayerStore.Load();
            Assert.Empty(Layers());
        }

        [Fact]
        public void Create_RefusesBadInputWholeAndKeepsNamesUnique()
        {
            Assert.False(KeyLayerStore.Create("ab", "X", ""));                          // id too short
            Assert.False(KeyLayerStore.Create("Bad Id", "X", ""));                      // id charset
            Assert.False(KeyLayerStore.Create("wso1", "  ", ""));                       // blank name
            Assert.False(KeyLayerStore.Create("wso1", "X", "{\"nope\":\"F\"}"));       // unknown bind
            Assert.False(KeyLayerStore.Create("wso1", "X", "{\"flares\":\"Q\"}"));     // unknown key
            Assert.False(KeyLayerStore.Create("wso1", "X", "not json"));
            Assert.Empty(Layers());

            Assert.True(KeyLayerStore.Create("wso1", "game pc", ""));
            Assert.True(KeyLayerStore.Create("wso2", "game pc", ""));
            Assert.False(KeyLayerStore.Create("wso2", "Other", ""));                    // id taken
            Assert.Equal("game pc", Layer(0)["name"]);
            Assert.Equal("game pc (2)", Layer(1)["name"]);
            Assert.True(KeyLayerStore.Create("wso3", "DEFAULT", ""));                   // reserved for "no layer"
            Assert.Equal("DEFAULT (2)", Layer(2)["name"]);
        }

        [Fact]
        public void SetKey_RefusesUnknownLayerBindOrKey()
        {
            Assert.True(KeyLayerStore.Create("wso1", "WSO", ""));
            Assert.False(KeyLayerStore.SetKey("nope", "flares", "F"));
            Assert.False(KeyLayerStore.SetKey("wso1", "nope", "F"));
            Assert.False(KeyLayerStore.SetKey("wso1", "flares", "Q"));
            Assert.Empty(Keys(0));
        }

        [Fact]
        public void Import_MergesListedKeysAndRefusesBadInputWhole()
        {
            Assert.True(KeyLayerStore.Create("wso1", "WSO", "{\"flares\":\"F\"}"));
            Assert.False(KeyLayerStore.Import("nope", "{\"flares\":\"G\"}"));
            Assert.False(KeyLayerStore.Import("wso1", "{\"gear-up\":\"G\",\"flares\":\"Q\"}"));   // one bad key: nothing applied
            Assert.Equal(new Dictionary<string, object?> { ["flares"] = "F" }, Keys(0));

            Assert.True(KeyLayerStore.Import("wso1", "{\"gear-up\":\"G\"}"));                    // unlisted flares keeps F
            Assert.Equal(new Dictionary<string, object?> { ["flares"] = "F", ["gear-up"] = "G" }, Keys(0));
            Assert.True(KeyLayerStore.Import("wso1", "{\"flares\":\"\"}"));                      // "" unbinds
            Assert.Equal(new Dictionary<string, object?> { ["gear-up"] = "G" }, Keys(0));
        }

        [Fact]
        public void Load_DropsKeysThatAreNoLongerValidAndCapsTheCount()
        {
            var layers = new List<string>();
            for (int i = 0; i < KeyLayerStore.MaxLayers + 2; i++)
                layers.Add($"{{\"id\":\"lay{i}\",\"name\":\"L{i}\",\"keys\":{{\"flares\":\"F\",\"gone\":\"G\",\"gear-up\":\"Q\"}}}}");
            File.WriteAllText(Path.Combine(_dir, "com.roque.NOXMFD.key-layers.json"), "{\"layers\":[" + string.Join(",", layers) + "]}");

            KeyLayerStore.Load();
            Assert.Equal(KeyLayerStore.MaxLayers, Layers().Count);
            Assert.Equal(new Dictionary<string, object?> { ["flares"] = "F" }, Keys(0));
        }
    }
}
