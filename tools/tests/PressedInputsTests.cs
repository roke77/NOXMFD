using Xunit;

namespace NOXMFD.Tests
{
    public class PressedInputsTests
    {
        [Fact]
        public void EachPressIsServedForAWhileWithItsOwnNumber()
        {
            long t = 1_000_000;
            Assert.False(PressedInputs.Watched(t));
            Assert.Equal("{\"seq\":0,\"on\":{}}", PressedInputs.Ask(t));
            Assert.True(PressedInputs.Watched(t));

            PressedInputs.Press("d1:B5", t);
            PressedInputs.Publish(t, false);
            Assert.Equal("{\"seq\":1,\"on\":{\"d1:B5\":1}}", PressedInputs.Ask(t));

            // The same button again is a new press.
            PressedInputs.Press("key:LeftAlt+G", t + 200);
            PressedInputs.Press("d1:B5", t + 300);
            PressedInputs.Publish(t + 300, false);
            Assert.Equal("{\"seq\":3,\"on\":{\"d1:B5\":3,\"key:LeftAlt+G\":2}}", PressedInputs.Ask(t + 300));

            PressedInputs.Publish(t + 200 + PressedInputs.KeepMs, true);
            Assert.Equal("{\"seq\":3,\"on\":{\"d1:B5\":3},\"deaf\":true}", PressedInputs.Ask(t + 1200));
            Assert.False(PressedInputs.Watched(t + 5000));
        }

        [Fact]
        public void AnAxisPressCarriesItsValue()
        {
            long t = 3_000_000;
            PressedInputs.Publish(t, false);   // drops what other tests left
            PressedInputs.Press("d1:A3", t, -0.4249f);
            PressedInputs.Press("d1:B5", t);
            PressedInputs.Press("d2:A0", t, 1f);
            PressedInputs.Publish(t, true);
            Assert.EndsWith("},\"ax\":{\"d1:A3\":-0.42,\"d2:A0\":1},\"deaf\":true}", PressedInputs.Ask(t));
        }

        [Fact]
        public void AnAxisCountsAsPressedWhenItMovesAndNotWhereItRests()
        {
            long t = 2_000_000;
            PressedInputs.ForgetAxes();
            // A throttle parked at 0.8 can read 0 in the first frames.
            foreach (float v in new[] { 0f, 0.8f, 0.8f })
            {
                Assert.False(PressedInputs.AxisMoved(7, 2, v, t));
                PressedInputs.Publish(t, false);
            }
            Assert.False(PressedInputs.AxisMoved(7, 2, 0.83f, t));   // jitter
            Assert.True(PressedInputs.AxisMoved(7, 2, 0.7f, t));
            Assert.False(PressedInputs.AxisMoved(7, 2, 0.7f, t));
            Assert.True(PressedInputs.AxisMoved(7, 2, 0.68f, t + 500));   // still on its way
            Assert.False(PressedInputs.AxisMoved(7, 2, 0.66f, t + PressedInputs.KeepMs));   // jitter again
            Assert.False(PressedInputs.AxisMoved(8, 2, 0.1f, t));    // another stick, seen for the first time

            PressedInputs.ForgetAxes();
            Assert.False(PressedInputs.AxisMoved(7, 2, -1f, t));     // moved while nobody watched
        }
    }
}
