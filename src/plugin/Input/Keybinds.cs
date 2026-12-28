using BepInEx.Configuration;
using Rewired;
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using UnityEngine;

namespace NOXMFD
{
    // The plugin's gameplay keybinds — cockpit functionality the game has no native bind for. Each bind
    // pairs a keyboard/mouse key with an optional Rewired joystick/HOTAS button per device, both from
    // the input layer the game uses (InputLayerStore); the bind fires if ANY source is active.
    // Default unbound so they never clash with a stock bind.
    //
    // Binds live in a REGISTRY (_binds): one BindDef row per functionality carrying its current sources,
    // held/edge mode, and the drive action. Poll() iterates it, and the /keybinds page serializes it —
    // adding a keybind is adding one Def() call in Bind(). The F1 (ConfigurationManager) menu is NOT the
    // keybind UI: every entry is tagged Browsable=false, and the /keybinds web page is where binds are
    // set (keyboard captured in the browser, joystick captured here via ArmJoyCapture).
    //
    // Countermeasure keys — each SELECTS its countermeasure and DEPLOYS it in one press, pinned to a
    // fixed CM instead of whatever is currently cycled in (HELD-driven):
    //   * Flares  — a tap pops one set; holding pops repeatedly (FlareEjector rate-limits itself).
    //   * Radar jammer — HOLD to jam. RadarJammer.Fire() only jams ~0.1s before auto-disabling; the
    //     game re-fires it every physics step while the trigger is held, so a single tap is a brief blip.
    //   Both drive the game's networked trigger, Aircraft.Countermeasures(active, index): it sets the
    //   countermeasureTrigger SyncVar on the server (CmdCountermeasures from a client), and every
    //   peer's FixedUpdate deploys while it's on — so the deploy replicates for a non-host too. The
    //   stock input loop (PilotPlayerState) calls Countermeasures(false) every frame its own button
    //   isn't held while the trigger is on; HarmonyPatches skips that call while one of these keys
    //   holds the trigger (HoldsCountermeasure).
    //
    // Gear up / gear down keys — dedicated raise/lower (the stock bind is a single toggle), EDGE-driven
    // (one action per press). Each mirrors the stock gear logic (PilotPlayerState): act only on a fully
    // locked gear and only while airborne (radarAlt > 0.2, the game's anti-ground-collapse guard), via
    // the canonical Aircraft.SetGear(bool) — which is network-correct (it sends the ServerRpc), and gear
    // is edge-driven so there's no per-frame stomp to fight. A gear mid-transition matches neither locked
    // state, so the key no-ops; pressing GearUp when already up (or GearDown when already down) no-ops too.
    //
    // Polled once per frame from MissionLifecycle.Update (the persistent host, so the joystick-button
    // capture works at the main menu before a mission exists) — input is only valid on the main thread.
    //
    // Joystick/HOTAS support: Nuclear Option drives input through Rewired, which owns the joystick, so
    // joystick buttons are invisible to the Unity legacy Input that KeyboardShortcut polls — and a
    // browser Gamepad API button number doesn't line up with Rewired's own button index anyway (XInput,
    // for one, is offset). So a HOTAS button is configured as an explicit Rewired button INDEX read
    // straight from Rewired, captured live plugin-side (ArmJoyCapture → next button pressed wins), while
    // the keyboard/mouse key stays a KeyboardShortcut. Joystick buttons and axes are kept per device
    // in InputLayerStore, not here: BindDef.Live is the list of sources that fire a bind on the
    // devices connected now.
    internal static class Keybinds
    {
        private static long _configVersion;
        internal static long ConfigVersion => Interlocked.Read(ref _configVersion);
        private static void ConfigChanged() => Interlocked.Increment(ref _configVersion);

        private const byte Flare  = 1;   // same category mapping as TelemetryReader.GetSelectedCmCategory
        private const byte Jammer = 2;

        // One functionality row: its current sources, how it's driven, and what it does.
        // Label/Description are the user-facing strings the /keybinds page renders.
        internal sealed class BindDef
        {
            public string Id = string.Empty;                   // stable id for the web API ("flares", "gear-up", ...)
            public string Section = string.Empty;              // grouping header on the page (and .cfg section)
            public string Label = string.Empty;                // row name on the page
            public string Description = string.Empty;          // row tooltip on the page
            public bool Edge;                                  // true = fire once per press; false = fire every frame held
            // Exactly one of these is set for a digital (HasKey) bind. Drive needs a live
            // aircraft and is skipped without one; DriveFree runs regardless, for binds that act on the
            // mod rather than on the aeroplane (SOI) and so must work at the main menu, where there is
            // no aircraft at all. Both are null for an axis-only bind (docs/map-cursor.md) — it has no
            // digital press to dispatch; Poll() reads its live value via ReadAxis(bind) instead,
            // used inline rather than stored on the bind the way ActiveNow is for a digital one.
            public Action<Aircraft>? Drive;
            public Action? DriveFree;
            public bool HasKey => CfgKey != null;              // takes a keyboard key (false for an axis-only bind)
            public bool HasJoy;                                // takes a joystick button (false for a key-only bind)
            public bool HasAxis;                               // takes an axis instead (docs/map-cursor.md)
            // What fires it now, set by LayersChanged from the layer the game uses, main thread only: its
            // key, and its buttons or axes across every connected device.
            public KeyboardShortcut Key = KeyboardShortcut.Empty;
            public IReadOnlyList<LiveBind> Live = Array.Empty<LiveBind>();
            // What the .cfg holds. Read by CfgBinds to make the DEFAULT layer and never written, so a
            // version without input layers still finds its own setup.
            public ConfigEntry<KeyboardShortcut>? CfgKey;
            public ConfigEntry<int>? CfgIndex, CfgNumber;      // button or axis index (-1 = off), joystick number (0 = any)
            public ConfigEntry<string>? CfgDevice;             // DeviceId.Parse form, "" = not recorded
            public ConfigEntry<bool>? CfgInvert;               // axis only
            public bool  ActiveNow;                            // per-frame scratch (digital), valid only inside Poll()
            // Tap/hold binds only (see PollTapHold): when ActiveNow went true, -1 while not pressed.
            public float PressStartTime = -1f;
            public bool  HoldFired;                            // whether the hold action already fired this press
        }

        private static readonly List<BindDef> _binds = new List<BindDef>();
        internal static IReadOnlyList<BindDef> Binds => _binds;   // for the /keybinds page JSON

        private static BindDef? FindBind(string id) => _binds.Find(b => b.Id == id);

        // The bind whose joystick entry is currently armed for capture (via ArmJoyCapture), or null.
        // While non-null, the next joystick button pressed is written into it (see CaptureJoyButton).
        // Mutually exclusive with _capturingAxis — arming one disarms the other, matching the page's
        // one-row-at-a-time capture UX.
        private static BindDef? _capturing;
        private static BindDef? _capturingAxis;
        // A third armed state that belongs to no bind: the KEY page's "search by key press" asks which
        // joystick button is pressed next so it can filter the list to it. The press is published as
        // LastPress instead of being written into a bind. Mutually exclusive with the other two.
        internal const string SearchProbeId = "__search__";
        private static bool _searchProbe;
        private static bool CaptureArmed => _capturing != null || _capturingAxis != null || _searchProbe;
        // What the armed capture is for: the layer it writes to ("" = the game's), and the one device it
        // listens to ("" = any), by the id a command names it with.
        private static string _captureLayer = string.Empty, _captureDevice = string.Empty;
        internal static string CapturingDevice => CaptureArmed ? _captureDevice : string.Empty;
        internal static string? CapturingId   => _searchProbe ? SearchProbeId : (_capturing ?? _capturingAxis)?.Id;
        internal static string? CapturingKind => _searchProbe || _capturing != null ? "joy" : (_capturingAxis != null ? "axis" : null);
        private static int _pressSeq;
        private static string _pressLabel = string.Empty;
        private static string[] _pressBinds = Array.Empty<string>();

        // An assignment the KEY page asked to be checked (command `on` flag) that clashes with another
        // bind: held here, unapplied, until the page answers keep / replace / cancel (ResolveConflict).
        // Layout Preset clashes never get here — those are refused outright (KeybindConflict.Find).
        internal sealed class PendingConflict
        {
            public string Layer = "", BindId = "", BindLabel = "", Kind = "", KeyName = "", Device = "";
            public int Button, Joy;       // Joy: 0-based position in Rewired's list
            public string ButtonLabel = "";
            public List<BindDef> With = new List<BindDef>();
            public long CreatedMs = NowMs();
        }
        private static PendingConflict? _conflict;
        // A clash nobody answered (the page was closed) stops being offered after a while, so it can't
        // greet the next visit to the page with a question about a press from long ago.
        private const long ConflictTtlMs = 120_000;
        private static long NowMs() => System.Diagnostics.Stopwatch.GetTimestamp() * 1000 / System.Diagnostics.Stopwatch.Frequency;   // thread-safe, unlike Time.*
        private static bool Live(PendingConflict? c) => c != null && NowMs() - c.CreatedMs < ConflictTtlMs;
        internal static PendingConflict? Conflict => Live(_conflict) ? _conflict : null;

        // Holds the assignment as a pending clash when another bind already uses it; true if held.
        private static bool HoldConflict(BindDef b, string kind, Func<BindDef, bool> uses, PendingConflict c)
        {
            foreach (int i in KeybindConflict.FindAll(_binds.Count, _binds.IndexOf(b), n => uses(_binds[n])))
                c.With.Add(_binds[i]);
            if (c.With.Count == 0) return false;
            c.BindId = b.Id; c.BindLabel = b.Label; c.Kind = kind;
            _conflict = c;
            ConfigChanged();
            return true;
        }
        private static bool _captureAsk;   // whether the armed joystick capture should prompt on a clash
        // The last button the search probe saw, as the page shows it, and the binds it fires. seq bumps
        // per press so the same button pressed twice still reads as new.
        internal static (int Seq, string Label, string[] Binds) LastPress => (_pressSeq, _pressLabel, _pressBinds);

        // The four MAP cursor direction binds, kept by reference so Poll() can read their ActiveNow
        // directly and fold them into one cursor vector (see the MAP Keybinds comment in Bind()).
        private static BindDef? _cursorUp, _cursorDown, _cursorLeft, _cursorRight, _cursorSelect, _cursorDeselect;
        // The two MAP cursor axis binds (docs/map-cursor.md) — analog alternative to the four keys
        // above; a deflected axis overrides its keys for that component (Poll()).
        private static BindDef? _cursorAxisH, _cursorAxisV;
        private static BindDef? _gunTrigger, _weaponRelease, _weaponReleaseSingle, _jammerPod;

        // PAD Cursor zoom (docs/tgp-manual-control.md's PAD Cursor consolidation plan) — one bind
        // pair covers both the manual TGP camera's zoom and every other display's MAP-style zoom,
        // so a HOTAS needs only one zoom control bound to reach either target. Poll() reads them
        // directly and routes them one of two ways depending on current SOI (see the cursor comment
        // above): held, every frame, into the manual TGP camera while it holds SOI; edge-triggered,
        // into TelemetryServer.MapAction("zoom-in"/"zoom-out") for any other focused display.
        // _prevCursorZoomIn/Out remember last frame's held state so the edge can be detected
        // manually, since these binds themselves are edge:false (their DriveFree is a no-op;
        // Poll() drives both behaviors directly).
        private static BindDef? _cursorZoomIn, _cursorZoomOut;
        private static bool _prevCursorZoomIn, _prevCursorZoomOut;
        // A calibrated physical axis (e.g. a HOTAS slider) driving zoom as an absolute position —
        // different shape from Cursor Axis H/V above, which only overrides its two keys when
        // deflected: this one applies only when moved, so Zoom In/Out can still work between axis
        // moves. Camera-only: MAP/TGT/RDR/WPT/HUD have no absolute-zoom concept to drive.
        private static BindDef? _cursorZoomAxis;

        // Combat-mode tap/hold binds (docs/radar-master-arms.md, issue #32) — see PollTapHold. Kept by
        // reference, same reasoning as the cursor binds above: Poll() drives their real behavior
        // directly rather than through the generic Drive/DriveFree per-frame dispatch.
        private static BindDef? _combatModeAa, _combatModeAg;

        // Previous Waypoint / Steer Point (W-) tap/hold, same reasoning as the pair above: tap steps
        // back one waypoint (or steer point), hold jumps the active route straight back to its first
        // waypoint — a no-op with no active route, same as every other route mutator.
        private static BindDef? _mapWaypointPrev;

        // "Keep reading the stick while the game is unfocused" (see the .cfg description). Applied
        // live by ApplyBackgroundInput; the _bg* fields remember what to put back if it's turned off.
        private static ConfigEntry<bool>? _bgInput;
        private static bool _bgApplied, _bgPrevRun, _bgPrevIgnore;
        // MuteBackgroundKeyboard's state: whether the Rewired keyboard is currently muted by us, and
        // the enabled value to put back on refocus.
        private static bool _kbMuted, _kbPrevEnabled;

        // Called once from Plugin.Awake. Section/key names are the .cfg identity — existing user configs
        // carry over. Descriptions surface as row tooltips on the /keybinds page.
        public static void Bind(ConfigFile config)
        {
            const string cm   = "Countermeasure Keybinds";
            const string gear = "Landing Gear Keybinds";

            Def(config, "flares", cm, "DispenseFlares", "Flares", edge: false,
                "Deploy flares. Tap for one set, hold to keep going.",
                ac => HoldCountermeasure(Flare, 0f));
            Def(config, "jammer", cm, "ActivateRadarJammer", "Jammer", edge: false,
                "Activate the radar jammer. Hold to jam.",
                ac => HoldCountermeasure(Jammer, 0f));
            // A weapon-mounted ECM pod (e.g. the Medusa's Radar Jamming Pod) — a WeaponStation, not the
            // countermeasureManager-driven RadarJammer above, so it goes through WeaponSelectors like the
            // gun/missile/bomb binds below (two-stage switch-then-fire), but sits here with the other
            // countermeasure-flavoured binds since there's exactly one soft selection and no cycle key
            // (see WeaponSelectors.cs).
            _jammerPod = Def(config, "jammer-pod", cm, "ActivateJammerPod", "Jamming Pod", edge: false,
                "Activate the jamming pod. Hold to keep jamming.",
                WeaponSelectors.FireJammerPod);

            // Weapon soft-selector binds — see WeaponSelectors.cs for the model (two background
            // selections: one gun, one missile-or-bomb; cycle keys move them, fire keys commit them).
            const string wpn = "Weapon Keybinds";
            Def(config, "cycle-guns", wpn, "CycleGuns", "Cycle Guns", edge: true,
                "Select a gun.",
                WeaponSelectors.CycleGun);
            Def(config, "cycle-missiles", wpn, "CycleMissiles", "Cycle Missiles", edge: true,
                "Select a missile or rocket.",
                WeaponSelectors.CycleMissile);
            Def(config, "cycle-bombs", wpn, "CycleBombs", "Cycle Bombs", edge: true,
                "Select a bomb.",
                WeaponSelectors.CycleBomb);
            Def(config, "cycle-cargo", wpn, "CycleCargo", "Cycle Cargo", edge: true,
                "Select cargo, troops or the sling hook.",
                WeaponSelectors.CycleCargo);
            Def(config, "deploy-cargo", wpn, "DeployCargo", "Deploy Cargo", edge: true,
                "Drop one cargo item, deploy troops, or work the sling hook. One action per press.",
                WeaponSelectors.DeployCargo);
            Def(config, "cycle-jato", wpn, "CycleJato", "Cycle JATO", edge: true,
                "Select JATO (takeoff) or JAL (landing) rockets.",
                WeaponSelectors.CycleJato);
            Def(config, "fire-jato", wpn, "FireJato", "Fire JATO", edge: true,
                "Fire all rockets of the selected JATO or JAL type.",
                WeaponSelectors.FireJato);
            _gunTrigger = Def(config, "gun-trigger", wpn, "GunTrigger", "Gun Trigger", edge: false,
                "Fire the gun. Hold for continuous fire.",
                WeaponSelectors.FireGun);
            _weaponRelease = Def(config, "weapon-release", wpn, "WeaponRelease", "Weapon Release", edge: false,
                "Release a missile or bomb. Hold to keep releasing.",
                WeaponSelectors.FireRelease);
            // Single Target Weapon Release (issue #68, docs/single-target-weapon-release.md): the
            // stock trigger above fires one round per LOCKED target when 2+ are locked
            // (WeaponManager.Fire()'s own staggered salvo) — this always fires exactly one round,
            // and only ever at the focused lock (issue #62's TargetFocus.Id). A combined fire bind
            // like Weapon Release/Gun Trigger/Jamming Pod (issue #77, docs/remote-keybinds.md):
            // driven through the remote-or-local OR below and excluded from the generic per-frame
            // Drive loop by
            // IsCombinedFireBind, so a remote press fires it exactly like a local one instead of
            // being silently swallowed.
            _weaponReleaseSingle = Def(config, "weapon-release-single", wpn, "WeaponReleaseSingle", "Single Target Weapon Release", edge: false,
                "Release at only the focused locked target.",
                WeaponSelectors.FireReleaseSingle);

            Def(config, "gear-up", gear, "GearUp", "Gear Up", edge: true,
                "Raise the landing gear.",
                ac => DriveGear(ac, up: true, down: false));
            Def(config, "gear-down", gear, "GearDown", "Gear Down", edge: true,
                "Lower the landing gear.",
                ac => DriveGear(ac, up: false, down: true));

            // MAP binds — act on the focused MAP display, so DefFree like SOI. Docs/map-cursor.md.
            const string map = "MAP Keybinds";
            DefFree(config, "map-follow", map, "MapFollow", "Follow", edge: true,
                "Toggle FLW on the focused MAP.",
                () => TelemetryServer.MapAction("toggle-follow"));
            // MAP has no dedicated Zoom In/Out bind here — that's the shared Cursor Zoom In/Out
            // pair (Cursor Keybinds), which also drives the manual TGP camera while it holds SOI
            // (see Poll()'s tgpSoi branch), so a HOTAS needs only one zoom control bound to reach
            // either target.
            DefFree(config, "map-route-next", map, "MapRouteNext", "Next Route", edge: true,
                "Next waypoint route (R+).",
                () => TelemetryServer.MapAction("route-next"));
            DefFree(config, "map-route-prev", map, "MapRoutePrev", "Previous Route", edge: true,
                "Previous waypoint route (R-).",
                () => TelemetryServer.MapAction("route-prev"));
            DefFree(config, "map-waypoint-next", map, "MapWaypointNext", "Next Waypoint / Steer Point", edge: true,
                "Next waypoint (W+), or steer point (S+) with no route.",
                () => TelemetryServer.MapAction("waypoint-next"));
            // edge:false + PollTapHold (below), not a plain DefFree action — tap and hold do
            // different things, same shape as the combat-mode/TD-assign binds above.
            _mapWaypointPrev = DefFree(config, "map-waypoint-prev", map, "MapWaypointPrev", "Previous Waypoint / Steer Point", edge: false,
                "Previous waypoint (W-) or steer point (S-); hold to reset the route.",
                () => { });

            // TGP map/grid slew (issue #103) — the keybind twins of MAP's SLEW bezel key: slew the pod
            // to the PAD cursor at once, or open the grid keypad.
            DefFree(config, "map-slew", map, "MapSlew", "TGP Slew to Cursor", edge: true,
                "Point the TGP at the ground under the cursor.",
                () => TelemetryServer.MapAction("slew-cursor"));
            DefFree(config, "map-slew-grid", map, "MapSlewGrid", "TGP Slew Grid Entry", edge: true,
                "Open the grid keypad to point the TGP at a grid square.",
                () => TelemetryServer.MapAction("slew-keypad"));

            // TGT binds are DefFree like MAP above because they drive mod displays, not the aircraft.
            // Next/Previous move the shared focused lock everywhere, and the SOI-focused TGT display
            // also treats the press as a handoff from PAD-cursor hit-testing to direct row Select.
            const string tgt = "TGT Keybinds";
            DefFree(config, "tgt-next", tgt, "TgtNext", "Next Target", edge: true,
                "Focus the next locked target.",
                () => { TelemetryServer.MapAction("tgt-next"); CycleTargetFocus(1); });
            DefFree(config, "tgt-prev", tgt, "TgtPrev", "Previous Target", edge: true,
                "Focus the previous locked target.",
                () => { TelemetryServer.MapAction("tgt-prev"); CycleTargetFocus(-1); });
            DefFree(config, "tgt-datalink", tgt, "TgtDatalink", "Clear Datalink", edge: true,
                "Deselect every datalink-only lock.",
                () => { TelemetryServer.MapAction("tgt-datalink"); CommandDispatcher.ClearDatalinkTargets(); });
            DefFree(config, "tgt-stale", tgt, "TgtStale", "Clear Stale", edge: true,
                "Deselect every stale lock.",
                () => { TelemetryServer.MapAction("tgt-stale"); CommandDispatcher.ClearStaleTargets(); });

            // SOI binds — they drive the mod's own displays rather than the aeroplane, so they are
            // DefFree (no aircraft needed) and work at the main menu. See docs/keybinds-page.md.
            const string soi = "SOI Keybinds";
            DefFree(config, "soi-next", soi, "SoiNext", "SOI Next", edge: true,
                "Move focus to the next display.",
                () => TelemetryServer.SoiCycle(1));
            DefFree(config, "soi-prev", soi, "SoiPrev", "SOI Prev", edge: true,
                "Move focus to the previous display.",
                () => TelemetryServer.SoiCycle(-1));
            DefFree(config, "soi-nav-up", soi, "SoiNavUp", "Nav Up", edge: true,
                "Move the cursor up the focused display's key labels.",
                () => TelemetryServer.SoiAction("up"));
            DefFree(config, "soi-nav-down", soi, "SoiNavDown", "Nav Down", edge: true,
                "Move the cursor down the focused display's key labels.",
                () => TelemetryServer.SoiAction("down"));
            DefFree(config, "soi-select", soi, "SoiSelect", "Nav Select", edge: true,
                "Press the label the cursor is on.",
                () => TelemetryServer.SoiAction("select"));

            // Cursor binds — a separate section from MAP's own view controls above, since a cursor
            // isn't MAP-specific: it will drive other pages with their own cursor (a RADAR page,
            // eventually) through this same registry, unchanged. Cursor Up/Down/Left/Right are HELD (a
            // velocity, not a one-shot action) and don't fit the one-DriveFree-call-per-press shape the
            // other binds use: Poll() reads their ActiveNow directly (via the references captured
            // below) and folds all four into one cursor vector call, so their DriveFree here is
            // intentionally a no-op — only Edge/held-vs-tap and the config entries matter for them.
            const string cursor = "Cursor Keybinds";
            _cursorUp    = DefFree(config, "cursor-up", cursor, "CursorUp", "Cursor Up", edge: false,
                "Move the cursor up.", () => { });
            _cursorDown  = DefFree(config, "cursor-down", cursor, "CursorDown", "Cursor Down", edge: false,
                "Move the cursor down.", () => { });
            _cursorLeft  = DefFree(config, "cursor-left", cursor, "CursorLeft", "Cursor Left", edge: false,
                "Move the cursor left.", () => { });
            _cursorRight = DefFree(config, "cursor-right", cursor, "CursorRight", "Cursor Right", edge: false,
                "Move the cursor right.", () => { });
            // edge:true still drives the instant-select edge (CursorSelect/cursorSelSeq) MAP relies
            // on; Poll() separately reads this same bind's LIVE (non-edge) held state every frame via
            // the reference below, for pages that need to tell a tap from a hold (docs/page-cursor.md
            // — TGT's PAD-cursor Select mirrors its tap/long-press cell behaviour).
            _cursorSelect = DefFree(config, "cursor-select", cursor, "CursorSelect", "Cursor Select", edge: true,
                "Select whatever the cursor is on.",
                () =>
                {
                    TelemetryServer.CursorSelect();
                    TgpManualControl.TryLockTrackedUnit();
                });
            // MAP/FCR/HSD's own Cursor Select never deselects — this is the dedicated removal path
            // for those three pages. A plain one-shot MapAction, same shape as tgt-datalink/zoom-in:
            // no native/server-side effect of its own, just a named trigger the focused page's own
            // JS decides what to do with (map.js's deselectAt, rdr.js/hsd.js's padDeselect, each
            // hit-testing against the PAD cursor's own current position). No effect on TGT (already
            // has its own dedicated deselect path via row tap / focused-lock Select,
            // docs/tgt-cycle-focus.md).
            _cursorDeselect = DefFree(config, "cursor-deselect", cursor, "CursorDeselect", "Cursor Deselect", edge: true,
                "Deselect on MAP/FCR/HSD.",
                () => TelemetryServer.MapAction("cursor-deselect"));
            // Analog alternative to the four direction keys above — a HOTAS mini-stick/hat gives full
            // diagonal control the keys can't (only one axis can be held "active" at a time on a
            // digital pad). Axis-only: no keyboard/button source makes sense for a continuous value,
            // so these use AddAxis rather than DefFree — no Drive/DriveFree at all; Poll() reads
            // their live value via ReadAxis(bind), used inline rather than stored on the bind.
            _cursorAxisH = AddAxis(config, "cursor-axis-h", cursor, "CursorAxisH", "Cursor Horizontal",
                "Analog axis for cursor left/right.");
            _cursorAxisV = AddAxis(config, "cursor-axis-v", cursor, "CursorAxisV", "Cursor Vertical",
                "Analog axis for cursor up/down.");
            // PAD zoom (docs/tgp-manual-control.md's PAD Cursor consolidation plan) — the manual
            // TGP camera's zoom and every other display's MAP-style zoom share this one bind pair;
            // Poll() routes it to whichever one applies to the current SOI target (see the field
            // comment above).
            _cursorZoomIn  = DefFree(config, "cursor-zoom-in", cursor, "CursorZoomIn", "Cursor Zoom In", edge: false,
                "Zoom in (TGP camera or MAP).", () => { });
            _cursorZoomOut = DefFree(config, "cursor-zoom-out", cursor, "CursorZoomOut", "Cursor Zoom Out", edge: false,
                "Zoom out (TGP camera or MAP).", () => { });
            _cursorZoomAxis = AddAxis(config, "cursor-zoom-axis", cursor, "CursorZoomAxis", "Cursor Zoom Axis",
                "Slider axis for absolute TGP camera zoom.");

            // TGP manual control binds (docs/tgp-manual-control.md) — lifecycle only; pan/tilt/zoom
            // live on the PAD Cursor set above instead (the PAD Cursor consolidation plan), so a
            // HOTAS binds pointing once for every display rather than per-page. These act on the mod
            // rather than the aeroplane (DefFree, like SOI above), so they work even without a live
            // TargetCam.
            const string tgp = "TGP Keybinds";
            DefFree(config, "tgp-manual-toggle", tgp, "TgpManualToggle", "Manual Control Toggle", edge: true,
                "Manual TGP pointing on/off; claims the cursor.",
                () => TgpManualControl.Toggle());
            DefFree(config, "tgp-manual-reset", tgp, "TgpManualReset", "Manual Control Reset", edge: true,
                "Recenter forward at minimum zoom.",
                () => TgpManualControl.Reset());
            DefFree(config, "tgp-point-track", tgp, "TgpPointTrack", "Point Track", edge: true,
                "Lock the camera onto the point it is aimed at.",
                () => TgpManualControl.TogglePointTrack());
            DefFree(config, "tgp-manual-snap-headtracker", tgp, "TgpManualSnapHeadTracker", "Snap To Head Tracker", edge: true,
                "Point the camera where your view looks.",
                () => TgpManualControl.SnapToHeadTracker());
            DefFree(config, "tgp-manual-ir-toggle", tgp, "TgpManualIrToggle", "Toggle IR", edge: true,
                "Switch the camera between COLOR and IR.",
                () => TgpManualControl.ToggleIR());
            DefFree(config, "tgp-view-toggle", tgp, "TgpViewToggle", "Toggle View", edge: true,
                "Switch the TGP view between WTV and STV.",
                () => TgpSingleTargetView.ToggleStv());
            DefFree(config, "tgp-mark-steerpoint", tgp, "TgpMarkSteerPoint", "Mark Steer Point", edge: true,
                "Mark what the camera shows as a steer point.",
                () => TgpManualControl.MarkSteerPoint());
            DefFree(config, "tgp-fullscreen-toggle", tgp, "TgpFullscreenToggle", "Full Screen Toggle", edge: true,
                "Show the TGP feed full screen.",
                () => TgpFullScreen.Toggle());
            DefFree(config, "tgp-fullscreen-hud-toggle", tgp, "TgpFullscreenHudToggle", "Full Screen HUD Toggle", edge: true,
                "Show or hide the full-screen readout overlay.",
                () => TgpFullScreen.ToggleHud());

            // Layout keybinds (issue #51 follow-up) — SAVE/LOAD LAYOUT. Unlike every bind above, the
            // action isn't a Unity/Rewired call at all: it's a browser popping its own SAVE/LOAD
            // LAYOUT modal (mfd.js/f35.js), so these are DefKeyOnly (no joystick/HOTAS, no Drive/
            // DriveFree) — set here only so the assigned KEY is configured once and shared by every
            // connected browser via /keybinds-config, instead of each browser guessing its own.
            const string layout = "Layout Keybinds";
            DefKeyOnly(config, "layout-save", layout, "LayoutSave", "Save Layout",
                "Save the current layout.");
            DefKeyOnly(config, "layout-load", layout, "LayoutLoad", "Load Layout",
                "Open the saved layouts list.");

            // Layout preset keybinds (issue #90) — slot N loads the Nth saved layout of whichever view
            // (CLASSIC/F-35) the receiving browser shows: position-based, not tied to one layout. A
            // key pressed IN a browser is handled there (layout-keydown.js), never reaching this
            // Poll(); a press the game sees itself (joystick, or a key while the game window has
            // focus) goes to the SOI browser over the same map-act channel as the MAP binds.
            const string layoutPresets = "Layout Preset Keybinds";
            for (int p = 1; p <= KeybindConflict.LayoutSlotCount; p++)
            {
                // Literal id (not the LayoutSlotPrefix const) so tools/keybinds_source.py can read it.
                string act = "layout-preset-" + p;
                DefFree(config, "layout-preset-" + p, layoutPresets, "LayoutPreset" + p, "Layout " + p, edge: true,
                    "Load saved layout " + p + ".",
                    () => TelemetryServer.MapAction(act));
            }

            // HUD preset keybinds (issue #50 follow-up) — unlike layout-save/load above, these ARE
            // real DriveFree actions: pressing one directly recalls that numbered preset's saved HUD
            // filters onto the live HUD (HudPresetStore.LoadPreset), the same direct-recall behaviour
            // tapping a preset card on the HUD page does — no browser-side modal to pop, so
            // no reason to leave the dispatch to a keydown listener the way SAVE/LOAD LAYOUT do.
            // Works at the main menu too, same as every other HUD OPTIONS control.
            const string hudPresets = "HUD Preset Keybinds";
            for (int p = 1; p <= HudPresetStore.SlotCount; p++)
            {
                int presetIndex = p;   // capture per-iteration, not the loop variable
                DefFree(config, "hud-preset-" + p, hudPresets, "HudPreset" + p, "HUD Preset " + p, edge: true,
                    "Load HUD preset " + p + ".",
                    () => HudPresetStore.LoadPreset(presetIndex));
            }

            // TGT filter preset keybinds (issue #78) — same direct-recall shape as HUD's above,
            // applied to TgtPresetStore/TargetListSelector instead.
            const string tgtPresets = "TGT Preset Keybinds";
            for (int p = 1; p <= TgtPresetStore.SlotCount; p++)
            {
                int presetIndex = p;   // capture per-iteration, not the loop variable
                DefFree(config, "tgt-preset-" + p, tgtPresets, "TgtPreset" + p, "TGT Preset " + p, edge: true,
                    "Load TGT preset " + p + ".",
                    () => TgtPresetStore.LoadPreset(presetIndex));
            }

            // Master mode keybinds (docs/master-mode.md) — one press switches every screen's layout, the
            // HUD and TGT filters and the combat mode.
            const string masterModes = "Master Mode Keybinds";
            for (int p = 1; p <= MasterModeStore.SlotCount; p++)
            {
                int modeIndex = p;   // capture per-iteration, not the loop variable
                DefFree(config, "master-mode-" + p, masterModes, "MasterMode" + p, "Master Mode " + p, edge: true,
                    "Switch to master mode " + p + ".",
                    () => MasterModeSwitch.Load(modeIndex));
            }

            // Immersion keybinds — docs/radar-master-arms.md (issue #32). Registered after the other
            // sections; the KEY page places them by id (keybinds-groups.js: Power/Engine/Radar and
            // Master Arm under Systems, A/A and A/G under Combat), not by registration order.
            // Master Arm/Power/Radar/Engine are plain dedicated
            // ON+OFF pairs (edge:true, always the same action) — the game already has its own
            // single-toggle Radar/Engine bind for anyone who doesn't want a dedicated pair, so
            // there's no tap/hold trick here. A/A and A/G are different: there's no stock "reset
            // combat mode" control at all, so they keep a tap-vs-hold pair (tap sets that mode,
            // hold resets to ALL) — see PollTapHold. Registered as no-op held binds (edge:false),
            // exactly like the cursor direction binds above — Poll() drives them directly via
            // PollTapHold instead of the generic per-frame dispatch, since tap and hold must each
            // fire exactly once, not repeatedly.
            const string immersion = "Immersion Keybinds";
            DefFree(config, "master-arms-on", immersion, "MasterArmsOn", "Master Arm ON", edge: true,
                "Arm — guns, missiles and bombs free to fire.",
                () => ImmersionState.MasterArmsOn = true);
            DefFree(config, "master-arms-off", immersion, "MasterArmsOff", "Master Arm OFF", edge: true,
                "Disarm — guns, missiles and bombs blocked.",
                () => ImmersionState.MasterArmsOn = false);
            DefFree(config, "power-on", immersion, "PowerOn", "Power ON", edge: true,
                "Restore power — the in-cockpit HUD reappears.",
                () => ImmersionState.PowerOn = true);
            DefFree(config, "power-off", immersion, "PowerOff", "Power OFF", edge: true,
                "Cut power — the entire in-cockpit HUD disappears.",
                () => ImmersionState.PowerOn = false);
            Def(config, "radar-on", immersion, "RadarOn", "Radar ON", edge: true,
                "Turn the radar on.",
                ac => SetRadar(ac, on: true));
            Def(config, "radar-off", immersion, "RadarOff", "Radar OFF", edge: true,
                "Turn the radar off.",
                ac => SetRadar(ac, on: false));
            Def(config, "engine-on", immersion, "EngineOn", "Engine ON", edge: true,
                "Turn the engine on.",
                ac => SetEngine(ac, on: true));
            Def(config, "engine-off", immersion, "EngineOff", "Engine OFF", edge: true,
                "Turn the engine off.",
                ac => SetEngine(ac, on: false));
            _combatModeAa = DefFree(config, "combat-mode-aa", immersion, "CombatModeAA", "A/A", edge: false,
                "Air-to-air missiles only; disables Cycle Bombs.", () => { });
            _combatModeAg = DefFree(config, "combat-mode-ag", immersion, "CombatModeAG", "A/G", edge: false,
                "Air-to-ground missiles only.",
                () => { });

            // issue #84 — see ToggleUnits() below for what it does and why.
            const string units = "Units Keybinds";
            DefFree(config, "units-toggle", units, "UnitsToggle", "Toggle Units", edge: true,
                "Switch every readout between Metric and Imperial.",
                ToggleUnits);

            // docs/hud-compact-layout.md — flips the F1 Compact HUD checkbox, so the choice persists.
            const string compactHud = "Compact HUD Keybinds";
            DefFree(config, "compact-hud-toggle", compactHud, "CompactHudToggle", "Toggle Compact HUD", edge: true,
                "Switch the cockpit HUD between the compact layout and the game's own.",
                HudCompactLayout.Toggle);

            // issue #43 proof-of-concept only (docs/internal-mfd.md) — toggles native NOXMFD page
            // content (HSD/RWR/TGP, InternalMfdController) drawn directly onto the T/A-30 Compass's
            // own cockpit TacScreen canvas.
            const string mfd = "Internal MFD Keybinds";
            DefFree(config, "internal-mfd-poc-toggle", mfd, "InternalMfdPocToggle", "Internal MFD POC Toggle", edge: true,
                "POC: native pages on the cockpit tactical screen.",
                () => InternalMfdController.Toggle());

            // Hidden like the binds above — the /keybinds page owns this one too now (rendered as a
            // toggle, not a bind row: it has no key/joy/axis source of its own).
            _bgInput = config.Bind("Input", "InputWhenGameUnfocused", false,
                new ConfigDescription(
                    "Keep reading your HOTAS while the game window is NOT focused. Turn this ON if you run the MFD in a browser on the SAME PC: otherwise the game must stay focused for the stick to work, which leaves the browser in the background where it throttles its own redraw — and the map cursor stutters. A tablet used as an extra monitor (Super Display, spacedesk, Duet) counts as the same PC. Not needed for a tablet or phone running its own browser, where the game keeps focus anyway. NOTE: while on, your stick also still flies the aircraft while you are clicking around in another window. The keyboard is not read while the game is unfocused, so typing elsewhere never fires a game key bind.",
                    null, Hidden()));

            // Lets SetBackgroundInput back the file up BEFORE it changes anything (see BackupNow) —
            // config.SettingChanged fires only AFTER BepInEx has already saved the new value, too late
            // to preserve the prior state. The file still holds the binds of versions without input layers.
            _configFile = config;
        }

        private static ConfigFile? _configFile;

        // Snapshots com.roque.NOXMFD.cfg's current (pre-change) content to its .bak. Called
        // before touching a ConfigEntry.Value — BepInEx saves the whole
        // file as soon as a value changes, so backing up has to happen first to catch the state
        // that's about to be overwritten, not a copy of what just replaced it.
        private static void BackupNow()
        {
            if (_configFile != null) ConfigBackup.BackupIfExists(_configFile.ConfigFilePath);
        }

        // Registers one functionality: its .cfg entries (hidden from the F1 menu — the /keybinds page is
        // the UI) and the registry row.
        private static BindDef Def(ConfigFile config, string id, string section, string key, string label,
                                bool edge, string description, Action<Aircraft> drive)
            => Add(config, id, section, key, label, edge, description, drive, null);

        // A bind that acts on the mod rather than on the aeroplane, so it needs no aircraft and works
        // at the main menu. Same row on the page — the difference is only which Poll() pass runs it.
        private static BindDef DefFree(ConfigFile config, string id, string section, string key, string label,
                                    bool edge, string description, Action drive)
            => Add(config, id, section, key, label, edge, description, null, drive);

        private static BindDef Add(ConfigFile config, string id, string section, string key, string label,
                                bool edge, string description, Action<Aircraft>? drive, Action? driveFree,
                                bool joystick = true)
        {
            var b = new BindDef
            {
                Id = id, Section = section, Label = label, Description = description, Edge = edge,
                Drive = drive, DriveFree = driveFree,
                // KeyboardShortcut.Empty — a bare parameterless construction of this struct compiles to
                // an initobj, which Mono doesn't reliably run the type's static constructor for. That
                // static constructor is what registers KeyboardShortcut's TOML converter with BepInEx's
                // config system (BepInEx.Configuration.KeyboardShortcut.cs) — miss it here and every
                // Bind<KeyboardShortcut> below throws "not supported by the config system" on this
                // runtime. .Empty is a real static-field access, which the CLR spec guarantees runs the
                // type initializer first. KeyboardShortcutRegressionTests.cs guards this pattern.
                CfgKey = config.Bind(section, key, KeyboardShortcut.Empty,
                    new ConfigDescription(CfgNote + "Keyboard/mouse key: " + description, null, Hidden())),
            };
            // joystick:false (DefKeyOnly below) — no Rewired button entry at all, not merely unset,
            // so the .cfg and the /keybinds page never offer a capture path this bind can't act on.
            if (joystick)
            {
                b.HasJoy = true;
                b.CfgIndex = config.Bind(section, key + "JoystickButton", -1,
                    new ConfigDescription(CfgNote + "Joystick/HOTAS button (Rewired index, -1 = off): " + description, null, Hidden()));
                b.CfgNumber = config.Bind(section, key + "JoystickNumber", 0,
                    new ConfigDescription(CfgNote + "Which joystick the button index refers to (0 = any; pinned to the captured device).", null, Hidden()));
                b.CfgDevice = config.Bind(section, key + "JoystickDevice", string.Empty,
                    new ConfigDescription(DeviceDescription, null, Hidden()));
            }
            _binds.Add(b);
            return b;
        }

        // A bind whose key is configured through the /keybinds page — so every browser agrees on it —
        // but whose ACTION lives entirely in the browser's own JS (SAVE/LOAD LAYOUT, issue #51), not
        // in a Unity/Rewired call: no Drive/DriveFree, and deliberately no joystick/HOTAS entry
        // (browser-side keyboard shortcuts only, by design). Poll() still evaluates its digital state
        // every frame like any other bind — harmless, since Drive/DriveFree are both null so nothing
        // ever dispatches from it — but the real detection happens in mfd.js/f35.js's own keydown
        // listener, which reads this same key via /keybinds-config instead of the game
        // window's Input.
        private static BindDef DefKeyOnly(ConfigFile config, string id, string section, string key, string label,
                                string description)
            => Add(config, id, section, key, label, edge: true, description, drive: null, driveFree: null, joystick: false);

        // An axis-only bind (docs/map-cursor.md): purely analog, no keyboard/button source and no
        // Drive/DriveFree dispatch (see the BindDef comment) — Poll() reads its value via ReadAxis(bind)
        // instead. section/key follow the same .cfg-identity convention as Add().
        private static BindDef AddAxis(ConfigFile config, string id, string section, string key, string label,
                                string description)
        {
            var b = new BindDef
            {
                Id = id, Section = section, Label = label, Description = description, Edge = false,
                HasAxis = true,
                CfgIndex = config.Bind(section, key + "JoystickAxis", -1,
                    new ConfigDescription(CfgNote + "Joystick/HOTAS axis (Rewired index, -1 = off): " + description, null, Hidden())),
                CfgNumber = config.Bind(section, key + "JoystickAxisNumber", 0,
                    new ConfigDescription(CfgNote + "Which joystick the axis index refers to (0 = any; pinned to the captured device).", null, Hidden())),
                CfgDevice = config.Bind(section, key + "JoystickAxisDevice", string.Empty,
                    new ConfigDescription(DeviceDescription, null, Hidden())),
                CfgInvert = config.Bind(section, key + "JoystickAxisInvert", false,
                    new ConfigDescription(CfgNote + "Invert the axis polarity — arbitrary per device.", null, Hidden())),
            };
            _binds.Add(b);
            return b;
        }

        private const string CfgNote = "Binds live in com.roque.NOXMFD.input-layers.json; this entry is only read to create that file. ";
        private const string DeviceDescription = CfgNote +
            "The device the joystick number belongs to, as \"<instance guid>|<device name>\" (either part may be empty).";

        // Keybind entries never show in the F1 menu — the page owns the UI.
        private static ConfigurationManagerAttributes Hidden() =>
            new ConfigurationManagerAttributes { Browsable = false };

        // Display titles for the page's section headers, keyed by .cfg section (the cfg names are
        // persistence identity and can't change).
        internal static string SectionTitle(string section) => section switch
        {
            "Countermeasure Keybinds" => "COUNTERMEASURES",
            "Weapon Keybinds"         => "WEAPONS",
            "Landing Gear Keybinds"   => "GEAR",
            "MAP Keybinds"            => "MAP",
            "TGT Keybinds"            => "TGT",
            "SOI Keybinds"            => "SOI",
            "Cursor Keybinds"         => "CURSOR",
            "TGP Keybinds"            => "TGP",
            "Layout Keybinds"         => "LAYOUT",
            "Layout Preset Keybinds"  => "LAYOUT PRESETS",
            "HUD Preset Keybinds"     => "HUD PRESETS",
            "TGT Preset Keybinds"     => "TGT PRESETS",
            "Master Mode Keybinds"    => "MASTER MODES",
            "Immersion Keybinds"      => "IMMERSION OPTIONS",
            _ => section,
        };

        // Optional note rendered under a section header — behaviour shared by the section's binds,
        // so the per-bind descriptions stay short. Keyed by .cfg section like SectionTitle.
        internal static string? SectionNote(string section) => section switch
        {
            "MAP Keybinds" =>
                "Direct binds for the bezel's FLW, R+/R-, W+/W- (S+/S-) on the focused MAP.",
            "TGT Keybinds" =>
                "These act regardless of which display is focused.",
            "SOI Keybinds" =>
                "One display at a time is the sensor of interest, ringed in white.",
            "Cursor Keybinds" =>
                "A deflected axis overrides its two keys. Zoom drives the TGP camera while it holds SOI, otherwise the focused MAP.",
            "Weapon Keybinds" =>
                "Cycle keys pick the last soft-selected weapon of their type, then step through, skipping depleted ones.",
            "TGP Keybinds" =>
                "Manual pointing uses the shared Cursor binds and exits when a real target locks.",
            "Layout Keybinds" =>
                "Keyboard only. Applies to every connected browser.",
            "Layout Preset Keybinds" =>
                "Layout N loads the Nth saved layout for the view shown.",
            "Master Mode Keybinds" =>
                "Each switches every screen's layout, the HUD and TGT filters and the combat mode. Set them up on LYT.",
            "Immersion Keybinds" =>
                "Tap to restrict Cycle Missiles; hold either to reset to ALL.",
            _ => null,
        };

        // "Input when unfocused" — a plain toggle, not a bind, set on the SET page. BackgroundInput is read once to build the page's initial
        // state; SetBackgroundInput is the write, applied live next Poll() by ApplyBackgroundInput.
        internal static bool BackgroundInput => _bgInput?.Value ?? false;
        internal static void SetBackgroundInput(bool on)
        {
            if (_bgInput == null || _bgInput.Value == on) return;
            BackupNow();
            _bgInput.Value = on;
            ConfigChanged();
        }

        // The last assignment KeybindConflict refused — surfaced in /keybinds-config so the page or
        // LOAD LAYOUT picker that asked can name the bind already using it. seq bumps per refusal so
        // a repeat of the same refusal still reads as new.
        private static long _rejectSeq;
        private static string _rejectBind = string.Empty, _rejectBy = string.Empty;
        internal static (long Seq, string Bind, string By) LastRejected => (_rejectSeq, _rejectBind, _rejectBy);

        // True (and the refusal recorded) when another bind already uses what `b` is being given.
        private static bool Taken(BindDef b, Func<BindDef, bool> uses)
        {
            int i = KeybindConflict.Find(_binds.Count, n => _binds[n].Id, _binds.IndexOf(b), n => uses(_binds[n]));
            if (i < 0) return false;
            _rejectBind = b.Id;
            _rejectBy = _binds[i].Label;
            _rejectSeq++;
            Plugin.Log?.LogInfo($"[NOXMFD] keybind '{b.Id}': refused, already used by '{_binds[i].Id}'.");
            ConfigChanged();
            return true;
        }

        // ── Bind writes (driven by the /keybinds page via CommandDispatcher, main thread) ───────────
        // Set a bind's keyboard key from its stored name — a Unity KeyCode name, optionally prefixed by
        // Ctrl/Alt/Shift modifiers joined with '+' ("LeftAlt+Alpha1", keybinds-keymap.js's format);
        // "" / "None" clears. Rejects unknown ids, unparseable names, joystick KeyCodes (those go
        // through the Rewired index instead), and a modifier slot holding a non-modifier key.
        internal static bool SetKeyBind(string layer, string id, string keyName, bool ask = false)
        {
            bool clear = string.IsNullOrEmpty(keyName) || keyName == "None";
            KeyboardShortcut sc = KeyboardShortcut.Empty;
            if (!clear && !TryParseChord(keyName, out sc)) return false;
            BindDef? b = FindBind(id);
            if (b == null || !b.HasKey || !InputLayerStore.HasLayer(layer)) return false;
            string name = KeyName(sc);
            bool Uses(BindDef o) => InputLayerStore.KeyOf(layer, o.Id) == name;
            if (!clear && Taken(b, Uses)) return false;
            if (ask && !clear && HoldConflict(b, "key", Uses, new PendingConflict { Layer = layer, KeyName = name })) return true;
            return InputLayerStore.SetKeys(layer, new[] { new KeyValuePair<string, string>(id, name) });
        }

        // The page's answer to a pending clash: "keep" gives the bind the value and leaves the others
        // using it too, "replace" clears it from the others first, "cancel" drops the assignment.
        internal static bool ResolveConflict(string action)
        {
            PendingConflict? c = Conflict;
            _conflict = null;
            ConfigChanged();
            if (c == null) return false;
            if (action != "keep" && action != "replace") return action == "cancel";
            IEnumerable<string> takeFrom = action == "replace" ? c.With.Select(o => o.Id) : Enumerable.Empty<string>();
            return c.Kind == "key"
                ? InputLayerStore.SetKeys(c.Layer, takeFrom.Select(o => new KeyValuePair<string, string>(o, string.Empty))
                    .Append(new KeyValuePair<string, string>(c.BindId, c.KeyName)))
                : InputLayerStore.Set(c.Layer, c.BindId, c.Device, c.Joy, new DeviceBind { Button = c.Button }, takeFrom);
        }

        // Chord modifiers are stored as the Left* name (KeyChord); either side satisfies one
        // (ModifiersHeld), since a browser can't report which side is held.
        private static KeyCode OtherSide(KeyCode k) => k switch
        {
            KeyCode.LeftControl => KeyCode.RightControl,
            KeyCode.LeftAlt     => KeyCode.RightAlt,
            KeyCode.LeftShift   => KeyCode.RightShift,
            _ => k,
        };

        private static bool TryParseKey(string token, out KeyCode key) =>
            // Enum.TryParse also accepts "A, B" and bare numbers — neither is a key name.
            Enum.TryParse(token, ignoreCase: false, out key) && char.IsLetter(token[0]) && token.IndexOf(',') < 0 &&
            key != KeyCode.None && key < KeyCode.JoystickButton0;

        // KeyChord validates the shape; this only turns the names into KeyCodes.
        private static bool TryParseChord(string name, out KeyboardShortcut sc)
        {
            sc = KeyboardShortcut.Empty;
            if (!KeyChord.TrySplit(name, out List<string> modNames, out string mainName) ||
                !TryParseKey(mainName, out KeyCode main)) return false;
            var mods = new KeyCode[modNames.Count];
            for (int i = 0; i < mods.Length; i++)
                if (!TryParseKey(modNames[i], out mods[i])) return false;
            sc = new KeyboardShortcut(main, mods);
            return true;
        }

        // A stored key. A hand-edited .cfg can hold a combination TryParseChord refuses (a modifier that
        // isn't Ctrl/Alt/Shift), which works all the same. Anything else unknown is no key.
        private static KeyboardShortcut ParseStoredKey(string name)
        {
            if (TryParseChord(name, out KeyboardShortcut sc)) return sc;
            string[] parts = name.Split('+');
            var keys = new KeyCode[parts.Length];
            for (int i = 0; i < parts.Length; i++)
                if (parts[i].Length == 0 || !TryParseKey(parts[i], out keys[i])) return KeyboardShortcut.Empty;
            return new KeyboardShortcut(keys[keys.Length - 1], keys.Take(keys.Length - 1).ToArray());
        }

        // Stored name of a key — what a layer holds, /keybinds-config serves and browsers match against.
        internal static string KeyName(KeyboardShortcut sc) =>
            sc.MainKey == KeyCode.None ? string.Empty
                : KeyChord.Join(sc.Modifiers.Select(m => m.ToString()), sc.MainKey.ToString());

        // ── Joystick capture (driven by the /keybinds page) ─────────────────────────────────────────
        // Arm capture for a bind id: the next joystick button pressed is written into `layer`, on the
        // device it was pressed on. `device` narrows it to one ("" = any). Returns false for an unknown
        // id or a device that isn't connected. Called from the main thread (CommandDispatcher).
        //
        // The pilot is focused on the BROWSER while arming, so the game window is unfocused — and by
        // default both Unity (runInBackground) and Rewired (ignoreInputWhenAppNotInFocus) drop input
        // for an unfocused app, which made capture silently see nothing. While armed, both are
        // overridden so stick input keeps flowing; the previous values are restored on disarm.
        private static bool _prevRunInBackground;
        private static bool _prevIgnoreUnfocused;

        // Latched physical switches (VPC toggles, mode selectors) read as freshly-pressed buttons the
        // moment input resumes, which instantly "captured" whatever switch happened to be ON. So after
        // arming we ignore a few settle frames, snapshot every button already held into _latched, and
        // only accept a press of a button that was seen up first. A latched button released and pressed
        // again while armed becomes capturable (it leaves _latched on release).
        private const int SettleFrames = 3;
        private static int _captureSettle;
        private static readonly HashSet<(int joy, int btn)> _latched = new HashSet<(int, int)>();

        internal static bool ArmJoyCapture(string layer, string id, string device, bool ask = false)
        {
            BindDef? b = FindBind(id);
            bool probe = id == SearchProbeId;
            if (!probe && (b == null || !b.HasJoy)) return false;
            if (!Arm(layer, device)) return false;
            _searchProbe = probe;
            _capturing = b;
            _captureAsk = ask;
            _captureSettle = SettleFrames;
            _latched.Clear();
            LogJoysticks();
            return true;
        }

        // The part every kind of capture shares. Clears whichever was armed: they are mutually exclusive.
        private static bool Arm(string layer, string device)
        {
            if (!InputLayerStore.HasLayer(layer) || (device.Length > 0 && InputLayerStore.JoyOf(device) < 0)) return false;
            if (!CaptureArmed) EnableBackgroundInput();
            _capturing = _capturingAxis = null;
            _searchProbe = false;
            _captureLayer = layer;
            _captureDevice = device;
            ConfigChanged();
            return true;
        }

        internal static void CancelJoyCapture() => Disarm();

        // Clears the bind on one device, or on every connected device when none is named.
        internal static bool ClearJoyBind(string layer, string id, string? device)
        {
            BindDef? b = FindBind(id);
            if (b == null || !b.HasJoy) return false;
            if (_capturing == b) Disarm();
            return InputLayerStore.Clear(layer, id, device);
        }

        // ── Axis capture (docs/map-cursor.md) ───────────────────────────────────────────────────────
        // Same shape as button capture — arm, settle a few frames, then accept whichever source moves
        // — but "moves" means deflects away from its REST position rather than an edge-down: a HOTAS
        // axis (unlike a button) usually already reads a nonzero value at rest (a throttle rarely
        // centers), so capture has to measure deflection FROM that snapshot, not from zero.
        private const float AxisCaptureThreshold = 0.5f;    // deflection from rest that counts as "moved"
        private const int   AxisSettleFrames     = 3;
        private static int _axisSettle;
        private static readonly Dictionary<(int joy, int axis), float> _axisRest = new Dictionary<(int, int), float>();

        internal static bool ArmAxisCapture(string layer, string id, string device)
        {
            BindDef? b = FindBind(id);
            if (b == null || !b.HasAxis || !Arm(layer, device)) return false;
            _capturingAxis = b;
            _axisSettle = AxisSettleFrames;
            _axisRest.Clear();
            LogJoysticks();
            return true;
        }

        internal static void CancelAxisCapture() => Disarm();

        internal static bool ClearAxisBind(string layer, string id, string? device)
        {
            BindDef? b = FindBind(id);
            if (b == null || !b.HasAxis) return false;
            if (_capturingAxis == b) Disarm();
            return InputLayerStore.Clear(layer, id, device);
        }

        internal static bool SetAxisInvert(string layer, string id, string? device, bool invert) =>
            FindBind(id)?.HasAxis == true && InputLayerStore.SetInvert(layer, id, device, invert);

        // ── Export / import (KEY page, KeybindFile) ──────────────────────────────────────────────────
        // Read on the HTTP thread like /keybinds-config: the store's published snapshot and a registry
        // built once. One whole layer; null = there is no such layer.
        internal static string? Export(string? layer)
        {
            if (InputLayerStore.Current.Find(layer) is not InputLayersSnapshot.View view) return null;
            return KeybindFile.Build(view.Name, _binds.Where(b => b.HasKey)
                .Select(b => new KeyValuePair<string, string>(b.Id, view.Keys.TryGetValue(b.Id, out string? key) ? key : string.Empty)), view.Setups);
        }

        // Every bind the file names gets exactly the file's key in `layer` (none if it lists none); a
        // bind it doesn't name, one newer than the file, keeps its own. A version 1 file also carries
        // the joystick binds. A version 2 file's devices arrive separately through
        // InputLayerStore.ImportDevices, to fit the command size limit.
        // All or nothing: a bad file or key name refuses the import before anything changes.
        internal static bool Import(string layer, string? text)
        {
            Dictionary<string, KeybindFile.Entry>? file = KeybindFile.Parse(text, out _, out string error);
            if (file == null) { Plugin.Log?.LogWarning($"[NOXMFD] keybind import refused: {error}."); return false; }
            var keys = new List<KeyValuePair<string, string>>(file.Count);
            var joys = new List<LegacyBind>();
            var listed = new List<string>(file.Count);
            int unknown = 0;
            foreach (var kv in file)
            {
                BindDef? b = FindBind(kv.Key);
                KeybindFile.Entry e = kv.Value;
                if (b == null) { unknown++; continue; }
                if (b.HasKey && e.Key.Length > 0 && ParseStoredKey(e.Key).MainKey == KeyCode.None)
                {
                    Plugin.Log?.LogWarning($"[NOXMFD] keybind import refused: '{kv.Key}' has an unknown key '{e.Key}'.");
                    return false;
                }
                if (b.HasKey) keys.Add(new KeyValuePair<string, string>(b.Id, e.Key));
                listed.Add(b.Id);
                if (b.HasJoy && e.Joy >= 0) joys.Add(new LegacyBind(b.Id, e.JoyNum, e.JoyDev, new DeviceBind { Button = e.Joy }));
                if (b.HasAxis && e.Axis >= 0) joys.Add(new LegacyBind(b.Id, e.AxisNum, e.AxisDev, new DeviceBind { Axis = e.Axis, Invert = e.Invert }));
            }
            Disarm();
            _conflict = null;
            if (!InputLayerStore.Import(layer, keys, joys, listed)) return false;
            Plugin.Log?.LogInfo($"[NOXMFD] keybind import: {listed.Count} bind(s) set, {unknown} unknown id(s) skipped.");
            return true;
        }

        // ── Input layers (docs/input-layers.md) ──────────────────────────────────────────────────────
        // The binds the .cfg holds, for the DEFAULT layer. The .cfg is copied first under a name nothing
        // else writes to; its rolling .bak is replaced on the next settings change.
        internal static InputLayerStore.CfgBinds CfgBinds()
        {
            if (_configFile != null)
                try
                {
                    string copy = _configFile.ConfigFilePath + ".before-input-layers.bak";
                    if (File.Exists(_configFile.ConfigFilePath) && !File.Exists(copy)) File.Copy(_configFile.ConfigFilePath, copy);
                }
                catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] could not copy the .cfg before creating the input layers; it isn't modified by that: {ex.Message}"); }

            var cfg = new InputLayerStore.CfgBinds();
            foreach (BindDef b in _binds)
            {
                if (b.CfgKey != null) cfg.Keys[b.Id] = CfgKeyName(b.CfgKey.Value);
                if (b.CfgIndex != null && b.CfgIndex.Value >= 0)
                    cfg.Joysticks.Add(new LegacyBind(b.Id, b.CfgNumber!.Value, b.CfgDevice!.Value,
                        b.HasAxis ? new DeviceBind { Axis = b.CfgIndex.Value, Invert = b.CfgInvert!.Value } : new DeviceBind { Button = b.CfgIndex.Value }));
            }
            return cfg;
        }

        // KeyName, except for a combination it can't express (ParseStoredKey): that keeps every key.
        private static string CfgKeyName(KeyboardShortcut sc)
        {
            string name = KeyName(sc);
            return name.Length == 0 || (TryParseChord(name, out _) && sc.Modifiers.All(m => KeyChord.Family(m.ToString()) != null)) ? name
                : string.Join("+", sc.Modifiers.Append(sc.MainKey));
        }

        // InputLayerStore.Changed: a layer was edited or switched, or a device came or went.
        internal static void LayersChanged()
        {
            foreach (BindDef b in _binds)
            {
                b.Key = b.HasKey ? ParseStoredKey(InputLayerStore.KeyOf(null, b.Id)) : KeyboardShortcut.Empty;
                b.Live = InputLayerStore.LiveFor(b.Id);
            }
            ConfigChanged();
        }

        // Rewired ignores ALL joystick input while the app isn't focused (ignoreInputWhenAppNotInFocus
        // defaults on), and Unity throttles an unfocused app unless runInBackground is set. Together
        // that means a same-PC browser user has to keep the GAME focused for the stick to work — which
        // parks the browser in the background, where it throttles its own rAF and the cursor stutters.
        // Opt in and both go away. Cheap to call every frame: it no-ops once applied, and only retries
        // while Rewired isn't ready yet. Capture's own temporary override nests harmlessly — it pushes
        // the same direction and snapshots whatever is current.
        private static void ApplyBackgroundInput()
        {
            if (_bgInput == null || _bgInput.Value == _bgApplied) return;
            if (!ReInput.isReady) return;   // not up yet — try again next frame
            if (_bgInput.Value)
            {
                _bgPrevRun    = Application.runInBackground;
                _bgPrevIgnore = ReInput.configuration.ignoreInputWhenAppNotInFocus;
                Application.runInBackground = true;
                ReInput.configuration.ignoreInputWhenAppNotInFocus = false;
            }
            else
            {
                Application.runInBackground = _bgPrevRun;
                ReInput.configuration.ignoreInputWhenAppNotInFocus = _bgPrevIgnore;
            }
            _bgApplied = _bgInput.Value;
            Plugin.Log?.LogInfo($"[NOXMFD] InputWhenGameUnfocused = {_bgApplied}.");
        }

        // ignoreInputWhenAppNotInFocus is global, so with it off Rewired also reads the KEYBOARD from
        // the background — typing in a browser or chat app would fire the game's own key binds. Mute
        // the Rewired keyboard while unfocused so only the HOTAS stays live. NOXMFD's local key binds
        // read Unity's legacy Input (already focus-gated) and remote keybinds arrive over HTTP, so
        // neither goes through this device.
        private static void MuteBackgroundKeyboard()
        {
            bool mute = (_bgApplied || CaptureArmed) && !Application.isFocused;
            if (mute == _kbMuted || !ReInput.isReady) return;
            // Runs inside Poll every frame: a throw here would take every bind down with it, so a
            // failure logs once and parks the mute in its target state rather than retrying.
            try
            {
                var kb = ReInput.controllers.Keyboard;
                if (kb != null)
                {
                    if (mute) { _kbPrevEnabled = kb.enabled; kb.enabled = false; }
                    else kb.enabled = _kbPrevEnabled;
                }
            }
            catch (Exception e)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] Background keyboard mute failed: {e.Message}");
            }
            _kbMuted = mute;
        }

        private static void EnableBackgroundInput()
        {
            _prevRunInBackground = Application.runInBackground;
            Application.runInBackground = true;
            if (ReInput.isReady)
            {
                _prevIgnoreUnfocused = ReInput.configuration.ignoreInputWhenAppNotInFocus;
                ReInput.configuration.ignoreInputWhenAppNotInFocus = false;
            }
        }

        private static void Disarm()
        {
            if (!CaptureArmed) return;
            _capturing = null;
            _capturingAxis = null;
            _searchProbe = false;
            _captureDevice = string.Empty;
            ConfigChanged();
            Application.runInBackground = _prevRunInBackground;
            if (ReInput.isReady)
                ReInput.configuration.ignoreInputWhenAppNotInFocus = _prevIgnoreUnfocused;
        }

        // One log line per arm: what Rewired can see right now — if the stick is missing here, the
        // problem is device-level (not connected / not recognized), not the capture flow.
        private static void LogJoysticks()
        {
            if (!ReInput.isReady) { Plugin.Log?.LogWarning("[NOXMFD] joy capture armed but Rewired is not ready."); return; }
            IList<Joystick> joys = ReInput.controllers.Joysticks;
            var names = new List<string>(joys.Count);
            foreach (Joystick j in joys) names.Add($"'{j.name}' ({j.buttonCount} buttons)");
            Plugin.Log?.LogInfo($"[NOXMFD] {CapturingKind} capture armed for '{CapturingId}': {joys.Count} joystick(s): {string.Join(", ", names)}");
        }

        // Rewired documents the instance GUID as available only on some input sources; a source that
        // can't supply one falls back to the weaker matches rather than breaking capture.
        private static DeviceId Identity(Joystick j)
        {
            string guid = string.Empty;
            try
            {
                Guid g = j.deviceInstanceGuid;
                if (g != Guid.Empty) guid = g.ToString();
            }
            catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] joystick '{j.name}': no instance GUID, matching by product ID or name: {ex.Message}"); }
            return DeviceId.FromRewired(guid, j.hardwareIdentifier, j.name);
        }

        // Tells the store which devices are connected, in Rewired's order, whenever that changes: once
        // Rewired has enumerated them at startup, and on every hot-plug. Compared by controller id and
        // not just by count, since one device can replace another during a single long loading frame.
        private static int _joySignature = -1;
        private static void TrackJoysticks()
        {
            if (!ReInput.isReady) return;
            IList<Joystick> joys = ReInput.controllers.Joysticks;
            int signature = joys.Count;
            for (int i = 0; i < joys.Count; i++) signature = unchecked(signature * 397 + joys[i].id + 1);
            if (signature == _joySignature) return;
            _joySignature = signature;
            if (_conflict?.Kind == "joy") _conflict = null;   // it holds a position in the old order

            var ids = new List<DeviceId>(joys.Count);
            var list = new List<string>(joys.Count);
            foreach (Joystick j in joys)
            {
                DeviceId id = Identity(j);
                ids.Add(id);
                list.Add($"{ids.Count}='{id.Name}' ({(id.Hw.Length > 0 ? id.Hw : "no product ID")})");
            }
            InputLayerStore.SetDevices(ids);
            // An armed capture holds positions in the old order: settle again, or stop if its device left.
            if (_captureDevice.Length > 0 && InputLayerStore.JoyOf(_captureDevice) < 0) Disarm();
            _captureSettle = SettleFrames; _latched.Clear();
            _axisSettle = AxisSettleFrames; _axisRest.Clear();
            Plugin.Log?.LogInfo($"[NOXMFD] {ids.Count} joystick(s) [{string.Join(", ", list)}]: {_binds.Count(b => b.Live.Count > 0)} bind(s) live.");
        }

        // Once per frame on the main thread. CM keys are held-driven (deploy every frame held); gear keys
        // are edge-driven (act once per press). The local aircraft is fetched only if something fired.
        public static void Poll()
        {
            if (_binds.Count == 0) return;   // not bound yet
            ApplyBackgroundInput();
            MuteBackgroundKeyboard();
            TrackJoysticks();
            TrackPresses();
            ReconcileCountermeasure(Time.unscaledTime);

            // While a joy/axis entry is armed for capture, swallow the next button/deflection into it
            // (and don't let that same input also trigger an action this frame).
            if (_searchProbe)            { ProbeJoyButton(); return; }
            if (_capturing != null)      { CaptureJoyButton(); return; }
            if (_capturingAxis != null)  { CaptureAxis(); return; }

            bool any = false;
            foreach (var b in _binds)
            {
                b.ActiveNow = Active(b);
                any |= b.ActiveNow;
            }

            // MAP cursor vector: assembled every frame, even an idle one, so releasing the last
            // direction key still reports (0,0) — the "nothing active" return below is only about
            // skipping the rest of Poll(), not about the cursor. SetCursorVector no-ops on repeat.
            // A deflected axis overrides its two keys for that component (docs/map-cursor.md) — keys
            // and an unbound/centered axis both read as 0, so "axis nonzero" is exactly "axis wins".
            float cx = 0, cy = 0;
            if (_cursorLeft!.ActiveNow)  cx -= 1;
            if (_cursorRight!.ActiveNow) cx += 1;
            if (_cursorUp!.ActiveNow)    cy -= 1;
            if (_cursorDown!.ActiveNow)  cy += 1;
            float ax = ReadAxis(_cursorAxisH!);
            float ay = ReadAxis(_cursorAxisV!);
            if (ax != 0f) cx = ax;
            if (ay != 0f) cy = ay;
            TelemetryServer.GetRemoteCursorState(out float rcx, out float rcy, out bool remoteCursorSelectHeld);
            cx = ClampUnit(cx + rcx);
            cy = ClampUnit(cy + rcy);
            TelemetryServer.SetCursorVector(cx, cy);

            // Cursor Select's LIVE held state (not the edge above) — reported every frame, same
            // reasoning as the vector: a page needs to see it go true→false to tell a tap from a hold
            // (docs/page-cursor.md), which an edge-only counter can't express.
            TelemetryServer.SetCursorSelectHeld(Active(_cursorSelect!, edgeOverride: false) || remoteCursorSelectHeld);

            // PAD cursor -> manual TGP camera (docs/tgp-manual-control.md's PAD Cursor consolidation
            // plan): receives the cursor vector/zoom while it holds SOI (IsTgpSoi — either its own
            // synthetic ring entry directly, or an ordinary pane/portal that's showing the TGP page,
            // since that page IS this camera's display) — same unconditional-every-frame pattern as
            // the cursor vector above, so losing SOI on a held key/axis reports 0 instead of leaving
            // the camera slewing on stale input ("headless" mode holds its last aim, it doesn't keep
            // listening). Y is negated: screen-space cursor Y grows downward (Cursor Down is +1), but
            // SetPan's Y is elevation-positive-up.
            bool tgpSoi = TelemetryServer.IsTgpSoi;
            TgpManualControl.SetPan(tgpSoi ? cx : 0f, tgpSoi ? -cy : 0f);
            // Merged with a remote press the same way Cursor Select is above — held state, not a
            // one-shot /command, since both the camera zoom rate and the tgpSoi-less MapAction edge
            // below need to see it stay true for as long as the remote browser holds the key.
            bool zoomInNow  = _cursorZoomIn!.ActiveNow  || TelemetryServer.GetRemoteFireState("zoom-in");
            bool zoomOutNow = _cursorZoomOut!.ActiveNow || TelemetryServer.GetRemoteFireState("zoom-out");
            TgpManualControl.SetZoom(1, tgpSoi && zoomInNow);
            TgpManualControl.SetZoom(-1, tgpSoi && zoomOutNow);
            // A live source is "bound at all", distinct from ReadAxis's 0 return (which also means
            // "centered" for a bound axis, not just "unbound"). TgpManualControl applies
            // the axis only when it moves, so Cursor Zoom In/Out can coexist while the axis is stationary.
            TgpManualControl.SetZoomAxis(
                tgpSoi && _cursorZoomAxis!.Live.Count > 0 ? (float?)ReadAxis(_cursorZoomAxis) : null);

            // Cursor Zoom In/Out also drive the MAP-style zoom for any OTHER focused display (MAP
            // itself, or TGT/RDR/WPT/HUD's own scroll/step repurposing of the same "zoom-in"/
            // "zoom-out" map-act — docs/page-cursor.md). Unlike the camera's held rate above,
            // MapAction wants one discrete press per tap, so the rising edge is tracked manually
            // here — these binds are edge:false, so Poll() owns the whole gesture itself.
            if (!tgpSoi)
            {
                if (zoomInNow  && !_prevCursorZoomIn)  TelemetryServer.MapAction("zoom-in");
                if (zoomOutNow && !_prevCursorZoomOut) TelemetryServer.MapAction("zoom-out");
            }
            _prevCursorZoomIn  = zoomInNow;
            _prevCursorZoomOut = zoomOutNow;

            // Combat-mode tap/hold binds (docs/radar-master-arms.md) — run every frame, same reasoning
            // as the cursor vector above: a release on an otherwise-idle frame must still reset
            // PressStartTime, or the next tap on that bind would misread as an instant hold. Read once
            // and pass through rather than each PollTapHold call reading Time.unscaledTime itself —
            // it cannot change within a frame (docs/plugin-efficiency-audit.md finding 02).
            float now = Time.unscaledTime;
            PollTapHold(_combatModeAa!, now, onTap: () => SetCombatMode(CombatMode.AirToAir),
                                              onHold: () => SetCombatMode(CombatMode.All));
            PollTapHold(_combatModeAg!, now, onTap: () => SetCombatMode(CombatMode.AirToGround),
                                              onHold: () => SetCombatMode(CombatMode.All));

            // Previous Waypoint / Steer Point (W-) — same tap/hold shape as the combat-mode pair
            // above. Both outcomes are broadcast-only, same as every other MAP bind: the actual
            // mutation happens client-side (map.js), which the physical keybind never touches
            // directly, whichever browser currently holds SOI reacts to the broadcast.
            PollTapHold(_mapWaypointPrev!, now, onTap:  () => TelemetryServer.MapAction("waypoint-prev"),
                                                 onHold: () => TelemetryServer.MapAction("waypoint-reset"));

            bool remoteGun = TelemetryServer.GetRemoteFireState("gun");
            bool remoteRelease = TelemetryServer.GetRemoteFireState("release");
            bool remoteReleaseSingle = TelemetryServer.GetRemoteFireState("release-single");
            bool remoteJammerPod = TelemetryServer.GetRemoteFireState("jammer-pod");
            bool anyRemoteFire = remoteGun || remoteRelease || remoteReleaseSingle || remoteJammerPod;

            if (!any && !anyRemoteFire) return;   // common case — nothing this frame

            // Aircraft-free binds first (SOI): they drive the mod's own displays, so they have to work
            // at the main menu — the aircraft check below would otherwise swallow them.
            foreach (var b in _binds)
                if (b.ActiveNow && b.DriveFree != null) b.DriveFree();

            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.disabled) return;

            if ((_gunTrigger?.ActiveNow ?? false) || remoteGun) WeaponSelectors.FireGun(ac);
            if ((_weaponRelease?.ActiveNow ?? false) || remoteRelease) WeaponSelectors.FireRelease(ac);
            if ((_weaponReleaseSingle?.ActiveNow ?? false) || remoteReleaseSingle) WeaponSelectors.FireReleaseSingle(ac);
            if ((_jammerPod?.ActiveNow ?? false) || remoteJammerPod) WeaponSelectors.FireJammerPod(ac);

            foreach (var b in _binds)
                if (b.ActiveNow && b.Drive != null && !IsCombinedFireBind(b)) b.Drive(ac);
        }

        private static bool IsCombinedFireBind(BindDef b) =>
            ReferenceEquals(b, _gunTrigger) || ReferenceEquals(b, _weaponRelease) ||
            ReferenceEquals(b, _weaponReleaseSingle) || ReferenceEquals(b, _jammerPod);

        private static float ClampUnit(float value)
        {
            if (value < -1f) return -1f;
            if (value > 1f) return 1f;
            return value;
        }

        // Dedicated gear raise/lower, mirroring the stock toggle (PilotPlayerState.cs): only changes a
        // fully locked gear, and only while airborne (radarAlt > 0.2 — the game's anti-ground-collapse
        // guard). SetGear is the canonical, network-correct entry. A gear mid-transition (Extending/
        // Retracting) matches neither locked state and is left alone — exactly the requested no-op spec.
        internal static void DriveGear(Aircraft ac, bool up, bool down)
        {
            if (ac.radarAlt <= 0.2f) return;
            if (up   && ac.gearState == LandingGear.GearState.LockedExtended)  ac.SetGear(false);   // raise if down
            if (down && ac.gearState == LandingGear.GearState.LockedRetracted) ac.SetGear(true);    // lower if up
        }

        // Steps TargetFocus using the player's own weaponManager lock order, reaching every open
        // TGT/FCR/HSD page regardless of SOI. Internal, not private, so remote/WSO map.action posts
        // get the same shared-focus effect a physical press does.
        internal static void CycleTargetFocus(int dir)
        {
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.weaponManager == null) return;
            TargetFocus.Cycle(dir, TelemetryReader.TargetIds(ac.weaponManager.GetTargetList()));
        }

        // Direct, not a blind toggle: only calls the game's Cmd when the state actually needs to
        // change, so pressing "on" while already on (or "off" while already off) is a clean no-op —
        // same reasoning as DriveGear above. CmdToggleRadar()/CmdToggleIgnition() only flip whatever
        // the current state is; there's no direct "set" call on the game side.
        internal static void SetRadar(Aircraft ac, bool on)
        {
            if (ac.radar != null && ac.radar.activated != on) ac.CmdToggleRadar();
        }
        internal static void SetEngine(Aircraft ac, bool on)
        {
            if (ac.Ignition != on) ImmersionState.ToggleIgnition(ac);
        }

        // issue #84 — flips the game's own PlayerSettings.unitSystem, the same field the native
        // Gameplay options menu's Unit System dropdown sets, so it drives every native readout
        // (UnitConverter.*, cockpit HUD) and NOXMFD's own RDR/HSD pages (RdrMetric/state.metric
        // already mirror this same field) with no new telemetry needed. Also written to PlayerPrefs,
        // matching GameplayMenu.ApplySettings — PlayerSettings.LoadPrefs() re-reads it whenever that
        // menu closes, which would otherwise silently revert this toggle back to the last saved value.
        // Also the entry point for CommandDispatcher's units.toggle (remote-keybind twin).
        internal static void ToggleUnits()
        {
            var next = PlayerSettings.unitSystem == PlayerSettings.UnitSystem.Metric
                ? PlayerSettings.UnitSystem.Imperial
                : PlayerSettings.UnitSystem.Metric;
            PlayerSettings.unitSystem = next;
            // The live toggle above already took effect regardless of what happens below — only the
            // "survives a Gameplay-menu open/close or a restart" guarantee rides on this write, so a
            // failure here (e.g. a full or read-only PlayerPrefs store) is logged, not fatal.
            try
            {
                PlayerPrefs.SetInt("UnitSystem", (int)next);
                PlayerPrefs.Save();
            }
            catch (Exception ex)
            {
                Plugin.Log?.LogWarning($"[NOXMFD] Toggle Units: PlayerPrefs write failed, live toggle still applied but won't persist: {ex}");
            }
        }

        // Sets combat mode and, on a live aircraft, lets WeaponSelectors auto-switch away from a
        // weapon the new mode just disabled (docs/radar-master-arms.md, issue #32) — e.g. tapping
        // A/A while a bomb or A/G missile is selected. Runs before Poll()'s own GetLocalAircraft
        // fetch further down, so it fetches its own reference; a no-op at the main menu. Internal,
        // not private — also the entry point for CommandDispatcher's combat-mode.set (the WPN page's
        // own A/A · A/G controls, bezel and F-35 alike), so the auto-switch applies everywhere
        // combat mode can change, not just the physical keybind.
        internal static void SetCombatMode(CombatMode mode)
        {
            ImmersionState.CombatMode = mode;
            // Snapshot BEFORE the weapon auto-switch below — it can trigger the game's own
            // HUDOptions.AutomaticToggle (any weapon-station selection change does, not just a
            // pilot's own click), which changes the HUD filter values regardless of whether the
            // HUD-filters-on-combat-mode feature is even turned on. See UndoNativeAutoToggleIfOff.
            HudCombatModeFilters.CaptureBeforeSwitch();
            if (GameManager.GetLocalAircraft(out Aircraft ac) && ac != null && !ac.disabled)
                WeaponSelectors.OnCombatModeChanged(ac, mode);
            // HUD OPTIONS filter automation (issue #50) — runs on EVERY call, not just an actual
            // transition: re-pressing an already-active A/A or A/G is the documented way to reload
            // that mode's HUD preset after tweaking filters by hand mid-mode, so a repeat press must
            // re-force it rather than no-op.
            HudCombatModeFilters.OnCombatModeChanged(mode);
            // With the toggle OFF, the weapon auto-switch above still changes HUD values via the
            // game's own native AutomaticToggle — undo that side effect when this feature isn't
            // opted into. No-op when the toggle is ON (OnCombatModeChanged already applied the
            // intended state above).
            HudCombatModeFilters.UndoNativeAutoToggleIfOff();
        }

        // Tap/hold binds (docs/radar-master-arms.md, issue #32 — currently just A/A and A/G, which
        // have no stock "reset combat mode" bind to fall back on; Master Arm/Radar/Engine turned out
        // not to need this, since the game's own single-toggle bind already covers that case) — a tap
        // and a hold are two DIFFERENT actions, unlike the held-repeat binds above (Jammer, Flares)
        // where the same action just re-fires every frame held. Nothing in this codebase already
        // distinguishes tap from hold this way: TGT's PAD-cursor tap/long-press (docs/page-cursor.md)
        // is decided CLIENT-SIDE in JS off a raw held flag the plugin streams — that doesn't apply
        // here, since there's no page involved for a physical keybind press. So this tracks
        // press-start time directly on the bind's own scratch fields (PressStartTime/HoldFired): onTap
        // fires the instant the bind is pressed; onHold fires once if still held past HoldSeconds.
        // Must be called every frame for every tap/hold bind regardless of ActiveNow — see the call
        // site in Poll(), before the "nothing active" early return — so a release on an otherwise-idle
        // frame still resets PressStartTime.
        private static void PollTapHold(BindDef b, float now, Action onTap, Action onHold)
        {
            var ev = KeybindTapHold.Poll(b.ActiveNow, now, ref b.PressStartTime, ref b.HoldFired);
            if (ev == KeybindTapHold.Event.Tap) onTap();
            else if (ev == KeybindTapHold.Event.Hold) onHold();
        }

        // Shared by bind capture and the search probe. Gives Rewired a few frames after the
        // background-input flip, records every button already held (latched switches) as excluded, then
        // reports the first button that goes down. Both indices are exactly what JoyBtn() reads back;
        // `joy` is the 0-based position in Rewired's list, as in LiveBind.
        private static bool ScanFreshButton(out int button, out int joy)
        {
            button = joy = -1;
            if (!ReInput.isReady) return false;
            IList<Joystick> joys = ReInput.controllers.Joysticks;

            if (_captureSettle > 0)
            {
                if (--_captureSettle == 0)
                    for (int i = 0; i < joys.Count; i++)
                        for (int b = 0; b < joys[i].buttonCount; b++)
                            if (joys[i].GetButton(b)) _latched.Add((i, b));
                return false;
            }

            int only = InputLayerStore.JoyOf(_captureDevice);
            for (int i = 0; i < joys.Count; i++)
            {
                if (_captureDevice.Length > 0 && i != only) continue;
                Joystick stick = joys[i];
                for (int b = 0; b < stick.buttonCount; b++)
                {
                    if (!stick.GetButton(b)) { _latched.Remove((i, b)); continue; }   // seen up → capturable again
                    if (_latched.Contains((i, b)) || !stick.GetButtonDown(b)) continue;
                    button = b; joy = i;
                    return true;
                }
            }
            return false;
        }

        // Whether a bind has this button in the layer the capture is for.
        private static Func<BindDef, bool> UsesButton(int joy, int button)
        {
            Dictionary<string, List<LiveBind>> live = InputLayerStore.LiveIn(_captureLayer);
            return b => live.TryGetValue(b.Id, out List<LiveBind>? on) && on.Exists(l => l.Joy == joy && l.Button == button);
        }

        // Runs on the main-thread Poll while a joy capture is armed. Writes the first joystick button that
        // goes down into the armed bind, on the device it came from, and disarms.
        private static void CaptureJoyButton()
        {
            if (!ScanFreshButton(out int btn, out int joy)) return;
            BindDef target = _capturing!;
            string label = InputLayerStore.ButtonLabel(joy, btn);
            Func<BindDef, bool> uses = UsesButton(joy, btn);
            if (!Taken(target, uses) &&
                !(_captureAsk && HoldConflict(target, "joy", uses,
                    new PendingConflict { Layer = _captureLayer, Device = _captureDevice, Button = btn, Joy = joy, ButtonLabel = label })))
            {
                InputLayerStore.Set(_captureLayer, target.Id, _captureDevice, joy, new DeviceBind { Button = btn });
                Plugin.Log?.LogInfo($"[NOXMFD] captured joy[{joy}] '{ReInput.controllers.Joysticks[joy].name}' button {btn} for keybind '{target.Id}'.");
            }
            Disarm();   // also restores the background-input overrides
        }

        // Runs on the main-thread Poll while the search probe is armed: publishes the first fresh button
        // as LastPress instead of binding it, so the page can show what that button is bound to.
        private static void ProbeJoyButton()
        {
            if (!ScanFreshButton(out int btn, out int joy)) return;
            _pressLabel = InputLayerStore.ButtonLabel(joy, btn);
            _pressBinds = _binds.Where(UsesButton(joy, btn)).Select(b => b.Id).ToArray();
            _pressSeq++;   // last, so a reader seeing the new seq sees the new button
            Plugin.Log?.LogInfo($"[NOXMFD] search probe saw joy[{joy}] '{ReInput.controllers.Joysticks[joy].name}' button {btn}.");
            Disarm();
        }

        // Runs on the main-thread Poll while an axis capture is armed. Settle window matches button
        // capture's, but "moved" here means deflected past AxisCaptureThreshold FROM the rest position
        // snapshotted at the end of settling — a HOTAS axis usually isn't centered at rest (a throttle
        // rarely is), so measuring from zero would either capture immediately (an off-center rest
        // already past the threshold) or never (a rest near ±1 with nowhere left to deflect FROM zero).
        private static void CaptureAxis()
        {
            if (!ReInput.isReady) return;
            IList<Joystick> joys = ReInput.controllers.Joysticks;

            if (_axisSettle > 0)
            {
                if (--_axisSettle == 0)
                    for (int i = 0; i < joys.Count; i++)
                        for (int a = 0; a < joys[i].axisCount; a++)
                            _axisRest[(i, a)] = joys[i].GetAxis(a);
                return;
            }

            int only = InputLayerStore.JoyOf(_captureDevice);
            for (int i = 0; i < joys.Count; i++)
            {
                if (_captureDevice.Length > 0 && i != only) continue;
                Joystick joy = joys[i];
                for (int a = 0; a < joy.axisCount; a++)
                {
                    float rest = _axisRest.TryGetValue((i, a), out float r) ? r : 0f;
                    if (Math.Abs(joy.GetAxis(a) - rest) < AxisCaptureThreshold) continue;
                    InputLayerStore.Set(_captureLayer, _capturingAxis!.Id, _captureDevice, i, new DeviceBind { Axis = a });
                    Plugin.Log?.LogInfo($"[NOXMFD] captured joy[{i}] '{joy.name}' axis {a} for keybind '{_capturingAxis.Id}'.");
                    Disarm();
                    return;
                }
            }
        }

        // Is this bind active this frame? A keyboard/mouse key OR an explicit Rewired joystick button
        // index. edge=false → held (the CM keys); edge=true → pressed-this-frame (the gear keys).
        // Joystick KeyCodes inside the KeyboardShortcut are ignored — those go through the Rewired
        // index instead. An axis-only bind has no digital press to report — Poll()
        // reads its analog value separately. edgeOverride lets a caller read a bind's LIVE held state
        // regardless of its own Edge mode (used for cursor-select: edge:true drives its instant-select
        // action, but Poll() also wants its continuous held state every frame — see docs/page-cursor.md).
        //
        // Reads Unity's raw Input.GetKey/GetKeyDown directly rather than KeyboardShortcut.IsPressed()/
        // IsDown() — BepInEx's own IsPressed()/IsDown() require that NO OTHER keyboard key is
        // currently held besides this shortcut's own MainKey+Modifiers, treating any other key — even
        // one with nothing to do with this shortcut, like a flight-control key — as disqualifying,
        // which otherwise silently blocks a countermeasure key while a WASD flight key is held. That's
        // a sensible default for a
        // one-off UI hotkey (avoids firing a plain "F" shortcut when the user is really pressing a
        // longer chord that happens to include F), but wrong for gameplay keybinds meant to fire WHILE
        // flight-control keys are held. ModifiersHeld still honors any configured Modifiers manually,
        // so nothing is lost — just the "and nothing else is held" restriction.
        private static bool Active(BindDef bind, bool? edgeOverride = null)
        {
            if (!bind.HasKey) return false;
            bool edge = edgeOverride ?? bind.Edge;
            if (KeyActive(bind, edge)) return true;
            for (int i = 0; i < bind.Live.Count; i++)
                if (JoyBtn(bind.Live[i].Joy, bind.Live[i].Button, edge)) return true;
            return false;
        }

        private static bool KeyActive(BindDef bind, bool edge)
        {
            KeyboardShortcut sc = bind.Key;
            KeyCode k = sc.MainKey;
            return k != KeyCode.None && k < KeyCode.JoystickButton0 && !Typing() &&
                   (edge ? Input.GetKeyDown(k) : Input.GetKey(k)) && ModifiersHeld(sc) && !Shadowed(bind, sc);
        }

        // Tells an open KEY page which bound keys and which joystick buttons go down, and which axes move.
        // Its browser reads the keyboard itself while it has focus; the keys here cover the game having it.
        private static void TrackPresses()
        {
            long now = NowMs();
            if (!PressedInputs.Watched(now) || !ReInput.isReady) { PressedInputs.ForgetAxes(); return; }
            // Rewired reads every axis as 0 while it ignores the joysticks.
            bool deaf = !Application.isFocused && ReInput.configuration.ignoreInputWhenAppNotInFocus;
            if (deaf) PressedInputs.ForgetAxes();
            foreach (BindDef b in _binds)
                if (b.HasKey && KeyActive(b, edge: true)) PressedInputs.Press("key:" + InputLayerStore.KeyOf(null, b.Id), now);
            IList<Joystick> joys = ReInput.controllers.Joysticks;
            for (int j = 0; j < joys.Count; j++)
            {
                Joystick joy = joys[j];
                for (int i = 0; i < joy.buttonCount; i++)
                    if (joy.GetButtonDown(i))
                        foreach (string column in InputLayerStore.ColumnsOf(j)) PressedInputs.Press(column + ":B" + i, now);
                for (int a = 0; !deaf && a < joy.axisCount; a++)
                {
                    float value = joy.GetAxis(a);
                    if (PressedInputs.AxisMoved(joy.id, a, value, now))
                        foreach (string column in InputLayerStore.ColumnsOf(j)) PressedInputs.Press(column + ":A" + a, now, value);
                }
            }
            PressedInputs.Publish(now, deaf);
        }

        internal static string Pressed() => PressedInputs.Ask(NowMs());   // any thread

        // The pilot is typing — chat open, or a text field focused (mission editor). The game disables
        // its own keyboard/mouse Rewired maps while chat is open (ChatBox.OnEnable), but these binds
        // read Unity's Input directly and would otherwise fire on chat keystrokes. Keyboard/mouse only,
        // like the game: joystick maps stay live during chat, so a HOTAS button still fires.
        private static bool Typing() =>
            CursorManager.GetFlag(CursorFlags.Chat) || NuclearOption.MissionEditorScripts.InputFieldChecker.InsideInputField;

        // Either side of each configured modifier counts (see ChordModifiers).
        private static bool ModifiersHeld(KeyboardShortcut sc) =>
            sc.Modifiers.All(m => Input.GetKey(m) || Input.GetKey(OtherSide(m)));

        // Most specific wins: a bind on 1 doesn't fire while Alt+1 is pressed if another bind has
        // Alt+1 — but still fires with Alt held when nothing claims that chord, so a held modifier
        // (e.g. for flight) never blocks an ordinary key. keybinds-keymap.js's eventKeys mirrors this
        // in the browser. Only evaluated when this bind's own key is already down.
        private static bool Shadowed(BindDef bind, KeyboardShortcut sc)
        {
            int mine = sc.Modifiers.Count();
            foreach (BindDef o in _binds)
            {
                if (o == bind) continue;
                KeyboardShortcut osc = o.Key;
                if (osc.MainKey == sc.MainKey && osc.Modifiers.Count() > mine && ModifiersHeld(osc)) return true;
            }
            return false;
        }

        // Reads a bind's analog axis, deadzoned and inverted, folded straight into the cursor vector —
        // 0 means "no axis bound, centered, or within the deadzone," which Poll() treats as "the keys
        // decide this component" (see the doc's "keys and axes coexist" note).
        // Small — this is a cursor, not a flight control: the pilot wants fine, slow slew available
        // near centre, and a stick good enough to bind here doesn't drift much. Raise it only if a
        // centred stick makes the crosshair wander. The response curve below covers most of what a
        // deadzone would otherwise be doing, since it already flattens the bottom of the travel.
        private const float AxisDeadzone = 0.03f;
        // Response curve. Full deflection always means full CURSOR_SPEED — the curve only shapes
        // everything below it: at 1 the axis is linear, at 2 half travel gives a quarter speed, at
        // 2.5 about a sixth. Higher trades top-end reach for fine placement near centre. Currently
        // linear so the other cursor changes can be judged without it in the way.
        private const float AxisCurve = 1f;
        private static float ReadAxis(BindDef bind)
        {
            if (bind.Live.Count == 0 || !ReInput.isReady) return 0f;
            IList<Joystick> joys = ReInput.controllers.Joysticks;
            float raw = 0f;
            for (int i = 0; i < bind.Live.Count; i++)   // the most deflected device wins
            {
                LiveBind l = bind.Live[i];
                if (l.Joy >= joys.Count || l.Axis < 0 || l.Axis >= joys[l.Joy].axisCount) continue;
                float v = joys[l.Joy].GetAxis(l.Axis);
                if (Math.Abs(v) > Math.Abs(raw)) raw = l.Invert ? -v : v;
            }
            float mag = Math.Abs(raw);
            if (mag < AxisDeadzone) return 0f;
            // Rescale the live part of the travel back to a full 0..1 rather than returning the raw
            // value: otherwise the first movement past the deadzone jumps straight to AxisDeadzone
            // speed instead of easing up from nothing, which is the sub-pixel control the pilot
            // reaches for the axis to get. Sign is carried separately so both directions ease alike.
            float norm = (mag - AxisDeadzone) / (1f - AxisDeadzone);
            return Math.Sign(raw) * (float)Math.Pow(norm, AxisCurve);
        }

        // Reads an explicit Rewired button index (the number capture writes) on the device at 0-based
        // `joy`. edge selects GetButtonDown (tap) vs GetButton (held).
        private static bool JoyBtn(int joy, int button, bool edge)
        {
            if (button < 0 || !ReInput.isReady) return false;
            IList<Joystick> joys = ReInput.controllers.Joysticks;
            return joys != null && joy < joys.Count && ButtonState(joys[joy], button, edge);
        }

        private static bool ButtonState(Joystick joy, int button, bool edge) =>
            joy != null && button >= 0 && button < joy.buttonCount &&
            (edge ? joy.GetButtonDown(button) : joy.GetButton(button));

        // A remote /keybinds browser repeats cm.deploy every 120 ms while its key is held
        // (remote-keybinds.js REPEAT_MS), so each command holds the trigger a little longer than that.
        private const float RemoteCmHold = 0.25f;

        // cm.deploy from a remote browser (CommandDispatcher).
        internal static void DriveCountermeasure(Aircraft ac, byte category) => HoldCountermeasure(category, RemoteCmHold);

        // Asks for this countermeasure's trigger to be held until `seconds` from now — 0 = this frame
        // only, for a local key that re-asks every frame it's held. ReconcileCountermeasure acts on it.
        private static void HoldCountermeasure(byte category, float seconds) =>
            _cmHold.Request(category, Time.unscaledTime, seconds);

        private static readonly CountermeasureHold _cmHold = new CountermeasureHold();
        private static int _cmHeldIndex = -1;           // station index whose trigger we hold, -1 = none
        private static Aircraft? _cmAircraft;

        // True while a countermeasure key holds this aircraft's trigger — the Countermeasures prefix in
        // HarmonyPatches then skips the stock loop's per-frame release.
        internal static bool HoldsCountermeasure(Aircraft ac) => _cmHeldIndex >= 0 && ReferenceEquals(ac, _cmAircraft);

        // Once per frame, before this frame's binds run: acts on last frame's requests, so a released
        // key lets go one frame late. Calls Countermeasures only on a change — on a client each call
        // is a ServerRpc.
        private static void ReconcileCountermeasure(float now)
        {
            bool want = _cmHold.Poll(now);
            if (!want && _cmHeldIndex < 0) return;
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (!ReferenceEquals(ac, _cmAircraft)) { _cmAircraft = ac; _cmHeldIndex = -1; }
            if (ac == null) return;
            CountermeasureManager mgr = ac.countermeasureManager;
            int idx = want && mgr != null && !ac.disabled ? IndexOfCategory(mgr, _cmHold.Category) : -1;
            if (idx == _cmHeldIndex) return;
            int prev = _cmHeldIndex;
            _cmHeldIndex = idx;   // before the call, so a release isn't skipped by our own prefix
            try { ac.Countermeasures(idx >= 0, (byte)(idx >= 0 ? idx : prev)); }
            catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] CM keybind (cat={_cmHold.Category}) threw: {ex.Message}"); }
        }

        // Finds the station index whose first countermeasure is the requested category. Mirrors the
        // read-path reflection in TelemetryReader.GetSelectedCmCategory — both go through the shared
        // CmReflection since the station list and each station's countermeasure are both private.
        // Returns -1 if no station matches.
        private static int IndexOfCategory(CountermeasureManager mgr, byte category)
        {
            try
            {
                IList? list = CmReflection.GetStations(mgr);
                if (list == null || list.Count == 0) return -1;

                for (int i = 0; i < list.Count; i++)
                {
                    object station = list[i];
                    if (station == null) continue;
                    Countermeasure? cm = CmReflection.GetFirstCountermeasure(station);
                    if (cm == null) continue;
                    if (category == Flare  && cm is FlareEjector) return i;
                    if (category == Jammer && cm is RadarJammer)  return i;
                }
                return -1;
            }
            catch { return -1; }
        }
    }
}
