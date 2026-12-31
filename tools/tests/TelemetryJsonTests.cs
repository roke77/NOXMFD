using System.Collections.Generic;
using NOXMFD;

namespace NOXMFD.Tests
{
    // Stable-snapshot fixtures for TelemetryJson.Serialize. Asserts by parsing the output back
    // through JsonLite rather than matching substrings, so a field
    // reordering doesn't break these — only an actual value/shape change does.
    public class TelemetryJsonTests
    {
        private static Dictionary<string, object?> Root(TelemetrySnapshot s) =>
            (Dictionary<string, object?>)JsonLite.Parse(
                TelemetryJson.Serialize(s, "\"soiTarget\":\"MAP\",\"soiPane\":-1,\"soiSeq\":3,\"soiAct\":\"\"",
                    masterArmsOn: true, combatModeLabel: "aa", extSlicesJson: "{}"))!;

        private static Dictionary<string, object?> Obj(object? v) => (Dictionary<string, object?>)v!;
        private static List<object?> Arr(object? v) => (List<object?>)v!;

        [Fact]
        public void Attitude_block_carries_the_instrument_values_and_nulls_a_missing_aoa()
        {
            var att = Obj(Root(new TelemetrySnapshot
            {
                Pitch = 5.5f, Roll = -30f, Vs = 12.25f, GLoad = 1.2f,
                Aoa = float.NaN, Beta = float.NaN, Mach = 0.66f, TurnRate = -1.5f,
            })["att"]);

            Assert.Equal(5.5, (double)att["pitch"]!, 2);
            Assert.Equal(-30.0, (double)att["roll"]!, 2);
            Assert.Equal(12.25, (double)att["vs"]!, 2);
            Assert.Equal(1.2, (double)att["g"]!, 2);
            Assert.Null(att["aoa"]);
            Assert.Null(att["beta"]);
            Assert.Equal(0.66, (double)att["mach"]!, 2);
            Assert.Equal(-1.5, (double)att["turn"]!, 2);
        }

        [Fact]
        public void Mission_level_and_own_funds_are_sent_with_and_without_the_mission_panel()
        {
            var multiplayer = Obj(Root(new TelemetrySnapshot { MisLevel = 1, OwnFunds = 42.5f })["mis"]);
            Assert.False((bool)multiplayer["present"]!);
            Assert.Equal(1.0, (double)multiplayer["level"]!);
            Assert.Equal(42.5, (double)multiplayer["funds"]!, 3);

            var single = Obj(Root(new TelemetrySnapshot { MisPresent = true, MisLevel = 2, OwnFunds = float.NaN })["mis"]);
            Assert.True((bool)single["present"]!);
            Assert.Equal(2.0, (double)single["level"]!);
            Assert.Null(single["funds"]);
        }

        [Fact]
        public void Incoming_missiles_carry_3d_range_and_time_to_impact()
        {
            var mw = Arr(Root(new TelemetrySnapshot
            {
                Mw = new[]
                {
                    new MwContact { X = 10f, Z = 20f, Seeker = "ARH", Notch = 90f, Heading = 45f, Range = 4600f, Tti = 6.2f },
                    new MwContact { Seeker = "IR", Notch = -1f, Range = 2100f, Tti = -1f },
                },
            })["mw"]);

            Assert.Equal(4600.0, (double)Obj(mw[0])["r"]!, 0);
            Assert.Equal(6.2, (double)Obj(mw[0])["tti"]!, 1);
            Assert.Equal(-1.0, (double)Obj(mw[1])["tti"]!, 1);
        }

        [Fact]
        public void Pylons_carry_name_state_and_mounted_weapon_with_empty_for_none()
        {
            var pylons = Arr(Root(new TelemetrySnapshot
            {
                Pylons = new[]
                {
                    new PylonMarker { Name = "hardpoint_TipR", State = "armed", Weapon = "AGR-18 Lynchpin" },
                    new PylonMarker { Name = "hardpoint_Gun", State = "empty" },
                },
            })["pylons"]);

            Assert.Equal("hardpoint_TipR", Obj(pylons[0])["n"]);
            Assert.Equal("armed", Obj(pylons[0])["s"]);
            Assert.Equal("AGR-18 Lynchpin", Obj(pylons[0])["w"]);
            Assert.Equal("", Obj(pylons[1])["w"]);
        }

        [Fact]
        public void Eng_block_carries_fuel_totals_engines_and_tanks()
        {
            var eng = Obj(Root(new TelemetrySnapshot
            {
                FuelKg = 3420f, FuelCapKg = 5100f, BurnKgS = 0.6833f, GroundSpeed = 216.7f,
                Engines = new[]
                {
                    new EngineInfo { X = -1.2f, Rpm = 0.58f, Thrust = 31000f, MaxThrust = 79000f,
                                     Power = -1f, MaxPower = -1f, Condition = 0.38f, Status = EngineStatus.Fault },
                    new EngineInfo { X = 2f, Thrust = 18000f, Power = -1f, MaxPower = -1f, Condition = -1f, Prop = true },
                },
                Tanks = new[] { new TankInfo { Name = "wing_L \"x\"", X = -3f, Kg = 310f, CapKg = 850f, Leak = true } },
            })["eng"]);

            Assert.Equal(3420.0, (double)eng["fuelKg"]!, 1);
            Assert.Equal(0.6833, (double)eng["burn"]!, 4);
            var e0 = Obj(Arr(eng["engines"])[0]);
            Assert.Equal(31000.0, (double)e0["thr"]!, 0);
            Assert.Equal(-1.0, (double)e0["pwr"]!, 0);
            Assert.Equal(1.0, (double)e0["st"]!, 0);
            Assert.False((bool)e0["prop"]!);
            Assert.True((bool)Obj(Arr(eng["engines"])[1])["prop"]!);
            var t0 = Obj(Arr(eng["tanks"])[0]);
            Assert.Equal("wing_L \"x\"", t0["n"]);
            Assert.True((bool)t0["leak"]!);
            Assert.False((bool)t0["fire"]!);
        }

        [Fact]
        public void Default_snapshot_reports_every_optional_block_absent_and_every_array_empty()
        {
            var root = Root(default);

            Assert.False((bool)root["ping"]!);
            Assert.True((bool)root["masterArmsOn"]!);
            Assert.Equal("aa", root["combatMode"]);
            Assert.Equal("MAP", root["soiTarget"]);
            Assert.False((bool)Obj(root["mis"])["present"]!);
            Assert.False((bool)Obj(root["obj"])["present"]!);
            Assert.False((bool)Obj(root["tgt"])["present"]!);
            Assert.False((bool)Obj(root["bdf"])["present"]!);
            Assert.False((bool)Obj(root["pal"])["present"]!);
            Assert.False((bool)Obj(root["rdr"])["present"]!);
            Assert.False((bool)root["tgpManual"]!);
            Assert.Empty(Arr(Obj(root["rdr"])["pb"]));
            Assert.Empty(Arr(Obj(root["hsd"])["items"]));
            Assert.Empty(Arr(root["contacts"]));
            Assert.Empty(Arr(root["xz"]));
            Assert.Equal("", root["tgtSort"]);
            Assert.Empty(Arr(root["loadout"]));
            Assert.Empty(Arr(root["parts"]));
            Assert.Empty(Arr(root["pylons"]));
            Assert.Empty(Arr(root["rwr"]));
            Assert.Empty(Arr(root["mw"]));
            Assert.Empty(Arr(root["failures"]));
            Assert.Empty(Arr(Obj(root["eng"])["engines"]));
            Assert.Empty(Arr(Obj(root["eng"])["tanks"]));

            // AKF has no present flag — always emitted, all-zero when nothing happened yet.
            var akf = Obj(root["akf"]);
            Assert.Empty(Arr(akf["all"]));
            Assert.Empty(Arr(akf["player"]));
            Assert.Equal(0.0, Obj(akf["kills"])["aircraft"]);

            Assert.Empty(Obj(Obj(root["colors"])["types"]));
        }

        // Nuclear exclusion zones (MAP's orange ring) and TGT's shared sort state, both top-level.
        [Fact]
        public void Exclusion_zones_and_tgt_sort_are_serialized_top_level()
        {
            var s = new TelemetrySnapshot
            {
                ExclusionZones = new[] { new HsdThreat { Id = 7, X = 100.5f, Z = -200f, Range = 1234.5f, Name = "" } },
                TgtSortKey = "r", TgtSortDir = -1,
            };
            var root = Root(s);
            var z = Obj(Arr(root["xz"])[0]);
            Assert.Equal(100.5, z["x"]);
            Assert.Equal(-200.0, z["z"]);
            Assert.Equal(1234.5, z["r"]);
            Assert.Equal("r", root["tgtSort"]);
            Assert.Equal(-1.0, root["tgtSortDir"]);
        }

        // Top-level, not nested in "rdr"/"hsd" (issue #84) — OBJ/WPT/TGT/TD need the player's
        // Metric/Imperial preference without depending on RDR being present at all; RdrBlock's own
        // "present":false shortcut omits its nested "metric" copy entirely when there's no radar,
        // which this top-level field never does.
        [Fact]
        public void Metric_flag_is_exposed_top_level_independent_of_rdr_presence()
        {
            var metric = default(TelemetrySnapshot);
            metric.RdrMetric = true;
            var metricRoot = Root(metric);
            Assert.True((bool)metricRoot["metric"]!);
            Assert.False((bool)Obj(metricRoot["rdr"])["present"]!);   // no radar, yet "metric" above still reads true

            var imperial = default(TelemetrySnapshot);
            imperial.RdrMetric = false;
            Assert.False((bool)Root(imperial)["metric"]!);
        }

        // Top-level for the same reason as "metric" above — MAP CFG's "SHOW PLAYER NAMES" toggle is
        // a purely client-side render decision that has to reach MAP live from any pane/browser.
        [Fact]
        public void ShowPlayerNames_flag_is_exposed_top_level()
        {
            var on = default(TelemetrySnapshot);
            on.MapShowPlayerNames = true;
            Assert.True((bool)Root(on)["showPlayerNames"]!);

            var off = default(TelemetrySnapshot);
            off.MapShowPlayerNames = false;
            Assert.False((bool)Root(off)["showPlayerNames"]!);
        }

        [Fact]
        public void Tgp_manual_state_round_trips_as_top_level_flag()
        {
            var s = default(TelemetrySnapshot);
            s.TgpActive = true;
            s.TgpResolution = "high";
            s.TgpQuality = "hq";
            s.TgpManualActive = true;

            var root = Root(s);

            Assert.True((bool)root["tgpActive"]!);
            Assert.Equal("high", root["tgpResolution"]);
            Assert.Equal("hq", root["tgpQuality"]);
            Assert.True((bool)root["tgpManual"]!);
        }

        [Fact]
        public void Tgp_block_carries_manual_data_even_with_zero_target_count()
        {
            // Manual mode never has a real lock (TgpManualControl.Tick() auto-exits the instant one
            // exists), so TgpTargetCount stays 0 the whole time it's on — the "cnt <= 0" shortcut
            // that hides the LOCKED-target overlay must not also swallow manual-mode data.
            var s = default(TelemetrySnapshot);
            s.TgpTargetCount = 0;
            s.TgpManualActive = true;
            s.TgpManualPointTrack = true;
            s.TgpMag = 4.5f;
            // Pre-formatted server-side (UnitConverter.DistanceReading/AltitudeReading/SpeedReading,
            // issue #84) — same reasoning as TgpClosureReading below, set directly here rather than
            // through TelemetryReader/UnitConverter since this test builds the snapshot by hand.
            s.TgpRangeReading = "2.4km";
            s.TgpGrid = "Kf53";
            s.TgpElevationDeg = -8f;
            s.TgpBearingDeg = 135f;
            s.TgpAltReading = "68m";
            s.TgpRelAltReading = "-934m";
            s.TgpRelSpeedReading = "-33m/s";
            s.TgpClosureReading = "-119km/h";

            var tgp = Obj(Root(s)["tgp"]);

            Assert.Equal(0.0, tgp["cnt"]);
            Assert.True((bool)tgp["manual"]!);
            Assert.True((bool)tgp["pointTrack"]!);
            Assert.Equal(-8.0, tgp["el"]);
            Assert.Equal(4.5, tgp["mag"]);
            Assert.Equal("2.4km", tgp["range"]);
            Assert.Equal("Kf53", tgp["grid"]);
            // Pre-formatted server-side (UnitConverter.SpeedReading) rather than a raw m/s number —
            // closure is new to the web page, so it matches the in-cockpit overlay's units exactly
            // instead of inheriting the page's pre-existing raw-units simplification for RNG/ALT/etc.
            Assert.Equal("-119km/h", tgp["clo"]);
        }

        [Fact]
        public void Tgp_block_hides_entirely_when_no_lock_and_not_manual()
        {
            var s = default(TelemetrySnapshot);
            s.TgpTargetCount = 0;
            s.TgpManualActive = false;

            var tgp = Obj(Root(s)["tgp"]);

            Assert.Equal(0.0, tgp["cnt"]);
            Assert.False(tgp.ContainsKey("manual"));
        }

        [Fact]
        public void Soi_and_ext_are_spliced_through_verbatim_not_reserialized()
        {
            var s = default(TelemetrySnapshot);
            string json = TelemetryJson.Serialize(s, "\"soiTarget\":\"RDR\",\"soiPane\":2,\"soiSeq\":9,\"soiAct\":\"lock\"",
                masterArmsOn: false, combatModeLabel: "ag", extSlicesJson: "{\"rc\":{\"armed\":true}}");
            var root = (Dictionary<string, object?>)JsonLite.Parse(json)!;

            Assert.Equal("RDR", root["soiTarget"]);
            Assert.Equal(2.0, root["soiPane"]);
            Assert.False((bool)root["masterArmsOn"]!);
            Assert.Equal("ag", root["combatMode"]);
            Assert.True((bool)Obj(Obj(root["ext"])["rc"])["armed"]!);
        }

        [Fact]
        public void Unit_contact_round_trips_every_field_including_a_quote_in_the_name()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[]
            {
                new UnitInfo
                {
                    Id = 42, Type = "F-14 \"Tomcat\"", X = 100.3f, Z = -50.5f, Heading = 90f,
                    Faction = 2, Orient = true, Scale = 1.5f, Targeted = true,
                    Jammed = true, JammedBy = 7, Datalink = true, Stale = true, SquadMember = true,
                    PilotName = "Bandit \"Ace\" 1-1",
                    HasDetail = true, SpeedReading = "420 kt", AltReading = "12,500 ft",
                    IsAircraft = true,
                    HasPeerFuel = true, PeerFuelRatio = 0.625f,
                },
            };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);

            Assert.Equal(42.0, contact["id"]);
            Assert.Equal("F-14 \"Tomcat\"", contact["t"]);
            Assert.Equal(100.3, contact["x"]);
            Assert.Equal(-50.5, contact["z"]);
            Assert.Equal(2.0, contact["f"]);
            Assert.True((bool)contact["o"]!);
            Assert.Equal(1.0, contact["tg"]);
            Assert.Equal(1.0, contact["jm"]);
            Assert.Equal(7.0, contact["jb"]);
            Assert.Equal(1.0, contact["dl"]);
            Assert.Equal(1.0, contact["st"]);
            Assert.Equal(1.0, contact["sq"]);
            Assert.Equal("Bandit \"Ace\" 1-1", contact["pn"]);
            Assert.Equal(1.0, contact["hd"]);
            Assert.Equal("420 kt", contact["sp"]);
            Assert.Equal("12,500 ft", contact["al"]);
            Assert.Equal(1.0, contact["ac"]);
            Assert.Equal(0.625, (double)contact["pf"]!, 3);
            Assert.False(contact.ContainsKey("psn"));   // not renamed → left off the wire
            Assert.False(contact.ContainsKey("ex"));    // not TGT-filtered → left off the wire
        }

        // TGT-filtered contacts (UnitInfo.Excluded) carry "ex":1 so MAP can dim them like the game.
        [Fact]
        public void Unit_contact_carries_ex_only_while_tgt_filtered()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "T-72", Excluded = true } };
            Assert.Equal(1.0, Obj(Arr(Root(s)["contacts"])[0])["ex"]);
        }

        [Fact]
        public void Unit_contact_carries_cg_only_while_grouped()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[]
            {
                new UnitInfo { Id = 1, Type = "F-16C", CallsignGroup = CallsignGroup.Flight },
                new UnitInfo { Id = 2, Type = "F-16C", CallsignGroup = CallsignGroup.Package },
                new UnitInfo { Id = 3, Type = "F-16C" },
            };
            var contacts = Arr(Root(s)["contacts"]);
            Assert.Equal(2.0, Obj(contacts[0])["cg"]);
            Assert.Equal(1.0, Obj(contacts[1])["cg"]);
            Assert.False(Obj(contacts[2]).ContainsKey("cg"));
        }

        [Fact]
        public void CallsignColors_flag_is_exposed_top_level()
        {
            var s = default(TelemetrySnapshot);
            s.MapCallsignColors = true;
            Assert.True((bool)Root(s)["callsignColors"]!);
        }

        [Fact]
        public void Map_icon_settings_are_exposed_top_level()
        {
            var s = default(TelemetrySnapshot);
            s.MapContactOpacity = 80;
            s.MapFilteredContacts = "dark";
            s.MapBlendOverlaps = true;
            var root = Root(s);
            Assert.Equal(80.0, root["contactOpacity"]);
            Assert.Equal("dark", root["filteredContacts"]);
            Assert.True((bool)root["blendOverlaps"]!);
        }

        [Fact]
        public void Unit_contact_carries_the_steam_name_only_while_renamed()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "F-16C", PilotName = "TALON 1-2", PilotSteamName = "Ro\"ke" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.Equal("TALON 1-2", contact["pn"]);
            Assert.Equal("Ro\"ke", contact["psn"]);
        }

        // BuildHsd already trusts UnitDefinition.typeIdentity.air for its own aerial-only contact
        // list (docs/atc-extension-support.md) — a ground vehicle, ship, or building must default
        // closed here the same way, not leak in as an aircraft.
        [Fact]
        public void Unit_contact_is_aircraft_flag_defaults_false()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "T-72" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.False(contact.ContainsKey("ac"));
        }

        // HasPeerFuel false (the correct default under default(UnitInfo), including in every test
        // above that doesn't set it) must leave "pf" off the wire, not send 0.0 — 0.0 is a real,
        // alarming value ("empty tank"), not "no data" (docs/atc-extension-support.md item 1).
        // The contacts JSON is cached by array reference; a new contact scan (a new array) must
        // never be served the previous scan's JSON.
        [Fact]
        public void Unit_contacts_reserialize_for_a_new_array_only()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "F-16C" } };
            Assert.Equal(1.0, Obj(Arr(Root(s)["contacts"])[0])["id"]);
            Assert.Equal(1.0, Obj(Arr(Root(s)["contacts"])[0])["id"]);   // served from the cache
            s.Units = new[] { new UnitInfo { Id = 2, Type = "T-72" } };
            Assert.Equal(2.0, Obj(Arr(Root(s)["contacts"])[0])["id"]);
        }

        [Fact]
        public void Unit_contact_peer_fuel_is_absent_not_zero_without_data()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "F-16C" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.False(contact.ContainsKey("pf"));
        }

        [Fact]
        public void Unit_contact_pilot_name_defaults_empty_for_an_unpiloted_unit()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "F-16C" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.Equal("", contact["pn"]);
        }

        // A non-aircraft/missile contact, or an aircraft/missile whose position isn't currently
        // trustworthy (TelemetryReader.BuildUnits' HasDetail gate) — either way the hover detail
        // fields default closed rather than leaking a speed/altitude reading the position staleness
        // doesn't back up.
        [Fact]
        public void Unit_contact_has_detail_defaults_false_with_empty_speed_and_altitude_readings()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "SAM" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.Equal(0.0, contact["hd"]);
            Assert.Equal("", contact["sp"]);
            Assert.Equal("", contact["al"]);
        }

        [Fact]
        public void Colors_types_carries_a_faction_filter_when_set_and_omits_it_when_not()
        {
            // docs/vanilla-icons-plus-extension.md — Api.SetUnitTypeColorOverride's two shapes:
            // a faction-scoped entry (the enemy-only "AA unit" pattern) and an any-faction one.
            var s = default(TelemetrySnapshot);
            s.TypeColorOverrides = new System.Collections.Generic.Dictionary<string, IconColorRegistry.TypeOverride>
            {
                ["AFV-6 AA"] = new IconColorRegistry.TypeOverride("#ff5eff", 2),
                ["Generic Truck"] = new IconColorRegistry.TypeOverride("#abcdef", null),
            };

            var types = Obj(Obj(Root(s)["colors"])["types"]);

            var aa = Obj(types["AFV-6 AA"]);
            Assert.Equal("#ff5eff", aa["hex"]);
            Assert.Equal(2.0, aa["f"]);

            var truck = Obj(types["Generic Truck"]);
            Assert.Equal("#abcdef", truck["hex"]);
            Assert.False(truck.ContainsKey("f"));
        }

        [Fact]
        public void Colors_ids_carries_per_instance_overrides_keyed_by_numeric_id()
        {
            // docs/atc-extension-support.md item 2 — Api.SetUnitColorOverride, no faction filter.
            var s = default(TelemetrySnapshot);
            s.IdColorOverrides = new System.Collections.Generic.Dictionary<uint, IconColorRegistry.TypeOverride>
            {
                [42u] = new IconColorRegistry.TypeOverride("#ffaa00", null),
            };

            var ids = Obj(Obj(Root(s)["colors"])["ids"]);
            var ov = Obj(ids["42"]);
            Assert.Equal("#ffaa00", ov["hex"]);
            Assert.False(ov.ContainsKey("f"));
        }

        [Fact]
        public void Colors_ids_is_an_empty_object_when_no_override_is_set()
        {
            var s = default(TelemetrySnapshot);
            var ids = Obj(Obj(Root(s)["colors"])["ids"]);
            Assert.Empty(ids);
        }

        [Fact]
        public void Unit_contact_squad_member_flag_defaults_false()
        {
            var s = default(TelemetrySnapshot);
            s.Units = new[] { new UnitInfo { Id = 1, Type = "F-16C" } };
            var contact = Obj(Arr(Root(s)["contacts"])[0]);
            Assert.Equal(0.0, contact["sq"]);
        }

        [Fact]
        public void Akf_entry_omits_attacker_fields_when_there_is_no_killer()
        {
            var s = default(TelemetrySnapshot);
            s.AkfAll = new[]
            {
                new AkfKillEntry { Attacker = null, Victim = "Pilot A", VictimHostile = false, Verb = "crashed" },
                new AkfKillEntry { Attacker = "Pilot B", AttackerHostile = true, Victim = "Pilot C", Verb = "downed", Weapon = "AIM-9", PlayerIsVictim = true },
            };
            var akf = Arr(Obj(Root(s)["akf"])["all"]);

            var noKiller = Obj(akf[0]);
            Assert.False(noKiller.ContainsKey("a"));
            Assert.Equal("Pilot A", noKiller["v"]);

            var withKiller = Obj(akf[1]);
            Assert.Equal("Pilot B", withKiller["a"]);
            Assert.Equal("AIM-9", withKiller["w"]);
            Assert.True((bool)withKiller["pv"]!);
        }

        [Fact]
        public void Bdf_and_pal_are_independent_present_flags_over_the_same_shape()
        {
            var s = default(TelemetrySnapshot);
            s.BdfPresent = true;
            s.BdfFaction = "BOSCALI";
            s.BdfFunds = 12.5f;
            s.BdfShips = new[] { new BdfCountInfo { Name = "CV", Count = 1 } };
            // PalPresent left false.

            var root = Root(s);
            var bdf = Obj(root["bdf"]);
            Assert.True((bool)bdf["present"]!);
            Assert.Equal("BOSCALI", bdf["faction"]);
            Assert.Equal("CV", Obj(Arr(bdf["ships"])[0])["n"]);
            Assert.False((bool)Obj(root["pal"])["present"]!);
        }

        [Fact]
        public void Obj_entries_carry_their_position_sub_rows()
        {
            var s = default(TelemetrySnapshot);
            s.ObjPresent = true;
            s.Obj = new[]
            {
                new ObjEntry
                {
                    Name = "Destroy radar site", Status = 1, Percent = 0.5f,
                    Positions = new[] { new ObjPosition { Name = "DestroyUnits", X = 10f, Z = 20f } },
                },
            };

            var entry = Obj(Arr(Obj(Root(s)["obj"])["items"])[0]);
            Assert.Equal("Destroy radar site", entry["n"]);
            Assert.Equal(1.0, entry["s"]);
            var pos = Obj(Arr(entry["pos"])[0]);
            Assert.Equal("DestroyUnits", pos["n"]);
            Assert.Equal(10.0, pos["x"]);
        }

        [Fact]
        public void Rdr_present_carries_contacts_and_pitbull_independently_of_radar_presence()
        {
            var s = default(TelemetrySnapshot);
            s.RadarPresent = true;
            s.RadarRange = 80f;
            s.Rdr = new[] { new RdrContact { Id = 1, Name = "Bogey", Targeted = true } };
            s.Pitbull = new[] { new PitbullContact { Id = 2, TargetId = 1 } };

            var rdr = Obj(Root(s)["rdr"]);
            Assert.True((bool)rdr["present"]!);
            Assert.Equal(80.0, rdr["range"]);
            Assert.Equal("Bogey", Obj(Arr(rdr["items"])[0])["n"]);
            Assert.Equal(2.0, Obj(Arr(rdr["pb"])[0])["id"]);
        }

        [Fact]
        public void Pitbull_present_even_when_radar_itself_is_absent()
        {
            var s = default(TelemetrySnapshot);
            s.RadarPresent = false;
            s.Pitbull = new[] { new PitbullContact { Id = 5 } };

            var rdr = Obj(Root(s)["rdr"]);
            Assert.False((bool)rdr["present"]!);
            Assert.Equal(5.0, Obj(Arr(rdr["pb"])[0])["id"]);
        }

        [Fact]
        public void Hsd_carries_datalink_contacts_and_metric_flag()
        {
            var s = default(TelemetrySnapshot);
            s.RdrMetric = true;
            s.Hsd = new[]
            {
                new HsdContact { Id = 8, X = 100f, Z = -200f, Alt = 3000f, Heading = 45f, Targeted = true, Radar = true, Datalink = true, Stale = true, Name = "F-16" },
            };

            var hsd = Obj(Root(s)["hsd"]);
            var item = Obj(Arr(hsd["items"])[0]);

            Assert.True((bool)hsd["metric"]!);
            Assert.Equal(8.0, item["id"]);
            Assert.Equal(100.0, item["x"]);
            Assert.Equal(-200.0, item["z"]);
            Assert.Equal(3000.0, item["alt"]);
            Assert.Equal(45.0, item["hdg"]);
            Assert.Equal(1.0, item["tg"]);
            Assert.Equal(1.0, item["rd"]);
            Assert.Equal(1.0, item["dl"]);
            Assert.Equal(1.0, item["st"]);
            Assert.Equal("F-16", item["n"]);
        }

        [Fact]
        public void MapReach_is_a_separate_block_alongside_map_and_survives_the_round_trip()
        {
            // Appended via plain StringBuilder.Append rather than a numbered {N} slot in
            // AppendFrameHeader's format string (issue #65) — this is what would have caught a
            // malformed append (bad braces/comma) producing invalid JSON or a silently wrong value.
            var s = default(TelemetrySnapshot);
            s.MapValid = true;
            s.MapW = 81920f;
            s.MapH = 81920f;
            s.MapReachW = 160000f;
            s.MapReachH = 160000f;

            var root = Root(s);
            var map = Obj(root["map"]);
            var mapReach = Obj(root["mapReach"]);

            Assert.True((bool)map["valid"]!);
            Assert.Equal(81920.0, map["w"]);
            Assert.Equal(81920.0, map["h"]);
            Assert.Equal(160000.0, mapReach["w"]);
            Assert.Equal(160000.0, mapReach["h"]);
        }

        [Fact]
        public void FocusedTargetId_is_a_top_level_field_and_survives_the_round_trip()
        {
            // Same "plain Append, not a numbered {N} slot" shape as mapReach above (issue #62) —
            // covers the append actually landing as valid, correctly-typed JSON.
            var s = default(TelemetrySnapshot);
            s.FocusedTargetId = 4242u;

            var root = Root(s);

            Assert.Equal(4242.0, root["focusedTargetId"]);
        }

        [Fact]
        public void FocusedTargetId_defaults_to_zero_when_nothing_is_focused()
        {
            var s = default(TelemetrySnapshot);

            var root = Root(s);

            Assert.Equal(0.0, root["focusedTargetId"]);
        }

        [Fact]
        public void SelectedUnitId_is_a_top_level_field_and_survives_the_round_trip()
        {
            // docs/atc-extension-support.md item 3 — same top-level shape as focusedTargetId above,
            // deliberately its own separate field (not reusing FocusedTargetId).
            var s = default(TelemetrySnapshot);
            s.SelectedUnitId = 777u;

            var root = Root(s);

            Assert.Equal(777.0, root["selectedUnitId"]);
        }

        [Fact]
        public void SelectedUnitId_defaults_to_zero_when_nothing_is_selected()
        {
            var s = default(TelemetrySnapshot);

            var root = Root(s);

            Assert.Equal(0.0, root["selectedUnitId"]);
        }

        [Fact]
        public void SelectedUnitTrack_is_a_top_level_field_and_survives_the_round_trip()
        {
            // docs/atc-extension-support.md item 3 follow-on — same placement as selectedUnitId
            // just above, since map.js reads the two together.
            var s = default(TelemetrySnapshot);
            s.SelectedUnitTrack = true;

            var root = Root(s);

            Assert.True((bool)root["selectedUnitTrack"]!);
        }

        [Fact]
        public void SelectedUnitTrack_defaults_to_false()
        {
            var s = default(TelemetrySnapshot);

            var root = Root(s);

            Assert.False((bool)root["selectedUnitTrack"]!);
        }

        [Fact]
        public void SelectedUnitCenter_is_a_top_level_count_map_reads_beside_selectedUnitId()
        {
            var s = default(TelemetrySnapshot);
            s.SelectedUnitCenter = 3;

            Assert.Equal(3.0, Root(s)["selectedUnitCenter"]);
            Assert.Equal(0.0, Root(default(TelemetrySnapshot))["selectedUnitCenter"]);
        }

        [Fact]
        public void Ping_carries_mission_state_soi_focus_and_the_extension_slices()
        {
            var ping = (Dictionary<string, object?>)JsonLite.Parse(
                TelemetryJson.Ping(true, "\"soiTarget\":\"MAP\",\"soiPane\":-1", "{\"srs\":{\"ok\":true}}"))!;

            Assert.Equal(true, ping["ping"]);
            Assert.Equal(true, ping["missionRunning"]);
            Assert.Equal("MAP", ping["soiTarget"]);
            Assert.Equal(true, Obj(Obj(ping["ext"])["srs"])["ok"]);
        }
    }
}
