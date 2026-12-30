using System;
using System.Collections.Generic;

namespace NOXMFD
{
    // The web client POSTs JSON commands to /command; CommandEndpoint parses + queues them on a
    // server thread, and this dispatcher drains the queue on the Unity main thread (called from
    // TelemetryReader.Update) and runs the matching handler.
    //
    // Handlers MUST only run on the main thread (they touch game state), keep themselves
    // idempotent, validate against live state, and prefer the game's own high-level input methods
    // (e.g. CombatHUD.SelectUnit) over low-level setters so the in-cockpit side effects — marker
    // colour, audio, map sync — come along for free.

    // Wire envelope: { "cmd": "target.select", "id": 1234 }. Deliberately FLAT — every field is a
    // top-level primitive. Unity's JsonUtility reliably populates top-level fields of a
    // [Serializable] class but is flaky deserializing nested [Serializable] objects in the game's
    // Mono runtime (it silently leaves a nested args.id at 0). So all command params live here as a
    // flat union; each handler reads the fields it cares about, and absent ones default to 0.
    // Every field below is populated by UnityEngine.JsonUtility.FromJson via reflection, which the
    // compiler can't see through — hence CS0649 ("never assigned"), suppressed for the whole class
    // rather than per-field.
#pragma warning disable CS0649
    [Serializable]
    internal class CommandEnvelope
    {
        public string? cmd;
        public long   id;      // target unit persistentID (target.select / target.deselect)
        public string? wname;  // weapon type name (weapon.select) — matches LoadoutEntry.Name
                                // wpt.* : route/waypoint/steer-point display name
                                // preset.save / preset.rename : preset name
                                // master-mode.save : mode name
                                // screen.name / screen.rename : the screen's name
                                // rates.set TGP resolution/quality groups: their stable wire names
                                // rates.set (group "tgpSuppressNative" / "mapShowPlayerNames" / "mapCallsignColors" / "mapBlendOverlaps") : "on" | anything else
                                // rates.set (group "mapFilteredContacts") : "dark" | "game" | "bright"
                                // soi.page : the page name the reported pane is showing
        public string? group;  // tgt.set / tgt.only : "faction" | "category" | "vehicle"
                                // combat-mode.set : "all" | "aa" | "ag"
                                // keybind.resolve : "keep" | "replace" | "cancel"
                                // keybind.arm-* / clear-* / set-axis-invert : device id ("" = any)
                                // avn.toggle : "gear" | "radar" | "guns" | "eng" | "assist" | "nvg" |
                                //              "lights" | "turret"
        public int    index;   // tgt.set / tgt.only : toggle index within the group
                                // wpt.* : waypoint index, or a +-1 direction (cycle-route/step-waypoint)
                                // preset.rename / preset.delete / preset.load : slot number 1-5
                                // preset.save / tgt-preset.save : optional slot number 1-5 (absent = the current slot)
                                // master-mode.* : slot number 1-5
                                // sqd.create / sqd.set-callsign : the squad's flight number 1-9
                                // (Squadron Callsign System, docs/squadron-transport.md) — editable
                                // later via sqd.set-callsign too, not fixed for the squad's life
                                // sqd.set-self-callsign : the pilot's own callsign flight 1-9 (issue #107)
                                // tgp.zoom.set : +1 = zoom in, -1 = zoom out (TgpManualControl.SetZoom's
                                // dir). tgp.zoom.step : same +1/-1 meaning, routed by mode to
                                // TgpManualControl.StepZoom or TgpLockZoom.StepZoom (issue #83)
                                // tgt.sort : +1 = ascending, -1 = descending
                                // rates.set (group "mapContactOpacity") : percent, 50-100
                                // hsd.set-view : desired range-ladder index (hsd.js's own rangeIdx,
                                // 0-4 into whichever of CEN_RANGE_NM/DEP_RANGE_NM the mode selects)
        public bool   on;      // tgt.set / tgt.laser / tgt.hud / wpt.replace-steerpoint : desired toggle state
                                // keybind.set-key / keybind.arm-joy : true = ask (keybind.resolve) when
                                // another bind already uses the value, instead of sharing it
                                // tgp.ir.set : desired IR state (true = IR, false = COLOR)
                                // tgp.view.set : desired view state (true = STV, false = WTV)
                                // tgp.zoom.set : held state — true on press, false on release
                                // td.accept : true = REPLACE (drop every current lock first), false = ADD
                                // td.auto-accept : desired AUTO ACCEPT state
                                // soi.include : desired included state (true = back in the SOI ring)
                                // hsd.set-view : desired mode (true = DEP, false = CEN)
                                // sqd.favorite-callsign : true = pin, false = unpin
        public string? bind;   // keybind.* : BindDef id ("flares", "gear-up", ...)
                                // wpt.* : route or steer-point id ("" = clear selection)
        public string? layer;  // keybind.* / inputdevice.* : the input layer an edit belongs to ("" = the game's)
        public string? key;    // keybind.set-key : Unity KeyCode name ("" or "None" clears)
                                // tgt.sort : "" (lock order) | "n" | "src" | "r"
        public string? cid;    // soi.panes / soi.page / soi.include : which instance is reporting
                                // (a POST isn't tied to its /stream)
        public int    n;       // soi.panes : how many focusable surfaces that instance now shows
                                // sqd.set-self-callsign : the pilot's own callsign number 1-9
                                // soi.page / soi.include : which of that instance's surfaces (pane index)
                                // wpt.reorder-waypoint : the "to" index
        public float  hz;      // rates.set : desired rate in Hz (group picks which — "fast" | "contact" | "tgp")
        public float  x;       // cursor.set : live cursor velocity X [-1,1]; tgp.pan.set : held deflection
        public float  y;       // cursor.set : live cursor velocity Y [-1,1]; tgp.pan.set : same, down positive
        public string peer;    // sqd.invite / sqd.relinquish / sqd.accept / sqd.decline / sqd.kick /
                               // td.cell / td.column / td.designate : a SteamID64,
                               // as text — a string, not a long, because a 17-digit SteamID64 exceeds
                               // what JavaScript's Number can represent exactly
                               // (docs/squadron-transport.md). Empty on sqd.relinquish means
                               // "auto-pick the oldest member." sqd.accept/sqd.decline use it to pick
                               // which queued incoming invite to act on (Squad.cs's _pendingReceived).
        public string name;    // sqd.invite : the target's display name (for the invite envelope
                                // and pendingSent list — cosmetic, the target's own client is
                                // authoritative about its own name)
                                // sqd.create / sqd.set-callsign : the squadron's chosen callsign
                                // sqd.set-self-callsign : the pilot's own callsign
                                // sqd.favorite-callsign : the callsign name to pin or unpin
        public string type;    // sqd.send : payload type ("wpt.route", ...)
        public string payload; // sqd.send : the payload itself (small text only)
        public float  wx;      // wpt.add-waypoint / wpt.add-navigation-point / wpt.add-steerpoint / tgp.slew : floating-origin-corrected X
        public float  wz;      // wpt.add-waypoint / wpt.add-navigation-point / wpt.add-steerpoint / tgp.slew : floating-origin-corrected Z
        public string? text;   // wpt.import* portable JSON, layout.save's DataJson blob, td.designate's payload,
                                // keybind.import's KeybindFile JSON, master-mode.save's {screens, hud, tgt, combat}
                                // theme.set-color : the #rrggbb value; theme.import : the share code
    }
#pragma warning restore CS0649

    internal static class CommandDispatcher
    {
        private static readonly Dictionary<string, Action<CommandEnvelope>> _handlers =
            new Dictionary<string, Action<CommandEnvelope>>(StringComparer.Ordinal)
            {
                { "target.select",   TargetSelect },
                { "target.deselect", TargetDeselect },
                { "weapon.select",   WeaponSelect },
                { "weapon.cycle",    WeaponCycle },
                { "weapon.deploy-cargo", WeaponDeployCargo },
                { "weapon.fire-jato", WeaponFireJato },
                { "cm.deploy",       CountermeasureDeploy },
                { "gear.set",        GearSet },
                { "tgt.set",         TgtSet },
                { "tgt.only",        TgtOnly },
                { "tgt.reset",       TgtReset },
                { "tgt.clear",       TgtClear },
                { "tgt.clear-datalink", TgtClearDatalink },
                { "tgt.clear-stale",    TgtClearStale },
                { "tgt.sort",        TgtSort },
                { "tgt.laser",       TgtLaser },
                { "tgt.hud",         TgtHud },
                { "hud.set",         HudSet },
                { "hud.mode",        HudMode },
                { "declutter.set",   DeclutterSet },
                { "avn.toggle",      AvnToggle },
                { "avn.set",         AvnSet },
                // MAP CFG's and TGP CFG's controls. The old tgpQuality group remains a resolution
                // alias so an older page can still switch between native and the mirror feed.
                { "rates.set",       e => {
                    if (e.group == "tgp") RatesConfig.SetTgpHz(e.hz);
                    else if (e.group == "contact") RatesConfig.SetContactHz(e.hz);
                    else if (e.group == "tgpResolution" || e.group == "tgpQuality") RatesConfig.SetTgpResolution(e.wname ?? "native");
                    else if (e.group == "tgpJpegQuality") RatesConfig.SetTgpJpegQuality(e.wname ?? "mid");
                    else if (e.group == "tgpSuppressNative") RatesConfig.SetTgpSuppressNative(e.wname == "on" || e.on);
                    else if (e.group == "mapShowPlayerNames") RatesConfig.SetMapShowPlayerNames(e.wname == "on" || e.on);
                    else if (e.group == "mapCallsignColors") RatesConfig.SetMapCallsignColors(e.wname == "on" || e.on);
                    else if (e.group == "mapContactOpacity") RatesConfig.SetMapContactOpacity(e.index);
                    else if (e.group == "mapFilteredContacts") RatesConfig.SetMapFilteredContacts(e.wname);
                    else if (e.group == "mapBlendOverlaps") RatesConfig.SetMapBlendOverlaps(e.wname == "on" || e.on);
                    else if (e.group == "fast") RatesConfig.SetFastHz(e.hz);
                    else Plugin.Log?.LogInfo($"[NOXMFD] rates.set: unknown group '{e.group}' — ignored.");
                } },
                { "master-arms.set", e => ImmersionState.MasterArmsOn = e.on },
                { "power.set",       e => ImmersionState.PowerOn = e.on },
                // Squad protocol (docs/squadron-transport.md) — leader/member squad state built on
                // the Squadron transport. Parsing the peer id here (not in Squad) keeps the
                // wire-format tolerance at the trust boundary, where every other command's
                // validation already lives.
                { "sqd.create",     e => Squad.CreateSquad(e.name ?? string.Empty, e.index) },
                { "sqd.invite",     e => { if (TryPeer(e.peer, out ulong p)) Squad.Invite(p, e.name ?? string.Empty); } },
                { "sqd.set-callsign", e => Squad.SetCallsign(e.name ?? string.Empty, e.index) },
                { "sqd.accept",     e => { if (TryPeer(e.peer, out ulong p)) Squad.AcceptInvite(p); } },
                { "sqd.decline",    e => { if (TryPeer(e.peer, out ulong p)) Squad.DeclineInvite(p); } },
                { "sqd.leave",      e => Squad.Leave() },
                { "sqd.relinquish", e => Squad.RelinquishLeadership(TryPeer(e.peer, out ulong p) ? (ulong?)p : null) },
                { "sqd.disband",    e => Squad.Disband() },
                { "sqd.kick",       e => { if (TryPeer(e.peer, out ulong p)) Squad.Kick(p); } },
                { "sqd.set-self-callsign", e => Squad.SetSelfCallsign(e.name ?? string.Empty, e.index, e.n) },
                { "sqd.clear-self-callsign", e => Squad.ClearSelfCallsign() },
                { "sqd.favorite-callsign", e => Squad.SetFavoriteCallsign(e.name ?? string.Empty, e.on) },
                { "sqd.send",       e => Squad.SendData(e.type, e.payload) },
                // Target Designator (issue #47, docs/target-designator.md) — reuses existing
                // envelope fields rather than adding new ones: `id` (target.select's own field) for
                // a target, `index` (preset.load's own "slot number" field) for a squad slot,
                // `peer`+`text` (sqd.invite's peer, wpt.import's text) for one member's designation,
                // `text` alone for a column's JSON id list, `on` for REPLACE vs ADD.
                // Leader-only actions gated here (Squad.IsLeader), same trust-boundary reasoning the
                // sqd.* group's own header comment gives for parsing peer ids at this layer rather
                // than inside Squad/TdStore themselves.
                { "td.cell",                e => { if (Squad.IsLeader && TryPeer(e.peer, out ulong p) && Squad.AllMemberIds().Contains(p)) TdStore.ToggleCell(unchecked((uint)e.id), p); } },
                { "td.row",                 e => { if (Squad.IsLeader) TdStore.ToggleRow(unchecked((uint)e.id), Squad.AllMemberIds()); } },
                { "td.column",              e => { if (Squad.IsLeader && TryPeer(e.peer, out ulong p) && Squad.AllMemberIds().Contains(p)) TdStore.ToggleColumn(p, ParseIds(e.text)); } },
                { "td.clear",               e => { if (Squad.IsLeader) TdStore.ClearOwn(); } },
                { "td.designate",           TdDesignate },
                { "td.accept",              e => TdAccept(replace: e.on) },
                { "td.dismiss",             e => TdStore.ClearDesignated() },
                { "td.auto-accept",         e => { if (TdStore.SetAutoAccept(e.on)) TdAutoAccept(); } },
                // TGP page's CLR/IR button pair (docs/tgp-manual-control.md's NAV additions) —
                // explicit-state twin of the tgp-manual-ir-toggle keybind, same "set" shape as
                // master-arms.set above rather than a blind flip. MAN (the page's own manual-mode
                // button, issue #81) dispatches the blind tgp.manual-toggle below instead: it has
                // no paired "off" button, so there's no second explicit state to set "to".
                { "tgp.ir.set",     e => TgpManualControl.SetIR(e.on) },
                // TGP page's WTV/STV view toggle (issue #81) — same explicit-state shape as
                // tgp.ir.set above. on:true = STV, on:false = WTV (default).
                { "tgp.view.set",   e => TgpSingleTargetView.SetStv(e.on) },
                // Remote-keybind twins of the Manual Control Toggle / Toggle IR / Toggle View
                // keybinds (docs/remote-keybinds.md) — a blind flip, unlike the explicit-state .set
                // commands above, since a remote browser has no reliable read of the current state
                // to send the opposite of.
                { "tgp.manual-toggle", e => TgpManualControl.Toggle() },
                { "tgp.ir-toggle",     e => TgpManualControl.ToggleIR() },
                { "tgp.view-toggle",   e => TgpSingleTargetView.ToggleStv() },
                // Remote-keybind twin of the Snap To Head Tracker keybind.
                { "tgp.snap-headtracker", e => TgpManualControl.SnapToHeadTracker() },
                // Remote-keybind twins of the Full Screen Toggle / Full Screen HUD Toggle keybinds —
                // no page/bezel equivalent exists for these two, unlike Point Track/Manual Reset/
                // Mark Steer Point above.
                { "tgp.fullscreen-toggle",     e => TgpFullScreen.Toggle() },
                { "tgp.fullscreen-hud-toggle", e => TgpFullScreen.ToggleHud() },
                // Remote-keybind twin of the Internal MFD POC Toggle keybind (issue #43 POC).
                { "internal-mfd.poc-toggle", e => InternalMfdController.Toggle() },
                // Remote-keybind twin of the Toggle Units keybind (issue #84).
                { "units.toggle", e => Keybinds.ToggleUnits() },
                // Remote-keybind twin of the Toggle Compact HUD keybind (docs/hud-compact-layout.md).
                { "compact-hud.toggle", e => HudCompactLayout.Toggle() },
                // HSD page's own CEN/DEP mode toggle + range step (hsd.js's saveRange(), the one
                // choke point both mutations funnel through) — reported to the server so
                // InternalMfdHsdPage can track the same view instead of a fixed range/mode, rather
                // than adding new envelope fields.
                { "hsd.set-view", e => HsdViewState.Set(e.on, e.index) },
                // TGP page's STP button and MARK STEER POINT keybind (docs/steer-points.md) — marks
                // whatever TGP is currently showing (a real lock's position, or the manual camera's
                // aim point) as a new steer point, straight into RouteStore. No wire fields at all.
                { "tgp.mark-steerpoint", e => TgpManualControl.MarkSteerPoint() },
                // TGP page's TRK/RST bezel buttons — same actions as the Point Track / Manual
                // Control Reset keybinds, just reachable from the page directly.
                { "tgp.point-track",  e => TgpManualControl.TogglePointTrack() },
                { "tgp.manual-reset", e => TgpManualControl.Reset() },
                // MAP map/grid slew (issue #103): wx/wz is the ground point to look at.
                { "tgp.slew",         e => TgpManualControl.SlewTo(e.wx, e.wz) },
                // Press-and-drag on the TGP page's picture: a held state the page resends while pressed.
                { "tgp.pan.set",      e => TgpManualControl.SetPagePan(ClampUnit(e.x), ClampUnit(e.y)) },
                // TGP page's own Z+/Z- bezel buttons — discrete magnification LEVELS, one jump per
                // command, not the physical Cursor Zoom In/Out keybind's own continuous held rate
                // (tgp.zoom.set below is still that rate, kept for the keybind). The page itself
                // repeats this command at a fixed interval while the bezel button is held (tgp.js),
                // rather than the plugin timing a "held" rate. Routed by mode (issue #83):
                // TgpManualControl.StepZoom while manual control owns the camera, TgpLockZoom's own
                // real-lock override otherwise (docs/tgp-single-target-view.md).
                { "tgp.zoom.step",  e => {
                    if (TgpManualControl.ManualMode) TgpManualControl.StepZoom(e.index);
                    else TgpLockZoom.StepZoom(e.index);
                } },
                // Physical Cursor Zoom In/Out keybind's own continuous held rate — same API/shape
                // as before; unaffected by the bezel buttons switching to discrete steps above.
                { "tgp.zoom.set",   e => TgpManualControl.SetZoom(e.index, e.on) },
                // Routes through Keybinds.SetCombatMode (not a bare assignment) so the WPN page's own
                // A/A / A/G controls get the same weapon auto-switch as the physical keybind — one
                // behavior, one source, not a second copy that could drift from it.
                { "combat-mode.set", e => Keybinds.SetCombatMode(ImmersionState.ParseCombatMode(e.group)) },
                // `layer` is the input layer an edit belongs to ("" = the game's), `group` the device.
                { "keybind.set-key",    e => Log("set-key",    e.bind, Keybinds.SetKeyBind(e.layer ?? string.Empty, e.bind ?? string.Empty, e.key ?? string.Empty, e.on)) },
                { "keybind.arm-joy",    e => Log("arm-joy",    e.bind, Keybinds.ArmJoyCapture(e.layer ?? string.Empty, e.bind ?? string.Empty, e.group ?? string.Empty, e.on)) },
                { "keybind.resolve",    e => Log("resolve",    e.bind, Keybinds.ResolveConflict(e.group ?? string.Empty)) },
                { "keybind.cancel-joy", e => Keybinds.CancelJoyCapture() },
                { "keybind.clear-joy",  e => Log("clear-joy",  e.bind, Keybinds.ClearJoyBind(e.layer ?? string.Empty, e.bind ?? string.Empty, e.group)) },
                // Analog axis capture/clear/invert — the MAP cursor's Horizontal/Vertical rows only;
                // same arm/cancel/clear shape as the joystick-button commands above.
                { "keybind.arm-axis",       e => Log("arm-axis",       e.bind, Keybinds.ArmAxisCapture(e.layer ?? string.Empty, e.bind ?? string.Empty, e.group ?? string.Empty)) },
                { "keybind.cancel-axis",    e => Keybinds.CancelAxisCapture() },
                { "keybind.clear-axis",     e => Log("clear-axis",     e.bind, Keybinds.ClearAxisBind(e.layer ?? string.Empty, e.bind ?? string.Empty, e.group)) },
                { "keybind.set-axis-invert", e => Log("set-axis-invert", e.bind, Keybinds.SetAxisInvert(e.layer ?? string.Empty, e.bind ?? string.Empty, e.group, e.on)) },
                { "keybind.import",          e => Log("import", e.layer, Keybinds.Import(e.layer ?? string.Empty, e.text)) },   // names a bad file's fault itself
                // Input layers and the devices in them (docs/input-layers.md, InputLayerStore). `group` is
                // the layer id, which the browser picks on create, or the device id; `text` the layer to
                // copy, or a connected device's key; assign's `on` = copy, reset's = every layer.
                { "inputlayer.create",  e => Log("layer-create",  e.group, InputLayerStore.Create(e.group, e.wname, e.text)) },
                { "inputlayer.rename",  e => Log("layer-rename",  e.group, InputLayerStore.RenameLayer(e.group, e.wname)) },
                { "inputlayer.delete",  e => Log("layer-delete",  e.group, InputLayerStore.DeleteLayer(e.group)) },
                { "inputlayer.select",  e => Log("layer-select",  e.group, InputLayerStore.SelectLayer(e.group)) },
                { "inputdevice.rename",  e => Log("device-rename",  e.group, InputLayerStore.Rename(e.group, e.wname)) },
                { "inputdevice.hide",    e => Log("device-hide",    e.group, InputLayerStore.Hide(e.group, e.on)) },
                { "inputdevice.reset",   e => Log("device-reset",   e.group, InputLayerStore.Reset(e.layer, e.group, e.on)) },
                { "inputdevice.assign",  e => Log("device-assign",  e.group, InputLayerStore.Assign(e.layer, e.group, e.text, e.on)) },
                { "inputdevice.release", e => Log("device-release", e.group, InputLayerStore.Release(e.group)) },
                { "inputdevice.import",  e => { if (!InputLayerStore.ImportDevices(e.layer, e.text, out string error)) Plugin.Log?.LogWarning($"[NOXMFD] device import refused: {error}."); } },
                // The SET page's ON/OFF settings (docs/settings-page.md): input while unfocused first.
                { "keybind.set-bg-input", e => Keybinds.SetBackgroundInput(e.on) },
                // Immersion start-state settings.
                { "keybind.set-radar-on-start",       e => ImmersionConfig.SetRadarOnOnStart(e.on) },
                { "keybind.set-engine-on-start",      e => ImmersionConfig.SetEngineOnOnStart(e.on) },
                { "keybind.set-master-arms-on-start", e => ImmersionConfig.SetMasterArmsOnOnStart(e.on) },
                { "keybind.set-power-on-start",       e => ImmersionConfig.SetPowerOnOnStart(e.on) },
                // HudCombatModeFilters' own on/off switch — default OFF, unlike the four start-state
                // settings above.
                { "keybind.set-hud-filters-on-combat-mode", e => ImmersionConfig.SetHudFiltersOnCombatMode(e.on) },
                // Battle damage (docs/battle-damage.md) — default OFF too.
                { "keybind.set-battle-damage", e => ImmersionConfig.SetBattleDamage(e.on) },
                // SOI focus — driven from a browser with no controller and no aircraft.
                { "soi.next",           e => TelemetryServer.SoiCycle(1) },
                { "soi.prev",           e => TelemetryServer.SoiCycle(-1) },
                { "soi.action",         e => TelemetryServer.SoiAction(e.wname ?? string.Empty) },
                { "map.action",         MapAction },
                { "cursor.select",      e => TelemetryServer.CursorSelect() },
                { "cursor.set",         CursorSet },
                { "fire.set",           FireSet },
                // A client reports its current surface count so SOI can cycle surfaces, not documents.
                // Carries its own cid — a POST isn't tied to the /stream connection the count belongs to.
                { "soi.panes",          e => TelemetryServer.SetPaneCount(e.cid ?? string.Empty, e.n) },
                // Master mode screens (docs/master-mode.md): each shell reports its name (wname, empty =
                // give me one) and view (group) on connect; the LYT page's naming dialog renames.
                { "screen.name",        e => ScreenNames.Report(e.cid ?? string.Empty, e.wname ?? string.Empty, e.group ?? string.Empty) },
                { "screen.rename",      e => LogMasterMode("rename screen", ScreenNames.Rename(e.cid ?? string.Empty, e.wname ?? string.Empty)) },
                // The SOI-focused shell reports which page its focused surface is showing (n : pane
                // index, wname : page name) — the plugin has no way to know a pane's content on its
                // own. Lets the manual TGP camera also receive PAD Cursor input when the pilot is
                // looking at the external TGP page directly (docs/tgp-manual-control.md's PAD
                // Cursor consolidation plan, TelemetryServer.IsTgpSoi).
                { "soi.page",           e => TelemetryServer.ReportSoiPage(e.cid ?? string.Empty, e.n, e.wname ?? string.Empty) },
                // A browser's LOAD LAYOUT checkbox (issue #58) opting one of its own surfaces in/out
                // of the SOI ring — n : pane index, on : desired included state.
                { "soi.include",        e => TelemetryServer.SetSoiIncluded(e.cid ?? string.Empty, e.n, e.on) },
                // Waypoint/route editing — RouteStore is the plugin's own authoritative route library.
                { "wpt.create",           e => LogWpt("create",           RouteStore.CreateRoute(e.wname ?? string.Empty) != null) },
                { "wpt.rename",           e => LogWpt("rename",           RouteStore.RenameRoute(e.bind ?? string.Empty, e.wname ?? string.Empty)) },
                { "wpt.delete",           e => LogWpt("delete",           RouteStore.DeleteRoute(e.bind ?? string.Empty)) },
                { "wpt.set-active",       e => RouteStore.SetActiveRoute(e.bind ?? string.Empty) },
                { "wpt.clear",            e => RouteStore.ClearRoutes() },
                { "wpt.reset-route",      e => LogWpt("reset-route",      RouteStore.ResetRoute(e.bind ?? string.Empty)) },
                { "wpt.import",           e => LogWpt("import",           RouteStore.ImportRoute(e.text ?? string.Empty)) },
                // bind = optional route id (WPT editing an open, non-active route); empty = the active route
                { "wpt.rename-waypoint",  e => LogWpt("rename-waypoint",  RouteStore.RenameWaypoint(e.index, e.wname ?? string.Empty, e.bind)) },
                { "wpt.reorder-waypoint", e => LogWpt("reorder-waypoint", RouteStore.ReorderWaypoint(e.index, e.n, e.bind)) },
                { "wpt.reset-waypoint",   e => LogWpt("reset-waypoint",   RouteStore.ResetWaypoint(e.index)) },
                { "wpt.remove-waypoint",  e => LogWpt("remove-waypoint",  RouteStore.RemoveWaypoint(e.index, e.bind)) },
                { "wpt.cycle-route",      e => RouteStore.CycleActiveRoute(e.index) },
                { "wpt.step-waypoint",    e => RouteStore.StepWaypoint(e.index) },
                { "wpt.step-navigation",  e => RouteStore.StepNavigation(e.index) },
                { "wpt.add-waypoint",     e => RouteStore.AddWaypoint(e.wx, e.wz, e.wname ?? string.Empty) },
                { "wpt.add-navigation-point", e => RouteStore.AddNavigationPoint(e.wx, e.wz, e.wname ?? string.Empty) },
                { "wpt.add-steerpoint",       e => RouteStore.AddSteerPoint(e.wx, e.wz, e.wname ?? string.Empty) },
                { "wpt.replace-steerpoint",   e => RouteStore.SetReplaceSteerPoint(e.on) },
                { "wpt.rename-steerpoint",    e => LogWpt("rename-steerpoint", RouteStore.RenameSteerPoint(e.bind ?? string.Empty, e.wname ?? string.Empty)) },
                { "wpt.delete-steerpoint",    e => LogWpt("delete-steerpoint", RouteStore.DeleteSteerPoint(e.bind ?? string.Empty)) },
                { "wpt.set-active-steerpoint", e => RouteStore.SetActiveSteerPoint(e.bind ?? string.Empty) },
                { "wpt.cycle-steerpoint",     e => RouteStore.CycleSteerPoint(e.index) },
                { "wpt.import-steerpoints",   e => LogWpt("import-steerpoints", RouteStore.ImportSteerPoints(e.text ?? string.Empty)) },
                // Squad share (docs/squadron-transport.md) — see RouteStore.cs's own header comment
                // on this group for why it's a separate path from wpt.import. `e.bind` carries the
                // shared route's id for accept/reject (same field wpt.set-active/wpt.delete use for
                // an ordinary route id). Receiving/removing a shared route (Squad.HandleData applying
                // an incoming wpt.route/wpt.route-deleted payload directly) is NOT a browser command
                // — only the pilot's own ACCEPT/REJECT decision on an already-pending share is.
                { "wpt.accept-shared",    e => LogWpt("accept-shared",  RouteStore.AcceptShared(e.bind)) },
                { "wpt.reject-shared",    e => LogWpt("reject-shared",  RouteStore.RejectShared(e.bind)) },
                // WPT's share button. Marks the route auto-resharing (RouteStore's own mutators push
                // a fresh copy after any future edit) and sends the first copy now.
                { "wpt.share",            e => LogWpt("share",          RouteStore.ShareRoute(e.bind)) },
                // Same split as wpt.accept-shared/wpt.reject-shared above, for steer points: receiving/
                // removing a shared steer point (Squad.HandleData applying an incoming wpt.steerpoint/
                // wpt.steerpoint-deleted payload directly) is NOT a browser command.
                { "wpt.accept-shared-steerpoint",  e => LogWpt("accept-shared-steerpoint",  RouteStore.AcceptSharedSteerPoint(e.bind ?? string.Empty)) },
                { "wpt.reject-shared-steerpoint",  e => LogWpt("reject-shared-steerpoint",  RouteStore.RejectSharedSteerPoint(e.bind ?? string.Empty)) },
                { "wpt.share-steerpoint",          e => LogWpt("share-steerpoint",          RouteStore.ShareSteerPoint(e.bind ?? string.Empty)) },
                // SAVE LAYOUT is a browser-side keyboard shortcut only; LOAD reads GET /layout-options
                // and applies a picked layout entirely client-side, so there's no matching "load"
                // command here.
                //   wname : layout name       group : shell ("classic"/"f35")
                //   text  : the browser's own serialized arrangement, as JSON text (opaque here)
                { "layout.save",   e => LogLayout("save",   LayoutStore.SaveLayout(e.wname ?? string.Empty, e.group ?? string.Empty, e.text ?? string.Empty)) },
                // LOAD's picker manages the library — id : "bind" (matches wpt.*'s own route-id
                // reuse of the field), new name : "wname".
                // layout.update : id "bind", new name "wname", new arrangement "text" (the LYT page's edit dialog).
                { "layout.update", e => LogLayout("update", LayoutStore.UpdateLayout(e.bind ?? string.Empty, e.wname ?? string.Empty, e.text ?? string.Empty)) },
                { "layout.rename", e => LogLayout("rename", LayoutStore.RenameLayout(e.bind ?? string.Empty, e.wname ?? string.Empty)) },
                { "layout.delete", e => LogLayout("delete", LayoutStore.DeleteLayout(e.bind ?? string.Empty)) },
                // CFG > UI colour themes (issue #105, ThemeStore). Colour edits apply to the ACTIVE theme
                // and are rejected while DEFAULT is active — the page creates a theme first.
                //   wname : theme name (create/rename)     bind : theme id (rename/delete/select; "default" selects DEFAULT)
                //   group : colors.css token (set-color/reset-color; empty resets every colour)
                //   text  : #rrggbb (set-color) or a share code (import)
                { "theme.create",      e => LogTheme("create",      ThemeStore.Create(e.wname, e.bind)) },
                { "theme.rename",      e => LogTheme("rename",      ThemeStore.Rename(e.bind, e.wname)) },
                { "theme.delete",      e => LogTheme("delete",      ThemeStore.Delete(e.bind)) },
                { "theme.select",      e => LogTheme("select",      ThemeStore.Select(e.bind)) },
                { "theme.set-color",   e => LogTheme("set-color",   ThemeStore.SetColor(e.group, e.text)) },
                { "theme.reset-color", e => LogTheme("reset-color", ThemeStore.ResetColor(e.group)) },
                { "theme.import",      e => LogTheme("import",      ThemeStore.Import(e.text)) },
                // Re-reads the themes folder; the UI page sends it when it opens.
                { "theme.rescan",      e => LogTheme("rescan",      ThemeStore.Rescan()) },
                // HUD filter presets — 5 fixed numbered slots (HudPresetStore), not an arbitrary list
                // like layout.* above: `index` (1-5) addresses a slot directly. save takes it
                // optionally (absent = whichever slot is server-side CURRENT) and makes that slot current.
                //   wname : preset name (save/rename)     index : slot number 1-5 (save optional; rename/delete/load)
                { "preset.save",   e => LogPreset("save",   HudPresetStore.Save(e.wname ?? string.Empty, e.index)) },
                { "preset.rename", e => LogPreset("rename", HudPresetStore.Rename(e.index, e.wname ?? string.Empty)) },
                { "preset.delete", e => LogPreset("delete", HudPresetStore.Delete(e.index)) },
                { "preset.load",   e => LogPreset("load",   HudPresetStore.LoadPreset(e.index)) },
                // TGT filter presets (issue #78) — same fixed-5-slot shape as preset.* above, applied
                // to TargetListSelector instead of HUDOptions. A distinct "tgt-preset." namespace
                // rather than reusing "preset." disambiguates which store a save/load/rename/delete
                // targets — the two features are otherwise unrelated.
                { "tgt-preset.save",   e => LogTgtPreset("save",   TgtPresetStore.Save(e.wname ?? string.Empty, e.index)) },
                { "tgt-preset.rename", e => LogTgtPreset("rename", TgtPresetStore.Rename(e.index, e.wname ?? string.Empty)) },
                { "tgt-preset.delete", e => LogTgtPreset("delete", TgtPresetStore.Delete(e.index)) },
                { "tgt-preset.load",   e => LogTgtPreset("load",   TgtPresetStore.LoadPreset(e.index)) },
                // Master modes (docs/master-mode.md): 5 fixed slots, `index` 1-5.
                //   wname : mode name (save)     text : {screens:{name: layout id}, hud, tgt, combat} (save)
                { "master-mode.save",  e => LogMasterMode("save",  MasterModeStore.Save(e.index, e.wname, e.text)) },
                { "master-mode.clear", e => LogMasterMode("clear", MasterModeStore.Clear(e.index)) },
                { "master-mode.load",  e => LogMasterMode("load",  MasterModeSwitch.Load(e.index)) },
            };

        // Keybind writes just delegate to the Keybinds registry; log rejections (unknown id / bad key).
        private static void Log(string op, string? bind, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] keybind.{op} '{bind}': rejected.");
        }

        // A SteamID64 arrives as text (see CommandEnvelope.peer). Reject anything that isn't a plain
        // unsigned integer rather than coercing it — this is a trust boundary, and a malformed id
        // should no-op visibly in the log instead of silently becoming peer 0.
        private static bool TryPeer(string s, out ulong id)
        {
            id = 0;
            if (string.IsNullOrWhiteSpace(s)) return false;
            if (!ulong.TryParse(s.Trim(), System.Globalization.NumberStyles.None,
                                System.Globalization.CultureInfo.InvariantCulture, out id) || id == 0)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] squadron: rejected peer id '{s}'.");
                return false;
            }
            return true;
        }

        // Same shape as Log() above, for the wpt.* family — kept separate rather than
        // generalizing Log() since its "keybind." prefix is baked into every existing call site.
        private static void LogWpt(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] wpt.{op}: rejected.");
        }

        // Same shape as LogWpt above, for the layout.* family.
        private static void LogLayout(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] layout.{op}: rejected.");
        }

        private static void LogTheme(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] theme.{op}: rejected.");
        }

        // Same shape again, for the preset.* family.
        private static void LogPreset(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] preset.{op}: rejected.");
        }

        private static void LogMasterMode(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] master-mode.{op}: rejected.");
        }

        // Same shape again, for the tgt-preset.* family (issue #78).
        private static void LogTgtPreset(string op, bool ok)
        {
            if (!ok) Plugin.Log?.LogInfo($"[NOXMFD] tgt-preset.{op}: rejected.");
        }

        // True for a cmd we have a handler for — lets the server reject unknown commands at the
        // boundary (422) instead of silently queueing them.
        public static bool IsKnown(string cmd) => cmd != null && _handlers.ContainsKey(cmd);

        // Drained once per frame on the main thread.
        public static void Drain()
        {
            while (CommandEndpoint.TryDequeueCommand(out CommandEnvelope? env))
            {
                if (env == null) continue;
                if (_handlers.TryGetValue(env.cmd ?? string.Empty, out Action<CommandEnvelope> handler))
                {
                    try { handler(env); }
                    catch (Exception ex) { Plugin.Log?.LogWarning($"[NOXMFD] command '{env.cmd}' (group '{env.group}') threw: {ex}"); }
                }
                else
                {
                    Plugin.Log?.LogInfo($"[NOXMFD] unknown command '{env.cmd}' — dropped.");
                }
            }
        }

        // ── Handlers ─────────────────────────────────────────────────────────────

        // Select-only: never deselects, and no-ops if the unit is already targeted (AddTargetList
        // has no de-dup). Routes through CombatHUD.SelectUnit so the cockpit marker recolours, the
        // select beep plays, and the DynamicMap icon syncs; falls back to the bare weaponManager op
        // for a contact the HUD isn't tracking.
        private static void TargetSelect(CommandEnvelope env) => SelectById(unchecked((uint)env.id), "target.select");

        // A unit picked by id from outside the game's own UI — a MAP tap, or an extension through
        // Api.SelectTarget. True when it ends up selected.
        internal static bool SelectById(uint id, string source)
        {
            if (id == 0) { Plugin.Log?.LogInfo($"[NOXMFD] {source}: id=0 (missing/unparsed) — ignored."); return false; }

            if (!UnitRegistry.TryGetUnit(new PersistentID { Id = id }, out Unit unit) || unit == null || unit.disabled)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} id={id}: no live unit (stale) — ignored.");
                return false;
            }

            // This is the external entry point: the browser only ever sends ids it rendered from
            // telemetry, but a direct POST can carry any id — persistentIDs are a plain sequential
            // counter, so enumerating 1..N reaches every live unit regardless of fog of war
            // (confirmed live, docs/jamming-contact-telemetry-hardening.md F3). Gate here rather
            // than in TrySelectTarget, whose other caller is the manual TGP handoff, which gates
            // on the same IsDetectedByPlayer itself.
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.NetworkHQ == null)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} id={id}: no local aircraft/HQ — ignored.");
                return false;
            }
            if (!IsDetectedByPlayer(ac, unit))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} id={id}: not visible to player — ignored.");
                return false;
            }

            return TrySelectTarget(unit, source);
        }

        // Whether the player's side has actually detected this unit: the same faction-known / own-radar
        // gate MAP and FCR disclose contacts through (TargetSelectionPolicy). Anything that can lock a
        // unit the player picked by other means (an id, a TGP look point) has to pass it, or the
        // player could find and lock what the game hasn't shown them.
        internal static bool IsDetectedByPlayer(Aircraft ac, Unit unit)
        {
            bool factionKnown     = ac.NetworkHQ.TryGetKnownPosition(unit, out _);
            bool ownRadarDetected = ac.radar is Radar radar && radar.detectedTargets.Contains(unit);
            // F1: while the native picture is jammed, a plain faction-known/datalink track is no
            // more selectable than it is disclosed on MAP/HSD — only an active own-radar detection
            // (a separate mechanic from picture jamming) keeps it eligible.
            CombatHUD? hud = SceneSingleton<CombatHUD>.i;
            bool pictureJamActive = hud != null && hud.jamAccumulation > 0f;
            return TargetSelectionPolicy.IsSelectable(factionKnown, ownRadarDetected, pictureJamActive);
        }

        // Shared by command-driven MAP/RDR selection and the manual TGP's point-track handoff.
        // Select-only: AddTargetList does not de-duplicate, so callers must come through here.
        internal static bool TrySelectTarget(Unit unit, string source)
        {
            if (unit == null || unit.disabled) return false;

            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.weaponManager == null) return false;
            if (ReferenceEquals(unit, ac)) return false;   // can't target yourself

            string name = unit.definition?.unitName ?? "?";

            // Neutral (no-faction) units are never selectable. The game's own TGT filter panel has
            // no toggle for them at all — TargetListSelector_ToggleButton.CheckFactions only gates
            // Friendly/Enemy, so a no-faction contact always passes it — which would let a MAP tap
            // or RDR lock weapon-lock something the pilot's own filters were never built to offer.
            if (DynamicMap.GetFactionMode(unit.NetworkHQ) == FactionMode.NoFaction)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} '{name}' (id={unit.persistentID.Id}): no-faction unit — ignored.");
                return false;
            }

            // Respect the TGT filter panel's current faction/category/vehicle/laser toggles — a MAP
            // tap or RDR lock shouldn't be able to select anything the pilot has filtered out there.
            // Reuses the game's own exclusion check; if the singleton isn't up yet, fail open rather
            // than block every selection.
            TargetListSelector tgtSel = SceneSingleton<TargetListSelector>.i;
            if (tgtSel != null && tgtSel.CheckExclusions(unit))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} '{name}' (id={unit.persistentID.Id}): excluded by TGT filters — ignored.");
                return false;
            }

            WeaponManager wm = ac.weaponManager;
            if (wm.CheckIsTarget(unit))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {source} '{name}' (id={unit.persistentID.Id}): already targeted — no-op.");
                return false;
            }

            CombatHUD hud = SceneSingleton<CombatHUD>.i;
            bool viaHud = hud != null && ReferenceEquals(hud.aircraft, ac) && hud.MarkerExists(unit);
            if (hud != null && viaHud) hud.SelectUnit(unit);
            else                       wm.AddTargetList(unit);
            Plugin.Log?.LogInfo($"[NOXMFD] {source} → '{name}' (id={unit.persistentID.Id}, viaHud={viaHud}).");
            return true;
        }

        // Mirrors the in-cockpit deselect via CombatHUD.DeSelectUnit, which reverts the marker
        // colour, plays the deselect beep, and syncs the DynamicMap icon; falls back to the bare
        // weaponManager op when the HUD isn't tracking the contact. No-ops if not currently a target.
        private static void TargetDeselect(CommandEnvelope env)
        {
            uint id = unchecked((uint)env.id);
            if (id == 0) { Plugin.Log?.LogInfo("[NOXMFD] target.deselect: id=0 (missing/unparsed) — ignored."); return; }

            if (!UnitRegistry.TryGetUnit(new PersistentID { Id = id }, out Unit unit) || unit == null)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] target.deselect id={id}: no such unit — ignored.");
                return;
            }

            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.weaponManager == null) return;

            WeaponManager wm = ac.weaponManager;
            string name = unit.definition?.unitName ?? "?";
            if (!wm.CheckIsTarget(unit))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] target.deselect '{name}' (id={id}): not targeted — no-op.");
                return;
            }

            // Steps focus onto the next surviving lock BEFORE removal, while the doomed id is still
            // in the list Cycle steps through (same wraparound Next/Previous uses, docs/
            // tgt-cycle-focus.md) — TargetFocus.Reconcile's own per-tick bootstrap rule ("nothing
            // focused, 2+ still locked" -> lockedIds[0]) would otherwise reseed focus onto the FIRST
            // remaining target on the very next contact-scan tick, not the next one after this id.
            if (TargetFocus.Id == id)
                TargetFocus.Cycle(1, TelemetryReader.TargetIds(wm.GetTargetList()));

            CombatHUD hud = SceneSingleton<CombatHUD>.i;
            bool viaHud = hud != null && ReferenceEquals(hud.aircraft, ac) && hud.MarkerExists(unit);
            if (hud != null && viaHud) hud.DeSelectUnit(unit);
            else                       wm.RemoveTargetList(unit);
            Plugin.Log?.LogInfo($"[NOXMFD] target.deselect ← '{name}' (id={id}, viaHud={viaHud}).");
        }

        // Matches on the same weaponName/shortName BuildLoadout uses to pick the first visible
        // station of the requested type; the game cycles duplicate stations of the same type with
        // its own next/prev. Replays the game's own NextWeaponStation() sequence so the marker and
        // select beep come along. No-ops if that weapon is already selected.
        private static void WeaponSelect(CommandEnvelope env)
        {
            string wname = env.wname ?? string.Empty;
            if (string.IsNullOrEmpty(wname)) { Plugin.Log?.LogInfo("[NOXMFD] weapon.select: empty name — ignored."); return; }

            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.weaponManager == null || ac.weaponStations == null) return;
            WeaponManager wm = ac.weaponManager;

            WeaponStation? target = WeaponSelectors.FindStationByName(ac, wname);
            if (target == null) { Plugin.Log?.LogInfo($"[NOXMFD] weapon.select '{wname}': no matching station — ignored."); return; }

            if (ReferenceEquals(wm.currentWeaponStation, target))
            {
                Plugin.Log?.LogInfo($"[NOXMFD] weapon.select '{wname}': already selected — no-op.");
                return;
            }

            WeaponSelectors.SelectStation(ac, target);
            Plugin.Log?.LogInfo($"[NOXMFD] weapon.select → '{wname}' (station {target.Number}).");
        }

        private static bool LocalAircraft(string op, out Aircraft ac)
        {
            GameManager.GetLocalAircraft(out ac);
            if (ac == null || ac.disabled)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {op}: no local aircraft — ignored.");
                return false;
            }
            return true;
        }

        private static void WeaponCycle(CommandEnvelope env)
        {
            if (!LocalAircraft("weapon.cycle", out Aircraft ac)) return;
            switch (env.group)
            {
                case "guns":     WeaponSelectors.CycleGun(ac);     break;
                case "missiles": WeaponSelectors.CycleMissile(ac); break;
                case "bombs":    WeaponSelectors.CycleBomb(ac);    break;
                case "cargo":    WeaponSelectors.CycleCargo(ac);   break;
                case "jato":     WeaponSelectors.CycleJato(ac);    break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] weapon.cycle: unknown group '{env.group}' — ignored.");
                    break;
            }
        }

        private static void WeaponDeployCargo(CommandEnvelope env)
        {
            if (LocalAircraft("weapon.deploy-cargo", out Aircraft ac)) WeaponSelectors.DeployCargo(ac);
        }

        private static void WeaponFireJato(CommandEnvelope env)
        {
            if (LocalAircraft("weapon.fire-jato", out Aircraft ac)) WeaponSelectors.FireJato(ac);
        }

        private static void CountermeasureDeploy(CommandEnvelope env)
        {
            if (!LocalAircraft("cm.deploy", out Aircraft ac)) return;
            switch (env.group)
            {
                case "flares": Keybinds.DriveCountermeasure(ac, 1); break;
                case "jammer": Keybinds.DriveCountermeasure(ac, 2); break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] cm.deploy: unknown group '{env.group}' — ignored.");
                    break;
            }
        }

        private static void GearSet(CommandEnvelope env)
        {
            if (!LocalAircraft("gear.set", out Aircraft ac)) return;
            switch (env.group)
            {
                case "up":   Keybinds.DriveGear(ac, up: true,  down: false); break;
                case "down": Keybinds.DriveGear(ac, up: false, down: true);  break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] gear.set: unknown group '{env.group}' — ignored.");
                    break;
            }
        }

        private static void CursorSet(CommandEnvelope env)
        {
            TelemetryServer.SetRemoteCursorState(ClampUnit(env.x), ClampUnit(env.y), env.on);
        }

        private static void FireSet(CommandEnvelope env)
        {
            TelemetryServer.SetRemoteFireState(env.group ?? string.Empty, env.on);
        }

        // tgt-next/prev/datalink/stale each need both halves of the physical keybind path: the
        // SOI-gated page action (tgt-next/prev hand Select to the focused row on the SOI-focused
        // TGT display), and the actual global effect that acts regardless of SOI — cycling the
        // shared target focus, or bulk-deselecting datalink-only/stale locks in the game itself.
        private static void MapAction(CommandEnvelope env)
        {
            string act = env.wname ?? string.Empty;
            TelemetryServer.MapAction(act);
            if (act == "tgt-next") Keybinds.CycleTargetFocus(1);
            else if (act == "tgt-prev") Keybinds.CycleTargetFocus(-1);
            else if (act == "tgt-datalink") ClearDatalinkTargets();
            else if (act == "tgt-stale") ClearStaleTargets();
        }

        private static float ClampUnit(float value)
        {
            if (value < -1f) return -1f;
            if (value > 1f) return 1f;
            return value;
        }

        // ── TGT filter panel ──────────────────────────────────────────────────────
        // These drive the game's own TargetListSelector singleton rather than reimplementing the
        // filter, so its prune of the current selection, its live gate on future selections, and
        // the map-icon recolour all come along for free. Every handler still null-guards so it
        // no-ops rather than throws if the game hasn't built the singleton yet.

        private static List<TargetListSelector_ToggleButton>? TgtGroup(TargetListSelector sel, string? group)
        {
            switch (group)
            {
                case "faction":  return sel.toggleFactionItems;
                case "category": return sel.toggleUnitTypesItems;
                case "vehicle":  return sel.toggleVehicleTypesItems;
                default:         return null;
            }
        }

        // Resolve the live singleton + a validated toggle for {group, index}; logs and returns null
        // on any miss (absent singleton, unknown group, out-of-range/null toggle). sel is always set.
        private static TargetListSelector_ToggleButton? TgtResolve(CommandEnvelope env, string op, out TargetListSelector sel)
        {
            sel = null!;
            TargetListSelector found = SceneSingleton<TargetListSelector>.i;
            if (found == null) { Plugin.Log?.LogInfo($"[NOXMFD] {op}: TargetListSelector absent — ignored."); return null; }
            sel = found;

            List<TargetListSelector_ToggleButton>? list = TgtGroup(sel, env.group);
            if (list == null) { Plugin.Log?.LogInfo($"[NOXMFD] {op}: unknown group '{env.group}' — ignored."); return null; }
            if (env.index < 0 || env.index >= list.Count)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {op}: index {env.index} out of range for '{env.group}' [{list.Count}] — ignored.");
                return null;
            }
            TargetListSelector_ToggleButton btn = list[env.index];
            if (btn == null) { Plugin.Log?.LogInfo($"[NOXMFD] {op}: null toggle at {env.group}[{env.index}] — ignored."); return null; }
            return btn;
        }

        // Set one filter toggle to an explicit state (not a blind flip — the page mirrors state, so an
        // explicit target is idempotent and survives a dropped click). Set() fires the game's own
        // NeedUpdateIcons → prune + recolour, and the toggle then gates future selections.
        private static void TgtSet(CommandEnvelope env)
        {
            TargetListSelector_ToggleButton? btn = TgtResolve(env, "tgt.set", out _);
            if (btn == null) return;
            if (btn.status == env.on) return;   // already there — no-op (avoids a needless prune pass)
            btn.Set(env.on);
            Plugin.Log?.LogInfo($"[NOXMFD] tgt.set {env.group}[{env.index}] = {env.on}.");
        }

        // Right-click "only this": turn every other toggle in the group off, this one on.
        private static void TgtOnly(CommandEnvelope env)
        {
            TargetListSelector_ToggleButton? btn = TgtResolve(env, "tgt.only", out TargetListSelector sel);
            if (btn == null) return;
            sel.SetOnlyItem(btn);
            Plugin.Log?.LogInfo($"[NOXMFD] tgt.only {env.group}[{env.index}].");
        }

        // RESET FILTER — all toggles back on. Does NOT re-select anything already cleared.
        private static void TgtReset(CommandEnvelope env)
        {
            TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
            if (sel == null) { Plugin.Log?.LogInfo("[NOXMFD] tgt.reset: TargetListSelector absent — ignored."); return; }
            sel.ResetFilters();
            Plugin.Log?.LogInfo("[NOXMFD] tgt.reset — all filters on.");
        }

        // CLEAR TARGETS — deselect the whole current target list.
        private static void TgtClear(CommandEnvelope env)
        {
            TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
            if (sel == null) { Plugin.Log?.LogInfo("[NOXMFD] tgt.clear: TargetListSelector absent — ignored."); return; }
            sel.DeselectAll();
            Plugin.Log?.LogInfo("[NOXMFD] tgt.clear — deselected all targets.");
        }

        // TGT page's DATALINK button: tap deselects datalink-only targets. Same check as
        // TelemetryReader.BuildUnits' Datalink field, duplicated here since it's a one-line read
        // with no shared game-query helper in this codebase yet.
        private static bool IsDatalinkOnly(FactionHQ playerHQ, Unit unit)
        {
            if (unit == null || unit.NetworkHQ == playerHQ) return false;   // only enemy/other-faction targets can be datalink-only
            return !(playerHQ.GetTrackingData(unit.persistentID)?.Observed() ?? false);
        }

        // TGT page's STALE button: tap deselects locked targets whose relayed position the game
        // itself no longer trusts — the same FactionHQ check (20m threshold) that swaps a locked
        // target's TGP box for the "?" (outdated) sprite. Duplicated from TelemetryReader.BuildUnits'
        // Stale field for the reason above.
        private static bool IsStale(FactionHQ playerHQ, Unit unit)
        {
            if (unit == null || unit.NetworkHQ == playerHQ) return false;
            return !playerHQ.IsTargetPositionAccurate(unit, 20f);
        }

        // Shared by TgtClearDatalink/TgtClearStale: bulk-deselect whichever currently-locked targets
        // match the given predicate.
        private static void TgtClearBy(string op, Func<FactionHQ, Unit, bool> predicate)
        {
            TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
            if (sel == null) { Plugin.Log?.LogInfo($"[NOXMFD] {op}: TargetListSelector absent — ignored."); return; }

            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.weaponManager == null || ac.NetworkHQ == null) return;
            FactionHQ playerHQ = ac.NetworkHQ;

            List<Unit> targets = ac.weaponManager.GetTargetList();
            if (targets == null || targets.Count == 0) return;

            int cleared = 0;
            foreach (Unit unit in new List<Unit>(targets))   // copy: ForceDeselect mutates the live list
            {
                if (!predicate(playerHQ, unit)) continue;
                sel.ForceDeselect(unit);
                cleared++;
            }
            Plugin.Log?.LogInfo($"[NOXMFD] {op} — deselected {cleared} target(s).");
        }

        private static void TgtClearDatalink(CommandEnvelope env) => ClearDatalinkTargets();
        private static void TgtClearStale(CommandEnvelope env)    => ClearStaleTargets();

        // TGT header tap/long-press (TargetSort.cs): key "" = back to lock order. Takes effect on
        // the next contact scan, which re-sorts LockedTargetIds.
        private static void TgtSort(CommandEnvelope env)
        {
            if (!TargetSort.Set(env.key ?? "", env.index))
                Plugin.Log?.LogInfo($"[NOXMFD] tgt.sort: unknown key '{env.key}' — ignored.");
        }

        // Internal, not private — same reasoning as Keybinds.CycleTargetFocus: the DATALINK/STALE
        // clear keybinds call these directly (Keybinds.cs) so they act regardless of SOI focus,
        // rather than only reaching the SOI-focused TGT display via the map-act browser round trip.
        internal static void ClearDatalinkTargets() => TgtClearBy("tgt.clear-datalink", IsDatalinkOnly);
        internal static void ClearStaleTargets()    => TgtClearBy("tgt.clear-stale", IsStale);

        // ADD / REPLACE on the member's TGT dock (issue #47) — selects every pending designated
        // target in-game, all at once; REPLACE deselects everything first, so the leader's list
        // becomes the whole selection. Reuses the same lookup/selection path target.select goes
        // through (TrySelectTarget) so cockpit marker/beep/DynamicMap sync all come along for free;
        // lives here rather than in TdStore.cs because it needs Unit/UnitRegistry, which that file
        // deliberately has no dependency on (see its own header comment).
        private static void TdAccept(bool replace)
        {
            if (TdStore.Designated.Count == 0) { Plugin.Log?.LogInfo("[NOXMFD] td.accept: nothing pending — ignored."); return; }
            if (replace)
            {
                TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
                if (sel == null) { Plugin.Log?.LogInfo("[NOXMFD] td.accept: TargetListSelector absent — ignored."); return; }
                sel.DeselectAll();
            }
            int acquired = 0;
            foreach (TdStore.Row row in TdStore.Designated)
            {
                if (UnitRegistry.TryGetUnit(new PersistentID { Id = row.Id }, out Unit unit) && unit != null && !unit.disabled)
                {
                    if (TrySelectTarget(unit, "td.accept")) acquired++;
                }
            }
            TdStore.AcceptDesignated();
            Plugin.Log?.LogInfo($"[NOXMFD] td.accept ({(replace ? "replace" : "add")}) — selected {acquired} target(s).");
        }

        // AUTO ACCEPT (TdStore.AutoAccept): ADD whatever is pending, on receipt (Squad.HandleData)
        // and when the toggle turns on. Main thread only, like TdAccept itself. An empty
        // designation (the leader withdrawing one) has nothing to add, so it skips TdAccept's log.
        internal static void TdAutoAccept()
        {
            if (TdStore.AutoAccept && TdStore.Designated.Count > 0) TdAccept(replace: false);
        }

        // td.column's id list, sent as a JSON array in `text` — the leader's table lives in the
        // browser (TdStore.cs's header), so the column's extent has to come from the page.
        private static List<uint> ParseIds(string? json)
        {
            var ids = new List<uint>();
            if (JsonLite.Parse(json ?? "[]") is List<object?> list)
                foreach (object? v in list)
                    if (v is double d && d > 0) ids.Add(unchecked((uint)d));
            return ids;
        }

        // Logs every outcome of a DESIGNATE push — a real report ("leader clicked DESIGNATE, member
        // saw nothing") turned out to be a *browser*-side bug (td.js reading a stale local snapshot
        // instead of its own pending-assignment overlay, so it silently sent nothing) that looked
        // identical, in-game, to a Squadron transport failure. Nothing here logged at all before
        // that investigation, so every candidate cause — no peer, not a member, send failure, or
        // simply never attempted — was indistinguishable from the outside. One line per case closes
        // that gap for next time.
        private static void TdDesignate(CommandEnvelope e)
        {
            if (!Squad.IsLeader) { Plugin.Log?.LogInfo("[NOXMFD] td.designate: not the squad leader — ignored."); return; }
            if (!TryPeer(e.peer, out ulong p)) { Plugin.Log?.LogInfo("[NOXMFD] td.designate: missing/unparsed peer — ignored."); return; }
            var ids = new List<uint>();
            if (JsonLite.Parse(e.text ?? "[]") is List<object?> list)
                foreach (object? item in list)
                    if (item is Dictionary<string, object?> d && d.TryGetValue("id", out object? idv) && idv is double idd)
                        ids.Add(unchecked((uint)idd));
            bool sent = Squad.SendDataTo(p, "td.designate", e.text ?? "[]");
            // So the matrix can show this member as SENT from now on.
            if (sent) TdStore.MarkSent(p, ids);
            Plugin.Log?.LogInfo(sent
                ? $"[NOXMFD] td.designate → {p}: sent {ids.Count} target(s)."
                : $"[NOXMFD] td.designate → {p}: not sent — not a current squad member, or the Steam send itself failed.");
        }

        // LASER toggle — keep only lased targets when on.
        private static void TgtLaser(CommandEnvelope env)
        {
            TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
            if (sel == null || sel.toggleLaser == null) { Plugin.Log?.LogInfo("[NOXMFD] tgt.laser: unavailable — ignored."); return; }
            if (sel.toggleLaser.status == env.on) return;
            sel.toggleLaser.Set(env.on);
            Plugin.Log?.LogInfo($"[NOXMFD] tgt.laser = {env.on}.");
        }

        // HUD-follow toggle — mirror the filter to the HUD priority options. Set() fires the game's
        // OnToggleFollowHUD, which applies (on) or resets (off) the whole filter set.
        private static void TgtHud(CommandEnvelope env)
        {
            TargetListSelector sel = SceneSingleton<TargetListSelector>.i;
            if (sel == null || sel.toggleFollowHUD == null) { Plugin.Log?.LogInfo("[NOXMFD] tgt.hud: unavailable — ignored."); return; }
            if (sel.toggleFollowHUD.status == env.on) return;
            sel.toggleFollowHUD.Set(env.on);
            Plugin.Log?.LogInfo($"[NOXMFD] tgt.hud = {env.on}.");
        }

        // HUDOptions gates each unit's HUD icon: CheckMaximizeIcon() returns 0 when a unit's category
        // or type is off, so its marker shrinks to a minimized dot (enemy) or vanishes (friendly).
        // ApplyHUDSettings() fires OnApplyOptions so the HUD re-renders immediately rather than
        // after the ~1s idle refresh.
        //
        // hud.set flips one toggle within a group; the page reads the current state and names from
        // /hud-options (TelemetryServer.RefreshHudOptions), so indices here are always paired with
        // a list the page fetched from the same source — no hardcoded ordering.
        //   group "category" → listCategories[i]   (FRIENDLY/ENEMY/AIRCRAFT/MISSILES/VEHICLES/…)
        //   group "vehicle"  → listVehicleTypes[i] (TRUCK/UGV/LCV/…)
        //   group "building" → listBuildingTypes[i](CIV/FAC/RDR/…)
        private static void HudSet(CommandEnvelope env)
        {
            HUDOptions opt = SceneSingleton<HUDOptions>.i;
            if (opt == null) { Plugin.Log?.LogInfo("[NOXMFD] hud.set: HUDOptions unavailable — ignored."); return; }

            switch (env.group)
            {
                case "category":
                    if (!InList(opt.listCategories, env.index, "hud.set category")) return;
                    HUDOptions_Category cat = opt.listCategories[env.index];
                    if (cat == null || cat.maximized == env.on) return;   // null / already there
                    cat.Set(env.on);
                    break;
                case "vehicle":
                    if (!InList(opt.listVehicleTypes, env.index, "hud.set vehicle")) return;
                    HUDOptions_ToggleButton veh = opt.listVehicleTypes[env.index];
                    if (veh == null || veh.status == env.on) return;
                    veh.Set(env.on);
                    break;
                case "building":
                    if (!InList(opt.listBuildingTypes, env.index, "hud.set building")) return;
                    HUDOptions_ToggleButton bld = opt.listBuildingTypes[env.index];
                    if (bld == null || bld.status == env.on) return;
                    bld.Set(env.on);
                    break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] hud.set: unknown group '{env.group}' — ignored.");
                    return;
            }
            opt.ApplyHUDSettings();
            // Only updates the baseline while idle — an edit made mid A/A or A/G must not overwrite
            // what gets restored on exit.
            HudCombatModeFilters.CaptureIfIdle();
            Plugin.Log?.LogInfo($"[NOXMFD] hud.set {env.group}[{env.index}] = {env.on}.");
        }

        // Mode tabs (NAV/GUN/A2A/A2G/EW/LOG) — radio buttons, each carrying a saved priority preset.
        // ToggleButtons() does the radio flip and, via the button's own Set(), applies that preset's
        // category/vehicle/building priorities; ApplyHUDSettings() then re-renders the HUD at once.
        private static void HudMode(CommandEnvelope env)
        {
            HUDOptions opt = SceneSingleton<HUDOptions>.i;
            if (opt == null) { Plugin.Log?.LogInfo("[NOXMFD] hud.mode: HUDOptions unavailable — ignored."); return; }
            if (!InList(opt.listModes, env.index, "hud.mode")) return;
            HUDOptions_ToggleButton btn = opt.listModes[env.index];
            if (btn == null) { Plugin.Log?.LogInfo($"[NOXMFD] hud.mode[{env.index}] is null — ignored."); return; }
            opt.ToggleButtons(btn);
            opt.ApplyHUDSettings();
            HudCombatModeFilters.CaptureIfIdle();
            Plugin.Log?.LogInfo($"[NOXMFD] hud.mode = {env.index}.");
        }

        // The mod's OWN HudDeclutter flags (HudDeclutterConfig), not the game's HUDOptions. env.group
        // is "weapon" (weapon/ammo/CM readouts), "minimap" (bottom-left corner map), "boxes"
        // (the flight readouts that follow the head onto the visor) or "feed" (native kill-feed ticker).
        // Writing the ConfigEntry persists it and fires SettingChanged, so the in-game F1 checkbox
        // follows; HudDeclutter reads the flag each tick and hides/restores within ~0.5s (the minimap
        // within a frame), so there's nothing to apply here. env.on is the desired HIDE state.
        private static void DeclutterSet(CommandEnvelope env)
        {
            switch (env.group)
            {
                case "weapon":  HudDeclutterConfig.SetHideWeaponAmmo(env.on); break;
                case "minimap": HudDeclutterConfig.SetHideMinimap(env.on);    break;
                case "boxes":   HudDeclutterConfig.SetHideTopBoxes(env.on);   break;
                case "feed":    HudDeclutterConfig.SetHideKillFeed(env.on);   break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] declutter.set: unknown group '{env.group}' — ignored.");
                    return;
            }
            Plugin.Log?.LogInfo($"[NOXMFD] declutter.set {env.group} hide={env.on}.");
        }

        // F-35 master-strip status icons — toggles the same systems the AVN annunciators already
        // read. gear/radar/eng go through the game's own networked Cmd calls, the same path the
        // immersion keybinds use (gear through DriveGear, so it keeps the stock airborne/locked
        // guard); guns/assist/lights/turret are local, client-only toggles; nvg is a
        // player-camera setting, not per-aircraft, but still gated on a live aircraft so the icon
        // only works in flight, matching the row it lives in. Each game-side call already self-guards
        // on the airframe's own capability, so this just fires it — no capability check duplicated.
        private static void AvnToggle(CommandEnvelope env)
        {
            GameManager.GetLocalAircraft(out Aircraft ac);
            if (ac == null || ac.disabled)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] avn.toggle {env.group}: no live aircraft — ignored.");
                return;
            }

            switch (env.group)
            {
                case "gear":   Keybinds.DriveGear(ac, up: true, down: true); break;
                case "radar":  ac.CmdToggleRadar(); break;
                case "guns":   ac.weaponManager?.ToggleGunsLinked(); break;
                case "eng":    ImmersionState.ToggleIgnition(ac); break;
                case "assist": ac.TogglePitchLimiter(); break;
                case "nvg":    NightVision.Toggle(); break;
                case "lights": ac.ToggleNavLights(); break;
                case "turret": SceneSingleton<CombatHUD>.i?.ToggleAutoControl(); break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] avn.toggle: unknown group '{env.group}' — ignored.");
                    return;
            }
            Plugin.Log?.LogInfo($"[NOXMFD] avn.toggle {env.group}.");
        }

        private static void AvnSet(CommandEnvelope env)
        {
            if (!LocalAircraft("avn.set", out Aircraft ac)) return;

            switch (env.group)
            {
                case "radar": Keybinds.SetRadar(ac, env.on);  break;
                case "eng":   Keybinds.SetEngine(ac, env.on); break;
                default:
                    Plugin.Log?.LogInfo($"[NOXMFD] avn.set: unknown group '{env.group}' — ignored.");
                    return;
            }
            Plugin.Log?.LogInfo($"[NOXMFD] avn.set {env.group} = {env.on}.");
        }

        // Bounds guard shared by the HUD handlers: true when index addresses a live element.
        private static bool InList<T>(System.Collections.Generic.List<T> list, int index, string who)
        {
            if (list == null || index < 0 || index >= list.Count)
            {
                Plugin.Log?.LogInfo($"[NOXMFD] {who}: index {index} out of range — ignored.");
                return false;
            }
            return true;
        }
    }
}
