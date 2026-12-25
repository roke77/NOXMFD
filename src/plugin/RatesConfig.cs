using BepInEx.Configuration;
using UnityEngine;

namespace NOXMFD
{
    // Live-adjustable refresh rates: FastHz (MAP CFG page) drives TelemetryReader.FastInterval
    // (own-ship, weapons, RWR/MW, TGT, BDF/PAL); ContactHz (MAP CFG page's own CONTACTS slider)
    // drives TelemetryReader.ContactInterval (MAP/RDR/HSD contact + pitbull snapshots, split off
    // FastHz — docs/performance.md item #4); the TGP settings drive TgpFeed. Persisted and hidden
    // from the F1 menu, setting any of them writes directly into the reader's/feed's own field, live.
    // Also MAP CFG's display settings (pilot names, callsign colours, contact icons), which
    // TelemetryReader copies into every frame.
    internal static class RatesConfig
    {
        private sealed class ConfigurationManagerAttributes { public bool? Browsable; }
        private static readonly ConfigurationManagerAttributes Hidden =
            new ConfigurationManagerAttributes { Browsable = false };

        private const float MinHz = 1f;
        private const float MaxHz = 30f;
        // TGP's own ceiling, separate from MaxHz — raised for perf experimentation (docs/
        // performance.md already documents heavy drop rates above 15 Hz at 30; this just lets
        // that same measurement be taken up to 60 without also raising FastHz's cap).
        private const float TgpMaxHz = 60f;

        private static ConfigEntry<float>?  _fastHz;
        private static ConfigEntry<float>?  _contactHz;
        private static ConfigEntry<float>?  _tgpHz;
        private static ConfigEntry<string>? _tgpQuality;
        private static ConfigEntry<string>? _tgpJpegQuality;
        private static ConfigEntry<bool>?   _tgpSuppressNative;
        private static ConfigEntry<bool>?   _mapShowPlayerNames;
        private static ConfigEntry<bool>?   _mapCallsignColors;
        private static ConfigEntry<int>?    _mapContactOpacity;
        private static ConfigEntry<string>? _mapFilteredContacts;
        private static ConfigEntry<bool>?   _mapBlendOverlaps;

        public static float FastHz    => _fastHz?.Value    ?? 10f;
        public static float ContactHz => _contactHz?.Value ?? 4f;
        public static float TgpHz     => _tgpHz?.Value      ?? 15f;
        public static string TgpResolutionName =>
            TgpFeedSettings.NormalizeResolutionName(_tgpQuality?.Value);
        public static string TgpJpegQualityName =>
            TgpFeedSettings.NormalizeJpegQualityName(_tgpJpegQuality?.Value);
        public static string TgpLegacyQualityName =>
            TgpFeedSettings.LegacyQualityName(TgpFeedSettings.ParseResolution(TgpResolutionName));
        public static bool TgpSuppressNative => _tgpSuppressNative?.Value ?? false;
        public static bool MapShowPlayerNames => _mapShowPlayerNames?.Value ?? false;
        public static bool MapCallsignColors => _mapCallsignColors?.Value ?? true;
        public static int MapContactOpacity => ClampOpacity(_mapContactOpacity?.Value ?? 100);
        public static string MapFilteredContacts => NormalizeFilteredContacts(_mapFilteredContacts?.Value);
        public static bool MapBlendOverlaps => _mapBlendOverlaps?.Value ?? false;

        // Never below 50 %: a contact the player can't see is a contact they don't know about.
        private static int ClampOpacity(int percent) => Mathf.Clamp(percent, 50, 100);

        private static string NormalizeFilteredContacts(string? name) =>
            name == "dark" || name == "bright" ? name : "game";

        public static void SetFastHz(float hz)
        {
            hz = Mathf.Clamp(hz, MinHz, MaxHz);
            if (_fastHz != null) _fastHz.Value = hz;
            TelemetryReader.FastInterval = 1f / hz;
        }

        public static void SetContactHz(float hz)
        {
            hz = Mathf.Clamp(hz, MinHz, MaxHz);
            if (_contactHz != null) _contactHz.Value = hz;
            TelemetryReader.ContactInterval = 1f / hz;
        }

        public static void SetTgpHz(float hz)
        {
            hz = Mathf.Clamp(hz, MinHz, TgpMaxHz);
            if (_tgpHz != null) _tgpHz.Value = hz;
            TgpFeed.Interval = 1f / hz;
        }

        public static void SetTgpResolution(string name)
        {
            string normalized = TgpFeedSettings.NormalizeResolutionName(name);
            if (_tgpQuality != null) _tgpQuality.Value = normalized;
            TgpFeed.SetResolution(TgpFeedSettings.ParseResolution(normalized));
        }

        public static void SetTgpJpegQuality(string name)
        {
            string normalized = TgpFeedSettings.NormalizeJpegQualityName(name);
            if (_tgpJpegQuality != null) _tgpJpegQuality.Value = normalized;
            TgpFeed.SetJpegQuality(TgpFeedSettings.ParseJpegQuality(normalized));
        }

        public static void SetTgpSuppressNative(bool on)
        {
            if (_tgpSuppressNative != null) _tgpSuppressNative.Value = on;
            TgpFeed.SuppressNativeDisplay = on;
            Plugin.Log?.LogInfo($"[NOXMFD] TGP cockpit feed hide = {on}.");
        }

        public static void SetMapShowPlayerNames(bool on)
        {
            if (_mapShowPlayerNames != null) _mapShowPlayerNames.Value = on;
        }

        public static void SetMapCallsignColors(bool on)
        {
            if (_mapCallsignColors != null) _mapCallsignColors.Value = on;
        }

        public static void SetMapContactOpacity(int percent)
        {
            if (_mapContactOpacity != null) _mapContactOpacity.Value = ClampOpacity(percent);
        }

        public static void SetMapFilteredContacts(string? name)
        {
            if (_mapFilteredContacts != null) _mapFilteredContacts.Value = NormalizeFilteredContacts(name);
        }

        public static void SetMapBlendOverlaps(bool on)
        {
            if (_mapBlendOverlaps != null) _mapBlendOverlaps.Value = on;
        }

        // Applies the persisted (or default) Hz to the reader/feed immediately on bind.
        public static void Bind(ConfigFile config)
        {
            const string section = "Refresh Rates";
            _fastHz = config.Bind(section, "FastHz", 10f,
                new ConfigDescription("Main telemetry tick (own-ship, weapons, RWR/MW, TGT, BDF/PAL). 1-30 Hz.", null, Hidden));
            _contactHz = config.Bind(section, "ContactHz", 4f,
                new ConfigDescription("MAP/RDR/HSD contact + pitbull refresh rate. 1-30 Hz.", null, Hidden));
            _tgpHz = config.Bind(section, "TgpHz", 15f,
                new ConfigDescription("TGP camera feed capture rate. 1-60 Hz.", null, Hidden));
            _tgpQuality = config.Bind(section, "TgpQuality", "native",
                new ConfigDescription("TGP feed resolution: native, mid, or high. The key name is retained for compatibility.", null, Hidden));
            _tgpJpegQuality = config.Bind(section, "TgpJpegQuality", "mid",
                new ConfigDescription("TGP JPEG quality: low, mid, or high.", null, Hidden));
            _tgpSuppressNative = config.Bind(section, "TgpSuppressNative", false,
                new ConfigDescription("When the TGP feed is active, hide the native in-cockpit TGP overlay so the normal cockpit display remains visible.", null, Hidden));
            _mapShowPlayerNames = config.Bind(section, "MapShowPlayerNames", false,
                new ConfigDescription("Show a pilot name label above player-controlled aircraft on MAP.", null, Hidden));
            _mapCallsignColors = config.Bind(section, "MapCallsignColors", true,
                new ConfigDescription("Color aircraft on MAP whose pilots share your callsign (flight) or callsign name (package).", null, Hidden));
            _mapContactOpacity = config.Bind(section, "MapContactOpacity", 100,
                new ConfigDescription("Opacity of contact icons on MAP, in percent. 50-100.", null, Hidden));
            _mapFilteredContacts = config.Bind(section, "MapFilteredContacts", "game",
                new ConfigDescription("How MAP marks contacts the TGT filters leave out: dark, game (like the in-game map), or bright.", null, Hidden));
            _mapBlendOverlaps = config.Bind(section, "MapBlendOverlaps", false,
                new ConfigDescription("Add the colors of overlapping contact icons on MAP instead of the top one covering the rest.", null, Hidden));

            SetFastHz(_fastHz.Value);
            SetContactHz(_contactHz.Value);
            SetTgpHz(_tgpHz.Value);
            SetTgpResolution(_tgpQuality.Value);
            SetTgpJpegQuality(_tgpJpegQuality.Value);
            SetTgpSuppressNative(_tgpSuppressNative.Value);
            SetMapShowPlayerNames(_mapShowPlayerNames.Value);
        }
    }
}
