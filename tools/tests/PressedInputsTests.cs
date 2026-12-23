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
        public void AnAxisCountsAsPressedWhenItMovesAndNotWhereItRests()
        {
            PressedInputs.ForgetAxes();
            // A throttle parked at 0.8 can read 0 in the first frames.
            foreach (float v in new[] { 0f, 0.8f, 0.8f })
            {
                Assert.False(PressedInputs.AxisMoved(7, 2, v));
                PressedInputs.Publish(0, false);
            }
            Assert.False(PressedInputs.AxisMoved(7, 2, 0.83f));   // jitter
            Assert.True(PressedInputs.AxisMoved(7, 2, 0.7f));
            Assert.False(PressedInputs.AxisMoved(7, 2, 0.7f));
            Assert.True(PressedInputs.AxisMoved(7, 2, 0.64f));    // still moving
            Assert.False(PressedInputs.AxisMoved(8, 2, 0.1f));    // another stick, seen for the first time

            PressedInputs.ForgetAxes();
            Assert.False(PressedInputs.AxisMoved(7, 2, -1f));     // moved while nobody watched
        }
    }
}
