using Xunit;

namespace NOXMFD.Tests
{
    public class PressedInputsTests
    {
        [Fact]
        public void OnlyRecentPressesAreServedAndOnlyWhileAPageAsks()
        {
            long t = 1_000_000;
            Assert.False(PressedInputs.Watched(t));
            Assert.Equal(PressedInputs.Unknown, PressedInputs.Ask(t));
            Assert.True(PressedInputs.Watched(t));
            PressedInputs.Publish(t, false);
            Assert.Equal("{\"on\":[]}", PressedInputs.Ask(t));

            PressedInputs.Down("d1:B5", t);
            PressedInputs.Publish(t, false);
            Assert.Equal("{\"on\":[\"d1:B5\"]}", PressedInputs.Ask(t));

            // Released at once, it stays long enough for the page's next question.
            PressedInputs.Down("key:LeftAlt+G", t + 200);
            PressedInputs.Publish(t + 200, false);
            Assert.Equal("{\"on\":[\"d1:B5\",\"key:LeftAlt+G\"]}", PressedInputs.Ask(t + 200));
            PressedInputs.Publish(t + PressedInputs.ShowMs, true);
            Assert.Equal("{\"on\":[\"key:LeftAlt+G\"],\"deaf\":true}", PressedInputs.Ask(t + PressedInputs.ShowMs));

            // Nothing left over from before a pause.
            Assert.False(PressedInputs.Watched(t + 5000));
            Assert.Equal(PressedInputs.Unknown, PressedInputs.Ask(t + 5000));
            PressedInputs.Publish(t + 5000, false);
            Assert.Equal("{\"on\":[]}", PressedInputs.Ask(t + 5000));
        }
    }
}
