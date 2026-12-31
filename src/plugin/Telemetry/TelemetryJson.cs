using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace NOXMFD
{
    // Telemetry-frame JSON serialization. Pure string-building over TelemetrySnapshot and its
    // DTOs — no Unity/BepInEx references, no live server/session state — which lets tools/tests/
    // compile and cover it directly. Callers pass in the handful of values that live outside the
    // snapshot (SOI focus, mod-global immersion state, extension slices) rather than this class
    // reaching for TelemetryServer/ImmersionState/ExtensionRegistry itself.
    internal static class TelemetryJson
    {
        // The frame sent when there is no local aircraft (main menu, or a mission still on the
        // spawn screen). Extension slices ride it too: an extension's state (SRS, say) can be live
        // with nothing spawned, and its page reads it from the ping.
        internal static string Ping(bool missionRunning, string soiJson, string extSlicesJson) =>
            "{\"ping\":true,\"missionRunning\":" + (missionRunning ? "true" : "false") + "," + soiJson +
            ",\"ext\":" + extSlicesJson + "}";

        internal static string Serialize(TelemetrySnapshot s, string soiJson, bool masterArmsOn, string combatModeLabel, string extSlicesJson)
        {
            var sb = new StringBuilder(2048);
            AppendFrameHeader(sb, s, soiJson, masterArmsOn, combatModeLabel);
            AppendFramePayload(sb, s, extSlicesJson);
            return sb.Append('}').ToString();
        }

        private static void AppendFrameHeader(StringBuilder sb, TelemetrySnapshot s, string soiJson, bool masterArmsOn, string combatModeLabel)
        {
            sb.AppendFormat(CultureInfo.InvariantCulture,
                "{{\"ping\":false,\"t\":{0:0.000},\"name\":\"{1}\"," +
                "\"mission\":\"{2}\",\"mapName\":\"{3}\"," +
                "\"world\":{{\"x\":{4:0.0},\"y\":{5:0.0},\"z\":{6:0.0}}}," +
                "\"hdg\":{7:0.0},\"tas\":{8:0.0},\"agl\":{9:0.0},\"gear\":\"{10}\"," +
                "\"map\":{{\"valid\":{11},\"w\":{12:0.0},\"h\":{13:0.0},\"ox\":{14},\"oy\":{15}}}," +
                "\"iconOrient\":{16},\"iconScale\":{17:0.000}," +
                "\"flares\":{18},\"flaresMax\":{19},\"ewKJ\":{20:0.0},\"ewKJMax\":{21:0.0}," +
                "\"selWeapon\":\"{22}\",\"cmCat\":{23},\"tgpActive\":{24}," +
                "\"fuel\":{25:0.000},\"thr\":{26:0.000},\"hasAb\":{27},\"abStart\":{28:0.000}," +
                "\"softGun\":\"{29}\",\"softRel\":\"{30}\",\"masterArmsOn\":{31},\"combatMode\":\"{32}\",",
                s.Time,
                JsonLite.EscapeJson(s.PlaneName ?? string.Empty),
                JsonLite.EscapeJson(s.MissionName ?? string.Empty),
                JsonLite.EscapeJson(s.MapName ?? string.Empty),
                s.WorldX, s.WorldY, s.WorldZ,
                s.Heading, s.TAS, s.AGL,
                s.GearDown ? "down" : "up",
                JsonBool(s.MapValid),
                s.MapW, s.MapH,
                s.GridOffsetX, s.GridOffsetY,
                JsonBool(s.IconOrient),
                s.IconScale,
                s.Flares, s.FlaresMax, s.EwKJ, s.EwKJMax,
                JsonLite.EscapeJson(s.SelWeapon ?? string.Empty), s.CmCategory,
                JsonBool(s.TgpActive),
                s.Fuel, s.Throttle,
                JsonBool(s.HasAfterburner), s.AbStart,
                JsonLite.EscapeJson(s.SoftGun ?? string.Empty),
                JsonLite.EscapeJson(s.SoftRel ?? string.Empty),
                JsonBool(masterArmsOn),
                JsonLite.EscapeJson(combatModeLabel ?? string.Empty));
            // The mission's real reachable extent (issue #65) — see TelemetrySnapshot.MapReachW.
            // A separate append rather than a new {N} slot in the format string above, so adding it
            // doesn't force renumbering every placeholder after it.
            sb.Append("\"mapReach\":{\"w\":").Append(s.MapReachW.ToString("0.0", CultureInfo.InvariantCulture))
              .Append(",\"h\":").Append(s.MapReachH.ToString("0.0", CultureInfo.InvariantCulture)).Append("},");
            // ADI/HSI instruments (docs/adi-hsi-pages.md), one object like mapReach.
            sb.Append("\"att\":{\"pitch\":").Append(Num(s.Pitch))
              .Append(",\"roll\":").Append(Num(s.Roll))
              .Append(",\"vs\":").Append(Num(s.Vs))
              .Append(",\"g\":").Append(Num(s.GLoad))
              .Append(",\"aoa\":").Append(Num(s.Aoa))
              .Append(",\"beta\":").Append(Num(s.Beta))
              .Append(",\"mach\":").Append(Num(s.Mach))
              .Append(",\"turn\":").Append(Num(s.TurnRate)).Append("},");
            // The Next/Previous-focused locked target (issue #62) — a top-level id like mapReach,
            // since it's one value TGT/FCR/HSD all read, not scoped into any one of their own blocks.
            sb.Append("\"focusedTargetId\":").Append(s.FocusedTargetId).Append(',');
            // An extension-driven MAP highlight (docs/atc-extension-support.md item 3) — top-level
            // for the same reason as focusedTargetId just above: read directly off the frame by
            // whichever page cares (map.js), not scoped into any per-page block.
            sb.Append("\"selectedUnitId\":").Append(s.SelectedUnitId).Append(',');
            // The item 3 follow-on (SharedSelection.Track) — same top-level placement as
            // selectedUnitId just above, since map.js reads the two together.
            sb.Append("\"selectedUnitTrack\":").Append(JsonBool(s.SelectedUnitTrack)).Append(',');
            sb.Append("\"selectedUnitCenter\":").Append(s.SelectedUnitCenter).Append(',');
            // PlayerSettings.unitSystem (issue #84) — top-level for the same reason as
            // focusedTargetId above: OBJ (and any future page) needs it without depending on RDR or
            // HSD being present. RdrBlock/HsdBlock keep their own nested "metric" copies of this
            // same s.RdrMetric value unchanged, to avoid touching their already-working wire shape.
            sb.Append("\"metric\":").Append(JsonBool(s.RdrMetric)).Append(',');
            // MAP CFG's "SHOW PLAYER NAMES" toggle (TelemetrySnapshot.MapShowPlayerNames) — top-level
            // for the same reason as metric above.
            sb.Append("\"showPlayerNames\":").Append(JsonBool(s.MapShowPlayerNames)).Append(',');
            sb.Append("\"callsignColors\":").Append(JsonBool(s.MapCallsignColors)).Append(',');
            // MAP CFG's icon settings. The style name is one of RatesConfig's fixed set, so it needs
            // no escaping.
            sb.Append("\"contactOpacity\":").Append(s.MapContactOpacity).Append(',');
            sb.Append("\"filteredContacts\":\"").Append(s.MapFilteredContacts ?? "game").Append("\",");
            sb.Append("\"blendOverlaps\":").Append(JsonBool(s.MapBlendOverlaps)).Append(',');
            // weaponManager.GetTargetList()'s own order (TargetFocus.cs) — lets TGT sort its own
            // selected-target list to match, so it visibly walks in the same order Next/Previous
            // steps focus through, rather than the list's own (unrelated) contact-scan order.
            sb.Append("\"lockedTargetIds\":[");
            uint[] lockedIds = s.LockedTargetIds;
            if (lockedIds != null)
                for (int i = 0; i < lockedIds.Length; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(lockedIds[i]);
                }
            sb.Append("],");
            // Same index/length as lockedTargetIds above; -1 means nothing of the player's is
            // tracking that lock.
            sb.Append("\"lockedTargetTti\":[");
            float[] lockedTti = s.LockedTargetTti;
            if (lockedTti != null)
                for (int i = 0; i < lockedTti.Length; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(lockedTti[i].ToString("0.0", CultureInfo.InvariantCulture));
                }
            sb.Append("],");
            // Same index/length again: the weapon behind each lock's TTI, "" when there is none.
            sb.Append("\"lockedTargetWpn\":[");
            string[] lockedWpn = s.LockedTargetWpn;
            if (lockedWpn != null)
                for (int i = 0; i < lockedWpn.Length; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append('"').Append(JsonLite.EscapeJson(lockedWpn[i] ?? "")).Append('"');
                }
            sb.Append("],");
            // TGT's shared column sort (TargetSort.cs) — lockedTargetIds above is already in this order.
            sb.Append("\"tgtSort\":\"").Append(JsonLite.EscapeJson(s.TgtSortKey ?? "")).Append("\",");
            sb.Append("\"tgtSortDir\":").Append(s.TgtSortDir < 0 ? -1 : 1).Append(',');
            sb.Append("\"tgpResolution\":\"").Append(JsonLite.EscapeJson(s.TgpResolution ?? "native")).Append("\",");
            sb.Append("\"tgpQuality\":\"").Append(JsonLite.EscapeJson(s.TgpQuality ?? "native")).Append("\",");
            sb.Append("\"tgpManual\":").Append(JsonBool(s.TgpManualActive)).Append(',');
            sb.Append("\"tgpStv\":").Append(JsonBool(s.TgpStv)).Append(',');
            sb.Append(soiJson).Append(',');
        }

        private static void AppendFramePayload(StringBuilder sb, TelemetrySnapshot s, string extSlicesJson)
        {
            sb.Append("\"loadout\":").Append(LoadoutArray(s.Loadout))
              .Append(",\"colors\":{\"f\":\"").Append(JsonLite.EscapeJson(s.ColFriendly ?? "#39ff14"))
              .Append("\",\"e\":\"").Append(JsonLite.EscapeJson(s.ColHostile ?? "#ff4040"))
              .Append("\",\"n\":\"").Append(JsonLite.EscapeJson(s.ColNeutral ?? "#9aa0a6"))
              .Append("\",\"types\":").Append(TypeColorOverridesJson(s.TypeColorOverrides))
              .Append(",\"ids\":").Append(IdColorOverridesJson(s.IdColorOverrides)).Append('}')
              .Append(",\"contacts\":").Append(UnitsArray(s.Units))
              .Append(",\"xz\":").Append(HsdThreatArray(s.ExclusionZones))
              .Append(",\"playerId\":").Append(s.PlayerId)
              .Append(",\"pjm\":").Append(JsonBool(s.PlayerJammed))
              .Append(",\"pjb\":").Append(s.PlayerJammedBy)
              .Append(",\"pjam\":").Append(JsonBool(s.PictureJammed))
              .Append(",\"parts\":").Append(PartsArray(s.Parts))
              .Append(",\"pylons\":").Append(PylonsArray(s.Pylons))
              .Append(",\"rwr\":").Append(RwrArray(s.Rwr))
              .Append(",\"mw\":").Append(MwArray(s.Mw))
              .Append(",\"rdr\":").Append(RdrBlock(s))
              .Append(",\"hsd\":").Append(HsdBlock(s))
              .Append(",\"tgp\":").Append(TgpBlock(s))
              .Append(",\"radar\":").Append(JsonBool(s.RadarOn))
              .Append(",\"guns\":").Append(JsonBool(s.GunsLinked))
              .Append(",\"ign\":").Append(JsonBool(s.Ignition))
              .Append(",\"assist\":").Append(JsonBool(s.FlightAssist))
              .Append(",\"turret\":").Append(JsonBool(s.TurretAuto))
              .Append(",\"nvg\":").Append(JsonBool(s.NightVision))
              .Append(",\"navlt\":").Append(JsonBool(s.NavLightsOn))
              .Append(",\"heat\":").Append(s.Heat.ToString("0.000", CultureInfo.InvariantCulture))
              .Append(",\"heatColor\":\"").Append(JsonLite.EscapeJson(s.HeatColor ?? "#39ff14")).Append('"')
              .Append(",\"rpm\":").Append(s.Rpm.ToString("0.000", CultureInfo.InvariantCulture))
              .Append(",\"failures\":").Append(StringArray(s.Failures))
              .Append(",\"eng\":").Append(EngBlock(s))
              .Append(",\"tgt\":").Append(TgtBlock(s))
              .Append(",\"bdf\":").Append(BdfBlock(s))
              .Append(",\"pal\":").Append(PalBlock(s))
              .Append(",\"mis\":").Append(MisBlock(s))
              .Append(",\"obj\":").Append(ObjBlock(s))
              .Append(",\"akf\":").Append(AkfBlock(s))
              .Append(",\"ext\":").Append(extSlicesJson);
        }

        private static string JsonBool(bool value) => value ? "true" : "false";

        // NaN/infinity aren't JSON; they mean "no value" (e.g. AoA at taxi speed).
        private static string Num(float value) =>
            float.IsNaN(value) || float.IsInfinity(value) ? "null" : value.ToString("0.00", CultureInfo.InvariantCulture);

        // Per-unit-type icon color overrides (docs/vanilla-icons-plus-extension.md), keyed by the
        // same type name a contact's "t" field and icon lookup use. factionFilter is included only
        // when set — its absence means "any faction" on the client side.
        private static string TypeColorOverridesJson(IReadOnlyDictionary<string, IconColorRegistry.TypeOverride>? overrides)
        {
            if (overrides == null || overrides.Count == 0) return "{}";
            var sb = new StringBuilder("{");
            bool first = true;
            foreach (var kv in overrides)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append('"').Append(JsonLite.EscapeJson(kv.Key)).Append("\":{\"hex\":\"")
                  .Append(JsonLite.EscapeJson(kv.Value.Hex)).Append('"');
                if (kv.Value.FactionFilter.HasValue)
                    sb.Append(",\"f\":").Append(kv.Value.FactionFilter.Value);
                sb.Append('}');
            }
            return sb.Append('}').ToString();
        }

        // Per-unit-instance icon color overrides (docs/atc-extension-support.md item 2), keyed by
        // the numeric id as a JSON string key (JSON object keys are always strings) — same shape
        // TypeColorOverridesJson above uses, minus the faction filter (always unset for an id
        // override; map.js never reads it).
        private static string IdColorOverridesJson(IReadOnlyDictionary<uint, IconColorRegistry.TypeOverride>? overrides)
        {
            if (overrides == null || overrides.Count == 0) return "{}";
            var sb = new StringBuilder("{");
            bool first = true;
            foreach (var kv in overrides)
            {
                if (!first) sb.Append(',');
                first = false;
                sb.Append('"').Append(kv.Key).Append("\":{\"hex\":\"")
                  .Append(JsonLite.EscapeJson(kv.Value.Hex)).Append("\"}");
            }
            return sb.Append('}').ToString();
        }

        // AKF advanced kill feed (docs/akf-page.md). Always present while a mission runs (no "faction
        // has no HQ yet" gate like MIS/OBJ — an empty session just reads as all-zero). Kills are
        // scoped to the local player's own kills; all is everyone's, matching the game's own feed.
        // rank is the player's persistent Player.PlayerRank, not session-scoped.
        private static string AkfBlock(TelemetrySnapshot s)
        {
            return "{\"all\":" + AkfArray(s.AkfAll) + ",\"player\":" + AkfArray(s.AkfPlayer)
                + string.Format(CultureInfo.InvariantCulture,
                    ",\"kills\":{{\"aircraft\":{0},\"ship\":{1},\"vehicle\":{2},\"building\":{3}}}" +
                    ",\"rank\":{4},\"fundsGained\":{5:0.0},\"fundsSpent\":{6:0.0}}}",
                    s.AkfKillsAircraft, s.AkfKillsShip, s.AkfKillsVehicle, s.AkfKillsBuilding,
                    s.AkfRank, s.AkfFundsGained, s.AkfFundsSpent);
        }

        private static string AkfArray(AkfKillEntry[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                AkfKillEntry e = items[i];
                sb.Append('{');
                if (e.Attacker != null)
                    sb.Append("\"a\":\"").Append(JsonLite.EscapeJson(e.Attacker)).Append("\",\"h\":").Append(e.AttackerHostile ? "true" : "false").Append(',');
                sb.Append("\"v\":\"").Append(JsonLite.EscapeJson(e.Victim)).Append("\",\"vh\":").Append(e.VictimHostile ? "true" : "false")
                  .Append(",\"verb\":\"").Append(JsonLite.EscapeJson(e.Verb)).Append('"');
                if (e.Weapon != null)
                    sb.Append(",\"w\":\"").Append(JsonLite.EscapeJson(e.Weapon)).Append('"');
                if (e.PlayerIsVictim)
                    sb.Append(",\"pv\":true");
                sb.Append('}');
            }
            return sb.Append(']').ToString();
        }

        // MIS mission-info panel (docs/md-pages.md). present:false in multiplayer or between
        // missions, with only level and funds, which the F-35 strip shows in multiplayer too.
        // level: 0 Conventional, 1 Tactical, 2 Strategic, -1 none (TelemetryReader.BuildMis).
        // funds: the player's own money in millions, null without a player.
        private static string MisBlock(TelemetrySnapshot s)
        {
            string shared = string.Format(CultureInfo.InvariantCulture, "\"level\":{0},\"funds\":{1}}}",
                s.MisLevel, float.IsNaN(s.OwnFunds) ? "null" : s.OwnFunds.ToString("0.000", CultureInfo.InvariantCulture));
            if (!s.MisPresent) return "{\"present\":false," + shared;
            return string.Format(CultureInfo.InvariantCulture,
                "{{\"present\":true,\"name\":\"{0}\",\"description\":\"{1}\",\"tod\":{2:0.000},\"duration\":{3:0.0},\"score\":{4:0.0},",
                JsonLite.EscapeJson(s.MissionName ?? string.Empty), JsonLite.EscapeJson(s.MisDescription ?? string.Empty),
                s.MisTimeOfDay, s.MisDuration, s.MisScore) + shared;
        }

        // OBJ active-objectives list (docs/md-pages.md). {present:false} when the player faction's
        // HQ isn't resolved yet.
        private static string ObjBlock(TelemetrySnapshot s)
        {
            if (!s.ObjPresent) return "{\"present\":false}";
            return "{\"present\":true,\"items\":" + ObjArray(s.Obj) + "}";
        }

        private static string ObjArray(ObjEntry[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(string.Format(CultureInfo.InvariantCulture,
                    "{{\"n\":\"{0}\",\"s\":{1},\"p\":{2:0.000},\"pos\":{3}}}",
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty), items[i].Status, items[i].Percent,
                    ObjPositionArray(items[i].Positions)));
            }
            return sb.Append(']').ToString();
        }

        // Position sub-rows under one objective (ObjectiveInfoList_Item — "DestroyUnits / Lb105 /
        // 18km"). x/z are true world coords; the page derives the grid label and live distance itself.
        private static string ObjPositionArray(ObjPosition[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(string.Format(CultureInfo.InvariantCulture,
                    "{{\"n\":\"{0}\",\"x\":{1:0.0},\"z\":{2:0.0}}}",
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty), items[i].X, items[i].Z));
            }
            return sb.Append(']').ToString();
        }

        // TGT filter panel state (docs/tgt-page.md). {present:false} when the game's TargetListSelector
        // isn't up; otherwise the three toggle groups (ordered as the tgt.* commands index them) plus
        // the two standalone toggles.
        private static string TgtBlock(TelemetrySnapshot s)
        {
            if (!s.TgtPresent) return "{\"present\":false}";
            return "{\"present\":true"
                 + ",\"laser\":" + (s.TgtLaser ? "true" : "false")
                 + ",\"hud\":"   + (s.TgtHud   ? "true" : "false")
                 + ",\"faction\":"  + TgtToggleArray(s.TgtFaction)
                 + ",\"category\":" + TgtToggleArray(s.TgtCategory)
                 + ",\"vehicle\":"  + TgtToggleArray(s.TgtVehicle)
                 // Current TGT filter preset (issue #78) — just the slot the lit preset card is; the
                 // full 5-slot list for the preset cards is a separate on-demand fetch (/tgt-presets).
                 + ",\"preset\":{\"index\":" + s.TgtPresetIndex
                 + ",\"name\":\"" + JsonLite.EscapeJson(s.TgtPresetName ?? string.Empty) + "\"}"
                 + "}";
        }

        private static string TgtToggleArray(TgtToggleInfo[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append("{\"n\":\"").Append(JsonLite.EscapeJson(items[i].Name ?? string.Empty))
                  .Append("\",\"on\":").Append(items[i].On ? "true" : "false").Append('}');
            }
            return sb.Append(']').ToString();
        }

        // BDF faction-forces panel (docs/bdf-page.md) — always BOSCALI, a fixed identity.
        // {present:false} when Boscali has no FactionHQ yet; otherwise the header scalars plus the
        // four breakdown rows.
        private static string BdfBlock(TelemetrySnapshot s)
        {
            if (!s.BdfPresent) return "{\"present\":false}";
            return string.Format(CultureInfo.InvariantCulture,
                "{{\"present\":true,\"faction\":\"{0}\",\"funds\":{1:0.000},\"score\":{2:0.0},\"warheads\":{3},",
                JsonLite.EscapeJson(s.BdfFaction ?? string.Empty), s.BdfFunds, s.BdfScore, s.BdfWarheads)
                + "\"ships\":"     + BdfCountArray(s.BdfShips)
                + ",\"vehicles\":"  + BdfCountArray(s.BdfVehicles)
                + ",\"buildings\":" + BdfCountArray(s.BdfBuildings)
                + ",\"aircraft\":"  + BdfCountArray(s.BdfAircraft)
                + "}";
        }

        // PAL — the same faction-forces panel as BDF, always PRIMEVA (a fixed identity, like BDF is
        // always BOSCALI — docs/bdf-page.md). {present:false} when Primeva has no FactionHQ yet.
        private static string PalBlock(TelemetrySnapshot s)
        {
            if (!s.PalPresent) return "{\"present\":false}";
            return string.Format(CultureInfo.InvariantCulture,
                "{{\"present\":true,\"faction\":\"{0}\",\"funds\":{1:0.000},\"score\":{2:0.0},\"warheads\":{3},",
                JsonLite.EscapeJson(s.PalFaction ?? string.Empty), s.PalFunds, s.PalScore, s.PalWarheads)
                + "\"ships\":"     + BdfCountArray(s.PalShips)
                + ",\"vehicles\":"  + BdfCountArray(s.PalVehicles)
                + ",\"buildings\":" + BdfCountArray(s.PalBuildings)
                + ",\"aircraft\":"  + BdfCountArray(s.PalAircraft)
                + "}";
        }

        private static string BdfCountArray(BdfCountInfo[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append("{\"n\":\"").Append(JsonLite.EscapeJson(items[i].Name ?? string.Empty))
                  .Append("\",\"c\":").Append(items[i].Count).Append('}');
            }
            return sb.Append(']').ToString();
        }

        private static string MwArray(MwContact[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"x\":{0:0.0},\"z\":{1:0.0},\"st\":\"{2}\",\"nb\":{3:0.0},\"h\":{4:0.0},\"r\":{5:0},\"tti\":{6:0.0}}}",
                    items[i].X, items[i].Z, JsonLite.EscapeJson(items[i].Seeker ?? string.Empty), items[i].Notch, items[i].Heading,
                    items[i].Range, items[i].Tti);
            }
            return sb.Append(']').ToString();
        }

        // RDR page (docs/rdr-page.md). {present:false} when the aircraft has no radar; otherwise the
        // scope's range scale + cone half-angle and the air contacts the own radar detects. Contacts
        // carry world x/z (client derives bearing/range from the player's own position), altitude,
        // travel heading (velocity stub), lock state (tg) and label.
        // TGP stat overlay (mag/range/grid/mode/target detail) — see the Tgp* fields' doc comment
        // in TelemetrySnapshot.cs. "cnt":0 is the client's cue to hide the LOCKED-target overlay
        // (no lock at all, as distinct from a lock present but hasDetail:false for a multi-target
        // or stale-position case) — but the block still carries data when TgpManualActive is true
        // with no lock, so the client's "manual" flag (not "cnt > 0") is what gates the manual-mode
        // overlay (docs/tgp-manual-control.md's "In-cockpit overlay" / web parity).
        private static string TgpBlock(TelemetrySnapshot s)
        {
            if (s.TgpTargetCount <= 0 && !s.TgpManualActive) return "{\"cnt\":0}";
            string head = string.Format(CultureInfo.InvariantCulture,
                "{{\"cnt\":{0},\"mag\":{1:0.0},\"range\":\"{2}\",\"grid\":\"{3}\",\"ir\":{4}," +
                "\"brg\":{5:0.0},\"type\":\"{6}\",\"pilot\":\"{7}\",\"status\":\"{8}\",\"hasDetail\":{9}," +
                "\"hdg\":{10:0.0},\"alt\":\"{11}\",\"relAlt\":\"{12}\",\"spd\":\"{13}\",\"relSpd\":\"{14}\"," +
                "\"manual\":{15},\"pointTrack\":{16},\"el\":{17:0.0},\"clo\":\"{18}\",\"stv\":{19}",
                s.TgpTargetCount, s.TgpMag, JsonLite.EscapeJson(s.TgpRangeReading ?? "-"), JsonLite.EscapeJson(s.TgpGrid ?? ""), JsonBool(s.TgpIR),
                s.TgpBearingDeg, JsonLite.EscapeJson(s.TgpType ?? ""), JsonLite.EscapeJson(s.TgpPilot ?? ""),
                JsonLite.EscapeJson(s.TgpStatus ?? "normal"), JsonBool(s.TgpHasDetail),
                s.TgpHeadingDeg, JsonLite.EscapeJson(s.TgpAltReading ?? "-"), JsonLite.EscapeJson(s.TgpRelAltReading ?? "-"),
                JsonLite.EscapeJson(s.TgpSpeedReading ?? "-"), JsonLite.EscapeJson(s.TgpRelSpeedReading ?? "-"),
                JsonBool(s.TgpManualActive), JsonBool(s.TgpManualPointTrack), s.TgpElevationDeg,
                JsonLite.EscapeJson(s.TgpClosureReading ?? "-"), JsonBool(s.TgpStv));
            return head + ",\"boxes\":" + TgpBoxArray(s.TgpBoxes) + "}";
        }

        // Screen-projected lock boxes, one per locked target — see TgpBoxInfo's doc comment in
        // TelemetrySnapshot.cs. x/y are viewport fractions (0-1); the client flips y and hides a
        // box outside [0,1] or with vis:false (behind the camera).
        private static string TgpBoxArray(TgpBoxInfo[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"x\":{0:0.000},\"y\":{1:0.000},\"vis\":{2},\"status\":\"{3}\"}}",
                    items[i].X, items[i].Y, JsonBool(items[i].Visible), JsonLite.EscapeJson(items[i].Status ?? "target"));
            }
            return sb.Append(']').ToString();
        }

        private static string RdrBlock(TelemetrySnapshot s)
        {
            string pb = PitbullArray(s.Pitbull);
            if (!s.RadarPresent) return "{\"present\":false,\"pb\":" + pb + "}";
            return string.Format(CultureInfo.InvariantCulture,
                "{{\"present\":true,\"range\":{0:0.0},\"cone\":{1:0.0},\"metric\":{2},\"lvlt\":{3:0.000},\"items\":{4},\"pb\":{5}}}",
                s.RadarRange, s.RadarConeDeg, s.RdrMetric ? "true" : "false", s.RdrLevelTime, RdrArray(s.Rdr), pb);
        }

        private static string HsdBlock(TelemetrySnapshot s)
        {
            return "{\"metric\":" + (s.RdrMetric ? "true" : "false") + ",\"items\":" + HsdArray(s.Hsd) +
                   ",\"threats\":" + HsdThreatArray(s.HsdThreats) + "}";
        }

        // Pitbull missiles (issue #40): the player's own AA missiles with an active-radar seeker
        // currently locked. tid is the designated target's persistentID.Id, 0 if none/unresolved —
        // the client only draws the dashed target line when it can resolve tid against a live
        // RDR/MAP contact.
        private static string PitbullArray(PitbullContact[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"id\":{0},\"x\":{1:0.0},\"z\":{2:0.0},\"alt\":{3:0.0},\"hdg\":{4:0.0},\"tid\":{5}}}",
                    items[i].Id, items[i].X, items[i].Z, items[i].Alt, items[i].Heading, items[i].TargetId);
            }
            return sb.Append(']').ToString();
        }

        private static string RdrArray(RdrContact[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"id\":{0},\"x\":{1:0.0},\"z\":{2:0.0},\"alt\":{3:0.0},\"hdg\":{4:0.0},\"tg\":{5},\"rd\":{6},\"dl\":{7},\"n\":\"{8}\"}}",
                    items[i].Id, items[i].X, items[i].Z, items[i].Alt, items[i].Heading,
                    items[i].Targeted ? 1 : 0, items[i].Radar ? 1 : 0, items[i].Datalink ? 1 : 0,
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty));
            }
            return sb.Append(']').ToString();
        }

        private static string HsdArray(HsdContact[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"id\":{0},\"x\":{1:0.0},\"z\":{2:0.0},\"alt\":{3:0.0},\"hdg\":{4:0.0},\"tg\":{5},\"rd\":{6},\"dl\":{7},\"st\":{8},\"n\":\"{9}\"}}",
                    items[i].Id, items[i].X, items[i].Z, items[i].Alt, items[i].Heading,
                    items[i].Targeted ? 1 : 0, items[i].Radar ? 1 : 0, items[i].Datalink ? 1 : 0,
                    items[i].Stale ? 1 : 0, JsonLite.EscapeJson(items[i].Name ?? string.Empty));
            }
            return sb.Append(']').ToString();
        }

        // HSD AA threat rings (issue #74). "r" is the effective max engagement range in meters —
        // the client renders it in the player's current unit system same as everything else on HSD.
        private static string HsdThreatArray(HsdThreat[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"id\":{0},\"x\":{1:0.0},\"z\":{2:0.0},\"r\":{3:0.0},\"n\":\"{4}\"}}",
                    items[i].Id, items[i].X, items[i].Z, items[i].Range,
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty));
            }
            return sb.Append(']').ToString();
        }

        private static string RwrArray(RwrContact[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"x\":{0:0.0},\"z\":{1:0.0},\"tr\":{2},\"pw\":{3:0.000},\"fr\":{4:0.000},\"n\":\"{5}\",\"k\":{6}}}",
                    items[i].X, items[i].Z, items[i].Tier, items[i].Power, items[i].Fresh,
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty), items[i].Kind);
            }
            return sb.Append(']').ToString();
        }

        private static string StringArray(string[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('"').Append(JsonLite.EscapeJson(items[i] ?? string.Empty)).Append('"');
            }
            return sb.Append(']').ToString();
        }

        private static string PartsArray(PartHp[]? parts)
        {
            if (parts == null || parts.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < parts.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"n\":\"{0}\",\"hp\":{1:0.#},\"d\":{2}}}",
                    JsonLite.EscapeJson(parts[i].Name ?? string.Empty),
                    parts[i].Hp,
                    parts[i].Detached ? 1 : 0);
            }
            return sb.Append(']').ToString();
        }

        // ENG page block (docs/eng-page.md). Engine fields: x offset m, rpm 0..1, thr/thrMax N,
        // pwr/pwrMax W (-1 = not a power source), hp 0..1 (-1 = unknown), st 0 ok / 1 fault / 2 inop,
        // prop = a propeller rather than an engine.
        private static string EngBlock(TelemetrySnapshot s)
        {
            var sb = new StringBuilder();
            sb.AppendFormat(CultureInfo.InvariantCulture,
                "{{\"fuelKg\":{0:0.0},\"fuelCapKg\":{1:0.0},\"burn\":{2:0.0000},\"gs\":{3:0.0},\"engines\":[",
                s.FuelKg, s.FuelCapKg, s.BurnKgS, s.GroundSpeed);
            EngineInfo[]? engines = s.Engines;
            for (int i = 0; engines != null && i < engines.Length; i++)
            {
                EngineInfo e = engines[i];
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"x\":{0:0.00},\"rpm\":{1:0.000},\"thr\":{2:0},\"thrMax\":{3:0},\"pwr\":{4:0},\"pwrMax\":{5:0},\"hp\":{6:0.000},\"st\":{7},\"prop\":{8}}}",
                    e.X, e.Rpm, e.Thrust, e.MaxThrust, e.Power, e.MaxPower, e.Condition, e.Status, JsonBool(e.Prop));
            }
            sb.Append("],\"tanks\":[");
            TankInfo[]? tanks = s.Tanks;
            for (int i = 0; tanks != null && i < tanks.Length; i++)
            {
                TankInfo t = tanks[i];
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"n\":\"{0}\",\"x\":{1:0.00},\"kg\":{2:0.0},\"cap\":{3:0.0},\"leak\":{4},\"fire\":{5}}}",
                    JsonLite.EscapeJson(t.Name ?? string.Empty), t.X, t.Kg, t.CapKg, JsonBool(t.Leak), JsonBool(t.Fire));
            }
            return sb.Append("]}").ToString();
        }

        private static string PylonsArray(PylonMarker[]? pylons)
        {
            if (pylons == null || pylons.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < pylons.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append("{\"n\":\"").Append(JsonLite.EscapeJson(pylons[i].Name ?? string.Empty)).Append("\",")
                  .Append("\"s\":\"").Append(JsonLite.EscapeJson(pylons[i].State ?? "empty")).Append("\",")
                  .Append("\"w\":\"").Append(JsonLite.EscapeJson(pylons[i].Weapon ?? string.Empty)).Append("\"}");
            }
            return sb.Append(']').ToString();
        }

        // TelemetryReader rebuilds the contact array at the contact rate and hands the same array to
        // every fast frame in between, so its JSON is cached by array reference: the per-contact
        // formatting runs once per contact scan, not once per frame. Safe because a snapshot owns its
        // arrays and never mutates them after Push. One field holding both halves, so a reader never
        // pairs one array with another array's JSON.
        private static (UnitInfo[] Src, string Json)? _unitsJson;

        private static string UnitsArray(UnitInfo[]? units)
        {
            if (units == null || units.Length == 0) return "[]";
            var cached = _unitsJson;
            if (cached.HasValue && ReferenceEquals(cached.Value.Src, units)) return cached.Value.Json;
            string json = BuildUnitsArray(units);
            _unitsJson = (units, json);
            return json;
        }

        private static string BuildUnitsArray(UnitInfo[] units)
        {
            var sb = new StringBuilder("[");
            for (int i = 0; i < units.Length; i++)
            {
                UnitInfo u = units[i];
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"id\":{8},\"t\":\"{0}\",\"x\":{1:0.0},\"z\":{2:0.0},\"h\":{3:0.0},\"f\":{4},\"o\":{5},\"s\":{6:0.000},\"tg\":{7},\"jm\":{9},\"jb\":{10},\"dl\":{11},\"st\":{12},\"sq\":{13},\"pn\":\"{14}\",\"hd\":{15},\"sp\":\"{16}\",\"al\":\"{17}\"",
                    JsonLite.EscapeJson(u.Type ?? string.Empty),
                    u.X, u.Z, u.Heading, u.Faction,
                    u.Orient ? "true" : "false", u.Scale,
                    u.Targeted ? 1 : 0,
                    u.Id,
                    u.Jammed ? 1 : 0,
                    u.JammedBy,
                    u.Datalink ? 1 : 0,
                    u.Stale ? 1 : 0,
                    u.SquadMember ? 1 : 0,
                    JsonLite.EscapeJson(u.PilotName ?? string.Empty),
                    u.HasDetail ? 1 : 0,
                    JsonLite.EscapeJson(u.SpeedReading ?? string.Empty),
                    JsonLite.EscapeJson(u.AltReading ?? string.Empty));
                // ac / pf are true / present for few contacts, so both are left off otherwise: a
                // reader treats a missing "ac" as not-an-aircraft (`!u.ac`) and a missing "pf" as no
                // fuel data (`pf >= 0` fails).
                if (u.IsAircraft) sb.Append(",\"ac\":1");
                if (u.HasPeerFuel)
                    sb.Append(",\"pf\":").Append(u.PeerFuelRatio.ToString("0.000", CultureInfo.InvariantCulture));
                // Only while the pilot shows under a squad designation (docs/squad-callsign-names.md)
                // — absent otherwise, rather than an empty string on every contact every frame.
                if (!string.IsNullOrEmpty(u.PilotSteamName))
                    sb.Append(",\"psn\":\"").Append(JsonLite.EscapeJson(u.PilotSteamName)).Append('"');
                // TGT-filtered (UnitInfo.Excluded) — only when set, same reasoning as psn above.
                if (u.Excluded) sb.Append(",\"ex\":1");
                // Callsign group (UnitInfo.CallsignGroup) — only when set, same reasoning.
                if (u.CallsignGroup != CallsignGroup.None) sb.Append(",\"cg\":").Append((int)u.CallsignGroup);
                sb.Append('}');
            }
            return sb.Append(']').ToString();
        }

        private static string LoadoutArray(LoadoutEntry[]? items)
        {
            if (items == null || items.Length == 0) return "[]";
            var sb = new StringBuilder("[");
            for (int i = 0; i < items.Length; i++)
            {
                if (i > 0) sb.Append(',');
                sb.AppendFormat(CultureInfo.InvariantCulture,
                    "{{\"n\":\"{0}\",\"a\":{1},\"f\":{2}}}",
                    JsonLite.EscapeJson(items[i].Name ?? string.Empty), items[i].Ammo, items[i].FullAmmo);
            }
            return sb.Append(']').ToString();
        }
    }
}
