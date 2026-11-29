using System.Collections.Generic;

namespace NOXMFD.Tests;

public sealed class KeybindFileTests
{
    private static KeyValuePair<string, KeybindFile.Entry> Row(string id, KeybindFile.Entry e) => new(id, e);

    [Fact]
    public void Build_ThenParse_RoundTripsEverySourceAndOmitsUnsetOnes()
    {
        string json = KeybindFile.Build(new[]
        {
            Row("flares", new KeybindFile.Entry { Key = "LeftAlt+F", Joy = 3, JoyNum = 2, JoyDev = "g-1|VPC \"Stick\"" }),
            Row("cursor-axis-h", new KeybindFile.Entry { Axis = 1, AxisNum = 1, AxisDev = "|Throttle", Invert = true }),
            Row("gear-up", new KeybindFile.Entry()),
        });
        Assert.DoesNotContain("\"gear-up\": {\"", json);   // an unset bind is an empty object

        var file = KeybindFile.Parse(json, out string error);
        Assert.NotNull(file);
        Assert.Equal("", error);
        Assert.Equal(3, file!.Count);
        var f = file["flares"];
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
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":2,\"binds\":{}}", "unsupported version")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1}", "no binds")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":\"3\"}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":-2}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":{\"joy\":1.5}}}", "bad entry 'flares'")]
    [InlineData("{\"format\":\"noxmfd-keybinds\",\"version\":1,\"binds\":{\"flares\":\"F\"}}", "bad entry 'flares'")]
    public void Parse_RefusesWrongFiles(string text, string expected)
    {
        Assert.Null(KeybindFile.Parse(text, out string error));
        Assert.Equal(expected, error);
    }
}
