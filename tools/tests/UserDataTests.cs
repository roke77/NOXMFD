using System;
using System.IO;

namespace NOXMFD.Tests;

public sealed class UserDataTests
{
    [Fact]
    public void MigrateFrom_MovesPlayerFilesKeepsExistingAndIgnoresTheDll()
    {
        string root = Path.Combine(Path.GetTempPath(), "noxmfd-userdata-" + Guid.NewGuid().ToString("N"));
        string legacy = Path.Combine(root, "plugins", "NOXMFD");
        string nested = Path.Combine(legacy, "NOXMFD");
        string target = Path.Combine(root, "config", "NOXMFD");
        string prevDir = UserData.Dir;
        try
        {
            Write(Path.Combine(legacy, "callsigns.txt"), "VIPER");
            Write(Path.Combine(legacy, "kneeboard", "a.png"), "a");
            Write(Path.Combine(legacy, "themes", "x.json"), "old");
            Write(Path.Combine(nested, "NOXMFD.dll"), "dll");
            Write(Path.Combine(nested, "kneeboard", "b.png"), "b");
            Write(Path.Combine(target, "themes", "x.json"), "new");
            string plugins = Path.Combine(root, "plugins");
            Write(Path.Combine(plugins, "themes", "other-mod.json"), "theirs");
            UserData.Dir = target;
            UserData.ForeignDir = plugins;

            UserData.MigrateFrom(legacy, nested, legacy, plugins);
            UserData.MigrateFrom(legacy, nested); // second run: nothing left to do, nothing breaks

            Assert.Equal("VIPER", File.ReadAllText(Path.Combine(target, "callsigns.txt")));
            Assert.True(File.Exists(Path.Combine(target, "kneeboard", "a.png")));
            Assert.True(File.Exists(Path.Combine(target, "kneeboard", "b.png")));
            Assert.Equal("new", File.ReadAllText(Path.Combine(target, "themes", "x.json")));
            Assert.Equal("old", File.ReadAllText(Path.Combine(legacy, "themes", "x.json")));
            Assert.False(File.Exists(Path.Combine(legacy, "callsigns.txt")));
            Assert.False(Directory.Exists(Path.Combine(legacy, "kneeboard")));
            Assert.True(File.Exists(Path.Combine(nested, "NOXMFD.dll")));
            Assert.False(File.Exists(Path.Combine(target, "NOXMFD.dll")));
            Assert.True(File.Exists(Path.Combine(plugins, "themes", "other-mod.json")));
        }
        finally
        {
            UserData.Dir = prevDir;
            UserData.ForeignDir = null;
            try { Directory.Delete(root, true); } catch (IOException) { }
        }
    }

    private static void Write(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
    }
}
