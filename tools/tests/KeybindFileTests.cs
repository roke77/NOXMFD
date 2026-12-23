using System.Collections.Generic;

namespace NOXMFD.Tests;

public sealed class KeybindFileTests
{
    [Fact]
    public void Build_ThenParse_RoundTripsKeysAndCarriesTheDevices()
    {
        const string devices = "[{\"name\":\"Stick\",\"device\":{},\"binds\":{\"flares\":{\"joy\":3}}}]";
        string json = KeybindFile.Build("Heli \"1\"", new[]
        {
            new KeyValuePair<string, string>("flares", "LeftAlt+F"),
            new KeyValuePair<string, string>("gear-up", ""),
        }, devices);
        Assert.Contains("\"gear-up\": {}", json);
        Assert.Contains(devices, json);
        Assert.Contains("\"layer\": \"Heli \\\"1\\\"\"", json);

        var file = KeybindFile.Parse(json, out int version, out string error);
        Assert.NotNull(file);
        Assert.Equal((2, ""), (version, error));
        Assert.Equal(("LeftAlt+F", ""), (file!["flares"].Key, file["gear-up"].Key));
    }

    // A file as the versions before input layers export it.
    [Fact]
    public void Parse_ReadsAVersion1File()
    {
        var file = KeybindFile.Parse("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{" +
            "\"flares\": {\"key\": \"LeftAlt+F\", \"joy\": 3, \"joyNum\": 2, \"joyDev\": \"g-1|VPC \\\"Stick\\\"\"}," +
            "\"cursor-axis-h\": {\"axis\": 1, \"axisNum\": 1, \"axisDev\": \"|Throttle\", \"invert\": true}," +
            "\"gear-up\": {}}}", out int version, out _);
        Assert.Equal(1, version);
        var f = file!["flares"];
        Assert.Equal(("LeftAlt+F", 3, 2, "g-1|VPC \"Stick\""), (f.Key, f.Joy, f.JoyNum, f.JoyDev));
        Assert.Equal(-1, f.Axis);
        var a = file["cursor-axis-h"];
        Assert.Equal((1, 1, "|Throttle", true, ""), (a.Axis, a.AxisNum, a.AxisDev, a.Invert, a.Key));
        var g = file["gear-up"];
        Assert.Equal(("", -1, -1, false), (g.Key, g.Joy, g.Axis, g.Invert));
    }

    [Theory]
    [InlineData("", "not a keybinds file")]
    [InlineData("{\"format\":\"noxmfd-theme\",\"version\":1,\"binds\":{}}", "not a keybinds file")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":3,\"binds\":{}}", "unsupported version")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1}", "no binds")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":\"3\"}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":-2}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":1.5}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":\"F\"}}", "bad entry 'flares'")]
    public void Parse_RefusesWrongFiles(string text, string expected)
    {
        Assert.Null(KeybindFile.Parse(text, out _, out string error));
        Assert.Equal(expected, error);
    }
}
