namespace NOXMFD.Tests;

// ExtensionPageViews is process-wide static state, so every test uses its own cids and page ids.
public sealed class ExtensionPageViewsTests
{
    [Fact]
    public void OpenWhileAnyDisplayShowsThePage()
    {
        ExtensionPageViews.Report("a1", "chat-a1, srs-a1");
        ExtensionPageViews.Report("b1", "chat-a1");
        Assert.True(ExtensionPageViews.IsOpen("srs-a1"));

        ExtensionPageViews.Report("a1", "");
        Assert.False(ExtensionPageViews.IsOpen("srs-a1"));
        Assert.True(ExtensionPageViews.IsOpen("chat-a1"));   // still on display b1

        ExtensionPageViews.Drop("b1");
        Assert.False(ExtensionPageViews.IsOpen("chat-a1"));
    }

    [Fact]
    public void ANewReportReplacesTheDisplaysSet()
    {
        ExtensionPageViews.Report("c2", "one-c2,two-c2");
        ExtensionPageViews.Report("c2", "two-c2");
        Assert.False(ExtensionPageViews.IsOpen("one-c2"));
        Assert.True(ExtensionPageViews.IsOpen("two-c2"));
        ExtensionPageViews.Drop("c2");
    }

    [Fact]
    public void IgnoresEmptyIdsAndCids()
    {
        ExtensionPageViews.Report("", "orphan-d3");
        ExtensionPageViews.Report("d3", " , ,");
        Assert.False(ExtensionPageViews.IsOpen("orphan-d3"));
        Assert.False(ExtensionPageViews.IsOpen(""));
    }
}
