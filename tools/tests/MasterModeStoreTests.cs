using System;
using System.Collections.Generic;
using System.IO;

namespace NOXMFD.Tests
{
    // docs/master-mode.md: the five master modes, their active state and the screen names they refer to.
    public class MasterModeStoreTests : IDisposable
    {
        private readonly string _dir = Path.Combine(Path.GetTempPath(), "noxmfd-mm-" + Guid.NewGuid().ToString("N"));
        private string FilePath => Path.Combine(_dir, "com.roque.NOXMFD.master-modes.json");

        public MasterModeStoreTests()
        {
            Directory.CreateDirectory(_dir);
            MasterModeStore.ConfigDir = _dir;
            MasterModeStore.Load();
        }

        public void Dispose()
        {
            MasterModeStore.ConfigDir = null;
            MasterModeStore.LogWarning = null;
            Directory.Delete(_dir, true);
        }

        private static Dictionary<string, object?> State() =>
            (Dictionary<string, object?>)JsonLite.Parse(MasterModeStore.StateJson)!;
        private static Dictionary<string, object?> Mode(int index) =>
            (Dictionary<string, object?>)((List<object?>)State()["modes"]!)[index - 1]!;
        private static Dictionary<string, object?> Screens(int index) =>
            (Dictionary<string, object?>)Mode(index)["screens"]!;
        private static string Stamp() => (string)State()["stamp"]!;

        [Fact]
        public void A_saved_mode_survives_a_reload_but_the_active_one_does_not()
        {
            Assert.True(MasterModeStore.Save(2, " a / a ", "{\"screens\":{\"left\":\"l_1\",\"SAY \\\"HI\\\"\":\"l_2\"},\"hud\":2,\"tgt\":3,\"combat\":\"aa\"}"));
            Assert.True(MasterModeStore.Activate(2));

            MasterModeStore.Load();

            Assert.Equal(5, ((List<object?>)State()["modes"]!).Count);
            Assert.Equal("A/A", Mode(2)["name"]);
            Assert.Equal(2.0, Mode(2)["hud"]);
            Assert.Equal(3.0, Mode(2)["tgt"]);
            Assert.Equal("aa", Mode(2)["combat"]);
            Assert.Equal("l_1", Screens(2)["LEFT"]);          // screen names are upper-cased
            Assert.Equal("l_2", Screens(2)["SAY\"HI\""]);
            Assert.Equal("", Mode(1)["name"]);
            Assert.Equal(0.0, State()["active"]);
            Assert.Null(MasterModeStore.Active);
        }

        [Fact]
        public void A_cut_off_file_keeps_what_can_be_read()
        {
            File.WriteAllText(FilePath, "{\"modes\":[{\"name\":\"X\",\"hud\":2},{\"name\":");
            MasterModeStore.Load();
            Assert.Equal("X", Mode(1)["name"]);
            Assert.Equal(2.0, Mode(1)["hud"]);
            Assert.Equal("", Mode(2)["name"]);
        }

        [Fact]
        public void An_unreadable_file_starts_empty_and_says_so()
        {
            string? warned = null;
            MasterModeStore.LogWarning = m => warned = m;
            File.WriteAllText(FilePath, "not json");
            MasterModeStore.Load();
            Assert.Equal("", Mode(1)["name"]);
            Assert.NotNull(warned);
        }

        [Fact]
        public void Out_of_range_parts_read_as_leave_as_is()
        {
            Assert.True(MasterModeStore.Save(1, "X", "{\"screens\":{\"A\":5,\"\":\"l_1\",\"B\":\"\"},\"hud\":6,\"tgt\":1.5,\"combat\":\"nuke\"}"));
            Assert.Empty(Screens(1));
            Assert.Equal(0.0, Mode(1)["hud"]);
            Assert.Equal(0.0, Mode(1)["tgt"]);
            Assert.Equal("", Mode(1)["combat"]);
        }

        [Theory]
        [InlineData(0, "X", "{}")]
        [InlineData(6, "X", "{}")]
        [InlineData(1, "  ", "{}")]
        [InlineData(1, "X", "")]
        [InlineData(1, "X", "[]")]
        public void Bad_saves_are_refused(int index, string name, string data) =>
            Assert.False(MasterModeStore.Save(index, name, data));

        [Fact]
        public void Every_press_gets_a_new_stamp_and_an_edit_keeps_it()
        {
            Assert.False(MasterModeStore.Activate(1));        // empty slot
            Assert.Equal("", Stamp());
            MasterModeStore.Save(1, "X", "{}");
            Assert.True(MasterModeStore.Activate(1));
            string first = Stamp();
            MasterModeStore.Save(1, "Y", "{}");
            Assert.Equal(first, Stamp());
            Assert.True(MasterModeStore.Activate(1));
            Assert.NotEqual(first, Stamp());
        }

        [Fact]
        public void Clearing_the_active_mode_leaves_none_active()
        {
            MasterModeStore.Save(1, "X", "{}");
            MasterModeStore.Activate(1);
            Assert.True(MasterModeStore.Clear(1));
            Assert.Equal(0.0, State()["active"]);
            Assert.False(MasterModeStore.Clear(1));
        }

        [Fact]
        public void Names_are_upper_cased_cut_and_keep_no_spaces_control_characters_or_emoji()
        {
            Assert.Equal("LEFT", MasterModeStore.CleanScreenName(" le\nft "));
            Assert.Equal("ABCDEFGHIJKL", MasterModeStore.CleanScreenName("abcdefghijklmnop"));
            Assert.Equal("ABCD", MasterModeStore.CleanScreenName("a b\u00a0c\u200bd\ud83d\ude00"));
            Assert.Equal("A/A-#1_Ñ+É", MasterModeStore.CleanScreenName("a/a-#1_ñ+é"));
            Assert.Equal("", MasterModeStore.CleanScreenName(null));
        }

        [Fact]
        public void An_automatic_name_skips_connected_screens_and_names_a_mode_uses()
        {
            Assert.Equal("MFD-1", MasterModeStore.NextScreenName(new string[0]));
            MasterModeStore.Save(1, "X", "{\"screens\":{\"MFD-2\":\"l_1\"}}");
            Assert.Equal("MFD-3", MasterModeStore.NextScreenName(new[] { "MFD-1", "LEFT" }));
        }

        [Fact]
        public void A_rename_moves_the_screen_in_every_mode_unless_it_already_lists_the_new_name()
        {
            MasterModeStore.Save(1, "X", "{\"screens\":{\"MFD-1\":\"l_1\"}}");
            MasterModeStore.Save(2, "Y", "{\"screens\":{\"MFD-1\":\"l_2\",\"LEFT\":\"l_3\"}}");

            Assert.True(MasterModeStore.RenameScreen("MFD-1", "left"));

            Assert.Equal("l_1", Screens(1)["LEFT"]);
            Assert.False(Screens(1).ContainsKey("MFD-1"));
            Assert.Equal("l_3", Screens(2)["LEFT"]);
            Assert.Equal("l_2", Screens(2)["MFD-1"]);
            Assert.False(MasterModeStore.RenameScreen("LEFT", "LEFT"));
        }
    }
}
